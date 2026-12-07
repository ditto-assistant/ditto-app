"""qa.py flag_audit: non-GA flags shown in a cut need a beta lower-third or a recorded override."""
import json
import tempfile
import unittest
from pathlib import Path

from helpers import load

qa = load("qa")
audio = load("audio")


def capture(flags=None, effective=None, api="__dittoSim"):
    return {"t": 0, "type": "flags", "data": {"api": api, "flags": flags, "effective": effective, "defaultOn": True}}


REGISTRY = {
    "source": "ditto",
    "fetchedAt": "2026-12-07T00:00:00Z",
    "flags": [
        {"key": "ga_flag", "known": True, "enabled": True, "rolloutPct": 100, "ga": True},
        {"key": "beta_flag", "known": True, "enabled": False, "rolloutPct": 20, "ga": False},
        {"key": "off_flag", "known": True, "enabled": False, "rolloutPct": 0, "ga": False},
    ],
}


class FlagAudit(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.work = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def scenes(self, **events):
        for name, evs in events.items():
            (self.work / "rec" / name).mkdir(parents=True, exist_ok=True)
            (self.work / "rec" / name / "events.json").write_text(json.dumps(evs))
        return [{"name": n} for n in events]

    def audit(self, M, registry=REGISTRY, timeline=None):
        return qa.flag_audit(M, self.work, registry, timeline)

    def test_ga_flags_pass(self):
        M = {"flags": ["ga_flag"], "scenes": self.scenes(s1=[capture({})])}
        r = self.audit(M, {**REGISTRY, "flags": REGISTRY["flags"][:1]})
        self.assertTrue(r["pass"], r)
        self.assertEqual([f["status"] for f in r["flags"]], ["ga"])
        self.assertEqual(r["captured"], ["s1"])

    def test_non_ga_flag_shown_without_cover_fails(self):
        M = {"flags": {"used": ["beta_flag"]}, "scenes": self.scenes(s1=[capture({})], s2=[capture({"beta_flag": False})])}
        r = self.audit(M)
        self.assertFalse(r["pass"])
        beta = next(f for f in r["flags"] if f["key"] == "beta_flag")
        self.assertEqual((beta["status"], beta["shownIn"], beta["rolloutPct"]), ("uncovered", ["s1"], 20))
        self.assertTrue(any("beta_flag is not GA" in i for i in r["issues"]))

    def test_flag_turned_off_everywhere_is_hidden(self):
        M = {"flags": ["beta_flag", "off_flag"],
             "scenes": self.scenes(s1=[capture({"beta_flag": False}, {"off_flag": False})])}
        r = self.audit(M)
        self.assertTrue(r["pass"], r)
        self.assertEqual({f["key"]: f["status"] for f in r["flags"]}, {"beta_flag": "hidden", "off_flag": "hidden", "ga_flag": "ga"})

    def test_lower_third_in_the_built_cut_covers_it(self):
        M = {"flags": ["beta_flag", "off_flag"], "scenes": self.scenes(s1=[capture({})], s2=[capture({})])}
        tl = [{"scene": "s1", "lowerThird": {"text": "Beta", "flags": ["beta_flag"]}},
              {"scene": "s2"}]
        r = self.audit(M, timeline=tl)
        status = {f["key"]: f["status"] for f in r["flags"]}
        self.assertEqual(status["beta_flag"], "lower-third")
        self.assertEqual(status["off_flag"], "uncovered")  # that lower-third names only beta_flag
        self.assertFalse(r["pass"])
        # A lower-third without flags covers every flag on its scene.
        tl[1]["lowerThird"] = {"text": "Coming soon", "flags": None}
        r = self.audit(M, timeline=tl)
        self.assertTrue(r["pass"], r)

    def test_lower_third_only_in_the_manifest_does_not_count(self):
        M = {"flags": ["beta_flag"], "scenes": [{"name": "s1", "lowerThird": {}}]}
        self.scenes(s1=[capture({})])
        self.assertFalse(self.audit(M, timeline=[{"scene": "s1"}])["pass"])

    def test_lower_third_on_a_scene_where_the_flag_is_off_does_not_cover(self):
        M = {"flags": ["beta_flag"], "scenes": self.scenes(s1=[capture({"beta_flag": False})], s2=[capture({})])}
        r = self.audit(M, timeline=[{"scene": "s1", "lowerThird": {"text": "Beta", "flags": None}}, {"scene": "s2"}])
        self.assertFalse(r["pass"])

    def test_override_with_a_reason_is_recorded(self):
        M = {"flags": {"used": ["beta_flag"], "overrides": [{"key": "beta_flag", "reason": "Launches with this video", "by": "owner"}]},
             "scenes": self.scenes(s1=[capture({"off_flag": False})])}
        r = self.audit(M)
        self.assertTrue(r["pass"], r)
        beta = next(f for f in r["flags"] if f["key"] == "beta_flag")
        self.assertEqual(beta["override"], {"reason": "Launches with this video", "by": "owner"})
        # An empty reason is no override.
        M["flags"]["overrides"][0]["reason"] = "  "
        self.assertFalse(self.audit(M)["pass"])

    def test_unknown_flag_is_not_ga(self):
        M = {"flags": ["mystery"], "scenes": self.scenes(s1=[capture({})])}
        r = self.audit(M, {"source": "ditto", "flags": [{"key": "mystery", "known": False, "enabled": False, "rolloutPct": 0}]})
        self.assertFalse(r["pass"])
        r = self.audit(M, {"source": "ditto", "flags": []})
        self.assertTrue(any("not in the flag registry" in i for i in r["issues"]))

    def test_flag_set_on_by_hand_is_audited_even_if_undeclared(self):
        M = {"scenes": self.scenes(s1=[capture({"secret_beta": True})])}
        r = self.audit(M, {"source": "ditto", "flags": []})
        self.assertFalse(r["declared"])
        self.assertEqual([f["key"] for f in r["flags"]], ["secret_beta"])
        self.assertFalse(r["pass"])

    def test_no_registry_or_a_registry_error_fails(self):
        M = {"flags": ["beta_flag"], "scenes": self.scenes(s1=[capture({})])}
        r = self.audit(M, None)
        self.assertFalse(r["pass"])
        self.assertIn("no flag registry snapshot", r["issues"][0])
        r = self.audit(M, {"source": "ditto", "error": "the Ditto flag registry answered HTTP 403", "flags": []})
        self.assertIn("flag registry unavailable", r["issues"][0])
        self.assertEqual(r["registry"]["error"], "the Ditto flag registry answered HTTP 403")

    def test_no_capture_counts_the_flag_as_shown(self):
        M = {"flags": ["beta_flag"], "scenes": self.scenes(s1=[{"t": 0.1, "type": "url", "data": "x"}])}
        r = self.audit(M)
        self.assertEqual(r["captured"], [])
        self.assertEqual(r["flags"][0]["shownIn"], ["s1"])
        self.assertFalse(r["pass"])

    def test_nothing_used_passes(self):
        M = {"flags": [], "scenes": self.scenes(s1=[capture({})])}
        r = self.audit(M, None)
        self.assertTrue(r["pass"])
        self.assertTrue(r["declared"])

    def test_registry_without_ga_field(self):
        self.assertTrue(qa.registry_ga({"key": "a", "enabled": True, "rolloutPct": 100}))
        self.assertFalse(qa.registry_ga({"key": "a", "enabled": True, "rolloutPct": 50}))
        self.assertFalse(qa.registry_ga({"key": "a", "enabled": True, "rolloutPct": None}))
        self.assertFalse(qa.registry_ga({"key": "a", "known": False, "enabled": True, "rolloutPct": 100}))


class LowerThirdTimeline(unittest.TestCase):
    def test_lower_third_normalized(self):
        self.assertIsNone(audio.lower_third({"name": "s"}))
        self.assertEqual(audio.lower_third({"lowerThird": {}}), {"text": "Beta", "flags": None})
        self.assertEqual(audio.lower_third({"lowerThird": {"text": " Coming soon ", "flags": ["a"]}}),
                         {"text": "Coming soon", "flags": ["a"]})

    def test_audio_only_refuses_a_changed_lower_third(self):
        built = [{"scene": "s1", "start": 0.0, "dur": 2.0, "vo": None, "vo_off": 0.5}]
        implied = [{**built[0], "lowerThird": {"text": "Beta", "flags": None}}]
        problems = audio.audio_only_problems(built, implied, 2.0, 2.0, 30)
        self.assertEqual(len(problems), 1)
        self.assertIn("lowerThird changed", problems[0])
        self.assertEqual(audio.audio_only_problems(implied, implied, 2.0, 2.0, 30), [])


if __name__ == "__main__":
    unittest.main()
