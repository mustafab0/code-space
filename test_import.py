from contextlib import contextmanager
from http.server import ThreadingHTTPServer
import json
from threading import Thread

import requests

from start import ExplorerHandler
from workspace import Workspaces


@contextmanager
def running_server(cache):
    store = Workspaces(cache)

    class Handler(ExplorerHandler):
        workspaces = store

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'
        finally:
            server.shutdown()
            thread.join()
            store.executor.shutdown(wait=True)


def test_uploaded_map_survives_restart_and_replaces_only_its_own_title(tmp_path):
    cache = tmp_path / 'workspaces'
    built = cache / ('a' * 32)
    built.mkdir(parents=True)
    built_status = {'id': built.name, 'name': 'Control stack', 'location': '/a/repository', 'status': 'ready'}
    (built / 'status.json').write_text(json.dumps(built_status))
    data = {'version': 1, 'title': 'Control stack', 'custom': {'keep': True},
            'areas': [{'id': 'stack', 'title': 'Stack'}],
            'scenes': [{'id': 'stack', 'view': 'flowchart',
                        'nodes': [{'id': 'n', 'level': 5}, {'id': 'exit', 'category': 'return'}],
                        'edges': [{'from': 'n', 'to': 'exit', 'kind': 'control', 'label': 'Yes'}],
                        'levels': [{'level': 5, 'name': 'Application', 'host': True}],
                        'steps': [{'node': 'n', 'source': {'path': 'main.py', 'line': 1}}]}],
            'sources': {'main.py': {'text': 'pass\n' + '# source\n' * 40000, 'custom': 'preserved'}}}
    with running_server(cache) as url:
        response = requests.post(url + '/api/maps', json=data, headers={'X-Map-Filename': 'control.json'}, timeout=10)
        assert response.status_code == 200, response.text
        item = response.json()
        assert item['location'] == 'imported:control.json'
        assert item['coverage'] == {'files': 1, 'scenes': 1, 'walkthroughs': 1}
        assert item['status'] == 'ready'
        base = url + '/api/workspaces/' + item['id']
        assert requests.get(base + '/model.json', timeout=10).json() == {key: value for key, value in data.items() if key != 'sources'}
        assert requests.get(base + '/sources.json', timeout=10).json() == data['sources']
        data['sources']['main.py']['text'] = 'updated source'
        updated = requests.post(url + '/api/maps', json=data, timeout=10).json()
        assert updated['id'] == item['id']
        before = {path: path.read_bytes() for path in cache.rglob('*') if path.is_file()}
        invalid = requests.post(url + '/api/maps', json={'version': 2}, timeout=10)
        assert invalid.status_code == 400
        assert 'version 1' in invalid.json()['error']
        assert before == {path: path.read_bytes() for path in cache.rglob('*') if path.is_file()}
    with running_server(cache) as url:
        items = requests.get(url + '/api/workspaces', timeout=10).json()
        assert len(items) == 2
        assert built_status in items
        assert requests.get(url + '/api/workspaces/' + item['id'] + '/sources.json', timeout=10).json() == data['sources']
