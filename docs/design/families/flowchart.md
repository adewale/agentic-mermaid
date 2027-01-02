# Flowchart — family contracts

Legacy `A(-text-)` nodes have an elliptical outline. Quoted labels, typed
`set_shape {shape: "ellipse"}` edits and serialization retain that geometry
and label independently. Layout encloses the padded label inside the curve;
routing clips against the same ellipse that SVG and PNG paint. Terminal
output uses the existing circular corner markers and preserves the node's
ellipse identity and complete label.

Flowchart `classDef` declarations apply through explicit `class` assignments.
`classDef default` styles every node, wherever the line stands: a node's own
classes override it, and a `style` directive overrides both, property by
property. A subgraph takes it only when it is given the class `default`.
Swimlane, Agentflow and State read it the same way, except that a collapsed
Agentflow flow and a State note do not take it.
Subgraphs paint their own body and header with `fill`, `stroke`, `stroke-width`
and `stroke-dasharray`. A translucent fill covers the header and body once.
Header ink uses the composed surface where the backdrop is known, and an
explicit `color` selects the ink directly. Nested groups and their nodes keep
their own paint.

Node outlines accept `stroke-dasharray`. Complete rectangular nodes accept
`rx` and `ry` in SVG user units or pixels. One radius supplies both axes,
and each radius is capped at half the corresponding dimension. A zero
radius on either axis gives square corners. Routing uses the same curved
outline as SVG and PNG. Verification reports radii assigned to other
outlines. A trailing `!important` is removed when interpreting a selected
radius or dash declaration. The existing assignment order still selects the
declaration. An unsupported, negative or nonfinite radius retains the shape’s
intrinsic corners on both axes. An unsupported dash pattern uses the normal
border. Verification names the affected owner and property, and the source
retains the authored value. Terminal receipts identify graphical properties
projected to cell borders and labels.

