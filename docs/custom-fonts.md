# Fonts in custom styles

A custom style chooses a font family; the environment that renders the
diagram supplies the actual face. The public `StyleSpec` deliberately keeps
those responsibilities separate:

```json
{
  "$schema": "https://agentic-mermaid.dev/schemas/style-spec.schema.json",
  "name": "acme-report",
  "font": "'Acme Sans', Inter, system-ui",
  "colors": {
    "bg": "#fffdf8",
    "fg": "#171512",
    "accent": "#1d4ed8"
  },
  "stroke": "crisp"
}
```

`font` is a CSS family name or family stack. It does not load a file, register
a browser `FontFace`, or tell the PNG rasterizer where to find one. This keeps
the same style usable across SVG and PNG while each output surface resolves
fonts in its own way.

For the rest of the Style model — inline specs, registration, stacking, and
validation — see [Authoring styles](./style-authoring.md).

## Quick recipe

Save the JSON above as `acme-report.style.json`. For an SVG that declares the
family without making an external font request:

```bash
am render diagram.mmd \
  --format svg \
  --style acme-report.style.json \
  --security strict \
  --output diagram.svg
```

For a PNG, point the local rasterizer at a directory containing the matching
font faces:

```bash
am render diagram.mmd \
  --format png \
  --style acme-report.style.json \
  --font-dirs ./fonts \
  --output diagram.png
```

The same workflow through the library is:

```ts
import { readFileSync, writeFileSync } from 'node:fs'
import {
  renderMermaidPNG,
  renderMermaidSVG,
  validateStyleSpec,
} from 'agentic-mermaid/agent'

const source = readFileSync('diagram.mmd', 'utf8')
const style = JSON.parse(readFileSync('acme-report.style.json', 'utf8'))
const problems = validateStyleSpec(style)
if (problems.length) throw new Error(problems.join('\n'))

const svg = renderMermaidSVG(source, {
  style,
  security: 'strict',
})
writeFileSync('diagram.svg', svg)

const png = renderMermaidPNG(source, {
  style,
  fontDirs: ['./fonts'],
})
writeFileSync('diagram.png', png)
```

## Which font value wins

For the diagram-wide font, `renderMermaidSVG` follows this precedence, from
strongest to weakest:

1. The render call's explicit `font` option.
2. Mermaid `fontFamily` configuration.
3. Mermaid `themeVariables.fontFamily` configuration.
4. The resolved Style stack's `font` field.
5. The default, Inter.

`renderMermaidPNG` accepts the same shared `font` option and precedence as SVG.
`fontDirs` makes faces available to the rasterizer but does not choose the
family.

Within a Style stack, later entries win. For example, `[style, 'dracula']`
keeps the inline/file-loaded Style's font because `dracula` is a palette-only
Style; a later Style that defines `font` would replace it. A file's `name`
field does not register it automatically — give it a canonical `look:` or
`palette:` name and call `registerStyle(style)` before using that identity in a
library stack.

`validateStyleSpec` checks that `font` is a string. It cannot prove that the
family is installed, present under `fontDirs`, or available to a browser.

## Per-node graph labels

Flowchart, State, Agentflow, Swimlane and Usecase labels can select a local family through
an authored `style`, an assigned `classDef` or, except in Usecase,
`classDef default`:

```mermaid
graph LR
  A[Local monospace] --> B[Diagram font]
  classDef code font-family:monospace
  class A code
```

Assigned classes apply in order. A direct `style A font-family:...` wins over
the classes. The source retains a trailing `!important` on the selected
declaration. Measurement and paint use the family preceding that modifier.
The local family wins over the diagram-wide font for that label.
Other labels, group headers and code/member roles retain their own typography.
Size, weight, tracking, formatting and text transformations still follow their
existing rules. The same prepared block supplies wrapping, node dimensions,
connector placement and final SVG/PNG advances.

A leading unquoted generic `monospace` or `ui-monospace` is resolved locally to
`'Share Tech Mono', monospace` (or the corresponding authored generic stack).
Share Tech Mono is already bundled with the PNG renderer. This makes local
monospace PNGs use actual monospace glyphs even when system fonts are disabled.
The SVG declares the resolved stack; its viewer must still make that named
face available, or use the generic fallback. This does not load a browser font
or change the diagram-wide font policy.

