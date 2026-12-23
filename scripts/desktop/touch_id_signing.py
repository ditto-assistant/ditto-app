"""Narrow opt-in for device-bound WebAuthn credentials in signed Ditto.app."""
import datetime
import os
import pathlib
import plistlib
import subprocess
import sys

TEAM = "HS4W876DT9"
APP_ID = TEAM + ".ai.omniaura.ditto.desktop"
GROUP = APP_ID + ".webauthn"
ACCESS = {
    "com.apple.application-identifier": APP_ID,
    "com.apple.developer.team-identifier": TEAM,
    "keychain-access-groups": [GROUP],
}


def validate(profile, group):
    rights = profile.get("Entitlements", {})
    groups = rights.get("keychain-access-groups")
    expiry = profile.get("ExpirationDate")
    if not (
        group == GROUP
        and profile.get("TeamIdentifier") == [TEAM]
        and profile.get("ProvisionsAllDevices") is True
        and isinstance(expiry, datetime.datetime)
        and expiry > datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
        and rights.get("com.apple.application-identifier") == APP_ID
        and rights.get("com.apple.developer.team-identifier") == TEAM
        and not rights.get("com.apple.security.get-task-allow")
        and isinstance(groups, list)
        and (GROUP in groups or TEAM + ".*" in groups)
    ):
        raise ValueError(
            "Expected a current Ditto Developer ID profile authorizing the dedicated WebAuthn group"
        )


def main(action, path, target):
    profile = subprocess.check_output(["/usr/bin/security", "cms", "-D", "-i", path])
    validate(plistlib.loads(profile), os.environ["DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP"])
    base = pathlib.Path(__file__).resolve().parents[2] / "desktop/entitlements.mac.plist"
    expected = dict(plistlib.loads(base.read_bytes()), **ACCESS)
    if action == "stage":
        pathlib.Path(target).write_bytes(plistlib.dumps(expected))
    elif action == "verify":
        signed = subprocess.check_output(
            ["/usr/bin/codesign", "-d", "--entitlements", "-", "--xml", target]
        )
        if plistlib.loads(signed) != expected:
            raise ValueError("Unexpected Touch ID app entitlements")
    else:
        raise ValueError("Unknown signing action")


if __name__ == "__main__":
    main(*sys.argv[1:])
