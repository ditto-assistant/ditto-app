#!/usr/bin/env python3
"""Reconcile this repository's closed previews through the trusted host controller.

The same small adapter lives in backend and ditto-app so each scheduled job uses
its own read-only GITHUB_TOKEN, without cross-repository credentials. Keep the
adapter and its tests in sync. Discovery is read-only; cleanup performs destroy.
"""
import base64
import datetime
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

REPOSITORIES = {"ditto-assistant/ditto-app": ("pr", "frontend"),
                "ditto-assistant/backend": ("be", "backend")}
MAX_CLEANUP = 10
CLOSE_GRACE = 3600
# ditto-preview-1's tailnet address first. Depot jobs join the omniaura tailnet as
# tag:depot, whose only grant is port 22 on this host (infra
# tailscale/policy.hujson). No public SSH fallback is permitted.
PREVIEW_HOSTS = ("100.95.18.117",)


def preview_address(hosts=PREVIEW_HOSTS, port=22, timeout=5):
    address = hosts[0]
    try:
        socket.create_connection((address, port), timeout=timeout).close()
    except OSError as error:
        raise RuntimeError("Preview SSH requires the omniaura Tailscale network; check the CI join and preview-host ACL") from error
    return address


def closed(pr, number, repository, now):
    if pr.get("number") != number or pr.get("base", {}).get("repo", {}).get("full_name") != repository:
        raise ValueError("Unexpected PR identity")
    if pr.get("state") == "open":
        return False
    if pr.get("state") != "closed" or not pr.get("closed_at"):
        raise ValueError("Unknown PR state")
    ended = datetime.datetime.fromisoformat(pr["closed_at"].replace("Z", "+00:00"))
    if ended.tzinfo is None:
        raise ValueError("Unzoned close time")
    return now - ended.timestamp() >= CLOSE_GRACE


def effective_provider(owner, canary, pr):
    if owner == "depot" and str(pr["number"]) == canary:
        return "github"
    if owner == "github" and any(label["name"] == "depot-preview" for label in pr.get("labels", [])):
        return "depot"
    return owner


def discover(report, repository, get_pr, now, eligible=lambda pr: True):
    prefix, _ = REPOSITORIES[repository]
    if report.get("status") != "swept" or report.get("dry_run") is not True:
        raise ValueError("Expected a read-only controller inventory")
    candidates = []
    seen = set()
    for section in ("planned", "kept", "attention"):
        if not isinstance(report.get(section), list):
            raise ValueError("Incomplete controller inventory")
        for entry in report[section]:
            name = entry.get("name", "")
            match = re.fullmatch(prefix + r"-([1-9][0-9]*)", name)
            if not match:
                continue
            if name in seen:
                raise ValueError("Duplicate preview in inventory")
            seen.add(name)
            if entry.get("status") != "ready":
                print("Needs manual inspection: " + name, file=sys.stderr)
                continue
            number = int(match[1])
            pr = get_pr(number)
            if closed(pr, number, repository, now) and eligible(pr):
                candidates.append(number)
    if len(candidates) > MAX_CLEANUP:
        raise ValueError("Cleanup exceeds 10 previews; inspect the backlog before retrying")
    print(f"Inspected {len(seen)} previews; closed candidates={len(candidates)}", file=sys.stderr)
    return sorted(candidates)


def cleanup(number, repository, get_pr, host, now, eligible=lambda pr: True):
    prefix, kind = REPOSITORIES[repository]
    if type(number) is not int or number <= 0:
        raise ValueError("Invalid preview number")
    # Recheck after waiting for the per-preview job lock. Missing/inaccessible
    # PRs raise, never count as closed. No age-based expiry of open previews.
    status = host(dict(action="status", kind=kind, pr=number))
    pr = get_pr(number)
    if not closed(pr, number, repository, now) or not eligible(pr):
        return "kept"
    if status.get("status") == "absent":
        return "absent"
    if status.get("status") != "ready" or status.get("name") != f"{prefix}-{number}":
        raise ValueError("Preview requires manual recovery")
    result = host(dict(action="destroy", kind=kind, pr=number))
    if result.get("status") != "deleted" or result.get("name") != f"{prefix}-{number}":
        raise ValueError("Controller did not confirm deletion")
    return "deleted"


