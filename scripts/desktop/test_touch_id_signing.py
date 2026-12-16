import datetime
import os
import pathlib
import plistlib
import tempfile
import unittest
from unittest.mock import patch

from touch_id_signing import ACCESS, GROUP, TEAM, main, validate


class TouchIDSigning(unittest.TestCase):
    def setUp(self):
        self.profile = {
            "Entitlements": ACCESS.copy(),
            "TeamIdentifier": [TEAM],
            "ProvisionsAllDevices": True,
            "ExpirationDate": datetime.datetime(2100, 1, 1),
        }

    def test_only_exact_group_requested(self):
        validate(self.profile, GROUP)
        self.profile["Entitlements"]["keychain-access-groups"] = [TEAM + ".*"]
        validate(self.profile, GROUP)
        self.assertEqual(ACCESS["keychain-access-groups"], [GROUP])
        with self.assertRaises(ValueError):
            validate(self.profile, TEAM + ".*")

    @patch.dict(os.environ, DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP=GROUP)
    @patch("touch_id_signing.subprocess.check_output")
    def test_verify_signed_entitlements(self, run):
        profile = plistlib.dumps(self.profile)
        with tempfile.TemporaryDirectory() as directory:
            target = pathlib.Path(directory) / "entitlements.plist"
            run.return_value = profile
            main("stage", "profile", target)
            signed = target.read_bytes()
        run.side_effect = [profile, signed]
        main("verify", "profile", "Ditto.app")
        drift = plistlib.loads(signed)
        drift["keychain-access-groups"].append(TEAM + ".other")
        run.side_effect = [profile, plistlib.dumps(drift)]
        with self.assertRaises(ValueError):
            main("verify", "profile", "Ditto.app")

    def test_invalid_profiles(self):
        for change in [
            {"TeamIdentifier": ["OTHER"]},
            {"ProvisionsAllDevices": False},
            {"ExpirationDate": None},
            {"ExpirationDate": datetime.datetime(2001, 1, 1)},
        ]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate({**self.profile, **change}, GROUP)
        for key, value in [
            ("com.apple.application-identifier", TEAM + ".other"),
            ("com.apple.developer.team-identifier", "OTHER"),
            ("com.apple.security.get-task-allow", True),
            ("keychain-access-groups", ["*"]),
            ("keychain-access-groups", GROUP),
        ]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                validate({**self.profile, "Entitlements": {**ACCESS, key: value}}, GROUP)


if __name__ == "__main__":
    unittest.main()
