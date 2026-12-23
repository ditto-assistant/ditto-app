"""build.py's chrome choice for scenes and manifests without `chrome`.

build.py runs on import, so the function is read out of its source."""
import ast
import unittest

from helpers import SCRIPTS


def _chrome_for():
    src = (SCRIPTS / "build.py").read_text()
    fn = next(n for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name == "chrome_for")
    ns = {"M": {}}
    exec(compile(ast.Module(body=[fn], type_ignores=[]), "build.py", "exec"), ns)
    return ns["chrome_for"]


chrome_for = _chrome_for()


class ChromeFor(unittest.TestCase):
    def test_named_variant(self):
        self.assertEqual(chrome_for({"chrome": "app"}, "x/y", {"chrome": {"app": {}}}), "app")

    def test_match_rules_fall_back_to_the_last(self):
        sc = {"chrome": [{"match": "/a", "variant": "va"}, {"match": "/b", "variant": "vb"}]}
        self.assertEqual(chrome_for(sc, "host/a/1", {}), "va")
        self.assertEqual(chrome_for(sc, "host/zzz", {}), "vb")

    def test_scene_without_chrome_uses_the_first_variant(self):
        self.assertEqual(chrome_for({}, "host/", {"chrome": {"first": {}, "second": {}}}), "first")

    def test_manifest_without_chrome_uses_default(self):
        # render-chrome renders a "default" app title bar for such manifests
        self.assertEqual(chrome_for({"name": "s1"}, "host/", {"scenes": []}), "default")
        self.assertEqual(chrome_for({"chrome": None}, "host/", {"chrome": {}}), "default")


if __name__ == "__main__":
    unittest.main()
