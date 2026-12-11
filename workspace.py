"""Build and retain source maps for local folders and GitHub repositories."""

from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from urllib.parse import unquote, urlsplit
from uuid import uuid4
from threading import Lock
from typing import Any

from feature import build_feature, resolve


def validate_map(data: dict[str, Any]) -> None:
    """Check map structure, scene links, ports and embedded source text."""
    def objects(value: Any, name: str) -> list[dict[str, Any]]:
        if not isinstance(value, list) or any(not isinstance(item, dict) for item in value):
            raise ValueError(f'{name} must be an array of objects.')
        return value

    if type(data.get('version')) is not int or data['version'] != 1 or not data.get('areas'):
        raise ValueError('Expected a version 1 map with areas and scenes.')
    scenes = objects(data.get('scenes'), 'Scenes')
    areas = objects(data.get('areas'), 'Areas')
    ids = set()
    for scene in scenes:
        key = scene.get('id')
        if not isinstance(key, str) or not key or key in ids:
            raise ValueError('Scene IDs must be nonempty and unique.')
        ids.add(key)
        objects(scene.get('nodes'), f'Nodes in {key}')
    for scene in scenes:
        nodes = set()
        for node in scene['nodes']:
            key = node.get('id')
            if not isinstance(key, str) or not key or key in nodes:
                raise ValueError(f'Object IDs must be nonempty and unique in {scene["id"]}.')
            nodes.add(key)
            if node.get('inside') and (not isinstance(node['inside'], str) or node['inside'] not in ids):
                raise ValueError(f'Missing interior {node["inside"]}.')
            if any(not isinstance(node.get(flag, False), bool) for flag in ('subscriber', 'publisher', 'rpc')):
                raise ValueError(f'subscriber, publisher and rpc on {key} must be true or false.')
            ports = set()
            for port in objects(node.get('ports') or [], f'Ports on {key}'):
                name, direction, kind = port.get('name'), port.get('direction'), port.get('kind') or 'data'
                if not isinstance(name, str) or not name or direction not in ('in', 'out') or kind not in ('call', 'data'):
                    raise ValueError(f'Invalid port on {key}.')
                identity = (direction, kind, name)
                if identity in ports:
                    raise ValueError(f'Duplicate port {name} on {key}.')
                ports.add(identity)
        for edge in objects(scene.get('edges') or [], f'Edges in {scene["id"]}'):
            # A flowchart's plain next-step arrows need no label.
            if edge.get('kind') not in (('control',) if scene.get('view') == 'flowchart' else ('call', 'data')) or not (edge.get('topic') or edge.get('label') or scene.get('view') == 'flowchart'):
                raise ValueError(f'Invalid connection in {scene["id"]}.')
            if any(not isinstance(edge.get(key), str) or edge[key] not in nodes for key in ('from', 'to')):
                raise ValueError(f'Broken connection in {scene["id"]}.')
        for step in objects(scene.get('steps') or [], f'Steps in {scene["id"]}'):
            if not isinstance(step.get('node'), str) or step['node'] not in nodes:
                raise ValueError(f'Broken walkthrough in {scene["id"]}.')
    for area in areas:
        if not isinstance(area.get('id'), str) or area['id'] not in ids:
            raise ValueError(f'Missing area {area.get("id")}.')
    sources = data.get('sources', {})
    if not isinstance(sources, dict) or any(not isinstance(value, dict) or not isinstance(value.get('text'), str) for value in sources.values()):
        raise ValueError('Sources must map file paths to objects containing text.')
    if 'title' in data and not isinstance(data['title'], str):
        raise ValueError('Map title must be text.')


