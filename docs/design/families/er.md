# ER Diagram — Design Notes

## Overview

The ER family follows the standard parse → layout → render pipeline:
`src/er/parser.ts` → Basalt's ER stages (`src/basalt/families/er`: ELK
layered placement on the slab, routing, caption seats) → Basalt's ER paint
(direct marks, or SceneGraph lowering + a backend). The agent
surface owns a separate structured body (`src/agent/er-body.ts`) under the
structured-or-opaque contract.

Supported today:

- bare and aliased entity declarations (`CUSTOMER["Customer Account"]`) and
  entities with attribute blocks (`type name PK|FK|UK "comment"`). As in
  Mermaid's lexer, a line break is one more separator between statements and
  plain space inside a block: braces may share a line with attributes
  (`ORDER { int id PK date placed }`), an attribute's parts may run across
  lines, declarations may share a line (`A B`), and a generic type may hold
  spaces (`Map~string, int~`)
- relationships with the full Mermaid cardinality token set
  (`|| |o o| }o o{ }| |{`), identifying (`--`) and non-identifying (`..`)
  lines, and labels
- **`direction TB|BT|LR|RL`** (upstream v11.4+) — wired to layout
  (plan §ER 6)
- **flowchart-style `subgraph … end` groups** (repo #103) — see below
- accessibility directives, SVG/PNG/ASCII output

## Alias and composite-key evidence (2026-07)

**Why:** `CUSTOMER["Customer Account"]` separates stable identity from display
label, while `PK, FK` declares two badges for one attribute. The fixture is
[`er-alias-keys-demo.mmd`](./er-alias-keys-demo.mmd).

| Before (`7f5102a9`) | After |
|---|---|
| ![Alias declaration rendered as a blank CUSTOMER entity](./er-alias-keys-before.png) | ![Display alias and both key badges rendered](./er-alias-keys-after.png) |

**What to inspect:** before, the alias declaration and attribute block are
dropped, leaving `CUSTOMER (no attributes)`. After, the header reads `Customer
Account` and the row shows a `PK,FK` badge while the relationship still resolves
the stable `CUSTOMER` endpoint.

## Direction and spacing (2026-07 elevation)

`direction TB|BT|LR|RL` (shared grammar in
`src/shared/direction-statement.ts`) is parsed into `ErDiagram.direction`
and mapped through `directionToElk` from `src/layout/backend.ts` — the same
mapping the flowchart engine uses, not a copy.

**Deliberate divergence**: the fork's default ER flow stays **LR** (upstream
defaults TB). Changing the default would reflow every existing ER golden for
no user request; an explicit `direction TB` gets upstream's behavior.

RenderOptions `nodeSpacing`/`layerSpacing` thread into ELK (defaults 70/90
unchanged).

## Config (wire-or-warn, P4)

The typed `er` frontmatter section (`ErRuntimeConfig` in
`src/mermaid-source.ts`), applied by the family's SVG hooks
(`src/svg-family-hooks/er.ts`) through `applyErFrontmatterDirection` and
`resolveErRenderOptions` in `src/er/config.ts`. Render, layout and verify
share those hooks:

- **Wired**: `layoutDirection` (precedence: in-body `direction` statement >
  `er.layoutDirection` > LR default), `nodeSpacing`, `rankSpacing`
  (explicit RenderOptions win).
- **Lint** (`INEFFECTIVE_CONFIG`, Tier-3): <!-- BEGIN GENERATED: noop-keys:er -->`diagramPadding`, `entityPadding`, `fill`, `fontSize`, `look`, `minEntityHeight`, `minEntityWidth`, `stroke`, `theme`, `titleTopMargin`<!-- END GENERATED: noop-keys:er --> (the er descriptor's `config.noopKeys` in
  `src/agent/families.ts`, which the lint reads).

## Crow's-foot markers (glyph correction)

The SVG marker vocabulary now matches upstream's erMarkers reference
exactly (verified 2026-07):

| Cardinality | Glyphs | Marker |
|---|---|---|
| one and only one | `\|\|` | two ticks |
| zero or one | `\|o` / `o\|` | ONE tick + circle |
| one or more | `}\|` / `\|{` | crow's foot + ONE tick |
| zero or more | `}o` / `o{` | crow's foot + circle |

