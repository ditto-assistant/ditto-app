"""Voiceover -> SRT captions, timed to the cut (see ../SKILL.md).

usage: python -I captions.py <video.json> <work-dir> [out.srt]

Each voice line starts where build.py placed it (build/timeline.json). It is
split into cues of at most two lines of 42 characters, cutting at sentences,
then clauses, then words. Cue boundaries are first placed by character share
of the line, then snapped to the nearest real pause in that line's audio, so
cues change when the voice does. A manifest `captions` entry replaces the
spoken text where reading differs from speaking ("slash ditto" -> "/ditto").
"""
import json
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

MAX_LINE, MAX_LINES, MIN_CUE_S = 42, 2, 1.0
XF = 0.6  # build.py's logo cross-fade


def split_cues(text: str) -> list[str]:
    """Readable chunks: whole sentences when they fit, else clauses, else words."""
    limit = MAX_LINE * MAX_LINES
    out: list[str] = []
    for sentence in re.split(r"(?<=[.!?])\s+", text.strip()):
        if len(sentence) <= limit:
            out.append(sentence)
            continue
        cur = ""
        for part in re.split(r"(?<=[,;:—])\s+", sentence):
            if len(cur) + len(part) + 1 <= limit:
                cur = f"{cur} {part}".strip()
                continue
            if cur:
                out.append(cur)
            cur = ""
            for word in part.split():
                # A token longer than a whole cue (a URL, say) is cut into pieces.
                pieces = [word[i : i + limit] for i in range(0, len(word), limit)]
                for piece in pieces:
                    if cur and len(cur) + len(piece) + 1 > limit:
                        out.append(cur)
                        cur = piece
                    else:
                        cur = f"{cur} {piece}".strip()
        if cur:
            out.append(cur)
    return out


def wrap(cue: str) -> str:
    """Two balanced lines when one is too long."""
    if len(cue) <= MAX_LINE:
        return cue
    words, best = cue.split(), None
    if len(words) < 2:  # one long token: break it mid-token
        return f"{cue[:MAX_LINE]}\n{cue[MAX_LINE:]}"
    for i in range(1, len(words)):
        a, b = " ".join(words[:i]), " ".join(words[i:])
        score = max(len(a), len(b))
        if best is None or score < best[0]:
            best = (score, a, b)
    return f"{best[1]}\n{best[2]}"


def pauses(wav: Path) -> tuple[list[float], float, float, float]:
    """Centers of silent gaps (>= 120 ms) plus speech onset/offset and length."""
    v, sr = sf.read(wav)
    if v.ndim > 1:
        v = v.mean(axis=1)
    hop = int(0.01 * sr)
    rms = np.sqrt(np.convolve(v**2, np.ones(hop) / hop, mode="same"))[::hop]
    voiced = rms > max(rms.max() * 0.04, 1e-4)
    idx = np.flatnonzero(voiced)
    onset, offset = (idx[0] * 0.01, idx[-1] * 0.01) if len(idx) else (0.0, len(v) / sr)
    gaps, start = [], None
    for i, on in enumerate(voiced):
        if not on and start is None:
            start = i
        elif on and start is not None:
            if (i - start) * 0.01 >= 0.12 and start * 0.01 > onset:
                gaps.append((start + i) / 2 * 0.01)
            start = None
    return gaps, onset, offset, len(v) / sr


def ts(t: float) -> str:
    ms = max(0, int(round(t * 1000)))
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"


def build_srt(manifest: dict, work: Path) -> str:
    timeline = json.loads((work / "build/timeline.json").read_text())
    placed = [(s["start"] + s["vo_off"], s["vo"]) for s in timeline if s.get("vo")]
    if manifest.get("outroVo"):
        main_end = timeline[-1]["start"] + timeline[-1]["dur"]
        placed.append((main_end - XF + manifest.get("outroVoOffset", 1.6), manifest["outroVo"]))
    text_for = {**manifest["vo"], **manifest.get("captions", {})}
    cues: list[tuple[float, float, str]] = []
    for at, key in placed:
        gaps, onset, offset, _ = pauses(work / f"audio/vo/{key}.wav")
        chunks = [c for c in split_cues(text_for[key]) if c]
        total = sum(len(c) for c in chunks)
        t, acc = onset, 0
        bounds = []
        for c in chunks[:-1]:
            acc += len(c)
            guess = onset + (offset - onset) * acc / total
            near = [g for g in gaps if abs(g - guess) <= 0.6 and g > t + MIN_CUE_S]
            b = min(near, key=lambda g: abs(g - guess)) if near else guess
            bounds.append(b)
            t = b
        edges = [onset, *bounds, offset + 0.25]
        for i, c in enumerate(chunks):
            cues.append((at + edges[i], at + edges[i + 1], wrap(c)))
    # never overlap the next cue; keep a short floor so nothing flashes
    fixed = []
    for i, (a, b, c) in enumerate(cues):
        nxt = cues[i + 1][0] if i + 1 < len(cues) else b
        b = min(max(b, a + MIN_CUE_S), nxt - 0.04) if i + 1 < len(cues) else max(b, a + MIN_CUE_S)
        fixed.append((a, b, c))
    return "\n".join(f"{i}\n{ts(a)} --> {ts(b)}\n{c}\n" for i, (a, b, c) in enumerate(fixed, 1))


if __name__ == "__main__":
    m = json.loads(Path(sys.argv[1]).read_text())
    w = Path(sys.argv[2]).resolve()
    out = Path(sys.argv[3]) if len(sys.argv) > 3 else w / "out" / (Path(m["output"]).stem + ".srt")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(build_srt(m, w), encoding="utf-8")
    print(f"captions -> {out}")
