#!/usr/bin/env python3
"""
Difuserlo — Asset Processor (Version .001)
Converts Nano Banana master artwork into:
- Crisp rounded-squircle PNG icons with transparent corners: 16, 32, 48, 128 px
- Chrome Web Store Small Promo Tile: 440x280 PNG
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "assets" / "icons"
STORE_DIR = ROOT / "assets" / "store"

SRC_ICON = STORE_DIR / "icon-master.png"
SRC_PROMO = STORE_DIR / "promo-master.png"


def make_rounded_icon(img: Image.Image, size: int) -> Image.Image:
    # Crop slightly tighter (8% margin trimmed) so the retro lamp fills the toolbar icon boldly
    w, h = img.size
    trim = int(min(w, h) * 0.08)
    cropped = img.crop((trim, trim, w - trim, h - trim)).convert("RGBA")

    # Supersample 4x for silky anti-aliased rounded corners
    ss = size * 4
    resized = cropped.resize((ss, ss), Image.Resampling.LANCZOS)

    mask = Image.new("L", (ss, ss), 0)
    draw = ImageDraw.Draw(mask)
    radius = int(ss * 0.22)
    draw.rounded_rectangle((0, 0, ss - 1, ss - 1), radius=radius, fill=255)

    out = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    out.paste(resized, (0, 0), mask)
    return out.resize((size, size), Image.Resampling.LANCZOS)


def main():
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    STORE_DIR.mkdir(parents=True, exist_ok=True)

    icon_src = Image.open(SRC_ICON).convert("RGBA")
    icon_src.save(STORE_DIR / "icon-master.png", format="PNG")

    for size in (16, 32, 48, 128):
        icon = make_rounded_icon(icon_src, size)
        icon.save(ICONS_DIR / f"icon{size}.png", format="PNG", optimize=True)
        print(f"Generated assets/icons/icon{size}.png ({icon.size[0]}x{icon.size[1]})")

    promo_src = Image.open(SRC_PROMO).convert("RGB")
    promo_src.save(STORE_DIR / "promo-master.png", format="PNG")

    # Chrome Web Store Small Promo Tile requires exact 440x280
    promo_tile = ImageOps.fit(promo_src, (440, 280), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))
    promo_tile.save(STORE_DIR / "promo-440x280.png", format="PNG", optimize=True)
    print(f"Generated assets/store/promo-440x280.png ({promo_tile.size[0]}x{promo_tile.size[1]})")


if __name__ == "__main__":
    main()
