"""Voiceover lines -> WAV files, with ElevenLabs, Ditto or Kokoro (see ../README.md).

usage: python -I tts.py <video.json> <work-dir> [--key-file PATH] [--no-cache | --cache-only]

Reads `vo` (key -> text) and the voice settings from the manifest, and writes
<work-dir>/audio/vo/<key>.wav plus durations.json. ElevenLabs lines also get
<key>.align.json (per-character start/end times) for captions.py.

  "tts": {"provider": "elevenlabs", "voiceId": "...", "model": "eleven_multilingual_v2",
          "stability": 0.5, "similarity": 0.75, "style": 0, "speed": 1.0,
          "fallback": "kokoro", "kokoroSpeed": 1.0,
          "lines": {"s7_discord": {"speed": 1.1, "kokoroSpeed": 1.1}}}

- No `tts` block: Kokoro with the manifest's `voice`/`voiceSpeed` (the original
  behavior). `"provider": "auto"` uses ElevenLabs when a key is available, else
  Kokoro.
- The ElevenLabs key comes from $ELEVENLABS_API_KEY or `--key-file` (read once).
  It is sent only in the `xi-api-key` header. It never appears in output,
  errors, URLs, cache keys or files.
- `"provider": "ditto"` synthesizes through the Ditto API
  (POST $DITTO_API_BASE/api/v5/media/tts), which holds the ElevenLabs key
  server side and bills the signed-in user. The user token comes from
  $DITTO_TOKEN or `--key-file` and is sent only as `Authorization: Bearer`,
  with the same hygiene as the ElevenLabs key. Its takes are cached like
  ElevenLabs takes, under keys that include the provider.
- ElevenLabs audio is cached in <work-dir>/audio/tts-cache by a hash of
  (text, voice, model, settings, format), so reruns don't bill again.
- --cache-only never calls a provider and never writes the cache: every
  ElevenLabs line must already be cached (no key needed), or it stops with
  exit code 2 and writes nothing.
- Without a key, cached ElevenLabs takes are reused when every line has one.
  Otherwise, or if ElevenLabs fails, the run falls back to Kokoro only when
  the manifest says `"fallback": "kokoro"` and no line has a cached
  ElevenLabs take (a fallback never replaces them). Otherwise it stops with
  exit code 2.
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Callable

import numpy as np
import soundfile as sf

API = "https://api.elevenlabs.io"
DITTO_API = "https://api.heyditto.ai"
DITTO_TTS_PATH = "/api/v5/media/tts"
CLOUD = {"elevenlabs": "ElevenLabs", "ditto": "Ditto"}  # providers whose takes are cached
DITTO_SETTINGS = {"stability": "stability", "similarity": "similarityBoost", "style": "style",
                  "speed": "speed", "speakerBoost": "useSpeakerBoost"}
DEFAULT_VOICE = "WQP7cQUF5aAS6Axh5yaa"  # Elara - Crisp Pro Narrator (ElevenLabs Infinity voice)
DEFAULT_MODEL = "eleven_multilingual_v2"
DEFAULT_FORMAT = "mp3_44100_128"  # every tier; 44.1 kHz PCM/WAV needs Pro
SETTINGS = {"stability": "stability", "similarity": "similarity_boost", "style": "style",
            "speed": "speed", "speakerBoost": "use_speaker_boost"}
RETRY = {429, 500, 502, 503, 504}
CACHE_VERSION = 1

# (url, headers, body bytes, timeout) -> (status, response bytes). Tests swap it.
HttpPost = Callable[[str, dict, bytes, float], "tuple[int, bytes]"]


class TTSError(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow a redirect: urllib would carry the credential headers
    (Authorization, xi-api-key) to whatever host the response names, past the
    destination check_ditto_base approved. The 3xx comes back as an error."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401
        return None


NO_REDIRECT_OPENER = urllib.request.build_opener(NoRedirect)


def urllib_post(url: str, headers: dict, body: bytes, timeout: float) -> tuple[int, bytes]:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with NO_REDIRECT_OPENER.open(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


class Redactor:
    """Every message leaving this module passes through here."""

    def __init__(self, secret: str | None):
        self.secret = secret

    def __call__(self, msg: str) -> str:
        return msg.replace(self.secret, "[redacted]") if self.secret else msg


def load_key(key_file: str | None, provider: str = "elevenlabs") -> tuple[str | None, str]:
    """(key, where it came from). The key itself is never printed."""
    if key_file:
        try:
            key = Path(key_file).read_text().strip()
        except OSError as e:
            raise TTSError(f"cannot read --key-file ({e.strerror})") from None
        return (key or None), "--key-file"
    var = "DITTO_TOKEN" if provider == "ditto" else "ELEVENLABS_API_KEY"
    key = os.environ.get(var, "").strip()
    return (key or None), f"${var}"


def cloud_of(cfg: dict | None) -> str:
    """The provider whose cached takes a tts block refers to."""
    return "ditto" if (cfg or {}).get("provider") == "ditto" else "elevenlabs"


def post_with_retry(url: str, headers: dict, payload: bytes, *, http_post: HttpPost, redact: "Redactor",
                    fail: Callable[[int, bytes], str], backoff: float) -> bytes:
    """POST, retrying rate limits, 5xx and network errors up to 3 tries."""
    for attempt in range(3):
        try:
            status, raw = http_post(url, headers, payload, 120.0)
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            status, raw = 0, str(getattr(e, "reason", e)).encode()
        if status == 200:
            return raw
        if (status not in RETRY and status != 0) or attempt == 2:
            raise TTSError(redact(fail(status, raw)))
        time.sleep(backoff * (attempt + 1))
    raise AssertionError("unreachable")


# ------------------------------------------------------------------ ElevenLabs


def el_request(text: str, cfg: dict) -> tuple[str, dict, str]:
    """(voice id, JSON body, output format) for one line. No secrets here."""
    voice = cfg.get("voiceId") or DEFAULT_VOICE
    body: dict = {"text": text, "model_id": cfg.get("model") or DEFAULT_MODEL}
    vs = {api: cfg[k] for k, api in SETTINGS.items() if k in cfg}
    if vs:
        body["voice_settings"] = vs
    for k, api in (("seed", "seed"), ("languageCode", "language_code"), ("textNormalization", "apply_text_normalization")):
        if k in cfg:
            body[api] = cfg[k]
    return voice, body, cfg.get("outputFormat") or DEFAULT_FORMAT


def cache_key(voice: str, body: dict, fmt: str, provider: str = "elevenlabs") -> str:
    """Content hash of everything that shapes the audio. Never the API key."""
    blob = json.dumps({"v": CACHE_VERSION, "provider": provider, "voice": voice, "body": body, "format": fmt},
                      sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(blob.encode()).hexdigest()[:32]


def decode(audio: bytes, fmt: str) -> tuple[np.ndarray, int]:
    """Audio bytes -> (mono samples, rate). Any failure is a TTSError, so the
    manifest's fallback rule applies to bad audio too."""
    try:
        codec, rate = fmt.split("_")[0], int(fmt.split("_")[1])
        if codec == "pcm":
            v, sr = np.frombuffer(audio, dtype="<i2").astype(np.float32) / 32768, rate
        else:
            try:
                v, sr = sf.read(io.BytesIO(audio))
            except Exception:  # an mp3 on an old libsndfile: decode with ffmpeg
                with tempfile.TemporaryDirectory() as d:
                    src, wav = Path(d) / f"in.{codec}", Path(d) / "out.wav"
                    src.write_bytes(audio)
                    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), str(wav)], check=True, capture_output=True)
                    v, sr = sf.read(wav)
        if not len(v):
            raise ValueError("empty audio")
    except Exception as e:
        raise TTSError(f"could not decode {fmt} audio ({type(e).__name__})") from None
    return (v.mean(axis=1) if v.ndim > 1 else v), sr


