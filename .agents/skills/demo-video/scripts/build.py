"""Assemble a demo video from recorded scenes (see ../SKILL.md).

usage: python -I build.py <video.json> <work-dir>

Per scene: screencast frames -> 30 fps CFR, placed 1:1 in the browser window
(bg + rounded mask + chrome variant chosen from the scene's url events), held
on its last frame if the voiceover needs longer. Scenes join with hard cuts
(like switching tabs); the optional logo intro/outro cross-fade in and out.
Audio is mixed here in numpy: voiceover, a synthesized music bed ducked under
it, and UI sounds placed on the recorder's events. Everything is generated
locally, so there is nothing to license.
"""
import importlib.util
import json
import subprocess
import sys
from math import gcd
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfilt

manifest_path = Path(sys.argv[1]).resolve()
M = json.loads(manifest_path.read_text())
W = Path(sys.argv[2]).resolve()
REC, CH, TMP = W / "rec", W / "chrome", W / "build"
TMP.mkdir(parents=True, exist_ok=True)
FPS, SR = 30, 48000
XF = 0.6  # logo cross-fade


def run(cmd):
    subprocess.run(cmd, check=True)


def rel(p):
    """Manifest paths are relative to the work dir unless absolute."""
    return p if Path(p).is_absolute() else str(W / p)


def chrome_for(scene, url):
    c = scene["chrome"]
    if isinstance(c, str):
        return c
    for rule in c:
        if rule["match"] in url:
            return rule["variant"]
    return c[-1]["variant"]


run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(CH / "mask_full.png"), "-vf", "crop=1600:900:0:0,format=gray", str(CH / "mask.png")])
vo_d = json.loads((W / "audio/vo/durations.json").read_text())
intro, outro = M.get("intro"), M.get("outro")
INTRO = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", rel(intro)], capture_output=True, text=True, check=True).stdout) if intro else 0.0
OUTRO = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", rel(outro)], capture_output=True, text=True, check=True).stdout) if outro else 0.0

timeline, files = [], []
t = INTRO - XF if intro else 0.0
for sc in M["scenes"]:
    name, vo, off = sc["name"], sc.get("vo"), sc.get("voOffset", 0.5)
    meta = json.loads((REC / name / "frames.json").read_text())
    events = json.loads((REC / name / "events.json").read_text())
    frames, t0, end = meta["frames"], meta["t0"], meta["end"]
    lines = ["ffconcat version 1.0"]
    for i, f in enumerate(frames):
        nxt = frames[i + 1]["ts"] if i + 1 < len(frames) else end
        lines += [f"file '{REC / name / f['file']}'", f"duration {max(0.001, nxt - max(f['ts'], t0)):.4f}"]
    lines.append(f"file '{REC / name / frames[-1]['file']}'")
    (TMP / f"{name}.ffconcat").write_text("\n".join(lines) + "\n")
    dur = end - t0
    pad = max(0.0, (off + vo_d[vo] + 0.6 - dur) if vo else 0.0)
    total = dur + pad
    urls = [(e["t"], e["data"]) for e in events if e["type"] == "url"]
    urls[0] = (0.0, urls[0][1])
    segs = [(ut, urls[i + 1][0] if i + 1 < len(urls) else total + 1, chrome_for(sc, u)) for i, (ut, u) in enumerate(urls)]
    inputs = ["-f", "concat", "-safe", "0", "-i", str(TMP / f"{name}.ffconcat"),
              "-loop", "1", "-i", str(CH / "bg.png"), "-loop", "1", "-i", str(CH / "mask.png")]
    for _, _, c in segs:
        inputs += ["-loop", "1", "-i", str(CH / f"chrome-{c}.png")]
    fc = [f"[0:v]fps={FPS},scale=1600:900,setsar=1,tpad=stop_mode=clone:stop_duration={pad + 0.2:.3f},format=rgba[v]",
          "[2:v]format=gray,scale=1600:900[m]", "[v][m]alphamerge[vm]", "[1:v]format=rgba[bg]",
          "[bg][vm]overlay=160:118:shortest=0[c0]"]
    for i, (a, b, c) in enumerate(segs):
        fc.append(f"[c{i}][{3 + i}:v]overlay=0:0:enable='between(t,{a:.3f},{b:.3f})'[c{i + 1}]")
    fc.append(f"[c{len(segs)}]format=yuv420p[out]")
    outf = TMP / f"{name}.mp4"
    run(["ffmpeg", "-y", "-loglevel", "error", *inputs, "-filter_complex", ";".join(fc), "-map", "[out]",
         "-t", f"{total:.3f}", "-r", str(FPS), "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", str(outf)])
    files.append(outf)
    timeline.append({"scene": name, "start": t, "dur": total, "events": events, "vo": vo, "vo_off": off})
    print(f"{name:<14} start {t:6.2f}  dur {total:5.2f}  (vo pad {pad:.2f})")
    t += total
