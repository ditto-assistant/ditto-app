"""Shared fixtures: load the scripts as modules and fake a small work dir."""
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

SCRIPTS = Path(__file__).resolve().parent.parent


def load(name: str):
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    mod = sys.modules[name] = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def speech(sr: int, words: list[float], gap: float = 0.25, f: float = 220.0) -> np.ndarray:
    """Tone bursts standing in for words, with silent gaps between them."""
    out = [np.zeros(int(0.1 * sr))]
    for w in words:
        tt = np.arange(int(w * sr)) / sr
        out += [0.5 * np.sin(2 * np.pi * f * tt), np.zeros(int(gap * sr))]
    return np.concatenate(out)


MANIFEST = {
    "slug": "test-video",
    "output": "Test.mp4",
    "bpm": 96,
    "musicGain": 1.4,
    "vo": {"s1": "Hello there. This is a test line.", "s2": "Second scene speaks.", "s3_outro": "Just ask."},
    "outroVo": "s3_outro",
    "outroVoOffset": 1.6,
    "scenes": [{"name": "s1", "vo": "s1", "voOffset": 0.3}, {"name": "s2", "vo": "s2"}],
}

EVENTS = {
    "s1": [{"t": 0.1, "type": "url", "data": "app"}, {"t": 0.8, "type": "click"},
           *({"t": 1.0 + 0.06 * i, "type": "key", "data": c} for i, c in enumerate("typing")),
           {"t": 1.6, "type": "paste"}, {"t": 2.0, "type": "send"}, {"t": 2.6, "type": "success"}],
    "s2": [{"t": 0.1, "type": "url", "data": "app"}, {"t": 0.5, "type": "pause"}, {"t": 1.2, "type": "card"},
           {"t": 1.5, "type": "answer"}, {"t": 2.2, "type": "pause"}, {"t": 2.5, "type": "message"}],
}


def make_work(root: Path, sr: int = 24000) -> tuple[dict, Path, list[dict]]:
    """A work dir with voice WAVs, rec events and build/timeline.json."""
    work = root / "work"
    (work / "audio/vo").mkdir(parents=True)
    durs = {}
    for key, words in {"s1": [0.4, 0.3, 0.5], "s2": [0.5, 0.4], "s3_outro": [0.3, 0.3]}.items():
        v = speech(sr, words)
        sf.write(work / f"audio/vo/{key}.wav", v, sr)
        durs[key] = round(len(v) / sr, 2)
    (work / "audio/vo/durations.json").write_text(json.dumps(durs))
    timeline = [{"scene": "s1", "start": 3.4, "dur": 4.0, "vo": "s1", "vo_off": 0.3},
                {"scene": "s2", "start": 7.4, "dur": 3.5, "vo": "s2", "vo_off": 0.5}]
    for name, evs in EVENTS.items():
        (work / "rec" / name).mkdir(parents=True)
        (work / "rec" / name / "events.json").write_text(json.dumps(evs))
    for r in timeline:  # recordings exactly as long as their built scenes (no voice padding)
        (work / "rec" / r["scene"] / "frames.json").write_text(json.dumps({"t0": 100.0, "end": 100.0 + r["dur"], "frames": []}))
    (work / "build").mkdir()
    (work / "build/timeline.json").write_text(json.dumps(timeline))
    rows = [{**r, "events": EVENTS[r["scene"]]} for r in timeline]
    return dict(MANIFEST), work, rows