Status: living contract for the flowchart-family elevation
(plan §Flowchart items 3, 6, 7, 8; repo issues #44 and #102).
Last updated: 2026-09-28.

Flowchart is the flagship family: the legacy `src/parser.ts` grammar feeds the
Basalt layout (`src/basalt/graph/`), which Basalt's Scene paint draws, the
ASCII grid, and the structured agent body
(`src/agent/flowchart-body.ts`). This document records the contracts added by
the elevation; the parser conformance floor lives in
[flowchart-parser-conformance.md](./flowchart-parser-conformance.md).

## Parser-integrity evidence (2026-07)

**Why:** quoted legacy-shape labels may contain their own shape delimiters,
and Mermaid identifiers are Unicode rather than ASCII-only. The fixture
[`flowchart-parser-integrity-demo.mmd`](./flowchart-parser-integrity-demo.mmd)
exercises both contracts in one graph.

| Before (`7f5102a9`) | After |
|---|---|
| ![Truncated rounded label and missing CJK nodes](./flowchart-parser-integrity-before.png) | ![Complete quoted label and connected CJK nodes](./flowchart-parser-integrity-after.png) |

**What to inspect:** before, the closing parenthesis inside the quoted label
terminates the node and both the edge and CJK component disappear. After, the
label is exact, its edge reaches `Done`, and `開始 --> 終了` is a second
connected component. The after render uses `--font-dirs
/System/Library/Fonts` only so the local Hiragino glyphs are visible; identifier
parsing itself is font-independent.

## Typed runtime config (`flowchart` section) — wire-or-warn

Upstream schema verified 2026-07-10
(mermaid.js.org config schema, FlowchartDiagramConfig).

| Key | Status | Effect |
|---|---|---|
| `nodeSpacing` | **wired** | → `RenderOptions.nodeSpacing` → ELK `spacing.nodeNode` |
| `rankSpacing` | **wired** | → `RenderOptions.layerSpacing` → ELK `nodeNodeBetweenLayers` |
| `wrappingWidth` | **wired** | measured-pixel auto-wrap of node labels at layout sizing |
| <!-- BEGIN GENERATED: noop-keys:flowchart -->`arrowMarkerAbsolute`, `curve`, `defaultRenderer`, `diagramPadding`, `htmlLabels`, `inheritDir`, `look`, `minNodeWidth`, `padding`, `subGraphTitleMargin`, `theme`, `titleTopMargin`<!-- END GENERATED: noop-keys:flowchart --> | **lint** | `INEFFECTIVE_CONFIG` Tier-3 warning naming the field |

- Wiring: `resolveFlowchartRenderOptions` in `src/flowchart-config.ts`.
  Warning: the lint list is the flowchart descriptor's `config.noopKeys` in
  `src/agent/families.ts`; verify's `INEFFECTIVE_CONFIG` lint reads it via
  `getFamily(kind).config` (`familyNoopConfigDiagnostics` in
  `src/shared/family-config-diagnostics.ts`).
- Explicit `RenderOptions` always win over frontmatter/init-directive config.
- `wrappingWidth` semantics mirror upstream: regular labels wrap **only when
  the key is explicitly configured** (so existing corpus geometry cannot
  drift); **markdown-string labels always wrap** at the upstream default of
  200 (`FLOWCHART_DEFAULT_WRAPPING_WIDTH`). Wrapping reuses the shared
  measured-pixel wrap extracted from the journey layout
  (`src/shared/prepared-text.ts` — P6, no fourth wrap fork). The ASCII renderer
  keeps its cell-width sibling (`src/ascii/wrap.ts`) and does not consume
  `wrappingWidth` (px does not map to cells).
- Wrapping is applied by the flowchart render hook
  (`layoutFlowchartWithConfig` in `src/render-family-hooks.ts`) **before** ELK
  sizing, so layout, renderer, and SVG see the same lines. The `state` family
  shares the base layout hook and reads none of the `flowchart` config section.

## v11.6 edge IDs (`e1@-->`) — stable edge identity

- `MermaidEdge.id` / `PositionedEdge.id` carry the authored ID through
  parse → layout → SVG. The serializer re-emits `id@` verbatim before the
  arrow operator; round-trip is byte-stable for `A e1@--> B`.
- SVG: the edge line carries `data-id="e1"` when authored; otherwise X4 gives
  it a deterministic endpoint/occurrence identity. Nodes, subgraphs, edges,
  and labels all carry `data-role`; relations also expose `data-from`,
  `data-to`, and typed ARIA semantics.
- Ops: `remove_edge.id` and `set_label.target` accept an authored edge ID
  first, then the endpoint forms `from->to` / `from->to#k`
  (`findEdgeIndexById` in `src/agent/flowchart-body.ts`).
- Edge IDs no longer force the opaque agent fallback and the
  `flowchart_edge_id` UNSUPPORTED_SYNTAX lint is retired. The closed edge
  metadata vocabulary (`animate`, `animation`, and `curve`) is modeled and
  serialized too. Static outputs preserve motion intent as `data-animate` /
  `data-animation` plus a deterministic dashed stroke; active SVG animation is
  never emitted because every output-security mode rejects active content.
  Unknown edge-metadata keys remain source-preserved and warned.
- `class e1 hot` now applies the matching `classDef` stroke/width to the edge
  line and its marker, and emits `hot` as a static SVG class. `linkStyle`
  default/index values still override the class paint. Active animation
  declarations inside `classDef` remain outside this static paint claim.

## v11.3+ typed shapes (`@{ shape: ... }`) — repo #44

- **One normalization table**: `src/flowchart-shapes.ts`
  (`FLOWCHART_V11_SHAPES` / `normalizeV11Shape`). Every documented short name
  and alias (48 canonical names; upstream shape table fetched 2026-07-10) maps
  to a canonical id + a rendering geometry from the existing `NodeShape` enum.
- **Exact** mappings (legacy bracket syntax draws the same symbol; no
  warning): `rect`, `rounded`, `stadium`, `cyl`, `diam`, `hex`, `lean-r`,
  `lean-l`, `trap-b`, `trap-t`, `circle`, `dbl-circ`, `fr-rect`, `odd`.
- **Approximate** mappings render the documented nearest geometry and emit
  the Tier-3 `flowchart_shape_substitution` lint naming the substitution
  (one warning per substituted node; never `UNKNOWN_SHAPE` for a documented
  name). Notable approximations: `delay`→rounded, `cloud`→rounded,
  `h-cyl`/`lin-cyl`/`datastore`/`bow-rect`→cylinder, `sl-rect`→lean-r,
  `hourglass`→diamond, `notch-pent`→hexagon, `f-circ`/`sm-circ`/`cross-circ`/
  `bang`→circle, `fr-circ`→doublecircle, `lin-rect`→subroutine,
  `tri`→trapezoid, `flip-tri`→trapezoid-alt, document/process/comment
  variants→rectangle.
- Model: `MermaidNode.shape` stays the drawn geometry; `semanticShape` is the
  canonical v11 id; `authoredShape` preserves the author's spelling, which the
  serializer re-emits verbatim (`A@{ shape: manual-input, label: "User Input" }`).
  The SVG node group adds `data-semantic-shape` beside `data-shape`.
- **Metadata entry grammar is shared**: `parseMetadataEntries` in
  `src/parser.ts` (comma- or whitespace/newline-separated entries,
  quote-aware) is consumed by both the render parser and the agent
  structured/opaque gate (`src/agent/flowchart-unsupported.ts`).
- Structured/opaque boundary: node metadata whose keys fall in the modeled
  set (`isModeledNodeMetadata` in `src/agent/flowchart-unsupported.ts`:
  shape/label plus `icon:`/`img:`/`form:`) with a documented shape name parses
  **structured**; undocumented shape names, unknown keys, and placement/size
  keys (`pos`, `h`, `w`, `constraint`) keep the lossless opaque fallback
  (undocumented shapes and unknown keys also get the `flowchart_node_metadata`
  lint — the #29 safety floor: label renders on a rectangle, metadata keys
  never become nodes).
- Image nodes: the render parser reads `w`, `h`, `pos` and `constraint` into
  `imageFrame` (`src/flowchart-image.ts`). Node sizing, label placement, the
  public `labelBounds` and the drawn placeholder share that one geometry: a
  `w`×`h` picture area stacked with the label (label above for `pos: t`,
  below otherwise). No security mode emits `<image>`, so the area holds a
  placeholder and verify reports `flowchart_image_placeholder`.
- Icon nodes share that geometry: the icon area is a square of the larger of
  `w` and `h` (each 48 when absent), stacked with the label on the `pos`
  side. A bundled glyph fills the square; an unregistered icon's fallback
  token sits at its centre. Like a picture, the icon and its label are one
  stack inside the node's `form` shape, where Mermaid frames only the icon.
- Ops: `set_shape` (and `add_node.shape`) accept both geometry names and any
  documented v11 name/alias; v11 names set `semanticShape`/`authoredShape`,
  geometry names clear them.

## Markdown strings (`"`…`"`) — repo #102

- The render parser accepts backtick-quoted labels on nodes (any shape,
  single-line; multiline via the quoted-rectangle and shape forms) and on
  edge labels (pipe and text-arrow forms): backticks are consumed and
  `**bold**` / `*italic*` markers render as weighted/italic SVG tspan runs.
  Measurement accounts for bold-run weight, and wrapping rebalances tags per
  line so emphasis cannot leak or disappear across a break.
- Explicit line breaks: real newlines inside the backtick string (and `<br>`)
  become label line breaks. Multiline strings are coalesced pre-parse
  (`coalesceFlowchartLines`, shared with verify and action analysis), joining
  on `<br>` — the label pipeline's canonical break token — so single-line
  shape grammars keep matching.
- Markdown labels auto-wrap at `flowchart.wrappingWidth` (default 200),
  matching upstream's markdown-only auto-wrap default.
- The agent body stays **opaque** for any backtick source, so the original
  bytes round-trip verbatim; `verify` is clean (render parity passes) with a
  Tier-3 lint explaining that the form is rendered but source-preserved rather
  than structurally mutable.
- A direction-less `flowchart` header now defaults to `TD`, so the exact
  upstream markdown fixture renders and is imported into the executable bench.

## Plain label text — upstream parity

- A plain (non-markdown) node, edge or subgraph label keeps `*`, `**` and
  `~~` as literal characters; only a markdown string formats them.
- Every label trims its boundary whitespace, quoted or not, as upstream's
  flowchart DB does. A `@{ label }` value trims too (upstream keeps it, but it
  renders the same), so the bracket form the serializer emits re-parses to
  the same label. A node or subgraph label that trims to nothing is empty; an
  edge label that trims to nothing is no label.
- Typed mutations (`add_node`, `set_label`, `add_edge`, `add_subgraph`) trim
  their `label` the same way, so the typed body holds the label its
  serialized source re-parses to.
- A quoted string has no escapes, as upstream: a `"` always closes it and a
  `\` is literal. `#quot;` is Mermaid's spelling of a `"` inside a label; the
  parser reads it as `"` (other entity codes stay literal, see TODO.md). An
  apostrophe never delimits a string, so `A[it's];B[y]` is two statements.
- `@{ label }` values are YAML, so the serializer writes `\` as `\\` there.
- The serializer writes `"` as `#quot;` and quotes a label or subgraph title
  whenever upstream rejects the bare form: a bracket, `|`, `"`, `@` or `;`, or
  a leading `/`, `\`, `-` or `~~~`. It writes an empty label as `" "` because
  upstream rejects `""`.

## Mutation menu

Operations follow the shared prescriptive-error contract and are derived through
the family registry into the schema, mutation dispatcher, SDK declaration, and types:

- `set_shape(id, shape)` — geometry or v11 name/alias.
- `set_direction(direction, subgraph?)` — diagram direction, or a subgraph's
  `direction` override. The body and the writer keep an override; layout
  drops it for a subgraph that links cross and whose members are not linked
  to each other, which follows its parent's direction
  (`flowchart_subgraph_direction_inherited`, docs/project/divergences.md).
- `add_subgraph(id, label?, parent?, members?)` — members are existing nodes
  MOVED into the new subgraph (the state `make_composite` precedent);
  duplicate ids and unknown members reject prescriptively.
- `remove_subgraph(id, removeMembers?)` — default dissolves the box (members
  move to the parent scope, children are promoted); `removeMembers: true`
  deletes member nodes and their edges.
- `move_node(id, subgraph | null)` — null = top level.
- `define_class(name, style)` / `set_node_class(id, className | null)` /
  `set_node_style(id, style | null)` — style strings parse through the
  parser's own `parseStyleProps` (one style grammar); empty parses reject.

Every op round-trips: serialize → render-parse reproduces the edit (P3;
`flowchart-op-menu.test.ts` re-parses through `src/parser.ts`).

## Guards

- `flowchart-runtime-config.test.ts` — wire-or-warn partition, spacing/wrap
  wiring, no-config byte stability.
- `flowchart-edge-ids.test.ts` — id modeling, byte round-trip, SVG data-id,
  op targeting, edge-metadata opacity.
- `flowchart-v11-shapes.test.ts` — full vocabulary coverage against the
  documented table, exact-geometry equivalence with legacy syntax,
  substitution lints, authored-spelling round-trip, opaque fallbacks.
- `parser.test.ts` — one quote-aware shape scanner covers delimiters inside
  quoted labels across legacy shapes, and the shared Unicode identifier
  grammar keeps CJK bare/shaped nodes connected rather than emptying the graph.
- `property-upstream-flowchart.test.ts` — grammar differential against pinned
  upstream Mermaid, including literal `*`/`~`, boundary whitespace, `;`, `"`,
  `\` and `'` in labels, serialize → re-parse round-trip, and upstream reading
  our serialized output as the same diagram. The generator skips sources
  upstream's preprocessor rewrites (BUG-18 in [#363](https://github.com/adewale/agentic-mermaid/issues/363)).
- `flowchart-markdown-strings.test.ts` — styled bold/italic runs and metrics,
  balanced formatting across wraps, explicit breaks, default auto-wrap,
  verbatim opaque round-trip, and the exact #102 sample.
- `flowchart-op-menu.test.ts` — the widened menu, registry + schema + mutator
  + conformance.
- The geometry baseline covers 32 flowchart records, while semantic identity
  and styled-output suites cover the renderer projections.