def main():
    repository = os.environ["GITHUB_REPOSITORY"]
    if repository not in REPOSITORIES:
        raise ValueError("Unsupported repository")
    token = os.environ["GITHUB_TOKEN"]
    if not token:
        raise ValueError("Missing GitHub token")

    def api(route):
        request = urllib.request.Request("https://api.github.com/repos/" + repository + route,
                                         headers={"Authorization": "Bearer " + token,
                                                  "Accept": "application/vnd.github+json"})
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)

    def allowed(pr):
        return True

    # Honor the trusted frontend owner and per-PR overrides. Backend uses
    # its own schedule and does not have a provider switch.
    if repository.endswith("/ditto-app"):
        payload = api("/contents/.github/preview-deployer.json")
        owner = json.loads(base64.b64decode(payload["content"]))["provider"]
        if owner not in ("github", "depot", "paused"):
            raise ValueError("Unknown preview owner")
        provider = os.environ.get("PREVIEW_CLEANUP_PROVIDER", "depot")
        canary = os.environ.get("APP_PREVIEW_CANARY_PR", "")
        if provider not in ("depot", "github"):
            raise ValueError("Invalid scheduled cleanup provider")
        if owner == "depot" and canary and not re.fullmatch(r"[1-9][0-9]*", canary):
            raise ValueError("Invalid scheduled cleanup canary")

        def allowed(pr):
            return effective_provider(owner, canary, pr) == provider

        if owner == "paused" or (owner == "depot" and provider == "github" and not canary):
            if sys.argv[1] == "discover":
                with open(os.environ["GITHUB_OUTPUT"], "a") as output:
                    output.write("previews=[]\n")
            print("Scheduled frontend cleanup skipped: owner=" + owner)
            return

    with tempfile.TemporaryDirectory(prefix="scheduled-preview-cleanup-") as directory:
        key = Path(directory) / "key"
        key.write_text(os.environ["PREVIEW_SSH_KEY"] + "\n")
        key.chmod(0o600)
        known_hosts = Path(os.environ["PREVIEW_KNOWN_HOSTS"]).resolve(strict=True)
        address = preview_address()
        print("Preview host: " + address + " (tailnet)",
              file=sys.stderr)

        def host(request):
            result = subprocess.run([
                "ssh", "-i", str(key), "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=15", "-o", "StrictHostKeyChecking=yes",
                "-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=20",
                "-o", "UserKnownHostsFile=" + str(known_hosts), "deploy@" + address,
                "sudo -n /usr/bin/python3 /opt/ditto/preview/previewctl.py"],
                input=json.dumps(request), text=True, stdout=subprocess.PIPE,
                check=True, timeout=1800)
            return json.loads(result.stdout)

        get_pr = lambda number: api("/pulls/" + str(number))
        if sys.argv[1] == "discover":
            report = host(dict(action="sweep", dry_run=True))
            candidates = discover(report, repository, get_pr, time.time(), allowed)
            with open(os.environ["GITHUB_OUTPUT"], "a") as output:
                output.write("previews=" + json.dumps(candidates) + "\n")
        elif sys.argv[1] == "cleanup":
            number = int(os.environ["PREVIEW_NUMBER"])
            result = cleanup(number, repository, get_pr, host, time.time(), allowed)
            print(f"Preview {number}: {result}")
            if result in ("deleted", "absent") and os.environ.get("GITHUB_OUTPUT"):
                with open(os.environ["GITHUB_OUTPUT"], "a") as output:
                    output.write("reconcile_accounts=true\n")
        else:
            raise ValueError("Expected discover or cleanup")


if __name__ == "__main__":
    main()
