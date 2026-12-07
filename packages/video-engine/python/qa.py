"""Check a finished cut against the delivery spec (see ../README.md).

usage: python -I qa.py <video.json> <work-dir>

Reads <work-dir>/out/<output> (the MP4 build.py wrote), its .srt, and
build/timeline.json, then writes build/qa.json and prints a summary:

- durationSec, plus lufs and truePeakDb measured on the decoded AAC (the
  master is -16 LUFS integrated and at most -1 dBTP);
- captionIssues: cues longer than two lines of 42 characters, empty cues,
  cues that end before they start, overlap the next cue, or run past the end;
- overlaps: voice lines that start before the previous line has finished;
- renders: the third-party renders (`/__ditto_sim/render/<kind>`) each scene
  showed, from the recorder's `render` events, and brandReview: those that
  used real brand marks (`brandAssets: "official"`). needsHumanReview is true
  when brandReview is not empty: a person must check the cut's brand use
  before it ships.

`pass` is true when the master is in spec and the caption and overlap lists
are empty. Brand review does not fail `pass`; it is a separate flag. Exit code
0 when the checks ran (whether or not they pass), 2 when the cut is missing.
"""
from __future__ import annotations

import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

TARGET_LUFS, LUFS_TOLERANCE, MAX_DBTP = -16.0, 1.0, -1.0
MAX_LINE, MAX_LINES = 42, 2  # captions.py's limits
SR = 48000


def load_module(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(f"{name}.py"))
    mod = sys.modules[name] = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def srt_time(t: str) -> float:
    h, m, s = t.replace(",", ".").split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def parse_srt(text: str) -> list[dict]:
    cues = []
    for block in re.split(r"\n\s*\n", text.strip()):
        rows = block.strip().splitlines()
        stamp = next((i for i, r in enumerate(rows) if "-->" in r), None)
        if stamp is None:
            continue
        a, b = (x.strip() for x in rows[stamp].split("-->"))
        cues.append({"start": srt_time(a), "end": srt_time(b), "lines": rows[stamp + 1:]})
    return cues


def caption_issues(cues: list[dict], duration: float) -> list[dict]:
    out = []
    for i, c in enumerate(cues, 1):
        text = " ".join(c["lines"]).strip()
        if not text:
            out.append({"cue": i, "issue": "empty"})
        if len(c["lines"]) > MAX_LINES:
            out.append({"cue": i, "issue": f"{len(c['lines'])} lines (max {MAX_LINES})"})
        for line in c["lines"]:
            if len(line) > MAX_LINE:
                out.append({"cue": i, "issue": f"line of {len(line)} characters (max {MAX_LINE})", "text": line})
        if c["end"] <= c["start"]:
            out.append({"cue": i, "issue": "ends before it starts"})
        if i < len(cues) and c["end"] > cues[i]["start"] + 1e-3:
            out.append({"cue": i, "issue": f"overlaps cue {i + 1} by {c['end'] - cues[i]['start']:.2f}s"})
        if c["end"] > duration + 0.05:
            out.append({"cue": i, "issue": f"ends {c['end'] - duration:.2f}s after the video"})
    return out


def voice_overlaps(timeline: list[dict], durations: dict) -> list[dict]:
    spans = sorted((r["start"] + r.get("vo_off", 0.0), r["start"] + r.get("vo_off", 0.0) + durations.get(r["vo"], 0.0), r["vo"])
                   for r in timeline if r.get("vo"))
    return [{"line": b[2], "after": a[2], "bySec": round(a[1] - b[0], 2)}
            for a, b in zip(spans, spans[1:]) if a[1] > b[0] + 1e-3]


