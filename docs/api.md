# Library API

Render artifacts, read painted geometry, or edit Mermaid source with typed operations.

```ts
import { renderMermaidSVG } from 'agentic-mermaid'

const source = 'flowchart LR\n  Idea --> Ship'
const svg = renderMermaidSVG(source, { style: ['hand-drawn', 'nord'] })
console.log(svg)
```

Choose the task, then use the matching surface:

| Task | Start here | Result |
|---|---|---|
| Render an artifact | [Rendering](#rendering) | SVG, PNG bytes, or terminal text |
| Draw or animate the artwork yourself | [Resolved paths and text](#resolved-paths-and-text) | JSON with painted paths, text, transforms and semantic parts |
| Change existing source | [Editing](#editing) | A typed edit, verification findings and serialized Mermaid |

Agents with a shell can use `am capabilities --json` and `am styles --json` to
discover installed support. In MCP, use `describe_sdk` for mutation fields and
`execute` for the documented Code Mode functions. Resolved scenes are available
from the library and Code Mode; use `describe_sdk` with
`{ "capability": "resolved-scene" }` for their types and runtime limits.

## Typed parsers

`parseClassDiagram(source)`, `parseErDiagram(source)` and
`parseSequenceDiagram(source)` are exported from `agentic-mermaid`,
`agentic-mermaid/agent` and `agentic-mermaid/agent/core`. They accept complete
Mermaid source, including YAML front matter, init directives and accessibility
metadata, and return the renderer's typed model without running layout.

```ts
import { parseClassDiagram, parseErDiagram, parseSequenceDiagram } from 'agentic-mermaid'

const classes = parseClassDiagram('classDiagram\nclass Reader {\n<<interface>>\n+read(id: int) String\n}')
console.log(classes.classes[0].annotation, classes.classes[0].methods[0].params)

const er = parseErDiagram('erDiagram\nUSER {\nint id PK "primary key"\n}')
console.log(er.entities[0].attributes[0]) // { type, name, keys, comment, ... }

const sequence = parseSequenceDiagram('sequenceDiagram\nNote over A: Ready\nA->>B: Hello')
console.log(sequence.notes, sequence.activationEvents, sequence.boxes)
```

Class attributes and methods have visibility, type, static/abstract flags and
method parameters; annotations are separate. Relationships preserve marker and
line distinctions, including `--` versus `-->`. Sequence actors carry
`createMessageIndex` and `destroyMessageIndex` lifecycle bindings; notes and
standalone activations carry message-boundary indices. Titles are available on
each model. Class and ER style definitions are `Map` values.

The same entry points export `parseUsecaseModel(source)` and
`parseAgentflowModel(source)` for strict grammar inspection. UseCase returns
declaration Maps, relationships, JSON nodes and source statements; AgentFlow
returns its graph, metadata and source mappings, including endpoint occurrences
and complete container ranges. UseCase spans index the returned `source`; AgentFlow mappings address
the family payload after frontmatter and init removal. Neither helper uses the
editor's opaque fallback. Both use `MermaidSyntaxError` for authored-input
refusals and map known error positions against the original input. AgentFlow
metadata YAML and shape failures carry authored positions, including wrappers;
positions remain optional for other syntax failures.

These models are inspection data. Continue using `parseRegisteredMermaid` and
`as*` helpers for mutation and serialization. Class, ER and Sequence syntax failures use
`MermaidSyntaxError`; statement failures expose `diagramType`, `line` and
`column` when known. Public source parsers map known positions back to the input;
positions that cannot be mapped are omitted.

## Vocabulary

<!-- BEGIN GENERATED: diagram-terminology -->
A **family** is a Mermaid diagram type, such as Flowchart or Sequence. A **part** is an identified element of a Scene, such as a shape, connector, text or group. A **resolved primitive** is one painted path or text run; a part can contain many primitives. A **Scene primitive** is a unit of the pre-paint drawing contract, including document structure, shapes, text and markers. Source nodes, edges and other family-specific objects are distinct from drawing parts.
<!-- END GENERATED: diagram-terminology -->

<!-- BEGIN GENERATED: family-narrowing -->
Narrowing asks whether a parsed diagram has its family's structured, typed body. The family's narrower, an as* helper such as asFlowchart, returns that typed diagram, or null when the body is opaque; a null result does not mean the source is empty or invalid. A narrowed diagram can still keep unmodelled lines as opaque segments, which typed operations do not edit. Narrowing does not select one element or freeze layout coordinates.
<!-- END GENERATED: family-narrowing -->

The API names stay specific to their layer:

| API name | Meaning |
|---|---|
| `ParsedDiagram.kind`, `DiagramKind` | The source family discriminator. Other `kind` fields discriminate operations, Scene parts or resolved primitives. |
| `SceneNode`, `ShapeMark`, `ConnectorMark`, `TextMark`, `GroupMark` | Existing type names for Scene parts. A Scene node is not necessarily a source node; **mark** in these names means part. |
| `ResolvedPart.node` | The semantic Scene part paired with its backend-painted `primitives`. |
| `ResolvedPrimitive` | `ResolvedPath` or `ResolvedText`, after backend painting. |
| `ScenePrimitive`, `Geometry` | Scene primitive capability names and geometry, before backend painting. These are not `ResolvedPrimitive`. |

A **marker** decorates a path or connector at its start, end or interior
vertices, such as an arrowhead; it is distinct from the older word *mark*.
Use source-facing IDs for source objects and Scene IDs for parts. One source
object can produce several parts, and one part can produce several painted
primitives. Resolved primitives have no independent stable IDs. Entries in
`part.primitives` are associated through that part and its source-facing
identity where available. Entries in `scene.frame` have no containing part
or independent stable IDs.
The resolved-scene API's separate `marker-mid` limitation still applies.

## Versions

<!-- BEGIN GENERATED: api-versions -->
This reference describes source version **0.6.0**. The latest release recorded in the [changelog](../CHANGELOG.md) is **0.5.6** (2026-11-02). [Read that version's reference](https://github.com/adewale/agentic-mermaid/blob/v0.5.6/docs/api.md). Changes under **Unreleased**, including new exports, are not part of that recorded release.
<!-- END GENERATED: api-versions -->

```bash
npm ls agentic-mermaid
npm view agentic-mermaid version
```

The first command shows the installed version; the second asks npm for its
current release. For released APIs, read documentation at the release's Git tag.
A source checkout and successful build do not establish publication.

## Imports and runtimes

| Import | Use it for | Runtime |
|---|---|---|
| `agentic-mermaid` | SVG, ASCII/Unicode, resolved scenes and styles | Node, Bun, browsers and Workers; no native PNG addon imported |
| `agentic-mermaid/agent/core` | Parsing, typed editing, verification, layout, SVG and terminal rendering | Node, Bun, browsers and Workers |
| `agentic-mermaid/agent` | The agent/core operations plus native PNG | Node or Bun |
| `agentic-mermaid/browser/lazy` | `renderMermaidSVGAsync` with families loaded on demand | Browser ESM |

Use `/agent/core` for runtime-neutral editing and `/agent` when you also need
native PNG. The synchronous browser bundle is `agentic-mermaid/browser`.
Host-injected browser PNG is covered in the [advanced reference](./api-advanced.md#trusted-host-selected-graphical-backends).

## Rendering

These functions accept source text or a `ParsedDiagram` returned by
`parseRegisteredMermaid`. Parsing first is optional for artifact-only tasks.
Rendering is synchronous except for explicit async and browser PNG helpers.

```typescript
renderMermaidSVG(input: ParsedDiagram | string, options?: RenderOptions): string
renderMermaidASCII(input: ParsedDiagram | string, options?: AsciiRenderOptions): string
renderMermaidPNG(input: ParsedDiagram | string, options?: PngOptions): Uint8Array
```

| Function | Return value | Notes |
|---|---|---|
| `renderMermaidSVG` | One SVG document string | `idPrefix` separates resource IDs when embedding several diagrams. |
| `renderMermaidASCII` | Terminal text | Unicode by default; `{ useAscii: true }` selects seven-bit ASCII. |
| `renderMermaidPNG` | PNG bytes | Import from `/agent`. Use `scale` or `fitTo` for size. |
| `renderMermaidSVGWithReceipt` | `{ svg, receipt }` | Adds request identity and diagnostics. |
| `renderMermaidASCIIWithMeta` | `{ ascii, regions, actions, warnings, routeParity }` | Import from `/agent/core` or `/agent` for element/cell mapping. |
| `renderMermaidWithActions` | Artifact and inert action regions | Import from `/agent` for SVG, PNG, ASCII or Unicode interaction metadata. |

```ts
import { writeFileSync } from 'node:fs'
import { renderMermaidPNG } from 'agentic-mermaid/agent'

const png = renderMermaidPNG('flowchart LR\n  Idea --> Ship', {
  fitTo: { width: 1200 }, background: '#ffffff',
})
writeFileSync('diagram.png', png)
```

Use the same render options for verification and rendering. A style can affect
layout and typography as well as paint. Changing `seed` rerolls styled ink
without changing the semantic layout.

### Graph layout selection

For general use, retain the default layout policy. Treat `quality: 'balanced'`
and viewport-guided wrapping as experimental opt-ins, evaluated on your own
diagrams. Alternatives require additional computation and are accepted only
when they improve complete geometry without worsening any certified preference,
canvas width or height, routed wire length, or discretionary hyphen count.
This conservative policy rejects improvements that require an aesthetic tradeoff.
Combining the options does not guarantee that their gains compose.

Graph callers can opt into bounded quality exploration with
`graphLayout: { quality: 'balanced' }`. ELK may prefer source
order instead of fixing it when the original result has crossings or label
conflicts. Explicit adjacency and family-owned child order remain authoritative.
ELK exploration runs after the complete existing recovery policy; it cannot
displace a mandatory fallback.

For Flowchart, `graphLayout.viewport: { width: 800, height: 600 }` selects among
the original layout and up to two measured wrapping widths using the complete
diagram and title. It maximizes fit scale without increasing crossings or label
conflicts from the primary result, subject to the same non-regression comparison.
It does not rescale the output, change font
size, or replace an explicit `wrappingWidth`. Authored labels and hard line
breaks retain their provenance. Large graphs retain the primary result.

Ordering, port placement and wrapping share an allowance of two additional
logical producer calls; existing mandatory fallbacks are separately accounted.
`receipt.layoutOptimization` reports the work and strategies accepted during
that execution. Cached positioned output can perform no new optional work.
Nested public renders have separate allowances. All these choices are opt-in;
omitting them preserves the existing layout policy.

ELK.ts is the sole general graph-placement engine. Omitting `graphLayout`
uses ELK, including the forest inputs the retired Agentic backend used to place. Existing
specialized sequence, chart and terminal layouts remain in their family adapters.
There is no engine to select: `graphLayout` takes only `quality` and
`viewport`. The `backend` and `fallback` fields were removed in 0.6.0 and are
rejected like any other unknown field, with a hint naming the removal. Pass
`graphLayout: {}` where you passed `{ backend: 'elk' }` and want the receipt to
record the layout decision; omit `graphLayout` otherwise.

```ts
import { renderMermaidSVGWithReceipt } from 'agentic-mermaid'

const source = 'flowchart LR; Idea --> Ship'
const { svg, receipt } = renderMermaidSVGWithReceipt(source, {
  graphLayout: { quality: 'balanced' },
})
console.log(receipt.layoutDecisions)
```

The same bounded ELK candidate and option-degradation policy remains, with
shared shape, route, label, ownership and final certification checks. Removing
the Agentic backend does not turn unknown paint evidence into a passed certificate.

<!-- BEGIN GENERATED: graph-layout-limits -->
| Scope | Limit |
| --- | --- |
| Host nodes, including group frames | 5,000 |
| Host edges | 5,000 |
<!-- END GENERATED: graph-layout-limits -->

The host limits above apply to graph inputs. Independent routing and final
certification budgets may reject smaller diagrams; source configuration cannot
raise those limits.

The async `agentic-mermaid/browser/lazy` entry downloads ELK.ts only when
placement needs it. Payload reports include that selected solver and its dynamic
dependencies; there is no secondary graph solver to load.
The synchronous `agentic-mermaid/browser` entry remains an all-in-one bundle.

`am render --options` accepts the same `graphLayout` object. Mermaid source configuration is preserved and is
not an alias for these options. Terminal-cell placement retains its family
rules; Architecture's placement and extension families' graphical connector
companions honor these preferences. See [graph placement](https://github.com/adewale/agentic-mermaid/blob/main/docs/design/system/layout-backends.md) for
qualification and comparative measurement.

## Resolved paths and text

Use this API when another renderer needs the artwork AM actually drew,
including sketch strokes, expanded markers and multiline text runs.

```typescript
renderResolvedScene(input: ParsedDiagram | string, options?: RenderOptions): ResolvedScene
renderResolvedSceneWithReceipt(input: ParsedDiagram | string, options?: RenderOptions): RenderedResolvedScene
```

```ts
import { renderResolvedScene } from 'agentic-mermaid'

const scene = renderResolvedScene('flowchart LR\n  Idea --> Ship', { style: 'hand-drawn' })
for (const part of scene.parts) {
  console.log(part.id, part.node.identity, part.primitives)
}
```

| `ResolvedScene` field | Meaning |
|---|---|
| `version` | `RESOLVED_SCENE_VERSION`, currently `2`. |
| `family` | Registered family ID of the input diagram: both `stateDiagram` and `stateDiagram-v2` report `state`, even though State shares Flowchart's internal Scene lowering. Extension IDs retain their `family:` namespace. |
| `width`, `height` | Final viewport dimensions in root SVG user units. |
| `svg` | Byte-identical to `renderMermaidSVG(input, options)` for the same request. |
| `colors` | Resolved diagram colors. |
| `parts` | Top-level non-document Scene parts in Scene order, each with `id`, `role`, `kind`, semantic `node` and painted resolved `primitives`. |
| `frame` | Painted leaves outside those parts, including style backdrops. |

Resolved primitives describe what the selected backend actually drew, including sketch
strokes. Shapes become local SVG path data; `matrix: [a,b,c,d,e,f]` maps local
coordinates to root user space. Paint, stroke widths, dashes and text sizes
are resolved in local units. Paint colors are lowercase six-digit hex or
`none`; color alpha is folded into fill/stroke opacity, while `opacity`
includes group opacity. Markers follow their decorated path with
`marker: true`. Multiline labels become separate text runs, retaining font,
anchor, baseline and text-length fitting.

Hidden artwork is omitted. Filters, clip paths, masks, marker-mid, paint
servers, unsupported elements and unresolved live palettes throw an error
naming the owning part (or `frame`). This API requires a family with Scene
lowering. It does not execute interactive/hover rules or fetch fonts.
`RESOLVED_SCENE_VERSION` changes for removals or semantic changes; additive
fields keep the version. See the changelog for contract changes.

`part.id` is a Scene part ID. `part.node.identity?.id` is source-facing identity
where provided; they can differ (`node:A` and `A`). Use typed endpoints and
ownership where available rather than parsing identifier spelling. Ownership
is not yet populated for every companion part.

The scene is detached JSON. For host font metrics, bind a trusted
`TextMeasurementProfile` through `createMermaidRenderer`:

```ts
import { createMermaidRenderer } from 'agentic-mermaid'

const source = 'flowchart LR\n  Idea --> Ship'
const style = 'hand-drawn'
const renderer = createMermaidRenderer({
  textMeasurement: {
    id: 'example:fixed-width',
    version: '1.0.0',
    // Illustrative fixed-width advances; use your font's shaping metrics here.
    measure: ({ text, fontSize }) => [...text].length * fontSize * 0.6,
  },
})
const { scene, receipt } = renderer.renderResolvedSceneWithReceipt(source, { style })
// renderer.renderResolvedScene(source, { style }) returns just the scene.
// scene.svg equals renderer.renderMermaidSVG(source, { style }).
```

Both host methods accept source text or a `ParsedDiagram`. The factory snapshots
the profile and backend policy at construction, just as for its SVG methods.
Callbacks stay host-only; they cannot be supplied through `RenderOptions`.
`RenderedResolvedScene` is `{ scene: ResolvedScene, receipt: RenderRequestReceipt }`.
The receipt describes the SVG projection, including layout certification and the
measurement profile's id/version, never its callback. The standalone
`renderResolvedSceneWithReceipt` uses the ordinary default renderer. These
receipt-bearing and host-bound methods are library APIs; Code Mode retains
`mermaid.renderResolvedScene` with serializable options.

The scene's [types](https://github.com/adewale/agentic-mermaid/blob/main/src/scene/resolved-types.ts) describe every primitive
field; the [changelog](../CHANGELOG.md) records availability. Default Sankey
gradients require a solid-color configuration under this version's paint-server
limitation.

### Agent discovery and failures

The discovery additions and Code Mode method in this section are included in
**0.5.5**. Check the installed `am capabilities --json`
`resolvedScene` field, then call `describe_sdk` with
`{ "capability": "resolved-scene" }` for painted primitive fields, error fields
and limits. The existing family mutation discovery remains unchanged.

Code Mode exposes the same synchronous `mermaid.renderResolvedScene` API.
Library calls are runtime-neutral and do not fetch resources. Code Mode's
default serialized result limit is 2 MiB; hosts may lower it. Return only needed
parts rather than the complete SVG and Scene. Filtering the return value does
not reduce the work of rendering the scene; existing host admission and CPU
limits still apply.

Unsupported artwork throws `ResolvedSceneError` with
`code: 'RESOLVED_SCENE_UNSUPPORTED_ARTWORK'`, `partId`, `feature` and the existing
readable `message`. `feature` distinguishes cases such as `filter` and
`paint-server`. Missing Scene lowering or ownership uses
`RESOLVED_SCENE_UNAVAILABLE`. A failure returns no partial scene and does not
modify a previously returned artifact.

Pass this JavaScript body to Code Mode's `execute` tool to return selected
fields or a typed refusal:

```js
const source = 'flowchart LR; A-->B'
try {
  const scene = mermaid.renderResolvedScene(source)
  return { version: scene.version, parts: scene.parts.map(p => ({ id: p.id, primitives: p.primitives })) }
} catch (error) {
  return { ok: false, code: error.code, partId: error.partId, feature: error.feature, message: error.message }
}
```

Uncaught Code Mode failures retain the existing text error envelope. The on-demand
declarations augment the compact SDK declaration with typed parts and primitives. Discovery
keeps `part.node` opaque to bound its declaration size; library users can import
the complete `ResolvedScene` type. A Scene part ID such as `node:A` is distinct
from the authored node ID `A`.

### Checking diagrams in Markdown

```bash
am verify README.md --markdown --json
```

This opt-in mode runs the existing verifier on top-level Mermaid code fences and
returns `{ok,file,blocks}`. It checks all blocks even when one fails and uses
the normal verification exit status. Backtick and tilde fences of three or more
characters are supported, including longer fences around Markdown examples.
Non-Mermaid fenced examples and HTML blocks/comments are skipped as whole blocks.
Fences nested in lists or blockquotes require extraction by the host; this CLI
mode does not provide a full Markdown AST or whole-document coverage of them.

Each block reports its first physical source line. Warning lines are mapped to
the Markdown file; `lineIsBlockStart: true` explicitly marks the fallback when
no precise diagnostic location is available. CRLF files retain their physical
line numbering. An unclosed fence extends to EOF in static Markdown; streaming
hosts should decide when input is complete before invoking verification.
`render-markdown` still continues past invalid diagrams; verification is the
mode that fails for invalid blocks. No Markdown plugin is required.

## Editing

For new diagrams, author source, parse, verify, then render or return it. For
existing structured diagrams, parse, select the typed family, mutate, verify,
then serialize.

```ts
import {
  parseRegisteredMermaid, asFlowchart, mutate,
  verifyMermaid, serializeMermaid,
} from 'agentic-mermaid/agent/core'

const parsed = parseRegisteredMermaid('flowchart LR\n  API --> DB')
if (!parsed.ok) throw new Error(parsed.error.map(error => error.message).join('\n'))
const flow = asFlowchart(parsed.value)
if (!flow) throw new Error('Expected a structured flowchart')
const changed = mutate(flow, { kind: 'add_node', id: 'Cache', label: 'Cache' })
if (!changed.ok) throw new Error(changed.error.message)
const verified = verifyMermaid(changed.value)
if (!verified.ok) throw new Error(JSON.stringify(verified.warnings))
console.log(serializeMermaid(changed.value))
```

The family narrower `asFlowchart` returns the structured flowchart or `null`.
As defined in the [vocabulary](#vocabulary), narrowing selects the typed family;
a structural edit can recompute layout.

```typescript
parseRegisteredMermaid(source: string): Result<ParsedDiagram, ParseError[]>
mutate(diagram: ParsedDiagram, operation: AnyMutationOp): Result<ParsedDiagram, MutationError>
verifyMermaid(input: ParsedDiagram | string, options?: VerifyOptions): VerifyResult
serializeMermaid(diagram: ParsedDiagram, options?: SerializeOptions): string
```

| Function | Result and use |
|---|---|
| `parseRegisteredMermaid` | `{ ok: true, value }` or `{ ok: false, error: ParseError[] }`. Preserving unsupported source does not grant typed edit support. |
| Family narrower, such as `asFlowchart` | The typed family value or `null`. Discover names with `am capabilities --json`. |
| `describeOps(family)`, `opSignatures(family)` | Exact mutation fields or a compact menu. Look up unfamiliar operations instead of guessing. |
| `mutate` | A changed diagram or structured mutation error. The operation's `kind` selects its fields. |
| `verifyMermaid` | `ok`, `warnings`, layout and check evidence. Inspect severity and verification scope. |
| `serializeMermaid` | Mermaid source. **Does not run verification.** The caller must inspect verification before saving, sending or showing an edit. |
| `describeMermaidFacts`, `checkMermaid` | Semantic read-back and required/forbidden-fact checks for task-critical meaning. |
| `analyzeMermaid` | Non-rendering feedback-edge, action and available Gantt scheduling analysis. |
| `layoutMermaid`, `layoutMermaidWithReceipt` | Positioned boxes, routes, labels and optional regions. The latter accepts source too and includes a receipt. This is layout geometry, not backend-painted artwork. |
| `buildMermaid`, `createMermaid` | Programmatic authoring from typed operations; ordinary new diagrams can start directly as source. |

Opaque bodies preserve source but have no structured mutation. Report the
unsupported operation, or deliberately edit source and re-parse when requested.
See the [agent cookbook](./agent-api-cookbook.md) for batch edits and rollback.

## Render options

SVG, PNG, terminal text, layout and resolved scenes share `RenderOptions`;
applicability depends on output and family. See [style authoring](./style-authoring.md)
for precedence and custom looks. This table is generated from runtime descriptors:

<!-- BEGIN GENERATED: render-options -->
| Option | Type | Default | Meaning and applicability |
|---|---|---|---|
| `fontMetrics` | `'estimate' \| 'bundled-inter'` | `estimate` | Optional pinned Inter ASCII advances and pair corrections. Does not load fonts; unsupported runs retain estimates. Not consumed by terminal output. |
| `layoutHints` | `{ ranks?: Record<string, number>; adjacent?: string[][]; shortEdges?: string[] }` | unset | Relative ranks, sibling adjacency and short-edge preferences. Built-in families: flowchart, state, usecase, swimlane, agentflow. Not consumed by terminal output. |
| `graphLayout` | `{ quality?: 'balanced'; viewport?: { width: number; height: number } }` | unset | ELK graph placement quality preferences. ELK is the only graph engine, so there is no engine to select. Built-in families: flowchart, state, architecture, class, er, requirement. |
| `mergeEdges` | `boolean` | `true` | Allow optional post-layout fan-in/fan-out trunks in Flowchart, State, Usecase and Agentflow. False skips bundling; natural solver overlaps and shared endpoint geometry may remain. Built-in families: flowchart, state, usecase, agentflow. Not consumed by terminal output. |
| `layoutSafety` | `'report' \| 'strict'` | `report` | Report bounded layout evidence, still drawing a layout that fails certification only on drawable checks (verify then fails), or require a passed final certificate. Strict mode rejects missing, unverified or failed evidence. |
| `bg` | `string` | `#FFFFFF` | Background color or CSS variable. |
| `fg` | `string` | `#27272A` | Primary foreground and text color. |
| `line` | `string` | derived | Connector and secondary-line color. |
| `accent` | `string` | derived | Arrowhead, highlight, and data accent color. |
| `muted` | `string` | derived | Secondary text and label color. |
| `surface` | `string` | derived | Node and group surface color. |
| `border` | `string` | derived | Node and group border color. |
| `font` | `string` | `Inter` | CSS font family or stack. |
| `style` | `StyleInput \| StyleInput[]` | `crisp` | Registered Style/Palette name, inline StyleSpec, or left-to-right stack. |
| `padding` | `number` | `40` | Canvas padding in SVG user units. Layout keeps at least the 8-unit paint margin, so smaller values draw as 8. Built-in families: flowchart, state, architecture, c4, requirement, block, packet, kanban, eventmodeling, usecase, wardley, cynefin, swimlane, agentflow. Not consumed by terminal output. |
| `nodeSpacing` | `number` | family default (Flowchart and State: `28`) | Horizontal spacing between sibling nodes. Built-in families: flowchart, state, class, er, architecture, c4, eventmodeling, swimlane. Not consumed by terminal output. |
| `layerSpacing` | `number` | family default (Flowchart and State: `48`) | Vertical spacing between graph layers. Built-in families: flowchart, state, class, er, architecture, c4, requirement, usecase, agentflow. Not consumed by terminal output. |
| `wrappingWidth` | `number` | unset | Flowchart measured-label wrapping budget in pixels. Built-in families: flowchart. Not consumed by terminal output. |
| `componentSpacing` | `number` | extension-defined | Spacing between disconnected graph components for compatible extension families; no built-in family currently consumes it. Built-in families: none; extension-defined. Not consumed by terminal output. |
| `transparent` | `boolean` | `false` | Omit the painted SVG canvas background. |
| `interactive` | `boolean` | `false` | Enable hover tooltips for supported chart data points. Built-in families: xychart, pie, quadrant. |
| `shadow` | `boolean` | `false` | Paint explicit drop shadows on node shapes. Built-in families: flowchart, state, sequence, timeline, class, er, journey, sankey, c4, zenuml, swimlane, agentflow. |
| `class` | `{ hierarchicalNamespaces?: boolean }` | `hierarchicalNamespaces: true` | Class-diagram rendering controls. Built-in families: class. Not consumed by terminal output. |
| `kanban` | `{ maxWidth?: number }` | `maxWidth`: unset | Opt-in Kanban column wrapping with readable column widths. Built-in families: kanban. Not consumed by terminal output. |
| `pie` | `{ maxWidth?: number }` | `maxWidth`: unset | Opt-in Pie title and legend fitting without shrinking typography. Built-in families: pie. Not consumed by terminal output. |
| `radar` | `{ maxWidth?: number }` | `maxWidth`: unset | Opt-in Radar plot and legend fitting without shrinking typography. Built-in families: radar. Not consumed by terminal output. |
| `architecture` | `{ visual?: ArchitectureVisualOverrides }` | built-in metrics | Sparse architecture renderer visual metric and paint overrides. Built-in families: architecture. Not consumed by terminal output. |
| `timeline` | `{ maxWidth?: number }` | `maxWidth`: unset | Timeline layout controls. Built-in families: timeline. Not consumed by terminal output. |
| `journey` | `{ experienceCurve?: boolean }` | `experienceCurve: true` | User-journey graphical controls. Built-in families: journey. Not consumed by terminal output. |
| `gantt` | `{ dependencyArrows?: boolean; criticalPath?: boolean }` | both `false` | Gantt dependency and critical-path overlays. Built-in families: gantt. Not consumed by terminal output. |
| `mermaidConfig` | `MermaidRuntimeConfig` | source config | Mermaid-style recursive runtime configuration. |
| `embedFontImport` | `boolean` | `false` | Embed the Google Fonts import in SVG styles; PNG forces this off for offline rasterization. Not consumed by terminal output. |
| `compact` | `boolean` | `false` | Compact SVG serialization while preserving agent hooks. Not consumed by terminal output. |
| `idPrefix` | `string` | unset | Non-empty namespace for generated SVG definition IDs and local references. Not consumed by terminal output. |
| `security` | `'default' \| 'strict'` | `default` | Active SVG content is rejected in every mode; strict additionally rejects every external reference. Raw Mermaid themeCSS is never applied in either mode: the diagram draws without it and the config diagnostics name it. Not consumed by terminal output. |
| `ganttToday` | `string` | unset | Explicit deterministic date for the Gantt today marker. Built-in families: gantt. |
| `seed` | `number` | `0` | Deterministic re-roll seed for stochastic Styles. Not consumed by terminal output. |
<!-- END GENERATED: render-options -->

Inapplicable family-scoped fields produce `RENDER_OPTION_NOT_APPLICABLE` in a
receipt. `onConfigDiagnostic` is a library callback outside serializable options.
`certify: true` is also outside them: it computes the paint certificate during
the render, so `receipt.layoutCertification` is ready when read. Without it a
render computes none, and the first read of that field draws the same request
again to answer. The certificate is the same either way and never refuses a
drawing under `layoutSafety: 'report'`. SVG, PNG, layout and terminal renders
accept it, the async browser entries included; their output, receipts and
request digests do not change with it.
For untrusted JSON, use `validateSerializableRenderOptions` or the
[render-options JSON Schema](https://agentic-mermaid.dev/schemas/render-options.schema.json).
Terminal-only controls are in the [ASCII reference](./ascii.md).

For graphical Flowchart, State, Usecase and Agentflow output, `mergeEdges: false` skips the optional
post-layout fan-in/fan-out trunk pass. It preserves every authored edge, marker
and caption; it does not guarantee disjoint routes, since ELK and endpoint
routing can naturally converge. Omitted or `true` keeps the current default.
The bounded layout-cost profile can still disable this optional pass even when
`mergeEdges` is `true`. The field is a library/CodeMode/MCP render option, not a
Mermaid source directive or a terminal-cell routing control.

### PNG options

| Option | Type | Default | Availability and meaning |
|---|---|---:|---|
| `scale` | `number` | `2` | Portable: native/browser library, CLI, and local/hosted MCP. Zoom multiplier when `fitTo` is not set. |
| `background` | `string` | artifact background, then white | Portable on the same surfaces. Safe explicit PNG background color. |
| `fitTo` | `{ width?: number; height?: number }` | — | Portable on the same surfaces. Constrain output to exactly one positive width or height. |
| `minLabelPx` | `number` | `9` | Portable on the same surfaces. Warn with `BELOW_READABLE_SIZE` when rasterization puts the smallest measurable label below this effective-pixel floor; `0` disables the gate. The default is provisional product policy for general-purpose screen diagrams, not a universal readability or accessibility threshold. |
| `fontDirs` | `string[]` | — | Trusted native-host input: Node/Bun library, CLI, and local MCP only. Extra font directories for unbundled families and scripts the bundled fonts do not cover. Faces rank bundled, then these directories in order, then installed fonts: as a fallback a face draws only characters no earlier face maps (the Latin of a mixed Latin+CJK label stays Inter), while a family the diagram names draws all of its text. CLI: `--font-dirs <dirs>` (comma-separated). |
| `loadSystemFonts` | `boolean` | omitted | Trusted native-host input on the same native surfaces. Omitted: installed system fonts draw only characters no bundled or `fontDirs` face covers, so text the bundled faces cover is byte-identical on every host. `true`: load every installed font, so a diagram can name an installed family (host-dependent output). `false`: bundled and `fontDirs` faces only (use it for golden tests). CLI: `--system-fonts` / `--no-system-fonts`. The receipt records `fonts.systemFonts: 'fallback' \| 'all' \| 'none'`. |
| `onWarning` | `(w: PngRasterWarning) => void` | stderr | Native library callback only. Receives `PNG_FONT_COVERAGE` and `BELOW_READABLE_SIZE` warnings; callbacks never enter serializable requests or receipts. |

SVG font declarations do not load fonts. See [custom fonts](./custom-fonts.md)
and [rasterization details](./api-advanced.md#png-fonts-portability-and-rasterization).

## Errors and recovery

| Operation | Failure shape | Recovery |
|---|---|---|
| Parse | `{ ok: false, error: ParseError[] }` | Inspect every error's message and available source position. |
| Mutate | `{ ok: false, error }` | Use the code/message and operation schema; preserve the previous value. |
| Verify | `ok: false` with structured warnings | Inspect code, severity, origin and available evidence. |
| Render | Throws | Catch at the artifact boundary. Family/capability failures have exported error types; other failures can be ordinary `Error`. |
| Resolve artwork | Throws, naming the part and unsupported feature | Report the unsupported artwork or choose a supported representation. These errors currently have no dedicated stable code. |

```ts
import { parseRegisteredMermaid } from 'agentic-mermaid/agent/core'

const result = parseRegisteredMermaid('flowchart LR\n  Idea --> Ship')
if (result.ok) {
  console.log(result.value.kind)
} else {
  console.error(result.error.map(error => error.message).join('\n'))
}
```

`verify.ok` means no unsuppressed error was detected by the checks performed.
It does not establish visual perfection, complete semantic correctness or
portable, lossless canonical export. Check task-specific facts and review the
artifact when appearance matters. See [verification scope](./agent-mutation-policy.md).

### Untrusted input and deadlines

Render, verify and layout calls are synchronous. The [graph work
budgets](../SECURITY.md#graph-work-budgets) bound a diagram's size, not its
running time: a few hundred bytes of densely connected Mermaid can lay out for
over a minute. When the source is untrusted, render in a worker you can
terminate and treat the deadline as an abort, never as a reason to accept a
partial result. Layout stays deterministic; a deadline only decides whether
you wait for it.

```js
// render-worker.mjs
import { parentPort, workerData } from 'node:worker_threads'
import { renderMermaidSVG } from 'agentic-mermaid'

try {
  parentPort.postMessage({ ok: true, svg: renderMermaidSVG(workerData.source, { security: 'strict' }) })
} catch (error) {
  parentPort.postMessage({ ok: false, code: error.code ?? 'RENDER_FAILED', message: String(error.message ?? error) })
}
```

```js
// render-with-deadline.mjs
import { Worker } from 'node:worker_threads'

export function renderWithDeadline(source, timeoutMs = 10_000) {
  const worker = new Worker(new URL('./render-worker.mjs', import.meta.url), {
    workerData: { source },
    resourceLimits: { maxOldGenerationSizeMb: 512 },
  })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      void worker.terminate() // stops synchronous layout mid-run
      reject(Object.assign(new Error(`render exceeded ${timeoutMs} ms`), { code: 'RENDER_TIMEOUT' }))
    }, timeoutMs)
    worker.once('message', result => {
      clearTimeout(timer)
      void worker.terminate()
      if (result.ok) resolve(result.svg)
      else reject(Object.assign(new Error(result.message), { code: result.code }))
    })
    worker.once('error', error => { clearTimeout(timer); reject(error) })
  })
}
```

The same code runs under Bun. A worker per call pays the library's start-up
each time; a long-lived service keeps one warm worker and replaces it only when
a deadline fires, as the local MCP server does. Use a child process instead
when native PNG memory must be bounded too. In browsers, use a
[terminable Worker](./browser.md#untrusted-input-in-a-worker). The CLI
(`--timeout`) and both MCP servers already apply deadlines; SECURITY.md
[lists them](../SECURITY.md#time-bounds).

## Start-up in short-lived processes

In a script that renders once and exits, loading the library costs more than
rendering, and much of the load is the runtime compiling its code. Node (22.1
and later) and Bun can keep the compiled code between runs:

```sh
NODE_COMPILE_CACHE="$HOME/.cache/my-app" node render.mjs
```

One measurement, from importing the library to a first small flowchart, with
the cache already written:

| Runtime | Without | With | Cache on disk |
|---|---|---|---|
| Node 22.24 | 243 ms | 167 ms | 2.1 MB |
| Bun 1.4.5 | 265 ms | 205 ms | 20 MB |

The library does not set the variable: it applies to every module the process
loads and writes to disk, so it is the application's choice. Under Node, `am`
and `agentic-mermaid-mcp` turn the cache on for themselves, and
`NODE_DISABLE_COMPILE_CACHE=1` turns it off. A long-lived server gains only when
it starts. A CLI job over many diagrams avoids the repeated start-up altogether
by streaming them through one `am batch --jsonl` process.

## Advanced use

Use the [advanced reference](./api-advanced.md) for receipts, host-selected
backends, custom text metrics, parser observation, detailed source-preservation
examples and extension contracts. Use the [CLI](https://agentic-mermaid.dev/docs/cli/),
[MCP](./mcp-http-transport.md) or [agent cookbook](./agent-api-cookbook.md) for those
channels. You do not need those protocols to render or edit with the library.