def write_atomic(path: Path, data: bytes) -> None:
    tmp = path.with_name(path.name + ".part")
    tmp.write_bytes(data)
    tmp.replace(path)


def el_synth(text: str, cfg: dict, key: str, cache: Path, *, http_post: HttpPost, redact: Redactor,
             base: str = API, use_cache: bool = True, backoff: float = 2.0) -> tuple[np.ndarray, int, dict | None, bool]:
    """(samples, rate, alignment, from_cache) for one line."""
    voice, body, fmt = el_request(text, cfg)
    h = cache_key(voice, body, fmt)
    audio_f, align_f = cache / f"{h}.{fmt.split('_')[0]}", cache / f"{h}.align.json"
    if use_cache:
        hit = cached_take(text, cfg, cache)
        if hit:
            return *hit, True  # a damaged entry reads as a miss: request the line again

    url = f"{base.rstrip('/')}/v1/text-to-speech/{voice}/with-timestamps?output_format={fmt}"
    headers = {"xi-api-key": key, "Content-Type": "application/json", "Accept": "application/json"}
    raw = post_with_retry(url, headers, json.dumps(body).encode(), http_post=http_post, redact=redact,
                          fail=lambda status, raw: f"ElevenLabs {describe(status, raw)}", backoff=backoff)
    try:
        res = json.loads(raw)
        audio = base64.b64decode(res["audio_base64"])
    except (ValueError, KeyError, TypeError):
        raise TTSError("ElevenLabs returned an unexpected response (no audio_base64)") from None
    al = res.get("alignment") or res.get("normalized_alignment")
    align = None
    if al and al.get("characters"):
        align = {"text": text, "characters": al["characters"],
                 "start": al["character_start_times_seconds"], "end": al["character_end_times_seconds"]}
    v, sr = decode(audio, fmt)  # validate before anything reaches the cache
    cache.mkdir(parents=True, exist_ok=True)
    if align:
        write_atomic(align_f, json.dumps(align, ensure_ascii=False).encode())
    elif align_f.exists():
        align_f.unlink()
    write_atomic(audio_f, audio)  # last: its presence marks a complete entry
    return v, sr, align, False


