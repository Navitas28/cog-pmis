"""
Reads the BoQ tables of scanned PDFs and photos with OpenCV and Tesseract (ADR 0048): free, and no network.

Each page is flattened, its table lines are found, and every cell is read on its own. The cells and words are then
written as an ordinary PDF of lines and text, which extract.py reads, so header detection, continued pages and wrapped
rows work the same for scans. Rows that may be misread are named in the table's warnings.
"""
import csv
import io
import os
import re
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from pathlib import Path

import cv2
import numpy as np
import pypdfium2
from PIL import Image, ImageOps

from extract import DESC, Unreadable, extract

cv2.setNumThreads(1)

MAX_PAGES = 25
MAX_PIXELS = 60_000_000
WORKERS = int(os.environ.get("SCAN_WORKERS", "2"))  # pages read at the same time

LONG_SIDE = 3508  # A4 at 300 dpi
UNREADABLE = "[?]"
LOW_CONFIDENCE = 60
MOST_UNCLEAR = 0.1  # of the number cells of a file; legible test scans had 5% at most, an illegible one 23%
READ_FROM_SCAN = "This file was read from a scan or photo. Compare the codes, quantities and rates with it before confirming: a misread number is not always marked."


def pages_of(data):
    """The pages of a PDF, or a photo, as grey images."""
    if data.startswith(b"%PDF-"):
        pdf = pypdfium2.PdfDocument(data)
        if len(pdf) > MAX_PAGES:
            raise Unreadable("too_long", f"This PDF is scanned and has more than {MAX_PAGES} pages. Split it and import the parts one after another.")
        return [np.array(p.render(scale=LONG_SIDE / max(p.get_size())).to_pil().convert("L")) for p in pdf]
    try:
        image = Image.open(io.BytesIO(data), formats=["JPEG", "PNG"])
        if image.width * image.height > MAX_PIXELS:
            raise Unreadable("too_large", "This photo is too large. Save it smaller and upload it again.")
        return [np.array(ImageOps.exif_transpose(image).convert("L"))]
    except (OSError, SyntaxError, ValueError) as e:
        raise Unreadable("unreadable", "This file could not be read as a photo.") from e


def ink_of(gray):
    """Ink as white on black, whatever the lighting."""
    return cv2.adaptiveThreshold(cv2.GaussianBlur(gray, (3, 3), 0), 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 51, 12)


def corners_of(points):
    """The 4 corners (clockwise from top left) of a shape that is close to a quadrilateral, else None."""
    hull = cv2.convexHull(points)
    for tolerance in (0.01, 0.02, 0.03, 0.05):
        quad = cv2.approxPolyDP(hull, tolerance * cv2.arcLength(hull, True), True)
        if len(quad) == 4 and cv2.contourArea(quad) > 0.93 * cv2.contourArea(hull):
            q = quad.reshape(4, 2).astype(np.float32)
            s, d = q.sum(1), q[:, 0] - q[:, 1]
            return np.array([q[s.argmin()], q[d.argmax()], q[s.argmax()], q[d.argmin()]], np.float32)
    return None


def straighten(gray, quad, margin):
    """Warps the page so that the quadrilateral becomes an upright rectangle, keeping what is around it."""
    side = lambda a, b: float(np.linalg.norm(quad[a] - quad[b]))
    w, h = max(side(0, 1), side(3, 2)), max(side(0, 3), side(1, 2))
    x, y = (quad[:, 0].min(), quad[:, 1].min()) if margin else (0, 0)
    right, below = (gray.shape[1] - quad[:, 0].max(), gray.shape[0] - quad[:, 1].max()) if margin else (0, 0)
    to = np.array([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], np.float32)
    size = (int(x + w + right), int(y + h + below))
    return cv2.warpPerspective(gray, cv2.getPerspectiveTransform(quad, to), size, flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def resize(gray):
    scale = LONG_SIDE / max(gray.shape)
    return gray if abs(scale - 1) < 0.02 else cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC if scale > 1 else cv2.INTER_AREA)


