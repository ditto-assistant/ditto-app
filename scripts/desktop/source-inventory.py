#!/usr/bin/env python3
"""Read-only paginated migration inventory. Metadata only; never stores patches or tokens."""
import argparse
import datetime
import json
import pathlib
import subprocess


def api(endpoint):
    return json.loads(subprocess.check_output(["gh", "api", endpoint], text=True))


def capture(repo):
    result = {"repository": f"ditto-assistant/{repo}",
              "capturedAt": datetime.datetime.now(datetime.timezone.utc).isoformat()}
    endpoints = {"branches": "branches?per_page=100",
                 "pulls": "pulls?state=all&per_page=100&sort=created&direction=desc"}
    for collection, endpoint in endpoints.items():
        rows, page = [], 1
        while True:
            batch = api(f"repos/ditto-assistant/{repo}/{endpoint}&page={page}")
            if collection == "branches":
                rows.extend({"name": b["name"], "sha": b["commit"]["sha"]} for b in batch)
            else:
                rows.extend({
                    "number": p["number"], "title": p["title"], "state": p["state"],
                    "draft": p["draft"], "mergedAt": p.get("merged_at"),
                    "updatedAt": p["updated_at"], "head": p["head"]["ref"],
                    "headSha": p["head"]["sha"],
                    "headRepo": p["head"]["repo"]["full_name"] if p["head"]["repo"] else None,
                    "base": p["base"]["ref"], "baseSha": p["base"]["sha"],
                    "author": p["user"]["login"], "url": p["html_url"],
                } for p in batch)
            if len(batch) < 100:
                break
            page += 1
        identities = [row["name" if collection == "branches" else "number"] for row in rows]
        if len(identities) != len(set(identities)):
            raise RuntimeError("Inventory moved during pagination; repeat capture before trusting coverage")
        result[collection] = rows
        result[collection + "Pages"] = page
        print(repo, collection, len(rows), "pages", page, flush=True)
    return result


def compare(previous, current):
    changes = []
    for collection, identity, fields in [
        ("branches", "name", ["sha"]),
        ("pulls", "number", ["headSha", "state", "draft", "mergedAt", "base"]),
    ]:
        old = {row[identity]: row for row in previous[collection]}
        new = {row[identity]: row for row in current[collection]}
        for key in old.keys() | new.keys():
            if key not in old or key not in new or any(old[key][f] != new[key][f] for f in fields):
                changes.append({"collection": collection, "identity": key,
                                "previous": old.get(key), "current": new.get(key)})
    return changes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=pathlib.Path, required=True)
    parser.add_argument("--compare", type=pathlib.Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    all_changes = {}
    for repo in ["ditto-desktop", "ditto-app"]:
        current = capture(repo)
        (args.output / f"{repo}.json").write_text(json.dumps(current, indent=2) + "\n")
        if args.compare:
            previous = json.loads((args.compare / f"{repo}.json").read_text())
            all_changes[repo] = compare(previous, current)
    if args.compare:
        (args.output / "drift.json").write_text(json.dumps(all_changes, indent=2) + "\n")
        count = sum(map(len, all_changes.values()))
        print("Source changes requiring reconciliation:", count)
        raise SystemExit(1 if count else 0)


if __name__ == "__main__":
    main()
