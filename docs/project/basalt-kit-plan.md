# Decision 14 work breakdown: Basalt owns the graph kit

Work breakdown for decision 14 in `basalt-backend-plan.md`. It was measured
on `basalt-backend` at `8003d62e7`. Speed figures come from the
duplicated-work analysis and the cutover preview, both at `de8f693f1`. Every
number is either **measured**, with the tool named, or marked **estimate**.
The measuring tools ran in the owner's session's scratch area and are not in
the repository. The table lists them so a figure can be traced to how it was
produced. Package rows marked "in flight" name the agent that held the
package on 23 December.

| Tool | What it measures |
| --- | --- |
| `users.ts` → `users.json` | esbuild tree-shaken, unminified, non-comment lines per module for: Basalt's `renderStagedGraph`; each of the 33 lazy family entries (`src/browser-lazy/families/*.ts`) with Basalt stubbed, i.e. each family's old-path closure; the lazy render core (`render-core.ts`); the public Node API |
| `nongfx.ts`, `nongfx2.ts`, `chains.ts` | public Node API with every `svg-family-hooks/*` stubbed (what ASCII, agent, verify and parse surfaces hold on their own); `nongfx2` also stubs `architecture/layout.ts`; `chains.ts` gives the shortest import chain to each module |
| `classify.ts` → `classified.json`, `appendix.md` | the K/P/X classification of the 311 modules |
| `imports.ts` → `imports.tsv` | every value import from `src/basalt/**` (non-test) into a module outside it, with names and importing files (Basalt's call sites) |
| `basalt-exec.ts`, `basalt-exec-noswim.ts`, `direct-reach.ts` | Basalt's closure with the hook-identity checks removed; without the swimlane adapter; and only what Basalt's direct imports reach |
| `deletable.ts` → `deletable.tsv` | modules whose only users after the move are the 10 graph families' old paths |
| `fnsize.ts` | size of the 263 old-module exports that only `src/basalt/**` uses |
| `count.ts` | real diagrams per family (`realDiagrams()`) |

## 0. In brief

- Basalt's tree-shaken closure outside `src/basalt/` is **51,846 lines in 311
  modules** at `8003d62e7` (51,491 / 306 at `de8f693f1`). Classified:
  **K 18,119** (ELK kernel 8,996; parse 4,501; text 1,146; geometry 2,829;
  orthogonal router 647), **P 29,574**, **X 4,153**.
- Of the P lines, **10,298 sit in the render core** that every family loads
  (paint certification, Scene validation, backend conformance, position cache,
  Scene marks). They stay until the other 23 families move or the core is
  split. The rest, about 19,300, are graph-pipeline stages.
- After all 10 graph families move, **145 modules, 32,200 tree-shaken lines**
  of the public Node bundle lose their last old-path user (measured). Of
  those, **5,651 die outright** (renderers, positioned views, hooks, pass
  harness, read programs) and **25,547 are algorithms that move into Basalt**
  (route geometry, family placement); the object-shape glue inside the moved
  code is a further **~5,400 lines that die (estimate: 21%, the measured
  old-only share of the route modules)**.
- Net at kit cutover, **estimate −2,000 to −9,000 lines of `src/`** after
  Basalt adds about 6,600 lines of family kits and Scene adapter. Decision 9
  is reachable only if the object-shape variants are actually removed, not
  kept beside the moved geometry.
- Most deletions unlock late: flowchart, state, agentflow, usecase and
  swimlane together free only 2,217 lines. **Architecture** frees
  `layout-engine.ts` and the 15 ELK-graph passes (11,359); **c4** frees
  `renderer.ts` and `route-finishing.ts` (7,525); **er** frees
  `obstacle-routing`, `route-contracts`, `layout-rubric` (5,178).
- G7 for flowchart/state (now 1.17× in-process, 1.05× separate processes):
  the measured cuts (compatibility replays plus metric budgets, −9.4%) give
  about 1.06×. Owning routing on the slab and single-pass paint are needed
  for the projected 0.85–0.95× (estimate).
- G8: Flowchart's lazy download falls an **estimated 50–90 KB gzip** from the
  cutover's 485 KB (closure frame) once Basalt stops importing the old drawing,
  glue and swimlane code, and a further ~55 KB if the render core stops
  statically importing the positioned path. **c4 (339,553 B) and block
  (302,568 B) are already over their ceilings** (321,000 / 295,000); their
  move must not bring the ELK route stages.

## 1. Classification of Basalt's closure outside `src/basalt/`

Lines are tree-shaken lines in Basalt's closure (`users.ts`). "Users" counts
family closures that contain the module. "Core" means the lazy render core
holds it, so every family loads it. Per-module rows are in Appendix A.

| Group | Class | Modules | Lines | Graph-family users | Non-graph users | Basalt call sites (importing files in `src/basalt`) |
| --- | --- | ---: | ---: | --- | --- | --- |
| K1 ELK layered kernel | K | 35 | 8,996 | 8 of 10 (not c4, block) | requirement | `graph/place/**` via `elk-solver.ts`, `kernel/json.ts` |
| K2 parse, typed body, family config | K | 45 | 4,501 | all | most (mermaid-source, YAML, entities) | `admission.ts`, `svg-family-hooks/{flowchart,state}` prepare functions |
| K3 text measurement | K | 16 | 1,146 | all | all (core) | shared text measurement (no Basalt table since `d8ca00546`), writer |
| K4 geometry, shape, path primitives | K | 31 | 2,829 | all | many | everywhere |
| K5 orthogonal router (`layout/orthogonal-router.ts`) | K | 1 | 647 | fl sw c4 bl ar | gantt, gitgraph, eventmodeling | none directly (reached through `swimlane/layout.ts`) |
| P1 direct drawing, Scene read/visitor programs | P | 28 | 4,151 | `renderer.ts`: fl st af sw c4 | Scene modules are core | `svg/graph-connectors.ts`, `route-graph-source.ts`, `connector-writer.ts`, `paint-read.ts`, `viewport.ts`, `leaves.ts` (35 `renderer.ts` functions) |
| P2 layout-engine graph glue | P | 24 | 3,284 | fl st af uc sw ar | 422 lines stay reachable from the public API via `layout/certification.ts` (optimization budget, port-coordinate placement) after ASCII architecture moves | `graph/production.ts`, `resolved-produce.ts`, `resolved-candidate.ts`, `route/prepare.ts`, `route/ports.ts`, `place/cache.ts`, `swimlane/*` (15 `layout-engine.ts` names) |
| P3 route passes and route finishing | P | 41 | 12,159 | 6 to 9 of 10 | 131 lines after ASCII architecture moves (`ascii/grid.ts` → `forwardLinkFlags`, `ascii/converter.ts` → `classifyRoutes`, error classes) | 40 files under `graph/route/**`, `candidate-read.ts` |
| P4 positioned objects, custody, hooks | P | 16 | 760 | fl st af uc sw | — | `final-cache.ts`, `resolved-candidate.ts`, `route/model.ts`, hook-identity checks |
| P5 layout and paint certification over old shapes | P | 14 | 4,107 | all (rubric, certification) | paint certification is core | `public-staging.ts`, `svg/graph-document.ts`, `svg/paint-read.ts`, `final-cache.ts`, `candidate-read.ts`, `route/**` (rubric metrics) |
| P6 Scene validation, backend conformance, finishing | P | 15 | 3,478 | all | core | `public-staging.ts`, `svg/graph-document.ts`, `phase-bytes.ts`, `graph-connectors.ts`, `connector-writer.ts` |
| P7 position cache | P | 3 | 331 | — | core | `public-staging.ts`, `resolved-candidate.ts`, `place/cache.ts` |
| P8 swimlane placement | P | 4 | 1,304 | fl sw | — | `swimlane/storage.ts` |
| X1 appearance (theme, palette, style) | X | 17 | 2,754 | all | all | writer, leaves |
| X2 request, admission, limits, output security | X | 21 | 1,399 | all | all | `admission.ts`, `public-staging.ts`, writer |

Structural findings that shape the plan:

1. **Basalt's static closure contains the whole old Flowchart/State pipeline
   because of three hook-identity checks.** `basalt/graph/resolved-produce.ts:60`,
   `basalt/svg/direct-rectangle.ts:37` (since deleted with the other unshipped
   prototypes) and `graphical-staging-eligibility.ts:6` compare `plan.family.layout === FLOWCHART_SVG_HOOKS.layout`; referencing the
   hook object keeps `layoutGraphSync`, `projectGraphPositioned` and the hook
   tables (`basalt-exec.ts`: 337 lines leave the closure without them).
2. **Basalt's swimlane is an adapter over the old pipeline.**
   `basalt/swimlane/storage.ts` calls `swimlane/layout.ts`, which calls
   `layoutElkGraphPlacementSync` and so `runPipeline` with the 19 old passes.
   Without it Basalt's closure loses 1,780 lines (`basalt-exec-noswim.ts`: 51,509 → 49,729), including all of `swimlane/layout.ts` and `grid.ts` and 506 lines of the orthogonal router.
3. **Basalt's own route stages reach 10,174 of the 12,905 route-module lines
   directly** (`direct-reach.ts`); the other 2,731 (21%) are the object-view
   pass variants, the pass harness (`layout/pass.ts` 153 of 179 lines) and the
   orthogonal router. The route algorithms are already one shared copy; the
   old passes delegate to the `*Geometry` functions Basalt calls.
4. **263 exports in old modules are used only by `src/basalt/`**, up to 9,575
   lines (`fnsize.ts`, upper bound: same-file use by the old pass is not
   excluded): route 5,899; certification, bounds and rubric 1,366; drawing and
   Scene visitors 870; swimlane 540; layout-engine 358. These are the
   "read and visitor programs added only for Basalt" that decision 14 cuts,
   and they are Basalt code living outside `src/basalt/`.
5. **ASCII architecture runs the pixel graph pipeline.** `ascii/architecture.ts:12`
   imports `layoutArchitectureDiagram`, which runs `layout-engine.ts` and the
   passes: 23,046 tree-shaken lines of the non-graphical API exist only for it
   (`nongfx.ts` 113,680 → `nongfx2.ts` 83,866). It must switch to Basalt's
   architecture placement before `layout-engine.ts` can go.
6. **The rubric depends on route code.** `layout-rubric.ts:22` imports
   `findRouteHitches`, `invalidEndpointApproaches`, `diamondFacetPorts` from
   `route-finishing.ts`; `layout/certification.ts` imports the rubric. Layout
   certification therefore moves with routing, not separately.
7. **The render core holds 10,298 P lines for every family**: paint
   certification (2,123), Scene validation core (1,393), backend conformance
   (833), bounds (749), marks (650), position cache. Basalt replacing them for
   the graph kit does not delete them.

## 2. The P groups: what Basalt uses, what replaces it, how to prove it

Proof for every row: **G1** as decision 25 defines it (plan §6): G1a over the
family's real diagrams and one-step variants, and every byte difference from
the **G1 digest** classified by G1b; a row meant to preserve output shows the
digest unchanged (all 656 real diagrams through
`renderMermaidSVG`, cold then warm, default and `look:tufte`; 2,624 SVGs,
digest `2afcd7aaa088a117` at `de8f693f1`) plus `cold.mjs paired cold corpus`
`identicalOutput` on the 217 Flowchart/State diagrams. Where a row touches
receipts: **G3 receipt stream equality** (status, findings, witnesses equal on
the corpus). Where it touches non-SVG outputs: **Scene equality** (canonical
`serialization.ts` form of the resolved Scene equal to the positioned
`lowerScene` output) and **PNG byte equality**.

| Group | Basalt uses it for | Basalt-owned replacement | Proof | New lines (estimate) | Unblocks |
| --- | --- | --- | --- | --- | --- |
| P1 drawing | 35 `renderer.ts` node/edge/group/note painters, Scene `marks`/`drawing`/`connector-geometry` visitor programs, `direct-paint-emission` work charges, `inspection` occurrence matrices | Paint operations emitted straight to the single writer (`basalt/paint/**`): shapes from K4 path literals, connectors, markers, labels, groups, notes | G1 digest | +900 to +1,300 | 870 Basalt-only visitor lines in `scene/**` deletable at once; `renderer.ts` (965) at c4's move; Flowchart download −28 KB raw |
| P2 layout-engine glue | `prepareGraphPlacement`, `graphCandidateProduction`, `graphCandidatePolicy`, placement degradations, `elk-instance` JSON-keyed cache, `runElkGraphBackend`, viewport search options | `basalt/graph/place/**` owns placement setup and candidate policy on the slab; the 1,007 lines Basalt calls directly are moved, the ELK JSON cache path dropped (`place/cache.ts` already keys columns) | G1 digest; candidate count per render equal (1.04) | +300 (rest moved) | `layout-engine.ts` (1,754) at architecture's move; speed: `prepareGraphPlacement` is 3.5% of small-diagram time |
| P3 route passes | 40 Basalt route files call the `*Geometry` variants of the 15 passes, `route-finishing` (11 names), `route-lanes` (14), `route-marker-clearance`, `terminal-assignment`, `label-seat`; `layout/pass.ts` only for its two error classes | Phase 1: same algorithms read slab columns (route-speed lane, D5–D7, D9). Phase 2 (at cutover): move the 10,174 directly used lines to `basalt/graph/route/kernel/**`, delete object-view variants and `runPipeline` | G1 digest after every pass (plan G1); paired cold corpus | ±0 (move); −2,050 old-only | speed −8 to −12% (estimate, D5); 12,159 lines leave the old path at architecture/er/c4 |
| P4 positioned, custody, hooks | hook-identity checks, `final-graph-program` fields, `positioned-values` metadata, `record-revision`, `layout-to-rendered` label points | Family identity by descriptor id (no hook object); final program read from the slab; layout JSON from the slab | G1; layout JSON deep-equal | +100 | removes the old Flowchart/State pipeline from Basalt's closure (finding 1); 514 lines at kit cutover |
| P5 certification | `certifyPaintReads` over paint occurrences rebuilt from the written document; `scene/bounds` (17 Basalt-only exports); `layout/certification` candidate selection; `layout-rubric` metrics; `positioning` final family check | (a) paint reads recorded during emission, sweep over the paint list (plan §4.2(7); `certify/graph-paint.ts` 295 lines exists, unreachable); (b) layout certification and rubric move with routing (finding 6); (c) final family check over slab accessors (D8) | G3 receipt stream equality; seeded defects still fail | +300 to +500 | paint cert 9.0% of Basalt time vs public 7.3% (corpus), 12.6% vs 8.8% (small) |
| P6 Scene validation, finishing | `assertFinalSvgByteBudget`, `validateDirectSceneHeader`, `assertBackendConformance`, `svg-structure` scans in `phase-bytes`/`connector-writer`, `finishBackendGraphicalDrawing` for cached hits | Writer-owned byte bound (decision 14 keeps "a bound on its own work and output"); conformance only on the Scene adapter path | G1; oversize input still refused (one admission test) | +50 | part of D2; render core can drop static imports for Basalt families |
| P7 position cache | `cachedDirectDrawingForOwner`, `retainFinishedDirectDrawingForOwner`, ELK residency | Keep (G7(b) needs the finished-drawing cache in front); later a Basalt-keyed cache | G7(b) paired warm; G4 | 0 | — (owned by the cache agent) |
| P8 swimlane | `layoutSwimlaneGeometry`, `assembleSwimlaneFinal` run the whole old pipeline | Lane grid placement on the slab, then Basalt's own route stages; lazy chunk | G1 on 13 swimlane + flowchart `layout: swimlane` diagrams | +400 (storage.ts 294 replaced) | G8 structure blocker (29.8 KB raw in every Flowchart download); 1,616 lines at swimlane's move |

Also not P but on the path: the **Scene adapter** (paint list → `SceneDoc`)
is the only new stage decision 14 adds. Without it PNG, the three sketch looks,
`layoutSafety: 'strict'`, `AGENTIC_MERMAID_SCENE_ASSERTIONS`, `verify`, layout
JSON and the Scene API keep the old path alive for every graph family.
Estimate +600 to +900 lines. Proof: Scene equality and PNG byte equality on
every real graph-kit diagram (370), sketch-look SVG bytes equal, the same
strict refusals.

## 3. Graph-kit cutover

Real diagrams (`count.ts`): flowchart 180, state 37, agentflow 12, usecase
24, swimlane 13, c4 5, block 30, er 25, class 38, architecture 6 (370 of 656;
38 diagrams with no detected family are not counted).

### 3.1 What Basalt lacks per family

| Family | Old path today | Basalt lacks | Family-only old code freed (measured) | New Basalt lines (estimate) |
| --- | --- | --- | --- | --- |
| agentflow (12) | `agentflow/projection.ts` → MermaidGraph → `layoutGraphSync` → `lowerGraphScene`: the flowchart pipeline | input adapter from the agentflow projection; node kinds already drawn by flowchart painters | 321 | +100 to +150 |
| usecase (24) | `usecase/graph.ts` → `layoutGraphSync`; `actor-geometry.ts` (80); `usecase/renderer.ts` (117) | actor and system-boundary paint, boundary placement around ELK | 606 | +250 to +350 |
| swimlane (13) | `swimlane/layout.ts` (931) + `grid.ts` (294): lanes, ELK per lane, old passes | P8 (lane placement on slab), swimlane source adapter | 16 own; with flowchart lanes 1,616 | +400 (P8) +100 |
| er (25) | `er/layout.ts` (1,768): ELK via `elk-instance` and `layout/backend`, `obstacle-routing`, `route-contracts`; `label-layout.ts` (298); `cardinality-geometry.ts` (91); `renderer.ts` (436) | entity-table nodes (attribute rows, keys, comments), crow's-foot cardinality markers and label seats, ER relation routing through Basalt stages | 2,791 | +700 to +900 |
| class (38) | `class/layout.ts` (706), `owned-surfaces.ts` (902), `header-lanes.ts` (424), `layout/measured-route-safety.ts` (845), annotation seats, ELK contacts, marker admission (uses `paint-certification`), `renderer.ts` (530) | compartments and member text, generics, annotations, namespaces, relationship markers with marker admission, class routing safety | 4,233 | +1,000 to +1,300 |
| block (30) | `block/layout.ts` (304) + `grid.ts` (84): grid placement, K5 router, `route-finishing`, `terminal-assignment`; `renderer.ts` (128), `arrows.ts` (107) | grid/span placement kit (no ELK), block-arrow shapes, placed-graph routing on slab | 652 | +450 to +550 |
| c4 (5) | `c4/placement.ts`, `compaction.ts` (684), `routing.ts` (449, K5 + `route-finishing`), `pixel-labels.ts` (183), `renderer.ts` (157) + `lowerGraphDrawing` | person/system/boundary shapes, legend, compaction, relation label seats | 2,183 | +500 to +700 |
| architecture (6) | `architecture/layout.ts` (1,683): `layout-engine` + K5 + icon layout; `renderer.ts` (451); also feeds ASCII | services/groups/junctions, side ports (L/R/T/B), icons, ASCII consumer switch | 2,510 | +700 to +900 |
| flowchart/state outputs | PNG, sketch looks, strict, verify, layout JSON, Scene API on the positioned path | Scene adapter (§2) | — | +600 to +900 |

Sum of new lines, estimate **+5,700 to +7,700** (midpoint 6,600 used in §0).

### 3.2 Order

The order follows how close each family is to the flowchart pipeline and what
its move frees. Cumulative lines leaving the old path (`deletable.tsv`, a
module counts once all its graph users have moved; "dies" = deleted, "moves" =
algorithms moved into Basalt):

| Step | Family | Dies | Moves | Largest modules freed |
| --- | --- | ---: | ---: | --- |
| 1 | flowchart + state (all outputs) | 137 | 0 | hooks, `curved-port-sizing`, viewport |
| 2 | agentflow | 13 | 65 | projection |
| 3 | usecase | 141 | 245 | usecase layout, renderer |
| 4 | swimlane | 359 | 1,257 | `swimlane/layout.ts` 931 |
| 5 | architecture (+ ASCII switch) | 1,111 | 10,248 | `layout-engine.ts` 1,754, `architecture/layout.ts` 1,683, all 15 ELK passes |
| 6 | er | 641 | 4,537 | `er/layout.ts` 1,768, `obstacle-routing` 821, `route-contracts` 693, `layout-rubric` 469 |
| 7 | block | 254 | 388 | `block/layout.ts` |
| 8 | c4 | 2,272 | 5,253 | `route-finishing` 1,211, `renderer.ts` 965, `c4/compaction` 684, `route-lanes` 658 |
| 9 | class | 723 | 3,554 | `owned-surfaces` 902, `measured-route-safety` 845 |
| | **Total** | **5,651** | **25,547** | 145 modules, 32,200 lines |

Class shares no route pass with the others (only the ELK kernel and its own
code), so it can run beside steps 5–8 on disjoint files. c4 and architecture
have only 5 and 6 real diagrams: G1 is thin there, so their packages also run
the official corpus pages for the family and report the count honestly.

### 3.3 What is deletable after the whole kit moves

- **Old path:** 5,651 lines die outright; of the 25,547 moved lines an
  estimated 21% (≈5,400) is object-shape glue that dies with the old passes
  (measured on the route modules only; the family layouts are not measured).
- **Basalt scaffolding:** compatibility replays (`phase-a-work` 115,
  `phase-bytes` 63, `graph-paint-work` 76, charge capture in
  `graph-connectors`), staging (−145 measured on `basalt/cutover-preview`),
  hook-identity checks, the route object views of D5, the swimlane adapter
  (294): estimate −1,500.
- **Stays:** K (18,119 in Basalt's closure), X, the render-core P lines
  (10,298) used by the 23 other families, K5 router.
- **Net:** −5,651 − 5,400 − 1,500 + 6,600 ≈ **−5,950 lines** (range −2,000
  to −9,000, estimate). `src/` outside `src/basalt/` shrinks by about 31,200
  (everything that dies or moves); `src/basalt/` grows by about 20,100 moved
  lines (25,547 less the glue) plus 6,600 new, less 1,500 of its own
  scaffolding. §4.4's "no net lines outside `src/basalt/`" holds by
  construction; decision 9 depends on the glue really going.

### 3.4 Projected G8 and heap

G8, Flowchart lazy download in the `tools/closure.ts` frame (initial chunk
excluded; cutover 485,481 B gzip over 1,468,052 B raw, ratio 0.331, measured):

| Removed from the Flowchart download | Raw bytes now (measured) | Removable (estimate) |
| --- | ---: | ---: |
| P1 drawing outside the core | 43,276 | 28,000 net of new paint code |
| P2 glue outside the core | 65,234 | 40,000 |
| P3 old-only part (21%) | 314,673 | 66,000 |
| P4 positioned and hooks | 12,738 | 12,000 |
| P8 swimlane (made lazy) | 38,918 | 39,000 |
| Basalt compatibility code | (in 267,939) | 15,000–25,000 |
| **Total** | | **≈200,000–210,000 raw ≈ 50–90 KB gzip** |
| Optional: positioned-path P5/P6 out of the static render core (101,538 + 103,149 core bytes, minus a Basalt certification sweep) | 204,687 | ≈165,000 raw ≈ 55 KB gzip |

So Flowchart goes from 485 KB to about 395–435 KB (closure frame), or from
589,612 B to about 500–540 KB in the `browser-lazy-report` frame, against the
783,000 ceiling and the pre-Basalt 447,652. With the core split, below
pre-Basalt is plausible. Other graph families today: agentflow 486,708,
usecase 465,813, swimlane 504,630, er 413,234, class 339,875, architecture
476,705 (all under ceiling), c4 339,553 and block 302,568 (over). Risk: if a
family's download gains Basalt's ELK route stages without losing the old ones,
it grows by up to ~100 KB gzip (Basalt's measured cost to Flowchart). Gate per
family: its download is no larger than today's, and Basalt's modules split so
the placed-graph families (block, c4) never import the ELK route stages.

Heap (`cutover-preview/tools/mem.ts`, measured): old path 66.7 MB after GC,
cutover 71.1 MB. Projection, estimate: Basalt stops executing the old
drawing, Scene visitor and certification code and no longer builds the route
object views, so heap should fall back toward 66.7 MB; not measurable
statically. Gate: heap after GC ≤ 66.7 MB on the same 217-diagram fixture
(plan: "cold start and heap must be no worse than today").

## 4. Work packages

Rules for every package: branch from current `basalt-backend`; one coherent
commit per package; owned files listed, nothing else edited. Gates in every
package: `bun run typecheck`, `bunx biome lint <changed>`, focused `bun test`
for touched behaviour, **G1** (decision 25: G1a passes, and the **G1 digest**
is unchanged or each difference is classified by G1b), `cold.mjs paired cold corpus`
`identicalOutput` 217/217 with ratio and A/A, **line delta** of `src/`
(`git diff --numstat`, reported split inside/outside `src/basalt/`). Extra
gates named per package. Packages marked ⚑ edit files that
`common.md` lists as integrator-lane owned (`src/basalt/svg/**`,
`src/basalt/certify/**`, `public-staging.ts`, `resolved-*.ts`,
`graphical-render.ts`, ...): they start only after the owner's session takes
those files over (decision 14, "Execution"). "In flight" names a steal agent
already on it. **G7** marks packages with the largest measured or estimated
speed effect.

Parallel lanes: at most 2–3 at a time (CLAUDE.md), raised for waves 3–5 by
decision 2. Packages in one row of the dependency column with disjoint files
can run together.

### Wave 0: safety net and oracle (blocks everything)

| WP | Work | Owned files | Depends on | Gates beyond the standard | Size |
| --- | --- | --- | --- | --- | --- |
| W0.1 | Make `bun test` exercise Basalt through the public API: the preload's `AGENTIC_MERMAID_SCENE_ASSERTIONS=1` makes Basalt decline every request (inventory §8). Basalt runs with assertions on, or the preload stops forcing them for SVG | `src/__tests__/fc-seed.preload.ts`, Basalt decline predicate | — (in flight: `basalt-tests`) | count of public Flowchart/State test renders served by Basalt before/after (expect 0 → most) | 2–3 h |
| W0.2 | Kit oracle tool: for each real graph-kit diagram (370), render SVG (default, tufte, 3 sketch looks), PNG, resolved Scene, layout JSON, `verify`, strict; through both pipelines; report byte equality per output and per family. Becomes the G1/Scene/PNG proof for every later package | `eval/basalt/kit-oracle.ts` (new) | — | runs on base with both arms equal (A/A = 100% identical) | 2–3 h |

### Wave 1: G7 on flowchart/state (the cuts decision 14 names, plus the slab)

| WP | Work | Owned files | Depends on | Extra gates | G7 effect | Size |
| --- | --- | --- | --- | --- | --- | --- |
| W1.1 ⚑ | Cut the compatibility replays D1 (work-unit charges) and D2 (per-attribute byte deltas); keep one bound on Basalt's own work and output | `src/basalt/svg/phase-a-work.ts`, `phase-bytes.ts`, `graph-paint-work.ts`, charge capture in `graph-connectors.ts` | W0.1 (in flight: `compat-replays`) | oversize/hostile input still refused (admission test); G3 receipts not more favourable | **measured −5.8%** summed (E1 short-circuit upper bound; alone not separable from A/A at 95%), 217/217 identical | 2–3 h |
| W1.2 | Metric budgets from counters kept by the writes (D10); full measure kept as a test oracle | `src/basalt/graph/route/contracts.ts`, `arrivals.ts`, `pipeline.ts`, `contract-metrics.ts`, `hard-metrics.ts` | W0.1 | budget decisions equal the full measure on the corpus (oracle test) | **measured −4.6%** (E2); **W1.1+W1.2 −9.4%**, interval clear of A/A | 2–3 h |
| W1.3 | Route stages on the slab: one `RouteAccess` per state, column readers, write log instead of `withPointCopy`/journal closures, grid index replacing `query` scans and `collectLaneGeometryBlockers` (D5, D6, D7, D9) | `src/basalt/graph/route/access.ts`, `model.ts`, `contract-lanes.ts`, `data.ts`, `src/basalt/core/**` | W0.1 (in flight: `route-speed`, 3 commits) | G1 after every pass | **estimate −8 to −12%** (largest) | 3 × 2–3 h, pass by pass |
| W1.4 ⚑ | Single-pass emit and certify (D3, D4): record paint reads during emission; drop `recordGraph` → `writeFinalGraphSvg` double pass and the `inspectWrittenGraphPaint` re-read | `src/basalt/svg/graph-connectors.ts`, `graph-document.ts`, `paint-read.ts`, `viewport.ts`, `paint-recorder.ts` | W1.1 (same files) | G3 paint read streams equal on corpus before switching | **estimate −5 to −9%** (small diagrams) | 2 × 2–3 h |
| W1.5 | Final family check over slab accessors (D8) | `src/basalt/graph/final-cache.ts` | W0.1 | receipt equal | estimate −1 to −2% | 2 h |
| W1.6 ⚑ | Remove stability re-checks inside staging (R4-1: 15 `assertOriginalGraphicalStaging`) and the hook-identity checks (finding 1) | `src/basalt/graph/public-staging.ts`, `resolved-produce.ts`, `graphical-staging-eligibility.ts` | W0.1 (in flight: `staging-checks`) | Basalt closure no longer contains `layoutGraphSync` (`basalt-exec.ts`) | small (not measured) | 2 h |

Projected after wave 1 (estimate): 1.17 × 0.906 ≈ 1.06 from W1.1+W1.2
(measured); × 0.79–0.87 from W1.3+W1.4 → about **0.84–0.92**. G7(a) needs
the whole interval below 1.00, so W1.3 and W1.4 are required.

### Wave 2: Basalt owns every stage for flowchart/state

| WP | Work | Owned files | Depends on | Extra gates | Unblocks | Size |
| --- | --- | --- | --- | --- | --- | --- |
| W2.1 ⚑ | Node paint operations (rectangle, diamond, semantic path, numeric, icon, image, classic shapes) replacing the `renderer.ts` node painters | `src/basalt/paint/nodes.ts` (new), `src/basalt/svg/leaves.ts`, `semantic-path.ts` | W1.4 | G1 | 20 `renderer.ts` functions unused by Basalt | 2–3 h |
| W2.2 ⚑ | Connector, label, group, marker, note paint operations replacing `drawGraphConnectorsFromSource`, `drawGraphGroupsFromSource`, `drawGraphMarkerDefinitions`, `renderStateNoteFromSource` and the Scene visitor programs | `src/basalt/paint/connectors.ts`, `groups.ts` (new), `src/basalt/svg/connector-writer.ts`, `route-graph-source.ts` | W2.1 | G1; delete the Basalt-only exports in `scene/marks.ts`, `drawing.ts`, `connector-geometry.ts`, `direct-paint-emission.ts`, `inspection.ts`, `marker-resources.ts` (≈870 lines, net-negative package) | Basalt no longer imports `renderer.ts` | 2–3 h |
| W2.3 ⚑ | Paint certification sweep over the paint list (promote `certify/graph-paint.ts`); stop calling `certifyPaintReads` and 17 `scene/bounds` exports | `src/basalt/certify/**`, `svg/paint-read.ts` | W1.4 | **G3** receipt stream equal; seeded defects (overlap, detached endpoint, hidden marker, clipped label) fail | paint cert share 9.0% → ≤ public 7.3% (estimate −2 to −4%) | 2–3 h |
| W2.4 ⚑ | Placement setup owned: move the 1,007 directly used P2 lines into `basalt/graph/place/**`; drop `elk-instance` JSON cache use | `src/basalt/graph/place/**`, `production.ts`, `resolved-candidate.ts` | W1.6 | candidate count per render unchanged; ELK runs per render unchanged (0.74) | estimate −1 to −3% (small diagrams) | 2–3 h |
| W2.5 | Swimlane, step 1: load `swimlane/layout.ts` on demand (G8 structure blocker); step 2: lane placement on the slab with Basalt route stages | `src/basalt/swimlane/**` | W1.3 | `bun run check:browser-lazy` passes the structure check; G1 on swimlane and flowchart-lanes diagrams | Flowchart download −39 KB raw | 1 h + 2–3 h |
| W2.6 ⚑ | Scene adapter, part 1: paint list → `SceneDoc` for PNG and the resolved Scene API | `src/basalt/scene/**` (new), hook in `resolved-produce.ts` | W2.2 (in flight: `scene-adapter`) | Scene equality and PNG byte equality on 217 diagrams (W0.2) | PNG leaves the old path | 2–3 h |
| W2.7 | Scene adapter, part 2: sketch looks, `layoutSafety: 'strict'`, Scene assertions | `src/basalt/scene/**` | W2.6 | sketch SVG bytes equal; identical strict refusals | strict/assertion renders through Basalt | 2–3 h |
| W2.8 | Scene adapter, part 3: `verify`, layout JSON and agent positioned views from the slab | `src/basalt/scene/positioned.ts` (new), agent layout consumer hook | W2.6 | layout JSON deep-equal; `verify` diagnostics equal | `projectGraphPositioned` unused for flowchart/state | 2–3 h |
| W2.9 ⚑ | Flowchart/State cutover: `renderStagedSvg` by default for every output (pattern of `basalt/cutover-preview` `c80f6696b`), staging switch deleted | family descriptors, `render-options-snapshot.ts`, `browser-lazy/**` | W2.1–W2.8 | full G1–G8 for flowchart/state; G7(a) and (b) | stage 1 of §3.2 | 2–3 h |

### Wave 3: the other graph families (order of §3.2)

Each package: family model → identity table and slab, family paint
operations, family placement/routing on Basalt stages; the family's lazy
descriptor gains `renderStagedSvg`. Gates: G1a for the family, and every
difference the W0.2 oracle reports for it (SVG, tufte, sketch, PNG, Scene,
layout JSON) classified by G1b (decision 25), G3, the family's G8
download no larger than today, G7(a) on the family's real diagrams reported.

| WP | Family | Owned files | Depends on | Size |
| --- | --- | --- | --- | --- |
| W3.1 | agentflow | `src/basalt/families/agentflow.ts` (new) | W2.9 | 2 h |
| W3.2 | usecase: actor and boundary paint, boundary placement | `src/basalt/families/usecase/**` | W2.9 | 2–3 h |
| W3.3 | swimlane family adapter | `src/basalt/families/swimlane.ts` | W2.5, W2.9 | 2 h |
| W3.4 | architecture placement (ports, groups, junctions, icons) on slab, routing via K5 | `src/basalt/families/architecture/**` | W2.9 | 2 × 2–3 h |
| W3.5 | architecture paint; ASCII architecture switched to Basalt placement | `src/basalt/families/architecture/paint.ts`, `src/ascii/architecture.ts` | W3.4 | ASCII output byte-identical on the 6 diagrams + official corpus | 2–3 h |
| W3.6 | er placement and routing (ELK, obstacle routing, contracts, label seats, cardinality) | `src/basalt/families/er/place.ts`, `route.ts` | W2.9 | 2 × 2–3 h |
| W3.7 | er paint (entity tables, crow's-foot markers) | `src/basalt/families/er/paint.ts` | W3.6 | 2–3 h |
| W3.8 | placed-graph kit: grid/span placement and K5 routing with `route-finishing` on slab; no ELK import | `src/basalt/kits/placed/**` | W2.9 | G8: kit chunk has no ELK route stage | 2–3 h |
| W3.9 | block on the placed kit (arrows, spans) | `src/basalt/families/block/**` | W3.8 | 2–3 h |
| W3.10 | c4 on the placed kit (compaction, pixel labels, legend, boundaries) | `src/basalt/families/c4/**` | W3.8 | 2 × 2–3 h |
| W3.11 | class placement (ELK contacts, header lanes, annotation seats) | `src/basalt/families/class/place.ts` | W2.9 (parallel with W3.4–W3.10) | 2–3 h |
| W3.12 | class routing safety and owned surfaces | `src/basalt/families/class/route.ts` | W3.11 | 2–3 h |
| W3.13 | class paint and marker admission (needs a Basalt marker-ink check, not `paint-certification`) | `src/basalt/families/class/paint.ts` | W3.12, W2.3 | 2–3 h |

### Wave 4: deletion (decision 9 measured here)

| WP | Work | Owned files | Depends on | Extra gates | Size |
| --- | --- | --- | --- | --- | --- |
| W4.1 | Move the route geometry (10,174 lines) to `src/basalt/graph/route/kernel/**`; delete object-view pass variants, `runPipeline`, `LAYOUT_PIPELINE` | `src/layout/passes/**`, `src/layout/route-*.ts`, `src/route-*.ts`, `src/layout/pass.ts` | W3.4–W3.10 | `tools/reach.ts`: none of these modules in the public bundle outside Basalt | 2–3 h |
| W4.2 | Delete `layout-engine.ts`, `layout/*` glue, `positioned-views/{graph,er,class,c4,architecture}`, graph `svg-family-hooks`, `renderer.ts`, `graph-connectors.ts` and friends | listed files | W4.1 | same | 2–3 h |
| W4.3 | Delete family layouts/renderers moved or replaced (er, class, c4, block, usecase, architecture, swimlane) | `src/{er,class,c4,block,usecase,architecture,swimlane}/{layout,renderer,...}.ts` | W4.1 | TODO.md "Open transitions" rows removed | 2–3 h |
| W4.4 ⚑ | Render core split: positioned-path P5/P6 (paint certification over Scene, Scene validation, backend conformance) loaded only for positioned families and the Scene adapter path | `src/graphical-render.ts`, `browser-lazy/render-core.ts` | W2.9 (in flight in part: `g8-shared-core`) | G8: every family under ceiling; Flowchart −≈55 KB gzip (estimate) | 2–3 h |
| W4.6 | Delete the cutover scaffolding once the switch is on by default and the old graph-kit path is gone (owner, 23 December 2026). The staged entry `withBasaltPublicSvg` and its staging policy; the graph-kit switch `selectBasaltGraphKit`/`basaltGraphKit` and every private selection scope (TRANS-18); the `onOriginalPath` test helper and the tests that compare Basalt with the original path (parity, dual-run and receipt-parity helpers, `expectBasaltReceiptParity`); the kit oracle's B arm (keep the tool only if it still has a single-pipeline use); the `test:basalt` preload and run, and the `unit-basalt` CI job; compatibility re-exports (TRANS-7, -9, -10). Tests that protect a public contract move to the public API, not deleted. | the files named, `src/__tests__/**`, `eval/basalt/kit-oracle.ts`, `scripts/ci/run-basalt-unit-tests.ts`, workflows, `package.json` scripts | W2.9 merged, W4.1–W4.3 | full suite green without the preload; G1 digest unchanged; no import of a deleted module | 4–6 h |
| W4.5 | Decision 9 and gate report for the kit cutover: line delta, G1–G8, heap, G7 per family, ratio to Mermaid 13 | none (report) | W4.1–W4.4 | — | 2 h |

### Wave 5: speed and size against pre-Basalt (owner, 23 December 2026)

The plan requires cold start and heap no worse than today. G7 compares
Basalt with the current pipeline, which has itself slowed since `9dd3e47`, so
these packages measure against `9dd3e47`. They use separate processes,
interleaved order and an A/A control.

| WP | Work | Owned files | Depends on | Extra gates | Size |
| --- | --- | --- | --- | --- | --- |
| W5.1 | Find and recover the shared-pipeline slowdown since `9dd3e47`. The switch-on candidate measured 1.088× [1.075, 1.103] for new renders and 1.089× for repeats; within one process Basalt is level with the current public path. Bisect, then undo each cost no contract requires. | shared pipeline (found by bisection) | — | corpus digest; time against `9dd3e47` | 1 day |
| W5.2 | Swimlane (1.61×) and agentflow (1.25×) against `9dd3e47` on the candidate: explain each and fix it. | `src/basalt/swimlane/**`, `src/basalt/families/{swimlane,agentflow}/**` | W2.9 candidate | per-family G7 | 4–6 h |
| W5.3 | ELK runs about 20% longer under Basalt on large diagrams: compare the ELK inputs Basalt and the public path build, and make Basalt's no more expensive. | `src/basalt/graph/place/**`, ELK call sites | — | kernel time per diagram | 3–4 h |
| W5.4 | Route finishing and caption seating: `mermaid-6131` is 1.08× even timed alone, and Basalt's route stages cost about 8% more than the public passes on slow diagrams, spread thinly (inward-approach repair, contract closing, layer alignment). Profile and cut. | `src/route-finishing.ts`, `src/graph-paint-support.ts`, `src/basalt/graph/route/**` | — | balanced paired timing | 1 day |
| W5.5 | Small costs: the per-occurrence `JSON.stringify` key of marker resource facts (about 1.3% of samples); per-row write versions held by the route store, replacing the separate staleness checks of the route views, group frames, marker views and crossings. | `src/scene/bounds.ts`, `src/basalt/graph/route/{data,access,labels,bundles}.ts`, `src/layout/route-marker-clearance.ts` | — | profile share drops; corpus digest | 4–6 h |
| W5.6 | Request resolution keyed on the admitted snapshot (plan §4.2(1)): `resolveRenderRequestForExecution` is 14.6% of a pie render, 7.3% of sequence and 4.9% of a 7-node flowchart, the same on both pipelines. Also resolve render style once on the resolved request and pass it down: `resolveRenderStyle` runs 3.4 times per render on average (up to 64), from each layout and its renderer and once per placement candidate, and `positioned-views/er.ts:24` resolves it with `{}`. | request resolution, `src/render-contract.ts` | — | corpus digest; common-mode cost | 4–6 h |
| W5.7 | Feature-gated stage skipping (plan §4.2(4)): route stages are 27.5% of a 7-node flowchart and `route/pipeline.ts` has one early return. First measure which stages write nothing on the real corpus; build skips only for those, or drop the promise. | `src/basalt/graph/route/pipeline.ts` | — | corpus digest | 4–6 h |
| W5.8 | ELK options resolved once per graph into typed values: `importOptionObject` re-keys each node's options per render, and each `numberOption` read re-parses a string (`src/elk-layered/kernel/options.ts`, from `src/basalt/graph/place/direct.ts:91-118`), about 1.8% of a flowchart/state render. | ELK option import, `place/direct.ts` | — | corpus digest | 3–4 h |
| W5.9 | Small front-end costs: parse each CSS colour once per render (`tryParseCssColor` from `paintedStrokeExtent`, `toneOnFill`, `absentPaint`, 0.8%); stop sorting family descriptors on every render (`detectRegisteredFamilyDescriptorFromFirstLine`, `src/agent/family-registry.ts:2256`, 0.4%); the `include` key in `src/scene/bounds.ts:478` with W5.5's marker key. | the named files | — | corpus digest | 3–4 h |
| W5.10 | Decision 17, owned-data charge: replace the `payOwnedDrawingData` walk (`src/scene/owned-data.ts:59`, called from `src/scene/direct-paint-emission.ts:343`) with a counted charge made once. A counted charge that skips the walk moves which very large inputs exhaust the budget, in both directions; an exact count costs as much as the walk. The owner chose the gain (23 December): budget outcomes on very large inputs may shift, with the shifted cases listed in the commit and none among the real diagrams. **Done** (`basalt/w510`, `c309a4cb8`): the walk is deleted; a built-in drawing pays for what capture keeps, counted from the emission, and no longer for a copy it does not make. Outcomes move in one direction only (largest constructed size that passes: sequence 500 → 1,020, mindmap 300 → 500, journey 300 → 2,000+, xychart 1,400 → 10,000+, pie 1,700 → 10,000+; a pie that now completes gets its viewBox fitted to its paint). Evidence: corpus digest `5c26de4c5e29c74a` over 1,312 renders; certificates of all 656 real diagrams (default and tufte) identical except `checks.operations` (largest 197,833 → 148,689); render time 0.957 [0.941, 0.974] of the mean of two base arms, A/A 0.983 [0.966, 1.001], three runs at machine load about 20. Tests: one public-API case (a large sequence and mindmap complete, a huge one reports `CHECK_BUDGET`); four child tests leave `checks.operations` out only where a replaced producer's receipt is compared with the built-in one, and keep it where a later original render is compared with a fresh original. Before `9e6b49186`, two of those children already failed on the base on an operations difference, of 4 (`replaced-producer-cannot-poison-original`) and 15 (`geometry-isolated-across-render-order`), not 15 for both as the commit message says. | `src/scene/owned-data.ts` and its call sites | — | G1; G3 receipts identical except `checks.operations` | 3–4 h |
| W5.11 | Decision 17, trust the shared direct drawing: stop Scene validation of our own direct drawing and the `finishBackendGraphicalDrawing` re-scan (`scanStartTags`, output-security walk) for output this code wrote. Keep the checks for external backends and passed-through markup; prove escaping at the writer. | Scene validation, `finishBackendGraphicalDrawing`, the direct-drawing writer | — | G1; G3; security tests at the writer; adversarial inputs (XML-illegal characters, markup in labels, ids, styles) | 1 day |
| W5.12 | One measured-text table per request (plan §4.1). 40% of text preparations repeat a (text, options) pair already measured in the same render, on both pipelines: placement then route prepare (`src/layout/graph-measurement.ts:21`, `src/basalt/graph/route/prepare.ts:38`), edge labels (`place/setup.ts:1002`, `route/model.ts:322`), ER (`families/er/place.ts`, `route.ts`, `erCommentColumnWidth`) and every `produce()` candidate (`graph/production.ts:54-66`). Build the table once before candidates; placement stores the block index on its rows and routing reads it. About 1.1% of corpus CPU. **Closed with no change (23 December 2026):** after the request-local caches of batch 3, repeats are 51–53% of preparations but cost 0.37–0.42% of a Flowchart or State render, and an array read in their place measured 0.999–1.000 against the control. On ER they cost 1.3%; removing them gained 0.4% on the current pipeline and nothing measurable on Basalt, and was not taken. | text measurement call sites, `src/basalt/graph/{place,route}/**`, `src/basalt/families/er/**` | W5.3, W5.4 file overlap | corpus digest; balanced paired timing | 4–6 h |
| W5.13 | Route counters maintained, not recounted (plan §4.2(4)). Crossings are counted by four pieces of code (`route/ports.ts:18`, `route/access.ts:101-106`, `contract-metrics.ts:28-46`, the rubric); 41% of whole-graph counts are on geometry already counted, and nine stages rebuild port and approach counters. Keep pair, port and approach counters on the route store for the whole route run, updated by slab writes and undone by the write log. The final certification sweep stays independent. About 1.4% of corpus CPU. | `src/basalt/graph/route/{access,ports,contract-metrics,hard-metrics}.ts`, the route store | W5.5 (write versions) | corpus digest; balanced paired timing | 1 day |
| W5.14 | Colours resolved once, at writing. The current pipeline's finishing re-parses the SVG up to seven times to inline colours the painter resolved (`inlineResolvedColors`, `resolveSvgColors`, `src/theme.ts:785,944`, from `graphical-render.ts`), while Basalt's writer resolves them as it writes (`createCommonPaletteCssResolver`). The shared direct writer (`src/scene/svg-writer.ts`) resolves each paint attribute the same way, and finishing skips the colour pass for built-in producers; the checker's fill parse reads the written value. 0.6% of corpus CPU. | `src/scene/svg-writer.ts`, `src/theme.ts` colour phase, the finishing call | W5.11 | corpus digest; G3 receipts | 4–6 h |

### Which packages move G7 most

| Rank | Package | Evidence |
| --- | --- | --- |
| 1 | W1.3 route on slab | estimate −8 to −12% (route stages are 45% of Basalt time at 1.34× the public passes) |
| 2 | W1.1 + W1.2 | **measured −9.4%** together (0.896, 0.860–0.933, X/B2), 217/217 identical |
| 3 | W1.4 single-pass emit/certify | estimate −5 to −9%, concentrated where the geometric mean is decided (small third reads 1.19×) |
| 4 | W2.3 certification sweep | estimate −2 to −4% |
| 5 | W2.4 placement setup, W1.5 final check | estimate −1 to −3% each |

Not levers (measured): candidate count (1.04 per render in both arms),
ELK kernel time (same in both arms).

## 5. What I could not establish

- The object-shape share of the family layouts (er, class, c4, architecture);
  the 21% figure is measured on the route modules only.
- New-line estimates for the family kits and the Scene adapter: from old
  module sizes, not prototyped.
- Heap after the move: needs measurement.
- Per-family G7 for the eight other families: no paired tool exists for them
  yet (W0.2 should time both arms).
- Line counts are tree-shaken bundle lines (statement-level), not file lines;
  a module partly reached counts only its reached lines.