def flatten(gray):
    # A photo: the sheet of paper is the large bright shape on a darker background.
    small = cv2.GaussianBlur(cv2.resize(gray, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA), (15, 15), 0)
    _, bright = cv2.threshold(small, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    bright = cv2.morphologyEx(bright, cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))
    shapes, _ = cv2.findContours(bright, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    sheet = max(shapes, key=cv2.contourArea, default=None)
    if sheet is not None and 0.25 < cv2.contourArea(sheet) / small.size < 0.93:
        quad = corners_of(sheet)
        if quad is not None:
            gray = straighten(gray, quad * 4, margin=False)
    gray = resize(gray)
    # The table's lines are one connected shape, the widest on the page: its corners give tilt and perspective.
    ink = cv2.dilate(ink_of(gray), np.ones((3, 3), np.uint8))
    _, labels, stats, _ = cv2.connectedComponentsWithStats(ink)
    inside = [i for i in range(1, len(stats)) if stats[i][2] < gray.shape[1] * 0.995 and stats[i][2] > gray.shape[1] * 0.4]
    if inside:
        grid = max(inside, key=lambda i: int(stats[i][2]) * int(stats[i][3]))
        quad = corners_of(cv2.findNonZero((labels == grid).astype(np.uint8)))
        if quad is not None:
            gray = straighten(gray, quad, margin=True)
    return gray


def cells_of(gray):
    """The boxes (x0, y0, x1, y1) enclosed by lines, and the image with the lines painted out."""
    ink = ink_of(gray)
    line = lambda w, h: cv2.morphologyEx(cv2.morphologyEx(ink, cv2.MORPH_CLOSE, np.ones((min(h, 3), min(w, 3)), np.uint8)), cv2.MORPH_OPEN, np.ones((h, w), np.uint8))
    across, down = line(70, 1), line(1, 70)
    across = cv2.morphologyEx(across, cv2.MORPH_CLOSE, np.ones((1, 61), np.uint8))
    down = cv2.morphologyEx(down, cv2.MORPH_CLOSE, np.ones((61, 1), np.uint8))
    # Lines only: strokes of large letters are short.
    lines = np.zeros_like(ink)
    for mask, axis, least in ((across, 2, 120), (down, 3, 90)):
        _, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
        keep = stats[:, axis] >= least
        keep[0] = False
        lines[keep[labels]] = 255
    # A short line down counts when it joins two lines across (a divided header cell).
    reach = cv2.dilate((lines > 0).astype(np.uint8), np.ones((15, 3), np.uint8))
    _, labels, stats, _ = cv2.connectedComponentsWithStats(line(1, 34))
    for i in range(1, len(stats)):
        x, y, w, h, _ = stats[i]
        if h < 90 and w < 14 and reach[y : y + 3, x : x + w].any() and reach[y + h - 3 : y + h, x : x + w].any():
            lines[max(y - 10, 0) : y + h + 10, x : x + w] = 255
    walls = cv2.dilate(lines, np.ones((7, 7), np.uint8))
    count, _, stats, _ = cv2.connectedComponentsWithStats(255 - walls, connectivity=4)
    height, width = gray.shape
    boxes = []
    for x, y, w, h, area in stats[1:count]:
        if w > 22 and h > 22 and area > 0.75 * w * h and x > 0 and y > 0 and x + w < width and y + h < height:
            boxes.append((int(x), int(y), int(x + w), int(y + h)))
    painted = gray.copy()
    near = cv2.dilate(lines, np.ones((5, 5), np.uint8)) > 0
    painted[near] = int(np.percentile(gray, 80))
    return boxes, painted


def crop_of(gray, box, zoom=1.0):
    x0, y0, x1, y1 = box
    cell = gray[y0:y1, x0:x1]
    paper = int(np.percentile(cell, 90))
    cell = cv2.copyMakeBorder(cell, 20, 20, 20, 20, cv2.BORDER_CONSTANT, value=paper)
    return cv2.resize(cell, None, fx=zoom, fy=zoom, interpolation=cv2.INTER_CUBIC) if zoom != 1 else cell


def code_crop(gray, box):
    """A short code cut close to its marks, in black and white and larger: the form in which "P.1" and "1.2" are read."""
    x0, y0, x1, y1 = box
    cell = gray[y0:y1, x0:x1]
    paper = int(np.percentile(cell, 90))
    ys, xs = np.nonzero(cell < paper - 60)
    if not len(ys):
        return crop_of(gray, box)
    cell = cell[max(ys.min() - 4, 0) : ys.max() + 5, max(xs.min() - 4, 0) : xs.max() + 5]
    cell = cv2.copyMakeBorder(cell, 20, 20, 20, 20, cv2.BORDER_CONSTANT, value=paper)
    cell = cv2.resize(cell, None, fx=1.5, fy=1.5, interpolation=cv2.INTER_CUBIC)
    return cv2.threshold(cell, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]


def has_ink(gray, box):
    """Whether a cell has marks the size of a character, rather than specks."""
    x0, y0, x1, y1 = box
    cell = cv2.GaussianBlur(gray[y0:y1, x0:x1], (5, 5), 0)
    paper = np.percentile(cell, 90)
    _, _, stats, _ = cv2.connectedComponentsWithStats((cell < paper - 60).astype(np.uint8))
    return any(h >= 14 and area >= 40 for _, _, _, h, area in stats[1:])


def tesseract(images, psm, folder, *options):
    """The words of each image: [(line, x0, y0, x1, y1, text, confidence)]. One process reads them all."""
    if not images:
        return []
    names = []
    for i, image in enumerate(images):
        names.append(str(folder / f"{psm}{len(options)}-{i}.png"))
        cv2.imwrite(names[-1], image)
    listing = folder / f"{psm}.txt"
    listing.write_text("\n".join(names) + "\n", encoding="utf-8")
    run = subprocess.run(["tesseract", str(listing), "-", "--psm", str(psm), "--dpi", "300", *options, "tsv"], capture_output=True, env={**os.environ, "OMP_THREAD_LIMIT": "1"})
    if run.returncode:
        raise RuntimeError(run.stderr.decode("utf-8", "replace")[-500:])
    found = [[] for _ in images]
    lines = {}
    for r in csv.DictReader(io.StringIO(run.stdout.decode("utf-8", "replace")), delimiter="\t", quoting=csv.QUOTE_NONE):
        key = (r["page_num"], r["block_num"], r["par_num"], r["line_num"])
        box = [int(r[k]) for k in ("left", "top", "width", "height")]
        if r["level"] == "4":
            lines[key] = box
        elif r["level"] == "5" and r["text"].strip(" |_~"):
            top, height = lines[key][1], lines[key][3]
            found[int(r["page_num"]) - 1].append((key, box[0], top, box[0] + box[2], top + height, r["text"].strip("|"), float(r["conf"])))
    return found


NUMBER = re.compile(r"^\d[\d,]*(\.\d+)?$")
# An item code: "12", "1.2", "P.1", "A-3", "2.1a", a section letter or Roman numeral, "(a)" or "a)".
CODE = re.compile(r"(?:[A-Za-z]{1,2}[.-]?)?\d{1,4}(?:[.-]\d{1,4})*[a-z]?\.?|[A-Z]\.?|[IVX]{1,5}\.?|[ivx]{1,5}[.)]?|\(?[a-z]\)")
sure = lambda words: min((w[6] for w in words), default=0)


def tidy(words):
    """Rejoins a number that was split at its comma or point: "2,806 ,037.75"."""
    words = [(*w[:5], re.sub(r"(?<=\d):(?=\d)", ".", w[5]), w[6]) for w in words]
    text = "".join(w[5] for w in words)
    if re.match(r"^\d{1,3}(\.\d{2,3})+\.\d{2}$", text):  # 57.594.774.00: commas read as points
        whole, _, decimals = text.rpartition(".")
        words = [(*words[0][:3], words[-1][3], words[-1][4], whole.replace(".", ",") + "." + decimals, sure(words))]
    if len(words) > 1 and len({w[0] for w in words}) == 1 and NUMBER.match(text) and any(w[5][0] in ",." or w[5][-1] in ",." for w in words):
        first, last = words[0], words[-1]
        return [(first[0], first[1], first[2], last[3], last[4], text, sure(words))]
    return words


def ruled_header_only(gray, boxes, cells):
    """A table with lines around its header but none around its rows, which is misread too often to accept."""
    if not boxes or not header_cells(cells):
        return False
    bottom = max(b[3] for b in boxes)
    if len({round(b[3] / 25) for b in boxes}) > 3 or gray.shape[0] - bottom < gray.shape[0] * 0.25:
        return False
    last = [b for b in boxes if b[3] > bottom - 15]
    below = [(x0, bottom + 9, x1, gray.shape[0] - 5) for x0, _, x1, _ in last]
    return sum(has_ink(gray, b) for b in below) >= max(3, len(below) / 2)


def number_columns(boxes, words):
    """The indexes of the cells in columns that hold mostly numbers."""
    columns = {}
    for i, b in enumerate(boxes):
        columns.setdefault((round(b[0] / 25), round(b[2] / 25)), []).append(i)
    is_number = lambda i: len(words[i]) == 1 and NUMBER.match(words[i][0][5])
    return [i for c in columns.values() if len(c) >= 4 and sum(bool(is_number(i)) for i in c) >= len(c) / 2 for i in c if not is_number(i) or sure(words[i]) < 80]


def misfits(codes):
    """The positions, in a column of codes from the top, of those that do not look like a code or fit the numbering."""
    return {i - 1 for i, _ in checks([["Item No."], *([c] for c in codes)], set())}


def reread_codes(gray, boxes, words, folder):
    """Items are matched by their code, so a cell of the first column that is unclear, or whose code does not fit the
    numbering around it, gets one more read. The reader can be sure of a wrong code, as of "22" for "2.2"."""
    left = min((b[0] for b in boxes), default=0)
    column = sorted((i for i, b in enumerate(boxes) if abs(b[0] - left) < 25 and b[2] - b[0] < 400 and words[i]), key=lambda i: boxes[i][1])
    texts = [" ".join(w[5] for w in words[i]) for i in column]
    odd = misfits(texts)
    again = [n for n, i in enumerate(column) if len(words[i]) <= 2 and (sure(words[i]) < 80 or n in odd)]
    for n, w in zip(again, tesseract([code_crop(gray, boxes[column[n]]) for n in again], 6, folder)):
        if len(w) != 1 or not CODE.fullmatch(w[0][5]) or sure(w) <= 70:
            continue
        found = words[column[n]]
        surer = sure(found) < 80 and sure(w) > sure(found)
        # A sure reading gives way only to one that fits the numbering where it did not.
        fits = n in odd and n not in misfits([*texts[:n], w[0][5], *texts[n + 1 :]])
        if surer or fits:
            # The words stay where they were first found: the closer cut has positions of its own.
            words[column[n]] = [(*found[0][:3], found[-1][3], found[-1][4], w[0][5], sure(w))]
            texts[n] = w[0][5]


def read_page(gray):
    """(size, cells with their words) of one page."""
    gray = flatten(gray)
    boxes, clean = cells_of(gray)
    inked = [b for b in boxes if has_ink(clean, b)]
    with tempfile.TemporaryDirectory() as t:
        folder = Path(t)
        words = [tidy(w) for w in tesseract([crop_of(clean, b) for b in inked], 6, folder)]
        # Short cells it missed or doubts are read again as one line, larger.
        again = [i for i, w in enumerate(words) if sure(w) < 80 and inked[i][3] - inked[i][1] < 130]
        second = tesseract([crop_of(clean, inked[i], 1.5) for i in again], 7, folder)
        smaller = lambda ws: tidy([(k, x0 / 1.5, y0 / 1.5, x1 / 1.5, y1 / 1.5, text, conf) for k, x0, y0, x1, y1, text, conf in ws])
        for i, w in zip(again, second):
            if sure(smaller(w)) > sure(words[i]):
                words[i] = smaller(w)
        # What is still unclear in a column of numbers is read once more as digits only.
        unclear = [i for i in number_columns(inked, words) if inked[i][3] - inked[i][1] < 130 and len(words[i]) <= 2]
        digits = tesseract([crop_of(clean, inked[i], 1.5) for i in unclear], 7, folder, "-c", "tessedit_char_whitelist=0123456789.,")
        for i, w in zip(unclear, digits):
            w = smaller(w)
            if len(w) == 1 and NUMBER.match(w[0][5]) and sure(w) > max(sure(words[i]), 50):
                words[i] = w
        reread_codes(clean, inked, words, folder)
    cells = []
    for box, found in zip(inked, words):
        x, y = box[0] - 20, box[1] - 20
        if not found:
            found = [(0, 24, 24, 60, 50, UNREADABLE, 0)]
        cells.append((box, [(x + a, y + b, x + c, y + d, text, conf) for _, a, b, c, d, text, conf in found]))
    if ruled_header_only(clean, boxes, cells):
        raise Unreadable("no_lines", "The rows of this scanned table have no lines around them, so they cannot be read reliably. Upload the Excel file, or a PDF saved from Excel or Word.")
    return gray.shape, boxes, cells


def aligned(pages):
    """Scales the pages so that their tables have the same left edge and width: a table continues in the same columns."""
    pages = [p for p in pages if p[1]]
    spans = [(min(b[0] for b in boxes), max(b[2] for b in boxes)) for _, boxes, _ in pages]
    if not spans:
        return []
    width = float(np.median([b - a for a, b in spans]))
    out = []
    for ((h, w), boxes, cells), (left, right) in zip(pages, spans):
        k = width / (right - left)
        at = lambda b: (150 + (b[0] - left) * k, b[1] * k, 150 + (b[2] - left) * k, b[3] * k)
        out.append(((h * k, 300 + width), [at(b) for b in boxes], [(at(b), [(*at(x), *x[4:]) for x in words]) for b, words in cells]))
    return out


def header_cells(cells):
    """The indexes of the cells beside a "Description" heading."""
    text = lambda words: " ".join(w[4] for w in words)
    heading = next((b for b, w in cells if len(text(w)) < 40 and re.search(DESC, text(w))), None)
    if heading is None:
        return []
    return [i for i, (b, _) in enumerate(cells) if min(b[3], heading[3]) - max(b[1], heading[1]) > 0.3 * (b[3] - b[1])]


def same_headings(pages):
    """A heading repeated on every page is not read the same each time: all pages take the clearest reading of it."""
    heads = [header_cells(cells) for _, _, cells in pages]
    clear = lambda n: (len(heads[n]), sum(min(w[5] for w in pages[n][2][i][1]) for i in heads[n]))
    if not any(heads):
        return pages
    best = max(range(len(pages)), key=clear)
    model = [pages[best][2][i] for i in heads[best]]
    for (_, _, cells), head in zip(pages, heads):
        if len(head) != len(model):
            continue  # another table
        near = [[m for m in model if abs(m[0][0] - cells[i][0][0]) < 25 and abs(m[0][2] - cells[i][0][2]) < 25] for i in head]
        if all(near):
            for i, options in zip(head, near):
                box = cells[i][0]
                m = min(options, key=lambda m: abs((m[0][3] - m[0][1]) - (box[3] - box[1])))
                dy = box[1] - m[0][1]
                cells[i] = (box, [(w[0], w[1] + dy, w[2], w[3] + dy, *w[4:]) for w in m[1]])
    return pages


def as_pdf(pages):
    """The pages as a PDF of lines and Courier text at the positions they were read."""
    k = 72 / 300
    objects = [b"<</Type/Catalog/Pages 2 0 R>>", b"", b"<</Type/Font/Subtype/Type1/BaseFont/Courier/Encoding/WinAnsiEncoding>>"]
    kids = []
    for (height, width), boxes, cells in pages:
        out = ["0.5 w"]
        for x0, y0, x1, y1 in boxes:  # out to the middle of the lines around the cell
            out.append(f"{(x0 - 5) * k:.2f} {(height - y1 - 5) * k:.2f} {(x1 - x0 + 10) * k:.2f} {(y1 - y0 + 10) * k:.2f} re S")
        for _, words in cells:
            for x0, y0, x1, y1, text, _ in words:
                size = min(max((y1 - y0) * k, 4), 14)
                text = text.encode("cp1252", "replace").decode("cp1252")
                stretch = 100 * (x1 - x0) * k / (0.6 * size * len(text))
                body = re.sub(r"([\\()])", r"\\\1", text)
                out.append(f"BT /F {size:.2f} Tf {stretch:.1f} Tz {x0 * k:.2f} {(height - y1) * k + size * 0.2:.2f} Td ({body}) Tj ET")
        stream = "\n".join(out).encode("cp1252")
        objects.append(b"<</Length %d>>stream\n%s\nendstream" % (len(stream), stream))
        objects.append(b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 %.2f %.2f]/Resources<</Font<</F 3 0 R>>>>/Contents %d 0 R>>" % (width * k, height * k, len(objects)))
        kids.append(b"%d 0 R" % len(objects))
    objects[1] = b"<</Type/Pages/Count %d/Kids[%s]>>" % (len(kids), b" ".join(kids))
    data, offsets = b"%PDF-1.4\n", []
    for i, o in enumerate(objects, 1):
        offsets.append(len(data))
        data += b"%d 0 obj\n%s\nendobj\n" % (i, o)
    start = len(data)
    data += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offsets)
    return data + b"trailer<</Size %d/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF" % (len(objects) + 1, start)


