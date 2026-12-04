"""music.voiceEq (narrator-keyed dynamic EQ) and the phone-speaker margin check."""
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from helpers import load, make_work

audio = load("audio")
SR = audio.SR


def tone_track(path, freqs, secs=20):
    t = np.arange(int(secs * SR)) / SR
    x = sum(np.sin(2 * np.pi * f * t) for f in freqs) * 0.1
    sf.write(path, np.stack([x, x], 1), SR, subtype="FLOAT")


class VoiceEq(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.M, self.work, self.rows = make_work(self.root)
        self.cut = audio.Cut(self.rows, 15.4, 10.9, 4.0, 0.6)
        self.track = self.root / "tones.wav"
        tone_track(self.track, (200, 1000, 3000, 8000))
        self.music = {"file": str(self.track), "normalize": False, "gainDb": 0, "fadeIn": 0, "fadeOut": 0, "duckDb": 0}

    def tearDown(self):
        self._tmp.cleanup()

    def render(self, **music):
        return audio.render({**self.M, "music": {**self.music, **music}}, self.work, self.cut, True)

    def band_db(self, x, f, t0, t1):
        seg = audio.mono(x)[int(t0 * SR) : int(t1 * SR)]
        spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
        i = int(round(f * len(seg) / SR))
        return 20 * np.log10(spec[i - 2 : i + 3].max())

    def test_off_by_default_and_false_is_identical(self):
        base = self.render()
        for off in (None, False):
            st = self.render(voiceEq=off)
            self.assertTrue(np.array_equal(st.mix, base.mix))
            self.assertIsNone(st.music_dry)

    def test_dips_the_bands_only_while_the_voice_speaks(self):
        dry = self.render().music
        wet = self.render(voiceEq={"bands": [{"f": 200, "q": 1.0, "gainDb": -4}, {"f": 3000, "q": 1.0, "gainDb": -4}]}).music
        speaking, silent = (4.6, 4.9), (2.0, 3.0)  # s1's voice vs the intro before any voice
        for f, want in ((200, -4), (3000, -4), (1000, 0), (8000, 0)):
            dip = self.band_db(wet, f, *speaking) - self.band_db(dry, f, *speaking)
            self.assertAlmostEqual(dip, want, delta=0.8 if want else 0.6, msg=f"{f} Hz")
            self.assertAlmostEqual(self.band_db(wet, f, *silent) - self.band_db(dry, f, *silent), 0, delta=0.05)

    def test_uses_the_duck_envelope(self):
        act = audio.voice_activity(np.r_[np.zeros(SR), 0.5 * np.ones(SR), np.zeros(SR * 2)])
        g = audio.sidechain(np.r_[np.zeros(SR), 0.5 * np.ones(SR), np.zeros(SR * 2)], -10)
        self.assertTrue(np.allclose(10 ** (-10 * act / 20), g))

    def test_true_uses_the_default_bands_and_bad_config_fails(self):
        st = self.render(voiceEq=True)
        self.assertEqual(st.eq_bands, audio.VOICE_EQ_BANDS)
        with self.assertRaises(ValueError):
            self.render(voiceEq="yes")
        with self.assertRaises(ValueError):
            self.render(voiceEq={"bands": [{"f": 5, "gainDb": -3}]})
        for bad in ([{"f": 200}], [{"gainDb": -3}], ["200"], {"f": 200}, [{"f": "x", "gainDb": -3}], [{"f": 200, "gainDb": None}]):
            with self.assertRaises(ValueError, msg=bad):
                self.render(voiceEq={"bands": bad})

    def test_works_on_the_synth_bed_too_and_legacy_stays_identical(self):
        legacy = audio.render(self.M, self.work, self.cut, True)
        with_eq = audio.render({**self.M, "music": {"synth": "default", "voiceEq": {}}}, self.work, self.cut, True)
        self.assertIsNone(legacy.music_dry)
        self.assertFalse(np.array_equal(legacy.music, with_eq.music))
        self.assertTrue(np.array_equal(legacy.music, with_eq.music_dry))

    def test_report_shows_the_dip_and_the_margin_it_bought(self):
        st = self.render(voiceEq={"bands": [{"f": 200, "q": 1.0, "gainDb": -4}, {"f": 3000, "q": 1.0, "gainDb": -4}]})
        r = audio.margin_report(st)
        bands = {b["f"]: b["dipWhileSpeakingDb"] for b in r["voiceEq"]["bands"]}
        self.assertLess(bands[200], -2)
        self.assertLess(bands[3000], -2)
        self.assertGreater(r["voiceEq"]["p50GainDb"], 0)
        self.assertNotIn("voiceEq", audio.margin_report(self.render()))
        json.dumps(r)


class PhoneCheck(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.M, self.work, self.rows = make_work(self.root)
        self.cut = audio.Cut(self.rows, 15.4, 10.9, 4.0, 0.6)

    def tearDown(self):
        self._tmp.cleanup()

    def test_phone_chain_is_the_reference_minus_its_dynamics(self):
        self.assertTrue(audio.PHONE_FILTER.startswith(audio.PHONE_LINEAR + ",acompressor"))
        t = np.arange(SR) / SR
        lo, mid = audio.phone(np.sin(2 * np.pi * 80 * t)), audio.phone(np.sin(2 * np.pi * 2800 * t))
        self.assertLess(np.abs(lo[SR // 2 :]).max(), 0.1)  # the 280 Hz high-passes kill bass
        self.assertGreater(np.abs(mid[SR // 2 :]).max(), 1.2)  # +5 dB presence bump

    def test_bass_heavy_music_masks_less_on_a_phone(self):
        track = self.root / "bass.wav"
        tone_track(track, (60, 90))
        st = audio.render({**self.M, "music": {"file": str(track), "gainDb": -6}}, self.work, self.cut, True)
        r = audio.margin_report(st, phone_check=True)
        self.assertGreater(r["phone"]["p50"], r["p50"] + 10)
        self.assertNotIn("phone", audio.margin_report(st))


if __name__ == "__main__":
    unittest.main()
