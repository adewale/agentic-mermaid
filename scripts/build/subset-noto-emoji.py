#!/usr/bin/env python3
"""Regenerate assets/fonts/NotoEmoji-Regular.ttf from the upstream Noto Emoji,
and src/noto-emoji-sequence-aliases.ts from the same run.

Usage (fontTools 4.63.0, uharfbuzz 0.57.0):
  python3 scripts/build/subset-noto-emoji.py SOURCE_TTF assets/fonts/NotoEmoji-Regular.ttf src/noto-emoji-sequence-aliases.ts

SOURCE_TTF is 400Regular/NotoEmoji_400Regular.ttf from the npm package
@expo-google-fonts/noto-emoji@0.4.8. The bundled face is the last PNG
fallback. The rasterizer reshapes a whole text run with the first fallback
face that covers every character in it, so a Noto Emoji that also mapped
digits would draw them in "12 🎉". The subset drops every text character
(Unicode letter, number, punctuation, separator or control) that another
bundled face already maps, computed from those faces' cmaps, except the
components emoji sequences are built from. Symbols such as ❤ or 👍 stay even
where DejaVu Sans maps them: dropping them breaks the sequences built on them
(❤️‍🔥, 👍🏽) where Noto Emoji shapes a run whole. Glyphs those sequences reach
through GSUB stay.

The rasterizer cannot merge a fallback run whose shaping changes the glyph
count, so a ligated sequence (a ZWJ family, a keycap, a flag) beside text
from another face drew as empty boxes, and keycaps never drew, since their
digit or # left the cmap. Every emoji sequence the face ligates to one glyph
therefore also gets a private-use alias in the cmap: the glyph's existing
private-use codepoint, or the next free one from U+F0000. The PNG adapter
replaces each sequence with its alias before rasterizing, so it is one
character that only this face maps. The alias table is written as a
TypeScript module keyed by the sequence without U+FE0F, and also without
skin-tone modifiers wherever the monochrome face draws the toned sequence as
its untoned form.
"""

import hashlib
import sys
import tempfile
import unicodedata
from pathlib import Path

import fontTools
import uharfbuzz
from fontTools import subset
from fontTools.ttLib import TTFont

SOURCE_SHA256 = "24aaa2a20c9c06ffe9bf04284bfd1f14376a329d10122f902abe2770817eb504"
FONTTOOLS_VERSION = "4.63.0"
UHARFBUZZ_VERSION = "0.57.0"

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
VS16 = 0xFE0F
SKIN_TONES = set(range(0x1F3FB, 0x1F400))
# Every aliased sequence holds one of these, so the adapter can skip text
# without them: EMOJI_SEQUENCE_JOINER in src/resvg-emoji-sequences.ts.
JOINERS = {0x200D, 0x20E3} | set(range(0x1F1E6, 0x1F200)) | SKIN_TONES | set(range(0xE0020, 0xE0080))
ALIAS_START = 0xF0000


def is_private_use(codepoint: int) -> bool:
    return 0xE000 <= codepoint <= 0xF8FF or 0xF0000 <= codepoint <= 0x10FFFD


def unicode_cmap(path: Path) -> set[int]:
    font = TTFont(path, lazy=True)
    try:
        return {codepoint for table in font["cmap"].tables if table.isUnicode() for codepoint in table.cmap}
    finally:
        font.close()


def ligature_sequences(font: TTFont, reverse: dict[str, int]) -> set[tuple[int, ...]]:
    """Every codepoint sequence a GSUB ligature subtable joins."""
    sequences = set()
    for lookup in font["GSUB"].table.LookupList.Lookup:
        for table in lookup.SubTable:
            kind = lookup.LookupType
            if kind == 7:
                kind, table = table.ExtSubTable.LookupType, table.ExtSubTable
            if kind != 4:
                continue
            for first, ligatures in table.ligatures.items():
                for ligature in ligatures:
                    sequences.add(tuple(reverse[glyph] for glyph in [first, *ligature.Component]))
    return sequences


