"""tts.py voice provider registry: the interface, Google Cloud TTS, Ditto models,
stable cache keys, the no-mixed-voices fallback and `voices` listing."""
import base64
import json
import os
import unittest
from unittest import mock

from helpers import load
from test_tts import KEY, Base, FakeDitto, FakeEL, wav_bytes

tts = load("tts")


def google_ok(url, headers, body, timeout):
    return 200, json.dumps({"audioContent": base64.b64encode(wav_bytes(0.5)).decode()}).encode()


class FakeGoogle:
    def __init__(self, statuses=None, echo_key=False):
        self.calls, self.statuses, self.echo_key = [], list(statuses or []), echo_key

    def __call__(self, url, headers, body, timeout):
        self.calls.append((url, dict(headers), json.loads(body)))
        status = self.statuses.pop(0) if self.statuses else 200
        if status != 200:
            msg = f"bad token {headers['Authorization']}" if self.echo_key else "denied"
            return status, json.dumps({"error": {"code": status, "status": "UNAUTHENTICATED", "message": msg}}).encode()
        return google_ok(url, headers, body, timeout)


class Interface(unittest.TestCase):
    def test_every_provider_has_the_interface(self):
        self.assertEqual(list(tts.REGISTRY), ["elevenlabs", "ditto", "google", "kokoro"])
        for p in tts.REGISTRY.values():
            with self.subTest(p.id):
                self.assertIn(p.where, ("local", "proxy", "byok"))
                self.assertTrue(callable(p.synthesize) and callable(p.list_voices))
                d = p.describe()
                self.assertEqual(d["id"], p.id)
                self.assertEqual(set(d["capabilities"]), {"alignment", "ssml", "cloning", "languages", "cached"})
                # a provider that needs no credential is local; every cached one has a credential
                self.assertEqual(p.key_env is None, p.where == "local")
                self.assertEqual(p.capabilities.cached, p.where != "local")
        self.assertEqual(tts.REGISTRY["ditto"].where, "proxy")


class StableCacheKeys(unittest.TestCase):
    """Keys computed by the engine before the registry: existing caches still hit."""

    def test_elevenlabs_keys_are_unchanged(self):
        self.assertEqual(tts.cache_key(*tts.el_request("Hello there.", {"voiceId": "v1", "stability": 0.4})),
                         "b05445f317978ace350f5696e09bb67b")
        self.assertEqual(tts.cache_key(*tts.el_request("Hello there.", {})), "777a003abbe10888343e2778623b17aa")

    def test_ditto_keys_are_unchanged_even_though_the_model_is_now_always_sent(self):
        for cfg, want in (({"voiceId": "v1"}, "e76c9639bb576f8be21ac8d8af88a4a0"),
                          ({"voiceId": "v1", "model": "eleven_v3"}, "47b04faebd58d320fc222589efc8b542")):
            body = tts.ditto_request("Hello there.", cfg)
            self.assertEqual(tts.cache_key(body["voiceId"], body, "ditto", provider="ditto"), want)
        self.assertEqual(tts.ditto_wire_body("Hi.", {"voiceId": "v1"})["modelId"], "eleven_multilingual_v2")

    def test_google_key_covers_provider_voice_model_and_settings(self):
        def key(**cfg):
            return tts.google_file("Hi.", {"voiceId": "en-US-Chirp3-HD-Kore", **cfg}, tts.Path("/c")).name

        base = key()
        for variant in (key(voiceId="en-US-Chirp3-HD-Leda"), key(model="m2"), key(speed=1.1), key(pitch=2),
                        key(languageCode="en-GB"), key(ssml=True), key(sampleRate=48000)):
            self.assertNotEqual(base, variant)
        # same body hashed for another provider is a different file
        voice, body = tts.google_request("Hi.", {"voiceId": "en-US-Chirp3-HD-Kore"})
        self.assertNotEqual(tts.cache_key(voice, body, "LINEAR16", provider="google"),
                            tts.cache_key(voice, body, "LINEAR16"))


