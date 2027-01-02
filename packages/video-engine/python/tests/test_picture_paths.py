"""build.py opens only pictures inside the chrome dir, whatever the manifest says.

Exercises build.py's real scene picture-selection path (chrome variants and
lower-third overlays) on both unpatched and patched code, intercepting ffmpeg
invocations instead of encoding video."""
import json
import runpy
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from helpers import SCRIPTS


class _CapturedInputs(Exception):
    def __init__(self, inputs: list[str]):
        self.inputs = inputs


def _run_scene_pictures(
    manifest: dict,
    prepare=None,
) -> tuple[Path, list[str] | None, str | None]:
    """Run build.py up to the first scene's ffmpeg call.

    Returns (chrome_dir, ffmpeg_inputs, exit_message).
    """
    with tempfile.TemporaryDirectory() as td:
        root = Path(td).resolve()
        work = root / "work"
        chrome = work / "chrome"
        (work / "audio/vo").mkdir(parents=True)
        (work / "audio/vo/durations.json").write_text("{}", encoding="utf-8")
        chrome.mkdir(parents=True)
        for base_png in ("bg.png", "mask_full.png", "mask.png"):
            (chrome / base_png).write_bytes(b"")
        for sc in manifest["scenes"]:
            name = sc["name"]
            rec_dir = work / "rec" / name
            rec_dir.mkdir(parents=True, exist_ok=True)
            (rec_dir / "frames.json").write_text(
                json.dumps({"t0": 0.0, "end": 1.0, "frames": [{"ts": 0.0, "file": "0001.png"}]}),
                encoding="utf-8",
            )
            (rec_dir / "events.json").write_text(
                json.dumps([{"t": 0.0, "type": "url", "data": "https://app.example/"}]),
                encoding="utf-8",
            )
            (work / "build" / name).parent.mkdir(parents=True, exist_ok=True)
        if prepare is not None:
            prepare(work, chrome)
        manifest_path = root / "video.json"
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

        def fake_run(cmd, *args, **kwargs):
            if any(str(a).endswith("mask_full.png") for a in cmd):
                return subprocess.CompletedProcess(cmd, 0)
            inputs = [cmd[i + 1] for i in range(len(cmd) - 1) if cmd[i] == "-i"]
            raise _CapturedInputs(inputs)

        argv = [str(SCRIPTS / "build.py"), str(manifest_path), str(work)]
        with mock.patch.object(sys, "argv", argv), mock.patch.object(subprocess, "run", side_effect=fake_run):
            try:
                runpy.run_path(str(SCRIPTS / "build.py"), run_name="__main__")
            except _CapturedInputs as captured:
                return chrome, captured.inputs, None
            except SystemExit as exc:
                return chrome, None, str(exc.code)
        raise AssertionError("build.py finished without invoking ffmpeg or exiting")


