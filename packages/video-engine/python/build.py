"""Assemble a demo video from recorded scenes (see ../README.md).

usage: python -I build.py <video.json> <work-dir> [--audio-only] [--stems [--phone]]

--audio-only remixes the soundtrack (voice, music, sound effects, captions) onto
the picture from the last full build, without re-encoding any video. Use it to
try another score, cue sheet or sfx kit in seconds.
--stems also writes build/stems/{voice,music,sfx}.wav at their mix levels and
prints (and saves to build/stems/report.json) how far the voice sits over the
music while it speaks. --phone adds the same margins measured through a phone
speaker simulation (audio.PHONE_FILTER's linear chain).

The soundtrack is mastered in numpy to -16 LUFS (linear gain, no compression)
with a true-peak limiter, and muxed as 48 kHz AAC whose decoded true peak is
checked to be at most -1 dBTP.

Per scene: screencast frames -> 30 fps CFR, placed 1:1 in the browser window
(bg + rounded mask + chrome variant chosen from the scene's url events), held
on its last frame if the voiceover needs longer. Scenes join with hard cuts
(like switching tabs); the optional logo intro/outro cross-fade in and out.
Audio is mixed in numpy by audio.py: voiceover, music ducked under it (the
synthesized bed, or a rendered track with cue automation), and UI sounds placed
on the recorder's events (built-in palettes or a sample kit).
"""
import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf


def load_module(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(f"{name}.py"))
    mod = sys.modules[name] = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


audio = load_module("audio")
confine = load_module("confine")
args = [a for a in sys.argv[1:] if not a.startswith("--")]
AUDIO_ONLY = "--audio-only" in sys.argv[1:]
PHONE = "--phone" in sys.argv[1:]
STEMS = "--stems" in sys.argv[1:] or PHONE
TARGET_LUFS, MAX_DBTP = -16.0, -1.0
manifest_path = Path(args[0]).resolve()
M = json.loads(manifest_path.read_text())
W = Path(args[1]).resolve()
if not audio.bare_mp4_name(M.get("output")):
    sys.exit("build: video.json output must be a file name ending in .mp4 (no folders)")
REC, CH, TMP = W / "rec", W / "chrome", W / "build"


def own(path):
    """A file or folder of the work dir, which may not lead out of it."""
    return confine.file(path, W)


own(TMP).mkdir(parents=True, exist_ok=True)
FPS, SR = 30, audio.SR
XF = 0.6  # logo cross-fade


def run(cmd):
    subprocess.run(cmd, check=True)


def rel(p):
    """Manifest paths are relative to the work dir unless absolute."""
    return str(confine.file(p if Path(p).is_absolute() else W / p, manifest_path.parent, W))


def chrome_for(scene, url, manifest=None):
    """The chrome variant for a url in a scene. A scene without `chrome` uses
    the manifest's first variant, or `default` (render-chrome's app title bar)
    when the manifest has none."""
    c = scene.get("chrome")
    if not c:
        variants = (manifest if manifest is not None else M).get("chrome") or {}
        return next(iter(variants), "default")
    if isinstance(c, str):
        return c
    for rule in c:
        if rule["match"] in url:
            return rule["variant"]
    return c[-1]["variant"]


def inside(folder, file):
    """folder/file, which must be a plain file name that leads (links resolved)
    to a file in the folder."""
    if not isinstance(file, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*\.[a-z0-9]+", file):
        sys.exit(f"build: {file!r} is not a plain file name")
    path = folder / file
    if not path.resolve().is_relative_to(folder.resolve()):
        sys.exit(f"build: {path} is outside {folder}")
    return own(path)


def plain_name(name):
    """A scene, line or variant name, which becomes part of a file name."""
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", name):
        sys.exit(f"build: {name!r} is not a name of letters, digits, - and _")
    return name


def picture(folder, prefix, name):
    """<folder>/<prefix><name>.png, for a name from the manifest."""
    return inside(folder, f"{prefix}{plain_name(name)}.png")


vo_d = json.loads(own(W / "audio/vo/durations.json").read_text())
intro, outro = M.get("intro"), M.get("outro")
INTRO = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", rel(intro)], capture_output=True, text=True, check=True).stdout) if intro else 0.0
OUTRO = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", rel(outro)], capture_output=True, text=True, check=True).stdout) if outro else 0.0


if AUDIO_ONLY:
    missing = [f for f in ("video.mp4", "timeline.json") if not own(TMP / f).exists()]
    if missing:
        sys.exit(f"--audio-only needs a complete full build first: missing {', '.join(missing)} in {TMP}")
    built = json.loads(own(TMP / "timeline.json").read_text())
    try:
        implied = audio.implied_timeline(M, REC, vo_d, bool(intro), INTRO, XF)
    except (ValueError, FileNotFoundError) as e:
        sys.exit(f"--audio-only: {e}")
    if not implied:
        sys.exit("--audio-only: the manifest has no scenes")
    MAIN_END = implied[-1]["start"] + implied[-1]["dur"]
    TOTAL = MAIN_END + (OUTRO - XF if outro else 0)
    pic = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(own(TMP / "video.mp4"))],
                               capture_output=True, text=True, check=True).stdout)
    problems = audio.audio_only_problems(built, implied, TOTAL, pic, FPS)
    if problems:
        sys.exit("--audio-only: the built picture no longer matches the manifest; run a full build.\n  - " + "\n  - ".join(problems))
    timeline = audio.cut_from_build(W, TOTAL, MAIN_END, INTRO, XF).timeline
