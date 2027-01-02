"""Check a finished cut against the delivery spec (see ../README.md).

usage: python -I qa.py <video.json> <work-dir> [--flag-registry <snapshot.json>]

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

- flagAudit: every feature flag the cut shows that is not GA, and whether a
  beta lower-third in the cut or a recorded manifest override covers it
  (flag_audit below). It has its own `pass`; it gates public delivery, not
  this report's `pass`.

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


confine = load_module("confine")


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
    rec = confine.file(work / "rec", work)
    if timeline is not None:
        scenes = list(dict.fromkeys(r["scene"] for r in timeline if r.get("scene")))
    else:
        scenes = sorted(p.name for p in rec.iterdir() if p.is_dir()) if rec.is_dir() else []
    out = []
    for scene in scenes:
        f = confine.file(rec / scene / "events.json", work)
        if not f.exists():
            continue
        for e in json.loads(f.read_text()):
            if e.get("type") == "render" and isinstance(e.get("data"), dict):
                d = e["data"]
                out.append({"scene": scene, "t": round(float(e.get("t", 0.0)), 2), "kind": str(d.get("kind", "")),
                            "brandAssets": "official" if d.get("brandAssets") == "official" else "none"})
    return out


def manifest_flags(M: dict) -> dict:
    """video.json `flags`: an array of keys, or {used, registry?, overrides?}."""
    raw = M.get("flags")
    block = {"used": raw} if isinstance(raw, list) else raw if isinstance(raw, dict) else None
    used = [k for k in (block or {}).get("used") or [] if isinstance(k, str)]
    overrides = {}
    for o in (block or {}).get("overrides") or []:
        if isinstance(o, dict) and isinstance(o.get("key"), str) and isinstance(o.get("reason"), str) and o["reason"].strip():
            overrides[o["key"]] = {"reason": o["reason"].strip(), **({"by": o["by"]} if isinstance(o.get("by"), str) else {})}
    return {"declared": block is not None, "used": list(dict.fromkeys(used)), "overrides": overrides}


def scene_flag_captures(M: dict, work: Path) -> dict:
    """Each recorded scene's `flags` event (record-lib captureSimFlags), or None."""
    out = {}
    for sc in M.get("scenes") or []:
        f = confine.file(work / "rec" / sc.get("name", "") / "events.json", work)
        cap = None
        if f.exists():
            try:
                ev = json.loads(f.read_text())
                cap = next((e.get("data") for e in ev if isinstance(e, dict) and e.get("type") == "flags"), None)
            except ValueError:
                cap = None
        out[sc.get("name")] = cap if isinstance(cap, dict) and cap.get("api") else None
    return out


def flag_on(cap: dict | None, key: str) -> bool:
    """A flag's state in one scene. Without a capture it counts as on, the
    simulator default, so an unrecorded state is never read as hidden."""
    if not cap:
        return True
    for field in ("flags", "effective"):
        m = cap.get(field)
        if isinstance(m, dict) and isinstance(m.get(key), bool):
            return m[key]
    return cap.get("defaultOn") is not False


def registry_ga(entry: dict) -> bool:
    if isinstance(entry.get("ga"), bool):
        return entry["ga"]
    pct = entry.get("rolloutPct")
    return entry.get("known") is not False and entry.get("enabled") is True and isinstance(pct, (int, float)) and pct >= 100


