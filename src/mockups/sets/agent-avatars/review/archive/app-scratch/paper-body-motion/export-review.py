import json
from itertools import groupby
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).parent
review = root.parents[1] / 'src/mockups/sets/agent-avatars/review'
visuals = Path('/Users/peyton/.codex/visualizations/2026/10/26/01a17971-d2ed-7492-ac0d-ab2e9b8643e0')
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 18)
source = json.loads((root / 'recording-final.json').read_text())
frames, durations = [], []
for name, group in groupby(source, key=lambda row: row['name']):
    group = list(group)
    for index, row in enumerate(group):
        frame = Image.new('RGB', (420, 312), '#111216')
        draw = ImageDraw.Draw(frame)
        draw.text((14, 11), name, font=font, fill='#eeeeee')
        shot = Image.open(row['file']).convert('RGB').resize((420, 272), Image.Resampling.LANCZOS)
        frame.paste(shot, (0, 40))
        frames.append(frame)
        durations.append(max(50, group[index + 1]['at'] - row['at']) if index + 1 < len(group) else 350)
for destination in [review, visuals]:
    frames[0].save(destination / 'paper-body-motion.gif', save_all=True, append_images=frames[1:], duration=durations, loop=0, disposal=2, optimize=True)

stills = json.loads((root / 'stills-final.json').read_text())
sheet = Image.new('RGB', (1260, 320), '#08090a')
draw = ImageDraw.Draw(sheet)
for index, row in enumerate(stills):
    draw.text((index * 420 + 14, 11), row['name'], font=font, fill='#eeeeee')
    shot = Image.open(row['file']).convert('RGB').resize((410, 266), Image.Resampling.LANCZOS)
    sheet.paste(shot, (index * 420 + 5, 44))
for destination in [review, visuals]:
    sheet.save(destination / 'paper-body-poses.png')

for filename in ['pause-check', 'reduced-check', 'mobile-checks-final', 'delivery-checks-final']:
    data = json.loads((root / f'{filename}.json').read_text())
    (review / f'body-{filename}.json').write_text(json.dumps(data, indent=2) + '\n')
print(f'Exported {len(frames)} browser frames, {len(stills)} stills and four check records')
