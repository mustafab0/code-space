"""Draw a Python function as a flowchart scene: its questions, steps and exits, read from the source."""

import ast
import copy
import json
from pathlib import Path
from typing import Callable

AUTHORED = Path(__file__).with_name("maps") / "functions"
TRY = (ast.Try, *([ast.TryStar] if hasattr(ast, "TryStar") else []))
LOOPS = (ast.For, ast.AsyncFor, ast.While)
BRANCHES = (ast.If, *LOOPS, *TRY, ast.Return, ast.Raise, ast.Break, ast.Continue)
NESTED = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)


def authored(head: str) -> dict[str, dict]:
    """Hand-written flowcharts in maps/functions/*.json pinned to commit head, by scene id."""
    scenes = [json.loads(path.read_text()) for path in sorted(AUTHORED.glob("*.json"))]
    return {scene["id"]: scene for scene in scenes if scene["source"]["ref"] == head}


def short(node: ast.AST, limit: int, text: str = "") -> str:
    """Source text of node on one line, at most limit characters; long call arguments become ….

    text is the file's source; without it the text is regenerated from the syntax tree.
    """
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        return f"def {node.name}(…)"
    if isinstance(node, ast.ClassDef):
        return f"class {node.name}"
    if isinstance(node, (ast.With, ast.AsyncWith)):
        return "with " + ", ".join(short(item, limit, text) for item in node.items)
    if isinstance(node, ast.Match):
        return "match " + short(node.subject, limit, text)
    line = " ".join((text and ast.get_source_segment(text, node) or ast.unparse(node)).split())
    if len(line) <= limit:
        return line
    node = copy.deepcopy(node)
    for call in ast.walk(node):
        if isinstance(call, ast.Call) and (call.args or call.keywords):
            call.args, call.keywords = [ast.Name("…")], []
    elided = " ".join(ast.unparse(node).split())
    return elided if len(elided) <= limit else line[: limit - 1] + "…"


def calls(node: ast.AST) -> list[ast.Call]:
    """Calls this statement makes itself, in source order; a with-block counts only its header."""
    if isinstance(node, (ast.With, ast.AsyncWith)):
        return [call for item in node.items for call in calls(item.context_expr)]
    found, pending = [], [node]
    while pending:
        value = pending.pop()
        if isinstance(value, NESTED):
            continue
        if isinstance(value, ast.Call):
            found.append(value)
        pending.extend(ast.iter_child_nodes(value))
    return sorted(found, key=lambda call: (call.lineno, call.col_offset))


def flowchart(function: ast.FunctionDef | ast.AsyncFunctionDef, title: str, text: str, path: str, ref: str,
              link: Callable[[ast.Call], str | None]) -> dict:
    """Build a flowchart scene for one function definition.

    text is the whole file's source, path its repository path and ref the pinned commit.
    link(call) returns the scene id of the called function's flowchart, or None; a step
    making that call opens it.
    """
    chart = Chart(text, path, ref, link)
    doc = ast.get_docstring(function)
    exits = chart.block(function.body[1:] if doc else function.body, [(None, None)])
    if exits:
        end = ast.Pass(lineno=function.end_lineno or function.lineno)
        chart.add("return", "Done", end, [], exits, "Reaches the end of the function; the caller gets None.")
    arguments = function.args
    names = [*arguments.posonlyargs, *arguments.args, *([arguments.vararg] if arguments.vararg else []),
             *arguments.kwonlyargs, *([arguments.kwarg] if arguments.kwarg else [])]
    inputs = ", ".join(ast.unparse(a) for a in names if a.arg not in ("self", "cls"))
    return {
        "title": title,
        "view": "flowchart",
        "description": (doc.split("\n\n")[0] + " " if doc else "") + "Steps generated from the source code.",
        "inputs": inputs or "No parameters.",
        "outputs": ast.unparse(function.returns) if function.returns else "No return type is declared.",
        "source": {"path": path, "line": function.lineno, "ref": ref},
        "nodes": chart.nodes,
        "edges": chart.edges,
        "steps": [],
    }


