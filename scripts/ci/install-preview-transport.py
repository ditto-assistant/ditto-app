#!/usr/bin/env python3
"""Install a job-local, pinned SSH route for current and old preview PR heads."""
import argparse
import json
import os
from pathlib import Path
import shutil
import socket

TAILNET_HOST = '100.95.18.117'
# Public IPs are legacy CLI aliases to rewrite, never connection fallbacks.
HOSTS = (TAILNET_HOST, '65.109.79.83')
LEGACY_HOSTS = ('100.119.209.6', '88.99.56.60')
HOST_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIL82tQakuFFMBj/l6ZYf3e+U/1SdBlvCOD828g7GsF12'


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
    try:
        with socket.create_connection((TAILNET_HOST, 22), timeout=3):
            address = TAILNET_HOST
    except OSError as error:
        raise RuntimeError("Preview SSH requires the omniaura Tailscale network; public SSH is closed") from error
    executable = shutil.which('ssh')
    if not executable:
        raise RuntimeError('OpenSSH is required')
    install(args.output.resolve(), executable, address)
    with open(os.environ['GITHUB_PATH'], 'a') as target:
        target.write(str(args.output.resolve()) + '\n')
    print('Preview SSH route: current and legacy heads -> ' + address)


if __name__ == '__main__':
    main()
