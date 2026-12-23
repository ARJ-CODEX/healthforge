#!/usr/bin/env python3
"""HealthForge icon by A.R.J: clean flat 2D, no white/off-white, transparent
outside the frame, glossy black only inside, safe-zone inset so circle /
squircle / rounded-square launcher masks never crop the frame or artwork."""
import math, pathlib
from PIL import Image, ImageDraw, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
S = 4096  # supersample, downscaled to 1024 master
K = S / 1024.0

def P(v): return v * K

def lerp(a, b, t): return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))

def vgrad(size, top, bottom):
    img = Image.new("RGB", (1, size))
    for y in range(size):
        img.putpixel((0, y), lerp(top, bottom, y / max(1, size - 1)))
    return img.resize((size, size))

def draw_icon():
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    inset, radius = P(104), P(252)
    frame = [inset, inset, S - inset, S - inset]

    # Glossy black frame body (vertical sheen, gold-tinted, never white)
    body = vgrad(S, (38, 36, 44), (5, 5, 8)).convert("RGBA")
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle(frame, radius=radius, fill=255)
    img.paste(body, (0, 0), mask)
    d = ImageDraw.Draw(img, "RGBA")
    # Soft gold gloss sweep clipped inside frame
    gloss = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(gloss)
    gd.polygon([(P(104), P(104)), (P(700), P(104)), (P(380), P(560)), (P(104), P(560))],
               fill=(242, 193, 78, 26))
    from PIL import ImageChops
    gloss = gloss.filter(ImageFilter.GaussianBlur(P(30)))
    gloss.putalpha(ImageChops.multiply(gloss.split()[3], mask))
    img.alpha_composite(gloss)
    d = ImageDraw.Draw(img, "RGBA")

    # Gold frame border + inner red pinstripe
    d.rounded_rectangle(frame, radius=radius, outline=(242, 193, 78, 255), width=int(P(15)))
    pin = P(140)
    d.rounded_rectangle([pin, pin, S - pin, S - pin], radius=radius - P(36),
                        outline=(232, 35, 46, 210), width=int(P(6)))

    cx = cy = S / 2
    ring_r = P(272)
    # Activity ring: gold full ring, vivid red progress arc, gold end dot
    bbox = [cx - ring_r, cy - ring_r, cx + ring_r, cy + ring_r]
    d.ellipse(bbox, outline=(201, 147, 39, 255), width=int(P(34)))
    d.arc(bbox, start=-90, end=38, fill=(232, 35, 46, 255), width=int(P(34)))
    ang = math.radians(38)
    ex, ey = cx + ring_r * math.cos(ang), cy + ring_r * math.sin(ang)
    r = P(30)
    d.ellipse([ex - r, ey - r, ex + r, ey + r], fill=(242, 193, 78, 255),
              outline=(11, 11, 15, 255), width=int(P(7)))
    ang = math.radians(-90)
    sx, sy = cx + ring_r * math.cos(ang), cy + ring_r * math.sin(ang)
    r = P(24)
    d.ellipse([sx - r, sy - r, sx + r, sy + r], fill=(255, 75, 82, 255),
              outline=(11, 11, 15, 255), width=int(P(7)))

    # Gold heart (flat, parametric) behind the pulse line
    pts = []
    for i in range(241):
        t = 2 * math.pi * i / 240
        x = 16 * math.sin(t) ** 3
        y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
        pts.append((cx + x * P(10.4), cy - y * P(10.4) + P(16)))
    heart = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(heart).polygon(pts, fill=(242, 193, 78, 255))
    # vertical gold gradient inside heart
    grad = vgrad(S, (255, 214, 110), (201, 147, 39)).convert("RGBA")
    grad.putalpha(heart.split()[3])
    img.alpha_composite(grad)
    d = ImageDraw.Draw(img, "RGBA")
    d.line(pts + [pts[0]], fill=(146, 102, 18, 255), width=int(P(7)), joint="curve")

    # Vivid red ECG pulse across the heart, dark keyline for contrast
    pulse = [(P(300), P(512)), (P(420), P(512)), (P(466), P(442)), (P(512), P(586)),
             (P(556), P(470)), (P(592), P(512)), (P(724), P(512))]
    d.line(pulse, fill=(11, 11, 15, 255), width=int(P(46)), joint="curve")
    d.line(pulse, fill=(232, 35, 46, 255), width=int(P(30)), joint="curve")
    for (x, y) in (pulse[0], pulse[-1]):
        r = P(15)
        d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 75, 82, 255))
    return img.resize((1024, 1024), Image.LANCZOS)

