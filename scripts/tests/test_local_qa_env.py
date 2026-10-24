import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

SCRIPT_DIR = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("local_qa_env", SCRIPT_DIR / "local-qa-env.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def fixture():
    return {
        "schema": "ditto-local-qa-firebase/v1",
        "keyId": "236b8189-0ace-4da8-931d-5b630f71f121",
        "firebase": {
            "apiKey": "AIza" + "a" * 35,
            "authDomain": "ditto-app-dev.firebaseapp.com",
            "projectId": "ditto-app-dev",
            "storageBucket": "ditto-app-dev.appspot.com",
            "messagingSenderId": "22790208601",
            "appId": "1:22790208601:web:test",
        },
    }


class LocalQAEnvTest(unittest.TestCase):
    def test_overrides_all_local_modes_preserving_other_config_and_key_selectors(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in MODULE.ENV_FILES:
                (root / name).write_text('VITE_API_BASE_URL=http://localhost:3400\nexport VITE_FIREBASE_API_KEY=old\nVITE_FIREBASE_API_KEY=duplicate\n')
            (root / '.env.firebase').write_text('FIREBASE_DEV_API_KEY_NAME="old locked key"\nFIREBASE_PROD_API_KEY_ID=unchanged\n')
            log = io.StringIO()
            with redirect_stdout(log):
                MODULE.install(fixture(), root)
            for name in MODULE.ENV_FILES:
                contents = (root / name).read_text()
                self.assertIn('VITE_API_BASE_URL=http://localhost:3400', contents)
                self.assertEqual(contents.count('VITE_FIREBASE_API_KEY='), 1)
                self.assertIn(fixture()['firebase']['apiKey'], contents)
                self.assertEqual((root / name).stat().st_mode & 0o777, 0o600)
            self.assertIn('FIREBASE_DEV_API_KEY_NAME="old locked key"', (root / '.env.firebase').read_text())
            self.assertIn('FIREBASE_PROD_API_KEY_ID=unchanged', (root / '.env.firebase').read_text())
            self.assertNotIn(fixture()['firebase']['apiKey'], log.getvalue())
            before = {p.name: p.read_bytes() for p in root.iterdir()}
            with redirect_stdout(log):
                MODULE.install(fixture(), root)
            self.assertEqual(before, {p.name: p.read_bytes() for p in root.iterdir()})

    def test_invalid_config_never_touches_existing_files(self):
        for field, value in [('projectId', 'other-project'), ('apiKey', 'secret\nINJECTED=true'), ('authDomain', 'example.com')]:
            with self.subTest(field=field), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                target = root / '.env.local'
                target.write_text('KEEP=true\n')
                payload = fixture()
                payload['firebase'][field] = value
                with self.assertRaises(ValueError):
                    MODULE.install(payload, root)
                self.assertEqual(target.read_text(), 'KEEP=true\n')
                self.assertEqual(len(list(root.iterdir())), 1)

    def test_symlink_rejected_before_any_file_changes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / '.env.local').write_text('KEEP=true\n')
            (root / '.env.staging.local').symlink_to(root / '.env.local')
            with self.assertRaises(ValueError):
                MODULE.install(fixture(), root)
            self.assertEqual((root / '.env.local').read_text(), 'KEEP=true\n')

    def test_exported_old_key_fails_instead_of_silently_overriding_new_files(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {'VITE_FIREBASE_API_KEY': 'old'}):
            with self.assertRaises(ValueError):
                MODULE.install(fixture(), Path(directory))
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_invalid_utf8_in_later_file_preserves_every_original(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / '.env.local').write_text('KEEP=true\n')
            (root / '.env.development.local').write_text('VITE_FIREBASE_API_KEY=old\n')
            (root / '.env.staging.local').write_bytes(b'\xff')
            before = {p.name: p.read_bytes() for p in root.iterdir()}
            with self.assertRaises(UnicodeDecodeError):
                MODULE.install(fixture(), root)
            self.assertEqual(before, {p.name: p.read_bytes() for p in root.iterdir()})

    def test_failed_gcloud_account_lookup_prints_sign_in_guidance(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fake = root / 'gcloud'
            fake.write_text('#!/usr/bin/env bash\nexit 1\n')
            fake.chmod(0o700)
            env = {**os.environ, 'PATH': str(root) + ':' + os.environ['PATH']}
            env.pop('DITTO_LOCAL_QA_ACCOUNT', None)
            result = subprocess.run(['bash', str(SCRIPT_DIR / 'setup-local-qa.sh')], env=env, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('gcloud auth login YOUR_NAME@omniaura.ai', result.stderr)

    def test_shell_fetches_only_named_secret_with_scoped_company_account(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            scripts = root / 'scripts'
            scripts.mkdir()
            for name in ['setup-local-qa.sh', 'local-qa-env.py']:
                (scripts / name).write_bytes((SCRIPT_DIR / name).read_bytes())
            fake = root / 'gcloud'
            fake.write_text('#!/usr/bin/env python3\nimport json, os, sys\nopen(os.environ["TRACE"], "w").write(json.dumps(sys.argv[1:]))\nprint(open(os.environ["QA_FIXTURE_FILE"]).read())\n')
            fake.chmod(0o700)
            payload_file = root / 'payload.json'
            payload_file.write_text(json.dumps(fixture()))
            env = {**os.environ, 'PATH': str(root) + ':' + os.environ['PATH'], 'DITTO_LOCAL_QA_ACCOUNT': 'developer@omniaura.ai', 'QA_FIXTURE_FILE': str(payload_file), 'TRACE': str(root / 'trace')}
            result = subprocess.run(['bash', str(scripts / 'setup-local-qa.sh')], env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            arguments = json.loads((root / 'trace').read_text())
            self.assertIn('--secret=ditto-app-local-qa-firebase', arguments)
            self.assertIn('--project=ditto-app-dev', arguments)
            self.assertIn('--account=developer@omniaura.ai', arguments)
            self.assertNotIn(fixture()['firebase']['apiKey'], result.stdout + result.stderr)
            self.assertTrue((root / '.env.staging.local').exists())
            env['DITTO_LOCAL_QA_ACCOUNT'] = 'developer@example.com'
            result = subprocess.run(['bash', str(scripts / 'setup-local-qa.sh')], env=env, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)


if __name__ == '__main__':
    unittest.main()
