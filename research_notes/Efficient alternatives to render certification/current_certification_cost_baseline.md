# Current certification cost baseline (Agentic Mermaid, internal code-and-docs investigation)

Scope and conventions for the report writer:

- Repo state examined: `/home/user/agentic-mermaid`, HEAD `78dc574` (commit date 2026-12-20), Bun 1.4.5, investigated 2026-12-23. No repo file was changed except this note.
- Every finding is tagged **[MEASURED]** (my own run today), **[CODE]** (read from source, cited `path:line`), or **[DOC yyyy-mm-dd]** (a claim in a dated repo document, which may describe older code). Paths are repo-relative unless absolute.
- "Certification" follows `docs/contributing/glossary.md:16`: a bounded check of the *final drawing* with a coverage report. A "certificate" (`glossary.md:15`) is a claim the layout producer attaches to a route. They are different things and cost in different places.
- Measurement scripts and profiles are throwaway files outside the repo: `/tmp/claude-0/s/204277754412/scratchpad/time-cert.ts`, `/tmp/claude-0/s/204277754412/scratchpad/corpus-stats.ts`, `/tmp/claude-0/s/204277754412/scratchpad/corpus-ascii.ts`, `/tmp/claude-0/s/204277754412/scratchpad/prof-run.ts`, `/tmp/claude-0/s/204277754412/scratchpad/prof-summary.py`, `/tmp/claude-0/s/204277754412/scratchpad/prof-tree.py`, raw outputs `/tmp/claude-0/s/204277754412/scratchpad/off2.json`, `/tmp/claude-0/s/204277754412/scratchpad/on.json`, `/tmp/claude-0/s/204277754412/scratchpad/corpus-stats.json`, CPU profiles in `/tmp/claude-0/s/204277754412/scratchpad/prof-*/`. The scratchpad can be cleared by a reboot.

## 1. Which render entry points run which certification, eagerly vs lazily?

