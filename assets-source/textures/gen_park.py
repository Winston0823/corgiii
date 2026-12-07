"""Park textures (original): pink banner with a cream paw + yellow trim, and a paw graffiti
decal (cream paw with soft painted edge, alpha). Run: python3 assets-source/textures/gen_park.py"""
import os, random
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "public", "assets", "textures")
rng = random.Random(9)


def paw(d, cx, cy, s, col):
    d.ellipse([cx - 0.42 * s, cy - 0.05 * s, cx + 0.42 * s, cy + 0.62 * s], fill=col)
    for dx, dy, r in [(-0.5, -0.45, 0.17), (-0.18, -0.68, 0.18), (0.18, -0.68, 0.18), (0.5, -0.45, 0.17)]:
        d.ellipse([cx + dx * s - r * s, cy + dy * s - r * 1.25 * s, cx + dx * s + r * s, cy + dy * s + r * 1.25 * s], fill=col)


# Banner 256 x 512: pink cloth with painted variation, yellow border, swallowtail bottom (alpha)
b = Image.new("RGBA", (256, 512), (0, 0, 0, 0))
d = ImageDraw.Draw(b)
d.polygon([(0, 0), (256, 0), (256, 512), (128, 430), (0, 512)], fill=(214, 84, 138, 255))
for _ in range(40):
    x, y, r = rng.uniform(0, 256), rng.uniform(0, 480), rng.uniform(15, 45)
    d.ellipse([x - r, y - r * 1.5, x + r, y + r * 1.5], fill=(226, 104, 152, 255))
b = b.filter(ImageFilter.GaussianBlur(3))
d = ImageDraw.Draw(b)
d.line([(10, 10), (246, 10), (246, 490), (128, 412), (10, 490), (10, 10)], fill=(248, 209, 91, 255), width=8)
paw(d, 128, 200, 90, (250, 236, 222, 255))
mask = Image.new("L", (256, 512), 0)
ImageDraw.Draw(mask).polygon([(0, 0), (256, 0), (256, 512), (128, 430), (0, 512)], fill=255)
b.putalpha(mask)
b.save(os.path.join(OUT, "banner.png"))

# Paw decal 512 x 512: cream paw with rough painted edge on transparent background
dec = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
d = ImageDraw.Draw(dec)
paw(d, 256, 250, 260, (250, 240, 230, 255))
a = dec.split()[3].filter(ImageFilter.GaussianBlur(4)).point(lambda p: 255 if p > 110 else int(p * 1.2))
noise = Image.effect_noise((512, 512), 60).point(lambda p: 255 if p > 70 else 160)
a = Image.composite(a, Image.new("L", (512, 512), 0), noise)
dec.putalpha(a)
dec.save(os.path.join(OUT, "paw_decal.png"))
print("wrote banner.png, paw_decal.png")
