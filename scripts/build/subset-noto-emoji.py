#!/usr/bin/env python3
"""Regenerate assets/fonts/NotoEmoji-Regular.ttf from the upstream Noto Emoji.

Usage (fontTools 4.63.0):
  python3 scripts/build/subset-noto-emoji.py SOURCE_TTF assets/fonts/NotoEmoji-Regular.ttf

SOURCE_TTF is 400Regular/NotoEmoji_400Regular.ttf from the npm package
@expo-google-fonts/noto-emoji@0.4.8. The bundled face is the last PNG
fallback. The rasterizer reshapes a whole text run with the first fallback
face that covers every character in it, so a Noto Emoji that also mapped
digits would draw them in "12 🎉". The subset drops every text character
(Unicode letter, number, punctuation, separator or control) that another
bundled face already maps, computed from those faces' cmaps, except the
components emoji sequences are built from. Symbols such as ❤ or 👍 stay even
where DejaVu Sans maps them: dropping them breaks the sequences built on them
(❤️‍🔥, 👍🏽), and they reach Noto Emoji only in runs it draws whole. Glyphs
those sequences reach through GSUB stay.
"""

import hashlib
import sys
import unicodedata
from pathlib import Path

import fontTools
from fontTools import subset
from fontTools.ttLib import TTFont

SOURCE_SHA256 = "24aaa2a20c9c06ffe9bf04284bfd1f14376a329d10122f902abe2770817eb504"
FONTTOOLS_VERSION = "4.63.0"

# Emoji sequence components that draw no text of their own: ZWJ, VS15/VS16,
# the combining keycap, regional indicators, skin-tone modifiers and tags.
# Space stays too: the shaper hides a leftover VS16 by turning it into the
# face's space glyph and deletes it when there is none, and resvg can merge a
# fallback run into a label only when both shapings have equal glyph counts.
SEQUENCE_COMPONENTS = (
    {0x0020, 0x200D, 0xFE0E, 0xFE0F, 0x20E3}
    | set(range(0x1F1E6, 0x1F200))
    | set(range(0x1F3FB, 0x1F400))
    | set(range(0xE0020, 0xE0080))
)


def unicode_cmap(path: Path) -> set[int]:
    font = TTFont(path, lazy=True)
    try:
        return {codepoint for table in font["cmap"].tables if table.isUnicode() for codepoint in table.cmap}
    finally:
        font.close()


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    if fontTools.version != FONTTOOLS_VERSION:
        raise SystemExit(f"fontTools {FONTTOOLS_VERSION} is required, found {fontTools.version}")
    source, output = Path(sys.argv[1]), Path(sys.argv[2])
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    if digest != SOURCE_SHA256:
        raise SystemExit(f"unexpected source sha256 {digest}")
    others = sorted(path for path in output.parent.glob("*.ttf") if path.name != output.name)
    covered = set().union(*(unicode_cmap(path) for path in others))
    text = {codepoint for codepoint in covered if unicodedata.category(chr(codepoint))[0] in "LNPZC"}
    keep = sorted((unicode_cmap(source) - text) | (unicode_cmap(source) & SEQUENCE_COMPONENTS))
    subset.main([
        str(source),
        f"--output-file={output}",
        f"--unicodes={','.join(f'{codepoint:04X}' for codepoint in keep)}",
        "--layout-features=*",
        "--name-IDs=*",
        "--name-languages=*",
        "--name-legacy",
        "--notdef-glyph",
        "--notdef-outline",
        "--glyph-names",
    ])
    dropped = sorted(unicode_cmap(source) - set(keep))
    print(f"kept {len(keep)} codepoints; dropped {' '.join(f'U+{codepoint:04X}' for codepoint in dropped)}")
    print(f"text faces: {', '.join(path.name for path in others)}")
    print(f"{output}: {output.stat().st_size} bytes, sha256 {hashlib.sha256(output.read_bytes()).hexdigest()}")


if __name__ == "__main__":
    main()
