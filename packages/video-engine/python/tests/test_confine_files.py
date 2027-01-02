"""Every stage checks where each file it uses really is (confine.py)."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from helpers import SCRIPTS, load, make_work

audio = load("audio")
captions = load("captions")
confine = load("confine")
qa = load("qa")
tts = load("tts")
CONFINED = {"VIDEO_ENGINE_CONFINE": "1"}


@unittest.skipIf(os.name == "nt", "links need extra rights on Windows")
class ConfinedFiles(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root = Path(d.name).resolve()
        self.outside = self.root / "outside"
        self.outside.mkdir()
        self.M, self.work, _ = make_work(self.root / "project")

    def move_out(self, name):
        """The work dir's file, behind a link within it to a link that leads away."""
        f, away = self.work / name, self.outside / Path(name).name
        f.rename(away)
        hop = self.work / "hop"
        hop.mkdir(exist_ok=True)
        (hop / away.name).symlink_to(away)
        f.symlink_to(hop / away.name)

    def test_the_cases_shared_with_confine_ts(self):
        table = json.loads((SCRIPTS.parent / "test/confine-cases.json").read_text())
        root = self.root / "cases"
        for name in table["folders"]:
            (root / name).mkdir(parents=True)
        for name in table["files"]:
            (root / name).write_text("")
        for name, target in table["links"].items():
            (root / name).symlink_to(target)
        any_case = (root / "BASE").exists()
        checks = [(c, lambda c=c: confine.file(root / c["path"], *(root / "base" / r for r in c["roots"])))
                  for c in table["cases"]]
        checks += [(c, lambda c=c: confine.caller_file(root / c["path"], root / c["work"]))
                   for c in table["callerCases"]]
        for case, check in checks:
            if case.get("anyCase") and not any_case:
                continue
            with self.subTest(case["name"]):
                self.assertEqual(check(), root / case["path"])  # unconfined, anything goes
                with mock.patch.dict(os.environ, CONFINED):
                    if case["ok"]:
                        self.assertEqual(check(), root / case["path"])
                    else:
                        self.assertRaises(confine.ConfineError, check)

    def test_captions_finds_the_work_dir_by_any_path(self):
        manifest = self.root / "project/video.json"
        manifest.write_text(json.dumps(self.M))
        alias = self.root / "alias"
        alias.symlink_to(self.root / "project")
        (self.outside / "keep").write_text("keep")
        (self.work / "mine.srt").symlink_to(self.outside / "keep")
        for work, out in ((alias, alias), (alias, self.root / "project"), (self.root / "project", alias)):
            r = subprocess.run([sys.executable, "-I", str(SCRIPTS / "captions.py"), str(manifest), str(work / "work"),
                                str(out / "work/mine.srt")],
                               env={**os.environ, **CONFINED}, capture_output=True, text=True)
            self.assertIn("outside the project", r.stderr)
        self.assertEqual((self.outside / "keep").read_text(), "keep")

    def test_stages_read_nothing_through_such_a_link(self):
        reads = {
            "build/timeline.json": lambda: captions.build_srt(self.M, self.work),
            "audio/vo/s1.wav": lambda: audio.load_vo(self.work, "s1"),
            "rec/s1/events.json": lambda: audio.cut_from_build(self.work, 1, 1, 0, 0),
            "rec/s2/frames.json": lambda: audio.implied_timeline(
                self.M, self.work / "rec", {"s1": 1, "s2": 1}, False, 0, 0),
        }
        for name, read in reads.items():
            self.move_out(name)
            read()  # Unconfined, links may lead anywhere.
            with mock.patch.dict(os.environ, CONFINED), self.assertRaises(ValueError, msg=name) as e:
                read()
            self.assertIn("outside the project", str(e.exception))
            (self.work / name).unlink()
            (self.outside / Path(name).name).rename(self.work / name)

    def test_a_kit_or_track_stays_in_the_project(self):
        kit = self.work / "kit"
        kit.mkdir()
        (self.work / "audio/vo/s1.wav").rename(self.outside / "click_1.wav")
        (kit / "click_1.wav").symlink_to(self.outside / "click_1.wav")
        audio.Kit.load(kit)
        with mock.patch.dict(os.environ, CONFINED):
            with self.assertRaises(ValueError):
                audio.Kit.load(kit)
            with self.assertRaises(ValueError):
                audio.resolve_path("kit/click_1.wav", self.work, None)
            with self.assertRaises(ValueError):
                audio.resolve_path(str(self.outside / "click_1.wav"), self.work, None)

    def test_scripts_write_nothing_through_such_a_link(self):
        manifest = self.root / "project/video.json"
        manifest.write_text(json.dumps(self.M))
        (self.work / "out").mkdir()
        (self.work / "out/Test.mp4").write_bytes(b"")
        (self.outside / "keep").write_text("keep")
        env = {**os.environ, **CONFINED}
        for script, link in (("build.py", "build"), ("captions.py", "out/Test.srt"), ("qa.py", "out/Test.srt"),
                             ("tts.py", "audio")):
            f = self.work / link
            if f.is_dir():
                f.rename(f.with_name(f.name + "-before"))
            f.symlink_to(self.outside if "." not in f.name else self.outside / "keep")
            r = subprocess.run([sys.executable, "-I", str(SCRIPTS / script), str(manifest), str(self.work)],
                               env=env, capture_output=True, text=True)
            self.assertIn("outside the project", r.stderr, script)
            f.unlink()
            if f.with_name(f.name + "-before").exists():
                f.with_name(f.name + "-before").rename(f)
        self.assertEqual([p.name for p in self.outside.iterdir()], ["keep"])
        self.assertEqual((self.outside / "keep").read_text(), "keep")

    def test_a_cached_take_is_the_work_dirs_own(self):
        cache = self.work / "audio/tts-cache"
        cache.mkdir()
        cfg = {"provider": "elevenlabs", "voiceId": "v"}
        voice, body, fmt = tts.el_request("Hi", cfg)
        name = f"{tts.cache_key(voice, body, fmt)}.{fmt.split('_')[0]}"
        (self.outside / name).write_bytes(b"x")
        (cache / name).symlink_to(self.outside / name)
        self.assertIsNone(tts.cached_take("Hi", cfg, cache))
        with mock.patch.dict(os.environ, CONFINED), self.assertRaises(ValueError):
            tts.cached_take("Hi", cfg, cache)


if __name__ == "__main__":
    unittest.main()
