"""Read selected code and comments, or leave a reply for the local explorer."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
from typing import Any
from uuid import uuid4

import requests


DATABASE = Path(__file__).parent / '.review.sqlite3'


def initialize(path: Path) -> None:
    """Create the local review store at the supplied filesystem path."""
    with sqlite3.connect(path) as db:
        db.executescript('''
            CREATE TABLE IF NOT EXISTS selection (id INTEGER PRIMARY KEY, context TEXT, updated TEXT);
            CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, context TEXT, body TEXT, created TEXT);
            CREATE TABLE IF NOT EXISTS replies (id TEXT PRIMARY KEY, comment_id TEXT REFERENCES comments(id), body TEXT, created TEXT);
        ''')


def read(path: Path) -> dict[str, Any]:
    """Read the last selection and every comment with its replies."""
    if not path.exists():
        return {'selection': None, 'comments': []}
    with sqlite3.connect(path.as_uri() + '?mode=ro', uri=True) as db:
        db.row_factory = sqlite3.Row
        selected = db.execute('SELECT context, updated FROM selection WHERE id=1').fetchone()
        comments = []
        for row in db.execute('SELECT * FROM comments ORDER BY created, rowid'):
            item = dict(row)
            item['context'] = json.loads(item['context'])
            item['replies'] = [dict(reply) for reply in db.execute('SELECT * FROM replies WHERE comment_id=? ORDER BY created, rowid', (item['id'],))]
            comments.append(item)
    return {'selection': {'context': json.loads(selected['context']), 'updated': selected['updated']} if selected else None, 'comments': comments}


def save(path: Path, action: str, payload: dict[str, Any]) -> dict[str, str]:
    """Save a selection, user comment or assistant reply; text is never executed."""
    now = datetime.now(timezone.utc).isoformat()
    context = payload.get('context')
    if action in ('selection', 'comment'):
        if not isinstance(context, dict) or not isinstance(context.get('key'), str) or not context.get('scene'):
            raise ValueError('A selected object or view is required.')
    if action in ('comment', 'reply'):
        body = payload.get('body')
        if not isinstance(body, str) or not body.strip() or len(body) > 20000:
            raise ValueError('Write a comment or reply of 1–20000 characters.')
    with sqlite3.connect(path) as db:
        db.execute('PRAGMA foreign_keys=ON')
        if action == 'selection':
            db.execute('INSERT INTO selection VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET context=excluded.context, updated=excluded.updated', (json.dumps(context), now))
            return {'saved': now}
        identifier = str(uuid4())
        if action == 'comment':
            db.execute('INSERT INTO comments VALUES (?,?,?,?)', (identifier, json.dumps(context), body.strip(), now))
        elif action == 'reply':
            comment_id = payload.get('comment_id')
            if not db.execute('SELECT 1 FROM comments WHERE id=?', (comment_id,)).fetchone():
                raise ValueError('Comment not found.')
            db.execute('INSERT INTO replies VALUES (?,?,?,?)', (identifier, comment_id, body.strip(), now))
        else:
            raise ValueError('Unknown review action.')
    return {'id': identifier, 'saved': now}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    location = parser.add_mutually_exclusive_group()
    location.add_argument('--database', type=Path, default=DATABASE)
    location.add_argument('--server', help='Shared server URL reached through your SSH tunnel.')
    sub = parser.add_subparsers(dest='action', required=True)
    sub.add_parser('read', help='Read selection, comments and replies as JSON.')
    reply = sub.add_parser('reply', help='Attach an assistant reply to an existing comment.')
    reply.add_argument('comment_id')
    reply.add_argument('--body-file', type=Path, required=True)
    args = parser.parse_args()
    payload = {'comment_id': args.comment_id, 'body': args.body_file.read_text()} if args.action == 'reply' else None
    if args.server:
        url = args.server.rstrip('/')
        response = requests.get(url + '/api/review', timeout=30) if args.action == 'read' else requests.post(url + '/api/replies', json=payload, timeout=30)
        response.raise_for_status()
        result = response.json()
    else:
        result = read(args.database.resolve()) if args.action == 'read' else save(args.database.resolve(), 'reply', payload)
    print(json.dumps(result, indent=2))
