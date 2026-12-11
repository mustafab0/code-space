"""Build paired visual maps from the exact source snapshots saved with a feature review."""

import ast
from difflib import SequenceMatcher
from typing import Any

import flow


def visual_comparison(model: dict[str, Any], sources: dict[str, Any]) -> dict[str, Any]:
    """Return before/after scenes, using the common ancestor and feature snapshots.

    model contains the saved comparison and sources maps snapshot keys to text.
    No repository code is executed and no checkout is changed.
    """
    comparison = model.get("comparison")
    if not comparison:
        raise ValueError("This workspace has no saved before/after comparison.")
    result: dict[str, Any] = {"scenes": [], "areas": [], "files": {}}
    roots: dict[str, list[dict[str, Any]]] = {"before": [], "after": []}

    def scene(side: str, key: str, title: str, nodes: list[dict[str, Any]], **fields: Any) -> str:
        identifier = f"compare:{side}:{key}"
        pages = [nodes[i:i + 8] for i in range(0, len(nodes), 8)] or [[]]
        if fields.get("view") == "flowchart":
            pages = [nodes]
        refs = [{"id": identifier if i == 0 else f"{identifier}:page:{i + 1}", "name": str(i + 1)} for i in range(len(pages))]
        for i, group in enumerate(pages):
            result["scenes"].append({"id": refs[i]["id"], "title": f"{side.title()} · {title}",
                "description": "Red: removed source · Green: added source · Amber: modified · Grey: absent. Open a piece to inspect this revision.",
                "nodes": group, "edges": [], "steps": [], "pages": refs, "comparisonSide": side, **fields})
        return identifier

    def functions(text: str, path: str) -> dict[str, Any]:
        found: dict[str, Any] = {}
        if not path.endswith(".py"):
            return found
        try:
            tree = ast.parse(text)
        except SyntaxError:
            return found
        def visit(body: list[ast.stmt], prefix: str = "") -> None:
            for item in body:
                if isinstance(item, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                    name = prefix + item.name
                    if not isinstance(item, ast.ClassDef):
                        found[name] = item
                    visit(item.body, name + ".")
        visit(tree.body)
        return found

    for entry in comparison["files"]:
        path = entry["path"]
        keys = {"before": entry.get("beforeSource"), "after": entry.get("afterSource")}
        text = {side: sources[key]["text"] if key else "" for side, key in keys.items()}
        lines = {side: value.splitlines() for side, value in text.items()}
        operations = SequenceMatcher(None, lines["before"], lines["after"], autojunk=False).get_opcodes()
        defs = {side: functions(value, path) for side, value in text.items()}
        names = sorted(set(defs["before"]) | set(defs["after"]))
        targets: dict[str, Any] = {"functions": {name: {} for name in names}}
        for side in ("before", "after"):
            other = "after" if side == "before" else "before"
            revision = comparison["mergeBase"] if side == "before" else comparison["head"]
            def source(line: int) -> dict[str, Any]:
                return {"path": keys[side], "displayPath": entry.get("oldPath", path) if side == "before" else path, "line": line, "ref": revision}
            status = "absent" if not keys[side] else ("removed" if side == "before" else "added") if not keys[other] else "changed" if text[side] != text[other] or entry.get("oldPath", path) != path else "unchanged"
            sections: list[dict[str, Any]] = []
            changed: set[int] = set()
            for i, (tag, a, b, c, d) in enumerate(operations):
                start, end = (a, b) if side == "before" else (c, d)
                if tag != "equal":
                    changed.update(range(start + 1, end + 1))
                sections.append({"id": f"section-{i}", "name": f"Lines {start + 1}–{end}" if end > start else "Not present on this side",
                    "kind": "component", "comparisonStatus": "absent" if start == end else "unchanged" if tag == "equal" else "removed" if side == "before" else "added",
                    "summary": "\n".join(lines[side][start:min(end, start + 80)]), **({"source": source(start + 1)} if end > start else {})})
            section_id = scene(side, "sections:" + path, path + " · source sections", sections,
                description="Source sections from the saved revisions. These blocks show text changes, not inferred runtime flow.")
            nodes: list[dict[str, Any]] = [{"id": "source-sections", "name": "Source sections", "kind": "component", "inside": section_id,
                "summary": "Inspect all source changes, including imports, declarations and non-Python code.", "comparisonStatus": status}]
            for name in names:
                function, peer = defs[side].get(name), defs[other].get(name)
                change = "absent" if function is None else "removed" if peer is None and side == "before" else "added" if peer is None else "changed" if ast.dump(function) != ast.dump(peer) else "unchanged"
                key = "function:" + path + ":" + name
                if function is None:
                    chart_id = scene(side, key, name, [], description=f"{name} is not present in this revision.")
                else:
                    def link(call: ast.Call) -> str | None:
                        called = ast.unparse(call.func)
                        if called.startswith("self."):
                            called = name.rsplit(".", 1)[0] + called[4:]
                        candidates = [n for n in defs[side] if n == called or ("." not in called and n.rsplit(".", 1)[-1] == called)]
                        return f"compare:{side}:function:{path}:{candidates[0]}" if len(candidates) == 1 else None
                    chart = flow.flowchart(function, name, text[side], keys[side], revision, link)
                    ordered_lines = sorted({n["source"]["line"] for n in chart["nodes"]} | {function.end_lineno + 1})
                    for node in chart["nodes"]:
                        line = node["source"]["line"]
                        end = next((n for n in ordered_lines if n > line), line + 1)
                        node["comparisonStatus"] = ("removed" if side == "before" else "added") if any(n in changed for n in range(line, end)) else "unchanged"
                        node["source"]["displayPath"] = source(line)["displayPath"]
                    chart_id = scene(side, key, name, chart.pop("nodes"), **{k: v for k, v in chart.items() if k not in ("title", "source")}, source=source(function.lineno))
                targets["functions"][name][side] = chart_id
                nodes.append({"id": name, "name": name, "kind": "component", "inside": chart_id, "comparisonStatus": change,
                    "summary": f"{change.title()} in this comparison.", **({"source": source(function.lineno)} if function else {})})
            targets[side] = scene(side, "file:" + path, path, nodes, **({"source": source(1)} if keys[side] else {}))
            roots[side].append({"id": path, "name": path, "kind": "component", "inside": targets[side], "comparisonStatus": status if side == "after" or status != "added" else "removed",
                "summary": f"{status.title()} file. Open functions or source sections.", "diffPath": path})
        result["files"][path] = targets
    for side in ("before", "after"):
        revision = comparison["mergeBase"] if side == "before" else comparison["head"]
        label = ("Common ancestor" if side == "before" else "Feature") + " " + revision[:8]
        identifier = scene(side, "root", label, roots[side])
        result["areas"].append({"id": identifier, "title": side.title() + " · " + label})
    return result