def flag_audit(M: dict, work: Path, registry: dict | None, timeline: list[dict] | None) -> dict:
    """Which non-GA flags the cut shows, and what covers each one.

    Flags checked: the manifest's `flags.used`, the keys the registry snapshot
    reports, and any flag a scene turned on by hand. A flag is shown when it is
    on in at least one recorded scene (or no state was captured). A shown flag
    passes when the registry says it is GA, when a beta lower-third burned into
    the built cut (build/timeline.json) covers it on a scene where it is on (a
    lowerThird without `flags` covers every flag), or when `flags.overrides`
    records a reason. A flag the registry does not know is not GA."""
    mf = manifest_flags(M)
    caps = scene_flag_captures(M, work)
    entries = {}
    if isinstance(registry, dict):
        for e in registry.get("flags") or []:
            if isinstance(e, dict) and isinstance(e.get("key"), str):
                entries[e["key"]] = e
    by_hand = {k for c in caps.values() if c for k, v in (c.get("flags") or {}).items() if v is True}
    keys = list(dict.fromkeys([*mf["used"], *entries, *sorted(by_hand)]))
    lts = {r["scene"]: r["lowerThird"] for r in (timeline or []) if isinstance(r, dict) and isinstance(r.get("lowerThird"), dict)}
    issues, rows = [], []
    if isinstance(registry, dict) and isinstance(registry.get("error"), str):
        issues.append(f"flag registry unavailable: {registry['error']}")
    elif keys and registry is None:
        issues.append("no flag registry snapshot; the flags' rollout was not checked")
    for key in keys:
        on_in = [name for name, cap in caps.items() if flag_on(cap, key)]
        entry = entries.get(key)
        row = {"key": key, "shownIn": on_in, "inRegistry": entry is not None}
        if entry is not None:
            row.update({"enabled": entry.get("enabled"), "rolloutPct": entry.get("rolloutPct"), "ga": registry_ga(entry)})
        if not on_in:
            row["status"] = "hidden"
        elif entry is not None and registry_ga(entry):
            row["status"] = "ga"
        elif any(n in lts and (lts[n].get("flags") is None or key in lts[n]["flags"]) for n in on_in):
            row["status"] = "lower-third"
            row["lowerThirdIn"] = [n for n in on_in if n in lts and (lts[n].get("flags") is None or key in lts[n]["flags"])]
        elif key in mf["overrides"]:
            row["status"] = "override"
            row["override"] = mf["overrides"][key]
        else:
            row["status"] = "uncovered"
            why = "is not in the flag registry" if entry is None else "is not GA"
            issues.append(f"{key} {why} and is shown in {', '.join(on_in)} without a beta lower-third or a recorded override")
        rows.append(row)
    return {
        "pass": not issues,
        "declared": mf["declared"],
        "registry": {k: registry.get(k) for k in ("source", "fetchedAt", "error") if registry.get(k) is not None}
        if isinstance(registry, dict) else None,
        "captured": [n for n, c in caps.items() if c],
        "flags": rows,
        "issues": issues,
    }


def measure(mp4: Path) -> tuple[float, float, float]:
    audio = load_module("audio")
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(mp4)],
                               capture_output=True, text=True, check=True).stdout)
    dec = subprocess.run(["ffmpeg", "-v", "error", "-i", str(mp4), "-map", "0:a", "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"],
                         capture_output=True, check=True).stdout
    x = np.frombuffer(dec, dtype="<f4").reshape(-1, 2).astype(np.float64)
    return dur, audio.lufs(x), audio.true_peak_db(x)


def main(argv: list[str]) -> int:
    registry_file = None
    if "--flag-registry" in argv:
        i = argv.index("--flag-registry")
        if i + 1 >= len(argv):
            print(__doc__.split("\n\n")[0])
            return 2
        registry_file = Path(argv[i + 1])
        argv = argv[:i] + argv[i + 2:]
    if len(argv) != 2:
        print(__doc__.split("\n\n")[0])
        return 2
    M = json.loads(Path(argv[0]).read_text())
    work = Path(argv[1]).resolve()
    name = M.get("output")
    if not load_module("audio").bare_mp4_name(name):
        print("qa: video.json output must be a file name ending in .mp4 (no folders)")
        return 2
    mp4 = confine.file(work / "out" / name, work)
    srt = confine.file(mp4.with_suffix(".srt"), work)
    if not mp4.exists():
        print(f"qa: no cut at {mp4}; run build first")
        return 2
    registry = None
    if registry_file is not None:
        try:
            registry = json.loads(registry_file.read_text())
        except (OSError, ValueError):
            registry = None
    dur, loud, tp = measure(mp4)
    cues = parse_srt(srt.read_text(encoding="utf-8")) if srt.exists() else []
    captions = caption_issues(cues, dur) if srt.exists() else [{"cue": 0, "issue": "no .srt beside the MP4"}]
    tl_f, d_f = (confine.file(work / f, work) for f in ("build/timeline.json", "audio/vo/durations.json"))
    timeline = json.loads(tl_f.read_text()) if tl_f.exists() else None
    renders = scene_renders(work, timeline)
    brand_review = [r for r in renders if r["brandAssets"] == "official"]
    if tl_f.exists() and d_f.exists():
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
              "flagAudit": flag_audit(M, work, registry, timeline),
              "pass": bool(in_spec and not captions and not overlaps)}
    report_f = confine.file(work / "build/qa.json", work)
    report_f.parent.mkdir(exist_ok=True)
    report_f.write_text(json.dumps(report, indent=1, allow_nan=False))
    print(f"qa: {dur:.2f}s, {report['lufs']} LUFS, true peak {report['truePeakDb']} dBTP, {len(cues)} cues, "
          f"{len(captions)} caption issue(s), {len(overlaps)} voice overlap(s) -> {'pass' if report['pass'] else 'FAIL'}; "
          f"flag audit {'pass' if report['flagAudit']['pass'] else 'FAIL'}")
    for r in brand_review:
        print(f"qa: NEEDS HUMAN REVIEW: scene {r['scene']} shows the {r['kind']} render with official brand assets at {r['t']}s")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
