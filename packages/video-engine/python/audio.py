"""Soundtrack for build.py: voiceover, music and UI sounds (see ../README.md).

Three manifest blocks drive it, and all are optional:

  "music": {"synth": "default"}                       the original bed (default)
  "music": {"file": "music/track.wav", "gainDb": -18, "duckDb": -10,
            "fadeIn": 1.5, "fadeOut": 3, "offset": 0, "loop": false,
            "loopBars": {"bpm": 86, "beatsPerBar": 4},
            "cues": [{"at": "s3_paste", "gainDb": -6},
                     {"at": 12.5, "gainDb": -40, "ramp": 0.3},
                     {"scene": "s4", "event": "pause", "gainDb": -40}]}
  "sfx": {"kit": "sfx/", "palette": "wood", "gainDb": -4, "seed": 3}
  "mix": {"limiter": true}

With neither block the mix is sample-identical to the original pipeline: the
synthesized Fmaj7-Am7-Dm9-Cmaj9 bed, the "classic" UI sounds and the original
peak-scaled soft clip. A music file, an sfx palette or kit, or "mix.limiter"
switches the bus to a look-ahead limiter instead. `master()` then sets the
final loudness (-16 LUFS) and true peak for every video.

Loadable on its own: no postponed annotations, so importlib can exec it
without registering it in sys.modules first.
"""
import importlib.util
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
from scipy.ndimage import minimum_filter1d, uniform_filter1d
from scipy.signal import butter, lfilter, resample_poly, sosfilt


