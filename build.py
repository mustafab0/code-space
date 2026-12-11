"""Build a portable spatial map from source files without importing or running them."""

import argparse
import ast
import hashlib
import json
import os
from pathlib import Path
import subprocess


EXTENSIONS = {'.py', '.rs', '.ino', '.cpp', '.c', '.h', '.hpp', '.js', '.ts', '.tsx', '.jsx', '.mjs', '.go', '.java', '.cs', '.swift', '.kt', '.rb', '.sh', '.lua', '.php'}
SKIP = {'.git', '.venv', 'node_modules', 'vendor', '__pycache__', 'target', 'dist', '.workspaces', 'venv', '.mypy_cache', '.pytest_cache', '.next', 'build'}


def build(root: Path, maps: Path | None, output: Path, scopes: list[str]) -> None:
    """Read a checkout and write its map; all paths are filesystem locations."""
    maps = maps.resolve() if maps else None
    scenes: dict = {}
    sources: dict = {}
    inventory: list = []
    locations: dict = {}
    snapshots = maps.parent / 'snapshots' if maps else None
    if snapshots and snapshots.exists():
        scopes = [*scopes, str(snapshots)]

    def source(path: Path, line: int = 1) -> dict:
        resolved = path.resolve()
        key = str(resolved.relative_to(root)) if resolved.is_relative_to(root) else str(resolved)
        if snapshots and resolved.is_relative_to(snapshots):
            key = 'snapshot:' + str(resolved.relative_to(snapshots))
        if key not in sources:
            content = resolved.read_text(errors='replace')
            sources[key] = {'text': content, 'sha256': hashlib.sha256(resolved.read_bytes()).hexdigest()}
        return {'path': key, 'line': line}

    def add_scene(scene_id: str, title: str, description: str, nodes: list, src: dict | None) -> None:
        # Keep each room readable, while retaining every symbol through extra rooms.
        pages = [nodes[i:i + 8] for i in range(0, len(nodes), 8)] or [[]]
        for page, contents in enumerate(pages):
            key = scene_id if page == 0 else f'{scene_id}:page:{page + 1}'
            scenes[key] = {'id': key, 'title': title, 'description': description,
                           'source': src, 'nodes': contents, 'edges': [], 'steps': [],
                           'pages': [{'id': scene_id if i == 0 else f'{scene_id}:page:{i+1}',
                                      'name': f'{i+1}'} for i in range(len(pages))]}

    def statement_node(item: ast.AST, path: Path, prefix: str, index: int) -> dict:
        line = getattr(item, 'lineno', 1)
        key = f'{prefix}:{line}:{index}'
        src = source(path, line)
        is_def = isinstance(item, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
        if is_def:
            name = item.name
            category = 'class' if isinstance(item, ast.ClassDef) else 'function'
            summary = ast.get_docstring(item) or f'{category.capitalize()} defined in {path.name}. Open it to inspect its source structure.'
            summary = summary.split('\n\n')[0]
            body = [v for v in item.body if not (isinstance(v, ast.Expr) and isinstance(v.value, ast.Constant) and isinstance(v.value.value, str))]
        else:
            text = ast.get_source_segment(sources[src['path']]['text'], item) or ast.unparse(item)
            name = text.splitlines()[0].strip()
            category = type(item).__name__
            summary = f'{category} at line {line}. This is source structure; execution depends on inputs and branches.'
            body = []
            # Each branch keeps its own identity; this is containment, not a simulated trace.
            for field in ('body', 'orelse', 'finalbody'):
                members = getattr(item, field, [])
                if members:
                    branch_key = f'{key}:{field}'
                    children = [statement_node(v, path, branch_key, i) for i, v in enumerate(members)]
                    add_scene(branch_key, field, 'Statements in this branch, in source order.', children, src)
                    body.append({'id': branch_key, 'name': {'body': 'body', 'orelse': 'else', 'finalbody': 'finally'}[field],
                                 'kind': 'component', 'summary': 'Open this branch to inspect its statements.',
                                 'source': src, 'inside': branch_key})
            for handler in getattr(item, 'handlers', []):
                branch_key = f'{key}:except:{handler.lineno}'
                children = [statement_node(v, path, branch_key, i) for i, v in enumerate(handler.body)]
                add_scene(branch_key, 'except', 'Statements handling this exception.', children, source(path, handler.lineno))
                body.append({'id': branch_key, 'name': f'except {ast.unparse(handler.type) if handler.type else ""}',
                             'kind': 'component', 'summary': 'Exception handler.', 'source': source(path, handler.lineno), 'inside': branch_key})
        data = isinstance(item, (ast.Assign, ast.AnnAssign, ast.AugAssign))
        node = {'id': key, 'name': name, 'kind': 'data' if data else 'component',
                'summary': summary, 'source': src, 'category': category}
        if body:
            children = [statement_node(v, path, key, i) for i, v in enumerate(body)] if is_def else body
            add_scene(key, name, summary, children, src)
            node['inside'] = key
        locations.setdefault(src['path'], []).append((line, getattr(item, 'end_lineno', line), node))
        return node

    for scope in scopes:
        folder = root / scope
        if not maps and not folder.resolve().is_relative_to(root):
            raise ValueError('Source folders must be inside the workspace root.')
        if not folder.exists():
            raise FileNotFoundError(folder)
        files = []
        for directory, subfolders, names in os.walk(folder):
            subfolders[:] = sorted(name for name in subfolders if name not in SKIP and not (Path(directory) / name).is_symlink())
            files.extend(Path(directory) / name for name in sorted(names)
                         if Path(name).suffix in EXTENSIONS and not (Path(directory) / name).is_symlink())
        files.sort()
        for path in files:
            src = source(path)
            key = 'file:' + src['path']
            text = sources[src['path']]['text']
            nodes = []
            if path.suffix == '.py':
                tree = ast.parse(text, filename=str(path))
                top = [v for v in tree.body if isinstance(v, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef, ast.Assign, ast.AnnAssign))]
                nodes = [statement_node(v, path, key, i) for i, v in enumerate(top)]
            else:
                lines = text.splitlines()
                nodes = [{'id': f'{key}:lines:{start+1}', 'name': f'Lines {start+1}–{min(start+60, len(lines))}',
                          'kind': 'component', 'category': 'source section',
                          'summary': 'Source text only. Functions and execution flow have not been analyzed for this language.',
                          'source': source(path, start+1)} for start in range(0, len(lines), 60)]
            add_scene(key, path.name, 'Source structure. Open a piece to inspect it; source order is not a recorded execution.', nodes, src)
            inventory.append({'path': src['path'], 'scope': scope, 'scene': key, 'language': path.suffix[1:],
                              'sourceBytes': path.stat().st_size, 'symbols': len(nodes) if path.suffix == '.py' else 0})

    areas = []
    for path in sorted(maps.glob('*.json')) if maps else []:
        area = json.loads(path.read_text())
        areas.append({k: v for k, v in area.items() if k != 'scenes'})
        for scene in area['scenes']:
            if scene['id'] in scenes:
                raise ValueError(f'Duplicate scene {scene["id"]}')
            scenes[scene['id']] = scene
            for item in [scene, *scene['nodes'], *scene.get('steps', [])]:
                src = item.get('source')
                if not src:
                    continue
                actual = snapshots / src['path'][9:] if src['path'].startswith('snapshot:') else Path(src['path'])
                if not actual.is_absolute():
                    actual = root / actual
                normalized = source(actual, src.get('line', 1))
                src.update(normalized)
                if not 1 <= src['line'] <= max(1, len(sources[src['path']]['text'].splitlines())):
                    raise ValueError(f'Source line outside file: {src}')
                if item in scene['nodes'] and item.get('kind') != 'data' and not item.get('inside'):
                    matches = [(end-start, n) for start, end, n in locations.get(src['path'], [])
                               if start <= src['line'] <= end and n.get('inside')]
                    if matches:
                        item['inside'] = min(matches, key=lambda pair: pair[0])[1]['inside']
    for scene in scenes.values():
        ids = [n['id'] for n in scene['nodes']]
        if len(ids) != len(set(ids)):
            raise ValueError(f'Duplicate nodes in {scene["id"]}')
        for n in scene['nodes']:
            if n.get('inside') and n['inside'] not in scenes:
                raise ValueError(f'Unknown scene {n["inside"]}')
            if any(not isinstance(n.get(flag, False), bool) for flag in ('subscriber', 'publisher', 'rpc')):
                raise ValueError(f'subscriber, publisher and rpc on {n["id"]} must be true or false')
        for edge in scene.get('edges', []):
            if edge['from'] not in ids or edge['to'] not in ids:
                raise ValueError(f'Unknown edge endpoint: {edge}')
        for step in scene.get('steps', []):
            if step['node'] not in ids:
                raise ValueError(f'Unknown step node: {step}')
    if not inventory and not areas:
        raise ValueError('No supported source files or authored maps found in the selected folders.')
    if not areas:
        folders: dict[str, dict[str, dict]] = {'.': {}}
        for item in inventory:
            path = Path(item['path'])
            parent = str(path.parent)
            folders.setdefault(parent, {})[path.name] = {
                'id': item['scene'], 'name': path.name, 'kind': 'component', 'category': 'file',
                'summary': f"{item['language']} source · {item['sourceBytes']} bytes. Open to inspect its contents.",
                'inside': item['scene'], 'source': {'path': item['path'], 'line': 1}}
            while parent != '.':
                directory = Path(parent)
                outer = str(directory.parent)
                folders.setdefault(outer, {})[directory.name] = {
                    'id': 'folder:' + parent, 'name': directory.name, 'kind': 'component', 'category': 'folder',
                    'summary': 'Open this folder to explore its files and subfolders.', 'inside': 'folder:' + parent}
                parent = outer
        for path, children in folders.items():
            add_scene('folder:' + path, root.name if path == '.' else path,
                      'Repository structure. Open a folder or file to explore. Connections and runtime behavior have not been inferred.',
                      [children[name] for name in sorted(children)], None)
        areas = [{'id': 'folder:.', 'title': root.name, 'description': 'Repository structure.'}]
    revision = subprocess.run(['git', '-C', str(root), 'rev-parse', 'HEAD'], capture_output=True, text=True).stdout.strip() or 'unversioned'
    model = {'version': 1, 'title': 'Code workspace', 'root': str(root), 'revision': revision,
             'areas': areas,
             'scenes': list(scenes.values()), 'inventory': inventory,
             'coverage': {'files': len(inventory), 'scenes': len(scenes), 'walkthroughs': sum(bool(s.get('steps')) for s in scenes.values())}}
    output.mkdir(parents=True, exist_ok=True)
    (output / 'model.json').write_text(json.dumps(model, separators=(',', ':')))
    (output / 'sources.json').write_text(json.dumps(sources, separators=(',', ':')))
    print(json.dumps(model['coverage']))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path, help='Checkout to inspect; never imported or executed.')
    parser.add_argument('--maps', type=Path, help='Optional folder containing authored area JSON files.')
    parser.add_argument('--output', type=Path, default=Path(__file__).parent / 'output')
    parser.add_argument('--scope', action='append', help='Repository-relative folder; repeat to include several.')
    args = parser.parse_args()
    build(args.root.resolve(), args.maps, args.output, args.scope or ['.'])
