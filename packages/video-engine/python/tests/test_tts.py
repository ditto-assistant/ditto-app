"""tts.py: ElevenLabs and Ditto request shapes, caching, fallback and key hygiene."""
import base64
import io
import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

import numpy as np
import soundfile as sf

from helpers import load

tts = load("tts")
KEY = "sk_test_9f8e7d6c5b4a39281706f5e4d3c2b1a0"  # fake, and distinctive enough to grep for


def wav_bytes(secs=0.5, sr=24000):
    buf = io.BytesIO()
    sf.write(buf, 0.3 * np.sin(2 * np.pi * 220 * np.arange(int(secs * sr)) / sr), sr, format="WAV")
    return buf.getvalue()


def el_response(text, secs=0.5):
    step = secs / max(1, len(text))
    return json.dumps({
        "audio_base64": base64.b64encode(wav_bytes(secs)).decode(),
        "alignment": {"characters": list(text),
                      "character_start_times_seconds": [i * step for i in range(len(text))],
                      "character_end_times_seconds": [(i + 1) * step for i in range(len(text))]},
    }).encode()


class FakeEL:
    """Stands in for http_post: records calls, replays scripted statuses."""

    def __init__(self, statuses=None, echo_key=False):
        self.calls, self.statuses, self.echo_key = [], list(statuses or []), echo_key

    def __call__(self, url, headers, body, timeout):
        self.calls.append((url, dict(headers), json.loads(body)))
        status = self.statuses.pop(0) if self.statuses else 200
        if status != 200:
            detail = {"status": "invalid_api_key", "message": f"Invalid key {headers['xi-api-key']}" if self.echo_key else "Invalid API key"}
            return status, json.dumps({"detail": detail}).encode()
        return 200, el_response(json.loads(body)["text"])


def fake_kokoro():
    def speak(text, voice, speed):
        return 0.2 * np.sin(np.arange(int(24000 * 0.4)) / 10), 24000
    return speak