### Takeaway
Paint certification is **eager on every built-in SVG/PNG render, including a plain `renderMermaidSVG` string render where nobody reads the receipt**; only the receipt object (request digests plus the SVG output digest) is lazy. Terminal certification is the only kind that is genuinely lazy under `report`. There are in fact four certification layers on an SVG render of a graph family (graph candidate certification, per-family hard rubric at the positioning seam, paint certification, and the producer's own per-pass contract measurements), and an exact repeat of the same request skips all of them through caches.

### Cited Findings

Entry points and what they execute:

- **[CODE]** `renderMermaidSVG(source)` is literally `renderMermaidSVGWithReceipt(source, options).svg` — `src/svg-api.ts:12-19`; the `src/index.ts` variant calls `executeGraphicalRequest(...).svg` — `src/index.ts:320`. Both reach the same executor `executeGraphicalRequest` — `src/graphical-render.ts:308-317`.
- **[CODE]** In that executor, for every `scene`-mode plan (all built-in families with Scene evidence), paint certification runs unconditionally before the SVG bytes are finished: `layoutCertification = measureRenderStage('paint-certification', () => positionedPaintCertification(request, layout))` — `src/graphical-render.ts:197`, followed by the refusal test on the next line — `src/graphical-render.ts:198`.
- **[CODE]** What is lazy for SVG is only the receipt builder: `lazyGraphicalArtifact(rendered.svg, () => { const outputDigest = renderedSvgDigest(rendered.svg); ... })` — `src/graphical-render.ts:352-384`. The already-computed `layoutCertification` is captured by that closure (`src/graphical-render.ts:357,364`).
- **[CODE]** Paint certification is not only a verdict; its output is consumed by the render: the repaired viewport rewrites the SVG viewBox (`expandSvgViewport(svg, layoutCertification.viewport)` — `src/graphical-render.ts:247`; also `src/resolved-scene.ts:51-57`), and a failed non-drawable proof throws even under `report` (`paintCertificationRefuses` — `src/graphical-render.ts:151-154`). So today's default contract makes the check load-bearing for output, not just for the receipt.
- **[DOC, undated current doc]** "today even plain SVG report mode certifies, can repair the viewport and rejects proven failures" — `docs/project/archive/pr449-owned-layout/layout-exploration/stability-certification.md:61`. `docs/layout-certification.md:23-24`: "`strict` requires a passed final certificate, including for plain string renders".
- **[CODE]** `layoutSafety: 'strict'`: any status other than `passed` refuses (`src/graphical-render.ts:152`); a `family-svg` plan without Scene evidence cannot render strictly at all (`src/graphical-render.ts:207`). Under `report` only `failed` + default backend + not-drawable refuses (`src/graphical-render.ts:153`); drawable failure codes are `LABEL_CONTAINMENT`, `TEXT_OCCLUDED`, `CONNECTOR_CARD_CROSSING`, `MARKER_OCCLUDED` (`src/scene/paint-certification.ts:2609`).
- **[CODE]** PNG uses the same executor (`src/png-graphical.ts:56`) and only rescales the finished certificate to device scale when the receipt is built (`src/png-graphical.ts:67-69`). No second certification for PNG.
- **[CODE]** `layoutMermaid…`/`verifyMermaid` go through `positionResolvedFamilyArtifact`, which also calls `positionedPaintCertification(request, result)` eagerly for every built-in family with `lowerScene` (`src/agent/family-layouts.ts:133-138`); `verifyMermaid` then turns a failed/uncertified result into `LAYOUT_UNCERTIFIED`/`GROUP_BREACH` warnings (`src/agent/verify.ts:433-453`).
- **[CODE]** Terminal (ASCII/Unicode/HTML): certification is a memoized thunk, `const certificate = () => certification ??= certifyTerminalLayout(drawing, text, colorMode)` — `src/ascii/index.ts:372-373`; it is forced only by `strict` (`src/ascii/index.ts:374`) or by reading `.receipt` (`src/ascii/index.ts:377`). `docs/layout-certification.md:74-75`: "Receipt evaluation remains lazy under `report`: text-only callers do not pay for a certificate."
- **[CODE]** One eager terminal exception: State's width-fitting search certifies each candidate width in a binary search (`certifies(candidate)` — `src/ascii/state.ts:40-61`).

The certification layers on one graph-family SVG render (in execution order):

- **[CODE]** (a) *Graph candidate certification inside layout* (Flowchart/State and families that place through the graph engine): `selectCertifiedCandidates` produces a candidate, then checks authored correspondence, geometry bounds, group-header routes and the full layout rubric's hard violations — `src/layout/certification.ts:384-416, 466-514`. This happens inside the `layout` stage, so the `paint-certification` stage timer does not see it.
- **[CODE]** (b) *Family hard rubric at the common positioning boundary*, for every built-in family, including on a position-cache hit that is not a private borrow: `descriptor.projectPositioned(...)` then `assessRenderedLayoutHardViolations` — `src/positioning.ts:204-225`. Comment: "Specialized direct-drawing layouters have one deterministic candidate; do not rerun identical work as a pretend fallback" (`src/positioning.ts:205-207`).
- **[CODE]** (c) *Paint certification* over the direct drawing's flat paint evidence (`certifyDirectPaint(evidence.header, evidence.paint, retainedFamilyProjection(layout), …)` — `src/scene/positioned.ts:140`) or over a lowered Scene for sketch/alternate backends, assertions, external families and ER above 256 nodes (`src/scene/positioned.ts:27-30, 68-71, 151-160`).
- **[CODE]** (d) Not certification by the glossary, but the same kind of work: *pass contracts* measure declared rubric metrics before and after each budgeted pass and snapshot frozen geometry (`src/layout/pass.ts:147-169, 172-200, 202-232`), and the route-contract passes issue/renew `RouteCertificate`s (`src/route-contracts.ts:908`; pipeline entries `applyRouteContracts` and `closeRouteContracts` — `src/layout-engine.ts:1626, 1663`).

Caching that makes repeats skip certification:

- **[CODE]** Certification results are memoized per (layout result, resolved request) in WeakMaps (`src/scene/positioned.ts:25-26, 136-141`), and a passed, issue-free certificate is retained with the finished drawing in the position cache (`src/experimental/position-cache.ts:505-516`; `src/scene/positioned.ts:94-100, 142-144`).
- **[MEASURED]** With default caches, a repeated identical `renderMermaidSVG` call reports `positioned-layout:hit`, `direct-drawing:hit[positioned-owner]`, `paint-certification:hit[direct]` and takes 0.11–0.20 ms for flow20/seq20/class80/state80/mesh50 (median of 15; `/tmp/claude-0/s/204277754412/scratchpad/on.json`). No certification work re-runs on an exact repeat.

### Inferences
- The docs sentence "receipt evaluation is lazy" applies fully to terminal output only. For SVG/PNG the *expensive* part (the check) is eager and the *cheap* part (digest + receipt object) is lazy. A report that proposes "lazy receipts" for SVG would be proposing something that is half-done and that the project has explicitly said changes the default contract (see Q4).
- Because the paint check also computes the viewport repair and can refuse output, any alternative that removes or defers it must still (1) bound painted ink for the viewBox and (2) keep the refusal of non-drawable failures, or else change a documented public contract.
- Exact-repeat cost is already ≈0; the remaining cost is on *new sources* (first render, and every edit in an edit loop, since the cache key is the full source — `src/positioning.ts:140-164`).

### Gaps
- I did not trace the async/browser-lazy entry (`src/browser-lazy/render-core.ts`) or the MCP hosted path line by line; they share `executeResolvedGraphicalRequest` (`src/graphical-render.ts:339-341`), so I expect identical behaviour but did not measure it.
- I did not enumerate which built-in families (if any) still use `family-svg` mode and therefore get no paint certification at all.

## 2. Algorithmic pieces, their complexity, and where work is repeated

### Takeaway
Paint certification is a budgeted broad-phase/narrow-phase occlusion checker (BVH over opaque surfaces, ordered queries, exact predicates, a 400,000-operation and 100,000-pair allowance) whose largest single measured piece is *re-deriving opaque surfaces and paint bounds from the primitives* rather than the tree itself. Graph layout certification is a full hard-rubric pass per produced candidate, but on real diagrams only one candidate is produced 93% of the time; the per-candidate cost is dominated by producing the candidate (ELK + a 19-entry pass manifest that itself re-measures rubric metrics and re-runs route contracts speculatively), not by checking it.

### Cited Findings

Paint certification (`src/scene/paint-certification.ts`, 2,628 lines):

- **[CODE]** Budgets: `MAX_OCCLUSION_OPERATIONS = 400_000` (`src/scene/direct-paint-emission.ts:13`), `MAX_OCCLUSION_PAIRS = 100_000` and `MAX_ISSUES = 64` (`src/scene/paint-certification.ts:71-72`). Every tree visit and primitive comparison calls `work()` (`src/scene/paint-certification.ts:2107-2111`). The operation counter *starts from work already charged while the drawing was emitted* (`operations = emissionWork?.operations ?? 0` — `src/scene/paint-certification.ts:2106`), so part of the certification ledger is spent in the `drawing` stage.
- **[CODE]** Exhaustion never passes: `if (exhausted) issue({ code: 'CHECK_BUDGET', … })` makes the result `unverified` (`src/scene/paint-certification.ts:2599, 2604`); `docs/layout-certification.md:98-99`: "An unfinished check cannot become a passed certificate."
- **[CODE]** Broad phase: a top-down median-split tree, leaf size 8, split on the longer axis, re-sorting a level only when the axis changes (`buildInkTree` — `src/shared/ink-index.ts:28-52`); so build is O(S log S) when the axis is stable and up to O(S log² S) otherwise. The surface tree additionally stores `lastOrder` per branch so a text or marker only visits *later-painted* opaque surfaces (`src/scene/paint-certification.ts:91-105`).
- **[CODE]** Index use is thresholded: text and marker indexes are built only when the number of queries exceeds `ceil(log2(n+1))²` (`src/scene/paint-certification.ts:2508-2509`); "Sparse batches stay linear: sorting a huge isolated roster for a handful of contacts costs more than those scans" (`src/shared/ink-index.ts:54-58`).
- **[CODE]** Checks performed, in order: viewport bound + one outward expansion (`:2063-2086`); projected-label containment (`:2087-2098`); text fully covered by later opaque artwork (`TEXT_OCCLUDED`, `:2164-2190`); later solid card over earlier card ink (`:2196-2228`); connector vs unrelated card, with exact straight-stroke/cubic separation proofs (`CONNECTOR_CARD_CROSSING`, `:2229-2296`; `separatedStraightStroke` `:180`, `separatedCubicStroke` `:605`); text over earlier line ink (`:2300-2438`); endpoint markers vs later opaque fill (`MARKER_OCCLUDED`, `:2440-2498`); marker↔text and marker↔marker in either paint order (`:2525-2598`); final re-check of every primitive and marker against the chosen viewport (`:2600-2603`).
- **[CODE]** The result records its own work: `checks: { primitives, labels, occlusionPairs, maxOcclusionPairs, operations, maxOperations, markers }` (`src/scene/paint-certification.ts:2604`). This is a ready-made deterministic cost meter (machine-independent).
- **[MEASURED]** CPU profile over the official corpus (547 distinct sources × 3 passes, cache off): inside `certifyDirectPaint` (1,153 ms) the largest children are `solidInteriors` 415 ms (36%), self time 142 ms, `prepareMarkerPolygonInk` 89 ms, `connectorMarkerPaintRegions` 84 ms, `markerCheck` 76 ms, colour resolution 50 ms (`/tmp/claude-0/s/204277754412/scratchpad/prof-corpus/`, analysed with `prof-tree.py`). The BVH build/query is not the hot spot on real diagrams (median occlusion pairs per real diagram is 0; see Q3).

Graph layout certification (`src/layout/certification.ts`, 554 lines):

- **[CODE]** Candidate bound: `MAX_LAYOUT_CANDIDATES = 4` (`src/layout/certification.ts:23`); the graph engine builds at most three ELK placements — `default`, `separate-hierarchy`, `without-corank` — "At most three ELK placements; the exceptional upper bound is three placements times the four-rung ELK ladder" (`src/layout-engine.ts:2718-2735`), plus one optional `prefer-model-order` candidate only under `graphLayout.quality === 'balanced'` (`src/layout-engine.ts:2756-2769`).
- **[CODE]** Early exits: the first certified candidate with zero crossings, zero label conflicts and no title-band detour is accepted immediately (`src/layout/certification.ts:500`); otherwise at most one further "quality alternative" is produced, and only within the preference budget of 64 nodes+groups / 128 edges (`src/layout/certification.ts:501-505`; `src/layout/route-geometry.ts:20-32`). "Stable candidate-order ties never initiate another expensive production" (`src/layout/certification.ts:546-550`). Above the layout-cost thresholds candidates are capped at 2 and ELK attempts at 2 (`src/layout/layout-cost.ts:58, 67-68`; `src/layout-engine.ts:2739`).
- **[CODE]** Per-candidate checks: `correspondenceViolations` (identity, labels, parents, and it *re-runs* `prepareDisplayText` for every label to compare with the retained prepared block — `src/layout/certification.ts:103-125`); `positionedGeometryBaseViolations` O(V+E+points) (`:286-316`); group-header routes O(groups × edges × segments) (`:249-283`); then the full rubric `assessLayout(graph, positioned, style)` and `hardViolations` (`:396-398`); and, when two certified candidates tie on titles, `measureLayoutRouteContacts` on both (`:422-442`).
- **[DOC 2026-10-29]** The final gate checks "semantic correspondence, finite/bounded geometry, reserved group headers, and the rubric's eight hard metrics: offOutlineEndpoints, endpointApproaches, diagonalSegments, unexplainedBends, hitches, nodeOverlaps, labelOffRoute, edgeThroughNode" — `docs/design/system/layout-pass-audit-2026-10-29.md:90-99`.
- **[CODE]** The manifest today has 19 entries (`src/layout-engine.ts:1507-1700`, counted), 11 with declared metric budgets and 1 transactional `proposal`. For each budgeted pass `runPipeline` measures the requested rubric metrics before and after (`src/layout/pass.ts:147-162, 172-200`); `hard` is measured by running `assessLayoutGeometry(…, false)` (`src/layout-rubric.ts:592`). After the node freeze, every pass also snapshots all boxes and all edge points (`src/layout/pass.ts:163-169`) and requires a re-issued `routeCertificate` for any changed route (`src/layout/pass.ts:224-226`).
- **[DOC 2026-10-29]** The runner "does not validate the certificate's claims at that point" — it only requires a fresh certificate object — `docs/design/system/layout-pass-audit-2026-10-29.md:139`.
- **[MEASURED]** Real corpus, cache off: of the 199 official-docs diagrams that call ELK, 185 run 1 placement, 10 run 2, 4 run 3; zero `layout-candidate` fallback events (`/tmp/claude-0/s/204277754412/scratchpad/corpus-stats.json`). 8 of the 14 multi-placement diagrams are `swimlane-beta`.
- **[MEASURED]** The generated robustness inputs flow20 and mesh50 each run 2 placements; there, 35–44% of render time is `applyRouteContracts` executed *speculatively on private copies* inside `seatArrivalsOnSourceLanes`/`exchangeCrossedArrivals` ("each candidate is judged by what those contracts make of it on private copies" — `src/layout-engine.ts:1607-1613, 1617-1623`). On the real corpus the same trials are 0.5% of render time (`prof-summary.py` output, Q3).

Terminal certification (`src/ascii/terminal-certification.ts`, 894 lines):

- **[CODE]** Limits: `maxOperations: 1_000_000, maxOutputCodeUnits: 2_000_000, maxIssues: 64` (`src/ascii/terminal-limits.ts:1`); caller-supplied limits may only tighten them (`src/ascii/terminal-certification.ts:132`).
- **[CODE]** It walks every cell of the final cell document, checks ownership/ports/markers/text allocation, and compares encoded output with the retained cells. For explicitly connected routes it proves a path. When the producer retained an immutable `TerminalPathWitness`, the checker walks *the witness's points* and re-checks each one against the live composed cells instead of searching (`src/ascii/terminal-certification.ts:406-417, 759-823`); without a valid witness it falls back to the bounded traversal. `docs/layout-certification.md:83-86`: "An internally allocated immutable path can witness that proof, but every point is checked again after composition. Missing, stale or ambiguous witnesses use the same bounded traversal and cumulative budget."
- **[CODE]** Shared-cell owner sets are indexed once per interned set per certification (`src/ascii/terminal-certification.ts:82-100`).

Where work is repeated (producer computes a fact, a checker recomputes it):

- **[CODE]** Hard rubric is evaluated (i) around budgeted/proposal passes (`src/layout/pass.ts:147-162`), (ii) on the finished candidate (`src/layout/certification.ts:396`), (iii) again in family form at the positioning seam (`src/positioning.ts:212`), and (iv) again by `verifyMermaid`'s geometric warnings (`src/agent/verify.ts:1181-1257`).
- **[CODE]** Paint geometry is derived during direct emission (`inspectPaint` — `src/scene/direct-drawing.ts:117, 287`) and then `certifyDirectPaint` derives opaque interiors, paint bounds, marker regions and resolved colours from the same primitives again (`solidInteriors` — `src/scene/paint-certification.ts:710`; profile breakdown above).
- **[DOC 2026-10 (PR #449 study)]** "The genuinely useful experiment is to carry **one authoritative retained geometry witness** through drawing, inspection and certification, rather than independently reconstructing bounds, ownership, path segments and projections" — `docs/project/archive/pr449-owned-layout/layout-exploration/stability-certification.md:50`. "A single broad `paint-certification` span cannot explain the combined cost because `drawing` has already created inspected paint geometry" — `…/layout-exploration/profiling-strategy.md:58`.
- **[DOC, design doc]** The route auditor is *not* fully independent: "the **route** checker is weaker — its audits reuse the producer's own `directLaneBlockers`/`tryStraighten`, so a bug there is invisible to it" — `docs/design/system/layout-guarantees-and-robustness.md:71-74`; and for envelope shapes "The ink is shared with routing, so the audit is not independent of it" — `docs/design/system/route-contracts.md:868`.

### Inferences
- The paint checker's cost on real diagrams is mostly linear preparation (surfaces, bounds, markers, colours) plus fixed per-primitive charges, not pairwise work: median real diagram has 17 primitives, 0 occlusion pairs, yet ~19,000 charged operations. An "asymptotically better index" would not help the common case; removing re-derivation would.
- The terminal witness path is already an instance of the *certifying-algorithm* pattern (producer emits a witness; checker validates the witness in time linear in the witness). The pixel side has no equivalent: `RouteCertificate`s are claims that are re-audited by code partly shared with the producer, and paint evidence is re-derived.
- "Per-candidate certification" is not where multi-candidate cost lives: checking a candidate costs ~1–3% of a render; producing it costs most of the render. Reducing the *number of full candidate productions* matters only for the ~7% of real graph diagrams that produce more than one.

### Gaps
- I did not derive a tight worst-case bound for the marker↔marker and text↔line loops; they are capped by the pair/operation budgets rather than by structure.
- The "~25-pass manifest" in the task brief is the October campaign count (`docs/project/archive/performance-campaign-2026-10-22.md:19`); today's manifest has 19 entries. I did not reconcile which passes were merged or removed.

## 3. Measured cost today

### Takeaway
On the official docs corpus (547 distinct real diagrams, every one certifying `passed`), paint certification is **≈10% of cold SVG render time** (median 10.0% per diagram, p90 13.3%, max 28.2%), about 0.4 ms on a median 4.35 ms render; adding the paint-evidence inspection done during drawing brings the paint-proof total to roughly 14–15%, and all layout-side final checks add about 1.3% more. On the larger synthetic cases the paint stage is 2.6–24% (highest for Class at 80 classes, which also uses 70% of the 400,000-operation budget). Reading the receipt adds ~5% for SVG; for ASCII, reading the receipt **triples** the cost, but only about a sixth of that increase is terminal certification — most is a pixel-layout + Scene admission run to compute terminal connector-style diagnostics.

### Cited Findings

Method (all **[MEASURED]**, 2026-12-23, HEAD `78dc574`, Bun 1.4.5, 4-vCPU Firecracker VM, source imported directly from `src/`, `AGENTIC_MERMAID_SCENE_ASSERTIONS=0`):

- "Cache off" = `AGENTIC_MERMAID_ELK_CACHE=0`, which disables both the ELK cache and the position cache (`src/positioning.ts:137-138`), plus `clearElkLayoutCache()` before each call. This models a new source (first render or an edit). "Cache default" models an exact repeat.
- Stage attribution uses the repo's own opt-in observer `withRenderStageObserver` (`src/render-stages.ts:14-37`), which has a dedicated `paint-certification` stage (`src/graphical-render.ts:197`). Stage times are inclusive; `layout` contains ELK and all layout-side checks. The repo's own tool built on this is `eval/benchmark/render-stage-bench.ts`.
- Function-level attribution uses `bun --cpu-prof` and aggregates inclusive time of outermost frames by function name/file.

A. Official docs corpus, per-input stage observer, cache off, 3 rounds, median per input (`corpus-stats.ts`):

| Quantity | Value |
|---|---|
| Distinct sources / rendered OK | 547 / 547 |
| Sum of per-input median render time | 3,324 ms (median 4.35 ms, p90 11.3 ms per diagram) |
| `layout` stage share (of which ELK) | 38.2% (6.9%) |
| `drawing` stage share (direct drawing incl. paint-evidence capture) | 33.3% |
| **`paint-certification` stage share** | **10.1%** (336 ms total) |
| `svg-security` stage share | 3.6% |
| Per-input paint share | median 10.0%, p10 5.8%, p90 13.3%, max 28.2% |
| Paint certificate status | `passed` 547, `unverified` 0, `failed` 0; viewport repairs 0; uncertified geometry 0 |
| Charged operations per diagram (budget 400,000) | median 19,363; p90 31,345; max 197,042; one diagram ≥100,000 |
| Occlusion pairs per diagram (limit 100,000) | median 0; p90 105; max 1,104 |
| Paint primitives per diagram | median 17; p90 50; max 167 |
| ELK placements per diagram | 0: 348; 1: 185; 2: 10; 3: 4 |

By family header the paint share is flat: flowchart 8.7%, gitGraph 10.4%, class 10.0%, sequence 10.2%, ER 10.2%, state 10.8%, swimlane 12.4%, requirement 14.2%, railroad 15.0%, eventmodeling 19.4% (highest).

B. Same corpus, CPU profile, plain `renderMermaidSVG`, cache off, 3 passes (first pass includes JIT warm-up), shares of time inside the render entry (12,634 ms) (`prof-summary.py prof-corpus`):

| Bucket | Share |
|---|---|
| Layout total | 42.7% |
| — ELK solver (`src/elk-layered/`) | 7.6% |
| — post-ELK pass pipeline (`runPipeline`) | 9.1% |
| —— per-pass rubric metric measurement | 2.5% |
| —— `applyRouteContracts`, all calls | 1.8% (speculative trials 0.5%) |
| — final graph candidate checks: correspondence + geometry + header | 0.5% |
| — final graph candidate checks: hard rubric | 0.4% |
| — family hard rubric at positioning seam (+ `projectPositioned`) | 0.4% |
| Direct drawing incl. evidence capture | 30.6% |
| — of which `inspectPaint` (paint-evidence inspection) | 4.5% |
| — of which emission `finish` | 0.6% |
| **Paint certification (`certifyDirectPaint`)** | **9.1%** |

Reading: independent final checks = 9.1 + 0.5 + 0.4 + 0.4 ≈ **10.4%**; adding evidence that exists to feed the paint proof (`inspectPaint` + `finish`) ≈ **15.5%**; adding pass-contract metric measurement ≈ **18%** of cold SVG render CPU on real diagrams. The two methods agree on the paint stage (10.1% vs 9.1%).

C. Representative workloads, cache off, 21 interleaved rounds, one process per workload, medians (`run-all.sh off 21 off2.json`). `flow20`/`flow80` are my own deterministic layered flowcharts (robustness inputs, not real diagrams); `tree50`, `mesh50`, `class80`, `er40`, `state80` are the repo's release-benchmark generators (`eval/benchmark/release-bench-cases.ts`); `officialFlowLargest` is the longest official-docs flowchart (745 chars).

| Workload | Plain SVG ms (min) | SVG + receipt ms | `layout` ms (ELK) | `drawing` ms | paint-cert ms | paint share | ops / 400k | pairs | ELK placements |
|---|---|---|---|---|---|---|---|---|---|
| flow5 | 10.6 (8.7) | 10.3 | 5.8 (1.5) | 2.0 | 1.21 | 11.8% | 24,170 | 59 | 1 |
| flow20 | 99.0 (69.7) | 102.2 | 81.4 (9.4) | 5.6 | 3.91 | 4.4% | 46,327 | 463 | 2 |
| flow80 | 129.5 (104.3) | 121.4 | 86.3 (16.4) | 15.3 | 13.5 | 11.0% | 148,477 | 2,768 | 1 |
| tree50 | 55.0 (35.6) | 56.1 | 33.1 (5.8) | 9.9 | 8.15 | 14.5% | 81,038 | 969 | 1 |
| mesh50 | 466.7 (358.7) | 472.5 | 444.2 (33.5) | 13.7 | 12.2 | 2.6% | 112,750 | 2,020 | 2 |
| officialFlowLargest | 18.4 (12.6) | 18.3 | 10.0 (2.5) | 3.7 | 1.76 | 10.1% | 27,431 | 147 | 1 |
| seq20 | 6.97 (5.92) | 6.98 | 0.9 (0) | 3.8 | 0.96 | 14.0% | 44,227 | 0 | 0 |
| class80 | 85.4 (65.6) | 80.9 | 25.6 (3.8) | 33.7 | 20.7 | **24.4%** | **282,041** | 1,859 | 1 |
| er40 | 48.1 (39.0) | 51.9 | 13.8 (3.5) | 23.1 | 7.06 | 13.8% | 77,857 | 1,072 | 1 |
| state80 | 99.3 (67.8) | 89.1 | 53.4 (15.4) | 21.6 | 13.3 | 15.1% | 149,728 | 1,230 | 1 |

All ten certify `passed`. Plain and receipt renders are indistinguishable within noise, confirming the check is paid on a plain render.

D. CPU-profile shares for the same workloads (share of time inside render entry; `prof-summary.py`):

| Workload | Paint cert | Drawing | Layout | ELK | Pass pipeline | Pass metric measurement | Final graph checks (corr.+geom / rubric) | `applyRouteContracts` trials |
|---|---|---|---|---|---|---|---|---|
| flow5 | 12.9% | 19.9% | 59.4% | 15.5% | 30.8% | 6.3% | 0.5% / 1.8% | — |
| flow20 | 4.8% | 7.0% | 85.9% | 10.8% | 68.5% | 4.1% | 0.5% / 0.9% | 35.1% |
| flow80 | 9.6% | 14.3% | 72.5% | 16.4% | 46.4% | 6.5% | 0.8% / 1.7% | — |
| tree50 | 13.3% | 19.9% | 61.5% | 13.4% | 35.4% | 6.7% | 0.8% / 2.0% | — |
| mesh50 | 3.4% | 5.6% | 89.6% | 11.3% | 73.4% | 2.9% | 0.2% / 1.1% | 43.9% |
| state80 | 15.7% | 23.5% | 54.6% | 17.6% | 25.6% | 7.3% | 0.8% / 3.3% | — |
| seq20 | 13.7% | 57.9% | 13.0% | 0 | 0 | 0 | — | — |
| class80 | 20.3% | 41.5% | 29.6% | 5.3% | 0 | 0 | — | — |
| er40 | 14.7% | 43.7% | 29.9% | 8.5% | 0 | 0 | — | — |

E. Exact repeat, default caches (`on.json`, median of 15): plain SVG 0.11–0.20 ms; SVG + receipt read 0.30–1.16 ms (the difference is the lazy SVG digest and receipt object); `paint-certification:hit`.

F. Receipt cost over the corpus (`corpus-ascii.ts`, 3 rounds, sum of per-input medians):

| Regime | SVG plain | SVG + `JSON.stringify(receipt)` | ASCII text only | ASCII + receipt |
|---|---|---|---|---|
| Cache off | 2,884 ms | 3,034 ms (1.05×) | 1,970 ms | 5,965 ms (**3.03×**) |
| Cache default (repeat) | 98 ms | 233 ms (2.38×) | 1,785 ms | 5,266 ms (2.95×) |

All 547 terminal certificates are `passed`. CPU profile of the ASCII + receipt path (`prof-corpus-ascii-receipt`): of 16.1 s, the render itself is 5.9 s (35.7%); the `get receipt` getter is 10.2 s (62.1%), of which `terminalStyle()`→`connectorStyle()` is 8.4 s (51.0%) — it runs `positionResolvedFamily` and `admitFamilyScene(family, family.lowerScene(...))` to derive terminal connector projections (`src/ascii/index.ts:288-300, 348-355, 377`) — and **`certifyTerminalLayout` is 1.7 s (10.4% of the total, ≈29% on top of a text-only render)**, of which 0.76 s is self time.

G. What the repo's own real-diagram report says today: `bun run eval/quality/report.ts` → "Real diagrams: 656 (119 from user issues). With a finding: 12. Certification not passed: 0." and "Certification not passed: SVG 0, ASCII 0, Unicode 0".

Earlier documented numbers, for comparison (different host, older code):

- **[DOC 2026-10-19]** Stage shares at source `07ab2f3f`, all flags off, layout cache off: "Paint proof" flow5 4.3%, tree50 4.7%, mesh50 1.3%, seq20 7.2%, c4 7.8%, class80 10.8%, er40 8.5%, state80 5.1%; "Scene" (lowering + admission) seq20 38.3%, class80 32.5%; instrumented totals flow5 16.07 ms, seq20 16.30 ms, class80 127.78 ms, state80 187.13 ms, mesh50 507.18 ms — `docs/project/flagged-performance-results-2026-10-19.md:137-146`. "Sequence and class spend about 45% and 43% respectively in Scene lowering/admission plus paint certification" — same file `:150`. "Mesh50 spends about 92% in layout, divided about 47% ELK and 45% other layout work; replacing only the ELK solver does not address route repair and hard graph certification" — `:148`.
- **[DOC 2026-10-20]** Under warmed positioned reuse: "Scene is 42.986%, paint certification 12.193% and SVG security 16.878%" — `docs/project/flagged-performance-final-2026-10-20.md:650-651`.
- **[DOC 2026-10-22]** uncached seq20: Agentic 6.269 ms vs ≈0.070 ms Beautiful and 0.080 ms Pele; mesh50 284 ms — `docs/project/archive/performance-campaign-2026-10-22.md:132`.

### Inferences
- Paint certification's *relative* share has roughly doubled since October (e.g. class80 10.8% → 20–24%, seq20 7.2% → 14%, state80 5.1% → 15%) because the stages around it were optimized (Scene lowering was replaced by direct drawing; totals fell) while the check kept its shape. Absolute times are not comparable across hosts.
- The October "45%/43% Scene + paint proof" figure no longer describes the code: Scene lowering is bypassed on the default path. The nearest current equivalent is `drawing` + `paint-certification` = 72% (seq20) and 62% (class80) of render time, of which the proof-specific part (certify + `inspectPaint`) is roughly 20–30% of the render. That second figure is my estimate from the corpus-level split, not a per-workload measurement.
- On real diagrams, a realistic ceiling for what any cheaper certification scheme can save on a cold SVG render is about 10% (the check alone) to 15–18% (check + evidence capture + pass-contract measurement). Layout (43%) and drawing (31%) are larger. For exact repeats the saving is nil.
- Class is the family closest to the budget: 80 classes consume 282,041 of 400,000 operations, so a few hundred classes would become `unverified` by `CHECK_BUDGET`, not slower. Cost growth there is a *coverage* problem before it is a latency problem.
- For dense generated graphs the big lever is not certification at all but speculative re-execution of route contracts inside two arrival passes (35–44% on flow20/mesh50). CLAUDE.md's real-input rule ("speed at sizes nobody draws" needs a real diagram) applies: on the real corpus this is 0.5%.
- For terminal output, the receipt's dominant cost is the connector-style projection (a pixel layout + Scene admission), which is not certification. A recommendation aimed at "making ASCII receipts cheaper" should target that, and should not be described as a certification optimization.

### Gaps
- Noise: this is a shared VM; medians and minimums differ by 20–40% and a first exploratory in-process run of mesh50 drifted 2× before I isolated each workload in its own process. Treat single-digit-percent differences as unresolved. I ran no A/A control and no allocation or memory measurement.
- Source-level runs, not the packed build; the repo's docs warn optimized package behaviour can differ (`…/layout-exploration/profiling-strategy.md:68`). Stage-observer and profiler overhead are included.
- Paint-evidence capture inside `leaf`/`group` emission (beyond `inspectPaint` and `finish`) could not be separated from SVG string writing, so the 4.5–5.1% evidence figure is a lower bound.
- JSC sampling may misattribute inlined or tail-called frames (e.g. `assessLayout` never appears by name; I bucketed by file instead).
- No browser, PNG, sketch-backend, Scene-path or `strict` timings were taken. No edit-loop workload (the scenario where each call is a cache miss) was measured.
- I could not find a current, repo-recorded real-world traffic mix (share of cold vs repeat renders, SVG vs ASCII); the docs say "Real hit rates are unknown" (`docs/project/flagged-performance-integration-2026-10-20.md:944`).

## 4. What has already been implemented, tried or rejected (with the recorded reason)

### Takeaway
Most obvious optimizations are already in the code (direct drawing without a Scene tree, a BVH broad phase with thresholded index use, hard-only rubric metrics, early-exit candidate selection, lazy terminal certification, a witness-checked terminal path proof, and a position cache that now retains the certified drawing so exact repeats do no certification). The two ideas closest to "cheaper certification" that were actually trialled — request-local/immediate proof reuse and geometry-revision proof/index reuse — were **rejected or failed qualification for lack of robust measured benefit, not for unsoundness**, and both were tried on or alongside the PR #449 owned layout backend that was removed on 2026-11-17. A non-certifying preview mode and certificate caching keyed on public objects were considered and explicitly ruled out as silent changes.

### Cited Findings

Already implemented (do not recommend as new):

- **Direct drawing instead of Scene lowering** for built-in crisp output: "#458 already removed full Scene construction from ordinary native crisp output" — `docs/project/archive/performance-campaign-2026-10-22.md:15` [DOC 2026-10-22]; glossary "Direct drawing … keeping only the handles paint certification needs" — `docs/contributing/glossary.md:20`; code `src/scene/positioned.ts:64-122`.
- **Spatial tree in the paint checker** predates the experiments: "Baseline already has a BVH" — `docs/project/flagged-performance-results-2026-10-19.md:291` [DOC 2026-10-19]. "The checker already builds a spatial tree, uses exact inset rectangle interiors …, tests convex polygon separating axes, handles ellipse support-line separation, accounts for transforms … Do not report these as newly discovered missing features." — `…/layout-exploration/stability-certification.md:48`.
- **`paint-bvh` experiment** (exactly sized numeric/packed BVH, "expected O(S log S) build versus recursive sorting O(S log² S)"): retained-Scene certification ratio 0.462 (seq20) / 0.611 (class80), but coupled with scene-arena reuse and "Fresh public Scenes do not receive every repeated-Scene micro benefit" — `docs/project/flagged-performance-results-2026-10-19.md:123-124, 291` [DOC 2026-10-19]; later "retained paint medians 0.304/0.364 couple BVH and admitted-inspection reuse … not fresh whole-render gains" — `docs/project/flagged-performance-integration-2026-10-20.md:946` [DOC 2026-10-20].
- **Thresholded index/linear choice**: "Reuse spatial queries in ER layout and paint certification, choosing linear scans for small query batches and rebuilding indexes after routes move. Supported sparse ER diagrams with 4,096–5,000 entities complete certification within the existing 400,000-operation allowance" — `CHANGELOG.md:1124-1127`; code `src/scene/paint-certification.ts:2508-2509`.
- **Position cache with retained certified drawing**: October docs say hits "remain O(source+artifact) for keys/clones/evidence/final recertification" (`docs/project/flagged-performance-results-2026-10-19.md:288`) and "Keying/clones and potentially quadratic recertification remain" (`docs/project/flagged-performance-integration-2026-10-20.md:944`). This is **no longer true for exact SVG repeats**: commits of 2026-12-17 `818855d` "Retain one private certified drawing for immediate reuse", `e699713` "Reuse certified drawings after owned geometry capture", `8494672` "Reuse secured SVG from the first admitted direct drawing", `dc2bc45` "… consolidate private paint evidence"; code `src/experimental/position-cache.ts:505-516`; measured `paint-certification:hit` and 0.1–0.2 ms repeats (Q1, Q3-E).
- **Deterministic cost on cache hits**: "A warm position-cache hit used to raise `layoutCertification.checks.operations` (pie: 12194 cold, 14694 warm) … Frozen prepared text counts as one visit" — `CHANGELOG.md:840-845`; `docs/layout-certification.md:51-53`.
- **Hard-only rubric and requested metrics** (campaign item C): "Hard core returns ordered violations/group index; full scoring derives counts and finite mark pairs … remove discarded soft work from SVG imports" — `docs/project/archive/performance-campaign-2026-10-22.md:67`; "Compute requested certification and retain trustworthy evidence. C shares hard predicates and avoids discarded soft scoring" — `…/performance-campaign-2026-10-22-crosswalk.md:27`; "Hard-only certification and private evidence. C/D implement the bounded subset above" — crosswalk `:49`. Pass metric requests: retained, "0.666×/0.737×/0.718×, with tiny absolute savings" — campaign `:90`.
- **Early-exit and bounded candidate selection** — `src/layout/certification.ts:500-505, 546-550`; layer reuse across candidates of one search — `src/layout-engine.ts:2728-2731`; layout-cost caps — `src/layout/layout-cost.ts:58-68`.
- **Placement-only certification where routes are discarded** (Architecture): "Private nodes/groups contract; no generic final routing, shortening, discarded receipt or certification … Accepted" — `docs/project/archive/pr449-owned-layout/layout-guidance-results.md:44`; code path `purpose === 'placement'` skips header-route findings — `src/layout/certification.ts:394, 535-544`.
- **Terminal**: lazy certification (`src/ascii/index.ts:372-377`); witness-checked path proof (`src/ascii/terminal-certification.ts:406-417, 788-823`); "H: terminal proof — Index visible owners/projected marker observations once per assertion … No general terminal-render speed claim" — campaign `:73`.
- **Exact arithmetic for certifiers**: geometry on a 1/128 px layout grid "so a written face equals the written sum of its box's fields; certifiers compare them without tolerance" — `docs/contributing/glossary.md:25`.
- **One production geometry authority + separate verifier** for Flowchart/State shapes — `docs/design/system/correctness-by-construction-consolidation.md:10-13, 22-23, 79-90`.
- **Capacity routing**: ER above 256 nodes lowers one Scene instead of a direct capture, "This avoids spending the paint allowance on an abandoned direct capture" — `src/scene/positioned.ts:27-30`.

Tried and rejected / not adopted (with stated reason):

- **Immediate / request-local proof reuse (PR #449).** Design: "native small-graph refinement certifies the chosen geometry, then the outer native entry certifies that same object again without an intervening geometry edit. A request-local returned certificate may avoid only that second assessment. Public attached receipts are never accepted as proof" — `docs/project/archive/layout-backends-2026-10.md:2292-2298`. Outcome: "matches all 750 SVG/complete-receipt/error outcomes … There is no consistent allocation gain and no qualified time result; the prototype is not adopted despite exact output equivalence" — same file `:2328-2338`. In the guidance table: "Exact-generation proof reuse … Rejected for this release. No robust net benefit; whole-pass allocation rises 8.6% at median" — `…/pr449-owned-layout/layout-guidance-results.md:47`; "proof reuse is **1.086×**" baseline allocation — `:70`. Backlog: "Immediate private candidate-proof reuse also fails to earn inclusion; preserve independent final proof" — `…/pr449-owned-layout/backlog.md:53`. Consequence recorded: "#449's rejected immediate-proof-reuse trial does not authorize caching certificates by mutable public identity" — crosswalk `:27`. **Caveat:** that backend "was removed on 17 November 2026 (`c6fb360c`); ELK is the only graph engine" — `TODO.md:37-38, 372-373`; so the trial measured a double certification that existed in the removed native producer (`src/layout/agentic-producer-core.ts`, no longer present).
- **Geometry-revision route indexes and source-leg proof reuse (2026-10-24).** Prototype stage ratios 0.63× (native) and 0.85–0.89× (ELK) on changed labelled mesh120, but "the final built-package experiment does **not** qualify a latency or peak-RSS advantage: every relevant repeatability control fails" — `…/pr449-owned-layout/pr449-geometry-revision-proofs-2026-10-24.md:3-6, 52-58`. Scope rule kept: "No proof survives acceptance of a geometry write or another search" — `:19`.
- **Fixed channel / lane-blocker index**: "Rejected. Cyclic18 allocation rises 9.4% at paired median; worst round +24.0%" — `…/layout-guidance-results.md:46`.
- **Shared route-classification cache**: "Reject guarded reuse: reverse1024 repeated classifications improve, but common fan/cycle cases slow 1.3–2.1× because validation and descriptor allocation exceed recomputation" — campaign `:95`.
- **Verification serialization/thunk memoization (F)**: "time 0.955×, range 0.764–1.767; allocation 0.995×. No useful demonstrated memo benefit" — campaign `:70`.
- **Direct-drawing paint-recorder rewrite**: "largest Sequence is 1.0830× uncached and 1.1198× cached, while allocation falls less than 0.5% … risk/benefit rejection" — `docs/project/archive/performance-followup-2026-10-23.md:64-66`; still listed as not shipped — `TODO.md:39-41`.
- **scene-arena (shared owner/ancestor records, retained admitted inspection)**: "Combined fresh admission regresses 1.455 sequence/2.264 class while retained certification improves; attribution is unisolated" — `docs/project/flagged-performance-results-2026-10-19.md:294`.
- **Tightening the paint proof for rounding safety (private experiment `97de3245`)**: "makes demonstrated rounding unsafe passes and zero-dimension false failures honestly unverified, but is not adopted: six ordinary passes become unverified and valid large connectors exhaust the unchanged proof budget" — `TODO.md:379`.
- **Renderer cache-lifetime controls** (shared/isolated/disabled policies): blocked by unchanged payload caps, "No cost study ran" — `docs/project/archive/performance-followup-2026-10-23.md:70-74`.
- **Bundled-label obstacle query**, **Sequence overlay index**, **reduced forest conversion**: rejected for common-path overhead — campaign `:94-98`.

Considered and ruled out as a matter of contract (not measured):

- **Non-certifying preview**: "An explicit noncertifying preview API could be explored only if profiling shows certification materially dominates a desired editor workflow. It is a new contract … Such a preview must explicitly report unavailable/unverified proof, retain output security and minimum hard invariants, and require certified export when strict proof is requested. Quietly skipping certification in the existing default is not compatible subtraction." — `…/layout-exploration/stability-certification.md:61`.
- **Lab-only skip of quality assessment** as an upper bound: "Never ship this arm as an equivalent renderer. Replace repeated work with verified immutable proof reuse if safe; retain public hard constraints." — `…/layout-exploration/profiling-strategy.md:98`.
- **Dropping final certification to match peers**: "mandatory final certification/security cannot simply be removed to chase a peer's public-call time" — `docs/project/flagged-performance-final-2026-10-20.md:653-654`.
- **Replacing local pass admission with the final gate, or with cached early clearance**: "Final hard certification cannot replace the local admission rules" and "Do not replace them with cached early clearance" — `docs/design/system/layout-pass-audit-2026-10-29.md:90, 291`; "Do not remove intermediate certificate issuance while the runner relies on it" — `:145`.
- **Content-addressed certificate cache**: "only safe if its key binds geometry, text measurement/font state, style, backend, proof implementation version and final output/digest context … global source-string-only caching is insufficient" — `…/stability-certification.md:50`.

Recorded as open / unimplemented (candidate directions the project itself named):

- Geometry generations and dependency-tracked proof reuse: "General geometry-generation proofs are unimplemented" — crosswalk `:27`; "establish geometry generations/dependencies before proof reuse" — campaign `:221`; "broader geometry reuse requires explicit geometry/proof ownership" — `TODO.md:43-44`; "Dirty layout/proof reuse needs exact invalidation" — `docs/project/flagged-performance-results-2026-10-20.md:504`.
- One authoritative retained geometry witness through drawing, inspection and certification — `…/stability-certification.md:50`; P0/P1 actions "Profile native flat drawing, projection, inspection and certification object/call attribution before introducing another representation/cache" and "Ablate one duplicate geometry/projection pass, preserving exact final-artifact proof" — `:114-115`.
- Filtered predicates (cheap disjointness first, exact or interval-bounded narrow phase, `unverified` otherwise; CGAL-style) — `…/stability-certification.md:52`.
- Exact discrete predicates on snapped integers, a total independent checker, exhaustive small-scope enumeration — `docs/design/system/layout-guarantees-and-robustness.md:52-80`; "Port-exactness | **Guaranteeable by construction** (currently optimize-and-certify)" — `:219`.
- Build-time compilation as a way to move parse/layout/proof out of the reader's browser (the Ondine model) — `…/stability-certification.md:98`.
- Typed SVG emission fused with final inspection (campaign K) — campaign `:223`.
- "Optimize measured cost, not the number 25 … No performance benchmark in this audit establishes which passes dominate runtime" — `docs/design/system/layout-pass-audit-2026-10-29.md:293-297`.

### Inferences
- The project's rejections share a pattern: an output-equivalent change is dropped when paired timing and allocation do not robustly beat A/A noise, or when it grows a payload cap. Any new proposal will be judged by the same bar (exact output/receipt equality plus a paired, qualified win), so a recommendation should come with a way to measure it — the certificate's own `checks.operations` counter and the `paint-certification` stage observer are deterministic/low-noise candidates.
- "Proof reuse" was rejected in a setting where the duplicated certification was a small share of the work and the backend no longer exists. It has not been tried against today's actual duplication (drawing-time evidence vs certification-time re-derivation; per-pass hard rubric vs final hard rubric vs positioning-seam rubric vs verify). The stability study's "one authoritative geometry witness" idea remains untested as far as the docs record.
- Exact-repeat caching is done; the unexplored reuse dimension is *near*-repeats (edits), which the docs repeatedly gate on "geometry generations".

### Gaps
- I did not read every file in `docs/project/archive/pr449-owned-layout/` (about a dozen further studies); I searched them for proof-reuse and certification-cost statements only.
- The December 2026 `perf(...)` commits have no bodies and I found no dated doc that reports their measured effect; `docs/benchmarks/campaign-2026-10-28.md` and `docs/benchmarks/pr-performance-2026-10-28.md` contain no certification-cost statements.
- I found no record of anyone measuring the layout-side certification layers (a, b, d in Q1) in isolation before today.

## 5. What certification is for, who consumes it, and what any cheaper alternative must respect

### Takeaway
Certification exists to let callers — chiefly agents through `verifyMermaid`, the MCP receipt summary, `strict` renders and the project's own quality tooling — trust that the *final* drawing kept every authored element visible and unclipped, with an honest `unverified` when the checker cannot decide. Its recorded yield is as a finder during development (dozens of real diagrams moved from `unverified`/`failed` to `passed` in late 2026); today all 656 real diagrams and all 547 official-corpus diagrams certify `passed`. A cheaper scheme must keep determinism, an independently falsifiable checker, the three-valued verdict with explicit bounds, the viewport repair and refusal behaviour, and must justify itself on real diagrams.

### Cited Findings

Purpose and guarantees:

- **[CODE/DOC]** Statuses: `passed` / `failed` / `unverified`; "'Passed' means no issue was found within the stated limits, not that the drawing looks good" — `docs/contributing/glossary.md:16`. Scope statement: "These are guarantees about Agentic Mermaid's own geometry. They do not prove every antialiased pixel for an arbitrary installed font, host stylesheet, custom backend or interactive state" — `docs/layout-certification.md:58-60`; the certificate carries its own `limitations` list and `minimumDeviceScale` (`src/scene/paint-certification.ts:2604`).
- **[DOC]** Priority order it protects: "Preserve authored identities, labels, endpoints, membership and chart values. Then satisfy hard geometry and content visibility. Route clarity, crossings, bends … can improve within those constraints" — `docs/layout-certification.md:103-106`.
- **[DOC]** Design rationale: hard conventions are satisfiable "by construction, or by a checker that vetoes and falls back", aesthetic optima are NP-hard so "optimize then certify the value achieved" — `docs/design/system/layout-guarantees-and-robustness.md:33-45`; citing certifying algorithms (McConnell–Mehlhorn–Näher–Schweitzer 2011) — `:73-75, 307-309`.
- **[DOC]** Why fuzzing alone was not enough: recurring 1–2 px failures are "floating-point geometric predicates returning inconsistent signs near degeneracy" — `docs/design/system/layout-guarantees-and-robustness.md:48-52`.
- **[DOC]** Policy weight: "A certificate that passes a wrong drawing" is an *invariant break* that may be reported from any input — `CLAUDE.md` ("Real input decides what we build"); `docs/testing-strategy.md:876-883`. "Verification silently certifies a substituted or unmodeled feature" is listed as a correctness defect — `docs/project/correctness-policy.md:35`.

Consumers of the result:

- `verifyMermaid`: includes graphical evidence, fails with `LAYOUT_UNCERTIFIED` / `GROUP_BREACH` (`docs/layout-certification.md:3-4, 19-21`; `src/agent/verify.ts:433-453`).
- MCP: the receipt summary surfaces status/issues/geometry (`src/mcp/receipt-summary.ts:53-64`); tool text tells agents "verify: call it before trusting the drawing. receipt.layoutCertification.geometry marks a drawing that failed layout certification" (`src/mcp/tool-surface.ts:646`).
- Quality tooling: `quality:report` / `quality:impact` read `.receipt.layoutCertification` for SVG, ASCII and Unicode and rank status changes (`docs/contributing/diagram-quality.md:373-390`); `measureQuality`/`checkQuality` consume `paintCertification` (`docs/layout-certification.md:4-7`; `src/agent/quality.ts:42`); the ugly-detector reads paint findings (`eval/ugly-detector/detect.ts:267`).
- The renderer itself: viewport repair and refusal (`src/graphical-render.ts:198, 247`); PNG device-scale rescaling (`src/png-graphical.ts:67-69`); graph candidate selection uses certification as its feasibility gate and to fall back to the best drawable candidate (`src/layout/certification.ts:444-464, 511-513`).

What it has actually caught (recorded):

- **[DOC, late 2026]** On revision `3c308bceb`, 20 real SVG renders certified `unverified` with `POTENTIAL_OCCLUSION` (official Flowchart #89–#91, #106, #107, C4 #0–#2, Timeline #5, Wardley #8, Agentflow #4, UseCase #11, #13, #14, and five issue fixtures) and official Gantt #6 was `unverified` in the terminal; against main, 35 statuses moved, including main's ASCII/Unicode renders of mermaid#2775 *failing* with `TERMINAL_ROUTE_OVERLAP` — `docs/contributing/diagram-quality.md:392-403`. The report had previously "said 0" while those existed, which is why certification statuses were added to `quality:report` — `:375-378`.
- **[DOC 2026-10-22]** A 704-result preservation corpus held "16 paint findings and eight unverified-paint records" — `docs/project/archive/performance-campaign-2026-10-22.md:167`.
- **[DOC 2026-10]** On a generated population "All 634 shared successes remain unverified for both" engines — `…/layout-exploration/stability-certification.md:12`.
- **[DOC]** CHANGELOG fixes driven by the checker, e.g. "A copied or stale `bundle` route certificate can no longer hide a hitch" (`CHANGELOG.md:1285`), "Paint certification now reports `unverified`, not `passed`, in cases where…" (`CHANGELOG.md:708`), cylinder outline split for paint certification (`CHANGELOG.md:766`).
- **[MEASURED]** Today: `quality:report` → 656 real diagrams, certification not passed: 0 (SVG, ASCII, Unicode); official corpus 547/547 `passed`, 0 viewport repairs (Q3).

Constraints a cheaper alternative must respect (each is stated in the repo):

- **Determinism**: "Layout is **deterministic**: identical input must produce identical geometry" — `CLAUDE.md`. Receipts must also be repeat-stable (the `operations` count was fixed to be identical cold and warm — `CHANGELOG.md:840-845`). Sampling-based or time-budgeted checking would violate this unless seeded and reported.
- **Independent checker**: "The audit must not call the exact computation it is meant to verify; rederive the invariant or compare against rendered pixels, then prove the verifier discriminates with sabotage. Sharing production semantics prevents inconsistency, while independent proof prevents self-certification." — `docs/project/lessons-learned.md:158-164`; "Share expensive production, keep proof independent" — `:152-157`; "An auditor must remain independently falsifiable" — `docs/design/system/correctness-by-construction-consolidation.md:81-85`; "use assertion-local indexes without accepting a producer certificate as geometric truth" — `docs/project/archive/performance-campaign-2026-10-22.md:53`.
- **No unfinished check may pass**: `docs/layout-certification.md:98-99`; code `src/scene/paint-certification.ts:2599`. "Do not convert checker defects into ordinary fallback, replace unverified certificates with a passing label, discard expensive failure cases from totals, or remove safety/caps from the timed path while retaining the old product claim" — `…/layout-exploration/scope-subtraction.md:129`.
- **Final-artifact binding**: the graphical checker "consumes the admitted Scene from the exact positioned artifact … It does not reparse source or run layout again" and "The receipt binds the proof to the secured SVG digest also used for PNG rasterization" — `docs/layout-certification.md:31-41`. "layout proof cannot substitute for final paint or source-correspondence evidence" — crosswalk `:49`. "mutable public objects cannot key cached proofs" — campaign `:54`.
- **Separate proofs stay separate**: "keeping layout proof, paint proof and source correspondence separate" — campaign `:54`; terminal proof is "independently of pixel geometry" — `docs/layout-certification.md:67-68`; "Keep pixel and terminal-cell layout rules in their owning adapters; a common semantic helper does not prove geometry" — `CLAUDE.md`.
- **Default contract**: skipping certification silently in the default path is ruled out (`…/stability-certification.md:61`); `strict` must still refuse anything not `passed` (`docs/layout-certification.md:23-27`).
- **Real-input rule**: "A finding earns code only by occurring in real input … a fix that helps only generated inputs may not add a fallback, retry, budget or special case" — `CLAUDE.md`; `docs/testing-strategy.md:872-886`. A performance mechanism justified only by mesh50-style generated graphs would not qualify.
- **Bundle/payload caps and measurement discipline**: prior candidates were blocked by unchanged payload caps (`docs/project/archive/performance-followup-2026-10-23.md:74`) and by failing A/A controls; "Measure execution and download cost separately" — `CLAUDE.md`.
- **Tests must not test tests / no source greps / no committed derived inventories** — `CLAUDE.md` ("Tests protect behaviour, not other tests"; "Generated artifacts"). Any scheme that moves checking to CI/build time (e.g. exhaustive small-scope proofs) has to fit these rules.
- **Construction is preferred where possible**: "Fix it, by construction where possible" — `docs/testing-strategy.md:880-881`; the correctness-by-construction change "makes inconsistent production states unrepresentable: parse once and project; define paint and route geometry together" — `docs/design/system/correctness-by-construction-consolidation.md:10-13` — while keeping a separate diagnostic.

### Inferences
- The runtime checker currently returns `passed` on every real diagram the project tracks, so on the default path its *runtime* information value is the viewport repair plus protection against regressions, unseen inputs, non-default looks/backends and external families; its *development-time* value (via `quality:report`, tests, fuzzing) is where the recorded catches came from. That asymmetry is the strongest internal argument for alternatives that shift checking earlier (construction-time invariants, witness-carrying producers, test/CI-time exhaustive checks) while keeping a cheap witness check at run time — but it is an inference from "0 of 656 today", not a claim that the checker is unnecessary: the 0 is itself the result of using the checker to drive fixes.
- The constraints rule out three tempting shortcuts: trusting producer certificates as truth, caching certificates by source or public object identity, and probabilistic/sampled checking with a `passed` label. They leave room for (1) a checker that validates a producer-supplied witness with its own independent predicate (already done for terminal paths), (2) eliminating re-derivation by sharing *immutable evidence* (not verdicts) between emission and checking, (3) generation-keyed incremental re-checking of only the geometry an edit dirtied, and (4) an explicit, opt-in, honestly-labelled `unverified` fast path.
- Because the paint check also yields the viewBox, an opt-in "skip" mode would still need a cheap ink-bounds pass, or would have to declare the viewport unrepaired.

### Gaps
- I found no document that quantifies how often the runtime check has changed an outcome for an end user in production (viewport repair, refusal, or `LAYOUT_UNCERTIFIED` in `verify`), as opposed to in the project's own corpora. Hosted-MCP usage telemetry, if any, was not in the repo paths I searched.
- I did not measure non-default looks (sketch/rough backends, palettes), where the docs say proofs are partly `unverified` by scope (`docs/layout-certification.md:60-61`); certification behaviour and cost there may differ materially from the crisp default measured here.
- Whether the owner would accept a contract change for the default path (for example a documented `layoutSafety: 'none'`/preview) is a product decision the docs frame as possible only with profiling evidence for "a desired editor workflow"; no such evidence or decision is recorded.
