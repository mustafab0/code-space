from dependencies import dependencies


def test_pieces_depend_on_what_they_call_import_or_reach_through_a_module() -> None:
    files = {
        "pkg/base.py": "def root():\n    pass\n\nclass Config:\n    def exe(self):\n        return root()\n\n    def paths(self):\n        return self.exe()\n",
        "pkg/middle.py": "from pkg.base import Config\n\ndef make():\n    return Config()\n",
        "pkg/user.py": "from pkg.base import Config\n\nclass Sub(Config):\n    def check(self):\n        return self.exe()\n",
        "pkg/indirect.py": "from pkg.middle import make\n\ndef go():\n    return make().exe()\n",
        "pkg/test_user.py": "from pkg import user\n\ndef test_check():\n    user.Sub().check()\n",
    }
    pieces = {
        "pkg/base.py": ["root", "Config.exe", "Config.paths"],
        "pkg/user.py": ["Sub.check"],
        "pkg/indirect.py": ["go"],
        "pkg/test_user.py": ["test_check"],
    }
    uses = dependencies(pieces, set(files), files.__getitem__)
    assert uses["pkg/base.py", "Config.exe"] == {("pkg/base.py", "root")}
    assert uses["pkg/base.py", "Config.paths"] == {("pkg/base.py", "Config.exe")}
    assert uses["pkg/user.py", "Sub.check"] == {("pkg/base.py", "Config.exe")}
    # indirect.py never imports base.py; it reaches Config through middle.py.
    assert uses["pkg/indirect.py", "go"] == {("pkg/base.py", "Config.exe")}
    assert uses["pkg/indirect.py", ""] == {("pkg/base.py", "")}
    assert uses["pkg/test_user.py", ""] == {("pkg/user.py", "")}
    assert uses["pkg/test_user.py", "test_check"] == {("pkg/user.py", "Sub.check")}
