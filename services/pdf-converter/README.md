# PDF converter

Reads the BoQ tables of PDFs and photos for the BOQ import (ADR 0048): digital PDFs with pdfplumber (`extract.py`),
scans and photos with OpenCV and Tesseract (`scan.py`).

- `POST /convert` with the bytes of a PDF, JPEG or PNG: `{"tables": [{"name", "rows", "warnings"?}]}`, or 422 `{"error", "message"}`.
- `GET /health`.
- `MAX_UPLOAD_MB` (20), `TIMEOUT_SECONDS` (240), `SCAN_WORKERS` (2, pages of a scan read at once), `MAX_CONCURRENT` (2), `PORT` (9097), `HOST`.

Run it with `docker compose up -d pdf-converter`, or without Docker (Tesseract 5 must be on the PATH):

    python -m venv .venv
    .venv/Scripts/pip install -r requirements.txt     (bin/ instead of Scripts/ on Linux and macOS)
    .venv/Scripts/python server.py

Tests: `.venv/Scripts/python -m unittest discover test`

It reads tables that have border lines. It refuses tables without borders, password-protected files, unclear scans, scans over
25 pages and scanned tables that have lines around the header only.