def number(text):
    text = re.sub(r"^(rs\.?|\u20b9)\s*", "", (text or "").strip(), flags=re.I).replace(",", "")
    return Decimal(text) if re.fullmatch(r"\d+(\.\d+)?", text) else None


def parts_of(code):
    """The levels of a code: "P.1" is ["P", 1], "2.1a" is [2, 1, "a"]."""
    return [int(t) if t.isdigit() else t for t in re.findall(r"\d+|[A-Za-z]+", code)]


def follows(before, code, steps):
    """Whether a code comes next after another: its first item, or the next number at its level or a level above."""
    if code[:-1] == before and (code[-1] in ("a", "i") or (isinstance(code[-1], int) and 0 < code[-1] <= steps)):
        return True
    if len(code) == 1 and code[0] in (1, "A", "I"):  # a series starts again
        return True
    if not before or len(code) > len(before) or code[:-1] != before[: len(code) - 1]:
        return False
    last, was = code[-1], before[len(code) - 1]
    if isinstance(last, int) and isinstance(was, int):
        return 0 < last - was <= steps
    return isinstance(last, str) and isinstance(was, str) and len(last) == len(was) == 1 and 0 < ord(last) - ord(was) <= steps


MISREAD = "code looks misread"
ORDER = "code does not fit the numbering"