def _load_confine():
    """confine.py beside this file: `python -I` leaves the folder off sys.path."""
    spec = importlib.util.spec_from_file_location("confine", Path(__file__).with_name("confine.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


confine = _load_confine()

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
    v, vsr = sf.read(confine.file(work / f"audio/vo/{key}.wav", work))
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
    """Per-sample linear gain that dips by `depth_db` while the voice speaks."""
    s, hop = _activity_frames(vo, attack, release, lookahead, hold)
    g_db = depth_db * s
    curve = np.interp(np.arange(len(vo)) / hop, np.arange(len(s)), g_db)
    return 10 ** (curve / 20)


def voice_activity(vo: np.ndarray, attack: float = 0.08, release: float = 0.45,
                   lookahead: float = 0.06, hold: float = 0.15) -> np.ndarray:
    """The duck's voice envelope, per sample, 0 (silent) to 1 (speaking)."""
    s, hop = _activity_frames(vo, attack, release, lookahead, hold)
    return np.interp(np.arange(len(vo)) / hop, np.arange(len(s)), s)


def _activity_frames(vo, attack, release, lookahead, hold):
    """Voice activity at CTRL Hz, held across short gaps between words, then
    smoothed with separate attack and release time constants."""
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
    return s, hop


VOICE_EQ_BANDS = [{"f": 200, "q": 1.0, "gainDb": -3}, {"f": 3000, "q": 1.0, "gainDb": -3}]


def _bandpass(f: float, q: float):
    """RBJ band-pass with 0 dB peak gain: x + (G - 1) * bp(x) is a peaking EQ."""
    w = 2 * np.pi * f / SR
    alpha = np.sin(w) / (2 * q)
    return np.array([alpha, 0, -alpha]) / (1 + alpha), np.array([1, -2 * np.cos(w) / (1 + alpha), (1 - alpha) / (1 + alpha)])


def voice_eq_bands(cfg: dict) -> list[dict]:
    bands = cfg.get("bands") or VOICE_EQ_BANDS
    if not isinstance(bands, list):
        raise ValueError("music.voiceEq.bands must be a list of {f, q, gainDb}")
    for b in bands:
        if not isinstance(b, dict) or "f" not in b or "gainDb" not in b:
            raise ValueError(f"music.voiceEq band {b}: needs f and gainDb (q is optional, default 1)")
        try:
            ok = 20 <= float(b["f"]) < SR / 2 and float(b.get("q", 1.0)) > 0
            float(b["gainDb"])
        except (TypeError, ValueError):
            ok = False
        if not ok:
            raise ValueError(f"music.voiceEq band {b}: needs numeric f (20 Hz..{SR // 2} Hz), q > 0 and gainDb")
    return [{"f": float(b["f"]), "q": float(b.get("q", 1.0)), "gainDb": float(b["gainDb"])} for b in bands]


def voice_eq(x: np.ndarray, activity: np.ndarray, bands: list[dict]) -> np.ndarray:
    """Narrator-keyed dynamic EQ: each band dips by up to its gainDb, scaled by
    the voice envelope (0..1), so the music only thins where and while the
    voice needs the room (chest around 200 Hz, consonants around 3 kHz)."""
    y = x.copy()
    for b in bands:
        k = 10 ** (b["gainDb"] * activity / 20) - 1  # 0 when silent
        band = lfilter(*_bandpass(b["f"], b["q"]), x, axis=0)
        y += band * (k[:, None] if x.ndim == 2 else k)
    return y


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


def align_offset(cfg: dict, cut: "Cut | None") -> float:
    """music.alignBar: the track offset that puts bar `bar` (bar 1 = the track's
    first sample) on a scene start, event or second of the video. Negative
    means the track starts after the video does."""
    ab = cfg["alignBar"]
    if "offset" in cfg:
        raise ValueError("music: give either offset or alignBar, not both")
    if cut is None:
        raise ValueError("music.alignBar needs the cut")
    bar_s = 60 / float(ab["bpm"]) * float(ab.get("beatsPerBar", 4))
    at = ab.get("at", 0.0)
    cue = at if isinstance(at, dict) else {"at": at}
    return (float(ab.get("bar", 1)) - 1) * bar_s - cue_time(cue, cut)


def _offset_track(tr: np.ndarray, cfg: dict, cut: "Cut | None", name: str) -> tuple[np.ndarray, int]:
    """(track from its offset on, delay in samples). A negative offset delays
    the track's start; the delay is applied once, after normalizing and
    looping, so it neither skews the level nor repeats."""
    offset = align_offset(cfg, cut) if cfg.get("alignBar") else float(cfg.get("offset", 0))
    delay = int(round(-offset * SR)) if offset < 0 else 0
    tr = tr[int(round(max(offset, 0.0) * SR)) :]
    if not len(tr):
        raise ValueError(f"music: offset {offset:.2f}s is past the end of {name}")
    return tr, delay


def _normalize_gain(tr: np.ndarray, cfg: dict, name: str) -> float:
    """The linear gain that brings `tr` to MUSIC_REF_DB (if normalize) plus gainDb."""
    g = 1.0
    if cfg.get("normalize", True):
        level = weighted_rms_db(tr)
        if level < -70:  # silence or DC: nothing to normalize, and the gain would explode
            raise ValueError(f"music: {name} is near-silent after a 150 Hz high-pass ({level:.0f} dB); set normalize: false to use it as is")
        g = db(MUSIC_REF_DB - level)
    return g * db(float(cfg.get("gainDb", -12)))


def _lay(tr: np.ndarray, delay: int, cfg: dict, total: float, n: int) -> np.ndarray:
    """Fades, loop or fade-out-at-end, then the delay: (n, 2)."""
    fade_in, fade_out = float(cfg.get("fadeIn", 1.5)), float(cfg.get("fadeOut", 3.0))
    bed = np.zeros((n, 2))
    m = min(n, int(total * SR)) - delay  # the picture ends at `total`; the buffer runs 0.5 s past it
    if m <= 0:
        return bed
    if len(tr) >= m:  # longer than the video: fade out at the video's end
        seg = tr[:m] * fade_curve(m, fade_in, fade_out)[:, None]
    elif cfg.get("loop"):
        lb = cfg.get("loopBars") or {}
        seg = loop_track(tr, m, bpm=lb.get("bpm"), beats_per_bar=int(lb.get("beatsPerBar", 4)), xfade=cfg.get("loopCrossfade"))
        seg *= fade_curve(m, fade_in, fade_out)[:, None]
    else:  # shorter and not looping: play once, fade out where the track ends
        seg = tr * fade_curve(len(tr), fade_in, fade_out)[:, None]
    bed[delay : delay + len(seg)] = seg
    return bed


def _stereo(tr: np.ndarray) -> np.ndarray:
    return np.stack([tr, tr], axis=1) if tr.ndim == 1 else tr


def file_bed(cfg: dict, work: Path, manifest_dir: Path | None, total: float, n: int, cut: "Cut | None" = None) -> np.ndarray:
    """A rendered track (OmniSynth or any WAV/FLAC/MP3) laid under the cut.
    Returns (n, 2). The track is first normalized to MUSIC_REF_DB weighted RMS
    (about a streaming master), so gainDb means the same for every render."""
    path = resolve_path(cfg["file"], work, manifest_dir)
    tr, delay = _offset_track(_stereo(read_audio(path)), cfg, cut, path.name)
    tr = tr * _normalize_gain(tr, cfg, path.name)
    return _lay(tr, delay, cfg, total, n)


def parse_voice_eq(val, where: str = "music.voiceEq") -> list[dict] | None:
    """voiceEq config -> bands, or None when off."""
    if val is True:
        val = {}
    if val in (None, False):
        return None
    if not isinstance(val, dict):
        raise ValueError(f"{where}: true, false, or {{bands: [{{f, q, gainDb}}], attack, release}}")
    return voice_eq_bands(val)


def stems_bed(cfg: dict, work: Path, manifest_dir: Path | None, total: float, n: int, cut: "Cut | None",
              mix_vo: np.ndarray) -> np.ndarray:
    """music.stems: {name: file | {file, gainDb, cues, voiceEq}}. All stems share
    the bus's offset, loop and fades, so they stay in sync. They are normalized
    together (one gain from their sum, which keeps the render's balance), then
    each gets its own gain, cue automation and voice EQ before they are summed."""
    stems = cfg["stems"]
    if cfg.get("file"):
        raise ValueError("music: give either file or stems, not both")
    if not isinstance(stems, dict) or not stems:
        raise ValueError("music.stems: an object of {name: file or {file, gainDb, cues, voiceEq}}")
    specs, tracks = {}, {}
    for name, spec in stems.items():
        spec = {"file": spec} if isinstance(spec, str) else spec
        if not isinstance(spec, dict) or not spec.get("file"):
            raise ValueError(f"music.stems.{name}: needs a file")
        path = resolve_path(spec["file"], work, manifest_dir)
        specs[name], tracks[name] = spec, _stereo(read_audio(path))
    length = max(len(t) for t in tracks.values())  # renders of one song: pad short tails with silence
    tracks = {k: np.pad(t, ((0, length - len(t)), (0, 0))) for k, t in tracks.items()}
    cut_tracks = {}
    delay = 0
    for k, t in tracks.items():
        cut_tracks[k], delay = _offset_track(t, cfg, cut, f"stem {k}")
    g = _normalize_gain(sum(cut_tracks.values()), cfg, "the stems' sum")
    bus = np.zeros((n, 2))
    for k, t in cut_tracks.items():
        spec = specs[k]
        bed = _lay(t * g * db(float(spec.get("gainDb", 0))), delay, cfg, total, n)
        if spec.get("cues"):
            bed *= 10 ** (automation(spec["cues"], cut, n) / 20)[:, None]
        bands = parse_voice_eq(spec.get("voiceEq"), f"music.stems.{k}.voiceEq")
        if bands:
            eq_cfg = spec["voiceEq"] if isinstance(spec["voiceEq"], dict) else {}
            act = voice_activity(mix_vo, float(eq_cfg.get("attack", cfg.get("duckAttack", 0.08))),
                                 float(eq_cfg.get("release", cfg.get("duckRelease", 0.45))))
            bed = voice_eq(bed, act, bands)
        bus += bed
    return bus


def bare_mp4_name(name) -> bool:
    """The manifest's output: a plain file name ending in .mp4, written to <work>/out/.
    No separators and no ':' either: on Windows `C:x.mp4` is drive-relative and
    would escape <work>/out/."""
    return (isinstance(name, str) and name.endswith(".mp4") and len(name) > 4
            and "/" not in name and "\\" not in name and ":" not in name and name not in (".", ".."))


def resolve_path(p: str, work: Path, manifest_dir: Path | None) -> Path:
    """Absolute, else relative to the manifest's directory, else to the work dir."""
    q = Path(p)
    if q.is_absolute():
        return confine.file(q, work, manifest_dir)
    for base in (manifest_dir, work):
        if base is not None and (base / q).exists():
            return confine.file(base / q, work, manifest_dir)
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


NOTE_NAMES = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}


def note_midi(note) -> float:
    """60, "C5" (= MIDI 72, the scientific octave + 1 like Strudel), "F#4", "Bb5"."""
    if isinstance(note, (int, float)):
        return float(note)
    t = str(note).strip()
    try:
        pc = NOTE_NAMES[t[0].lower()]
        acc = t[1:].count("#") - t[1:].count("b")
        octave = int(t.lstrip("abcdefgABCDEFG#b") or 4)
    except (KeyError, IndexError, ValueError):
        raise ValueError(f"sfx.intro note {note!r}: use MIDI numbers or names like C5, F#4, Bb5") from None
    return 12 * (octave + 1) + pc + acc


def intro_sound(buf, cfg, fx: "Sfx", intro_len: float) -> None:
    """sfx.intro: absent/true = the default shimmer + C5/G5 bells, false = none,
    "kit" = the kit's intro_*.wav with its loudest point on the logo landing,
    {"notes": [...], "shimmer": true, "gainDb": 0} = bells on your notes."""
    land = intro_len - 0.9
    if cfg is False:
        return
    if cfg in (None, True):
        intro_hit(buf, fx.pick.rng, intro_len)
        return
    if cfg == "kit":
        vs = fx.kit.sounds.get("intro")
        if not vs:
            raise ValueError("sfx.intro is \"kit\" but the kit has no intro_*.wav")
        v = vs[fx.pick.index("intro", len(vs))]
        place(buf, v * 0.5 * fx.gain, max(0.0, land - np.argmax(np.abs(v)) / SR))
        return
    if not isinstance(cfg, dict) or not cfg.get("notes"):
        raise ValueError('sfx.intro: use false, "kit", or {"notes": ["D5", "A5"]}')
    g = db(float(cfg.get("gainDb", 0)))
    if cfg.get("shimmer", True):
        k = int(3.2 * SR)
        place(buf, bp(fx.pick.rng.standard_normal(k), 3000, 9000) * (np.arange(k) / k) ** 2 * 0.05 * g, 0.2)
    for i, note in enumerate(cfg["notes"]):
        place(buf, tone(midi(note_midi(note)), 2.5, d=0.9, harm=(1, .4, .2)) * (0.25 if i == 0 else 0.18) * g, land)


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
    "success": ["success", "chime"], "card": ["card", "success", "chime"], "answer": ["answer", "pop"],
    "message": ["message", "pop"], "react": ["react", "pop"], "tab": ["tab", "whoosh"],
}
# Built-in sound for each event when the kit has none of its types.
BUILTIN = {"success": "chime", "card": "chime", "answer": "pop", "message": "pop", "react": "pop",
           "send": "whoosh", "tab": "whoosh"}
