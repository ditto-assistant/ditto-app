import json
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).parent
captures = json.loads((root / 'final-captures.json').read_text())
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 19)
canvas = Image.new('RGB', (1600, 710), '#08090a')
draw = ImageDraw.Draw(canvas)
for index, capture in enumerate(captures):
    x, y = (index % 4) * 400, (index // 4) * 355
    draw.text((x + 16, y + 12), capture['name'], font=font, fill='#e4e5e6')
    frame = Image.open(capture['file']).convert('RGB')
    frame = frame.resize((390, 302), Image.Resampling.LANCZOS)
    canvas.paste(frame, (x + 5, y + 44))
destinations = [
    root / 'paper-work-scenes.png',
    root.parents[1] / 'src/mockups/sets/agent-avatars/review/paper-work-scenes.png',
    Path('/Users/peyton/.codex/visualizations/2026/10/26/01a17971-d2ed-7492-ac0d-ab2e9b8643e0/paper-work-scenes.png'),
]
for destination in destinations:
    canvas.save(destination)
print('Saved final contact sheet to', len(destinations), 'destinations')