def cached_take(text: str, cfg: dict, cache: Path) -> tuple[np.ndarray, int, dict | None] | None:
    """The cached ElevenLabs (or Ditto) take for this line and settings, or None. Reads only."""
    if cloud_of(cfg) == "ditto":
        return ditto_cached_take(text, cfg, cache)
    voice, body, fmt = el_request(text, cfg)
    h = cache_key(voice, body, fmt)
    audio_f, align_f = cache / f"{h}.{fmt.split('_')[0]}", cache / f"{h}.align.json"
    if not audio_f.exists():
        return None
    try:
        align = json.loads(align_f.read_text()) if align_f.exists() else None
        return *decode(audio_f.read_bytes(), fmt), align
    except (TTSError, ValueError, OSError):
        return None


def describe(status: int, raw: bytes) -> str:
    """One line for a failed call: what happened, the server's reason, what to do."""
    what, todo = {401: ("rejected the API key", "check the key and that it allows text-to-speech"),
                  402: ("refused: out of credits, or the plan lacks this feature", "check the subscription"),
                  404: ("does not know this voice or model", "add the voice to My Voices from the Voice Library"),
                  422: ("rejected the request", "check the tts settings in the manifest"),
                  429: ("is rate limiting after 3 tries", "wait and rerun; finished lines are cached")}.get(
        status, ("request failed" if status == 0 else f"returned HTTP {status}", ""))
    try:
        d = json.loads(raw).get("detail")
        detail = (d.get("message") or d.get("status") or "") if isinstance(d, dict) else json.dumps(d)[:300]
    except (ValueError, AttributeError):
        detail = raw[:200].decode("utf-8", "replace")
    code = f"{status}: {detail}" if status and detail else (str(status) if status else detail)
    return f"{what} ({code})" + (f"; {todo}" if todo else "")


# ------------------------------------------------------------------ Ditto


def ditto_request(text: str, cfg: dict) -> dict:
    """The JSON body for POST /api/v5/media/tts. No secrets here."""
    body: dict = {"text": text, "voiceId": cfg.get("voiceId") or DEFAULT_VOICE}
    if cfg.get("model"):
        body["modelId"] = cfg["model"]
    settings = {api: cfg[k] for k, api in DITTO_SETTINGS.items() if k in cfg}
    if settings:
        body["settings"] = settings
    return body


def ditto_files(text: str, cfg: dict, cache: Path) -> tuple[Path, Path, Path]:
    """(audio, metadata, alignment) cache files for one Ditto take."""
    body = ditto_request(text, cfg)
    h = cache_key(body["voiceId"], body, "ditto", provider="ditto")
    return cache / f"{h}.ditto", cache / f"{h}.ditto.json", cache / f"{h}.align.json"