Safe named families and named stacks retain their selection. Their availability
remains the host's responsibility: use `fontDirs` for PNG or preload faces in
the SVG viewer. A missing named face may fall back; the library does not claim
a font is installed merely because its family is declared. Local values outside
the portable CSS grammar remain in the source. Graphical output and host
measurement use the captured diagram font, and `verify` reports
`UNSUPPORTED_SYNTAX` with `local_font_projection` for the affected node.
This also covers unsupported functions and malformed local family values.
Existing missing-glyph PNG warnings apply to CJK and other scripts outside
the loaded faces' coverage.

Native raster input normalizes outer commas in family lists using the existing
quote-aware CSS reader. This compensates for a pinned rasterizer quirk where a
space before a quoted fallback could hide an available face. Family order and
commas/spaces inside quoted names are preserved. Authored source, public SVG
and host metric inputs retain their original stack; this performs no font
availability lookup. The common boundary also feeds browser/WASM raster hosts.

Relative `inherit`, `unset`, `revert` and `revert-layer`, and the renderer-owned
whole `var(--font)` reference, use the captured diagram font. A whole external
`var()` reference with a concrete fallback uses that fallback before layout;
nested fallbacks are supported. The source keeps its authored declarations.
Unicode and escaped literal family spellings outside the portable grammar,
an unsupplied external variable, platform-defined `initial` and expressions
that need host CSS also use the captured diagram font. Use a concrete family
or fallback when those host semantics matter. External stylesheets and later
CSS changes remain outside the geometry certificate.

Host `textMeasurement` callbacks receive this same resolved local stack and
monospace flag. Local faces participate in prepared-text caching; source edits
remain distinct in positioned-layout cache and receipt identity. Terminal cells
retain source styles and report their typography projection rather than loading
fonts.

## Trusted font measurement profiles

For the pinned Inter resources shipped with the package, graphical callers can
select a built-in partial profile without supplying executable callbacks:

```ts
const svg = renderMermaidSVG(source, { fontMetrics: 'bundled-inter' })
```

It uses natural advances and pair corrections for printable ASCII, normal
Inter at weights 400, 500, 600 and 700. Other families, weights, italic runs,
monospace and non-ASCII runs keep deterministic estimates and fallback shaping
protection. Pair corrections approximate default shaping; this is not a full
contextual shaping engine. Receipts identify
`agentic-mermaid:bundled-inter-ascii@1.0.0`.

This option does not load fonts. Make the matching faces available to the
browser or rasterizer as described above. The lazy browser entry downloads
the pair corrections only when selected. The default remains
`fontMetrics: 'estimate'`, which already measures printable ASCII by the same
natural advances, without pair corrections, and adds 0.15em of padding to
each measured run. Retain that default for general use. Opt into
`bundled-inter` when kerning-level matching to the pinned Inter faces
matters, after comparing your diagrams: it drops the padding and applies pair
corrections, which can change diagram dimensions and viewport fit. The
profile adds shipped bytes and can add layout work; it is not a general
performance or compactness improvement.

Do not combine `bundled-inter` with a host `textMeasurement` callback: choose
one measurement authority. Positioned-layout caches recognize the immutable
built-in profile and include its versioned identity in their key. Host callback
profiles retain their conservative cache bypass. Include warm calls as well as
first use when evaluating costs.

By default, graphical layout measures printable ASCII by the natural advances
of the bundled Inter faces, estimates other text by character class, and fits
SVG advances to that geometry. To lay out using your own
font metrics, bind an explicit profile to a trusted renderer:

```ts
import { createMermaidRenderer, type TextMeasurementProfile } from 'agentic-mermaid'

const textMeasurement: TextMeasurementProfile = {
  id: 'acme:bundled-fonts',
  version: '1.0.0',
  measure: input => fontEngine.width(input), // your preloaded font/shaping engine
}
const renderer = createMermaidRenderer({ textMeasurement })
const { svg, receipt } = renderer.renderMermaidSVGWithReceipt(source, {
  font: 'Acme Sans',
})
```

The synchronous callback receives displayed text, the selected font family,
size in pixels, weight, style (`normal` or `italic`), and a `monospace` flag.
Monospace runs name JetBrains Mono, matching the graphical renderer's code-font
preference. Return the natural horizontal advance before letter spacing:
wrapping and tracking are applied by the library. Widths must be finite,
non-negative, and at most 1,000,000 pixels. Line heights retain the existing
prepared-text rules. The profile is used throughout family layout and SVG
emission; it does not change terminal cell measurement.