def checks(rows, doubtful):
    """The rows a person should look at: [(row index, why)]."""
    header = [h or "" for h in rows[0]]
    column = lambda p: next((i for i, h in enumerate(header) if re.search(p, h, re.I)), None)
    quantity, rate, amount = column("qty|quantity"), column("rate"), column("amount")
    code = column(r"\bsl\b|\bsr\b|s\.\s?no|item\s?no|\bno\.")
    flagged, before, odd, steps = [], None, None, 1
    for i, row in enumerate(rows[1:], 1):
        why = []
        if code is not None and row[code] and UNREADABLE not in row[code]:
            if not CODE.fullmatch(row[code]):
                why.append(MISREAD)
                steps += 1  # the next code follows the one that could not be read
            else:
                parts = parts_of(row[code])
                # A letter alone heads a section, wherever it stands.
                section = len(parts) == 1 and re.match(r"[A-Z]", row[code])
                if before is None or section or follows(before, parts, steps) or (odd and follows(odd, parts, 1)):
                    before, odd, steps = parts, None, 1
                else:
                    why.append(ORDER)
                    odd, steps = parts, steps + 1  # what comes next may follow this one, or the one before it
        if any(UNREADABLE in (c or "") for c in row):
            why.append("unreadable cell")
        if None not in (quantity, rate, amount):
            texts = [row[c] for c in (quantity, rate, amount)]
            values = [number(t) for t in texts]
            if any(t and re.search(r"\d", t) and v is None for t, v in zip(texts, values)):
                why.append("not a number")
            if None not in values and abs(values[0] * values[1] - values[2]) > max(1, values[2] * Decimal("0.001")):
                why.append("quantity times rate is not the amount")
            elif values[0] is not None and (values[1] is None) != (values[2] is None):
                why.append("rate or amount missing")
        if any(c in doubtful for i, c in enumerate(row) if c and (i == code or re.search(r"\d", c))):
            why.append("doubtful number")
        if why:
            flagged.append((i, ", ".join(why)))
    # Not every BoQ numbers its items in order, or in a way known here.
    numbered = sum(bool(code is not None and r[code]) for r in rows[1:])
    for note, most in ((ORDER, 0.2), (MISREAD, 0.5)):
        if sum(note in why for _, why in flagged) > most * numbered:
            flagged = [(i, rest) for i, why in flagged if (rest := why.replace(note, "").strip(", "))]
    return flagged