class Google(Base):
    CFG = {"provider": "google", "voiceId": "en-US-Chirp3-HD-Charon", "speed": 1.1}

    def setUp(self):
        super().setUp()
        for v in ("GOOGLE_TTS_ACCESS_TOKEN", "GOOGLE_TTS_BASE_URL", "GOOGLE_CLOUD_QUOTA_PROJECT"):
            os.environ.pop(v, None)

    def test_request_shape_auth_outputs_and_cache(self):
        os.environ["GOOGLE_TTS_ACCESS_TOKEN"] = KEY
        os.environ["GOOGLE_CLOUD_QUOTA_PROJECT"] = "my-proj"
        http = FakeGoogle()
        m = self.manifest(self.CFG)
        self.assertEqual(self.run_tts(m, http=http), 0)
        url, headers, body = http.calls[0]
        self.assertEqual(url, "https://texttospeech.googleapis.com/v1/text:synthesize")
        self.assertEqual(headers["Authorization"], f"Bearer {KEY}")
        self.assertEqual(headers["x-goog-user-project"], "my-proj")
        self.assertEqual(body, {"input": {"text": "Hello there."},
                                "voice": {"languageCode": "en-US", "name": "en-US-Chirp3-HD-Charon"},
                                "audioConfig": {"audioEncoding": "LINEAR16", "speakingRate": 1.1}})
        self.assertIn("tts: Google access token from $GOOGLE_TTS_ACCESS_TOKEN", self.logs)
        vo = self.work / "audio/vo"
        self.assertEqual(json.loads((vo / "sources.json").read_text()), {"a": "google", "b": "google"})
        self.assertEqual(list(vo.glob("*.align.json")), [])
        self.assertEqual(len(list((self.work / "audio/tts-cache").glob("*.google.wav"))), 2)
        # rerun is cached; --cache-only needs no token
        self.assertEqual(self.run_tts(m, http=http), 0)
        self.assertEqual(len(http.calls), 2)
        del os.environ["GOOGLE_TTS_ACCESS_TOKEN"]
        self.logs.clear()
        self.assertEqual(self.run_tts(m, "--cache-only", http=http), 0)
        self.assertIn("tts: every line has a cached Google Cloud TTS take", self.logs)
        self.assert_no_key_anywhere()

    def test_swapping_provider_is_a_manifest_change_and_never_reuses_another_providers_take(self):
        os.environ["ELEVENLABS_API_KEY"] = KEY
        os.environ["GOOGLE_TTS_ACCESS_TOKEN"] = KEY
        self.assertEqual(self.run_tts(self.manifest({"voiceId": "v", "outputFormat": "wav_24000"}), http=FakeEL()), 0)
        http = FakeGoogle()
        self.assertEqual(self.run_tts(self.manifest(self.CFG), http=http), 0)
        self.assertEqual(len(http.calls), 2)  # nothing served from the ElevenLabs cache
        self.assertEqual(json.loads((self.work / "audio/vo/sources.json").read_text()), {"a": "google", "b": "google"})
        self.assert_no_key_anywhere()

    def test_an_elevenlabs_voice_id_is_refused_before_any_call(self):
        os.environ["GOOGLE_TTS_ACCESS_TOKEN"] = KEY
        http = FakeGoogle()
        rc = self.run_tts(self.manifest({**self.CFG, "voiceId": "WQP7cQUF5aAS6Axh5yaa", "fallback": "kokoro"}), http=http)
        self.assertEqual(rc, 2)
        self.assertEqual(http.calls, [])
        self.assertIn("is not a Google Cloud voice name", self.logs[-1])

    def test_failure_redacts_and_falls_back_for_every_line_only_when_allowed(self):
        os.environ["GOOGLE_TTS_ACCESS_TOKEN"] = KEY
        self.assertEqual(self.run_tts(self.manifest(self.CFG), http=FakeGoogle([401], echo_key=True)), 2)
        text = "\n".join(self.logs)
        self.assertIn("Google TTS rejected the access token (401, UNAUTHENTICATED)", text)
        self.assertNotIn("bad token", text)
        self.assertEqual(self.run_tts(self.manifest({**self.CFG, "fallback": "kokoro"}), http=FakeGoogle([401])), 0)
        self.assertEqual(json.loads((self.work / "audio/vo/sources.json").read_text()), {"a": "kokoro", "b": "kokoro"})
        self.assert_no_key_anywhere()

    def test_a_partial_google_cache_is_never_mixed_with_a_fallback(self):
        os.environ["GOOGLE_TTS_ACCESS_TOKEN"] = KEY
        rc = self.run_tts(self.manifest({**self.CFG, "fallback": "kokoro"}), http=FakeGoogle([200, 401]))
        self.assertEqual(rc, 2)
        self.assertIn("Not falling back to Kokoro: 1 of 2 lines have cached Google Cloud TTS takes", "\n".join(self.logs))
        self.assertFalse((self.work / "audio/vo/durations.json").exists())

    def test_no_token_fails_with_instructions(self):
        self.assertEqual(self.run_tts(self.manifest(self.CFG)), 2)
        self.assertIn("GOOGLE_TTS_ACCESS_TOKEN", self.logs[-1])

    def test_token_only_goes_to_https_or_loopback(self):
        os.environ["GOOGLE_TTS_ACCESS_TOKEN"] = KEY
        os.environ["GOOGLE_TTS_BASE_URL"] = "http://tts.example.test"
        http = FakeGoogle()
        self.assertEqual(self.run_tts(self.manifest(self.CFG), http=http), 2)
        self.assertEqual(http.calls, [])
        self.assertIn("GOOGLE_TTS_BASE_URL must be an https URL", "\n".join(self.logs))


