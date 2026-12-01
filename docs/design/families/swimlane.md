# Swimlane

Syntax target: Mermaid 12.2.0, commit `1fb7869866dd619168d840291c9c54b4f129758b`.
The [pinned official syntax](https://github.com/mermaid-js/mermaid/blob/1fb7869866dd619168d840291c9c54b4f129758b/packages/mermaid/src/docs/syntax/swimlanes.md)
and [domain reference](https://en.wikipedia.org/wiki/Swimlane) establish the
family hallmark: Responsibility lanes group tasks by participant; directed connections expose handoffs across those responsibilities.

## Semantics and editing

The explicit `swimlane-beta` header uses the shared Flowchart graph grammar.
Top-level subgraphs define lanes; nested subgraphs remain containers within
their lane. A node written outside every lane is drawn in an untitled lane,
placed among the lanes where its first such node is written, and `verify`
names it (`NODE_OUTSIDE_LANE`): no participant owns it. Node shapes, authored edge identities, labels and parentage remain
part of the graph rather than being flattened into lane captions.

Use `asSwimlane` after parsing and `describeOps('swimlane')` for the current
operation schema. Unsupported graph syntax stays opaque. The bare `swimlane`
header of Mermaid's unreleased Swimlane preview is also read as a Swimlane, as
its authors meant (mermaid#7822); Mermaid 12.2.0 rejects it, so `verify`
reports `UNSUPPORTED_SYNTAX` (`swimlane_bare_header`) and canonical output
writes `swimlane-beta`. See [divergences](../../project/divergences.md).

A `flowchart` (or `graph`) whose config sets `layout: swimlane` (top level,
or in its `flowchart` section) is drawn as a Swimlane in SVG and terminal
output, its top-level subgraphs as lanes: Mermaid's Swimlane is the
flowchart renderer with that layout (`swimlanesDiagram.ts` at the pinned
commit), and its renderer draws such a flowchart through the same layout.
The source stays a Flowchart, edited and written as the author wrote it.

Mermaid's `swimlane` config section is honoured where it can be:
`swimlane.theme` themes the diagram, and values that ask for what is drawn
anyway (`automaticLaneOrdering: false`, `layout: swimlane`, `lineHops: false`,
`look: classic`) are silent. `verify` names every other value with
`INEFFECTIVE_CONFIG`: lanes keep their written order, crossings get no hops,
and Mermaid's ranker knobs (`ignoreCrossLaneEdges`,
`optimizeRanksByCrossings`) do not apply, since steps follow the authored flow.

## Placement and limitations

The authored direction is the flow. Lanes are bands across it, stacked in
authored order and titled at their leading edge: down the left side of each
lane for `LR` (the right side for `RL`), across the top of each lane for `TB`
and `BT`. An `LR` or `RL` title is turned to read bottom to top, centred on
its lane, in a strip as wide as the most lines a title takes plus padding,
however long the titles are. A title longer than its lane wraps between
words to the lane's thickness less its padding, and a lane is at least as
thick as its title's longest word, so a title never reaches past its own
lane. The lanes tile one pool frame: neighbouring lanes share one divider
line, drawn once, by the lane after it, so an author's `style` stroke on a
lane colours its leading divider, its sides and its title band's edge. The
dividers meet the frame square; the pool's four outer corners take the radius
the look gives a group (square in the default look). Every
second lane's body is tinted halfway to its title band's paint, so a long lane
reads along its length; a lane the author fills keeps their fill (an author
stroke or text colour leaves the tint). Lanes keep a gap between their tasks
only where a hand-off caption sits in it (or where a reciprocal hand-off turns
in it); the gap belongs to the lane after
the divider, so the caption lies wholly inside one lane. A hand-off that crosses
further lanes seats its caption in the gap leading its target lane (its source
lane, when it runs back across the lanes), never in a lane it only passes
through, where the caption would read as that lane's; that gap is long enough
for the caption and the arriving arrowhead. Only hand-offs cross
a divider, and no route runs along one. Every task takes a step along the
flow shared by all lanes, so a task is never drawn earlier than the task handing off to it. A step inside a
lane advances; a handoff to another lane may stay at the same step and run
straight across, and otherwise turns once where that is clear of other tasks. A hand-off back along
its lane returns along the lane's leading side, and the lane keeps a further
stub's room there, so the return runs nearer its tasks than the lane's frame.
A lane holds one task per step, so disconnected tasks follow each other along
it; a branch of the lane's own flow takes a further track. A task inside a group
nested in a lane is placed as a task of that lane, on the shared steps, and
the group's frame spans its tasks with its padding and title band; where the
steps of two groups, or of a group and a task beside it, overlap, the later
takes a band of tracks of its own, so no frame holds what it does not own. A
nested group holding no task is drawn as a box of its own on one step. Decisions and
start/end circles stay near a task's scale, so one does not thicken its lane:
a diamond is a flatter rhombus, at least 64px and three text lines tall and at
most 2.5 times as wide as tall, holding its text 6px clear of the outline, and
a circle is drawn just round its text. Flowchart sizes the same shapes around
their text as squares; a task with self-loops keeps that size. Independent
handoffs retain distinct routes instead of sharing an unlabelled bus. A
reciprocal handoff between neighbouring lanes (a request and its answer, work
and its rework) runs directly between the two lanes, its two directions side
by side and never crossing, each caption on its own route (the gap holds both
of a pair captioned both ways). Two handoffs between neighbouring tasks of one
lane (parallel, or back and forth) run straight between the faces the tasks
turn to each other, side by side, their captions one after the other along
the step. Parallel handoffs between lanes, pairs between lanes further apart,
and pairs whose direct routes would cross, or whose captions find no seat
clear of the other route, run on their own channels round the outside. Terminal
output places tasks on the same steps and tracks as the SVG (one grid), in
cells: the lanes tile one pool frame, each sharing one divider with the next,
every route crosses a lane or nested group border straight through and never
runs along it, a lane's title rows are crossed, never travelled, and a
hand-off across further lanes seeks its caption in the lane it joins. A
terminal cannot turn text, so terminal lane titles stay level, at the top of
each lane's band across a horizontal flow. Hand-offs crossing the lanes
within one step leave their cards side by side, from the bottom and top faces
across a horizontal flow and from the right and left faces across a vertical
one; a card whose face carries a captioned run with a run on each side is
widened (or, across a vertical flow, heightened) so that every two
neighbouring runs are as far apart as the widest (tallest) such caption needs
to sit between them: a blank column from both beside a vertical run, and
beside a horizontal run its rows next to its own run and a blank row before
the next. The outermost captions sit outside the outermost runs. Cell geometry, parent regions and
endpoint-connected handoffs stay the terminal adapter's own.

## Executable evidence

The [order-fulfilment scenario](../../../eval/layout-compare/fixtures/swimlane-native.mmd)
combines two responsibilities, a decision and cross-lane handoffs. The
[independent citizenship expectations](../../../src/__tests__/helpers/family-conformance-profiles.ts)
assert exact lane membership and edge endpoints before and after a decision-label
edit.

[Swimlane tests](../../../src/__tests__/swimlane.test.ts) protect nested
membership, equal bands in all four directions, collision-safe implicit lanes,
terminal endpoint ownership and absence of overlapping independent handoff
segments. The [Excalidraw golden](../../../src/__tests__/testdata/styled/swimlane-basic.excalidraw.svg)
shows the responsibility bands under a sketch style.

For shared style/configuration rules and cross-output checks, see the
[common rendering and verification contract](README.md#shared-rendering-and-verification).
