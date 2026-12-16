"""
Regenerate Android icons so they fill the full diameter of the launcher space.

On modern Android (API 26+), Adaptive Icons come from ic_launcher_foreground.png,
while legacy devices fall back to ic_launcher_round.png. This script updates both files
so the icon looks as large as possible on every Android version.
"""

import sys
from pathlib import Path
from PIL import Image, ImageDraw

MIPMAP_SIZES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}

def make_round_icon(source: Path, size: int) -> Image.Image:
    """Create the legacy full-diameter round icon."""
    img = Image.open(source).convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)

    # Full-diameter circular mask, touching all 4 edges
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)

    result = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    result.paste(img, (0, 0), mask)
    return result

def make_adaptive_foreground(source: Path, base_size: int) -> Image.Image:
    """Create the modern adaptive icon foreground, centered in the OS safe zone."""
    # An adaptive icon's full canvas is 108dp (2.25x the base size).
    # Android keeps the outer 18dp on every side free for parallax animations.
    # The visible mask covers 72dp (1.5x base), so scale the artwork to that size.
    canvas_size = int(base_size * 2.25)
    visible_size = int(base_size * 1.5)

    img = Image.open(source).convert("RGBA").resize((visible_size, visible_size), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    offset = (canvas_size - visible_size) // 2
    canvas.paste(img, (offset, offset))
    return canvas

def main():
    repo_root = Path(__file__).parent.parent
    source = repo_root / "src-tauri" / "icons" / "icon.png"
    res_dir = repo_root / "src-tauri" / "gen" / "android" / "app" / "src" / "main" / "res"

    if not source.exists():
        sys.exit(f"Source icon not found: {source}")
    if not res_dir.exists():
        sys.exit(f"Android res dir not found: {res_dir} — run 'tauri android init' first")

    for mipmap, size in MIPMAP_SIZES.items():
        out_round = res_dir / mipmap / "ic_launcher_round.png"
        out_foreground = res_dir / mipmap / "ic_launcher_foreground.png"
        
        if not out_round.parent.exists():
            print(f"  skipping {mipmap} (directory missing)")
            continue
            
        # 1. Replace the legacy round icon
        make_round_icon(source, size).save(out_round)
        
        # 2. Replace the adaptive foreground icon (required for Android 8+)
        make_adaptive_foreground(source, size).save(out_foreground)
        
        print(f"  Updated {mipmap} (Legacy: {size}px, Adaptive Canvas: {int(size * 2.25)}px, Visual: {int(size * 1.5)}px)")

    print("Done.")

if __name__ == "__main__":
    main()