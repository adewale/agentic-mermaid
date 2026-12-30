# What Makes a Layout Ugly

This document states the working definition of an *ugly* diagram layout that
this project has converged on, and maps each defect to a detector. It is the
specification for `eval/ugly-detector/` (which audits **rendered** output —
SVG, PNG, ASCII, and Unicode — not just the internal geometry the rubric checks).

## The one-line definition

> **A layout is ugly when an edge's geometry isn't forced by the node
> positions** — when it bends, floats, splays, crosses, or breaks symmetry in
> a way a clearer alternative would avoid for the *same* layout. Every bend,
> offset, and asymmetry should be the cheapest one the node positions allow,
> or it shouldn't be there. Ugliness is **unexplained geometry**.

## The defects (and how we detect them)

Grouped by the layer they live in. The first group are **hard** — they must
never appear in a finished render. The second are **soft** — present in good
layouts only when forced, and ranked below.

### Hard defects (a finished render must have zero)

| Defect | What it looks like | Detector |
|---|---|---|
| **Diagonal segment** | an edge segment that is neither horizontal nor vertical, in an orthogonal drawing | segment with `|dx| > ε` AND `|dy| > ε` |
| **Edge through a node** | an edge crossing a node's interior (occlusion) | segment intersects a non-endpoint node's body deeper than stroke width |
| **Floating endpoint** | an edge ending at an arbitrary point on the outline, not a designated connection point | endpoint not within tolerance of the shape's outline / a designated port |
| **Node overlap** | two node bodies overlapping | bbox/footprint intersection |
| **Hitch / dogleg** | a short perpendicular jog on a run whose lane is clear | a segment much shorter than its collinear neighbours, perpendicular, with a clear straight alternative |
| **Label off its route** | a label pill sitting away from the edge it names | label centroid far from its edge's polyline |
| **Edge along its own end** | an edge that runs along its own source's or target's border beyond its shaft, so it reads as part of that outline (official Block #0 in accessible-high-contrast) | `edge-along-own-border`: a run longer than 6px within 4px of an end's side where the outline is drawn, other than the end's shaft (`ownBorderRuns`, read from each family's `RenderedLayout`) |

The rendered hitch detector tests the two existing lanes and their midpoint.
It requires valid endpoint attachment, orthogonal joins, clearance from node
bodies, foreign label halos and occupied parallel lanes, and no added proper
crossings. A short jog forced by a parallel relation's label is not a proven
hitch. This conservative local search does not establish globally minimal bends.

### Covered text (every family)

Read from the painting the SVG was written from (`eval/shared/painted-text.ts`,
shared with `quality:report`), so ownership comes from the scene, not from SVG
attributes:

| Finding | What it looks like | Detector |
|---|---|---|
| **text-over-text** | one label's glyphs drawn over another's, hiding content | two texts' glyph boxes (advance wide, one font size tall per line) overlap by more than 2px |
| **text-over-mark** | another subject's outline runs through a label, or an opaque shape is painted over it | outline of a shape the text does not belong to, sit inside, or carry on its own card runs through a glyph box, or an opaque one painted later holds the text inside its outline (a turned pill's outline, not its axis-aligned box) |

text-over-text is hard (it hides content; `TEXT_OVER_TEXT` in
`eval/ugly-detector/detect.ts`). text-over-mark is soft: the text remains
readable with effort. A stroke without an area (a connector, an unfilled line,
a hairline rule) counts where it passes through a glyph box, the text's own
subject's stroke included, but not where it ends inside it (a leader pointing
at its label) or is masked there by an opaque surface under the text. Quadrant
plates, Sankey flow bands and a caption's own route are not obstacles.

### Paint certification (every family, every audited look)

Every SVG render issues a final paint certification
(`src/scene/paint-certification.ts`) with the bytes it writes, and the audit
reads the one its own render issued (`eval/shared/painted-text.ts` returns it
beside the painting):

