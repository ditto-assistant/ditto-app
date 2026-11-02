#!/usr/bin/env python3
import argparse
import json
import os
from pathlib import Path


ALLOWED_ENV_FILES = {
    ".env.firebase",
    ".env.development.local",
    ".env.local",
}

DEFAULT_ENV_FILES = [
    ".env.firebase",
    ".env.development.local",
    ".env.local",
]


def die(message: str) -> None:
    raise SystemExit(f"ERROR: {message}")


def repo_root() -> Path:
    return Path(__file__).resolve().parents[1]


def validate_env_file_name(name: str) -> None:
    if name not in ALLOWED_ENV_FILES:
        allowed = ", ".join(sorted(ALLOWED_ENV_FILES))
        die(f"unsupported env file {name!r}; allowed files: {allowed}")


def pack(args: argparse.Namespace) -> None:
    root = Path(args.source_dir).expanduser().resolve()
    if not root.is_dir():
        die(f"source directory does not exist: {root}")

    files: dict[str, str] = {}

    for name in args.files:
        validate_env_file_name(name)
        path = root / name
        if not path.is_file():
            if args.required:
                die(f"{name} does not exist")
            continue
        files[name] = path.read_text(encoding="utf-8")

    if not files:
        die("no env files found to upload")

    payload = {
        "schema": "ditto-app-dev-env/v1",
        "files": files,
    }
    Path(args.output).write_text(
        json.dumps(payload, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    os.chmod(args.output, 0o600)


def unpack(args: argparse.Namespace) -> None:
    root = repo_root()
    payload = json.loads(Path(args.input).read_text(encoding="utf-8"))

    if payload.get("schema") != "ditto-app-dev-env/v1":
        die("unsupported secret payload schema")

    files = payload.get("files")
    if not isinstance(files, dict):
        die("secret payload must contain a files object")

    for name, contents in files.items():
        validate_env_file_name(name)
        if not isinstance(contents, str):
            die(f"secret payload file {name!r} must be a string")

        path = root / name
        path.write_text(contents, encoding="utf-8")
        os.chmod(path, 0o600)
        print(f"Wrote {name}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Pack or unpack Ditto app local env files for GCP Secret Manager."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    pack_parser = subparsers.add_parser("pack")
    pack_parser.add_argument("--output", required=True)
    pack_parser.add_argument("--source-dir", default=str(repo_root()))
    pack_parser.add_argument("--required", action="store_true")
    pack_parser.add_argument("files", nargs="*", default=DEFAULT_ENV_FILES)
    pack_parser.set_defaults(func=pack)

    unpack_parser = subparsers.add_parser("unpack")
    unpack_parser.add_argument("--input", required=True)
    unpack_parser.set_defaults(func=unpack)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
