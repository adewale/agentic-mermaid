# How other diagram renderers and adjacent layout systems check drawing correctness (state of practice, December 2026)

Research notes. All URLs accessed 2026-12-23. Evidence labels used throughout:

- **[source]**: I read the code or file at the pinned commit (shallow clone on 2026-12-23).
- **[docs]**: I read the project's own documentation page.
- **[snippet]**: I only saw a search-result summary of a primary page, not the page itself.
- **[secondary]**: third-party write-up, directory listing or vendor marketing.

Commits inspected: mermaid-js/mermaid `a6a9120` (develop, 2026-12-23, package version 13.0.0); eclipse-elk/elk `b00ee8a` (2026-12-21); d2lang/d2 `14c73e9` (2026-12-22; `terrastruct/d2` redirects here); maplibre-gl-js `407e5ca` (v6.23.1); penrose `d46d92b` (2026-11-05); graphviz `99a621f` (GitLab, 2026-12-22); adaptagrams `840ebcf` (2025-10-29); vega `2e4001a` (2026-12-22); plantuml `13721a8` (2026-12-21); lukilabs/beautiful-mermaid `2ac8bbb` (2026-05-06); pintora `4854c94` (2026-12-19); nomnoml `3f30d38` (2026-05-30).

## 1. Diagram and graph renderers: is there any post-layout verification at runtime, and what stands in for it?

### Takeaway

Of the renderers inspected, only one runs a bounded geometric inspection of the finished layout on every render: TALA (now inside the D2 repository), which counts node overlaps, route obstructions, text occlusions and hidden terminals per candidate and uses the counts to pick and gate candidates, not to issue a pass/fail verdict to the caller. Every other system relies on construction (layer spacing, hard separation constraints, integrated labeling), cheap diagnostics the algorithm emits as it runs, and test-time oracles (invariant functions, golden screenshots, fuzzing). I found no system that re-derives invariants from the final painted SVG or text output per render.

### Cited Findings

**Mermaid (v13.0.0, released 2026-12-16; a rewrite)**

