"""Soundtrack for build.py: voiceover, music and UI sounds (see ../SKILL.md).

Three manifest blocks drive it, and all are optional:

  "music": {"synth": "default"}                       the original bed (default)
  "music": {"file": "music/track.wav", "gainDb": -18, "duckDb": -10,
            "fadeIn": 1.5, "fadeOut": 3, "offset": 0, "loop": false,
            "loopBars": {"bpm": 86, "beatsPerBar": 4},
            "cues": [{"at": "s3_paste", "gainDb": -6},
                     {"at": 12.5, "gainDb": -40, "ramp": 0.3},
                     {"scene": "s4", "event": "pause", "gainDb": -40}]}
  "sfx": {"kit": "sfx/", "palette": "wood", "gainDb": -4, "seed": 3}

With neither block the mix is sample-identical to the original pipeline: the
synthesized Fmaj7-Am7-Dm9-Cmaj9 bed and the "classic" UI sounds.
"""
from __future__ import annotations

import json
import subprocess
import tempfile
import zlib
from dataclasses import dataclass, field
from math import gcd
from pathlib import Path
from typing import Callable

import numpy as np
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfilt

SR = 48000
CTRL = 100  # control rate (Hz) for envelopes and automation


def db(x: float) -> float:
    return 10 ** (x / 20)


# ------------------------------------------------------------------ helpers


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


def midi(m):
    return 440 * 2 ** ((m - 69) / 12)


def to_sr(v: np.ndarray, vsr: int) -> np.ndarray:
    if vsr == SR:
        return v
    g = gcd(SR, vsr)
    return resample_poly(v, SR // g, vsr // g, axis=0)


def read_audio(path: Path) -> np.ndarray:
    """Any file soundfile or ffmpeg can read -> float array at SR, shape (n,) or (n, 2)."""
    try:
        v, vsr = sf.read(path, always_2d=False)
    except Exception:  # mp3/m4a/aac on an old libsndfile: decode with ffmpeg
        with tempfile.TemporaryDirectory() as d:
            wav = Path(d) / "decoded.wav"
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(path), str(wav)], check=True)
            v, vsr = sf.read(wav, always_2d=False)
    if v.ndim > 1 and v.shape[1] > 2:
        v = v[:, :2]
    return to_sr(np.asarray(v, dtype=np.float64), vsr)


def mono(v: np.ndarray) -> np.ndarray:
    return v.mean(axis=1) if v.ndim > 1 else v


# ------------------------------------------------------------------ timing


@dataclass
class Cut:
    """Where everything landed: scene starts and their recorded events."""

    timeline: list[dict]  # build.py's timeline rows, each with "events"
    total: float
    main_end: float
    intro: float = 0.0  # logo intro length (0 when absent)
    xf: float = 0.6

    def scene(self, name: str) -> dict:
        for s in self.timeline:
            if s["scene"] == name:
                return s
        names = ", ".join(s["scene"] for s in self.timeline)
        raise ValueError(f"music cue: no scene {name!r} (scenes: {names})")


def cue_time(cue: dict, cut: Cut) -> float:
    """A cue's absolute time: seconds, a scene start, or a recorded event."""
    at = cue.get("at")
    if "event" in cue:
        sc = cut.scene(cue.get("scene") or at)
        hits = [e for e in sc["events"] if e["type"] == cue["event"] and ("data" not in cue or e.get("data") == cue["data"])]
        nth = cue.get("nth", 0)
        if len(hits) <= nth:
            kinds = sorted({e["type"] for e in sc["events"]})
            raise ValueError(f"music cue: scene {sc['scene']!r} has {len(hits)} {cue['event']!r} event(s), need #{nth} (types: {', '.join(kinds)})")
        t = sc["start"] + hits[nth]["t"]
    elif isinstance(at, (int, float)):
        t = float(at)
    elif isinstance(at, str):
        t = cut.total if at == "end" else cut.scene(at)["start"]
    elif "scene" in cue:
        t = cut.scene(cue["scene"])["start"]
    else:
        raise ValueError(f"music cue needs 'at' (seconds or scene) or 'scene'+'event': {cue}")
    return t + float(cue.get("offset", 0.0))


def automation(cues: list[dict], cut: Cut, n: int, default_ramp: float = 0.5) -> np.ndarray:
    """Gain curve in dB (per sample). Starts at 0 dB; each cue ramps linearly
    (in dB) from wherever the curve is to its `gainDb` over `ramp` seconds, then
    holds. Cues are applied in time order; a cue that lands mid-ramp starts
    from the in-between value."""
    pts = sorted(((cue_time(c, cut), float(c["gainDb"]), float(c.get("ramp", default_ramp))) for c in cues), key=lambda p: p[0])
    # Breakpoints (time, dB), evaluated with np.interp.
    xs, ys = [0.0], [0.0]
    for t, g, r in pts:
        t = max(t, 0.0)
        cur = float(np.interp(t, xs, ys))
        # drop breakpoints after t (a previous ramp still in flight)
        while xs and xs[-1] > t:
            xs.pop()
            ys.pop()
        xs.append(t)
        ys.append(cur)
        xs.append(t + max(r, 1e-3))
        ys.append(g)
    tt = np.arange(n) / SR
    return np.interp(tt, xs, ys)


