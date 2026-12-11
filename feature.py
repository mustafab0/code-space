"""Map committed feature changes and static call sites without checking out code."""

import ast
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

import requests

from build import EXTENSIONS, build
from dependencies import dependencies, review_order
import flow


def git(repo: Path, *args: str) -> str:
    """Run literal Git arguments in the repository path, with hooks disabled."""
    return subprocess.run(
        [
            "git",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
            "-C",
            str(repo),
            *args,
        ],
        check=True,
        capture_output=True,
        text=True,
        errors="replace",
        timeout=180,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_LFS_SKIP_SMUDGE": "1"},
    ).stdout


def resolve(repo: Path, branch: str) -> str:
    """Resolve a local or origin branch name to an immutable commit ID."""
    for ref in (f"refs/heads/{branch}", f"refs/remotes/origin/{branch}", branch):
        try:
            return git(
                repo, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}"
            ).strip()
        except subprocess.CalledProcessError:
            continue
    raise ValueError(f"Branch or commit not found: {branch}")


def default_base(repo: Path) -> str:
    try:
        return (
            git(repo, "symbolic-ref", "refs/remotes/origin/HEAD")
            .strip()
            .removeprefix("refs/remotes/")
        )
    except subprocess.CalledProcessError:
        for name in ("main", "master"):
            try:
                resolve(repo, name)
                return name
            except ValueError:
                continue
    raise ValueError("Enter a base branch to compare against.")


def pull_request(origin: str, number: int) -> dict:
    """Read a GitHub PR's author description and pinned base/head commits."""
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    if not token and shutil.which("gh"):
        auth = subprocess.run(
            ["gh", "auth", "token"], capture_output=True, text=True, timeout=15
        )
        if auth.returncode == 0:
            token = auth.stdout.strip()
    headers = {"Accept": "application/vnd.github+json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    response = requests.get(
        f"https://api.github.com/repos/{origin.removeprefix('https://github.com/')}/pulls/{number}",
        headers=headers,
        timeout=30,
    )
    if not response.ok:
        raise ValueError(
            f"GitHub could not read PR #{number} (HTTP {response.status_code}). Check the URL and GitHub access."
        )
    return response.json()


def prepare(item: dict, folder: Path) -> tuple[Path, str, str, dict | None]:
    """Read local Git objects or fetch GitHub objects into a private bare cache."""
    origin, branch, base = item["location"], item.get("branch"), item.get("base")
    pr = pull_request(origin, item["pull"]) if item.get("pull") else None
    if origin.startswith("https://github.com/"):
        repo = folder / "git"
        repo.mkdir()
        git(repo, "init", "--bare")
        git(repo, "remote", "add", "origin", origin)
        if not base:
            if pr:
                base = pr["base"]["ref"]
            else:
                refs = git(repo, "ls-remote", "--symref", "origin", "HEAD")
                match = re.search(r"ref: refs/heads/(.+)\tHEAD", refs)
                if not match:
                    raise ValueError(
                        "Cannot determine the repository default branch; enter a base branch."
                    )
                base = match.group(1)
        head_ref = pr["head"]["sha"] if pr else f"refs/heads/{branch or base}"
        base_ref = (
            pr["base"]["sha"] if pr and not item.get("base") else f"refs/heads/{base}"
        )
        git(
            repo,
            "fetch",
            "--filter=blob:none",
            "--no-tags",
            "origin",
            f"+{base_ref}:refs/heads/base",
            f"+{head_ref}:refs/heads/feature",
        )
        head = resolve(repo, "feature")
        base_sha = resolve(repo, "base")
        if pr:
            branch = pr["head"]["ref"]
    else:
        repo = Path(origin)
        branch = branch or "HEAD"
        base = base or default_base(repo)
        head, base_sha = resolve(repo, branch), resolve(repo, base)
    item.update(branch=branch, base=base)
    return repo, head, base_sha, pr


def changes(repo: Path, before: str, head: str) -> list[dict]:
    fields = iter(
        git(repo, "diff", "--name-status", "-z", "-M", before, head).split("\0")[:-1]
    )
    result = []
    for status in fields:
        old = path = next(fields)
        if status.startswith(("R", "C")):
            path = next(fields)
        patch = git(
            repo,
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--unified=3",
            before,
            head,
            "--",
            old,
            path,
        )
        result.append({"status": status, "path": path, "oldPath": old, "patch": patch})
    return result