Pass the same profile to `createMermaidPNGRenderer` or
`createMermaidBrowserPNGRenderer` to share graphical geometry and receipt
identity across outputs. The fonts must also be available to the rasterizer
through its normal font-loading mechanism. A measurement profile does not
load or embed font files.

Keep a profile's metrics and font resources stable for its `id` and `version`.
Change the version when its metrics or fonts change. For reproducible output,
measure from pinned font resources and a fixed shaping implementation. A host
may explicitly choose browser measurement after fonts load, but that remains
host-dependent; the library never selects Canvas implicitly. Profile fields
and callback references are captured at renderer construction, while mutable
state closed over by the callback remains the host's responsibility.

The selected identity appears as `receipt.textMeasurement` and in the
graphical execution decision; a custom identity participates in request
digests. Callbacks stay outside serialized options, Mermaid/Style config,
CLI/MCP data, and receipts. Omitting `textMeasurement` retains the deterministic
default (`agentic-mermaid:inter-estimate`, version `5.0.0`, exported as
`DEFAULT_TEXT_MEASUREMENT_PROFILE`) and leaves receipt shape unchanged.

## Resolution by output surface

| Surface | Where the face comes from | Custom-font control |
|---|---|---|
| SVG library/CLI | Browser, viewing application, or host-page CSS | `font`, `embedFontImport`, `security` |
| PNG library/CLI | Bundled faces, `fontDirs`, then OS fonts for uncovered characters | `font`, `fontDirs`, `loadSystemFonts` / `--no-system-fonts` |
| Live editor | Faces available to the editor page and browser | Font picker; no `fontDirs` |
| Local MCP `render_png` | Bundled faces, `fontDirs`, then OS fonts for uncovered characters | `fontDirs`, `loadSystemFonts` |
| Hosted MCP `render_png` | Faces bundled into the Worker | No filesystem font input; use local MCP/library/CLI for custom directories |
| ASCII, Unicode, JSON layout | Terminal/layout output has no font face | Style fonts do not apply |

### SVG

SVG output always declares the selected family through the root `--font` CSS
custom property and a `font-family` rule. The SVG renderer does not read
`fontDirs`.

By default, SVG output makes no font requests. Google Fonts imports are opt-in
via `embedFontImport: true`: a single plain family name such as `Acme Sans`
then produces a Google Fonts `@import`, and class and ER diagrams can also
import JetBrains Mono for their monospace labels. `security: 'strict'` omits
all of those requests even when `embedFontImport` is set, while keeping the
family declaration:

```ts
const svg = renderMermaidSVG(source, {
  style: { font: 'Acme Sans' },
  embedFontImport: true,
})
```

CSS variable references and family stacks are declared as-is and do not
produce an import for the selected family:

```ts
renderMermaidSVG(source, {
  style: { font: "'Acme Sans', Inter, system-ui" },
})

renderMermaidSVG(source, {
  font: 'var(--brand-font, Inter)',
})
```

With `embedFontImport: true`, the class/ER JetBrains Mono import still applies
to these renders unless strict security is enabled.

If the selected family is unavailable when the SVG is viewed, normal CSS
fallback applies. A family stack makes that fallback explicit.

Raw SVG declares the family through `var(--font, ...)`. Some static SVG
rasterizers, including resvg and librsvg, do not resolve CSS custom properties.
Use `renderMermaidPNG` for Agentic Mermaid's built-in workaround, or resolve
the font variable to a concrete `font-family` before feeding raw SVG to another
static rasterizer.

### Host-page and browser fonts

An inline SVG can use a face registered by its host document. A stylesheet can
map an installed face:

```css
@font-face {
  font-family: "Acme Sans";
  src: local("Acme Sans Regular"), local("AcmeSans-Regular");
  font-weight: 400;
}
```

Browser applications can also register bytes selected by the user:

```ts
const face = new FontFace('Acme Sans', await file.arrayBuffer(), {
  weight: '400',
})
await face.load()
document.fonts.add(face)
await document.fonts.load('400 14px "Acme Sans"')
```

Register one `FontFace` or `@font-face` rule per required weight, or accept the
browser's synthesized/fallback face for weights that are missing.

Register the face in the same document that displays the SVG, and wait for it
before displaying or raster-capturing the result. A raw SVG export still only
declares the family; it does not serialize a dynamically registered `FontFace`.
The public live editor can use faces already available to its page/browser,
but it has no filesystem `fontDirs` option or arbitrary font-file input.

### PNG

`renderMermaidPNG` renders offline with `@resvg/resvg-js`. It loads, in
this order:

