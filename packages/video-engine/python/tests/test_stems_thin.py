"""music.stems (per-stem gain, cues, voiceEq) and sfx thinning (every, maxRate)."""
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from helpers import load, make_work

audio = load("audio")
SR = audio.SR


def write_tone(path, freq, secs=20, amp=0.1):
    t = np.arange(int(secs * SR)) / SR
    x = np.sin(2 * np.pi * freq * t) * amp
    sf.write(path, np.stack([x, x], 1), SR, subtype="FLOAT")
    return x


class Fixture(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.M, self.work, self.rows = make_work(self.root)
        self.cut = audio.Cut(self.rows, 15.4, 10.9, 4.0, 0.6)
        self.n = int((self.cut.total + 0.5) * SR)

    def tearDown(self):
        self._tmp.cleanup()


class Stems(Fixture):
    def setUp(self):
        super().setUp()
        self.drums = write_tone(self.root / "drums.wav", 150)
        self.keys = write_tone(self.root / "keys.wav", 1000, secs=18, amp=0.05)  # a shorter tail is padded
        self.base = {"fadeIn": 0, "fadeOut": 0, "duckDb": 0}

    def music(self, **music):
        return audio.render({**self.M, "music": {**self.base, **music}}, self.work, self.cut, True).music

    def level(self, x, f, t0, t1):
        seg = audio.mono(x)[int(t0 * SR) : int(t1 * SR)]
        spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
        i = int(round(f * len(seg) / SR))
        return 20 * np.log10(spec[i - 2 : i + 3].max() + 1e-20)

    def test_stems_match_the_premixed_file(self):
        sf.write(self.root / "premix.wav", np.stack([self.drums + np.pad(self.keys, (0, len(self.drums) - len(self.keys)))] * 2, 1),
                 SR, subtype="FLOAT")
        via_file = self.music(file=str(self.root / "premix.wav"), loop=True, offset=1.0)
        via_stems = self.music(stems={"drums": str(self.root / "drums.wav"), "keys": {"file": str(self.root / "keys.wav")}},
                               loop=True, offset=1.0)
        self.assertTrue(np.allclose(via_file, via_stems, atol=1e-9))

    def test_drums_out_keys_stay(self):
        out = self.music(stems={"drums": {"file": str(self.root / "drums.wav"), "cues": [{"at": "s2", "gainDb": -60, "ramp": 0.05}]},
                                "keys": str(self.root / "keys.wav")})
        before, after = (5.0, 6.5), (8.5, 10.0)  # s2 starts at 7.4
        self.assertLess(self.level(out, 150, *after) - self.level(out, 150, *before), -50)
        self.assertAlmostEqual(self.level(out, 1000, *after) - self.level(out, 1000, *before), 0, delta=0.2)

    def test_per_stem_gain_and_voice_eq(self):
        plain = self.music(stems={"drums": str(self.root / "drums.wav"), "keys": str(self.root / "keys.wav")})
        out = self.music(stems={"drums": {"file": str(self.root / "drums.wav"), "gainDb": -6},
                                "keys": {"file": str(self.root / "keys.wav"), "voiceEq": {"bands": [{"f": 1000, "q": 1, "gainDb": -6}]}}})
        speaking, silent = (4.6, 4.9), (2.0, 3.0)
        self.assertAlmostEqual(self.level(out, 150, *silent) - self.level(plain, 150, *silent), -6, delta=0.1)
        self.assertAlmostEqual(self.level(out, 1000, *silent) - self.level(plain, 1000, *silent), 0, delta=0.1)
        self.assertLess(self.level(out, 1000, *speaking) - self.level(plain, 1000, *speaking), -4)

    def test_bus_limiter_and_errors(self):
        self.assertTrue(audio.uses_bus_limiter({"music": {"stems": {"a": "a.wav"}}}))
        for bad in ({"stems": {}}, {"stems": ["a.wav"]}, {"stems": {"a": {"gainDb": -3}}},
                    {"stems": {"a": str(self.root / "drums.wav")}, "file": str(self.root / "drums.wav")},
                    {"stems": {"a": {"file": str(self.root / "drums.wav"), "voiceEq": "yes"}}}):
            with self.assertRaises(ValueError, msg=bad):
                self.music(**bad)
        with self.assertRaises(FileNotFoundError):
            self.music(stems={"a": "missing.wav"})


class Thinning(Fixture):
    def fx(self, **types):
        return audio.Sfx({"palette": "glass", "seed": 1, "types": types}, self.work, None, "t")

    def test_every(self):
        fx = self.fx(key={"every": 3})
        self.assertEqual([fx.thin("key", i * 0.05) for i in range(7)], [True, False, False, True, False, False, True])
        self.assertTrue(all(fx.thin("click", i * 0.01) for i in range(5)))  # other types untouched

    def test_max_rate(self):
        fx = self.fx(key={"maxRate": 10})
        plays = [t for t in np.arange(0, 1.0, 0.04) if fx.thin("key", float(t))]
        self.assertEqual(len(plays), 9)  # 0, 0.12, 0.24, ... one per >= 0.1 s
        self.assertTrue(all(b - a >= 0.1 - 1e-9 for a, b in zip(plays, plays[1:])))

    def test_both_and_validation(self):
        fx = self.fx(key={"every": 2, "maxRate": 5})
        plays = [round(t, 2) for t in np.arange(0, 1.0, 0.05) if fx.thin("key", float(t))]
        self.assertEqual(plays, [0.0, 0.2, 0.4, 0.6, 0.8])
        for bad in ({"every": 0}, {"every": 1.5}, {"maxRate": 0}, {"maxRate": "fast"}):
            with self.assertRaises(ValueError, msg=bad):
                self.fx(key=bad)

    def test_tab_thinning_covers_scene_transitions(self):
        cfg = {"palette": "glass", "seed": 2}
        on = audio.palette_sfx(cfg, self.cut, self.n, False, self.work, None, "t")
        thin = audio.palette_sfx({**cfg, "types": {"tab": {"maxRate": 0.01}}}, self.cut, self.n, False, self.work, None, "t")
        tab_at = int((7.4 - 0.12) * SR)  # the only transition, s1 -> s2; nothing has played yet, so it plays
        self.assertTrue(np.array_equal(on[tab_at : tab_at + 2000], thin[tab_at : tab_at + 2000]))
        fx = audio.Sfx({**cfg, "types": {"tab": {"every": 2}}}, self.work, None, "t")
        self.assertEqual([fx.thin("tab", t) for t in (1.0, 2.0, 3.0)], [True, False, True])
        two = audio.Cut([*self.rows, {**self.rows[1], "scene": "s3", "start": 10.9, "events": []}], 15.4, 14.4, 4.0, 0.6)
        n2 = int((two.total + 0.5) * SR)
        a = audio.palette_sfx({**cfg, "types": {"tab": {"every": 2}}}, two, n2, False, self.work, None, "t")
        second = int((10.9 - 0.12) * SR)
        self.assertLess(np.abs(a[second : second + 2000]).max(), 1e-6)  # the 2nd transition is thinned out

    def test_thinned_mix_is_sparser_and_reproducible(self):
        cfg = {"palette": "glass", "seed": 2}
        full = audio.palette_sfx(cfg, self.cut, self.n, False, self.work, None, "t")
        thin_cfg = {**cfg, "types": {"key": {"every": 3}}}
        a = audio.palette_sfx(thin_cfg, self.cut, self.n, False, self.work, None, "t")
        b = audio.palette_sfx(thin_cfg, self.cut, self.n, False, self.work, None, "t")
        self.assertTrue(np.array_equal(a, b))
        typing = slice(int((3.4 + 1.0) * SR), int((3.4 + 1.33) * SR))  # the six keystrokes in s1
        self.assertLess(np.sum(a[typing] ** 2), np.sum(full[typing] ** 2) * 0.6)


if __name__ == "__main__":
    unittest.main()