def changed_lines(patch: str) -> Counter[int]:
    """Count added and removed lines per head line; a removal counts where it was."""
    lines, current = Counter(), 0
    for text in patch.splitlines():
        match = re.match(r"@@ -\d+(?:,\d+)? \+(\d+)", text)
        if match:
            current = int(match.group(1))
        elif text.startswith("+") and not text.startswith("+++"):
            lines[max(1, current)] += 1
            current += 1
        elif text.startswith("-") and not text.startswith("---"):
            lines[max(1, current)] += 1
        elif text.startswith(" "):
            current += 1
    return lines


def symbols(text: str, path: str) -> dict[str, ast.AST]:
    found = {}

    def visit(body: list, parent: str = "") -> None:
        for node in body:
            if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                name = parent + node.name
                found[name] = node
                visit(node.body, name + ".")

    visit(ast.parse(text, filename=path).body)
    return found


def build_feature(item: dict, folder: Path) -> dict:
    """Save a feature map and its source evidence in the cache folder.

    item supplies the repository location, branch/base or PR, and workspace ID.
    """
    repo, head, base, pr = prepare(item, folder)
    ancestor = git(repo, "merge-base", base, head).strip()
    files = changes(repo, ancestor, head)
    if not files:
        raise ValueError(
            "No feature changes since the common ancestor of these branches."
        )
    log = git(repo, "log", "--format=%H%x00%s", f"{ancestor}..{head}")
    commits = [
        dict(zip(("sha", "subject"), line.split("\0", 1))) for line in log.splitlines()
    ]
    title = pr["title"] if pr else item["branch"]
    intent = (
        pr.get("body") or "(No PR description provided.)"
        if pr
        else "\n".join(c["subject"] for c in commits)
    )
    sources, after, before_text = {}, {}, {}
    tree = set(git(repo, "ls-tree", "-r", "--name-only", head).splitlines())

    def snapshot(path: str, revision: str, key: str) -> str | None:
        raw = subprocess.run(
            ["git", "-C", str(repo), "show", f"{revision}:{path}"],
            check=True,
            capture_output=True,
            timeout=180,
        ).stdout
        if b"\0" in raw:
            return None
        text = raw.decode("utf-8", errors="replace")
        sources[key] = {"text": text, "sha256": hashlib.sha256(raw).hexdigest()}
        return text

    root = folder / "files"
    root.mkdir()
    supported = False
    for entry in files:
        path = entry["path"]
        if not entry["status"].startswith("A"):
            before_text[path] = snapshot(entry["oldPath"], ancestor, "before:" + path)
        if not entry["status"].startswith("D"):
            after[path] = snapshot(path, head, path)
            target = root / path
            if not target.resolve().is_relative_to(root):
                raise ValueError(f"Source path escapes the snapshot: {path}")
            if after[path] is not None and target.suffix in EXTENSIONS:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(after[path])
                supported = True
        entry["beforeSource"] = (
            "before:" + path if before_text.get(path) is not None else None
        )
        entry["afterSource"] = path if after.get(path) is not None else None
    if supported:
        build(root, None, folder, ["."])
        model = json.loads((folder / "model.json").read_text())
    else:
        model = {"version": 1, "scenes": [], "inventory": [], "coverage": {}}
    original = {
        (n.get("source", {}).get("path"), n.get("source", {}).get("line")): n.get(
            "inside"
        )
        for scene in model["scenes"]
        for n in scene["nodes"]
        if n.get("inside") and n.get("source")
    }
    generated = []
    original_scene_ids = {scene["id"] for scene in model["scenes"]}
    inventory = []

    def scene(
        key: str, name: str, description: str, nodes: list, edges: list | None = None
    ) -> str:
        pages = [nodes[i : i + 8] for i in range(0, len(nodes), 8)] or [[]]
        refs = [
            {"id": key if i == 0 else f"{key}:page:{i + 1}", "name": str(i + 1)}
            for i in range(len(pages))
        ]
        for i, group in enumerate(pages):
            ids = {n["id"] for n in group}
            generated.append(
                {
                    "id": refs[i]["id"],
                    "title": name,
                    "description": description,
                    "nodes": group,
                    "edges": [
                        e for e in edges or [] if e["from"] in ids and e["to"] in ids
                    ],
                    "steps": [],
                    "pages": refs,
                }
            )
        return key

    parsed, module_imports = {}, {}

    def definitions(path: str) -> dict:
        if path not in parsed:
            text = (
                sources[path]["text"] if path in sources else snapshot(path, head, path)
            )
            parsed[path] = (
                symbols(text, path) if text is not None and path.endswith(".py") else {}
            )
        return parsed[path]

    def target_for(call: ast.Call, path: str, owner: str) -> tuple[str, str] | None:
        name = ast.unparse(call.func)
        local = (
            name.replace("self.", owner.rsplit(".", 1)[0] + ".", 1)
            if name.startswith("self.") and "." in owner
            else name
        )
        if local in definitions(path):
            return path, local
        if path not in module_imports:
            module_imports[path] = ast.parse(sources[path]["text"]).body
        imports = module_imports[path]
        for node in imports:
            if not isinstance(node, ast.ImportFrom):
                continue
            parts = path.removesuffix(".py").split("/")[:-1]
            module = (parts[: len(parts) - node.level + 1] if node.level else []) + (
                node.module or ""
            ).split(".")
            for alias in node.names:
                if name != (alias.asname or alias.name):
                    continue
                for candidate in (
                    "/".join(module) + ".py",
                    "/".join(module) + "/__init__.py",
                ):
                    if candidate in tree and alias.name in definitions(candidate):
                        return candidate, alias.name
        return None

    groups = {"implementation": [], "tests": [], "docs": []}
    pieces = {}
    changed_functions = set()
    for entry in files:
        path, status = entry["path"], entry["status"]
        change_name = {
            "A": "Added",
            "M": "Modified",
            "D": "Deleted",
            "R": "Renamed",
            "T": "Type changed",
        }.get(status[0], status)
        source_key = entry["afterSource"] or entry["beforeSource"]
        src = (
            {
                "path": source_key,
                "line": 1,
                "ref": head if entry["afterSource"] else ancestor,
            }
            if source_key
            else None
        )
        file_nodes = []
        if after.get(path) is not None and path.endswith(".py"):
            defs = definitions(path)
            touched = changed_lines(entry["patch"])
            chosen = Counter()
            for line, count in touched.items():
                matches = [
                    (n.end_lineno - n.lineno, name)
                    for name, n in defs.items()
                    if n.lineno <= line <= n.end_lineno
                ]
                if matches:
                    chosen[min(matches)[1]] += count
            pieces[path] = chosen
            for name in sorted(chosen, key=lambda key: defs[key].lineno):
                node = defs[name]
                key = f"feature:{path}:{name}"
                source = {"path": path, "line": node.lineno, "ref": head}
                description = (
                    ast.get_docstring(node)
                    or f"{name} has source changes. Inspect the implementation and diff to establish its behavior."
                )
                if isinstance(node, ast.ClassDef):
                    focus = {
                        "id": "implementation",
                        "name": name,
                        "kind": "component",
                        "category": "changed",
                        "summary": description,
                        "source": source,
                        "diffPath": path,
                    }
                    if original.get((path, node.lineno)):
                        focus["inside"] = original[path, node.lineno]
                    scene(key, name, "Changed class. Open it to inspect its methods.", [focus])
                else:
                    changed_functions.add(key)
                file_nodes.append(
                    {
                        "id": key,
                        "name": name,
                        "kind": "component",
                        "category": "changed",
                        "summary": description,
                        "source": source,
                        "diffPath": path,
                        "inside": key,
                    }
                )
        file_nodes.append(
            {
                "id": "diff:" + path,
                "name": "File changes",
                "kind": "component",
                "category": change_name,
                "summary": "Inspect all changes in this file, including imports, module statements, deleted code and renames.",
                "diffPath": path,
                **({"source": src} if src else {}),
            }
        )
        if "file:" + path in original_scene_ids:
            file_nodes[-1]["inside"] = "file:" + path
        inside = scene(
            "feature:file:" + path,
            path,
            "Changed definitions and the complete file diff. Unchanged definitions appear only as call context.",
            file_nodes,
        )
        inventory.append(
            {
                "path": path,
                "scene": inside,
                "scope": "feature",
                "language": Path(path).suffix[1:],
                "sourceBytes": len(
                    (after.get(path) or before_text.get(path) or "").encode()
                ),
                "symbols": len(file_nodes) - 1,
            }
        )
        group = (
            "tests"
            if Path(path).name.startswith(("test_", "conftest")) or "/tests/" in path
            else "implementation"
            if Path(path).suffix in EXTENSIONS
            else "docs"
        )
        groups[group].append(
            {
                "id": "change:" + path,
                "name": path,
                "kind": "component",
                "category": change_name,
                "summary": f"{change_name}: {path}"
                + (f" (from {entry['oldPath']})" if entry["oldPath"] != path else ""),
                "diffPath": path,
                "inside": inside,
                **({"source": src} if src else {}),
            }
        )
    # Every function in a changed file opens as a flowchart; a changed one also from its feature scene.
    charts = {}
    for path, text in after.items():
        for name, node in definitions(path).items() if text is not None else ():
            ids = [f"feature:{path}:{name}"] if f"feature:{path}:{name}" in changed_functions else []
            ids += [original[path, node.lineno]] if (path, node.lineno) in original else []
            if ids and not isinstance(node, ast.ClassDef):
                charts[path, name] = ids
    authored = flow.authored(head)
    charted = {}
    for (path, name), ids in charts.items():

        def link(call: ast.Call, path: str = path, name: str = name) -> str | None:
            return charts.get(target_for(call, path, name) or ("", ""), [None])[0]

        chart = next((authored[i] for i in ids if i in authored), None) or flow.flowchart(
            definitions(path)[name], name, sources[path]["text"], path, head, link
        )
        charted.update({i: {**chart, "id": i} for i in ids})
    model["scenes"] = [charted.pop(s["id"], s) for s in model["scenes"]]
    generated.extend(charted.values())
    # Hand-written flowcharts of other changed files (shell scripts, workflows) open from that file's room.
    used = {i for ids in charts.values() for i in ids}
    rooms = {room["id"]: room for room in generated}
    authored_files = set()
    for key, chart in authored.items():
        room = rooms.get("feature:file:" + chart["source"]["path"])
        if key in used or room is None:
            continue
        authored_files.add(chart["source"]["path"])
        generated.append(chart)
        room["nodes"].insert(0, {"id": key, "name": chart["title"], "kind": "component", "category": "changed",
                                 "summary": chart["description"], "source": chart["source"], "inside": key})
    # Record what each changed piece uses, so feature rooms can show a review order.
    uses = dependencies(
        pieces, tree, lambda p: after.get(p) or git(repo, "show", f"{head}:{p}")
    )
    for room in generated:
        for node in room["nodes"] if room["id"].startswith("feature:file:") else ():
            piece = (node.get("diffPath"), node["name"])
            if piece in uses:
                node["dependsOn"] = [f"feature:{p}:{n}" for p, n in sorted(uses[piece])]
                node["changedLines"] = pieces[piece[0]][piece[1]]
    rank = {p: i for i, p in enumerate(review_order({p: {d for d, _ in uses[p, ""]} for p in pieces}))}
    patches = {entry["path"]: entry["patch"] for entry in files}
    for group, nodes in groups.items():
        for node in nodes:
            used = sorted((d for d, _ in uses.get((node["diffPath"], ""), ())), key=rank.get)
            node["dependsOn"] = ["change:" + d for d in used]
            node["changedLines"] = sum(changed_lines(patches[node["diffPath"]]).values())
        # Files with a hand-written flowchart come first, then the review order; tests follow the code they use.
        nodes.sort(
            key=lambda n: (
                n["diffPath"] not in authored_files,
                min([rank[d[7:]] for d in n["dependsOn"]] or [len(rank)])
                if group == "tests"
                else rank.get(n["diffPath"], len(rank)),
                n["diffPath"],
            )
        )
    root_nodes = [
        {
            "id": "intent",
            "name": "Author’s stated intent",
            "kind": "data",
            "category": "PR description" if pr else "commit messages",
            "summary": intent or "No author description available.",
            "featureIntent": True,
        }
    ]
    for group, nodes in groups.items():
        if nodes:
            label = {
                "implementation": "Implementation changes",
                "tests": "Test changes",
                "docs": "Documentation and configuration",
            }[group]
            key = scene(
                "feature:" + group,
                label,
                "Only files changed since the branches diverged.",
                nodes,
            )
            root_nodes.append(
                {
                    "id": group,
                    "name": label,
                    "kind": "component",
                    "summary": f"{len(nodes)} changed files.",
                    "inside": key,
                }
            )
    scene(
        "feature",
        title,
        f"{len(files)} changed files · {item['branch']} compared with {item['base']}. Open the intent, implementation, or tests.",
        root_nodes,
    )
    model.update(
        title=title,
        root=str(repo),
        revision=head,
        origin=item["location"],
        workspaceId=item["id"],
        areas=[
            {
                "id": "feature",
                "title": title,
                "description": "Feature changes and implementation context.",
            }
        ],
        comparison={
            "base": base,
            "head": head,
            "mergeBase": ancestor,
            "baseBranch": item["base"],
            "branch": item["branch"],
            "title": title,
            "intent": intent,
            "intentSource": "PR description" if pr else "commit messages",
            "url": pr["html_url"] if pr else None,
            "commits": commits,
            "files": files,
        },
    )
    model["scenes"].extend(generated)
    model["inventory"] = inventory
    model["coverage"] = {
        "files": len(files),
        "scenes": len(model["scenes"]),
        "walkthroughs": 0,
    }
    (folder / "model.json").write_text(json.dumps(model, separators=(",", ":")))
    (folder / "sources.json").write_text(json.dumps(sources, separators=(",", ":")))
    return model
