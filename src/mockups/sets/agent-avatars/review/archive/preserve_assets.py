"""Preserve this study's scratch assets by content hash; never delete sources."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess

APP = Path(__file__).resolve().parents[6]
REVIEW = Path(__file__).resolve().parents[1]
ARCHIVE = Path(__file__).resolve().parent
MANIFEST = ARCHIVE / 'manifest.json'
EXTENSIONS = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.json', '.py', '.md', '.log', '.txt'}
TEXT = {'.json', '.py', '.md', '.log', '.txt', '.svg'}
EXCLUSIONS = {
    'handoff-file-inventory.txt': 'Operational inventory generated during closeout; not a design asset.',
    'stop-old-avatar-commit.py': 'Obsolete process-control scratch script containing task PIDs; not a design asset.',
}
SECRET = re.compile(rb'(?:sk-[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]+|gh[pousr]_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{25,}|-----BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]{30,}\.)')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check_manifest():
    manifest = json.loads(MANIFEST.read_text())
    for entry in manifest['assets']:
        stored = APP / entry['stored']
        data = stored.read_bytes()
        assert len(data) == entry['bytes'], entry['stored']
        assert digest(data) == entry['sha256'], entry['stored']
    print(json.dumps({'verified_assets': len(manifest['assets']), 'unique_content': len({e['sha256'] for e in manifest['assets']}), 'source_bytes': sum(e['bytes'] for e in manifest['assets']), 'failures': 0}))


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--visualizations-root', type=Path)
parser.add_argument('--check', action='store_true')
args = parser.parse_args()
if args.check:
    check_manifest()
    raise SystemExit(0)

roots = [('app-scratch', APP / '.tmp')]
if args.visualizations_root:
    roots.append(('task-visualizations', args.visualizations_root.resolve()))

tracked = subprocess.check_output(['git', 'ls-files', '-z', '--', str(REVIEW.relative_to(APP))], cwd=APP).decode().split('\0')
existing = {}
for relative in sorted(filter(None, tracked)):
    file = APP / relative
    if file.is_file():
        existing.setdefault(digest(file.read_bytes()), relative)

entries, excluded, copied = [], [], []
for origin, root in roots:
    assert root.is_dir(), str(root)
    for source in sorted(root.rglob('*')):
        if not source.is_file():
            continue
        relative = source.relative_to(root).as_posix()
        if origin == 'app-scratch' and relative in EXCLUSIONS:
            excluded.append({'origin': origin, 'path': relative, 'reason': EXCLUSIONS[relative]})
            continue
        if source.suffix.lower() not in EXTENSIONS:
            raise RuntimeError('Review unclassified source: ' + relative)
        if source.is_symlink():
            raise RuntimeError('Refusing symlink source: ' + relative)
        data = source.read_bytes()
        if source.suffix.lower() in TEXT and SECRET.search(data):
            raise RuntimeError('Possible credential in source: ' + relative)
        checksum = digest(data)
        destination = existing.get(checksum)
        if destination is None:
            target = ARCHIVE / origin / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            destination = target.relative_to(APP).as_posix()
            existing[checksum] = destination
            copied.append(destination)
        entries.append({'origin': origin, 'path': relative, 'stored': destination, 'bytes': len(data), 'sha256': checksum})

manifest = {
    'schema': 1,
    'chat_id': '01a17971-d2ed-7492-ac0d-ab2e9b8643e0',
    'scope': {
        'app-scratch': 'The task app clone .tmp directory, excluding two operational files listed below.',
        'task-visualizations': 'The Codex visualizations directory for this chat.',
    },
    'note': 'Historical captures, drafts and incomplete logs are preserved as evidence, not promoted to verification passes. Existing identical committed bytes are referenced instead of copied.',
    'copied_files': len(copied),
    'copied_bytes': sum((APP / file).stat().st_size for file in copied),
    'excluded': excluded,
    'assets': entries,
}
MANIFEST.write_text(json.dumps(manifest, indent=2) + '\n')
check_manifest()
print(json.dumps({'copied_files': len(copied), 'copied_bytes': manifest['copied_bytes'], 'excluded_operational_files': len(excluded)}))
