#!/usr/bin/env python3
"""HealthForge icon framing tests by A.R.J.
Masks: circle, squircle, rounded-square. Sizes: 192/96/48/32.
Checks: transparent corners, no white/off-white, frame+artwork fully inside
every mask (zero opaque pixels cropped), safe-zone containment, contact sheet."""
import math, pathlib, sys
from PIL import Image, ImageDraw, ImageChops

ROOT = pathlib.Path(__file__).resolve().parent.parent
master = Image.open(ROOT / "icon-1024.png").convert("RGBA")
N = 1024
fails = []

def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + (f" ({detail})" if detail else ""))
    if not ok: fails.append(name)

# Transparency + no white/off-white
px = list(master.getdata())
check("corners transparent", all(master.getpixel(p)[3] == 0
      for p in [(0, 0), (N - 1, 0), (0, N - 1), (N - 1, N - 1), (20, 20)]))
white = sum(1 for r, g, b, a in px if a > 10 and r > 240 and g > 240 and b > 240)
offwhite = sum(1 for r, g, b, a in px if a > 10 and r > 225 and g > 215 and b > 195
               and max(r, g, b) - min(r, g, b) < 28)
check("no white pixels", white == 0, f"white={white}")
check("no off-white pixels", offwhite == 0, f"offwhite={offwhite}")
bbox = master.split()[3].getbbox()
check("safe-zone inset >= 9% each side", bbox[0] >= 92 and bbox[1] >= 92
      and bbox[2] <= N - 92 and bbox[3] <= N - 92, f"bbox={bbox}")

def mask_image(kind, size=N):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    if kind == "circle":
        d.ellipse([0, 0, size - 1, size - 1], fill=255)
    elif kind == "rounded":
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=size * 0.22, fill=255)
    elif kind == "squircle":
        pts = []
        for i in range(361):
            t = math.radians(i)
            c, s = math.cos(t), math.sin(t)
            x = size / 2 + (size / 2 - 1) * math.copysign(abs(c) ** 0.55, c)
            y = size / 2 + (size / 2 - 1) * math.copysign(abs(s) ** 0.55, s)
            pts.append((x, y))
        d.polygon(pts, fill=255)
    return m

alpha = master.split()[3]
for kind in ("circle", "squircle", "rounded"):
    m = mask_image(kind)
    cropped = ImageChops.subtract(alpha, m)  # opaque artwork outside mask
    lost = sum(1 for v in cropped.getdata() if v > 16)
    check(f"{kind} mask crops nothing", lost == 0, f"cropped px={lost}")

# Small-size legibility proxies: alpha coverage + red/gold presence survive
for size in (192, 96, 48, 32):
    small = master.resize((size, size), Image.LANCZOS)
    data = list(small.getdata())
    opaque = sum(1 for *_, a in data if a > 128) / (size * size)
    red = sum(1 for r, g, b, a in data if a > 128 and r > 150 and g < 90 and b < 90)
    gold = sum(1 for r, g, b, a in data if a > 128 and r > 170 and 110 < g < 220 and b < 110)
    check(f"{size}px legible (coverage/red/gold)",
          0.35 < opaque < 0.85 and red > size * 0.4 and gold > size * 0.4,
          f"coverage={opaque:.2f} red={red} gold={gold}")

# Contact sheet: masks x sizes on dark panels (sheet bg is not part of icon)
cell, label_h = 240, 34
cols = [192, 96, 48, 32]
rows = ["none", "circle", "squircle", "rounded"]
sheet = Image.new("RGB", (cell * len(cols), (cell + label_h) * len(rows)), (24, 24, 32))
d = ImageDraw.Draw(sheet)
for ri, kind in enumerate(rows):
    for ci, size in enumerate(cols):
        x0, y0 = ci * cell, ri * (cell + label_h)
        d.rectangle([x0 + 6, y0 + 6, x0 + cell - 6, y0 + cell - 6],
                    fill=(38, 38, 50), outline=(80, 80, 100))
        icon = master.resize((size, size), Image.LANCZOS)
        if kind != "none":
            icon.putalpha(ImageChops.multiply(icon.split()[3], mask_image(kind, size)))
        sheet.paste(icon, (x0 + (cell - size) // 2, y0 + (cell - size) // 2), icon)
        d.text((x0 + 14, y0 + cell + 8), f"{kind} {size}px", fill=(242, 193, 78))
sheet.save(ROOT / "icon-contact-sheet.png")
print("contact sheet:", ROOT / "icon-contact-sheet.png", sheet.size)
sys.exit(1 if fails else 0)