# Level per event, matching the original mix, plus an onset offset.
EVENT_GAIN = {"click": 0.55, "key": 0.35, "paste": 0.4, "send": 0.8, "success": 0.5, "card": 0.5,
              "answer": 0.6, "message": 0.6, "react": 0.45, "tab": 0.9}
# Pitched sounds sit in the score's key: no pitch jitter unless asked for.
PITCHED = {"chime", "success", "card", "pop", "answer", "message", "react", "intro"}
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
    def load(cls, folder: Path, normalize: str = "per-type", roots: tuple = ()) -> "Kit":
        if not folder.is_dir():
            raise FileNotFoundError(f"sfx kit {folder} is not a directory")
        sounds: dict[str, list[np.ndarray]] = {}
        for f in sorted(folder.iterdir()):
            if f.suffix.lower() not in {".wav", ".flac", ".ogg", ".aif", ".aiff", ".mp3"} or "_" not in f.stem:
                continue
            kind = f.stem.split("_", 1)[0].lower()
            sounds.setdefault(kind, []).append(mono(read_audio(confine.file(f, *(roots or (folder,))))))
        if normalize not in ("per-type", "per-file"):
            raise ValueError('sfx.normalize: "per-type" or "per-file"')
        for kind, vs in sounds.items():
            if normalize == "per-file":  # every variant at the same short-term loudness
                vs = [v / (short_term_rms(v) + 1e-9) for v in vs]
            # then the type's loudest peak at 1: per-type keeps the variants'
            # own relative dynamics, per-file evens them out first
            peak = max(np.abs(v).max() for v in vs) + 1e-9
            sounds[kind] = [v / peak for v in vs]
        return cls(sounds)


