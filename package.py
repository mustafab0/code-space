"""Create a portable server archive without local workspaces, threads or credentials."""

import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


FILES = ['start.py', 'review.py', 'workspace.py', 'feature.py', 'build.py', 'flow.py', 'comparison.py', 'dependencies.py',
         'requirements.txt', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'README.md', 'AGENT_GUIDE.md', 'MODEL.md', 'RULES.md', 'SHARED_SERVER.md', 'prompt.md', 'HANDOFF.md', 'layout.test.mjs', 'package.py']
DIRECTORIES = ['dist', 'deploy', 'docs']


def package(root: Path, output: Path) -> None:
    """Write a ZIP from the app folder to the output file path."""
    files = [root / name for name in FILES] + sorted(root.glob('test_*.py'))
    files += [path for name in DIRECTORIES for path in (root / name).rglob('*') if path.is_file() and path.relative_to(root).as_posix() not in {'dist/model.json', 'dist/sources.json'}]
    output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(output, 'w', compression=ZIP_DEFLATED) as archive:
        for path in sorted(files):
            archive.write(path, 'code-workspace/' + path.relative_to(root).as_posix())
    print(output)


if __name__ == '__main__':
    root = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=root / 'packages' / 'code-workspace.zip')
    args = parser.parse_args()
    package(root, args.output)