Before the correction, zero-or-one drew TWO ticks (reading as "one and only
one" plus a circle) and one-or-more drew no tick (indistinguishable from a
bare many). `src/__tests__/er-crowsfoot.test.ts` pins each marker by
primitive counts in the scene geometry and requires the four signatures to
be pairwise distinct. Existing `||` markers kept their historical two-step
float arithmetic so unaffected diagrams stay byte-identical. The ASCII
renderer's textual markers (`|`, `o|`, `>`, `>o`) already distinguished all
four and are unchanged.

## Subgraphs (repo #103)

One upstream parser test exercises flowchart-style
`subgraph … direction RL … end` inside an erDiagram (the opener may even
ride the header line: `erDiagram subgraph WithRL`). The contract:

- the strict family detector accepts the header-riding form
  (`detectDiagramTypeFromFirstLine` in `src/mermaid-source.ts`);
- the render parser models each block as a group with its id, optional
  `[title]`, parent and members, and the renderer draws it as an
  `er-subgraph` frame around its entities, an empty block included; a
  `direction` inside a subgraph lays out that group and does not leak to the
  diagram level;
- a subgraph's id names the subgraph wherever it is written, never an entity;
  verify reports attributes, an alias or a parent given to it by name;
- `class` and `style`, once the subgraph has closed (as in Mermaid), paint the
  frame: fill, border and title colour. `classDef default` styles entities
  alone. The terminal draws the frame plain and reports the style;
- verify reports no lint for a subgraph itself, since nothing is dropped;
- the agent body holds the same groups, and its ordered `ErStatement` list
  keeps each `subgraph`, scoped `direction` and `end` in source order around
  the typed entities and relationships. A line the grammar does not know stays
  in place as an opaque segment: verify reports it (`er_statement`) and
  rendering refuses it. Identity edits that would stale a preserved opaque
  reference are refused. A header-only `erDiagram` remains a structured blank
  canvas for typed authoring.

The former bench exclusion
`er-upstream-should-correctly-parse-direction-rl-inside-a-subgraph`
(`local-verify-gap`, tracked by #103) has been converted to an imported case
per its `convert-to-case` target.

ER group frames are derived after ELK places the entities, so ELK never
spaces anything against them. Compound packing (`separateErCompounds`) keeps
every non-member card or frame at least the sibling gap (20px) outside a
frame on both axes; a card that merely touches a group it does not belong to
read as one of its members (official ER example #14). A group that packing
moves along the flow to follow a group it is linked from also lines up with
that group: their frames share the edge at the start of the cross axis (the
top in LR, the left in TB), so groups with equal headers keep their members
in one row. ELK saw the members of unlinked groups as separate components and
stacked them across the flow; moving each along the flow alone stepped them
diagonally (official ER example #18). Once packing has moved anything, the
canvas fits the drawing rather than ELK's entity-only bounds.

Relationships with a frame end are rebuilt after packing, since ELK never
routed them. Two boxes whose facing sides share at least 24px meet with one
straight segment (below a frame's header strip when there is room), and
packing leaves a labelled frame gap room for the caption between both 18px
endpoint zones. A frame's relationship to a card inside another group meets
the card on a face whose way out passes no sibling, leaves the frame toward
that face, and runs in a lane the receiving group reserves below its members,
so it neither skirts the group outside its frame nor crosses the members'
own relationships (official ER example #18).

## Styling, ordered preservation, and terminal clearance

Entity `:::class` suffixes no longer alter semantic identity or create phantom
entities. `:::vip,hot` shorthand and `class A,B vip,hot` assignments retain
both class identities; paint merges in applied class-name order, with later
properties winning. `classDef`, class assignment, and inline `style` use the shared
`src/shared/style-props.ts` grammar; paint resolves before rendering and is
editable through `define_class`, single-class `set_entity_class`, and `set_entity_style`.
Aliases and comma-separated composite keys remain fully structured;
`set_entity_label` edits display labels without renaming ids.

`src/ascii/er-diagram.ts` reserves entity frames and attribute rows before
routing. Deterministic detours cannot cross a foreign entity box, and Unicode
labels are measured in display cells. Without groups, cards take longest-path
ranks along the flow (a relationship that would close a cycle runs back
against it), and each rank orders its cards by their neighbours in the
adjacent rank, so related cards face each other instead of sitting
diagonally apart with an unrelated card between them (official ER #0, #11).
Rows of the layout margin that no route uses are not drawn.
`er-typed-segments.test.ts` pins ordered
mixed typed/opaque preservation and identity-edit refusal;
`er-ascii-clearance.test.ts` pins terminal box and attribute-row clearance.