def short_term_rms(v: np.ndarray, win: float = 0.05) -> float:
    """RMS of the loudest `win`-second stretch: loudness for a short one-shot."""
    k = max(1, min(len(v), int(win * SR)))
    ms = np.convolve(v**2, np.ones(k) / k, mode="valid")
    return float(np.sqrt(ms.max())) if len(ms) else 0.0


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

    def jitter(self, kind: str, *scales: dict | None) -> tuple[float, float, float]:
        """Ranges: the kind's default (pitched kinds get 0 cents), then each
        override in order (global sfx.jitter, then sfx.types.<event>.jitter)."""
        cents, gdb, ms = JITTER.get(kind, JITTER_DEFAULT)
        if kind in PITCHED:
            cents = 0
        for scale in scales:
            if scale:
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
        norm = cfg.get("normalize", "per-type")
        self.kit = Kit.load(resolve_path(cfg["kit"], work, manifest_dir), norm, (work, manifest_dir)) if cfg.get("kit") else Kit()
        seed = cfg.get("seed", zlib.crc32(slug.encode()))
        self.pick = Picker(int(seed), cfg.get("pick", "random"))
        self.jit = cfg.get("jitter")
        self.gain = db(float(cfg.get("gainDb", 0)))
        self.types = cfg.get("types") or {}
        if not isinstance(self.types, dict):
            raise ValueError("sfx.types must be an object of {event: {gainDb, enabled, jitter}}")
        bad = sorted(k for k, v in self.types.items() if not isinstance(v, dict))
        if bad:
            raise ValueError(f"sfx.types: {', '.join(bad)} must be objects like {{\"gainDb\": -6}} or {{\"enabled\": false}}")
        self.counts: dict[str, int] = {}
        self.last_play: dict[str, float] = {}
        for k, v in self.types.items():
            if "every" in v and not (isinstance(v["every"], int) and v["every"] >= 1):
                raise ValueError(f"sfx.types.{k}.every: a whole number >= 1")
            if "maxRate" in v and not (isinstance(v["maxRate"], (int, float)) and v["maxRate"] > 0):
                raise ValueError(f"sfx.types.{k}.maxRate: events per second, > 0")
        unknown = sorted(set(self.types) - set(EVENT_GAIN))
        if unknown:
            raise ValueError(f"sfx.types: unknown {', '.join(unknown)} (known: {', '.join(EVENT_GAIN)})")

    def enabled(self, kind: str) -> bool:
        return self.types.get(kind, {}).get("enabled", True)

    def thin(self, kind: str, at: float) -> bool:
        """True when this event should play. types.<event>.every N plays every
        Nth one (the 1st, N+1th, ...); maxRate caps plays per second. Skipped
        events draw nothing from the rng, so a seed stays reproducible."""
        t = self.types.get(kind, {})
        every, rate = t.get("every"), t.get("maxRate")
        if every is None and rate is None:
            return True
        seen = self.counts.get(kind, 0)
        self.counts[kind] = seen + 1
        if every is not None and seen % int(every):
            return False
        if rate is not None:
            last = self.last_play.get(kind)
            if last is not None and at - last < 1 / float(rate) - 1e-9:
                return False
            self.last_play[kind] = at
        return True

    def sound(self, kind: str) -> tuple[np.ndarray, str]:
        for k in EVENT_TYPES.get(kind, [kind]):
            vs = self.kit.sounds.get(k)
            if vs:
                return vs[self.pick.index(k, len(vs))], k
        base = BUILTIN.get(kind, kind)
        if base == "paste":  # two quick keys (the kit's, if it has them), like the original
            a, b = (self.sound("key")[0] for _ in range(2))
            return _two(a, b * 0.85, 0.05), "paste"
        return self.palette[base](self.pick.rng) * BUILTIN_PEAK[base], base

    def hit(self, kind: str) -> tuple[np.ndarray, float, float]:
        sig, k = self.sound(kind)
        t = self.types.get(kind, {})
        cents, gdb, dt = self.pick.jitter("chime" if kind in PITCHED else k, self.jit, t.get("jitter"))
        return repitch(sig, cents), dt, EVENT_GAIN.get(kind, 0.5) * db(gdb + float(t.get("gainDb", 0))) * self.gain


