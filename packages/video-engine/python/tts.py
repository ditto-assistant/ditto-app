"""Voiceover lines -> WAV files, through a registry of voice providers (see ../README.md).

usage: python -I tts.py <video.json> <work-dir> [--key-file PATH] [--no-cache | --cache-only]
       python -I tts.py voices [--provider ID] [--language CODE] [--key-file PATH]

Reads `vo` (key -> text) and the voice settings from the manifest, and writes
<work-dir>/audio/vo/<key>.wav plus durations.json and sources.json. Lines from
a provider with alignment also get <key>.align.json (per-character start/end
times) for captions.py.

  "tts": {"provider": "elevenlabs", "voiceId": "...", "model": "eleven_multilingual_v2",
          "stability": 0.5, "similarity": 0.75, "style": 0, "speed": 1.0,
          "fallback": "kokoro", "kokoroSpeed": 1.0,
          "lines": {"s7_discord": {"speed": 1.1, "kokoroSpeed": 1.1}}}

Providers (REGISTRY; `voices` lists each one's voices as one JSON line):

  id          where  credential                 cached  alignment
  elevenlabs  byok   $ELEVENLABS_API_KEY        yes     yes
  ditto       proxy  $DITTO_TOKEN (Ditto API)   yes     yes
  google      byok   $GOOGLE_TTS_ACCESS_TOKEN   yes     no
  kokoro      local  none                       no      no

- Swapping providers is a manifest change only: `provider`, plus a `voiceId`
  (and `model`) the new provider knows.
- No `tts` block: Kokoro with the manifest's `voice`/`voiceSpeed` (the original
  behavior). `"provider": "auto"` uses ElevenLabs when a key is available, else
  Kokoro.
- The credential comes from the provider's env var or `--key-file` (read
  once). It is sent only in a request header. It never appears in output,
  errors, URLs, cache keys or files.
- `"provider": "ditto"` synthesizes through the Ditto API
  (POST $DITTO_API_BASE/api/v5/media/tts), which holds the ElevenLabs key
  server side and bills the signed-in user. Every request names a `modelId`
  the endpoint prices (DITTO_MODELS); others stop before any call.
- `"provider": "google"` is Google Cloud Text-to-Speech (POST
  texttospeech.googleapis.com/v1/text:synthesize, LINEAR16) with an OAuth
  access token, e.g. `gcloud auth print-access-token`.
  $GOOGLE_CLOUD_QUOTA_PROJECT, when set, is sent as x-goog-user-project.
- Cloud takes are cached in <work-dir>/audio/tts-cache by a hash of
  (provider, text, voice, model, settings, format), so reruns don't bill again.
- --cache-only never calls a provider and never writes the cache: every
  line must already be cached (no key needed), or it stops with exit code 2
  and writes nothing.
- A cut never mixes voices. The provider is chosen once for every line
  (a line-level `provider` is refused), and a fallback replaces every line
  or the run fails. Without a key, cached takes are reused when every line
  has one. Otherwise, or if the provider fails, the run falls back only when
  the manifest names a local `"fallback"` ("kokoro") and no line has a cached
  take (a fallback never replaces them). Otherwise it stops with exit code 2.
"""
from __future__ import annotations

import base64
import hashlib
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Callable

import numpy as np
import soundfile as sf


