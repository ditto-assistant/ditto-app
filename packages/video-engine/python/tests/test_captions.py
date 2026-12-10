"""captions.py: real character alignment first, pause snapping as fallback."""
import json
import tempfile
import unittest
from pathlib import Path

from helpers import load, make_work

captions = load("captions")


def fake_align(text, t0=0.2, per_char=0.05, pauses=None):
    """Even per-character times, with extra silence after given indices."""
    pauses = pauses or {}
    starts, ends, t = [], [], t0
    for i, _ in enumerate(text):
        starts.append(t)
        t += per_char
        ends.append(t)
        t += pauses.get(i, 0.0)
    return {"text": text, "characters": list(text), "start": starts, "end": ends}


class Aligned(unittest.TestCase):
    TEXT = "Paste the token into the card. Discord checks it, and it's saved straight to your encrypted Secrets."

    def test_cues_start_on_their_first_word(self):
        chunks = captions.split_cues(self.TEXT)
        self.assertEqual(len(chunks), 2)
        al = fake_align(self.TEXT, pauses={self.TEXT.index("."): 0.4})
        edges = captions.aligned_edges(chunks, self.TEXT, al)
        i = self.TEXT.index("Discord")
        self.assertAlmostEqual(edges[0], 0.2)
        self.assertAlmostEqual(edges[1], al["start"][i] - 0.1)  # switch just before "Discord"
        self.assertAlmostEqual(edges[2], al["end"][-1] + 0.25)

    def test_repeated_words_do_not_pull_a_cue_back(self):
        # "Ditto" starts the second cue and also sits inside the first one
        text = ("Save the token and Ditto keeps it in your encrypted Secrets. "
                "Ditto then registers the slash command in your server for everyone.")
        chunks = captions.split_cues(text)
        self.assertEqual(len(chunks), 2)
        al = fake_align(text)
        edges = captions.aligned_edges(chunks, text, al)
        second = text.index("Ditto then")
        self.assertAlmostEqual(edges[1], al["start"][second], delta=0.11)

    def test_caption_override_maps_by_share_to_a_word_start(self):
        spoken = "Now anyone can type slash ditto, and get answers from your Ditto, with its memory, under your bot's own name."
        shown = "Now anyone can type /ditto and get answers from your Ditto, with its memory, under your bot's own name."
        chunks = captions.split_cues(shown)
        edges = captions.aligned_edges(chunks, spoken, fake_align(spoken))
        self.assertEqual(len(edges), len(chunks) + 1)
        self.assertEqual(edges, sorted(edges))
        # every inner edge sits just before a word in the spoken line
        starts = fake_align(spoken)["start"]
        word_starts = [starts[i] for i in range(len(spoken)) if spoken[i] != " " and (i == 0 or spoken[i - 1] == " ")]
        for e in edges[1:-1]:
            self.assertTrue(any(abs(e - (w - 0.0)) < 0.11 for w in word_starts), e)

    def test_mismatched_alignment_is_ignored(self):
        self.assertIsNone(captions.aligned_edges(["Hi."], "Hi.", fake_align("Hello.")))
        self.assertIsNone(captions.aligned_edges(["Hi."], "Hi.", {"characters": list("Hi."), "start": [0, 1], "end": [1, 2, 3]}))


class BuildSrt(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.M, self.work, _ = make_work(Path(self._tmp.name))

    def tearDown(self):
        self._tmp.cleanup()

    def test_alignment_file_wins_and_its_absence_falls_back(self):
        before = captions.build_srt(self.M, self.work)
        text = self.M["vo"]["s1"]
        al = fake_align(text, t0=0.3, per_char=0.03)
        (self.work / "audio/vo/s1.align.json").write_text(json.dumps(al))
        after = captions.build_srt(self.M, self.work)
        self.assertNotEqual(before, after)
        # first cue starts at scene start + vo offset + first character time
        first = after.split("\n")[1].split(" --> ")[0]
        self.assertEqual(first, captions.ts(3.4 + 0.3 + 0.3))
        (self.work / "audio/vo/s1.align.json").unlink()
        self.assertEqual(captions.build_srt(self.M, self.work), before)


if __name__ == "__main__":
    unittest.main()