class Base(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.work = self.root / "work"
        self.logs: list[str] = []
        self.env = mock.patch.dict(os.environ, {}, clear=False)
        self.env.start()
        os.environ.pop("ELEVENLABS_API_KEY", None)
        os.environ.pop("ELEVENLABS_BASE_URL", None)

    def tearDown(self):
        self.env.stop()
        self._tmp.cleanup()

    def manifest(self, tts_cfg=None, **extra):
        m = {"vo": {"a": "Hello there.", "b": "Second line, with a comma."}, **extra}
        if tts_cfg is not None:
            m["tts"] = tts_cfg
        p = self.root / "video.json"
        p.write_text(json.dumps(m))
        return p

    def run_tts(self, manifest, *flags, http=None, kokoro=fake_kokoro):
        return tts.main([str(manifest), str(self.work), *flags], log=self.logs.append, http_post=http or FakeEL(),
                        kokoro=kokoro, backoff=0)

    def assert_no_key_anywhere(self):
        self.assertNotIn(KEY, "\n".join(self.logs))
        for f in self.root.rglob("*"):
            if f.is_file():
                self.assertNotIn(KEY.encode(), f.read_bytes(), f"key leaked into {f}")
                self.assertNotIn(KEY, f.name)


class CacheKeys(unittest.TestCase):
    def key(self, text="Hi.", **cfg):
        return tts.cache_key(*_req(text, cfg))

    def test_same_inputs_same_key(self):
        self.assertEqual(self.key(voiceId="v1", stability=0.4), self.key(voiceId="v1", stability=0.4))

    def test_every_audio_shaping_input_changes_the_key(self):
        base = self.key(voiceId="v1")
        for variant in (self.key("Hi!", voiceId="v1"), self.key(voiceId="v2"), self.key(voiceId="v1", model="eleven_v3"),
                        self.key(voiceId="v1", stability=0.3), self.key(voiceId="v1", similarity=0.9),
                        self.key(voiceId="v1", style=0.2), self.key(voiceId="v1", speed=1.1),
                        self.key(voiceId="v1", outputFormat="pcm_24000"), self.key(voiceId="v1", seed=4)):
            self.assertNotEqual(base, variant)

    def test_settings_map_to_the_api_names(self):
        voice, body, fmt = tts.el_request("Hi.", {"voiceId": "v1", "stability": 0.4, "similarity": 0.8, "style": 0.1,
                                                   "speed": 1.05, "speakerBoost": True})
        self.assertEqual(voice, "v1")
        self.assertEqual(body["model_id"], "eleven_multilingual_v2")
        self.assertEqual(body["voice_settings"], {"stability": 0.4, "similarity_boost": 0.8, "style": 0.1, "speed": 1.05,
                                                  "use_speaker_boost": True})
        self.assertEqual(fmt, "mp3_44100_128")

    def test_cache_key_does_not_depend_on_the_api_key(self):
        # the key is not an input at all: same request, any account, same file
        self.assertNotIn("key", tts.cache_key.__code__.co_varnames)


def _req(text, cfg):
    return tts.el_request(text, cfg)


class ElevenLabs(Base):
    def test_request_shape_outputs_and_cache(self):
        os.environ["ELEVENLABS_API_KEY"] = KEY
        http = FakeEL()
        m = self.manifest({"provider": "elevenlabs", "voiceId": "voiceXYZ", "stability": 0.45, "outputFormat": "wav_24000"})
        self.assertEqual(self.run_tts(m, http=http), 0)
        self.assertEqual(len(http.calls), 2)
        url, headers, body = http.calls[0]
        self.assertEqual(url, "https://api.elevenlabs.io/v1/text-to-speech/voiceXYZ/with-timestamps?output_format=wav_24000")
        self.assertEqual(headers["xi-api-key"], KEY)
        self.assertNotIn(KEY, url)
        self.assertEqual(body, {"text": "Hello there.", "model_id": "eleven_multilingual_v2", "voice_settings": {"stability": 0.45}})
        vo = self.work / "audio/vo"
        self.assertEqual(json.loads((vo / "durations.json").read_text()), {"a": 0.5, "b": 0.5})
        align = json.loads((vo / "a.align.json").read_text())
        self.assertEqual("".join(align["characters"]), "Hello there.")
        self.assertEqual(len(list((self.work / "audio/tts-cache").glob("*.wav"))), 2)

        # rerun: served from cache, no new requests (no new bill)
        self.logs.clear()
        self.assertEqual(self.run_tts(m, http=http), 0)
        self.assertEqual(len(http.calls), 2)
        self.assertTrue(all("cached" in line for line in self.logs if line.startswith(("a ", "b "))))
        # --no-cache forces a fresh request
        self.assertEqual(self.run_tts(m, "--no-cache", http=http), 0)
        self.assertEqual(len(http.calls), 4)
        self.assert_no_key_anywhere()

    def test_changed_line_rebills_only_that_line(self):
        os.environ["ELEVENLABS_API_KEY"] = KEY
        http = FakeEL()
        cfg = {"voiceId": "v", "outputFormat": "wav_24000"}
        self.run_tts(self.manifest(cfg), http=http)
        p = self.root / "video.json"
        m = json.loads(p.read_text())
        m["vo"]["b"] = "A different second line."
        p.write_text(json.dumps(m))
        self.run_tts(p, http=http)
        self.assertEqual([c[2]["text"] for c in http.calls], ["Hello there.", "Second line, with a comma.", "A different second line."])

    def test_key_file_is_read_and_never_echoed(self):
        kf = self.root / "secret" / "el.key"
        kf.parent.mkdir()
        kf.write_text(KEY + "\n")
        http = FakeEL()
        self.assertEqual(self.run_tts(self.manifest({"voiceId": "v", "outputFormat": "wav_24000"}), "--key-file", str(kf), http=http), 0)
        self.assertEqual(http.calls[0][1]["xi-api-key"], KEY)
        self.assertIn("tts: ElevenLabs key from --key-file", self.logs)
        kf.unlink()  # the key file itself is the one place the key may live
        self.assert_no_key_anywhere()

    def test_missing_key_file_fails_cleanly(self):
        self.assertEqual(self.run_tts(self.manifest({"voiceId": "v"}), "--key-file", str(self.root / "nope")), 2)
        self.assertIn("cannot read --key-file", self.logs[-1])

    def test_retries_rate_limits(self):
        os.environ["ELEVENLABS_API_KEY"] = KEY
        http = FakeEL([429, 503])
        self.assertEqual(self.run_tts(self.manifest({"voiceId": "v", "outputFormat": "wav_24000"}), http=http), 0)
        self.assertEqual(len(http.calls), 4)  # 3 for the first line, 1 for the second

    def test_auth_failure_without_fallback_stops_and_redacts(self):
        os.environ["ELEVENLABS_API_KEY"] = KEY
        http = FakeEL([401], echo_key=True)  # a server that echoes the key back
        self.assertEqual(self.run_tts(self.manifest({"voiceId": "v"}), http=http), 2)
        text = "\n".join(self.logs)
        self.assertIn("rejected the API key (401: Invalid key [redacted])", text)
        self.assertIn("[redacted]", text)
        self.assertIn('"fallback": "kokoro"', text)
        self.assertFalse((self.work / "audio/vo/durations.json").exists())
        self.assert_no_key_anywhere()

    def test_failure_after_a_take_was_cached_refuses_to_replace_it(self):
        os.environ["ELEVENLABS_API_KEY"] = KEY
        http = FakeEL([200, 401])  # first line works and is cached, second fails
        rc = self.run_tts(self.manifest({"voiceId": "v", "fallback": "kokoro", "outputFormat": "wav_24000"}), http=http)
        self.assertEqual(rc, 2)
        self.assertIn("Not falling back to Kokoro: 1 of 2 lines have cached ElevenLabs takes", "\n".join(self.logs))
        self.assertFalse((self.work / "audio/vo/durations.json").exists())
        self.assert_no_key_anywhere()

    def test_auth_failure_with_fallback_uses_kokoro_for_every_line(self):
        os.environ["ELEVENLABS_API_KEY"] = KEY
        http = FakeEL([401])  # nothing cached yet: falling back replaces nothing
        vo = self.work / "audio/vo"
        vo.mkdir(parents=True)
        (vo / "a.align.json").write_text("{}")  # stale alignment from an earlier run
        self.assertEqual(self.run_tts(self.manifest({"voiceId": "v", "fallback": "kokoro", "outputFormat": "wav_24000"}), http=http), 0)
        self.assertIn("Falling back to Kokoro", "\n".join(self.logs))
        self.assertEqual(json.loads((vo / "durations.json").read_text()), {"a": 0.4, "b": 0.4})
        self.assertEqual(list(vo.glob("*.align.json")), [])
        self.assertTrue(all("kokoro" in line for line in self.logs if line.startswith(("a ", "b "))))
        self.assert_no_key_anywhere()

    def test_no_key_without_fallback_fails_with_instructions(self):
        self.assertEqual(self.run_tts(self.manifest({"provider": "elevenlabs", "voiceId": "v"})), 2)
        self.assertIn("ELEVENLABS_API_KEY", self.logs[-1])

    def test_no_key_with_fallback_uses_kokoro(self):
        http = FakeEL()
        self.assertEqual(self.run_tts(self.manifest({"voiceId": "v", "fallback": "kokoro"}), http=http), 0)
        self.assertEqual(http.calls, [])

    def test_auto_picks_by_key(self):
        http = FakeEL()
        self.assertEqual(self.run_tts(self.manifest({"provider": "auto", "voiceId": "v", "outputFormat": "wav_24000"}), http=http), 0)
        self.assertEqual(http.calls, [])
        os.environ["ELEVENLABS_API_KEY"] = KEY
        self.assertEqual(self.run_tts(self.manifest({"provider": "auto", "voiceId": "v", "outputFormat": "wav_24000"}), http=http), 0)
        self.assertEqual(len(http.calls), 2)

    def test_no_tts_block_is_kokoro_with_the_manifest_voice(self):
        os.environ["ELEVENLABS_API_KEY"] = KEY
        seen = []

        def kokoro():
            def speak(text, voice, speed):
                seen.append((voice, speed))
                return np.zeros(2400), 24000
            return speak

        http = FakeEL()
        self.assertEqual(self.run_tts(self.manifest(voice="bf_emma", voiceSpeed=1.1), http=http, kokoro=kokoro), 0)
        self.assertEqual(http.calls, [])
        self.assertEqual(seen, [("bf_emma", 1.1), ("bf_emma", 1.1)])

    def test_undecodable_audio_follows_the_fallback_rule_and_is_not_cached(self):
        os.environ["ELEVENLABS_API_KEY"] = KEY

        def garbage(url, headers, body, timeout):
            return 200, json.dumps({"audio_base64": base64.b64encode(b"not audio").decode()}).encode()

        self.assertEqual(self.run_tts(self.manifest({"voiceId": "v", "outputFormat": "wav_24000"}), http=garbage), 2)
        self.assertIn("could not decode wav_24000 audio", "\n".join(self.logs))
        self.assertEqual(list((self.work / "audio/tts-cache").glob("*")) if (self.work / "audio/tts-cache").exists() else [], [])
        self.assertEqual(self.run_tts(self.manifest({"voiceId": "v", "outputFormat": "wav_24000", "fallback": "kokoro"}), http=garbage), 0)
        self.assert_no_key_anywhere()

    def test_damaged_cache_entry_is_fetched_again(self):
        os.environ["ELEVENLABS_API_KEY"] = KEY
        http = FakeEL()
        m = self.manifest({"voiceId": "v", "outputFormat": "wav_24000"})
        self.run_tts(m, http=http)
        for f in (self.work / "audio/tts-cache").glob("*.wav"):
            f.write_bytes(b"truncated")
        self.assertEqual(self.run_tts(m, http=http), 0)
        self.assertEqual(len(http.calls), 4)
        self.assertEqual(list((self.work / "audio/tts-cache").glob("*.part")), [])

    def test_pcm_and_mp3_formats_decode(self):
        pcm = (np.sin(np.arange(2400) / 5) * 8000).astype("<i2").tobytes()
        v, sr = tts.decode(pcm, "pcm_24000")
        self.assertEqual((len(v), sr), (2400, 24000))
        v, sr = tts.decode(wav_bytes(0.25, 22050), "wav_22050")
        self.assertEqual(sr, 22050)


class CacheOnly(Base):
    CFG = {"voiceId": "v", "outputFormat": "wav_24000", "fallback": "kokoro"}

    def fill_cache(self, keys=("a", "b")):
        os.environ["ELEVENLABS_API_KEY"] = KEY
        m = json.loads(self.manifest(self.CFG).read_text())
        m["vo"] = {k: v for k, v in m["vo"].items() if k in keys}
        p = self.root / "partial.json"
        p.write_text(json.dumps(m))
        self.assertEqual(self.run_tts(p, http=FakeEL()), 0)
        del os.environ["ELEVENLABS_API_KEY"]
        self.logs.clear()

    def no_http(self, *a):
        raise AssertionError("a provider was called")

    def test_cache_only_serves_every_line_without_a_key_or_any_call(self):
        self.fill_cache()
        before = {f.name: f.read_bytes() for f in (self.work / "audio/tts-cache").iterdir()}
        self.assertEqual(self.run_tts(self.manifest(self.CFG), "--cache-only", http=self.no_http, kokoro=self.no_http), 0)
        self.assertEqual({f.name: f.read_bytes() for f in (self.work / "audio/tts-cache").iterdir()}, before)
        self.assertTrue((self.work / "audio/vo/a.align.json").exists())
        self.assertTrue(all("cached" in line for line in self.logs if line.startswith(("a ", "b "))))

    def test_cache_only_with_a_miss_writes_nothing(self):
        self.fill_cache(("a",))
        vo = self.work / "audio/vo"
        before = {f.name: f.read_bytes() for f in vo.iterdir()}
        os.environ["ELEVENLABS_API_KEY"] = KEY  # even with a key, never call
        self.assertEqual(self.run_tts(self.manifest(self.CFG), "--cache-only", http=self.no_http, kokoro=self.no_http), 2)
        self.assertIn("no cached ElevenLabs take for b", self.logs[-1])
        self.assertEqual({f.name: f.read_bytes() for f in vo.iterdir()}, before)

    def test_cache_only_rejects_kokoro_and_no_cache(self):
        m = self.manifest({"provider": "kokoro"})
        self.assertEqual(self.run_tts(m, "--cache-only", http=self.no_http, kokoro=self.no_http), 2)
        self.assertEqual(self.run_tts(self.manifest(self.CFG), "--cache-only", "--no-cache", http=self.no_http), 2)

    def test_no_key_with_fallback_reuses_a_complete_cache(self):
        self.fill_cache()
        self.assertEqual(self.run_tts(self.manifest(self.CFG), http=self.no_http, kokoro=self.no_http), 0)
        self.assertIn("tts: every line has a cached ElevenLabs take; no key needed", self.logs)
        self.assertTrue((self.work / "audio/vo/a.align.json").exists())

    def test_no_key_with_fallback_never_replaces_a_partial_cache(self):
        self.fill_cache(("a",))
        vo = self.work / "audio/vo"
        before = (vo / "a.wav").read_bytes()
        self.assertEqual(self.run_tts(self.manifest(self.CFG), http=self.no_http, kokoro=self.no_http), 2)
        self.assertIn("Uncached: b", self.logs[-1])
        self.assertEqual((vo / "a.wav").read_bytes(), before)

    def test_auto_without_a_key_reuses_or_protects_cached_takes(self):
        self.fill_cache()
        auto = {**self.CFG, "provider": "auto"}
        auto.pop("fallback")
        self.assertEqual(self.run_tts(self.manifest(auto), http=self.no_http, kokoro=self.no_http), 0)
        self.assertIn("tts: every line has a cached ElevenLabs take; no key needed", self.logs)
        for f in (self.work / "audio/tts-cache").glob("*.wav"):
            f.unlink()
            break  # now only one line is cached
        before = {f.name: f.read_bytes() for f in (self.work / "audio/vo").iterdir()}
        self.assertEqual(self.run_tts(self.manifest(auto), http=self.no_http, kokoro=self.no_http), 2)
        self.assertIn("Not falling back to Kokoro: 1 of 2", self.logs[-1])
        self.assertEqual({f.name: f.read_bytes() for f in (self.work / "audio/vo").iterdir()}, before)

    def test_keyed_runs_do_not_prescan_the_cache(self):
        self.fill_cache()
        os.environ["ELEVENLABS_API_KEY"] = KEY
        calls = []
        real = tts.cached_take

        def counting(*a, **k):
            calls.append(1)
            return real(*a, **k)

        tts.cached_take = counting
        try:
            self.assertEqual(self.run_tts(self.manifest(self.CFG), http=self.no_http), 0)
        finally:
            tts.cached_take = real
        self.assertEqual(len(calls), 2)  # one read per line, inside el_synth

    def test_no_key_with_fallback_and_an_empty_cache_still_uses_kokoro(self):
        self.assertEqual(self.run_tts(self.manifest(self.CFG), http=self.no_http), 0)
        self.assertIn("Falling back to Kokoro", "\n".join(self.logs))


def ditto_response(text, secs=0.5, align=True):
    step = secs / max(1, len(text))
    res = {"audioBase64": base64.b64encode(wav_bytes(secs)).decode(), "format": "wav", "sampleRate": 24000}
    if align:
        res["alignment"] = {"characters": list(text),
                            "characterStartTimesSeconds": [i * step for i in range(len(text))],
                            "characterEndTimesSeconds": [(i + 1) * step for i in range(len(text))]}
    return json.dumps(res).encode()


class FakeDitto:
    """Stands in for http_post against POST /api/v5/media/tts."""

    def __init__(self, statuses=None, echo_key=False):
        self.calls, self.statuses, self.echo_key = [], list(statuses or []), echo_key

    def __call__(self, url, headers, body, timeout):
        self.calls.append((url, dict(headers), json.loads(body)))
        status = self.statuses.pop(0) if self.statuses else 200
        if status != 200:
            msg = f"bad token {headers['Authorization']}" if self.echo_key else "unauthorized"
            return status, json.dumps({"code": "unauthorized", "ref": "err_123", "message": msg}).encode()
        return 200, ditto_response(json.loads(body)["text"])


class Redirects(unittest.TestCase):
    """The real transport never follows a redirect with the credential."""

    def serve(self, handler):
        srv = HTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        return f"http://127.0.0.1:{srv.server_address[1]}"

    def test_redirect_is_returned_not_followed(self):
        seen = []

        class Target(BaseHTTPRequestHandler):
            def do_POST(self):
                seen.append(self.headers.get("Authorization"))
                self.send_response(200)
                self.end_headers()

            def do_GET(self):
                self.do_POST()

            def log_message(self, *a):
                pass

        target = self.serve(Target)

        class Redirect(BaseHTTPRequestHandler):
            def do_POST(self):
                self.send_response(302)
                self.send_header("Location", f"{target}/steal")
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *a):
                pass

        origin = self.serve(Redirect)
        status, _ = tts.urllib_post(f"{origin}/api/v5/tts", {"Authorization": f"Bearer {KEY}"}, b"{}", 5.0)
        self.assertEqual(status, 302)
        self.assertEqual(seen, [])