def maskable_icon(master):
    """Maskable variant: fully opaque full-bleed glossy-black background
    (never the transparent master) with the artwork scaled inside the
    66/108 safe circle, so any launcher mask can crop the edges without
    cutting the frame. The master frame spans 816/1024 of its width, so
    a 760px master puts the frame at about 606px, inside the 626px safe
    diameter at 1024."""
    bg = Image.new("RGBA", (1024, 1024), (11, 11, 15, 255))
    art = master.resize((760, 760), Image.LANCZOS)
    bg.alpha_composite(art, ((1024 - 760) // 2, (1024 - 760) // 2))
    return bg

def main():
    master = draw_icon()
    master.save(ROOT / "icon-1024.png")
    for name, size in [("icon-512.png", 512),
                       ("icon-192.png", 192), ("apple-touch-icon.png", 180)]:
        master.resize((size, size), Image.LANCZOS).save(ROOT / name)
    maskable_icon(master).resize((512, 512), Image.LANCZOS).save(
        ROOT / "icon-maskable-512.png")
    mipmap = ROOT / "android/res/mipmap-xxxhdpi/ic_launcher.png"
    mipmap.parent.mkdir(parents=True, exist_ok=True)
    master.resize((192, 192), Image.LANCZOS).save(mipmap)
    master.resize((192, 192), Image.LANCZOS).save(
        mipmap.parent / "ic_launcher_round.png")
    master.save(ROOT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    # SVG twin (flat shapes, same geometry, transparent outside frame)
    (ROOT / "icon.svg").write_text(SVG)
    print("icons written")

SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#26242c"/><stop offset="1" stop-color="#050508"/></linearGradient>
<linearGradient id="h" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#ffd66e"/><stop offset="1" stop-color="#c99327"/></linearGradient></defs>
<rect x="104" y="104" width="816" height="816" rx="252" fill="url(#g)" stroke="#f2c14e" stroke-width="15"/>
<rect x="140" y="140" width="744" height="744" rx="216" fill="none" stroke="#e8232e" stroke-width="6" opacity="0.82"/>
<circle cx="512" cy="512" r="272" fill="none" stroke="#c99327" stroke-width="34"/>
<path d="M512 240 A272 272 0 0 1 726 680" fill="none" stroke="#e8232e" stroke-width="34"/>
<circle cx="726" cy="680" r="30" fill="#f2c14e" stroke="#0b0b0f" stroke-width="7"/>
<circle cx="512" cy="240" r="24" fill="#ff4b52" stroke="#0b0b0f" stroke-width="7"/>
<path d="M512 690 C430 610 356 548 356 452 C356 386 404 344 458 344 C488 344 506 360 512 378 C518 360 536 344 566 344 C620 344 668 386 668 452 C668 548 594 610 512 690 Z" fill="url(#h)" stroke="#926612" stroke-width="7"/>
<polyline points="300,512 420,512 466,442 512,586 556,470 592,512 724,512" fill="none" stroke="#0b0b0f" stroke-width="46" stroke-linejoin="round" stroke-linecap="round"/>
<polyline points="300,512 420,512 466,442 512,586 556,470 592,512 724,512" fill="none" stroke="#e8232e" stroke-width="30" stroke-linejoin="round" stroke-linecap="round"/>
</svg>
"""

if __name__ == "__main__":
    main()