- npm `latest` is 13.0.0, published 2026-12-16; 12.0.0 was published 2026-09-10 [npm registry query, 2026-12-23] — [npm](https://www.npmjs.com/package/mermaid)
- The README states v13 "is a rewrite of Mermaid", "renders without a browser DOM", and "the same input always gives the same output" [source] — [README.md](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/README.md)
- `packages/core/src/layout/validate.ts` (513 lines) exports `validateLayout(graph, model): string[]`. Its header calls it "Engine-agnostic checks on a LayoutModel, for DDLT-style tests of any layout engine: every coordinate finite, everything placed inside the drawing, no boxes overlapping, groups holding their members, and edges starting and ending at their own boxes". It also checks edge-label clashes. The overlap check is a plain pairwise loop with a 0.5 px slack and no spatial index [source] — [validate.ts](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/packages/core/src/layout/validate.ts)
- `validateLayout` is not called on the render path. A grep of `packages/*/src` (excluding specs and tests) finds callers only in `packages/conformance` and in `validate-grid.ts`; other hits are comments in layout code that refer to the test oracle (for example "validateLayout's label-on-edge-segment invariant will flag it") [source] — [packages/conformance](https://github.com/mermaid-js/mermaid/tree/a6a912066a5ac68ed54725bd67c72203af4fa735/packages/conformance/src)
- 27 diagram packages each ship a `src/layout/invariants.ts` (6,206 lines in total) with functions such as `sequenceLayoutViolations` and `ishikawaLabelOverlaps`. Each is exported only through the package's `testing.ts` entry point; 40 spec/test files import them [source] — [diagram-sequence invariants.ts](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/packages/diagram-sequence/src/layout/invariants.ts)
- Mermaid's porting guide makes the test oracle a completion criterion for a layout: "Done when DDLT-style checks (no overlaps, no NaN, containment) pass on fixtures produced by the v13 parser" [source] — [v13/docs/agents/port-diagram/README.md](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/v13/docs/agents/port-diagram/README.md)
- A ticket record describes one such suite: 342 requirement-diagram fixtures run through two engines (`layered` and ELK), with `validateLayout` plus marker/box/label containment checks, "a mutation test proves the checks fire", crossings snapshotted, and determinism checked for both engines [source] — [v13/docs/agents/runs/520/tickets/570.md](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/v13/docs/agents/runs/520/tickets/570.md)
- Visual regression: every `.mmd` fixture is a Chromium screenshot compared by Argos. "There are about 3,500 fixtures": about 1,370 in the `pr-check` and `baseline` tiers and about 2,400 more photographed only nightly [source] — [AGENTS.md](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/AGENTS.md)
- A PR photographs only what it changes: the `visual` job renders all fixtures to SVG in Node on the PR and on its base, and screenshots only fixtures whose SVG differs. The job and the Argos status "are not required checks"; a maintainer approves differences [source] — [AGENTS.md](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/AGENTS.md)
- Mermaid's guidance separates the two test kinds: "Do not use a picture to test a number. A position, an attribute, a class or a warning is asserted in the package's specs, not in a screenshot." [source] — [AGENTS.md](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/AGENTS.md)
- Nightly fuzzing targets "the parsers and the SVG writer" with a fresh seed; "A crash, a hang, malformed XML or an allow-list violation fails the run" and files an issue naming the seed. The manual-dispatch default is 200,000 mutated inputs. It does not check layout geometry [source] — [fuzz-nightly.yml](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/.github/workflows/fuzz-nightly.yml)
- What v13 does emit at runtime is a typed warning list for information it knowingly dropped or ignored, for example `ASCII_DROPPED`, `ASCII_TOO_WIDE`, `LAYOUT_PIN_IGNORED`, `LAYOUT_PORT_IGNORED`, `ELK_NOT_INSTALLED`, `HTML_NOT_RENDERED`. I found no warning code for overlap or occlusion in the final drawing [source, grep of warning-code literals in `packages/core/src/pipeline/types.ts` and `packages/mermaid/src`] — [core/src/pipeline/types.ts](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/packages/core/src/pipeline/types.ts); [shared/src/ascii/diagram.ts](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/packages/shared/src/ascii/diagram.ts)
- The v13 ASCII path has a "repair router": the layered engine lays out on the cell grid, and only segments that still collide (shared cells, runs along group frames, a segment through a box or label) are re-routed by a windowed A*; "when no route is found the snapped route is kept and the collision reported". Collisions are typed (`'box' | 'label' | 'frame' | 'shared' | 'corner'`) [source] — [core/src/ascii/repair.ts](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/packages/core/src/ascii/repair.ts)
- Argos's customer page says Mermaid's end-to-end suite moved from Cypress to Playwright in August 2026, runs in up to eight parallel CI jobs, and quotes maintainer Sidharth Vinod: "It catches even the smallest visual changes in our diagram rendering". It gives no screenshot counts or bug-rate figures [secondary, vendor page] — [Argos](https://argos-ci.com/customers/mermaid)
- Older state (v11): the v11.16.0 README said the release process relied "heavily on visual regression tests using applitools", and PR visual regression used Argos [snippet of primary README] — [mermaid@11.16.0 README](https://unpkg.com/mermaid@11.16.0/README.md)

**Eclipse ELK / elkjs**

- The `org.eclipse.elk.validateGraph` option (default `false`) validates "before any layout algorithm is applied"; on error "the layout process is aborted and a message is shown to the user" [docs] — [ELK option reference](https://eclipse.dev/elk/reference/options/org-eclipse-elk-validateGraph.html)
- Its only use is in `DiagramLayoutEngine` (the Eclipse service layer). `GraphValidator` checks input structure: an edge is connected, is contained in the right node, and edge sections name real sources and targets. It does not inspect output geometry [source] — [GraphValidator.java](https://github.com/eclipse-elk/elk/blob/b00ee8ada86fbb0ee19b107a4f26c81886d9da44/plugins/org.eclipse.elk.core/src/org/eclipse/elk/core/validation/GraphValidator.java)
- `debugMode` has no reader in the layered algorithm or in `elk.core`. Its readers are mrtree, spore overlap removal, the libavoid bridge and the Graphviz bridge [source, grep for `DEBUG_MODE`] — [elk plugins](https://github.com/eclipse-elk/elk/tree/b00ee8ada86fbb0ee19b107a4f26c81886d9da44/plugins)
- ELK's debugging documentation describes logging and saving the graph before layout, not result verification [snippet] — [Algorithm debugging](https://eclipse.dev/elk/documentation/algorithmdevelopers/algorithmdebugging.html)
- Layout correctness is tested with a JUnit-based framework: "Each graph with each configuration is laid out once with each specified algorithm"; black-box tests inspect results, white-box tests run "while layout is still running" after named processors; graphs come from the `elk-models` repository or a random generator [docs] — [ELK unit tests](https://eclipse.dev/elk/documentation/algorithmdevelopers/unittesting.html)
- The overlap oracle is a test utility: `GraphTestUtils.haveOverlaps` is used by three test classes (`InsidePortLabelTest`, `Issue316Test`, `Issue701Test`). The repository has 167 `*Test.java` files [source] — [GraphTestUtils.java](https://github.com/eclipse-elk/elk/blob/b00ee8ada86fbb0ee19b107a4f26c81886d9da44/test/org.eclipse.elk.alg.test/src/org/eclipse/elk/alg/test/GraphTestUtils.java)
- The layered plugin contains 125 Java `assert` statements (146 across all plugins) [source, grep] — [elk.alg.layered](https://github.com/eclipse-elk/elk/tree/b00ee8ada86fbb0ee19b107a4f26c81886d9da44/plugins/org.eclipse.elk.alg.layered/src)
- Some checks do run in production as hard preconditions inside an algorithm: the scanline compaction code throws `IllegalStateException("Invalid hitboxes for scanline constraint calculation.")`, and an open issue from 2026-12-10 reports users hitting it [source] — [ScanlineConstraintCalculator.java](https://github.com/eclipse-elk/elk/blob/b00ee8ada86fbb0ee19b107a4f26c81886d9da44/plugins/org.eclipse.elk.alg.common/src/org/eclipse/elk/alg/common/compaction/oned/ScanlineConstraintCalculator.java); [elk#1272](https://github.com/eclipse-elk/elk/issues/1272)

**D2 and TALA (D2 repository, 2026-12-22)**

- TALA was open-sourced under MPL-2.0 on 2026-09-07. The announcement says "It finds the best layout by using a default of 3 seeds and choosing the one scored the best", that it "has randomness in the algorithm" but "Given the same seeds and same input, it'll produce the same diagram", and that it scales "nonlinearly" [docs] — [D2 blog](https://d2lang.com/blog/tala-is-open-source/)
- TALA's architecture note: "Each seed starts placement on an independent graph clone. Candidates that pass the early comparison continue through routing and labeling. Completed graphs are validated and scored." The caller's graph "is mutated only after a completed graph has been validated and selected" [source] — [d2talalayout/ARCHITECTURE.md](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2layouts/d2talalayout/ARCHITECTURE.md)
- "Validated" here is structural: `validateCompletedGraph` checks nil/duplicate nodes and edges, endpoints inside the result graph, and finite coordinates and dimensions. It does not check overlap [source] — [result_validate.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2layouts/d2talalayout/result_validate.go)
- The geometric inspection is separate: `quality.Metrics` holds `NodeOverlaps`, `RouteObstructions`, `TextOcclusions`, `HiddenTerminals`, `InteriorCrossings`, `CrossContainerCrossings`, `Crossings`, `Detour`, `RouteLength`. The comment says they "describe a positioned drawing for bounded repair triggers and safety checks. They are not weights or ordering components in the layout score." [source] — [internal/quality/inspection.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2layouts/d2talalayout/internal/quality/inspection.go)
- The inspection is work-bounded: `maxEvaluationWorkUnits = 50_000_000` "bounds the complete candidate-scoring pass", and calibrated constants put the checked-in corpus measurement between 50,000 and 75,000 work units [source] — [internal/quality/evaluation_guard.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2layouts/d2talalayout/internal/quality/evaluation_guard.go)
- The metrics gate speculative repairs by before/after comparison. For example, a trial is rejected if `after.NodeOverlaps > before.NodeOverlaps || after.RouteObstructions > before.RouteObstructions || ...`; a ranked re-layout "replaces the selection when it adds no overlap, obstruction, hidden text or hidden end, and no crossing" [source] — [parallel_label_lanes.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2layouts/d2talalayout/parallel_label_lanes.go); [ARCHITECTURE.md](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2layouts/d2talalayout/ARCHITECTURE.md)
- Candidates are pruned before the expensive stages: "the first two configured seeds run to completion. After the first alignment, a later seed compares its straight line crossings, distances between boxes and possible bends with the same measurements from those two placements. It can stop before gap normalization only when the estimates show a clear disadvantage and both completed reference drawings confirm a lead." [source] — [ARCHITECTURE.md](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2layouts/d2talalayout/ARCHITECTURE.md)
- `quality.Metrics` is not referenced outside `d2layouts/d2talalayout`; the counts are not returned to the D2 caller as diagnostics [source, grep] — [d2 repository](https://github.com/d2lang/d2/tree/14c73e93c1f779d9fdecbc7b920b4415ff1256de)
- D2's renderers call `ValidateRenderTarget` before drawing. Its comment: "Compiler output already satisfies these invariants, but callers of the public render API can construct a Diagram without going through the compiler." It checks route point counts, finite coordinates, non-zero segment length, known arrowheads and fonts, and board-tree limits. It is input admission for the renderer, not overlap checking [source] — [d2target/render_validation.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2target/render_validation.go)
- TALA release notes describe case-by-case fixes, for example one that "prevents edge case where a connection with a long connection label could overlap shapes" [snippet] — [TALA releases](https://github.com/terrastruct/TALA/releases/)

**Graphviz (main, 2026-12-22)**

- `overlap` applies to `fdp`, `neato`, `sfdp`, `circo` and `twopi`, not `dot`. The default is `true` (overlaps kept); `false` uses Prism, otherwise Voronoi; the non-Prism/Voronoi values "can produce bad aspect ratios"; `ipsep` builds overlap constraints into the layout [docs] — [overlap attribute](https://graphviz.org/docs/attrs/overlap/)
- Before routing splines in neato-family layouts, the router tests whether obstacles form a legal arrangement (`Plegal_arrangement`). If not, it warns "some nodes with margin (%.02f,%.02f) touch - falling back to straight line edges" (or "the bounding boxes of some nodes touch" for ortho) and degrades instead of failing [source] — [neatosplines.c](https://gitlab.com/graphviz/graphviz/-/blob/99a621f57268a2bf635f8d3dd2e95435bb4b8608/lib/neatogen/neatosplines.c)
- External labels: the placer counts how many it placed and warns "%zu out of %zu exterior labels positioned." when some could not be placed [source] — [postproc.c](https://gitlab.com/graphviz/graphviz/-/blob/99a621f57268a2bf635f8d3dd2e95435bb4b8608/lib/common/postproc.c)
- `forcelabels` defaults to `true`: "all xlabel attributes are placed, even if there is some overlap with nodes or other labels" [docs] — [forcelabels](https://graphviz.org/docs/attrs/forcelabels/)
- An edge with no spline after routing is reported as an error, "lost %s %s edge", during post-processing [source] — [postproc.c](https://gitlab.com/graphviz/graphviz/-/blob/99a621f57268a2bf635f8d3dd2e95435bb4b8608/lib/common/postproc.c)
- Known capability gaps are warned about up front, not checked afterwards: "Orthogonal edges do not currently handle edge labels", "edge labels with splines=curved not supported in dot", and "flat edge between adjacent nodes one of which has a record shape" [source] — [ortho.c](https://gitlab.com/graphviz/graphviz/-/blob/99a621f57268a2bf635f8d3dd2e95435bb4b8608/lib/ortho/ortho.c); [dotsplines.c](https://gitlab.com/graphviz/graphviz/-/blob/99a621f57268a2bf635f8d3dd2e95435bb4b8608/lib/dotgen/dotsplines.c)
- The spline router has internal consistency errors on its own box path (`checkpath`: "box 0 has LL coord > UR coord") [source] — [routespl.c](https://gitlab.com/graphviz/graphviz/-/blob/99a621f57268a2bf635f8d3dd2e95435bb4b8608/lib/common/routespl.c)
- Regression tests: `tests/test_regression.py` has 377 `def test_` functions, with 265 files in `tests/graphs`; CI has an ASan build-and-test job [source] — [graphviz tests](https://gitlab.com/graphviz/graphviz/-/tree/99a621f57268a2bf635f8d3dd2e95435bb4b8608/tests)

**yFiles (commercial)**

- "Integrated labeling has the advantage of preventing label overlaps completely", at the cost that "with integrated labeling, the overall layout may change after a label is added" [docs] — [yFiles label placement](https://docs.yworks.com/yfiles-html/dguide/label_placement/)
- "Note that generic labeling cannot resolve all overlaps", because "with fixed positions and edge paths, it might not always be possible to completely prevent overlaps" [docs] — [yFiles label placement](https://docs.yworks.com/yfiles-html/dguide/label_placement/)
- Integrated labeling is offered by HierarchicalLayout, OrthogonalLayout, TreeLayout, RadialTreeLayout, CircularLayout, RadialLayout, SeriesParallelLayout and EdgeRouter. The page describes no post-labeling validation report [docs] — [yFiles label placement](https://docs.yworks.com/yfiles-html/dguide/label_placement/)

**Adaptagrams (libavoid, libcola, libvpsc) and OGDF**

- libavoid has 303 `COLA_ASSERT` uses; under `NDEBUG` the macro is `static_cast<void>(0)`, so the checks compile out of release builds [source] — [libavoid/assertions.h](https://github.com/mjwybrow/adaptagrams/blob/840ebcff20dbba36ad03a2160edf7cbaf9859984/cola/libavoid/assertions.h)
- libcola reports failure of its guarantee as data: a caller can "Register to receive information about unsatisfiable constraints", which returns the "unsatisfiable constraints of lowest priority" per axis. libvpsc marks constraints `unsatisfiable` and has `UnsatisfiableException` / `UnsatisfiedConstraint` types [source] — [libcola/cola.h](https://github.com/mjwybrow/adaptagrams/blob/840ebcff20dbba36ad03a2160edf7cbaf9859984/cola/libcola/cola.h); [libvpsc/exceptions.h](https://github.com/mjwybrow/adaptagrams/blob/840ebcff20dbba36ad03a2160edf7cbaf9859984/cola/libvpsc/exceptions.h)
- OGDF defines `OGDF_ASSERT(expr)` and `OGDF_HEAVY_ASSERT(expr)` as empty unless `OGDF_DEBUG` is set; heavy assertions additionally need `OGDF_HEAVY_DEBUG` [source, fetched raw file] — [ogdf/basic/basic.h](https://github.com/ogdf/ogdf/blob/master/include/ogdf/basic/basic.h)

**Penrose**

- Penrose's warning type is `Warning = StyleWarning` (implicit override, no-op delete, layer cycle, group cycle, shape in multiple groups, bbox approximation). There is no warning for an unsatisfied constraint [source] — [core/src/types/errors.ts](https://github.com/penrose/penrose/blob/d46d92b7b39c6ef6539a38e8a8f7472ebb5d0502/packages/core/src/types/errors.ts)
- The optimizer exposes a status (`UnconstrainedRunning`, `UnconstrainedConverged`, `EPConverged`, `Error`), which says whether the exterior-point method converged, not which constraints hold [source] — [core/src/engine/Optimizer.ts](https://github.com/penrose/penrose/blob/d46d92b7b39c6ef6539a38e8a8f7472ebb5d0502/packages/core/src/engine/Optimizer.ts)
- Penrose documentation states that "all constraint functions are implemented as energy functions" and that it finds "a local minimum of the energy function" [snippet] — [Penrose constraints reference](https://penrose.cs.cmu.edu/docs/ref/constraints)

**Smaller renderers and PlantUML**

- lukilabs/beautiful-mermaid: the only overlap/collision mentions in `src/layout-engine.ts` are comments about ELK's label placement and parallel-edge spacing. No verification pass exists; tests are parser, layout and ASCII unit tests with golden test data [source] — [beautiful-mermaid src](https://github.com/lukilabs/beautiful-mermaid/tree/2ac8bbbb060ca0a65a6a21f3200bd99b1587b488/src)
- Pintora: overlap/collision terms appear only in routing utilities (`manhattan-router.ts`, `line-util.ts`, `graph-scene/routing.ts`), which avoid obstacles while routing [source] — [pintora-diagrams util](https://github.com/hikerpig/pintora/tree/4854c94fe4962e9f8e2fd24abf87532efdb6d1bb/packages/pintora-diagrams/src/util)
- Nomnoml: no file under `src/` mentions overlap, collision or validate [source, grep] — [nomnoml src](https://github.com/skanaar/nomnoml/tree/3f30d38556e93b89231d7c11ef7ef93faf525d90/src)
- PlantUML: one class named `CollisionDetector` exists in the activity-diagram tile code and is referenced only from its own file under `src/main` [source, grep; behaviour not traced] — [CollisionDetector.java](https://github.com/plantuml/plantuml/blob/13721a812bd75b92c36a5cb1b3846607c175fd91/src/main/java/net/sourceforge/plantuml/activitydiagram3/ftile/CollisionDetector.java)

**Excalidraw and tldraw (interactive editors)**

- Excalidraw's elbow arrows are routed with a grid shortest-path search that avoids shapes; the stated performance goal was "at least 120Hz smooth rendering with ~50 elbow arrows re-routing every frame" [snippet of maintainer blog] — [Building Elbow Arrows, Part 2](https://plus.excalidraw.com/blog/building-elbow-arrows-part-two)

### Inferences

- The dominant pattern is to keep the geometric oracle and run it at test time. Mermaid v13 is the clearest case: it wrote an engine-agnostic checker with almost the same hard invariants this project certifies (finite, inside the drawing, no box overlap, containment, edge ends on their boxes, label clashes), and deliberately exports it only to tests.
- TALA is the closest peer to "lay out several candidates and inspect each". Three differences matter for cost: it inspects the layout graph, not final rendered output; the counts are comparative (reject a trial that makes any count worse) and never a three-valued verdict; and later candidates are abandoned early using cheap estimates against two completed references.
- Where a system does make a guarantee, it comes from the placement mechanism (dot's rank and separation, yFiles integrated labeling, libcola separation constraints), and the system reports only the cases where the mechanism knows it gave up (Graphviz "N out of M exterior labels positioned", libcola's unsatisfiable-constraint list).
- Graphviz's `forcelabels=true` default is a product decision that a possibly overlapping label is better than a missing one. yFiles makes the same trade explicit by offering two labeling modes.
- Mermaid's test-time checker uses an O(n²) pairwise loop. A test oracle does not need a spatial index, so it can stay simple and obviously correct; the expense is paid in CI, not per render.
- Java `assert` is off unless the JVM is started with assertions enabled, and a grep of elkjs's `build.gradle` found no assertion-enabling compiler flag, so ELK's 146 assertions are probably inactive in elkjs. I did not confirm this against GWT's compiler documentation.
- Dot's "no node overlap by construction" follows from its rank assignment and separation constraints. I did not fetch a Graphviz page that states this as a guarantee; treat it as inferred from the algorithm and from `overlap` not applying to dot.

### Gaps

- **draw.io / mxGraph, Kroki, Structurizr, Typst and TikZ diagram packages, WebCola:** not inspected. No finding either way.
- **yFiles internals:** closed source. Only public documentation was read; whether a debug or validation mode exists is unknown.
- **PlantUML/Smetana:** only a grep; I did not trace what `CollisionDetector` does or whether the Smetana port keeps Graphviz's warnings.
- **TALA cost:** the source gives a work-unit bound but no share-of-render-time figure. A runtime benchmark is linked from the announcement ([d2lang/d2-benchmarks](https://github.com/d2lang/d2-benchmarks)) and was not read.
- **Mermaid v13 ASCII collisions:** `RepairResult.unresolved` exists, but I did not trace whether unresolved collisions reach the public warnings list.
- **Mermaid v13 "render-property tests":** AGENTS.md mentions them; I did not locate or read them. No `fast-check` dependency was found in any `package.json`.
- **Excalidraw/tldraw arrow binding:** only a search summary of the Excalidraw blog; no source read for binding validation.

## 2. Adjacent systems with the same "is the final picture legible" problem under hard performance budgets

### Takeaway

Systems with real-time budgets make the collision check the placement mechanism itself (insert into a uniform grid if free, otherwise hide or move) and bound it by time slice, so no separate verification pass exists. Systems where correctness is contractual (PCB design) split the work in two: a cheap constructive check during interactive edits, and a full, user-initiated design-rule check before output.

### Cited Findings

**Map label engines**

- Mapbox GL's collision detection processes items "in order of their importance": compute a bounding geometry, test whether it fits in unused space, then insert it or mark it collided. `GridIndex` holds rectangles (point labels) and circles (line labels) in a cell grid; "We derived the 30px-square cell size by experimental profiling of common map animations"; the aim is to "keep collision detection time linear in the number of labels" [docs, wiki dated 2017-2018] — [mapbox-gl-native wiki](https://github.com/mapbox/mapbox-gl-native/wiki/Collision-Detection)
- The same page sets the budget: "synchronous calculations that take more than a few milliseconds are unacceptable", while "latency of a couple hundred milliseconds in actually detecting a new collision is perceptually acceptable". Collision shapes are approximations: for pitched text "a viewport-aligned rectangle can still serve as a reasonable approximation" [docs] — [mapbox-gl-native wiki](https://github.com/mapbox/mapbox-gl-native/wiki/Collision-Detection)
- MapLibre GL JS 6.23.1 builds its `GridIndex` with 25 px cells over the viewport plus 100 px padding. The class comment: "At query time, full geometry comparisons are only done for items that share at least one cell. As long as the geometries are relatively uniformly distributed across the plane, this greatly reduces the number of comparisons necessary." [source] — [grid_index.ts](https://github.com/maplibre/maplibre-gl-js/blob/407e5ca0c2aae7de2a3d739baf1836fc521050bd/src/symbol/grid_index.ts); [collision_index.ts](https://github.com/maplibre/maplibre-gl-js/blob/407e5ca0c2aae7de2a3d739baf1836fc521050bd/src/symbol/collision_index.ts)
- Placement is time-sliced: `shouldPausePlacement` returns true once `(now() - startTime) > 2` (milliseconds) unless a full placement is forced, and the work resumes on a later frame [source] — [pauseable_placement.ts](https://github.com/maplibre/maplibre-gl-js/blob/407e5ca0c2aae7de2a3d739baf1836fc521050bd/src/style/pauseable_placement.ts)
- A new placement starts only once the previous one is no longer "recent": `commitTime + fadeDuration * durationAdjustment > now` [source] — [placement.ts](https://github.com/maplibre/maplibre-gl-js/blob/407e5ca0c2aae7de2a3d739baf1836fc521050bd/src/symbol/placement.ts)
- `showCollisionBoxes` is a debug overlay switch on the map object [source] — [map.ts](https://github.com/maplibre/maplibre-gl-js/blob/407e5ca0c2aae7de2a3d739baf1836fc521050bd/src/ui/map.ts)

**Browser layout engines**

- Chromium's policy: "`DCHECK()`s are only evaluated on developer builds, test infrastructure and a minuscule in-the-wild population"; they "provide a fallback mechanism to check for invariants where the test being performed is too expensive (either in terms of generated code size or performance) to verify in production builds" [docs] — [Chromium checks.md](https://chromium.googlesource.com/chromium/src/+/HEAD/styleguide/c++/checks.md)
- The same page states the cost of that choice: "since it disappears in production builds, it's only verified in tests", and prefers `CHECK()` where affordable because "great effort and care has gone into making the crash instructions nearly free on modern CPUs". "All invariant failures should be seen as P1 bugs, regardless of their crash rate." [docs] — [Chromium checks.md](https://chromium.googlesource.com/chromium/src/+/HEAD/styleguide/c++/checks.md)
- LayoutNG fragment-tree consistency is enforced with DCHECKs added in individual commits, for example "Ensure fragment tree consistency just after subtree layout" [snippet, commit title only] — [Chromium commit eed320e](https://chromium.googlesource.com/chromium/src/+/eed320ecc8d9a283f9cde7adfb98e54c6bf40470)
- The LayoutNG design write-up says explicit input and output data structures mean "accessing the previous state isn't allowed", which removes a class of bugs structurally [snippet] — [RenderingNG deep-dive: LayoutNG](https://developer.chrome.com/docs/chromium/layoutng)

**Typesetting**

- TeX reports overfull and underfull boxes as "diagnostic warning messages", not errors. Each paragraph line becomes an `\hbox` "which the engine will subsequently check and report on"; `\hfuzz` sets how far content may exceed the box before it is reported; an overfull line gets a visible black rule in the output [secondary, Overleaf documentation] — [Overleaf: overfull/underfull boxes](https://www.overleaf.com/learn/how-to/Understanding_underfull_and_overfull_box_warnings); [Overleaf: \hfuzz](https://www.overleaf.com/learn/%5Chfuzz)

**Chart libraries**

- Vega's axis-label overlap removal has two methods: `parity` ("hide every other item until there is no more overlap") and `greedy` ("sequentially scan and hide" items that overlap the last visible one) [source] — [vega-view-transforms Overlap.js](https://github.com/vega/vega/blob/2e4001aadc3a65f574530dcec3e69b3e3aa8762e/packages/vega-view-transforms/src/Overlap.js)
- Vega-Lite's defaults: `labelOverlap` is `true` for non-nominal fields with non-log scales, `"greedy"` for log scales, otherwise `false`; `labelSeparation` is "the minimum separation that must be between label bounding boxes for them to be considered non-overlapping" [snippet of primary docs] — [Vega axes docs](https://vega.github.io/vega/docs/axes)
- Vega's `label` transform uses an occupancy bitmap (`vega-label/src/util/Bitmap.js`, `markBitmaps.js`) [source] — [vega-label](https://github.com/vega/vega/tree/2e4001aadc3a65f574530dcec3e69b3e3aa8762e/packages/vega-label)
- The associated paper says the algorithm "leverages an occupancy bitmap to accelerate overlap detection", so cost does not depend on the number or geometric complexity of marks, and claims "significant performance improvements over the state-of-the-art approach" that approximates each mark with points. No figures were on the abstract page [docs, arXiv abstract] — [arXiv:2405.10953](https://arxiv.org/abs/2405.10953)
- ECharts has `labelLayout.hideOverlap` ("If hide the overlapped labels"), implemented in `labelLayoutHelper.ts`; the label layout manager is skipped when `labelLayout` is not specified [snippet of primary source and docs] — [echarts labelLayoutHelper.ts](https://apache.googlesource.com/echarts/+/refs/heads/master/src/label/labelLayoutHelper.ts)

**EDA / PCB design-rule checking (KiCad 9.0)**

- The design rule checker is user-initiated: "To use the design rule checker, click the icon in the top toolbar, or select Design Rules Checker from the Inspect menu." [docs] — [KiCad 9.0 PCB editor manual](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html)
- "KiCad can automatically prevent some design rule violations while routing tracks, but many others cannot be prevented automatically." [docs] — [KiCad 9.0 PCB editor manual](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html)
- Interactive edits use the constructive check: "Ordinarily the router will prevent you from dragging a footprint into a position that violates DRC"; "To force a drag to be committed even if it violates DRC, Ctrl-click"; but "No DRC checking is done when moving footprints with the Move command" [docs] — [KiCad 9.0 PCB editor manual](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html)
- Thoroughness is a setting with a stated cost: with "Report all errors for each track", "all clearance errors will be reported for each track segment", which "will result in the design rule checker running more slowly" [docs] — [KiCad 9.0 PCB editor manual](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html)
- Each rule has a severity (error marker, warning marker, or ignored); "Setting a rule to Ignore ... will completely disable the corresponding design rule check"; individual violations can be excluded and "are remembered between runs" [docs] — [KiCad 9.0 PCB editor manual](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html)
- Stale derived geometry is tracked instead of recomputed: "By default, zone filling is a manual process rather than occurring every time an object changes", and KiCad "will check that zones have been updated and warn you before generating outputs or running DRC" [docs] — [KiCad 9.0 PCB editor manual](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html)
- `DRC_RTREE` "implements an R-tree for fast spatial and layer indexing of connectable items"; its search visitor runs the shape collision test with the required clearance and stops at the first hit [snippet of primary Doxygen] — [KiCad DRC_RTREE](https://docs.kicad.org/doxygen/classDRC__RTREE.html)
- A 2020 developer thread reported a rewritten distance-reporting clearance check taking about 4 minutes against 14 seconds for the old one on a 16-layer board, because "the old DRC code was pretty heavily optimized around the idea of only needing to know if the clearance was violated" [snippet of primary mailing list] — [kicad-developers msg43715](https://archive.lists.launchpad.net/kicad-developers/msg43715.html)
- A KiCad 9.0 issue reports DRC becoming "very slow / stuck" with creepage checks on boards with more than 3,000 pads [snippet] — [kicad#21482](https://gitlab.com/kicad/code/kicad/-/issues/21482)

**UI layout linters and visual testing**

- Android's Accessibility Test Framework is "a check-based system" run from Espresso tests (`AccessibilityChecks`), with checks such as touch target size and text contrast; it runs in tests or on demand through the Accessibility Scanner app [snippet of primary docs] — [Android accessibility checking](https://developer.android.com/training/testing/espresso/accessibility-checking)

### Inferences

- Map engines show that a hard latency budget and a no-overlap goal are reconciled by merging check and placement into one greedy pass over an index, accepting approximate collision shapes, and accepting bounded staleness. Nothing re-verifies the committed frame.
- For the small element counts of a typical diagram, a uniform grid has lower constant cost than a tree: MapLibre's own comment conditions the grid's benefit on roughly uniform distribution, and its cell size was chosen by profiling.
- KiCad's history is direct evidence that a decision-only predicate (is the clearance violated: yes or no, stop at first hit) can be more than an order of magnitude cheaper than a measuring one (how far apart), and that reporting every violation is slower than reporting the first.
- KiCad is the closest industrial analogue of certifying final geometry, and even there the full check is on demand, has per-rule severity, and is gated at the output step, not on every edit.
- TeX's overfull-box report costs nearly nothing because the line breaker already computed the quantity. It also marks the defect in the output itself.
- Chromium's document describes the trade-off precisely: checks too expensive for production move to debug and test builds, with the admitted risk that they are then verified only by tests.
- Vega's bitmap approach is evidence for rasterised occupancy as an alternative to pairwise geometric tests when the question is "is this region already inked".

### Gaps

- **Google Maps, Mapnik placement finder:** not researched beyond a patent title ([US10460495B1](https://patents.google.com/patent/US10460495), "Efficient label insertion and collision handling"), which I did not read.
- **Servo, WebKit, WPT reftests:** not researched. The Chromium LayoutNG DCHECK examples are commit titles from search results; I did not read the Blink code.
- **MapLibre `fadeDuration` default:** I recall 300 ms but did not re-verify it in this session.
- **KiCad interactive router modes** ("Highlight collisions", "Shove", "Walk around", "Allow DRC violations"): the manual section defining them was outside the chunks I read. Hierarchical and scanline DRC in commercial IC tools was not researched.
- **Android clipped-text and overlap checks, Figma Auto Layout, Storybook/Chromatic, Percy, Applitools, Plotly, Observable Plot, D3 label collision, Typst:** not researched or not confirmed. The Android search found no source for a clipped-text check.
- **TeX:** sources are Overleaf documentation, not Knuth's text.

## 3. AI and agent-facing renderers: who returns machine-readable layout diagnostics to agents, what do they check, and when?

### Takeaway

Agent-facing diagram tools in December 2026 mostly return syntax validity plus a rendered image and expect the model to review the picture. Machine-readable geometric feedback exists in a few places but is narrow: tldraw's agent kit lints three defect types on shapes the agent just created, and D2's MCP server lints animation and warns when text would be too small to read. I found no other tool returning a per-render verified geometry verdict.

### Cited Findings

- D2 ships an MCP server (`server.json`, version 0.10.0) described as "Look up D2 syntax, render diagrams locally, and review animations with storyboards and motion lint". Its tools are `check`, `render`, `lint_motion`, `storyboard` and `guide` [source] — [d2 server.json](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/server.json); [internal/d2cli](https://github.com/d2lang/d2/tree/14c73e93c1f779d9fdecbc7b920b4415ff1256de/internal/d2cli)
- D2's `check` tool compiles and returns structured diagnostics (code, file, line, column, message), shape and connection counts, optional formatted source, and opt-in source warnings such as `unmatched-glob` and `overwritten-style`. These are source-level, not geometric [source] — [mcp_check.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/internal/d2cli/mcp_check.go)
- D2's `render` tool adds one geometric warning computed from data it already has: if the smallest font would be under 9 px at the output scale, it returns "smallest text is about N px tall in this image and may be unreadable. Split the diagram into layers" and suggests a `max_dimension` [source] — [mcp_render.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/internal/d2cli/mcp_render.go)
- D2's `d2lint` package "reviews compiled diagrams for potential authoring problems"; its diagnostics are advisory and carry source positions. The four codes are all about animation: `crowded-step`, `hidden-cue`, `replaced-id`, `short-label`. It is invoked on demand (`d2 lint --motion`, MCP `lint_motion`) [source] — [d2lint/motion.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2lint/motion.go)
- D2's agent skill makes the model the checker for static layout: "Never return a diagram without compiling and looking at the rendered output", then a visual checklist that includes "Clipped, tiny, or overlapping labels and tangled crossings: regroup containers, try --layout=elk" [source] — [skills/d2/SKILL.md](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/skills/d2/SKILL.md)
- tldraw's agent starter kit sends the model a screenshot plus structured shape data, and its context includes "Lints identifying potential issues with shapes on the canvas" [docs] — [tldraw agent starter kit](https://tldraw.dev/starter-kits/agent)
- The lint types are exactly three: `'growY-on-shape' | 'overlapping-text' | 'friendless-arrow'` [source] — [AgentCanvasLint.ts](https://github.com/tldraw/tldraw/blob/main/templates/agent/shared/types/AgentCanvasLint.ts)
- `AgentLintManager` "Tracks shapes created by the agent during a prompt chain and computes lints on them", and keeps a set of lint keys "already ... surfaced to the agent" that "won't be shown again in subsequent prompts" [source] — [AgentLintManager.ts](https://github.com/tldraw/tldraw/blob/main/templates/agent/client/agent/managers/AgentLintManager.ts)
- tldraw also sanitises model output before applying it (`ensureShapeIdExists`, `ensureShapeIdIsUnique`, `ensureValueIsVec`, `ensureValueIsNumber`); a failed action's error message is returned to the model so it can correct itself [docs] — [tldraw agent starter kit](https://tldraw.dev/starter-kits/agent)
- Mermaid v13's own repository includes `language-server` and `language-service` packages and typed render warnings; I found no MCP manifest in any package [source, grep] — [mermaid packages](https://github.com/mermaid-js/mermaid/tree/a6a912066a5ac68ed54725bd67c72203af4fa735/packages)
- Third-party Mermaid MCP servers expose validate-then-render: `rtuin/mcp-mermaid-validator` runs the Mermaid CLI and returns an error or an image; others (`validate_mermaid`, `validate_mermaid_syntax`, `validate_mermaid_diagram`) return validity status with error text. Listings describe syntax validation only [secondary, directory listings] — [@rtuin/mcp-mermaid-validator](https://www.npmjs.com/package/@rtuin/mcp-mermaid-validator); [mermaid-lint-mcp listing](https://lobehub.com/en/mcp/yaodebian-mermaid-lint-mcp)
- The `mcp_excalidraw` README recommends a feedback loop combining `describe_scene` and `get_canvas_screenshot` for high-quality diagrams [snippet of primary README] — [mcp_excalidraw README](https://raw.githubusercontent.com/yctimlin/mcp_excalidraw/HEAD/README.md)
- A third-party review of Drawgent (a Rust tool connecting coding agents to an Excalidraw canvas) describes a `check_layout` "geometry lint that runs with no screenshot at all", positioned as the cheap option beside screenshot-based views [secondary; not confirmed against the project's repository] — [Drawgent review](https://baeseokjae.github.io/posts/drawgent-coding-agent-excalidraw-canvas-2026/)

### Inferences

- The prevailing agent loop is "syntax check, render, look at the image". It moves the cost of geometric verification onto the model's vision and context window, and it is not deterministic.
- tldraw's lint manager applies two cost controls worth noting: it checks only what changed (shapes created in the current prompt chain), and it reports each finding once.
- Structured geometric diagnostics returned to an agent are rare enough that a machine-readable verdict is a differentiating feature. None of the tools found returns a three-valued verified/failed/unverified result.
- D2 treats lint as an on-demand tool separate from `render`, so a caller that does not ask for it does not pay for it.

### Gaps

- **Mermaid Chart's hosted AI repair and its MCP server:** only a Composio directory listing was found (validates syntax and renders to a widget). No primary documentation read.
- **mermaid-cli (`mmdc`) validation behaviour:** not inspected.
- **Drawgent `check_layout` rules:** the repository is reportedly on tangled.org and was not read.
- **Excalidraw's official MCP server:** not read.
- **tldraw lint thresholds and cost:** I read type names and comments, not the detection functions.

## 4. Where systems do verify at runtime, which efficiency techniques recur?

### Takeaway

Seven techniques recur across the systems above. The most common is to have the producing algorithm report its own known failures as it goes. The others are comparative or decision-only checks, hard work or time budgets, pruning candidates before the costly stages, checking only what changed, uniform grids or bitmaps in place of trees, and moving exhaustive checking to debug builds, CI or an on-demand command.

### Cited Findings

- **By-product diagnostics from the producer.** Graphviz counts placed external labels and warns when some were not placed; libcola returns the unsatisfiable constraints; Mermaid v13's ASCII repair router keeps the snapped route and reports the collision when A* finds no route; TeX reports overfull boxes from quantities the line breaker already holds — [postproc.c](https://gitlab.com/graphviz/graphviz/-/blob/99a621f57268a2bf635f8d3dd2e95435bb4b8608/lib/common/postproc.c); [libcola/cola.h](https://github.com/mjwybrow/adaptagrams/blob/840ebcff20dbba36ad03a2160edf7cbaf9859984/cola/libcola/cola.h); [repair.ts](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/packages/core/src/ascii/repair.ts); [Overleaf](https://www.overleaf.com/learn/how-to/Understanding_underfull_and_overfull_box_warnings)
- **Precondition check, then degrade.** Graphviz tests obstacle legality once before routing and falls back to straight edges with a warning — [neatosplines.c](https://gitlab.com/graphviz/graphviz/-/blob/99a621f57268a2bf635f8d3dd2e95435bb4b8608/lib/neatogen/neatosplines.c)
- **Repair only the offending part.** Mermaid v13 ASCII: "Those segments, and only those, are re-routed by an A* over cells with a turn penalty; everything else keeps the engine's route", with the search "bounded to a window around the colliding stretch, grown a few times" — [repair.ts](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/packages/core/src/ascii/repair.ts)
- **Comparative gating instead of absolute verification.** TALA accepts a trial only if no defect count rises relative to the baseline — [parallel_label_lanes.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2layouts/d2talalayout/parallel_label_lanes.go)
- **Explicit work or time budget.** TALA caps candidate scoring at 50,000,000 work units with a corpus-calibrated expected range; MapLibre pauses placement after 2 ms per frame — [evaluation_guard.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2layouts/d2talalayout/internal/quality/evaluation_guard.go); [pauseable_placement.ts](https://github.com/maplibre/maplibre-gl-js/blob/407e5ca0c2aae7de2a3d739baf1836fc521050bd/src/style/pauseable_placement.ts)
- **Prune candidates before the expensive stages.** TALA stops a later seed "before gap normalization" when estimates show "a clear disadvantage and both completed reference drawings confirm a lead"; "A failed reference, an ambiguous preview or a reference with a shape or text conflict keeps the candidate in play" — [ARCHITECTURE.md](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2layouts/d2talalayout/ARCHITECTURE.md)
- **Request extra diagnostics only where needed.** TALA: "Request extra diagnostics only in the passes that need them. The ordinary score and inspections have no use for fork classification", and nested metrics are kept "out of the metrics cached and copied with every layout candidate" — [inspection.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2layouts/d2talalayout/internal/quality/inspection.go)
- **Check only what changed.** tldraw lints only shapes created in the current prompt chain and surfaces each lint once; Mermaid's CI screenshots only fixtures whose SVG differs from the base; KiCad's router checks the item being dragged — [AgentLintManager.ts](https://github.com/tldraw/tldraw/blob/main/templates/agent/client/agent/managers/AgentLintManager.ts); [Mermaid AGENTS.md](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/AGENTS.md); [KiCad manual](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html)
- **Uniform grid or bitmap in place of a tree.** Mapbox/MapLibre `GridIndex` (cell size chosen by profiling; near-constant-time queries keep detection "linear in the number of labels"); Vega's occupancy bitmap — [mapbox-gl-native wiki](https://github.com/mapbox/mapbox-gl-native/wiki/Collision-Detection); [grid_index.ts](https://github.com/maplibre/maplibre-gl-js/blob/407e5ca0c2aae7de2a3d739baf1836fc521050bd/src/symbol/grid_index.ts); [arXiv:2405.10953](https://arxiv.org/abs/2405.10953)
- **Decision-only predicates with early exit.** KiCad's R-tree visitor stops at the first hit, and the old clearance code was "heavily optimized around the idea of only needing to know if the clearance was violated" — [KiCad DRC_RTREE](https://docs.kicad.org/doxygen/classDRC__RTREE.html); [kicad-developers msg43715](https://archive.lists.launchpad.net/kicad-developers/msg43715.html)
- **Approximate collision shapes.** Mapbox uses rectangles and circles and accepts imprecision for pitched text — [mapbox-gl-native wiki](https://github.com/mapbox/mapbox-gl-native/wiki/Collision-Detection)
- **Debug-only assertions.** Chromium DCHECK, libavoid `COLA_ASSERT` under `NDEBUG`, OGDF `OGDF_ASSERT` / `OGDF_HEAVY_ASSERT` — [Chromium checks.md](https://chromium.googlesource.com/chromium/src/+/HEAD/styleguide/c++/checks.md); [libavoid/assertions.h](https://github.com/mjwybrow/adaptagrams/blob/840ebcff20dbba36ad03a2160edf7cbaf9859984/cola/libavoid/assertions.h); [ogdf basic.h](https://github.com/ogdf/ogdf/blob/master/include/ogdf/basic/basic.h)
- **Oracle in CI only.** Mermaid `validateLayout` and per-diagram invariants over the fixture corpus; ELK black-box and white-box layout tests over `elk-models` and random graphs — [validate.ts](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/packages/core/src/layout/validate.ts); [ELK unit tests](https://eclipse.dev/elk/documentation/algorithmdevelopers/unittesting.html)
- **On-demand or opt-in checking with severity levels.** KiCad DRC (user-initiated, per-rule error/warning/ignore, exclusions remembered); D2 `lint_motion`; ELK `validateGraph` (off by default) — [KiCad manual](https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html); [d2lint/motion.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2lint/motion.go); [ELK validateGraph](https://eclipse.dev/elk/reference/options/org-eclipse-elk-validateGraph.html)
- **Nightly fuzzing with replayable seeds.** Mermaid's nightly fuzz files one issue naming the seed and case for local replay — [fuzz-nightly.yml](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/.github/workflows/fuzz-nightly.yml)
- **Mutation-testing the oracle.** Mermaid's requirement-diagram suite records that "a mutation test proves the checks fire" — [tickets/570.md](https://github.com/mermaid-js/mermaid/blob/a6a912066a5ac68ed54725bd67c72203af4fa735/v13/docs/agents/runs/520/tickets/570.md)

### Inferences

- No surveyed system keeps an independent second implementation of the invariants on the hot path. Independence, where it exists, is in the test oracle (Mermaid `validateLayout`, ELK `GraphTestUtils`), and determinism is what lets a CI result stand in for a runtime one: Mermaid v13 states "the same input always gives the same output" and tests determinism per engine.
- For a deterministic renderer, a certified result is a pure function of input, options and code version. That makes a test-time or cached verdict transferable to runtime in a way it is not for TALA with random seeds or for a map that changes every frame. This is my reasoning, not a practice I observed stated by any project.
- TALA's early-stop rule suggests an ordering for multi-candidate pipelines: complete a small fixed reference set, then compare later candidates on cheap pre-routing estimates and finish only those that could still win.
- The budget designs differ in what happens at exhaustion. MapLibre resumes next frame; TALA's bound is set far above the measured corpus (50,000,000 against 50,000 to 75,000), so it functions as a safety stop, not a routine outcome.

### Gaps

- **Sampling in production:** I found no diagram or layout system that verifies a sampled fraction of production renders. Chromium's "very small subset of Canary builds" running DCHECKs is the only sampled-population example.
- **Background or asynchronous verification after returning the result:** not found in any diagram renderer. MapLibre's time-sliced placement is the nearest case.
- **Property-based testing of layout geometry as an explicit justification for skipping runtime checks:** no project states this. Mermaid's fuzzing covers parsers and the SVG writer, not layout geometry.
- **Measured cost of any runtime check as a share of render time:** none of the sources gives one.

## 5. Documented user-visible failures in systems with no runtime check: what does skipping the check cost?

### Takeaway

Systems without a runtime check accumulate overlap and routing defects that users find and report, and some stay open for years. The volumes I could measure are modest relative to total issue counts (roughly 4 to 7 percent of issues mention overlap), and the reports cluster in the weakly constrained parts of a drawing: edge labels, subgraph titles, self-loops and routing through nodes.

### Cited Findings

- Mermaid issue tracker on 2026-12-23: 835 open and 3,320 closed issues in total. Issues matching `overlap OR overlapping OR overlaps OR overlapped`: 188 in total, 52 open [GitHub search API; full-text match, not a classified count] — [mermaid issue search](https://github.com/mermaid-js/mermaid/issues?q=is%3Aissue+overlap+OR+overlapping+OR+overlaps+OR+overlapped)
- Title-only matches in Mermaid: "overlap" 8 open and 40 closed; "overlapping" 3 open and 12 closed; "label overlap" 2 open and 14 closed; "clipped" 0 open and 9 closed; "cut off" 0 open and 15 closed [GitHub search API] — [mermaid issues](https://github.com/mermaid-js/mermaid/issues)
- "Multiline title in flowchart subgraphs is overlapped by nodes", opened 2022-11-17, 54 reactions, 29 comments, closed — [mermaid#3806](https://github.com/mermaid-js/mermaid/issues/3806)
- "Partial overlap of flowchart subgraph", opened 2023-10-27, 34 reactions, still open — [mermaid#4990](https://github.com/mermaid-js/mermaid/issues/4990)
- "C4 context graph relationship text overlaps resources and boxes", opened 2022-07-11, 34 reactions, closed — [mermaid#3221](https://github.com/mermaid-js/mermaid/issues/3221)
- "Subgraph label spacing is missing left/right and bottom spacing", opened 2020-01-16, 62 reactions, closed — [mermaid#1209](https://github.com/mermaid-js/mermaid/issues/1209)
- Reports continue after the v13 rewrite and its test oracle: "C4: relation labels are drawn far from their lines, some outside the boundary" (2026-12-07, open); "ELK: two self-transitions on one state collapse into flat loops, with a line through a label" (2026-11-06, open); "[v13] Swimlane layout draws parallel edges a few pixels apart when their boxes differ in width" (2026-12-16, open) — [mermaid#9236](https://github.com/mermaid-js/mermaid/issues/9236); [mermaid#8706](https://github.com/mermaid-js/mermaid/issues/8706); [mermaid#9396](https://github.com/mermaid-js/mermaid/issues/9396)
- A performance report on the same tracker: "ELK, the default layout, blocks the main thread for over 20 seconds on a 150-node flowchart" (2026-11-12, open) — [mermaid#8777](https://github.com/mermaid-js/mermaid/issues/8777)
- ELK: 786 issues in total; 7 open and 48 closed match overlap terms. Open examples: "Edge-Node overlap in JSON format" (2024-11-27), "Edge labels are overlapped" (2021-06-21), "ELK Radial: WEDGE_COMPACTION creates node overlaps and does not terminate" (open since 2017-09-27) [GitHub search API] — [elk#1093](https://github.com/eclipse-elk/elk/issues/1093); [elk#764](https://github.com/eclipse-elk/elk/issues/764); [elk#254](https://github.com/eclipse-elk/elk/issues/254)
- elkjs: 4 open and 17 closed issues match overlap terms [GitHub search API] — [elkjs issues](https://github.com/kieler/elkjs/issues?q=is%3Aissue+overlap)
- Graphviz: "In recent versions, some edges in dot are routed through nodes"; the reporter says routing through nodes occurs "even in cases where a more optimal (without any edge-node-crossings) routing seems to be available" and that 2.38.0 did not show it [docs, issue page; open/closed state not shown in the fetched text] — [graphviz#1255](https://gitlab.com/graphviz/graphviz/-/issues/1255)
- Graphviz: a flat-edge warning followed by a "lost" edge error, tied to record-shaped nodes [snippet] — [graphviz#2248](https://gitlab.com/graphviz/graphviz/-/issues/2248)
- Graphviz forum thread titled "Overlapping nodes and cut off graph, even though overlap is set to false" [title only] — [Graphviz forum](https://forum.graphviz.org/t/overlapping-nodes-and-cut-off-graph-even-though-overlap-is-set-to-false/1286)
- Graphviz documents that external labels "avoid overlapping any node or label, though it may not be possible to place all of them" [snippet of primary docs] — [xlabel attribute](https://graphviz.org/docs/attrs/xlabel/)
- A runtime check does not remove the reports either: TALA, which does inspect each candidate, still ships release-note fixes for overlap edge cases [snippet] — [TALA releases](https://github.com/terrastruct/TALA/releases/)

### Inferences

- The observable cost of skipping a runtime check is latency of detection (a user files an issue) plus silent bad output in the meantime. No project publishes a rate of bad renders, so the cost cannot be quantified beyond issue counts.
- The Mermaid counts are a lower bound on defects and an upper bound on nothing: full-text search misses reports that use other words and includes feature requests that merely mention overlap (the top-reaction matches were diagram-type requests).
- Without a runtime verdict these systems cannot tell a caller "this particular drawing is bad". For a human looking at the picture that matters little. For an agent that does not look, or looks unreliably, it is the main thing a runtime verdict buys.
- A cheap by-product diagnostic would have caught the class of the Graphviz and Mermaid label reports only where the producer knows it failed (label not placed, route not found). It would not catch defects the producer is unaware of, which is the residual risk of dropping an independent check.

### Gaps

- **D2 issue counts:** the GitHub search API rejected `terrastruct/d2` (repository moved to `d2lang/d2`); I did not re-run the query against the new name.
- **Graphviz issue counts:** GitLab search was not queried; only individual issues were found.
- **Maintainer statements explaining why they do or do not validate at runtime:** none found for Mermaid, ELK, Graphviz or D2. Chromium's checks document is the only explicit rationale located.
- **Rates of defective renders in production for any system:** not published anywhere I looked.
- **The "edge through node" Mermaid search** (84 open, 164 closed) matched the three words anywhere in the text and is too loose to cite as a defect count.

## 6. Taxonomy of strategies in use, and which systems use which

### Takeaway

Nine distinct strategies are in use, and most systems combine two or three. The combination closest to this project's current design is TALA's (per-candidate bounded geometric inspection). The combination chosen by the largest comparable project in December 2026, Mermaid v13, is a deterministic renderer plus a test-only geometric oracle plus golden screenshots plus typed runtime warnings for known information loss.

### Cited Findings

Each row cites evidence given with sources in sections 1 to 4.

| # | Strategy | What runs per render | Systems (evidence label) |
|---|---|---|---|
| 1 | Correct by construction, no runtime check | Nothing beyond layout | Graphviz dot node placement (inferred); yFiles integrated labeling [docs]; ELK layered (no result check found) [source]; beautiful-mermaid, Pintora, nomnoml [source] |
| 2 | Hard constraints, failure reported as data | Solver; unsatisfied constraints returned | libcola/libvpsc unsatisfiable-constraint list [source]; Graphviz `overlap=ipsep` [docs]; Penrose is the counter-example: constraints are energy terms and only convergence status is exposed [source] |
| 3 | By-product diagnostics from the producer | A counter or flag the algorithm already has | Graphviz "N out of M exterior labels positioned", "lost edge", straight-line fallback warning [source]; TeX overfull box [secondary]; Mermaid v13 typed warnings and ASCII collision report [source]; D2 MCP small-text warning [source] |
| 4 | Collision index as the placement mechanism | Greedy insert-if-free into a grid or bitmap | Mapbox GL / MapLibre `GridIndex` [docs, source]; Vega `label` bitmap and axis `labelOverlap` [source]; ECharts `hideOverlap` [snippet] |
| 5 | Bounded per-candidate geometric inspection | Defect counts on the layout graph, work-capped, used comparatively | TALA in D2 [source] |
| 6 | Constructive check during edits plus on-demand full check | Check of the item being changed; full pass when the user asks | KiCad router and DRC [docs]; D2 `lint_motion` (on demand) [source]; ELK `validateGraph` (opt-in, input only) [docs, source] |
| 7 | Debug-only assertions compiled out of release | Nothing in release | Chromium DCHECK [docs]; libavoid `COLA_ASSERT` [source]; OGDF `OGDF_ASSERT` [source]; ELK Java `assert` [source for presence; inactive-by-default inferred] |
| 8 | Test-time oracle: invariant functions, golden screenshots, fuzzing | Nothing; CI pays | Mermaid v13 `validateLayout`, 27 per-diagram invariant modules, about 3,500 screenshot fixtures, nightly fuzz [source]; ELK JUnit layout tests [docs, source]; Graphviz regression suite [source] |
| 9 | Agent or human as the checker, sometimes with narrow lints | Render, then the model or person inspects | D2 agent skill [source]; third-party Mermaid MCP validators [secondary]; `mcp_excalidraw` describe plus screenshot [snippet]; tldraw agent kit, which adds three lints on changed shapes [docs, source] |

- Renderer admission of untrusted scene input is a separate concern that D2 keeps on the render path: `ValidateRenderTarget` exists because "callers of the public render API can construct a Diagram without going through the compiler" — [render_validation.go](https://github.com/d2lang/d2/blob/14c73e93c1f779d9fdecbc7b920b4415ff1256de/d2target/render_validation.go)
- Chromium's stated rule for choosing between always-on and debug-only checks is cost: use the always-on form unless the test "is too expensive (either in terms of generated code size or performance) to verify in production builds" — [Chromium checks.md](https://chromium.googlesource.com/chromium/src/+/HEAD/styleguide/c++/checks.md)

### Inferences

- I found no surveyed system that certifies the final painted output (SVG ink or text cells) on every render with an independent checker. On that axis this project is an outlier; the nearest neighbours check layout-graph geometry (TALA) or check during tests (Mermaid v13).
- The strategies form a rough cost ladder. Strategies 1, 3 and 7 are near zero per render; 4 is linear and replaces layout work instead of adding to it; 2 is part of the solve; 5 is bounded and proportional to candidates; 6 is paid only on request; 8 is paid in CI; 9 is paid in model tokens and reliability.
- Assurance does not follow the same order. Strategies 1, 3 and 8 cannot flag a specific bad drawing the producer did not anticipate. Only 5, 6 and an independent runtime check can, which is the property a machine consumer needs.
- A design that combines 3 (producer reports what it knows it failed at), 8 (the independent checker moved to a corpus and fuzz gate, made transferable by determinism), and 6 (the full independent check kept as an on-demand or opt-in call) would match what the most comparable systems do. Whether it gives "comparable assurance" depends on how often the independent check currently catches something the producer did not already know, which this survey cannot answer.
- TALA's comparative gating suggests a cheaper form of multi-candidate selection: rank candidates on cheap layout-graph defect counts and run the expensive final-output check, if it is kept, on the winner only.
- D2's separation of render-target admission from geometric checking suggests admission and certification need not be costed or optimised as one unit.

### Gaps

- The taxonomy covers only the systems inspected. draw.io, Kroki, Structurizr, WebCola, Typst/TikZ packages, Google Maps, Mapnik, Servo, WebKit, Figma, Chromatic, Percy, Applitools, Plotly, Observable Plot and D3 are unplaced.
- No source compares the defect-escape rate of a runtime check against a CI-only oracle, so the assurance ordering above is reasoned, not measured.
- Commercial tools (yFiles, Mermaid Chart) may run checks that are not publicly documented.