1. The bundled Inter faces used by the text-metrics model.
2. The bundled faces referenced by built-in Styles: Caveat, EB Garamond,
   Architects Daughter, and Share Tech Mono.
3. DejaVu Sans as a per-glyph fallback for symbols Inter lacks.
4. Noto Emoji, a monochrome outline emoji face, as the last bundled fallback.
5. Any directories supplied through `fontDirs`.
6. Installed system font files, only for characters that none of the faces
   above covers. Pass `loadSystemFonts: false` to skip this step, or
   `loadSystemFonts: true` to load every installed font instead.

The CLI equivalents are `--font-dirs <dir[,dir...]>`, `--no-system-fonts` and
`--system-fonts`.

| `loadSystemFonts` | Installed fonts loaded | Receipt `fonts.systemFonts` |
|---|---|---|
| omitted (default) | only files covering characters no bundled or `fontDirs` face covers | `'fallback'` |
| `true` / `--system-fonts` | every installed font, after the bundled and `fontDirs` faces; a diagram can name an installed family, and the output depends on the host | `'all'` |
| `false` / `--no-system-fonts` | none | `'none'` |

For a character the requested family lacks, the rasterizer falls back to the
first loaded face whose character map contains it. It draws outline glyphs
only: a color-bitmap emoji face such as Noto Color Emoji or Apple Color Emoji
maps emoji but paints nothing for them. If such a face is reached first, the
emoji is lost even when a later face could draw it.

#### System font fallback

By default, the bundled faces are tried first and decide every character they
cover. Only characters that no bundled or `fontDirs` face covers fall through
to the faces installed on the host, such as CJK on a machine with Noto Sans
CJK, PingFang or Microsoft YaHei. Before rasterizing, the renderer reads the
character maps of the installed fonts (fontconfig's directories on Linux, the
standard font folders on macOS and Windows) and loads only the files it needs
for those characters, after every bundled and caller face. It loads no other
installed font, so by default an installed face can neither answer a family
request nor stand in for a generic family. `serif`, `sans-serif`,
`monospace`, `cursive` and `fantasy` all resolve to bundled Inter.

As a result:

- A diagram whose text the bundled faces cover loads no system font, and its
  PNG is byte-identical whatever fonts the host has. Its runtime provenance
  stays `fontSources: ['verified-files']`, `reproducibility:
  'content-addressed'`.
- When a system file is loaded, the PNG runtime provenance lists
  `'system-fonts'` in `fontSources` and reports `reproducibility:
  'host-dependent'`. The request receipt records the policy, not the fonts
  found: `fonts.systemFonts` is `'fallback'`, `'all'` or `'none'`. Portable
  substrates record `'fallback'`, so every substrate shares one receipt for
  one request.
- The bytes for characters outside the bundled set depend on the host's fonts.
  Render golden tests and other reproducible artifacts with
  `loadSystemFonts: false` (`--no-system-fonts`), with any extra faces in a
  dedicated `fontDirs` directory.
- Within one text run that contains such a character, the pinned rasterizer
  reshapes the whole run with the fallback face when that face covers every
  character in the run. A label mixing Latin and CJK can therefore draw its
  Latin letters in the system CJK face, as DejaVu Sans already does for a
  label whose only uncovered symbol it supplies. Text in other runs is
  unaffected.
- Reading the installed character maps costs time once per process, only
  when a render first meets an uncovered character; the maps are cached by
  file identity. On a Linux host with 119 font files, the first CJK render
  in a process took 0.23 to 0.33 s, most of it that scan. Afterwards, a small
  Latin-only flowchart rendered in about 12 to 14 ms in every mode, and a
  small CJK flowchart in 13 to 20 ms with fallback against 7 to 9 ms without.
  Asking resvg to load every system font instead cost 35 to 80 ms per render
  there. Hosts with many more installed fonts pay a longer first scan.

#### Font files on disk

The native rasterizer loads fonts only from files, so the PNG renderer writes
the bundled faces, and the fallback copies it makes of `fontDirs` and
installed faces, to a cache in the user's cache directory, which all of the
user's processes share:

| OS | Cache directory |
|---|---|
| Linux and BSD | `$XDG_CACHE_HOME/agentic-mermaid/fonts`, or `~/.cache/agentic-mermaid/fonts` |
| macOS | `~/Library/Caches/agentic-mermaid/fonts` |
| Windows | `%LOCALAPPDATA%\agentic-mermaid\fonts` |

