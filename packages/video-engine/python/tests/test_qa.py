"""qa.py: caption and voice-overlap checks, and the report on a real tiny cut."""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from helpers import load

qa = load("qa")

SRT = """1
00:00:01,000 --> 00:00:02,500
Hello there.

2
00:00:02,400 --> 00:00:04,000
This caption line is far too long to fit within the limit
and has a second line
and a third

3
00:00:05,000 --> 00:00:04,900
Backwards.
"""


class Checks(unittest.TestCase):
    def test_parse_srt(self):
        cues = qa.parse_srt(SRT)
        self.assertEqual([c["start"] for c in cues], [1.0, 2.4, 5.0])
        self.assertEqual(cues[1]["lines"][1], "and has a second line")

    def test_caption_issues(self):
        issues = qa.caption_issues(qa.parse_srt(SRT), duration=4.95)
        text = [f"{i['cue']}: {i['issue']}" for i in issues]
        self.assertIn("1: overlaps cue 2 by 0.10s", text)
        self.assertIn("2: 3 lines (max 2)", text)
        self.assertTrue(any(t.startswith("2: line of 57 characters") for t in text))
        self.assertIn("3: ends before it starts", text)
        self.assertEqual(qa.caption_issues(qa.parse_srt(SRT)[:1], duration=10), [])

    def test_voice_overlaps(self):
        tl = [{"scene": "s1", "start": 0.0, "dur": 3.0, "vo": "a", "vo_off": 0.5},
              {"scene": "s2", "start": 3.0, "dur": 3.0, "vo": "b", "vo_off": 0.0},
              {"scene": "s3", "start": 6.0, "dur": 3.0}]
        self.assertEqual(qa.voice_overlaps(tl, {"a": 2.0, "b": 1.0}), [])
        self.assertEqual(qa.voice_overlaps(tl, {"a": 3.0, "b": 1.0}), [{"line": "b", "after": "a", "bySec": 0.5}])

    def test_scene_renders_flag_official_brand_assets(self):
        with tempfile.TemporaryDirectory() as d:
            work = Path(d)
            for scene, events in {
                "pay": [{"t": 0.0, "type": "url", "data": "app.example.com/"},
                        {"t": 1.234, "type": "render", "data": {"kind": "stripe-checkout", "brandAssets": "none"}}],
                "alert": [{"t": 0.5, "type": "render", "data": {"kind": "slack-message", "brandAssets": "official"}}],
                "unused": [{"t": 0.0, "type": "render", "data": {"kind": "gmail-inbox", "brandAssets": "official"}}],
            }.items():
                (work / "rec" / scene).mkdir(parents=True)
                (work / "rec" / scene / "events.json").write_text(json.dumps(events))
            tl = [{"scene": "pay", "start": 0.0}, {"scene": "alert", "start": 3.0}]
            renders = qa.scene_renders(work, tl)
            self.assertEqual(renders, [
                {"scene": "pay", "t": 1.23, "kind": "stripe-checkout", "brandAssets": "none"},
                {"scene": "alert", "t": 0.5, "kind": "slack-message", "brandAssets": "official"},
            ])
            # Without a timeline, every recorded scene counts.
            self.assertEqual(len(qa.scene_renders(work, None)), 3)


class Report(unittest.TestCase):
    def test_missing_cut_exits_2(self):
        with tempfile.TemporaryDirectory() as d:
            m = Path(d) / "video.json"
            m.write_text(json.dumps({"output": "X.mp4"}))
            self.assertEqual(qa.main([str(m), d]), 2)

    def test_report_on_a_tiny_cut(self):
        with tempfile.TemporaryDirectory() as d:
            work = Path(d)
            (work / "out").mkdir()
            wav = work / "tone.wav"
            sr = 48000
            t = np.arange(3 * sr) / sr
            sf.write(wav, np.stack([0.05 * np.sin(2 * np.pi * 440 * t)] * 2, axis=1), sr)
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=64x36:r=30:d=3",
                            "-i", str(wav), "-c:v", "libx264", "-c:a", "aac", "-shortest", str(work / "out/X.mp4")], check=True)
            (work / "out/X.srt").write_text("1\n00:00:00,500 --> 00:00:02,000\nHello there.\n")
            m = work / "video.json"
            m.write_text(json.dumps({"output": "X.mp4"}))
            self.assertEqual(qa.main([str(m), str(work)]), 0)
            r = json.loads((work / "build/qa.json").read_text())
            self.assertAlmostEqual(r["durationSec"], 3.0, delta=0.1)
            self.assertEqual((r["cues"], r["captionIssues"]), (1, []))
            # No timeline or VO durations: overlaps were not checked, which is never a pass.
            self.assertEqual(len(r["overlaps"]), 1)
            self.assertIn("not checked", r["overlaps"][0]["issue"])
            self.assertLess(r["lufs"], -20)  # a quiet tone: out of spec, so no pass
            self.assertFalse(r["pass"])
            self.assertEqual((r["renders"], r["brandReview"], r["needsHumanReview"]), ([], [], False))

    def test_silent_master_writes_valid_json(self):
        with tempfile.TemporaryDirectory() as d:
            work = Path(d)
            (work / "out").mkdir()
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=64x36:r=30:d=2",
                            "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "2", "-c:v", "libx264",
                            "-c:a", "aac", "-shortest", str(work / "out/X.mp4")], check=True)
            (work / "out/X.srt").write_text("1\n00:00:00,500 --> 00:00:01,500\nHello there.\n")
            m = work / "video.json"
            m.write_text(json.dumps({"output": "X.mp4"}))
            self.assertEqual(qa.main([str(m), str(work)]), 0)
            text = (work / "build/qa.json").read_text()
            self.assertNotIn("Infinity", text)
            r = json.loads(text, parse_constant=lambda c: self.fail(f"non-JSON constant {c}"))
            self.assertIsNone(r["lufs"])
            self.assertTrue(any("lufs" in issue for issue in r["loudnessIssues"]))
            self.assertFalse(r["pass"])


if __name__ == "__main__":
    unittest.main()
