"""
Reads the BoQ tables of a digital PDF with pdfplumber (ADR 0048): no AI and no network. A BoQ is found by its header
row (a description and a unit or quantity) and read from its border lines. A file that cannot be read that way is
refused with a message for people: a wrong table is worse than none. Scans (the code "scanned") are for scan.py.
"""
import re

import pdfplumber
from pdfminer.pdfdocument import PDFPasswordIncorrect

MAX_PAGES = 300

DESC = re.compile(r"desc|particular", re.I)
MEASURE = re.compile(r"\bunit\b|\buom\b|qty|quantity", re.I)
AMOUNT = re.compile(r"amount", re.I)
# Columns whose text marks the first line of an item.
STARTS = re.compile(r"qty|quantity|\bunit\b|amount|\bsl\b|\bsr\b|s\.\s?no|item\s?no", re.I)
FOOTER = re.compile(r"\bpage\s*(no\.?)?\s*:?\s*\d+", re.I)
QTY_UNIT = re.compile(r"^([\d,]+(?:\.\d+)?)\s*([A-Za-z][A-Za-z. ]{0,7}\.?)$")
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f]")
X_TOLERANCE = 1.5


class Unreadable(Exception):
    """A file this cannot read; the message is shown to the person who uploaded it."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def clean(table):
    rows = [[" ".join(CONTROL.sub(" ", c or "").split()) for c in row] for row in table]
    return [r for r in rows if any(r)]


def header_of(rows):
    """(row index, is a summary) of the table's header, or None. A summary has amounts but no unit or quantity."""
    for i, row in enumerate(rows):
        cells = [c for c in row if len(c) < 40]
        if not any(DESC.search(c) for c in cells):
            continue
        if any(MEASURE.search(c) for c in cells):
            return i, False
        if any(AMOUNT.search(c) for c in cells):
            return i, True
    return None


def edges_of(table):
    """The column boundaries of a found table, from the cells of its first rows (the header)."""
    xs = sorted({round(x, 1) for row in table.rows[:3] for cell in row.cells if cell for x in (cell[0], cell[2])})
    return [x for i, x in enumerate(xs) if not i or x - xs[i - 1] > 3]


def row_lines(page, edges, header, top):
    """
    Where the rows start on a page whose borders do not separate them: at each line of text that has a code, unit,
    quantity or amount of its own, and after blank space. The lines under it are its wrapped text.
    """
    marks = [(edges[i], edges[i + 1]) for i, h in enumerate(header) if i + 1 < len(edges) and STARTS.search(h)]
    lines = []
    for w in sorted(page.extract_words(x_tolerance=X_TOLERANCE), key=lambda w: (w["top"], w["x0"])):
        if w["top"] < top:
            continue
        if lines and w["top"] - lines[-1][0]["top"] < w["height"] * 0.5:
            lines[-1].append(w)
        else:
            lines.append([w])
    cuts, bottom = [], None
    for line in lines:
        start, height = min(w["top"] for w in line), max(w["bottom"] - w["top"] for w in line)
        if FOOTER.search(" ".join(w["text"] for w in line)):  # the page's footer ends the table
            return cuts + [start - 1] if cuts else []
        marked = any(left - 1 <= w["x0"] < right - 1 for w in line for left, right in marks)
        if bottom is None or marked or start - bottom > height * 0.6:
            cuts.append(start - 1)
        bottom = max(w["bottom"] for w in line)
    return cuts + [bottom + 1] if cuts else []


def by_columns(page, edges, header, top):
    """
    A page read with the header's column boundaries: rows from its border lines, or from the text where the borders do
    not reach most of the page's text (a table ruled only around its header).
    """
    settings = {"vertical_strategy": "explicit", "explicit_vertical_lines": edges, "horizontal_strategy": "lines", "text_x_tolerance": X_TOLERANCE}
    rows = [r for t in page.extract_tables(settings) for r in clean(t)]
    size = lambda rs: sum(len("".join(r).replace(" ", "")) for r in rs)
    if size(rows) < 0.7 * len("".join((page.extract_text() or "").split())):
        cuts = row_lines(page, edges, header, top)
        if len(cuts) > 1:
            settings.update(horizontal_strategy="explicit", explicit_horizontal_lines=cuts)
            rows = [r for t in page.extract_tables(settings) for r in clean(t)]
    return rows


