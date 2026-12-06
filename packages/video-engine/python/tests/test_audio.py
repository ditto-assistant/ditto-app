"""Music, cues, ducking, loops and sound effects in audio.py."""
import json
import tempfile
import unittest
from math import gcd
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfilt

from helpers import load, make_work

audio = load("audio")
SR = audio.SR


def original_mix(M, W, timeline, TOTAL, MAIN_END, INTRO, intro, XF=0.6):
    """The audio section of build.py before music files, cues and sfx kits,
    copied verbatim (only wrapped in a function). The golden reference for
    backward compatibility."""
    N = int((TOTAL + 0.5) * SR)
    mix_vo, mix_sfx, mus = np.zeros(N), np.zeros(N), np.zeros(N)
    rng = np.random.default_rng(7)

    def place(buf, sig, at, gain=1.0):
        i = int(at * SR)
        if 0 <= i < len(buf):
            j = min(len(buf), i + len(sig))
            buf[i:j] += sig[: j - i] * gain

    def bp(sig, lo, hi):
        return sosfilt(butter(2, [lo, hi], btype="band", fs=SR, output="sos"), sig)

    def lp(sig, f):
        return sosfilt(butter(2, f, btype="low", fs=SR, output="sos"), sig)

    def env(n, a, d):
        tt = np.arange(n) / SR
        return np.minimum(1, tt / max(a, 1e-4)) * np.exp(-tt / d)

    def tone(f, dur, a=0.004, d=0.35, harm=(1, 0.3, 0.1)):
        n = int(dur * SR)
        tt = np.arange(n) / SR
        return sum(h * np.sin(2 * np.pi * f * (k + 1) * tt) for k, h in enumerate(harm)) * env(n, a, d)

    def click():
        n = int(0.05 * SR)
        return bp(rng.standard_normal(n), 1800, 6000) * env(n, 0.0005, 0.006) * 0.9 + np.sin(2 * np.pi * 180 * np.arange(n) / SR) * env(n, 0.001, 0.012) * 0.5

    def key():
        n = int(0.04 * SR)
        f = rng.uniform(2500, 4200)
        s = bp(rng.standard_normal(n), f * 0.6, f * 1.3) * env(n, 0.0003, rng.uniform(0.004, 0.008))
        return (s + np.sin(2 * np.pi * rng.uniform(140, 220) * np.arange(n) / SR) * env(n, 0.001, 0.006) * 0.25) * rng.uniform(0.6, 1.0)

    def chime():
        s = np.zeros(int(0.9 * SR))
        a, b = tone(1318.5, 0.9, d=0.25), tone(1975.5, 0.8, d=0.3)
        s[: len(a)] += a
        k = int(0.09 * SR)
        s[k : k + len(b)] += b[: len(s) - k]
        return s * 0.35

    def pop():
        n = int(0.25 * SR)
        tt = np.arange(n) / SR
        s = np.sin(2 * np.pi * np.cumsum(700 + 500 * np.exp(-tt / 0.03)) / SR) * env(n, 0.002, 0.07)
        return (s + tone(1046.5, 0.25, d=0.09) * 0.4) * 0.45

    def whoosh(d=0.35):
        n = int(d * SR)
        tt = np.arange(n) / SR
        return bp(rng.standard_normal(n), 400, 3000) * np.sin(np.pi * tt / d) ** 2 * 0.12

    def load_vo(key):
        v, vsr = sf.read(W / f"audio/vo/{key}.wav")
        if v.ndim > 1:
            v = v.mean(axis=1)
        g = gcd(SR, vsr)
        v = resample_poly(v, SR // g, vsr // g)
        return v / (np.abs(v).max() + 1e-9) * 0.85

    SFX = {"click": (click, 0.55), "key": (key, 0.35), "success": (chime, 0.5), "card": (chime, 0.5),
           "answer": (pop, 0.6), "message": (pop, 0.6), "send": (lambda: whoosh(0.22), 0.8)}
    for i, sc in enumerate(timeline):
        for e in sc["events"]:
            at = sc["start"] + e["t"]
            if e["type"] == "paste":
                place(mix_sfx, key(), at, 0.4)
                place(mix_sfx, key(), at + 0.05, 0.35)
            elif e["type"] in SFX:
                fn, g = SFX[e["type"]]
                place(mix_sfx, fn(), at + (0.05 if fn is chime else 0), g)
        if i:
            place(mix_sfx, whoosh(0.3), sc["start"] - 0.12, 0.9)  # tab switch
        if sc["vo"]:
            place(mix_vo, load_vo(sc["vo"]), sc["start"] + sc["vo_off"])
    if M.get("outroVo"):
        place(mix_vo, load_vo(M["outroVo"]), MAIN_END - XF + M.get("outroVoOffset", 1.6))
    if intro:  # shimmer into the logo, then a soft hit as it lands
        n = int(3.2 * SR)
        place(mix_sfx, bp(rng.standard_normal(n), 3000, 9000) * (np.arange(n) / n) ** 2 * 0.05, 0.2)
        place(mix_sfx, tone(523.25, 2.5, d=0.9, harm=(1, .4, .2)) * 0.25, INTRO - 0.9)
        place(mix_sfx, tone(783.99, 2.5, d=0.9, harm=(1, .3)) * 0.18, INTRO - 0.9)

    beat = 60 / M.get("bpm", 96)
    midi = lambda m: 440 * 2 ** ((m - 69) / 12)  # noqa: E731
    prog = [[53, 57, 60, 64], [57, 60, 64, 67], [50, 57, 60, 64], [48, 55, 59, 62]]
    pos, ci = 0.0, 0
    while pos < TOTAL:
        chord, L = prog[ci % 4], beat * 8
        n = int(L * SR)
        tt = np.arange(n) / SR
        pad = sum(np.sin(2 * np.pi * midi(m + 12) * (1 + det / 100) * tt) + 0.25 * np.sin(4 * np.pi * midi(m + 12) * tt) for m in chord for det in (-0.12, 0.12))
        shape = np.minimum(1, tt / 0.8) * np.minimum(1, (L - tt) / 0.8)
        place(mus, lp(pad, 1800) * shape * 0.035, pos)
        place(mus, np.sin(2 * np.pi * midi(chord[0] - 12) * tt) * shape * 0.09, pos)
        arp = chord + [chord[1] + 12]
        for k in range(16):
            m = arp[[0, 2, 1, 3, 4, 3, 1, 2][k % 8]] + 12
            place(mus, lp(tone(midi(m), 0.6, a=0.002, d=0.22, harm=(1, 0.5, 0.2, 0.1)), 3500) * 0.05 * (1 if k % 2 == 0 else 0.7), pos + k * beat / 2)
        pos += L
        ci += 1
    tt = np.arange(N) / SR
    mus *= np.clip(tt / 2.5, 0, 1) * np.clip((TOTAL + 0.3 - tt) / 2.5, 0, 1)
    win = int(0.25 * SR)
    venv = np.convolve(np.abs(mix_vo), np.ones(win) / win, mode="same")
    duck = np.convolve(1 - 0.55 * np.clip(venv / 0.05, 0, 1), np.ones(int(0.15 * SR)) / int(0.15 * SR), mode="same")
    mix = mix_vo + mix_sfx * 0.9 + mus * duck * M.get("musicGain", 1.4)
    mix = np.tanh(mix / max(np.abs(mix).max(), 1e-9) * 1.3) * 0.89
    return np.stack([mix, mix], axis=1)


class Fixture(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.M, self.work, self.rows = make_work(self.root)
        self.main_end = 10.9
        self.cut = audio.Cut(self.rows, self.main_end + 6 - 0.6, self.main_end, 4.0, 0.6)

    def tearDown(self):
        self._tmp.cleanup()

    def n(self):
        return int((self.cut.total + 0.5) * SR)


class BackwardCompat(Fixture):
    def test_absent_blocks_match_the_original_pipeline_exactly(self):
        want = original_mix(self.M, self.work, self.rows, self.cut.total, self.main_end, 4.0, True)
        got = audio.mix(self.M, self.work, self.cut, True)
        self.assertEqual(got.shape, want.shape)
        self.assertTrue(np.array_equal(got, want), f"max diff {np.abs(got - want).max()}")

    def test_explicit_default_synth_and_classic_sfx_match_too(self):
        want = original_mix(self.M, self.work, self.rows, self.cut.total, self.main_end, 4.0, True)
        M = {**self.M, "music": {"synth": "default"}, "sfx": {"palette": "classic"}}
        self.assertTrue(np.array_equal(audio.mix(M, self.work, self.cut, True), want))

    def test_no_intro_and_other_bpm_match(self):
        M = {**self.M, "bpm": 92, "musicGain": 1.1}
        cut = audio.Cut(self.rows, self.main_end, self.main_end, 0.0, 0.6)
        want = original_mix(M, self.work, self.rows, cut.total, self.main_end, 0.0, False)
        self.assertTrue(np.array_equal(audio.mix(M, self.work, cut, False), want))

    def test_unknown_synth_fails(self):
        with self.assertRaises(ValueError):
            audio.mix({**self.M, "music": {"synth": "jazz"}}, self.work, self.cut, True)


class Cues(Fixture):
    def at(self, curve, t):
        return curve[int(round(t * SR))]

    def test_cue_times_resolve_scene_seconds_and_events(self):
        c = self.cut
        self.assertAlmostEqual(audio.cue_time({"at": "s2"}, c), 7.4)
        self.assertAlmostEqual(audio.cue_time({"at": 12.5}, c), 12.5)
        self.assertAlmostEqual(audio.cue_time({"scene": "s2", "event": "pause"}, c), 7.9)
        self.assertAlmostEqual(audio.cue_time({"scene": "s2", "event": "pause", "nth": 1}, c), 9.6)
        self.assertAlmostEqual(audio.cue_time({"at": "s2", "offset": -0.5}, c), 6.9)
        self.assertAlmostEqual(audio.cue_time({"scene": "s2"}, c), 7.4)
        self.assertAlmostEqual(audio.cue_time({"at": "end"}, c), c.total)
        self.assertAlmostEqual(audio.cue_time({"scene": "s1", "event": "key", "data": "p"}, c), 3.4 + 1.0 + 0.06 * 2)

    def test_bad_cues_explain_themselves(self):
        with self.assertRaisesRegex(ValueError, "no scene 'nope'.*s1, s2"):
            audio.cue_time({"at": "nope"}, self.cut)
        with self.assertRaisesRegex(ValueError, "0 'drop' event"):
            audio.cue_time({"scene": "s2", "event": "drop"}, self.cut)
        with self.assertRaisesRegex(ValueError, "#2"):
            audio.cue_time({"scene": "s2", "event": "pause", "nth": 2}, self.cut)
        with self.assertRaises(ValueError):
            audio.cue_time({"gainDb": -3}, self.cut)

    def test_ramps_are_linear_in_db_and_hold(self):
        n = self.n()
        g = audio.automation([{"at": 2.0, "gainDb": -6, "ramp": 1.0}, {"at": "s2", "gainDb": -40, "ramp": 0.4}], self.cut, n)
        self.assertEqual(self.at(g, 1.0), 0.0)
        self.assertAlmostEqual(self.at(g, 2.5), -3.0, places=3)
        self.assertAlmostEqual(self.at(g, 3.0), -6.0, places=3)
        self.assertAlmostEqual(self.at(g, 7.0), -6.0, places=3)
        self.assertAlmostEqual(self.at(g, 7.6), -6 + (-34) * 0.5, places=3)
        self.assertAlmostEqual(self.at(g, 9.0), -40.0, places=3)
        self.assertAlmostEqual(g[-1], -40.0, places=3)

    def test_a_cue_mid_ramp_starts_from_the_current_value(self):
        g = audio.automation([{"at": 1.0, "gainDb": -20, "ramp": 2.0}, {"at": 2.0, "gainDb": 0, "ramp": 1.0}], self.cut, self.n())
        self.assertAlmostEqual(self.at(g, 2.0), -10.0, places=3)  # halfway down
        self.assertAlmostEqual(self.at(g, 2.5), -5.0, places=3)  # back up from there
        self.assertAlmostEqual(self.at(g, 3.5), 0.0, places=3)
        self.assertGreaterEqual(g.min(), -10.0 - 1e-6)  # never reaches -20

    def test_cue_order_in_the_manifest_does_not_matter(self):
        a = [{"at": 5.0, "gainDb": -10}, {"at": 1.0, "gainDb": -3}]
        self.assertTrue(np.array_equal(audio.automation(a, self.cut, self.n()), audio.automation(a[::-1], self.cut, self.n())))

    def test_cues_shape_the_file_music_in_the_mix(self):
        track = self.root / "flat.wav"
        sf.write(track, np.full((SR * 30, 2), 0.1), SR)
        base = {"file": str(track), "fadeIn": 0, "fadeOut": 0, "duckDb": 0, "normalize": False}
        M = {**self.M, "outroVo": None, "vo": {}, "music": base}
        rows = [{**r, "vo": None} for r in self.rows]
        cut = audio.Cut(rows, self.cut.total, self.main_end, 0.0)
        bed = audio.file_bed(base, self.work, None, cut.total, self.n())
        g = audio.automation([{"at": "s2", "gainDb": -20, "ramp": 0.01}], cut, self.n())
        lvl = lambda t: abs((bed[:, 0] * 10 ** (g / 20))[int(t * SR)])  # noqa: E731
        self.assertAlmostEqual(lvl(9.0) / lvl(5.0), 0.1, places=3)
        # and the same through mix(): the music drops 20 dB after s2 starts
        out = audio.mix({**M, "music": {**base, "cues": [{"at": "s2", "gainDb": -20, "ramp": 0.01}]}, "sfx": {"gainDb": -200}}, self.work, cut, False)
        lin = out[:, 0]  # a music file selects the linear bus limiter, which doesn't engage here
        self.assertAlmostEqual(np.abs(lin[int(9 * SR):int(9.5 * SR)]).mean() / np.abs(lin[int(5 * SR):int(5.5 * SR)]).mean(), 0.1, delta=0.002)


class Ducking(unittest.TestCase):
    def test_sidechain_dips_smoothly_and_recovers(self):
        vo = np.zeros(SR * 6)
        tt = np.arange(SR * 2) / SR
        vo[SR * 2 : SR * 4] = 0.5 * np.sin(2 * np.pi * 200 * tt)
        g = 20 * np.log10(audio.sidechain(vo, -10))
        self.assertGreater(g[int(1.0 * SR)], -0.01)  # silence: untouched
        self.assertAlmostEqual(g[int(3.5 * SR)], -10, delta=0.2)  # speech: fully ducked
        self.assertLess(g[int(2.0 * SR)], -0.5)  # lookahead: already moving at the onset
        self.assertGreater(g[int(4.3 * SR)], g[int(3.5 * SR)] + 1)  # releasing after speech
        self.assertGreater(g[int(5.9 * SR)], -1.0)  # recovered
        self.assertLess(np.abs(np.diff(g)).max(), 0.01)  # no steps: < 0.01 dB per sample

    def test_word_gaps_do_not_pump(self):
        vo = np.zeros(SR * 4)
        for a in (1.0, 1.5, 2.0):  # 0.4 s words, 0.1 s gaps
            tt = np.arange(int(0.4 * SR)) / SR
            vo[int(a * SR) : int(a * SR) + len(tt)] = 0.5 * np.sin(2 * np.pi * 200 * tt)
        g = 20 * np.log10(audio.sidechain(vo, -10))
        self.assertLess(g[int(1.45 * SR) : int(2.3 * SR)].max(), -9.0)


class LoopsAndFades(Fixture):
    def clicks(self, beat_s=60 / 86, beats=10, sr=SR):
        """A click on every beat, so the bar grid is visible in the output."""
        tr = np.zeros(int(beats * beat_s * sr) + 10)
        for b in range(beats):
            tr[int(round(b * beat_s * sr))] = 1.0
        return tr

    def test_bar_loops_keep_the_downbeat_grid(self):
        beat = 60 / 86
        tr = self.clicks(beat, 10)  # 2.5 bars of 4/4
        n = int(20 * SR)
        out = audio.loop_track(tr, n, bpm=86, beats_per_bar=4)
        L = 2 * 4 * beat * SR  # 2 whole bars fit with a one-beat tail
        for k in range(1, int(n // L)):
            self.assertGreater(out[round(k * L)], 0.0, f"repeat {k} not on the grid")
            self.assertAlmostEqual(out[round(k * L) + round(beat * SR)], 1.0, places=6)  # past the crossfade: full level
        hits = np.flatnonzero(out > 1e-9)
        offgrid = [h for h in hits if abs(h / (beat * SR) - round(h / (beat * SR))) * beat * SR > 2]
        self.assertEqual(offgrid, [])

    def test_crossfade_is_smooth(self):
        rng = np.random.default_rng(1)
        tr = np.cumsum(rng.standard_normal(SR * 5)) * 1e-3  # brown noise: smooth, no clicks of its own
        tr = np.stack([tr, -tr], axis=1)
        out = audio.loop_track(tr, SR * 17, xfade=0.5)
        self.assertEqual(out.shape, (SR * 17, 2))
        self.assertLess(np.abs(np.diff(out[:, 0])).max(), np.abs(np.diff(tr[:, 0])).max() * 3)

    def test_track_too_short_for_a_bar_fails_clearly(self):
        with self.assertRaisesRegex(ValueError, "shorter than one bar"):
            audio.loop_track(np.zeros(SR), SR * 5, bpm=60)

    def bed(self, cfg, total=10.0):
        n = int((total + 0.5) * SR)
        return audio.file_bed(cfg, self.work, None, total, n)[:, 0], n

    def write(self, secs, name="t.wav", stereo=True):
        p = self.root / name
        x = np.full(int(secs * SR), 0.2)
        sf.write(p, np.stack([x, x], 1) if stereo else x, SR)
        return p

    def test_longer_track_fades_out_at_the_video_end(self):
        b, n = self.bed({"file": str(self.write(30)), "fadeIn": 1, "fadeOut": 2, "normalize": False, "gainDb": 0})
        self.assertAlmostEqual(b[0], 0.0)
        self.assertAlmostEqual(b[int(0.5 * SR)], 0.2 * np.sin(np.pi / 4), places=3)
        self.assertAlmostEqual(b[int(5 * SR)], 0.2, places=3)
        self.assertAlmostEqual(b[int(9 * SR)], 0.2 * np.cos(np.pi / 4), places=3)
        self.assertLess(abs(b[int(10 * SR) - 1]), 1e-3)
        self.assertEqual(np.abs(b[int(10 * SR):]).max(), 0.0)

    def test_shorter_track_without_loop_fades_where_it_ends(self):
        b, _ = self.bed({"file": str(self.write(6, stereo=False)), "fadeIn": 0, "fadeOut": 1, "normalize": False, "gainDb": 0})
        self.assertAlmostEqual(b[int(3 * SR)], 0.2, places=3)
        self.assertAlmostEqual(b[int(5.5 * SR)], 0.2 * np.cos(np.pi / 4), places=3)
        self.assertEqual(np.abs(b[int(6 * SR):]).max(), 0.0)

    def test_shorter_track_with_loop_fills_the_video(self):
        b, _ = self.bed({"file": str(self.write(4)), "loop": True, "fadeIn": 0, "fadeOut": 1, "normalize": False, "gainDb": 0,
                         "loopBars": {"bpm": 120, "beatsPerBar": 4}})
        self.assertGreater(np.abs(b[int(8 * SR)]), 0.1)
        self.assertLess(abs(b[int(10 * SR) - 1]), 1e-3)

    def test_offset_skips_into_the_track(self):
        p = self.root / "ramp.wav"
        sf.write(p, np.linspace(0, 0.5, SR * 20), SR)
        b, _ = self.bed({"file": str(p), "offset": 10, "fadeIn": 0, "fadeOut": 0, "normalize": False, "gainDb": 0})
        self.assertAlmostEqual(b[0], 0.25, places=3)

    def test_gain_is_relative_to_a_normalized_track(self):
        quiet, loud = self.root / "q.wav", self.root / "l.wav"
        rng = np.random.default_rng(0)
        x = rng.standard_normal(SR * 12) * 0.01
        sf.write(quiet, x, SR)
        sf.write(loud, x * 20, SR)
        a, _ = self.bed({"file": str(quiet), "fadeIn": 0, "fadeOut": 0, "gainDb": -6})
        b, _ = self.bed({"file": str(loud), "fadeIn": 0, "fadeOut": 0, "gainDb": -6})
        self.assertAlmostEqual(audio.weighted_rms_db(a[: SR * 9]), audio.weighted_rms_db(b[: SR * 9]), places=4)
        self.assertAlmostEqual(audio.weighted_rms_db(a[: SR * 10]), audio.MUSIC_REF_DB - 6, delta=0.3)

    def test_music_path_resolves_from_manifest_dir_then_work_dir(self):
        (self.work / "music").mkdir()
        sf.write(self.work / "music/x.wav", np.zeros(100), SR)
        self.assertEqual(audio.resolve_path("music/x.wav", self.work, self.root / "nowhere"), self.work / "music/x.wav")
        with self.assertRaisesRegex(FileNotFoundError, "missing.wav"):
            audio.resolve_path("missing.wav", self.work, None)


class SoundEffects(Fixture):
    def kit(self, types):
        d = self.root / "kit"
        d.mkdir(exist_ok=True)
        for kind, count in types.items():
            for i in range(count):
                tt = np.arange(int(0.05 * SR)) / SR
                sf.write(d / f"{kind}_{i:02}.wav", np.sin(2 * np.pi * (500 + 100 * i) * tt) * np.exp(-tt / 0.01) * (0.5 + 0.1 * i), SR)
        return d

    def test_picker_is_deterministic_and_never_repeats_a_variant_back_to_back(self):
        a, b = audio.Picker(42), audio.Picker(42)
        seq = [a.index("key", 4) for _ in range(200)]
        self.assertEqual(seq, [b.index("key", 4) for _ in range(200)])
        self.assertTrue(all(x != y for x, y in zip(seq, seq[1:])))
        self.assertEqual(set(seq), {0, 1, 2, 3})
        self.assertNotEqual(seq, [audio.Picker(43).index("key", 4) for _ in range(200)])

    def test_round_robin(self):
        p = audio.Picker(0, "roundrobin")
        self.assertEqual([p.index("click", 3) for _ in range(7)], [0, 1, 2, 0, 1, 2, 0])

    def test_jitter_is_seeded_and_bounded(self):
        a, b = audio.Picker(5), audio.Picker(5)
        ja = [a.jitter("key") for _ in range(100)]
        self.assertEqual(ja, [b.jitter("key") for _ in range(100)])
        cents, gdb, ms = audio.JITTER["key"]
        self.assertTrue(all(abs(c) <= cents and abs(g) <= gdb and abs(t) <= ms / 1000 for c, g, t in ja))
        self.assertGreater(len({round(c, 3) for c, _, _ in ja}), 90)
        zero = audio.Picker(5).jitter("key", {"pitch": 0, "gainDb": 0, "timeMs": 0})
        self.assertEqual(zero, (0.0, 0.0, 0.0))

    def test_repitch_moves_pitch(self):
        tt = np.arange(SR) / SR
        up = audio.repitch(np.sin(2 * np.pi * 1000 * tt), 1200)
        self.assertAlmostEqual(len(up) / SR, 0.5, places=2)
        f = np.argmax(np.abs(np.fft.rfft(up))) * SR / len(up)
        self.assertAlmostEqual(f, 2000, delta=5)

    def test_every_palette_makes_every_sound_and_no_two_keystrokes_match(self):
        for name, pal in audio.PALETTES.items():
            for kind in ("click", "key", "chime", "pop", "whoosh"):
                r = np.random.default_rng(1)
                a, b = pal[kind](r), pal[kind](r)
                self.assertTrue(np.isfinite(a).all() and 0.3 < np.abs(a).max() <= 1.0 + 1e-9, (name, kind))
                self.assertFalse(len(a) == len(b) and np.allclose(a, b), f"{name}.{kind} repeats itself")

    def test_a_single_sample_kit_still_never_repeats_identically(self):
        fx = audio.Sfx({"kit": str(self.kit({"key": 1}))}, self.work, None, "t")
        hits = [fx.hit("key") for _ in range(30)]
        sigs = [h[0] for h in hits]
        for x, y in zip(sigs, sigs[1:]):
            self.assertFalse(len(x) == len(y) and np.allclose(x * 1, y * 1))
        self.assertGreater(len({round(h[2], 6) for h in hits}), 25)  # gains differ too

    def test_kit_variants_are_used_and_missing_types_fall_back(self):
        fx = audio.Sfx({"kit": str(self.kit({"click": 3, "chime": 2})), "palette": "wood"}, self.work, None, "t")
        self.assertEqual(sorted(fx.kit.sounds), ["chime", "click"])
        self.assertEqual(fx.sound("click")[1], "click")
        self.assertEqual(fx.sound("success")[1], "chime")  # success_* missing -> chime_* from the kit
        self.assertEqual(fx.sound("answer")[1], "pop")  # not in the kit -> wood palette pop
        self.assertEqual(fx.sound("send")[1], "whoosh")
        self.assertEqual(fx.sound("paste")[1], "paste")  # two palette keys

    def test_success_kit_type_wins_over_chime(self):
        fx = audio.Sfx({"kit": str(self.kit({"success": 2, "chime": 2}))}, self.work, None, "t")
        self.assertEqual(fx.sound("success")[1], "success")
        self.assertEqual(fx.sound("card")[1], "success")  # card tries card, then success, then chime

    def test_palette_mix_is_reproducible_per_seed(self):
        cfg = {"palette": "glass", "seed": 11}
        a = audio.palette_sfx(cfg, self.cut, self.n(), True, self.work, None, "t")
        b = audio.palette_sfx(cfg, self.cut, self.n(), True, self.work, None, "t")
        c = audio.palette_sfx({**cfg, "seed": 12}, self.cut, self.n(), True, self.work, None, "t")
        self.assertTrue(np.array_equal(a, b))
        self.assertFalse(np.array_equal(a, c))
        self.assertGreater(np.abs(a).max(), 0.05)

    def test_palettes_sound_different(self):
        outs = {p: audio.palette_sfx({"palette": p, "seed": 1}, self.cut, self.n(), False, self.work, None, "t") for p in audio.PALETTES}
        spec = {p: np.abs(np.fft.rfft(x)) for p, x in outs.items()}
        centroid = {p: (s * np.arange(len(s))).sum() / s.sum() * SR / 2 / len(s) for p, s in spec.items()}
        self.assertEqual(len({round(c, -1) for c in centroid.values()}), len(centroid))
        self.assertGreater(centroid["glass"], centroid["soft"])  # bright vs muffled

    def test_seed_defaults_to_the_slug(self):
        a = audio.Sfx({"palette": "soft"}, self.work, None, "video-a").pick.rng.random()
        b = audio.Sfx({"palette": "soft"}, self.work, None, "video-b").pick.rng.random()
        a2 = audio.Sfx({"palette": "soft"}, self.work, None, "video-a").pick.rng.random()
        self.assertEqual(a, a2)
        self.assertNotEqual(a, b)

    def test_unknown_palette_lists_the_choices(self):
        with self.assertRaisesRegex(ValueError, "glass, wood, analog, soft"):
            audio.Sfx({"palette": "metal"}, self.work, None, "t")

    def test_full_mix_with_kit_palette_and_music_file(self):
        tr = self.root / "music.wav"
        rng = np.random.default_rng(3)
        sf.write(tr, rng.standard_normal((SR * 5, 2)) * 0.05, SR)
        M = {**self.M, "music": {"file": str(tr), "loop": True, "loopBars": {"bpm": 120}, "cues": [{"scene": "s2", "event": "pause", "gainDb": -40}]},
             "sfx": {"kit": str(self.kit({"key": 3, "click": 2})), "palette": "analog", "gainDb": -4, "seed": 9}}
        a = audio.mix(M, self.work, self.cut, True, self.root)
        b = audio.mix(M, self.work, self.cut, True, self.root)
        self.assertEqual(a.shape[1], 2)
        self.assertTrue(np.array_equal(a, b))
        self.assertFalse(np.array_equal(a[:, 0], a[:, 1]))  # stereo music survives
        self.assertLessEqual(np.abs(a).max(), audio.db(-1.0) + 1e-9)  # the bus limiter's ceiling


class AudioOnlyRebuild(Fixture):
    def test_cut_from_build_restores_events(self):
        cut = audio.cut_from_build(self.work, 15.0, self.main_end, 4.0, 0.6)
        self.assertEqual([r["scene"] for r in cut.timeline], ["s1", "s2"])
        self.assertEqual(cut.timeline[1]["events"], json.loads((self.work / "rec/s2/events.json").read_text()))


if __name__ == "__main__":
    unittest.main()


class LoudnessFacts(unittest.TestCase):
    def test_silent_master_is_null_plus_an_issue_and_valid_json(self):
        silent, info = audio.master(np.zeros((48000, 2)), -16.0, -2.0)
        facts = audio.loudness_facts(info["lufs"], audio.true_peak_db(silent))
        self.assertIsNone(facts["lufs"])
        self.assertEqual(len(facts["issues"]), 1)
        self.assertIn("lufs", facts["issues"][0])
        text = json.dumps(facts, allow_nan=False)  # raises on -inf/NaN
        self.assertNotIn("Infinity", text)

    def test_non_finite_true_peak_is_null_too(self):
        facts = audio.loudness_facts(float("-inf"), float("nan"))
        self.assertEqual((facts["lufs"], facts["truePeakDb"], len(facts["issues"])), (None, None, 2))
        json.dumps(facts, allow_nan=False)

    def test_finite_values_are_rounded_with_no_issue(self):
        self.assertEqual(audio.loudness_facts(-16.0049, -1.234), {"issues": [], "lufs": -16.0, "truePeakDb": -1.23})
