# 0044: BOQ import from PDFs, scans and photos

Date: 2026-12-28. Status: accepted.

## Context

Contractors send BOQs as PDFs, scans and photos as well as Excel. The reading must have no per-page cost.

## Decision

- A PDF, JPEG or PNG is a new reader of the import engine (ADR 0021), for `boq_item` only. Mapping, dry run, confirm and revert are unchanged.
- A small Python service, `services/pdf-converter`, reads the tables. It runs on the private network like the schedule converter (ADR 0025); the reading is the reader's `prepare` step, in the background job.
- Digital PDFs are read with pdfplumber (MIT licence).
- Scans and photos are flattened and their table lines found with OpenCV, and each cell is read on its own with Tesseract (both Apache 2.0). The result is written as a PDF of lines and text and read like a digital one, so there is one set of table rules.
- A scan's rows that may be misread are warnings on the check step: quantity times rate is not the amount, a cell is unreadable or doubtful, an item number is out of order. A person confirms, as for every import.
- Tables without border lines, password-protected files, unclear scans and scanned tables ruled only around the header are refused with a message.

## Alternatives

- An LLM or a cloud OCR service: a per-page cost, and the BOQ's rates leave our servers.
- pdfjs in the API: no new service, but table finding would be ours to write; on five public tender BOQs it split items and turned page footers into rows.
- PyMuPDF: AGPL or a paid licence.
- Tesseract on whole pages: 75% of the numbers right on clean scans, against 99% cell by cell.

## Consequences

- One more service to deploy, with 2 GB of memory. A scanned page takes some seconds.
- On simulated scans and photos of five fully ruled BOQs about 98 to 99% of the numbers were right, and a few wrong ones had no warning. Real paper has not been measured.