def palette_sfx(cfg: dict, cut: Cut, n: int, has_intro: bool, work: Path, manifest_dir: Path | None, slug: str) -> np.ndarray:
    fx = Sfx(cfg, work, manifest_dir, slug)
    buf = np.zeros(n)
    for i, sc in enumerate(cut.timeline):
        for e in sc["events"]:
            if e["type"] not in EVENT_GAIN or not fx.enabled(e["type"]):
                continue  # url, pause and other markers are silent
            if not fx.thin(e["type"], sc["start"] + e["t"]):
                continue
            sig, dt, g = fx.hit(e["type"])
            chime_lag = 0.05 if e["type"] in ("success", "card") else 0.0
            place(buf, sig, max(0.0, sc["start"] + e["t"] + chime_lag + dt), g)
        if i and fx.enabled("tab") and fx.thin("tab", sc["start"] - 0.12):
            sig, dt, g = fx.hit("tab")
            place(buf, sig, sc["start"] - 0.12 + dt, g)
    if has_intro:
        intro_sound(buf, cfg.get("intro"), fx, cut.intro)
    return buf


# ------------------------------------------------------------------ the mix


@dataclass
class Stems:
    voice: np.ndarray  # (n,)
    music: np.ndarray  # (n,) or (n, 2), at mix level: ducked, cued, gained
    sfx: np.ndarray  # (n,), at mix level
    mix: np.ndarray  # (n, 2), after the bus stage, before mastering
    music_dry: np.ndarray | None = None  # music without music.voiceEq, when it is on
    eq_bands: list | None = None


def legacy_sfx_selected(sfx_cfg: dict | None) -> bool:
    return not sfx_cfg or (sfx_cfg.get("palette", "classic") == "classic" and not sfx_cfg.get("kit"))


def uses_bus_limiter(M: dict) -> bool:
    """New manifests get a look-ahead bus limiter; old ones keep the original
    peak-scaled soft clip so they rebuild sample-identically."""
    explicit = (M.get("mix") or {}).get("limiter")
    if explicit is not None:
        return bool(explicit)
    music = M.get("music") or {}
    return bool(music.get("file") or "stems" in music) or not legacy_sfx_selected(M.get("sfx"))