def exact_key(sequence: tuple[int, ...]) -> tuple[int, ...]:
    return tuple(codepoint for codepoint in sequence if codepoint != VS16)


def untoned_key(sequence: tuple[int, ...]) -> tuple[int, ...]:
    return tuple(codepoint for codepoint in exact_key(sequence) if codepoint not in SKIN_TONES)


def shaped_glyphs(font: uharfbuzz.Font, order: list[str], sequence: tuple[int, ...]) -> list[str]:
    buffer = uharfbuzz.Buffer()
    buffer.add_codepoints(list(sequence))
    buffer.guess_segment_properties()
    uharfbuzz.shape(font, buffer, {})
    return [order[info.codepoint] for info in buffer.glyph_infos]


def sequence_aliases(source: Path, font: TTFont, other_faces: set[int]) -> dict[tuple[int, ...], tuple[int, str]]:
    """Map each sequence key to (alias codepoint, glyph) by shaping the source.
    An alias is never a codepoint another bundled face maps."""
    cmap = font.getBestCmap()
    reverse: dict[str, int] = {}
    for codepoint, glyph in sorted(cmap.items(), key=lambda item: (is_private_use(item[0]), item[0])):
        if glyph in reverse and not is_private_use(codepoint):
            raise SystemExit(f"glyph {glyph} has two codepoints, so the sequences holding it are ambiguous")
        reverse.setdefault(glyph, codepoint)
    shaper = uharfbuzz.Font(uharfbuzz.Face(uharfbuzz.Blob.from_file_path(str(source))))
    order = font.getGlyphOrder()
    glyph_of_sequence: dict[tuple[int, ...], str] = {}
    glyph_of_key: dict[tuple[int, ...], str] = {}
    for sequence in sorted(ligature_sequences(font, reverse)):
        if not JOINERS & set(sequence):
            raise SystemExit(f"ligature {sequence} holds no sequence joiner")
        glyphs = shaped_glyphs(shaper, order, sequence)
        if len(glyphs) != 1 or glyphs[0] == ".notdef":
            raise SystemExit(f"ligature {sequence} shapes to {glyphs}")
        glyph_of_sequence[sequence] = glyphs[0]
        # Most toned sequences draw as their untoned form, which one key
        # covers; the rest keep a key of their own.
        untoned = untoned_key(sequence)
        key = untoned if shaped_glyphs(shaper, order, untoned) == glyphs else exact_key(sequence)
        if glyph_of_key.setdefault(key, glyphs[0]) != glyphs[0]:
            raise SystemExit(f"sequences with key {key} shape to different glyphs")
    for sequence, glyph in glyph_of_sequence.items():
        # The adapter looks up the exact key first, then the untoned one.
        found = glyph_of_key.get(exact_key(sequence)) or glyph_of_key.get(untoned_key(sequence))
        if found != glyph:
            raise SystemExit(f"sequence {sequence} would draw {found}, not {glyph}")
    taken = set(cmap) | other_faces
    next_free = ALIAS_START
    alias_of_glyph: dict[str, int] = {}
    for glyph in sorted(set(glyph_of_key.values()), key=order.index):
        existing = sorted(codepoint for codepoint, mapped in cmap.items() if mapped == glyph and is_private_use(codepoint))
        if existing and existing[0] not in other_faces:
            alias_of_glyph[glyph] = existing[0]
            continue
        while next_free in taken:
            next_free += 1
        alias_of_glyph[glyph] = next_free
        taken.add(next_free)
    return {key: (alias_of_glyph[glyph], glyph) for key, glyph in sorted(glyph_of_key.items())}


def outline(font: TTFont, glyph: str) -> tuple:
    coordinates, ends, flags = font["glyf"][glyph].getCoordinates(font["glyf"])
    return tuple(coordinates), tuple(ends), bytes(flags), font["hmtx"][glyph]


