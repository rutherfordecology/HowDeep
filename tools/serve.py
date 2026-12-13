"""A local server for trying HowDeep out: like python -m http.server, but it can send part of a file, which the survey COGs in
surveys/ need (GitHub Pages can too). Usage: python tools/serve.py [port] [name=folder ...], each folder served at /name/."""
import os, re, sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 7875
MORE = dict(a.split('=', 1) for a in sys.argv[2:])
class H(SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def __init__(self, *a): super().__init__(*a, directory=ROOT)
    def translate_path(self, path):
        p = super().translate_path(path); rel = os.path.relpath(p, ROOT).split(os.sep)
        return os.path.join(MORE[rel[0]], *rel[1:]) if rel[0] in MORE else p
    def do_GET(self):
        m, p = re.match(r'bytes=(\d+)-(\d*)$', self.headers.get('Range', '')), self.translate_path(self.path)
        if not m or not os.path.isfile(p): return super().do_GET()
        size = os.path.getsize(p); a = int(m[1]); b = min(int(m[2] or size), size - 1)
        if a > b: self.send_error(416); return
        self.send_response(206); self.send_header('Content-Type', self.guess_type(p)); self.send_header('Content-Length', str(b - a + 1))
        self.send_header('Content-Range', 'bytes %d-%d/%d' % (a, b, size)); self.end_headers()
        with open(p, 'rb') as f: f.seek(a); self.wfile.write(f.read(b - a + 1))
    def end_headers(self): self.send_header('Cache-Control', 'no-cache'); super().end_headers()
    def log_message(self, *a): pass
ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
