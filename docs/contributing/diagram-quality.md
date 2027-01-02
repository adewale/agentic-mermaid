# Diagram quality: how we judge, detect and improve it

This is the hub for layout quality work. It records what we have learned about
which diagrams decide quality, what defects mislead a reader, which tools
detect them, and how to tell whether a change helps. The detailed contracts it
points to stay where they are:

- [quality.md](../quality.md): the user-facing definition (warning tiers,
  `QualityBounds`, layout priorities).
- [layout-certification.md](../layout-certification.md): the hard geometry the
  engine certifies before it returns a layout.
- [ugly-layouts.md](../design/system/ugly-layouts.md): the rendered-output defects
  `audit:ugly` detects.
- [route-contracts.md](../design/system/route-contracts.md): the `ROUTE_*`
  tripwires.
- [issue-derived-test-cases.md](../issue-derived-test-cases.md) and
  [mermaid-layout-complaints.md](../mermaid-layout-complaints.md): what users
  report.

## 1. Real diagrams decide; synthetic inputs guard

A **real diagram** is one a person drew: an example from the official syntax
pages at the pinned Mermaid revision (every registered family, read by
`eval/shared/official-fences.ts`), or a gate fixture copied from a user's issue
or from a file in a public repository (its text names the issue's github.com
URL, or the file's URL at a commit). There are 657 today: 537 official
examples, 117 from issues in the Mermaid and Beautiful Mermaid fork graph and
other Mermaid renderers' trackers, and 3 from repository files.
`eval/quality/real-diagrams.ts` is the single definition that `quality:report`,
`quality:impact` and `layout:gate` share, and `audit:ugly` renders every
official example too. Hand-built fixtures without a source URL are robustness
inputs. Route findings are not scored for Sankey, sequence and ZenUML, whose
edges are flows and messages rather than routed connectors.

A **robustness input** is generated, a stress sample, or hand-built geometry.
It proves we do not crash, lose content or draw a hard defect. It does not
decide what "better" means.

Why this split: during PR #623 several rules were built for synthetic shapes
(parallel lanes through a caption, loops on tightly nested Swimlane groups, a
crowded-gap rescue, C4 diagrams with hundreds of relationships). Searching
103 issues across the fork graph found no real diagram in those categories.
Meanwhile real diagrams (mermaid#7822, #5952, #8568, #5094, #4790, #5876)
regressed or stayed broken. Those rules were removed. The fixes that mattered
came from real input.

**Before building a layout rule**, find a real diagram that needs it:

1. Search the issues of the Mermaid and Beautiful Mermaid fork graph for the shape.
2. Add each match with `bun run quality:add-real` (section 5).
3. Run `bun run quality:report` and confirm the defect shows up.
4. If no real diagram shows the defect, write a robustness test that it does
   not crash or lose content, and stop there.

## 2. The order of judgement

When the graph engine compares two final candidates, a later criterion
never buys back an earlier one.

1. **Hard: content and certification.** Every node, edge and label survives;
   geometry is finite and inside the canvas; routes avoid unrelated nodes and
   end on their endpoint's outline; labels stay with their route. The engine
   certifies this before returning (`LAYOUT_UNCERTIFIED` /
   `LAYOUT_CERTIFICATION_FAILED`). On rendered output `audit:ugly` must report
   **0 hard findings** (diagonals, routes through nodes, floating endpoints,
   node overlap, hitches, labels off their route, a failed final paint
   certification, a terminal render whose cell certification does not
   pass).
2. **Title readability.** A readable title wins before routing quality.
3. **Misleading routes.** On a title tie, a touch can suggest a false
   junction and a shared run can hide which edge owns it. Fewer contacts
   (touches plus overlaps) between visible routes with no shared endpoint
   wins, even at the cost of more proper crossings.
4. **Remaining score fields.** Compare proper crossings, label conflicts,
   bends, non-canonical endpoint rate, peer balance and area, in order.
   An exact tie keeps the earlier candidate.

`compareLayoutPreference` in `src/layout/certification.ts` compares the seven
score fields in steps 2 and 4. Family placement discards the temporary routes
and uses just those fields. For final routes the engine records step 3 in
`PositionedGraph.certification.preference`. The `compared` scores and
`selectedScore` carry `routeContacts` only when measured. A missing count
means the check did not run. The reason `misleadingRoutes` means those counts
decided the comparison. The optional balanced search can append a separate
`non-regressing` choice using its own criteria. These are internal candidate
scores. The normalized `layoutMermaidWithReceipt` result reports paint
certification separately and does not expose the candidate history.

For example, with the routing at `40d81f8`, changing only the header of the
mermaid#7822 fixture from `swimlane TD` to `flowchart TD` gives the default
candidate 30 proper crossings and no contacts. Separate hierarchy gives
62 crossings and three overlaps. The contact check decides first.

Published drawings answer different questions. `measureQuality` reports
proper crossings and contacts separately. `checkQuality` adds contacts to
the crossing ratio numerator. The paired layout gate also adds them to its
crossing score and ties the unobservable title field. The offline quality
report further accounts for intentional buses and same-target runs as
described below.

## 3. What we detect

The tools combine `measureQuality` with checks on layout and rendered ink
in `eval/quality/score.ts`. The detector column identifies the source of each
finding.

| Finding | What the reader sees | Detector |
|---|---|---|
| `touches` | two unrelated routes meet at a corner or T, suggesting a junction. Here and in `sharedRuns` and `nearRuns`, ink between unrelated Flowchart routes does not count when it reads only real edges: both routes paint alike and both crossed readings are real edges painted alike, a complete bipartite join the edge bundler draws as one bus on purpose (official Flowchart #83's `A & B --> C & D`); a bus that merges three or more of a hub's links at the hub is still `obscuredHubs`'. The scorer reads the bundler's own predicate, `sharedInkMisleads` in `src/layout/passes/edge-bundling.ts`, so the two judge a bus by one definition; each edge's paint comes from the typed body, or from the renderer's own parse where Markdown strings keep the body opaque | `measureRouteContacts` |
| `sharedRuns` | two routes from different sources overlap along a run, so you cannot tell which edge continues. Routes into one target count too, unless they join and run on into one shared arrowhead (a fan-in); a join still counts when the shared stretch reads as one route's exit from its own source: it reaches back into that route's first segment, runs on longer than that route's way to the junction, and joins in the channel outside the source's face, before any other node begins along it (mermaid-v13#674's Reference riding Act's route 61px out of Act counts; mermaid#6476's Nine joining Six's straight drop below Nine's own rank, and mermaid#2793's database writes joining one drop below each writer, are fan-ins). At a hub of the source (`obscuredHubs`), three or more links merged into one stem are that finding's, fan-in or not | `measureRouteContacts`, `eval/quality/score.ts` |
| `nearRuns` | two unrelated routes run side by side closer than the 4px route clearance (and not touching) for at least 20px; they read as one line | `eval/quality/score.ts` |
| `detachedCaptions` | a Flowchart or State caption whose halo (its pill plus the 4px knockout around it) does not reach its own line, so the reader cannot tell which route it names. A caption seated beside its line, halo against it, is attached. A self-loop's caption is judged against its loop like any other. Self-loop captions were once excepted, as seated beside their loop by design, and the tool missed mermaid#5060's caption 14.4px off B's loop (1 on 3c308bceb) and nullean/mermaider#49's four loop captions 21 to 26px off theirs at 5b530cc4b (5 captions in 2 diagrams there) | `eval/quality/score.ts` |
| `ambiguousCaptions` | a caption seated off its own line and no nearer it than to another visible route, so the reader cannot tell which line it labels, even when its halo reaches its own (nullean/mermaider#49 at 5b530cc4b: two nested loop captions on Ready's west side sat 26px from their own loop and 17px from the sibling loop drawn round it). Any routed family: it compares distances only, so no family's pill or halo enters it. A caption whose own line passes under its text is on that line; another line through it is `captionConflicts`'. It is a misleading finding, like `detachedCaptions`: the reader takes the caption for another edge's. 0 on 3c308bceb; 2 captions in 1 diagram on 5b530cc4b | `eval/quality/score.ts` |
| `clippedCaptions` | a Flowchart, State or UseCase caption whose halo covers part of its own line without the line passing under the middle half of its text: the knockout cuts a strip out of the line beside the text, which reads as a gap in the route (official UseCase #1's dashed «include»; 31 captions in 17 real diagrams when this finding was added; after, 1 in mermaid#4790, whose centred and beside seats meet a neighbouring caption or a line 18px away; an exhaustive search found its run still passes under the text with the caption 1.1 to 3.6px off-centre away from that line, and once those seats were offered, 0). Once routes are final, `seatClippedGraphCaptions` moves such a caption onto its run (centred, or as far off-centre as the run still passes under the middle half of the text) or beside it, halo against the line (`captionBesideOffset`), knocking out no other line | `eval/quality/score.ts` |
| `borderRuns` | a route runs along a node's or group's border and reads as part of the outline: a border it does not attach to, or one of its own ends' borders beyond the shaft that enters or leaves it (official Block #0 and #22 in accessible-high-contrast: C --> D runs 276px along D's top, rounds its corner and enters its side). A node's own side counts only where its outline is drawn, so a run just below a choice diamond's box (official State #13) does not | `routeClearanceFindings`; own ends: `ownBorderRuns` in `eval/quality/score.ts` |
| `shortShafts` | the last segment is too short for its arrowhead, so the arrow points the wrong way | `routeClearanceFindings` |
| `bentArrowheads` | an arrowhead sits on a bend: the line's straight run back from the tip, as drawn (rounded corners included), is shorter than the head is deep, so the head reaches past the turn and points along neither leg. `shortShafts` judges the layout's shaft against the 4px clearance; this reads each marker's depth from its ink in the SVG (refX, viewBox, stroke-width units), so a thick stroke's scaled head or a fixed-size head on a short drop counts. mermaid#6131's six 4px arrivals dropping 6px onto 8px heads were the only ones on the corpus when it was added. `src/__tests__/arrowhead-terminal-clearance.test.ts` holds the 4px margin beyond the head for its fixtures | `eval/quality/score.ts` (marker and line geometry read from the SVG; circle and arc markers are not judged) |
| `cornerEnds` | an arrow ends at a node's corner, ambiguous between two sides | `routeClearanceFindings` |
| `captionConflicts` | an edge caption overlaps another caption, a node, another route, or a group's title band or frame | `labelConflicts` |
| `labelInkOverlaps` | a node label's or edge caption's text is covered, by more than 2px on both axes, by ink the covered-text findings (`textOverText`, `textOverMark`) do not judge: an icon or image glyph, the node's own included. The painting counts a node's own artwork as the surface its label sits on, so the image placeholder drawn over each image node's label is seen only here. A route through text (it counted routes until the painting judged connectors), another node, or another caption's pill over a text is `textOverMark`'s, which reads glyph boxes, outlines and paint order: this finding once counted both of mermaid#4813's crossed captions, though "Vendor Partners" is painted over the pill that hides "Profit Centers" | `eval/quality/score.ts` (glyph boxes read from the SVG of Flowchart and Mindmap) |
| `textOverText` | two texts drawn over each other, in any family, so neither reads whole (official Wardley #15's axis label "Commodity" under the annotation legend before 6d3ba0e02; official Quadrant #2's "Campaign A" over the axis label "High Reach" before 157c12d27; official Sankey #0 before 4edf53480, where "District heating" ran over "Thermal generation") | `eval/shared/painted-text.ts`; `audit:ugly` reports it as `text-over-text` |
| `textOverMark` | a shape of another subject drawn through or over a text, or any stroke (a connector, a rule, a rail) through its glyphs, in any family: a node, a bar, a point, a leader line, the edge of a frame, a link or axis line (official Gantt #10's "0" under its milestone diamond before 70ff58fac; Wardley #18's leader lines through note text; Sankey #0 before 4edf53480, "Marine algae" over the Bio-conversion bar; Timeline #5's rail through a section title; Wardley #6's link through its own component's label) | `eval/shared/painted-text.ts`; `audit:ugly` reports it as `text-over-mark` (soft) |
| hitch | a short perpendicular jog on a run whose lane is clear | `audit:ugly` (hard) |
| self-loop occupancy | another route leaves through a self-loop's seat | `ROUTE_SELF_LOOP_OCCUPANCY` |

Crossings and bends are reported beside these. They matter, but they mislead
less than a contact.

### Covered text, in every family

`textOverText` and `textOverMark` are measured on the painting of the render,
not on the layout, so they cover every family (all of them lower through the
Scene) and see paint the layout does not describe: Sankey labels, chart value
labels, Wardley leader lines. `eval/shared/painted-text.ts` renders the
diagram once, keeps the SVG (byte-identical to `renderMermaidSVG`), and reads
the Scene it was written from. The Scene says which subject owns each painted
part (its owner and enclosing groups), where each text line sits, and how it
is turned; the SVG alone does not say whose a Sankey label or a Wardley leader
line is. A text is measured as its glyph boxes, one per line: the line's
advance wide, one font size tall around its centre, without its halo, turned
with the text. A shape is measured by its outline (its typed geometry in world
coordinates, curves sampled) and its certified painted bounds
(`src/scene/bounds.ts`). Paint that reaches 2px or less into a glyph box
grazes it.

`textOverMark` counts a shape whose outline runs through a glyph box, or an
opaque shape painted over a text that lies inside it. A box that reaches into
a shape without lying inside it must cross the outline, so the outline decides
without bounding-box guesses: a pie or radar curve whose control hull covers a
label, or a circle whose corner box does, is not counted. Lying inside is
read from the outline too (nonzero winding), not from the painted bounds: a
turned Gitgraph pill's axis-aligned box covers corners the pill does not paint
(after 1db00e1fc turned the pills back, official Gitgraph #11's "b" was
counted as hidden by the turned "fix(client)…" pill: it lies inside the pill's
box, ~10px clear of the pill). Not counted either,
because the reader can still read the text:

- the text's own artwork: areas drawn for its own subject or for a group it
  is drawn in (a node label on its node, a caption on its pill), whose
  outline ends at or touches the label's frame;
- a shape the text lies inside, outline clear, painted under it: the surface it
  is written on (a subgraph frame, a bar holding its value, a Venn label inside
  another set's circle);
- a shape the text's own opaque surface is painted over (a ZenUML note card
  laid over an activation bar, a Gitgraph commit label's pill over a branch
  rail, a Flowchart caption's pill over its route);
- Quadrant plates, abutting background tiles whose shared edge is not drawn;
- Sankey flow bands, which labels sit over behind a halo;
- a connector the text is a caption of: it sits on its own route by design.

A stroke without an area is judged differently, because it gives the text
nothing to be written on: a connector, an unfilled line or polyline shape, or
a hairline (painted bounds within 2px on one axis: grid, rail and divider
rules). It counts where it passes **through** a glyph box, whoever draws it,
the text's own subject included (a Wardley component's own link through its
label). It does not count where it ends inside the glyph box (a pie slice's
leader line pointing at its percentage), or where an opaque shape painted over
the stroke and under the text holds that line of text (an XY bar over the grid
rule behind its value). These strokes were exempt until the family review
found them: on 65fe0379b the narrowed rule flags 64 texts in 29 official
examples and no issue fixture. By family, with cause:

| Family | Flags | What runs through the text |
|---|---:|---|
| Wardley | 32 in 16 diagrams | dashed stage boundaries through component, note and annotation labels (29); a dependency link through a component's own label (#6 "Legacy System", #7 "Custom App", #18 "Web App") |
| XY | 13 in 3 | the series line through point labels (#5 "LLaMA-65B", ten in #7); grid rules touching the top of bar values drawn above the bar (#4 "25", "17") |
| Gantt | 6 in 2 | vertical date grid rules through task labels drawn outside their bar (#7 "Another one", "Another task"; four in #10) |
| Quadrant | 5 in 2 | the quadrant dividers through point labels (#0 Campaign B, E, F; #2 Campaign F on both) |
| Sequence | 5 in 3 | a lifeline through an `alt`/`par` section condition (#27, #28, #29) |
| Class | 2 in 2 | a relationship through its own cardinality or caption, which is drawn off a pill (#22 "many", #27 "rides") |
| Timeline | 1 in 1 | the rail through the second section's title (#5) |

Wardley, XY and Timeline renderers are being changed separately; a renderer
fix empties its rows. Wardley's 29 stage-boundary flags are gone: the dashed
boundaries break behind each label's clearance box (labels keep their
authored positions; a background halo plate would also cover the hand-drawn
paper and a transparent export's backdrop). Official XY #6's series line grazes "Launch" by less
than the 2px tolerance and is not counted.

The same text painted twice in one place (a halo copy) is one text. Before
these findings existed neither tool saw official Sankey #0's 16 label
collisions: Sankey scored no findings at all, `labelInkOverlaps` reads layout
label boxes only, and `audit:ugly` parsed Flowchart node groups only. On
`4edf53480~1` the painting flags #0 with 4 `textOverText` and 10
`textOverMark`; after 4edf53480, 0.

In `audit:ugly` text over text is **hard**: it hides content, and no real
diagram draws it since Wardley (6d3ba0e02) and Quadrant (157c12d27) placed
their labels clear of each other. Text over a mark leaves the text readable
with effort and stays soft.

### Placement findings

These defects mislead no one: every route and label is still truthful. They
make a drawing harder to read than its structure allows, which is what a
reader notices first when comparing two renderers side by side. They are
quality-tool findings for judging real diagrams, not part of the declared
objective or of certification. Each is computed in `eval/quality/score.ts`
from the layout and the source.

| Finding | What the reader sees | Definition |
|---|---|---|
| `siblingRowSplit` | children of one parent drawn on different ranks for no structural reason (mermaid#6138: one of Store's four children pushed below its siblings) | Flowchart, State, Class, ER. Among one parent's children in the same group, drawn forward, with alike edges (same Flowchart length, read from the renderer's own parse where Markdown strings keep the typed body opaque; all labelled or all unlabelled), a child is *free* when every other predecessor sits wholly before the first child rank. A parent counts once when a free child starts at or after the far edge of the first free child. A child that depends on a sibling has a predecessor at the child rank, so it may sit lower. |
| `directionMismatch` | the authored direction (`LR`, `TB`, ...) is not the direction the flow is drawn in (`swimlane-beta LR` drawn down the page, with hand-offs running back against the flow) | Flowchart, State, Swimlane, with an explicit diagram direction. Judges edges outside cycles and outside own-direction subgraphs: an edge advances when its target starts at or after its source's far edge along the flow, runs backward when its target ends before its source starts, and is level otherwise. In Swimlane a level edge is a same-step hand-off straight across lanes, so only backward edges count: flagged when two run backward, or one does and advancing edges do not outnumber the rest. In the other families level and backward edges both count: flagged when at least two do not advance and they are not outnumbered, so one deliberate back-route (mermaid-8767) is not flagged. |
| `authoredOrderReversed` | a cycle drawn from another link than the one the author wrote closing it: a link written forward runs back and the link back runs forward (mermaid#660's earn group drew `receive wage` before `work`; mermaid#8869's composite drew `Esperando` above `Activo`, its start at the bottom) | Flowchart and State. Each link is read in the innermost group holding both its ends, an end inside a nested group standing for that group, as both layouts read it. In each group, links are read in source order: a link is the author's link back when its target already reaches its source through the forward links written before it; every other link is forward. Counts forward links on a cycle whose target's box ends before its source's box starts along that group's flow (its own direction, else its nearest enclosing group's, else the authored direction, else top to bottom). A link between a group and its own member is not judged; a forward link outside every cycle drawn back is `directionMismatch`'s |
| `groupDirection` | a subgraph's authored `direction` is not the way its own edges are drawn (mermaid#6438's `Group`, `direction TB` with C --> D --> E, drawn as a row in the parent's LR flow) | Flowchart subgraphs and State composites (and concurrency regions) with an authored direction and at least one internal edge: both ends among the subgraph's recursive members (an edge to the subgraph itself is not one; `~~~` links are, since authors place members with them). An internal edge follows when its target starts at or after its source's far edge along the authored axis and sense, as `directionMismatch` reads an advancing edge; a target beside its source (a row for TB, a column for LR) or behind it does not. Edges inside a nested subgraph with its own direction are that subgraph's; an edge on a cycle of the subgraph's own internal edges is not judged. A subgraph counts when the edges that do not follow outnumber those that do. A subgraph with no internal edge is never judged, so the finding reads the drawing against the author's statement, not against the layout's rule for when a crossed subgraph keeps its direction. Where the typed body keeps the source opaque (Markdown strings), or for State, the renderer's own parse supplies the subgraphs |
| `underGroupTitle` | a route drawn against a group's title reads as part of it: it runs level just under the title, inside the strip between its title band and its first member, and underlines it (mermaid#4619's dashed route out of its blank-titled `left`), or it passes the title text so close that it reads as a bar after it (zombie-mermaid#2110's Request --> A, 1.9px past "Cluster") | Any routed family. Under the title: the predicate verify reports as `EDGE_UNDER_GROUP_TITLE` (`compactnessFindings` in `src/layout/compactness.ts`), over each group's projected title band; as in verify, a Swimlane lane's strip ends at the pool's first row. Against the title: a route that comes within the 4px route clearance of the title's painted glyph boxes without running through them; through them it is `textOverMark`'s. A route crossing the band edge to edge, which certification allows, is otherwise not one: at the router's 9px clearance from the title it reads as entering the group (pele-3's ten arrivals into `C`, mermaid#6131's six into `B`, and the option-2 renders of mermaid#6066, #2410 and #4738). One per route and group |
| `obscuredHubs` | a node the source makes a hub does not read as one: its links loop round the drawing, merge into one stem where they meet it, or run to neighbours scattered across the drawing, so the reader cannot see what it connects (mermaid-rs-renderer#29's Forseti Client and Baldr API, carrying 11 and 10 of the 16 links: we sent the links against the flow round the outside, while Mermaid 13 and Pele drew each as its own lane between the two columns) | Flowchart and State, in `eval/quality/hubs.ts`. A hub is read from the source alone: a node with at least 4 links and at least 1.5 times the median node's, each link counted in and out (`~~~` links and self-loops excluded; start and end pseudo-states are never hubs, though a link to one counts for its other end; a link to a subgraph counts for its other end). The drawing is read in drawing units, the square root of the drawing's extent (nodes and visible routes) per node, so neither scale nor a renderer's node sizes decide. A hub counts when one of its links is longer than the gap between the two outlines (across plus along) by more than 1.5 units, when three or more of its links share the 8px stem out of it (within 2px), or when its median link is longer than 1.75 units. One per hub |
| `sprawl` | the drawing takes far more room than its boxes need: long detours, wide empty bands, captions far from their routes (mermaid#3856, #5060) | Flowchart, State, Class, ER, Swimlane with at least 3 nodes. *Spread* is the area of the box around everything drawn (canvas padding excluded) divided by the total node area. Flagged at 3x the family's corpus median or more (medians 5.6, 7.0, 3.3, 3.8, 7.2 in that family order, measured on the 638-diagram corpus); `quality:report` prints the ratio in its note column. 3x is above the 95th percentile of every family but State, where it separates the three outliers (3.1x to 5.1x) from the next (2.2x). |

On the 647 real diagrams `quality:report` flags 30 with a finding of either
kind (measured when the covered-text findings were added, after 70ff58fac
cleared Gantt #10; 4 of them only by those). Per finding: `textOverText` 2
pairs in 2 diagrams (official Quadrant #2, Wardley #15), `textOverMark` 7 in 3
(official Quadrant #2, Sequence #16, Wardley #18; Gantt #10 before 70ff58fac), `labelInkOverlaps` 0 (15 labels in 8 diagrams when it was
added: the four image fixtures, official Flowchart #68 and #69, Wardley #18,
mermaid#4813; on that corpus, `26dcfddce~1`, it now counts the 13 labels under
a glyph or a route, and `textOverMark` the hidden "Profit Centers"), `siblingRowSplit` 6 parents in 5 diagrams, `directionMismatch` 0 diagrams
(11 Swimlane diagrams, including mermaid#8568, before Swimlane followed the
authored flow; the stacked layout's straight drops between lanes, as on
official #6, #7 and #12, look like same-step hand-offs and are not counted)
and `sprawl` 7 diagrams. Each flag was checked against its render when the
finding was added; a flag judged a false positive tightened the definition.

On 6c902ce8d, `quality:report` flags 12 of 649 real diagrams. `textOverMark` 4
(official Class #22 "many" and #27 "rides", XY #4's two bar values under a grid
rule); `cornerEnds` 6 (mermaid#3856 four, #5060, beautiful-mermaid#64);
`sprawl` 8 (official ER #18, frankenmermaid#14, mermaid#2131, #3856, #5060,
#7822, nullean/mermaider#49, xmiksay/mermaid#397). Every other finding is 0,
and `audit:ugly` reports 0 hard findings in the default style and every audited
look. Since 26fceac44 the six `sharedRuns` and the `nearRuns` are gone: the
scorer judges a bus's ink by the bundler's own predicate, and the bus takes one
junction lane, so its crossed trunks coincide (they ran 0.375px apart on
official Flowchart #83 and 3.7px apart on mermaid#8636). The `siblingRowSplit`
is gone too: xmiksay/mermaid#397's CI server, fed from zone-1 and from
zone-2's layer, was layered beside Risk register until high-degree treatment
moved Risk register beside the zone-1 hub alone; a hub's child whose other
predecessors sit on layers before the tree layers now moves with it (one
crossing more, between two of Risk connector's own edges).

`groupDirection` and `underGroupTitle` were added after research on subgraph
`direction` found the scorer blind to both. Without a finding for an ignored
direction, flattening each crossed directed subgraph into the parent's flow
(Mermaid's rule) scored better on 11 of 18 changed issue diagrams purely from
fewer bends, while for 11 of the 14 with a clear stated intent it drew what
the author reported as the bug (mermaid#6438, #6066, #2410, #4738). Both are
placement findings, so they now outrank the bends that rule saves. On
8ab6cbde3, `quality:report` flags 13 of 649 real diagrams, none by either new
finding: `groupDirection` judges 13 subgraphs in 6 Flowcharts and each
follows its direction; `underGroupTitle` counts 0, as verify does. On the
research corpus (54 issue diagrams and 4 fixtures with subgraph directions)
`groupDirection` flags no diagram as written and all 18 option-2 renders
that drop a direction from a subgraph with internal edges; `underGroupTitle`
counts mermaid#4619 as written and the option-2 renders of frankenmermaid#14
and zombie-mermaid#445.

Three gaps in these findings were closed later; the layout did not change
(`quality:impact --base 66c3919be` reports no diagram). A route crossing a
title band edge to edge was never judged. Through the title text it is
`textOverMark`'s. Beside it, 23 routes in 8 real diagrams cross a band, and
22 pass 9px or more from the title, the router's own clearance, where they
read as entering the group (pele-3's ten arrivals into `C`, mermaid#6131's
six into `B`, official Flowchart #96 and #97). The other, zombie-mermaid#2110's
Request --> A, passes 1.9px from "Cluster" and reads as a bar after it;
`underGroupTitle` now counts a route within the 4px route clearance of a
title's glyphs. `groupDirection` now judges State composites: official State
#17's `B` and mermaid#6337's Client and ClientMobX (StateSyncFlow is one
cycle), each followed. `busPairs` and `siblingRowSplit` now read the 12
Markdown-string Flowcharts through the renderer's parse; none draws a bus
contact or a link longer than one rank. On 1a90fd871, `quality:report` flags
15 of 654 real diagrams: `underGroupTitle` 2 (zombie-mermaid#2110, and
mermaid#660's loop back from receive wage to work running level 16px under
`earn`'s title band), `cornerEnds` 6, `textOverMark` 4, `clippedCaptions` 1,
`sprawl` 8.

`authoredOrderReversed` was added after the SVG of mermaid#660 was found
drawing its earn cycle against the source. No tool had caught it:
`directionMismatch` and `groupDirection` skip edges on a cycle, since some
edge of a cycle must run back, so neither asked which one; `audit:ugly`'s
`group-arrangement-disagrees` flagged #660 and the CI/CD Pipeline site sample
only because the terminal drew them differently, and would have stayed
silent had both outputs been wrong alike. On a80e87d74 it flags 6 links in 4
real diagrams, each checked against its render: official State #16 (each
region's Off state drawn below its On state), mermaid#660, #8869 and #6337
(StateSyncFlow drawn Get, Clear, Init, Update). All were cycles inside a
subgraph, which ELK broke by degree until 1b28f69ed; after it, 0. It ranks as
a placement finding: every route stays truthful, but the reader follows the
cycle against the order the author wrote it in.

It judges cycles only. Node declarations are not judged: 12 real Flowcharts
declare nodes in an order the drawing reverses along the flow, and in each
one checked the links carry the author's flow (mermaid#2793 declares Commit
before updateUserProfile, which feeds it; mermaid#6138 declares the finished
DISH first; mermaid#660 declares `end` before the steps that lead to it).

`obscuredHubs` was added after mermaid-rs-renderer#29: the owner asked that
the hubs of the source show up in the drawing, to keep the author's intent.
The rule and its thresholds were set by an independent review, blind to the
measures and to which renderer drew what, of every real Flowchart and State
node with at least 3 links and 1.5 times the median: 125 nodes in 57 diagrams,
each drawn by us (57b65a485), Mermaid 13 and, for 37 of the 38 Flowcharts,
Pele. The reviewer took 35 nodes for hubs. Every one has 4 or more links, and
no node with 3 links was taken for one; a factor of 2 over the median would
have missed mermaid-3856's INITIAL and mermaid-v13-674's `llm` and `i` (6
links against a median of 4). On the 64 hubs of the rule, in 174 drawings,
the finding agrees with the review on 150 (84 hubs the reviewer found hidden,
66 it found readable; 14 missed, 10 false alarms): 0.862 with the thresholds
fitted on the review, 0.845 with each diagram judged by thresholds fitted
without it. Each measure alone agrees on 0.62 (detour), 0.56 (merged stem) or
0.74 (scattered); the misses are short detours on mermaid#3739 and two-link
merges on mermaid#6476, and the false alarms long arcs Pele draws on
frankenmermaid#14 and pele-100. Content the review saw lost was not ours:
Mermaid 13 drew no link from 添加INSTINCT_SNIPPET_TOKEN on
beautiful-mermaid#25's overflow fixture, Mermaid 13 and Pele drew mermaid#6844's
Decision as bare text, and Pele dropped icon text on official Flowchart #111.

By the same measure, on the same 64 hubs: 46 are obscured in our drawings, in
23 diagrams, at 57b65a485 and unchanged at cc929b409 (detours 26, merged
stems 10, scattered 31; a hub can count for more than one); Mermaid 13 draws
28 obscured, in 11 diagrams; Pele 20 of 46, in 8. rs-29's two hubs are
obscured in both of our revisions (one link detours by 11.5 units) and in
neither peer. The reviewer read 11 of our 64 hubs as hubs, 35 of Mermaid 13's
and 30 of Pele's 46. Its reasons for ours: links merged into one stem or bus
(23), loops round the outside (19), long wires to scattered neighbours (15),
links entering from the side facing away (7). Merging is our edge bundler's
fan-in and bus, which `sharedRuns` and `sharedInkMisleads` sanction
elsewhere; at a hub the review read three or more links in one stem as hiding
it, and a two-way split as not. On the largest real diagrams
(frankenmermaid#14, mermaid#3856, pele-100, xmiksay/mermaid#397) no renderer
drew a readable hub. The finding extends to Class, ER and Architecture at the
cost of their typed links (the drawing side reads any `RenderedLayout`); it
has not been calibrated there.

**A ranking observation, not acted on.** On frankenmermaid#14 and
mermaid-rs-renderer#152, the option-2 render removes the sprawl
(frankenmermaid#14) or 9 crossings and a `siblingRowSplit` (rs-renderer#152)
but draws 2 shared runs or 3 border runs, and `quality:impact` ranks it worse
because misleading findings come first. To the eye rs-renderer#152's option-2
render is the cleaner drawing. The ranking stays: two diagrams from one
experiment do not outweigh mermaid#7822, where 32 fewer crossings were not
worth 11 shared runs, and a contact the router draws is better removed by the
router than forgiven by the ranking. With
`groupDirection`, both option-2 renders also carry a placement finding (2 and
1). If more real diagrams show a few contacts outranking a large crossing or
sprawl reduction that a reader prefers, the case for weighing misleading
findings by count against crossings should be made on those diagrams.

### Terminal findings

The terminal render has its own layout, drawn in cells, and can regress while
the SVG does not. Until these findings existed `quality:report` and
`quality:impact` scored the SVG only, so 03ce37302 moved mermaid#8580's caption
"Stores the reply or retry status" onto its route's turn and no tool said so.
`eval/quality/terminal.ts` measures the terminal document the Unicode render
returns (`terminalDocumentOf`), cell by cell, with this checkout's rules on
either side of `quality:impact`. ASCII draws the same cells with other glyphs
and is not measured twice. Sankey, sequence and ZenUML are not judged, as for
the SVG's route findings.

| Finding | What the reader sees | Definition |
|---|---|---|
| `labelOverTurn` | an edge caption covers a bend of a route, so the line disappears into the text on one side and comes out on a perpendicular side, and the reader cannot see which way it turns (mermaid#8580 after 03ce37302; official Flowchart #92's "No") | Any routed family. A caption is text owned by an edge, or a label whose parent is an edge. Counted when one route's strokes run into the caption's text from a vertical side (above or below) and from a horizontal side (left or right), reading the directions that route itself painted in each neighbouring cell. A route that meets the text from opposite sides only runs straight under it, which is how a terminal caption sits on its route, and is not counted. One per caption and route |
| `needlessJog` | a route turns, and turns back, between two nodes whose facing faces leave room for a straight line, so a reader follows a bend that means nothing (official Class #22's `Customer "1" --> "*" Ticket` leaves Customer's bottom at one column and lands on Ticket's top one column left; zombie-mermaid draws it straight). Unlike the SVG's hitch it is not limited to a short jog on a clear lane: it asks whether the whole route could be straight | Any routed family. Counted when an edge joins two different nodes (self-loops are not judged), its start and end ports sit on faces that face each other (a bottom face above a top face, a right face left of a left face), the route paints a turn (a cell, off both nodes' faces, where its own ink runs both vertically and horizontally), and some column (or row) inside both faces, corners excluded, is clear from one port's cell to the other's: every cell blank or painted only by this edge or its own captions. A route that turns to pass a node, another route, another caption or a group frame has no clear line and is not counted. One per edge |

`quality:impact` ranks a terminal change by its findings in the order of
`TERMINAL_FINDINGS`, `labelOverTurn` before `needlessJog`: a caption over a
turn hides which way the route goes, a needless jog only bends a route that
could run straight. Its width is listed beside them, not ranked. On 5b530cc4b `quality:report` counts 104
`labelOverTurn` in 29 real diagrams (mermaid#3856 14, xmiksay/mermaid#397 13,
frankenmermaid#14 11, mermaid#3739 10). Against main (`--base 59f39b8f1`)
`quality:impact` reports mermaid#8580 and frankenmermaid#14 terminal worse by
one `labelOverTurn` each and mermaid#5094 better by one.

`needlessJog` was added after the reference panel saw official Class #22
drawn with a one-cell jog on every edge where zombie-mermaid draws them
straight. On 3c308bceb it counts 71 edges in 44 real diagrams, none in
Flowchart or State: official Class, ER, Requirement, Swimlane, Architecture,
Block and C4 examples, and mermaid#5952's architecture (7), mermaid#7822's
swimlane (3), mermaid#7492 (2), beautiful-mermaid#160, mermaid#3221, #6519,
#8568, mermaid-v13#1177 and #1212. On main (59f39b8f1) it counts 70 in 39. New
since main: official Class #27, ER #0 (CUSTOMER --> ORDER "places", straight
on main until ORDER's box got shorter), ER #6, #7, #24 and Architecture #1,
and a second edge in ER #18; gone: xmiksay/mermaid#396's two, and one or two
edges each in C4 #1, Architecture #4, mermaid#8568 and mermaid-v13#1212.

Terminal width is listed, not scored. On 5b530cc4b 101 of the 656 real
diagrams cannot fit 80 cells under `targetWidth` (151 at 60, 241 at 40), most
of them by their size: a width finding would flag them all with no rule that
could clear them. `quality:impact` shows a changed width beside the findings,
so a change that widens a diagram is seen without being ranked.

### Certification in the tools

Certification is the hard tier of section 2, and it was not visible where
quality work starts: `quality:report` counted only layouts the engine drew
uncertified (`uncertified layouts`), so on 3c308bceb it said 0 while 20 SVG
renders and one terminal render certified `unverified`.
`eval/quality/certification.ts` reads each output's certificate from its
render receipt: the SVG's paint certification from
`renderMermaidSVGWithReceipt(source, { embedFontImport: false })` and the
terminal certification of ASCII and of Unicode from
`renderMermaidASCIIWithReceipt(source, { useAscii, colorMode: 'none' })`, each
`.receipt.layoutCertification`, in the look given; reading the field asks
for the certificate, which a render computes only when asked. `quality:report` lists each
real diagram whose SVG, ASCII or Unicode certificate is not `passed`, with
its status and issue codes, in a short table after the findings.
`quality:impact` lists each change of status between the two revisions, each
side read from its own renderer, and ranks a status worse as it moves from
`passed` through `unverified`, `absent` (no certificate returned) and `failed`
to `error` (the render threw).

On 3c308bceb the 20 SVG renders are official Flowchart #89, #90, #91, #106,
#107, C4 #0, #1, #2, Timeline #5, Wardley #8, Agentflow #4, UseCase #11, #13,
#14, mermaid#3856, #7492, mermaid-v13#1177, both mermaid-v13#674 marker
fixtures and xmiksay/mermaid#396, each `POTENTIAL_OCCLUSION`; official
Gantt #6 is `unverified` in ASCII and Unicode
(`TERMINAL_CELL_OWNER_UNAVAILABLE`). Nothing fails. Against 5b530cc4b no
status moved. Against main (`--base 59f39b8f1`) 35 statuses moved, every one
better on 3c308bceb: main's SVG is `unverified` on official Timeline #0-#4,
#6-#13 and XY #0-#7 (`OUTPUT_SCOPE`) and on Flowchart #79, C4 #3, #4,
Wardley #5, #18, UseCase #1, #2, #4, #19, mermaid#5094, #6049 and #8878
(`POTENTIAL_OCCLUSION`), and main's ASCII and Unicode renders of mermaid#2775
fail (`TERMINAL_ROUTE_OVERLAP`).

## 4. Tools

| Command | Question it answers | When |
|---|---|---|
| `bun run quality:report [--all] [--json f] [--look name]` | Which real diagrams have a reader-visible defect today, in the default style or in one look, in the SVG or in the terminal, and which certify other than `passed`? | Start of any quality work: pick targets from this list, not from generated graphs. |
| `bun run quality:impact --base <rev>` / `--revert <commit>` `[--look name]` | Which real diagrams does this change touch, in the SVG and in the terminal, and are they better or worse (both sides in the same look)? Which certification statuses moved? | Before keeping a layout rule. A rule that changes no real diagram serves only synthetic inputs and is a candidate to drop. |
| `bun run quality:add-real <file.mmd> --url <issue>` | — | Adding a user's diagram as a real fixture. Keeps front matter first, refuses duplicates and diagrams that do not lay out. |
| `bun run audit:ugly` | Does any rendered output (SVG, PNG, ASCII, Unicode) have a hard defect? Real diagrams are rendered again in each look of `AUDIT_LOOKS`. Soft findings include a Flowchart group the terminal arranges differently from the SVG (`group-arrangement-disagrees`: 8 groups in 5 real diagrams on 8ab6cbde3; [ugly-layouts.md](../design/system/ugly-layouts.md#surface-agreement-flowchart-groups)). | Before pushing; CI gate. Must report 0 hard findings, in the default style and in every audited look. |
| `bun run audit:ugly -- --outputs png,terminal --shard k/6` | Does the PNG a reader gets (`renderMermaidPNG`, every diagram in every look) lose text or fail to render? | Before changing fonts, text or the PNG path; run all six shards ([ugly-layouts.md](../design/system/ugly-layouts.md#png)). |
| `bun run layout:gate --base <rev> --balanced` | Did the objective improve or regress, per input, against the base, with timing? | Per PR, in CI. Real inputs are judged; robustness inputs break only on hard losses, and their objective moves are listed for information. |
| `bun run track` | Soft-metric deltas against the committed baseline while tuning. | Iterating on a rule. |
| `bun run compare:references <file.mmd>...` | How do Mermaid, Pele, zombie-mermaid and Beautiful Mermaid draw this real diagram beside ours? | Any judgement call about how a real diagram should be drawn (below). |

`quality:impact` ranks a changed diagram by misleading findings, then crossings,
then placement findings, then bends, the order of section 2 with placement
between the crossings it costs less than and the bends it costs more than. Both sides are scored by this
checkout's scorer, so a scorer change does not masquerade as a layout change;
the other side's painting is read by this checkout's
`eval/shared/painted-text.ts` from that side's own render.

### Judgement calls: the reference panel

How a real diagram should be drawn is a judgement call: whether a gap is
worth fixing and which rule fixes it are two examples. The standing step for
any of them is to draw the real diagram beside the reference renderers:

```sh
bun run reference:mermaid          # Mermaid at the policy pin
bun run reference:renderers        # Pele, zombie-mermaid, Beautiful Mermaid at their pins
bun run compare:references fixture/mermaid-8580.mmd 'official/state:stateDiagram.md#16' [--width 80]
```

`compare:references` draws each diagram with this checkout (SVG and terminal),
Mermaid 12.2.0, Pele, zombie-mermaid and Beautiful Mermaid (their terminal
output too, where they have one) and writes `reports/compare-references/`
(gitignored): an HTML page and one PNG per diagram. Each reference is pinned
to one revision in `scripts/compare-references/references.json`; one that is
not installed is skipped with a message. Nothing gates on it. It takes real
diagrams only, by id or as a file whose text is one, and refuses anything
else: generated inputs are not compared (section 1).

1. **Faithfulness first.** Before any placement judgement, record for each
   renderer whether it keeps everything the author wrote. The report lists,
   per renderer and output, the authored labels and notes whose words it does
   not show, and a checklist for what that check cannot see: dropped loops or
   regions, merged or garbled text, reordered content, ignored directions.
   On nullean/mermaider#49 Beautiful Mermaid drops both notes and, in the
   terminal, merges the four loops into one; on mermaid#3856 it garbles
   overlapping labels. The step reads our columns too: on 5b530cc4b our SVG
   of official State #16 draws its third region (ScrollLock) first, while our
   terminal and Pele keep the authored order.
2. **Then placement.** Record what each renderer does with the gap, in the PR
   or the issue.
3. **Adopt a rule only if it holds on our real corpus:** `quality:report` and
   `quality:impact` decide, not the panel.

The other renderers are examples, not a spec, and not exemplars either: they
are often wrong. Their drawings can still teach us a rule we had not thought
of or a failure to avoid. Matching another renderer is never a reason for a
change; our own reading of the real diagram and our real corpus are. Mermaid
is our input language, and rendering is never tested against it (CLAUDE.md).
The first round found mermaid#8580's terminal regression (now
`labelOverTurn`) and the `targetWidth` error reporting widths that fail
again, and showed a rule worth trying: Pele draws nullean/mermaider#49's
four self-loops as concentric loops on one face, with one block of labels.

### Looks

A look (a registered style) that changes font size, padding, bend radius or
stroke width changes the layout, so a real diagram can be clean in the
default style and broken in a look: official Block #0 in
accessible-high-contrast runs C --> D along D's top. `quality:report --look
<name>` and `quality:impact --look <name>` lay out and render in that look;
`audit:ugly` audits every real diagram in the looks that measurement chose
([ugly-layouts.md](../design/system/ugly-layouts.md#looks) lists the set, why,
and the hard findings it reports at 65fe0379b). Paint-only looks (hand-drawn,
excalidraw, pen-and-ink, freehand, watercolor) lay out exactly as the default.

## 5. Adding a real diagram

```sh
bun run quality:add-real issue.mmd --url https://github.com/mermaid-js/mermaid/issues/1234
# or a diagram committed in a public repository, named at a commit:
bun run quality:add-real flow.mmd --url https://github.com/<owner>/<repo>/blob/<commit>/<path> --name <file>
bun run audit:ugly                       # must stay at 0 hard findings
UPDATE_LAYOUT_BASELINE=1 bun test --timeout 180000 src/__tests__/layout-equivalence.test.ts
```

Copy the author's diagram verbatim: a reduced example is a synthetic input.
When a real diagram regresses, keep the whole diagram as the gate fixture and
put the minimal reproduction in a unit test at the owning boundary.

## 6. What a quality change costs

Report all three; a quality gain does not excuse an unmeasured cost.

- **Time.** The gate reports the median slowdown and per-sample outliers
  (`--max-slowdown 1.25`). Small diagrams can show large ratios on a few
  milliseconds; state the absolute time.
- **Download.** `check:browser-lazy` holds Brotli ceilings per family in
  `scripts/build/browser-lazy-budgets.json`. A PR that crosses one resets it by
  the rule in [website-payload-plan.md](../project/website-payload-plan.md)
  (measured + 5%, rounded up to 1,000) and carries the
  `payload-growth-approved` label.
- **Trade-offs.** A deliberate objective regression on a real input carries the
  `layout-tradeoff-approved` label and is named in the PR.
