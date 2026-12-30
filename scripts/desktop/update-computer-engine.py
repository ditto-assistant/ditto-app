"""Update only the pinned macOS engine version and its release asset digest."""
import json
import re
import sys
from pathlib import Path


TAG = r"cua-driver-rs-v([0-9]+\.[0-9]+\.[0-9]+)"


def newest(releases):
    """The repository releases many projects and marks every engine release as a
    prerelease, so "latest" never names one. Pick the highest engine version."""
    engine = [item for item in releases
              if re.fullmatch(TAG, item["tag_name"]) and not item["draft"]]
    if not engine:
        raise ValueError("No cua-driver release found")
    return max(engine, key=lambda item: tuple(
        map(int, re.fullmatch(TAG, item["tag_name"])[1].split("."))))


def update(source, release):
    match = re.fullmatch(TAG, release["tag_name"])
    if not match or release["draft"]:
        raise ValueError("Expected a published cua-driver release")
    version = match[1]
    current, = re.findall(r'^const version = "([0-9.]+)"$', source, re.M)
    digest, = re.findall(r'const sha256 =\s*"([0-9a-f]{64})"', source)
    asset, = [item for item in release["assets"]
              if item["name"] == f"cua-driver-rs-{version}-darwin-universal-binary.tar.gz"]
    checksum = asset["digest"]
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", checksum or ""):
        raise ValueError("Missing release SHA-256")
    if version == current:
        if checksum != "sha256:" + digest:
            raise ValueError("Existing release digest changed")
        return source, None
    if tuple(map(int, version.split("."))) <= tuple(map(int, current.split("."))):
        raise ValueError("Refusing downgrade")
    return source.replace(f'const version = "{current}"', f'const version = "{version}"').replace(
        digest, checksum[7:]), version


if __name__ == "__main__":
    target = Path(__file__).with_name("build-computer-sidecar.mjs")
    updated, bump = update(target.read_text(), newest(json.load(sys.stdin)))
    if bump:
        target.write_text(updated)
        print(f"version={bump}")
