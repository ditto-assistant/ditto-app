import json
from pathlib import Path

root = Path(__file__).parent
review = root.parents[1] / 'src/mockups/sets/agent-avatars/review'
for filename in ['size-checks', 'motion-check', 'phone-checks', 'reduced-checks']:
    data = json.loads((root / f'{filename}.json').read_text())
    (review / f'app-{filename}.json').write_text(json.dumps(data, indent=2) + '\n')
print('Saved four browser observation records')
