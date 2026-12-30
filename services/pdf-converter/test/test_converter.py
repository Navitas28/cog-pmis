import io
import json
import sys
import threading
import unittest
import urllib.error
import urllib.request
from unittest import mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402
from extract import Unreadable, extract  # noqa: E402
from scan import as_pdf, checks, reread_codes  # noqa: E402

FIXTURES = Path(__file__).parent / "fixtures"

HEADINGS = ["Item No.", "Description", "Unit", "Qty", "Rate"]
OTHER_HEADINGS = ["Sl", "Particulars of work", "UOM", "Quantity", "Rate"]


def pdf_of(*pages):
    """A PDF of ruled tables: each page is (column widths, rows), in pixels at 300 dpi (scan.as_pdf)."""
    drawn = []
    for widths, rows in pages:
        boxes, cells = [], []
        for r, row in enumerate(rows):
            x, y = 150, 200 + r * 100
            for width, text in zip(widths, row):
                box = (x + 5, y + 5, x + width - 5, y + 95)
                boxes.append(box)
                cells.append((box, [(x + 20, y + 30, x + 20 + len(text) * 22, y + 70, text, 99)]))
                x += width
        drawn.append(((3508, 2480), boxes, cells))
    return io.BytesIO(as_pdf(drawn))


def item(code):
    return [code, "Work " + code, "Cum", "100", "21"]


class ExtractTest(unittest.TestCase):
    def test_reads_a_bordered_boq(self):
        [table] = extract(FIXTURES / "bordered.pdf")["tables"]
        header, *rows = table["rows"]
        self.assertEqual(header[0], "Item No.")
        code = next(r for r in rows if r[0] == "P.1")
        self.assertEqual(code[3:], ["LS", "1", "3500000", "3500000"])

    def test_reads_every_page_when_headings_take_turns(self):
        narrow, wide = [200, 700, 200, 200, 200], [300, 1200, 250, 300, 250]
        tables = extract(pdf_of((narrow, [HEADINGS, item("1")]), (wide, [OTHER_HEADINGS, item("2")]), (narrow, [HEADINGS, item("3")])))["tables"]
        self.assertEqual([r[0] for r in tables[0]["rows"][1:]], ["1", "3"])

    def test_reads_the_same_headings_with_other_widths(self):
        [table] = extract(pdf_of(([200, 700, 200, 200, 200], [HEADINGS, item("1")]), ([300, 1200, 250, 300, 250], [HEADINGS, item("2")])))["tables"]
        self.assertEqual(table["rows"][1:], [item("1"), item("2")])

    def test_refuses_a_table_without_borders(self):
        with self.assertRaises(Unreadable) as caught:
            extract(FIXTURES / "borderless.pdf")
        self.assertEqual(caught.exception.code, "no_table")

    def test_refuses_what_is_not_a_pdf(self):
        with self.assertRaises(Unreadable) as caught:
            extract(__file__)
        self.assertEqual(caught.exception.code, "unreadable")


class CodeCheckTest(unittest.TestCase):
    def flagged(self, *codes):
        return [codes[i - 1] for i, _ in checks([["Item No.", "Description"], *([c, "Work"] for c in codes)], set())]

    def test_accepts_the_usual_numbering(self):
        self.assertEqual(self.flagged("P", "P.1", "1", "1.1", "1.2", "1.2a", "1.2b", "2", "2.1", "B", "B.1", "B.2"), [])

    def test_names_a_code_that_does_not_fit(self):
        self.assertEqual(self.flagged("P", "Pt", "1", "1.1", "12", "1.3", "1.4", "2", "Pane", "22", "2.3", "2.4", "3", "3.1", "3.2"), ["Pt", "12", "Pane", "22"])


class RereadTest(unittest.TestCase):
    def reread(self, second):
        """The code of the sixth row after one more read of it, when the first read was a sure "22"."""
        codes = ["1", "1.1", "1.2", "2", "2.1", "22", "2.3", "2.4", "3", "3.1"]
        boxes = [(100, 100 * n, 200, 100 * n + 80) for n in range(len(codes))]
        words = [[(0, 0, 0, 10, 10, c, 95)] for c in codes]
        with mock.patch("scan.tesseract", return_value=[[(0, 0, 0, 10, 10, second, 90)]]), mock.patch("scan.code_crop"):
            reread_codes(None, boxes, words, None)
        return words[5][0][5]

    def test_a_sure_code_that_does_not_fit_gives_way_to_one_that_does(self):
        self.assertEqual(self.reread("2.2"), "2.2")

    def test_keeps_the_first_read_when_the_second_fits_no_better(self):
        self.assertEqual(self.reread("27"), "22")


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http = server.Server(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.http.serve_forever, daemon=True).start()
        cls.url = f"http://127.0.0.1:{cls.http.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()

    def post(self, data):
        try:
            with urllib.request.urlopen(urllib.request.Request(f"{self.url}/convert", data=data), timeout=60) as res:
                return res.status, json.load(res)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_converts_and_refuses(self):
        status, body = self.post((FIXTURES / "bordered.pdf").read_bytes())
        self.assertEqual((status, body["tables"][0]["name"]), (200, "BOQ"))
        status, body = self.post((FIXTURES / "photo.jpg").read_bytes())
        [table] = body["tables"]
        self.assertEqual((status, len(table["rows"])), (200, 28))
        self.assertIn(["2.2", "RCC M30 in beams and slabs (excluding steel)"], [r[:2] for r in table["rows"]])
        codes = "P P.1 1 1.1 1.2 1.3 1.4 2 2.1 2.2 2.3 2.4 3 3.1 3.2 4 4.1 4.2 4.3 4.4 5 5.1 5.2 6 6.1 6.2"
        self.assertEqual([r[0] for r in table["rows"][1:] if r[0]], codes.split())
        self.assertIn("read from a scan or photo", table["warnings"][0])
        status, body = self.post(b"\xff\xd8\xff broken")
        self.assertEqual((status, body["error"]), (422, "unreadable"))
        status, body = self.post(b"not a pdf")
        self.assertEqual((status, body["error"]), (422, "unreadable"))


if __name__ == "__main__":
    unittest.main()
