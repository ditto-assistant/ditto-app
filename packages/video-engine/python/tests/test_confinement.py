"""The manifest's output stays a bare .mp4 name inside <work>/out/."""
import json
import tempfile
import unittest
from pathlib import Path

from helpers import load

audio = load("audio")
qa = load("qa")


class OutputName(unittest.TestCase):
    def test_bare_mp4_name(self):
        for ok in ("Demo.mp4", "a-b_c.mp4"):
            self.assertTrue(audio.bare_mp4_name(ok), ok)
        for bad in ("../x.mp4", "out/x.mp4", "/tmp/x.mp4", "x.mov", ".mp4", "a\\b.mp4", None, 3):
            self.assertFalse(audio.bare_mp4_name(bad), bad)

    def test_qa_refuses_an_output_outside_the_work_dir(self):
        with tempfile.TemporaryDirectory() as d:
            m = Path(d) / "video.json"
            m.write_text(json.dumps({"output": "../../escape.mp4", "scenes": []}))
            self.assertEqual(qa.main([str(m), d]), 2)
            self.assertFalse((Path(d) / "build/qa.json").exists())

    def test_drive_relative_names_are_refused(self):
        # On Windows `C:x.mp4` resolves against drive C's current directory,
        # not <work>/out/, so any ':' is refused on every platform.
        for bad in ("C:x.mp4", "D:demo.mp4", "a:b.mp4"):
            self.assertFalse(audio.bare_mp4_name(bad), bad)
        with tempfile.TemporaryDirectory() as d:
            m = Path(d) / "video.json"
            m.write_text(json.dumps({"output": "C:escape.mp4", "scenes": []}))
            self.assertEqual(qa.main([str(m), d]), 2)


if __name__ == "__main__":
    unittest.main()
