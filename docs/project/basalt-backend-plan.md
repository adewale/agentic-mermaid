# Basalt: an end-to-end rendering pipeline — plan

21 December 2026. **Implementation started; no family has cut over.** Base: main
`78dc574`. Integration branch: `basalt-backend`. Lane branches: `basalt/<lane>`.
`TODO.md` (PERF-2) owns status; this document explains the contract, the
evidence behind it and how the work is staffed.
Current integration evidence and resume instructions: [progress](basalt-progress.md).

"Basalt" is the working name for a new rendering pipeline that every diagram
family runs on, from admitted source to SVG, PNG and terminal output. It keeps
one set of data structures for positioning, drawing, validation and
certification. It is not another graph-layout engine: the first phase keeps
today's placement and routing decisions and must reproduce today's geometry.

The owner's word for this is "backend". In this repository "backend" already
names Scene paint backends (`src/scene/backend.ts`), so code and documents say
**Basalt pipeline**.

## 1. Summary

- **The gap.** A session probe (§2.2, not a Trident result) puts Agentic
  Mermaid's warm SVG render at 3.5–11× Mermaid 13.0.0's time on small diagrams
  and 44× on a generated 50-node flowchart. Mermaid 13 is itself 1.4–12× slower
  than Pele on the same fixtures.
- **Why a pipeline, not a patch.** The CPU profile is flat: no function above
  4.1% of samples, and about a quarter of the time is in runtime built-ins
  (`JSON.stringify`, `structuredClone`, `Object.freeze`, array `map`/`filter`).
  The cost is the shape of the pipeline: about seven intermediate
  representations, defensive copies at each boundary, per-pass rebuilding of
  obstacle sets and 8–10 re-scans of the finished SVG string. Twelve bolt-on
  performance flags were measured in October; the study recommended none of
  them as a default (§2.4).
- **The design.** One geometry store preserving the existing layout grid and
  exact fractional pixel coordinates where current families use them, one
  identity table, one measured-text table, one spatial index and one paint
  list, shared by placement, routing, drawing and certification. The SVG is
  written once by a single writer that is safe by construction.
- **The quality bar.** Work a professional who builds renderers or layout
  engines would be impressed by: a design visible in the code, invariants
  in types, small code, plain hot loops, honest numbers and a readable record
  (owner decision 9).
- **Correctness by construction.** Input is checked once, at admission, and
  trusted afterwards; output is made safe by the one writer. No defensive
  copies, freezing, descriptor checks or re-verification inside the pipeline,
  and no second copy of the code (§4.5, owner decision 8).
- **The safety net.** Phase A must reproduce the current pipeline's geometry
  exactly on the real-diagram corpus, pass by pass. The existing pipeline is
  the oracle, so aesthetics cannot drift unnoticed. This is the main
  difference from the retired PR #449 backend, which needed a
  non-inferiority argument it never completed.