class PicturePaths(unittest.TestCase):
    def test_valid_picture_names_reach_ffmpeg(self):
        manifest = {
            "output": "Test.mp4",
            "chrome": {"app_1": {}},
            "scenes": [{"name": "s1", "chrome": "app_1", "lowerThird": {"text": "Beta"}}],
        }

        def prepare(_work: Path, chrome: Path):
            (chrome / "chrome-app_1.png").write_bytes(b"")
            (chrome / "lower-third-s1.png").write_bytes(b"")

        chrome, inputs, exit_msg = _run_scene_pictures(manifest, prepare)
        self.assertIsNone(exit_msg)
        self.assertIsNotNone(inputs)
        self.assertIn(str(chrome / "chrome-app_1.png"), inputs)
        self.assertIn(str(chrome / "lower-third-s1.png"), inputs)

    def test_invalid_and_traversal_chrome_variants_are_refused(self):
        for bad in ("../up", "a/../../up", "a\\b", "", "-a", "a.b", "a\n", "x" * 65, None, 3):
            manifest = {
                "output": "Test.mp4",
                "scenes": [{"name": "s1", "chrome": [{"match": "", "variant": bad}]}],
            }
            _, inputs, exit_msg = _run_scene_pictures(manifest)
            self.assertIsNone(inputs, f"unexpectedly passed {bad!r} to ffmpeg: {inputs}")
            self.assertIsNotNone(exit_msg, f"expected refusal for {bad!r}")
            self.assertIn("build:", exit_msg)

    def test_traversal_lower_third_scene_name_is_refused(self):
        name = "a/../../outside"
        manifest = {
            "output": "Test.mp4",
            "chrome": {"app_1": {}},
            "scenes": [{"name": name, "chrome": "app_1", "lowerThird": {"text": "Beta"}}],
        }

        def prepare(work: Path, chrome: Path):
            (work / "rec" / "a").mkdir(parents=True, exist_ok=True)
            (work / "build" / "a").mkdir(parents=True, exist_ok=True)
            (chrome / "lower-third-a").mkdir(parents=True, exist_ok=True)
            (chrome / "chrome-app_1.png").write_bytes(b"")
            (work / "outside.png").write_bytes(b"")

        _, inputs, exit_msg = _run_scene_pictures(manifest, prepare)
        self.assertIsNone(inputs, f"unexpectedly passed traversal lower-third to ffmpeg: {inputs}")
        self.assertIsNotNone(exit_msg)
        self.assertIn("build:", exit_msg)

    def test_recorded_frames_stay_in_their_scene(self):
        manifest = {"output": "Test.mp4", "chrome": {"a": {}}, "scenes": [{"name": "s1", "chrome": "a"}]}
        for bad in ("../up.png", "/abs.png", "a'\nfile 'b.png", "a/b.png", "", ".png", None):
            def prepare(work: Path, chrome: Path, bad=bad):
                (chrome / "chrome-a.png").write_bytes(b"")
                (work / "rec/s1/frames.json").write_text(
                    json.dumps({"t0": 0.0, "end": 1.0, "frames": [{"ts": 0.0, "file": bad}]}), encoding="utf-8"
                )

            _, inputs, exit_msg = _run_scene_pictures(manifest, prepare)
            self.assertIsNone(inputs, f"unexpectedly used {bad!r}")
            self.assertIn("build:", exit_msg or "")

    def test_symlink_out_of_chrome_dir_is_refused(self):
        with tempfile.TemporaryDirectory() as probe_dir:
            probe = Path(probe_dir)
            target = probe / "target.png"
            target.write_bytes(b"")
            try:
                (probe / "link.png").symlink_to(target)
            except OSError:
                self.skipTest("links need extra rights here")

        chrome_manifest = {
            "output": "Test.mp4",
            "chrome": {"app_1": {}},
            "scenes": [{"name": "s1", "chrome": "app_1"}],
        }

        def link_chrome(work: Path, chrome: Path):
            outside = work / "outside.png"
            outside.write_bytes(b"")
            (chrome / "chrome-app_1.png").symlink_to(outside)

        _, inputs, exit_msg = _run_scene_pictures(chrome_manifest, link_chrome)
        self.assertIsNone(inputs, f"unexpectedly followed chrome symlink: {inputs}")
        self.assertIsNotNone(exit_msg)
        self.assertIn("outside", exit_msg)

        lt_manifest = {
            "output": "Test.mp4",
            "chrome": {"app_1": {}},
            "scenes": [{"name": "s1", "chrome": "app_1", "lowerThird": {"text": "Beta"}}],
        }

        def link_lower_third(work: Path, chrome: Path):
            outside = work / "outside.png"
            outside.write_bytes(b"")
            (chrome / "chrome-app_1.png").write_bytes(b"")
            (chrome / "lower-third-s1.png").symlink_to(outside)

        _, inputs, exit_msg = _run_scene_pictures(lt_manifest, link_lower_third)
        self.assertIsNone(inputs, f"unexpectedly followed lower-third symlink: {inputs}")
        self.assertIsNotNone(exit_msg)
        self.assertIn("outside", exit_msg)


if __name__ == "__main__":
    unittest.main()
