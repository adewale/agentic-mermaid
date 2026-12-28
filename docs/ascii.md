# ASCII and terminal output

Agentic Mermaid can render Mermaid diagrams as terminal text. Unicode box drawing is the default; 7-bit ASCII is available for logs, email, CI output, and constrained terminals.

Built-in terminal families use a [shared terminal compositor](https://github.com/adewale/agentic-mermaid/blob/main/docs/project/terminal-composition.md)
for owned cell geometry. ASCII/Unicode alphabet selection and plain, ANSI or
terminal HTML encoding derive from that drawing. SVG/PNG retain separate pixel
geometry; family placement and routing retain their own constraints.

## Quick start

```ts
import { renderMermaidASCII } from 'agentic-mermaid/ascii'

const unicode = renderMermaidASCII(`flowchart LR
  API --> DB`)
const ascii = renderMermaidASCII(`flowchart LR
  API --> DB`, { useAscii: true })
```

The `agentic-mermaid/ascii` entry exports the same synchronous renderer,
`renderMermaidASCIIWithReceipt`, and `AsciiWidthError` as the package root.
It shares built-in and registered extension families with the other package
entries. Full receipts can request layout and Scene evidence, so those
implementations remain available when importing this entry alone.

CLI:

```bash
am render diagram.mmd --format ascii
am render diagram.mmd --format unicode
```

## Options

`AsciiRenderOptions` extends the canonical shared `RenderOptions` used by SVG
and PNG, so Style stacks, colors, font choice, security policy, and other
shared request fields enter through the same boundary. Call
`sharedRenderOptionsJsonSchema()` for the machine-readable shared field set.
The options below are terminal-specific.

```ts
renderMermaidASCII(source, {
  useAscii: true,
  paddingX: 4,
  paddingY: 2,
  boxBorderPadding: 1,
  colorMode: 'none',
  targetWidth: 80,
})
```

| Option | Type | Default | Meaning |
|---|---|---:|---|
| `useAscii` | `boolean` | `false` | Use `+`, `-`, `|` instead of Unicode box drawing. |
| `paddingX` | `number` | `5` | Horizontal spacing between boxes, in cells: an integer from 0 through 256. |
| `paddingY` | `number` | `5` | Vertical spacing between layers, in cells: an integer from 0 through 256. |
| `boxBorderPadding` | `number` | `1` | Padding inside node boxes, in cells: an integer from 0 through 256. |
| `colorMode` | `string` | `'auto'` | `'none'`, `'auto'`, `'ansi16'`, `'ansi256'`, `'truecolor'`, or `'html'`. |
| `theme` | `Partial<AsciiTheme>` | — | Override terminal colors. |
| `maxWidth` | `number` | — | Deprecated best-effort label wrapping; the canvas may exceed it. |
| `targetWidth` | `number` | — | Hard maximum in terminal display cells; impossible geometry throws `AsciiWidthError` with code `ASCII_TARGET_WIDTH_IMPOSSIBLE`, whose `requiredWidth` is a width the same request renders at (checked by rendering it; not necessarily the narrowest). |

Terminal drawing has its own work ceilings on top of the
[graph work budgets](../SECURITY.md#graph-work-budgets). Routes that share
cells keep every owner of each shared cell, so densely overlapping wiring (an
all-to-all fan of 26 × 26 nodes or more, or a complete DAG of 40 nodes)
exhausts them within about five seconds. Card-routed families (class, ER,
requirement, block, C4 and swimlane) widen their corridors and retry when
greedy routing fills one, within one shared cell-search ceiling
(`route-search`, 4 million cells); an all-pairs table of 20 entities with
attributes renders, a 20 × 20 bipartite table whose relations carry distinct
labels refuses. When a class, ER, requirement or block diagram exhausts that
ceiling, each complete-bipartite block of alike relations (`A0..A19 --> B0..B19`:
one kind, and one label and cardinality text or none) draws as one bus instead
(an ER diagram without groups then ranks its entities along its direction; a
block diagram needs the two sides in facing rows of its authored grid): one port
per card, collector and distributor runs meeting at one junction, and every
relation keeping its own identity, endpoints, markers and connected owned ink.
Other relations touching the block's cards route on their own and cross the
bus only perpendicularly.
The block's shared label is written once beside the junction, and its shared
cardinalities once beside each card's port.
A block of at least 9 cards on each side (12 for ER and block diagrams) cannot
route relation by relation within the ceiling, so it draws as a bus at once,
without that search first. C4 and swimlane diagrams draw no buses: their
placement wraps or spreads a block's sides so that its relations leave through
different card faces, which one bus cannot join.
A render places at most 2,000,000 cells in all (`cells`), counting every
candidate canvas of a routing retry, the fallback grid, width searches, copies
and layers, since each placed cell is held until the engine collects it:
drawing ran out of a 3 GB address space from about 2.6 million on flowcharts
of nested subgraphs. A box's blank interior is placed once, on the canvas. A
300-node tree places 1.87 million; real diagrams, at padding up to 12, far
fewer. A flowchart-style graph's and a Packet diagram's canvas is also
measured before any box is drawn (`canvas`): one of more than 2,000,000 cells,
whose text could not be certified, is refused at once.
A render that would exceed one throws
`TerminalWorkLimitError` with code `TERMINAL_WORK_LIMIT`, naming the exhausted
`resource`, instead of drawing a partial diagram; CLI and MCP report it as
`RENDER_FAILED` with origin `source`. Render such diagrams as SVG or split them.

HTML is an escaped terminal projection, selected programmatically with
`renderMermaidASCII(source, { colorMode: 'html' })`. It is not a standalone
`am render --format` value; CLI discovery advertises only directly supported
artifact formats.

## ASCII with metadata

Agents and TUIs can use `renderMermaidASCIIWithMeta` to map terminal cells back to diagram regions:

```ts
import { renderMermaidASCIIWithMeta } from 'agentic-mermaid/agent'

const { ascii, regions, actions, warnings, routeParity } = renderMermaidASCIIWithMeta(source)
```

For built-in terminal output, `regions` comes from the drawing retained
by that render. `canvasRow`, column bounds and `rowSpan` describe a primary text
occurrence or an explicitly allocated container/route rectangle. That rectangle
can include empty cells. Use `ownedCellSpans` for exact occupied cells, including
authored spaces and wide-character continuations; `occludedCellSpans`, when
present, describes relationship coverage hidden behind opaque marks. Repeated
labels retain separate element identities, and parent references include
`parentId` and `parentKind`. These fields support cell-based hit testing without
searching the rendered label text.

`projectedText` preserves deliberately empty rows of its primary logical text
occurrence, including leading and trailing rows. Separate occurrences do not
acquire newlines merely because they are far apart on the canvas. Empty rows
retain provenance without inventing occupied cells.

Family parsing retains authored identities and endpoints. Shared display
preparation neutralizes C0/C1 controls before pixel or cell fitting, while typed
IDs, connector references and action targets remain exact. XML attribute
serialization separately preserves identity whitespace. Sankey's CSV parser
receives physical authored rows, including blank rows inside quoted labels.

`actions` contains inert action metadata only; a host decides whether and how to
handle it. `routeParity` records route intent and projection limits; it does not
certify identical SVG/terminal paths or guarantee that every family layout can
fit. Terminal drawing does not consume SVG route certificates directly.

Inspect `warnings` for refused geometry and feature-specific projection losses.
An edge region with ports is not evidence that its label was painted: check its
owned/projected text and any collision diagnostic. Compound graph placement
keeps child containers atomic within their parent; parallel/reciprocal allocation
reserves physical ports and complete labels before routing. Bounded allocation
can still fail, and a diagnostic must not be treated as a successful route.
String-only extension hooks report `TERMINAL_OWNERSHIP_UNAVAILABLE`; metadata
does not invent regions from their text.

## Reversing simple flowcharts

```ts
import { asciiToMermaid } from 'agentic-mermaid/agent'

const result = asciiToMermaid(ascii)
if (result.ok) {
  const source = result.value // reconstructed Mermaid source
}
```

`asciiToMermaid` returns a `Result<string, ParseError[]>`: `result.value` holds the
Mermaid source on success, and `result.error` lists parse errors (e.g. `NO_BOXES`)
otherwise. This is best-effort and lossy. It is useful for simple linear flowcharts,
not for reconstructing arbitrary Mermaid source.

## Supported families

Family support is registry-driven rather than maintained as a second list in
this guide. Run `am capabilities --json` for live discovery.

Style appearance is projected to terminal colors and glyphs. Use a
receipt-bearing render API to compare its `appearanceDigest` with graphical
outputs, and inspect projection diagnostics when a graphical feature has no
terminal equivalent. `colorMode: 'auto'` disables color for non-TTY output,
`TERM=dumb`, and `NO_COLOR` before considering color-depth hints.

PNG output is separate: use `renderMermaidPNG(source)` or `am render --format png --output file.png` when a raster artifact is required.

## XY charts

XY charts render to a compact terminal plot:

```ts
const chart = renderMermaidASCII(`xychart-beta
  title "Latency"
  x-axis [p50, p95, p99]
  y-axis "ms" 0 --> 500
  line [50, 180, 420]`)
```

Use SVG or PNG for publication-quality chart artifacts; use ASCII/Unicode for terminal summaries and agent-visible evidence.
