"""Find which changed Python files and definitions of a feature use one another."""

import ast
from functools import cache
from typing import Callable

Piece = tuple[str, str]


def dependencies(
    pieces: dict[str, list[str]], tree: set[str], read: Callable[[str], str]
) -> dict[Piece, set[Piece]]:
    """Return what each changed piece calls, imports or references among the other pieces.

    pieces maps each changed Python file path to its changed definitions, named
    like "Config.load". A piece is (path, name); the name "" is the file itself,
    which depends on the changed files it imports or whose definitions it uses.
    tree holds every file path at the feature head; read returns one file's text.
    A method called on an object of unknown type matches by method name when its
    file is the caller's own file, is imported by it, or is imported by one of those.
    """
    read = cache(read)

    @cache
    def imports(path: str) -> dict[str, tuple[str, str | None]]:
        # Local name -> (file, imported name); None names a whole module.
        found = {}
        package = path.split("/")[:-1]
        for node in ast.walk(ast.parse(read(path), filename=path)):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    target = module_file(alias.name)
                    if target:
                        found[alias.asname or alias.name] = (target, None)
            elif isinstance(node, ast.ImportFrom):
                base = package[: len(package) - node.level + 1] if node.level else []
                module = ".".join(base + ([node.module] if node.module else []))
                for alias in node.names:
                    local = alias.asname or alias.name
                    submodule = module_file(f"{module}.{alias.name}")
                    if submodule:
                        found[local] = (submodule, None)
                    elif module_file(module):
                        found[local] = (module_file(module), alias.name)
        return found

    def module_file(module: str) -> str | None:
        stem = module.replace(".", "/")
        return next(
            (p for p in (stem + ".py", stem + "/__init__.py") if p in tree),
            None,
        )

    methods = {
        (path, name) for path, names in pieces.items() for name in names if "." in name
    }
    result: dict[Piece, set[Piece]] = {}
    for path, names in pieces.items():
        bindings = imports(path)
        direct = {target for target, _ in bindings.values()}
        reach = {path} | direct | {t for d in direct for t, _ in imports(d).values()}
        result[path, ""] = {(t, "") for t in direct if t in pieces and t != path}
        definitions = {}

        def visit(body: list, parent: str = "") -> None:
            for node in body:
                if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                    definitions[parent + node.name] = node
                    visit(node.body, parent + node.name + ".")

        visit(ast.parse(read(path), filename=path).body)
        for name in names:
            used, pending = set(), list(ast.iter_child_nodes(definitions[name]))
            while pending:
                node = pending.pop()
                # A nested changed definition is its own piece with its own uses.
                if any(definitions.get(other) is node for other in names):
                    continue
                pending.extend(ast.iter_child_nodes(node))
                if isinstance(node, ast.Name):
                    used.add(bindings.get(node.id, (path, node.id)))
                elif isinstance(node, ast.Attribute):
                    module = bindings.get(ast.unparse(node.value), (None, ""))
                    if module[1] is None:
                        used.add((module[0], node.attr))
                    if not node.attr.startswith("__"):
                        used |= {
                            m for m in methods if m[0] in reach and m[1].rsplit(".", 1)[-1] == node.attr
                        }
            result[path, name] = {
                piece
                for piece in used
                if piece[0] in pieces and piece[1] in pieces[piece[0]] and piece != (path, name)
            }
            result[path, ""] |= {(other, "") for other, _ in result[path, name] if other != path}
    return result


def review_order(depends: dict[str, set[str]]) -> list[str]:
    """Order keys so each comes after what it depends on; ties keep key order."""
    depth: dict[str, int] = {}

    def level(key: str, seen: frozenset = frozenset()) -> int:
        if key not in depth:
            # A dependency cycle counts as no further depth.
            below = [level(d, seen | {key}) for d in depends.get(key, ()) if d not in seen | {key}]
            depth[key] = 1 + max(below) if below else 0
        return depth[key]

    return sorted(depends, key=lambda key: (level(key), key))