def read(data):
    """{"tables": [{"name", "rows", "warnings"}]} of a scanned PDF or a photo (its bytes)."""
    with ThreadPoolExecutor(WORKERS) as pool:
        pages = list(pool.map(read_page, pages_of(data)))
    words_of = [words for _, _, cells in pages for _, words in cells]
    unclear = [min(w[5] for w in words) < LOW_CONFIDENCE for words in words_of if len(words) <= 2 and re.search(r"[\d?]", words[0][4])]
    if sum(unclear) >= 3 and sum(unclear) > MOST_UNCLEAR * len(unclear):
        raise Unreadable("unclear", "This scan is not clear enough to read. Scan it again at 300 dpi or take a sharper photo, or upload the Excel file.")
    if not words_of:
        raise Unreadable("no_table", "No table with border lines was found in this scan. Upload the Excel file instead.")
    doubtful = {" ".join(w[4] for w in words) for words in words_of if len(words) <= 2 and (re.search(r"\d", words[0][4]) or len(words[0][4]) <= 4) and min(w[5] for w in words) < LOW_CONFIDENCE}
    tables = extract(io.BytesIO(as_pdf(same_headings(aligned(pages)))))["tables"]
    for t in tables:
        t["warnings"] = [READ_FROM_SCAN, *(f"Row {i + 1}: {why}. Compare it with the scan." for i, why in checks(t["rows"], doubtful))]
    return {"tables": tables}
