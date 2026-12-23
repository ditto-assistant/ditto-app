"""Update only the pinned macOS engine version and its release asset digest."""
import json
import re
import sys
from pathlib import Path


def update(source, release):
    tag = release["tag_name"]
    match = re.fullmatch(r"cmux-cua-v([0-9]+\.[0-9]+\.[0-9]+)", tag)
    if not match or release["draft"] or release["prerelease"]:
        raise ValueError("Expected a stable cmux-cua release")
    version = match[1]
    current, = re.findall(r'^const version = "([0-9.]+)"$', source, re.M)
    digest, = re.findall(r'const sha256 =\s*"([0-9a-f]{64})"', source)
    asset, = [item for item in release["assets"]
              if item["name"] == f"cmux-cua-{version}-darwin-universal-unsigned-binary.tar.gz"]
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
    updated, bump = update(target.read_text(), json.load(sys.stdin))
    if bump:
        target.write_text(updated)
        print(f"version={bump}")