def split_quantity(rows):
    """"75093.60 Cum" in the quantity column: the unit goes to the unit column."""
    header = rows[0]
    col = lambda pattern: next((i for i, h in enumerate(header) if re.search(pattern, h, re.I)), None)
    quantity, unit = col("qty|quantity"), col(r"\bunit\b|\buom\b")
    if quantity is None or unit is None:
        return
    for row in rows[1:]:
        found = QTY_UNIT.match(row[quantity])
        if found and row[unit].lower() in ("", found[2].lower()):
            row[quantity], row[unit] = found[1], row[unit] or found[2]


def is_scan(page):
    """A page that is a picture: no text, or a scanner's own hidden text over a picture of the whole page."""
    whole = any((i["x1"] - i["x0"]) * (i["bottom"] - i["top"]) > 0.8 * page.width * page.height for i in page.images)
    return bool(page.images) and (not page.chars or (whole and not page.lines and not page.rects))


def read_pages(pdf):
    sheets = {}  # headings -> rows
    dropped = {}  # headings -> pages with a row that could not be split into the columns
    headings = set()  # the words of the header rows, which repeat on later pages
    last = None  # the BoQ a page without a header continues
    edges = None  # its column boundaries
    for page in pdf.pages:
        if is_scan(page):
            raise Unreadable("scanned", f"Page {page.page_number} of this PDF is a scanned image.")
        found = page.find_tables()
        headers = [(t, header_of(clean(t.extract(x_tolerance=X_TOLERANCE)))) for t in found]
        boq = next(((t, h) for t, h in headers if h and not h[1]), None)
        top = 0
        if boq:
            table, (at, _) = boq
            rows = clean(table.extract(x_tolerance=X_TOLERANCE))
            # Under the header's own row (its index counts the rows that have text).
            top = [r for r in table.rows if any((page.crop(c).extract_text() or "").strip() for c in r.cells if c)][at].bbox[3]
            sub_header = [r for r in rows[at + 1 : at + 2] if all(c.startswith("(") for c in r if c)]  # "(in fig.)"
            headings.update(c for r in [rows[at], *sub_header] for c in r if re.search("[A-Za-z]", c))
            last = "|".join(re.sub(r"\s", "", c).lower() for c in rows[at])
            sheets.setdefault(last, [rows[at]])
            edges = edges_of(table)  # this page's own: the columns move between headings and between pages
        elif any(h and h[1] for _, h in headers):
            last = None
        if not last:
            continue
        for row in by_columns(page, edges, sheets[last][0], top):
            if len(row) != len(sheets[last][0]):
                dropped.setdefault(last, set()).add(page.page_number)
            elif not all(c in headings for c in row if c):
                sheets[last].append(row)
        page.close()  # pdfplumber keeps each page's objects otherwise
    return [(rows, sorted(dropped.get(key, ()))) for key, rows in sheets.items()]


def extract(source):
    """{"tables": [{"name", "rows"}]} of a PDF (a path or a binary file): one table per set of column headings."""
    try:
        with pdfplumber.open(source) as pdf:
            if len(pdf.pages) > MAX_PAGES:
                raise Unreadable("too_long", f"This PDF has more than {MAX_PAGES} pages. Split it and import the parts one after another.")
            if not any(page.chars for page in pdf.pages):
                raise Unreadable("scanned", "This PDF has no text.")
            sheets = read_pages(pdf)
    except Unreadable:
        raise
    except Exception as e:
        cause = e.args[0] if e.args else e
        if isinstance(cause, PDFPasswordIncorrect) or isinstance(e, PDFPasswordIncorrect):
            raise Unreadable("password", "This PDF is password protected. Save a copy without the password and upload that.") from e
        raise Unreadable("unreadable", "This file could not be read as a PDF.") from e
    sheets = [(rows, pages) for rows, pages in sheets if len(rows) > 1]
    if not sheets:
        raise Unreadable("no_table", "No table with border lines was found: a header row with a description and a unit or quantity. Upload the Excel file instead.")
    tables = []
    for i, (rows, pages) in enumerate(sheets):
        split_quantity(rows)
        table = {"name": "BOQ" if i == 0 else f"BOQ {i + 1}", "rows": [[c or None for c in r] for r in rows]}
        if pages:
            table["warnings"] = [f"Page {n}: some rows did not fit the columns and were left out. Compare the page with these rows." for n in pages[:50]]
        tables.append(table)
    return {"tables": tables}
