"""4x nearest frame sheets of the drone crash from the stepped e2e frames.

usage: python3 drone-crash-strip.py <steps_dir> <out_dir>
Frames are t%04d.png at zoom 1, camera on the player at (34, 9)."""
import os, sys
from PIL import Image, ImageDraw

steps, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
PX, CX, CY = 32, 640, 376  # tile px, player feet on screen
# tag, tile the crop centres on, tick of the shot
V = [
    ('east', (38, 9), 20),
    ('plink', (33, 4.5), 75),
    ('wall', (44.3, 6.5), 130),
    ('burn', (30, 9), 185),
    ('grenade', (38.3, 13.2), 252),
]
# Hit, then every 3 ticks to the crash, the crash tick by tick, wreck, fade.
AT = [0, 3, 6, 9, 12, 15, 18, 21, 24, 26, 28, 30, 33, 36, 42, 54, 72, 102, 120, 126, 132]
S, COLS = 4, 7
for tag, (x, y), t0 in V:
    W, H = (5 * PX, 5 * PX) if tag == 'grenade' else (4 * PX, 3 * PX + 16)
    cx, cy = CX + (x - 34) * PX, CY + (y - 9) * PX - PX * 0.7
    box = (int(cx - W / 2), int(cy - H / 2), int(cx + W / 2), int(cy + H / 2))
    ticks = [t0 + a for a in AT if os.path.exists(f'{steps}/t{t0 + a:04d}.png')]
    rows = (len(ticks) + COLS - 1) // COLS
    sheet = Image.new('RGB', (COLS * W * S, rows * (H * S + 18)), (12, 14, 16))
    d = ImageDraw.Draw(sheet)
    for i, t in enumerate(ticks):
        im = Image.open(f'{steps}/t{t:04d}.png').convert('RGB').crop(box).resize((W * S, H * S), Image.NEAREST)
        ox, oy = (i % COLS) * W * S, (i // COLS) * (H * S + 18)
        sheet.paste(im, (ox, oy + 18))
        d.text((ox + 4, oy + 3), f'{tag} +{t - t0}', fill=(230, 230, 230))
    sheet.save(f'{out}/crash-{tag}.png')
    print(f'{out}/crash-{tag}.png', sheet.size, len(ticks))
