import importlib.util
from pathlib import Path
import socket
import unittest

spec = importlib.util.spec_from_file_location("scheduled_cleanup", Path(__file__).with_name("scheduled-preview-cleanup.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
REPO = "ditto-assistant/ditto-app"
NOW = 1790100000


def pr(number, state="closed", repository=REPO, ended="2026-09-01T00:00:00Z"):
    return dict(number=number, state=state, closed_at=ended,
                base=dict(repo=dict(full_name=repository)))


def report(*entries):
    return dict(status="swept", dry_run=True, planned=[], kept=list(entries), attention=[])


def entry(name, status="ready"):
    return dict(name=name, status=status, age_days=999)


class ScheduledCleanupTests(unittest.TestCase):
    def test_tailnet_address_is_preferred_when_reachable(self):
        with socket.create_server(("127.0.0.1", 0)) as server:
            port = server.getsockname()[1]
            self.assertEqual(m.preview_address(("127.0.0.1", "public"), port=port), "127.0.0.1")

    def test_unreachable_tailnet_fails_closed(self):
        # Bound but never listening: the port stays ours and refuses connections.
        with socket.socket() as held:
            held.bind(("127.0.0.1", 0))
            port = held.getsockname()[1]
            with self.assertRaisesRegex(RuntimeError, "requires.*Tailscale"):
                m.preview_address(("127.0.0.1", "public"), port=port, timeout=1)

    def test_only_closed_own_repository_previews_are_selected(self):
        data = report(entry("pr-1"), entry("pr-2"), entry("be-3"), entry("staging"), entry("pr-4", "failed"))
        self.assertEqual(m.discover(data, REPO, lambda n: pr(n, "open" if n == 1 else "closed"), NOW), [2])

    def test_backend_does_not_need_preview_label(self):
        repo = "ditto-assistant/backend"
        self.assertEqual(m.discover(report(entry("be-3"), entry("pr-2")), repo,
                                    lambda n: pr(n, repository=repo), NOW), [3])

    def test_github_schedule_recovers_only_its_canary_during_depot_ownership(self):
        data = report(entry("pr-1"), entry("pr-2"))
        github = lambda value: m.effective_provider("depot", "2", value) == "github"
        depot = lambda value: m.effective_provider("depot", "2", value) == "depot"
        self.assertEqual(m.discover(data, REPO, pr, NOW, github), [2])
        self.assertEqual(m.discover(data, REPO, pr, NOW, depot), [1])
        self.assertEqual(m.effective_provider("paused", "2", pr(2)), "paused")
        labeled = dict(pr(2), labels=[{"name": "depot-preview"}])
        self.assertEqual(m.effective_provider("github", "2", labeled), "depot")

    def test_cleanup_rechecks_the_owner_before_destroy(self):
        def host(request):
            self.assertEqual(request["action"], "status")
            return dict(status="ready", name="pr-1")
        self.assertEqual(m.cleanup(1, REPO, pr, host, NOW, lambda _: False), "kept")

    def test_unknown_identity_state_and_api_failure_fail_closed(self):
        for value in [pr(99), pr(1, "unknown"), pr(1, ended=None), pr(1, repository="foreign/repo")]:
            with self.assertRaises(ValueError):
                m.discover(report(entry("pr-1")), REPO, lambda n: value, NOW)
        def denied(_):
            raise RuntimeError("GitHub denied")
        with self.assertRaises(RuntimeError):
            m.discover(report(entry("pr-1")), REPO, denied, NOW)

    def test_recent_close_and_old_open_preview_are_preserved(self):
        recent = "2026-09-22T06:59:00+00:00"
        ended = m.datetime.datetime.fromisoformat(recent).timestamp()
        self.assertFalse(m.closed(pr(1, ended=recent), 1, REPO, ended + 59))
        self.assertFalse(m.closed(pr(1, "open"), 1, REPO, NOW))

    def test_incomplete_duplicate_or_large_inventory_fails(self):
        for data in [dict(status="swept", dry_run=True), report(entry("pr-1"), entry("pr-1")),
                     report(*[entry("pr-" + str(i)) for i in range(1, 12)])]:
            with self.assertRaises(ValueError):
                m.discover(data, REPO, lambda n: pr(n), NOW)

    def test_reopened_pr_cannot_be_deleted_after_discovery(self):
        calls = []
        def host(request):
            calls.append(request)
            return dict(status="ready", name="pr-1")
        self.assertEqual(m.cleanup(1, REPO, lambda n: pr(n, "open"), host, NOW), "kept")
        self.assertEqual([c["action"] for c in calls], ["status"])

    def test_apply_uses_real_destroy_and_checks_result(self):
        calls = []
        def host(request):
            calls.append(request)
            return dict(status="ready" if request["action"] == "status" else "deleted", name="pr-1")
        self.assertEqual(m.cleanup(1, REPO, lambda n: pr(n), host, NOW), "deleted")
        self.assertEqual(calls[-1], dict(action="destroy", kind="frontend", pr=1))
        with self.assertRaises(ValueError):
            m.cleanup(1, REPO, lambda n: pr(n), lambda _: dict(status="ready", name="pr-1"), NOW)

    def test_absent_and_failed_previews_are_not_destroyed(self):
        self.assertEqual(m.cleanup(1, REPO, lambda n: pr(n), lambda _: dict(status="absent"), NOW), "absent")
        with self.assertRaises(ValueError):
            m.cleanup(1, REPO, lambda n: pr(n), lambda _: dict(status="failed", name="pr-1"), NOW)


if __name__ == "__main__":
    unittest.main()