def scene_renders(work: Path, timeline: list[dict] | None) -> list[dict]:
    """Every `render` event in the cut's scenes (or every recorded scene)."""
    rec = work / "rec"
    if timeline is not None:
        scenes = list(dict.fromkeys(r["scene"] for r in timeline if r.get("scene")))
    else:
        scenes = sorted(p.name for p in rec.iterdir() if p.is_dir()) if rec.is_dir() else []
    out = []
    for scene in scenes:
        f = rec / scene / "events.json"
        if not f.exists():
            continue
        for e in json.loads(f.read_text()):
            if e.get("type") == "render" and isinstance(e.get("data"), dict):
                d = e["data"]
                out.append({"scene": scene, "t": round(float(e.get("t", 0.0)), 2), "kind": str(d.get("kind", "")),
                            "brandAssets": "official" if d.get("brandAssets") == "official" else "none"})
    return out


def measure(mp4: Path) -> tuple[float, float, float]:
    audio = load_module("audio")
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(mp4)],
                               capture_output=True, text=True, check=True).stdout)
    dec = subprocess.run(["ffmpeg", "-v", "error", "-i", str(mp4), "-map", "0:a", "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"],
                         capture_output=True, check=True).stdout
    x = np.frombuffer(dec, dtype="<f4").reshape(-1, 2).astype(np.float64)
    return dur, audio.lufs(x), audio.true_peak_db(x)


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__.split("\n\n")[0])
        return 2
    M = json.loads(Path(argv[0]).read_text())
    work = Path(argv[1]).resolve()
    name = M.get("output")
    if not load_module("audio").bare_mp4_name(name):
        print("qa: video.json output must be a file name ending in .mp4 (no folders)")
        return 2
    mp4 = work / "out" / name
    srt = mp4.with_suffix(".srt")
    if not mp4.exists():
        print(f"qa: no cut at {mp4}; run build first")
        return 2
    dur, loud, tp = measure(mp4)
    cues = parse_srt(srt.read_text(encoding="utf-8")) if srt.exists() else []
    captions = caption_issues(cues, dur) if srt.exists() else [{"cue": 0, "issue": "no .srt beside the MP4"}]
    tl_f, d_f = work / "build/timeline.json", work / "audio/vo/durations.json"
    timeline = json.loads(tl_f.read_text()) if tl_f.exists() else None
    renders = scene_renders(work, timeline)
    brand_review = [r for r in renders if r["brandAssets"] == "official"]
    if timeline is not None and d_f.exists():
        overlaps = voice_overlaps(timeline, json.loads(d_f.read_text()))
    else:  # an unchecked overlap is not a pass
        overlaps = [{"line": "", "after": "", "bySec": None,
                     "issue": "missing build/timeline.json or audio/vo/durations.json; voice overlaps were not checked"}]
    # A silent master measures -inf: null plus an issue, never -Infinity,
    # which json.dumps would write and no JSON parser reads.
    facts = load_module("audio").loudness_facts(loud, tp)
    in_spec = (facts["lufs"] is not None and facts["truePeakDb"] is not None
               and abs(facts["lufs"] - TARGET_LUFS) <= LUFS_TOLERANCE and facts["truePeakDb"] <= MAX_DBTP)
    report = {"mp4": str(mp4), "srt": str(srt), "durationSec": round(dur, 3), "lufs": facts["lufs"],
              "truePeakDb": facts["truePeakDb"], "loudnessIssues": facts["issues"], "cues": len(cues),
              "captionIssues": captions, "overlaps": overlaps,
              "renders": renders, "brandReview": brand_review, "needsHumanReview": bool(brand_review),
              "pass": bool(in_spec and not captions and not overlaps)}
    (work / "build").mkdir(exist_ok=True)
    (work / "build/qa.json").write_text(json.dumps(report, indent=1, allow_nan=False))
    print(f"qa: {dur:.2f}s, {report['lufs']} LUFS, true peak {report['truePeakDb']} dBTP, {len(cues)} cues, "
          f"{len(captions)} caption issue(s), {len(overlaps)} voice overlap(s) -> {'pass' if report['pass'] else 'FAIL'}")
    for r in brand_review:
        print(f"qa: NEEDS HUMAN REVIEW: scene {r['scene']} shows the {r['kind']} render with official brand assets at {r['t']}s")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