def render(M: dict, work: Path, cut: Cut, has_intro: bool, manifest_dir: Path | None = None) -> Stems:
    n = int((cut.total + 0.5) * SR)
    mix_vo = voice_track(M, work, cut, n)

    sfx_cfg = M.get("sfx")
    if legacy_sfx_selected(sfx_cfg):
        mix_sfx = legacy_sfx(cut, n, has_intro) * db(float((sfx_cfg or {}).get("gainDb", 0)))
    else:
        mix_sfx = palette_sfx(sfx_cfg, cut, n, has_intro, work, manifest_dir, M.get("slug", "demo"))
    sfx_term = mix_sfx * 0.9

    music = M.get("music") or {"synth": "default"}
    cues = music.get("cues") or []
    bands, music_dry = parse_voice_eq(music.get("voiceEq")), None
    eq_cfg = music.get("voiceEq") if isinstance(music.get("voiceEq"), dict) else {}

    def eq(x):  # same detector as the duck, with its own (default: the duck's) timing
        act = voice_activity(mix_vo, float(eq_cfg.get("attack", music.get("duckAttack", 0.08))),
                             float(eq_cfg.get("release", music.get("duckRelease", 0.45))))
        return voice_eq(x, act, bands)

    if music.get("file") or "stems" in music:
        if "stems" in music:
            bed = stems_bed(music, work, manifest_dir, cut.total, n, cut, mix_vo)
        else:
            bed = file_bed(music, work, manifest_dir, cut.total, n, cut)
        g = sidechain(mix_vo, float(music.get("duckDb", -10)), float(music.get("duckAttack", 0.08)), float(music.get("duckRelease", 0.45)))
        if cues:
            g = g * 10 ** (automation(cues, cut, n) / 20)
        if bands:
            music_dry = bed * g[:, None]
            bed = eq(bed)
        music_term = bed * g[:, None]
        mix_ = mix_vo[:, None] + sfx_term[:, None] + music_term
    else:
        if music.get("synth", "default") != "default":
            raise ValueError(f"music.synth {music['synth']!r}: only 'default' exists")
        mus = legacy_bed(cut.total, n, music.get("bpm", M.get("bpm", 96)))
        duck = legacy_duck(mix_vo)
        gain = music.get("gain", M.get("musicGain", 1.4)) * db(float(music.get("gainDb", 0)))
        if cues:
            mus = mus * 10 ** (automation(cues, cut, n) / 20)
        if bands:
            music_dry = mus * duck * gain
            mus = eq(mus)
        music_term = mus * duck * gain
        mix_ = mix_vo + sfx_term + music_term
        mix_ = np.stack([mix_, mix_], axis=1)
    if uses_bus_limiter(M):
        out = limit(mix_, db(float((M.get("mix") or {}).get("ceilingDb", -1.0))), attack=0.003, hold=0.02)
    else:  # the original's soft clip, applied to the stereo pair
        out = np.tanh(mix_ / max(np.abs(mix_).max(), 1e-9) * 1.3) * 0.89
    return Stems(mix_vo, music_term, sfx_term, out, music_dry, bands)


def mix(M: dict, work: Path, cut: Cut, has_intro: bool, manifest_dir: Path | None = None) -> np.ndarray:
    """Pre-master mix, shape (n, 2)."""
    return render(M, work, cut, has_intro, manifest_dir).mix


# ------------------------------------------------------------------ limiting and mastering