def _load_confine():
    """confine.py beside this file: `python -I` leaves the folder off sys.path."""
    spec = importlib.util.spec_from_file_location("confine", Path(__file__).with_name("confine.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


confine = _load_confine()

API = "https://api.elevenlabs.io"
DITTO_API = "https://api.heyditto.ai"
DITTO_TTS_PATH = "/api/v5/media/tts"
# The models POST /api/v5/media/tts prices and accepts (backend
# billing.MediaTTSModels). The first is the backend's own default.
DITTO_MODELS = ("eleven_multilingual_v2", "eleven_v4", "eleven_v4_turbo", "eleven_v3",
                "eleven_v3_conversational", "eleven_flash_v2_5")
GOOGLE_API = "https://texttospeech.googleapis.com"
GOOGLE_DEFAULT_VOICE = "en-US-Chirp3-HD-Charon"
# <locale>-<model>-<voice>, e.g. en-US-Chirp3-HD-Charon or cmn-CN-Wavenet-A
GOOGLE_VOICE = re.compile(r"^[a-z]{2,3}-[A-Za-z0-9]{2,4}-[A-Za-z0-9-]+$")
GOOGLE_SETTINGS = {"speed": "speakingRate", "pitch": "pitch", "volumeGainDb": "volumeGainDb",
                   "sampleRate": "sampleRateHertz"}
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
# (url, headers, timeout) -> (status, response bytes), for listing voices.
HttpGet = Callable[[str, dict, float], "tuple[int, bytes]"]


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


def urllib_get(url: str, headers: dict, timeout: float) -> tuple[int, bytes]:
    req = urllib.request.Request(url, headers=headers, method="GET")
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
    var = REGISTRY[provider if provider in REGISTRY else "elevenlabs"].key_env or "ELEVENLABS_API_KEY"
    key = os.environ.get(var, "").strip()
    return (key or None), f"${var}"


def cloud_of(cfg: dict | None) -> str:
    """The provider whose cached takes a tts block refers to."""
    p = (cfg or {}).get("provider")
    return p if p in REGISTRY and REGISTRY[p].capabilities.cached else "elevenlabs"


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
    tmp = confine.file(path.with_name(path.name + ".part"), path.parent)
    tmp.write_bytes(data)
    tmp.replace(path)


def el_synth(text: str, cfg: dict, key: str, cache: Path, *, http_post: HttpPost, redact: Redactor,
             base: str = API, use_cache: bool = True, backoff: float = 2.0) -> tuple[np.ndarray, int, dict | None, bool]:
    """(samples, rate, alignment, from_cache) for one line."""
    voice, body, fmt = el_request(text, cfg)
    h = cache_key(voice, body, fmt)
    audio_f, align_f = (confine.file(cache / f"{h}.{ext}", cache) for ext in (fmt.split("_")[0], "align.json"))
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
    """The cached cloud take (ElevenLabs, Ditto or Google) for this line and settings, or None. Reads only."""
    if cloud_of(cfg) != "elevenlabs":
        return REGISTRY[cloud_of(cfg)].cached(text, cfg, cache)
    voice, body, fmt = el_request(text, cfg)
    h = cache_key(voice, body, fmt)
    audio_f, align_f = (confine.file(cache / f"{h}.{ext}", cache) for ext in (fmt.split("_")[0], "align.json"))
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
    """The manifest's request for one line, the input to its cache key. No
    secrets here. A manifest without `model` keeps its original key: the
    backend's default model is DITTO_MODELS[0], which ditto_wire_body names."""
    body: dict = {"text": text, "voiceId": cfg.get("voiceId") or DEFAULT_VOICE}
    if cfg.get("model"):
        body["modelId"] = cfg["model"]
    settings = {api: cfg[k] for k, api in DITTO_SETTINGS.items() if k in cfg}
    if settings:
        body["settings"] = settings
    return body


def ditto_model(cfg: dict) -> str:
    """The model a Ditto line is billed for: one the endpoint accepts."""
    model = cfg.get("model") or DITTO_MODELS[0]
    if model not in DITTO_MODELS:
        raise TTSError(f"Ditto TTS does not offer model {model!r} for narration; set \"model\" to one of: "
                       f"{', '.join(DITTO_MODELS)}")
    return model


def ditto_wire_body(text: str, cfg: dict) -> dict:
    """The JSON body sent to POST /api/v5/media/tts: always with a modelId."""
    return {**ditto_request(text, cfg), "modelId": ditto_model(cfg)}


def ditto_files(text: str, cfg: dict, cache: Path) -> tuple[Path, Path, Path]:
    """(audio, metadata, alignment) cache files for one Ditto take."""
    body = ditto_request(text, cfg)
    h = cache_key(body["voiceId"], body, "ditto", provider="ditto")
    audio_f, meta_f, align_f = (confine.file(cache / f"{h}.{ext}", cache) for ext in ("ditto", "ditto.json", "align.json"))
    return audio_f, meta_f, align_f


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
        d, fields = None, []
    if isinstance(d, dict) and d.get("code") == "tts_model_unsupported":
        what, todo = "does not offer this model for narration", f"set \"model\" to one of: {', '.join(DITTO_MODELS)}"
    code = ", ".join(([str(status)] if status else []) + fields)
    return f"Ditto TTS {what}" + (f" ({code})" if code else "") + (f"; {todo}" if todo else "")


LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def check_base(base: str, var: str) -> None:
    """A bearer token only goes to https, or to plain http on this machine."""
    u = urllib.parse.urlsplit(base)
    if u.scheme == "https" and u.hostname:
        return
    if u.scheme == "http" and (u.hostname or "").lower() in LOOPBACK_HOSTS:
        return
    raise TTSError(f"{var} must be an https URL (plain http only on 127.0.0.1 or localhost)")


def check_ditto_base(base: str) -> None:
    check_base(base, "DITTO_API_BASE")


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
    raw = post_with_retry(url, headers, json.dumps(ditto_wire_body(text, cfg)).encode(), http_post=http_post,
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


# ------------------------------------------------------------------ Google Cloud TTS
#
# https://cloud.google.com/text-to-speech/docs/reference/rest/v1/text/synthesize
# LINEAR16 comes back as base64 WAV (header included), so it decodes like any
# other WAV and is cached as is. v1 returns no timings: captions pause-snap.


def google_request(text: str, cfg: dict) -> tuple[str, dict]:
    """(voice name, JSON body) for one line. No secrets here."""
    voice = cfg.get("voiceId") or GOOGLE_DEFAULT_VOICE
    sel: dict = {"languageCode": cfg.get("languageCode") or "-".join(str(voice).split("-")[:2]), "name": voice}
    if cfg.get("model"):
        sel["modelName"] = cfg["model"]
    audio = {"audioEncoding": "LINEAR16", **{api: cfg[k] for k, api in GOOGLE_SETTINGS.items() if k in cfg}}
    return voice, {"input": {"ssml" if cfg.get("ssml") else "text": text}, "voice": sel, "audioConfig": audio}


def google_validate(cfg: dict) -> None:
    voice = cfg.get("voiceId") or GOOGLE_DEFAULT_VOICE
    if not isinstance(voice, str) or not GOOGLE_VOICE.match(voice):
        raise TTSError(f"voiceId {voice!r} is not a Google Cloud voice name (e.g. {GOOGLE_DEFAULT_VOICE}); "
                       "list them with: video-engine voices --provider google")


def google_file(text: str, cfg: dict, cache: Path) -> Path:
    voice, body = google_request(text, cfg)
    return confine.file(cache / f"{cache_key(voice, body, 'LINEAR16', provider='google')}.google.wav", cache)


def google_cached_take(text: str, cfg: dict, cache: Path) -> tuple[np.ndarray, int, dict | None] | None:
    f = google_file(text, cfg, cache)
    if not f.exists():
        return None
    try:
        return *decode(f.read_bytes(), "wav_24000"), None
    except (TTSError, OSError):
        return None


def describe_google(status: int, raw: bytes) -> str:
    """One line for a failed Google call: only the error's machine `status`."""
    what, todo = {400: ("rejected the request", "check voiceId, languageCode and the tts settings in the manifest"),
                  401: ("rejected the access token", "refresh it, e.g. gcloud auth print-access-token"),
                  403: ("refused: Text-to-Speech is not enabled or not allowed for this project",
                        "enable the API, or set GOOGLE_CLOUD_QUOTA_PROJECT"),
                  404: ("does not know this voice", "list voices with: video-engine voices --provider google"),
                  429: ("is rate limiting after 3 tries", "wait and rerun; finished lines are cached")}.get(
        status, ("request failed" if status == 0 else f"returned HTTP {status}", ""))
    try:
        err = json.loads(raw).get("error")
        st = err.get("status") if isinstance(err, dict) else None
    except (ValueError, AttributeError):
        st = None
    code = ", ".join(([str(status)] if status else []) + ([st] if isinstance(st, str) else []))
    return f"Google TTS {what}" + (f" ({code})" if code else "") + (f"; {todo}" if todo else "")


def google_headers(key: str) -> dict:
    h = {"Authorization": f"Bearer {key}", "Content-Type": "application/json", "Accept": "application/json"}
    project = os.environ.get("GOOGLE_CLOUD_QUOTA_PROJECT", "").strip()
    if project:
        h["x-goog-user-project"] = project
    return h


def google_synth(text: str, cfg: dict, key: str, cache: Path, *, http_post: HttpPost, redact: Redactor,
                 base: str = GOOGLE_API, use_cache: bool = True, backoff: float = 2.0) -> tuple[np.ndarray, int, dict | None, bool]:
    """(samples, rate, alignment (always None), from_cache) for one line."""
    f = google_file(text, cfg, cache)
    if use_cache:
        hit = google_cached_take(text, cfg, cache)
        if hit:
            return *hit, True
    check_base(base, "GOOGLE_TTS_BASE_URL")
    _, body = google_request(text, cfg)
    raw = post_with_retry(f"{base.rstrip('/')}/v1/text:synthesize", google_headers(key), json.dumps(body).encode(),
                          http_post=http_post, redact=redact, fail=describe_google, backoff=backoff)
    try:
        audio = base64.b64decode(json.loads(raw)["audioContent"])
    except (ValueError, KeyError, TypeError):
        raise TTSError("Google TTS returned an unexpected response (no audioContent)") from None
    v, sr = decode(audio, "wav_24000")  # validate before anything reaches the cache
    cache.mkdir(parents=True, exist_ok=True)
    write_atomic(f, audio)
    return v, sr, None, False


# ------------------------------------------------------------------ Kokoro


# VIDEO_ENGINE_KOKORO_DIR points at model files baked into an image (the Ditto
# Code runner keeps them outside any user's home directory).
KOKORO_DIR = Path(os.environ.get("VIDEO_ENGINE_KOKORO_DIR") or Path.home() / ".cache/ditto-demo-video")
# Kokoro v1.0 voices, listed when the voices file is not downloaded yet.
KOKORO_VOICES = ("af_heart", "af_alloy", "af_aoede", "af_bella", "af_jessica", "af_kore", "af_nicole", "af_nova",
                 "af_river", "af_sarah", "af_sky", "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam",
                 "am_michael", "am_onyx", "am_puck", "bf_alice", "bf_emma", "bf_isabella", "bf_lily", "bm_daniel",
                 "bm_fable", "bm_george", "bm_lewis")
KOKORO_LANG = {"a": "en-us", "b": "en-gb", "e": "es", "f": "fr", "h": "hi", "i": "it", "j": "ja", "p": "pt-br", "z": "zh"}


def kokoro_engine():
    from kokoro_onnx import Kokoro

    k = Kokoro(str(KOKORO_DIR / "kokoro-v1.0.onnx"), str(KOKORO_DIR / "voices-v1.0.bin"))
    return lambda text, voice, speed: k.create(text, voice=voice, speed=speed, lang="en-us")


def kokoro_voice_ids() -> list[str]:
    try:
        with np.load(KOKORO_DIR / "voices-v1.0.bin") as z:  # an npz of voice styles
            return sorted(z.files)
    except Exception:  # not downloaded (or unreadable): the built-in list
        return list(KOKORO_VOICES)


# ------------------------------------------------------------------ registry


@dataclass(frozen=True)
class Capabilities:
    alignment: bool  # per-character timings for captions
    ssml: bool
    cloning: bool
    languages: tuple[str, ...]  # BCP-47 codes, or ("*",) for many (see the provider's own list)
    cached: bool  # takes are billed and cached in audio/tts-cache


@dataclass(frozen=True)
class Take:
    audio: np.ndarray
    rate: int
    alignment: dict | None
    from_cache: bool = False


class VoiceProvider:
    """One voice backend. `where`: local (this machine), proxy (the Ditto API
    holds the key and bills credits) or byok (the user's own key)."""

    id: str
    label: str
    where: str
    capabilities: Capabilities
    key_env: str | None = None  # the credential's env var; None needs none
    key_label: str = ""
    missing_key: str = ""
    base_env: str | None = None
    default_base: str = ""
    models: tuple[str, ...] = ()
    note: str = ""

    def base(self) -> str:
        return (os.environ.get(self.base_env, "") if self.base_env else "") or self.default_base

    def validate(self, cfg: dict) -> None:
        """Raise TTSError for a line config this provider can never synthesize."""

    def cached(self, text: str, cfg: dict, cache: Path) -> tuple[np.ndarray, int, dict | None] | None:
        return None

    def synthesize(self, text: str, cfg: dict, *, key: str | None, cache: Path, http_post: HttpPost,
                   redact: Redactor, use_cache: bool = True, backoff: float = 2.0, speak: Callable | None = None) -> Take:
        raise NotImplementedError

    def list_voices(self, key: str | None, *, http_get: HttpGet, redact: Redactor, language: str | None = None) -> list[dict]:
        raise NotImplementedError

    def describe(self) -> dict:
        d = {"id": self.id, "name": self.label, "where": self.where, "capabilities": asdict(self.capabilities),
             "credential": self.key_env}
        if self.models:
            d["models"] = list(self.models)
        if self.note:
            d["note"] = self.note
        return d

    def need_key(self, key: str | None) -> str:
        if not key:
            raise TTSError(self.missing_key)
        return key


class CloudProvider(VoiceProvider):
    synth: Callable

    def synthesize(self, text, cfg, *, key, cache, http_post, redact, use_cache=True, backoff=2.0, speak=None) -> Take:
        v, sr, align, hit = type(self).synth(text, cfg, self.need_key(key), cache, http_post=http_post, redact=redact,
                                             base=self.base(), use_cache=use_cache, backoff=backoff)
        return Take(v, sr, align, hit)


def get_json(url: str, headers: dict, *, http_get: HttpGet, redact: Redactor, fail: Callable[[int, bytes], str]) -> dict:
    try:
        status, raw = http_get(url, headers, 30.0)
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        status, raw = 0, str(getattr(e, "reason", e)).encode()
    if status != 200:
        raise TTSError(redact(fail(status, raw)))
    try:
        return json.loads(raw)
    except ValueError:
        raise TTSError("the voice list was not JSON") from None


class ElevenLabsProvider(CloudProvider):
    id, label, where = "elevenlabs", "ElevenLabs", "byok"
    capabilities = Capabilities(alignment=True, ssml=False, cloning=True, languages=("*",), cached=True)
    key_env, key_label = "ELEVENLABS_API_KEY", "ElevenLabs key"
    missing_key = "ElevenLabs needs an API key: set ELEVENLABS_API_KEY or pass --key-file (see the demo-video skill)"
    base_env, default_base = "ELEVENLABS_BASE_URL", API
    note = "Use Library voices: ElevenLabs retires Default voices on 2026-12-31."
    synth = staticmethod(el_synth)

    def cached(self, text, cfg, cache):
        return cached_take(text, {**cfg, "provider": "elevenlabs"}, cache)

    def list_voices(self, key, *, http_get, redact, language=None):
        res = get_json(f"{self.base().rstrip('/')}/v1/voices", {"xi-api-key": self.need_key(key), "Accept": "application/json"},
                       http_get=http_get, redact=redact, fail=lambda s, r: f"ElevenLabs {describe(s, r)}")
        out = []
        for v in res.get("voices") or []:
            if isinstance(v, dict) and isinstance(v.get("voice_id"), str):
                labels = {k: x for k, x in (v.get("labels") or {}).items() if isinstance(x, str)}
                out.append({"id": v["voice_id"], "name": v.get("name") or v["voice_id"],
                            "category": v.get("category"), "labels": labels})
        return out


class DittoProvider(CloudProvider):
    id, label, where = "ditto", "Ditto", "proxy"
    capabilities = Capabilities(alignment=True, ssml=False, cloning=False, languages=("*",), cached=True)
    key_env, key_label = "DITTO_TOKEN", "Ditto token"
    missing_key = "Ditto TTS needs a token: set DITTO_TOKEN (and DITTO_API_BASE) or pass --key-file"
    base_env, default_base = "DITTO_API_BASE", DITTO_API
    models = DITTO_MODELS
    note = "ElevenLabs through the Ditto API on the user's credits: any ElevenLabs Library voice id, priced models only."
    synth = staticmethod(ditto_synth)

    def validate(self, cfg):
        ditto_model(cfg)

    def cached(self, text, cfg, cache):
        return ditto_cached_take(text, cfg, cache)

    def list_voices(self, key, *, http_get, redact, language=None):
        # The proxy has no voice catalog of its own: the default narrator.
        return [{"id": DEFAULT_VOICE, "name": "Elara - Crisp Pro Narrator", "category": "library", "labels": {},
                 "default": True}]


class GoogleProvider(CloudProvider):
    id, label, where = "google", "Google Cloud TTS", "byok"
    capabilities = Capabilities(alignment=False, ssml=True, cloning=False, languages=("*",), cached=True)
    key_env, key_label = "GOOGLE_TTS_ACCESS_TOKEN", "Google access token"
    missing_key = ("Google Cloud TTS needs an OAuth access token: set GOOGLE_TTS_ACCESS_TOKEN "
                   "(e.g. from gcloud auth print-access-token) or pass --key-file")
    base_env, default_base = "GOOGLE_TTS_BASE_URL", GOOGLE_API
    note = "voiceId is a Google voice name such as en-US-Chirp3-HD-Charon; speed maps to speakingRate."
    synth = staticmethod(google_synth)

    def validate(self, cfg):
        google_validate(cfg)

    def cached(self, text, cfg, cache):
        return google_cached_take(text, cfg, cache)

    def list_voices(self, key, *, http_get, redact, language=None):
        base = self.base()
        check_base(base, "GOOGLE_TTS_BASE_URL")
        q = f"?{urllib.parse.urlencode({'languageCode': language})}" if language else ""
        h = google_headers(self.need_key(key))
        h.pop("Content-Type")
        res = get_json(f"{base.rstrip('/')}/v1/voices{q}", h, http_get=http_get, redact=redact, fail=describe_google)
        out = []
        for v in res.get("voices") or []:
            if isinstance(v, dict) and isinstance(v.get("name"), str):
                out.append({"id": v["name"], "name": v["name"], "languages": list(v.get("languageCodes") or []),
                            "gender": v.get("ssmlGender"), "sampleRate": v.get("naturalSampleRateHertz")})
        return out


class KokoroProvider(VoiceProvider):
    id, label, where = "kokoro", "Kokoro", "local"
    capabilities = Capabilities(alignment=False, ssml=False, cloning=False, languages=("en-us",), cached=False)
    note = "Runs on this machine (kokoro-onnx); voices are kokoroVoice ids, speed is kokoroSpeed."

    def synthesize(self, text, cfg, *, key=None, cache=None, http_post=None, redact=None, use_cache=True, backoff=2.0,
                   speak=None) -> Take:
        speak = speak or kokoro_engine()
        v, sr = speak(text, cfg.get("kokoroVoice") or "af_heart", cfg.get("kokoroSpeed") or 1.0)
        return Take(np.asarray(v), sr, None)

    def list_voices(self, key, *, http_get, redact, language=None):
        out = []
        for vid in kokoro_voice_ids():
            lang = KOKORO_LANG.get(vid[:1])
            if language and (not lang or not lang.startswith(language.lower())):
                continue
            out.append({"id": vid, "name": vid.split("_", 1)[-1].title(), "languages": [lang] if lang else [],
                        "gender": {"f": "FEMALE", "m": "MALE"}.get(vid[1:2])})
        return out


REGISTRY: dict[str, VoiceProvider] = {p.id: p for p in (ElevenLabsProvider(), DittoProvider(), GoogleProvider(),
                                                         KokoroProvider())}


# ------------------------------------------------------------------ main


def line_cfg(cfg: dict, key: str) -> dict:
    """The tts block with `lines.<key>` overrides merged in, e.g. a faster
    speed for one line so its scene doesn't grow."""
    over = (cfg.get("lines") or {}).get(key) or {}
    return {**{k: v for k, v in cfg.items() if k != "lines"}, **over}


def stderr(msg: str) -> None:
    print(msg, file=sys.stderr)


def voices_main(argv: list[str], *, out: Callable[[str], None] = print, log: Callable[[str], None] = stderr,
                http_get: HttpGet = urllib_get) -> int:
    """`tts.py voices`: one JSON line {providers: [{id, name, where,
    capabilities, credential, models?, note?, available, voices, error?}]}."""
    opts: dict[str, str] = {}
    rest = list(argv)
    while rest:
        a = rest.pop(0)
        if a not in ("--provider", "--language", "--key-file") or not rest or rest[0].startswith("--"):
            log("tts voices: usage: tts.py voices [--provider ID] [--language CODE] [--key-file PATH]")
            return 2
        opts[a] = rest.pop(0)
    only = opts.get("--provider")
    if only and only not in REGISTRY:
        log(f"tts voices: unknown provider {only!r} ({', '.join(REGISTRY)})")
        return 2
    if "--key-file" in opts and not only:
        log("tts voices: --key-file needs --provider (each provider has its own credential)")
        return 2
    rows = []
    for p in [REGISTRY[only]] if only else REGISTRY.values():
        row, redact = p.describe(), Redactor(None)
        try:
            key = load_key(opts.get("--key-file"), p.id)[0] if p.key_env else None
            redact = Redactor(key)
            row.update(available=True, voices=p.list_voices(key, http_get=http_get, redact=redact,
                                                             language=opts.get("--language")))
        except TTSError as e:
            row.update(available=False, voices=[], error=redact(str(e)))
        rows.append(row)
    out(json.dumps({"providers": rows}, ensure_ascii=False))
    if only and rows[0].get("error"):
        log(f"tts voices: {rows[0]['error']}")
        return 2
    return 0


def main(argv: list[str] | None = None, *, log: Callable[[str], None] = print, http_post: HttpPost = urllib_post,
         kokoro: Callable | None = None, backoff: float = 2.0, http_get: HttpGet = urllib_get) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv[:1] == ["voices"]:
        # stdout carries only the JSON line; diagnostics go to stderr
        return voices_main(argv[1:], log=stderr if log is print else log, http_get=http_get)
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
    out = confine.file(work / "audio/vo", work)
    out.mkdir(parents=True, exist_ok=True)

    cfg = M.get("tts")
    provider = (cfg or {}).get("provider", "elevenlabs" if cfg else "kokoro")
    kvoice = (cfg or {}).get("kokoroVoice") or M.get("voice", "af_heart")
    kspeed = (cfg or {}).get("kokoroSpeed") or M.get("voiceSpeed", 1.0)

    if provider != "auto" and provider not in REGISTRY:
        log(f"tts: unknown provider {provider!r} ({', '.join(REGISTRY)} or auto)")
        return 2
    # A cut never mixes voices, so the provider is chosen once for every line.
    # A line-level provider would synthesize with the wrong credential and
    # split the cache across providers.
    per_line = sorted(k for k, o in ((cfg or {}).get("lines") or {}).items() if isinstance(o, dict) and "provider" in o)
    if per_line:
        log(f"tts: lines.{per_line[0]} sets \"provider\"; set the provider once in the tts block (a cut never mixes voices)")
        return 2
    # A fallback replaces every line, so it must always be able to: only a
    # local provider (no key, no network) qualifies.
    fb_id = (cfg or {}).get("fallback")
    if fb_id is not None and (fb_id not in REGISTRY or REGISTRY[fb_id].where != "local"):
        local = ", ".join(p.id for p in REGISTRY.values() if p.where == "local")
        log(f"tts: \"fallback\": {fb_id!r} is not a local provider ({local}); a fallback must be able to voice every line")
        return 2
    fallback = REGISTRY[fb_id] if fb_id else None
    local = fallback or REGISTRY["kokoro"]  # what auto (and a fallback) switches every line to
    if cache_only and provider == "auto":
        provider = "elevenlabs"  # auto caches ElevenLabs takes only
    chosen = REGISTRY["elevenlabs" if provider == "auto" else provider]
    if cache_only and not chosen.capabilities.cached:
        clouds = ", ".join(p.label for p in REGISTRY.values() if p.capabilities.cached)
        log(f"tts: --cache-only covers cached cloud takes ({clouds}); {chosen.label} lines are synthesized locally and never cached")
        return 2
    try:  # a manifest the provider can never voice stops before any call or bill
        for k in M["vo"]:
            chosen.validate(line_cfg(cfg or {}, k))
    except TTSError as e:
        log(f"tts: {e}")
        return 2
    name = chosen.label
    key, redact = None, Redactor(None)
    if chosen.key_env and not cache_only:
        try:
            key, src = load_key(key_file, chosen.id)
        except TTSError as e:
            log(f"tts: {e}")
            return 2
        redact = Redactor(key)
        if key:
            log(f"tts: {chosen.key_label} from {src}")
        if provider == "auto" and key:
            provider = "elevenlabs"
    cache = confine.file(work / "audio/tts-cache", work)

    def is_cloud(p: str) -> bool:
        return p in REGISTRY and REGISTRY[p].capabilities.cached

    # Read the cache up front only where it decides something: --cache-only and
    # keyless runs. A keyed run reads each line's cache entry as it goes.
    scan = use_cache and (cache_only or not key) and (provider == "auto" or is_cloud(provider))
    cached = {k: cached_take(text, line_cfg(cfg, k), cache) for k, text in M["vo"].items()} if scan else {}
    have = [k for k, v in cached.items() if v]
    falls_back = fallback is not None or provider == "auto"
    if provider == "auto":  # no key: Kokoro, unless ElevenLabs takes are cached (reuse or protect them)
        provider = "elevenlabs" if have else local.id

    def fail_or_fallback(reason: str) -> bool:
        if fallback:
            log(f"tts: {reason}. Falling back to {fallback.label} ({kvoice}) for every line.")
            return True
        log(f"tts: {reason}. Stopping: add \"fallback\": \"kokoro\" to the manifest's tts block to allow Kokoro.")
        return False

    lines: dict[str, tuple[np.ndarray, int, dict | None, str]] = {}

    def keep_cached_takes(reason: str) -> bool:
        """Refuse a fallback that would replace cached cloud takes
        (including ones this run just made)."""
        have = [k for k, text in M["vo"].items() if use_cache and cached_take(text, line_cfg(cfg, k), cache)]
        if have and falls_back:
            missing = [k for k in M["vo"] if k not in have]
            log(f"tts: {reason}. Not falling back to {local.label}: {len(have)} of {len(M['vo'])} lines have cached "
                f"{name} takes, and a cut never mixes voices. Uncached: {', '.join(missing)}. "
                f"Set the key to fill them in, or delete audio/tts-cache to start over with {local.label}.")
            return True
        return False

    if is_cloud(provider) and (cache_only or not key) and len(have) == len(M["vo"]):
        lines = {k: (*cached[k][:2], cached[k][2], "cached") for k in M["vo"]}
        log(f"tts: every line has a cached {name} take" + ("" if cache_only else "; no key needed"))
    elif is_cloud(provider) and cache_only:
        missing = [k for k in M["vo"] if k not in have]
        log(f"tts: --cache-only: no cached {name} take for {', '.join(missing)} (with these settings). Nothing written.")
        return 2
    elif is_cloud(provider):
        if not key:
            reason = chosen.missing_key
            if keep_cached_takes(reason) or not fail_or_fallback(reason):
                return 2
            provider = local.id
        else:
            try:
                for k, text in M["vo"].items():
                    take = chosen.synthesize(text, line_cfg(cfg, k), key=key, cache=cache, http_post=http_post,
                                             redact=redact, use_cache=use_cache, backoff=backoff)
                    lines[k] = (take.audio, take.rate, take.alignment, "cached" if take.from_cache else provider)
            except TTSError as e:
                if keep_cached_takes(redact(str(e))) or not fail_or_fallback(redact(str(e))):
                    return 2
                provider, lines = local.id, {}  # never mix two voices in one cut
    if not is_cloud(provider):  # a local provider voices every line
        speak = (kokoro or kokoro_engine)()
        for k, text in M["vo"].items():
            lc = line_cfg(cfg or {}, k)
            take = REGISTRY[provider].synthesize(text, {**lc, "kokoroVoice": lc.get("kokoroVoice") or kvoice,
                                                       "kokoroSpeed": lc.get("kokoroSpeed") or kspeed},
                                                 key=None, cache=cache, http_post=http_post, redact=redact, speak=speak)
            lines[k] = (take.audio, take.rate, None, provider)

    durs, sources = {}, {}
    for k, (v, sr, align, how) in lines.items():
        sf.write(confine.file(out / f"{k}.wav", work), v, sr)
        af = confine.file(out / f"{k}.align.json", work)
        if align:
            af.write_text(json.dumps(align, ensure_ascii=False))
        elif af.exists():
            af.unlink()  # stale alignment from another voice would mistime captions
        durs[k] = round(len(v) / sr, 2)
        sources[k] = how
        log(redact(f"{k:<14} {durs[k]:>5.2f}s  {how:<10} {M['vo'][k]}"))
    confine.file(out / "durations.json", work).write_text(json.dumps(durs, indent=2))
    confine.file(out / "sources.json", work).write_text(json.dumps(sources, indent=2))  # per line: cached or the provider id
    return 0


if __name__ == "__main__":
    sys.exit(main())
