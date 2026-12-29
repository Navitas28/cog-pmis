import json
import sys
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402
from extract import Unreadable, extract  # noqa: E402

FIXTURES = Path(__file__).parent / "fixtures"


class ExtractTest(unittest.TestCase):
    def test_reads_a_bordered_boq(self):
        [table] = extract(FIXTURES / "bordered.pdf")["tables"]
        header, *rows = table["rows"]
        self.assertEqual(header[0], "Item No.")
        code = next(r for r in rows if r[0] == "P.1")
        self.assertEqual(code[3:], ["LS", "1", "3500000", "3500000"])

    def test_refuses_a_table_without_borders(self):
        with self.assertRaises(Unreadable) as caught:
            extract(FIXTURES / "borderless.pdf")
        self.assertEqual(caught.exception.code, "no_table")

    def test_refuses_what_is_not_a_pdf(self):
        with self.assertRaises(Unreadable) as caught:
            extract(__file__)
        self.assertEqual(caught.exception.code, "unreadable")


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
        self.assertIn("read from a scan or photo", table["warnings"][0])
        status, body = self.post(b"\xff\xd8\xff broken")
        self.assertEqual((status, body["error"]), (422, "unreadable"))
        status, body = self.post(b"not a pdf")
        self.assertEqual((status, body["error"]), (422, "unreadable"))


if __name__ == "__main__":
    unittest.main()