def ditto_format(meta: dict) -> str:
    """The response's format and rate as decode() spells them, e.g. mp3_44100."""
    fmt, rate = str(meta.get("format") or ""), meta.get("sampleRate")
    if not fmt:
        raise TTSError("Ditto returned no audio format")
    return fmt if "_" in fmt or not rate else f"{fmt}_{int(rate)}"


def ditto_cached_take(text: str, cfg: dict, cache: Path) -> tuple[np.ndarray, int, dict | None] | None:
    audio_f, meta_f, align_f = ditto_files(text, cfg, cache)
    if not audio_f.exists():
        return None
    try:
        fmt = ditto_format(json.loads(meta_f.read_text()))
        align = json.loads(align_f.read_text()) if align_f.exists() else None
        return *decode(audio_f.read_bytes(), fmt), align
    except (TTSError, ValueError, OSError):
        return None


def describe_ditto(status: int, raw: bytes) -> str:
    """One line for a failed Ditto call. Only the machine fields of the error
    body (code, ref) are shown, never its message."""
    what, todo = {401: ("rejected the token", "sign in to Ditto again"),
                  402: ("refused: out of credits", "add credits to the Ditto account"),
                  403: ("refused: Video Studio is not enabled for this account", ""),
                  404: ("does not know this voice or model", "check voiceId and model in the manifest"),
                  422: ("rejected the request", "check the tts settings in the manifest"),
                  429: ("is rate limiting after 3 tries", "wait and rerun; finished lines are cached")}.get(
        status, ("request failed" if status == 0 else f"returned HTTP {status}", ""))
    try:
        d = json.loads(raw)
        fields = [f"{k} {d[k]}" for k in ("code", "ref") if isinstance(d, dict) and isinstance(d.get(k), (str, int))]
    except ValueError:
        fields = []
    code = ", ".join(([str(status)] if status else []) + fields)
    return f"Ditto TTS {what}" + (f" ({code})" if code else "") + (f"; {todo}" if todo else "")


LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def check_ditto_base(base: str) -> None:
    """The bearer token only goes to https, or to plain http on this machine."""
    u = urllib.parse.urlsplit(base)
    if u.scheme == "https" and u.hostname:
        return
    if u.scheme == "http" and (u.hostname or "").lower() in LOOPBACK_HOSTS:
        return
    raise TTSError("DITTO_API_BASE must be an https URL (plain http only on 127.0.0.1 or localhost)")


def ditto_synth(text: str, cfg: dict, key: str, cache: Path, *, http_post: HttpPost, redact: Redactor,
                base: str = DITTO_API, use_cache: bool = True, backoff: float = 2.0) -> tuple[np.ndarray, int, dict | None, bool]:
    """(samples, rate, alignment, from_cache) for one line, through the Ditto API."""
    audio_f, meta_f, align_f = ditto_files(text, cfg, cache)
    if use_cache:
        hit = ditto_cached_take(text, cfg, cache)
        if hit:
            return *hit, True
    check_ditto_base(base)
    url = f"{base.rstrip('/')}{DITTO_TTS_PATH}"
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json", "Accept": "application/json"}
    raw = post_with_retry(url, headers, json.dumps(ditto_request(text, cfg)).encode(), http_post=http_post,
                          redact=redact, fail=describe_ditto, backoff=backoff)
    try:
        res = json.loads(raw)
        audio = base64.b64decode(res["audioBase64"])
        meta = {"format": res["format"], "sampleRate": res.get("sampleRate")}
        fmt = ditto_format(meta)
    except (ValueError, KeyError, TypeError):
        raise TTSError("Ditto returned an unexpected response (no audioBase64 or format)") from None
    al = res.get("alignment")
    align = None
    if isinstance(al, dict) and al.get("characters"):
        align = {"text": text, "characters": al["characters"],
                 "start": al["characterStartTimesSeconds"], "end": al["characterEndTimesSeconds"]}
    v, sr = decode(audio, fmt)  # validate before anything reaches the cache
    cache.mkdir(parents=True, exist_ok=True)
    if align:
        write_atomic(align_f, json.dumps(align, ensure_ascii=False).encode())
    elif align_f.exists():
        align_f.unlink()
    write_atomic(meta_f, json.dumps(meta).encode())
    write_atomic(audio_f, audio)  # last: its presence marks a complete entry
    return v, sr, align, False


