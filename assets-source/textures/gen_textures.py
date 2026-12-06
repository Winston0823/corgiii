"""
Procedural painterly texture sources for Corgi Skate (original, deterministic).

  brush.png  512x512 tileable grayscale: soft directional brush strokes around mid-grey,
             R = small stroke detail, G = large value patches, B = stroke direction mask.
  leaf.png   256x256 RGBA foliage card: clustered painted leaves with alpha cut-out.

Run: python3 assets-source/textures/gen_textures.py
"""
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "public", "assets", "textures")
os.makedirs(OUT, exist_ok=True)
rng = random.Random(20261206)
S = 512


def wrap_draw(draw_fn, size):
    """Draw a shape 9 times offset by the tile size so the texture tiles seamlessly."""
    for ox in (-size, 0, size):
        for oy in (-size, 0, size):
            draw_fn(ox, oy)


def strokes(size, count, length, width, alpha, blur, angle_jitter, base_angle):
    img = Image.new("L", (size, size), 128)
    for _ in range(count):
        layer = Image.new("L", (size, size), 0)
        d = ImageDraw.Draw(layer)
        x, y = rng.uniform(0, size), rng.uniform(0, size)
        a = base_angle + rng.uniform(-angle_jitter, angle_jitter)
        L = rng.uniform(0.5, 1.0) * length
        w = rng.uniform(0.5, 1.0) * width
        dx, dy = math.cos(a) * L / 2, math.sin(a) * L / 2
        val = rng.choice([1, -1]) * rng.uniform(0.4, 1.0)

        def one(ox, oy):
            # tapered stroke: a few overlapping ellipses along the line
            for t in [i / 6 for i in range(7)]:
                px = x - dx + 2 * dx * t + ox
                py = y - dy + 2 * dy * t + oy
                r = w * (0.55 + 0.45 * math.sin(math.pi * t))
                d.ellipse([px - r, py - r * 0.6, px + r, py + r * 0.6], fill=int(255 * alpha))

        wrap_draw(one, size)
        layer = layer.filter(ImageFilter.GaussianBlur(blur))
        shade = Image.new("L", (size, size), 255 if val > 0 else 0)
        img = Image.composite(shade, img, layer.point(lambda p: int(p * abs(val))))
    return img


small = strokes(S, 900, 46, 7, 0.22, 1.2, 0.35, -0.5)
large = strokes(S, 70, 260, 90, 0.18, 22, 1.2, 0.0)
direction = strokes(S, 400, 70, 10, 0.3, 2.0, 0.15, -0.5)
Image.merge("RGB", (small, large, direction)).save(os.path.join(OUT, "brush.png"))

# Foliage card: painted leaf clusters, two tones, hard alpha for alpha-clip.
F = 256
leaf = Image.new("RGBA", (F, F), (0, 0, 0, 0))
d = ImageDraw.Draw(leaf)
for _ in range(140):
    cx = rng.gauss(F / 2, F / 5)
    cy = rng.gauss(F / 2, F / 5.5)
    if (cx - F / 2) ** 2 + (cy - F / 2) ** 2 > (F * 0.46) ** 2:
        continue
    a = rng.uniform(0, math.pi)
    L, W = rng.uniform(14, 26), rng.uniform(6, 10)
    pts = []
    for k in range(10):
        t = k / 9 * math.pi * 2
        px, py = math.cos(t) * L, math.sin(t) * W * (1 - 0.35 * math.cos(t))
        pts.append((cx + px * math.cos(a) - py * math.sin(a), cy + px * math.sin(a) + py * math.cos(a)))
    light = (cy < F / 2) * 0.35 + rng.uniform(0, 0.4)
    col = (int(70 + 90 * light), int(130 + 80 * light), int(80 + 50 * light), 255)
    d.polygon(pts, fill=col)
# blossoms
for _ in range(18):
    cx, cy = rng.gauss(F / 2, F / 4.5), rng.gauss(F / 2.2, F / 5)
    if (cx - F / 2) ** 2 + (cy - F / 2) ** 2 > (F * 0.42) ** 2:
        continue
    for k in range(5):
        t = k / 5 * math.pi * 2
        px, py = cx + math.cos(t) * 5, cy + math.sin(t) * 5
        d.ellipse([px - 4, py - 4, px + 4, py + 4], fill=(240, 150, 190, 255))
    d.ellipse([cx - 2, cy - 2, cx + 2, cy + 2], fill=(250, 220, 120, 255))
leaf.save(os.path.join(OUT, "leaf.png"))
print("wrote", os.path.abspath(OUT))
