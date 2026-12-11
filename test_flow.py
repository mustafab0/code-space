import ast

import flow

SOURCE = '''def pick(items, limit):
    """Choose an item."""
    total = 0
    for item in items:
        if item is None:
            continue
        if item > limit:
            break
        total += item
    try:
        check(total)
    except ValueError:
        raise
    if total > 10:
        return "big"
    elif total:
        return "small" if total < 5 else "medium"
    raise RuntimeError("empty")
'''


def test_flowchart_branches_and_exits_follow_the_source() -> None:
    function = ast.parse(SOURCE).body[0]
    scene = flow.flowchart(function, "pick", SOURCE, "m.py", "abc",
                           lambda call: "scene:check" if ast.unparse(call.func) == "check" else None)
    categories = {n["id"]: n["category"] for n in scene["nodes"]}
    assert categories == {
        "line-3": "action", "line-4": "decision", "line-5": "decision", "line-7": "decision",
        "line-9": "action", "line-11": "action", "line-13": "error", "line-14": "decision",
        "line-15": "return", "line-16": "decision", "line-17": "decision", "line-17-2": "return",
        "line-17-3": "return", "line-18": "error",
    }
    assert {(e["from"], e["to"], e.get("label")) for e in scene["edges"]} == {
        ("line-3", "line-4", None), ("line-4", "line-5", "Next"), ("line-5", "line-4", "Yes"),
        ("line-5", "line-7", "No"), ("line-7", "line-9", "No"), ("line-9", "line-4", None),
        ("line-4", "line-11", "Done"), ("line-7", "line-11", "Yes"),
        ("line-11", "line-13", "ValueError raised"), ("line-11", "line-14", None),
        ("line-14", "line-15", "Yes"), ("line-14", "line-16", "No"), ("line-16", "line-17", "Yes"),
        ("line-16", "line-18", "No"), ("line-17", "line-17-2", "Yes"), ("line-17", "line-17-3", "No"),
    }
    assert next(n for n in scene["nodes"] if n["id"] == "line-11")["inside"] == "scene:check"
