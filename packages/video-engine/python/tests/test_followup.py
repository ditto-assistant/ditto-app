"""Bus limiter, mastering, intro config, sfx types and levels, alignBar, stems."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from helpers import SCRIPTS, load, make_work

audio = load("audio")
tts = load("tts")
SR = audio.SR


class StandaloneImport(unittest.TestCase):
    def test_audio_loads_with_importlib_without_sys_modules(self):
        code = ("import importlib.util, sys; spec = importlib.util.spec_from_file_location('anything', sys.argv[1]); "
                "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); "
                "assert 'anything' not in sys.modules; print(m.Cut([], 1.0, 1.0).total)")
        r = subprocess.run([sys.executable, "-I", "-c", code, str(SCRIPTS / "audio.py")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "1.0")


class Limiter(unittest.TestCase):
    def test_ceiling_holds_and_far_material_is_untouched(self):
        rng = np.random.default_rng(0)
        x = np.stack([rng.standard_normal(SR * 3) * 0.1] * 2, axis=1)
        x[SR + 100] = 3.0
        y = audio.limit(x, audio.db(-1))
        self.assertLessEqual(np.abs(y).max(), audio.db(-1) + 1e-12)
        self.assertTrue(np.array_equal(y[: SR // 2], x[: SR // 2]))
        self.assertTrue(np.array_equal(y[2 * SR :], x[2 * SR :]))
        g = y[:, 0] / np.where(x[:, 0] == 0, 1, x[:, 0])
        self.assertLess(np.abs(np.diff(g[SR - 3000 : SR + 3000])).max(), 0.05)  # smooth, no step

    def test_true_peak_mode_catches_inter_sample_peaks(self):
        t = np.arange(SR) / SR
        x = np.sin(2 * np.pi * (SR / 4) * t + np.pi / 4) * 0.999  # samples miss the crest
        self.assertGreater(audio.true_peak_db(x), 20 * np.log10(np.abs(x).max()) + 2)
        y = audio.limit(x, audio.db(-3), oversample=4)
        self.assertLessEqual(audio.true_peak_db(y), -3 + 0.1)

    def test_lufs_matches_the_reference_tone(self):
        # BS.1770 reference: a 997 Hz sine peaking at 0 dBFS in one channel reads -3.01 LUFS
        t = np.arange(SR * 5) / SR
        x = np.sin(2 * np.pi * 997 * t) * audio.db(-20)
        self.assertAlmostEqual(audio.lufs(x), -23.01, delta=0.05)
        self.assertAlmostEqual(audio.lufs(np.stack([x, x], 1)), audio.lufs(x) + 3.01, delta=0.05)

    def test_master_leaves_silence_alone_and_rejects_nan(self):
        y, info = audio.master(np.zeros((SR * 2, 2)))
        self.assertTrue(np.isfinite(y).all())
        self.assertEqual(np.abs(y).max(), 0.0)
        bad = np.zeros((SR, 2))
        bad[10, 0] = np.nan
        with self.assertRaisesRegex(ValueError, "non-finite"):
            audio.master(bad)

    def test_master_hits_loudness_and_true_peak(self):
        rng = np.random.default_rng(1)
        x = rng.standard_normal(SR * 8) * 0.05
        x[SR * 4 : SR * 4 + 50] = 0.9  # a lone transient
        y, info = audio.master(np.stack([x, x], 1), -16.0, -2.0)
        self.assertAlmostEqual(audio.lufs(y), -16.0, delta=0.15)
        self.assertLessEqual(audio.true_peak_db(y), -2.0 + 0.05)
        self.assertLessEqual(audio.true_peak_db(y, oversample=8), -2.0 + 0.3)
        self.assertEqual(info["ceilingDb"], -2.0)


class BusSelection(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.M, self.work, self.rows = make_work(self.root)
        self.cut = audio.Cut(self.rows, 15.4, 10.9, 4.0, 0.6)

    def tearDown(self):
        self._tmp.cleanup()

    def test_gating(self):
        self.assertFalse(audio.uses_bus_limiter({}))
        self.assertFalse(audio.uses_bus_limiter({"music": {"synth": "default"}, "sfx": {"palette": "classic"}}))
        self.assertTrue(audio.uses_bus_limiter({"sfx": {"palette": "wood"}}))
        self.assertTrue(audio.uses_bus_limiter({"music": {"file": "x.wav"}}))
        self.assertTrue(audio.uses_bus_limiter({"mix": {"limiter": True}}))
        self.assertFalse(audio.uses_bus_limiter({"sfx": {"palette": "wood"}, "mix": {"limiter": False}}))

    def test_one_loud_transient_no_longer_sets_the_whole_mix_level(self):
        # louder sfx used to scale the voice down everywhere (peak-normalized soft clip)
        def voice_level(M):
            st = audio.render(M, self.work, self.cut, False)
            seg = slice(int(3.75 * SR), int(4.15 * SR))  # s1's first word, before any sfx event
            return np.sqrt(np.mean(st.mix[seg, 0] ** 2))
        quiet = {**self.M, "sfx": {"palette": "wood", "seed": 1}}
        loud = {**self.M, "sfx": {"palette": "wood", "seed": 1, "gainDb": 24}}
        self.assertAlmostEqual(voice_level(loud) / voice_level(quiet), 1.0, delta=0.02)
        old_q = voice_level({**quiet, "mix": {"limiter": False}})
        old_l = voice_level({**loud, "mix": {"limiter": False}})
        self.assertLess(old_l / old_q, 0.7)  # the old behavior, for contrast

    def test_stems_sum_to_the_premix_and_report_margins(self):
        tr = self.root / "m.wav"
        sf.write(tr, np.random.default_rng(2).standard_normal((SR * 20, 2)) * 0.05, SR)
        M = {**self.M, "music": {"file": str(tr)}, "sfx": {"palette": "soft"}, "mix": {"ceilingDb": 20}}
        st = audio.render(M, self.work, self.cut, False)
        self.assertTrue(np.allclose(st.voice[:, None] + st.sfx[:, None] + st.music, st.mix))
        r = audio.margin_report(st)
        self.assertGreater(r["speakingWindows"], 5)
        self.assertLessEqual(r["p10"], r["p50"])
        quieter = audio.margin_report(audio.render({**M, "music": {"file": str(tr), "gainDb": -24}}, self.work, self.cut, False))
        self.assertAlmostEqual(quieter["p50"] - r["p50"], 12, delta=1.5)


class IntroConfig(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.M, self.work, self.rows = make_work(self.root)
        self.cut = audio.Cut(self.rows, 15.4, 10.9, 4.0, 0.6)
        self.n = int((self.cut.total + 0.5) * SR)

    def tearDown(self):
        self._tmp.cleanup()

    def sfx(self, **cfg):
        return audio.palette_sfx({"palette": "soft", "seed": 4, **cfg}, self.cut, self.n, True, self.work, self.root, "t")

    def intro_part(self, buf):
        return buf[: int(3.3 * SR)]  # before the first scene's events (s1 starts at 3.4)

    def test_default_and_true_are_the_original_bells(self):
        self.assertTrue(np.array_equal(self.sfx(), self.sfx(intro=True)))
        self.assertGreater(np.abs(self.intro_part(self.sfx())).max(), 0.1)

    def test_false_is_silent(self):
        self.assertEqual(np.abs(self.intro_part(self.sfx(intro=False))).max(), 0.0)

    def test_notes(self):
        buf = self.intro_part(self.sfx(intro={"notes": ["A4"], "shimmer": False}))
        seg = buf[int(3.1 * SR) : int(3.3 * SR)]
        f = np.argmax(np.abs(np.fft.rfft(seg))) * SR / len(seg)
        self.assertAlmostEqual(f, 440, delta=6)
        self.assertEqual(audio.note_midi("C5"), 72)
        self.assertEqual(audio.note_midi("Bb4"), 70)
        self.assertEqual(audio.note_midi("F#3"), 54)
        with self.assertRaises(ValueError):
            audio.note_midi("H2")

    def test_kit_intro_peaks_on_the_logo_landing(self):
        kit = self.root / "kit"
        kit.mkdir()
        x = np.zeros(SR * 2)
        x[int(1.5 * SR)] = 1.0  # the swell's peak, 1.5 s in
        sf.write(kit / "intro_01.wav", x, SR)
        buf = self.intro_part(self.sfx(kit=str(kit), intro="kit"))
        self.assertAlmostEqual(np.argmax(np.abs(buf)) / SR, 4.0 - 0.9, delta=0.002)
        with self.assertRaisesRegex(ValueError, "no intro_"):
            self.sfx(intro="kit")


class SfxTypes(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.M, self.work, self.rows = make_work(self.root)

    def tearDown(self):
        self._tmp.cleanup()

    def fx(self, **cfg):
        return audio.Sfx({"palette": "glass", "seed": 1, **cfg}, self.work, self.root, "t")

    def test_react_pops_and_card_tries_success(self):
        self.assertEqual(self.fx().sound("react")[1], "pop")
        kit = self.root / "kit"
        kit.mkdir()
        sf.write(kit / "success_01.wav", np.ones(100) * 0.5, SR)
        self.assertEqual(self.fx(kit=str(kit)).sound("card")[1], "success")

    def test_pitched_types_get_no_pitch_jitter_by_default(self):
        fx = self.fx()
        for kind in ("success", "card", "answer", "message", "react"):
            cents, gdb, _ = fx.pick.jitter("chime" if kind in audio.PITCHED else kind)
            self.assertEqual(cents, 0.0)
        cents = [self.fx().pick.jitter("key")[0] for _ in range(3)]
        self.assertTrue(any(abs(c) > 0 for c in cents))
        # explicit opt-in still works, per type
        fx = self.fx(types={"success": {"jitter": {"pitch": 50}}})
        sig0 = audio.PALETTES["glass"]["chime"]
        self.assertTrue(callable(sig0))
        hits = [fx.hit("success")[0] for _ in range(6)]
        self.assertGreater(len({len(h) for h in hits}), 1)  # repitched -> lengths vary

    def test_type_gain_and_enabled(self):
        a = self.fx(seed=3).hit("tab")[2]
        b = self.fx(seed=3, types={"tab": {"gainDb": -6}}).hit("tab")[2]
        self.assertAlmostEqual(b / a, audio.db(-6), places=6)
        cut = audio.Cut(self.rows, 15.4, 10.9, 4.0, 0.6)
        n = int((cut.total + 0.5) * SR)
        on = audio.palette_sfx({"palette": "glass", "seed": 2}, cut, n, False, self.work, None, "t")
        off = audio.palette_sfx({"palette": "glass", "seed": 2, "types": {"tab": {"enabled": False}}}, cut, n, False, self.work, None, "t")
        tab_at = int((7.4 - 0.12) * SR)
        self.assertGreater(np.abs(on[tab_at : tab_at + 2000]).max(), 0.01)
        self.assertLess(np.abs(off[tab_at : tab_at + 2000]).max(), np.abs(on[tab_at : tab_at + 2000]).max() / 10)
        with self.assertRaisesRegex(ValueError, "unknown bogus"):
            self.fx(types={"bogus": {}})

    def test_malformed_types_are_value_errors(self):
        with self.assertRaisesRegex(ValueError, "tab must be objects"):
            self.fx(types={"tab": False})
        with self.assertRaisesRegex(ValueError, "must be an object"):
            self.fx(types=["tab"])

    def test_per_file_normalization_evens_out_variants(self):
        kit = self.root / "kit"
        kit.mkdir()
        tt = np.arange(int(0.08 * SR)) / SR
        for i, amp in enumerate((1.0, 0.1)):
            sf.write(kit / f"click_{i}.wav", np.sin(2 * np.pi * 900 * tt) * amp, SR)
        per_type = audio.Kit.load(kit, "per-type").sounds["click"]
        per_file = audio.Kit.load(kit, "per-file").sounds["click"]
        ratio = lambda vs: audio.short_term_rms(vs[1]) / audio.short_term_rms(vs[0])  # noqa: E731
        self.assertAlmostEqual(ratio(per_type), 0.1, places=2)
        self.assertAlmostEqual(ratio(per_file), 1.0, places=2)
        with self.assertRaises(ValueError):
            audio.Kit.load(kit, "loudest")


class AlignBar(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.M, self.work, self.rows = make_work(self.root)
        self.cut = audio.Cut(self.rows, 15.4, 10.9, 4.0, 0.6)

    def tearDown(self):
        self._tmp.cleanup()

    def test_offset_from_bar_and_anchor(self):
        off = audio.align_offset({"alignBar": {"bpm": 120, "beatsPerBar": 4, "bar": 9, "at": "s2"}}, self.cut)
        self.assertAlmostEqual(off, 8 * 2.0 - 7.4)  # bar 9 starts 16 s into the track, lands on s2 at 7.4 s
        off = audio.align_offset({"alignBar": {"bpm": 120, "bar": 2, "at": {"scene": "s2", "event": "pause"}}}, self.cut)
        self.assertAlmostEqual(off, 2.0 - 7.9)
        self.assertAlmostEqual(audio.align_offset({"alignBar": {"bpm": 60, "bar": 1, "at": 3}}, self.cut), -3.0)
        with self.assertRaisesRegex(ValueError, "not both"):
            audio.align_offset({"alignBar": {"bpm": 60}, "offset": 1}, self.cut)

    def test_negative_offset_delays_once_without_skewing_level_or_loops(self):
        rng = np.random.default_rng(5)
        p = self.root / "noise.wav"
        sf.write(p, rng.standard_normal((SR * 3, 2)) * 0.1, SR, subtype="FLOAT")
        n = int(12 * SR)
        base = {"file": str(p), "fadeIn": 0, "fadeOut": 0, "gainDb": 0, "loop": True, "loopCrossfade": 0.1}
        late = audio.file_bed({**base, "alignBar": {"bpm": 60, "bar": 1, "at": 2.0}}, self.work, None, 11.5, n, self.cut)
        now = audio.file_bed(base, self.work, None, 11.5, n, self.cut)
        self.assertEqual(np.abs(late[: 2 * SR]).max(), 0.0)
        # same normalized level as the undelayed track
        self.assertAlmostEqual(audio.weighted_rms_db(late[2 * SR : 8 * SR]), audio.weighted_rms_db(now[: 6 * SR]), delta=0.3)
        # no silence repeated at loop seams: every 100 ms window after the delay has signal
        w = int(0.1 * SR)
        body = np.abs(late[2 * SR : int(11.5 * SR), 0])
        self.assertGreater(min(body[i : i + w].max() for i in range(0, len(body) - w, w)), 0.01)
        self.assertTrue(np.allclose(late[2 * SR : int(11.5 * SR)], now[: int(9.5 * SR)]))

    def test_near_silent_track_is_refused_for_normalization(self):
        p = self.root / "dc.wav"
        sf.write(p, np.zeros(SR * 5), SR)
        with self.assertRaisesRegex(ValueError, "near-silent"):
            audio.file_bed({"file": str(p)}, self.work, None, 3.0, SR * 4)

    def test_bar_lands_on_the_anchor_in_the_bed(self):
        tr = np.zeros(SR * 60)
        bar = 60 / 102 * 4
        tr[int(round(23 * bar * SR))] = 1.0  # downbeat of bar 24
        p = self.root / "clicks.wav"
        sf.write(p, tr, SR, subtype="FLOAT")
        cfg = {"file": str(p), "normalize": False, "gainDb": 0, "fadeIn": 0, "fadeOut": 0,
               "alignBar": {"bpm": 102, "beatsPerBar": 4, "bar": 24, "at": "s2"}}
        bed = audio.file_bed(cfg, self.work, None, self.cut.total, int((self.cut.total + 0.5) * SR), self.cut)
        self.assertAlmostEqual(np.argmax(np.abs(bed[:, 0])) / SR, 7.4, delta=1.5 / SR)
        cfg["alignBar"] = {"bpm": 102, "bar": 1, "at": 2.0}  # negative offset: the track starts 2 s in
        bed = audio.file_bed({**cfg, "file": str(p)}, self.work, None, self.cut.total, int((self.cut.total + 0.5) * SR), self.cut)
        self.assertEqual(np.abs(bed[: int(2 * SR) - 1]).max(), 0.0)


class TtsLines(unittest.TestCase):
    def test_line_overrides(self):
        cfg = {"voiceId": "v", "speed": 1.0, "lines": {"b": {"speed": 1.15, "kokoroSpeed": 1.2}}}
        self.assertEqual(tts.line_cfg(cfg, "a"), {"voiceId": "v", "speed": 1.0})
        self.assertEqual(tts.line_cfg(cfg, "b")["speed"], 1.15)
        self.assertEqual(tts.el_request("x", tts.line_cfg(cfg, "b"))[1]["voice_settings"], {"speed": 1.15})
        self.assertNotEqual(tts.cache_key(*tts.el_request("x", tts.line_cfg(cfg, "a"))),
                            tts.cache_key(*tts.el_request("x", tts.line_cfg(cfg, "b"))))

    def test_kokoro_line_speed(self):
        with tempfile.TemporaryDirectory() as d:
            m = Path(d) / "v.json"
            m.write_text(json.dumps({"vo": {"a": "One.", "b": "Two."},
                                     "tts": {"provider": "kokoro", "kokoroSpeed": 0.9, "lines": {"b": {"kokoroSpeed": 1.3}}}}))
            seen = []

            def kokoro():
                def speak(text, voice, speed):
                    seen.append(speed)
                    return np.zeros(2400), 24000
                return speak

            self.assertEqual(tts.main([str(m), str(Path(d) / "w")], log=lambda s: None, kokoro=kokoro), 0)
            self.assertEqual(seen, [0.9, 1.3])


if __name__ == "__main__":
    unittest.main()