class Workspaces:
    """Keep each imported workspace in its own directory under the cache path."""

    def __init__(self, cache: Path) -> None:
        self.cache = cache.resolve()
        self.cache.mkdir(parents=True, exist_ok=True)
        self.executor = ThreadPoolExecutor(max_workers=1)
        self.import_lock = Lock()
        for item in self.list():
            if item['status'] in ('queued', 'cloning', 'building', 'comparing'):
                self.write({**item, 'status': 'error', 'error': 'The server stopped during this build. Open the workspace again to retry.'})

    def directory(self, identifier: str) -> Path:
        if not re.fullmatch(r'[a-f0-9]{32}', identifier):
            raise ValueError('Invalid workspace ID.')
        return self.cache / identifier

    def read(self, identifier: str) -> dict:
        return json.loads((self.directory(identifier) / 'status.json').read_text())

    def list(self) -> list[dict]:
        return [json.loads(path.read_text()) for path in sorted(self.cache.glob('*/status.json'), key=lambda p: p.stat().st_mtime, reverse=True)]

    def write(self, item: dict) -> None:
        folder = self.directory(item['id'])
        temporary = folder / 'status.tmp'
        temporary.write_text(json.dumps(item))
        temporary.replace(folder / 'status.json')

    def import_map(self, data: dict[str, Any], filename: str = 'map.json') -> dict:
        """Save an uploaded map; an existing imported title keeps its workspace ID.

        data is the complete map, including optional source text. filename is
        the display name used when the map has no title, never a storage path.
        """
        validate_map(data)
        filename = filename.replace('\\', '/').rsplit('/', 1)[-1] or 'map.json'
        name = data.get('title') or filename
        sources = data.get('sources', {})
        model = {key: value for key, value in data.items() if key != 'sources'}
        with self.import_lock:
            existing = next((item for item in self.list() if item['location'].startswith('imported:') and item['name'] == name), None)
            item: dict[str, Any] = {'id': existing['id'] if existing else uuid4().hex, 'name': name,
                    'location': f'imported:{filename}', 'status': 'ready',
                    'coverage': {'files': len(sources), 'scenes': len(data['scenes']),
                                 'walkthroughs': sum(bool(scene.get('steps')) for scene in data['scenes'])}}
            folder = self.directory(item['id'])
            folder.mkdir(exist_ok=True)
            for target, value in [('sources', sources), ('model', model)]:
                temporary = folder / f'{target}.tmp'
                temporary.write_text(json.dumps(value, ensure_ascii=False))
                temporary.replace(folder / f'{target}.json')
            self.write(item)
        return item

    def create(self, location: str, branch: str = '', base: str = '') -> dict:
        """Queue a repository map or committed feature comparison.

        location is a local folder or GitHub repository/branch/PR URL.
        branch selects a Git ref; base optionally overrides its comparison branch.
        """
        if not isinstance(location, str) or not location.strip():
            raise ValueError('Enter a local folder or GitHub repository URL.')
        if not isinstance(branch, str) or not isinstance(base, str):
            raise ValueError('Branch and base must be text.')
        branch, base = branch.strip(), base.strip()
        location = location.strip()
        pull = None
        if location.startswith('github.com/'):
            location = 'https://' + location
        remote = '://' in location
        if remote:
            url = urlsplit(location)
            match = re.fullmatch(r'/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)(?:/(tree|pull)/(.+?))?/?', unquote(url.path))
            if url.scheme != 'https' or url.netloc != 'github.com' or url.query or url.fragment or not match:
                raise ValueError('Use a GitHub repository, branch (/tree/...), or pull-request (/pull/123) URL.')
            owner, repository, kind, suffix = match.groups()
            if kind == 'tree':
                if branch and branch != suffix:
                    raise ValueError('The URL branch and Branch field disagree.')
                branch = suffix
            elif kind == 'pull':
                if not re.fullmatch(r'\d+(?:/files)?', suffix):
                    raise ValueError('Use a pull-request URL such as /pull/123.')
                if branch:
                    raise ValueError('Leave Branch empty when opening a pull request.')
                pull = int(suffix.split('/')[0])
            location = f'https://github.com/{owner}/{repository.removesuffix(".git")}'
            name = repository.removesuffix('.git')
        else:
            root = Path(location).expanduser().resolve()
            if not root.is_dir():
                # A pasted /repository/branch path can identify a Git ref rather than a directory.
                found = False
                for parent in root.parents:
                    if not parent.is_dir():
                        continue
                    candidate = str(root.relative_to(parent))
                    try:
                        resolve(parent, candidate)
                    except ValueError:
                        continue
                    if branch and branch != candidate:
                        raise ValueError('The path branch and Branch field disagree.')
                    root, branch, found = parent, candidate, True
                    break
                if not found:
                    raise ValueError(f'Folder or branch not found on this server: {root}')
            location, name = str(root), root.name
        for ref in (branch, base):
            if ref and (ref.startswith('-') or not re.fullmatch(r'[A-Za-z0-9_./-]+', ref)):
                raise ValueError('Enter a branch name or commit ID without revision operators.')
        item: dict[str, Any] = {'id': uuid4().hex, 'name': name + (f' · {branch}' if branch else f' · PR #{pull}' if pull else ''),
                'location': location, 'branch': branch, 'base': base, 'pull': pull, 'status': 'queued'}
        self.directory(item['id']).mkdir()
        self.write(item)
        self.executor.submit(self.generate, item.copy(), remote)
        return item

    def rebuild(self, identifier: str) -> dict:
        """Queue a fresh build of a saved repository or feature workspace under the same ID.

        Comments stay attached because they are keyed to the ID. Imported maps
        have no location to rebuild from and raise ValueError.
        """
        item = self.read(identifier)
        if item['location'].startswith('imported:'):
            raise ValueError('Imported maps have no location to rebuild from; upload the map again.')
        item = {key: item.get(key) for key in ('id', 'name', 'location', 'branch', 'base', 'pull')} | {'status': 'queued'}
        self.write(item)
        self.executor.submit(self.refresh, item.copy())
        return item

    def refresh(self, item: dict) -> None:
        # Builds create their clone and snapshot folders, so clear the previous ones first.
        for name in ('git', 'files', 'repo'):
            shutil.rmtree(self.directory(item['id']) / name, ignore_errors=True)
        self.generate(item, '://' in item['location'])

    def generate(self, item: dict, remote: bool) -> None:
        folder = self.directory(item['id'])
        try:
            if item.get('branch') or item.get('base') or item.get('pull'):
                item['status'] = 'comparing'; self.write(item)
                model = build_feature(item, folder)
                item.update(status='ready', coverage=model['coverage'], revision=model['revision'], name=model['title'])
                self.write(item)
                return
            root = folder / 'repo' if remote else Path(item['location'])
            if remote:
                item['status'] = 'cloning'; self.write(item)
                subprocess.run(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', 'clone', '--depth', '1', '--no-recurse-submodules', '--', item['location'], str(root)],
                               check=True, capture_output=True, text=True, timeout=180,
                               env={**os.environ, 'GIT_TERMINAL_PROMPT': '0', 'GIT_LFS_SKIP_SMUDGE': '1'})
            item['status'] = 'building'; self.write(item)
            subprocess.run([sys.executable, str(Path(__file__).with_name('build.py')), str(root), '--output', str(folder)],
                           check=True, capture_output=True, text=True, timeout=300)
            model = json.loads((folder / 'model.json').read_text())
            model.update(title=item['name'], origin=item['location'], workspaceId=item['id'])
            model['areas'][0]['title'] = item['name']
            next(scene for scene in model['scenes'] if scene['id'] == 'folder:.')['title'] = item['name']
            (folder / 'model.json').write_text(json.dumps(model, separators=(',', ':')))
            item.update(status='ready', coverage=model['coverage'], revision=model['revision'])
        except subprocess.CalledProcessError as error:
            item.update(status='error', error=(error.stderr or error.stdout or str(error))[-3000:])
        except subprocess.TimeoutExpired:
            item.update(status='error', error='The clone or map build timed out. Try a smaller local folder.')
        except Exception as error:
            # Failed background jobs must finish visibly so the viewer can stop polling.
            item.update(status='error', error=str(error))
        self.write(item)
