"""Board deck texture atlas (original): left half = grip top, right half = pink bottom
with a big cream paw print (after the hero concept's pink deck + paw decal).
UV layout matches build_board.py: u in [0,0.5] top, [0.5,1] bottom; v along the deck length.
Run: python3 assets-source/textures/gen_board.py"""
import math, os, random
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "public", "assets", "textures", "board_deck.png")
rng = random.Random(42)
W, H = 512, 1024  # each half 256 x 1024 (width x length)
img = Image.new("RGB", (W, H))
d = ImageDraw.Draw(img)

# --- grip top (left half): charcoal with sandy speckle and a small cream paw near the tail
d.rectangle([0, 0, W // 2, H], fill=(52, 50, 60))
for _ in range(9000):
    x, y = rng.uniform(0, W / 2), rng.uniform(0, H)
    c = rng.randint(40, 80)
    d.point((x, y), fill=(c, c - 2, c + 6))

def paw(draw, cx, cy, s, col):
    draw.ellipse([cx - 0.42 * s, cy - 0.05 * s, cx + 0.42 * s, cy + 0.62 * s], fill=col)  # main pad
    for dx, dy, r in [(-0.5, -0.45, 0.17), (-0.18, -0.68, 0.18), (0.18, -0.68, 0.18), (0.5, -0.45, 0.17)]:
        draw.ellipse([cx + dx * s - r * s, cy + dy * s - r * 1.25 * s, cx + dx * s + r * s, cy + dy * s + r * 1.25 * s], fill=col)

paw(d, W // 4, int(H * 0.82), 34, (226, 214, 190))

# --- bottom (right half), painted on its own canvas so nothing spills into the grip
bw = W // 2
bot = Image.new("RGB", (bw, H), (226, 92, 142))
bd = ImageDraw.Draw(bot)
for _ in range(60):
    x, y = rng.uniform(0, bw), rng.uniform(0, H)
    r = rng.uniform(20, 70)
    tone = rng.choice([(236, 112, 158), (210, 78, 128), (240, 130, 170)])
    bd.ellipse([x - r, y - r * 1.6, x + r, y + r * 1.6], fill=tone)
bot = bot.filter(ImageFilter.GaussianBlur(9))
bd = ImageDraw.Draw(bot)
paw(bd, bw // 2, int(H * 0.5), 150, (250, 236, 222))
bd.rounded_rectangle([12, 36, bw - 12, H - 36], radius=110, outline=(248, 209, 91), width=6)
for _ in range(220):
    x, y = rng.uniform(0, bw), rng.choice([rng.uniform(0, 90), rng.uniform(H - 90, H), rng.uniform(0, H)])
    L = rng.uniform(4, 16)
    bd.line([x, y, x + L, y + rng.uniform(-2, 2)], fill=(250, 220, 230), width=1)
img.paste(bot, (W // 2, 0))
os.makedirs(os.path.dirname(OUT), exist_ok=True)
img.save(OUT)
print("wrote", os.path.abspath(OUT))
