#!/usr/bin/env python3
"""Reject undocumented edits or missing files in the bounded source ports."""
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parents[2]
inspected = 0
failures = []
for manifest in sorted((root / "docs/desktop-migration/sources").glob("*port.json")):
    for row in json.loads(manifest.read_text()):
        destination = root / row["destination"]
        inspected += 1
        if row.get("excluded"):
            # A deliberate removal keeps its provenance row; the file must stay gone.
            if destination.exists() or destination.is_symlink():
                failures.append(f"excluded but present: {row['destination']}")
            continue
        if not destination.is_file() or destination.is_symlink():
            failures.append(f"missing or symlink: {row['destination']}")
            continue
        actual = hashlib.sha256(destination.read_bytes()).hexdigest()
        if actual != row["destinationSha256"]:
            failures.append(f"unrecorded edit: {row['destination']}")
        original = row.get("sourceSha256", row.get("sha256", row.get("upstreamSha256")))
        if actual != original and not row.get("adaptation"):
            failures.append(f"missing adaptation: {row['destination']}")
print(f"Source entries inspected: {inspected}; failures: {len(failures)}")
for failure in failures:
    print(failure)
raise SystemExit(1 if failures or not inspected else 0)
