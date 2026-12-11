"""Open the local code explorer without running code from the mapped repositories."""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from comparison import visual_comparison
from review import DATABASE, initialize, read, save
from workspace import Workspaces


class ExplorerHandler(SimpleHTTPRequestHandler):
    """Serve the viewer and save its local selections and comments."""

    database: Path = DATABASE
    workspaces: Workspaces

    def end_headers(self) -> None:
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def respond(self, status: int, value: Any) -> None:
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        documents = {'/guide': 'SHARED_SERVER.md', '/prompt.md': 'prompt.md', '/MODEL.md': 'MODEL.md', '/RULES.md': 'RULES.md'}
        if self.path in documents:
            body = Path(__file__).with_name(documents[self.path]).read_bytes()
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.path == '/api/workspaces':
            self.respond(200, self.workspaces.list())
        elif self.path.startswith('/api/workspaces/'):
            parts = self.path.split('/')
            try:
                if len(parts) == 4:
                    self.respond(200, self.workspaces.read(parts[3]))
                elif len(parts) == 5 and parts[4] == 'comparison.json':
                    folder = self.workspaces.directory(parts[3])
                    self.respond(200, visual_comparison(json.loads((folder / 'model.json').read_text()), json.loads((folder / 'sources.json').read_text())))
                elif len(parts) == 5 and parts[4] in ('model.json', 'sources.json'):
                    path = self.workspaces.directory(parts[3]) / parts[4]
                    body = path.read_bytes()
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json')
                    self.send_header('Content-Length', str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                else:
                    self.respond(404, {'error': 'Unknown workspace endpoint.'})
            except (ValueError, FileNotFoundError) as error:
                self.respond(404, {'error': str(error)})
        elif self.path == '/api/review':
            self.respond(200, read(self.database))
        else:
            super().do_GET()

    def do_POST(self) -> None:
        parts = self.path.split('/')
        action = 'rebuild' if len(parts) == 5 and parts[:3] == ['', 'api', 'workspaces'] and parts[4] == 'rebuild' else \
            {'/api/selection': 'selection', '/api/comments': 'comment', '/api/replies': 'reply', '/api/workspaces': 'workspace', '/api/maps': 'map'}.get(self.path)
        if action is None:
            self.respond(404, {'error': 'Unknown endpoint.'})
            return
        host = self.headers.get('Host', '')
        if host.split(':')[0] not in ('localhost', '127.0.0.1') or self.headers.get('Origin', f'http://{host}') != f'http://{host}':
            self.respond(403, {'error': 'Local, same-origin requests only.'})
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            limit = 64 * 1024 * 1024 if action == 'map' else 262144
            if not 0 < length <= limit or self.headers.get('Content-Type', '').split(';')[0] != 'application/json':
                raise ValueError('Send application/json up to 64 MiB.' if action == 'map' else 'Send JSON up to 256 KiB.')
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError('Expected a JSON object.')
            if action == 'map':
                self.respond(200, self.workspaces.import_map(payload, unquote(self.headers.get('X-Map-Filename', 'map.json'))))
            elif action == 'rebuild':
                self.respond(202, self.workspaces.rebuild(parts[3]))
            elif action == 'workspace':
                self.respond(202, self.workspaces.create(payload.get('location', ''), payload.get('branch', ''), payload.get('base', '')))
            else:
                self.respond(200, save(self.database, action, payload))
        except (ValueError, TypeError, FileNotFoundError) as error:
            self.respond(400, {'error': str(error)})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8766, help='Local HTTP port number.')
    parser.add_argument('--review-db', type=Path, default=DATABASE, help='Filesystem path for local review storage.')
    parser.add_argument('--workspace-dir', type=Path, default=Path(__file__).parent / '.workspaces', help='Directory for saved workspace maps and cloned repositories.')
    args = parser.parse_args()
    handler = partial(ExplorerHandler, directory=str(Path(__file__).parent / 'dist'))
    with ThreadingHTTPServer(('127.0.0.1', args.port), handler) as server:
        ExplorerHandler.workspaces = Workspaces(args.workspace_dir)
        ExplorerHandler.database = args.review_db.resolve()
        initialize(ExplorerHandler.database)
        print(f'Code workspace: http://127.0.0.1:{server.server_port}', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