MAIN_END = t
TOTAL = MAIN_END + (OUTRO - XF if outro else 0)

(TMP / "main.txt").write_text("".join(f"file '{f}'\n" for f in files))
run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(TMP / "main.txt"), "-c", "copy", str(TMP / "main.mp4")])
ins, fc, last = ["-i", str(TMP / "main.mp4")], [f"[0:v]fps={FPS},format=yuv420p,setsar=1[m]"], "m"
if intro:
    ins += ["-i", rel(intro)]
    fc += [f"[{len(ins) // 2 - 1}:v]fps={FPS},format=yuv420p,setsar=1,scale=1920:1080[i]", f"[i][m]xfade=transition=fade:duration={XF}:offset={INTRO - XF:.3f}[im]"]
    last = "im"
if outro:
    ins += ["-i", rel(outro)]
    fc += [f"[{len(ins) // 2 - 1}:v]fps={FPS},format=yuv420p,setsar=1,scale=1920:1080[o]", f"[{last}][o]xfade=transition=fade:duration={XF}:offset={MAIN_END - XF:.3f}[io]"]
    last = "io"
run(["ffmpeg", "-y", "-loglevel", "error", *ins, "-filter_complex", ";".join(fc), "-map", f"[{last}]",
     "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-r", str(FPS), str(TMP / "video.mp4")])

# ---------------------------------------------------------------- audio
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

# music bed: warm pad + pluck arpeggio + sub; Fmaj7 Am7 Dm9 Cmaj9, 2 bars each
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
sf.write(TMP / "mix.wav", np.stack([mix, mix], axis=1), SR)

out = W / "out" / M["output"]
out.parent.mkdir(exist_ok=True)
(TMP / "timeline.json").write_text(json.dumps([{k: v for k, v in s.items() if k != "events"} for s in timeline], indent=1))

# Captions, always: an .srt beside the MP4 (upload it with the post on X) and
# the same text as a soft subtitle track inside the MP4.
spec = importlib.util.spec_from_file_location("captions", Path(__file__).with_name("captions.py"))
captions = importlib.util.module_from_spec(spec)
spec.loader.exec_module(captions)
srt = out.with_suffix(".srt")
srt.write_text(captions.build_srt(M, W), encoding="utf-8")

# The picture sets the length. -shortest would stop at the last caption.
vid_len = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(TMP / "video.mp4")],
                         capture_output=True, text=True, check=True).stdout.strip()
run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(TMP / "video.mp4"), "-i", str(TMP / "mix.wav"), "-i", str(srt),
     "-map", "0:v", "-map", "1:a", "-map", "2:s", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-c:s", "mov_text",
     "-metadata:s:s:0", "language=eng", "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-t", vid_len, "-movflags", "+faststart", str(out)])
print(f"total {TOTAL:.2f}s -> {out}\ncaptions -> {srt}")
