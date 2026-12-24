#!/usr/bin/env python3
"""Regenerate Ditto's T3 Code ports from an upstream checkout.

Usage: python3 scripts/t3code/sync.py --upstream <t3code checkout> [--check]
       [--report <file.md>]

src/lib/t3code/UPSTREAM.json is the source of truth:

- `ports` rebuild each local file from its header plus the named upstream
  sections (a `start`..`end` marker range, or a whole top-level
  `describe("<name>"` block). The new upstream revision is written back.
- `vendored` trees (the provider runtime that came through the
  ditto-assistant/ditto-desktop fork) are compared file by file against the
  same relative upstream path and only reported: they carry Ditto changes.

Exit status: 0 = nothing changed, 1 = ports changed (files rewritten, or with
--check only reported), 2 = an upstream marker moved and needs a person.

Run from the repository root. Reads the upstream checkout as data only.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import subprocess
import sys

MANIFEST = pathlib.Path("src/lib/t3code/UPSTREAM.json")


class MarkerError(Exception):
    pass


def extract_range(text: str, start: str, end: str, source: str) -> str:
    i = text.find(start)
    if i < 0:
        raise MarkerError(f"{source}: start marker {start!r} not found")
    j = text.find(end, i + len(start))
    if j < 0:
        raise MarkerError(f"{source}: end marker {end!r} not found")
    return text[i:j].rstrip() + "\n"


def extract_describe(text: str, name: str, source: str) -> str:
    opener = f'describe("{name}"'
    i = text.find("\n" + opener)
    if i < 0 and text.startswith(opener):
        i = -1
    elif i < 0:
        raise MarkerError(f"{source}: describe({name!r}) not found")
    start = i + 1
    nxt = text.find("\ndescribe(", start + len(opener))
    block = text[start:] if nxt < 0 else text[start:nxt]
    return block.rstrip() + "\n"


def build_port(port: dict, upstream: pathlib.Path) -> str:
    header = pathlib.Path(port["header"]).read_text()
    parts = [header]
    for section in port["sections"]:
        src = section["upstream"]
        text = (upstream / src).read_text()
        if "describe" in section:
            body = extract_describe(text, section["describe"], src)
            parts.append(body)
        else:
            body = extract_range(text, section["start"], section["end"], src)
            parts.append(f"// --- upstream: {src} ---\n{body}")
    if port["local"].endswith(".test.ts"):
        return parts[0] + "\n\n".join(p.rstrip() for p in parts[1:]) + "\n"
    return parts[0] + "\n".join(parts[1:])


def sha(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def vendored_drift(local_root: pathlib.Path, upstream: pathlib.Path) -> dict[str, list[str]]:
    drift = {"changed": [], "missing_upstream": [], "same": []}
    for path in sorted(p for p in local_root.rglob("*") if p.is_file()):
        rel = path.relative_to(local_root)
        if rel.name == "LICENSE":
            continue
        other = upstream / rel
        if not other.is_file():
            drift["missing_upstream"].append(str(rel))
        elif sha(other) != sha(path):
            drift["changed"].append(str(rel))
        else:
            drift["same"].append(str(rel))
    return drift


def upstream_revision(upstream: pathlib.Path) -> str:
    out = subprocess.run(
        ["git", "-C", str(upstream), "rev-parse", "HEAD"],
        check=True,
        capture_output=True,
        text=True,
    )
    return out.stdout.strip()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--upstream", required=True, type=pathlib.Path)
    ap.add_argument("--check", action="store_true", help="report only; write nothing")
    ap.add_argument("--report", type=pathlib.Path)
    args = ap.parse_args()

    manifest = json.loads(MANIFEST.read_text())
    revision = upstream_revision(args.upstream)
    lines = [
        f"Upstream: https://github.com/{manifest['repository']}/commit/{revision}",
        f"Previous pin: https://github.com/{manifest['repository']}/commit/{manifest['revision']}",
        f"Compare: https://github.com/{manifest['repository']}/compare/{manifest['revision'][:12]}...{revision[:12]}",
        "",
        "## Ported files",
    ]
    changed: list[str] = []
    status = 0
    for port in manifest["ports"]:
        local = pathlib.Path(port["local"])
        try:
            fresh = build_port(port, args.upstream)
        except (MarkerError, FileNotFoundError) as err:
            lines.append(f"- `{local}`: **needs a person**: {err}")
            status = 2
            continue
        if local.read_text() != fresh:
            changed.append(str(local))
            lines.append(f"- `{local}`: updated from upstream")
            if not args.check:
                local.write_text(fresh)
        else:
            lines.append(f"- `{local}`: unchanged")

    for tree in manifest.get("vendored", []):
        root = pathlib.Path(tree["local"])
        drift = vendored_drift(root, args.upstream)
        lines += [
            "",
            f"## Vendored `{root}` (report only)",
            tree.get("note", ""),
            "",
            f"{len(drift['same'])} identical to upstream, {len(drift['changed'])} differ, "
            f"{len(drift['missing_upstream'])} not in upstream.",
        ]
        if drift["changed"]:
            lines.append("")
            lines.append("<details><summary>Files that differ from upstream</summary>\n")
            lines += [f"- `{p}`" for p in drift["changed"][:200]]
            lines.append("\n</details>")

    if changed and status == 0:
        status = 1
    if (changed or status == 2) and not args.check:
        manifest["revision"] = revision
        MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n")
    elif not changed and status == 0 and not args.check and manifest["revision"] != revision:
        # Nothing we port changed; keep the pin so the next diff stays small.
        manifest["revision"] = revision
        MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n")

    report = "\n".join(lines) + "\n"
    if args.report:
        args.report.write_text(report)
    else:
        sys.stdout.write(report)
    return status


if __name__ == "__main__":
    sys.exit(main())
