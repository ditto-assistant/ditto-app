"""build.py --audio-only: refuse a picture that no longer fits the manifest."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from helpers import SCRIPTS, load, make_work

audio = load("audio")


class ImpliedTimeline(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.M, self.work, _ = make_work(Path(self._tmp.name))
        self.vo_d = json.loads((self.work / "audio/vo/durations.json").read_text())
        self.built = json.loads((self.work / "build/timeline.json").read_text())

    def tearDown(self):
        self._tmp.cleanup()

    def implied(self, M=None, vo_d=None, intro=4.0):
        return audio.implied_timeline(M or self.M, self.work / "rec", vo_d or self.vo_d, True, intro, 0.6)

    def problems(self, implied, total=None, picture=None):
        end = implied[-1]["start"] + implied[-1]["dur"]
        total = end if total is None else total
        return audio.audio_only_problems(self.built, implied, total, total if picture is None else picture, 30)

    def test_unchanged_manifest_matches_the_build(self):
        self.assertEqual(self.implied(), self.built)
        self.assertEqual(self.problems(self.implied()), [])

    def test_scene_added_removed_or_reordered(self):
        for scenes in (self.M["scenes"][:1], self.M["scenes"][::-1]):
            msg = self.problems(self.implied({**self.M, "scenes": scenes}))
            self.assertEqual(len(msg), 1)
            self.assertIn("scene list changed", msg[0])
        (self.work / "rec/s3").mkdir()
        (self.work / "rec/s3/frames.json").write_text(json.dumps({"t0": 0, "end": 2, "frames": []}))
        msg = self.problems(self.implied({**self.M, "scenes": [*self.M["scenes"], {"name": "s3"}]}))
        self.assertIn("scene list changed", msg[0])

    def test_longer_voice_line_changes_the_cut(self):
        msg = self.problems(self.implied(vo_d={**self.vo_d, "s1": 9.0}))
        self.assertTrue(any("scene 's1': now 9.90s" in m for m in msg), msg)
        self.assertTrue(any("scene 's2'" in m for m in msg), msg)  # everything after it moves

    def test_shorter_voice_line_that_still_fits_is_fine(self):
        self.assertEqual(self.problems(self.implied(vo_d={**self.vo_d, "s1": 1.0})), [])

    def test_changed_vo_offset_or_line(self):
        scenes = [{**self.M["scenes"][0], "voOffset": 0.9}, self.M["scenes"][1]]
        self.assertIn("voOffset changed", self.problems(self.implied({**self.M, "scenes": scenes}))[0])

    def test_picture_duration_mismatch(self):
        imp = self.implied()
        end = imp[-1]["start"] + imp[-1]["dur"]
        self.assertEqual(self.problems(imp, end + 5.4, end + 5.4 + 0.1), [])  # 2 scenes: up to 4 frames of rounding
        self.assertIn("implies", self.problems(imp, end + 5.4, end + 5.4 + 0.2)[0])
        msg = self.problems(imp, end + 5.4, end)
        self.assertIn("implies", msg[0])

    def test_empty_scene_list(self):
        self.assertEqual(self.problems_empty(), ["the manifest has no scenes"])

    def problems_empty(self):
        return audio.audio_only_problems(self.built, [], 0.0, 0.0, 30)

    def test_missing_voice_duration_is_explained(self):
        with self.assertRaisesRegex(ValueError, "not in audio/vo/durations.json"):
            self.implied(vo_d={"s2": 1.0})


class AudioOnlyCli(unittest.TestCase):
    """Runs build.py itself against a tiny real picture (no intro/outro)."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        root = Path(self._tmp.name)
        self.M, self.work, _ = make_work(root)
        self.M.pop("outroVo")
        tl = [{"scene": "s1", "start": 0.0, "dur": 4.0, "vo": "s1", "vo_off": 0.3},
              {"scene": "s2", "start": 4.0, "dur": 3.5, "vo": "s2", "vo_off": 0.5}]
        (self.work / "build/timeline.json").write_text(json.dumps(tl))
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=64x36:r=30:d=7.5",
                        "-c:v", "libx264", "-pix_fmt", "yuv420p", str(self.work / "build/video.mp4")], check=True)
        self.manifest = root / "video.json"

    def tearDown(self):
        self._tmp.cleanup()

    def build(self, M):
        self.manifest.write_text(json.dumps(M))
        return subprocess.run([sys.executable, "-I", str(SCRIPTS / "build.py"), str(self.manifest), str(self.work), "--audio-only"],
                              capture_output=True, text=True, env={**os.environ})

    def test_matching_manifest_remixes(self):
        r = self.build(self.M)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue((self.work / "out/Test.mp4").exists())
        self.assertTrue((self.work / "out/Test.srt").exists())

    def test_scene_list_change_is_rejected(self):
        r = self.build({**self.M, "scenes": self.M["scenes"][:1]})
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("scene list changed", r.stderr)
        self.assertFalse((self.work / "out/Test.mp4").exists())

    def test_empty_scene_list_is_rejected_cleanly(self):
        r = self.build({**self.M, "scenes": []})
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("the manifest has no scenes", r.stderr)
        self.assertNotIn("Traceback", r.stderr)

    def test_duration_change_is_rejected(self):
        (self.work / "audio/vo/durations.json").write_text(json.dumps({"s1": 6.0, "s2": 0.5, "s3_outro": 0.5}))
        r = self.build(self.M)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("scene 's1': now 6.90s", r.stderr)
        self.assertIn("implies 10.40s but the built picture is 7.50s", r.stderr)


if __name__ == "__main__":
    unittest.main()