# ------------------------------------------------------------------ voice + ducking


def load_vo(work: Path, key: str) -> np.ndarray:
    v, vsr = sf.read(work / f"audio/vo/{key}.wav")
    if v.ndim > 1:
        v = v.mean(axis=1)
    g = gcd(SR, vsr)
    v = resample_poly(v, SR // g, vsr // g)
    return v / (np.abs(v).max() + 1e-9) * 0.85


def voice_track(M: dict, work: Path, cut: Cut, n: int) -> np.ndarray:
    mix_vo = np.zeros(n)
    for sc in cut.timeline:
        if sc["vo"]:
            place(mix_vo, load_vo(work, sc["vo"]), sc["start"] + sc["vo_off"])
    if M.get("outroVo"):
        place(mix_vo, load_vo(work, M["outroVo"]), cut.main_end - cut.xf + M.get("outroVoOffset", 1.6))
    return mix_vo


def sidechain(vo: np.ndarray, depth_db: float, attack: float = 0.08, release: float = 0.45,
              lookahead: float = 0.06, hold: float = 0.15) -> np.ndarray:
    """Per-sample linear gain that dips by `depth_db` while the voice speaks.
    Voice activity is measured at CTRL Hz, held across short gaps between
    words, then smoothed with separate attack and release time constants."""
    hop = SR // CTRL
    frames = len(vo) // hop + 1
    pad = np.zeros(frames * hop)
    pad[: len(vo)] = vo
    rms = np.sqrt((pad.reshape(frames, hop) ** 2).mean(axis=1))
    active = (rms > 0.01).astype(float)
    # hold, so the bed doesn't pump between words
    h = max(1, int(hold * CTRL))
    active = np.convolve(active, np.ones(h), mode="full")[:frames] > 0
    # lookahead: start dipping slightly before the first syllable
    la = int(lookahead * CTRL)
    if la:
        active = np.concatenate([active[la:], np.zeros(la, bool)])
    ka, kr = 1 - np.exp(-1 / (attack * CTRL)), 1 - np.exp(-1 / (release * CTRL))
    s = np.empty(frames)
    y = 0.0
    for i, a in enumerate(active):
        y += ((ka if a > y else kr) * (a - y))
        s[i] = y
    g_db = depth_db * s
    curve = np.interp(np.arange(len(vo)) / hop, np.arange(frames), g_db)
    return 10 ** (curve / 20)


# ------------------------------------------------------------------ music


def legacy_bed(total: float, n: int, bpm: float) -> np.ndarray:
    """Warm pad + pluck arpeggio + sub; Fmaj7 Am7 Dm9 Cmaj9, 2 bars each."""
    mus = np.zeros(n)
    beat = 60 / bpm
    prog = [[53, 57, 60, 64], [57, 60, 64, 67], [50, 57, 60, 64], [48, 55, 59, 62]]
    pos, ci = 0.0, 0
    while pos < total:
        chord, L = prog[ci % 4], beat * 8
        m = int(L * SR)
        tt = np.arange(m) / SR
        pad = sum(np.sin(2 * np.pi * midi(k + 12) * (1 + det / 100) * tt) + 0.25 * np.sin(4 * np.pi * midi(k + 12) * tt) for k in chord for det in (-0.12, 0.12))
        shape = np.minimum(1, tt / 0.8) * np.minimum(1, (L - tt) / 0.8)
        place(mus, lp(pad, 1800) * shape * 0.035, pos)
        place(mus, np.sin(2 * np.pi * midi(chord[0] - 12) * tt) * shape * 0.09, pos)
        arp = chord + [chord[1] + 12]
        for k in range(16):
            mm = arp[[0, 2, 1, 3, 4, 3, 1, 2][k % 8]] + 12
            place(mus, lp(tone(midi(mm), 0.6, a=0.002, d=0.22, harm=(1, 0.5, 0.2, 0.1)), 3500) * 0.05 * (1 if k % 2 == 0 else 0.7), pos + k * beat / 2)
        pos += L
        ci += 1
    tt = np.arange(n) / SR
    mus *= np.clip(tt / 2.5, 0, 1) * np.clip((total + 0.3 - tt) / 2.5, 0, 1)
    return mus


def legacy_duck(mix_vo: np.ndarray) -> np.ndarray:
    win = int(0.25 * SR)
    venv = np.convolve(np.abs(mix_vo), np.ones(win) / win, mode="same")
    return np.convolve(1 - 0.55 * np.clip(venv / 0.05, 0, 1), np.ones(int(0.15 * SR)) / int(0.15 * SR), mode="same")


def fade_curve(n_seg: int, fade_in: float, fade_out: float) -> np.ndarray:
    """Linear-in-amplitude equal-power-ish (sin/cos) fades over a segment."""
    g = np.ones(n_seg)
    fi, fo = min(int(fade_in * SR), n_seg), min(int(fade_out * SR), n_seg)
    if fi:
        g[:fi] *= np.sin(np.linspace(0, np.pi / 2, fi))
    if fo:
        g[n_seg - fo :] *= np.cos(np.linspace(0, np.pi / 2, fo))
    return g


def loop_track(track: np.ndarray, n: int, *, bpm: float | None = None, beats_per_bar: int = 4,
               xfade: float | None = None) -> np.ndarray:
    """Repeat `track` to fill n samples. Repeat k starts exactly at k*L, where L
    is a whole number of bars when bpm is given, and leaves room for an
    `xfade`-second tail: the previous repeat's continuation past L fades out
    (cos) while the next fades in (sin), so the bar grid never drifts."""
    avail = len(track)
    if bpm:
        bar = 60 / bpm * beats_per_bar
        xf = int((60 / bpm if xfade is None else xfade) * SR)
        bars = int((avail - xf) / SR // bar)
        if bars < 1:
            raise ValueError(f"music: track is {avail / SR:.2f}s, shorter than one bar ({bar:.2f}s) plus the crossfade")
        L = int(round(bars * bar * SR))
    else:
        xf = int((0.5 if xfade is None else xfade) * SR)
        xf = min(xf, avail // 4)
        L = avail - xf
    shape = (n,) + track.shape[1:]
    out = np.zeros(shape)
    piece = track[: L + xf].copy()
    fin = np.sin(np.linspace(0, np.pi / 2, xf)) if xf else np.ones(0)
    fout = np.cos(np.linspace(0, np.pi / 2, xf)) if xf else np.ones(0)
    if track.ndim > 1:
        fin, fout = fin[:, None], fout[:, None]
    exact = bars * bar * SR if bpm else float(L)  # starts round from the exact grid, so nothing drifts
    k = 0
    while round(k * exact) < n:
        p = piece.copy()
        if xf:
            if k:
                p[:xf] *= fin
            p[L : L + xf] *= fout
        a = int(round(k * exact))
        b = min(n, a + len(p))
        out[a:b] += p[: b - a]
        k += 1
    return out


# The voiceover peaks at 0.85, which puts speech near -21.5 dB weighted RMS.
# Tracks are normalized to -14 dB before gainDb, so gainDb -12 (the default)
# sits about 5 dB under the voice and -18 about 11 dB under, before ducking.
# For reference the original synth bed sits roughly level with the voice.
MUSIC_REF_DB = -14.0


def weighted_rms_db(x: np.ndarray) -> float:
    """RMS after a 150 Hz high-pass: a cheap stand-in for K-weighting, so a
    bass-heavy track isn't judged louder than it sounds."""
    y = sosfilt(butter(2, 150, btype="high", fs=SR, output="sos"), mono(x))
    return 20 * np.log10(np.sqrt(np.mean(y**2)) + 1e-12)


def file_bed(cfg: dict, work: Path, manifest_dir: Path | None, total: float, n: int) -> np.ndarray:
    """A rendered track (OmniSynth or any WAV/FLAC/MP3) laid under the cut.
    Returns (n, 2). The track is first normalized to MUSIC_REF_DB weighted RMS
    (about a streaming master), so gainDb means the same for every render."""
    path = resolve_path(cfg["file"], work, manifest_dir)
    tr = read_audio(path)
    if tr.ndim == 1:
        tr = np.stack([tr, tr], axis=1)
    tr = tr[int(float(cfg.get("offset", 0)) * SR) :]
    if not len(tr):
        raise ValueError(f"music: offset {cfg.get('offset')} is past the end of {path.name}")
    if cfg.get("normalize", True):
        tr = tr * db(MUSIC_REF_DB - weighted_rms_db(tr))
    tr = tr * db(float(cfg.get("gainDb", -12)))
    fade_in, fade_out = float(cfg.get("fadeIn", 1.5)), float(cfg.get("fadeOut", 3.0))
    m = min(n, int(total * SR))  # the picture ends at `total`; the buffer runs 0.5 s past it
    bed = np.zeros((n, 2))
    if len(tr) >= m:  # longer than the video: fade out at the video's end
        bed[:m] = tr[:m] * fade_curve(m, fade_in, fade_out)[:, None]
    elif cfg.get("loop"):
        lb = cfg.get("loopBars") or {}
        bed[:m] = loop_track(tr, m, bpm=lb.get("bpm"), beats_per_bar=int(lb.get("beatsPerBar", 4)), xfade=cfg.get("loopCrossfade"))
        bed[:m] *= fade_curve(m, fade_in, fade_out)[:, None]
    else:  # shorter and not looping: play once, fade out where the track ends
        bed[: len(tr)] = tr * fade_curve(len(tr), fade_in, fade_out)[:, None]
    return bed


def resolve_path(p: str, work: Path, manifest_dir: Path | None) -> Path:
    """Absolute, else relative to the manifest's directory, else to the work dir."""
    q = Path(p)
    if q.is_absolute():
        return q
    for base in (manifest_dir, work):
        if base is not None and (base / q).exists():
            return base / q
    tried = " or ".join(str(b / q) for b in (manifest_dir, work) if b is not None)
    raise FileNotFoundError(f"{p}: not found (looked for {tried})")


# ------------------------------------------------------------------ sfx: classic (original)


def legacy_sfx(cut: Cut, n: int, has_intro: bool) -> np.ndarray:
    """The original UI sounds, byte for byte, including the rng sequence."""
    mix_sfx = np.zeros(n)
    rng = np.random.default_rng(7)

    def click():
        k = int(0.05 * SR)
        return bp(rng.standard_normal(k), 1800, 6000) * env(k, 0.0005, 0.006) * 0.9 + np.sin(2 * np.pi * 180 * np.arange(k) / SR) * env(k, 0.001, 0.012) * 0.5

    def key():
        k = int(0.04 * SR)
        f = rng.uniform(2500, 4200)
        s = bp(rng.standard_normal(k), f * 0.6, f * 1.3) * env(k, 0.0003, rng.uniform(0.004, 0.008))
        return (s + np.sin(2 * np.pi * rng.uniform(140, 220) * np.arange(k) / SR) * env(k, 0.001, 0.006) * 0.25) * rng.uniform(0.6, 1.0)

    def chime():
        s = np.zeros(int(0.9 * SR))
        a, b = tone(1318.5, 0.9, d=0.25), tone(1975.5, 0.8, d=0.3)
        s[: len(a)] += a
        k = int(0.09 * SR)
        s[k : k + len(b)] += b[: len(s) - k]
        return s * 0.35

    def pop():
        k = int(0.25 * SR)
        tt = np.arange(k) / SR
        s = np.sin(2 * np.pi * np.cumsum(700 + 500 * np.exp(-tt / 0.03)) / SR) * env(k, 0.002, 0.07)
        return (s + tone(1046.5, 0.25, d=0.09) * 0.4) * 0.45

    def whoosh(d=0.35):
        k = int(d * SR)
        tt = np.arange(k) / SR
        return bp(rng.standard_normal(k), 400, 3000) * np.sin(np.pi * tt / d) ** 2 * 0.12

    table = {"click": (click, 0.55), "key": (key, 0.35), "success": (chime, 0.5), "card": (chime, 0.5),
             "answer": (pop, 0.6), "message": (pop, 0.6), "send": (lambda: whoosh(0.22), 0.8)}
    for i, sc in enumerate(cut.timeline):
        for e in sc["events"]:
            at = sc["start"] + e["t"]
            if e["type"] == "paste":
                place(mix_sfx, key(), at, 0.4)
                place(mix_sfx, key(), at + 0.05, 0.35)
            elif e["type"] in table:
                fn, g = table[e["type"]]
                place(mix_sfx, fn(), at + (0.05 if fn is chime else 0), g)
        if i:
            place(mix_sfx, whoosh(0.3), sc["start"] - 0.12, 0.9)  # tab switch
    if has_intro:
        intro_hit(mix_sfx, rng, cut.intro)
    return mix_sfx


def intro_hit(buf, rng, intro_len):
    """Shimmer into the logo, then a soft hit as it lands."""
    k = int(3.2 * SR)
    place(buf, bp(rng.standard_normal(k), 3000, 9000) * (np.arange(k) / k) ** 2 * 0.05, 0.2)
    place(buf, tone(523.25, 2.5, d=0.9, harm=(1, .4, .2)) * 0.25, intro_len - 0.9)
    place(buf, tone(783.99, 2.5, d=0.9, harm=(1, .3)) * 0.18, intro_len - 0.9)


# ------------------------------------------------------------------ sfx: palettes
# Each generator takes an rng and returns one hit at peak ~1. Every call draws
# fresh pitch, decay and noise, so no two hits are the same waveform.

Gen = Callable[[np.random.Generator], np.ndarray]


def _noise_tick(r, lo, hi, dur, d):
    k = int(dur * SR)
    return bp(r.standard_normal(k), lo, hi) * env(k, 0.0003, d)


def _body(r, f, dur, d, wave="sin"):
    k = int(dur * SR)
    ph = 2 * np.pi * f * np.arange(k) / SR
    w = np.sin(ph) if wave == "sin" else np.sign(np.sin(ph)) * 0.6
    return w * env(k, 0.001, d)


def _norm(s):
    return s / (np.abs(s).max() + 1e-9)


def _bell(f, dur, d, partials):
    k = int(dur * SR)
    tt = np.arange(k) / SR
    return sum(a * np.sin(2 * np.pi * f * m * tt) * np.exp(-tt / (d / (1 + i * 0.8))) for i, (m, a) in enumerate(partials)) * np.minimum(1, tt / 0.002)


def _two(a, b, gap):
    k = int(gap * SR)
    s = np.zeros(max(len(a), k + len(b)))
    s[: len(a)] += a
    s[k : k + len(b)] += b
    return s


def _whoosh(r, dur, lo, hi, tilt=0.0):
    k = int(dur * SR)
    tt = np.arange(k) / SR
    s = bp(r.standard_normal(k), lo, hi)
    if tilt:  # sweep: blend a brighter band in over the gesture
        s = s * (1 - tilt * tt / dur) + bp(r.standard_normal(k), hi * 0.8, min(hi * 3, 20000)) * tilt * tt / dur
    return s * np.sin(np.pi * tt / dur) ** 2


PENTA = [0, 2, 4, 7, 9]  # major pentatonic, so random chime pitches stay consonant


def _penta(r, base, span=2):
    return base + PENTA[r.integers(len(PENTA))] + 12 * r.integers(span)


PALETTES: dict[str, dict[str, Gen]] = {
    "glass": {
        "click": lambda r: _norm(_noise_tick(r, 4000, 11000, 0.04, r.uniform(0.003, 0.005)) + 0.5 * _bell(r.uniform(2600, 3200), 0.04, 0.01, [(1, 1)])),
        "key": lambda r: _norm(_noise_tick(r, *sorted(r.uniform(3500, 9000, 2) * [1, 1.4]), 0.035, r.uniform(0.002, 0.004)) + 0.3 * _bell(r.uniform(3000, 5200), 0.035, 0.006, [(1, 1)])) * r.uniform(0.7, 1),
        "chime": lambda r: _norm(_two(_bell(midi(_penta(r, 84)), 1.2, 0.5, [(1, 1), (2.76, 0.4), (5.4, 0.2)]), _bell(midi(_penta(r, 88)), 1.1, 0.45, [(1, 1), (2.76, 0.35), (5.4, 0.15)]), r.uniform(0.07, 0.11))),
        "pop": lambda r: _norm(_bell(r.uniform(1500, 1900), 0.2, 0.05, [(1, 1), (2.3, 0.3)]) * np.sin(np.linspace(0, np.pi, int(0.2 * SR))) ** 0.3),
        "whoosh": lambda r: _norm(_whoosh(r, r.uniform(0.2, 0.3), 2500, 9000, tilt=0.4)),
    },
    "wood": {
        "click": lambda r: _norm(_noise_tick(r, 700, 2600, 0.06, r.uniform(0.005, 0.009)) + 0.8 * _body(r, r.uniform(240, 340), 0.06, 0.02)),
        "key": lambda r: _norm(_noise_tick(r, *sorted(r.uniform(800, 2400, 2) * [1, 1.6]), 0.05, r.uniform(0.006, 0.012)) + 0.6 * _body(r, r.uniform(110, 190), 0.05, 0.012)) * r.uniform(0.7, 1),
        "chime": lambda r: _norm(_two(_bell(midi(_penta(r, 72)), 0.7, 0.18, [(1, 1), (4.0, 0.25), (9.2, 0.05)]), _bell(midi(_penta(r, 79)), 0.6, 0.16, [(1, 1), (4.0, 0.2)]), r.uniform(0.08, 0.12))),
        "pop": lambda r: _norm(_bell(r.uniform(700, 950), 0.15, 0.03, [(1, 1), (2.9, 0.4)]) + 0.3 * _noise_tick(r, 900, 3000, 0.15, 0.004)),
        "whoosh": lambda r: _norm(_whoosh(r, r.uniform(0.22, 0.32), 250, 1800)),
    },
    "analog": {
        "click": lambda r: _norm(lp(_body(r, r.uniform(900, 1300), 0.03, 0.006, "sq"), 5000) + 0.3 * _noise_tick(r, 2000, 7000, 0.03, 0.002)),
        "key": lambda r: _norm(lp(_body(r, r.uniform(500, 1100), 0.03, r.uniform(0.003, 0.006), "sq"), r.uniform(2500, 5000))) * r.uniform(0.6, 1),
        "chime": lambda r: _norm(lp(_two(_body(r, midi(_penta(r, 76)), 0.8, 0.22, "sq"), _body(r, midi(_penta(r, 83)), 0.7, 0.22, "sq"), r.uniform(0.08, 0.12)), 3200)),
        "pop": lambda r: _norm(np.tanh(3 * np.sin(2 * np.pi * np.cumsum(r.uniform(350, 500) + 900 * np.exp(-np.arange(int(0.2 * SR)) / SR / 0.02)) / SR)) * env(int(0.2 * SR), 0.001, 0.05)),
        "whoosh": lambda r: _norm(_whoosh(r, r.uniform(0.2, 0.3), 300, 2500, tilt=0.8)),
    },
    "soft": {
        "click": lambda r: _norm(lp(_noise_tick(r, 300, 2000, 0.05, r.uniform(0.006, 0.01)), 2500) + 0.6 * _body(r, r.uniform(150, 220), 0.05, 0.015)) * 0.8,
        "key": lambda r: _norm(lp(_noise_tick(r, *sorted(r.uniform(400, 1600, 2) * [1, 1.8]), 0.04, r.uniform(0.005, 0.009)), 2200)) * r.uniform(0.5, 0.85),
        "chime": lambda r: _norm(_two(tone(midi(_penta(r, 72)), 1.0, a=0.02, d=0.4, harm=(1, 0.1)), tone(midi(_penta(r, 79)), 0.9, a=0.02, d=0.4, harm=(1, 0.08)), r.uniform(0.1, 0.15))) * 0.8,
        "pop": lambda r: _norm(np.sin(2 * np.pi * np.cumsum(r.uniform(300, 420) + 250 * np.exp(-np.arange(int(0.22 * SR)) / SR / 0.04)) / SR) * env(int(0.22 * SR), 0.004, 0.06)),
        "whoosh": lambda r: _norm(lp(_whoosh(r, r.uniform(0.25, 0.35), 200, 1500), 1400)) * 0.8,
    },
}
PALETTE_NAMES = ["classic", *PALETTES]

# Which kit types an event tries, in order; a built-in fallback always exists.
EVENT_TYPES = {
    "click": ["click"], "key": ["key"], "paste": ["paste"], "send": ["send", "whoosh"],
    "success": ["success", "chime"], "card": ["card", "chime"], "answer": ["answer", "pop"],
    "message": ["message", "pop"], "tab": ["tab", "whoosh"],
}
# Level per event, matching the original mix, plus an onset offset.
EVENT_GAIN = {"click": 0.55, "key": 0.35, "paste": 0.4, "send": 0.8, "success": 0.5, "card": 0.5,
              "answer": 0.6, "message": 0.6, "tab": 0.9}
# Built-in levels per sound, normalized to peak 1 above, scaled back to the
# original's rough peaks so palettes sit at the same place in the mix.
BUILTIN_PEAK = {"click": 0.9, "key": 0.7, "chime": 0.5, "pop": 0.55, "whoosh": 0.3}
# Default jitter per kit type: (pitch cents, gain dB, timing ms) as +/- ranges.
JITTER = {"key": (70, 3.0, 8), "click": (40, 1.5, 3), "paste": (40, 1.5, 0)}
JITTER_DEFAULT = (30, 1.5, 0)


@dataclass
class Kit:
    """Recorded variants per type: {type: [array, ...]} at SR, mono."""

    sounds: dict[str, list[np.ndarray]] = field(default_factory=dict)

    @classmethod
    def load(cls, folder: Path) -> "Kit":
        if not folder.is_dir():
            raise FileNotFoundError(f"sfx kit {folder} is not a directory")
        sounds: dict[str, list[np.ndarray]] = {}
        for f in sorted(folder.iterdir()):
            if f.suffix.lower() not in {".wav", ".flac", ".ogg", ".aif", ".aiff", ".mp3"} or "_" not in f.stem:
                continue
            kind = f.stem.split("_", 1)[0].lower()
            sounds.setdefault(kind, []).append(mono(read_audio(f)))
        # normalize each type to its loudest variant, so variants keep their
        # relative dynamics but kits from different sources land at one level
        for kind, vs in sounds.items():
            peak = max(np.abs(v).max() for v in vs) + 1e-9
            sounds[kind] = [v / peak for v in vs]
        return cls(sounds)


class Picker:
    """Seeded variant choice and jitter. Same seed + same events = same mix."""

    def __init__(self, seed: int, mode: str = "random"):
        self.rng = np.random.default_rng(seed)
        self.mode = mode
        self.last: dict[str, int] = {}
        self.rr: dict[str, int] = {}

    def index(self, kind: str, count: int) -> int:
        if count == 1:
            return 0
        if self.mode == "roundrobin":
            i = self.rr.get(kind, -1) + 1
            self.rr[kind] = i
            return i % count
        # random, never the same variant twice in a row
        prev = self.last.get(kind)
        i = int(self.rng.integers(count - (prev is not None)))
        if prev is not None and i >= prev:
            i += 1
        self.last[kind] = i
        return i

    def jitter(self, kind: str, scale: dict | None = None) -> tuple[float, float, float]:
        cents, gdb, ms = JITTER.get(kind, JITTER_DEFAULT)
        if scale is not None:
            cents, gdb, ms = scale.get("pitch", cents), scale.get("gainDb", gdb), scale.get("timeMs", ms)
        u = self.rng.uniform(-1, 1, 3)
        return u[0] * cents, u[1] * gdb, u[2] * ms / 1000


def repitch(sig: np.ndarray, cents: float) -> np.ndarray:
    """Resample by 2^(cents/1200): pitch and length move together, like a tape."""
    if abs(cents) < 0.5:
        return sig
    rate = 2 ** (cents / 1200)
    idx = np.arange(0, len(sig) - 1, rate)
    return np.interp(idx, np.arange(len(sig)), sig)


class Sfx:
    """Kit + palette + picker. `hit(event)` returns (signal, time offset, gain)."""

    def __init__(self, cfg: dict, work: Path, manifest_dir: Path | None, slug: str):
        palette = cfg.get("palette", "soft")
        if palette == "classic":  # a kit over classic: missing types use a varied palette
            palette = "soft"
        if palette not in PALETTES:
            raise ValueError(f"sfx palette {palette!r}: choose one of {', '.join(PALETTES)} (or omit 'sfx' for classic)")
        self.palette = PALETTES[palette]
        self.kit = Kit.load(resolve_path(cfg["kit"], work, manifest_dir)) if cfg.get("kit") else Kit()
        seed = cfg.get("seed", zlib.crc32(slug.encode()))
        self.pick = Picker(int(seed), cfg.get("pick", "random"))
        self.jit = cfg.get("jitter")
        self.gain = db(float(cfg.get("gainDb", 0)))

    def sound(self, kind: str) -> tuple[np.ndarray, str]:
        for k in EVENT_TYPES.get(kind, [kind]):
            vs = self.kit.sounds.get(k)
            if vs:
                return vs[self.pick.index(k, len(vs))], k
        base = {"success": "chime", "card": "chime", "answer": "pop", "message": "pop", "send": "whoosh", "tab": "whoosh"}.get(kind, kind)
        if base == "paste":  # two quick keys (the kit's, if it has them), like the original
            a, b = (self.sound("key")[0] for _ in range(2))
            return _two(a, b * 0.85, 0.05), "paste"
        return self.palette[base](self.pick.rng) * BUILTIN_PEAK[base], base

    def hit(self, kind: str) -> tuple[np.ndarray, float, float]:
        sig, k = self.sound(kind)
        cents, gdb, dt = self.pick.jitter(k, self.jit)
        return repitch(sig, cents), dt, EVENT_GAIN.get(kind, 0.5) * db(gdb) * self.gain


def palette_sfx(cfg: dict, cut: Cut, n: int, has_intro: bool, work: Path, manifest_dir: Path | None, slug: str) -> np.ndarray:
    fx = Sfx(cfg, work, manifest_dir, slug)
    buf = np.zeros(n)
    for i, sc in enumerate(cut.timeline):
        for e in sc["events"]:
            if e["type"] not in EVENT_GAIN:
                continue  # url, pause and other markers are silent
            sig, dt, g = fx.hit(e["type"])
            chime_lag = 0.05 if e["type"] in ("success", "card") else 0.0
            place(buf, sig, max(0.0, sc["start"] + e["t"] + chime_lag + dt), g)
        if i:
            sig, dt, g = fx.hit("tab")
            place(buf, sig, sc["start"] - 0.12 + dt, g)
    if has_intro:
        intro_hit(buf, fx.pick.rng, cut.intro)
    return buf


# ------------------------------------------------------------------ the mix


def mix(M: dict, work: Path, cut: Cut, has_intro: bool, manifest_dir: Path | None = None) -> np.ndarray:
    """Final pre-loudnorm mix, shape (n, 2)."""
    n = int((cut.total + 0.5) * SR)
    mix_vo = voice_track(M, work, cut, n)

    sfx_cfg = M.get("sfx")
    if not sfx_cfg or (sfx_cfg.get("palette", "classic") == "classic" and not sfx_cfg.get("kit")):
        mix_sfx = legacy_sfx(cut, n, has_intro) * db(float((sfx_cfg or {}).get("gainDb", 0)))
    else:
        mix_sfx = palette_sfx(sfx_cfg, cut, n, has_intro, work, manifest_dir, M.get("slug", "demo"))

    music = M.get("music") or {"synth": "default"}
    cues = music.get("cues") or []
    if music.get("file"):
        bed = file_bed(music, work, manifest_dir, cut.total, n)
        g = sidechain(mix_vo, float(music.get("duckDb", -10)), float(music.get("duckAttack", 0.08)), float(music.get("duckRelease", 0.45)))
        if cues:
            g = g * 10 ** (automation(cues, cut, n) / 20)
        music_term = bed * g[:, None]
        mix_ = mix_vo[:, None] + mix_sfx[:, None] * 0.9 + music_term
    else:
        if music.get("synth", "default") != "default":
            raise ValueError(f"music.synth {music['synth']!r}: only 'default' exists")
        mus = legacy_bed(cut.total, n, music.get("bpm", M.get("bpm", 96)))
        duck = legacy_duck(mix_vo)
        gain = music.get("gain", M.get("musicGain", 1.4)) * db(float(music.get("gainDb", 0)))
        if cues:
            mus = mus * 10 ** (automation(cues, cut, n) / 20)
        mix_ = mix_vo + mix_sfx * 0.9 + mus * duck * gain
        mix_ = np.stack([mix_, mix_], axis=1)
    # the original's soft clip, applied to the stereo pair
    return np.tanh(mix_ / max(np.abs(mix_).max(), 1e-9) * 1.3) * 0.89


def cut_from_build(work: Path, total: float, main_end: float, intro: float, xf: float) -> Cut:
    """Rebuild a Cut from build/timeline.json + rec/<scene>/events.json (audio-only rebuilds)."""
    rows = json.loads((work / "build/timeline.json").read_text())
    for r in rows:
        r["events"] = json.loads((work / "rec" / r["scene"] / "events.json").read_text())
    return Cut(rows, total, main_end, intro, xf)


def scene_length(dur: float, vo: str | None, off: float, vo_d: dict) -> tuple[float, float]:
    """(total, pad): a recorded scene held on its last frame until its voice line
    ends, plus 0.6 s. build.py's full build uses this same arithmetic."""
    pad = max(0.0, (off + vo_d[vo] + 0.6 - dur) if vo else 0.0)
    return dur + pad, pad


def implied_timeline(M: dict, rec: Path, vo_d: dict, has_intro: bool, intro_len: float, xf: float) -> list[dict]:
    """The timeline a full build would produce now, from the manifest, the
    recordings and the current voice durations, without rendering anything."""
    rows, t = [], intro_len - xf if has_intro else 0.0
    for sc in M["scenes"]:
        name, vo, off = sc["name"], sc.get("vo"), sc.get("voOffset", 0.5)
        meta = json.loads((rec / name / "frames.json").read_text())
        if vo and vo not in vo_d:
            raise ValueError(f"scene {name!r}: voice line {vo!r} is not in audio/vo/durations.json; run tts.py")
        total, _ = scene_length(meta["end"] - meta["t0"], vo, off, vo_d)
        rows.append({"scene": name, "start": t, "dur": total, "vo": vo, "vo_off": off})
        t += total
    return rows


def audio_only_problems(built: list[dict], implied: list[dict], total: float, picture: float, fps: int) -> list[str]:
    """Why the last full build's picture can't take a soundtrack for the
    manifest as it is now. Empty means --audio-only is safe."""
    names_b, names_i = [r["scene"] for r in built], [r["scene"] for r in implied]
    if not names_i:
        return ["the manifest has no scenes"]
    if names_b != names_i:
        return [f"scene list changed: built {names_b}, manifest now {names_i}"]
    out = []
    for b, i in zip(built, implied):
        if (b.get("vo"), b.get("vo_off")) != (i["vo"], i["vo_off"]):
            out.append(f"scene {i['scene']!r}: voice line or voOffset changed ({b.get('vo')}@{b.get('vo_off')} -> {i['vo']}@{i['vo_off']})")
        elif abs(b["dur"] - i["dur"]) > 1e-3 or abs(b["start"] - i["start"]) > 1e-3:
            out.append(f"scene {i['scene']!r}: now {i['dur']:.2f}s from {i['start']:.2f}s, built {b['dur']:.2f}s from {b['start']:.2f}s "
                       "(a longer voice line, or a changed intro)")
    # each scene MP4 and each cross-fade can round by up to a frame
    if abs(picture - total) > (len(implied) + 2) / fps:
        out.append(f"the manifest implies {total:.2f}s but the built picture is {picture:.2f}s (intro/outro changed?)")
    return out
