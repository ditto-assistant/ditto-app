#!/usr/bin/env python3
"""Install the local-QA config while preserving unrelated checkout settings."""
import argparse
import json
import os
from pathlib import Path
import re
import tempfile

FIELDS = {
    "apiKey": "VITE_FIREBASE_API_KEY",
    "authDomain": "VITE_FIREBASE_AUTH_DOMAIN",
    "projectId": "VITE_FIREBASE_PROJECT_ID",
    "storageBucket": "VITE_FIREBASE_STORAGE_BUCKET",
    "messagingSenderId": "VITE_FIREBASE_MESSAGING_SENDER_ID",
    "appId": "VITE_FIREBASE_APP_ID",
    "measurementId": "VITE_FIREBASE_MEASUREMENT_ID",
}
ENV_FILES = (".env.local", ".env.development.local", ".env.staging.local")


def validate(payload: dict) -> tuple[dict[str, str], str]:
    config = payload.get("firebase", {})
    if payload.get("schema") != "ditto-local-qa-firebase/v1":
        raise ValueError("Unsupported local-QA config schema")
    if config.get("projectId") != "ditto-app-dev":
        raise ValueError("Local-QA config must target ditto-app-dev")
    if config.get("authDomain") != "ditto-app-dev.firebaseapp.com":
        raise ValueError("Unexpected local-QA Firebase auth domain")
    key_id = payload.get("keyId", "")
    if not isinstance(key_id, str) or not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", key_id):
        raise ValueError("Local-QA config is missing a valid key resource ID")
    result = {}
    for field, env_name in FIELDS.items():
        value = config.get(field, "")
        if not isinstance(value, str) or re.search(r"[\x00-\x1f\x7f]", value):
            raise ValueError("Invalid Firebase config value")
        if field != "measurementId" and not value:
            raise ValueError("Incomplete Firebase config")
        result[env_name] = value
    if not re.fullmatch(r"AIza[\w-]{35}", config["apiKey"]):
        raise ValueError("Invalid Firebase browser key format")
    return result, key_id


def merged(contents: str, values: dict[str, str]) -> str:
    lines = []
    for line in contents.splitlines():
        match = re.match(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=", line)
        if not match or match.group(1) not in values:
            lines.append(line)
    return "\n".join(lines).rstrip() + "\n" + "\n".join(
        f"{name}={json.dumps(value)}" for name, value in values.items()
    ) + "\n"


def install(payload: dict, root: Path) -> None:
    values, key_id = validate(payload)
    if any(name in os.environ and os.environ[name] != value for name, value in values.items()):
        raise ValueError("Unset exported VITE_FIREBASE variables before local-QA setup")
    targets = [(root / name, values) for name in ENV_FILES]
    targets.append((root / ".env.firebase", {
        "FIREBASE_LOCAL_QA_API_KEY_ID": key_id,
        "FIREBASE_PROJECT_ID": "ditto-app-dev",
    }))
    # Validate all targets before writing any of them. Never follow env symlinks.
    originals = []
    for target, _ in targets:
        if target.is_symlink() or (target.exists() and not target.is_file()):
            raise ValueError("Refusing a non-regular local environment file")
        originals.append(target.read_text() if target.exists() else "")
    for (target, settings), old in zip(targets, originals):
        fd, temporary = tempfile.mkstemp(prefix=".local-qa-", dir=root)
        try:
            with os.fdopen(fd, "w") as output:
                output.write(merged(old, settings))
            os.replace(temporary, target)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
        print(f"Updated {target.name} (mode 0600)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True)
    args = parser.parse_args()
    try:
        install(json.loads(Path(args.input).read_text()), Path(__file__).resolve().parents[1])
    except ValueError as error:
        raise SystemExit(f"Local-QA setup failed: {error}")
    except (OSError, TypeError, AttributeError):
        raise SystemExit("Invalid local-QA config or environment file; no secret values were printed.")
