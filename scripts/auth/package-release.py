#!/usr/bin/env python3
"""Package an already-built auth target; never read the repository environment."""

import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import tarfile


def package_release(auth_root: Path, output: Path, build: dict) -> dict:
    if not re.fullmatch(r"[0-9a-f]{40}", build["source_commit"]):
        raise ValueError("source commit must be a full reviewed SHA")
    if build["source_ci_provider"] not in ("github", "depot"):
        raise ValueError("unsupported CI provider")
    for key in ("source_run_id", "source_workflow_id", "source_job_id", "source_artifact_id"):
        if key in build and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}", build[key]):
            raise ValueError("invalid CI provenance identifier")
    if build["source_ci_provider"] == "github" and not build["source_run_id"].isdigit():
        raise ValueError("GitHub provenance requires its real numeric run ID")
    if "source_archive_sha256" in build and not re.fullmatch(r"[0-9a-f]{64}", build["source_archive_sha256"]):
        raise ValueError("invalid upstream artifact archive digest")
    files = {}
    for tree in ("client", "server"):
        source = auth_root / "dist" / tree
        if not source.is_dir() or source.is_symlink():
            raise ValueError("built client and server directories are required")
        for path in sorted(source.rglob("*")):
            if path.is_symlink():
                raise ValueError("bundle symlinks are forbidden")
            relative = path.relative_to(auth_root / "dist")
            if any(part.startswith(".") for part in relative.parts) or path.suffix == ".map":
                continue
            if path.is_file():
                files[relative.as_posix()] = path.read_bytes()
    if "server/node.js" not in files:
        raise ValueError("the built Node entry is missing")
    package_path = auth_root / "package.json"
    if package_path.is_symlink():
        raise ValueError("package metadata symlinks are forbidden")
    files["package.json"] = package_path.read_bytes()
    package = json.loads(files["package.json"])
    if package.get("name") != "@heyditto/auth" or package.get("type") != "module" or package.get("private") is not True:
        raise ValueError("package metadata must describe the private ESM auth target")
    files["build.json"] = (json.dumps(build, sort_keys=True, indent=2) + "\n").encode()
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("wb") as destination:
        with gzip.GzipFile(filename="", mode="wb", fileobj=destination, mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode="w", format=tarfile.PAX_FORMAT) as archive:
                for name, data in sorted(files.items()):
                    member = tarfile.TarInfo(name)
                    member.size = len(data)
                    member.mode = 0o444
                    member.mtime = 0
                    archive.addfile(member, io.BytesIO(data))
    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    manifest = {
        "schema": 1,
        "archive": output.name,
        "archive_sha256": digest,
        "file_count": len(files),
        "files": {name: hashlib.sha256(data).hexdigest() for name, data in sorted(files.items())},
        "build": build,
    }
    output.with_suffix(output.suffix + ".json").write_text(json.dumps(manifest, indent=2) + "\n")
    output.with_suffix(output.suffix + ".sha256").write_text(digest + "  " + output.name + "\n")
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--auth-root", type=Path, default=Path("apps/auth"))
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--source-commit", required=True)
    parser.add_argument("--ci-provider", choices=("github", "depot"), required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--workflow-id")
    parser.add_argument("--job-id")
    parser.add_argument("--artifact-id")
    parser.add_argument("--source-archive-sha256")
    args = parser.parse_args()
    build = {
        "schema": 1,
        "source_repository": "ditto-assistant/ditto-app",
        "source_commit": args.source_commit,
        "source_ci_provider": args.ci_provider,
        "source_run_id": args.run_id,
    }
    for key in ("workflow", "job", "artifact"):
        value = getattr(args, key + "_id")
        if value:
            build["source_" + key + "_id"] = value
    if args.source_archive_sha256:
        build["source_archive_sha256"] = args.source_archive_sha256
    print(json.dumps(package_release(args.auth_root, args.output, build), sort_keys=True))


if __name__ == "__main__":
    main()
