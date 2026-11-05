import hashlib
import importlib.util
import json
from pathlib import Path
import tarfile
import tempfile
import unittest


SPEC = importlib.util.spec_from_file_location("auth_package_release", Path(__file__).with_name("package-release.py"))
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)
BUILD = {"schema": 1, "source_repository": "ditto-assistant/ditto-app", "source_commit": "a" * 40, "source_ci_provider": "depot", "source_run_id": "0c7pflsszn"}


class PackageTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.auth = self.root / "auth"
        for directory in ("dist/client/assets", "dist/client/.vite", "dist/server"):
            (self.auth / directory).mkdir(parents=True)
        (self.auth / "package.json").write_text('{"name":"@heyditto/auth","private":true,"type":"module"}')
        (self.auth / "dist/server/node.js").write_text("export {}")
        (self.auth / "dist/client/assets/entry.js").write_text("console.log('auth')")
        (self.auth / "dist/client/assets/entry.css").write_text("body{}")
        (self.auth / "dist/client/assets/entry.js.map").write_text("debug map")
        (self.auth / "dist/client/.vite/manifest.json").write_text("{}")
        (self.auth / ".env").write_text("SENTINEL_MUST_NOT_SHIP=private")

    def tearDown(self):
        self.temporary.cleanup()

    def test_runtime_archive_is_deterministic_and_excludes_env_debug_and_hidden_files(self):
        first = release.package_release(self.auth, self.root / "first.tar.gz", BUILD)
        second = release.package_release(self.auth, self.root / "second.tar.gz", BUILD)
        self.assertEqual(first["archive_sha256"], second["archive_sha256"])
        self.assertEqual(hashlib.sha256((self.root / "first.tar.gz").read_bytes()).hexdigest(), first["archive_sha256"])
        self.assertEqual(first["files"]["server/node.js"], hashlib.sha256(b"export {}").hexdigest())
        with tarfile.open(self.root / "first.tar.gz") as archive:
            self.assertEqual(set(archive.getnames()), {"client/assets/entry.js", "client/assets/entry.css", "server/node.js", "package.json", "build.json"})
            self.assertEqual(json.load(archive.extractfile("build.json")), BUILD)

    def test_build_provenance_changes_artifact_identity(self):
        first = release.package_release(self.auth, self.root / "one.tar.gz", BUILD)
        second = release.package_release(self.auth, self.root / "two.tar.gz", {**BUILD, "source_run_id": "next-run"})
        self.assertNotEqual(first["archive_sha256"], second["archive_sha256"])

    def test_runtime_symlink_is_rejected(self):
        (self.auth / "dist/client/assets/private").symlink_to(self.auth / ".env")
        with self.assertRaisesRegex(ValueError, "symlinks"):
            release.package_release(self.auth, self.root / "bundle.tar.gz", BUILD)

    def test_provider_ids_cannot_misrepresent_depot_as_a_github_run(self):
        with self.assertRaisesRegex(ValueError, "real numeric run ID"):
            release.package_release(self.auth, self.root / "bundle.tar.gz", {**BUILD, "source_ci_provider": "github"})
        manifest = release.package_release(self.auth, self.root / "bundle.tar.gz", {**BUILD, "source_ci_provider": "github", "source_run_id": "12345"})
        self.assertEqual(manifest["build"]["source_ci_provider"], "github")


if __name__ == "__main__":
    unittest.main()