class DittoModels(Base):
    def setUp(self):
        super().setUp()
        os.environ["DITTO_TOKEN"] = KEY
        os.environ.pop("DITTO_API_BASE", None)

    def test_model_id_is_always_sent(self):
        http = FakeDitto()
        self.assertEqual(self.run_tts(self.manifest({"provider": "ditto", "voiceId": "v"}), http=http), 0)
        self.assertEqual({c[2]["modelId"] for c in http.calls}, {"eleven_multilingual_v2"})

    def test_every_backend_model_is_accepted(self):
        for model in tts.DITTO_MODELS:
            with self.subTest(model):
                http = FakeDitto()
                self.assertEqual(self.run_tts(self.manifest({"provider": "ditto", "voiceId": "v", "model": model}),
                                              "--no-cache", http=http), 0)
                self.assertEqual(http.calls[0][2]["modelId"], model)

    def test_unpriced_model_stops_before_any_call_even_with_a_fallback(self):
        http = FakeDitto()
        cfg = {"provider": "ditto", "voiceId": "v", "fallback": "kokoro", "lines": {"b": {"model": "eleven_turbo_v2"}}}
        self.assertEqual(self.run_tts(self.manifest(cfg), http=http), 2)
        self.assertEqual(http.calls, [])
        self.assertIn("does not offer model 'eleven_turbo_v2'", self.logs[-1])
        self.assertIn("eleven_flash_v2_5", self.logs[-1])

    def test_backend_tts_model_unsupported_is_a_clear_error(self):
        def refuse(url, headers, body, timeout):
            return 400, json.dumps({"code": "tts_model_unsupported", "ref": "err_9", "message": "nope"}).encode()

        self.assertEqual(self.run_tts(self.manifest({"provider": "ditto", "voiceId": "v"}), http=refuse), 2)
        text = "\n".join(self.logs)
        self.assertIn("Ditto TTS does not offer this model for narration (400, code tts_model_unsupported, ref err_9)", text)
        self.assertIn('set "model" to one of: eleven_multilingual_v2', text)
        self.assertNotIn("nope", text)


class Fallbacks(Base):
    def test_fallback_must_be_a_local_provider(self):
        for fb in ("elevenlabs", "google", "Kokoro", "nope"):
            with self.subTest(fb):
                self.assertEqual(self.run_tts(self.manifest({"voiceId": "v", "fallback": fb})), 2)
                self.assertIn("is not a local provider", self.logs[-1])

    def test_unknown_provider_lists_the_registry(self):
        self.assertEqual(self.run_tts(self.manifest({"provider": "openai"})), 2)
        self.assertIn("elevenlabs, ditto, google, kokoro or auto", self.logs[-1])