# ------------------------------------------------------------------ Kokoro


def kokoro_engine():
    from kokoro_onnx import Kokoro

    cache = Path.home() / ".cache/ditto-demo-video"
    k = Kokoro(str(cache / "kokoro-v1.0.onnx"), str(cache / "voices-v1.0.bin"))
    return lambda text, voice, speed: k.create(text, voice=voice, speed=speed, lang="en-us")


# ------------------------------------------------------------------ main


def line_cfg(cfg: dict, key: str) -> dict:
    """The tts block with `lines.<key>` overrides merged in, e.g. a faster
    speed for one line so its scene doesn't grow."""
    over = (cfg.get("lines") or {}).get(key) or {}
    return {**{k: v for k, v in cfg.items() if k != "lines"}, **over}


def main(argv: list[str] | None = None, *, log: Callable[[str], None] = print, http_post: HttpPost = urllib_post,
         kokoro: Callable | None = None, backoff: float = 2.0) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    key_file, use_cache = None, True
    if "--key-file" in argv:
        i = argv.index("--key-file")
        key_file = argv[i + 1] if i + 1 < len(argv) else None
        del argv[i : i + 2]
        if not key_file:
            log("tts: --key-file needs a path")
            return 2
    if "--no-cache" in argv:
        argv.remove("--no-cache")
        use_cache = False
    cache_only = "--cache-only" in argv
    if cache_only:
        argv.remove("--cache-only")
        if not use_cache:
            log("tts: --cache-only and --no-cache contradict each other")
            return 2
    if len(argv) != 2:
        log(__doc__.split("\n\n")[1])
        return 2
    M = json.loads(Path(argv[0]).read_text())
    work = Path(argv[1])
    out = work / "audio/vo"
    out.mkdir(parents=True, exist_ok=True)

    cfg = M.get("tts")
    provider = (cfg or {}).get("provider", "elevenlabs" if cfg else "kokoro")
    kvoice = (cfg or {}).get("kokoroVoice") or M.get("voice", "af_heart")
    kspeed = (cfg or {}).get("kokoroSpeed") or M.get("voiceSpeed", 1.0)

    if provider not in ("elevenlabs", "ditto", "kokoro", "auto"):
        log(f"tts: unknown provider {provider!r} (elevenlabs, ditto, kokoro or auto)")
        return 2
    # A cut never mixes voices, so the provider is chosen once for every line.
    # A line-level provider would synthesize with the wrong credential and
    # split the cache across providers.
    per_line = sorted(k for k, o in ((cfg or {}).get("lines") or {}).items() if isinstance(o, dict) and "provider" in o)
    if per_line:
        log(f"tts: lines.{per_line[0]} sets \"provider\"; set the provider once in the tts block (a cut never mixes voices)")
        return 2
    if cache_only and provider == "auto":
        provider = "elevenlabs"  # auto caches ElevenLabs takes only
    if cache_only and provider == "kokoro":
        log("tts: --cache-only covers ElevenLabs and Ditto takes; Kokoro lines are synthesized locally and never cached")
        return 2
    name = CLOUD.get("ditto" if provider == "ditto" else "elevenlabs")
    key, redact = None, Redactor(None)
    if provider in ("elevenlabs", "ditto", "auto") and not cache_only:
        try:
            key, src = load_key(key_file, provider)
        except TTSError as e:
            log(f"tts: {e}")
            return 2
        redact = Redactor(key)
        if key:
            log(f"tts: {'Ditto token' if provider == 'ditto' else 'ElevenLabs key'} from {src}")
        if provider == "auto" and key:
            provider = "elevenlabs"
    cache = work / "audio/tts-cache"
    # Read the cache up front only where it decides something: --cache-only and
    # keyless runs. A keyed run reads each line's cache entry as it goes.
    scan = use_cache and (cache_only or not key) and provider in ("elevenlabs", "ditto", "auto")
    cached = {k: cached_take(text, line_cfg(cfg, k), cache) for k, text in M["vo"].items()} if scan else {}
    have = [k for k, v in cached.items() if v]
    falls_back = (cfg or {}).get("fallback") == "kokoro" or provider == "auto"
    if provider == "auto":  # no key: Kokoro, unless ElevenLabs takes are cached (reuse or protect them)
        provider = "elevenlabs" if have else "kokoro"

    def fail_or_fallback(reason: str) -> bool:
        if (cfg or {}).get("fallback") == "kokoro":
            log(f"tts: {reason}. Falling back to Kokoro ({kvoice}) for every line.")
            return True
        log(f"tts: {reason}. Stopping: add \"fallback\": \"kokoro\" to the manifest's tts block to allow Kokoro.")
        return False

    lines: dict[str, tuple[np.ndarray, int, dict | None, str]] = {}

    def keep_cached_takes(reason: str) -> bool:
        """Refuse a Kokoro fallback that would replace cached ElevenLabs takes
        (including ones this run just made)."""
        have = [k for k, text in M["vo"].items() if use_cache and cached_take(text, line_cfg(cfg, k), cache)]
        if have and falls_back:
            missing = [k for k in M["vo"] if k not in have]
            log(f"tts: {reason}. Not falling back to Kokoro: {len(have)} of {len(M['vo'])} lines have cached "
                f"{name} takes, and a cut never mixes voices. Uncached: {', '.join(missing)}. "
                "Set the key to fill them in, or delete audio/tts-cache to start over with Kokoro.")
            return True
        return False

    if provider in CLOUD and (cache_only or not key) and len(have) == len(M["vo"]):
        lines = {k: (*cached[k][:2], cached[k][2], "cached") for k in M["vo"]}
        log(f"tts: every line has a cached {name} take" + ("" if cache_only else "; no key needed"))
    elif provider in CLOUD and cache_only:
        missing = [k for k in M["vo"] if k not in have]
        log(f"tts: --cache-only: no cached {name} take for {', '.join(missing)} (with these settings). Nothing written.")
        return 2
    elif provider in CLOUD:
        if not key:
            reason = ("Ditto TTS needs a token: set DITTO_TOKEN (and DITTO_API_BASE) or pass --key-file" if provider == "ditto"
                      else "ElevenLabs needs an API key: set ELEVENLABS_API_KEY or pass --key-file (see the demo-video skill)")
            if keep_cached_takes(reason) or not fail_or_fallback(reason):
                return 2
            provider = "kokoro"
        else:
            synth, base = ((ditto_synth, os.environ.get("DITTO_API_BASE") or DITTO_API) if provider == "ditto"
                           else (el_synth, os.environ.get("ELEVENLABS_BASE_URL", API)))
            try:
                for k, text in M["vo"].items():
                    v, sr, align, hit = synth(text, line_cfg(cfg, k), key, work / "audio/tts-cache", http_post=http_post,
                                              redact=redact, base=base, use_cache=use_cache, backoff=backoff)
                    lines[k] = (v, sr, align, "cached" if hit else provider)
            except TTSError as e:
                if keep_cached_takes(redact(str(e))) or not fail_or_fallback(redact(str(e))):
                    return 2
                provider, lines = "kokoro", {}  # never mix two voices in one cut
    if provider == "kokoro":
        speak = (kokoro or kokoro_engine)()
        for k, text in M["vo"].items():
            lc = line_cfg(cfg or {}, k)
            v, sr = speak(text, lc.get("kokoroVoice") or kvoice, lc.get("kokoroSpeed") or kspeed)
            lines[k] = (np.asarray(v), sr, None, "kokoro")

    durs, sources = {}, {}
    for k, (v, sr, align, how) in lines.items():
        sf.write(out / f"{k}.wav", v, sr)
        af = out / f"{k}.align.json"
        if align:
            af.write_text(json.dumps(align, ensure_ascii=False))
        elif af.exists():
            af.unlink()  # stale alignment from another voice would mistime captions
        durs[k] = round(len(v) / sr, 2)
        sources[k] = how
        log(redact(f"{k:<14} {durs[k]:>5.2f}s  {how:<10} {M['vo'][k]}"))
    (out / "durations.json").write_text(json.dumps(durs, indent=2))
    (out / "sources.json").write_text(json.dumps(sources, indent=2))  # per line: cached, elevenlabs, ditto or kokoro
    return 0


if __name__ == "__main__":
    sys.exit(main())