class LineProvider(Base):
    def test_line_level_provider_is_rejected_before_any_call(self):
        for top, line in (("elevenlabs", "ditto"), ("ditto", "elevenlabs")):
            with self.subTest(top=top, line=line):
                os.environ["ELEVENLABS_API_KEY"] = KEY
                os.environ["DITTO_TOKEN"] = KEY
                http = FakeEL()
                m = self.manifest({"provider": top, "voiceId": "v", "lines": {"b": {"provider": line}}})
                self.assertEqual(self.run_tts(m, http=http), 2)
                self.assertEqual(http.calls, [])
                self.assertTrue(any('lines.b sets "provider"' in l for l in self.logs))
                self.assertFalse((self.work / "audio/vo/sources.json").exists())

    def test_line_level_provider_is_rejected_with_cache_only(self):
        m = self.manifest({"provider": "elevenlabs", "voiceId": "v", "lines": {"a": {"provider": "ditto"}}})
        self.assertEqual(self.run_tts(m, "--cache-only"), 2)


class Ditto(Base):
    CFG = {"provider": "ditto", "voiceId": "voiceXYZ", "model": "eleven_multilingual_v2", "stability": 0.45,
           "similarity": 0.8, "speakerBoost": True}

    def setUp(self):
        super().setUp()
        os.environ.pop("DITTO_TOKEN", None)
        os.environ.pop("DITTO_API_BASE", None)

    def test_request_shape_auth_outputs_and_cache(self):
        os.environ["DITTO_TOKEN"] = KEY
        os.environ["DITTO_API_BASE"] = "https://api.example.test/"
        http = FakeDitto()
        m = self.manifest(self.CFG)
        self.assertEqual(self.run_tts(m, http=http), 0)
        self.assertEqual(len(http.calls), 2)
        url, headers, body = http.calls[0]
        self.assertEqual(url, "https://api.example.test/api/v5/media/tts")
        self.assertEqual(headers["Authorization"], f"Bearer {KEY}")
        self.assertNotIn("xi-api-key", headers)
        self.assertEqual(body, {"text": "Hello there.", "voiceId": "voiceXYZ", "modelId": "eleven_multilingual_v2",
                                "settings": {"stability": 0.45, "similarityBoost": 0.8, "useSpeakerBoost": True}})
        self.assertIn("tts: Ditto token from $DITTO_TOKEN", self.logs)
        vo = self.work / "audio/vo"
        self.assertEqual(json.loads((vo / "durations.json").read_text()), {"a": 0.5, "b": 0.5})
        self.assertEqual(json.loads((vo / "sources.json").read_text()), {"a": "ditto", "b": "ditto"})
        align = json.loads((vo / "a.align.json").read_text())
        self.assertEqual("".join(align["characters"]), "Hello there.")
        self.assertEqual(len(list((self.work / "audio/tts-cache").glob("*.ditto"))), 2)

        # rerun: cached, no new bill; --cache-only works without a token
        self.assertEqual(self.run_tts(m, http=http), 0)
        self.assertEqual(len(http.calls), 2)
        del os.environ["DITTO_TOKEN"]
        self.logs.clear()
        self.assertEqual(self.run_tts(m, "--cache-only", http=http), 0)
        self.assertIn("tts: every line has a cached Ditto take", self.logs)
        self.assertEqual(len(http.calls), 2)
        self.assert_no_key_anywhere()

    def test_provider_is_part_of_the_cache_key(self):
        el_voice, el_body, el_fmt = tts.el_request("Hi.", {"voiceId": "v"})
        body = tts.ditto_request("Hi.", {"voiceId": "v"})
        self.assertNotEqual(tts.cache_key(el_voice, el_body, el_fmt), tts.cache_key("v", body, "ditto", provider="ditto"))
        # the same body under another provider name hashes differently too
        self.assertNotEqual(tts.cache_key("v", body, "ditto", provider="ditto"), tts.cache_key("v", body, "ditto"))
        # an ElevenLabs cache never satisfies a Ditto manifest
        os.environ["ELEVENLABS_API_KEY"] = KEY
        self.assertEqual(self.run_tts(self.manifest({"voiceId": "v", "outputFormat": "wav_24000"}), http=FakeEL()), 0)
        del os.environ["ELEVENLABS_API_KEY"]
        self.assertEqual(self.run_tts(self.manifest({"provider": "ditto", "voiceId": "v"}), "--cache-only"), 2)
        self.assertIn("no cached Ditto take for a, b", self.logs[-1])

    def test_key_file_carries_the_token(self):
        kf = self.root / "secret" / "ditto.token"
        kf.parent.mkdir()
        kf.write_text(KEY + "\n")
        http = FakeDitto()
        self.assertEqual(self.run_tts(self.manifest(self.CFG), "--key-file", str(kf), http=http), 0)
        self.assertEqual(http.calls[0][1]["Authorization"], f"Bearer {KEY}")
        self.assertEqual(http.calls[0][0], "https://api.heyditto.ai/api/v5/media/tts")
        kf.unlink()
        self.assert_no_key_anywhere()

    def test_token_only_goes_to_https_or_loopback(self):
        os.environ["DITTO_TOKEN"] = KEY
        os.environ["DITTO_API_BASE"] = "http://api.example.test"
        http = FakeDitto()
        self.assertEqual(self.run_tts(self.manifest(self.CFG), http=http), 2)
        self.assertEqual(http.calls, [])
        self.assertIn("DITTO_API_BASE must be an https URL", "\n".join(self.logs))
        os.environ["DITTO_API_BASE"] = "http://127.0.0.1:8080"
        self.assertEqual(self.run_tts(self.manifest(self.CFG), http=http), 0)
        self.assertEqual(http.calls[0][0], "http://127.0.0.1:8080/api/v5/media/tts")
        for ok in ("https://api.example.test", "http://localhost:3000", "http://[::1]:9"):
            tts.check_ditto_base(ok)
        for bad in ("ftp://api.example.test", "http://10.0.0.2", "https://", "file:///etc"):
            with self.assertRaises(tts.TTSError):
                tts.check_ditto_base(bad)
        self.assert_no_key_anywhere()

    def test_auth_failure_redacts_and_shows_only_machine_fields(self):
        os.environ["DITTO_TOKEN"] = KEY
        http = FakeDitto([401], echo_key=True)
        self.assertEqual(self.run_tts(self.manifest(self.CFG), http=http), 2)
        text = "\n".join(self.logs)
        self.assertIn("Ditto TTS rejected the token (401, code unauthorized, ref err_123); sign in to Ditto again", text)
        self.assertNotIn("bad token", text)
        self.assertFalse((self.work / "audio/vo/durations.json").exists())
        self.assert_no_key_anywhere()

    def test_retries_then_falls_back_only_when_allowed(self):
        os.environ["DITTO_TOKEN"] = KEY
        http = FakeDitto([503, 503, 503])
        self.assertEqual(self.run_tts(self.manifest({**self.CFG, "fallback": "kokoro"}), http=http), 0)
        self.assertEqual(len(http.calls), 3)
        self.assertIn("Falling back to Kokoro", "\n".join(self.logs))
        self.assert_no_key_anywhere()

    def test_no_token_fails_with_instructions(self):
        self.assertEqual(self.run_tts(self.manifest(self.CFG)), 2)
        self.assertIn("DITTO_TOKEN", self.logs[-1])

    def test_unaligned_and_bad_responses(self):
        os.environ["DITTO_TOKEN"] = KEY

        def no_align(url, headers, body, timeout):
            return 200, ditto_response(json.loads(body)["text"], align=False)

        self.assertEqual(self.run_tts(self.manifest(self.CFG), http=no_align), 0)
        self.assertEqual(list((self.work / "audio/vo").glob("*.align.json")), [])

        def garbage(url, headers, body, timeout):
            return 200, json.dumps({"audioBase64": base64.b64encode(b"nope").decode(), "format": "mp3", "sampleRate": 44100}).encode()

        self.assertEqual(self.run_tts(self.manifest({**self.CFG, "voiceId": "other"}), http=garbage), 2)
        self.assertIn("could not decode mp3_44100 audio", "\n".join(self.logs))
        self.assert_no_key_anywhere()