class Voices(unittest.TestCase):
    def setUp(self):
        self.out, self.logs = [], []
        self.env = mock.patch.dict(os.environ, {}, clear=False)
        self.env.start()
        for v in ("ELEVENLABS_API_KEY", "DITTO_TOKEN", "GOOGLE_TTS_ACCESS_TOKEN", "GOOGLE_TTS_BASE_URL",
                  "ELEVENLABS_BASE_URL", "GOOGLE_CLOUD_QUOTA_PROJECT"):
            os.environ.pop(v, None)

    def tearDown(self):
        self.env.stop()

    def run_voices(self, *argv, http_get=None):
        def no_get(*a):
            raise AssertionError("no network expected")

        self.out.clear()
        rc = tts.voices_main(list(argv), out=self.out.append, log=self.logs.append, http_get=http_get or no_get)
        return rc, (json.loads(self.out[-1]) if self.out else None)

    def test_lists_every_provider_without_keys(self):
        rc, res = self.run_voices()
        self.assertEqual(rc, 0)
        rows = {r["id"]: r for r in res["providers"]}
        self.assertEqual(list(rows), ["elevenlabs", "ditto", "google", "kokoro"])
        self.assertFalse(rows["elevenlabs"]["available"])
        self.assertIn("ELEVENLABS_API_KEY", rows["elevenlabs"]["error"])
        self.assertEqual(rows["ditto"]["models"], list(tts.DITTO_MODELS))
        self.assertTrue(rows["ditto"]["voices"][0]["default"])
        self.assertTrue(rows["kokoro"]["available"])
        self.assertIn("af_heart", [v["id"] for v in rows["kokoro"]["voices"]])
        self.assertEqual(rows["google"]["credential"], "GOOGLE_TTS_ACCESS_TOKEN")

    def test_remote_listing_sends_the_key_only_in_a_header(self):
        seen = []

        def get(url, headers, timeout):
            seen.append((url, headers))
            if "elevenlabs" in url:
                return 200, json.dumps({"voices": [{"voice_id": "abc", "name": "Ada", "category": "professional",
                                                    "labels": {"accent": "british", "n": 1}}]}).encode()
            return 200, json.dumps({"voices": [{"name": "en-US-Chirp3-HD-Kore", "languageCodes": ["en-US"],
                                                "ssmlGender": "FEMALE", "naturalSampleRateHertz": 24000}]}).encode()

        os.environ["ELEVENLABS_API_KEY"] = KEY
        rc, res = self.run_voices("--provider", "elevenlabs", http_get=get)
        self.assertEqual(rc, 0)
        self.assertEqual(res["providers"][0]["voices"],
                         [{"id": "abc", "name": "Ada", "category": "professional", "labels": {"accent": "british"}}])
        self.assertEqual(seen[0], ("https://api.elevenlabs.io/v1/voices", {"xi-api-key": KEY, "Accept": "application/json"}))
        os.environ["GOOGLE_TTS_ACCESS_TOKEN"] = KEY
        rc, res = self.run_voices("--provider", "google", "--language", "en-US", http_get=get)
        self.assertEqual(rc, 0)
        self.assertEqual(seen[1][0], "https://texttospeech.googleapis.com/v1/voices?languageCode=en-US")
        self.assertEqual(seen[1][1]["Authorization"], f"Bearer {KEY}")
        self.assertEqual(res["providers"][0]["voices"][0]["languages"], ["en-US"])
        for url, _ in seen:
            self.assertNotIn(KEY, url)
        self.assertNotIn(KEY, "\n".join(self.logs))

    def test_a_failing_single_provider_exits_2_and_redacts(self):
        def get(url, headers, timeout):
            return 401, json.dumps({"detail": {"message": f"Invalid key {headers['xi-api-key']}"}}).encode()

        os.environ["ELEVENLABS_API_KEY"] = KEY
        rc, res = self.run_voices("--provider", "elevenlabs", http_get=get)
        self.assertEqual(rc, 2)
        self.assertIn("[redacted]", res["providers"][0]["error"])
        self.assertNotIn(KEY, "\n".join(self.logs))

    def test_usage_errors(self):
        self.assertEqual(self.run_voices("--provider", "openai")[0], 2)
        self.assertEqual(self.run_voices("--key-file", "/x")[0], 2)
        self.assertEqual(self.run_voices("--bogus")[0], 2)
        self.assertEqual(self.run_voices("--provider")[0], 2)


if __name__ == "__main__":
    unittest.main()