| Verdict | What it means | Audit |
|---|---|---|
| **failed** | artwork covers or crosses other artwork (`TEXT_OCCLUDED`, `MARKER_OCCLUDED`, `CONNECTOR_CARD_CROSSING`), text runs past its declared region (`LABEL_CONTAINMENT`), or retained paint lies past the final canvas | one hard `paint-uncertified` finding per failing issue, naming its code, element and occluder |
| **unverified** | the proof stops short: a rough or freehand backend it does not cover (`OUTPUT_SCOPE`, every chalkboard render), filled artwork near text or a marker whose exact ink it cannot decide (`POTENTIAL_OCCLUSION`), conditional paint | counted in the summary and the JSON `coverage.paintCertification`, not a finding |
| **passed** | — | counted |

A proof that fails where paint would be clipped refuses the render
(`PaintLayoutCertificationError`), so it is reported as a render error, not
again as a finding. A `CONNECTOR_CARD_CROSSING` for a route and obstacle that
`edge-through-node` (flowchart markup) or `foreignGroupPass` (group respect)
already reports in the same render is not counted twice; no other detector
reports the remaining failure codes. `text-over-mark` is soft and keeps its
own report when a proof also finds the text fully covered.

### Soft ranking (good layouts minimize these, in this priority order)

This historical ranking is superseded by the current policy in
[quality.md](../../quality.md#layout-priorities-and-their-limits), which places
crossings ahead of continuity and distinguishes outline attachment from preferred
canonical ports. The older ranking explains earlier implementation choices:

1. **Straightness / continuity** — fewest bends; a multi-edge path reads as a
   line. (Beats everything below.)
2. **Designated-port attachment** — endpoints sit on a *named*, deterministic
   connection point, not a target-determined float. **Subtlety we encode:**
   straightness normally beats port-exactness (the strict-ports experiment was
   measured and rejected), *except* when a designated port is reachable
   **without costing a bend** — then take it. The diamond 8-port model exists
   precisely to make E/F/G/K port-exact *and* straight/symmetric at once.
3. **Symmetry / balance** — where the structure is symmetric (peer fan-ins,
   reciprocal pairs), the drawing should be too: a centered hub, two equal
   parallel lines, no peer privileged over another.
4. **Fewest bends and crossings** — after the above.

### Specific ugly shapes we have named

- **Cramming at a sharp point** — two lines crowded onto a vertex when they
  could be spread (the ±6 reciprocal-on-a-diamond-tip, before facet-mids).
- **Pinch-then-splay / hourglass** — edges converging to a narrow pair of ports
  then fanning back out to wider targets (the rejected F facet-mid+bend).
- **A line through a shape's body** — routing the short way *through* a node
  instead of around it (the rejected G facet-mid prototype).
- **Asymmetry where symmetry is natural** — a fan-in hub stuck at the top of
  its sources, or a reciprocal pair of unequal lengths.

## Why detect from rendered output (not just geometry)

The `assessLayout` rubric (`src/layout-rubric.ts`) checks the flowchart
`PositionedGraph`. The ugly-detector combines the **rendered artifact** — the
SVG/PNG/ASCII/Unicode a consumer actually sees — with every family's canonical
`RenderedLayout` admission. The latter proves finite bounds and paths for
families whose SVG vocabulary is not parsed by the deeper flowchart markup
adapter. Together they:

1. catches rendering bugs where clean geometry renders wrong;
2. works on *any* diagram, including external SVGs and golden fixtures not
   produced by our layout pass;
3. validates the ASCII pipeline, which is a separate renderer that never sees
   the `RouteCertificate` contracts.

The formats degrade in fidelity: **SVG** supplies the deepest markup analysis
where typed node/edge marks are recoverable, while the receipt separately counts
that markup coverage and all-family `RenderedLayout` structural admission.
**PNG** is a faithful raster of the SVG, so its extra check is a coarse
pixel-orthogonality sanity pass. **ASCII and Unicode** are separately rendered
display-cell grids; their conservative detector samples mapped label bands, not
every blank interior cell, and uses an exact authored-cell mask so punctuation
cannot hide route ink elsewhere in the region.

Each terminal render also carries its own terminal cell certification
(`src/ascii/terminal-certification.ts`, returned on the receipt of
`renderMermaidASCIIWithReceipt`): the emitted bytes match the retained cells,
every cell has an owner, measured text and graphemes survive whole, routes
stay connected and meet their ports, and members stay inside their parent
frames. Looks do not reach terminal output, so each diagram is certified once
in ASCII and once in Unicode, without colour. Every issue of a proof that did
not pass, failed or unverified, is a hard `terminal-uncertified` finding:
every built-in family draws a cell document the proof covers, so an
unverified one is a gap, not a backend the proof leaves out. The metadata
render the glyph-grid check reads does not return a certification, so the
audit takes it from the receipt render of the same source and options and
reports a hard finding if the certificate's output digest differs from the
audited bytes. A changed or omitted text cell in an element the glyph-grid
check already reports (`ascii-label-corrupted`, `ascii-edge-through-node`)
is not counted again. The JSON `coverage.terminalCertification` counts the
verdicts. Certifying each terminal render takes the default whole-corpus run
from about 165s to 207s on a 4-core machine (150s before paint and terminal
certification were read). At 72c42268c one of 2,354 terminal renders fails:
the ASCII render of the robustness fixture
`eval/layout-compare/fixtures/cyclic-labelled-9-chains.mmd`, whose route
n7 --> n5 turns at a cell another route already occupies
(`TERMINAL_ROUTE_OVERLAP` at column 146, row 12); its Unicode render passes.
The route left n7 through a guide point one row off its next grid point, and
the corners of that diagonal step were read from its ends rather than from
the elbow it is painted with; `orthogonalPolyline` in `src/ascii/draw.ts` now
turns the step into that elbow first, and every terminal render certifies.

### Surface agreement (Flowchart groups)

The SVG and terminal outputs lay out a diagram separately, and both cell
certification and the glyph-grid check judge each output alone, so neither
saw the two arrange a group differently. mermaid#7477's edgeless `Y`
(`direction TB` or `LR`) was a 2×2 grid in SVG and, in the terminal, a row of
B, C and D with A stranded below; pele#104's TB `1` was a column in SVG and a
row in the terminal.

| Finding | What it looks like | Detector |
|---|---|---|
| **group-arrangement-disagrees** (soft, ASCII and Unicode) | a Flowchart group's members arranged one way in the SVG and another in the terminal | `detectGroupArrangement`: for each pair of a group's direct node members, a row (apart along x only) in one output and a column (apart along y only) in the other, or opposite order along the group's flow axis (the direction both layouts resolve for it: its own unless they drop it, else its nearest directed ancestor's, else the diagram's). Terminal extents are each node's owned cells. Order across the flow is not compared: each output minimises its own crossings. One finding per group |

It is soft because the terminal is a projection with its own grid layout and
the check does not say which output is wrong. On 8ab6cbde3 it flagged 8 groups
in 5 real diagrams and the CI/CD Pipeline site sample, each in ASCII and
Unicode. The two outputs now read the same resolved subgraph directions
(`src/flowchart/subgraph-direction.ts`): the terminal reflects a subgraph
reversed against its parent (official Flowchart #99's RL `B1` and BT `B2`), a
nested subgraph inherits its directed parent's direction, members no link
touches line up along their subgraph's own direction in both outputs
(mermaid#7477, pele#104), a node a forward link enters is no longer a terminal
root (mermaid#2793's `t`, mermaid#5094's `router` and `smartdns`), a sibling
subgraph linked from another follows all of it (mermaid#8066's `Orgs`), and a
member of a cross-direction subgraph is placed from its parent inside it
(frankenmermaid#14's `EDUCATION`). The check reads each group's flow axis from
the same resolver, so a crossed subgraph whose direction the layouts drop is
judged on its parent's axis.

On 315a4b0f2 the audit flagged 4 groups (8 findings of its 51 soft, 0 hard).
In two of them the SVG was the odd one: in mermaid#660 it drew `receive wage`
before `work` against `earn`'s LR flow, and in the CI/CD Pipeline sample it
drew Push Code below Tests Pass?. ELK broke each subgraph's cycle by degree,
because a compound read ELK's greedy default rather than the root's
model-order cycle breaking; it now breaks it at the link the author wrote
closing it, as the terminal does, and both groups agree. The other 2 groups
now agree too, and the audit flags none. xmiksay#397's `zone1` differed in 1
of 28 pairs: `sync`, which no link enters, took the level its sibling-subgraph
gate gave it, while the SVG ranks it beside `vulns`; the terminal now seats
such a member one level before the first member of its group it feeds
(67f3d7fc2). frankenmermaid#14's `CHANNELS` is an LR subgraph in a TB chart,
which the SVG lays out as its own ELK run, with S, E and P in its first layer,
a column; the terminal placed them from their outside parent, in a row. It
now places a subgraph laid across the chart's flow as a unit: its members no
member links to start it together, across its own direction, and what it
links to follows all of it (ebed8d4ea). Since #636 the SVG takes such a
subgraph's routes to and from its members on the chart's flow faces, so its
parts (the members its own links join) sit side by side along its direction,
S with H, then E, then P in a row; the terminal starts each part after the
last, and places a member after its deepest forward parent inside it
(`EDUCATION`'s V2 after V1).

## Running the audit

```
bun run audit:ugly                    # render every enrolled source to SVG/PNG/ASCII/Unicode
bun run audit:ugly -- --verbose       # also list soft findings
bun run audit:ugly -- --json          # machine-readable report
bun run audit:ugly -- --shard 2/4     # every 4th source from the second (memory-constrained runs)
bun run audit:ugly -- --outputs png,terminal --shard 1/6   # also the real PNG path, in every look (see "PNG")
```

The runner (`eval/ugly-detector/audit.ts`) renders every enrolled quality
source — the contact-sheet scenarios, heuristic-tracker examples, site
samples, every authored `eval/**/*.mmd` (including the real-content
Mindmap/GitGraph corpus and layout-compare fixtures), and ASCII/Unicode golden
fixture sources — to graphical output plus both terminal modes and runs the
detectors. Eval Mermaid files are discovered recursively rather than listed by
hand. Golden tests,
the updater, and this audit share one strict fixture parser, so
`paddingX`/`paddingY` lines cannot become fake Mermaid headers and a missing
final separator fails closed. It exits non-zero for any **hard** finding or
render/corpus error and runs in the CI quality job.
`src/__tests__/ugly-detector.test.ts` runs the detector over real renderer
output (clean flows, CJK Gantt label regions).

### Looks

A look (a registered style such as `accessible-high-contrast`) can change
layout inputs: node and edge font size, weight, case and face, padding, bend
radius and stroke width. Then the layout changes, and a look can draw a
defect the default style does not: official Block #0 in
accessible-high-contrast sends C --> D along D's top and round its corner,
while the default draws it straight down. So the audit renders every real
diagram (official syntax examples and fixtures from users' issues, as
`eval/quality/real-diagrams.ts` defines them) again in each look of
`AUDIT_LOOKS`, as corpus `look:<name>`: SVG and structure, and with
`--outputs png` the real PNG path (below); terminal output does not read the
look. A sketched look
(a rough or freehand backend) draws node outlines the SVG markup adapter
cannot read back, so for it only the `RenderedLayout` checks and the painting
run. The SVG adapter reads a rounded corner (`Q`, from a look's bend radius)
by its control point, so rounded routes are not mistaken for diagonals.

The set was chosen by measurement at 65fe0379b. The five paint-only looks
(hand-drawn, excalidraw, pen-and-ink, freehand, watercolor) leave every real
diagram's layout as the default draws it, so they are not audited. Each of
the ten looks that change layout was rendered over the real diagrams; 76
findings (quality-report findings and audit hard findings) appeared in some
look and not in the default style, 10 of them hard. `AUDIT_LOOKS` is the
smallest set that draws all 10 hard ones: accessible-high-contrast (the
largest sizes and heaviest strokes; 46 of the 76 on its own),
status-dashboard, look:tufte (0.8px strokes only), chalkboard and
publication-figure. It draws 69 of the 76. Each look adds about 13 to 15
seconds over the real diagrams.

A hard finding under a look fails the command like one in the default style:
a reader who picks a look sees that drawing. Until every look-only hard
finding was fixed they were listed apart and failed only with
`--strict-looks`; that flag is gone. At 65fe0379b they named official Block
#0 and #22, Usecase #4, mermaid#5060, mermaid#4790, beautiful-mermaid#64,
frankenmermaid#14, nullean/mermaider#49, mermaid-v13#674 and
xmiksay/mermaid#397 (each fix's commit names its look). The last two were
look:tufte hitches the settled-route closer now straightens: Act --> LLM
API's jog off a hexagon's slanted side, and Case manager --> Intel store's
final jog after it doubles back along zone-2.

### PNG

The default style's PNG audit is a raster of the audited SVG (resvg at 2×)
with a pixel sanity pass. That raster is not the one a reader gets:
`renderMermaidPNG` renders the diagram itself, with only the bundled fonts,
and reports through `onWarning` the text those fonts cannot draw.
`--outputs png` rasterizes every audited diagram, in the default style and in
every audited look, through that path:

| Finding | Severity | Meaning |
|---|---|---|
| render error | hard | the PNG path threw |
| `png-font-coverage` | hard | `PNG_FONT_COVERAGE`: no loaded face covers a script's characters, which draw as tofu ("NO GLYPH" boxes) |
| `png-below-readable-size` (and any other warning) | soft | `BELOW_READABLE_SIZE`: the smallest text rasterizes below the legibility floor |
| `png-raster-budget` | soft | the diagram is past the raster budget at the default scale; the PNG path refuses it with a remedy (a smaller scale or `fitTo`), so the audit renders it again at the largest scale that fits and reads that render's warnings |

`--outputs` takes a comma-separated subset of `png,terminal`; SVG and the
default style's pixel pass always run. The default is `terminal`, because of
what the real PNG path costs, measured over the whole corpus (4,407 diagrams
with the looks) on a 4-core machine: six sequential `--shard k/6` runs took
203s and peaked at 2.3 to 2.8GB each by default, and 398s (62 to 71s each)
and 6.4 to 7.2GB each with `--outputs png,terminal`. One unsharded default
run takes about 165s and peaks near 11.7GB. Each PNG render keeps about 5MB
the process does not return (resvg-js under Bun), so the whole corpus with
PNG does not fit one process: run it in shards of about 750 diagrams
(`--shard k/6`) or smaller.

At 72c42268c (the renderer this audit ran), `--outputs png,terminal` over the whole corpus reports 53 hard
`png-font-coverage` findings and no render errors: CJK and emoji labels (and
full-width punctuation) the bundled faces do not cover, in 15 diagrams (the
CJK and multilingual samples and fixtures, official Mindmap #14 and
TreeView #11's emoji), each again in every look it is audited in. The
default command does not select PNG, so they do not fail CI until bundled
coverage is decided; 49 diagrams were past the raster budget at the default
scale.

Current diagram, format, and adapter totals are deliberately not copied into
this prose: `bun run audit:ugly -- --json` is the live receipt. Its `coverage`
record distinguishes all-family renderer-layout admission from deeper SVG
markup admission. A passing gate means every enrolled source rendered in all
four formats, every family produced structural evidence, and there were zero hard
findings or render/corpus errors; soft findings remain reported for review.

Historical note: an earlier audit found one real hard defect — a
cross-hierarchy edge into a nested subgraph missing the containing subgraph's
offset. That is now fixed by hosting cross-hierarchy edges at their lowest
common compound and by treating subgraph IDs as container endpoints; the
regressions live in `src/__tests__/subgraph-direction.test.ts`.

Two findings the audit initially raised were **detector** false positives, now
fixed and regression-tested: a cylinder's footprint must union its cap ellipses
(not just the body rect), and a sub-pixel endpoint jog within the curved-shape
clip floor (~1.5px) is not a visible dogleg.
