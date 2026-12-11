import json
from pathlib import Path
import subprocess
from workspace import Workspaces


def git(root: Path, *args: str) -> str:
    return subprocess.check_output(["git", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-C", str(root), *args], text=True).strip()


def test_feature_map_compares_common_ancestor_without_changing_checkout(
    tmp_path: Path,
) -> None:
    root = tmp_path / "repo"
    root.mkdir()
    git(root, "init", "-b", "main")
    git(root, "config", "user.name", "Test")
    git(root, "config", "user.email", "test@example.org")
    (root / "module.py").write_text(
        "def stable():\n    return 1\n\ndef changed():\n    return stable()\n"
    )
    (root / "removed.py").write_text("def gone():\n    return 1\n")
    (root / "rename.md").write_text("Purpose of feature\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "base")
    ancestor = git(root, "rev-parse", "HEAD")
    git(root, "checkout", "-b", "feature/changes")
    (root / "module.py").write_text(
        "def stable():\n    return 1\n\ndef changed():\n    return stable() + 2\n"
    )
    (root / "removed.py").unlink()
    git(root, "mv", "rename.md", "purpose.md")
    (root / "blob.bin").write_bytes(b"\0abc")
    git(root, "add", ".")
    git(root, "commit", "-m", "Support controlled handover")
    head = git(root, "rev-parse", "HEAD")
    git(root, "checkout", "main")
    (root / "base-only.py").write_text("BASE_ONLY=1\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "later unrelated main change")
    before = git(root, "rev-parse", "HEAD")
    store = Workspaces(tmp_path / "cache")
    try:
        item = store.create(str(root / "feature/changes"))
    finally:
        store.executor.shutdown(wait=True)
    status = store.read(item["id"])
    assert status["status"] == "ready", status
    model = json.loads((store.directory(item["id"]) / "model.json").read_text())
    sources = json.loads((store.directory(item["id"]) / "sources.json").read_text())
    c = model["comparison"]
    assert c["mergeBase"] == ancestor
    assert c["head"] == head
    assert c["base"] == before
    assert git(root, "rev-parse", "HEAD") == before
    assert "base-only.py" not in [f["path"] for f in c["files"]]
    assert any(
        f["status"].startswith("R") and f["oldPath"] == "rename.md" for f in c["files"]
    )
    assert "before:removed.py" in sources and "removed.py" not in sources
    assert any("stable() + 2" in f["patch"] for f in c["files"])
    assert sources["module.py"]["text"] != sources["before:module.py"]["text"]
    # The changed function opens as a flowchart whose return step opens stable's flowchart.
    scene = next(s for s in model["scenes"] if s["id"] == "feature:module.py:changed")
    step = scene["nodes"][0]
    assert scene["view"] == "flowchart" and step["source"]["line"] == 5
    assert next(s for s in model["scenes"] if s["id"] == step["inside"])["title"] == "stable"
    ids = {s["id"] for s in model["scenes"]}
    assert all(
        n["inside"] in ids for s in model["scenes"] for n in s["nodes"] if "inside" in n
    )
    assert not any((store.directory(item["id"]) / "files").rglob(".git"))
