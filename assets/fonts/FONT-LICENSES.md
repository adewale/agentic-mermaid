# Bundled font licenses (production assets)

The `.ttf` files in this directory ship inside the `agentic-mermaid` npm
package so PNG rasterization (`renderMermaidPNG`) is deterministic and
offline: Inter (weights 400/500/600/700 — the weights the SVG output
requests) is the default face and the family the text-metrics model is
calibrated for; DejaVu Sans serves as the per-glyph fallback for symbols
Inter lacks; and the remaining OFL faces are the typefaces referenced by
the built-in styles (hand-drawn, excalidraw, watercolor → Caveat;
pen-and-ink, tufte → EB Garamond; freehand → Architects Daughter;
blueprint → Share Tech Mono). Noto Emoji, a monochrome outline emoji face,
is the last fallback, so emoji draw in PNG output without host fonts; the
website does not serve it to browsers. Custom styles that
reference other families can supply them via the `fontDirs` PNG option.

## OFL-1.1 faces

Each is redistributed from Google Fonts under the SIL Open Font License,
Version 1.1 (OFL-1.1), whose full text is reproduced below as required by OFL
condition 2. All are unmodified except `NotoEmoji-Regular.ttf`, a subset
described below.

| File | Typeface | Copyright / Reserved Font Name | Source |
|---|---|---|---|
| `Inter-Regular.ttf`, `Inter-Medium.ttf`, `Inter-SemiBold.ttf`, `Inter-Bold.ttf` | Inter (v4.001 statics, weights 400/500/600/700) | Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter) | fonts.google.com/specimen/Inter |
| `Caveat.ttf` | Caveat | Copyright 2014 The Caveat Project Authors (https://github.com/googlefonts/caveat) | fonts.google.com/specimen/Caveat |
| `EBGaramond.ttf` | EB Garamond | Copyright 2017 The EB Garamond Project Authors (https://github.com/octaviopardo/EBGaramond12) | fonts.google.com/specimen/EB+Garamond |
| `ArchitectsDaughter.ttf` | Architects Daughter | Copyright (c) 2010, Kimberly Geswein (kimberlygeswein.com) | fonts.google.com/specimen/Architects+Daughter |
| `ShareTechMono.ttf` | Share Tech Mono | Copyright (c) 2012, Carrois Type Design, Ralph du Carrois, with Reserved Font Name 'Share' | fonts.google.com/specimen/Share+Tech+Mono |
| `NotoEmoji-Regular.ttf` | Noto Emoji (Version 3.006, static Regular 400 instance, Google Fonts v65 as published in `@expo-google-fonts/noto-emoji` 0.4.8) | Copyright 2013-2026 Google LLC (no Reserved Font Name) | fonts.google.com/noto/specimen/Noto+Emoji |

### `NotoEmoji-Regular.ttf` subset

`NotoEmoji-Regular.ttf` is a Modified Version under the OFL: a cmap subset of
`400Regular/NotoEmoji_400Regular.ttf` from the npm package
`@expo-google-fonts/noto-emoji@0.4.8` (886,572 bytes, sha256
`24aaa2a20c9c06ffe9bf04284bfd1f14376a329d10122f902abe2770817eb504`). Its
copyright line declares no Reserved Font Name, so the subset keeps the name
Noto Emoji. The subset drops 17 text characters that another bundled face
already maps (NUL, CR, `#`, `*`, `0`-`9`, U+203C, U+2049, U+2139), so the PNG
rasterizer never draws digits or other text in Noto Emoji. It keeps every
other codepoint and GSUB sequence. Each of the 495 glyphs the face shapes an
emoji sequence to (a ZWJ sequence, keycap, flag, tag sequence or skin-tone
variant) also gets a private-use cmap alias: the glyph's own private-use
codepoint where the source has one (the keycaps' U+FE82C..U+FE837, the
flags'), otherwise the next free codepoint from U+F0000. The PNG adapter draws
each sequence through its alias, from the table the same run writes to
`src/noto-emoji-sequence-aliases.ts`, so keycap glyphs stay although their
digits left the cmap. It is 885,032 bytes, sha256
`9cf7e4fcd33009370232b4570a51141ab0c1d9cb199d32eab632150b37f63c92`,
regenerated with fontTools 4.63.0 and uharfbuzz 0.57.0 (Python 3.13) by:

```bash
python3 -m pip install fonttools==4.63.0 uharfbuzz==0.57.0
python3 scripts/build/subset-noto-emoji.py NotoEmoji_400Regular.ttf assets/fonts/NotoEmoji-Regular.ttf src/noto-emoji-sequence-aliases.ts
```

## DejaVu Sans (`DejaVuSans.ttf`, `DejaVuSans-Bold.ttf`)

DejaVu fonts are based on Bitstream Vera fonts. Copyright (c) 2003 Bitstream,
Inc. (Bitstream Vera Fonts license); DejaVu changes are in the public domain.
Redistribution permitted under the Bitstream Vera license terms:
https://dejavu-fonts.github.io/License.html

## SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007

PREAMBLE

The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS

"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS

Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION

This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER

THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
