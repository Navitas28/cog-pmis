# syntax=docker/dockerfile:1
# PDF converter (ADR 0048): a PDF or a photo in, the rows of its BoQ tables out. Python, pdfplumber, OpenCV and Tesseract; no network use.
# Build:  docker build -t pmis-pdf-converter services/pdf-converter
# Run:    see the pdf-converter service in docker-compose.yml (read-only root, tmpfs /tmp, non-root, no capabilities).
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY extract.py scan.py server.py ./
ENV PORT=9097 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 10001:10001
EXPOSE 9097
CMD ["python", "server.py"]
