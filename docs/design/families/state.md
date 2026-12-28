# State (`stateDiagram-v2`) Design Note

## Overview

Design choices behind Agentic Mermaid's state-diagram implementation after the
family-elevation wave (plan §State 1, 2, 6, 7; repo issue #118 state half).

Pipeline:

- `src/state/parse-core.ts` — THE state grammar for notes, pseudostate
  stereotypes, history endpoints, transitions, and concurrency separators.
  Two consumers — the render parser and the agent body — so the surfaces
  cannot drift (the class/journey parse-core precedent).
- `src/parser.ts` `parseStateDiagram` — renderer-grade parser → `MermaidGraph`
  (shared with flowchart layout/render; state adds `stateNotes`, the Batch-4
  pseudostate shapes, and concurrency-region subgraphs).
- `src/agent/state-body.ts` — structured `StateBody` (parse / serialize /
  mutate / verify; structured-or-opaque fallback).
- `src/basalt/graph/` — Basalt's placement and route stages, including the
  post-freeze `placeStateNotes` stage; direction-aware fork/join bar sizing.
- `src/route-contracts.ts` — the self-loop arc router (typed route class with
  its own certificate vocabulary; shared with flowchart).
- `src/basalt/paint/` — bars/choice/history shapes (`nodes.ts`), note boxes
  (`notes.ts`), dashed concurrency-region separators (`groups.ts`).

## Runtime config honesty

`state` has a typed `StateRuntimeConfig` covering Mermaid's documented
stateDiagram section. Ten fields have faithful equivalents and are wired:
node/rank spacing, node padding/radius/font size, composite-title size,
fork width/thickness, note margin, and concurrency-divider margin. Legacy
Dagre/fixed-metric fields, invalid values, unknown keys, and unavailable
renderer selections emit qualified `INEFFECTIVE_CONFIG` diagnostics.
Frontmatter, `%%{init}%%`, explicit `RenderOptions.mermaidConfig.state`, and
hosted render tools share the classifier in `src/state/config.ts`;
`state-config.test.ts` pins every field and its discriminating geometry.

## Input model

Rendering a parsed State diagram uses its `canonicalSource` to retain global
statement and paint order, which the nested `StateBody` does not record.
`mutate`, builders and payload loading rebuild that source when publishing
changes. Use `mutate` for typed edits; after manual body edits, serialize and
reparse before rendering. Serialization preserves ownership and content but
does not promise the original interleaving of statements across scopes.

Modeled constructs (both surfaces):

- `stateDiagram-v2` / `stateDiagram`
- `state "Label" as id`, `id : Description`, composites `state X { … }`
  (nestable, per-composite `direction`)
- transitions `from --> to [: label]`; endpoints `[*]`, plain ids, and
  history references (`[H]`, `[H*]`, `Base[H]`, `Base[H*]`)
- pseudostate stereotypes `state id <<fork|join|choice>>` and the PR #5700
  history forms `<<history>> / <<H>> / <<deephistory>> / <<H*>>`
  (shorthands normalize to `history` / `deep-history` on parse)
- notes: `note left|right of X : text` and the block form
  `note left|right of X … end note` (body lines joined with `\n`)
- `--` concurrency separators inside composites as first-class ordered
  `StateRegion[]` on both parser surfaces
- bare state declarations, hyphenated composite ids, `classDef`,
  `class`/`cssClass`/`:::`, inline state paint, and transition paint

Resolution details:

- Note targets are auto-declared (upstream parity); a note on a composite
  anchors to the composite's box.
- `X[H]` / bare `[H]` resolve to ONE history node per composite
  (`Working[H]`), labeled `H`/`H*`, shape `state-history`. A bare `[H]`
  inside composite `C` is the same node as `C[H]`.
- Each `--` splits the enclosing composite into region subgraphs
  (`X__r1`, `X__r2`, …) flagged `concurrencyRegion` — members land in their
  region, so containment is by construction.

## `:::` class shorthand evidence (2026-07)

**Why:** `A:::urgent` decorates state `A`; it must not become a description or
change semantic identity. The fixture is
[`state-style-shorthand-demo.mmd`](./state-style-shorthand-demo.mmd).

| Before (`7f5102a9`) | After |
|---|---|
| ![Class shorthand leaked into the state label](./state-style-shorthand-before.png) | ![State identity preserved and class paint applied](./state-style-shorthand-after.png) |

**What to inspect:** before, the node is visibly named `::urgent`. After, it is
`A`, has the authored red class paint, and the transition remains attached to
that same state.

## Rendering

- **Fork/join** (`state-fork`/`state-join`): filled bars perpendicular to the
  effective flow direction (70×10 in TB, 10×70 in LR), drawn with the text
  color. Bars are rectangles to the route engine (`RECT_LIKE`), so incident
  lanes may attach anywhere along the bar — "the bar spans its lanes" is a
  construction property, not a repair. Upstream renders these as plain boxes
  (mermaid#2514, broken since 2021).
- **Choice** (`state-choice`): small unlabeled diamond (36×36); clipping and
  ports reuse the diamond geometry. A choice whose arrivals would sit closer
  than one arrowhead grows as a square until they do not, as a state grows
  across its arriving face (mermaid#3856).
- **History** (`state-history`): a 32×32 circle containing `H` (`H*` deep).
  Upstream has no history rendering at all (open PR #5700) — this is
  Feature(beyond): the transition is preserved, the circle is drawn, and
  verify announces the Tier-3 `state_history` lint because re-entry
  *semantics* are not modeled by any analysis.
- **Concurrency regions**: regions draw no box of their own; the composite
  draws dashed separators (`class="region-separator"`) centered in the gap
  between adjacent region boxes. The separator axis is derived from the
  region boxes themselves, so the "separator sits between the regions"
  invariant holds whatever the compound packing chose. Regions lie in one
  line across the composite's flow, in authored order: left to right in a
  TB or BT composite, top to bottom in an LR or RL one, as the terminal
  draws them. ELK places the unconnected regions only by crossing
  minimisation, which in a nested scope cannot take a model order, so
  `orderPlacementConcurrencyRegions`
  (`src/basalt/graph/route/concurrency-regions.ts`) moves each region's
  ELK subtree back into authored order within the slots ELK left. Regions
  that a transition from outside reaches into keep ELK's order: moving one
  would detach that transition's route.
- **Notes**: an annotation sheet with its top right corner folded
  (`class="state-note"`, `data-target`, `data-side`), the group-header fill
  and the one note outline every family draws (`noteOutline` in
  `src/note-outline.ts`; the terminal's fold is `◥`). Several notes on one
  side of a state start from their places in its stack, in authored order,
  centred on the state's face, in every direction. Placement is the post-freeze
  `placeStateNotes` pass: the box starts adjacent to its target on the
  DECLARED side and only ever moves outward, stepping past any node box,
  group box, edge segment, edge-label pill, or earlier note — so "sits on
  the declared side" and "overlaps nothing" hold simultaneously and
  deterministically (upstream's own placement is broken: mermaid#3782).
  In a top-to-bottom (or bottom-to-top) diagram a note whose target sits
  inside a composite is pushed outside the composite's border (the composite
  box is an obstacle).
- **Notes across the flow (left-to-right, right-to-left)**: a state's left
  and right faces there face the transitions between layers, so its notes
  sit below it (`right of`) and above it (`left of`), centred on it, several
  on one side in a row, each joined by a connector from the bottom or top
  face (Pele's rule; a divergence from Mermaid, see
  docs/project/divergences.md). The room is reserved before ELK places the
  graph: each side's row is an ELK label placed outside the state, which
  ELK counts in the state's margins, so the state's layer is as wide as the
  row and its neighbours in the layer keep clear. The margins do not keep
  out a transition that enters the state's own side face: where the row
  overhangs the state, such a transition can turn inside the room (Mermaid's
  Order example, one of the two real left-to-right noted diagrams). A
  composite's size is not known before layout, so its notes get no reserved
  room. `placeStateNotes` seats each note by the same search as a note
  beside a state, run on the layout turned x for y, and marks it `across`;
  `stateNoteConnector` and the seat reading turn it back the same way. A
  note whose centred seat a transition, a self-loop on the same face or a
  state moved after ELK took steps along the face to the nearest clear
  seat, and its connector bends when no straight one fits (the Order
  example's note sits 27.5px off centre, straight). Inside a composite the
  note sits within the frames around its state, clear of their title band,
  and outside them only when no seat inside is clear.
- **Notes with no seat near their state (every direction)**: where no seat
  near the state has a box and connector clear of states, routes and other
  notes, every height on the declared side is tried: the note sits where its
  dashed connector crosses no state, frame, edge label or other note,
  crossing the fewest transitions, then not level with another state's side,
  then nearest. Only when no such seat exists does a note keep a seat without
  a connector.
- **Notes and connectors (every direction)**: notes land one at a time, and
  each placed note's connector is an obstacle for the boxes of the notes
  after it, as its box is for their connectors; so no drawn connector runs
  through another note and no note sits on one. When a note is left with no
  seat its connector can reach, the notes also land in the opposite order and
  the order leaving fewer such notes is kept. A note that still has none
  keeps a seat clear of every note and connector and draws no connector
  (stateNoteConnector refuses one through a state, frame or note).
- **Notes the placement could not seat (every direction)**: a note can still
  land level with another state's or frame's facing side and not its own,
  or farther than 40px from its state with another state nearer. The
  drawing keeps that seat and its certification; verify reports one
  advisory `NOTE_NEAR_OTHER_STATE` per such note (stateNoteSeatFindings,
  src/layout/state-note-seats.ts), naming the note, its state and the state
  it reads as belonging to. It never flips `verify.ok`, so typed edits and
  strict layout safety are not blocked by it: such seats were found only in
  generated diagrams, none in the real State-note diagrams. Frames enclosing
  the note's state are not "another state", and a tall note level with its
  own state as well as a neighbour reads as its own.

## Self-loop arcs (state AND flowchart; plan §State 6)

ELK emits a self-loop as a ~10px stub that hides behind its own label pill
(upstream: mermaid#6336 fixed state-side in 2025 — the bar; #6049 flowchart-
side still open — the beat). The route-contract stage now rebuilds every
`self-loop` route as the standard arc:

- leave the node on one side at cross-center − d, run out to a real depth
  (≥14px, target 24px), return at cross-center + d — orthogonal, endpoints on
  the outline (clipped for diamonds/circles) at DISTINCT points;
- the side starts from ELK's stub (the space ELK already reserved) and falls
  back to the side with the most clear depth;
- depth is clamped against sibling nodes, group borders (a loop inside a
  composite stays inside it), and foreign label pills — the arc cannot
  introduce an overlap;
- the label pill sits just OUTSIDE the outer segment (4px gap) on the loop's
  centerline — a pill wider than the loop is deep would otherwise cover the
  whole arc, recreating the hidden-stub defect (the layout-rubric's self-loop
  rule measures pill-RECT-to-route, which this satisfies);
- loops on a box card take one FREE face each first, a free face being one
  no other transition reaches the card by (the face its route crosses to
  the card, even where a route still to be repaired ends elsewhere). Only
  where a free face would take a second loop do the loops nest: that face
  nests the loops the other free faces cannot take one apiece. A card with
  no free face nests nothing. So mermaid#8706's Ready (two loops, west and
  east free) keeps one loop per side, and mermaid#5060's card B (two loops,
  transitions on all four faces) keeps its loops one by one.
- a nest (`planSelfLoopNest`) puts its loops on ONE face, each enclosing the one
  before, so none crosses another. A caption is horizontal text, so a nest
  takes the west or east face, ELK's stub side first. Each caption sits
  beside its own loop's top run (bottom run when the nest stacks downward),
  its halo against that line: outside its own loop and inside the next, 5px
  from its own line and at least 12px from any other. The captions
  therefore stack one per row, top to bottom in authored order. An outer
  loop leaves the face on a short stub and turns along the face to climb
  past the captions inside it; outer loops turn nearer the face, so the
  stubs do not cross. The nest stacks upward, or downward where that is
  blocked, and must clear every other node, frame, route, marker and
  caption, else the loops are routed one by one as below. The rubric counts
  at most two bends for a loop that nests with another loop of its card (one
  route's bounds enclose the other's): the further turns are the nest's
  shape, like a bundle's spokes. A lone loop counts every bend.
- a face holds as many nested loops as its seats allow: ends 6px apart (an
  arrowhead's width), the innermost loop's own ends at least 8px apart (the
  occupancy audit's minimum) and no end within 2px of a corner. A 37px
  state face seats three. nullean/mermaider#49's Ready has four loops and
  two free faces (west and east), so the west face nests three and the
  fourth takes the east face alone. Squeezing the fourth in would put
  arrowheads closer than their own width, or a loop's two ends closer than
  the audit admits; Pele fits four by drawing curves whose arrowheads
  overlap. Loops beyond a face's capacity go to the other free face.
- loops routed one by one (a lone loop, loops that each have a free face,
  a card with no free face, a card with no box face such as a stadium or
  symbol, a nest that does not fit) take one face each, deeper ranks
  nesting on a face (depth +14, separation +6 per rank).

This is correctness by construction, not an exemption: the certificate
vocabulary gained `loopSide` (`RouteCertificate.loopSide`), the invariant
stays `self-loop`, and `auditRouteContracts` / `findRouteHitches` run
unchanged over the rebuilt geometry (`self-loop-arcs.test.ts` pins both).

## Structured agent body

`StateBody` additions (repo #118 — these constructs no longer fall opaque):

- `StateNode.stereotype?: 'fork' | 'join' | 'choice' | 'history' | 'deep-history'`
- `StateNode.regions?: StateRegion[]`, preserving each `--` boundary and
  region-local states/transitions recursively
- `StateBody.notes?: StateNote[]` (`{ target, side, text }`, source order)
- typed class definitions, per-state class/inline paint, default and indexed
  transition paint
- history endpoints preserved verbatim on `StateTransition.from/to`
- a class on a `[*]` or history endpoint (`[*]:::c --> A`) on
  `StateTransition.fromClass/toClass`: the endpoint is no state, and that
  inline form is its only Mermaid spelling (`class [*] c` is rejected)

Serialization: definitions before transitions (definition-before-use), notes
last; single-line note form when the text has no `\n`, block form otherwise.
Note text is canonical by construction (`validNoteText`: trimmed lines, no
blanks, no `end note` line), so serialize∘parse is idempotent.

Op menu (8 → 18; journey/gantt conventions — prescriptive errors, full
registration in types/op-schema/mutation-ops/sdk-decl, render-parse
round-trip proof per op):

- `set_direction { direction, state? }` — diagram or composite override
- `move_state { id, parent }` — reparent a subtree; `null` = top level;
  simple parents promote to composites
- `dissolve_composite { id }` — hoist children + inner transitions; rejects
  while transitions/notes still reference the composite
- `remove_state { id, recursive? }` — `recursive: true` removes a non-empty
  composite's whole subtree; transitions and notes touching any removed id
  cascade (history refs `X[H]` included)
- `add_note { target, side?, text }` / `remove_note { index }` /
  `set_note_text { index, text }` (class-family naming)
- `define_class`, `set_state_class`, `set_state_style`, and
  `set_transition_style` use the same parser-owned paint grammar as flowchart
- region-aware state/transition operations take explicit region coordinates
  where ambiguity would otherwise be possible

## Verification

- `verifyState` (Tier 1/3 on the body): note `LABEL_OVERFLOW` +
  `EDGE_MISANCHORED` for notes on unknown targets; history endpoints anchor
  when their base names a known state; the Tier-3 `UNSUPPORTED_SYNTAX`
  `state_history` lint announces every history pseudostate.
- Geometric Tier 2 keeps running through the graph projection
  (`stateBodyToGraph` → the shared flowchart verify path).
- Invariant gates beside the goldens: note side/no-overlap/on-canvas,
  fork-bar-spans-lanes, separator-between-regions, self-loop
  boundary/clearance/pill-hug (`state-notes`, `state-pseudostates`,
  `self-loop-arcs` suites).

## Honest limits

- Notes on deeply nested states sit outside the enclosing composite rather
  than growing it.
- History rendering is visual+preservation only; no reachability analysis
  models re-entry semantics (the Tier-3 lint says so).
- Terminal rendering is spatial: notes are boxes connected to their targets,
  concurrency regions draw separators, and fork/join/choice/history use the
  shared shape registry. The terminal view intentionally does not encode
  interactive SVG-only affordances. Each concurrency region is an owned
  container without a frame of its own: its slot of the composite's
  interior, bounded by the composite's sides and the dividers beside it.
  Terminal certification holds its states, and the transitions between
  them, inside that slot (TERMINAL_PARENT_FRAME_BREACH), so a divider drawn
  through a region or across one of its transitions fails the render.
- Terminal notes have one seat each, reserved in the grid with the states
  before any transition is routed (`src/ascii/seats.ts`), so no transition,
  label, state or frame takes it and nothing is searched, dropped or
  stepped aside. Top to bottom (and bottom to top, by the vertical flip) a
  note sits beside its target on the declared side, level with it, centred
  where it fits; left to right (and right to left) `right of` sits directly
  below and `left of` directly above, centred across. A note on a
  composite sits so against the composite's frame. A seat belongs to every
  composite holding its target, so their frames enclose it; a seat whose
  composite would grow over another state moves outward with its target. Notes on one side of one
  target share that seat, laid along the flow and centred on the target
  without lengthening it (one real diagram, mermaid#2775); a stack wider
  than its target spills into the gaps beside it, which rooms on opposite
  sides of a row share. The connector
  (`${note.id}:link`) is painted with the notes before any transition, on a
  lane of the target's face no allocated port takes: one straight dashed
  run to a note level with the face, or, to a note of a stack past the
  face, a run that turns twice in the gap. Lanes rise with the notes along
  the face and the farthest note's run turns nearest the face, so no two
  connectors cross. A transition that needs the noted face crosses a
  connector rather than running along it. A self-loop takes the state's
  right face, or its left where notes hold only the right: the side
  opposite the notes, as the SVG draws it. On the left the loop leads
  straight out to its far run, which passes straight through a one-line
  label or beside a longer one. Several loops on one free face nest, as
  Pele draws them: each leaves the face above the loops inside it and
  returns below them, its far run two cells past theirs. The first
  authored loop is outermost, so the labels read down the face in authored
  order, as the SVG stacks them; an inner loop with a wider label pushes
  the loops round it out. A one-line label sits on its loop's outward run; a
  longer one, on a left face, beside the far run inside the loop, the next
  loop leaving below it (nullean/mermaider#49's four labelled loops nest
  left of Ready, its note right; mermaid#8706's two nest on Ready's right).
  A right face's longer labels would sit where an outer loop crosses them,
  so those loops stack instead. With notes on both faces the loop
  keeps the right: its label is reserved beside the face, as wide as its
  widest line, the note just past it, and the face keeps a lane for each
  note besides the loop's ports.
  Under a target width a note's lines wrap at half the width; where the
  drawing is still wider, the notes wrap to the widest lines that let it
  fit with its terminal certification passing, no narrower than their
  longest word (mermaid#2775 lays two notes side by side on each of two
  states); the narrowest wrap is tried first, so a target no wrap meets
  costs two renders before the width error. A note that still finds no lane
  is drawn without a connector, and terminal certification fails the render
  with TERMINAL_GEOMETRY_COLLISION.
