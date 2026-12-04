"""build.py --audio-only: refuse a picture that no longer fits the manifest."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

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

    def build(self, M, *flags):
        self.manifest.write_text(json.dumps(M))
        return subprocess.run([sys.executable, "-I", str(SCRIPTS / "build.py"), str(self.manifest), str(self.work), "--audio-only", *flags],
                              capture_output=True, text=True, env={**os.environ})

    def ebur128(self, f):
        """Integrated loudness and true peak, measured by ffmpeg (independent of audio.py)."""
        r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(f), "-map", "0:a", "-af", "ebur128=peak=true",
                            "-f", "null", "-"], capture_output=True, text=True, check=True).stderr
        summary = r[r.rindex("Summary:"):]
        lufs = float(summary.split("I:")[1].split("LUFS")[0])
        tp = float(summary.split("True peak:")[1].split("Peak:")[1].split("dBFS")[0])
        return lufs, tp

    def test_master_is_48k_at_most_minus_1_dbtp_even_with_a_hot_transient(self):
        # a loud click kit at +18 dB: the old single-pass loudnorm let peaks like this through
        kit = self.work / "kit"
        kit.mkdir()
        x = np.zeros(2400)
        x[10:14] = [1, -1, 1, -1]
        sf.write(kit / "click_01.wav", x, 48000)
        r = self.build({**self.M, "sfx": {"kit": "kit/", "palette": "analog", "gainDb": 18}})
        self.assertEqual(r.returncode, 0, r.stderr)
        out = self.work / "out/Test.mp4"
        rate = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate",
                               "-of", "csv=p=0", str(out)], capture_output=True, text=True, check=True).stdout.strip()
        self.assertEqual(rate, "48000")
        lufs, tp = self.ebur128(out)
        self.assertLessEqual(tp, -1.0)
        self.assertAlmostEqual(lufs, -16.0, delta=1.0)
        self.assertIn("AAC true peak", r.stdout)

    def test_stems_and_margin_report(self):
        r = self.build(self.M, "--stems")
        self.assertEqual(r.returncode, 0, r.stderr)
        for name in ("voice", "music", "sfx"):
            v, sr = sf.read(self.work / f"build/stems/{name}.wav")
            self.assertEqual(sr, 48000)
            self.assertGreater(np.abs(v).max(), 0)
        rep = json.loads((self.work / "build/stems/report.json").read_text())
        self.assertGreater(rep["speakingWindows"], 0)
        self.assertIn("voice over music while speaking", r.stdout)

    def test_phone_check_and_voice_eq_in_the_report(self):
        t = np.arange(48000 * 12) / 48000
        x = (np.sin(2 * np.pi * 200 * t) + np.sin(2 * np.pi * 3000 * t)) * 0.1
        sf.write(self.work / "m.wav", np.stack([x, x], 1), 48000)
        r = self.build({**self.M, "music": {"file": "m.wav", "voiceEq": True}}, "--phone")
        self.assertEqual(r.returncode, 0, r.stderr)
        rep = json.loads((self.work / "build/stems/report.json").read_text())
        self.assertIn("p50", rep["phone"])
        self.assertEqual([b["f"] for b in rep["voiceEq"]["bands"]], [200.0, 3000.0])
        self.assertIn("through a phone speaker", r.stdout)
        self.assertIn("voice EQ: 200 Hz", r.stdout)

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