- **The target.** The ideal is comparable to Mermaid 13: time ratio ≤ 1.25
  (geometric mean across families on Trident's common-success subset), no
  family above 2.0. The owner will settle for accumulated smaller
  improvements, so the ratio is reported, not gated: every cutover must be
  faster than what it replaces, with certification on and no loss on any
  correctness gate (§6).
- **Theoretical best.** About 3× faster than Mermaid 13 per warm render in
  TypeScript, about 1.5–2.3× with Agentic Mermaid's certification retained
  (§7).
- **Staffing.** Eighteen lanes in eight waves, each lane one sub-agent with
  exclusive files, its own branch, an executable definition of done, and a
  commit-and-push at least every hour and at every checkpoint (§8).

## 2. Evidence

### 2.1 The engines Agentic Mermaid runs today

Counts are `wc -l` over non-test `.ts` at `78dc574`. `src/` holds 226,013
non-test lines; `src/__tests__` holds 192,664.

| Engine | Where | Lines | Used by |
| --- | --- | ---: | --- |
| ELK layered port (placement) | `src/elk-layered/kernel/`, `src/elk-instance.ts` | 7,958 | flowchart, state, agentflow, usecase, class, er, requirement, architecture, swimlane |
| Graph engine around ELK (candidates, 19-pass route pipeline, certification) | `src/layout-engine.ts`, `src/layout/`, `src/route-contracts.ts`, `src/route-finishing.ts` | ≈21,700 | the same nine families, in part |
| Shared orthogonal router | `src/layout/orthogonal-router.ts` | 914 | eventmodeling, gantt, swimlane, block, c4, gitgraph, architecture |
| Own layout, one per family | `src/<family>/layout.ts` and neighbours | varies | the other 24 families |
| Terminal cell layout and drawing | `src/ascii/` | 20,911 | every family, separately from pixel layout |
| Scene, direct drawing, paint certification, sketch backends | `src/scene/` | 18,714 | every family |
| SVG string post-processing and output security | `src/graphical-render.ts`, `src/svg-*.ts`, `src/output-security.ts` | ≈2,000 | every graphical output |

Twenty-four of 33 families carry their own layout code, and every family has a
second, separate terminal layout. For comparison, Mermaid's own count puts
Pele's whole `src/` at 47.6k lines and Mermaid 13's packages at 195.3k
([mermaid-v13 #813](https://github.com/mermaid-js/mermaid-v13/issues/813)).

Between parse and the SVG string, the ELK path builds about seven forms:
the frozen request, the family model (copied again for captions and font
text), the ELK input and output trees (`structuredClone`d into and out of the
cache, keyed by `JSON.stringify`), `PositionedGraph` (mutated by 19 passes, for
up to three candidates), `FamilyPositionedView`, a direct-drawing fragment tree
or `SceneDoc`, and the string. The string is then rewritten or re-scanned by
about ten steps: colour inlining, viewport expansion, a full XML parse for
uncalibrated text, id namespacing, accessibility, number formatting, style
scoping, compaction and the output-security walk.

### 2.2 Session probe: where the time goes

**This is a probe, not a baseline.** One 4-vCPU cloud container, Bun 1.4.4,
each renderer's public SVG API, 15 warm-up calls then the median of 60 renders,
with a never-seen label in every source so result caches cannot answer. Outputs
were not checked for correctness. `flowchart-50` is generated, so it is a
robustness input, not a real diagram. §5 replaces all of this with Trident.
The scripts are in [`eval/basalt/probe/`](../../eval/basalt/probe/README.md).

| Fixture | Mermaid 13.0.0 | Pele 1.13.0 | AM `78dc574` | BM 1.1.3 | ZM 5.18.0 | AM ÷ M13 | M13 ÷ Pele |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| flowchart, 7 nodes | 1.49 ms | 0.73 | 11.43 | 7.59 | 5.88 | 7.7 | 2.1 |
| flowchart, 50 nodes | 3.42 | 2.42 | 150.34 | 53.33 | 57.94 | 44.0 | 1.4 |
| sequence | 0.77 | 0.29 | 5.64 | 0.09 | 0.41 | 7.4 | 2.6 |
| class | 1.02 | 0.56 | 7.20 | 3.08 | 3.28 | 7.1 | 1.8 |
| state | 0.85 | 0.57 | 9.22 | 4.74 | 4.41 | 10.8 | 1.5 |
| er | 1.09 | 0.47 | 6.24 | 3.07 | 3.62 | 5.7 | 2.3 |
| pie | 0.36 | 0.09 | 2.25 | unsupported | 0.08 | 6.3 | 3.9 |
| gantt | 0.72 | 0.09 | 2.52 | unsupported | 0.16 | 3.5 | 8.5 |
| mindmap | 0.75 | 0.06 | 4.98 | unsupported | 0.51 | 6.6 | 12.5 |

Mermaid 12 needs a DOM and was not in this probe. Agentic Mermaid's terminal
output took 1.3–6.3 ms on the small fixtures and 111 ms on `flowchart-50`.

Stage shares from the repository's own observer
(`withRenderStageObserver`, inclusive times):

| Fixture | Total | request | layout (of which ELK) | drawing | paint certification | svg-security |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| flowchart, 7 nodes | 12.9 ms | 0.6 | 7.7 (2.2) | 2.4 | 1.4 | 0.3 |
| flowchart, 50 nodes | 146.4 | 1.0 | 121.0 (24.9) | 11.6 | 9.2 | 1.6 |
| sequence | 5.4 | 0.4 | 1.0 | 2.8 | 0.6 | 0.2 |
| class | 5.5 | 0.3 | 1.5 | 2.3 | 0.8 | 0.2 |
| pie | 2.4 | 0.4 | 0.5 | 1.0 | 0.2 | 0.1 |

Three readings:

1. On graphs, ELK is under a fifth of the time. The rest of `layout` is the
   19-pass route pipeline and its certification, which is where quality comes
   from and what must be kept.
2. Drawing a three-slice pie costs 1.0 ms, more than Mermaid 13's whole render
   of it (0.36 ms). Drawing and the request stage are fixed costs that every
   family pays.
3. Paint certification alone (0.2–1.4 ms) is the size of a whole Mermaid 13
   render. It has to become a sweep over shared structures, not a second
   derivation.

A CPU profile of `flowchart-50` has no dominant function: `collectLaneBlockers`
4.1%, a `port-lanes` closure 3.3%, `JSON.stringify` 2.4%, with 23.7% of samples
in runtime built-ins. Mermaid's maintainers found the same shape when they
compared v13 with Pele: "no large function called more often than needed", the
excess spread 1–2% at a time
([mermaid-v13 #866](https://github.com/mermaid-js/mermaid-v13/issues/866)).

### 2.3 What Pele does, and what Mermaid 13 took from it

Pele ([obsidianmd/pele](https://github.com/obsidianmd/pele), 1.13.0, MIT) is
synchronous, has no runtime dependencies, needs no DOM, uses its own layout and
themes with CSS variables. Mermaid 13.0.0 was published on 16 December 2026.

| Idea | Pele | Mermaid 13 | Source |
| --- | --- | --- | --- |
| Render without a DOM | yes | yes; text measured from shipped font tables (`mermaid/fonts/*.json`), so "labels can come out slightly off" | [discussion #8685](https://github.com/orgs/mermaid-js/discussions/8685), 13.0.0 package |
| One shared layered engine for graph families | ≈3,170 lines | Pele's engine, ported and grown to ≈5,450 lines (layout-graph translation, input checks, a tight retry, grid, sides, end labels, group titles) | #866 |
| Shared SVG primitives (shapes, edges, clusters) in core | yes | adopted after measuring that each graph type carried its own copy | #813 |
| SVG written as strings | template strings, escaping only inserted user text | a writer that checks every attribute against an allow-list and escapes every value; an array-join writer was tried and cost 10–18% more | #866 |
| Themes as CSS variables, recolour without re-render | yes | yes | [v13 comparison](https://mermaid.ai/open-source/v13/) |
| Core plus one lazily loaded module per family | `pele/core` + `pele/diagrams/*` | `@mermaid-js/core` + one `@mermaid-js/diagram-*` package per family | package manifests |
| Hard limits on nodes, edges, depth, output | yes | yes | v13 comparison |

What Mermaid 13 added on top is why it is slower than Pele: parser error
recovery and multiple diagnostics, AST nodes with ids and source ranges,
`data-ast` ids in the SVG, escaping everywhere, an ASCII output, plugins for ELK
and HTML labels. Mermaid's own measurement: 1.8–3.75× Pele's CPU instructions
per warm render, 4–5× the calls, 1.5–3.4× the allocated bytes; core plus
flowchart is 147 KB gzip against Pele's 68 KB (#866, #813). Its core also holds
layout validation (`layout/validate`, `layout/check`) and terminal ownership
and repair modules beside the layout engine, which is the shape this plan
proposes for us.

Layout quality is the standing complaint about v13 in its own discussion
(edges over labels, piled arrowheads, a nine-step flowchart 1,704 px wide), and
a maintainer asks whether users would accept slower rendering for better
layout. That is the trade Agentic Mermaid already made. Basalt's job is to stop
paying more for it than it costs.

Per `CLAUDE.md`, Mermaid 13 and Pele are performance peers and reference
renderers here, never a rendering spec. The syntax pin stays Mermaid 12.2.0.

### 2.4 What we already tried

- **PR #449, the "Native" graph layout** (removed 17 November 2026,
  `c6fb360c`). An alternative placement engine beside ELK. It changed
  coordinates, so it needed six acceptance contracts including blinded
  non-inferiority on aesthetics and parity across cold, warm, cached and
  edited regimes. None were met
  ([archive](archive/pr449-owned-layout/README.md)).
- **Twelve default-off performance flags** (October 2026: `graph-index`,
  `scene-arena`, `svg-passes`, `text-spans`, `position-cache`, `paint-bvh`,
  `incremental-order`, `terminal-tiles`, `persistent-mutations`,
  `gantt-intervals`, `sankey-csr`, `indexed-layout`). Each replaced one
  structure inside the existing pipeline. The
  [final study](flagged-performance-final-2026-10-20.md) left every flag off:
  the best profile helped exact repeated requests and still had a slower
  aggregate score. Two of them, `text-spans` and `position-cache`, are on by
  default today (`src/experimental-performance.ts`), and the gap in §2.2 is
  measured with them on.

Basalt differs from both in three ways. It keeps placement and routing
decisions, so the old pipeline is an exact oracle. It replaces the structures
all stages share, so no stage converts into and out of a local optimisation.
And it retires the old path family by family at cutover, so two pipelines never
ship as alternatives.

## 3. Contract

**Observable contract.** For every admitted request, the Basalt pipeline
returns the same public result shapes as today (`renderMermaidSVG`,
`…WithReceipt`, PNG, ASCII/Unicode, resolved Scene, `verify`), with:

1. the same authored identities, parents, endpoints and owned ink;
2. in Phase A, the same geometry on the layout grid as the current pipeline;
3. certification statuses that are never more favourable than the current
   pipeline's for the same geometry;
4. deterministic bytes: identical input gives identical output across runs and
   across Bun, Node and Chromium.

**Producer.** `src/basalt/` (new). **Consumers.** The public render entries,
the agent surface (`verify`, typed mutations, `describe`), the CLI and MCP
server, the browser bundles, the editor preview, sketch and external Scene
backends, and Trident's adapters.

**Distinctions it must preserve.** Layout certification, paint certification
and terminal certification stay three checks with their own coverage reports.
A certificate remains layout's claim and certification the check of the
drawing. `passed`, `failed` and `unverified` stay distinct; unknown is never a
pass. Pixel and terminal-cell geometry stay in separate adapters; they share
identities and display interpretation, not coordinates. Structured, opaque and
preserved bodies keep their meanings. `layoutSafety: 'strict'` keeps requiring
complete passed evidence.

**Evidence that would disprove it.** Any real diagram whose Phase A geometry
differs without a reviewed classification; a seeded geometry defect that
Basalt certifies as passed; lost or garbled content; SVG, typed body,
serializer and terminal disagreeing; output Mermaid 12.2.0 cannot read from a
serializer; a Trident correctness count below today's; a family slower than
before cutover.

**Not in this contract.** New syntax, new families, changes to what we read or
write, new placement algorithms (Phase B, separately authorised), math labels,
a WASM kernel.

## 4. Architecture

```mermaid
flowchart TD
  SRC[Admitted source] --> MODEL[Family model]
  MODEL --> IDS[Identity table]
  MODEL --> TEXT[Measured-text table]
  IDS --> SLAB[Geometry slab]
  TEXT --> SLAB
  SLAB --> PLACE[Place]
  PLACE --> ROUTE[Route passes]
  ROUTE --> INDEX[Spatial index]
  INDEX --> ROUTE
  ROUTE --> PAINT[Paint list]
  PAINT --> SVG[Single-pass SVG writer]
  PAINT --> SCENE[Scene adapter]
  SLAB --> CERT[Certification sweep]
  INDEX --> CERT
  PAINT --> CERT
  CERT --> RECEIPT[Receipt, built on demand]
  IDS --> TERM[Terminal cell slab]
  TEXT --> TERM
  TERM --> ASCII[ASCII and Unicode]
```

### 4.1 Shared structures

These names are proposals. Each gets a glossary row in the change that
introduces it in code.

| Structure | What it holds | Replaces |
| --- | --- | --- |
| **Identity table** | Authored ids interned to dense integers; parent and endpoint references as integers; source spans into the one admitted source buffer | Per-stage string maps, id re-derivation in drawing, certification and terminal |
| **Measured-text table** | Each distinct (text, face, weight, size, wrap width) measured once per request, with line breaks and run advances; built on the existing prepared-text contract | ≈92 measurement call sites with per-stage caches |
| **Geometry slab** | Boxes, route points, label seats, ports and marker footprints in typed arrays, with explicitly tagged integer layout-grid units (the existing 1/128 px grid), exact raw pixels, or terminal cells; an owner index per primitive and a revision counter | `PositionedGraph` and the 33 `Positioned*Diagram` object graphs, `FamilyPositionedView`, defensive clones at custody boundaries |
| **Spatial index** | A uniform grid over the slab, updated by revision, answering "what is in this band" for routing, label seating and both certifications | Per-pass obstacle collection (`collectLaneBlockers`, `obstacles`), separate paint-geometry inspection |
| **Paint list** | Ordered draw operations that reference slab primitives and resolved paint | Direct-drawing fragment trees; the `SceneDoc` on the default path |
| **Evidence table** | Geometric witnesses and certificates appended as decisions are made, keyed by primitive | Evidence re-derived from positioned objects and from the SVG string |

Integer grid units make equality exact where the existing pipeline uses that
grid. **Implementation correction, 21 December 2026:** the grid's owner is the
ELK boundary, not all family geometry. The real `official/pie:pie.md#0` example
already places its first legend at y=140.78 and its text at y=149.23, neither
on the grid. Preserve those exact values in a tagged raw-pixel slab; never
round a current drawing to satisfy the storage proposal. Float64 columns avoid
Int32 range loss; grid and cell columns still require safe integers. Unit tags
must prevent interpreting cells as pixels. The Phase A observable contract is
unchanged. A slab snapshot remains a flat copy of a few arrays. A pass that must be able
to roll back (the metric-budget contract in `src/layout/pass.ts`) records a
write log and undoes it, instead of cloning the graph.

The terminal adapter uses the same slab type in cell units, with the same
identity and text tables. Cell layout rules stay in `src/ascii/`.

### 4.2 Stages

1. **Admission** is unchanged in meaning, and is Basalt's only check on
   caller data (§4.5). The plan-building work that today
   costs 0.3–0.6 ms per render is reduced by keying prepared options and
   appearance on the admitted snapshot.
2. **Parse** keeps the existing parsers and typed bodies; the agent surface
   depends on them. Parse cost is measured separately in the baseline, and a
   parser is rewritten only if it exceeds its budget on real diagrams.
3. **Place.** Graph families call the ELK kernel directly from the slab: no
   ELK JSON tree, no stringified cache key, no structured clone. Alternates
   (`separate-hierarchy`, `without-corank`) share the kernel prefix they have
   in common. Other families write boxes straight into the slab from a small
   set of kits (§4.3).
4. **Route.** The 19 passes are ported, in order, onto slab and index
   accessors. A pass tied to an authored feature is skipped when the graph
   lacks it: parallel and duplicate edges, notes, bundles (`mergeEdges`),
   peer sizing, centring and fan-out (no node with two edges at one end),
   and rank distance. The other passes (route contracts, port lanes,
   arrivals, obstacle rerouting, label settling, layer alignment and
   clipping) act on any edge and run whenever the graph has one; a graph
   with no edges skips all nine edge stages. Measured over the real corpus,
   the skips save 0.65% of render time; the remaining route cost belongs to
   W5.4.
   Metric budgets are computed from counters the index maintains, not by
   re-measuring the whole graph after each pass.
5. **Paint.** Each family emits paint operations. Shapes, connectors, markers,
   clusters, titles, axes and legends come from shared primitives.
6. **Write.** One writer emits the SVG in a single pass. It formats each
   number once, namespaces ids and scopes styles as it writes, and only it
   writes bytes, so the security properties hold by construction and the
   string is not re-parsed. The existing string inspectors stay as a
   development-time differential oracle, the way elkjs is for the ELK port.
7. **Certify.** Layout and paint certification sweep the slab, the index and
   the paint list as written. Soundness does not depend on the producer's
   beliefs: the writer records the exact values it emitted and certification
   reads those.
8. **Receipt.** Built on demand from the evidence table, as today.
9. **Other outputs.** PNG rasterises the written SVG as today. Sketch looks,
   external Scene backends and the resolved-Scene API get a `SceneDoc` from an
   adapter over the paint list.

### 4.3 Family kits

| Kit | Families |
| --- | --- |
| Graph (ELK kernel + route passes) | flowchart, state, agentflow, usecase, class, er, requirement |
| Placed graph (own placement + orthogonal router) | architecture, swimlane, c4, block, eventmodeling, gitgraph |
| Lifeline | sequence, zenuml |
| Chart (scales, ticks, axes, legends) | xychart, gantt, pie, radar, quadrant, sankey, treemap, packet |
| Tree and list | mindmap, treeview, ishikawa, timeline, kanban, journey |
| Region and track | venn, wardley, cynefin, railroad |

### 4.4 What is removed at cutover

A family cuts over when it passes §6 on Basalt. Its old layout glue, positioned
types, positioned-view projection and direct-drawing producer are deleted in
the same change, and the family's row leaves "Open transitions" in `TODO.md`.
A cutover must not add net lines to `src/` outside `src/basalt/`.

### 4.5 Correctness by construction

Owner direction, 22 December 2026 (decision 8). Basalt checks input once,
where it enters, and trusts it from then on. A property holds because the
code that builds the data guarantees it, and the data's type records that. It
is not re-checked at each stage.

- **One way in.** Admission is the only place caller data is checked: source
  text, render options, family config, and typed bodies or models passed
  through the agent API. It reads each caller field once with ordinary
  property access, checks types and budgets, and builds new plain data that
  Basalt owns. A getter that throws, or returns a value of the wrong type,
  fails admission. Later changes to the caller's object cannot reach the
  copy. That one copy is the whole of Basalt's custody defence for input.
- **Trusted inside.** After admission, data is plain and mutable, passed by
  reference and owned by the stage holding it. There is no `Object.freeze`,
  no property-descriptor or prototype check, no Proxy, no `structuredClone`,
  no stability closure, journal, generation or ABA check, and no re-validation
  of a field the admitted type already guarantees. A pass that must undo its
  writes uses the slab write log (§4.1).
- **One way out.** The single SVG writer is the only code that writes bytes.
  It escapes every text and attribute value with one escape function and
  formats every number with one formatter that refuses non-finite values, so
  the output is safe by construction. Nothing re-scans or sanitises the
  finished string. Values handed to callers (receipts, typed bodies, scene
  documents) are built fresh for the call and belong to the caller. A cache
  keeps its own copy, made once on insert.
- **Certify once.** Layout and paint certification stay, because receipts
  report them (G3). They run once, on the finished slab and paint list, and
  do not re-verify the producer's inputs or intermediate stages.
- **One copy of the code.** The current pipeline is the oracle in tests only.
  `src/` holds no adapters that keep both paths alive, no frozen copies of
  old functions and no parallel checking version of a stage. A cutover
  deletes the old path (§4.4).
- **Tests sit at the two edges.** Hostile input (getters, Proxies, prototype
  changes, mutation after the call, oversized input) is tested once, at
  admission. Escaping and number formatting are tested once, at the writer.
  Tests of internal custody go with the code they tested.

The peers work this way:

- **Pele 1.13.0.** `parse(text, { limit, maxEdges })` returns a plain model
  and `render` accepts that model directly. One escape table is applied as
  the SVG string is written. Its 729 KB bundle contains no `Object.freeze`,
  `getOwnPropertyDescriptor`, `Proxy` or `structuredClone`.
- **Mermaid 13.0.0.** `core/src/svg/escape.ts` holds `esc` and `escAttr` for
  text and attributes, and `num`, which throws on a non-finite number, for
  its string SVG writer. Its shipped bundle contains no
  `getOwnPropertyDescriptor`, `Proxy` or `structuredClone`.

Agentic Mermaid at `6eddcdcbf` is the opposite:

- **`src/basalt/`** (12,379 non-test lines) has 795 `Object.freeze`, 34
  `getOwnPropertyDescriptor`, 21 `Reflect`, 6 `Proxy` and 6
  `structuredClone`.
- **The rest of `src/`** has 772 `Object.freeze`, up from 699 at `9dd3e47`.

## 5. Baseline with Trident

Trident ([adewale/trident](https://github.com/adewale/trident), `781662e` on
10 December) already measures Pele 1.13.0, Agentic Mermaid 0.5.6, Beautiful
Mermaid 1.1.3 and Zombie Mermaid 5.17.0 against its pinned Mermaid oracle
(12.3.0). It does not yet measure Mermaid 13 or current Agentic Mermaid main. This
repository pins an older Trident (`f080278e`, `eval/trident/config.json`); the
`baseline` lane advances that pin.
"BM" is lukilabs/beautiful-mermaid and "ZM" is dfadler/zombie-mermaid
(confirmed by the owner).

Published today ([RESULTS.md](https://github.com/adewale/trident/blob/main/RESULTS.md),
whole-corpus passes over 1,338 accepted documentation examples; times compare
only within one collection and are not equal-work):

| Project | DaveBench SVG completed | SVG median seconds | Drawing Correctness SVG / 127 | Terminal / 127 |
| --- | ---: | ---: | ---: | ---: |
| Mermaid 12.3.0 | 1,338 | 30.744 | 123 | n/a |
| Pele 1.13.0 | 1,306 | 0.648 | 125 | n/a |
| Agentic Mermaid 0.5.6 | 1,066 | 5.879 | 122 | 124 |
| Zombie Mermaid 5.17.0 | 906 | 1.960 | 116 | 115 |
| Beautiful Mermaid 1.1.3 | 511 | 1.343 | 92 | 83 |

A separate 29 November collection measured Agentic Mermaid HEAD `927b907` at
1,332 completions, 4.191 s for SVG, and 126/127 on both Drawing lanes.

### 5.1 Changes wanted in Trident (separate repository, separate change)

Read from Trident's source at `781662e`; none of this has been run.

1. **Mermaid 13 as a measured project beside the 12.3.0 oracle.** Today one
   catalog node, `mermaid-js/mermaid`, is both the oracle and Mermaid's row,
   and four places key on that id: `refreshBenchmarkVersions` holds it at the
   oracle pin, `npmArtifact` installs it from the oracle directory and
   refuses any other version, candidates are refused for it, and
   `canonicalBenchmarkTool` maps the npm package name `mermaid` to it, so a
   13.0.0 claim under that name fails `assertBenchmarkToolVersion`. Wanted:
   - a second catalog node for the 13.x release line, with its own id and
     display name, `benchmark.adapter: "mermaid"`, package `mermaid`, version
     `13.0.0`, a relation other than `root` (which marks the oracle in
     `support.ts`) and outputs `svg`, `terminal` (13 has `format: 'ascii'`)
     and `parse`;
   - that node prepared through the ordinary npm path, in its own cache
     directory, never from the oracle install;
   - its version claims keyed by its node id, so the oracle check still binds
     only `mermaid-js/mermaid`.

   The browser adapter needs no change: it loads `dist/mermaid.min.js`, which
   13.0.0 still ships, and calls `initialize` and `render`, whose signatures
   13 keeps. The ZenUML addon stays attached to the oracle only.
2. **Per-input times, and an equal-work comparison.** `DavebenchRun` keeps
   `totalMs` and the positions of failed inputs, not each input's duration.
   Whole-corpus totals therefore mix speed with how many examples a project
   completes. Wanted: each run retains per-input milliseconds in plan order,
   and the report adds, per diagram family, the median time over the inputs
   that every compared project completed in every run, with the count of
   inputs behind each cell. Whole-corpus ranking is unchanged.
3. **A Node SVG lane.** DaveBench times SVG through Chromium. Agentic
   Mermaid's main callers are a CLI, an MCP server and agents in Node, and
   Mermaid 13, Pele, Beautiful Mermaid and Zombie Mermaid all render without
   a DOM. Wanted: the same corpus, warm-up and admission through each
   project's public API in a persistent Node process, reported as its own
   boundary and never merged with the browser rows. Mermaid 12 is absent from
   this lane.
4. **An A/A row.** One artifact prepared twice and reported as two rows, so
   every ratio can be read against that collection's noise.

For Basalt, pin the collector revision in `eval/basalt/trident-config.json` and
invoke its CLI through `eval/basalt/trident.ts`. Share clean-checkout acquisition
with `eval/trident/prepare.ts`, keeping product-library registration separate.

**Integration correction, 21 December 2026:** advancing the existing
`eval/trident/config.json` from `f080278e` broke product benchmark commands and
the repository typecheck. Newer Trident deliberately deleted about 30 legacy
helper modules those commands still use; this is not an import rename. Keep
their existing pin until their own migration, and isolate Basalt's reviewed
collector. Recreating the removed campaign engines is outside this rendering
change. Both entry points must retain their CI policy and executable checks.

### 5.2 Procedure (one quiet machine, nothing else running)

```sh
# Agentic Mermaid candidate, from a clean checkout of the revision to measure
bun install --frozen-lockfile && bun run build
npm pack --ignore-scripts --pack-destination "$PACK"

# Trident, at the revision that carries §5.1
node commands.ts mermaid:install
bun commands.ts versions --out "$OUT/versions"
P="mermaid-js/mermaid,mermaid-js/mermaid@13,obsidianmd/pele,adewale/agentic-mermaid,lukilabs/beautiful-mermaid,dfadler/zombie-mermaid"
T="adewale/agentic-mermaid,mermaid-js/mermaid@13,lukilabs/beautiful-mermaid,dfadler/zombie-mermaid"
bun commands.ts prepare --catalog "$OUT/versions/catalog.json" --projects "$P" --out "$OUT/artifacts"
bun commands.ts prepare --catalog "$OUT/versions/catalog.json" --projects adewale/agentic-mermaid \
  --candidate-tarball "$PACK"/agentic-mermaid-*.tgz --candidate-source-revision "$SHA" --out "$OUT/head"
bun commands.ts davebench --catalog "$OUT/versions/catalog.json" \
  --prepared "$OUT/artifacts/community-browser-prepared.json" --projects "$P" --out "$OUT/davebench"
bun commands.ts davebench:terminal --catalog "$OUT/versions/catalog.json" \
  --prepared "$OUT/artifacts/community-prepared.json" --projects "$T" --out "$OUT/terminal"
bun commands.ts drawing:correctness --catalog "$OUT/versions/catalog.json" \
  --prepared "$OUT/artifacts/community-browser-prepared.json" \
  --terminal-prepared "$OUT/artifacts/community-prepared.json" --out "$OUT/drawing"
```

Run the candidate through the same three collectors, then `mermaid:fidelity`,
`drawing:structure` and `layout:observe` as the README describes. Flags above
follow Trident's README at `781662e`; check `--help` at the pinned revision.
The terminal selection includes only declared bindings; Mermaid 12 and Pele are
reported as not applicable there, rather than sent to a nonexistent API.

### 5.3 What the baseline records

| Question | Measure | Owner |
| --- | --- | --- |
| Does it render? | DaveBench completions, SVG / PNG / terminal | Trident |
| How fast, warm? | Median ms per family on the common-success subset, browser and Node; whole-corpus seconds | Trident (§5.1 items 2 and 3) |
| How fast, cold? | Fresh process or page to first consumed SVG; requested bytes, gzip | Trident, `bench:release:browser` |
| Is the drawing right? | Drawing Correctness labels and source obligations; `drawing:structure` | Trident |
| How does it look? | `layout:observe` crossings and overlaps; `quality:report`; `track` | Trident; this repository |
| Where does our time go? | Stage shares per family (`bench:pipeline`), allocations, heap | this repository |
| How fast is an edit? | Re-render after one typed mutation, per family | this repository (new measurement) |

Each collection carries the A/A row (§5.1 item 4) so a ratio is read against
the machine's noise. Results stay outside Git in this repository;
Trident's `results/` is where retained campaigns live. Benchmarks do not run in
CI.

## 6. Gates

A family cuts over only when all of these hold on the exact candidate
revision. A lane reports each as passed, failed or not run.

| Gate | Requirement |
| --- | --- |
| G1a invariants | Over the real diagrams of the family (docs corpus and user-issue fixtures) and one-step variants of each (an added edge, an added isolated node): no crash, content conserved (every source element drawn once), hard rubric metrics zero, and no certificate worse than its baseline unless listed. A render error fails the gate; it is not hashed as output (decision 25). Run by `bun eval/basalt/kit-oracle.ts --g1a`; `quality:check` gates Flowchart and State. |
| G1b differences | Every byte difference from the baseline is classified: numeric within 1e-6, which passes; geometric with invariants and `quality:impact` unchanged, which passes once the owner approves it by name; worse on a real diagram, which needs `layout-tradeoff-approved`. Phase A no longer requires exact reproduction: a difference is reported with its class and approved, not engineered away (decision 25, amending decision 6). Classified by `eval/basalt/g1b.ts`. |
| G2 meaning | Existing semantic tests pass with Basalt selected: identities, parents, endpoints, owned ink, serializer round-trip, terminal agreement. |
| G3 certification | Status is never more favourable than the current pipeline's on equal geometry, with one exception (decision 15): where a work or output budget runs out, the rule is that a check is never certified unless it completed. Seeded defects (overlap, detached endpoint, hidden marker, clipped label) are reported as failed. |
| G4 determinism | Byte-identical output across repeated runs and across Bun, Node and Chromium. Each pipeline gives identical bytes and receipts with itself: repeated renders, cold and warm caches; different call orders, including layout, `verify` and PNG before SVG; and after a caller writes to returned values (decision 25). |
| G5 peers | Trident completions, Drawing Correctness and Fidelity counts are not below the baseline candidate's. |
| G6 quality | `quality:impact --base <baseline>` and `bun run track` show no regression on real diagrams. |
| G7 speed | Measured through the public API on the family's real diagrams, both pipelines timed in one process with an A/A control in the same run (decision 13). For Flowchart and State, whose old path decision 71 deleted, the current pipeline is the pinned reference `5ba757a3d` (decision 78) loaded from its own checkout into the same process, so the ratio is head ÷ reference (decision 87). (a) New renders (caches off), in per-thread CPU time (decision 27): Basalt ÷ current pipeline below 1.00, with its 95% interval wholly below 1.00, and no real diagram slower than the run's A/A band in each of two runs, while no self-against-self ratio is beyond it in both (`cold.mjs paired cold corpus`, run twice, then `cold.mjs paired-both`). The tool times both paths twice per round in a seeded shuffled order (decision 16), with `clock_gettime(CLOCK_THREAD_CPUTIME_ID)` (this thread only, nanosecond steps), and sizes rounds to about 100 ms per arm, at least 5. Per diagram it takes the median over rounds of each round's ratio; the band is the 95th percentile of \|log(public ÷ public again)\| over diagrams, so one run alone puts about 2.5% of self-against-self ratios beyond it. Wall-time figures are reported under `wall` and are not the gate. At `875038e4b` two corpus runs read 1.026 (1.018–1.035) and 1.029 (1.022–1.036), A/A 0.998 and 1.000, band 1.095 and 1.091; 10 diagrams were slower in both runs and no self-against-self ratio was beyond the band in both, so G7(a) is not met. Each run took about 3 minutes. (b) Repeat renders of the same source (caches on): no slower than the current pipeline beyond the A/A band. The ratio to Mermaid 13 is reported with every cutover and is not a condition of it. Every G7 report also gives the cost both pipelines pay, which G7 cannot see: Basalt and the current pipeline against `9dd3e47` and Mermaid 13 through the public API, and the shares of request resolution, parse and layout-input preparation (owner, 23 December 2026). Decisions 34 and 43 amend (a): no diagram may be confirmed slower than 1.15 after re-timing, and for the eight families of decision 41 the 95% interval must include or lie below 1.00 (level is enough); Flowchart and State keep the interval wholly below 1.00. |
| G8 payload | Compressed startup and lazy payloads within the ceilings in `scripts/build/browser-lazy-budgets.json` (raised 20% by decision 16), measured on the actual request graph (`bun run check:browser-lazy`). The synchronous bundles (the ESM entries index, ascii and svg, each with the chunks it imports statically, and the browser IIFE), built from the published tsup configuration and gzipped at level 9, stay within 120% of their size at the pre-Basalt tree 9dd3e47 (`bun run check:browser-sync`; decision 16). |

**Programme target** (owner decision, 21 December 2026). The ideal is Agentic
Mermaid ÷ Mermaid 13 warm time ≤ 1.25 as a geometric mean across families, no
family above 2.0. It is not a gate. Smaller improvements that accumulate are
acceptable, so each cutover ships on its own once it passes G1–G8, and the
ratio is tracked from the baseline to show how far the total has moved. Cold
start and heap must be no worse than today.

During the build, Basalt is selected by an internal switch that is not a
render option, not a package export and not documented for users. It leaves no
public form behind.

## 7. Theoretical best against Mermaid 13

Four bounds, from loosest to most honest.

| Bound | Reasoning | Against Mermaid 13 |
| --- | --- | --- |
| Information floor | Read the source and write the bytes: microseconds. No renderer is near it; layout dominates. | not useful |
| Best demonstrated in TypeScript | Pele: same language, no DOM, no certification. Mermaid's own count is 1.8–3.75× fewer instructions; the session probe gives 1.4× on a 50-node flowchart, 2–2.6× on small graph and sequence diagrams, 4–12× on simple charts, geometric mean 3.0× over nine fixtures. | **≈3× faster** |
| Best demonstrated with compiled kernels | Ondine, a Rust port of Pele, runs Trident's SVG corpus in 0.287 s against Pele's 0.648 s (2.3×). Composed with the row above, and paid for in download size and start-up. | ≈6–7× faster |
| With Agentic Mermaid's obligations kept | Certification, receipts, ownership and the route passes that buy layout quality are extra work Pele does not do. If Basalt holds them to 1.3–2× over a Pele-class core, which is this design's aim and is not yet demonstrated: | **≈1.5–2.3× faster** |

So the theoretical best a new pipeline could give us over Mermaid 13 is about
3× per warm render, and about 1.5–2.3× once it does everything Agentic Mermaid
promises. The plan's ideal is parity, not either of those, because the
distance from today is already 3.5–11× on small diagrams.

Three places where the gain could exceed the warm-render ratio, none measured
yet:

- **Edits.** An agent's loop is mutate, verify, render. With a revisioned slab
  and index, an edit that changes one label can re-measure, re-seat and
  re-certify locally. Mermaid 13 has no typed edit path to compare with.
- **Several outputs from one layout.** `verify`, SVG, PNG and a receipt today
  repeat work that Basalt does once.
- **Large graphs.** Pele and Mermaid 13 share one engine and differ by only
  1.4× at 50 nodes; quality is where they are criticised. This is the regime
  where a certified layout has the most to offer and the least to gain in
  speed.

One limit: in a browser, about half of a warm Pele render is the cost of
inserting the SVG into the page
([third-party measurement](https://dev.to/argbetech/pele-vs-mermaid-benchmark-347x-warm-14x-to-20x-on-first-render-20dj)).
Once rendering is that cheap, what the user sees is bounded by the browser and
by SVG size. Agentic Mermaid's SVG for the 7-node flowchart is 9.8 kB against
Mermaid 13's 6.3 kB and Pele's 4.6 kB, so output size is part of the work.

## 8. Building it with sub-agents

### 8.1 Roles

- **Orchestrator** (one session). Owns `basalt-backend`, the lane roster, the
  shared contracts in `src/basalt/core/`, integration and the watchdog. Writes
  no lane code.
- **Lane agents** (writers). One lane, one branch, one set of files nobody
  else may edit.
- **Referee** (read-only). Runs the gates on each pushed lane head and reports
  pass, fail or not run with the command output.
- **Reviewer** (read-only). Assigned a hypothesis and an interacting boundary
  per lane, as `CLAUDE.md` requires. May report no finding.
- **Bench** (read-only on this repository). Runs measurements on the quiet
  machine. Lane agents do not publish timings from shared containers.

### 8.2 Lanes and waves

```mermaid
flowchart TD
  W0[Wave 0: baseline, oracle, contracts] --> W1[Wave 1: slab, text, writer]
  W1 --> W2[Wave 2: place, route, certify]
  W2 --> W3[Wave 3: first graph families, sequence]
  W3 --> W4[Wave 4: other graph families]
  W3 --> W5[Wave 5: chart, tree, region families]
  W4 --> W6[Wave 6: terminal, Scene adapter, PNG]
  W5 --> W6
  W6 --> W7[Wave 7: cutover and qualification]
```

| Wave | Lane | Owns | Definition of done |
| --- | --- | --- | --- |
| 0 | `baseline` | Trident changes (§5.1), the campaign | Six-project table with A/A bands, published in Trident |
| 0 | `oracle` | `eval/basalt/` differential harness | Dumps current geometry after each pass and at the end, per real diagram; compares with a slab; stage and edit benches |
| 0 | `contracts` | `src/basalt/core/` interfaces only | Reviewed slab, table, index, paint-list and evidence interfaces; no behaviour |
| 1 | `slab` | `src/basalt/core/slab`, `index`, `ids` | Property-tested store, write log and rollback, index queries equal to brute force |
| 1 | `text` | Text measurement shared with the current pipeline; no Basalt text table (`MeasuredTextTable` was deleted in `d8ca00546`: Class, its only user, prepares text on its model) | Widths and breaks equal to today's measurement on the corpus |
| 1 | `writer` | `src/basalt/svg` | Byte-identical SVG from recorded paint lists; security inspectors agree on the corpus |
| 2 | `place` | `src/basalt/graph/place` | G1 after ELK for all nine ELK families; elkjs differential unchanged |
| 2 | `route` | `src/basalt/graph/route` | G1 after each of the 19 passes; two agents may split pre-freeze and post-freeze passes |
| 2 | `certify` | `src/basalt/certify` | G3 on the corpus and on seeded defects |
| 3–5 | one lane per kit (§4.3) | `src/basalt/families/<family>` | G1–G8 per family |
| 6 | `terminal` | `src/basalt/terminal` | Terminal output and terminal certification unchanged on the corpus |
| 6 | `scene` | `src/basalt/scene-adapter` | Sketch looks, external backends and resolved Scene unchanged |
| 7 | `cutover` | deletions, docs, `TODO.md` | Old path gone per family; §6 programme target measured |

Lanes in one wave touch disjoint directories. Anything shared lives in
`src/basalt/core/` and changes only through the orchestrator: a lane that
needs a core change pushes a proposal commit and stops on that item.

**Concurrency.** `CLAUDE.md` limits parallel agents to two or three on
disjoint files. Waves 0–2 and 6–7 keep that limit, with three writers each.
For waves 3–5 the owner raised it on 21 December 2026, for this work only:
family ports are independent, each in its own directory, worktree and branch,
so those waves run one writer per kit, at most six at a time. The general
rule in `CLAUDE.md` is unchanged.

### 8.3 Commit and push protocol (every lane, no exceptions)

1. Work in a dedicated worktree on `basalt/<lane>`, created from
   `basalt-backend`. Never commit on another lane's branch or on `main`.
2. **Hourly.** At the start of each unit of work run `date -u +%s` and compare
   it with `git log -1 --format=%ct origin/basalt/<lane>`. When 50 minutes
   have passed, commit whatever compiles and push, before continuing. If it
   does not compile, commit it anyway with the prefix below; a pushed broken
   checkpoint is better than an unpushed hour.
3. **At every checkpoint.** A checkpoint is a gate newly passed, a pass or
   family newly matching the oracle, or a decision the next agent needs. Commit
   and push at once.
4. Commit subjects: `wip(basalt/<lane>): …` for hourly saves,
   `checkpoint(basalt/<lane>): <gate> <scope>` for checkpoints. The body states
   what was run and the result, including failures.
5. Push with `git push -u origin basalt/<lane>`, retrying network errors up to
   four times with backoff. Never force-push. If the push is rejected, fetch
   and merge, then push again.
6. After each push, append one line to `STATUS.md` at the lane root: time,
   commit, gates passed, gates failed, next step. A replacement agent resumes
   from that file alone.
7. Lane branches carry work in progress. The orchestrator lands coherent
   changes on `basalt-backend`, one rule per commit, after the referee's
   report. No pull request is opened unless the owner asks.

The orchestrator's watchdog reads `git log -1 --format=%ct` for every lane
branch on the hour. A lane more than 75 minutes stale is messaged; one more
than 120 minutes stale is treated as dead and restarted from its `STATUS.md`.
Of the workflows, only `action-pinning.yml` runs on a push to a lane branch;
the main CI runs on `main` and on pull requests, so hourly pushes do not
consume it.

### 8.4 The brief each lane agent receives

Every brief states: the contract in §3; the lane's files and the files it must
not touch; the oracle command and what output counts as done; the gates it
owns; §8.3 verbatim; the `CLAUDE.md` rules that bite (a finding earns code only
from real input, tests protect behaviour and not other tests, no fallback,
retry or special case that helps only generated inputs); and what to do when
blocked, which is to push, write the blocker in `STATUS.md` and stop.

### 8.5 Why this division works for agents

Every lane has an executable oracle that needs no judgement: the current
pipeline's geometry, widths and bytes. An agent can tell on its own whether it
is finished, and the referee can tell whether it is right. Judgement about
aesthetics is not asked of a lane agent in Phase A.

## 9. Phases

| Phase | Content | Exit |
| --- | --- | --- |
| B0 | Baseline (§5), oracle harness, core interfaces | Baseline table published; harness reproduces today's geometry from today's pipeline |
| A1 | Core, graph kit, flowchart and state end to end | Flowchart and state pass G1–G8 and cut over |
| A2 | Remaining families by kit | All 33 families cut over |
| A3 | Terminal, Scene adapter, deletion, release qualification | Programme target measured on Trident; old path removed; `TODO.md` transition entries gone |
| B | Geometry-changing work (cheaper placement for small graphs, incremental layout on edit) | Not authorised by this plan. Each item needs real-diagram evidence under `docs/contributing/diagram-quality.md` |

After A1, report flowchart's and state's ratios to Mermaid 13 and to the
current pipeline before staffing A2. Continue while each cutover is faster
than what it replaces. Stop and report if a correctness gate cannot be met, or
if a family's Basalt path is not faster than its current one.

### A1 report (26 December 2026, decision 72)

Measured on `basalt-backend` `7304104ab` (code as at `ff1e59cad`), before the
direct-render port. Ratios are new ÷ other; below 1.00 is faster.

**Flowchart and State against the pre-Basalt pipeline (`9dd3e47`).** First
render (finished-output reuse off, ELK cache off, a never-seen source each
time), thread CPU, both commits twice in one process, 8 balanced orders, A/A
0.999 and 1.002:

| | Diagrams | Geomean [95%] | Range | Sum ratio |
| --- | --- | --- | --- | --- |
| Flowchart | 180 | 0.597 [0.585, 0.610] | 0.458–0.806 | 0.678 |
| State | 37 | 0.640 [0.620, 0.662] | 0.517–0.799 | 0.672 |
| Both | 217 | 0.604 [0.593, 0.616] | | 0.677 |

No diagram is slower, and the SVG is byte-identical on 217 of 217.

**Against Mermaid 13 and Pele (G5, Trident `dbf2015f0`, frozen baseline
catalog).** Trident's own medians include our output cache answering
repeated inputs (1,342 inputs are 662 sources), so the first-occurrence
split is the comparison. Median ms per first render, ours / Mermaid 13 /
Pele:

| Lane | Flowchart (144) | State (26) | All 32 families, geomean ÷ M13 (baseline) |
| --- | --- | --- | --- |
| Node SVG | 2.54 / 0.65 / 0.22 (3.9×) | 7.53 / 1.25 / 0.45 (6.0×) | 2.92 (4.06) |
| Chromium SVG | 2.05 / 0.60 / 0.30 (3.4×) | 5.80 / 1.25 / 0.60 (4.6×) | 2.38 (3.96) |
| PNG | 6.05 / 6.05 / 3.95 (1.0×) | 13.8 / 9.45 / 6.15 (1.5×) | 1.00 (1.25) |

Against Pele the Node SVG geomean is 11.4× (baseline 19.4×).

**Gates (Flowchart and State).**

| Gate | State | Evidence |
| --- | --- | --- |
| G1a, G1b | pass | digest `941988ad53012461` over 1,312 renders in three modes; G1b 0 of 818; 0 of 656 real diagrams changed in 16 looks (25 Dec, `0676869ea` and `ff1e59cad`) |
| G2 | pass | units 21,239/0 in default, current and Basalt modes (25 Dec, `ff1e59cad`) |
| G3 | pass | receipts and certificates equal across pipelines over 656 diagrams in 16 looks; 21,438 hostile values per pipeline, 0 differ (25 Dec) |
| G4 | pass | 15,744 receipts identical in either order and after changed option objects; parity over 1,856 diagrams (25 Dec) |
| G5 | pass | every Trident count equal to the baseline candidate's; Fidelity on the re-score of decision 37 (25 Dec, `7304104ab`) |
| G6 | `quality:impact` passes; `track` not comparable | 0 of 656 changed in 16 looks; the tracker's baseline dates from 2 November (R14-4) |
| G7(a) | pass | 0.645 [0.636, 0.655], A/A 1.000, 0 beyond the band (25 Dec, `ff1e59cad`, perf watch) |
| G7(b) | pass when last run | 1.004 (24 Dec); repeat renders with receipt 0.528 after the memo (25 Dec) |
| G8 | pass | within every ceiling; Flowchart +90.9 KB and State +94.9 KB gzip over `9dd3e47` (25 Dec) |

**Where the remaining time goes.** Share of first-render thread time
(Bun's sampling profiler, about 107,000 samples per column; "total" weights
diagrams by their time, "typical" weights each diagram equally):

| Stage | Flowchart total | typical | State total | typical |
| --- | --- | --- | --- | --- |
| Route passes, all | 46.9 | 28.3 | 49.7 | 39.3 |
| of which route contracts | 10.5 | 5.8 | 13.3 | 11.3 |
| ELK placement | 19.6 | 14.0 | 18.4 | 19.3 |
| SVG writer | 7.7 | 13.4 | 8.7 | 11.1 |
| Placement set-up | 5.1 | 8.2 | 4.5 | 6.2 |
| Layout check and certification | 5.1 | 7.3 | 5.3 | 6.3 |
| Text preparation and measurement | 4.6 | 6.3 | 4.3 | 5.1 |
| Parse | 4.2 | 9.0 | 2.1 | 2.9 |
| Source reading and normalization | 2.5 | 4.6 | 2.5 | 3.5 |
| Request and receipt admission | 2.2 | 5.2 | 2.0 | 3.3 |
| Final document scan | 1.9 | 3.0 | 2.1 | 2.7 |

Routing and ELK are two thirds of a large diagram's time. On a typical
(small) diagram the stages every family pays (source, parse, admission,
text, writer, certification, scan) are more than half. That is also what the
23 held families show: on first render they are 1.5–5× Mermaid 13 in Node SVG
(Sequence 3.4×, Pie 3.3×, Mindmap 3.0×, Timeline 3.0×, GitGraph 4.9×, Gantt
1.5×; Venn alone faster, 0.87×) with layouts far simpler than a graph's.
Mermaid 13's remaining lead on graphs is routing (§10, decision 38); on the
held families it is per-render overhead outside layout.

## 10. Risks and owner decisions

**Risks**

- *Exact geometry may be unreachable for some pass.* Iteration order and tie
  breaks can differ on new structures. The pass-level oracle localises a
  difference to one pass; a difference that survives review is a recorded
  exception, not a silent change.
- *Sharing structures weakens certification's independence.* Certification
  reads the values the writer emitted, and the current string-based
  certifiers remain a differential oracle in tests until the last cutover.
- *Parity with identical geometry may be out of reach on large graphs.* The
  19 passes do more work than Pele's router. The A1 report measures this on
  flowchart first; falling short of parity does not stop the work while each
  cutover still improves on the current pipeline.
- *Two pipelines for too long.* Cutover deletes the old path per family, and
  `TODO.md` lists each family still on it.
- *Shared-container timings mislead.* Only the bench role publishes numbers.

**Owner decisions, 21 December 2026**

1. No tracking issue for this work, on this one occasion. PERF-2 in `TODO.md`
   is its record.
2. The parallel-agent limit is raised for waves 3–5 (§8.2).
3. Parity with Mermaid 13 is the ideal; accumulated smaller improvements are
   acceptable (§6).
4. The Trident changes are described in §5.1 for the owner to consider; none
   is made yet.
5. "BM" and "ZM" are read correctly (§5).
6. Phase A must reproduce today's geometry exactly (G1; amended by decision
   25: differences are classified, not forbidden). Geometry-changing
   work stays in Phase B, which this plan does not authorise.

**Owner decision, 22 December 2026: profile the cold path now**

7. The integrator starts profiling the Basalt cold path now, before more
   checking code lands on it. G7 is at risk and is not to wait for the A1
   report.

   Evidence. Two-hourly checks on one 4-vCPU container under Bun, with the
   ELK and position caches off. They compare
   `writeCertifiedColdRouteGraphSvg(source, {}, {})` against
   `renderMermaidSVG` at `9dd3e47` across the 216 real Flow/State diagrams.
   Output was byte-identical on all 216. The geometric-mean time ratio grew
   from 3.81 (03:15 UTC) to 3.83, 4.07 and 4.73 (08:15 UTC). The worst
   diagrams were 20–41× slower: `mermaid-3856`, `xmiksay-mermaid-397`,
   `pele-100`, `mermaid-4813` and `frankenmermaid-14`. The generated
   `flowchart-50` takes about 8 s against about 0.18 s. The public render on
   this branch was also 5–18% slower than at `9dd3e47` in every check, with
   unchanged output.

   First profile (`flowchart-50`, Basalt path, `2269af4cf`). About 55% of
   self time is descriptor-based field resolution:
   - `Object.getOwnPropertyDescriptor` takes 27%.
   - `resolveDataField` takes 18% and its callers in
     `src/basalt/graph/route/model.ts` another 7%.
   - Proxy get traps take about 7%.

   The routing and layout kernels themselves take under 5%. The likely cause
   is that the stability closures returned by `retainDataFields` re-resolve
   every retained field, up the prototype chain, on each slab read.

   Correction, 22 December. The 55% above was too broad, and so was the
   stability-closure explanation. Most of the anonymous `model.ts` time is
   the callback that projects stored points into coordinates. The
   integrator's corrected figures are in decision 8.

   Asked of the integrator:
   - Profile the Basalt path on `flowchart-50` and the five worst diagrams.
   - Record the shares by stage and by check in `basalt-progress.md`.
   - Make custody checks cost per input, not per read, for example by checking
     once at admission and on revision change.
   - Find the source of the public-path slowdown.
   - Any speed change keeps G1, so public SVG stays 656/656 exact.
   - Publishable timings still need a quiet machine. Commands:
     `eval/basalt/probe/cold.mjs`, and `profile.mjs run <fixture> <n> basalt`
     (`eval/basalt/probe/README.md`).

   To see whether a change helps, run `bun eval/basalt/probe/cold.mjs check
   quick` before and after it. It takes about 80 s and reports the time ratio,
   identical outputs, peak RSS and heap after GC for both paths. Its noise is
   about 10%: on unchanged source it read between 3.57 and 4.73. A smaller
   change needs repeated runs before it counts. Every two
   hours the owner's monitoring session publishes the reference series to the
   results-only branch `basalt-perf-watch`. Its `README.md` and `latest.json`
   cover:
   - the same quick check at the current head;
   - the full corpus with an A/A noise band;
   - Mermaid 13 and Pele ratios;
   - memory for each path.

**Owner decision, 22 December 2026: correctness by construction**

8. Basalt is built for correctness by construction (§4.5). Remove the defence
   in depth, defensive copying and duplication inside the pipeline. Check
   input once at admission, trust it afterwards, and make output safe in the
   one writer. Pele and Mermaid 13 are the examples to follow.

   Why. The integrator's corrected profile of 22 December (`e9998c5e2`,
   six inputs) measures the defensive machinery directly. Descriptor
   lookups, the field resolver and Proxy traps over the slab together take
   16–53% of the Basalt path's CPU time. On five of the six inputs they take
   39–53%. On `pele-100` they take 16%: there, converting stored points into
   coordinates dominates at 52%. ELK layout is 1–4% of wall time. The
   branch adds 25,159 and removes 6,890 lines of non-test `src/` since
   `9dd3e47`, and no old path has been deleted yet.

   This replaces decision 7's ask to make custody checks cheaper, and the
   progress log's "no guard is waived". Guards inside the pipeline are
   removed, not compiled or amortised. A guard that protects the caller's
   data or a reachable security property moves to admission or the writer,
   with its test.

   Asked of the integrator:
   - Redirect the custody-cost work from making checks cheaper to deleting
     them.
   - Make admission the one plain copy of caller data, including typed bodies
     and models.
   - Remove `Object.freeze`, descriptor and prototype checks, `Reflect`,
     Proxies, `structuredClone`, stability closures, journals, generation and
     ABA checks from `src/basalt/`, except in admission and the writer.
     Remove the same layers the branch added to shared code since
     `9dd3e47`, and check whether they explain the public-path slowdown.
     Report the counts in `basalt-progress.md` at each checkpoint, as a
     report, not a test.
   - Remove adapters and frozen copies that keep both paths alive in `src/`.
     The old path stays as the oracle in tests.
   - In `basalt-progress.md`, list each removed guard with where its property
     now holds: admission, the writer, a type, or nowhere because no input
     admission accepts can break it.
   - Keep G1 (public SVG 656/656 exact), G3 and G4. Measure each step with
     `cold.mjs check quick`. A large net deletion in `src/basalt/` is
     expected.

   Unchanged:
   - admission budgets;
   - writer escaping;
   - layout and paint certification of the finished drawing;
   - receipts and every other public contract.

   Removing certification as a feature, and Phase B, are not authorised.

**Owner decision, 22 December 2026: the quality bar**

9. Basalt is to be work that an engineer who builds renderers, compilers or
   layout engines for a living would be impressed by. Exact output and
   passing gates are necessary, not sufficient. Measured against that
   reader:
   - **The design is visible.** Someone new to the code can follow a diagram
     from admission through slab, routing, paint and writer to certification
     in an afternoon, from the code itself. Each module has one job, its name
     says what that job is, and data flows one way.
   - **Types carry the invariants.** Admitted data, layout-grid units, pixels
     and cells are distinct types. Code relies on them instead of checking
     at run time (§4.5).
   - **The code is small for what it does.** It has no defensive layers, no
     speculative options or flags, no wrapper that only forwards and no
     second version of a function. A cutover deletes more than it adds.
     Comments say why, not what.
   - **The hot loops are plain.** Typed arrays, integer ids and loops that
     do not allocate, of the kind found in Pele, Mermaid 13's core and
     elkjs. Profiles are dominated by real work: layout, routing, text
     measurement and writing bytes.
   - **The numbers are honest.** Every speed claim gives the command, the
     revision, the machine, the noise band and the before and after. No
     claim is made without them.
   - **The record reads well.** Each `basalt-progress.md` entry says what
     changed, why, what it measured and where the evidence is, in plain
     sentences short enough to read in a minute. Long qualification detail
     belongs in the evidence files, not the log. A "Resume here" a stranger
     can act on.
   - **An outside review before each cutover.** A fresh reviewer, given the
     family's Basalt code and none of the lane's conclusions, reads it as
     that professional would. They report what they would object to:
     unclear structure, needless code, defensive checks, misleading names
     and unproven claims. Each finding is fixed or answered in the progress
     log before the family cuts over.

   Where this bar and the pace of feature work conflict, the bar wins.

**Owner decision, 22 December 2026: adversarial review**

10. Every three hours, when new work exists, the owner's monitoring session
    runs an adversarial review: the outside review of decision 9, before
    cutovers as well as at them.
    - Two independent reviewers take part. One tries to break correctness
      and safety. The other judges design, size and speed against decisions
      8 and 9.
    - Each then tries to disprove the other's findings, and the survivors
      are checked against the code.
    - At most five findings per round, ranked. "No findings" is a valid
      outcome.
    - Findings go to `docs/project/basalt-review.md`. The integrator answers
      each one there as fixed, rejected or deferred, with the reason or
      commit.
    - Findings are recommendations, not decisions. Anything that changes
      direction comes to the owner first.

**Owner decision, 22 December 2026: budget charges replace redundant walks**

11. Review finding R1-1 (`docs/project/basalt-review.md`) is settled by
    option (c).
    - The C4 fixed-label rescue keeps today's bytes. It no longer walks the
      metadata with `labelPaintInputsStable` merely to spend budget. The
      restored calls are at `src/layout/graph-paint-support.ts:266-288`
      (`stable(pay)` at the rescue entry and in `measureClearance`).
    - Replace that walk with one explicit, named charge of the same units:
      one per value visited and one per own key, as the walk counts them.
      Compute it once when the fixed-label geometry is built, with no
      descriptor, prototype or function checks. Charge it at the same two
      points, with the same exhaustion behaviour.
    - First confirm that `pay(n)` exhausts exactly like `n` calls of
      `pay(1)`. If it does not, charge in a loop of unit payments.
    - List the charge under "Open transitions" in `TODO.md` as a Phase A
      compatibility charge. Delete it at the C4 cutover. That deletion
      changes geometry, so it comes to the owner as a reviewed G1
      difference.
    - G1 stays 656/656, including `fixture/xmiksay-mermaid-396-c4.mmd` in
      default and tufte modes.
    - The same rule applies generally in Phase A. When deleting a check
      would change output only because the check spent budget, keep the
      spending as an explicit charge and delete the check.

12. Stage A1 is the next milestone and has priority: flowchart and state
    pass G1–G8 and cut over (owner decision, 22 December 2026). Work that
    does not clear an A1 blocker waits, except what keeps CI green. The
    blockers at `efcf69a79`, measured in the owner's monitoring session:
    - **Public staging.** Basalt is not yet behind the public API. The
      active lane (one-pass byte capture, sharing the finished-drawing
      cache) is the first blocker.
    - **G8, a regression on this branch.** `bun run check:browser-lazy`
      passes at `main` (`78dc57487`) and at `9dd3e47`, and fails 66
      ceilings at the head. Every one of the 33 families grew by about
      7.1 KB gzip. The shared core chunk grew 22 KB raw, from changes to
      old-path modules such as `positioned-values.ts`, `scene/inspection.ts`,
      `scene/node-path-literals.ts` and `experimental/positioned-custody.ts`.
      The graph families grew about 35 KB gzip (8.5%) and gained two
      requests, mostly from `src/shared/curated-icon-programs.ts` (new, 22 KB
      raw), `src/renderer.ts` (+11 KB raw) and the routing passes. Basalt
      itself adds about 1 KB. Flowchart and state are inside their own
      ceilings, but the branch cannot merge while the gate fails. Bring the
      shipped bundle back under the existing ceilings by moving
      Basalt-only code out of the shipped graph or deleting it. Do not raise
      a budget.
      - Icon table, ready on `basalt/icon-literals` (`1c2285d7d`).
        - **What it does:** it restores the literal tables. It derives each
          icon's commands once, on first use, with the path lexer that
          already ships (`pathBounds` gains an optional reader). It deletes
          the generated table and its offline generator.
        - **Measured** against the lazy build at `2badfbdfe`: it saves
          2.75–2.87 KB gzip in each of the ten icon-drawing families,
          including flowchart and state, and costs about 40 B in each of
          the others. The derived programs equal the generated ones for
          all 30 paths.
        - **The alternative.** `basalt/icon-payload` (`de628c6eb`) keeps
          the generated table and imports it only from Basalt. That also
          clears today's bundle, but the table ships again when flowchart
          and state cut over, because Basalt's writer then ships, and the
          source keeps two copies of the icon data.
        - The two conflict; take one.
    - **G7** (two parts since decision 13). `cold.mjs paired cold corpus`
      puts Basalt at 1.04× the public render (95% interval 1.02–1.06),
      against an A/A control of 1.01.
      43 of 216 diagrams are slower than the A/A band of 1.15. The worst
      is `mermaid-v13-674-flowchart-markers` at 2.3×, then `pele-100`,
      `mermaid-5060` and `stateDiagram.md#14` at about 1.6–1.7×. The
      `paired` mode replaces separate-process comparisons for speed
      decisions: those read Basalt 6% faster on the same source.
      - These figures, too, timed the direct entry point, which skips paint
        certification. Since `07e60bfdc` the tool times the staged public
        API in both arms. At `ce99443fe` (staging, shape identity and
        unfrozen columns joined), Basalt is 1.182× the public render on new
        renders (95% interval 1.167–1.198), against an A/A control of 1.014.
        73 of 216 diagrams are beyond the A/A band of 1.20, none is faster
        beyond it, and diagrams of 20 ms or more are 1.32×.
      - Node shape identity, ready on `basalt/shape-identity` (`ffcb7aca5`).
        - **What it does:** `routeNodeShape` returns the same object for a
          row while its nine values are unchanged. Before, every read made
          a new one, so `shapeRoutingProfile`'s identity cache always
          missed and rebuilt `outlineKey` and two revision walks. That cost
          was 13.2% and 6.5% of samples on
          `mermaid-v13-674-flowchart-markers`.
        - **Measured** back to back against `2badfbdfe`: Basalt / public
          went from 1.048 (1.029–1.069) to 1.009 (0.993–1.025), and the
          diagrams beyond the A/A band from 34 to 15. All 216 outputs are
          byte-identical.
        - **Correction.** Those figures timed the direct entry point
          `writeCertifiedColdRouteGraphSvg`, which skips the paint
          certification every public render pays: about 10% of a render.
          They show the fix's gain, not where G7 stands. The like-for-like
          figure is below.
        - The change is one function in `data.ts`.
    - **Memory.** Peak RSS is 382 MB for Basalt and 377 MB for the branch's
      public render, against 349 MB at `9dd3e47` (+8–9%). Heap after GC is
      69 MB against 62 MB. The programme target requires cold start and
      heap no worse than today.
      - Unfrozen cache columns, ready on `basalt/unfrozen-columns`
        (`e4a1c912b`; review finding R3-1).
        - **What it does:** it removes the ten `Object.freeze` calls on the
          position cache's final-program columns. In JavaScriptCore those
          take about four times the memory of plain arrays.
        - **Measured:** retained heap over the 98 graph fixtures falls by
          12.6–12.9 MB. All 656 diagrams, cold and warm, give the same
          output digest.
        - The change is one line in `src/layout/positioned-values.ts`. No
          active lane edits that line.
    - **G5 and G6.** These have not been run. They need Trident against the
      baseline candidate, and `quality:impact` and `bun run track`.
    - **G3 is not a blocker.** Receipts kept conservative are allowed; none
      may be more favourable.
    - Report progress against this list in the progress log's
      "Resume here", one line per blocker.

    - **The owner's session integrates, from 22 December 23:20 UTC (owner
      decision).**
      - **The stop.** The integrator stopped at 22:27 under §9, because
        new renders are 1.188× (1.158–1.219).
      - **What continues.** The owner chose to continue A1 with the owner's
        session as integrator. Its agents deliver `basalt/<name>` branches,
        and the owner's session verifies each one and integrates it onto
        `basalt-backend`.
      - **Priority.** G7 new renders first, then G8 and memory.
      - **Lane work held back.** Unmerged lane commits (`emitted-text-leaf`,
        `palette-context`) stay on their lanes until the owner's session
        reviews them.
      - **Items taken by the owner's session:**
      - `speed-regression`: bisect and fix the slowdown between `5dd81a84c`
        and `78441ff2b`. Paired cold corpus went from 1.139 (1.126–1.153)
        to 1.181 (1.166–1.196).
      - `route-speed`: the remaining G7 gap in `src/basalt/graph/route/**`
        and `src/basalt/core/**`.
      - `duplicate-work`: which work the staged path repeats from the
        public layout. A design proposal for making new renders faster
        than the public path.
      - `g8-shared-core`: the shared core growth that every family
        carries.
      - `cutover-preview`: a measurement-only build with flowchart and
        state on Basalt and the old path unreachable. It records the
        payload, heap and speed that cutover would deliver, and lists the
        code to delete.
      - `retained-heap`: the extra 6.4 MB of heap after GC with caches
        off.
      - `freeze-residue`: defensive freezing, weak references and witness
        objects left in the shared render path.
      - `cache-receipts`: the eleven warm cache hits that became misses,
        and the conservative receipts per runtime.
      - `g5-g6`: G5 (Trident) and G6 (`quality:impact`, `track`) with
        Basalt selected for flowchart and state.

13. G7 has two parts (owner decision, 22 December 2026). It replaces "a
    lower warm median".
    - **Why.** A repeat render of a source returns from the finished-drawing
      cache in about 0.1 ms. Once Basalt is staged behind that cache, repeat
      renders cost the same on both pipelines and run almost none of either.
      A warm median then cannot show one pipeline faster than the other.
      Read strictly, G7 could never pass. Read loosely, it would pass or
      fail by noise, and it could pass while Basalt is slower at the work it
      replaces.
    - **(a) New renders** (cache misses: an edited diagram, a first view)
      are where the pipeline does its work. Basalt must be faster there:
      its ratio to the current pipeline is below 1.00 with the whole 95%
      interval below 1.00, and no real diagram is slower than the run's A/A
      band.
    - **(b) Repeat renders** must be no slower beyond the A/A band. This
      catches Basalt staged without the finished-drawing cache in front.
      Without that cache, its cached tier measured about 10× slower than
      the public cache hit.
    - **Measurement.** Use `eval/basalt/probe/cold.mjs paired`: both
      pipelines in one process, interleaved per diagram, with a second run
      of the current pipeline as the A/A control. Once public staging lands,
      both parts are measured through the public API. The owner's monitoring
      session extends the tool to do that, and publishes part (a) every two
      hours on `basalt-perf-watch`.
    - **Where it stands.** Through the staged public API at `ce99443fe`,
      Basalt is 1.182× (1.167–1.198) on new renders, so G7 is not met.
      Earlier figures (1.04×, and 1.009× with `basalt/shape-identity`)
      timed the direct entry point, which skips paint certification, and
      understated the gap.

14. Basalt becomes a true replacement (owner decision, 22 December 2026,
    after the cutover preview). It supersedes decision 12's scope.
    - **Evidence.** The measurement-only cutover preview
      (`basalt/cutover-preview`, `c80f6696b`) switched flowchart and state
      to Basalt by default, and output stayed identical on all 656 real
      diagrams. But the cutover makes only 22 lines of old code deletable:
      - Basalt's 11,310 lines call 51,491 lines in 306 older modules. Those
        include all of `renderer.ts`, the route passes, `route-finishing.ts`
        and `scene/paint-certification.ts`, and other families use almost
        all of them.
      - Flowchart's download grows by 103 KB gzip, and heap after GC rises
        from 66.7 to 71.1 MB.
      - New renders are 1.05–1.17× slower.
      - PNG, the sketch looks, `layoutSafety: 'strict'`, `verify`, layout
        JSON and the Scene API still need the old path.

      Basalt as built is a layer over the old pipeline, so decision 9
      cannot be met at A1.
    - **Target.** Basalt owns every stage after admission for the graph
      families: placement around the ELK kernel, routing, the SVG writer,
      paint certification, and a Scene adapter for PNG, the sketch looks,
      strict mode, `verify` and layout JSON. It calls shared algorithm
      kernels (parser, ELK layered kernel, text measurement) on its own
      data, not the old pipeline's stages and object shapes.
    - **The graph kit is the first cutover unit.** The first cutover takes
      the graph-layout families together: flowchart, state, agentflow,
      usecase, swimlane, c4, block, er, class and architecture. Only then
      do the old pipeline's modules lose their last users, and decision 9
      is measured at that cutover.
    - **Kept.** Decision 6 (geometry identical, G1 byte-identical public
      SVG; since amended by decision 25, which splits G1 into G1a and G1b), G3 (certification never more favourable than the original),
      G4, G7 (decision 13) and G8.
    - **Cut.**
      - The Phase A compatibility replays (work-unit charges and
        per-attribute byte deltas) and work-count equality with the
        original. Basalt keeps a bound on its own work and output, so
        hostile input still stops.
      - Stability re-checks inside staging (R4-1).
      - The old path's read and visitor programs added only for Basalt,
        once Basalt owns its reads.
      - Lane work that does not move a gate.
    - **Safety net first.** The test preload sets
      `AGENTIC_MERMAID_SCENE_ASSERTIONS=1`, and Basalt declines such
      requests, so `bun test` never runs Basalt through the public API.
      Fixing that comes before porting.
    - **Execution.** The owner's session runs and integrates the work with
      its own agents: decision 12's integration note continues.
    - **Work breakdown.** `basalt-kit-plan.md` lists 37 packages in five
      waves, each with owned files, dependencies and gates.

15. G3 at budget exhaustion (owner decision, 23 December 2026). Decision 14
    removed the replay of the original pipeline's work and byte accounting.
    Basalt now counts its own work, so its budgets no longer run out at
    exactly the points where the original's do.
    - **The rule.** When a work or output budget runs out, G3 means that a
      check is never certified unless it completed. Basalt may pass an input
      that the original would have left uncertain, but only after running
      the full check.
    - **Unchanged.** On equal geometry where no budget runs out, Basalt's
      status is still never more favourable than the original's.
    - **Scale.** No real diagram comes close to either budget. The largest
      uses about 10% of Basalt's 400k paint allowance.
16. Ceilings, G7 counting, the certifier and receipts (owner decisions,
    23 December 2026).
    - **Payload.** Every byte ceiling in `browser-lazy-budgets.json` (raw,
      gzip and brotli, for the initial request and every family) is raised
      by 20%. Request counts are unchanged.
    - **Bundle size.** The same 20% allowance applies to the synchronous
      bundles (the Node, ASCII and SVG entries and the browser IIFE),
      measured against their size at `9dd3e47`, before the Basalt work.
    - **G7 outliers.** A real diagram counts against G7(a) only if it is
      beyond the A/A band in each of two runs.
    - **G7 timing order.** G7 is measured with balanced order: each round
      times public, Basalt, public and Basalt in a seeded shuffled order.
      The earlier fixed rotation (public, Basalt, public) timed Basalt
      only ever after a public render. A render is faster after one of
      the same path, so that rotation read Basalt 8–10% slower on the same
      code. Paired readings before 23 December 2026 carry that bias.
    - **Certifier.** W2.3 is reversed unless keeping it makes things
      better. The Basalt paint certifier's gains and decision 15's own-work
      budget move into the shared certifier as options, and the fork and
      the test-only `certify/graph-paint.ts` are deleted. The fork stays
      only if it is measurably better than the shared certifier with those
      gains.
    - **Receipt viewport.** A receipt reports the viewport at the precision
      written into the SVG.
    - **Terminal receipts.** The terminal receipt path no longer computes
      pixel layout or Scene admission.
    - **Paint geometry.** Paint geometry is derived once and shared between
      drawing-time inspection and the checker.

17. Shared direct-drawing path (owner decisions, 23 December 2026). These
    apply now, to the 23 families still on the current pipeline, without
    waiting for A2.
    - **Owned-data charge.** `payOwnedDrawingData` (`src/scene/owned-data.ts`)
      walks every property of data the renderer has just built, only to
      charge work units: 10.7% of a sequence render and 5.7% of pie. It is
      replaced by a counted charge of the same kind, made once, as decision
      11 does for Basalt. Receipts may change in `checks.operations` only.
      Done in W5.10 (`c309a4cb8`): the walk is deleted, and the charge is
      what capture keeps, counted from the emission (part slots, fragments,
      groups, leaf occurrences and connector labels, marker references, and
      the characters of the root tag and definitions it reads back). Budget
      outcomes move in one direction only: a document that completed still
      completes with the same certificate apart from `checks.operations`,
      and some that ran out now complete. Largest constructed size that
      passes, before and after: sequence 500 → 1,020 messages, mindmap 300 →
      500 children, journey 300 → at least 2,000 tasks, xychart 1,400 → at
      least 10,000 points, pie 1,700 → at least 10,000 slices (beyond those,
      the node-count and diagram work limits refuse first, as before). No
      real diagram changes outcome or SVG. A replaced or borrowed producer's
      drawing is still copied and still pays for the copy, so its receipt
      differs from the built-in producer's in `checks.operations`.
    - **Decision 8 extends to the shared direct-drawing writer.** Our own
      direct drawing is no longer re-validated as a Scene or re-scanned
      after it is written: Scene validation is up to 11.6% of sequence, and
      `finishBackendGraphicalDrawing` (`scanStartTags` and the
      output-security walk) is 11.9–12.5%.
    - **What carries the guarantees instead.** Admission and the writer's
      one escape do, as §4.5 describes, proven at the writer by tests.
    - **What keeps its checks.** Output this code did not write: external
      or optional backends, and passed-through markup.

18. Terminal receipts carry no pixel connector evidence (owner decision, 23
    December 2026). Decision 16 takes pixel layout and Scene admission out
    of the terminal receipt path.
    - **What changes.** For built-in families, `terminalStyle.connectorProjection`
      reports `not-evaluated`, and terminal receipts no longer carry the
      `TERMINAL_CONNECTOR_*` diagnostics. That evidence described a pixel
      drawing the terminal never makes.
    - **Layout decisions (owner, 23 December 2026).** A terminal receipt
      lists only placements that ran. `layoutDecisions` no longer has a
      `'companion'` entry. It is absent for families whose cells follow their
      own rules. Architecture lists the one `'primary'` placement it
      projects into cells.
    - **What is unchanged.** Terminal text is byte-identical. Extension
      families keep the admitted connector projection, which their
      `renderAscii` may read.
    - **Measured.** Over the real corpus, a terminal render with its receipt
      takes 0.40× the time cold and 0.49× warm. Heap after GC falls from
      105–113 MB to 82 MB.
    - **Later.** A terminal-native connector check built from the cell
      document can be added as its own package.

19. PNG rasterises Basalt's SVG for the graph kit (owner decision, 23
    December 2026). With the graph-kit switch on, the default PNG look for
    the graph-kit families rasterises the SVG Basalt writes, as §4.2(9)
    intends. It no longer draws a second time through the Scene adapter and
    `renderer.ts`. PNG bytes may change; the PNG is checked against the
    written SVG, not against the old drawing. The sketch looks, strict mode,
    `verify`, layout JSON and the resolved-Scene API still use the Scene
    adapter until a later decision.
20. One admission for parsed input (owner decision, 23 December 2026).
    `src/basalt/admission.ts`, the §4.5 "one way in" for a parsed Flowchart
    or State diagram, is wired into the public render path. It replaces,
    rather than adds to, the checks the current input preparation makes on
    the same fields: caller data is copied once into owned data there and
    trusted afterwards.

21. One output cache (owner decision, 23 December 2026). A measurement of
    every cache on the render path showed caching pays only for an exact
    repeat of a source (20–39× faster). It costs about 7% on first renders
    and 8–11% on each editing step. The position cache's tiers were behind
    every cache incident: R3-1, R6-1, R7-1, an order-dependent test, and a
    certificate leak between pipelines.
    - The position, drawing and finished-output caches are replaced by one
      output cache. It is keyed on the pipeline and the resolved request,
      and stores plain data only: the SVG string and the receipt.
    - The ELK layout cache and the SVG inspection cache are deleted.
    - The colour caches and the normalized-source cache stay, because they
      measurably pay. Marker facts and the text caches may move to request
      scope if that measures no worse.
    - A layout call followed by an SVG render of the same text no longer
      shares geometry. Amended at the agent-step merge (decision 92(1)): a
      `verify` keeps its SVG and layout JSON in the output cache for the
      outputs its surface's later calls read, so an agent's verify, SVG and
      layout JSON lay the source out once.
    - G7(b) compares two output-cache hits, for every family, including
      those served by staged producers.
22. Fix a layout crash outside Basalt (owner decision, 23 December 2026).
    The user-issue diagram `beautiful-mermaid-133` with one added edge
    (`Top --> Bot`) throws `LayoutMetricBudgetError` ("Layout pass
    'alignPortLanes' worsened straight from 1 to 0"). It does so at 9dd3e47
    too. It is fixed on this branch as a crash on real input.

23. Paint envelopes derived once, at recording (owner decision, 23
    December 2026). This completes decision 16's "derive paint geometry
    once".
    - **How.** The writer formats each element's numbers once as it records
      the element. It computes the element's painted envelope (stroke and
      markers included) from those formatted values, and stores it in a
      column beside the element.
    - **The viewBox** is the union of that column, so it is known before the
      header is written.
    - **The checker** reads the same column for containment, overlap,
      crossing and marker checks, and no longer re-derives envelopes. One
      envelope function remains.
    - **Tests.** A test checks the function against the rendered ink of real
      diagrams, in place of a second implementation at run time. Seeded
      defect tests plant the defect in the producer, before recording,
      because nothing writes the slab between recording and writing.
    - **G1.** SVG stays byte-identical. A viewBox change on any real diagram
      is reported rather than committed.

24. Request-count ceilings stay (owner decision, 23 December 2026). With the
    switch on, eight families exceed their G8 request-count ceiling. Flowchart
    makes 53 requests against 43, because the bundler splits code the Basalt
    kits share into many small chunks. Their byte ceilings are met. The
    ceilings are not raised. The cutover packages each Basalt kit as one
    chunk, so that switching on adds one or two requests per family.
    - **Packaged (measured, `basalt/packaging` `4b092b710`).** The lazy
      build groups emitted chunks by the render paths that load them: the
      33 switch-off families and the 10 switch-on kits. Groups then merge
      while a saved request outweighs the bytes added, at 2,000 minified
      bytes per request.
      - With the switch on, every family is within every ceiling. Flowchart
        makes 31 requests (was 53) and State 31 (was 53). The closest is
        Usecase, at 33 against 37.
      - With the switch off, every family makes fewer requests (Flowchart
        43 → 27). Downloads grow by at most 8.1 KB gzip (State), and the
        shared core by 1.8 KB.
      - Switch-on downloads fall by 1.5–154 KB gzip (Class −154 KB), except
        Block (+0.2 KB). The old-path groups a kit imported no longer drag
        in other families' code.
      - Switching on adds 1–9 requests (Flowchart 4), not one or two. The
        Basalt graph code stays in several chunks, each shared by a
        different set of kits. One chunk would add route code that
        Architecture, Class, ER and Block do not import to their downloads.
      - With the switch on by default, the build chunks identically and
        `check:browser-lazy` passes, so the flip needs no packaging work.
25. Verification gates (owner decision, 23 December 2026). This amends
    decision 6.
    - **G1 is split in two.**
      - **G1a (gate).** Over the real diagrams and one-step variants of each
        (an added edge, an added isolated node): no crash, content conserved
        (every source element drawn once), hard rubric metrics zero, and no
        certificate worse than its baseline unless listed. A render error
        fails the gate; it is not hashed as output.
      - **G1b (gate on classification).** Every byte difference from the
        baseline is classified:
        - numeric within 1e-6, which passes;
        - geometric with invariants and `quality:impact` unchanged, which
          passes once the owner approves it by name;
        - worse on a real diagram, which needs `layout-tradeoff-approved`.
    - **Decision 6 is amended.** Phase A no longer requires exact
      reproduction. A difference is reported with its class and approved,
      not engineered away.
    - **G4 is extended (gate).** Each pipeline gives identical bytes and
      receipts with itself:
      - repeated renders, cold and warm caches;
      - different call orders, including layout, `verify` and PNG before
        SVG;
      - after a caller writes to returned values.
    - **Diagnostics, not gates:** the one-ulp perturbation run, seeded-defect
      kill rates, and geometry stability under edits. Generated or variant
      inputs block only on invariant breaks: crash, lost content, or an
      unreadable or uncertified drawing.

26. How the work runs to the cutover (owner decision, 23 December 2026).
    - **Local CI.** One sub-agent acts as CI. GitHub CI is not used for this
      work. It runs the local equivalent of CI's required jobs, the full unit
      suite included (once: decision 89 removed the second mode), on every integration
      candidate, and reports new and fixed failures against the last
      `basalt-backend` baseline. A candidate is pushed only when it adds no
      failure.
    - **Lanes prove their work.** Before reporting, a lane merges the current
      `basalt-backend` and runs the lane check script. The script runs
      typecheck, lint, the corpus digest, and every related test file.
    - **Critical path first.** The cutover order is:
      1. G7(a), including the fixed per-render cost on small diagrams;
      2. measuring the combined head;
      3. decision 24 packaging;
      4. W4.1 for Flowchart and State;
      5. G5/G6.
    - **Parked until after the cutover:**
      - decision 23 for the 23 directly drawn families;
      - R9-4;
      - W5.12.
    - **At most four agents at once on the machine.** Review rounds count
      toward the cap.
    - **Integration in batches.** One candidate takes several lanes, then
      gets one CI run and one review round.

27. G7(a) is measured in per-thread CPU time (owner decision, 23 December
    2026). This amends decision 13.
    - **Why.** Wall-time ratios on the shared 4-vCPU machine (load 10–20)
      flag as many diagrams when Basalt is compared with itself as in the
      real comparison. A preempted render waits whole 4 ms scheduler ticks.
      In CPU time, the tiny Flowchart outliers cost 0.1–0.4 ms more on
      Basalt, not 10 ms.
    - **New rule.** Both pipelines are timed in one process in per-thread
      CPU time, with an A/A control, and rounds are sized to about 100 ms
      per arm. A diagram counts as beyond the band only when it is beyond it
      in two runs, and the same run's self-against-self check flags none.
      Wall-time ratios are reported beside the gate, but they are not the
      gate. G7(b) is unchanged.
28. Work counts are not compared across surfaces (owner decision, 23
    December 2026). `checks.operations` is the work one surface's
    certification did. The resolved-Scene API and the SVG check different
    things, so their counts differ. Tests compare certificate status and
    content across surfaces, never work counts. Within one surface, work
    counts stay deterministic (G4).
29. Wide-glyph certification waits until after the cutover (owner decision,
    23 December 2026). No pipeline fits advances for CJK characters. So
    `flowchart LR\nA["界"] --> B` certifies as unverified, and strict mode
    throws. This predates Basalt and is out of scope until the Flowchart and
    State cutover is done.

30. A standing queue, and work does not stop for open questions (owner
    decision, 23 December 2026). This amends decision 26.
    - **Idle slots.** When an agent finishes, the next item starts at once.
      Critical-path items come first. When the critical path has nothing
      ready, the slot takes the next parked item, in this order:
      1. R9-4;
      2. W5.12 timing;
      3. decision 23 for the 23 directly drawn families.
    - **Open questions.** While a question to the owner is open, the
      affected lane builds the integrator's recommended answer on its branch,
      and other work continues. Nothing that depends on the answer merges
      until the owner answers. A different answer redoes only that branch.

31. Two owner answers on the gates (23 December 2026).
    - **G8 is not enforced on the switch-on path before the flip.** Until
      the flip, `check:browser-lazy` judges only the default path, and the
      switch-on figures stay informational. The flip makes the switch-on
      path the default, so G8 judges it then. The `basalt/g8-on` lane, which
      built the opposite answer, is not merged.
    - **G7(a) confirms flagged diagrams with longer timing.** This amends
      decision 27. A diagram slower than the band in both runs is timed
      again, with 100 interleaved rounds per arm. It counts against the gate
      only if it is still beyond the band. The reason is that the gate's 5–7
      rounds per diagram are too few for small diagrams. On `mermaid-4813`,
      single rounds ranged from 0.64 to 1.64, and on the same code the list
      of diagrams slower in both runs was 4 in one pair of runs and 1 in
      the next.

32. Two more owner answers on the gates (23 December 2026).
    - **G7(a)'s self-check uses the same two-run rule as Basalt.** This
      settles decision 27's wording. A run is void only when the same
      self-against-self comparison is beyond the band in both runs, as
      `paired-both` reports in `selfFlagsInBoth`. A single run's self-flags
      do not void it: the band is the 95th percentile of public's own
      drift, so about 5% of self-comparisons fall outside it in every run
      by construction. Today's runs had 8 to 16 self-flags each, and 0, 0,
      1 and 0 that were beyond the band in both runs of a pair. A
      self-comparison flagged in both runs is re-timed as in decision 31
      before it voids the run.
    - **Switching Basalt on may add 1–9 requests per graph-kit family.**
      This amends decision 24's expectation of 1–2. Every family stays
      within its ceilings with the switch on, as measured on the
      `packaging` lane. The extra requests are the kit's lazily loaded
      pieces:
      - Usecase +9, Agentflow +6, State +5, Flowchart +4;
      - Block and Swimlane +3, Architecture +2;
      - Class, ER and C4 +1;
      - the other 23 families 0.

      Merging the pieces to reach 1–2 would make the families that use
      part of the kit download more bytes.

33. Routing cost by pass is measured next (owner decision, 23 December
    2026). This amends decision 30's queue.
    - **Why.** Per-stage CPU timers over 217 real diagrams put a Basalt
      render at 10.6 ms on average, against 10.2 ms for the current
      pipeline (measured before batch 2). The routing passes take 4.8 ms of
      it (46%), placement 1.6 ms (15%, of which ELK.ts is 1.3 ms), other
      layout-candidate checks 1.1 ms (10%), and drawing, writing and paint
      certification 2.6 ms (25%). Phase A rebuilt the last part and ported
      the rest pass for pass, so most of the time is in work it must
      reproduce.
    - **What.** One read-only lane produces a cost table for the 19 route
      passes over the real corpus: time, calls and reads per pass, on both
      pipelines, and which passes could cost much less with identical
      output. It changes no source.
    - **Order.** After the review round of the merged batches, ahead of the
      parked items.
    - **Use.** The table goes to the owner with the numbers §9 asks for
      after A1, for the choice between staffing A2 and opening Phase B on
      routing.

34. G7(a)'s second clause has a fixed limit (owner decision, 23 December
    2026). This amends decisions 13, 27 and 31.
    - **The rule.** No real diagram is confirmed slower than 1.15. A
      diagram counts when it is slower than the band in both runs and its
      re-timed ratio (100 interleaved rounds per arm) is above 1.15. Every
      diagram confirmed beyond the band but within 1.15 is listed in the
      progress log with its ratio.
    - **Why.** The corpus average is 0.97–0.98, and single diagrams spread
      around it. Three pairs of runs on near-identical code confirmed three
      different lists at 1.06–1.10, right at the band:
      - `mermaid-4813` and `mermaid-6131`;
      - `beautiful-mermaid-133`, `4813`, `5876`, `6131` and `6337`;
      - `stateDiagram.md#0`, `beautiful-mermaid-133`, `2775` and `6337`.

      Two lanes found the difference spread over Basalt's own glue, with no
      single cause above 1%. "Beyond the band" therefore asked that no
      diagram be more than about 6% slower, which is stricter than the
      first clause.
    - **`mermaid-6337` is fixed before the flip.** It is confirmed at
      1.18–1.20 in both pairs of runs that flagged it.

35. Five changes to how the work runs (owner decision, 23 December 2026).
    These amend decisions 25, 26 and 30.
    - **A parked item never shares a lane with a critical merge.** The
      `output-cache` lane had its four review fixes pushed for about four
      hours while the same lane worked on R9-4. R9-4 moves to its own
      branch, and `output-cache` joins batch 3 without it.
    - **The gates run a fixed option matrix.** G1a, G1b, G4 and the memory
      check ran default options only. Every serious finding of 23 December
      came from an option they did not vary:
      - `font: 'Arial'`: 207 of 217 real diagrams lost their passed
        certificate under Basalt;
      - a new `idPrefix` per render: the marker cache retained drawings
        (R11-1);
      - `graphLayout.quality`: receipts differed cold to warm;
      - text outside the measured characters: callers shared certificate
        issues (R11-4).

      The gate tools and the memory check take a small fixed matrix over a
      sample of real diagrams: a non-bundled font, a fresh `idPrefix`,
      `compact`, `security: 'strict'`, `graphLayout.quality`, and the
      `tufte` and `hand-drawn` looks.
    - **Local CI and G7 timing run on their own machines.** One 4-vCPU
      container at load 10–14 made a CI run take 105 minutes, produced
      load-only failures in every run, and made timing noisy. Two separate
      cloud sessions do this work: one runs `eval/basalt/ci/ci-local.sh` on
      a named commit and reports, and one runs the G7 gate on a quiet
      machine. The cap of four agents (decision 26) is per machine. The
      scripts live in `eval/basalt/ci/`.
    - **Work is counted, not only timed.** The gains of 23 December came
      from reads repeated far more often than writes: shapes re-checked
      about 43,000 times a render, 35,051 index rows nothing queried,
      23,842 route-view reads in caption seating. Profiles showed none of
      them; call counters compared between the two pipelines did. The
      route-pass table of decision 33 counts work per pass on both
      pipelines.
    - **The A2 choice comes forward.** §9 asks for Flowchart's and State's
      ratios before A2 is staffed. They are already known: Mermaid 13
      renders the corpus in about a twentieth of the time, and the cost is
      in routing and placement, which porting more families does not
      change. The choice between A2, routing cost and measuring more
      characters for `layoutSafety: 'strict'` goes to the owner when the
      route-pass table reports. G5 runs as soon as a slot is free, since
      the flip's output is byte-identical.

36. Reviewers and independent lanes run on their own machines (owner
    decision, 23 December 2026). This extends decision 35.
    - **Reviewers.** Each review round's two reviewers run as separate
      cloud sessions, at the same time, so a round never waits for an
      agent slot. They are read-only and report to the integrator, which
      relays the cross-examination.
    - **Lanes.** A lane whose files no other lane touches may run on its
      own machine and push its own `basalt/<name>` branch. The rules it
      follows and the check it runs are in the repository
      (`docs/project/basalt-lanes.md`, `eval/basalt/ci/lane-check.sh`).
    - **The limit is now integration, not machines.** Every lane still
      needs its merge, one CI run per batch and one review round per
      batch. The integrator starts a lane only when it can take the result,
      and keeps lanes on disjoint files.

37. G5 for the Flowchart and State cutover (owner decision, 23 December
    2026).
    - **Result.** Trident's three counts equal the baseline for the cutover
      candidate (`basalt/flip2` at `9ff012790`), for `basalt-backend` and
      for a rebuilt `9dd3e47`:

      | Measure | All | Flowchart | State |
      | --- | --- | --- | --- |
      | Completions (3 runs each of Node SVG, Chromium SVG, Chromium PNG, terminal) | 1,334 / 1,342 | 285 / 287 | 52 / 52 |
      | Drawing Correctness, SVG | 125 / 127 | 71 / 72 | 8 / 8 |
      | Drawing Correctness, terminal | 126 / 127 | 71 / 72 | 8 / 8 |
      | Fidelity, re-scored: passed / failed / unsupported / blocked | 3,024 / 137 / 597 / 1,086 | 901 / 27 / 91 / 22 | 98 / 4 / 20 / 2 |

      No diagram's result differs. SVG and terminal output are
      byte-identical for all 1,342 documentation inputs, and every Flowchart
      and State input that renders went through Basalt.
    - **Fidelity is accepted on the re-scored evidence.** Trident scores
      Fidelity only for archives on its reviewed list, which names the
      original package, so officially the candidate reads 0 passed and
      4,844 blocked. Re-totalled with Trident's own code without that block,
      all 6,439 test rows and 6,344 audit rows equal the recorded baseline.
      Fidelity runs Mermaid's parser tests and does not reach the renderer.
      The owner accepts this as sufficient; Trident is not changed to admit
      the candidate's archive.
    - **Not part of the three counts.** `layout:observe` differs from the
      record in one row on identical bytes, under a newer Chromium (158
      against 154).

38. The order of work after the Flowchart and State cutover (owner
    decision, 23 December 2026). This replaces §9's stage A2 as written.
    - **Evidence.**
      - Routing is 46% of a Basalt render and 48% of the current
        pipeline's. The route-pass table found about 6% of same-output
        savings and no large one; three are taken on the `route-savings`
        lane (about 5% together on diagrams with edges), and two were
        refused because they change output on constructed graphs.
      - The second placement costs 11% of render time on 8 real diagrams.
        A study over all 656 real diagrams and 4,000 generated ones found
        no predictor of the winner that holds outside the six real
        comparisons, and making the usual winner the default redraws 33
        real diagrams, 16 of them worse. The comparison stays.
      - Mermaid 13 renders the corpus in about a twentieth of the time. It
        routes inside the layered layout and has no counterpart to the lane
        proofs, arrival trials, caption seating or placement comparison.
      - W5.12 (one measured-text table per request) closed with no change:
        repeats cost 0.4% of a Flowchart or State render.
    - **Order.**
      1. Cut over the eight families already on Basalt: Class, ER,
         Architecture, C4, Block, Agentflow, Usecase and Swimlane. This is
         gates, receipts and packaging, and deletes the old layout code of
         those families.
      2. Measure symbols and emoji, so that `layoutSafety: 'strict'` no
         longer refuses the 22 real diagrams (3%) whose labels hold
         characters outside the measured set. This brings forward part of
         what decision 29 deferred.
      3. Hold the port of the other 23 families and their four new kits.
         Their cost is not in what Basalt rebuilt. It is reconsidered when
         steps 1 and 2 are done.
    - **Not opened.** No geometry-changing work (Phase B) starts from this
      decision.

39. Symbols Inter draws within the reserve are certified (owner decision,
    24 December 2026). This is step 2 of decision 38 and amends decision
    29.
    - **Evidence.** 22 of the 656 real diagrams are `unverified`, and
      refused by `layoutSafety: 'strict'`, because a label holds a
      character outside the measured set. The layout already reserves
      1.2em for every non-ASCII glyph, and Inter draws most of these
      symbols narrower than that. In Chromium, 7,832 strings of 249 such
      symbols (singles, runs of 30, mixes with Latin text) had no ink past
      the certified band with Inter loaded.
    - **The rule.** A character counts as measured when Inter has a glyph
      for it in all four weights, its advance is at most the 1.2em reserve
      and its ink fits the existing overhang, and the text's face resolves
      to Inter. The list is generated from the font files, and the
      condition is stated beside the reserve so that changing the reserve
      breaks the check. A wider glyph is never admitted by widening the
      band: nothing checks that a label's ink stays inside its node, so a
      pass is honest only because the reserve sizes the node (a node of 60
      "↔" passed in a trial that widened the band, with ink wider than the
      node).
    - **Effect.** 13 of the 22 move to `passed` with no layout change and
      no SVG byte change; about 0.45 KB gzip per bundle.
    - **The Sequence actor-menu icon** is drawn as three middle dots
      (U+00B7) in place of "⋯" (U+22EF), which Inter lacks. This changes
      the SVG of the two real Sequence diagrams that show it
      (`sequenceDiagram.md#36` and `#37`); the owner approves that
      difference by name (decision 25), and both then certify.
    - **Left unverified:** "↔" (1.34em), emoji and CJK. They need fitted
      text (`textLength`), which bounds ink in Chromium and in the PNG
      path but is untested in Firefox and Safari. That waits for a check
      in those browsers and a separate proposal.

40. The route-contract crash is fixed on this branch and tracked in issue
    #651 (owner decision, 24 December 2026).
    - **The bug.** A left-to-right or right-to-left Flowchart in which a
      decision has one arrow inside its subgraph and one leaving it fails
      with `INTERNAL_ERROR: Layout pass 'applyRouteContracts' worsened
      straight from 2 to 1`. It is on `main` and on both pipelines here; it
      predates the Basalt work. It was found by a generated set (2 of
      4,000), and 512 of 4,096 small decision charts of that shape fail. No
      real diagram of the 656 fails.
    - **The fix** (`f6f400948`, `src/route-contracts.ts`): the vertex hook
      and the vertex Z may not replace a route that arrived straight and is
      still clear. It merges with batch 4.
    - **The issue stays open** after the fix lands here, because `main`
      still has the bug. Commits on this branch refer to it and do not
      close it.

41. The remaining scope is built as stacked candidates (owner decision, 24
    December 2026). This amends decisions 26 and 38.
    - **Stacking.** A candidate may be built on one that has not merged
      yet, and gets its CI run, review round and timing while the one below
      finishes. If the lower one changes, the upper one takes the change by
      merge. Nothing merges to `basalt-backend` out of order, and each
      layer still has its own CI run and review round.
    - **The stack.**
      1. `basalt/cutover-a2`: Flowchart and State on Basalt by default.
      2. `basalt/stack-b4`: batch 4 (`r9-4b`, `small-fixes`,
         `route-savings`, `matrix`, the fix for issue #651) and decision
         39's two commits, on top of 1.
      3. `basalt/kit-cutover`: the other eight graph-kit families on Basalt
         by default, on top of 2.
    - **One flip for the eight families.** Class, ER, Architecture, C4,
      Block, Agentflow, Usecase and Swimlane cut over in one change, and
      their old layout code is deleted in that change (plan §4.4). The
      comparison gates run on the commit that changes the default, before
      the commit that deletes. Gates are reported per family, and a family
      that fails one is taken out of the change without holding the others.
    - **Assembly.** A dedicated integration session merges lanes into a
      candidate, resolves conflicts and publishes the candidate branch.
      The integrator decides what goes in, checks the merges and makes the
      merge to `basalt-backend`.

42. Work that moves the needle on speed is assigned, and three process
    faults are fixed (owner instruction, 24 December 2026: "Fix B15-1 and
    B15-2. Assign the work that will move the needle. Fix what went
    wrong."). The items below are the integrator's application of that
    instruction; none changes a gate's pass rule or what is drawn.
    - **What the evidence showed.** Shaving the current work has given 2–5%
      a change, and Flowchart and State stand at about 0.93–0.95 of the
      current pipeline. Two costs had not been measured. Cost grows faster
      than size: a 7-node flowchart takes 14 ms and a 50-node one 165–173
      ms, where Mermaid 13 takes 1.5 and 3.9 ms; the 22 most expensive real
      diagrams hold about half of all CPU. And a one-shot render is mostly
      import: 298 ms packaged under Node, of which import is 199 ms and the
      first render 77 ms.
    - **Assigned.**
      - `basalt/route-savings`: growth of each pass with size, then pruning
        of pairs that provably cannot change the answer, with identical
        output, and a `scale` measure.
      - `basalt/small-fixes`: what import and the first render are made
        of, then the changes that alter no behaviour, and a `oneshot`
        measure. A change to a public surface is reported, not built.
      - `basalt/kit-speed`: Class and ER at least as fast as the current
        pipeline. `basalt/kit-cutover` keeps Block, Usecase and Swimlane.
      - `basalt/r15-fixes`: review findings B15-1 (fields the writer
        records and nothing reads) and B15-2 (a heap check that passes
        planted leaks).
    - **Fault 1: the speed gate measured one distance.** G7 compares
      Basalt with the pipeline it replaces. Growth with size and one-shot
      cost are now measured and reported with every timing run and every
      two-hourly check. They are reported measures with no threshold; a
      threshold is the owner's to set once there is a baseline.
    - **Fault 2: each family port rebuilt views, arrays and keys on every
      read, and speed was measured after the port.** A lane now reports a
      count table per family before its first timing (objects built by
      accessors, text lookups, boxes and points written, against the
      current pipeline), and every commit that touches a render path
      carries its in-process comparison before it is pushed
      (`docs/project/basalt-lanes.md`).
    - **Fault 3: instances were patched before the class was closed.** An
      entry that drew without Basalt was found three times, and a limit
      that other surfaces enforce three times. The second finding of a
      class is fixed at its one owner, with a test driven by the owner's
      own table (the entries; the validator's limits) so that a new member
      cannot be missed.
    - **Correction, 24 December 02:51 UTC.** The growth study refutes the
      first cost above. Real Flowchart and State diagrams are small
      (median 3 nodes, 95th percentile 14, largest 91) and total cost
      grows about linearly with size (slope 1.10, interval 0.86–1.37).
      The 7-node and 50-node figures differ mostly because the 50-node
      diagram is placed and routed twice: 73 of its 157 ms is the second
      attempt. Pruning three passes kept output identical and saved
      nothing measurable on the corpus (1.004, control 0.982–1.017), so it
      is not built and growth is not a recurring measure. The study names
      two larger costs, and `basalt/route-savings` and `basalt/r9-4b` are
      reassigned to them: second attempts are 14% of all CPU on 8 real
      diagrams (the question is whether the losing attempt can stop early
      on a proven bound, with the winner unchanged), and work outside
      placement, routing and candidate checks is 38% of all CPU and 54% on
      diagrams of up to 5 nodes, which are three quarters of the corpus.
    - **Second attempts: closed under Phase A, 24 December 03:11 UTC.**
      Over the 656 real diagrams only 8 run a second attempt, all
      Flowchart, and the losing attempts total about 11% of Flowchart and
      State CPU. The second attempt wins 6 of 7 comparisons, so it has to
      finish. No term of the comparison has a sound bound before the last
      pass that rewrites routes: crossings fell in 8 passes on real
      diagrams, and a bound on contacts and crossings picks the wrong
      winner on 2 of the 7. The receipt publishes both attempts' scores,
      so stopping one early changes the receipt even with the same SVG.
      The two attempts share almost nothing (0 nodes and 0 routes in the
      same place on 7 of 8). Running the usual winner first costs more: 48
      selections that stop after one attempt today would each gain one. A
      sound shortcut for the arrival-seating trials removes 9 of 34 real
      trials with identical output and does not clear its control (0.979
      and 0.991), so it is not built.
    - **Not assigned.** Work that is itself the decision stays as it is:
      the second placement (11% of mean CPU on 8 diagrams; defaulting to
      the usual winner redraws 33 real diagrams, 16 of them worse) and
      certification (kept by the owner when decision 8 was made). Changing
      either changes drawings or what is guaranteed, which is Phase B and
      not open (decision 38).

43. For the eight families of decision 41, level is enough (owner decision,
    24 December 2026: "Level is enough"). This amends G7(a) for Class, ER,
    Architecture, C4, Block, Agentflow, Usecase and Swimlane.
    - **The rule.** A family may cut over when new renders on Basalt are
      no slower than the current pipeline: in each of two runs the 95%
      interval of Basalt ÷ current includes 1.00 or lies below it, and no
      diagram is confirmed slower than 1.15 after re-timing (decision 34).
      G7(b), repeat renders no slower, is unchanged, and so is every other
      gate.
    - **Flowchart and State** keep the rule they already pass: the
      interval wholly below 1.00.
    - **Why.** For these families the cutover buys one pipeline in place
      of two, every surface reading one layout, and the old layout code
      deleted. With both pipelines present the svg bundle is 67.7 KB over
      its ceiling, and old code can be deleted only for a family that has
      cut over. Three families were level with no known cause left to fix
      (Class 0.995 and 0.997 after its fix, C4 1.003 and 0.987,
      Architecture 0.996 and 0.984).
    - **Standing on 24 December 03:20 UTC**, on `basalt/kit-cutover`
      `5366d869e` with `basalt/kit-speed` for Class: Usecase 0.968,
      Agentflow 0.968, Architecture, C4 and Class pass. ER (1.03), Block
      (1.03) and Swimlane (1.03–1.04, one diagram at 1.38) do not, and
      still have to reach level.
    - **A family that gets close and stalls** (owner, 24 December 2026:
      "If a family gets close to level but can't find a small boost to get
      to level then we should start looking for bigger wins"). When the
      small same-output fixes are spent and the family is still above
      level, the lane stops shaving and looks for a larger gain: work the
      family does that it need not do at all, or a cost every family
      shares (the fixed cost of a small render, placement preparation,
      drawing). It does not add machinery for 1%, and the family does not
      cut over slower. A larger gain that would change a drawing or a
      guarantee is brought to the owner before it is built.

44. Watch for defence in depth, and find out what must always run (owner
    instruction, 24 December 2026: "We should keep an eye out for places
    where we are using defense in depth but correctness by construction
    would be more efficient and remove unnecessary code. We should ask
    someone to figure out if features like certification could be placed
    behind a flag so that we could figure out if they always need to be
    on."). This extends decision 8. Certification stays as a feature; the
    question is whether it, and work like it, has to run on every render.
    - **Standing watch.** Lanes report, and the design reviewer looks for,
      any check, walk, copy or freeze that re-proves what an earlier stage
      guarantees (`docs/project/basalt-lanes.md`). Four were found the
      hard way before this: the security walk over SVG our own writer had
      just produced, the validator walking every drawn node on every
      render, shape views re-checked 176,535 times, and a trial that ran
      under different eligibility from the pass it predicts.
    - **The study** (`basalt/checks-study`, read-only). For every piece of
      checking or evidence-building a render does: what it guarantees,
      what it costs by toggle, and who consumes its result (the drawing
      itself, the value a default call returns, only a caller who asks, or
      nobody). From that, each is classed as must run, could be computed
      on demand with the same answers, or could sit behind an internal
      flag, and the corpus is run with each candidate off to see what
      changes. Nothing is switched off by the study; what to do with its
      result is the owner's decision.

45. Certification is opt-in (owner decision, 24 December 2026: "Make
    certification opt-in. Figure out if it's actually useful at runtime.
    What else is like certification? Can we apply the same techniques to
    them?"). This changes decision 8's "keep certification" from "runs on
    every render" to "runs when asked for"; certification stays as a
    feature.
    - **Evidence it rests on.** On the 217 real Flowchart and State
      diagrams the paint checker and certificate are 9.0–9.4% of a render
      and the final family check 1.5–2.2% (toggle, two runs); the checker is
      9.2% on the 162 with at most 5 nodes. A separate profile of those 162
      puts paint read plus paint certification at 14.2%, which includes the
      paint read that must still run. On the drawing path the other 31
      families use, the checker is 11.3–11.6% over 439 real diagrams. A
      plain SVG render
      returns a string that holds none of it. Over 818 real inputs and
      7,334 generated or hostile ones, no string caller received a refusal
      from either check, and switching them off changed no SVG.
    - **What opt-in means** (the integrator's reading, built on a branch
      and reviewed before it merges). Certification is computed only for a
      caller who asks: `verify`, `renderAndVerifyMermaid`, `layoutSafety:
      'strict'`, a receipt whose certification is read, and an explicit
      request on the CLI and the MCP tools. A render that does not ask
      neither computes it nor refuses on it. The CLI, the MCP render tools
      and PNG read the receipt on every render today, so their default
      output changes: it no longer carries a certificate unless asked.
      That is a public change and is documented as one.
    - **What still runs on every render.** Work that decides the drawing
      or its safety: admission, the rubric's metrics, the header-band rule
      of candidate geometry (with it off, 6 generated SVGs change), the
      paint read's envelopes (they size the viewBox), route proofs, the
      writer's escaping, and the work limits.
    - **Study result, 24 December 04:27 UTC.** No consumer acts on a
      default render's certificate: nothing retries or chooses another
      layout, the editor and website never read it, and agents are told to
      call `verify`, a separate call. At run time it is useful to callers
      who ask and can refuse: `verify`, the edit gate in `mutate` and
      `build`, and strict. Its record of catching defects is at
      development time (property runs, corpus gates, review). The
      run-time incidents on record are self-checks refusing valid
      diagrams: issue #641 (a Class diagram with two plain links at one
      class fails "No certified layout"; reproduced on this branch) and
      issue #651 (a pass's metric budget). Other work of the same kind,
      with the technique that applies: certificate-only capture inside
      drawing and work counting for receipts (on request); the built-in
      backend's conformance run and pass metric budgets (build and test
      time; both wait for the owner); markers read back and re-serialised,
      style scoping that re-finds what the writer wrote, the security scan
      of bytes the writer wrote, group tags parsed back, and freezes
      between our own stages (by construction); per-mark validation of
      our own producers (a proven bound). Kept: the rubric's metrics, the
      header-band rule, paint envelopes for the viewBox, admission, work
      limits, and every guard on outside input.
    - **Whether it is useful at run time, and what else is like it.** A
      read-only study answers both: who reads a certificate in practice
      and what it has caught, and which other work is computed on every
      render for a result that only some callers read or that only tests
      our own code (the built-in backend's conformance run, budgets that
      throw when a pass's own bookkeeping regresses, per-mark validation
      of our own producers, the security scan and style scoping of bytes
      our own writer wrote, work counting for receipts, freezes at
      internal hand-offs). For each it names the technique that applies:
      on request, at build and test time, by construction, by a proven
      bound, or kept.

46. Owner decisions of 24 December 2026, about 10:50 UTC, answering eight
    questions put by the integrator ("1- yes 2- refuse then like main
    3- apply your recommendation 4- yes 5- yes 6- yes 7- yes 8- yes").
    - **Security fix (amends decision 17).** Review finding R16-1 showed
      that skipping the paint check for our own drawings, and reducing
      the final scan to `<style>` blocks, let an authored Venn fill make a
      browser fetch an external URL, by default and under strict, where
      `main` refuses it. The fix as built on `basalt/cutover-a2`
      (`0b113b57b`, `cb80e407a`, `52c8ae245`) is approved: admission of
      every authored style value in every family; the paint checks run for
      our own drawings; the whole-document final scan runs on every finish,
      Basalt's included. Measured cost of the scan: about 4% on Flowchart
      and State and 7–11% on the Scene-path families; the paint checks
      about 1%. A cheaper arrangement (the scan only under strict and for
      host drawings, with the style block checked where it is built) is
      being measured and will be brought to the owner as its own question.
    - **Authored style values that cannot be drawn are refused, as on
      `main`.** This replaces the "ignore with a warning" rule built on
      `basalt/cutover-a2`; the divergence recorded for it is withdrawn.
    - **Lanes stopped by the Fable spend limit** (05:30 UTC). The
      certification opt-in lane is recreated on another model now; the
      one-pass writer lane resumes after the limit resets (25 December,
      04:00 UTC).
    - **The one-pass writer replaces Basalt's SVG writer** once it covers
      every mark and matches today's writer byte for byte, receipts and
      certificates included; the old writer and its tests are deleted in
      that change.
    - **ER cuts over in the same batch as certification opt-in**, judged
      against what users have today: ER after the batch is no slower than
      ER before it on its real diagrams, in place of level with the current
      pipeline at the same commit. This amends decision 43 for ER.
    - **Lazy download growth above the 2% pull-request gate** for Swimlane
      (+14.5%), Agentflow (+14.7%), Use Case (+7.2%), Architecture (+6.8%)
      and Requirement (+2.4%) is accepted for the seven-family cutover, all
      under their ceilings. Correction from the module lists of the two
      builds: only Swimlane and Agentflow load Basalt's writer beside the old
      renderer, which Scene, sketch and strict still need; that is an open
      transition (TRANS-19) whose end is one drawing path per family. Use
      Case and Architecture grew by Basalt's shared router and placement,
      which they now use: the cost of the cutover, not a transition.
      Requirement uses no Basalt layout; its ELK chunk now also fetches a
      shared chunk of route and shape helpers (about 15 kB raw), which a
      different chunk division may remove.
    - **The built-in backend's conformance run moves to build and test
      time.** Host-registered backends keep it at registration. This
      settles review finding R15-5.
    - **A routing pass that worsens its own metric keeps its earlier routes**
      in place of throwing on a user's render. The budgets stay as the
      measure; after the fixes, 8 of 110,000 generated decision charts and
      0 real diagrams still reach the throw (issue #651).

47. Owner decision of 24 December 2026, about 11:55 UTC: "keep the full
    final scan on every render for now, and revisit when the one-pass writer
    lands". The whole-document final scan stays on every finish, ours and
    hosts', in default and strict. A cheaper arrangement was measured on a
    scratch branch (`d79f7573f`): the style block checked where it is built
    and the whole-document scan only under strict and for host drawings. It
    saved about 2.5% on Flowchart and State and 7–9% on ER, Class, Block,
    Sequence and Gantt. In default mode it no longer caught, in our own
    drawings, an external reference, a `javascript:` paint, `<script>`,
    `onload` or malformed XML planted in the final bytes outside the style
    block (7 existing tests failed), and the writer's entry checks it relied
    on were listed by hand, not complete by construction. Revisit when the
    one-pass writer gives every written value one typed entry point; the
    scan may then go if that entry point is shown complete.

48. Owner decision of 24 December 2026, about 14:05 UTC: "Yes to the open
    question as long as there isn't a type-theoretic solution that's
    better/cleaner". The question: add a check that forbids reading a value
    for truth where it may be a numeric handle or a handle-or-nothing result,
    as its own step in the pre-push gates and CI, over all non-test `src`.
    It follows a Basalt defect in which a conflict with edge handle 0 was
    read as false and dropped (2 of 110,000 generated charts drawn
    differently by the two pipelines; 0 real). Before building it, the lane
    compares, in order of preference: a construction that removes the class
    without a gate; a standard lint rule; the custom rule (about 30 lines,
    0 exemptions after rewriting 24 sites). The comparison is recorded with
    the commit.
49. Owner decisions of 24 December 2026, about 19:20 UTC: "I accept layer
    3's memory as \"no worse than today\"" and "I allow the integration
    machine to push to the new branch basalt/batch-5". The first answers
    whether layer 3 (`basalt/kit-cutover`, seven families on Basalt with
    their old layouts deleted) meets the memory rule. Measured against
    `227461d8a` in normal mode at shipped defaults: a process that also
    draws Flowchart and State holds less (Swimlane -5.7 MB heap, Agentflow
    -6.3, Use Case -2.8, Architecture -2.0 over 400 renders; every family's
    1,312 real renders -2.4 MB heap, -4.1 MB peak RSS). A long-lived process
    that draws only Swimlane, Agentflow or Use Case holds 1 to 3 MB more
    heap and 5 to 11 MB more peak RSS: a fixed cost of Basalt's code
    compiled on first use, flat from render 80 to 1,600, not a leak, and not
    removed by finishing TRANS-19. A single render or CLI run uses the same
    as before. Layer 3 still merges only after its review round checks that
    the behaviour of the 184 tests it removed or renamed is still covered.

50. Owner decision of 24 December 2026, about 20:25 UTC: "I authorise the
    Phase B prototype." It answers the integrator's question on the owner's
    idea 5: a direct layout engine for simple paths and small acyclic graphs
    that assigns ranks, ports, routes and caption lanes together instead of
    general placement followed by corrective passes, and falls back to the
    existing engine when its constraints cannot be satisfied. The
    authorisation covers a prototype only, behind an internal selector that
    is off by default; it changes no drawing that ships and does not become
    the default without a further owner decision. Its drawings are judged on
    real diagrams by `docs/contributing/diagram-quality.md`, and validation
    and certification apply to it as to every drawing. The rest of Phase B
    stays unauthorised.

51. Owner decisions of 24 December 2026, about 20:30 UTC, answering two
    questions on the owner's ideas 3 and 6: "1- yes 2- yes".
    (1) Incremental routing within a render (a dependency-aware worklist
    over the routing passes) is measured and declined. On the 217 real
    Flowchart and State diagrams, repeated routing queries that would find
    nothing changed, or only far-away changes, are 8.5% of routing time and
    about 3.4% of a render, before the cost of tracking, lookup and undoing
    on rollback; 1.7% of routing on `flowchart-50`. With identical geometry,
    two queries still answered differently 108 times, so geometry alone is
    not a safe key. Instead `basalt/measured-text` builds one stateless
    change: the port-lanes check counts only the caption and route pairs
    that changed in a slide (about 6% of a `flowchart-50` render, at most
    1.6% of any real one), checked against the full count on every real and
    generated input. (2) TRANS-19 is finished for one drawing path per
    family and less code to maintain, not for download size: removing
    `renderer.ts` saves about 1.5% of the Swimlane and Agentflow lazy
    downloads (8.3 kB of 561 and 581 kB gzip); their growth is Basalt's own
    layout, writer and paint code. `basalt/kit-cutover` does it after layer
    3, by deriving Scene, sketch and strict rendering from Basalt's drawing
    records.

52. Owner decisions of 24 December 2026, about 20:55 UTC: "1- yes 2- yes".
    (1) Library callers may ask for certification up front through a new
    public render option, `certify: true`, resolved into the request and
    left out of the request digest, so SVG, PNG and layout calls follow it.
    The lazy `layoutCertification` field stays for callers that do not ask;
    our own consumers ask up front, and a 'certificate-rerender' work count
    holds their second renders at 0 (`basalt/construct`). (2) Splitting the
    CLI into one module per command is measured and declined. On the built
    package, a stub that loads only what each command needs saves at most
    about 8% of a one-shot run on Node (only `verify` clearly, about 28 ms)
    and 8-10% on Bun, for five more entry points and 17 more package files.
    One module per family was also built and dropped: it made importing the
    library about 18% slower. The family loading already built on
    `basalt/r9-4b` stays: a plain SVG render loads 4.0 MB in place of 5.0.

53. Owner decision of 25 December 2026, about 00:05 UTC: "Yes to deleting the
    leftover C4 charge." It answers review finding R20-1 and completes
    decision 11 at the C4 cutover (layer 3): `c4MetadataCompatibilityUnits`
    and its two payments are deleted. The one real diagram whose drawing
    changes, `fixture/xmiksay-mermaid-396-c4.mmd` (every look; certificate
    and verify warnings unchanged), is approved as a reviewed G1 difference:
    the zone-2 boundary is 6 px wider, two containers move 6 px right, and
    the "Indicator lookups" caption moves off its own arrow. The corpus
    digest changes from 4bb43c9418b7690f to 941988ad53012461 with it.

54. Owner decision of 25 December 2026, about 00:45 UTC, on the one-step layout
    prototype (decision 50): "Keep it as a prototype on its branch, unmerged.
    Finish the prototype using Brandes–Köpf to see if that makes a
    difference." `basalt/direct-layout` is not merged into `basalt-backend`
    and stays off by default. The lane adds Brandes–Köpf coordinate
    assignment and reports the same measures as its earlier result, against
    both today's drawing and its own earlier result. Whether it then becomes
    a default for any scope is a further owner decision.

55. Owner direction of 25 December 2026, about 02:00 UTC, on review finding
    R21-2: "escaping and value checks seem like an obvious candidate for
    centralisation if they're really the same behaviour. They're also a good
    candidate for work that should be done at the outermost layers rather
    than repeated in the inner layers." Escaping goes through one typed
    attribute writer (strings escaped, numbers formatted, closed values typed);
    values are checked once, at admission, and not re-checked inside the
    pipeline or the writer. Where two checks differ in behaviour they are not
    merged blindly: the difference is shown first. This work also supplies the
    evidence decision 47 needs before the final scan can be revisited.
56. Owner decision of 25 December 2026, about 02:00 UTC: "Use Basalt's own
    fixed work units, changing checks.operations in receipts but not the
    SVG." The one-pass writer stops replaying the recording writer's work
    accounting and stops re-reading its own header, definitions and marker
    literals; it charges Basalt's own fixed units per mark, group and marker,
    as decision 17 did for markers. SVG stays byte-identical; the receipt
    change is recorded in the CHANGELOG.
57. Owner decision of 25 December 2026, about 02:00 UTC, from the route-stage
    study: "Start replacing the caption place-then-repair pair with one
    caption seating after routes are final, once layer 3 merges. First do all
    the ones that don't need my approval then bring me the ones that need my
    approval because the drawings have changed. Ideally we shouldn't change
    the drawings." `settleEdgeLabels` and the caption repair in
    `closeRouteContracts` become one seating step after routes are final.
    Output-neutral changes land first; any changed drawing is brought to the
    owner with renders before it lands; keeping drawings unchanged is the aim.
58. Owner decision of 25 December 2026, about 02:00 UTC: "assign the fix for
    the two refused Class diagrams as its own change after layer 3 merges."
    The two valid Class diagrams refused on `main` and Basalt alike (a
    relationship entering a namespace header; a relation label entering a
    note in a right-to-left namespace) are fixed as their own change, routing
    around the header rather than accepting the overlap.

59. Owner decision of 25 December 2026, about 09:40 UTC, answering "Shall
    the graph writer's work allowance be deleted, since it bounds no work,
    leaving the checker's own allowance as the only bound?": "yes". Review
    round 25 showed the writer writes every mark whether or not its
    allowance is spent, and the checker counts its own work from zero, so
    the allowance bounded nothing; its only effects were a clipped viewBox
    (R25-1) and a checker that starts spent. The writer's units, allowance
    and `captured` flag go; the checker's allowance is the only paint-work
    bound. Receipts of drawings large enough to have spent the writer's
    allowance are checked instead of marked unverified at once.

60. Owner decision of 25 December 2026, about 09:40 UTC, answering "Shall
    the caption step's route repair be deleted?": "yes". The channel repair
    reached through `repairRouteCaptionChannel` ran on 0 of 656 real
    diagrams; on 3,200 generated ones it rewrote a route in 332 and changed
    no quality measure (bends, clipped captions, misleading items). Caption
    seating writes captions only. The 332 generated drawings change.

61. Owner decision of 25 December 2026, about 09:40 UTC, answering "Shall a
    host that hands back an edited graph layout for drawing, whether it
    replaced parts or edited them in place, get a named error, documented as
    a breaking change in the CHANGELOG, so the old renderer can be
    deleted?": "yes". Scene lowering draws a positioned graph from Basalt's
    retained records; a layout whose nodes, edges or groups were replaced,
    or edited in place (detected by comparing with the records, about
    0.05 ms), raises `GraphLayoutNotRetainedError`. This removes a host
    ability, recorded in the CHANGELOG as a breaking change, and lets
    TRANS-19 delete the old renderer (decision 51).

62. Owner decision of 25 December 2026, about 12:45 UTC, answering "Shall
    decision 60 be withdrawn, so the caption route repair stays and only the
    deletion commit is reverted, keeping the neutral single-home step?":
    "yes". Decision 60's premise was wrong: the repair does clear captions.
    Deleting it made 19 of 1,200 generated caption-heavy drawings worse
    (caption conflicts 67 -> 84 by `eval/quality/score.ts`) and broke two
    tests on `fixture/cyclic-labelled-9.mmd`, one of which states the
    contract the repair keeps (a clear channel beside a wide caption, so
    both relationships stay traceable). The earlier evidence used short
    generated captions, where the repair never succeeded. The repair stays;
    the single caption-seating home (decision 57's neutral step) stays.
    Decision 60 is withdrawn.

63. Owner decision of 25 December 2026, about 12:45 UTC, answering "Shall
    default render receipts gain an optional public `uncertifiedLayout`
    field, present only when the drawing is uncertified, so the warning
    survives every path?": "yes". With certification computed only when
    asked (decision 45), the evidence that a drawing's final family check
    failed travels as plain receipt data (the value a certificate carries
    as `geometry`), not in a side table, so it survives JSON (the hosted
    isolate), the CLI, MCP and Code Mode (R26-2). It is a public receipt
    addition, recorded in the CHANGELOG.

64. Owner decision of 25 December 2026, about 14:05 UTC, answering "Shall
    the final SVG security scan be skipped for output our own one-pass writer
    produced, in default mode, for about 4% faster renders?": "yes". This is
    the revisit decision 47 promised once the one-pass writer landed. The
    writer escapes and checks values at the outer layer (decision 55), so
    the scan of its own bytes repeats a guarantee made by construction;
    skipping it measured 0.959 [0.957, 0.963] over all 656 real diagrams.
    Output from any other producer, strict security, and hosts that ask for
    the scan keep it. The skip must be tied to the writer's own output by
    type, not by a flag a caller can set, and the hostile-value probes must
    show no active content with the scan skipped.

65. Owner decision of 25 December 2026, about 14:05 UTC, answering "Shall
    Swimlane placement choose its candidate without routing it (routes are
    still built once, for the chosen layout), for about 19% faster Swimlane
    renders?": "yes". Placement today builds a full Flowchart routing per
    lane only to certify its first candidate; on real input every placement
    took the first candidate and every one certified. Selection may now
    differ on input where routing would have rejected the first candidate;
    the chosen layout is still routed and certified as before, and a
    changed real drawing is reported with the change.

66. Owner decision of 25 December 2026, about 14:05 UTC, answering "Shall I
    integrate `basalt/first-render-lab` into `basalt-backend` after
    construct and `kit-cutover` land, through the usual CI and review?":
    "yes". The branch (first-render speed work: one-pass route candidates,
    streamed SVG, endpoint indexing, single reads of Flowchart rows, a
    specialised default receipt path) overlaps construct and `kit-cutover`
    in the graph writer, the route graph source and `render-contract.ts`,
    so it is merged after both, with one CI run and one review round.

67. Owner decision of 25 December 2026, about 17:25 UTC, answering "Shall
    Swimlane skip the ELK layout for lanes that have no task-less group, for
    at most about 14% faster Swimlane renders, accepting that input ELK
    refuses today would draw there instead?": "yes". After decision 65,
    Swimlane's own grid places every task and task-holding group; from the
    per-lane ELK run it reads only task sizes, group title blocks and header
    heights, and the box of a group holding no task. None of the 21 real
    Swimlane diagrams has such a group, the stages after ELK resized a node
    in 0 of 82 real lane placements, and zeroing every ELK task position
    changed no real diagram (113 of 1,200 generated diagrams moved by at
    most 5e-10 px). Lane placement is about 30% of a default Swimlane render
    and the ELK call about 14% (quiet machine, three runs), so 14% is the
    ceiling. A lane with a task-less group keeps ELK. Input that ELK refuses
    today draws in such lanes instead; real drawings must not change.

    Correction of 25 December 2026, about 17:25 UTC: the generated-input
    evidence above was wrong (its generator repeated itself). Recounted on
    1,800 distinct generated diagrams: decision 65 moves 17 drawings by
    rounding only (at most 1e-9 px); decision 67 moves 41 default drawings
    by more than rounding, up to 167 px, because the old lane layout widened
    some tasks to match a peer beside them in ELK positions that Swimlane
    then discards; without ELK each task keeps its own size. Real drawings:
    0 of 21 change for either decision. One generated diagram now certifies
    where strict refused it; none is newly refused. The default Swimlane
    render is 24-30% faster (lanes without task-less groups also skip route
    extraction and the placement stages). The owner was asked to confirm
    decision 67 again on this evidence.

68. Owner decision of 25 December 2026, about 20:35 UTC, answering "Shall
    decision 64 be withdrawn and basalt/scan-skip left unmerged?": "yes".
    Decision 64 is withdrawn. Its premise was wrong: the 0.959 came from a
    prototype that skipped the scan for every producer. Built as decided, for
    the one-pass writer's own output only, the scan costs about 1-2% of
    Flowchart and State render time and the saving is not measurable
    (1.0076 [0.9954, 1.0237] against A/A 0.9998). The final scan stays on
    every render (decision 47 stands); basalt/scan-skip stays unmerged. It may
    be revisited only with a measured gain.

69. Owner decision of 25 December 2026, about 20:35 UTC, answering "Does
    basalt/direct-render-lab replace basalt/first-render-lab under decision
    66?": "yes". The integrator integrates basalt/direct-render-lab instead,
    after construct and kit-cutover (both merged): first list which
    first-render-lab commits it does not carry and time both labs against
    their own bases; an omitted idea that carries a measurable share of the
    gain goes back to the owner rather than merging both. One CI run and one
    review round, judged on payload (G8) as well as speed.

70. Owner decision of 25 December 2026, about 20:35 UTC, answering "Does
    your yes to decision 67 stand on the corrected evidence?": "yes".
    Decision 67 stands as corrected above: 0 of 21 real Swimlane drawings
    change; 41 of 1,800 generated drawings lose a width match to a
    neighbouring task (up to 167 px); default Swimlane renders 24-30% faster.

71. Owner decision of 25 December 2026, about 22:15 UTC, answering "Shall
    I pull forward deleting the old Flowchart and State painter (TRANS-19),
    so later checks compare against stored baselines instead of the old
    pipeline?": "yes". This brings part of stage A3 forward for Flowchart
    and State only.
    - **Scope.** Basalt serves every consumer of a Flowchart or State
      layout that `src/renderer.ts` still serves (Scene, sketch looks,
      `layoutSafety: 'strict'`, layout JSON, `verify`, PNG, terminal
      where it reads the positioned layout), drawn from Basalt's own rows
      as Swimlane and Agentflow are (decisions 51 and 61). Then the old
      Flowchart and State layout and `renderer.ts`'s graph painter are
      deleted, with the `'current'` graph-kit selection for these two
      families, in the same change (§4.4). TRANS-19 ends; TRANS-18 is
      updated.
    - **Comparisons after deletion.** The last revision with the old path is
      pinned as the reference. G1a and G1b compare against its stored
      outputs (corpus digest and the G1b renders); G7 times Basalt against
      that revision loaded as a second copy in the same process, as the
      performance watch already loads its base tree; G2 tests that select
      `'current'` are removed or point at the stored outputs.
    - **Judged on.** No real diagram's SVG, terminal output, certificate or
      receipt changes in any look; the Flowchart and State lazy and
      synchronous payloads shrink (the change is expected to be the largest
      payload reduction available); heap and speed no worse.

72. Owner decision of 25 December 2026, about 22:15 UTC, answering "Shall
    I run G5 on Trident and write the A1 ratio report now, as the evidence
    for reconsidering the 23 held families?": "yes". The timing machine
    runs §5.2's collection for the current `basalt-backend` head on one
    quiet machine (completions, Drawing Correctness, Fidelity, warm median
    per family, Mermaid 13 and Pele included), against the baseline
    candidate's counts in Trident's `results/basalt/README.md`. The
    integrator then writes §9's A1 report: Flowchart's and State's ratios
    to Mermaid 13 and to the pre-Basalt pipeline, G1-G8 with dates, and
    where the remaining time goes, as the evidence for decision 38 step 3.

73. Owner decision of 26 December 2026, about 01:45 UTC, answering "Shall I
    merge the port with the five fast paths deleted, accepting its remaining
    download growth, once CI passes on this head?": "yes". The direct-render
    port (decision 69) merges at `basalt/construct` `d48279711` with
    Swimlane placement once its CI passes. Its review round 30 fixes delete
    the second source reader, the parser row shortcut and regex, the row
    pre-check, the compiled caption query and the second text writer: none
    alone carried a gain beyond A/A noise, together about 2.5% of Flowchart
    and State first-render time, given up for one path per rule (decisions 8
    and 9). The remaining download growth (about +3.6 KB gzip for Flowchart
    and State before the deletions) is accepted; 35 more real Flowchart and
    State diagrams no longer download the 66 KB ELK chunk.

74. Owner decision of 26 December 2026, about 01:45 UTC, answering "Shall
    the 23 held families stay held, with the next work aimed at the shared
    per-render overhead every family pays?": "yes". This is decision 38 step
    3, on the A1 report (§9): the held families are 1.5–5× Mermaid 13 on
    first render with layouts far simpler than a graph's, so their cost is
    not in layout. The next speed work is the stages every family pays
    (source reading, parse, request and receipt admission, text, writing,
    layout check, final scan), measured per family, output unchanged;
    anything touching decisions 45–47 goes back to the owner.

75. Owner direction of 26 December 2026, about 02:00 UTC: three
    architectural investigations at once, plus one on dependencies. "The
    10× opportunity requires redesigning the entire rendering pipeline."
    1. Unified geometry and routing: solve attachment order, lane
       allocation, marker clearance and caption space together before
       geometry is committed, and find whether the corrective traversals
       after it can be removed.
    2. Direct source-to-drawing production: remove intermediate
       representations and repeated traversal.
    3. Construction-time correctness evidence: keep the guarantees while
       reducing retrospective inspection.
    4. Dependencies: whether better alternatives or configurations exist
       (ELK and the others).
    These are investigations: each reports a design, its measured or
    estimated gain on real diagrams, what drawings it would change, and the
    smallest experiment that would settle it. A design that changes
    geometry, or relaxes decisions 45–47 (certification, admission, the
    final scan), comes back to the owner before any implementation; §9's
    Phase B rule (real-diagram evidence under `diagram-quality.md`) applies.

**76. The performance programme (26 December).** The owner set the target: approach Pele's
first-render performance on the 217 real Flowchart and State diagrams (corpus sha256
`314a9b28…`, verified) without giving up correctness, quality, determinism, security or
supported functionality, reconsidering architecture, inherited decisions and the order of
operations. Every investigation states its contribution to the whole render and its zero-time
ceiling before implementation. The owner asked for the plan-table round-trip test now, and for
workstreams A (historical pass audit), B (integrated geometry prototype), C (hierarchy and
candidate selection), D (structural eligibility and small diagrams), E (parser, normalization,
text), F (direct SVG writer), G (correctness architecture) and H (independent performance and
quality authority), plus integration, run in waves. Work is on experimental branches;
behaviour-preserving changes need identical output, and geometry changes need the full quality
comparison and galleries. Forbidden: caching first-render answers, fixture identity, dropping
content or guarantees, relaxing thresholds, silently disabling certification, moving work
outside the timer. Decision 75's rule stands for merging: a change to geometry, or to
decisions 45–47, comes back to the owner. The engineering log is
`docs/project/basalt-perf-programme.md`.

**77. ER: do better before it merges (26 December).** The ER cutover (`basalt/kit-cutover`
e9dafdef8) passed its CI pass with identical output, but against its parent 5ba757a3d it
renders about 3% slower on repeats and downloads +6.8 KB gzip for ER and +4.1 KB for Block.
The owner asked for a better result before the merge: the lane finds where the new ER path
spends the extra time and bytes and removes it, with output unchanged; the owner's earlier
rule (no slower than `da600fbee`) still holds.

**78. Decision 71 extends to the old Flowchart/State layout and the gates (26 December).**
The owner approved deleting the old Flowchart/State layout orchestration (layoutGraphSync's
Flowchart/State path, the passes only it reaches, the per-stage parity tools) with the
painter, and moving the gates that compared against it (G1a, G1b and the heap gate) to a
pinned reference revision, `5ba757a3d`, fetched and built from that revision in the job (no
cache action; the integrator's first wording said cached), with no outputs committed; a failed
fetch fails the gate. The tests that lose their subject go; checks of live code keep a direct test.

**79. G's narrower final check (26 December).** When candidate certification already covered
a Flowchart or State layout, the final family check folds the stored layout instead of
copying the projection; titled or uncertified diagrams keep the complete check. Approved by
the owner under decisions 45-47. Correction (integrator, same day): the record above first
said a defect written after selection "is then caught by the paint certificate when one is
asked for". Fault injection on the CI pass showed that false for edges: an edge label or
edge end moved off the canvas after selection drew, and `certify: true` passed, because the
SVG writer enlarges the viewBox to hold the stray ink; a node of negative width drew with a
failed certificate where the base refused. No real or generated diagram triggers it. The
integrator is keeping the base's refusal for these (route points, edge-label boxes and node
boxes stay in the short check) before the merge, and reports the cost; the paint
certificate measuring against the enlarged canvas is reported to the owner separately. With route, edge-label and
node-box checks restored, the integration machine's four-build twin timing gave 0.989-0.992
(about 1%, outside the A/A band), but a node written outside its group after selection is
still missed: `layoutSafety: 'strict'` refuses it on the base and draws it with the check (four
planted cases; verify still reports GROUP_BREACH). The integrator held the check out of batch
8, which carries only the R33-1/R33-2 fixes, and put the remaining choice to the owner.

**80. The routing geometry experiment (26 December).** The owner authorised the experiment
on the two pieces planning alone cannot reach (perf log row 12): the whole-diagram fixed
point of bundling and route contracts that settles Z routes, and caption seats (121 moved
after placement). It runs on a branch with the full quality comparison and galleries;
merging geometry still comes back to the owner (decision 75).

**81. Style values read right at the source (26 December).** The owner approved Venn's unquoted
`stroke-width:3px` drawing as the quoted form does (one decision-46 matrix cell, refused to
drawn), and asked for the root cause to be fixed, with every other place making the same
mistake, and the consequences checked: a reader that rebuilds a value from tokens and leaves a
later stage to refuse what it rebuilt is the mistake. The aim is correctness by construction:
read and admit a value once, where it is read, so later stages need no second check or repair.
A change that makes a drawn input refused comes back to the owner.

**82. The heap gate fits the plateau (26 December).** The owner approved starting the heap gate's
fit at render 900, with the run long enough (about 1,500 renders) to fit 600 renders of
plateau, keeping the 5 KB limit.

**83. A design for the caches (26 December).** The owner asked for a sensible and performant
approach to the many caches in Agentic Mermaid and Basalt, checking that their interactions make
renders better rather than worse (first render, repeat render and memory). Investigation and
prototype first; the existing caches stay as they are until the owner has the design.

**84. Planner-native route proofs (26 December).** The owner authorised a prototype of route
proofs the planner can make from what it knows during construction (row 15's next step). It
runs on a branch with the full quality comparison; merging geometry still comes back to the
owner (decision 75).

**85. Decision 79 withdrawn (26 December).** The owner dropped G's narrower final check: every
check the short path skipped was one a write after selection could defeat, and the version that
kept the edge and node checks still drew a node outside its group under strict layout safety,
for about 1%. The final family check stays complete.

**86. Where the programme spends its effort (26 December).** The owner set six directions:
(1) concentrate on the 117 expensive diagrams (those that run the solver); further gains on
trivial diagrams have diminishing aggregate returns; (2) attack the eight dual-candidate
diagrams: shared intermediate representations, reusable computation and safe early
termination; (3) make routing eliminate downstream work, judged by total CPU including
certification, fallback and repair; route rewrite counts are secondary; (4) keep the 23
deferred families on hold and solve the shared architectural problem first (decision 74);
(5) integration hygiene: remove the withdrawn batch-8 shortcut, correct the misleading routing
stage observer, refresh the stale progress document; (6) keep publishing negative results in
the engineering log.

**87. Answers to the open questions with clear answers (26 December).** The owner said yes to:
(1) G7 compares Flowchart and State with the pinned reference `5ba757a3d` (decision 78's
reference), timed in one process with an in-run A/A control, keeping its interval and its count
of diagrams beyond the A/A band; (2) Venn `stroke-width:1e7` on a text node is refused, as its
quoted form always was (batch 9); (3) Gantt's `todayMarker` values are admitted at read
whatever the date; (4) Block and Requirement merge admitted style records instead of re-joining
and re-reading text, removing their layout re-check; (5) once ER is merged, the `basalt` unit
mode is removed from CI, local checks and the code (it now runs what the default run does);
(6) once ER is merged, ER's Phase A compatibility work charges are deleted as decision 11
requires, the changed work-limit outcomes coming to the owner as a reviewed difference;
(7) from the cache design (decision 83, perf log row 16): adopt its rules 1-6, delete the
normalized-source store, bound the PNG font caches, and resolve one palette record per request
after the style lane lands. Still open: whether an invalid style value that applies to nothing
drawn refuses the render (with `font-size` on space blocks and ER's width fallback), output-cache
admission, the config-warning store, and cross-candidate `LayerReuse` (with the dual-candidate
investigation).

The cache design's rules 1-6, as adopted in (7) (perf log row 16; recorded here because the
design report was not tracked):
1. Across renders, keep only work derived from constants, theme and options, in bounded stores
   each shown to pay on the 117 solver diagrams with twin builds. Diagram content crosses renders
   only in the output cache.
2. Work repeated within a render is request-scoped (`RequestLocalMap`) or held by its owning
   object; a cache whose hits are all within one render must not outlive it.
3. A store whose key costs about what it saves is deleted, not tuned. No new store without an
   off-arm measurement.
4. Prefer construction to lookup: resolve one palette record per request (colours, variables,
   resolutions, colour phase, inked tones, markers) and pass it to the writers; keep records in
   one LRU by palette value with coherent eviction.
5. Constants are built lazily inside the timer (the default-shell pattern), never at import.
6. Order independence is checked mechanically: all-off and shuffled-order digests over the looks
   matrix.

**88. LayerReuse goes; the integrator answers the clear open questions (26 December).** The
owner approved deleting the cross-candidate `LayerReuse` (ELK layering reused between
placement candidates): two measurements found it buys nothing (cache design: 0.981 with it
off on the 117 solver diagrams; dual-candidate study: no safe reuse), and output is the same
without it. The owner asked the integrator to choose the open questions that have an obvious
answer, and the integrator chose: (1) G7(b) is read as its text says, no slower than the
reference beyond the A/A band; at about 1.01 with as many diagrams beyond the band as the
self-against-self control, it passes, and neither the validator handoff is reworked nor
R31-1's hand-written sums restored for the remaining 1%; (2) the output-cache cost split
(admission on second sight) and the config-warning store are measured before any change;
(3) the dual-candidate early stop stays unmerged on its branch; (4) the next route-proofs
round plans the 46 declined routes natively and explains mermaid-5060 before
skip-with-construction is brought for adoption (adoption changes geometry and goes to the
owner, decision 75); (5) `verify`'s layout-uncertified targets and certificate issues name
an edge by the id the SVG, layout JSON and ASCII use, as one small batch, since our surfaces
disagreeing is an invariant bug; (6) the two-hourly perf check adds the repeat-render
comparison against the reference (`cold.mjs paired warm corpus`). Left with the owner: how
an invalid style value that applies to nothing drawn is treated.

**89. The owner's yeses of 26 December, about 23:55 UTC ("Yes to all, fix pele-3 first").**
(1) ER's compatibility work charges are deleted with the limit outcomes the ER lane listed:
no real diagram changes; over 7,224 generated ER sizes, 62 refused at the route work limit now
draw and 8 still-refused ones change from the label limit to the route limit (decision 87,
item 6). (2) Planner-native route proofs: the next round fixes pele-3 (its under-title runs and
crossings, its certification downgrade and its second render) before adoption of
skip-with-construction comes back to the owner (decision 75). (3) The construct lane's two
decision-88 branches (`basalt/layer-reuse`, `basalt/edge-names`) are pushed. (4) The internal
'current' graph-kit selection and its unit mode are removed; one focused test keeps the
agreement of Basalt's staged SVG writer and the Scene drawing over the real diagrams, since
both stay live. (5) An authored style value Agentic Mermaid cannot use is refused in every
output when it applies to something drawn, and drawn with a `verify` warning when it applies
to nothing drawn (an unused `classDef`, a style for a missing node, `font-size` on a space
block); ER's width fallback refuses as before. (6) Edges without an author's id are named one
way across SVG, certificates, layout JSON, ASCII and `verify`.

**90. The owner's yeses of 27 December, about 02:00 UTC ("Yes to all 3").** (1) Two
typed-editing defects the real-usage benchmark found on real diagrams are fixed, each with a
regression test at its owning boundary: an added Class member such as `+status: String` is
written as `Name : +status: String`, which Mermaid 12.2.0 and 13 reject (the block form
parses), and Gantt diagrams with `dateFormat HH:mm` (`gantt.md#4`, `#5`) refuse every typed
edit. (2) Planner-native route proofs get one more round before adoption returns to the owner:
merge batch 10 and re-qualify, then make the plan merge a fan's ends only where it can prove
the shared trunk clear, as the house bundler does (pele-100, v13-674, mermaid-rs-renderer-29).
(3) The construct lane's `basalt/layer-reuse` and `basalt/edge-names` are pushed (the lane
asks the owner in its own session).

**91. The owner's instruction of 27 December, about 14:00 UTC ("Fix the Mindmap reader as part
of our strategy of correctness by construction").** Our Mindmap reader refuses the writer's own
output for a quoted label ending in a backslash: `root((a)\)` is written `root("(a)\")`, which
Mermaid 12.2.0 reads as a rounded node labelled `(a)\`, but our reader takes `\"` as an escape
and never closes the quote (review round 42, R42-1). The fix gives the reader and writer one
definition of a quoted label (Mermaid's: a quote, any characters but a quote, a quote; the writer
already encodes a literal quote as an entity), so what the writer emits reads back by
construction rather than by a round-trip check.

**92. The owner's acceptance of 27 December, about 14:00 UTC ("I accept your recommendations"),
of the integrator's recommendations then open.** (1) The agent-step fix (`basalt/agent-step`:
`verify` keeps its SVG and layout in the output cache only inside a keeping scope opened by the
library, MCP and local Code Mode surfaces) is merged once CI machine 2 qualifies it, and decision
21's consequence is amended at that merge. (2) Caching positioned layouts for Code Mode is not
studied again. (3) The local MCP render child no longer gives false `RENDER_MEMORY_LIMIT`
refusals after many calls (also on Main), for example by retiring the child between calls when
its RSS is high. (4) R38-2, option A: ER's `chargeInkSort` is deleted and comparisons alone are
charged; 594 generated ER sizes go from refused to drawn, 373 change limit name, none go from
drawn to refused, real diagrams unchanged. (5) G8 gains a ceiling on sequential download levels
per family. (6) State pages, and only those, fetch ELK early. (7) Planner-native route proofs stay
unmerged on their branch and stop. (8) Decision 87 item 7 is amended: the normalized-source store
is kept (deleting it makes exact repeats 3.29x slower, 9.67x with their own configuration, and
rule 3 keeps a store that pays), and the palette record is the small version, folding
`resolvedColorsCache` into the existing palette record (palette lookups are 0.08% of default
render time, so the full record would only simplify). (9) `am verify` verifies the source text,
as MCP `verify` does, so the verify surfaces agree. (10) Block's reader and renderer agree on a
`;` after the `block` header (the renderer draws a block named `;`, the typed parser drops it),
following Mermaid 12.2.0's reading. (11) `classDef default` styles every node in Flowchart, State
and Agentflow, as in Mermaid, once confirmed against Mermaid 12.2.0
(`eval/layout-compare/fixtures/mermaid-6131.mmd` uses it). (12) The Gantt today-marker's three
numeric properties are admitted by one checker (`validatePaint`) instead of the character
sanitizer first: `stroke-width:-2`, `opacity:0.5!`, `stroke-dasharray:5 5 !` and
`stroke-width:3px!important` become refusals, and `opacity:.5` and `stroke-width:+2` draw as in
Mermaid. (13) Not done: families do not refuse more style values once used than they do today
(a used `font-weight:heavy` still draws without it), and marker values the safety filter strips
stay dropped with a warning. The construct lane's pushes still need the owner's yes in that
lane's own session.

**93. How the lanes, review and measurement work together (owner, 27 December, about
21:00 UTC: "Do all 7 suggestions").** The integrator listed seven changes after review
rounds 41-43 each found defects in work merged hours earlier, a lane's checks missed a
Mindmap content loss that a generated-input differential found, a finished fix waited on
one CI machine's serial queue, and two of the integrator's own recommendations rested on
unchecked premises. Adopted:
1. A lane change to how a family's source is read or written is reviewed on the lane head
   before it merges; the scheduled round then covers what merged since.
2. Such a lane runs `eval/basalt/ci/reader-diff.ts` (base `origin/basalt-backend`,
   candidate its head; generated mutations of real diagrams, checked against Mermaid
   12.2.0) before pushing and reports each invariant class with its count.
3. A candidate merges once its correctness checks pass on the exact head offered: the
   full unit suite and the answer-equality sets. Call-order and other timing runs follow
   the merge as confirmation, and a timing that fails reverts it. (On 27 December the
   agent-step candidate failed its unit suite, so it is held regardless.)
4. The timing machine publishes its results to a results-only branch, as the perf check
   does; a remote session's new branch still needs the owner's yes typed in that session.
5. Before putting a recommendation to the owner, the integrator checks any Mermaid premise
   against the pinned 12.2.0 reference and the recommendation against the open decisions,
   and updates "Resume here" in the progress log at every merge.
6. Rules and choices that bind a lane live in the repository (this plan, the lane rules,
   the review log); a message names the file and commit, and the lane's report quotes the
   commit it read.
7. The hourly watch reads each lane's state (active, waiting for CI, done, held), so a
   finished or waiting lane is not reported stale or dead; the expected corpus digest lives
   once, as `FROZEN` in `eval/basalt/ci/lane-check.sh`, and a change meant to alter output
   updates it in the same commit, naming the real diagrams that changed.

**94. The open questions with obvious answers (owner, 28 December, about 03:00 UTC: "Are
there any obvious correct answers? If so choose them").** The integrator chose those that
follow from CLAUDE.md's rules or an earlier decision, after checking each Mermaid premise
against the pinned 12.2.0 source (`1fb7869866dd`):
1. `classDef default` stays in State, with the `verify` warning that Mermaid 12.2.0 rejects
   the line there (write strictly, read generously, warn); this is the current behaviour.
2. Use Case takes `classDef default` as Mermaid 12.2.0 does: `usecaseDb.ts` applies
   `default` before a node's own classes.
3. Withdrawn (premise wrong; corrected the same hour): the safety filter no longer exists.
   6f2b51e0d removed it under 92(12), so `calc(...)`, `-5px` and quoted today-marker values
   are refused, like `stroke-width:-2`, and 92(13)'s "stay dropped" no longer describes the
   code. Today's behaviour (refuse, per 92(12)) stands until the owner chooses between it and
   dropping every undrawable marker value with a warning.
4. The silent style-line losses (Requirement `style` and `class`, ER `class`, Swimlane and
   Agentflow `linkStyle` past the last link; 0 of 656 real diagrams) are fixed as one change:
   silent content loss is an invariant break whatever the input.
5. The invariant breaks `reader-diff` found on generated input are fixed as one change at
   their owning readers and writers: Treeview writer output Mermaid rejects, the Mindmap
   multi-line markdown label our reader refuses after writing, the Agentflow round trip that
   changes the diagram, the Swimlane `classDef` the renderer draws and the typed parse
   refuses, and the Agentflow renderer's TypeError on a broken `flow` header. The 86 Mermaid
   rejections drawn without a warning are counted by cause first (no code until counted);
   Block reading a trailing `%%` as a comment, where Mermaid reads two blocks, is recorded in
   `docs/project/divergences.md`.
6. Basalt's internal invariant failures throw one engine error class that the error-origin
   rule attributes to the engine, so `verify` reports `INTERNAL_ERROR` rather than blaming
   the source (R46-1; no real diagram or generated mutant reaches one today).
7. The perf check re-times each diagram it flags beyond the A/A band with 40 rounds before
   counting it (27 December: `mermaid-6337` flagged at 1.12 twice, 0.86 on 40 rounds).
8. After agent-step merges, a lane profiles the agent step that reads both receipts (Node
   real-usage: 0.91 of Main's speed, Architecture 0.67, State 0.76).
Left with the owner: whether `verify` keeps its second drawing (about 10% of a `verify` on
its own) or the Scene validator charges both byte budgets (which would refuse hand-drawn and
strict-safety renders at the limit that draw today); the integrator's recommendation is a
third way, `verify` reporting the refusal its ordinary drawing already finds, so `verify`
and the render agree at no new cost. The owner's yes in the construct lane's and the timing
machine's own sessions is still needed for their pushes.

**95. The owner's yeses of 28 December, about 10:00 UTC ("Yes to the timing machine" and "Yes,
record them and assign them").** (1) The timing machine may push later timing runs to
`basalt-timing-results` without asking each time: results files only, that branch only, no
force-push. (2) `verify` draws once (option C): the drawing `verify` makes is charged every
budget the ordinary drawing is, so it is the ordinary drawing, and the second drawing added by
`f3a8bc2fe` to decide whether verify may keep its outputs is deleted. Evidence: over the 656
real diagrams, `verify` alone went from 1.02 to 1.15 of the pre-merge base at `f3a8bc2fe` and
nowhere else, and is level with keeping off; the commit adds 655 ordinary drawings to `verify`,
the both-receipts step and local Code Mode. Where the ordinary drawing would refuse, `verify`
reports that refusal. (3) An ER declaration or relationship naming a subgraph is the subgraph,
as Mermaid reads it; attributes on such a declaration are reported, not drawn (as merged at
`21c793e97`). (4) Swimlane and AgentFlow report source Mermaid 12.2.0 rejects with
`UNSUPPORTED_SYNTAX`, using each family's own Mermaid grammar, checked against the pinned
reference, not Flowchart's rules (AgentFlow's lexer reads `%%` and `%` differently). (5)
Byte-bounded lazy certification waits for the decision 94(8) profile; no prototype before it.
(6) `verify` reports an ER name `accTitle` or `accDescr` written unquoted, which Mermaid
rejects. The today-marker stays as decision 92(12) left it.

**96. The scene-assertion switch keeps Basalt's writer (owner, 28 December, about 22:00 UTC:
"Correct", to the integrator's answer on R61-2).** With the test-only switch
`AGENTIC_MERMAID_SCENE_ASSERTIONS=1`, Flowchart and State keep drawing through Basalt's writer.
The switch exists to check scenes on the path that ships; the R61-2 defect (verify kept an SVG
the writer refuses) is closed because verify keeps nothing while scenes are checked, and with
the switch on every answer matched the base, certificates included (CI machine 2, 28 December).

**97. Which held families move to Basalt, and the remaining work (owner, 28 December, about
22:15 UTC: "Would any of these families be faster if they were on Basalt? If so make the
switch. Finish the rest of the work and plug in your own answers whenever there's an obvious
correct answer.").** (1) Only Requirement of the 23 held families lays out through ELK layered
(`src/requirement/layout.ts`), the path Basalt's graph kit replaced for Class and ER; over its
9 real diagrams, cold, layout is 40.7% of a render and ELK 24.7%. It is ported to Basalt with
today's geometry, and switches by default only if the twinned timing interval is below 1.00
with no diagram beyond the A/A band and payload inside the G8 ceilings; otherwise the negative
result goes to the programme log. The other 22 have no graph layout for Basalt to replace and
stay held under decision 74; shared-stage gains reach them anyway. (2) Integrator's answers:
byte-bounded lazy certification (95(5)) is not prototyped: the decision 94(8) profile put the
whole verify, receipts and Code Mode slowdown on verify keeping, which decision 95(2) removed
(receipts 1.009 [0.96, 1.06] of Main afterwards), with certification counts unchanged, and paint
certification is at most 0.1% of a cold Class or ER render; it returns only if a profile shows
certification costing a real step. The deferred findings that are not invariant breaks
(Flowchart `end.x`/`end%%`, Flowchart and Swimlane quote pairing, Swimlane `end%% c`, Journey
`taskFontSize`, `mermaid-ascii-56`, ER packing) stay deferred under the real-input rule. G5/G6
run on the timing machine; the real-usage harness times every MCP step. Merging `basalt-backend`
into `main` is the owner's call. Outcome of (1), 28 December: no switch. Over the 9 real
diagrams layout is 40.5% of a cold render (layered kernel 75% of the ELK stage, its JSON
boundary 17%); a port that keeps today's geometry still runs the kernel, measures the text and
draws the same thing, so it could remove at most the JSON boundary, about 4% of a render, below
the twin harness's resolution, and ER's identical-output port measured 1.03 at cutover. So
none of the 23 held families would be faster on Basalt (programme log row 23).
Correction, 29 December about 02:30 UTC: the answer in (2) on byte-bounded lazy certification
is withdrawn. Its premise missed that reading a receipt's certificate draws the diagram again
(`certificateOnRequest` in `src/graphical-render.ts`, decision 45): in the timing machine's
real-usage run (`basalt-timing-results` `44324fb`, `ceb80ef4b` against Main `78dc57487`) the
library step with both receipts serialized is 0.95 [0.93, 0.96] of Main in geomean and 0.82 in
summed time (Architecture 0.69, State 0.78, C4 0.79, Flowchart 0.84), local Code Mode with
receipts 0.94 and 0.85, while every lane that does not read receipts is faster than Main; the
integrator's profile shows layout and drawing running again inside the serialization, with
certification itself 0.2-1.3 ms. Decision 95(5) stands as the owner left it, now with its
profile; whether to build it goes back to the owner (decisions 45-47).

**98. Lazy certification from retained geometry, and the drawing-stage profile (owner, 29
December, about 09:55 UTC: "Yes to 1 and 2").** (1) Byte-bounded lazy certification (95(5)) is
prototyped. Today reading a receipt's certificate draws the diagram again (`certificateOnRequest`
in `src/graphical-render.ts`), so code that reads both receipts is 0.95 [0.93, 0.96] of Main in
geomean and 0.82 in summed time (`basalt-timing-results` `44324fb`). The first render keeps the
geometry certification reads, up to a byte bound, and the certificate is computed from it on first
read; past the bound it draws again, as today. Decision 45 stands: a render that does not ask
computes no certificate. Contract: every certificate and receipt is byte-identical to today's, on
the real diagrams and the CI machine's sets; a plain render is no slower and keeps no more memory
after it returns than the bound allows; receipt reading is timed against Main on the real-usage
lanes. It is built on its own branch and merges only after a review round and those measurements.
(2) A read-only CPU profile of the drawing stage over the real diagrams of the 23 held families
(decision 74): a ranked list of where drawing time goes, shared stages separated from
family-specific ones; no code change.

**99. Shared drawing wins from the decision 98(2) profile (owner, 29 December, about 10:35 UTC:
"1- yes").** Over the 252 real diagrams of the 23 held families, drawing is 46% of a cold render,
88% of it in shared code and 6% family-specific. Six behaviour-preserving changes are built on one
branch, one commit each: (1) mark fields by plain assignment, spread fields without allocated
descriptors, text marks visited without a rest copy (`src/scene/marks.ts`); (2) a group's opening
tag parsed once and shared by the inert check and both identity readers, with constant regular
expressions (`identity.ts`, `group-emission.ts`, `direct-drawing.ts`); (3) the `<svg>` opening tag
parsed once for canonical order and the paint header; (4) colour: a bounded palette cache keyed by
count, accent and background, and per-drawing memos for contrast and paint parsing; (5) the font
stack split memoised; (6) the text writer given its flags instead of re-parsing its own attributes.
Profile estimate 10-14% of drawing, about 5-6% of a cold render for these families; shared, so the
Basalt families gain too. Each commit keeps output byte-identical (digest `ea5180c20df5db26`) and
is kept only if twin timing shows a gain; the exact UTF-8 budget on trusted marks is not changed.
Merges after a review round.

**100. The contrast cache lives across renders; the second layout is investigated (owner, 29 December,
about 19:15 UTC: "Yes to 1 and 2").** (1) Decision 99(4)'s per-drawing contrast memo is replaced by
the bounded cache built on `basalt/drawing-wins`: 512 entries, keys up to 192 characters, pure values,
shared across renders in one process. Measured on the 23 held families' real diagrams (review round
73): contrast is asked about once per render and 6% of asks repeat within one render, so a per-drawing
memo saves almost nothing; across renders the contrast cache saves about 1% of a warm pass and the
palette cache about 0.7%. CI machine 2 found every answer equal to the base in any theme order, and
caught planted key faults. `basalt/drawing-wins` merges with this cache. (2) A read-only investigation
finds why `layoutMermaidWithReceipt` lays a diagram out again after an SVG render of the same source,
and what Main reuses there; it reports before anything is changed, and any new store or change of
direction comes back to the owner.

**101. The late-certificate keep rule is a fitted estimate (owner, 29 December, about 22:35 UTC:
"5- yes").** Lazy certification's 1 MiB limit (decision 98(1)) is an estimate fitted to measured
kept heap, not a guaranteed bound; four fixes in a row (R72-1, R73-1, R73-2, R74-1) each closed one
generated case and opened another, while no real diagram came near it and every certificate stayed
correct. It is refitted once more, against CI machine 2's sweep of diagram shapes at the largest size
the rule keeps; after that it is refitted only when a real diagram (contributing/diagram-quality.md
§1) keeps more than the limit. Generated inputs that exceed it are recorded, not fixed.

**102. Two follow-ups from an outside review (owner, 29 December, about 22:55 UTC: "2= yes",
"3= yes").** (1) A read-only measurement of the verify-first workflow (verify, then SVG and
layout receipts) on the real diagrams: layouts solved, time and kept memory per step, against
Main. (2) A prototype of staged-writer replay for Flowchart, State, Agentflow and Swimlane:
certify or answer a repeated layout from the writer's retained route rows instead of solving it
again, with the certificate still computed from the replayed rows. It stays on its own branch,
unmerged, until it shows a CPU gain with bounded kept memory; a store that lives across requests
goes to the owner first (decision 21).

**103. Measure before the second-layout options; the Class follow-ups (owner, 29 December, about
23:05 UTC: "1- do the measurement", "2- yes", "5- yes").** (1) Option A (the SVG render also
writes the layout JSON, with its certificate, into the existing output cache for Architecture, C4,
ER, Class and Sequence): measure first what projecting the layout costs renders that only ask for
SVG; building it is a later owner decision. (2) Option B (the layout call skips its own typed parse
when regions, actions and debug are not asked and the family is known): measure the gain, and build
it only if the gain is clear beyond the A/A band and every error message stays the same. (3) After
TRANS-11 merges, one lane fixes the three Class findings its lane reported: the shared paint check
misses a marker fill covering another marker's stroke at line width 2.6; square bends at line width
2.6 or more refuse `classDiagram.md#14` even under report layout safety; the strict refusal says
"failed" for an unverified certificate.

**104. Verify on the sketch backends, verify's certificate on its cache entries, option B and PR
#646 (owner, 30 December, about 01:45 UTC: "1- yes", "2- yes", "3- yes", "6- yes").** (1) R77-2:
verify reports a failed, drawable paint certificate on the built-in rough and hybrid backends as it
does on the default one; first count the real diagrams under the sketch looks it turns from ok to
failed. The duplicate LAYOUT_UNCERTIFIED warning for one Class marker cover goes in the same change.
(2) An output-cache entry that verify writes carries verify's finished certificate, so a later
receipt read reuses it instead of laying the diagram out again; it stores a certificate, not
geometry (decision 21 holds). Only where the certificate equals what the read would compute (1,056
of the 1,310 repeated layouts in the verify-first workflow; the staged writers' SVG certificates
differ). (3) Option B as "parse only after the layout fails": the layout call skips its own typed
parse unless regions, actions or debug are asked, and parses only to report a failure, so every
message stays the SVG call's; the layout call then also draws the five test sources the SVG call
draws and it refused. (4) Port PR #646 (layout-hint ranks) onto basalt-backend with its tests, and
check its three bugs are fixed on Basalt.

**105. #636 is fixed in Basalt before the PR into main (owner, 30 December, about 02:10 UTC:
"4- fix it in Basalt").** Directed subgraphs sprawl (#636; `frankenmermaid-14` is 6449×2196 on
basalt-backend against 6182×2180 on main) is a Flowchart layout defect on a real diagram, and Basalt
owns Flowchart layout, so it is fixed there as a lane; the PR into main waits for it, and the
correctness and speed checks are rerun once on the head that includes it.

**106. Staged-writer repeats, error alignment, and #636's second example (owner, 30 December, about
04:05 UTC: "3- yes / 5- yes / 6- investigate more").** (3) Of the 2,119 receipt reads that still draw
again after verify (Flowchart 1,448, State 333, Swimlane 189, Agentflow 144), the first step is to find
why the staged writers' certificate and verify's differ (on every real staged-family diagram they differ
only in `checks.operations`) and whether making them agree lets the output cache serve verify's
certificate for those families without storing geometry; a placement-reuse prototype only if that fails.
(5) The layout call gives the SVG call's error class and message for every source both refuse, the typed
parse detects a header as the request's resolution does (R82-1), and an invalid layout hint reaches the
layout call unwrapped; a "surfaces disagree" invariant, so it needs no real-input count. (6) Before the
#636 fix merges, investigate `rs-renderer#152` (a turned group in an LR chart: 8 crossings, and the fix
adds a shared run) and what fixing it would take; whether #636 closes with the PR into main is decided on
that evidence.

**107. Options A and C are dropped (owner, 30 December, about 04:25 UTC: "Yes to 1 and 2").** Neither
is built; both stay recorded with their measurements, to revisit only on evidence from real usage.
Option A (the SVG render of Architecture, C4, ER, Class and Sequence also stores its layout in the
output cache) costs every SVG-only render of those families 1.034 [1.025, 1.043] to save 10% only when
a layout call follows, and the stored layout has no certificate; verify's cache entries (decision
104(2)) give the larger saving where repeats happen, and option B removed the second parse. Option C
(a `layout` field on `renderMermaidWithActions`) would add public API that returns no receipts or
certificates and, for Flowchart and State, a layout different from `layoutMermaidWithReceipt`'s, so two
surfaces would disagree; agents wanting both use verify or the two receipt calls. Decision 106(3) is the
route to reuse for the staged families.

**108. `rs-renderer#152` joins the real-diagram corpus, and the strict sketched layout checks the sketch
(owner, 30 December, about 09:15 UTC: "Yes to 2 and 4").** (2) The `rs-renderer#152` diagram is added to
the real-diagram corpus, so the #636 sprawl work and its one misleading shared line there are measured
like every other real diagram. (4) Under `layoutSafety: 'strict'` with a sketched style, the layout call
certifies the sketched paint as the SVG call does, so both calls draw and refuse the same sources;
before, the layout call refused every such diagram with "Final paint certification unverified". The
#636 merge (question 1), the draft pull request (question 3) and the two recorded gaps (question 5)
are not decided.

**109. The #636 fix merges only once it makes no real diagram worse (owner, 30 December, about 11:15 UTC:
"1- yes").** With `rs-renderer#152` in the corpus, the fix on `basalt/subgraph-sprawl` draws one misleading
shared run there, a finding §2 of `diagram-quality.md` ranks above crossings, bends and area, and a split
sibling row on `frankenmermaid-14`. The lane removes the shared run on `rs-renderer#152` and tries to avoid
the split row; the fix merges only if `quality:impact` over the 657 real diagrams shows nothing worse.

**110. A source is admitted once, and a character reference is content, never syntax (owner, 30 December,
about 11:40 UTC: "Solve 1, 2 and 5 in Basalt in a principled correctness by construction way that also
preserves performance. Check if the same problem crops up anywhere else").** Today `normalizeMermaidSource`
makes a decoded render view (the `xml-entity` rewrite in `cleanupMermaidSource`) and an authored view; the
drawing parses one and the typed parse another, so references act as syntax in 22 of 33 families (236 of
354 probed positions) and the two readings already disagree on 24 positions (gitGraph, Gantt, Timeline, XY
chart, Block) and on CI machine 2's finding H. Pinned Mermaid protects references before lexing. The
three items, solved in Basalt before the pull request, at their cause: (1) the #636 fix (decision 109) removes
`rs-renderer#152`'s shared run in the router or port choice, not the ranking; (2) a Sequence participant ID
that cannot be written back is refused by the parser's one rule, for the drawing as for the editor; (5) one
admitted reading of the source feeds every surface (drawing, ASCII, layout, typed parse, verify), and as in
pinned Mermaid a reference is protected before any grammar reads the source and decoded only as display text
after parsing; one standing where syntax is required is refused at admission, the same on every surface, with
a message naming it; the header-separator write-out (decision 106(5)), the keyword-letter reading and the
families' decode-into-syntax branches are deleted. Performance must not regress (one pass, fewer views).
Other places where one input is admitted by two readers with different rules are audited and reported. This
supersedes decision 106(5)'s generous reading of reference-spelled headers. The draft pull request (question
3) is not decided. 0 of 657 real diagrams use a reference as syntax or a colon ID.

**111. Each input the audit found admitted by two rules gets one rule at its owning point; correctness of
parsers and decoders is established by properties, not case by case (owner, 30 December, about 13:20 UTC:
"Fix 6. Look at our earlier work for correctness by construction and identify any opportunities to use PBT or
any of our work on state machines/state charts to cheaply improve correctness. We shouldn't be playing
whackamole to verify the correctness of our deterministic parsers or decoders").** The decision 110 audit
found four more (0 of 657 real diagrams each): (1) a family header's trailing words are detected strictly by
the drawing and loosely by the typed parse, so `classDiagram foo` refuses to draw while editing drops `foo`;
one detection mode, refusing words it cannot place with an accurate message, deletes the loose detector;
(2) a Flowchart ID such as `A¹` draws and verifies while editing refuses it and a label edit writes source
Mermaid cannot read; the identifier rule moves into the Flowchart lexer once; (3) link targets have six
per-family scheme checks and the actions sidecar a seventh, so a relative link draws in C4, is dropped with a
warning in Flowchart, silently in Class and Gantt, and fails the whole Sequence render; one interaction-target
admission (`isSafeActionHref`) every parser calls, every dropped link reported by verify; (4) the Quadrant
writer spells `1e-7`, which its reader refuses; every serializer writes numbers through `mermaidNumber`. Items
1 and 2 follow decision 110 on `basalt/reference-content` (the same files); items 3 and 4 are a new lane.
Separately, the existing property and model-based work is surveyed for cheap properties that make a
parser or decoder's surfaces agree by test of a law (round trip, surface agreement, protected-token
transparency, a lexer's state table) rather than by enumerated cases.

**Decision 112** (30 December 2026, owner: "Yes to 3 and 5"). (3) The draft pull request into main is
open as #654: it closes #651 and #641 and includes #646's fix, and is marked ready only after the
remaining branches merge, the gates are re-measured on the final head, CI machine 2 finishes and the full
test suite passes. (5) From the implicit state-machine investigation: the lazy receipt certificate becomes
one explicit pending, done or failed value, so a read after a failed first read cannot meet half-cleared
state, and the geometry slab's commit and rollback check that they close the innermost checkpoint, each
with a model-based test (`basalt/lazy-cert-state`). The request-scope helper stays recorded hygiene.

**Decision 113** (30 December 2026, owner: "Yes to 4 and 6"). (4) The CLI deadline supervisor settles
once, so one `--json --timeout` call writes exactly one envelope and an exit code that matches it; one
shared scheduler property (each request settles exactly once, and events belong to the process or worker
that produced them) covers the CLI supervisor, the MCP render executor and the preview worker, with
`spawn` made injectable; the editor shares one pending text-output job per render, so rapid tab changes
cannot report a false full queue. (6) Local Code Mode keeps verify's layout, and a kept answer may serve
a layout request only if it carries the certificate that request asked for; hosted, strict, debug and
incomplete-proof requests are excluded; tests cover certify omitted, false and true in both fill orders.
Measured on 1,451 real edit steps: placements and paint checks halve, library calls about 10-15% faster,
all five outputs identical.

**Decision 114** (1 January 2027, owner: "Yes"). Fix beautiful-mermaid#25's E->H route at its cause:
it leaves the diamond's right facet and runs 28 px behind it, which the own-end-node rule now leaves
uncertified. The pass then tries two fallback layouts that fail the same way, so new renders of that
diagram take about twice as long (13 to 27 ms) for the same uncertified drawing. No stop-early budget on
fallbacks: the route is fixed instead, and the three real diagrams with the same fault under other option
sets (mermaid-3739, mermaid-rs-renderer-29, frankenmermaid-16) are checked with it.

**Decision 115** (1 January 2027, owner: "Make persistent batch execution the documented default for
automated workflows"; "can't you fix all of it first?"; "in the same PR as everything else"). (1) A
workflow that handles many diagrams without a person in the loop (CI, hooks, scripts over a docs tree,
agent loops) runs one long-lived `am batch --jsonl` process; per-file commands stay the path for one-shot
work. The operating guide, the skill's CLI reference, `am batch --help`, the README and the docs say so,
with a CI recipe run verbatim (40 diagrams: 22.6 s as per-file processes, 2.0 s in one batch process).
Batch verify reports the codes per-file `am verify` reports, every verify parses its source once, and a
caller's batch `idPrefix` is used as given. It ships in PR #654. (2) The route fix of decision 114 merges
only after every real render it changes is no worse on crossings, bends and area than before (except where
the earlier drawing was the wrong route certification rejected), each regression fixed at its cause and
without changing candidate selection, which stays a separate decision.

**Decision 116** (1 January 2027, owner: "use one rule, copying each field's value once, for both
callers' settings and extension results"). One admission walk (`src/shared/json-config-walk.ts`) reads each
own enumerable string-keyed field once with ordinary property access into a fresh frozen copy. Render
options (sync and async), `validateSerializableRenderOptions`, registered and inline styles, ZenUML style,
a family normalizer's result, extension parse `body.data`, the digest input and receipt parts all use it;
validate runs the render's own admission, so the two cannot disagree. At the root, any object's own fields
are the options; below it the value refusals stay (non-plain prototypes, functions, symbols, bigints,
non-finite numbers, cycles, sparse arrays, prototype keys, budgets). Cost: the walk loads at startup so the
async render copies options before its first await (+1.8 KB gzip initial, under the 10,000 B budget).

**Decision 117** (2 January 2027, owner: yes to "Should rendering and verify check that every node, edge,
arrowhead and label is drawn exactly once with its text?"). The paint certificate and `verifyMermaid`
passed a drawing with every mark removed, a dropped edge, a dropped arrowhead and swapped labels (a
deliberate-breakage audit after Siren's porting lessons). Rendering and verify check that the painted
output holds each content item of the layout exactly once with its identity, endpoints, marker and text;
marks hidden by design are content not inked. A mismatch fails the certificate and is a verify error. The
quality score stops rewarding a drawing that lost content.

**Decision 118** (2 January 2027, owner: yes to "Should the library's `applyOps` and `serializeMermaid`
keep untouched statements as written by default, as MCP and the CLI do?"). The library edit path keeps
the authored text of statements an edit does not touch, as MCP `mutate` and `am mutate` already do (628 of
640 unrelated edits on real diagrams keep every untouched line); untouched statements are judged against
how they read before the edit. Strict canonical output stays available (`am format`).

**Decision 119** (2 January 2027, owner, on the rs-29 comparison with Mermaid 13 and Pele: "Fix the real
problem. Our rendering is ugly and obscures the intent of the author. It's too hard to identify the
important nodes in our diagram."). Candidate selection is unchanged (the first certified candidate
stays); the layout itself is fixed. Lane `basalt/back-lanes` (from the route fix): links against the
flow route between the layers of their ends instead of looping round the outside, and each link keeps
its own slot and arrowhead up to the node instead of merging into a bus (integrator's plug-in answer,
replacing the earlier bus choice).

**Decision 120** (2 January 2027, owner: "We should improve our quality tools so that we make sure that
hubs in the source code show up in the rendered diagram so that we preserve author intent. That may mean
reviewing existing diagrams."). Lane `basalt/hub-finding`: a hub is read from the source alone, and the
quality finding `obscuredHubs` flags a hub whose drawing hides it (a detour, three or more links merged
into one stem, or scattered links), calibrated against a blind review of 64 hubs drawn by three
renderers. At a hub, a merge of three or more links is this finding rather than an exempt bus.

## 11. Sources

- Mermaid 13: [comparison with v12](https://mermaid.ai/open-source/v13/),
  [discussion #8685](https://github.com/orgs/mermaid-js/discussions/8685),
  [mermaid-v13 #866](https://github.com/mermaid-js/mermaid-v13/issues/866),
  [mermaid-v13 #813](https://github.com/mermaid-js/mermaid-v13/issues/813),
  and the published `mermaid@13.0.0` package.
- Pele: [repository](https://github.com/obsidianmd/pele),
  [compatibility notes](https://pele.run/compatibility),
  [independent measurement](https://lleg.dev/posts/pele-mermaid-100x-faster-not-smaller/),
  [first-render measurement](https://dev.to/argbetech/pele-vs-mermaid-benchmark-347x-warm-14x-to-20x-on-first-render-20dj).
- Trident: [README](https://github.com/adewale/trident/blob/main/README.md),
  [RESULTS.md](https://github.com/adewale/trident/blob/main/RESULTS.md),
  [HEAD comparison, 29 November](https://github.com/adewale/trident/blob/main/docs/agentic-mermaid-head-2026-11-29.md).
- This repository: [graph placement](../design/system/layout-backends.md),
  [PR #449 archive](archive/pr449-owned-layout/README.md),
  [flagged performance study](flagged-performance-final-2026-10-20.md),
  [upstream lessons](upstream-lessons-2026-10-30.md).

Figures quoted from other projects were read on 21 December 2026 and not
re-measured, except the session probe in §2.2.
