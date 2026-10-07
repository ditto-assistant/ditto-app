import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location('transport', Path(__file__).with_name('install-preview-transport.py'))
transport = importlib.util.module_from_spec(spec)
spec.loader.exec_module(transport)


class PreviewTransport(unittest.TestCase):
    def test_reused_directory_is_private(self):
        with tempfile.TemporaryDirectory() as scratch:
            directory = Path(scratch) / 'shim'
            directory.mkdir(mode=0o777)
            directory.chmod(0o777)
            transport.install(directory, '/usr/bin/ssh', transport.TAILNET_HOST)
            self.assertEqual(directory.stat().st_mode & 0o777, 0o700)

    def test_tailnet_failure_never_falls_back_to_public_ssh(self):
        with mock.patch('sys.argv', ['transport', '--output', '/tmp/unused-transport']), \
             mock.patch.object(transport.socket, 'create_connection', side_effect=OSError('tailnet unavailable')) as connect, \
             mock.patch.object(transport, 'install') as install:
            with self.assertRaisesRegex(RuntimeError, 'Tailscale'):
                transport.main()
            connect.assert_called_once_with((transport.TAILNET_HOST, 22), timeout=3)
            install.assert_not_called()

    def test_current_and_legacy_requests_use_new_host_and_trusted_pin(self):
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch)
            real = root / 'real-ssh'
            real.write_text('#!/usr/bin/env python3\nimport json,sys\nprint(json.dumps(sys.argv[1:]))\n')
            real.chmod(0o755)
            transport.install(root / 'shim', str(real), transport.HOSTS[0])
            for host in transport.HOSTS + transport.LEGACY_HOSTS:
                args = json.loads(subprocess.check_output([str(root / 'shim/ssh'), '-i', '/tmp/key', '-o', 'UserKnownHostsFile=/old-pin', 'deploy@' + host, 'sudo controller'], text=True))
                self.assertEqual(args[:2], ['-o', 'StrictHostKeyChecking=yes'])
                self.assertIn('UserKnownHostsFile=' + str(root / 'shim/known_hosts'), args[:6])
                self.assertEqual(args[-2], 'deploy@' + transport.HOSTS[0])
                self.assertNotIn('deploy@' + host, args if host != transport.HOSTS[0] else [])
            self.assertIn(transport.HOST_KEY, (root / 'shim/known_hosts').read_text())
            original = ['deploy@195.201.110.230', 'status']
            self.assertEqual(json.loads(subprocess.check_output([str(root / 'shim/ssh'), *original], text=True)), original)


if __name__ == '__main__':
    unittest.main()