def limit(x: np.ndarray, ceiling: float, *, oversample: int = 1, attack: float = 0.005, hold: float = 0.04) -> np.ndarray:
    """Look-ahead peak limiter (offline, so the look-ahead is free). The gain
    needed at each sample is min-filtered over +/- `hold` and then averaged
    over `attack`; because every average only sees minima that include the
    sample itself, the result never exceeds `ceiling`. With oversample > 1 the
    peaks are measured between samples too (true peak)."""
    x2 = x if x.ndim == 2 else x[:, None]
    if oversample > 1:
        up = resample_poly(x2, oversample, 1, axis=0)
        peak = np.abs(up).max(axis=1)[: len(x2) * oversample].reshape(len(x2), oversample).max(axis=1)
    else:
        peak = np.abs(x2).max(axis=1)
    need = np.minimum(1.0, ceiling / np.maximum(peak, 1e-12))
    if need.min() >= 1.0:
        return x
    a = max(1, int(attack * SR)) | 1
    h = max(a // 2 + 1, int(hold * SR))
    g = uniform_filter1d(minimum_filter1d(need, size=2 * h + 1, mode="nearest"), size=a, mode="nearest")
    g = np.minimum(g, need)
    return x * (g[:, None] if x.ndim == 2 else g)


# BS.1770 K-weighting at 48 kHz (high shelf, then high-pass)
_K1 = ([1.53512485958697, -2.69169618940638, 1.19839281085285], [1.0, -1.69065929318241, 0.73248077421585])
_K2 = ([1.0, -2.0, 1.0], [1.0, -1.99004745483398, 0.99007225036621])


def lufs(x: np.ndarray) -> float:
    """Integrated loudness, ITU-R BS.1770 (400 ms blocks, 75 % overlap,
    -70 LUFS absolute and -10 LU relative gates). Stereo channels sum."""
    x2 = x if x.ndim == 2 else x[:, None]
    y = lfilter(*_K2, lfilter(*_K1, x2, axis=0), axis=0)
    blk, hop = int(0.4 * SR), int(0.1 * SR)
    if len(y) < blk:
        return -float("inf")
    c = np.concatenate([np.zeros((1, y.shape[1])), np.cumsum(y**2, axis=0)])
    starts = np.arange(0, len(y) - blk + 1, hop)
    z = ((c[starts + blk] - c[starts]) / blk).sum(axis=1)
    lk = -0.691 + 10 * np.log10(z + 1e-20)
    z = z[lk > -70]
    if not len(z):
        return -float("inf")
    rel = -0.691 + 10 * np.log10(z.mean()) - 10
    z = z[-0.691 + 10 * np.log10(z) > rel]
    return float(-0.691 + 10 * np.log10(z.mean()))


def true_peak_db(x: np.ndarray, oversample: int = 4) -> float:
    x2 = x if x.ndim == 2 else x[:, None]
    return float(20 * np.log10(np.abs(resample_poly(x2, oversample, 1, axis=0)).max() + 1e-20))


def master(x: np.ndarray, target_lufs: float = -16.0, ceiling_dbtp: float = -2.0) -> tuple[np.ndarray, dict]:
    """Linear gain to the loudness target, then a true-peak limiter. No
    dynamic compression, so the mix's balance is kept."""
    if not np.isfinite(x).all():
        raise ValueError("master: the mix contains non-finite samples")
    y = x
    for _ in range(3):  # limiting can shave a little loudness; re-aim
        loud = lufs(y)
        if not np.isfinite(loud):
            break  # silence (or nothing above the gate): leave it alone
        y = limit(y * db(target_lufs - loud), db(ceiling_dbtp), oversample=4, attack=0.002, hold=0.01)
        if abs(lufs(y) - target_lufs) < 0.1:
            break
    return y, {"lufs": round(lufs(y), 2), "truePeakDb": round(true_peak_db(y), 2), "ceilingDb": ceiling_dbtp}


def loudness_facts(lufs_value: float, true_peak_value: float) -> dict:
    """`lufs`, `truePeakDb` and `issues` for build/result.json. Silence
    measures -inf, which json.dumps writes as -Infinity, which no JSON parser
    reads; a non-finite value is null plus an issue naming it."""
    facts: dict = {"issues": []}
    for key, value, rounding, what in (("lufs", lufs_value, 2, "integrated loudness"),
                                        ("truePeakDb", true_peak_value, 2, "true peak")):
        v = float(value)
        if np.isfinite(v):
            facts[key] = round(v, rounding)
        else:
            facts[key] = None
            facts["issues"].append(f"{key}: the master's {what} is not finite ({v}); is the mix silent?")
    return facts


# ------------------------------------------------------------------ QA


# The phone-speaker simulation the listening reviews use. Only its linear
# part is applied per stem: the compressor and limiter that follow apply one
# gain to the whole mix at each instant, which leaves the voice-over-music
# ratio unchanged.
PHONE_FILTER = ("pan=mono|c0=0.5*c0+0.5*c1,highpass=f=280:poles=2,highpass=f=280:poles=2,"
                "equalizer=f=2800:t=q:w=1.2:g=5,equalizer=f=600:t=q:w=1:g=-2,lowpass=f=12000,"
                "acompressor=threshold=-18dB:ratio=3:attack=5:release=80,alimiter=limit=0.9")
PHONE_LINEAR = PHONE_FILTER.split(",acompressor")[0]


def phone(x: np.ndarray) -> np.ndarray:
    """A stem through the phone speaker's linear filter chain (ffmpeg), mono."""
    with tempfile.TemporaryDirectory() as d:
        src, dst = Path(d) / "in.wav", Path(d) / "out.wav"
        sf.write(src, x if x.ndim == 2 else np.stack([x, x], 1), SR, subtype="FLOAT")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), "-af", PHONE_LINEAR, "-c:a", "pcm_f32le", str(dst)],
                       check=True)
        y, _ = sf.read(dst)
    y = mono(y)
    return y[: len(x)] if len(y) >= len(x) else np.pad(y, (0, len(x) - len(y)))


def _frames_db(x, weight=True):
    win, hop = int(0.4 * SR), int(0.1 * SR)
    y = sosfilt(butter(2, 150, btype="high", fs=SR, output="sos"), mono(x)) if weight else mono(x)
    c = np.concatenate([[0.0], np.cumsum(y**2)])
    st_ = np.arange(0, max(1, len(y) - win + 1), hop)
    return 10 * np.log10((c[np.minimum(st_ + win, len(y))] - c[st_]) / win + 1e-20)