Entries unused for a week, copies whose source font file has changed or gone,
and the least recently used entries beyond 512 MiB are removed. The directory
can be deleted at any time; a render that was using it draws again. Where the
cache directory cannot be created, or is not the user's alone to write (owned
by another user, or writable by everyone), each process keeps a private
directory under the OS temp directory instead and removes it at exit.

#### Why these fonts

resvg draws only glyph outlines that are present in the fonts it loaded. A
character no loaded face covers draws as an empty box or nothing.

- **Inter** is the face the text-metrics model is calibrated for, so labels
  fit their measured boxes.
- **Caveat, EB Garamond, Architects Daughter, Share Tech Mono** are the faces
  the built-in Styles name.
- **DejaVu Sans** covers symbols, arrows and scripts that Inter lacks.
- **Noto Emoji** is a monochrome outline emoji face, which resvg can draw. No
  other bundled face covers emoji, and color-bitmap emoji fonts (Noto Color
  Emoji, Apple Color Emoji) cannot be drawn by resvg at all. It adds 885,032
  bytes (about 0.58 MB compressed) to the package. The bundled copy is subset
  to map no digit or other text character that another bundled face covers:
  the rasterizer draws a whole label run in the first fallback face that
  covers all of it, so the full face would draw "12 🎉" with its own digits.
  Emoji sequences the face draws as one glyph (ZWJ sequences such as 👨‍👩‍👧‍👦,
  keycaps such as 1️⃣ and #️⃣, flags, and skin-tone variants) draw whole,
  beside any text: the rasterizer cannot merge a fallback face's ligature into
  a run of another face, so the PNG adapter replaces each such sequence with a
  private-use alias that only Noto Emoji maps to its glyph. Noto Emoji is
  monochrome, so a skin-tone modifier does not colour the glyph.
- **No CJK face is bundled.** Noto Sans SC would cover Simplified Chinese
  ideographs, but it is about 10.6 MB (6.3 MB compressed) per weight and still
  would not give Japanese or Korean their own glyph variants. CJK is therefore
  left to the host's installed fonts, or to faces you supply through
  `fontDirs`, as described under [Troubleshooting](#troubleshooting).

The family stored inside the font file must match the intended family token in
the Style's `font` value — normally the first family in its stack. Supply the
weights the diagram uses; Agentic Mermaid commonly emits 400, 500, 600, and
700. If an unbundled requested family cannot be resolved, PNG rasterization
uses Inter, with the other bundled faces available for per-glyph fallback.
By default installed system fonts never satisfy a family request: put the
face in a `fontDirs` directory, or pass `loadSystemFonts: true` to load every
installed font at the cost of host-dependent output.

## Diagnostics and layout limits

`PNG_FONT_COVERAGE` warns when the rasterizer will not draw a character, such
as a CJK or emoji code point. It applies the rasterizer's fallback rule to the
faces it loads. A character counts only if the face fallback reaches first
has an outline for it. Within one directory the load order is not
reproducible, so every face there that maps the character must draw it. The
check reads the text the rasterizer gets, so an emoji sequence drawn through
its Noto Emoji alias counts as covered. Other ZWJ sequences and combining
clusters still warn, because their shaping cannot be verified this way: the
pinned rasterizer draws a ligated sequence that shares a label with text from
another face as separate empty boxes. A variation selector such as the VS16
after `⚙️` only picks a presentation, so it does not make a cluster
uncertain.

By default the check also includes the installed system fonts it would fall
back to, so a host with a covering CJK font renders without a warning, and a
host without one gets a definite warning. On platforms whose installed set
cannot be enumerated, no system font is used and the warning says so. With
`loadSystemFonts: false`, a warning names `--no-system-fonts` when an
installed system font would cover the script. That hint reads the host's
fonts but never changes the PNG bytes.

It is a glyph-coverage check, not a family-presence check. If `Acme Sans` is
missing but Inter covers every Latin character, the render can fall back
without a coverage warning. Confirm custom-family output visually or with a
font-specific render fixture.

By default, diagram geometry uses the deterministic proportional measurement
contract recorded in `TEXT_MEASUREMENT_CONTRACT` (version 6); it never reads
ambient system-font state. Printable ASCII takes the natural advance of the
bundled Inter face for its weight (400, 500, 600 or 700; another weight takes
the nearest lighter face, and a weight under 400 takes 400), without pair
kerning. A letter that decomposes to an ASCII letter and combining marks, such
as é, takes its base letter's advance. Other characters take a
character-class estimate: none for combining marks, two units for CJK and
emoji, one unit otherwise. Each measured run adds 0.15em of padding. A trusted
measurement profile can explicitly replace those widths as described above.

Prepared ASCII text receives SVG `textLength` with
`lengthAdjust="spacingAndGlyphs"`, because loading a font resource does not
calibrate its metrics to the layout estimator. The `textLength` is the run's
glyph advance: its measured width without the padding (and without the
system-font reserve some labels keep for W and M), which stays as space at the
end of the run that the anchor leaves open. With the bundled Inter faces the
glyphs are therefore drawn at their natural width, give or take pair kerning;
a missing or wider face is scaled into the same advance, so text stays inside
its box. Plain lines are fitted as a whole. Mixed formatting retains each style
run's position and width; tracked text retains each grapheme's allocation. The
fitted span carries its own weight, style and decorations so native and
browser PNG can consume the same secured SVG without relying on nested-span
fitting behavior. Fonts other than Inter are scaled to Inter's advances rather
than changing deterministic layout.

Non-ASCII text keeps font shaping for joining scripts and combining clusters.
Its conservative measured band does not prove exact glyph pixels for arbitrary
installed fonts or host CSS. An emoji sequence (a keycap, flag, ZWJ, skin-tone
or tag sequence, by the Unicode emoji sequence rules: a keycap needs U+FE0F) is
measured as one emoji, as the PNG output and colour emoji fonts draw it, and
takes two terminal cells; a host font that draws one as separate components, such as a
flag as two letters where it has no flag glyphs, draws it wider than its band. Final certificates state their Scene scope (`'builtin-scene'`);
they are not post-raster glyph checks. Text outside printable ASCII and
Latin-1/Latin Extended-A, such as `→` or `★`, carries no fitted width, so its
certificate vouches for it only in the bundled faces it was measured in: exactly
in PNG output, where every generic family (`serif`, `sans-serif`, `monospace`)
is drawn in bundled Inter, and in SVG only where the viewer draws the named
face; a browser that draws a generic family, or the default stack without Inter
installed, in another face may draw those glyphs wider. Test long and formatted labels across
target families and output formats for visual quality.

## Troubleshooting

**The custom family is not visible in PNG.** Check the font's internal family
name, include the directory through `fontDirs`, supply the required weights,
and make sure Mermaid `fontFamily` configuration in the source is not
overriding the Style.

**The SVG requests a font from the network.** The render opted in with
`embedFontImport: true`; drop that option or render with `security: 'strict'`.

**The SVG looks different in another viewer.** The other environment did not
resolve the same family or selected a different fallback. Use a deliberate
family stack and make the required face available to that viewer.

**PNG warns about CJK or emoji.** Bundled Noto Emoji covers standard emoji, so
an emoji warning names a symbol outside it. By default an installed system
font that covers the characters is used automatically, so a warning means
neither the bundled faces nor this machine's fonts cover them. Install such a
font, or add a face through `fontDirs`. If you render with
`--no-system-fonts` and the warning names that flag, this machine already has
a covering face. For output that does not depend on the machine, keep the
faces in a dedicated directory and render with `--no-system-fonts`. Packages
that ship the Noto TrueType files work, for example:

```bash
npm install @expo-google-fonts/noto-sans-sc
am render diagram.mmd --format png --output diagram.png \
  --font-dirs node_modules/@expo-google-fonts/noto-sans-sc/400Regular
```

Point `fontDirs` at the weight directories you need: each Noto Sans SC weight
is about 10.6 MB, and the rasterizer loads every face under the directories
on each render. Noto Sans KR (6.2 MB) adds full Hangul. On Debian or Ubuntu,
`fonts-noto-cjk` or `fonts-wqy-zenhei` provide CJK faces under
`/usr/share/fonts`. Their `fonts-noto-color-emoji` package draws nothing in
PNG output, and the fallback never picks it.

## Related documentation

- [Authoring styles](./style-authoring.md) — Style fields, stacks, registration,
  validation, and the quality rubric.
- [Custom style cookbook](./custom-style-cookbook.md) — complete JSON examples
  and screenshots.
- [API reference](./api.md) — `RenderOptions` and `PngOptions`.
- [Security posture](../SECURITY.md) — strict SVG and external-reference
  guarantees.
- [PNG determinism](./quality.md#png-determinism) — bundled fonts and the
  reproducibility tradeoff of system fonts.
- [Bundled font inventory](../assets/fonts/FONT-LICENSES.md) — the faces shipped
  with the package.
