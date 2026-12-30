"""
The PDF converter service (ADR 0048): POST /convert with the raw bytes of a PDF or a photo (JPEG, PNG) answers {"tables": [...]}; a file it cannot
read answers 422 {"error", "message"}; 413 is the size cap; 503 means busy; GET /health answers {"status": "ok"}.

Each conversion runs in a child process that is killed after TIMEOUT_SECONDS, so a hostile or huge file cannot hold
the service. It keeps nothing and calls nothing.
"""
import io
import json
import multiprocessing
import os
import signal
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "9097"))
HOST = os.environ.get("HOST", "0.0.0.0")
MAX_UPLOAD = int(os.environ.get("MAX_UPLOAD_MB", "20")) * 1024 * 1024
TIMEOUT = int(os.environ.get("TIMEOUT_SECONDS", "240"))
SIGNATURES = (b"%PDF-", b"\xff\xd8\xff", b"\x89PNG\r\n")
SLOTS = threading.BoundedSemaphore(int(os.environ.get("MAX_CONCURRENT", "2")))


def read(data):
    from extract import Unreadable, extract

    if data.startswith(b"%PDF-"):
        try:
            return extract(io.BytesIO(data))
        except Unreadable as e:
            if e.code != "scanned":
                raise
    import scan  # loads OpenCV, which a digital PDF does not need

    return scan.read(data)


def work(data, pipe):
    from extract import Unreadable

    if hasattr(os, "setsid"):
        os.setsid()  # its own group, so that Tesseract is stopped with it
    try:
        pipe.send((200, read(data)))
    except Unreadable as e:
        pipe.send((422, {"error": e.code, "message": str(e)}))


def convert(data, timeout=TIMEOUT):
    """(status, body) of one conversion."""
    receive, send = multiprocessing.Pipe(duplex=False)
    child = multiprocessing.Process(target=work, args=(data, send), daemon=True)
    child.start()
    send.close()
    try:
        if not receive.poll(timeout):
            return 422, {"error": "too_slow", "message": "This file took too long to read. Split it and import the parts one after another."}
        return receive.recv()
    except EOFError:  # the child died without answering
        return 500, {"error": "failed", "message": "The file could not be converted."}
    finally:
        if hasattr(os, "killpg"):
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        child.kill()
        child.join()


class Handler(BaseHTTPRequestHandler):
    timeout = 60  # a client that stops sending

    def answer(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self.answer(200, {"status": "ok"})
        self.answer(404, {"error": "not_found"})

    def do_POST(self):
        if self.path.split("?")[0] != "/convert":
            return self.answer(404, {"error": "not_found"})
        length = int(self.headers.get("content-length") or 0)
        if length > MAX_UPLOAD:
            return self.answer(413, {"error": "too_large", "message": "The file is larger than the PDF converter accepts."})
        data = self.rfile.read(length)
        if not data.startswith(SIGNATURES):
            return self.answer(422, {"error": "unreadable", "message": "This file could not be read as a PDF or a photo."})
        if not SLOTS.acquire(blocking=False):
            return self.answer(503, {"error": "busy", "message": "busy"})
        try:
            self.answer(*convert(data))
        finally:
            SLOTS.release()


class Server(ThreadingHTTPServer):
    # "::" listens on IPv6 (private networks that resolve to IPv6 only) and, on Linux, IPv4 too.
    address_family = socket.AF_INET6 if ":" in HOST else socket.AF_INET


if __name__ == "__main__":
    print(f"PDF converter on {HOST}:{PORT}", flush=True)
    Server((HOST, PORT), Handler).serve_forever()