def _margins(v, m, speaking):
    margin = (v - m)[speaking]
    p = {f"p{q}": round(float(np.percentile(margin, q)), 1) for q in (5, 10, 25, 50, 90)}
    return {"minDb": round(float(margin.min()), 1), **p}


def margin_report(st: Stems, phone_check: bool = False) -> dict:
    """Voice over music while the voice speaks: 400 ms windows, weighted RMS.
    With music.voiceEq on, also how much each band of the music dipped while
    the voice spoke, and the median margin it bought. With phone_check, the
    same margins measured through a phone speaker."""
    v = _frames_db(st.voice)
    speaking = v > v.max() - 30
    if not speaking.any():
        return {"speakingWindows": 0}
    out = {"speakingWindows": int(speaking.sum()), **_margins(v, _frames_db(st.music), speaking)}
    if st.music_dry is not None:
        bands = []
        for b in st.eq_bands:
            ba = _bandpass(b["f"], b["q"])
            wet = _frames_db(lfilter(*ba, mono(st.music)), weight=False)
            dry = _frames_db(lfilter(*ba, mono(st.music_dry)), weight=False)
            bands.append({"f": b["f"], "gainDb": b["gainDb"], "dipWhileSpeakingDb": round(float(np.median((wet - dry)[speaking])), 1)})
        dry_p50 = _margins(v, _frames_db(st.music_dry), speaking)["p50"]
        out["voiceEq"] = {"bands": bands, "p50GainDb": round(out["p50"] - dry_p50, 1)}
    if phone_check:
        pv = _frames_db(phone(st.voice))
        out["phone"] = _margins(pv, _frames_db(phone(st.music)), speaking)
    return out


def cut_from_build(work: Path, total: float, main_end: float, intro: float, xf: float) -> Cut:
    """Rebuild a Cut from build/timeline.json + rec/<scene>/events.json (audio-only rebuilds)."""
    rows = json.loads(confine.file(work / "build/timeline.json", work).read_text())
    for r in rows:
        r["events"] = json.loads(confine.file(work / "rec" / r["scene"] / "events.json", work).read_text())
    return Cut(rows, total, main_end, intro, xf)


def scene_length(dur: float, vo: str | None, off: float, vo_d: dict) -> tuple[float, float]:
    """(total, pad): a recorded scene held on its last frame until its voice line
    ends, plus 0.6 s. build.py's full build uses this same arithmetic."""
    pad = max(0.0, (off + vo_d[vo] + 0.6 - dur) if vo else 0.0)
    return dur + pad, pad


def lower_third(sc: dict) -> dict | None:
    """A scene's beta lower-third as the built timeline records it, or None."""
    lt = sc.get("lowerThird")
    if not isinstance(lt, dict):
        return None
    text = lt.get("text") if isinstance(lt.get("text"), str) and lt.get("text").strip() else "Beta"
    flags = lt.get("flags") if isinstance(lt.get("flags"), list) else None
    return {"text": text.strip(), "flags": flags}


def implied_timeline(M: dict, rec: Path, vo_d: dict, has_intro: bool, intro_len: float, xf: float) -> list[dict]:
    """The timeline a full build would produce now, from the manifest, the
    recordings and the current voice durations, without rendering anything."""
    rows, t = [], intro_len - xf if has_intro else 0.0
    for sc in M["scenes"]:
        name, vo, off = sc["name"], sc.get("vo"), sc.get("voOffset", 0.5)
        meta = json.loads(confine.file(rec / name / "frames.json", rec.parent).read_text())
        if vo and vo not in vo_d:
            raise ValueError(f"scene {name!r}: voice line {vo!r} is not in audio/vo/durations.json; run tts.py")
        total, _ = scene_length(meta["end"] - meta["t0"], vo, off, vo_d)
        lt = lower_third(sc)
        rows.append({"scene": name, "start": t, "dur": total, "vo": vo, "vo_off": off, **({"lowerThird": lt} if lt else {})})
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
        elif b.get("lowerThird") != i.get("lowerThird"):
            out.append(f"scene {i['scene']!r}: lowerThird changed; the picture must be rebuilt")
        elif abs(b["dur"] - i["dur"]) > 1e-3 or abs(b["start"] - i["start"]) > 1e-3:
            out.append(f"scene {i['scene']!r}: now {i['dur']:.2f}s from {i['start']:.2f}s, built {b['dur']:.2f}s from {b['start']:.2f}s "
                       "(a longer voice line, or a changed intro)")
    # each scene MP4 and each cross-fade can round by up to a frame
    if abs(picture - total) > (len(implied) + 2) / fps:
        out.append(f"the manifest implies {total:.2f}s but the built picture is {picture:.2f}s (intro/outro changed?)")
    return out