else:
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(own(CH / "mask_full.png")), "-vf", "crop=1600:900:0:0,format=gray", str(own(CH / "mask.png"))])
    timeline, files = [], []
    t = INTRO - XF if intro else 0.0
    for sc in M["scenes"]:
        name, vo, off = plain_name(sc["name"]), sc.get("vo"), sc.get("voOffset", 0.5)
        meta = json.loads(own(REC / name / "frames.json").read_text())
        events = json.loads(own(REC / name / "events.json").read_text())
        frames, t0, end = meta["frames"], meta["t0"], meta["end"]
        lines = ["ffconcat version 1.0"]
        for i, f in enumerate(frames):
            nxt = frames[i + 1]["ts"] if i + 1 < len(frames) else end
            lines += [f"file '{inside(REC / name, f['file'])}'", f"duration {max(0.001, nxt - max(f['ts'], t0)):.4f}"]
        lines.append(f"file '{inside(REC / name, frames[-1]['file'])}'")
        own(TMP / f"{name}.ffconcat").write_text("\n".join(lines) + "\n")
        total, pad = audio.scene_length(end - t0, vo, off, vo_d)
        urls = [(e["t"], e["data"]) for e in events if e["type"] == "url"]
        urls[0] = (0.0, urls[0][1])
        segs = [(ut, urls[i + 1][0] if i + 1 < len(urls) else total + 1, chrome_for(sc, u)) for i, (ut, u) in enumerate(urls)]
        inputs = ["-f", "concat", "-safe", "0", "-i", str(own(TMP / f"{name}.ffconcat")),
                  "-loop", "1", "-i", str(own(CH / "bg.png")), "-loop", "1", "-i", str(own(CH / "mask.png"))]
        for _, _, c in segs:
            inputs += ["-loop", "1", "-i", str(picture(CH, "chrome-", c))]
        fc = [f"[0:v]fps={FPS},scale=1600:900,setsar=1,tpad=stop_mode=clone:stop_duration={pad + 0.2:.3f},format=rgba[v]",
              "[2:v]format=gray,scale=1600:900[m]", "[v][m]alphamerge[vm]", "[1:v]format=rgba[bg]",
              "[bg][vm]overlay=160:118:shortest=0[c0]"]
        for i, (a, b, c) in enumerate(segs):
            fc.append(f"[c{i}][{3 + i}:v]overlay=0:0:enable='between(t,{a:.3f},{b:.3f})'[c{i + 1}]")
        last = f"c{len(segs)}"
        # A beta lower-third (scenes[].lowerThird) is burned in for the whole
        # scene; render it with the chrome stage first.
        lt = audio.lower_third(sc)
        if lt:
            lt_png = picture(CH, "lower-third-", name)
            if not lt_png.exists():
                sys.exit(f"build: {name} has a lowerThird but {lt_png} is missing; run the chrome stage first")
            inputs += ["-loop", "1", "-i", str(lt_png)]
            fc.append(f"[{last}][{3 + len(segs)}:v]overlay=0:0[lt]")
            last = "lt"
        fc.append(f"[{last}]format=yuv420p[out]")
        outf = own(TMP / f"{name}.mp4")
        run(["ffmpeg", "-y", "-loglevel", "error", *inputs, "-filter_complex", ";".join(fc), "-map", "[out]",
             "-t", f"{total:.3f}", "-r", str(FPS), "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", str(outf)])
        files.append(outf)
        timeline.append({"scene": name, "start": t, "dur": total, "events": events, "vo": vo, "vo_off": off,
                         **({"lowerThird": lt} if lt else {})})
        print(f"{name:<14} start {t:6.2f}  dur {total:5.2f}  (vo pad {pad:.2f})")
        t += total
    MAIN_END = t
    TOTAL = MAIN_END + (OUTRO - XF if outro else 0)

    own(TMP / "main.txt").write_text("".join(f"file '{f}'\n" for f in files))
    run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(own(TMP / "main.txt")), "-c", "copy", str(own(TMP / "main.mp4"))])
    ins, fc, last = ["-i", str(own(TMP / "main.mp4"))], [f"[0:v]fps={FPS},format=yuv420p,setsar=1[m]"], "m"
    if intro:
        ins += ["-i", rel(intro)]
        fc += [f"[{len(ins) // 2 - 1}:v]fps={FPS},format=yuv420p,setsar=1,scale=1920:1080[i]", f"[i][m]xfade=transition=fade:duration={XF}:offset={INTRO - XF:.3f}[im]"]
        last = "im"
    if outro:
        ins += ["-i", rel(outro)]
        fc += [f"[{len(ins) // 2 - 1}:v]fps={FPS},format=yuv420p,setsar=1,scale=1920:1080[o]", f"[{last}][o]xfade=transition=fade:duration={XF}:offset={MAIN_END - XF:.3f}[io]"]
        last = "io"
    run(["ffmpeg", "-y", "-loglevel", "error", *ins, "-filter_complex", ";".join(fc), "-map", f"[{last}]",
         "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-r", str(FPS), str(own(TMP / "video.mp4"))])