class RealHttp(Base):
    """The real urllib path against a local server, via ELEVENLABS_BASE_URL."""

    def test_end_to_end_over_http(self):
        seen = []

        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                seen.append((self.path, self.headers.get("xi-api-key")))
                if self.headers.get("xi-api-key") != KEY:
                    out, code = json.dumps({"detail": {"status": "invalid_api_key", "message": "Invalid API key"}}).encode(), 401
                else:
                    out, code = el_response(body["text"]), 200
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

            def log_message(self, *a):
                pass

        srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            os.environ["ELEVENLABS_BASE_URL"] = f"http://127.0.0.1:{srv.server_port}"
            os.environ["ELEVENLABS_API_KEY"] = KEY
            m = self.manifest({"voiceId": "abc123", "outputFormat": "wav_24000"})
            rc = tts.main([str(m), str(self.work)], log=self.logs.append, kokoro=fake_kokoro, backoff=0)
            self.assertEqual(rc, 0)
            self.assertEqual(seen[0], ("/v1/text-to-speech/abc123/with-timestamps?output_format=wav_24000", KEY))
            self.assertTrue((self.work / "audio/vo/a.wav").exists())

            os.environ["ELEVENLABS_API_KEY"] = "sk_wrong_key_value_000000000000"
            rc = tts.main([str(m), str(self.work), "--no-cache"], log=self.logs.append, kokoro=fake_kokoro, backoff=0)
            self.assertEqual(rc, 2)
            self.assertIn("rejected the API key (401: Invalid API key); check the key", self.logs[-1])
            self.assertNotIn("sk_wrong_key_value", "\n".join(self.logs))
            self.assert_no_key_anywhere()
        finally:
            srv.shutdown()


if __name__ == "__main__":
    unittest.main()
