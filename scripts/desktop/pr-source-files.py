#!/usr/bin/env python3
"""Capture every unmerged PR's actual changed-file list at its inventoried head."""
import argparse
import concurrent.futures
import csv
import datetime
import json
import pathlib
import subprocess


def api(endpoint):
    return json.loads(subprocess.check_output(["gh", "api", endpoint], text=True))


def inspect(repo, pull):
    rows, page = [], 1
    while True:
        batch = api(f"repos/{repo}/pulls/{pull['number']}/files?per_page=100&page={page}")
        rows.extend({key: row[key] for key in ["filename", "status", "additions", "deletions", "sha"]}
                    for row in batch)
        if len(batch) < 100:
            break
        page += 1
    latest = api(f"repos/{repo}/pulls/{pull['number']}")
    unique_files = len({row["filename"] for row in rows})
    return {"number": pull["number"], "sourceHead": pull["headSha"],
            "observedHead": latest["head"]["sha"],
            "headDrift": pull["headSha"] != latest["head"]["sha"],
            "expectedFiles": latest["changed_files"], "pages": page,
            "uniqueFiles": unique_files,
            "complete": unique_files == latest["changed_files"] and len(rows) < 3000,
            "files": rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", type=pathlib.Path, required=True)
    parser.add_argument("--output", type=pathlib.Path, required=True)
    parser.add_argument("--coverage-prefix", type=pathlib.Path,
                        help="Also export a reviewable TSV and compact per-PR audit JSON")
    args = parser.parse_args()
    snapshot = json.loads(args.snapshot.read_text())
    pulls = [p for p in snapshot["pulls"] if p["mergedAt"] is None]
    results, failures = [], []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        future_map = {pool.submit(inspect, snapshot["repository"], p): p for p in pulls}
        for future in concurrent.futures.as_completed(future_map):
            pull = future_map[future]
            try:
                results.append(future.result())
            except Exception as error:
                failures.append({"number": pull["number"], "errorType": type(error).__name__})
            if (len(results) + len(failures)) % 50 == 0:
                print("PRs inspected:", len(results), "failures:", len(failures), flush=True)
    result = {"repository": snapshot["repository"],
              "capturedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
              "pulls": sorted(results, key=lambda p: p["number"], reverse=True),
              "failures": failures}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n")
    if args.coverage_prefix:
        export_coverage(result, args.coverage_prefix)
    print("PRs inspected:", len(results), "changed files:", sum(len(p["files"]) for p in results),
          "incomplete:", sum(not p["complete"] for p in results), "drift:", sum(p["headDrift"] for p in results),
          "failures:", len(failures))
    raise SystemExit(1 if failures or any(not p["complete"] or p["headDrift"] for p in results) else 0)


def export_coverage(result, prefix):
    """Preserve every file row, including same-path remove/add pairs."""
    prefix.parent.mkdir(parents=True, exist_ok=True)
    audit = {key: value for key, value in result.items() if key != "pulls"}
    audit["pulls"] = []
    with prefix.with_suffix(".tsv").open("w", newline="") as stream:
        writer = csv.writer(stream, delimiter="\t", lineterminator="\n")
        writer.writerow(["PR", "sourceHead", "observedHead", "filename", "status", "additions", "deletions", "blobSha"])
        for pull in result["pulls"]:
            metadata = {key: value for key, value in pull.items() if key != "files"}
            metadata["fileRecords"] = len(pull["files"])
            metadata["disposition"] = "Unreconciled source inventory; not a port-completion claim"
            audit["pulls"].append(metadata)
            for row in pull["files"]:
                writer.writerow([pull["number"], pull["sourceHead"], pull["observedHead"],
                                 row["filename"], row["status"], row["additions"], row["deletions"], row["sha"]])
    prefix.with_suffix(".json").write_text(json.dumps(audit, indent=2) + "\n")


if __name__ == "__main__":
    main()
