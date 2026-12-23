#!/usr/bin/env python3
"""Install a job-local, pinned SSH route for current and old preview PR heads."""
import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time

TAILNET_HOST = '100.95.18.117'
# Public IPs are legacy CLI aliases to rewrite, never connection fallbacks.
HOSTS = (TAILNET_HOST, '65.109.79.83')
LEGACY_HOSTS = ('100.119.209.6', '88.99.56.60')
HOST_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIL82tQakuFFMBj/l6ZYf3e+U/1SdBlvCOD828g7GsF12'
ATTEMPTS = 12
CONNECT_TIMEOUT = 3
RETRY_DELAY = 5


def diagnose():
    """Print a small allowlist of network state, never command output or credentials."""
    for name, command in (
        ('route', ['ip', '-j', 'route', 'get', TAILNET_HOST]),
        ('tailscale', ['tailscale', 'status', '--json']),
    ):
        try:
            result = subprocess.run(command, capture_output=True, text=True, timeout=2, check=True)
            data = json.loads(result.stdout)
            if name == 'route':
                details = {'interface': data[0].get('dev')} if data else {}
            else:
                peer = next((p for p in (data.get('Peer') or {}).values()
                             if TAILNET_HOST in (p.get('TailscaleIPs') or [])), {})
                details = {'backend': data.get('BackendState'), 'peer_online': peer.get('Online'),
                           'peer_active': peer.get('Active')}
            print(f'Preview SSH diagnostic {name}: {json.dumps(details)}', file=sys.stderr)
        except (OSError, subprocess.SubprocessError, ValueError, TypeError, KeyError, IndexError, AttributeError):
            print(f'Preview SSH diagnostic {name}: unavailable', file=sys.stderr)


def wait_for_tailnet():
    start = time.monotonic()
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with socket.create_connection((TAILNET_HOST, 22), timeout=CONNECT_TIMEOUT):
                if attempt > 1:
                    print(f'Preview SSH reachable on attempt {attempt} after {time.monotonic() - start:.1f}s')
                return
        except OSError as error:
            print(f'Preview SSH attempt {attempt}/{ATTEMPTS} failed '
                  f'({type(error).__name__}, errno={error.errno}); elapsed {time.monotonic() - start:.1f}s',
                  file=sys.stderr)
            if attempt == ATTEMPTS:
                diagnose()
                raise RuntimeError('Preview SSH requires the omniaura Tailscale network; public SSH is closed') from error
            time.sleep(RETRY_DELAY)


def install(directory, executable, address):
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    directory.chmod(0o700)
    known = directory / 'known_hosts'
    known.write_text(address + ' ' + HOST_KEY + '\n')
    # The executable and keys come from the trusted workflow's base ref,
    # before checkout switches to the candidate head. Never touch ~/.ssh.
    wrapper = '''#!/usr/bin/env python3
import os, sys
args=sys.argv[1:]
targets=TARGETS
if any(arg in targets for arg in args):
    args=[DEST if arg in targets else arg for arg in args]
    args=['-o','StrictHostKeyChecking=yes','-o',KNOWN,'-o',ALIAS,*args]
os.execv(EXECUTABLE,[EXECUTABLE,*args])
'''
    for token, value in {
        'TARGETS': ['deploy@' + host for host in HOSTS + LEGACY_HOSTS],
        'DEST': 'deploy@' + address,
        'KNOWN': 'UserKnownHostsFile=' + str(known),
        'ALIAS': 'HostKeyAlias=' + address,
        'EXECUTABLE': executable,
    }.items():
        wrapper = wrapper.replace(token, repr(value))
    entry = directory / 'ssh'
    entry.write_text(wrapper)
    entry.chmod(0o755)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    address = TAILNET_HOST
    wait_for_tailnet()
    executable = shutil.which('ssh')
    if not executable:
        raise RuntimeError('OpenSSH is required')
    install(args.output.resolve(), executable, address)
    with open(os.environ['GITHUB_PATH'], 'a') as target:
        target.write(str(args.output.resolve()) + '\n')
    print('Preview SSH route: current and legacy heads -> ' + address)


if __name__ == '__main__':
    main()
