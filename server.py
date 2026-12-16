"""Polka local studio and gallery server. Run with python3 server.py."""
import argparse
import errno
import json
import os
import uuid
import webbrowser
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen
from zipfile import ZIP_STORED, ZipFile

from studio import Library
from routes import ProjectRoutes

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / 'gallery'
MEDIA = PUBLIC / 'media'
COMMENTS = ROOT / '.private' / 'comments'
ORIGINALS = {p.name: p for p in MEDIA.glob('*/*.jpg')}


def save_comment(payload, folder):
    """Update a single, anonymous comment independently of the visitor's download list."""
    file = payload.get('file')
    text = payload.get('comment')
    key = payload.get('id')
    if not isinstance(file, str) or file not in ORIGINALS:
        raise ValueError('Unknown photo')
    if not isinstance(text, str) or len(text) > 1000 or not isinstance(key, str):
        raise ValueError('Invalid comment')
    identity = uuid.UUID(key)
    target = folder / f'{Path(file).stem}-{identity.hex}.json'
    if not text.strip():
        target.unlink(missing_ok=True)
        return
    record = {
        'updated': datetime.now(timezone.utc).isoformat(),
        'file': file,
        'comment': text.strip()
    }
    encoded = json.dumps(record, ensure_ascii=False, indent=2).encode('utf-8')
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    temp = folder / (uuid.uuid4().hex + '.tmp')
    try:
        with temp.open('xb') as stream:
            stream.write(encoded)
            stream.flush()
            os.fsync(stream.fileno())
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)


class Handler(ProjectRoutes, SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC), **kwargs)

    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'")
        super().end_headers()

    def list_directory(self, path):
        self.send_error(HTTPStatus.NOT_FOUND)

    def project_request(self):
        return urlsplit(self.path).path.startswith(('/preview/', '/g/', '/api/'))

    def do_HEAD(self):
        if self.project_request():
            return self.projects()
        return super().do_HEAD()

    def do_PUT(self):
        return self.projects()

    def do_GET(self):
        if self.project_request():
            return self.projects()
        url = urlsplit(self.path)
        if url.path != '/archive':
            return super().do_GET()
        params = parse_qs(url.query)
        names = params.get('files', [''])[0].split(',')
        if len(set(names)) != len(names) or not all(n in ORIGINALS for n in names):
            return self.send_error(HTTPStatus.BAD_REQUEST)
        kind = params.get('type', [''])[0]
        if kind not in {'all', 'favorites', *(p.parent.name for p in ORIGINALS.values())}:
            return self.send_error(HTTPStatus.BAD_REQUEST)
        flat = params.get('flat') == ['1']
        self.send_response(HTTPStatus.OK)
        self.send_header('Content-Type', 'application/zip')
        self.send_header('Content-Disposition', 'attachment; filename="ALTA-' + kind + '.zip"')
        self.end_headers()
        try:
            # ZipFile streams to the unseekable socket, without staging an archive on disk.
            with ZipFile(self.wfile, 'w', compression=ZIP_STORED, allowZip64=True) as archive:
                for name in names:
                    path = ORIGINALS[name]
                    archive.write(path, name if flat else path.relative_to(MEDIA).as_posix())
        except (BrokenPipeError, ConnectionResetError):
            return

    def do_POST(self):
        if self.project_request():
            return self.projects()
        if self.path != '/comments':
            return self.send_error(HTTPStatus.NOT_FOUND)
        if self.headers.get_content_type() != 'application/json':
            return self.send_error(HTTPStatus.UNSUPPORTED_MEDIA_TYPE)
        if self.headers.get('Origin') not in (None, 'http://' + self.headers.get('Host', '')):
            return self.send_error(HTTPStatus.FORBIDDEN)
        try:
            length = int(self.headers.get('Content-Length', 0))
            if not 0 < length <= 16_384:
                return self.send_error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError('Object required')
            save_comment(data, self.server.comment_folder)
        except (ValueError, RecursionError):
            return self.send_error(HTTPStatus.BAD_REQUEST)
        except OSError:
            return self.send_error(HTTPStatus.INTERNAL_SERVER_ERROR)
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header('Content-Length', '0')
        self.end_headers()


def serve(port, comments=COMMENTS):
    httpd = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    httpd.comment_folder = comments
    httpd.library = Library((ROOT / ".private" if comments == COMMENTS else Path(comments)) / "studio")
    return httpd


def launch(port, open_browser):
    try:
        instance = serve(port)
    except OSError as error:
        if not open_browser or error.errno != errno.EADDRINUSE:
            raise
        url = f'http://127.0.0.1:{port}/'
        try:
            with urlopen(url + 'project.js', timeout=1) as response:
                running = response.read(64 * 1024) == (PUBLIC / 'project.js').read_bytes()
        except OSError:
            running = False
        if running:
            webbrowser.open(url+"studio/")
            return
        instance = serve(0)
    with instance:
        url = f'http://127.0.0.1:{instance.server_port}/'
        print(f'Polka {url}', flush=True)
        if open_browser:
            webbrowser.open(url+"studio/")
        try:
            instance.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=4173)
    parser.add_argument('--open', action='store_true', help='Open the local preview in your browser')
    args = parser.parse_args()
    launch(args.port, args.open)