# ---------------------------------------------------------------- audio
# Voiceover, music (synth bed or a rendered track, with cues) and UI sounds.
cut = audio.Cut(timeline, TOTAL, MAIN_END, INTRO, XF)
stems = audio.render(M, W, cut, bool(intro), manifest_path.parent)
sf.write(own(TMP / "mix.wav"), stems.mix, SR)
if STEMS:
    own(TMP / "stems").mkdir(exist_ok=True)
    for name in ("voice", "music", "sfx"):
        sf.write(own(TMP / "stems" / f"{name}.wav"), getattr(stems, name), SR, subtype="FLOAT")
    report = audio.margin_report(stems, phone_check=PHONE)
    own(TMP / "stems/report.json").write_text(json.dumps(report, indent=1))
    flat = {k: v for k, v in report.items() if not isinstance(v, dict)}
    print("voice over music while speaking (dB): " + ", ".join(f"{k} {v}" for k, v in flat.items()))
    if "voiceEq" in report:
        print("voice EQ: " + ", ".join(f"{b['f']:g} Hz {b['dipWhileSpeakingDb']} dB" for b in report["voiceEq"]["bands"])
              + f"; median margin +{report['voiceEq']['p50GainDb']} dB")
    if "phone" in report:
        print("through a phone speaker (dB): " + ", ".join(f"{k} {v}" for k, v in report["phone"].items()))

out = own(W / "out" / M["output"])
out.parent.mkdir(exist_ok=True)
own(TMP / "timeline.json").write_text(json.dumps([{k: v for k, v in s.items() if k != "events"} for s in timeline], indent=1))

# Captions, always: an .srt beside the MP4 (upload it with the post on X) and
# the same text as a soft subtitle track inside the MP4.
captions = load_module("captions")
srt = own(out.with_suffix(".srt"))
srt.write_text(captions.build_srt(M, W), encoding="utf-8")

# The picture sets the length. -shortest would stop at the last caption.
vid_len = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(own(TMP / "video.mp4"))],
                         capture_output=True, text=True, check=True).stdout.strip()
# Master, mux at 48 kHz, then measure the decoded AAC: the encoder can add
# inter-sample overs, so tighten the ceiling and redo until it's in bounds.
ceiling = MAX_DBTP - 1.0
for attempt in range(4):
    mastered, info = audio.master(stems.mix, TARGET_LUFS, ceiling)
    sf.write(own(TMP / "master.wav"), mastered, SR, subtype="PCM_24")
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(own(TMP / "video.mp4")), "-i", str(own(TMP / "master.wav")), "-i", str(srt),
         "-map", "0:v", "-map", "1:a", "-map", "2:s", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", str(SR), "-c:s", "mov_text",
         "-metadata:s:s:0", "language=eng", "-t", vid_len, "-movflags", "+faststart", str(out)])
    dec = subprocess.run(["ffmpeg", "-v", "error", "-i", str(out), "-map", "0:a", "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"],
                         capture_output=True, check=True).stdout
    tp = audio.true_peak_db(np.frombuffer(dec, dtype="<f4").reshape(-1, 2))
    if tp <= MAX_DBTP:
        break
    ceiling -= tp - MAX_DBTP + 0.2
else:
    out.unlink(missing_ok=True)  # never leave an out-of-spec master at the deliverable path
    sys.exit(f"could not bring the AAC true peak under {MAX_DBTP} dBTP (last {tp:.2f})")
print(f"total {TOTAL:.2f}s -> {out}  ({info['lufs']} LUFS, AAC true peak {tp:.2f} dBTP, 48 kHz)\ncaptions -> {srt}")
# The same facts for callers (the video-engine CLI): build/result.json.
# allow_nan=False: a silent master's -inf becomes null plus an issue, never
# the -Infinity token that JSON.parse rejects.
own(TMP / "result.json").write_text(json.dumps({"mp4": str(out), "srt": str(srt), "durationSec": round(float(vid_len), 3),
                                             **audio.loudness_facts(info["lufs"], tp), "audioOnly": AUDIO_ONLY},
                                            indent=1, allow_nan=False))