def typescript_module(aliases: dict[tuple[int, ...], tuple[int, str]], digest: str) -> str:
    by_alias: dict[int, list[tuple[int, ...]]] = {}
    for key, (alias, _glyph) in aliases.items():
        by_alias.setdefault(alias, []).append(key)
    hex_key = lambda key: ".".join(f"{codepoint:x}" for codepoint in key)
    entries = [f"{alias:x}:{' '.join(hex_key(key) for key in keys)}" for alias, keys in sorted(by_alias.items())]
    lines = [
        "// Generated by scripts/build/subset-noto-emoji.py from the same run as",
        "// assets/fonts/NotoEmoji-Regular.ttf; do not edit.",
        f"// Noto Emoji source sha256 {digest}.",
        "//",
        "// Each entry is `alias:key key ...` in hex: the private-use codepoint the",
        "// bundled face maps to the one glyph it shapes every listed sequence to.",
        "// Keys omit U+FE0F, and skin-tone modifiers where the face draws a toned",
        "// sequence as its untoned one. Look up the exact key, then the untoned key.",
        "export const NOTO_EMOJI_SEQUENCE_ALIASES =",
    ]
    # Rows of about 100 characters; every row but the last ends in a separator.
    rows = [""]
    for entry in entries:
        if rows[-1] and len(rows[-1]) + len(entry) > 100:
            rows.append("")
        rows[-1] += entry + ","
    rows[-1] = rows[-1].removesuffix(",")
    lines += [f"  '{row}'" + (" +" if index < len(rows) - 1 else "") for index, row in enumerate(rows)]
    return "\n".join(lines) + "\n"


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    if fontTools.version != FONTTOOLS_VERSION:
        raise SystemExit(f"fontTools {FONTTOOLS_VERSION} is required, found {fontTools.version}")
    if uharfbuzz.__version__ != UHARFBUZZ_VERSION:
        raise SystemExit(f"uharfbuzz {UHARFBUZZ_VERSION} is required, found {uharfbuzz.__version__}")
    source, output, module = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    if digest != SOURCE_SHA256:
        raise SystemExit(f"unexpected source sha256 {digest}")
    others = sorted(path for path in output.parent.glob("*.ttf") if path.name != output.name)
    covered = set().union(*(unicode_cmap(path) for path in others))
    text = {codepoint for codepoint in covered if unicodedata.category(chr(codepoint))[0] in "LNPZC"}
    # Keep the source head.modified, so a rerun writes identical bytes.
    font = TTFont(source, recalcTimestamp=False)
    source_cmap = set(font.getBestCmap())
    aliases = sequence_aliases(source, font, covered)
    for table in font["cmap"].tables:
        if table.isUnicode() and table.format == 12:
            for alias, glyph in aliases.values():
                table.cmap[alias] = glyph
    keep = sorted((source_cmap - text) | (source_cmap & SEQUENCE_COMPONENTS) | {alias for alias, _ in aliases.values()})
    with tempfile.TemporaryDirectory() as scratch:
        aliased = Path(scratch) / "aliased.ttf"
        font.save(aliased)
        subset.main([
            str(aliased),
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
    # The subsetter renumbers generic glyph names, so compare outlines.
    subsetted = TTFont(output)
    for key, (alias, glyph) in aliases.items():
        mapped = subsetted.getBestCmap().get(alias)
        if mapped is None or outline(subsetted, mapped) != outline(font, glyph):
            raise SystemExit(f"alias U+{alias:04X} for {key} lost glyph {glyph}")
    module.write_text(typescript_module(aliases, digest))
    dropped = sorted(source_cmap - set(keep))
    print(f"kept {len(keep)} codepoints; dropped {' '.join(f'U+{codepoint:04X}' for codepoint in dropped)}")
    print(f"aliased {len(aliases)} sequence keys to {len({alias for alias, _ in aliases.values()})} glyphs")
    print(f"text faces: {', '.join(path.name for path in others)}")
    print(f"{output}: {output.stat().st_size} bytes, sha256 {hashlib.sha256(output.read_bytes()).hexdigest()}")
    print(f"{module}: {module.stat().st_size} bytes")


if __name__ == "__main__":
    main()
