"""Voiceover lines -> WAV files with Kokoro (local, open weights, Apache-2.0).

usage: python -I tts.py <video.json> <work-dir>
Reads `vo` (key -> text) and `voice` from the manifest; writes
<work-dir>/audio/vo/<key>.wav and durations.json. Model files are cached in
~/.cache/ditto-demo-video (see SKILL.md for the download).
"""
import json
import sys
from pathlib import Path

import soundfile as sf
from kokoro_onnx import Kokoro

manifest = json.loads(Path(sys.argv[1]).read_text())
work = Path(sys.argv[2])
cache = Path.home() / ".cache/ditto-demo-video"
k = Kokoro(str(cache / "kokoro-v1.0.onnx"), str(cache / "voices-v1.0.bin"))
voice = manifest.get("voice", "af_heart")
speed = manifest.get("voiceSpeed", 1.0)
out = work / "audio/vo"
out.mkdir(parents=True, exist_ok=True)
durs = {}
for key, text in manifest["vo"].items():
    samples, sr = k.create(text, voice=voice, speed=speed, lang="en-us")
    sf.write(out / f"{key}.wav", samples, sr)
    durs[key] = round(len(samples) / sr, 2)
    print(f"{key:<14} {durs[key]:>5.2f}s  {text}")
(out / "durations.json").write_text(json.dumps(durs, indent=2))