class Chart:
    """Nodes and next-step arrows collected while walking a function body.

    Entries are (node id, arrow label) pairs still waiting for their next step; the
    function's first step has the entry (None, None) and no incoming arrow.
    """

    def __init__(self, text: str, path: str, ref: str, link: Callable[[ast.Call], str | None]) -> None:
        self.text, self.path, self.ref, self.link = text, path, ref, link
        self.nodes: list[dict] = []
        self.edges: list[dict] = []
        self.loops: list[dict] = []

    def short(self, node: ast.AST, limit: int) -> str:
        return short(node, limit, self.text)

    def add(self, category: str, name: str, at: ast.AST, scanned: list, entries: list, summary: str = "") -> str:
        key, n = f"line-{at.lineno}", 2
        while any(node["id"] == key for node in self.nodes):
            key, n = f"line-{at.lineno}-{n}", n + 1
        summary = summary or "\n".join(
            self.short(item, 200) if isinstance(item, (ast.With, ast.AsyncWith)) or not hasattr(item, "end_lineno")
            else "\n".join((ast.get_source_segment(self.text, item, padded=True) or "").splitlines()[:12]) for item in scanned)
        node = {"id": key, "name": name, "kind": "component", "category": category, "summary": summary,
                "source": {"path": self.path, "line": at.lineno, "ref": self.ref}}
        for call in (call for item in scanned for call in calls(item)):
            target = self.link(call)
            if target:
                node["inside"] = target
                node["summary"] += f"\n\nCalls {ast.unparse(call.func)}. Double-click to open its flowchart."
                break
        self.nodes.append(node)
        for origin, label in entries:
            if origin:
                self.edges.append({"from": origin, "to": key, "kind": "control", **({"label": label} if label else {})})
        return key

    def block(self, statements: list[ast.stmt], entries: list) -> list:
        """Walk statements in order and return the entries left for whatever follows them."""
        pending, run = list(statements), []
        while pending and entries:
            statement = pending.pop(0)
            if isinstance(statement, ast.Pass):
                continue
            if isinstance(statement, (ast.With, ast.AsyncWith)):
                run.append(statement)
                pending[:0] = statement.body
            elif isinstance(statement, BRANCHES) or isinstance(getattr(statement, "value", None), ast.IfExp):
                entries = self.statement(statement, self.action(run, entries))
                run = []
            else:
                run.append(statement)
        return self.action(run, entries)

    def action(self, run: list[ast.stmt], entries: list) -> list:
        """One box for a run of plain statements, labelled with as many as fit."""
        if not run or not entries:
            return entries
        parts = [self.short(statement, 48) for statement in run]
        name, shown = parts[0], 1
        while shown < len(parts) and len(name) + len(parts[shown]) < 76:
            name, shown = f"{name}; {parts[shown]}", shown + 1
        if shown < len(parts):
            name += f" (+{len(parts) - shown} more)"
        return [(self.add("action", name, run[0], run, entries), None)]

    def statement(self, statement: ast.stmt, entries: list) -> list:
        if isinstance(statement, ast.If):
            key = self.add("decision", self.short(statement.test, 54) + "?", statement, [statement.test], entries)
            yes = self.block(statement.body, [(key, "Yes")])
            return yes + (self.block(statement.orelse, [(key, "No")]) if statement.orelse else [(key, "No")])
        if isinstance(statement, LOOPS):
            forever = isinstance(statement, ast.While) and getattr(statement.test, "value", None) is True
            if isinstance(statement, ast.While):
                name, scanned, go, stop = ("Repeat" if forever else self.short(statement.test, 54) + "?"), [statement.test], "Yes", "No"
            else:
                name, scanned, go, stop = f"For each {self.short(statement.target, 20)} in {self.short(statement.iter, 34)}", [statement.iter], "Next", "Done"
            key = self.add("decision", name, statement, scanned, entries)
            self.loops.append({"head": key, "breaks": []})
            self.add_back(self.block(statement.body, [(key, go)]), key)
            breaks = self.loops.pop()["breaks"]
            after = [] if forever else [(key, stop)]
            return (self.block(statement.orelse, after) if statement.orelse else after) + breaks
        if isinstance(statement, TRY):
            mark = len(self.nodes)
            exits = self.block(statement.body, entries)
            start = self.nodes[mark]["id"] if len(self.nodes) > mark else None
            if statement.orelse:
                exits = self.block(statement.orelse, exits)
            for handler in statement.handlers:
                kind = self.short(handler.type, 30) if handler.type else "Any error"
                exits += self.block(handler.body, [(start, f"{kind} raised")] if start else entries)
            return self.block(statement.finalbody, exits) if statement.finalbody else exits
        if isinstance(statement, ast.Return):
            def leave(value: ast.expr | None, entries: list) -> list:
                at = value if isinstance(statement.value, ast.IfExp) else statement
                self.add("return", "Return " + self.short(value, 60) if value else "Return", at, [at], entries)
                return []
            return self.choice(statement.value, entries, leave)
        if isinstance(statement, ast.Raise):
            exc = statement.exc
            name = "Raise " + self.short(exc.func if isinstance(exc, ast.Call) else exc, 40) if exc else "Re-raise the error"
            self.add("error", name, statement, [statement], entries)
            return []
        if isinstance(statement, ast.Break):
            self.loops[-1]["breaks"].extend(entries)
            return []
        if isinstance(statement, ast.Continue):
            self.add_back(entries, self.loops[-1]["head"])
            return []
        # An assignment or expression whose value is `a if test else b`.
        targets = getattr(statement, "targets", None) or [getattr(statement, "target", None)]
        prefix = "".join(self.short(t, 30) + " = " for t in targets if t)
        if isinstance(statement, ast.AugAssign):
            operator = ast.unparse(ast.BinOp(ast.Name("a"), statement.op, ast.Name("b")))[2:-2]
            prefix = prefix[:-2] + operator + "= "

        def assign(value: ast.expr, entries: list) -> list:
            return [(self.add("action", prefix + self.short(value, 60), value, [value], entries), None)]
        return self.choice(statement.value, entries, assign)

    def choice(self, value: ast.expr | None, entries: list, make: Callable[[ast.expr | None, list], list]) -> list:
        """Split `a if test else b` into a question; make(branch value, entries) draws each side."""
        if not isinstance(value, ast.IfExp):
            return make(value, entries)
        key = self.add("decision", self.short(value.test, 54) + "?", value, [value.test], entries)
        return self.choice(value.body, [(key, "Yes")], make) + self.choice(value.orelse, [(key, "No")], make)

    def add_back(self, entries: list, key: str) -> None:
        """Arrows that return to a loop's question for its next round."""
        self.edges.extend({"from": origin, "to": key, "kind": "control", **({"label": label} if label else {})}
                          for origin, label in entries if origin)
