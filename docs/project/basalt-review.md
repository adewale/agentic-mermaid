# Basalt adversarial review

Findings from the owner's adversarial review rounds (plan §10, decision 10).
Each round, two independent reviewers read the work: one tries to break
correctness and safety, the other judges design, size and speed against
decisions 8 and 9. Each then tries to disprove the other's findings. The
owner's monitoring session checks the survivors against the code. At most five
findings per round, ranked. "No findings" is a valid outcome.

These are reviewer recommendations, not owner decisions. The integrator
answers each one on its `Response:` line: **fixed** (with the commit),
**rejected** (with the reason) or **deferred** (with the condition). A finding
that would change direction goes to the owner first and is marked so.

## Round 1, 22 December 2026, 13:13–13:45 UTC

Target: unintegrated lane `basalt/cache-owned` at `d0725cbf8`, against
`basalt-backend` at `a45f996fd`. Reviewer A ran all 656 real diagrams at both
revisions in default, `look: 'tufte'` and bundled-font modes. Reviewer B ran
one CPU profile of `flowchart-50` and one instrumented render. Six findings
were proposed and five were kept. One was dropped: the Basalt placement cache
still builds an ELK JSON view and shares the old cache key. Plan §4.2 already
lists that as unfinished.

Judged sound:
- admission (93 lines, one ordinary read per field);
- the slab's single undo log;
- ELK cache copies (133 forced hits matched cold renders);
- cold and warm renders matched for all 656 diagrams.

`src/basalt/` has no `Object.freeze`, descriptor, `Reflect`, `Proxy` or
`structuredClone` left, and is 1,877 lines smaller.

### R1-1. Removing a redundant walk changed a real C4 diagram (important; owner decision pending)

- **Where.** `src/layout/graph-paint-support.ts:266` (`fixedLabelGeometry`,
  `rescue`), and `access.stable(pay)` in `measureLabelGeometryPaint`. Both
  were removed by `3d5a9721f`.
- **Claim.** The walk always passed for C4, but it charged 30,590 units from
  the rescue's search budget. Without it, the rescue searches further.
- **Effect.** Public SVG for `fixture/xmiksay-mermaid-396-c4.mmd` changes in
  default and tufte modes, and it is the only one of 656 that changes. The
  `c4:zone2` frame width goes from 946.46 to 952.46, and caption pills move
  3–6 px. Certification and quality metrics are identical.
- **Evidence.** Restoring the rescue-entry line restores the base bytes, as
  both reviewers confirmed. `a88a0ead6` on `basalt/plain-route-model` restores
  both sites. It is not yet in `basalt/owned-integration-wip`.
- **Options.**
  - (a) Restore the walk, as `a88a0ead6` does. This puts decision 8's
    descriptor and prototype machinery back purely for its side effect, and
    ties geometry to how many keys the metadata objects have.
  - (b) Accept a reviewed G1 difference. This is not allowed under decision 6.
  - (c) Replace the walk with an explicit, named charge of the same units,
    computed once without any checks. Record it in `TODO.md` "Open
    transitions" as a Phase A compatibility charge, deleted at C4 cutover.
    First check that `pay(n)` exhausts exactly like `n` calls of `pay(1)`.
- **Reviewers prefer (c).** Until the owner decides, G1 must stay exact, so
  this lane must not integrate without (a) or (c).
- **Owner decision, 22 December: (c)** (plan §10, decision 11). The
  integrated restoration of the walk (option (a)) is to be replaced by the
  explicit charge.
- **Confirm.** The real-corpus public comparison is 656/656 at the
  integration head.

Response: **Fixed (option c, decision 11).** `5f90327bf` replaces both walks with a named charge computed once without descriptor, prototype or function checks. Bulk/unit payment and subsequent exhaustion match (24 boundary checks). Genuine C4 instrumentation confirms old/new charges of 30,590 in default and registered `look:tufte` styles. At `5ac92ca8a`, all 656 public SVGs match original9dd in both styles. The charge is in TODO Open transitions for owner-reviewed C4 cutover; no G1 exception was taken. Evidence is in `/workspace/basalt-artifacts/c4-compatibility-charge/`.

### R1-2. The route store keeps generation and identity custody, and it is the top CPU cost (important)

- **Where.** `src/basalt/graph/route/model.ts:145-217`, `:231-235` and
  `:262-289`: `sourcePaths`, `sourceReads`, `arrayReads`, `pointReads`,
  `anchorReferences`, `publishSourcePath`, `beginSourceValueCopy`,
  `captureSourceAnchorDecisions` and `sourceReferences`. Consumers are
  `center.ts`, `post-freeze.ts`, `self-loops.ts`, `finish.ts` and
  `final-cache.ts:18-54`.
- **Claim.** Every `point()` and `pathPoints()` read allocates fresh `{x,y}`
  objects and tags them in WeakMaps with per-path version objects ("cannot
  ABA after rollback", `:146-147`). This is the generation/ABA custody that
  §4.5 removes. The change dropped its freezes but kept the mechanism: 31
  references before, 30 after.
- **Evidence.** In the `flowchart-50` profile at `d0725cbf8`, `model.ts` is
  33.0% of self time:
  - the `pathPoints` callback 20.6%;
  - `pathPoints` 6.8%;
  - `point` 5.2%.

  One render makes 371,865 `pathPoints` calls and 1,495,536 point objects for
  56 edges. ELK kernel files are under 2%.
- **Constraint found in cross-examination.**
  - Identity is renewed both on route writes and by `beginSourceValueCopy`.
  - `final-cache.ts` encodes those identities as aliases in cached final
    programs.

  A replacement must either renew identity on a source-value copy too, or
  declare object aliasing not a contract and delete the alias encoding in
  the same change.
- **Suggested change.** One `Point[]` per path, built when the path is
  written and restored by the slab write log on rollback, with no tokens and
  no allocation per read. The label's source vertex becomes an integer field.
- **Confirm.**
  - The identity names are gone from `model.ts`.
  - `pathPoints` plus `point` are under 2% self in the same profile.
  - G1 stays 656/656.
  - Cache-hit and cold renders stay byte-identical.

Response: **Fixed; broader routing performance remains open.** `2e264bc97`–`e8114b353` retain actual point/path values at writes/copies with one undo log, and readonly hot readers allocate no projections. Independent source review found no concrete alias/undo regression. Actual6337/3739 final-cache reference programmes and reorder/drop/copy/nested rollback pass. At `178d0a567`, public 656×2 styles and ordinary217×2×3-runtime full fields/events/revisions are exact prior195. Core/repository checks pass after test-only followups. At clean `06cc981cc`, flowchart50 point/path reads are 0.47% sampled self (501 projections: 42.45%). Quick27 hashes match; the maintained endpoint is 0.67–0.73×501, but G7 remains unmet. `ddd8d85cd` removes the remaining post-freeze projection-reference maps and borrows metadata where the prepared-block programme is unnecessary. At `975b7e8db`, full replay remains exact on the ordinary cohort after that cleanup. Drawing-only warm projection is outside the allocation claim.

### R1-3. The spatial index behaves close to a full scan (important)

- **Where.** `src/basalt/core/index.ts:13-86`, and `contract-lanes.ts:35-44`
  (`data`), `:66-74` (`indexed`) and `:89-97` (`nodeCandidates`).
- **Claim.** The index:
  - rebuilds completely after every slab write;
  - keys every primitive by its minimum corner and widens queries by the
    largest span anywhere (canvas, group frames);
  - allocates a reference per hit and sorts.

  `data()` allocates a 17-field object per read. `indexed()` loops to the
  typed array's capacity, not its row count, so it scans spare and rolled-back
  rows.
- **Evidence.**
  - `query` is 10.0% self and `index.ts` 11.5%.
  - 7,108 queries and 241 rebuilds per `flowchart-50` render.
  - A query visits 45% of rows on average to return 25 hits.
- **Constraints found in cross-examination; do not change these.**
  - The `x + width === right` test (`contract-lanes.ts:92`,
    `hard-metrics.ts:22`, `certify/graph-layout.ts:40-46`) is a
    floating-point rounding fallback, not a custody re-check. Removing it can
    drop a node and change geometry.
  - `certify/graph-paint.ts:256` charges work and stops in result order. So
    results must stay in ascending row order without duplicates, or receipts
    change (G3, G4).
- **Suggested change.**
  - Use an index per kind, and insert each primitive into every bucket it
    overlaps; leave canvas and group frames out of the node index.
  - Update incrementally on `setBox` and `replacePathPoints`.
  - Return rows in ascending order through a reused buffer.
  - Bound `indexed()` by row count, or drop it if admission bounds
    coordinates.
- **Confirm.**
  - `query` plus `nodeCandidates` are under 3% self.
  - Rows visited per query are of the order of the hits.
  - G1, G3 and G4 are unchanged.

Response: **In progress.** `49fbdac98` joins incremental kind/role buckets, actual write/undo updates, logical rows, ordered deduplicated hits and cached metadata. The rounding fallback remains. Joined focused checks pass: 94 tests, 52,164 assertions. At clean `19573724f`, public 656/656 in two styles and ordinary 217×2×3-runtime receipts/events/revisions are exact prior `5ac`. Core/repository checks pass. At `06cc981cc`, core/index is 11.83% sampled flowchart50 self and contract-lanes 7.21%. Index195/501 timings are within noise (0.997/1.067); the under-3% target and isolated index benefit remain unestablished. `33bfdfe5e` deduplicates cell rows before bounds testing; `97f85bf71` removes obsolete point-projection maps after auditing real writes. Two diagnostic inputs perform 20.8%/11.7% fewer bounds tests with the same hits; full97/975 replay stays exact. No later timing claim. Marker-peer diagnosis found no effective label-only rebuild; the proposed cache change was rejected without modifying it.

### R1-4. The graph writer re-validates its own recipes and runs the old custody walkers (important)

- **Where.** `src/basalt/svg/graph-connectors.ts` (1,967 lines):
  - 44 `only()` allow-list sites;
  - `finite`, `text` and `captureMarker` copies (`:335-382`);
  - `payOwned*` and `reserveDirectPaint*` from `src/scene/owned-data.ts`
    (`:390-416`, `:597-608`, `:741-862`, `:995-1037`);
  - a `{ kind: 'positioned' }` input used only by `basalt-writer.test.ts`.
- **Claim.** The writer re-checks data Basalt built itself and replays the old
  pipeline's custody walkers. Under §4.5 its only checks are escaping and
  number formatting.
- **Constraint found in cross-examination.** The walkers' `operations`,
  `exhausted` and `uncertain` feed paint certification receipts
  (`paint-read.ts:214` and `certifyWrittenGraphPaint`). Deleting them can
  make receipts more favourable, which G3 forbids. The cleanup has to land
  with a reviewed re-basing of the paint certifier's work model, not as a
  pure deletion.
- **Suggested change.**
  - Delete `only`, `captureMarker` and the `finite`/`text` re-checks now.
  - Delete the walkers together with the certifier re-basing.
  - Delete the `positioned` input and point the writer tests at the route
    input.
  - Split the file by recipe kind.
- **Confirm.**
  - `src/basalt` no longer imports `scene/owned-data.ts`.
  - `graph-connectors.ts` is well under 1,000 lines.
  - G3 seeded defects still fail.
  - Receipts are unchanged on the corpus.

Response: **Input retirement fixed; R2-1 residual self-checks remain.** `9f3a110cd` and `178d0a567` remove repeated recipe checks and marker copies, split genuine responsibilities, and replace budget-only walks with decision11 Phase A charges. Original atomic reservation order, exhaustion/uncertainty and resource equality remain; actual surface safety moves to emission. Eleven component comparisons and full178 replay preserve receipts. Read-only integration review found no concrete defect in the admitted programme. The positioned-only adapter and unused node-subtree writer are removed at b8bd11fbb with genuine route/slab tests. Joined 86 tests / 28,585 assertions and 11 raw byte/work/full-receipt/refusal comparisons pass; core and pinned repository checks pass after a test-only optional-anchor repair. Remaining slab/recipe self-checks are assigned under R2-1; no speed/size target is claimed yet.

### R1-5. The SVG document shell and the display-text escaper exist three times (minor)

- **Where.** `src/basalt/svg/graph-document.ts:363-401` and
  `final-packet.ts:68-120` repeat the same document shell: option
  allow-lists, the `bm-shadow` CSS rewrite, the title/desc block, the scope
  hash and protected-chunk compaction. The display-text escape is written
  three times, at `graph-document.ts:379`, `final-packet.ts:60` and
  `src/graphical-render.ts:97`.
- **Constraint.** The three escapers match the current pipeline byte for
  byte: `&`, `<` and `>` only. `escapeAttr` and `escapeDisplayAttr` also
  escape quotes and whitespace, and would change public bytes.
- **Suggested change.** One `writeSvgDocument(header, chunks, options)`
  shared by both writers, and one exported display-text escaper used at all
  three sites.
- **Confirm.**
  - The `bm-shadow` rewrite appears once.
  - One escaper definition remains.
  - Writer tests pass, and G1 is 656/656.

Response: **Fixed.** `bcc51fb35` shares the SVG document shell and display-text escaping, preserving attribute order, shadow rewrite, protected compaction, diagnostics and hashing. Owning tests and joined core/repository checks pass. At `19573724f`, public replay is 656/656 in default and registered `look:tufte` styles; ordinary replay across three runtimes preserves receipts, events and revisions.

## Round 2, 22 December 2026, 16:35–17:15 UTC

Target: integrated `basalt-backend`, `5019874fb` to `7d739f34d` (35 source
commits). The correctness reviewer reported **no findings**. Its checks:
- **Public output.** All 656 real diagrams give byte-identical public SVG at
  both revisions, in default and tufte styles. Warm and cold renders match.
- **New path against the public render.** All 216 Flow/State diagrams match
  through the Basalt cold, cached-miss and cached-hit paths. That holds with
  padding, compact and id-prefix options, and for all 170 flowcharts rewritten
  as `layout: swimlane`.
- **Borrowed route points.** 11.5 million borrowed-point reads agree with the
  slab columns.
- **Spatial index.** 1,600 randomized write, rollback and commit sequences
  keep the incremental index equal to a fresh one.
- **Paint receipts.** They match the public certification issues, apart from
  the documented `OUTPUT_SCOPE` downgrade.
- **Security.** Hostile sources, links, font imports and CSS `url()` are
  escaped and diagnosed identically.

The design reviewer found four things to change. All four survived
cross-examination; corrections are noted in each.

### R2-1. The graph recorder re-checks the old lowering's output against Basalt's own slab (important; follow-up to R1-4)

- **Where.** `src/basalt/svg/graph-connectors.ts`:
  - `recordGraph` (`:146-1399`);
  - `edgeFactory.points` (`:862-867`), which allocates an `{x,y}` per slab
    point into `sourcePointRefs`, and also at `:826` and `:848`;
  - the per-point identity check in `connector` (`:873-876`);
  - `point()` re-checking owner, active and role (`:216-223`);
  - comparisons of recipe fields with slab, box and row values (`:896-898`,
    `:905`, `:1155`, `:1173`).
- **Claim.** Basalt hands its slab to `lowerRouteRectangleDrawing`, then
  checks the result against the values it just handed out. About 69–81 of the
  181 `refuse()` lines do this. `refuse()` throws a `TypeError`
  (`graph-presentation.ts:2`) and feeds no receipt, so R1-4's G3 constraint
  does not apply to these lines.
- **Why it is new.** It gives more precise evidence than R1-4's response
  covered: that response removed 22 checks of a different kind.
- **Suggested change.** Build bound connector routes directly from
  `row.path`, using the slab point indices themselves, not appended copies, so
  the writer's observations are unchanged. Delete `sourcePointRefs` and the
  slab, identity and row comparisons. Keep the closed-shape scope gates until
  the `positioned` input retires.
- **Confirm.**
  - `sourcePointRefs` is gone.
  - `refuse()` lines fall by about 70.
  - G1 is 656/656 and G3 seeded defects still fail.
  - Writer tests pass.

Response: **Implemented; joined replay qualified.** 4889c87fd removes sourcePointRefs and 60 own-slab/recipe refusal sites across 4889c87fd and 68f26d9d7. Original command return sites supply actual source indices; derived endpoints/controls still append in original order. Owning 86 tests / 28,585 assertions and 14 clean raw geometry/revision/index/SVG/full-receipt/work/refusal controls pass, including caps and pressure. Closed programme/resource gates remain. At exact1d8cd3309, core/repository/full build pass, public656 is exact in both styles, and ordinary217×2×3-runtime complete fields/events/revisions preserve the documented conditional scope behavior. Cutover gates remain open.

### R2-2. Route accessors build new projections on every read (important; speed)

- **Where.** `src/basalt/graph/route/access.ts:15-16` (`data` spreads the
  presentation, `shape` spreads the box), `peers.ts:16-17`, `labels.ts:22-23`
  and `hard-metrics.ts:18` (spreads all of `row.source`). `contract-lanes.ts`
  already memoizes per row.
- **Claim.** The hot routing passes only read these objects, but each read
  copies the edge presentation (about 17 fields) or the node source. Four or
  five variants of the same projection exist, with different field sets.
- **Evidence.** On `flowchart-50`, `cloneObject` is 3.7% self, about 3.0% of
  it from these accessors. These accessors take about 6.9% of all samples
  inclusive.
- **Constraints from cross-examination.**
  - **Edges.** A per-row projection is safe, because rows are replaced when
    the presentation changes (`model.ts:303-313`). It must keep the presence
    or absence of `routeCertificate`, which `labels.ts:45` tests with `in`.
  - **Nodes.** Node shapes cannot be cached per row: `setBox` moves the box
    without replacing the row, and `peers.shape` takes a frame. Share one
    shape definition and its field set instead.
- **Suggested change.** One edge projection built where a row is created or
  replaced, returned by every accessor, plus one node-shape definition.
- **Confirm.**
  - `cloneObject` samples called from `src/basalt/graph/route/*` fall below
    0.5% in the same profile.
  - G1 and G4 are unchanged.

Response: **Implemented; sampled CPU target passes, G7 open.** 2ad2cdee5 creates edge projections on actual row writes, including junction claim mutation, and shares a shape constructor over current/proposal frames with source IDs retained. Staged enumeration/copy programmes are unchanged. Thirty-five focused tests and independent read-only review pass; exact1d8 core/repo/full build and public656×2 plus ordinary217×2×3-runtime replay pass. At a751c9bd0, explicit frame fields preserve all six actual slab box columns and live/proposal semantics. Core/repo/full build and 1,302-call replay pass. One same-input quiet Flow50 capture observes route-caller cloneObject 0.164%, down from 1.873%; helper own+clone/copy is 0.758%, down from 4.767%. All three hashes match. This is one sampled target pass, not a G7 or end-to-end win. Index remains 10.601% in that capture; cold timing is noisy and several real cases remain slower. Evidence: /workspace/basalt-artifacts/profile-shape-fields/analysis/.

### R2-3. Catch-all handlers turn programming errors into "uncertain" receipts (minor)

- **Where.**
  - `src/basalt/svg/phase-a-work.ts:22`
    (`try { program(pay) } catch { unfinished = true }`), new in this range;
  - `graph-connectors.ts:158-187` and `:487` (`catch { sourceUncertain = true }`),
    already present at `5019874fb`.
- **Claim.** The only intended throws are the depth and `maxNodes`
  `RangeError`s. Any other exception, such as a `TypeError` from a bad read,
  silently becomes `paint.work.uncertain`. This cannot make a receipt more
  favourable, but it hides bugs.
- **Evidence.** `phaseACompatibilityCharge(pay => { pay(3); undefined.x })`
  returns `unfinished: true`. Counters on all five sites over 1,251 cold
  renders never fired, so narrowing them does not change corpus output.
- **Suggested change.** Catch only the intended `RangeError`s, or return
  "unfinished" explicitly, and let other exceptions propagate.
- **Confirm.** A test that a `TypeError` inside a charge program propagates
  fails before the change and passes after. Budget-exhaustion tests still
  pass.

Response: **Fixed in source; joined replay qualified.** 7f64ccc00 catches only the explicit PhaseALimitError subtype (same RangeError messages). TypeError and unrelated RangeError propagate by identity after original payments. The retained red regression passes; eight owning controls / 1,149 assertions and 56 payment-boundary comparisons preserve depth, atomic exhaustion, caps and known failed output. Final 14-case complete geometry/receipt/work/refusal proof remains exact against clean360. No hidden programming error is converted into uncertainty.

### R2-4. The cold Swimlane path builds and discards a whole cache program (minor)

- **Where.** `src/basalt/graph/candidate.ts:243-246` calls
  `encodeSwimlaneFinalFields` (`final-cache.ts:163-195`) and reads only
  `captured.uncertifiedLayout`.
- **Claim.** The receipt depends only on the projection
  (`assessFinalProjection`). The root records are encoded and thrown away on
  every cold render: 463 records and 2,044 fields for one real diagram, about
  1–2% of the render.
- **Correction from cross-examination.** The design reviewer also proposed
  replacing the `#fields` key-order tracking in `swimlane/storage.ts` with a
  static order. That is not kept. The order is dynamic for a reason: it
  covers labels deleted and re-added, and group program order. It reaches the
  cache-hit layout objects. Only the `defineProperty` machinery could go.
- **Suggested change.** On the cold path, compute the receipt from the
  projection without encoding root records.
- **Confirm.**
  - The cold path no longer calls `encodeSwimlaneFinalFields`.
  - `basalt-swimlane-cold.test.ts` and the cache-hit against cold byte
    comparison pass.

Response: **Fixed in source; joined replay qualified.** 151a23db1 calls the shared projection/final-family assessment on the cold path without constructing discarded cache roots. The original encoder keeps its record order/dynamic fields. Thirteen tests / 350 assertions pass. All seven programmes across 21 cold/fill/warm calls are raw-JSON exact for SVG, full receipts/work, events, measurement queries and retained cache programme. Evidence: /workspace/basalt-artifacts/swimlane-cold-assessment/. No speed claim yet.

## Round 3, 22 December 2026, 19:35–20:05 UTC

Target: integrated `basalt-backend`, `7d739f34d` to `14a195775` (27 source
commits), plus the two offered lanes `basalt/shape-identity` (`ffcb7aca5`)
and `basalt/icon-literals` (`1c2285d7d`).

The correctness reviewer reported **no findings**. Its checks:
- **Public output.** All 656 real diagrams give byte-identical public SVG at
  both revisions, with default and padding, compact and id-prefix options.
  Warm and cold renders match.
- **New path against the public render.** All 216 Flow/State diagrams match
  through the Basalt cold, cached-miss and cached-hit paths. 648 warm-cache
  runs that alternate option sets also match.
- **Both lanes.**
  - The icons are unchanged across the corpus.
  - Shapes and edge data shared per row were frozen for 790 Basalt renders,
    including 179 rewritten as Swimlane, and nothing wrote to them.
- **Receipts.** None is more favourable than the public certification, in
  default or strict mode.

The design reviewer reported three findings. Two survived
cross-examination; the third is below the findings.

### R3-1. Freezing the position cache's final-program columns roughly quadruples their memory (important; memory, decision 12)

- **Where.** `src/layout/positioned-values.ts:195` (`captureFinalGraphProgram`
  returns ten `Object.freeze`d column arrays), called from
  `src/experimental/position-cache.ts:417`. Introduced in `bd5b3c4bf`.
- **Claim.** In this runtime, freezing an array moves its elements into
  dictionary storage.
  - A 500,000-element array takes 3.8–4.2 MB plain and 16.0–16.8 MB
    frozen.
  - Reading every element is also about 20× slower.
  - The flat program the plan describes as a compact copy therefore retains
    more than the object graph it encodes.
  - The cache's 16 MB `MAX_WEIGHT` is computed from the encoded object
    graph, so it does not bound what is actually retained.
- **Evidence.** The 98 Flow/State/graph fixtures in
  `eval/layout-compare/fixtures`, rendered through `renderMermaidSVG` in one
  process, then a full GC:
  - retained heap is 82–87 MB with the cache on, against 53 MB at
    `9dd3e47`;
  - with only the ten freezes removed, it falls by 12.6–13.7 MB.
  - The SVG digest over all 98 diagrams is unchanged.
- **Nothing relies on the freeze.**
  - Basalt's own encoder (`finishFinalFields`, `writer.finish`) writes the
    same columns unfrozen, into the same cache and through the same
    readers.
  - No code writes to a column, and no `isFrozen` check reads one.
  - The three cache test files pass without the freezes.
- **Suggested change.** Store the columns as plain arrays, typed `readonly`
  (or `Uint8Array` and `Int32Array` for the numeric ones), not frozen. Then
  check whether the per-object `WeakRef` (`:169`) and frozen witness
  (`:171`) still have a consumer once the old adapter goes.
- **Confirm.**
  - The same 98-fixture heap measurement falls by about 12 MB.
  - G1 is 656/656 and G4 holds.

Response: Accepted. Local0376 removes the ten column freezes in the moved
`layout/final-graph-program.ts`; readonly types/constructor ownership remain.
Independent joined review found no defect; owning65 tests pass. A matched
98-fixture077→b8 pair has exact outputs/cache events and retained heapUsed
94.48→82.88MB; RSS317.15→328.56MB. One joined pair, no overall memory claim.
G1/G4 requalification at the latest joined source remains pending.

### R3-2. The grid spatial index costs more than it saves on real diagrams (minor; follow-up to R1-3)

- **Where.** `src/basalt/core/index.ts:43-78` (grid levels kept up in
  `place` and `remove`) and `:152-182` (`query`).
- **Claim.** A scan over `rows[kind]` in kind order and ascending index
  gives the same rows in the same order, without duplicates, which is R1-3's
  constraint.
  - **Same output.** It applies the same overlap and scope tests, and
    removed rows and undo work as they do now.
  - **Same rows.** The grid's cells only pre-filter, so the scan cannot
    add a hit.
  - **Not slower.** Whole cold renders were no slower on any real diagram,
    and about 15–25% faster on `xmiksay-mermaid-397`.
  - **Not overhead-free.** With `basalt/shape-identity` applied,
    `index.ts` is the top file on `mermaid-v13-674-flowchart-markers`
    (15.7% self). Every query pays a closure per level, a map lookup per
    cell, a visited stamp and a sort.
- **Evidence.**
  - Replacing only `query`'s body with the scan gives one digest over all
    216 diagrams, cold: SVG, paint status, issues, checks, geometry and
    `uncertifiedLayout`.
  - Medians of 7 whole renders, grid against scan:
    - `xmiksay-397`: 299–338 ms against 256 ms;
    - `674-markers`: 78–91 ms against 75–80 ms;
    - `pele-100`: 201–203 ms against 196–221 ms.
- **Correction from cross-examination.** The design reviewer's query-only
  timings (for example `pele-100` at 21–26 ms against 8 ms) did not show up
  end to end. The deletion is about 40–50 lines, not 100. The path-bounds
  upkeep and `rounding` sets stay, because `boxesRoundTrip` and `emptyPaths`
  use them.
- **Suggested change.** Replace the grid with the per-kind scan and delete
  the grid levels and cell upkeep. Bring back a flat typed-array structure
  only if a real diagram shows the scan dominating.
- **Confirm.**
  - The 216-diagram digest is unchanged, with G1, G3 and G4 exact.
  - `cold.mjs paired cold corpus` is no slower.

Response: Investigation active after actual staged public quickc6b5 remains
slower cold (1.186 [1.112,1.263]) and complete-public realpele100 profile shows
index.ts11.093% sampled self, the top source. Contracts owns the bounded scan
change landed a600 (lane5955), net60 lines removed. Slab14/44605 and48 public
comparisons preserve7,232 queries/760 snapshots; independent review passes.
Scope, undo, path bounds and rounding sets remain. Quick cold1.232
[1.162,1.305] is still slower; separate runs do not isolate scan speed.
Actual public paired cold corpus remains required for G7.

Not kept: label-measurement caches guarded by revision walks (`labels.ts:30-35`,
`finish.ts`, `fanout-labels.ts`, `self-loops.ts`). The proposed counter,
bumped only in `replacePathPoints` and `setLabel`, would miss these writes:
- source value copies (`retainPath`, `retainPoint`);
- anchor re-pointing;
- certificate set and clear;
- `setClaim` and the bundling row rewrites;
- undo restores.

A missed write turns cache hits into misses or stale reads, and on
budget-limited diagrams that can change output. A correct counter touches
about four places in `model.ts` and their undo closures, for 0.69 ms per
`flowchart-50` render.

## Round 4, 22 December 2026, 22:35–23:25 UTC

Target: integrated `basalt-backend`, `14a195775` to `4d7dd9c41` (38 source
commits).

**Correctness reviewer: nothing wrong introduced by this range.** Its checks:
- **Public output.** All 656 real diagrams give byte-identical public SVG
  between the two revisions, cold and warm, under five option sets:
  - default;
  - `style: 'blueprint'`;
  - `style: 'look:tufte'`;
  - padding with `idPrefix` and compact;
  - custom colours with `['dracula', 'hand-drawn']`.

  170 flowcharts rewritten as Swimlane also match.
- **Staged against public.** The staged sync and async APIs match the public
  render on all 656 diagrams under the same option sets. That covered 864
  sync renders (427 cache hits), 1,296 async renders, and 8,640 renders that
  mix the staged and original paths in either order.
- **Hostile input.** Markup, control characters, `javascript:` links,
  generated-looking IDs, `security: 'strict'` and non-default styles all
  match across both paths.
- **Caller mutation.** Mutating 70–90 fields of public layout results does
  not reach later renders.

### R4-1. The staged path re-checks fixed facts up to 13 times per render (important; decision 8)

- **Where.**
  - `src/basalt/graph/public-staging.ts`: 15 calls of
    `assertOriginalGraphicalStaging(request)`.
  - `src/graphical-staging-eligibility.ts:15-17`.
  - `src/render-options-snapshot.ts:94-107` (`bindCapturedGraphicalRenderer`
    and its `admitted` state).
  - `src/browser-lazy/native-graphical.ts:11-15`, a closure that throws on
    `undefined`.
  - `src/graphical-staging-slot.ts`, which only re-exports.
  - Introduced by `a6ecf25b1`, `ce99443fe`, `cedfd241f` and `63e16c9e4`.
- **Claim.** Eligibility is decided once at the top of `renderStagedGraph`.
  Every later check guards against "graphical hooks changed during the
  request", but every input is fixed for the life of a request:
  - the frozen request and plan, with the captured family and backend;
  - the frozen family descriptor;
  - the hook constants;
  - the default backend, enrolled once (`registerBuiltInBackend` throws on
    a second registration);
  - the request's own render options;
  - the drawing function. `inheritDirectDrawing` (`src/scene/drawing.ts:301`)
    is not public, and its one production caller
    (`src/browser-lazy/family.ts:30`) passes a fresh function, so
    `current` is never rewritten.

  The result is a stability check repeated through the pipeline, plus a
  closure chain that keeps an admission state. Decision 8 removes both.
- **Evidence.**
  - Cross-examination ran an attack from a trusted host text-measurement
    callback during a staged render. It tried to reassign the default
    backend, register a backend as `default`, re-register `flowchart`, and
    render nested on both paths.
  - Every mutation was refused. The eligibility check ran 32 times and never
    returned false, and the output was byte-identical.
  - The three test scenarios that reach "drift" do so only by calling the
    internal `inheritDirectDrawing` on a lowering that already has a drawing
    function, which production never does. They are
    `children/basalt/public-staging.ts:79-99`,
    `children/basalt/public-staging-async.ts:94` and
    `children/basalt/lazy-native-acquisition.ts:18-28`.
- **Suggested change.**
  - Keep the one eligibility check, and delete
    `assertOriginalGraphicalStaging` with its call sites and those test
    scenarios.
  - Have `bindCapturedGraphicalRenderer` return `selected` as is, and have
    `resolveNativeGraphicalRendererFor` return `renderStagedGraph`.
  - Fold `graphical-staging-slot.ts` into its owner.
  - The same unreachable drift comparison
    (`directDrawingOf === originalDirectDrawingOf`) exists in older code,
    `src/scene/positioned.ts` and `src/positioning.ts:79`, and goes when
    the original pipeline retires.
- **Confirm.**
  - No `assertOriginalGraphicalStaging` remains.
  - The staging and lazy-native tests pass, and the staged and public
    digests are unchanged (G1 and G4).

Response: fixed in `3aac320c8`. One eligibility check remains, at the top of `renderStagedGraph` (`src/basalt/graph/public-staging.ts`); `assertOriginalGraphicalStaging`, the admission state and `graphical-staging-slot.ts` are gone with their drift scenarios. Public and staged digests over the 656 real diagrams are unchanged.

### R4-2. The icon names `constructor` and `__proto__` crash the renderer (minor; already present at `14a195775`)

- **Where.**
  - `src/architecture/icons.ts:82`, `COMPATIBILITY_ALIASES[raw]`.
  - `src/mindmap/icons.ts:32`, `LOCAL_ICONS[localName]`.
  - Plain object literals are read by bracket lookup, so inherited names
    resolve.
- **Claim.** A crash on authored input is an invariant break.
  - **Reachable names.** Names are lowercased first, and architecture names
    must match `/^[a-z0-9][a-z0-9:_/-]*$/`. That leaves `constructor` in
    architecture, and `constructor` and `__proto__` in mindmap.
  - **Wrong public data.** The public `resolveArchitectureIcon('constructor')`
    returns `canonicalName: "mdi:function Object() { [native code] }"` with
    `path: undefined`.
  - **Further reach.** The same false hit reaches the mindmap renderer,
    flowchart icon measurement, treeview, and the agent body's
    unknown-icon warning.
- **Evidence.** These sources crash at both `14a195775` and `4d7dd9c41`,
  reproduced by both reviewers and the owner's session:
  - `architecture-beta\n service a(constructor)[A]\n service b(server)[B]\n a:R --> L:b`;
  - `flowchart LR\n A@{ icon: "constructor", label: "x" } --> B`;
  - a mindmap node with `::icon(fa fa-__proto__)`.
- **Suggested change.** Guard both lookups with `Object.hasOwn`, as
  line 85 of the architecture resolver already does for `MDI_PATHS`. Do not
  reject these names at admission: they should draw as unresolved icons.
- **Confirm.** A table-driven resolver case:
  - `resolveArchitectureIcon('constructor')` is `null`;
  - the mindmap resolver returns `null` for `constructor` and
    `fa fa-__proto__`;
  - the three sources render with the text fallback.

Response: fixed in `b694ad6c8`. Both icon lookups use `Object.hasOwn`, so `constructor` and `__proto__` resolve to no icon and draw as unresolved; the table case in `architecture-icons.test.ts` fails without the fix.

### R4-3. `profile.mjs` profiled the direct entry point, not the staged public API (minor)

- **Where.** `eval/basalt/probe/profile.mjs`. Its `basalt` arm called
  `writeCertifiedColdRouteGraphSvg`, which skips paint certification, and
  only the Basalt arm turned caches off.
- **Status.** Fixed by the owner's session in `0899cf5a8`:
  - `basalt` is now the staged public API;
  - the direct entry point is `basalt-direct`;
  - every arm runs with caches off;
  - `real:<id>` profiles a real diagram.

Response: fixed in `0899cf5a8`.

**Memory note from the design reviewer.** After the full corpus and a GC,
staged heap is about 4.8 MB above public. Most of that is compiled code for
the second pipeline: `Structure`, function executables and code blocks
together account for about 4.3k of the 5.5k-object difference. The gap does
not grow with the corpus (4.5 MB on 22 diagrams), and data objects differ
little. It leaves only when cutover deletes the original path.

## Round 5, 23 December 2026, 01:35–02:25 UTC

Target: integrated `basalt-backend`, `4d7dd9c41` to `214004271` (123 files
under `src/` and `eval/`, +1,818 / −1,407). The range covers decisions 14
and 15, the writer replay removal, staging eligibility decided once, the
ELK cache stored as columns, the freeze removals, the shared browser core
split, the route access changes, the slab final check, the unwired Scene
adapter, the kit oracle and the `test:basalt` preload.

**Correctness reviewer: no findings.** Its checks:
- **Public output.** All 656 real diagrams under eight option sets, cold
  and warm: 0 of 5,248 entries differ, both between the base and the head
  default path and between the base and the head Basalt-staged path. The
  prefix and compact sets exercise the rewritten backend capture.
- **Shared caches.** 216 flowchart and state diagrams rendered eight times
  each, with the original and Basalt paths mixed in either order: 0 of
  1,728 differ from the base.
- **Certificates.** Status and issue codes match between the base original
  path and the head Basalt path on 432 flowchart and state renders (default
  and `look:tufte`). Basalt is never more favourable.
- **Caller mutation.** Writes to every reachable property of receipts throw,
  because receipts are frozen. The next render is unchanged.
- **Swimlane.** The lazy flowchart-lanes facade gives output byte-identical
  to the eager sync render.

**Performance and simplicity reviewer: two minor findings, both confirmed
in cross-examination and by the owner's session.**

### R5-1 (minor): `final-check.ts` is a second copy of the projection rules

- **Where:** `src/basalt/graph/final-check.ts:17-58`, called from
  `src/basalt/graph/final-cache.ts:161,171,212,219`.
- **Claim:** `prepareFinalProjectionCheck` copies by hand the rules that
  `projectGraphFields` already applies: label point, label bounds, finite
  checks in order and group membership. Its own guard test
  (`basalt-final-cache.test.ts:481`) uses the existing form as its oracle:
  `assessRenderedLayoutHardViolations({ ...projectGraphFields(read,
  objectSink), kind })`.
- **Evidence:** The two forms gave identical verdicts on all 217 real
  flowchart and state diagrams (216 in the second reviewer's run).
  - The first reviewer timed the copy at 1,027–1,137 ms against 648–652 ms
    for the oracle form, over five interleaved runs with the order swapped.
  - The second reviewer could not reproduce the gap at load 30 (339 against
    297 ms, with overlapping ranges).
  - The commit's own 73.4 → 10.4 ms compares the copy with the field-tree
    code it replaced, which is a different question.
- **Suggested change:** Call the oracle form in `finalProjectionReceipt`,
  then delete `final-check.ts` and its guard test. This removes 58 source
  lines and 34 test lines, and leaves one copy of the projection rules.
- **How to confirm:** Receipts and refusals are byte-identical on all 217
  real flowchart and state diagrams, in report and strict mode and with the
  seeded defects used for W1.5. Also check the Swimlane final-check path
  (`final-cache.ts:212,219`), which neither reviewer measured.
- Response: Accepted. `finalProjectionReceipt` now projects the selected
  rows with `projectGraphFields` into plain records, before the final-family
  wrapper as before, and assesses them with
  `assessRenderedLayoutHardViolations`; `final-check.ts` and its guard test
  are deleted. Evidence on the change's own branch against its base:
  - Receipts and refusals byte-identical on all 217 real flowchart and state
    diagrams through `assessRouteFinalLayout` and `encodeRouteFinalFields`,
    in report and strict mode, unperturbed and with nine seeded defects
    (node overlap, node off canvas, non-finite node, group shrink and shift,
    edge label off canvas, edge point off canvas, all edges moved, infinite
    point). A tenth, a label without an anchor, applied to no real diagram.
  - The Swimlane path (`assessSwimlaneFinalLayout`, `encodeSwimlaneFinalFields`)
    is byte-identical on the same defects. No real diagram takes it as
    authored (its 21 sources are `swimlane-beta`), so the run used the 19 of
    them that parse as `layout: swimlane` flowcharts plus the SDK fixture: 20
    diagrams.
  - Public digest and staged digest unchanged on all 656 real diagrams
    (default and tufte, cold and warm; 2,624 of 2,624 staged equal public).
  - Timing of the check alone, interleaved in one process: oracle over copy
    0.962 geometric mean (95% interval 0.902–1.02), A/A 0.997 (0.979–1.023).
    No measurable difference either way.

### R5-2 (minor): the writer still charges the original drawer's marker units and compares Basalt's data with itself

- **Where:** `src/basalt/svg/graph-paint-work.ts:41,66,68-69,77-97`, and
  `src/scene/direct-paint-emission.ts:123`.
- **Claim:** Commit `33dbe2ece` says these were kept as value checks
  without charges. Two parts of that do not hold:
  - `markupCost` recomputes the original drawer's marker-markup formula
    with a reflective walk, and is paid as work. Decision 14 cut this kind
    of work-unit replay.
  - The marker `sameData` check (`sameFieldData`, a deep
    `getOwnPropertyNames` walk) and the header comparison always come out
    true on Basalt's own data.
- **Evidence:** Over the corpus, 217 of 217 header comparisons were equal,
  and all 816 marker comparisons had `prior === marker` and returned true.
  Replacing the three with constants over 434 renders (default and strict)
  left the SVG digest and the receipts identical except
  `checks.operations`, whose sum fell by 12%.
- **Suggested change:**
  - Delete `sameFieldData` and `markupCost`.
  - Compare markers by identity in `sameData`. A different object under the
    same id is then re-checked, which is the safe direction.
  - Use a constant, Basalt-owned unit per marker.
  - Keep the header comparison's one real role: when
    `readDirectPaintHeader` returns undefined, line 36 falls back to a
    header with `none` colours. Replace the comparison with "unknown unless
    `program.capturedHeader` is present", not with a bare `true`.
- **How to confirm:** The SVG digest and the receipts are identical except
  `checks.operations` on all 434 renders. A test with a missing captured
  header still gives an unknown verdict.
- Response: fixed on `basalt/writer-pass` (commit "Charge Basalt's own marker
  units and drop the self-comparisons", R5-2). `sameFieldData` and
  `markupCost` are deleted; `sameData` compares by identity; each marker
  costs a constant 16 units; the header is unknown unless
  `program.capturedHeader` is present. Over 651 renders (217 flowchart and
  state diagrams, default, `look:tufte` and strict) the SVG digests and the
  receipts are identical except `checks.operations` (sum down 13.3% default,
  12.8% `look:tufte`; strict unchanged). Public digests are identical on all
  656 real diagrams. A new test strips the captured header and gets an
  unknown verdict; it fails before the change.

## Round 6, 23 December 2026, 04:35–05:25 UTC

Target: integrated `basalt-backend`, `214004271` to `17b817242` (173 files
under `src/`, `eval/` and `scripts/`, +21,305 / −6,467). Priority went to
what reaches public output or certificates: the new refusals and character
repair, the unmeasured-text rule, the Scene adapter, floating notes, the
Basalt paint programs, the route speed changes, the payload build and the
relaxed parity tests. The unwired family kits, which have drift tests, were
lower priority.

**Correctness reviewer: one finding.** Its checks found no difference:
- **Byte identity and determinism.** 0 of 3,936 renders differ from the base:
  656 real diagrams under six option sets, cold then warm, on both the public
  path and `withBasaltPublicSvg`.
- **Mixed caches.** Public and staged requests mixed in either order match on
  216 flowchart and state diagrams, certificates included.
- **Scene adapter.** 0 of 864 renders differ across layout JSON, certificate,
  hand-drawn, strict and ASCII output. Mutating the returned layouts changes
  no later output.
- **Admission.** Vertical tab and form feed are refused on every colour path.
- **Character repair.** Lone surrogates in ids, labels, tooltips and
  accessibility titles match the public bytes.
- **Stroke widths.** The refusals match the public path.
- **Certification.** The unmeasured-text rule only ever lowers a
  certificate. The parity helper relaxes only `checks.operations`, and only to
  "no higher".

**Performance and simplicity reviewer: four findings.** Cross-examination
dropped one; three survived, one important and two minor.

### R6-1 (important): a cached floating State note crashes the staged render

- **Where:** `src/basalt/graph/route/model.ts:510` (intern),
  `src/basalt/graph/production.ts:58`, `src/basalt/svg/graph-connectors.ts:1052`
  and `src/basalt/svg/graph-document.ts:162-165`.
- **Claim:** `restoreCachedRouteDrawing` interned every node from a cached
  final program with role `node`, while production interns a floating note as
  `note`. After a layout, verify or PNG request with the same options had
  warmed the position cache, the staged SVG render of any `note "x" as N`
  looked its owner up as a note, found nothing and threw. The public render
  of the same source works.
  - The failure class was already present at `214004271`, with a different
    error from the image painter.
  - `aef963b6b` fixed the cold path only. Its gates were cold or ran in
    separate processes.
  - No real diagram has a floating note; a crash counts on any input.
- **Evidence:** `stateDiagram-v2\n  A --> B\n  note "fl" as N`, run as a public
  layout and then a staged SVG render in one process. The staged render throws
  `undefined is not an object (evaluating 'owner.role')`, and five variants
  crash the same way. Cross-examination reproduced it, and so did the owner's
  session at `268e36c8e`.
- **Suggested change:** one shared role rule for every identity table that
  interns graph nodes.
- **How to confirm:** after a layout or verify warm-up, the staged SVG equals
  the public SVG for floating notes alone, beside an attached note, and inside
  a composite state.
- Response: Fixed in `c64cfb43d`. The rule lives once in
  `graph/node-role.ts`, used by both identity tables and the paint programs.
  The new staging test warms the cache with a layout and a verify request:
  without the fix 6 of 6 cases throw, with it 6 of 6 match.

### R6-2 (important): the writer repairs XML-illegal characters by re-scanning the finished body

- **Where:**
  - `src/basalt/svg/document.ts:40-51,56,90` (`xmlCarriableChunks`,
    `repaired`).
  - `src/basalt/svg/graph-document.ts:185-187,392-393,414-427`.
  - The `xml` validity observers in `leaves.ts:106-107` and
    `connector-writer.ts:25-26`.
- **Claim:** commit `129d93fba` added a pass that regex-scans every finished
  chunk. When one fails, it joins the body, repairs it and cuts it back at the
  old chunk boundaries. Section 4.5 says nothing re-scans or sanitises the
  finished string. XML validity is also tracked by observers on every escaped
  value, and the final verdict combines both.
  - Display text is already made safe at admission, and colours and fonts are
    now refused. Only identities and data attributes need repair, and they
    pass through Basalt's attribute escape.
  - `writeGraphDocument` and `writeFinalGraphSvg` handle the same id
    differently, but `writeGraphDocument` is called only from tests.
- **Evidence:** the correctness reviewer applied the proposal to a scratch
  copy: the attribute escape becomes `escapeAttr(xmlCarriableText(v))` and the
  chunk repair is removed.
  - Both discriminating tests in `basalt-writer.test.ts` still pass: "illegal
    XML attribute scalars" and "characters XML cannot carry in authored ids".
    They compare the whole SVG with the public render, so the style-scope
    class hash and the text nodes are covered as well.
  - A control copy without any repair fails both.
- **Suggested change:** repair at the attribute escape, then delete
  `xmlCarriableChunks`, `repaired`, the observers and the `xmlValid` fields.
  Display text needs no change.
- **How to confirm:**
  - The two tests above, and the G1 digest over 656 diagrams, are unchanged.
  - No `hasOnlyXmlCharacters` or `xmlValid` remains in `src/basalt/svg`.
- Response: done on `basalt/certify-b`. Basalt's one attribute escape is now `escapeWrittenAttr` (`leaves.ts`: `escapeAttr(xmlCarriableText(v))`), used by the leaf, connector and document writers. `xmlCarriableChunks`, `repaired`, the `xml` observers, `writeSvgDocument`'s `observe` option and every `xmlValid` field are gone; no `hasOnlyXmlCharacters` or `xmlValid` remains in `src/basalt/svg`. The two tests pass, and both fail with the repair removed from the escape. G1 digest unchanged (`5c26de4c5e29c74a`, 1312 renders).

### R6-3 (minor): W2.1 and W2.2 left 12 dead functions and a duplicate shape table in `renderer.ts`

- **Where:**
  - The dead functions: `src/renderer.ts:174-177`, `272-278` and the
    `839-1032` ranges.
  - The duplicate tables: `src/renderer.ts:814-830` and
    `src/basalt/paint/nodes.ts:53-57`.
- **Claim:**
  - No production code calls the 12 functions. Two are kept alive only by
    `curated-icon-programs.test.ts`, and `graph-connectors.ts` defines its own
    local copies of two of them.
  - The node-body classification table exists twice, so the two pipelines
    could pick different body programs.
- **Evidence:** an importer grep over `src`, `eval`, `bin`, `scripts` and
  `website/src` finds no caller outside `renderer.ts`. Cross-examination
  confirmed it.
- **Suggested change:**
  - Delete the 12 functions and point the test at the Basalt programs.
  - Keep one node-body table that both pipelines import.
- **How to confirm:**
  - Typecheck and lint are clean.
  - The grep finds no unreferenced export.
  - G1 is unchanged.
- Response: done on `basalt/certify-b`. `renderer.ts` loses the 18 functions that had no production caller once followed through (`graphMarkersWithoutEdges`, `lowerGraphConnectorDrawing`, the six `render*Node` programs for plain rectangles, semantic paths, images and icons with `renderMediaNodeBody`, and the predicates only they used, `isClassicNumericNodeBody` included), and its own copies of the classic-numeric and numeric-semantic shape tables. Both pipelines now classify node bodies through `src/basalt/paint/nodes.ts` (`isClassicNumericShape`, `isNumericSemanticNodeBody`, `isSemanticPathNodeBody`). `curated-icon-programs.test.ts` now compares Basalt's `paintNode` known-icon program with `renderNode` and checks `nodePaintProgram`; it fails when Basalt's artwork paint changes. Typecheck and lint are clean, the importer grep finds no unreferenced function, G1 unchanged (`5c26de4c5e29c74a`, 1312 renders).

### R6-4 (minor): marker-view retention compares every edge on every geometry revision

- **Where:** `src/layout/route-marker-clearance.ts:433-450` and
  `src/basalt/graph/route/contract-lanes.ts:130-131`.
- **Claim:** `refreshRetainedMarkerPeers` builds a spread object for every
  edge on every refresh, then compares every coordinate. The route store's
  writes already identify which paths changed.
- **Evidence:** in one flowchart-50 profile, `refreshRetainedMarkerPeers` is
  2.63% inclusive: the spread about 0.89% and the comparison 0.33%.
  Cross-examination confirmed the code path but not the size of the saving.
- **Suggested change:** refresh only the paths written since the last
  refresh, through a reused view.
- **How to confirm:** the spread cost falls in the same profile, with G1 and
  the receipts unchanged.
- Response: Fixed on `basalt/speed` ("Refresh retained marker views only for
  rewritten routes"). The contract lanes pass the retention the edge's
  metadata object and route array. The route store replaces both whole, so
  while both are the objects seen at the last refresh the entry is kept
  without building or comparing the geometry. In 60 `flowchart-50` renders,
  `refreshRetainedMarkerPeers` fell from 1.3% to 1.0% inclusive (253 to
  157 ms): the spread went from 30 ms to none and `sameMarker` from 29 to
  5 ms. What remains is `markerView` for the routes that did change. Over all
  217 Flow/State diagrams it fell from 0.9% to 0.7%. The SVG digest, the kit
  oracle's receipts and the staged SVG on 217 of 217 diagrams are unchanged.

### Dropped after cross-examination

B6-4 proposed deciding route input ownership once per request, as a boolean.
Cross-examination refuted its premise that the answer is fixed for the whole
request: once a fresh roster is published, `route/model.ts:197` switches to
`ownsLayoutRouteInputs`, and an unregistered roster then takes uncached reads.
A plain boolean would turn on cached reads that are not shown to be equal.

## Round 7, 23 December 2026, 07:35–07:50 UTC

Target: integrated `basalt-backend`, `17b817242` to `65d000254` (57 files
under `src/`, `eval/` and `scripts/`, +2,338 / −1,049). That covers:
- the graph-kit switch for all ten families (off by default);
- Basalt's own paint certifier (off);
- er and architecture placement on the slab;
- the attribute-escape character repair;
- dead code removed from `renderer.ts`;
- speed changes in the route store, labels, marker clearance and
  `scene/bounds.ts`.

The unmerged switch-on candidate (`basalt/flip`) is not in scope.

**Correctness reviewer: one finding.** Checks that found no difference:
- **Byte identity:** 0 of 3,936 renders differ (656 real diagrams under six
  option sets, cold and warm) between the two revisions. The same holds on
  the staged path, and with the switch on against the head's public path.
- **XML character repair:** public, staged and switch-on output are
  byte-identical across every family.
- **Mutation:** mutating returned layouts, verify results and SVG has no
  effect on later output.
- **Rollback and caches:** the lazy crossing counters, the bundle trial
  rollback, and the route-view and group-frame caches are all sound.

**Performance and simplicity reviewer: three findings.** Cross-examination
confirmed all three. One is a direction change, which goes to the owner and
is recorded below.

### R7-1 (important): one caller's write to its receipt changes later callers' SVG on the Basalt path

- **Where:**
  - `src/scene/paint-certification.ts:145`: the `emittedViewport` branch
    builds `viewport` as a plain object. Only Basalt's writers use this
    branch.
  - `src/basalt/graph/public-staging.ts:53,61,63,86`: the cached certificate
    is handed to every caller.
  - `src/graphical-render.ts:153,256`: the finished-output key and
    `expandSvgViewport` read `certification.viewport`.
  - The new certifier builds its viewport the same way, at
    `src/basalt/certify/graph-paint-certifier.ts:96`.
- **Claim:**
  - The staged flowchart and state producers keep their paint certificate in
    the position cache and give that same certificate to every caller whose
    render hits the cache.
  - Every part of it is frozen except `viewport`.
  - A caller who writes `receipt.layoutCertification.viewport` changes every
    later receipt for that request. Where the certificate carries
    `repairs: ['expand-viewport']`, it also changes later callers' SVG
    `viewBox`.
  - Swimlane and agentflow reach the same branch through `paint-read.ts:313`.
  - §4.5 says values handed to callers are built fresh and belong to the
    caller. On the public path the whole certificate is frozen, so the write
    is refused there.
  - The failure was already present at `17b817242` on the staged path. This
    range makes it the path the graph-kit switch selects, so turning the
    switch on would make it public.
- **Evidence:** the source `flowchart LR\n  A --> B\n  linkStyle 0
  stroke-width:120px`.
  - Render it, render it again, write `{x:-5000,y:-5000,width:99999,
    height:99999}` into the second receipt's viewport, then render a third
    time.
  - Public path: the write is refused and the third viewBox is `0 -2
    256.684309008 121`.
  - Under `withBasaltPublicSvg` or `selectBasaltGraphKit(true)`: the third
    viewBox is `-5000 -5000 99999 99999`.
  - Both reviewers and the owner's session reproduced this at `65d000254`.
- **Suggested change:**
  - Smallest: build that viewport frozen at line 145, as the rest of the
    certificate already is. That one line covers all three Basalt writers.
  - Decision 8's end state is a copy instead: the cache stores its own copy
    and each caller gets a fresh one.
  - The new certifier needs the same change.
- **How to confirm:** a staging-boundary test. After a warm-up render, write
  to `receipt.layoutCertification.viewport`; the next render's SVG and
  receipt must be unchanged. Run it for a flowchart, a swimlane and an
  agentflow source, both staged and with the switch on.
- Response: Fixed on `basalt-backend` with the smallest change. The viewport
  at `paint-certification.ts:145` is now frozen like the rest of that
  certificate, which covers all three Basalt writers.
  - The new staging test `receipt-viewport-custody` runs the public, staged
    and switch-on paths. Without the fix, the staged and switch-on paths give
    a different SVG and receipt viewport; with it, all three are unchanged.
  - Still open: Basalt's own certifier returns an unfrozen certificate
    (`graph-paint-certifier.ts:536`). Whoever switches it on (W2.3c) must
    copy at the cache boundary; the new test checks it.

### R7-2 (important): every shipped entry loads all of Basalt's graph kit while the switch is off

- **Where:** `src/agent/families.ts:6-7`, which `src/index.ts` and
  `src/ascii.ts` reach, and `src/svg.ts:4-5`. Both import
  `src/basalt/graph-kit.ts` statically.
- **Claim:**
  - The static import pulls every Basalt producer into the Node, ASCII,
    lean SVG and browser IIFE bundles. `./browser` (`browser.global.js`,
    the CDN default) is built from `src/index.ts`.
  - None of this code runs while the switch is off.
  - G8 measures only the lazy build, so no gate sees the growth.
- **Evidence:** minified bundles, with the import present, with it stubbed
  out, and at base.
  - index (Node): +616.7 KB raw, +208.6 KB gzip.
  - svg: +626 KB raw, +211.7 KB gzip.
  - browser IIFE: +212 KB gzip.
  - ascii: +246 KB gzip (one reviewer).
  - With the import stubbed, each bundle is within 1–5 KB of base.
  - Heap after import: about +0.3 MB heap and +5 MB RSS, from
    cross-examination. The first report's +1.5 MB was overstated.
- **Suggested change:**
  - Remove the two imports. The callers that turn the switch on
    (`basalt-backend.preload.ts` and `eval/basalt/kit-oracle.ts`) then
    import `graph-kit.ts` themselves. Neither does today: without the
    import, `selectBasaltGraphKit(true)` silently does nothing, and the
    kit-oracle and `test:basalt` comparisons would pass vacuously.
  - The cutover makes the import static again, in the same change that
    deletes the old path.
- **How to confirm:**
  - The four bundles equal base within about 1 KB.
  - The kit oracle still reports Basalt serving all ten families.
- Response: Fixed on `basalt-backend`. `src/svg.ts` and
  `src/agent/families.ts` no longer import `basalt/graph-kit.ts`.
  - The Basalt unit run and the kit oracle install the kit themselves.
  - `selectBasaltGraphKit(true)` now refuses to run before the kit is
    installed, so no comparison can pass vacuously.
  - Minified gzip against the previous head: index 1,557,920 → 1,351,737,
    svg 1,206,464 → 997,001, ascii 1,508,351 → 1,265,251. No Basalt family
    module remains in these entries.
  - The corpus digest is unchanged, and the oracle still serves Basalt.
  - The cutover must restore the static import in the change that deletes
    the old path.

### R7-3 (minor): two speed commits put `Object.freeze` back into src/basalt

- **Where:** `src/basalt/graph/route/data.ts:48` (`routeGroupFrames`) and
  `src/basalt/graph/route/labels.ts:33` (the cached caption route view).
- **Claim:**
  - Decision 8 removed these freezes; src/basalt had none at `17b817242`.
  - No reader relies on them. Cross-examination checked every
    `Object.isFrozen` reader and every reader of `.group(at)`.
  - The same commits each add their own read-time memo with its own
    staleness test. Per-row write versions held by the route store would
    serve them all.
- **Evidence:** with both freezes removed, the staged digest over the 217
  flowchart and state diagrams is identical: `c6c2448f311a2ec3` both ways,
  0 errors.
- **Suggested change:** delete both calls. Key later memos on per-row write
  versions.
- **How to confirm:** no `Object.freeze` remains in non-test src/basalt, and
  the corpus digest is unchanged.
- Response: Fixed. Both freezes are deleted, and non-test src/basalt has
  no `Object.freeze` again. The corpus digest (5c26de4c5e29c74a, 1,312
  renders) is unchanged. The per-row write versions are left for the next
  memo that needs them.

### R7-4 (minor): Basalt receipts report the viewport at different precision from public receipts

- **Where:** the `emittedViewport` branch at
  `src/scene/paint-certification.ts:145`, through
  `src/basalt/svg/paint-read.ts:313`.
- **Claim:** for the source in R7-1, the public receipt reports
  `layoutCertification.viewport.width` as `256.68430900828656`, while the
  staged and switch-on receipts report `256.684309008`, the number the writer
  emitted.
  - The SVG bytes are identical, but the receipts are not.
  - The parity tests and the kit oracle reported identical certificates, so
    their corpus presumably has no certificate where the two differ.
  - Under G3, one of the two must change, or the difference must be recorded.
- **Evidence:** the R7-1 script's first render in each mode. A reviewer
  noticed it during cross-examination, and the owner's session reproduced it.
- **Suggested change:**
  - Decide which number the receipt promises. §4.2(7) says the writer
    records what it emitted, which supports the staged value.
  - Make both paths agree.
  - Add this source to the receipt parity cases.
- **How to confirm:** the staged and public receipts are equal for the R7-1
  source and the corpus.
- Response:

### For the owner (direction), not logged as a finding

The performance reviewer found that the new Basalt paint certifier
(`certify/graph-paint-certifier.ts`, 646 lines, off) is a pruned fork of
`certifyPaintReads`:
- it takes the same inspection rows, uses the same kernels and has the same
  stage structure;
- `certify/graph-paint.ts` (295 lines) is used only by tests.

The reviewer proposed:
- moving the fork's two kernel gains, and decision 15's own-work budget as an
  option, into the shared certifier;
- deleting the fork.

Cross-examination confirmed the fork, and found nothing the fork proves that
the shared certifier does not. `certifyPaintReads` cannot be deleted, because
the direct-drawing families use it. But the proposal reverses kit-plan W2.3
("promote `certify/graph-paint.ts`; stop calling `certifyPaintReads`"), so the
owner decides.

## Round 8, 23 December 2026, 10:35–11:30 UTC

Target: integrated `basalt-backend`, `65d000254` to `128f2cedc` (25 files
under `src/`, `eval/` and `scripts/`, +375 / −433). That covers:
- the round 7 fixes;
- the graph kit taken out of the shipped entries;
- the synchronous-bundle size check;
- smaller grammar token tables;
- the owned-data walk back to one loop;
- the marker repaint key spelled without a second JSON pass.

**Correctness reviewer: one finding.** Checks that found no difference:
- **Byte identity:** 0 of 3,936 renders differ in SVG or receipt (656 real
  diagrams under three option sets, cold and warm) between the two
  revisions, on the public, staged and switch-on paths.
- **Receipt viewport (R7-4):** on 62 constructed thick-stroke sources, the
  repaired receipt viewport equals the written viewBox exactly.
- **Marker facts and repaint key:** equivalent to the code they replace.

**Performance and simplicity reviewer: one finding.**
- **Memory:** no new retained structure.
- **Bundles:** all four synchronous bundles are within their ceilings.

Cross-examination confirmed both findings.

### R8-1 (minor): a node stroke width near the float limit crashes the render

- **Where:**
  - `src/scene/paint-viewport.ts:20-21`;
  - root cause: `src/scene/scene-validation-core.ts:348-370,391`.
- **Claim.** An authored node stroke width is checked only for being
  finite. An edge stroke width is refused above `MAX_SCENE_EXTENT` (1e6).
  - Before c88ec2c64, `style A stroke-width:1.7e308px` wrote an unreadable
    `viewBox="… Infinity …"`.
  - It now throws an untyped `RangeError: SVG number must be finite`, and
    `verify` reports `INTERNAL_ERROR` where it reported
    `LAYOUT_UNCERTIFIED`.
  - The cause was already present. The crash was introduced in this range.
- **Evidence.**
  - The integrator reproduced it at `128f2cedc`. `flowchart LR / A --> B /
    style A stroke-width:1.7e308px` throws `RangeError`.
  - `linkStyle 0 stroke-width:1e300px` throws `SceneValidationError`.
  - A `classDef` on a flowchart node and on a state behaves the same way.
- **Suggested change.** Bound every authored stroke width (`style`,
  `classDef`, `linkStyle`) once, where inline and class styles are parsed
  into paint, for both pipelines, with a typed error. Bounding it only in
  `numericCss` would be removed with W5.11.
  - Node widths between 1e6 and about 8.5e307 are refused afterwards, as
    edge widths already are.
  - Confirm with a corpus scan that no real diagram is affected.
- **How to confirm.**
  - The three sources above give a typed refusal on the public, staged and
    switch-on paths.
  - `verify` reports that refusal instead of `INTERNAL_ERROR`.
  - The corpus digest is unchanged.
- Response: Fixed on `basalt/r8`. `checkedAuthoredStyle`
  (`src/shared/authored-style-paint.ts`), which every `style`, `classDef` and
  `linkStyle` record passes on its way to layout in both pipelines, now
  refuses a `stroke-width` whose `parseFloat` reading exceeds
  `SCENE_VALIDATION_LIMITS.maxExtent` with a `SceneValidationError`
  (`SCENE_BOUNDS`, path = the directive). The Gantt `todayMarker` check now
  passes its width too.
  - Basalt's edge-only `admitEdgeStrokeWidth` (`route-graph-source.ts`) is
    deleted with its internal test; the public test replaces it. The Scene
    admission check of `hit.strokeWidth` in `scene-validation-core.ts`
    stays, because it also validates external Scenes.
  - New test in `authored-style-color-admission.test.ts`: `style` and
    `classDef` on a flowchart node, `classDef` on a state, `linkStyle 0`,
    `linkStyle default` and `todayMarker`, at 1.7e308px, 2e6px and 1000001,
    refused by `renderMermaidSVG` and ASCII. `verifyMermaid` reports
    `RENDER_FAILED`, origin `source`, and 1e6px still renders. Without the fix
    it fails (`RangeError: SVG number must be finite`). It passes on the
    default run and with `AM_TEST_BACKEND=basalt`; the staged path
    (`withBasaltPublicSvg`) refuses the same three sources.
  - Corpus scan: 23 of 656 real diagrams author a stroke width, the largest
    10; 0 exceed 1e6. The corpus digest is unchanged, `5c26de4c5e29c74a` over
    1,312 renders, 0 errors, by default and with the switch on.
  - Behaviour change, in CHANGELOG: node, group and todayMarker widths from
    1e6 to about 8.5e307 are refused, as edge widths already were; ASCII
    refuses the same sources.

### R8-2 (minor): the Basalt graph writer re-checks rows recording just wrote

- **Where.**
  - `src/basalt/svg/graph-document.ts:250-322`, in `body()`;
  - `connector-writer.ts:202`;
  - `viewport.ts:52,240`.
- **Claim.** Before writing each point or box, the writer compares owner,
  `active === 1` and role. Recording (`graph-connectors.ts` `recordGraph`)
  appends every one of these rows, with that owner and role, active, in
  the same synchronous call. Nothing writes the slab between recording and
  writing. So the checks re-validate data the producer just made, which
  §4.5 removes, and R2-1 removed the same class from `graph-connectors.ts`.
  - The polygon `count < 3` and circle `rx !== ry` gates are tautological
    too: recording already refuses fewer than three points, and stores
    `rx = ry`.
  - The document path's fixed H/V/Q agreement checks producer-supplied
    data and stays.
- **Evidence.**
  - Read at `128f2cedc`. The append sites are `graph-connectors.ts` 203,
    278, 284, 290, 919 and about 976, 989, 1009.
  - Recording and writing run back to back at 1162-1163 and 1209-1210.
  - Note leaders read current path spans, and are undone by the same
    journal as the slab.
  - 0 errors on 656 real diagrams plus constructed cases on the staged and
    switch-on paths. Not checked: a build with the checks removed.
- **Suggested change.**
  - Delete those comparisons and the two tautological gates. Keep the H/V/Q
    gate.
  - Keep the slab's `active` column: `core/index.ts:35`,
    `families/class/place.ts:500` and `families/class/route.ts:388` still
    read it.
- **How to confirm.**
  - The staged and switch-on corpus digests are unchanged.
  - The G3 seeded defects still fail.
- Response: Fixed on `basalt/r8`, a behaviour-preserving deletion.
  - `graph-document.ts` `body()`: the owner, `active` and role comparisons
    are deleted for circles and ellipses, polygons, lines, lane frames,
    curated-icon poses, image landscapes, semantic paths and document
    paths, with the polygon `count < 3` and circle `rx !== ry` gates. The
    document path's H/V/Q agreement gate stays.
  - `connector-writer.ts`: the note-leader point comparison is deleted.
    The path-level check above it (span, owner, note role) is not in the
    finding and stays.
  - `viewport.ts`: the `point()` helper no longer compares owner, `active`
    or role, and the text-anchor comparison is deleted. Bound connector and
    note-leader spans are current path rows: `setPath`, `appendPath` and the
    route and place writers append them with the path's owner, role `route`,
    active. One role test stays because it is not tautological. A `line`
    recorded without a source box has `route` endpoints, and the viewport
    has always declined those. It stays as an explicit line check. In the
    corpus, 78 of 78 recorded lines have a source box.
  - The slab's `active` column stays.
  - Evidence: corpus digest `5c26de4c5e29c74a` over 1,312 renders, 0 errors,
    by default and with the switch on. The kit oracle `--quick` report
    (64 diagrams, all output kinds) is identical to `basalt-backend`
    apart from timing. `basalt-graph-certify`, `basalt-certified-svg`
    and `basalt-writer` pass by default and with `AM_TEST_BACKEND=basalt`,
    so their seeded defects still fail certification. No new test.

## Round 9, 23 December 2026, 13:35–14:20 UTC

Target: integrated `basalt-backend`, `128f2cedc` to `bc3ef353e` (118 files
under `src/`, `eval/` and `scripts/`, +1,532 / −4,145). That covers:
- Basalt's own paint certifier deleted in favour of the shared one;
- route-stage skipping and ELK options parsed once;
- unshipped prototypes and unused exports deleted;
- the pipeline-keyed position cache;
- one admission for parsed Flowchart/State input;
- trusted Scene validation and stylesheet-only finishing for built-in direct
  drawings (W5.11);
- bounded authored stroke widths, the writer re-checks removed;
- the `alignPortLanes` crash fix;
- switch-on PNG from Basalt's SVG;
- the marker-fact charge fix and the SDK build fix.

**Correctness reviewer: two findings.** Checks that found no difference:
- **Byte identity and determinism:** SVG identical between the revisions
  over 656 real diagrams × 3 option sets, cold and warm, on the public,
  switch-on and staged paths; warm equals cold. Receipts differ only in
  `checks.operations`, as the certifier and marker commits document.
- **Hostile input on the trusted writer:** `url()` paint is refused at
  admission in every family tried. Links, images, icons, empty ids, 70k
  labels and control characters give identical output, and the full
  security walk finds nothing on it.
- **Parsed input admission, the position cache by pipeline, PNG from
  Basalt's SVG, the ELK suffix table and route-stage gating:** no
  difference found.

**Performance and simplicity reviewer: two findings.**
- **Memory:** heap after GC 67.4 MB with the switch on against 63.7 MB
  for the public render over the 216 Flowchart/State diagrams. A second
  pass of new sources adds the same ~3 MB in both, so this is loaded code,
  not retention.
- **Size:** `src/basalt` went from 28,494 to 26,528 lines.

Cross-examination confirmed all four findings, with one correction to
R9-3 (below). The integrator reproduced R9-1.

### R9-1 (important): trusted direct validation skips the flow-value bound, so render, strict render and `verify` disagree

- **Where:**
  - `src/scene/scene-validation-core.ts:1652` (`chargeDrawnNode` never reads
    `channels`) and the trusted branch at `:1766`, switched on at
    `src/scene/direct-drawing.ts:196`;
  - the bound it skips: `validateChannels` (`:653-655`) through `finite()`
    (`:323`), which refuses a `channels.value` above 1,000,000.
- **Claim:** full validation refuses a Scene channel value above 1e6; the
  trusted walk does not check channels at all. A Sankey flow above 1e6 now
  renders by default, while `layoutSafety: 'strict'` and `verifyMermaid`,
  which turn trust off, still refuse the same source. The comment at
  `:1561` ("refused exactly as before") is therefore false.
- **Evidence (run by both reviewers and the integrator):**
  `sankey-beta\nSolar,Grid,2500000\nGrid,Homes,2000000`.
  - At `bc3ef353e`: the default render succeeds with certificate
    `passed`; strict throws `SceneValidationError: scene.parts[2].channels.value:
    must not exceed 1000000 user units`; `verifyMermaid` returns `ok: false`.
  - At `128f2cedc` all three refuse.
  - Probes over 18 families differ between the revisions only on Sankey
    values above 1e6. Real diagrams affected: 0 of 656 (the largest Sankey
    value in the corpus is 839.978). The class is an invariant break (our
    surfaces disagree), so it needs no real diagram.
- **Introduced by:** f6ccb7098 (trusted direct validation). The 1e6 bound
  on a data value is older.
- **Suggested change:** decide the bound once for both paths. A flow value
  is authored data, not a length: check it with `Number.isFinite` only in
  `validateChannels`, so every path renders a 2.5M Sankey, and record it in
  the CHANGELOG. If the refusal should stay instead, the trusted walk must
  charge `channels` (see R9-2, which would remove the hand mirror).
- **How to confirm:** one row in an existing render/verify agreement test:
  for the source above, `renderMermaidSVG`, `renderMermaidSVG` with
  `layoutSafety: 'strict'` and `verifyMermaid` agree. Today the strict and
  verify assertions fail.

Response: **Fixed** by "Check a Scene flow value as a finite number, not against the extent" on `basalt/one-validator`. `validateChannels` checks `channels.value` with `Number.isFinite` only; `importance` and `progress` keep their bounds. The source above now renders by default and under `layoutSafety: 'strict'`, and `verifyMermaid` returns `ok: true` (its `FLOW_IMBALANCE` warning stays advisory). A row added to the paint-certification proof test (strict render, layout and verify each certify the source) fails without the fix on the `channels.value` refusal and passes with it. CHANGELOG entry under Unreleased, Fixed. Pie, XYChart, Treemap and Radar values of 2,000,000 already agreed on every path; only Sankey puts a value in `channels`. Corpus digest unchanged (`5c26de4c5e29c74a`). R9-2 removes the trusted walk that skipped `channels`.

### R9-2 (important): trusted Scene validation is a second, hand-mirrored copy of the validator's budget walk

- **Where:** `src/scene/scene-validation-core.ts:1554-1720` (`chargeDrawnPoint`,
  `chargeDrawnPoints`, `chargeDrawnGeometry`, `chargeDrawnPathData`,
  `longPathData`, `chargeDrawnProjectionPathData`, `chargeDrawnMarker`,
  `chargeDrawnText`, `chargeDrawnSerialization`, `chargeDrawnNode`); trusted
  branches at 1746, 1766, 1786 and 1809.
- **Claim:** decision 17 removes re-validation of a built-in producer's own
  drawing. f6ccb7098 replaces it with a ~170-line walker that charges the
  node, point, text and serialization budgets "in the same order and with
  the same paths as validateNode", so constructed oversized drawings get
  byte-identical refusals. Two walkers must now stay in step by hand
  (decision 9: no second version of a function); two parity cases in
  `direct-scene-validation.test.ts` are all that hold them together, and
  R9-1 shows they have already drifted. `chargeDrawnPoint` also builds a
  path string and a closure per point (`:1563`) that is used only when the
  limit is crossed.
- **Evidence:** CPU profile of 1,320 public renders of the 440 real
  non-graph diagrams: `chargeDrawnNode` 0.91% inclusive, plus 0.40% for the
  exact UTF-8 byte count. The cost is the duplicated accounting, not speed.
  No real diagram is near a limit (`maxPoints` is 50,000).
- **Introduced by:** f6ccb7098.
- **Suggested change:** keep one accounting. Either (a) in trusted mode
  charge only what the writer already knows (node count and serialized
  bytes), delete the other chargers and accept that a different typed
  limit may fire first on generated oversized inputs; or (b) define the
  charge functions once and have `validateNode` call them too. In both,
  charge a points array in one step and build a path string only for the
  index that crosses the limit. Note: (a) also widens the strict/verify
  difference R9-1 describes unless full validation is relaxed to match.
- **How to confirm:** `grep -c chargeDrawn` drops to the shared functions
  or to zero; corpus digest `5c26de4c5e29c74a` unchanged; the adversarial
  probe gives the same bytes and error classes; the R9-1 agreement row
  passes.

Response: **Fixed (option b)** by "Walk a trusted direct drawing with the one Scene validator" on `basalt/one-validator`. The ten `chargeDrawn*` functions are deleted (`grep -c chargeDrawn` is 0). `validateNode` and its helpers now walk a trusted drawing too: `state.trusted` skips the shape checks and keeps each charge and bound at its one site (node count, points, text bytes, path data, marker resources, serialization), so a built-in drawing is charged by the same code that strict render and `verify` run. A points list is charged in one step and only the point that crosses the limit gets a diagnostic path; path data is parsed again only when it is long enough to exceed the limit; no closures. Full validation's diagnostics, order included, are unchanged. Evidence: corpus digest `5c26de4c5e29c74a` over 1,312 renders; the 656 real receipts are equal and `checks.operations` is unchanged (14,512,239 in total); the 6,300 adversarial renders give identical bytes, receipts and error classes; the seven constructed oversized inputs of f6ccb7098 refuse with identical messages and diagnostics. Paired timing over the 252 real diagrams of the 23 direct families, two runs: 1.000 [0.958, 1.058] with A/A 0.936 [0.895, 0.997], and 1.015 [0.980, 1.050] with A/A 1.018 [0.975, 1.063]; no measurable change. The file is 88 lines shorter. The parity cases are kept: they now check that trusted mode keeps the per-list point bound and the path-data bound, and each fails if trusted mode drops it.

### R9-3 (minor): a position-cache child still counts the security walk that built-in drawings no longer run

- **Where:**
  `src/__tests__/children/position-cache-ownership/changed-producer-cannot-publish-artifact.ts:71`
  and `repeated-private-drawings-preserve-receipts.ts:37`.
- **Claim:** both count `final-security` inspection events per render. A
  built-in producer's written drawing now takes the stylesheet-only finish
  (6607b475c), so the count is 0, not 1. `changed-producer` passes at
  `128f2cedc` and fails at `bc3ef353e` (`raced 0 !== 1`), aborting before
  its later checks of pending drawings, fresh-drawing publication, the
  captured class copy and producer switches after certification.
- **Correction from cross-examination:** `repeated-private` already failed
  at `128f2cedc`, on a paint refusal of "wide 界" before the assertion; only
  `changed-producer` went from pass to fail.
- **Evidence:** both children run with the parent test's environment at
  both revisions; with only the count assertions turned into logs, every
  other `changed-producer` check passes at head (counts raced 0,
  changedProducer 1, restoredMiss 0, restoredHit 0, hitRace 1).
- **Introduced by:** f6ccb7098 and 6607b475c. Only the "Action pinning"
  workflow runs on pushes to this branch, so CI did not show it.
- **Suggested change:** observe something that still tells a fresh finish
  from a reused finished artifact on both paths: the `svg-security` render
  stage, or the direct-drawing finished-cache hit and miss events. Keep
  `restoredHit` at 0 and the rest at 1.
- **How to confirm:** `bun test src/__tests__/position-cache-ownership.test.ts`;
  the changed-producer case passes, and fails if a raced render is served
  from the finished cache.

Response: Superseded on `basalt/output-cache` (owner decision 21). The
position-cache children and the finished-drawing cache they observed are
deleted with the one output cache. The contract they protected, that a
render whose drawing producer changed is never answered with another
producer's output, is held at the output cache instead: the key holds the
current drawing producer, and a render whose key changed while it ran is not
stored (`store-skipped` `changed-producer`). The new child
`src/__tests__/children/output-cache/drawing-producer-keys.ts` tells a fresh
render from a reused output by the output-cache hit and miss events; it fails
without the producer in the key and fails when a raced render is stored and
served. The "wide 界" refusal in `repeated-private` is not path-specific: no
path fits CJK advances, so paint certification reports OUTPUT_SCOPE
unverified (strict throws) on the public, staged and PNG paths alike, at
2916961f6 and on this branch; output-cache.test.ts keeps two wide-glyph
cases whose cached receipts must repeat that verdict.

### R9-4 (minor): a test-only second entry and a second copy of the cold write stage in `src/basalt/graph`

- **Where:** `src/basalt/graph/candidate.ts:15-34` (with `arguments.length`
  guards at 27 and 32); `src/basalt/graph/produce.ts:14-31`;
  `src/basalt/graph/resolved-candidate.ts` (`withCertifiedRouteCandidatesForScope`
  at 74, `writeCertifiedColdRouteGraphForScope` at 243-271,
  `writeCertifiedRouteGraphForScope` at 303); the `ownWork` limits in
  `src/scene/paint-certification.ts:107`.
- **Claim:** `candidate.ts` and `produce.ts` run their own admission and
  request resolution from raw input; no shipped code calls them (non-test
  importers take types only). 18 test files and `eval/basalt/probe/profile.mjs`
  use them. `writeCertifiedColdRouteGraphForScope` repeats
  `withRouteGraphSvgContinuation`'s swimlane/default/viewport dispatch
  without the cache, and already differs from it: its default and viewport
  branches never call `assessRouteFinalLayout` (public copy at 360 and 368),
  paint certification or finishing. So those tests assert on a pipeline
  users do not get. The `ownWork` allowance is set only by tests.
- **Evidence:** importer search over `src`, `eval` and `scripts`, and a
  read of `resolved-candidate.ts:243-271` against 322-371. No diagram was
  run to show the certificate difference.
- **Present before this range** (at `128f2cedc`); R4-3 covered only the
  profiler arm.
- **Suggested change:** delete these entries and the `ownWork` limits;
  point the tests and the profiler arm at
  `withBasaltPublicSvg(() => renderMermaidSVG(...))` with caches off;
  budget tests plant a defect in the producer (decision 23).
- **How to confirm:** no runtime importer of `graph/candidate.ts` or
  `graph/produce.ts`; the repointed tests pass in both modes; corpus digest
  unchanged; G3 seeded defects still fail.

Response: Fixed by "Delete Basalt's test-only second entry". `candidate.ts`,
the entry functions of `produce.ts`, the three `...ForScope` entries of
`resolved-candidate.ts` and the finishing helpers only they called are gone;
no production path reached any of them. `ownWork` no longer carries limits:
the checker always uses the shared 400,000-operation and 100,000-pair limits.
The tests assert on the public render (SVG, receipt, certificate) through
`helpers/basalt-public.ts`, with the output cache off, against the original
pipeline. Geometry defects are planted in the producer's rows, before layout
certification or after selection and before recording (decision 23); the
CHECK_BUDGET cases draw 800 stacked cards or a 340-turn route, which exceed
the shared limits. The profiler's `basalt-direct` arm is deleted.
Two things differ from the suggestion. `basalt-writer.test.ts` and
`basalt-graph-certify.test.ts` test the writer and certifier stages on planted
rows, so they enter through the shipped `withResolvedRouteGraphRequest`, not
the public render. `certifyWrittenGraphPaint` keeps its now empty
`allowance` parameter, because `paint-read.ts` belongs to another lane.
`produce.ts` itself is gone too. Red checks: with the budget finding, the final
family check, the pre-compaction byte check or the label-field condition
removed, the tests for each fail. Corpus digest `5c26de4c5e29c74a`, 1,312
renders, 0 errors; 217 of 217 real Flow/State outputs identical.

## Round 10, 23 December 2026, 17:00–17:40 UTC

Target: the unintegrated `output-cache` lane, `4a51872e8` against its merge
base `e50a927aa` (124 files under `src/`, `eval/` and `scripts/`, +999 /
−5,515). It holds decision 21: one bounded output cache keyed on pipeline plus
resolved request. The position tiers, the ELK layout cache, `place/cache.ts`
and the SVG inspection cache are deleted, text caches and marker facts are
request-local, and the cache tests are rewritten. `basalt-backend` itself had
only small changes since round 9.

**Correctness reviewer: no findings.**
- **Byte identity and determinism:** 2,168 docs-corpus renders and 5,248
  real-diagram renders across 8 modes, all identical to the base and
  consistent cold to warm.
- **Option matrix:** identical SVG. 24 receipts with `graphLayout.quality`
  differ from the base because the base was inconsistent cold to warm and
  the candidate is not.
- **No later output changed:** after toggling the switch in both orders,
  after 7,106 caller writes to returned values, or under hostile getters and
  re-registered palettes in the key.

**Performance and simplicity reviewer: four findings.**
- **Memory:** about 11 KB of heap per cache entry. Apart from R10-3 there is
  no structure left after a render that this lane holds.

Cross-examination confirmed all four, with the reviewer's measured costs
left unconfirmed. The correctness reviewer corrected its own report: the
cached copy reaches callers frozen. The integrator checked R10-1 to R10-3
against the code.

### R10-1 (important): the final-field programme is encoded and decoded within one request

- **Where:** `src/basalt/graph/final-fields.ts:23-91` (`finalFieldWriter`,
  `materializeFinalGraphProgram`), the projections at `:151`, `:200` and
  `:232`, `src/basalt/scene/layout.ts:43-56`,
  `src/layout/positioned-values.ts:22-41` (`FlatFinalGraphProgram`), and the
  comment in `src/layout/constructed-routes.ts:1-15`.
- **Claim:** the flat programme existed so the position cache could store a
  final graph. With that cache deleted, `basaltGraphFinalSource` encodes it
  and materializes it at once, so it is a pure round trip. It carries a
  per-row `witnesses` object, `transferConstruction`, an alias WeakMap,
  `defineProperty` for every field, and 12 internal `TypeError` re-checks.
  The rows are projected twice: into the writer, then again into
  `objectSink` for the final-family receipt. Each encode/assess pair, for
  routes and for swimlanes, differs only in whether it emits the programme.
- **Evidence:** no reader of the flat form outside tests (search of `src`,
  `eval` and `scripts`). CPU profile of 20 flowchart-50 layout-JSON renders
  through Basalt: about 1–1.5% in these functions. This was not confirmed
  in cross-examination.
- **Origin:** present at `e50a927aa`, where it fed the cache. This change
  removed its only purpose.
- **Suggested change:**
  - Records go to a direct object sink in field order, keeping point and
    anchor aliasing with a local Map.
  - One projection, handed to `finalFamilyReceipt`.
  - `transferConstruction` is called directly on the record.
  - Each encode/assess pair merges into one function.
  - Delete `FlatFinalGraphProgram`, the `witnesses` plumbing, the internal
    TypeErrors and the stale comment.
  - About 100 fewer lines.
- **How to confirm:**
  - SVG, layout JSON and resolved-Scene output unchanged over the corpus
    with the switch on.
  - `projectGraphFields` runs once per adapter call.
  - `final-fields.ts` keeps only the projection and the check.

Response: **Fixed** by "Write the Basalt layout result directly from the slab" on `basalt/output-cache`. `final-fields.ts` now has one check per layout kind (`routeFinalCheck`, `swimlaneFinalCheck`: one `projectGraphFields` into plain records, handed to `finalFamilyReceipt`, and kept as the result's projection) and one writer per kind (`routeFinalResult`, `swimlaneFinalResult`) that builds the records directly: values copied once each through one local Map, so shared points and anchors stay shared and prepared text parts are kept; `transferConstruction` is called on the edge record. The cold SVG path calls only the check. `FlatFinalGraphProgram`, `finalFieldWriter`, `materializeFinalGraphProgram`, the witnesses, the metadata re-check plumbing in `resolved-candidate.ts`, the 12 internal `TypeError`s in `final-fields.ts` and the two in `scene/layout.ts` are deleted, and the `constructed-routes.ts` comment no longer names the position cache. `final-fields.ts` is 176 lines (was 244); non-test `src/` is 102 lines shorter. Tests that read only the flat form (the writer's repeated-transfer refusal) are deleted; the encode/assess equality cases now check the one function. Evidence: over 1,312 real-diagram renders with the switch on and the Basalt layout scope (the adapter serves layout JSON, the resolved Scene and Swimlane), SVG, layout JSON (`regions`, `actions`, `debug`) and resolved-Scene digests are identical to `34ed683e4`; corpus digest `5c26de4c5e29c74a` with the switch off and on.

### R10-2 (minor): the cache key and a post-render recompute guard a test-only producer swap

- **Where:** `src/output-cache.ts:60` (`directDrawingOf` in the key) and
  `:80-86` (no store when the recomputed key differs);
  `src/graphical-render.ts:321,330`; the original/current slots in
  `src/scene/drawing.ts:291-317`; the check in `src/scene/positioned.ts:83-86`.
- **Claim:** in production a built-in lowering's producer is never replaced.
  The one production call, `inheritDirectDrawing` at
  `src/browser-lazy/family.ts:30`, passes a fresh target, so `current ===
  original`. Hosts cannot reach the replacement seam. The producer part of
  the key and the recompute after the render catch only test seams that
  swap producers or toggle pipelines mid-render. That is the "re-check that
  internal state did not change" pattern decision 8 removes.
- **Evidence:** code read and a search for callers (both reviewers). The key
  costs 0.007–0.047 ms per render, so the objection is design, not speed.
- **Origin:** the key part and the store check were introduced by 1470fcd62.
  The slots and the `positioned.ts` check predate it.
- **Suggested change:**
  - An installed lowering's producer is immutable: `inheritDirectDrawing`
    refuses to overwrite it.
  - Delete the `current` slot, `originalDirectDrawingOf` and its "is still
    original" checks.
  - Take the producer out of the key and drop the recompute.
  - Delete the test children that reinstall producers mid-render.
- **How to confirm:** corpus unchanged; `output-cache.test.ts` passes apart
  from the deleted producer case; one pipeline evaluation per request.

Response: **Fixed** by "Install a lowering's drawing producer once" on `basalt/output-cache`. `directDrawings` holds one producer per lowering; `inheritDirectDrawing` throws if its target already has one. `originalDirectDrawingOf`, the `current` slot and the "still original" checks are deleted (staging policy, the four staged families' eligibility, `positioned.ts`'s direct-drawing cache and trust flag). The output-cache key no longer holds the producer, and the pipeline is read once per request with no recompute after the render. Three test children that only reinstalled producers on a built-in lowering are deleted with their cases (`output-cache/drawing-producer-keys`, `extension-registries/replaced-producer-cannot-poison-original`, `basalt/lazy-native-null`); the cases that extensions and host backends bypass the cache stay. No production path replaces a producer: the one production call (`browser-lazy/family.ts`) passes a fresh target. `eval/basalt/er-probe.ts` and `class-probe.ts`, which swapped producers per render, now install one dispatching producer and render Basalt's arm with the output cache off: 25/25 ER and 38/38 class SVGs identical, as before, and the Basalt producer draws each class diagram once. Corpus digest `5c26de4c5e29c74a` with the switch off and on.

### R10-3 (minor): "request-local" caches outlive the request

- **Where:** `src/shared/request-local.ts:19-23`;
  `src/shared/prepared-text.ts:76`; `src/shared/display-text-reading.ts:30`;
  `src/scene/bounds.ts:442`.
- **Claim:** the caches are cleared when the next outermost graphical
  request starts, never when one ends. A request's text blocks, display
  plans and marker facts stay on the heap after it returns, and layout
  JSON, verify and ASCII calls read and grow what the last SVG render left.
  `markerResources` is an unbounded Map until the next graphical request.
- **Evidence:** emptying the caches after one render released 337–913 KB
  on five large real diagrams (reviewer's measurement, size not confirmed
  in cross-examination). No correctness effect found.
- **Origin:** introduced by 25d55f544.
- **Suggested change:** clear in `finally` when depth returns to 0; wrap
  the layout JSON, verify and terminal entries in the same scope; plain
  Maps, with a count cap only if a real input needs one.
- **How to confirm:** after one render plus a full GC, emptying the caches
  releases about 0 KB; corpus digest unchanged; the scope A/A timing stays
  within its band.

Response: **Fixed** by "End request-local caches with the request" on `basalt/output-cache`. The three caches are plain `RequestLocalMap`s: they store only inside a request and are emptied in `finally` when the outermost request returns; the 256-entry marker cap and the two weighted LRUs are gone, as no request needs a cap. Layout JSON (`layoutMermaidWithReceipt`), `verifyMermaid`, `renderAndVerifyMermaid` and terminal output (`executeTerminalRender`) run in the same scope as SVG, PNG and the resolved Scene. A test in `performance-other-experiments.test.ts` checks that nested requests share an entry, that nothing is kept once the outermost returns, and that nothing is kept outside a request; it fails on `47386dec9` and passes after. Retained heap, five largest real diagrams, after one render and two full GCs, text caches on, output cache off: emptying the caches afterwards released 260–498 KB on `47386dec9` and 0 KB (−1 to 1) now. Timing, 25d55f544's method (separate processes per arm, seeded balanced order, per-input geometric mean, 95% bootstrap): first render, 656 real diagrams × 2 rounds, 0.994 [0.958, 1.031] with A/A 0.990 [0.953, 1.026]; edit sessions, 207 Flow/State diagrams × 20 edits, 0.993 [0.972, 1.014] with A/A 0.994 [0.971, 1.016]. No measurable change. Corpus digest `5c26de4c5e29c74a` with the switch off and on.

### R10-4 (minor): with the output cache on, callers receive frozen receipt evidence

- **Where:** `src/output-cache.ts:80-98` (`frozenCopy`);
  `src/graphical-render.ts:348-356`.
- **Claim:** the cache deep-freezes its copy of the evidence and hands that
  same frozen copy to every caller, including the first (miss) caller.
  So `receipt.layoutCertification.issues` is frozen with the cache on and
  mutable with it off, and a caller's `push` now throws in strict mode
  where it used to work. §4.5 says values handed to callers are built fresh
  for the call and belong to the caller.
- **Evidence (run by both reviewers):** `flowchart LR\nA[wide 界 text] -->
  B\nB --> A`. `issues` is not frozen on either render without the cache,
  and frozen on both with it. On the base it is never frozen.
- **Origin:** introduced by fe6c212a2.
- **Suggested change:** store a plain copy on insert, and build each
  caller's receipt evidence fresh from it.
- **How to confirm:** a receipt-boundary test asserts the same mutability of
  `layoutCertification.issues` and `layoutDecisions` with the cache on and
  off, on miss and on hit, and that writing to one caller's receipt does
  not change a later hit.

Response: **Fixed** by "Hand each caller its own copy of cached receipt evidence" on `basalt/output-cache`. The cache stores its own copy on insert and hands each hit a fresh copy; the miss caller gets the render's own evidence, as an uncached caller does. A copy freezes a record or array exactly where the original was, so receipts have the same mutability with the cache on and off: `layoutCertification.issues` stays mutable where the unmeasured-text step builds it, and `layoutDecisions` stays frozen as its producer makes it. `output-cache.test.ts` now compares, per path, which receipt records are frozen with the cache off, on a miss and on a hit, for three sources on all three pipelines (wide glyph for `issues`, `graphLayout` for `layoutDecisions`, strict security), writes into each served receipt and checks a later hit still equals the cold receipt. It failed before the fix on the miss (`issues` frozen) and passes after, in both test modes. Corpus digest `5c26de4c5e29c74a` with the switch off and on.

## Round 11, 23 December 2026, 20:55–22:10 UTC

Target: the two merged integration batches on `basalt-backend`, `3704dc8a0`
against `bc3ef353e` (100 files under `src/`, `eval/` and `scripts/`, +2,984 /
−1,606). The batches were merged after local CI and before this round; the
agent cap delayed it, and the reviewers ran one after the other.

**Correctness reviewer: two findings, no regression in rendered output.**
- **Against the base, 0 differences:** 1,358 real-diagram renders over 11
  option sets, 825 with the graph kit on, 2,397 generated cases, and about
  1,100 terminal-text comparisons.
- **Oversized constructed inputs:** some certificates move from `unverified`
  to `passed` because a check now completes within its budget (decision 15).

**Performance and simplicity reviewer: four findings.** Five are logged
below. The sixth was confirmed only in part and is not logged: six route
modules each build their own index-row-to-roster map, but they do not
implement one rule (different scopes, ordering and fallbacks), and no gain
was measured.

Cross-examination confirmed the performance reviewer's findings. The
integrator reproduced both of the correctness reviewer's findings with its
scripts, in place of a cross-examination.

### R11-1 (important): the marker cache retains whole recorded drawings

- **Where:** `src/basalt/svg/connector-writer.ts:24-32` (`builtMarkers`),
  `:67-85`, `:112-115` (the `marker()` closure put in `sourceTags`), `:158`
  (`deepFreeze`).
- **Claim:** 601d9e9b0 added a module-level cache of up to 256 built markers
  per palette function. Each entry keeps `source.tags[].marker`, a closure
  created inside `writeGraphConnectors`, which keeps that render's recorded
  drawing alive. `idPrefix` is part of the key, so each new prefix adds
  entries and pins another drawing. The cache breaks decision 21 (one
  output cache, plain data only) and `deepFreeze` breaks §4.5 (no
  `Object.freeze` in the pipeline).
- **Evidence (run by both reviewers):** `pele-100` on Basalt with a new
  `idPrefix` per render, heap after GC: 35 → 94 MB over 80 renders, against
  33 → 44 MB on the current path. With the closure built by a module-level
  helper, and the cache kept, 35 → 45 MB and the corpus digest is
  unchanged. Without `idPrefix` the difference is under 1 MB. The growth
  is bounded by the clear at 256 entries. Output is identical.
- **Origin:** introduced by 601d9e9b0 (batch 2). Basalt path only, so not
  the default output today.
- **Suggested change:** delete the cache, or keep only plain data in it
  (the SVG strings and numeric facts) and build the `tags` readers per
  request. Delete `deepFreeze` either way.
- **How to confirm:** 80 renders of one large diagram on Basalt with
  distinct `idPrefix` values stay within a few MB of the current path
  after GC; a `WeakRef` to the recorded drawing clears after the render
  and a GC; corpus digest unchanged.

Response: Fixed (option b) by "Keep only plain data in the marker cache" on
`basalt/r11`. A cached marker holds strings and numbers; each request builds
its own `tags` readers, and `deepFreeze` is gone from `src/basalt`. The
cache stays because it pays: on the ten small diagrams, deleting it costs
1.028 [1.022, 1.035] in per-thread CPU (A/A 1.009 [1.001, 1.017]), and
1.040 [1.030, 1.051] in a repeat (A/A 0.994 [0.983, 1.005]); the fixed cache
measures 0.996 [0.986, 1.006] of the old one. Heap after GC over 80
`pele-100` renders with a new `idPrefix` each: 35.2 → 92.2 MB before,
34.0 → 44.7 MB after, 32.9 → 42.6 MB on the current path. A writer test
renders eight times with distinct prefixes and requires the first seven
recorded drawings to be collected; before the fix all seven stay alive. With
Basalt the default (`basalt/flip2`), the fix also makes the large-parents
case of `render-options-authority.test.ts` pass.

### R11-2 (important): G1b classed changed label text and colours as numeric

- **Where:** `eval/basalt/g1b.ts`: `NUMBER`, `skeleton`, `numericDistance`,
  and the early `numeric` return in `classifyOne`.
- **Claim:** every number-like run in the document was compared by value,
  including label text and hex colours, and `numeric` was returned before
  the check of what the drawing says. A label respelled from `1.10` to
  `1.1`, or a fill changed from `#0e1117` to `#0e9999`, had distance 0 and
  passed the gate with no approval.
- **Evidence (run):** both edits on real SVGs gave `class: numeric`,
  failing 0. 63 of the 656 real diagrams draw text holding a number whose
  spelling differs from its value's. No wrong classification was seen in
  an actual G1b run.
- **Origin:** introduced with the tool (batch 1).
- **Suggested change:** return `numeric` only when the drawing's meaning is
  equal; leave hex colours out of number matching.
- **How to confirm:** both cases stop being `numeric`; a coordinate moved
  by 1e-7 still is.

Response: Fixed in 268bbbe35. A difference is `numeric` only when
identities, relations, labels and text are equal, and hex colours stay
text. The classifier's test table has both cases; each was classed
`numeric` before the change (red shown) and is `worse` and `geometric`
after it.

### R11-3 (minor): the spatial index maintains point and ellipse rows that nothing queries

- **Where:** `src/basalt/core/index.ts:36-39` (`pointPaths`, `touched`,
  `affected`), `:80-106` (`updatePath`), the `ellipse` and `point` branches
  of `update` and `synchronize`.
- **Claim:** every production query is scoped to boxes or paths with
  `'touching'`. The index still stores a row for every point and ellipse
  and allocates a `Set` per route point. 6815da27e turned these rows into
  columns when they could have been deleted.
- **Evidence (run):** over the 656 real diagrams, 35,051 point rows placed
  and 17,222 sets allocated against 0 point or ellipse queries and 0
  points shared by two paths. Deleting the code (29 lines) leaves the
  corpus digest unchanged; 0.981 [0.970, 0.990] in thread CPU on the 40
  costliest Flowchart and State diagrams (the timing was not re-run in
  cross-examination). `createSpatialIndex` has one production caller.
- **Origin:** predates the range; 6815da27e rewrote and kept it.
- **Suggested change:** index boxes and paths only; delete the point and
  ellipse code and the unused `'interior'` mode, and the `basalt-slab`
  cases that query points.
- **How to confirm:** corpus digest unchanged; no point or ellipse rows in
  the index; paired CPU on the largest diagrams below 1.00.

Response: Fixed in 46d392afe ("the index holds boxes and paths only", lane
`slow-6337`, batch 3). The lane confirmed the counts over the 656 real
diagrams (35,051 point rows, 17,222 sets, no point, ellipse or interior
query, no shared point) and that only Flowchart and State renders build an
index. Output is unchanged; the 217 Flowchart and State diagrams measured
0.988 [0.981, 0.995] against a control of 0.999.

### R11-4 (minor): a caller can change the certificate issues later callers receive

- **Where:** `src/scene/positioned.ts:143` (`withUnmeasuredText`), and the
  final return of `certifyWrittenGraphPaint` in
  `src/basalt/svg/paint-read.ts`.
- **Claim:** the certificate is cached and shared between renders of one
  request. The rest of it is frozen but `issues` is not, so one caller's
  write (`issues.length = 0`) appears in the next caller's receipt. The SVG
  is not affected. This is the R7-1 class on a field that fix did not
  cover.
- **Evidence (run):** `flowchart LR\n  A[Deploy 🚀] --> B[Done]`, rendered
  three times with the second caller clearing `issues`: the third receipt
  has 0 issues and still says `unverified`. It reproduces on the public,
  staged and graph-kit paths, and at `bc3ef353e`. 22 of the 656 real
  diagrams return such a list. The G4 test misses it because none of its
  sampled sources has unmeasured text.
- **Origin:** already present at `bc3ef353e`.
- **Suggested change:** hand each caller its own issues, and add one
  emoji-label flowchart to the G4 test's sources.
- **How to confirm:** with that source, the G4 test's caller-writes order
  fails before the fix and passes after.

Response: Fixed on the `output-cache` lane by its R10-4 change (47386dec9,
each caller gets its own copy of cached receipt evidence): the reviewer's
script run on `4620cbb36` gives each caller its own list, with 1 issue
after the write. The lane adds the emoji-label source to the G4 test
before it merges.

### R11-5 (minor): the reused final read carries a staleness check for a state that does not occur

- **Where:** `src/basalt/graph/candidate-read.ts:102-117` (e70a83653), and
  the same pattern in `deferredSideUse`,
  `src/basalt/graph/route/contract-lanes.ts:209-223`.
- **Claim:** the reused final read keeps a second map on the same key as
  `retained` and on every access compares the final inputs' identity and
  three roster lengths. `state.final` changes only inside `produce()`,
  before the handle is returned, and each retry or candidate builds a new
  storage. §4.5 removes internal re-checks that Basalt's own data has not
  changed.
- **Evidence (run by both reviewers):** with the stale branch replaced by
  a throw, 0 hits over the real graph-kit diagrams and 300 generated
  ones, and the candidate, certification and seeded-defect tests pass.
- **Origin:** e70a83653 (batch 2) for `candidate-read.ts`; 0464c8b22 for
  `deferredSideUse`.
- **Suggested change:** store the read once in `retained`, created on the
  first `facts(handle)`; delete the `reads` map and its comparisons. In
  `deferredSideUse`, keep the lazy measurement and drop the revision and
  row check.
- **How to confirm:** one map in `createRouteCandidateRead`; corpus digest
  unchanged; the seeded-defect tests still fail on their defects.

Response: Fixed. In `candidate-read.ts`, by "Keep one record per production
in the candidate read" on `basalt/r11`: one map holds each production's
retained record and final read, made on the first `facts(handle)`, with no
identity or length comparison. With the stale branch replaced by a throw
there were 0 hits over the 656 real diagrams under three option sets, and
the candidate and seeded-defect tests passed. In `contract-lanes.ts`, by
"Drop the staleness check from the audit's deferred side use" on
`basalt/small-fixes`: `deferredSideUse` still measures on first read and no
longer compares the revision and edge rows. With that check replaced by a
counted throw there were 0 hits in 305 measurements over the 370 real
graph-kit diagrams, default and `look:tufte`, and 0 in 1,479 over the
`basalt-*`, candidate, certification and route-contract tests in default and
Basalt modes. Basalt's SVG and receipts are unchanged on those 740 renders.

## Round 12, 23 December 2026, 22:45–23:07 UTC

Target: integration batch 3, `basalt/batch3` at `86444df3b` against
`basalt-backend` at `ff200e300`: the output cache with its round 10 fixes,
routing shapes as live views with the leaner spatial index, and the marker
cache holding plain data. This was the first round with each reviewer on its
own machine, at the same time (decision 36).

**Correctness reviewer: one finding, a documentation one. No runtime
correctness or safety failure.**
- **All 656 real diagrams** on the current pipeline, staged Basalt and the
  graph kit under 7 option sets, plus layout JSON, verify and ASCII: 25,584
  comparisons with the base, 0 differences and 0 errors.
- **Cold to warm:** 0 differences at the head; the base had 1,167.
- **Cache key:** 7,860 cached renders with random options and pipelines
  against uncached ones, 0 mismatches.
- **Live shape views:** every reused view compared with a rebuilt one,
  23.8 million checks over about 1,000 renders, 0 stale.
- **Earlier answers** R10-1 to R10-4, R11-1, R11-4 and R11-5 hold.

**Performance and simplicity reviewer: three findings.**
- **Memory:** the marker-cache retention is gone. With a fresh `idPrefix`
  per render the default path holds about 9 MB in the output cache once its
  256 entries are full, and at shipped defaults batch 3 holds no more than
  `basalt-backend` (52.7 against 55.7 MB after 400 renders, measured on the
  timing machine).

Cross-examination confirmed all four findings.

### R12-1 (important): a routing shape's validity is checked by two rules

- **Where:** `src/basalt/graph/route/data.ts:28-38` (`liveBoxViews`);
  `src/shape-outline.ts:346-363` (`shapeRoutingProfile`, with
  `ROUTING_PROFILE_CACHE` and `sameRevision`);
  `src/basalt/graph/candidate-read.ts:31` (the shape `finalRead` builds).
- **Claim:** a live view is the same object until its box changes, and
  readers never write it. `shapeRoutingProfile`, the main reader, does not
  use that: on each read it walks every field of the view again. `finalRead`
  builds its own shape per read although its inputs carry `nodeShape`, so
  those objects always miss the per-object profile cache. The view cache's
  third check, `built[at] === row`, never fails.
- **Evidence (run by both reviewers):** per render over the 217 real
  Flowchart and State diagrams: 59.5 box revisions, 10.3 view builds, 863
  profile reads, 820 `sameRevision` walks, 213 shapes built by `finalRead`.
  With one rule the walks fall from 820 to 10. Thread CPU: 0.983 [0.979,
  0.988] against a control of 0.997 [0.993, 1.001]. Output unchanged. In
  cross-examination, 4.3 million held reads would have failed
  `sameRevision` 0 times, and 937,000 `finalRead` shapes equalled
  `nodeShape` field for field (the only extra field is `id`).
- **Origin:** 67cb5d87b (this batch) added the views without retiring the
  older check behind them. `finalRead`'s own shape predates the batch.
- **Suggested change:** `finalRead` uses `input.nodeShape`; a view holds
  its profile and `shapeRoutingProfile` returns it; drop `built`. Keep
  `sameRevision` for callers that are not views (the current pipeline's
  mutable nodes, `swimlane/lanes.ts`).
- **How to confirm:** digest unchanged; `sameRevision` calls per render
  fall by about 80 times; paired CPU below 1.00.

Response: Fixed on `basalt/route-savings` by "Give a routing shape one
validity rule". `finalRead` uses `nodeShape`; a live view is declared a fixed
shape when it is built, so `shapeRoutingProfile` returns the profile it holds;
`built` is gone. Other callers keep `sameRevision`. Per render over the 217
real Flowchart and State diagrams, on one render of each: `sameRevision`
walks 660.6 to 3.2, shapes built by `finalRead` 213.1 to 0. Over the 656 real
diagrams and 1,311 generated graphs, 5.1 million held profiles were compared
with rebuilt ones and 643,000 `finalRead` shapes with `nodeShape`: 0 differ.
Thread CPU over the 147 diagrams with edges: 0.973 [0.968, 0.978] against
controls of 1.003 [0.999, 1.008] and 0.999 [0.996, 1.003]. SVG and receipts
are unchanged on both pipelines.

### R12-2 (minor): the writer stamps slab identity and revision that only tests read

- **Where:** `src/basalt/svg/graph-document.ts:35, 196-200, 360-362` and
  `source`/`observed` on tape events; `connector-writer.ts:168, 230, 248,
  268` (`publicIdentity`, `declaredOwner`, `sourceKind`, `numericWidth`,
  `coordinateSpace`, the `limitations` prose); `leaves.ts:193`;
  `viewport.ts:28`; `graph-connectors.ts:1202`;
  `graph/resolved-candidate.ts:40, 128-130`; `core/paint-evidence.ts`
  (`EvidenceTable`, `PrimitiveEvidence`, `CertificationEvidence`); and
  `clearGraphicalOutputCache` in `src/output-cache.ts`, which has no
  caller.
- **Claim:** this is identity and generation custody that decision 8
  removes, left as data after its checks went. It makes `slab.revision`
  look like an invalidation rule.
- **Evidence (run by both reviewers):** with those fields replaced by
  throwing or counting getters, all 656 real diagrams give the same
  digests on staged Basalt and the graph kit, across SVG, receipts, layout
  JSON, verify, ASCII, resolved Scene, a PNG sample and the source-level
  lazy entry. The only touches are two object spreads. **One exclusion:**
  `declaredOwner` on written surfaces (`graph-document.ts:355`) is read in
  production at `paint-path.ts:64`; only the connector field of that name
  is unread.
- **Origin:** predates the batch, except `clearGraphicalOutputCache`.
- **Suggested change:** delete the stamps, the unread connector and marker
  fields, the unused evidence types (and the glossary's "Evidence table"
  row), and the assertions that only read them.
- **How to confirm:** typecheck; digest unchanged; no `revision` outside
  the slab, the geometry store and the marker refresh.

Response: Fixed on `basalt/small-fixes` by "Delete the writer stamps and
evidence types only tests read", except in
`graph/resolved-candidate.ts`, which another lane is editing. Deleted:
`source` and `limitations` on the written document, connectors and leaves;
the emission's `identity`, `source`, `leafGeometry` and `connectorGeometry`;
`source` and `observed` on tape events; `source` on the viewport policy;
the connector observation's `declaredOwner`, `publicIdentity`, `sourceKind`,
`targetOwner`, `targetKind` and `numericWidth`; the marker's
`coordinateSpace`; `targetOwner` and `targetKind` on the recorded note
leader, which only fed those; the unused evidence types with their glossary
row; and `clearGraphicalOutputCache`. The `declaredOwner` of surfaces, leaves
and wrappers stays. With the deleted observation fields replaced by counted
throwing getters there were 0 reads and 0 output differences over the 370
real graph-kit diagrams with the kit on, across SVG (three option sets, and
`look:tufte` in the Basalt layout scope), layout JSON, verify, resolved
Scene, ASCII, the source-level lazy entry and 40 PNGs. After the deletion the
same 3,370 outputs are unchanged, and the corpus digest is
`5c26de4c5e29c74a`. The `graph/resolved-candidate.ts` part is
done by "Drop the slab stamp from selected layout evidence" on
`basalt/r9-4b`. **Remaining:** the `source` that `writeFinalRouteDrawing`
(`graph-connectors.ts`) returns, which `families/swimlane/svg.ts` copies into
its layout evidence and `basalt-swimlane-cold.test.ts` asserts.

### R12-3 (minor): candidate comparison caches single lookups

- **Where:** `src/basalt/graph/resolved-candidate.ts:90-96` (`reads` in
  `selectUntitled`) and `:170-188` (`reads` and `paths` in
  `viewportCandidateBindings`).
- **Claim:** since the R11-5 fix, `facts(handle)` is one Map lookup, and
  `pathPoints` is an array read, so the per-call caches in front of them
  cache nothing worth caching. The comment "Share scalar reads" no longer
  describes anything.
- **Evidence (run by both reviewers):** with both deleted (30 lines become
  12), digests are unchanged, including with `graphLayout` quality and a
  viewport, and the candidate tests pass.
- **Origin:** the caches predate the batch; this batch's R11-5 fix made
  the first redundant.
- **Suggested change:** call `facts(handle)` directly in both readers.
- **How to confirm:** digest unchanged; the candidate, final-field and
  viewport tests pass.

Response: Fixed by "Read candidate comparisons straight from their records".
Both readers call `facts(handle)` directly, and the viewport reader shares
its `width` and `height` with the comparison. Corpus digest
`5c26de4c5e29c74a`; SVG and receipt digests over the 656 real diagrams are
unchanged with a balanced quality search and with an 800×600 viewport.

### R12-4 (minor): the glossary defines the two cache terms by removed behaviour

- **Where:** `docs/contributing/glossary.md:18` (Output cache) and `:19`
  (Request-local cache).
- **Claim:** the rows describe the first version of the lane. At the head
  the request-local maps are emptied when the outermost request returns,
  layout JSON, verify and terminal output open a request too, nothing is
  stored outside a request, and the output cache hands each caller its
  own copy of the evidence. `CLAUDE.md` makes the glossary binding and
  requires its row to change with the behaviour.
- **Evidence:** `src/shared/request-local.ts:18-23`,
  `src/output-cache.ts:87-98`, and the request scopes at
  `agent/core.ts:470`, `agent/verify.ts:181` and `ascii/index.ts:202`. A
  set outside a request followed by a get gives `undefined`.
- **Origin:** introduced by this batch.
- **Suggested change:** correct both rows; fix the stale "position cache"
  wording in `src/layout/positioned-metadata.ts:6` and two test headers.
- **How to confirm:** read the rows against the code.

Response: Fixed by "Describe the request-local and output caches as the code
has them" on `basalt/small-fixes`. Both rows now follow
`shared/request-local.ts`, `output-cache.ts` and every
`withRequestLocalCaches` call site. The stale "position cache" wording is
gone from `positioned-metadata.ts`, `property-output-cache-soundness.test.ts`
and `basalt-scene-adapter.test.ts`.

## Round 13, 23–24 December 2026, 23:33–00:02 UTC

Target: the Flowchart and State cutover, `basalt/cutover-a1` at `1f849b2f2`
against `basalt/batch3` at `0abf2f5b7`. It had never been reviewed. It makes
the graph-kit switch three-valued (`'current'`, `'flowchart-state'`, the new
default, and `'kit'`) and loads Basalt statically in the Node entries.

**Correctness reviewer: three findings.** Between `'current'` and the new
default over the 217 real diagrams, 6,422 comparisons (19 SVG option sets,
layout JSON, verify, resolved Scene, ASCII, a PNG sample) differ only as in
R13-1. The lazy source entry equals the synchronous one on all 656
diagrams. The cache-key resolution in the merge is correct: 3,740 warm
renders equal their cold ones across 5 selections and 3 orders.

**Performance and simplicity reviewer: four findings.** Speed on the new
default: 0.941 [0.931, 0.951] with the gate tool on its own machine (it
withdrew an earlier 0.980 from an unbalanced design). Cold start on a
minified build under Node: about 20–30 ms slower on the first Flowchart
SVG. Memory: no leak.

Cross-examination confirmed all seven, with one holder refuted in the
dead-code list. Five are logged. The two minor ones are fixed in the same
lane and not logged: the family-ownership assertions moved to a test mode
that `owned-enrollment.test.ts` does not run, and `TODO.md` TRANS-18 does
not list what the cutover leaves dead (the adapter does not need
`positioned-views/graph.ts`, contrary to the first list).

### R13-1 (important): `embedFontImport: true` loses the certificate on the new default

- **Where:** `src/basalt/svg/graph-document.ts:366` marks the paint read
  incomplete when the document has a font import or a shadow;
  `certifyWrittenGraphPaint` then adds a `written-graph` issue.
- **Claim:** `renderMermaidSVGWithReceipt('flowchart LR\nA --> B',
  { embedFontImport: true })` is `passed` with no issue on `'current'` and
  `unverified` with one on the default. Both options are documented
  public options, and neither decision 15 nor decision 28 covers the
  difference.
- **Evidence (run by both reviewers):** over the 217 real diagrams the
  status changes on 207 and issues and limitations on all 217. With
  `shadow: true` the status is unverified on both, and all 217 gain an
  issue and a limitation. SVG bytes are equal. With the two terms dropped,
  status, issues and limitations match `'current'` on all 217 for font
  import, shadow and both; real binding gaps still arrive through
  `read.gaps`.
- **Origin:** introduced by the cutover reaching the default.
  `basalt-lane-paint.test.ts` pins `complete: false` for both options.
- **Suggested change:** drop the two styling terms; shadow is already
  handled by `outputSupported`.
- **How to confirm:** the receipt equals the current pipeline's under each
  option, work counts aside, in the three modes.

Response: Fixed on `basalt/cutover-a2` by "Give font-import and shadow
drawings the current pipeline's receipt" (37209b920). The paint read no longer depends on the styling options;
a shadow stays unverified through `outputSupported`. Over the 217 real
diagrams the receipts equal the current pipeline's under font import, shadow,
both, both with another font, and shadow with merged edges, work counts aside,
on both Basalt selections. `basalt-lane-paint.test.ts` compares the receipts
and fails without the change.

### R13-2 (important): two default routes still run the old Flowchart and State layout

- **Where:** `src/positioning.ts:131` (`projectionOptions.debug ?
  undefined : …`); `src/browser-lazy/native-graphical.ts:7` with
  `src/basalt/scene/layout.ts:69`.
- **Claim:** layout output with `debug: true` (and the CLI's layout
  output with certificates), and strict and sketch renders through the
  lazy browser entry, take the old layout hooks. `CHANGELOG.md` says
  Basalt serves "in every entry".
- **Evidence (run by both reviewers, 217 diagrams):** synchronous SVG
  enters the writer 217 times; synchronous strict, hand-drawn, verify and
  layout enter the adapter 217 times each and the old layout 0; layout
  with debug enters the old layout 217 times; lazy strict and lazy
  hand-drawn enter the old layout 217 times each. Outputs are equal.
- **Origin:** an incomplete cutover.
- **Suggested change:** project the adapter's result for debug; let the
  lazy entry load the module that installs Basalt and returns
  `renderStagedGraph`, which declines what it cannot write.
- **How to confirm:** with both old hooks throwing, every default entry
  still works.

Response: Fixed on `basalt/cutover-a2` in 1af383440. Debug layout JSON projects
the adapter's result, and the lazy browser entry loads the module that
installs Basalt for strict and sketch renders. The old hooks run 0 times on
the default over the 217 diagrams, down from 217 per route. Cost: a lazy
strict or sketch render of Flowchart or State fetches four or five more
requests and about 75 KB more gzip. `flowchart-state-default-routes.test.ts`
makes the old hooks throw.

### R13-3 (important): the quality tracker judges a pipeline no default render uses

- **Where:** `eval/heuristic-tracker/run.ts:186`,
  `eval/visual-rubric/run.ts:31`, `eval/degenerate-etn/enumerate.ts:110`,
  `eval/benchmark/micro-bench-cases.ts:711`, and 77 test files, all
  calling `layoutGraphSync`.
- **Claim:** `layoutGraphSync` is the old engine. After the cutover,
  `bun run track` and `heuristic-tracker.test.ts` cannot see a Flowchart
  quality change.
- **Evidence (run by both reviewers):** with `alignRouteLayers` and
  `centerRoutePeers` removed from Basalt's route pipeline, public SVG
  changes on 36 of the 217 real diagrams, the tracker prints identical
  output and its test passes. G1a also passes (it checks invariants).
  Seven test files do fail, most by comparing with the old engine;
  `layout-equivalence.test.ts` is the one that survives the later
  deletion of comparison tests.
- **Origin:** the default changing; the calls are older.
- **Suggested change:** the tracker and the visual rubric take the layout
  from the public path; the remaining callers are listed in TRANS-18.
- **How to confirm:** scores unchanged on the head; the mutation changes
  the tracker's output.

Response: Fixed on `basalt/cutover-a2` in 9a0566a8b. The tracker and the visual
rubric take the layout from the public path; the scores of 112 tracked
examples and 122 rubric fixtures are unchanged. Removing any of 11 pairs of
route stages now changes the scores; before, none did. For the pair named here
the tracker's output changes but its test still passes. TRANS-18 lists the remaining callers and names
`layout-equivalence.test.ts` as the catcher that survives.

### R13-4 (important, 0 real diagrams): large fans draw on the default while every other surface refuses them

- **Where:** `consumePointBudget` in `src/scene/scene-validation-core.ts`,
  reached from the direct writer or Scene admission. Basalt's writer
  applies only `assertMermaidGraphWork` and the SVG byte budgets.
- **Claim:** `flowchart TD` with n sources and n targets draws on both
  selections at n = 57. From n = 58, `'current'` refuses with
  `DIAGRAM_WORK_LIMIT`, and so do layout JSON, resolved Scene, strict and
  hand-drawn on the default; `verify` returns `RENDER_FAILED`; the default
  SVG render draws it (2.03 MB at n = 60, unverified with
  `CHECK_BUDGET`), and `renderAndVerifyMermaid` returns that SVG with a
  failed verification where it used to throw. Basalt also lacks that
  table's node, text-byte and serialization limits.
- **Evidence:** run by the correctness reviewer; SVG, strict and
  hand-drawn re-run in cross-examination.
- **Origin:** the cutover. The flip's test asserted the SVG half only.
- **Suggested change:** one answer on every surface. The integrator's
  resolution keeps today's behaviour: Basalt's writer applies the same
  limits from the same table, before drawing.
- **How to confirm:** every surface gives the same refusal at n = 58 and
  n = 60 and the same success at n = 57, in the three modes.

Response: Fixed on `basalt/cutover-a2` by "Refuse an oversized Flowchart or
State SVG as the current pipeline does" (c6e096b1f). Basalt describes each recorded node to
the direct writer's validator, which charges all four limits after the SVG text
is assembled and before certification or output. The totals equal the current
pipeline's on the 217 real diagrams and 177 generated ones. Every surface
succeeds at n = 57 and refuses at 58 and 60 with one message, in the three
modes. The largest real diagrams need 616 of 50,000 points, 457 of 100,000
nodes, 2,818 of 2,000,000 text bytes and 88,985 of 16,000,000 serialized bytes.
Remaining, and the same on the current pipeline before the cutover: strict
layout safety, sketch, `verify` and `renderAndVerifyMermaid` do not apply the
text and serialized-byte limits that the default SVG, layout JSON and resolved
Scene do.

### R13-5 (important): the `/ascii` entry gained 90 KB gzip it never runs

- **Where:** the static import of `basalt/flowchart-state.ts` in
  `src/agent/families.ts`, reached from `src/ascii.ts:3`.
- **Claim:** terminal rendering computes no pixel layout for built-in
  families (`ascii/index.ts:310` returns first), so the import is dead
  weight there.
- **Evidence (run by both reviewers):** `check:browser-sync` reports ascii
  at 1,215,291 B before and 1,305,350 B after. ASCII with receipt, strict
  and viewport entered Basalt's writer, its adapter and the old layout 0
  times over 217 diagrams; 1,312 renders with and without the import give
  0 differences.
- **Origin:** the cutover.
- **Suggested change:** move the import into the entries that draw or
  position. `families.ts` also installs Basalt for index, agent,
  agent/core and the MCP server, so each must keep it.
- **How to confirm:** ascii returns to its earlier size; each other entry
  still selects Basalt for Flowchart and State.

Response: Fixed on `basalt/cutover-a2` in c508e4c24. The entries that draw or
position install Basalt; `families.ts` does not. `/ascii` went from 1,305,350 B
to 1,215,206 B gzip, and 1,312 terminal renders are identical. Index, agent,
agent/core and the MCP server still select Basalt for Flowchart and State.

## Round 14, 24 December 2026, 01:20–02:09 UTC

Target: the cutover after its fixes, `basalt/cutover-a2` at `00bf896c9`
against `basalt/cutover-a1` at `1f849b2f2`. A focused re-review: does each
fix close its failure class, and is what it added the right shape.

**Correctness reviewer: two findings.** The fixes for R13-1, R13-2, R13-3
and R13-5 hold. Work-limit totals equal the current pipeline's in 3,454
comparisons (real, generated and edge sources under 11 option sets), and at
every boundary tried the default and the current pipeline accept or refuse
alike on every surface. Receipts under options not varied before (font
metrics, spacing, wrapping width, themes, theme variables, seeds,
CSS-variable colours) have 0 differences in every completed batch. With
the old layout hooks throwing, 8,510 calls across the index, agent and
lazy entries, the CLI, both MCP servers and the preview worker reach it 0
times.

**Performance and simplicity reviewer: two findings.** The work-limit
counts are exact; the `eventSvg` map is not retained; the import move
leaves one copy of Basalt per entry and none in ascii; 4.9 KB of svg bundle
growth is mostly chunk splitting.

Cross-examination confirmed all four. The correctness reviewer withdrew
its "no measurable cost" for R14-1 after repeating the measurement with a
toggle in one process, and the timing machine measured the same cost
independently.

### R14-1 (important): the work-limit pass costs about 3.5% of every default Flowchart and State render

- **Where:** `src/basalt/graph/drawn-limits.ts`, called at
  `src/basalt/graph/public-staging.ts:38` (c6e096b, the fix for R13-4).
- **Claim:** the pass describes every recorded node to the Scene validator
  on every render, for limits the largest real diagram uses 1.2% of. The
  cost is mostly fixed, so small diagrams pay most.
- **Evidence (three independent runs):** one checkout with the pass
  toggled, arms on/off/on/off, thread CPU, 109 real diagrams: off ÷ on
  0.967 [0.962, 0.972] and 0.965 [0.959, 0.970], control 0.999. The other
  reviewer's toggle: 0.968 and 0.972. The timing machine, with and without
  the call, interleaved: 1.032 [1.029, 1.036] and 1.037 [1.034, 1.039];
  the gate moved from 0.942–0.946 to 0.980 and 0.978. About 87 µs a
  render on small diagrams; allocation +1.8%.
- **Origin:** introduced by c6e096b.
- **Suggested change:** keep the validator as the only judge and call it
  only when a cheap bound cannot rule a refusal out. The bound must be a
  true upper bound for each limit. Cross-examination named four ways it can
  be unsound: string length is not bytes (a fan with CJK labels is refused
  at 2,000,000 text bytes while its SVG has 1,845,667 characters), and edge
  labels are charged twice; the finished SVG is not an upper bound on
  serialized bytes (header and definitions are charged before colours
  resolve, and compact output shrinks: 1,647 charged against 1,202 final);
  path command counts do not bound adaptively sampled curve points; and the
  5,000,000 cap applies to single nodes as well as groups.
- **How to confirm:** the toggle run reads within its control; a property
  test holds bound ≥ exact total for all limits over real diagrams, fans
  around each limit, compact output and non-ASCII text; each of the four
  cases above is an explicit example.

Response: Fixed on `basalt/cutover-a2` in 598dc20ca and 61a43624a. The
validator is still the only judge. It runs only when an upper bound passes a
limit, and the bounds are looked up from its own limits table, so a limit with
no bound always gets the exact count. The four unsound cases were run against
the bounds as first written and all held; each is now an explicit example in
`basalt-drawn-limits.test.ts`:

| Case | Bound | Exact |
| --- | --- | --- |
| Text bytes, 12 × 12 CJK fan | 2,487,612 | refused, over 2,000,000 |
| Serialized bytes, empty compact diagram | 8,604 | 1,647 |
| Points, 81 edges with authored `basis` curves | 1,439 | 1,115 |
| Bytes of one node, 600-line edge label | 36,286,290 | refused, over 5,000,000 |

The same test holds every bound against the exact total on the 217 real
diagrams under six option sets, on fans from 40 to 62 (57 and 58 are either
side of the limit) and on generated diagrams. No real diagram reaches the
validator. On 109 real diagrams the bounds take 3.1 µs each and the walk 94.
Bounds ÷ no charge reads 0.987 [0.952, 1.022] and 1.015 [0.982, 1.042],
control 0.987 and 0.993.

### R14-2 (important, 0 real diagrams): the per-group serialization cap is not charged on Basalt's path

- **Where:** `src/basalt/graph/drawn-limits.ts`
  (`assertDrawnGraphLimits`); the current direct writer's
  `validator.serialization(svg)` on each composed group,
  `src/scene/direct-drawing.ts:350` (`maxSerializationBytesPerNode`).
- **Claim:** Basalt charges a wrapper only as its opening tag plus
  `</g>`, so a composed group is never checked. A label is written twice
  (`data-label` and text), so a group passes 5,000,000 bytes while each
  single node stays under it. The default then draws what every other
  surface refuses, as in R13-4.
- **Evidence (run by both reviewers):** `flowchart LR` with a node label
  of 520 lines of 1,000 `&` joined by `<br/>`: `'current'` throws
  `SCENE_VALIDATION_FAILED` (oversized SVG serialization); the default
  draws 5,275,416 bytes, while its own strict and sketch refuse. At 450
  lines both draw 4,565,618. The same split occurs for a State description
  and a subgraph title at 600 lines, and for PNG.
- **Origin:** present at `1f849b2f2`; the R13-4 fix left it.
- **Suggested change:** when a wrapper closes, pass its composed bytes to
  the validator, as the direct writer does. When a bound fails, check
  group by group: passing the whole SVG would refuse drawings between 5
  and 8 MB whose groups are all small. The cap is in UTF-8 bytes and the
  current pipeline measures groups before compaction.
- **How to confirm:** the 520-line case gives the same refusal on every
  surface in the three modes; 450 lines still draws.

Response: Fixed on `basalt/cutover-a2` in 0115f56d4, and the class closed in
61a43624a. The walk charges a group after its children and then its composed
bytes, in the direct writer's order. Both pipelines draw a node label of
493,044 `&` and refuse 493,045 with one message; PNG draws at 480 lines and
refuses at 600 on both. `layout-worst-case.test.ts` loops over the validator's
limits table and compares seven surfaces of both pipelines on either side of
each limit. The one exception is the 100,000 nodes, which no source was found
to reach. A limit added to the table with no case fails it. The walk also
refuses over-long path data, which used to fail later as a TypeError.
Remaining: past 8,000,000 bytes of final SVG both pipelines throw an untyped
RangeError, worded differently.

### R14-3 (minor): the import move missed the hosted-PNG check

- **Where:** `scripts/verify-hosted-png-e2e.ts:4`, run by
  `website/e2e-mcp.sh:119`.
- **Claim:** it imports `agent/families.ts` for "the complete synchronous
  runtime" and then `png-graphical.ts`, so since c508e4c it draws with the
  old layout. Receipts are byte-identical today; with the old hooks made
  to throw it fails, so it breaks when the old layout is deleted.
- **Evidence (run by both reviewers):** the throw reproduces; importing
  `src/basalt/flowchart-state.ts` fixes it. An import-closure scan of
  `bin`, `website`, `eval`, `scripts`, `src/mcp` and `src/cli` finds no
  other program outside tests that draws pixels without Basalt.
- **Origin:** introduced by c508e4c.
- **Suggested change:** add the import.
- **How to confirm:** the script runs with the old hooks throwing.

Response: Fixed on `basalt/cutover-a2` in 366b2f254. The script imports
`src/basalt/flowchart-state.ts`. With the old layout made to throw, its
expected image still draws, and without the import it does not.
`website/e2e-mcp.sh` passes its 44 checks against a local server.

### R14-4 (minor): the quality tracker's committed baseline is stale

- **Where:** `eval/heuristic-tracker/baseline.json`; the portability note
  at the top of `src/__tests__/heuristic-tracker.test.ts`.
- **Claim:** the unmodified head already reports 17 regressions and 19
  improvements against the baseline, and 17 of 112 rows have none, so the
  tracker cannot flag a new Flowchart regression among them. 9a0566a
  presents the tracker as the gate on the shipped layout.
- **Evidence (run by both reviewers):** with two route stages removed the
  tracker still reports 17 regressions; against the head's own scores the
  same mutation shows 6. `layout-equivalence.test.ts` reads the public
  layout and fails on the mutation. 62 of 76 graph rows match the baseline
  on the four integer columns; whether those columns are identical across
  machines is not established.
- **Origin:** predates the cutover; the same counts appear at `9dd3e47`.
- **Suggested change:** refresh the baseline and extend the existing
  "family rows do not regress" assertion to the integer Flowchart columns
  if they are portable; otherwise keep `layout-equivalence` as the gate
  and say so in the note. Refreshing the baseline is an owner decision.
- **How to confirm:** the mutation fails the tracker test, or the note
  names the test that does.

Response: open. The tracker baseline (`eval/heuristic-tracker/baseline.json`, last changed 2 November) is not refreshed: HEAD still reports 19 improvements and 17 regressions against it. `TODO.md` records `layout-equivalence` as the test that catches a lost route stage (`55ede6114`); the tracker test's note does not say so yet. The tracker is not a Basalt gate; refreshing it waits for the owner.

## Round 15, 24 December 2026, 02:10–03:52 UTC

Target: the second layer of the stack, `basalt/stack-b4` at `4913d2714`
against `basalt/cutover-a2` at `00bf896c9`: the fourth batch (`r9-4b`,
`small-fixes`, `route-savings`, `matrix`), the fix for issue #651, and
decision 39's two commits.

**Correctness reviewer: one finding and one observation.** Nothing the layer
introduced is broken. With and without the four route savings, SVG and
receipts match in 60,984 comparisons (11,808 real, 7,776 charts, 41,400
generated) under the three switch settings. The symbol list reproduces from
its generator byte for byte; all 249 symbols shaped in 10 contexts at four
weights stay inside the 1.2em reserve (widest 1.182em); over 43 font routes,
text drawn in a face other than Inter stays uncertified. Of 29 behaviours
whose tests `r9-4b` deleted or moved, 12 are still caught, 11 were not
caught before the layer either, 5 were caught before and are not now (two
the lane's table admits, two that guard a field nothing reads, one made
redundant by an earlier check), and 1 has no site on the base.

**Performance and simplicity reviewer: two findings.** Each route saving
clears its control by toggle (0.977, 0.988, 0.989, 0.994; together 0.949
[0.940, 0.958]) and none is a forbidden cache or special case. The symbol
rule costs 816 bytes and about 4 ns a character. The #651 fix costs nothing
(1.000) and changes no real Flowchart or State diagram.

Cross-examination confirmed R15-3 and R15-4 on `'current'`, the default
and `origin/main`. R15-1 and R15-2 were fixed with fuller evidence than the
findings before cross-examination finished.

### R15-1 (minor): the writer records fields that nothing in `src` reads

- **Where:** `src/basalt/svg/graph-document.ts`, `leaves.ts`,
  `connector-writer.ts`.
- **Claim:** R12-2 removed the stamps it named; the same kind of data
  remained: `ownAttributes`, `sourcePrimitive`, `publicIdentity`,
  `declaredOwner` on leaves and wrappers, six fields on tape events, and
  two on the viewport.
- **Evidence:** counting getters over 1,968 real SVG renders: 0 reads.
  From the tape, `paint-read.ts` needs only `kind` and `ancestors`.
- **Origin:** predates the layer.
- **Suggested change:** reduce tape events to `kind` and `ancestors` and
  delete the rest with the assertions that only read them.
- **How to confirm:** the counting run over every surface, digest
  unchanged.

Response: Fixed on `basalt/r15-fixes` by "Delete the written-document fields
nothing in src reads (B15-1)" (b79cac3). With a counting getter on every field
of every written record, 48,106 calls over the 656 real diagrams on every
surface (SVG under each option set, the lazy entry, Scene, layout JSON and
debug, verify, ASCII, PNG, the preview worker, the CLI) wrote 8,278 documents
and read none of the 57 fields deleted; `src/basalt` lost 83 lines net. The
corpus digest is unchanged, and SVG with its whole receipt over 7,872 outputs
hashes the same before and after. **Remaining:** the recorder still builds what
those copies were made from (`sourceBox`, `sourceSolidFill`, `compound`,
`labelObligation`, `diagnosticIdentity`, `sourceChannels`).

### R15-2 (minor): `cold.mjs heap` passes leaks it should catch

- **Where:** `eval/basalt/probe/cold.mjs` (`limit = 10`, one source, only
  `idPrefix` varied).
- **Claim:** a limit of 10 MB over 60 renders allows about 170 KB a
  render, and a store keyed by source or label cannot grow when only the
  prefix varies.
- **Evidence:** planted in `public-staging.ts`: every output SVG kept
  (3.1 MB), every tape kept (1.8 MB), one written document per distinct
  source (0.7 MB): all pass.
- **Origin:** introduced by the layer (the `matrix` lane).
- **Suggested change:** vary the source per render and take the limit
  from measured clean-run spread.
- **How to confirm:** the three plants fail and repeated clean runs pass.

Response: Fixed on `basalt/r15-fixes` by "Make the heap check see a per-render
leak (B15-2)" (96b1bfc). The check renders the diagram 600 times with a fresh
`idPrefix` and one label changed, and compares the two pipelines' heap slope
from render 300, when the output cache's 256 entries are full; before that the
cache holds each SVG itself and a kept SVG reads 0. Basalt's slope above the
current pipeline's, in KB a render: 13 clean runs −1.0 to +1.5; every tape kept
11.3, every SVG 35.3, one written document per source 748.0, written components
and SVG 602.7. The limit is 5. `lane-check.sh` runs it when `src` changes
outside the tests; a run takes 51 to 57 s.

### R15-3 (low, 0 real diagrams): the fix for issue #651 leaves two generated crashes

- **Where:** `src/route-contracts.ts`
  (`ROUTE_CONTRACT_METRIC_BUDGETS.portRate`) with the self-loop router;
  the pass `alignPortLanes`.
- **Claim:** two generated Flowcharts still throw
  `LAYOUT_METRIC_BUDGET_EXCEEDED` on a pass's own budget, and `verify`
  returns `INTERNAL_ERROR`. In the first, a self-loop takes the diamond
  vertex another route was leaving from, so one port attachment is lost
  with nothing gained ("applyRouteContracts worsened portRate from 0.4166
  to 0.3333"). The second ("alignPortLanes worsened bends from 19 to 20")
  is not traced. BT is affected by the original class as well as LR and
  RL.
- **Evidence (run by both reviewers):** both throw on `'current'`, the
  default and `origin/main`. Of 10,000 generated decision charts 398
  threw before the fix and 2 after; of 1,296 wider charts 198 before and
  0 after; no chart that rendered before throws now.
- **Origin:** predates the fix.
- **Suggested change:** repair the self-loop router's choice of vertex;
  for the second, have the pass decline the proposal with the rollback
  it already has in place of throwing. Whether a budget should throw on
  a user's render at all is a separate question for the owner.
- **How to confirm:** both charts draw and verify; no chart that rendered
  before throws or scores worse.

Response: fixed in `80cd775c7` and `a8a438717` (decision 46): a pass that worsens its own metric keeps its earlier routes instead of throwing. Both charts draw and verify (the loop chart with one `applyRouteContracts:portRate` rollback); 110,000 generated charts went from 8 throws to 0, and the 656 real diagrams have 0 rollbacks. The self-loop retry was then removed (`7598c6c4a`, R19-1).

### R15-4 (important, count pending): a generic font family is certified as if Inter drew it

- **Where:** the rule that generic families resolve to Inter
  (`src/scene/bounds.ts` and the text-measurement path); decision 39's
  symbol rule now follows it.
- **Claim:** for `A["go → ★ now"]` with `style A font-family:serif` the
  written text carries `font-family="serif"` with no Inter, and the
  certificate is `passed`. Our rasterisers draw Inter there; a browser
  draws its own serif. Georgia and EB Garamond give `unverified`.
- **Evidence (run by both reviewers):** the written attribute and the
  certificate, on that source.
- **Origin:** the rule predates Basalt for Latin text; `a7ce821ba`
  extends it to symbols.
- **Suggested change:** either write Inter first for a generic family or
  certify a generic family as unverified. Both change what users see;
  the count of affected real diagrams is being taken first.
- **How to confirm:** a certified text's written `font-family` names the
  face that was measured.

Response: closed as by design with the scope stated (owner, 25 December): `docs/custom-fonts.md` now says that a certificate vouches for symbols only in the bundled faces it measured, exactly in PNG (where resvg draws every generic family in bundled Inter, the reason for `d3bf164d0`) and in SVG only where the viewer draws the named face. The default stack has the same browser exposure when Inter is not installed, so marking generic families alone `unverified` would be inconsistent; writing Inter first would override the author's font. No real diagram in the docs corpus styles symbols in a generic family. No code or output change.

### R15-5 (minor): the backend conformance check runs twice before each write

- **Where:** `src/basalt/graph/public-staging.ts:36`,
  `families/swimlane/svg.ts:57`, `families/agentflow/svg.ts:70`, then
  `graph-connectors.ts:1133`, `1161` and `1177`.
- **Claim:** each caller checks just before calling the writer, which
  checks again.
- **Evidence:** by reading (performance reviewer); the correctness
  reviewer found the writer's check redundant on the public path by
  mutation.
- **Origin:** predates the layer.
- **Suggested change:** keep one. The owner is deciding separately
  whether built-ins need this check at run time at all.
- **How to confirm:** one call per write, counted on a render.

Response: fixed in `049318228` (decision 46). Rendering no longer runs the built-in backends' conformance check (0 calls per write); the tests and the built-package test run it, and host backends are still checked at registration.

## Round 16, 24 December 2026, 04:34–07:01 UTC

Target: the third layer of the stack, `basalt/kit-cutover` at `87fb31cef`
against `basalt/stack-b4` at `9ebcdf2bb`: Use Case, Agentflow, Architecture,
C4 and Class on Basalt by default with their old layouts deleted; Block, ER
and Swimlane left on the current pipeline.

**Correctness reviewer: three findings, then two follow-up audits.** No
output difference in the five families or the three left out: head default
against base current, 0 differences over 3,924 real, 13,860 variant and
90,000 generated renders under 36 option sets and two host measurers, and
over 46,816 more comparisons of Scene, layout, verify, PNG and terminal
output. Every entry imported alone draws all ten families. The follow-up
audits found R16-1 and R16-2, and that two CI steps end in `| tee` without
`pipefail` and so cannot report failure.

**Performance and simplicity reviewer: four findings.** Non-test `src` is
+788 / −9,765 lines; four of the five families delete more than they add.
The sync bundles are under their ceilings (svg 962,926 B gzip). The five
families are level with the current pipeline within about 3% on this
reviewer's method; the timing machine's table is the finer reading.

Other findings not logged here: the unit job for all ten families ran no
test on this head (fixed in `f62dfdc49`); TRANS-13 was closed with
duplication left in `c4/paint.ts` (restored in `634853a87`); Class computes
a marker-ink verdict nothing reads (cost recorded under TRANS-11); Class
draws from a retained placement and ignores a layout edited in place.

### R16-1 (blocker): authored style values reach the SVG unchecked, and a Venn fill makes a browser fetch an external URL

- **Where:** `f6ccb7098` (trusted drawings skip the Scene validator's paint
  checks; `src/scene/scene-validation-core.ts`) and `6607b475c` (the final
  scan reduced to `<style>` blocks; `src/graphical-render.ts:250`); Venn
  admits no style value (`src/families/venn/renderer.ts:29, 46, 57`).
- **Claim:** for some authored style values the skipped paint check was
  the first and only check. `style A fill:"url(http://…)"` on a Venn set
  is written into the SVG, and Chromium requests the URL, by default and
  under `security: 'strict'`; `am render --security strict` exits 0.
- **Evidence:** request intercepted in Chromium, inline and as a document.
  Replaying 1,310 source-driven cases: `main` refuses 849, which
  `basalt-backend` writes verbatim (Venn paint, `stroke-dasharray` in Class,
  ER, Block and Requirement, widths in several families). A `300%` stroke
  width paints over neighbouring shapes. No script execution found in
  about 512,000 hostile cases. `main` refuses all of them.
- **Origin:** introduced by `f6ccb7098` and `6607b475c` on this branch.
- **Suggested change:** admit every authored style property every family
  writes, run the paint checks for trusted drawings, and restore the full
  final scan, including on Basalt's own finish.
- **How to confirm:** the Venn source is refused in default and strict
  through the library, the CLI and MCP; the 849 cases are refused exactly
  as on `main`; Chromium requests nothing.

Response: fixed in `0b113b57b`, `cb80e407a`, `52c8ae245` and `de6459408` (decisions 46, 47). Every family admits authored style values and refuses undrawable ones as main does; trusted drawings get the paint checks again; every finish, Basalt's included, walks the whole document. The Venn URL fill is refused with `INVALID_STYLE_COLOR` in default and strict, and the CLI exits 2. CI's hostile-value runs since (21,438 cases per pipeline at `0676869ea`) found nothing active or external in any SVG.

### R16-2 (important): unit tests never draw the way the package does

- **Where:** `src/__tests__/fc-seed.preload.ts` sets
  `AGENTIC_MERMAID_SCENE_ASSERTIONS=1`; `retainedDirectDrawing`
  (`src/scene/positioned.ts:68`) then bypasses direct drawing.
- **Claim:** the trusted drawing path of `f6ccb7098` is not exercised by an
  ordinary in-process test, so a regression test for R16-1 written the
  usual way passes with the hole open. The same switch makes the Agentflow
  and Swimlane SVG writers decline in most of their test files.
- **Evidence:** inside `bun test`, the Venn source and a Class
  `stroke-dasharray:zqx` are refused in all three test modes; the same tree
  without the preload draws both. Of nine related test files, three reach
  the trusted path.
- **Origin:** the preload predates this layer; it hid a defect introduced
  on this branch.
- **Suggested change:** run the security, authored-style and per-family
  render tests with assertions off as well.
- **How to confirm:** the R16-1 regression test fails on a head without the
  fix when run in the package's mode.

Response: partly fixed in `cb80e407a`. The R16-1 cases run in a child with Scene assertions off (72 of their 594 fail without the fix), and 16 test files now turn assertions off for some cases; CI machines run the R28 viewport and receipt checks with assertions off and on. The preload still turns assertions on for the rest of the suite and no CI job runs the per-family render tests with them off, so that part stays open.

### R16-3 (important): the two-arm gates compare Basalt with itself for families whose old layout is deleted

- **Where:** `.github/workflows/ci.yml` (about lines 390–411),
  `eval/basalt/kit-oracle.ts`, `eval/basalt/g1b.ts:216-229`.
- **Claim:** with the old layouts gone, both arms call the same layout for
  Class, C4, Architecture, Use Case, Agentflow, Swimlane and Block. G1b's
  "0 differ" and G1a's "certificate no worse than current" are true by
  construction there. `g1b --pipeline flowchart-state` silently captured
  `'current'`.
- **Evidence:** a C4 card moved 25 px off its routes and the canvas doubled:
  G1b current against Basalt reports "23 renders, 0 differ"; the same
  classifier against the real head reports 23 of 23 differ. Counters in
  each pipeline's layout show both arms on Basalt for the seven families.
- **Origin:** introduced by the deletions.
- **Suggested change:** name the pipelines, refuse unknown values, prove
  the two arms differ before comparing, and compare deleted families
  against the base checkout or stored captures.
- **How to confirm:** the C4 mutant fails the gate.

Response: fixed in `a30a44014`. Every gate names its pipelines, refuses an unknown one and checks that its two arms differ; a family with no current pipeline is judged against captures from another checkout. Against a base capture the C4 mutant fails G1b (14 of 14 renders differ, 7 worse).

### R16-4 (important): the Class header-lane code lost all test protection

- **Where:** deleted `src/__tests__/basalt-class-route.test.ts`; code in
  `src/basalt/families/class/header-lanes.ts:122, 183, 212, 340, 375` and
  `surfaces.ts:253` (`cf9520694`).
- **Claim:** the deletion table says the corpus digest and the Class tests
  hold the drawing, but no real diagram reaches these stages, as the
  deleted file itself said.
- **Evidence:** six one-line breaks each fail the deleted file on the base;
  on the head each passes 17 Class and route test files, and together they
  pass the 106 files that mention Class. On the two deleted sources each
  break changes the SVG, receipt, layout and verify, or turns the render
  into "No certified layout".
- **Origin:** introduced by `cf9520694`.
- **Suggested change:** restore the six cases with literal expected
  geometry, which head and base agree on today.
- **How to confirm:** each of the six breaks fails a test.

Response: fixed in `722decbf3`. `class-finishing-rules.test.ts` restores the header-lane cases with literal geometry; a one-line break in each of the 27 Class finishing rules fails a test.

### R16-5 (important): the Use Case lazy download carries 72 KB it never uses

- **Where:** `src/basalt/graph/family-graph.ts:5-6`.
- **Claim:** Use Case's layout imports two helpers from files that also
  hold the Flowchart and State SVG continuation, so it downloads the graph
  SVG writer, the Flowchart and State parsers and Swimlane storage while
  drawing with its own paint. The ceiling's slack hid it.
- **Evidence:** budgeted gzip 464,799 → 568,678 B (+22%). Moving the helpers
  to their own files gives 496,749 B with identical output on 656 real
  diagrams.
- **Origin:** introduced by this layer as a default download.
- **Suggested change:** move the helpers to their own files, and have the
  lazy report fail if a family loads the parser or graph writer it does not
  use.
- **How to confirm:** `src/parser.ts` and `svg/graph-connectors.ts` are
  absent from Use Case's static import graph.

Response: fixed in `6945cbbe7`. The helpers live in their own files and Use Case's lazy download fell from 570,542 to 497,885 B gzip; its static imports hold neither `src/parser.ts` nor Basalt's graph writer, and the lazy report fails a family that downloads the writer without using it.

## Round 17, 24 December 2026, 13:35–14:10 UTC

Target: the first layer's final head, `basalt/cutover-a2` at `de6459408`
against the last reviewed head `00bf896c9`: authored style values checked
for every family, paint checks for our own drawings, the whole-document
final scan, refusal of undrawable authored values as on `main`, and work
limits for large Basalt drawings.

**Correctness reviewer: one finding.** No defect in the runtime changes.
SVG, receipts and security diagnostics identical between base and head on
5,248 renders (656 real diagrams, four option sets, both pipelines);
hostile text in 14 slots of 9 families gives identical outcomes; the
stroke-width fallback agrees across the three pipeline settings on 4,840
style combinations; every work-limit bound over-estimates the exact charge,
term by term and over a 220-diagram fuzz.

**Design and speed reviewer: three findings.** The hot path is routing, the
placement engine and text; the change adds the approved scan and a bounds
check of a few microseconds. Non-test `src` is +317 / −149, mostly the work
limits round 14 asked for. Memory looks fine. Each reviewer confirmed the
other's findings.

### R17-1 (minor): the test that replaced "every surface gives one answer" no longer holds the surfaces to that answer

- **Where:** `src/__tests__/scene-work-limits.test.ts:76-79` at
  `de6459408`, replacing `layout-worst-case.test.ts:97-122` at `00bf896c9`
  (deleted in `a9a91e545`).
- **Claim:** the old test required all eight public surfaces (SVG, strict
  security, strict safety, hand-drawn, layout JSON, resolved Scene, verify,
  render-and-verify) to accept a fan of 57 and give the exact
  `DIAGRAM_WORK_LIMIT ... 50000 scene points` refusal at 58 and 60. The new
  test checks that each surface on Basalt equals the current pipeline, that
  `under` draws as SVG and lays out, and that `over.svg` is refused. Past a
  limit only SVG is held to an expected answer, and under it six surfaces
  are no longer required to accept; a surface that stopped refusing on both
  pipelines would pass. No other test covers it.
- **Evidence:** read from the assertions; both reviewers searched the test
  directory. Today the surfaces agree (n=58: the same message on all eight).
- **Origin:** introduced by `a9a91e545`.
- **Suggested change:** a per-limit expected set of surfaces that must
  refuse, each with the code `over.svg` gives (surfaces that never build the
  final SVG may rightly accept a source only over a byte limit); every
  surface must accept `under`.
- **How to confirm:** make `verifyMermaid` drop the `DIAGRAM_WORK_LIMIT`
  warning on both pipelines: the current test passes, the amended one fails.

Response: fixed in `9476e7119`. Each limit now names the code the default
SVG gives past it and the surfaces that answer otherwise, and every surface
must accept the smaller source. Nine surfaces are held past a limit on both
pipelines and eight under it on the default one; PNG is left out there, since
such drawings stop at its raster budget. Exceptions exist at three limits:
strict safety, hand-drawn, verify and render-and-verify are not charged the
text or serialized bytes of the default SVG's own drawing (they accept, or
meet the final SVG limit), and the hand-drawn SVG passes the final SVG limit
earlier. With verify's scene-point refusal dropped on both pipelines the old
test passes and this one fails. `f0ba6aea5` runs the limits in turn, because
eight child processes at once starved `layout-worst-case.test.ts`. In
three full default suites on 4 vCPUs its "chain 150" test then took 7.2, 6.6
and 6.5 s of its 15 s limit, and this file 230, 241 and 237 s.

### R17-2 (minor): an authored stroke width Basalt cannot write lays the diagram out twice

- **Where:** `src/shared/css-pixel-length.ts:13-18` (`UnwrittenStrokeWidth`,
  `writerStrokeWidth`), thrown from `src/basalt/paint/nodes.ts:132`,
  `connectors.ts:96`, `groups.ts:103`; caught in `src/graphical-render.ts:274-279`.
- **Claim:** the decline is an exception thrown from paint after placement,
  routing and candidate selection, so the positioned path lays the diagram
  out again. Basalt's other declines are decided before any work by its
  eligibility check; the authored widths are known once the source is
  parsed.
- **Evidence:** a stage observer on a 50-edge flowchart with
  `style n0 stroke-width:var(--w)` shows `layout:117 drawing:2 layout:98`;
  with `3px`, one layout. Timed 410 ms against 232 ms median (1.76×). SVG
  and receipt equal the current pipeline's. No real diagram has such a
  width.
- **Origin:** introduced by `de6459408`.
- **Suggested change:** decide the decline before layout, over every site
  that reads `stroke-width` (node, edge, `linkStyle`, group), with the
  existing `cssPixelLength(...) >= 0` rule; delete the exception and the
  try/catch.
- **How to confirm:** Basalt's route layout runs 0 times for the `var(--w)`
  source, counted; the SVG still equals the current pipeline's in the
  authored-style table test; `UnwrittenStrokeWidth` is gone from `src`.

Response: fixed in `1fdee3363`. `authoredWidthsWritable` reads every
`classDef`, `style` and `linkStyle` width once the source is prepared, and an
unwritable one sends the source to the positioned path before any layout; the
exception and the catch are gone. It also covers lanes, Swimlane and
Agentflow. The reported source now makes one route layout where it made two,
not zero: Basalt's writer makes none, and the one left is the positioned
path's, which also lays Flowchart and State out with Basalt. 50 edges with
`var(--w)`: 49.7 ms before, 29.7 ms after. The authored-style table still finds
one answer on all three selections.

### R17-3 (minor): the final security step is written in two finishes

- **Where:** `src/basalt/svg/graph-document.ts:482-486` and
  `src/graphical-render.ts:211-214, 247-250`.
- **Claim:** both choose the security mode, measure `svg-security`, apply
  the policy and assert the `final SVG output` byte budget. `cb80e407a`
  changed one and missed Basalt's; `52c8ae245` had to repeat it. Decision 47
  will revisit the scan when the one-pass writer lands, and that change
  will have to be made in both places again.
- **Evidence:** by reading, with both commit messages; confirmed by the
  other reviewer. One difference must survive: the positioned finish takes
  its policy from `graphicalOutputSecurityPolicy(family, backend)`, Basalt's
  hard-codes `applyWrittenOutputSecurityPolicy`.
- **Origin:** the split predates this range; this change repeated the rule
  at both sites.
- **Suggested change:** one function beside `graphicalOutputSecurityMode`
  in `src/shared/graphical-output.ts` that chooses the policy, applies it,
  measures the stage and asserts the final budget; both finishes call it.
- **How to confirm:** `applyWrittenOutputSecurityPolicy` is referenced only
  from that function; the eight planted-reference tests of `52c8ae245` and
  the final-walk case of `cb80e407a` still pass.

Response: fixed in `5a80220f1`. Both finishes call `secureFinalGraphicalSvg`
in `src/shared/graphical-output.ts`, which picks the mode, times the stage,
applies the policy and holds the result to the final byte limit. It was built
on `basalt/scan-speed`, which leaves one scanner: `applyWrittenOutputSecurityPolicy`
and `graphicalOutputSecurityPolicy` no longer exist, so there is no policy
choice left to preserve. The planted-reference and final-walk tests pass on
both backends. In-process A/B, 2026-12-24, shuffled arms, new/old: 216 real
Flowchart and State diagrams 1.004 [0.989, 1.012] on the default (control
1.000) and 1.002 [0.987, 1.017] on the current pipeline (control 0.996);
seven other families 0.996 to 1.006 (controls 0.998 to 1.009).

### R17-4 (minor): the exact work-limit walk computes figures only a test reads

- **Where:** `src/basalt/graph/drawn-limits.ts:105-181` (`chargeDrawnGraph`)
  and `DirectSceneValidator.charged()` in
  `src/scene/scene-validation-core.ts:1661, 1744`.
- **Claim:** `assertDrawnGraphLimits` (`drawn-limits.ts:37`) discards the
  walk's nine-field result; the only reader is
  `basalt-drawn-limits.test.ts:43`. To produce it, production recounts each
  node's and group's UTF-8 bytes, counts the whole final SVG again (line
  180), and tracks `deepest` and `longestPath`; `charged()` has no
  production caller.
- **Evidence:** by reading and search; confirmed by the other reviewer,
  who traced every refusal to the validator's own calls (`node`,
  `serialization`, `depth`, `finish`) and the final-SVG limit to
  `assertFinalSvgByteBudget`. Deleting the figures weakens no limit.
- **Origin:** introduced in this range (`598dc20ca`, `61a43624a`).
- **Suggested change:** the walk returns nothing; delete `largestBytes`,
  the `serialized()` recount, `deepest`, `longestPath`, line 180's count and
  `charged()`. Keep building `pathData` and passing `d`: the validator's
  path-data bound needs it. The test still has to show that
  `boundDrawnGraph` never comes in below the exact charge; do that without
  re-implementing the validator's budget walk in the test (for example,
  sources on either side of each limit, refused alike by the bound-first
  and always-walk paths).
- **How to confirm:** no production function in `src` has a test as its
  only reader; both limit test files pass and still fail when a bound is
  weakened.

Response: fixed in `c151ee5c9`. The walk returns nothing, and the recounts,
the two maxima and `charged()` are gone; the path data is still built. The
test repeats a drawing as often as the point bound allows and requires the
exact walk to accept it, over the real and the generated diagrams; the other
limits keep authored sources on either side. Fourteen of fifteen weakened
bounds fail a limit test or `basalt-writer.test.ts` (the path length). The
fifteenth, the bound on one mark's bytes cut to a third, has no visible
effect: the document's total or the text bound sends any drawing that large
to the walk first.

## Round 18, 24 December 2026, 16:35–17:00 UTC

Target: the fixes to the first layer on `basalt/cutover-a2` at `5a80220f1`
against `basalt-backend` at `227461d8a`: the answers to R17-1, R17-2 and
R17-4, the work-limit surfaces run one limit at a time, the final SVG scan
walked by position (`basalt/scan-speed`), and one function securing both
graphical finishes (R17-3).

**Correctness reviewer: no findings.** The new scanner and both base policies
agree on 180,000 generated hostile documents (default and strict, about 40%
accepted) and 46 hand-written edge cases, in verdict, diagnostics and order.
Stroke widths decided before layout give byte-identical SVG and errors on 207
probes under three selections. The 5,248 real-diagram renders (two
selections, four option sets, warm caches) have identical SVG, receipts and
diagnostics. Every refusal of the drawn-graph limits is unchanged.

**Design reviewer: two minor findings,** both confirmed in cross-examination
as maintainability findings with no present output defect. The scan now costs
about 1.2% of a Flowchart/State render, half the base's; nothing from this
range is in the top 30 of a `flowchart-50` profile.

### R18-1 (minor): the scan's attribute prefilter is a hand-written copy of the security rule's attribute list

- **Where:** `src/output-security.ts:200-222` (`mayNeedInspection`) against
  the `switch` in `inspectAttributeSecurity` (about lines 576-590) and
  `CSS_SECURITY_DELIMITERS`.
- **Claim:** the walk reads an attribute's value only when the prefilter, keyed
  on the name's length and first letter, says so; it repeats the delimiter set
  as raw character codes. Nothing derives one list from the other, and the
  test `written-svg-security.test.ts` keeps a third copy of the names. A name
  added to the rule but not the prefilter is never inspected in a final SVG,
  while `verifyNoExternalRefs` (which calls the rule directly) still reports
  it.
- **Evidence:** a scratch copy adding `case 'begin':` to the switch's CSS cases
  makes `verifyNoExternalRefs` report `begin=url(//e.test/a)` on
  `<svg xmlns="http://www.w3.org/2000/svg"><g begin="url(//e.test/a)"/></svg>`
  while `applyOutputSecurityPolicy` reports nothing, and
  `written-svg-security.test.ts` still passes against that copy (11/0). Today
  the two lists agree (180,000 differential runs, 0 differences). The
  prefilter earns its place: 15.6 ms per pass over the 217 against 25.1 ms
  with it forced on. Introduced by `92531d003`.
- **Suggested change:** one module table of reference and CSS attribute names;
  the switch becomes set lookups; build the prefilter's (length, first letter)
  bitmap from the same tables at load; one shared `isCssSecurityDelimiter`.
- **How to confirm:** add `begin` to the table only; both APIs then report the
  demonstration input. Walk time on the 217 stays within noise of 15.6 ms.

Response: fixed in `225db20fa`. `REFERENCE_ATTRIBUTES` and `CSS_ATTRIBUTES` are the
only lists of names; the rule looks a name up in them, and the prefilter's
length and first-letter table is built from them at load. Both read delimiters
with `hasCssSecurityDelimiter`. With `begin` added to the table only, both APIs
report the demonstration input. The walk over 217 real SVGs takes 8.19 ms
against 8.40 before (control 8.38, this machine). 300,000 generated documents
and 1312 real renders give the same verdicts and diagnostics.

### R18-2 (minor): the single scan kept the hand-over points of the two-walk design

- **Where:** `src/output-security.ts:616-656` (`inspectFinalDocument`'s
  `false` sentinel, the exported `applyOutputSecurityFindings` and
  `SecurityFindings`); `inspectSecurityTail(…, knownElements?)` at about line
  581 and its `Object.freeze` at about 608;
  `src/__tests__/written-svg-security.test.ts:23-30`;
  `src/basalt/svg/graph-document.ts:430`.
- **Claim:** `applyOutputSecurityFindings` and `SecurityFindings` have no
  reader outside the file; the optional `knownElements` is a mode switch for
  the regex scanner behind `verifyNoExternalRefs`; findings that live for one
  call are frozen; the Basalt finish copies each diagnostic and the positioned
  finish does not. New in this range: the `styleStart` test plants an
  `Object.prototype` getter for a field of `XmlElementFrame`, which `92531d003`
  deleted, so it would pass with no guard at all; its case is covered by
  "style element children cannot hide outer CSS".
- **Evidence:** `git grep applyOutputSecurityFindings 5a80220f1` finds only
  `output-security.ts`; the same at `227461d8a`. The export, the mode switch
  (`useWritten` at base), the freeze and the diagnostic copy predate the
  range; the dead test is introduced by it.
- **Suggested change:** fold the decision into `applyOutputSecurityPolicy` and
  stop exporting `SecurityFindings`; split the tail into a style-body scan
  (both callers) and the regex element scan (`verifyNoExternalRefs` only);
  drop the freeze and the copy; delete the `styleStart` test.
- **How to confirm:** no export of `output-security.ts` lacks an outside
  reader; `written-svg-security`, `renderer-security` and `svg-inspection`
  tests pass; SVG and diagnostics unchanged on the 217.

Response: fixed in `225db20fa`. The decision is inside
`applyOutputSecurityPolicy`, the findings type is gone, `inspectStyles` and
`reportElements` serve both APIs and only `verifyNoExternalRefs` looks for
elements by regex. The freeze, the diagnostic copy and the `styleStart` test
are deleted, and `normalizeCssObfuscation` and `hasOnlyXmlCharacters`, which
also had no outside reader, are no longer exported. The three named test files
pass.

## Round 19, 24 December 2026, 19:35–20:05 UTC

Target: batch 5, `basalt/batch-5` at `b3e86127a` against `basalt-backend` at
`94aed9bbe`: the round-15 fixes, the backend self-test moved to build and
test time, the route savings and the retention test, the marker read-back
and `getFamily` change, the fixes for issue #651 and the check against
truth-reads of numeric handles.

**Correctness reviewer: no findings.** 5,248 real-diagram renders (two
pipelines, four option sets) and a further 3,604 (hand-drawn, tufte, strict
layout safety, bundled Inter, unmerged edges, transparent, the kit pipeline,
ASCII) are byte-identical; only a receipt work count falls. On 51 real
flowcharts, 269 forced rollbacks of six budgeted passes each equal running
without that pass, and all 42 forced rollbacks of the route-contract pass
certify with no hard violation: no certificate passes a wrong drawing after
a rollback. Overwriting every writable field of the published layouts
changes no later render.

**Design reviewer: one minor finding,** confirmed in cross-examination and
by the integrator's rerun of the real-diagram count. `src/basalt` is −145
lines net in this range.

### R19-1 (minor): the self-loop "shallower arc" retry outlived the crash it was added for

- **Where:** `src/layout/route-self-loops.ts` at `b3e86127a`: `cardPaint`
  (274-279), `captionFitDepth(side, besideCards)` (375-395), the
  `besideCards` parameter of `candidateFor` (408-409), `lineCrossings` (544),
  the second pass over `allocatedOrder` (581-602); the property test
  "charts of decisions, twin links and a loop draw without undoing a pass"
  in `src/__tests__/route-contracts.test.ts:3128`.
- **Claim:** `80cd775c7` added a second pass that retries a self-loop's seat
  with a shallower arc held short of the cards, as the fix for the
  `applyRouteContracts worsened portRate` crash of issue #651. Two commits
  later `a8a438717` rolls back any pass that worsens its own metric, which
  removes that crash for every input. What remains is a retry in the router
  both pipelines share that changes placement only on generated charts. The
  project rule (CLAUDE.md, "Real input decides what we build") does not let a
  fix that helps only generated input add a retry or special case.
- **Evidence:** with the guard at line 586 switched off in a scratch copy,
  the issue's chart (`route-contracts.test.ts:3093`, LR and RL) draws,
  rolls back `applyRouteContracts:portRate`, certifies with no hard
  violation, `verify.ok` true, both pipelines byte-identical; the only new
  warning is `ROUTE_SELF_LOOP_OCCUPANCY`. Over 300 generated charts with a
  self-loop (the test's generator, seed 4242), with and without the retry: 0
  crashes, 0 pipeline disagreements, 0 hard violations, 0 verify failures,
  1 drawing differs. Over the 656 real diagrams the retry is entered 0 times
  (rerun by the integrator). Without it only the fast-check property fails;
  its generator is narrowed to where the retry works. Introduced by
  `80cd775c7`, made redundant for crashes by `a8a438717`.
- **Suggested change:** revert the retry: delete the `besideCards` branch,
  `lineCrossings` if nothing else reads it, and the second `allocatedOrder`
  pass; drop the property test or narrow it to what a real diagram shows.
  Keep `cardPaint` as a de-duplication, the port-lanes `line.length === 2`
  fix and the `routeThroughShape` change, which are not retries.
- **How to confirm:** the 656-diagram digest is unchanged; both #651 charts
  draw with `verify.ok` true and one `layout-pass` rollback; the example
  tests at `route-contracts.test.ts:3093` pass; the file shrinks by about 35
  lines.

Response: fixed in this commit. The `besideCards` branch, `lineCrossings` and
the second `allocatedOrder` pass are gone; `cardPaint`, the port-lanes fix and
the `routeThroughShape` change stay. The loop chart (LR, RL) draws the same on
both pipelines with one `applyRouteContracts:portRate` rollback and `verify.ok`
true; its test now says so. It is a generated chart: the one issue #651 reports
has no loop, and draws with no rollback. The property test is dropped. Its
twin-link example, five plain links, stays as an example test: it is the
only one in `route-contracts.test.ts` that fails without the port-lanes fix. 2,876 generated charts:
0 throws, 0 pipeline differences. Digest `4bb43c9418b7690f`, unchanged.

## Round 20, 24 December 2026, 22:35–22:50 UTC

Target: layer 3, `basalt/kit-cutover` at `0989c38ac` against `basalt-backend`
at `557d8f8ef`: Class, Block, Architecture, C4, Agentflow, Use Case and
Swimlane drawn through Basalt by default with their old layout and drawing
paths deleted (+1,877 / -12,652 lines of src). Both reviewers were asked
whether the contract each of the 184 removed or renamed tests protected is
still protected.

**Correctness reviewer: no findings.** On the 161 real diagrams of the seven
families, rendered cold and warm under seven option sets, SVG, layout JSON,
verify, ASCII and resolved Scene are byte-identical; receipts differ only in
the work counts of the 37 Swimlane and Agentflow diagrams, as the CHANGELOG
records. The other 495 real diagrams are identical, receipts included, and so
are 28 constructed edge cases. Writing to every field of returned values on 42
diagrams changes no later render. The removed tests either compared Basalt
with the deleted pipeline (G1b now does that against the base) or tested
deleted Class internals; the 5,001-class work limit stays covered through
public source.

**Design reviewer: one finding,** confirmed in cross-examination and by the
integrator's render. Two branches of Class marker admission that depend on
an unknown host backend (`place.ts:438`, `route.ts:559`) have no test that
fails when they change; no real diagram's output depends on them, so this is
not a finding. Outside `src/basalt` the layer is -9,326 lines net.

### R20-1 (important): the C4 cutover left its compatibility charge and frozen label view in place

- **Where:** at `0989c38ac`, `src/layout/graph-paint-support.ts:229-243`
  (`c4MetadataCompatibilityUnits`) and `:247-306` (`fixedLabelGeometry`);
  `src/layout/label-seat-search.ts:43-49` (`fixedLabelSeats`); called only
  from `src/basalt/families/c4/route.ts:565` since this change deleted
  `src/c4/routing.ts`. `TODO.md` "PERF-2 — C4 Phase A metadata charge" is
  still open.
- **Claim:** plan decision 11 kept the C4 fixed-label rescue's budget walk as
  one explicit charge and said to delete it at the C4 cutover, bringing the
  resulting geometry change to the owner. Layer 3 is the C4 cutover
  (`0c6ddd2a5`) and leaves it. Every C4 render with labelled edges still
  walks the whole node, edge, group and style graph with
  `Object.getOwnPropertyNames` and `getOwnPropertySymbols` only to spend
  budget, twice, and builds a copy of the drawing frozen in 13 places, with a
  `labelPosition` getter, a writer closure and a revision counter per edge.
  Their inputs are all Basalt's own records; they guard no caller data.
- **Evidence:** 1.4% self time on `c4.md#4`; 13 of 14 real C4 diagrams run it
  every render, 1,126 to 30,590 units each. With the charge at 0, only
  `fixture/xmiksay-mermaid-396-c4.mmd` changes, on default, hand-drawn,
  strict and tufte SVG and layout JSON, with the same certification status:
  the zone-2 boundary widens by 6 px, two containers move right by 6 px and
  the "Indicator lookups" caption moves off its line. The code predates this
  range; the cutover should have removed it.
- **Suggested change:** delete `c4MetadataCompatibilityUnits` and both
  `pay(compatibilityUnits)` calls once the owner has approved the
  xmiksay-396 difference; replace `fixedLabelGeometry`'s frozen copy, getter
  and closures with direct writes to the C4 route's own records, keeping a
  plain counter for `indexedSearch`'s invalidation; move the C4-only code
  beside `src/basalt/families/c4/route.ts`; close the PERF-2 entry.
- **How to confirm:** no `Object.freeze` or `getOwnPropertyNames` reachable
  from `src/basalt/families/c4`; the C4 rendering, layout-quality and
  admission tests pass; the corpus digest changes only on xmiksay-396, as
  approved; the function is gone from a `c4.md#4` profile.

Response: fixed in `210632e31` and this commit. The first, output unchanged,
deletes `fixedLabelGeometry`, `fixedLabelSeats` and the shared pass's fixed
mode: C4 calls `settleCaptionGeometry` on its own records from
`families/c4/caption-seats.ts`, with a plain move counter. The second deletes
the charge. Over the 1,312 corpus renders only `xmiksay-mermaid-396-c4`
changes, as described above, on every pipeline; its `verify` warnings and
passed certificate are the same, and it is the only entry of the 450 in the
geometry baseline to change. The caption now sits clear below its arrow,
where it covered it. `families/c4` holds no `Object.freeze` and no
`getOwnPropertyNames`. PERF-2's C4 entry is closed.

## Round 21, 25 December 2026, 01:35–02:05 UTC

Target: the one-pass SVG writer, `basalt/one-pass` at `2952d6a6e` against
its merge base `83dc2c3d5` (+1,660 / -5,302 lines of src): Flowchart, State,
Swimlane and Agentflow write the SVG in one walk that formats each mark once
and gathers paint bounds, viewport, ids and limit totals as it writes; the
recording writer, its selector and oracle scripts are deleted.

**Correctness reviewer: one finding,** confirmed in cross-examination. Over
3,549 real renders in five option sets and 1,320 hand-made cases, cold and
warm, SVG, receipts and certification are identical to the base except the
intended id and link changes. Every unescaped interpolation is a formatted
number or a closed-set value, as at the base; the limit bound refuses what
the base refused; ids do not change for sources without collisions.

**Design reviewer: three findings.** Speed is not one: on `flowchart-50` the
writer is 5.3% of a render and certification 4.3%. A fourth finding, that
the writer still reproduces the recording writer's work accounting and
re-reads its own header, definitions and marker literals (0 uncertain results
in 432 real renders), is confirmed in code; its fix changes
`checks.operations` in receipts, so it went to the owner as a proposal, as
decision 17's did. Cross-examination noted that decision 46.4's receipt
equality is what that accounting preserved in this change.

### R21-1 (minor): after an id collision, receipts and verify name a different element from the SVG

- **Where:** at `2952d6a6e`, `src/basalt/svg/graph-document.ts:216-218`
  (`partId` applied only inside `identity()`, the written `data-id`) and
  `:624` (`recorder.read({ id: node.id, ... })`); the State note leader at
  `:502` has the same split.
- **Claim:** when an authored id equals a generated part id, the SVG names
  the part `node-shape:A(part)`, but the paint certificate's `issues[].id`
  and `.by` and `verifyMermaid` targets still say `node-shape:A`, which in the
  same SVG is the authored node's `<g data-role="node">`. An agent following
  the target lands on the wrong element: our own surfaces disagree. Shape
  pieces (node shapes, group frames, header bands, lane paths), text with a
  DOM identity and note leaders are affected; connectors and groups are not.
- **Evidence:** `flowchart LR / A --> node-shape:A / style node-shape:A
  stroke-width:300px` reports `{POTENTIAL_OCCLUSION, id: "node-shape:A", by:
  "node-shape:node-shape:A"}` where `id` means A's shape; `node-shape:A -->
  A` gives verify targets `["edge:node-shape:A->A#0", "node-shape:A"]`. 0
  real diagrams. Introduced by this change: the base threw "Drawing
  diagnostic identity conflicts with an existing semantic owner" on these
  inputs. A related older case (ids of marks with no `data-id`, e.g.
  `node-label:B` naming B's label beside an authored node `node-label:B`) is
  identical at the base and is not part of this finding.
- **Suggested change:** record the id the SVG writes: `partId(node.id)` at
  `:624` and `partId(r.id)` at `:502`, or store the written id on the mark
  when it is built.
- **How to confirm:** extend the ids table in
  `src/__tests__/basalt-writer.test.ts` with the source above, a
  `subgraph group-rect:S` beside `subgraph S`, and a note-leader case;
  assert every issue `id`/`by` and every verify target resolves to the
  reported mark's `data-id`. It fails at `2952d6a6e`.

Response: partly fixed. Receipts, in eb907beb0: a shape, a text with a DOM
identity and a note leader are recorded under the id the SVG writes, when the
mark is built. The ids table checks every part the SVG names inside a group
against the paint record and its owner, with both `group-rect:S` cases, an
exact issue `id`/`by` case and a planted note leader (no State spelling tried
reaches that id); all six fail without the fix. `verifyMermaid` targets,
in 09c4356f1: fixed for Swimlane and Agentflow, whose verify, strict and sketch
drawings now come from Basalt and name parts by the writer's rule. Flowchart
and State targets are not fixed yet: verify still draws them with the original
renderer, which writes the made id twice. They follow when their old layout
goes (TRANS-19).

### R21-2 (minor): escaping and value checks have no single entry point

- **Where:** at `2952d6a6e`, `src/basalt/svg/graph-document.ts` (61 `esc(`
  calls and 34 raw `="${` interpolations; `colour()` at `:191-199`;
  `captureLeafPaint` at `:202-203`; connector stroke checks near `:410`;
  the `idPrefix` re-check at `:169`); `written-attributes.ts:14-22`;
  `common-header.ts:10-20`; `document.ts:45-51`;
  `marker-definitions.ts:112-128`.
- **Claim:** text, markers, the root and the shell each escape in their own
  function, and raw interpolations are safe only because each is a number,
  a pre-escaped colour or a closed value at that site. Meanwhile the writer
  re-checks values admission or the `authoredWidthsWritable` gate already
  guarantees (`url()` colours and huge widths refused at
  `shared/authored-style-paint.ts:51` and `:74`; `idPrefix` at
  `render-options-snapshot.ts:14`; negative widths turned away before
  layout). Decision 47 lets the final scan go only once every written value
  has "one typed entry point" shown complete; as written, completeness rests
  on discipline at about 100 sites, not on construction. Not a defect of
  this change: present at `83dc2c3d5`, and the scan still runs.
- **Suggested change:** one attribute writer in `written-attributes.ts`
  (strings escaped, numbers through `formatSvgNumber`, closed values typed
  as literal unions) used for marks, groups, markers and the root; drop the
  re-checks of admitted values.
- **How to confirm:** no `="${` left in `src/basalt/svg` outside the helper;
  writer escaping and planted-reference tests pass; corpus digest unchanged.

Response: done on `basalt/one-pass` (owner decision 55). `attribute(name,
value)` in `written-attributes.ts` spells every attribute of marks, groups,
markers, the root and the page backdrop; no other file in `src/basalt/svg`
writes `="${`. The writer no longer checks a value admission has settled:
palette and authored paints, stroke widths and dashes, fonts, the id prefix
and link schemes.

Two of the removed checks were not the same check as admission's:

- Paints were checked again after palette resolution, on the substituted
  text. Admission checks the authored paint and the palette separately. The
  two could differ only if substitution made a value neither side held.
- The writer took any `safeCssPaint`; authored styles are admitted by a
  narrower rule, so that check was only ever looser.

A copy that logged each refusal ran 5,785 constructed inputs (hostile
paints, widths, dashes, links, prefixes and fonts in every slot of Flowchart,
State, Swimlane and Agentflow), 898 harvested sources and 4,052 tests. No
check fired except in the tests that plant a value past admission. That is a
sample, not a proof.

What changed for a planted value: a fetching or active paint is now found by
the final scan instead of refused by the writer. A `javascript:` link planted
past the parser is written, escaped, in `data-href`, which nothing follows;
the parser's rule is the only check on it.

Decision 47's table, for the four families this writer serves:

| Written value | Entry point | Made safe by |
|---|---|---|
| every string attribute | `attribute` | escaped; characters XML cannot carry replaced |
| every numeric or boolean attribute | `attribute` | formatted |
| root `style` (palette, font) | `attribute`, as `EncodedValue` | already XML; `"` and `<` encoded again |
| label text and its `tspan`s | `renderMultilineText` (`multiline-utils.ts`) | its own escaping of each run |
| title and description text | `escapeDisplayText` | escaped |
| stylesheet | `commonHeader`, `scopeCss` | fixed text and the admitted font; not escaped as a whole |
| shadow filter | `buildShadowDefs` | fixed text, two constant colours |
| tag names | literal unions | closed set |

So attributes are complete by construction, but the document is not: label
text and the stylesheet have their own ways in. Well-formed is also not the
same as non-fetching: only admission and the final scan rule out `url(...)`.
Class, ER, C4, Block and Use Case do not use this writer. The table does not
support dropping the final scan yet.

### R21-3 (minor): entry layers left behind by the writer change

- **Where:** at `2952d6a6e`, `src/basalt/svg/graph-connectors.ts` (32
  lines: the title phase and one-line write wrappers; its name collides with
  the old `src/graph-connectors.ts`); `writeFinalRouteGraphSvg` returns
  `{ output }` that both callers unwrap (`resolved-candidate.ts:211`,
  `families/swimlane/svg.ts:60-62`). Older, at the base:
  `route-graph-source.ts` three `prepare*Drawing` wrappers and
  `lowerRouteRectangleDrawing<T>` with 13 positional arguments and one
  caller; `graph-presentation.ts`, a 2-line module holding `refuse`.
- **Suggested change:** move the title check beside its caller in
  `resolved-candidate.ts`; one `writeRouteGraphSvg(data, request)` returning
  the written document; delete `graph-connectors.ts` and
  `graph-presentation.ts`; pass the factories as one object. The lane already
  plans the rename at its merge.
- **How to confirm:** typecheck and lint pass, the two files are gone, corpus
  digest unchanged.

Response: fixed in 9334b882d. `graph-connectors.ts` and `graph-presentation.ts`
are gone; `writeRouteGraphSvg(data, request)` in `graph-document.ts` returns the
written document for every caller, one `prepareRouteDrawing` replaces the three
wrappers, and `lowerRouteRectangleDrawing` takes its drawing functions as one
object. The title phase is `withRouteTitle` in `graph/route/title.ts`, not in
`resolved-candidate.ts`: tests plant defects by spying on it, which does not
work within one module.

## Round 22, 25 December 2026, 02:50–03:05 UTC

Target: batch 6, `basalt/batch-5` at `ad4ad9399` against `46ad86596`
(+326 / -214 lines in 14 files): port-lane slides count only the caption
crossings they changed; the work-limit tests check every surface at a
hundredth of each Scene limit and walk each drawing with the limits set to
its own bounds; the byte bound counts the header and definitions once;
`selectBasaltGraphKit` throws on an unknown pipeline name; and the two Class
fixes of owner decision 58 (a lollipop's own end segment is exempt from the
interface-ball refusal; label repair runs when a relationship text enters a
note, header or card).

**Correctness reviewer: no findings.** The 656 real diagrams give identical
SVG on both revisions. The byte bound was never below the charge over every
caller, real Swimlane and Agentflow included, and adversarial nesting, CJK,
emoji and many-definition inputs in four option sets. A mutated limit check
fails the divided tests. Of 5,700 generated Class diagrams, 222 refused
before now draw, 0 drawn before are refused or changed; 1,200 generated
flowcharts with groups and captions are byte-identical.

**Design reviewer: two findings,** both confirmed in cross-examination by
reading the code; the design reviewer's mutation runs agree with the
correctness reviewer's on the limit tests.

### R22-1 (minor): the limit tests rewrite the validator's source, one rewrite silently

- **Where:** at `ad4ad9399`, `src/__tests__/helpers/drawn-limits-child.ts:17-25`
  and `src/__tests__/scene-work-limits.test.ts:63-67`, both rewriting
  `src/scene/scene-validation-core.ts:47` and `:124-132`.
- **Claim:** the validator copies nine limits into `MAX_*` constants when it
  loads, so the tests rewrite its text in two different ways. The
  alias-inlining loop does nothing for a line its pattern misses: an alias
  given a `;` or a type would leave that figure at its real limit, and its
  "never below the charge" check would pass whatever the bound.
- **Introduced by this change:** yes.
- **Suggested change:** delete the nine aliases so each check reads
  `SCENE_VALIDATION_LIMITS.<name>` when it runs, and share one fail-loud
  table rewrite; at least, throw when fewer aliases are inlined than the
  table has entries.
- **How to confirm:** with an alias reformatted, the drawn-limits test with
  the points bound set to 0 fails.

Response: Fixed on `basalt/batch-5` by "Read each Scene limit where it is
used (R22-1)". The nine aliases are gone, and so are two other values worked
out from the table at load (`LONG_PATH_DATA` and the maxima in
`DRAWN_SCENE_LIMITS`). Both tests open the table through
`helpers/open-scene-limits.ts`, which throws when the table has moved, when a
name is not in it, and when the validator reads a limit while it loads, however
the copy is written. With the points alias given a `;` and the points bound set
to 0, `basalt-drawn-limits.test.ts` passed all 18 tests at `ad4ad9399`; with
that alias put back it now fails all 18. The corpus digest is unchanged.

### R22-2 (minor): the new Class repair trigger copies the final check's text rule

- **Where:** at `ad4ad9399`, `src/basalt/families/class/checks.ts:44-47`
  (`textEntersSurface`) and the text loop of `assertOwnedSurfaces` at
  `:56-61` and `:93-97`.
- **Claim:** both build the same notes, header bands and non-interface cards
  and test the same paint items against them. They agree today; one rule
  should have one owner.
- **Introduced by this change:** yes.
- **Suggested change:** one `textSurfaceViolations(p)` used by
  `assertOwnedSurfaces` and by `finishClass`'s repair decision.
- **How to confirm:** `class-finishing-rules.test.ts` passes; corpus digest
  unchanged.

Response: fixed in this commit. One rule, `itemSurfaceViolations`, tests a
relationship's texts and markers against headers, notes and cards.
`assertOwnedSurfaces` runs it on both; `textSurfaceViolations(p)` runs it on
the texts, and `finishClass` repairs when it finds any.

## Round 23, 25 December 2026, 04:35–04:55 UTC

Target: the one-pass SVG writer after its merge with layer 3 and batch 6,
`basalt/one-pass` at `090a70bb9` against `0274bf3b2` (+1,718 / -5,385 lines
of src in 46 files): the writer's own totals replace the separate drawn-graph
limit walk, using batch 6's byte-bound shape; one `writeRouteGraphSvg` entry;
a generated part whose id equals an authored id is written `<id>(part)`.

**Correctness reviewer: no findings.** Over six sources, five option sets and
nine limits, all 270 refusal thresholds and messages are identical to the
base. Every unescaped interpolation is escaped, a formatted number, a checked
paint or a closed-set value. No collision between an authored id and a
generated id could be built, under `idPrefix` too. On 199 adversarial cases,
cold, warm and with Scene assertions on, SVG and receipts are identical to
the base except the intended id-collision and control-character-link cases.

**Design reviewer: two findings,** both confirmed in cross-examination by
reading the code. Heap after GC over the Flowchart and State corpus is
64.5 MB against 66.8 MB at the base; the writer is 0.9% of a `flowchart-50`
render.

### R23-1 (minor): the marker writer keeps the deleted recording writer's modes

- **Where:** at `090a70bb9`, `src/basalt/svg/marker-definitions.ts:46-51`,
  `:75-94`, `:112`, `:124`, `:165-188`; its one caller,
  `src/basalt/svg/graph-document.ts:521-522`.
- **Claim:** the one caller always passes `{ compact: false, final: true }`, a
  palette resolver, and `originals` built from the same list as `markers`.
  So every `!final` branch and `UNPAINTED`, the palette fallback, the
  fill/stroke branch of `markerValue`, the six `compact ?` branches and
  `actualShadow` (definition compaction is done by `writeSvgDocument`), the
  `!original` refusal, the constant cache-key terms and the unread `shadowId`
  field are dead.
- **Introduced by this change:** yes; they were live with two modes at the base.
- **Suggested change:** `writeMarkerDefinitions(markers, palette, prefix,
  colors)` with `colors` required; delete `final`, `compact`, `UNPAINTED`,
  `originals` and `shadowId`; key the cache on `[marker, prefix]`. Can go with
  owner decision 56, which changes the same marker accounting.
- **How to confirm:** typecheck and lint pass; `basalt-writer.test.ts` passes
  under its compact, prefixed and shadowed option set; digest unchanged.

Response: fixed with owner decision 56. `writeMarkerDefinitions(markers,
palette, prefix, colors)` writes each marker once and returns the definitions'
bytes, their length in the source's spelling (which the Scene limits charge)
and each marker's source and written descriptor by id. The modes, `originals`,
the source-accounting tags and `shadowId` are gone, and builds are keyed on
`[marker, prefix]`. The marker literal visitors only that writer shared are
folded into `serializeMarkerResource`.

### R23-2 (minor): the writer passes values through variables its callbacks set

- **Where:** at `090a70bb9`, `src/basalt/svg/graph-document.ts:201-211`
  (`paintAttrs`, "the paint attributes of the last `paintOf`", read by `piece`
  and `text`) and `:185-186` (`recipe`, `compiled`, `capturedHeader`,
  `colors` declared with `!` and assigned only in the `graphDocumentOpen` and
  `graphMarkerDefinitions` callbacks at `:512-523`).
- **Claim:** correctness rests on the paint program calling the prelude
  before any mark, an order the `!` assertions hide from the type checker; a
  mark drawn first would fail at run time, not at compile time. Every input
  of `graphDocumentOpen` is in `native` before lowering.
- **Introduced by this change:** yes.
- **Suggested change:** `paintOf` returns `{ written, attrs }`; build
  `recipe`, `compiled`, `capturedHeader` and `colors` from `native` before
  `lowerRouteRectangleDrawing`; keep `definitions` as the one value a callback
  supplies.
- **How to confirm:** no `!`-asserted `let` and no `paintAttrs` remain in
  `graph-document.ts`; typecheck passes; digest unchanged.

Response: fixed with owner decision 56. `prepareRouteDrawing` returns the
document header, so the recipe, shell, colours and headers are built before
lowering; `paintOf` returns `{ written, attrs }`. `definitions` is the one
value a callback sets, and its type is `| undefined`.

## Round 24, 25 December 2026, 07:35–07:50 UTC

Target: `basalt-backend` at `e9be4cde2` against `090a70bb9`, the code not
reviewed in round 23 (+152 / -122 lines of src in 7 files): R22-1 (the
Scene validator reads its limits where used; a test helper opens the table
and throws on a copy), R22-2 (one Class rule for texts and markers against
surfaces) and the hand-fixed parts of the batch 7 merge.

**Correctness reviewer: no findings.** Every limit check reads the same
field with the same comparison and message; `isLongPathData` matches the old
constant at both sites; the table is still frozen in production and is the
object the public API exports. A destructured copy at load makes the helper
throw; removing a check fails the divided tests. The 656 real diagrams and
600 generated Class renders are byte-identical to the base.

**Design reviewer: one finding,** confirmed in cross-examination: the
correctness reviewer found the same gap independently, below its bar.

### R24-1 (minor): two Scene modules still copy limits at load, unseen by the test helper

- **Where:** at `e9be4cde2`, `src/scene/scene-validation.ts:35-36`
  (`MAX_SCENE_NODES`, `MAX_FINAL_SVG_BYTES`, used by the external Scene's
  byte and node checks at `:97-124`, `:219`, `:225`) and
  `src/scene/scene-data-snapshot.ts:32-59` (the external snapshot limits);
  the helper's guard, `src/__tests__/helpers/open-scene-limits.ts:29-30`.
- **Claim:** the helper stops watching once `scene-validation-core.ts` has
  loaded, so modules loaded later can copy the table unnoticed. With the
  table opened, `maxFinalSvgBytes` set to 300 after the renderer loads lets
  `validateSceneDoc` accept a 2,926-byte external Scene; set before, the
  same value refuses it. No production effect: the table is frozen.
- **Introduced by this change:** no; present at `090a70bb9`. R22-1 left these
  copies deliberately, but its helper's message claims wider coverage.
- **Suggested change:** read both limits at use in `scene-validation.ts`;
  have `openSceneLimits` load the whole renderer before it stops watching;
  then make the snapshot budgets read the table at admission, or state that
  they are budgets of their own.
- **How to confirm:** the design reviewer's
  `scratchpad/review/b/stale2.ts` reports the 300-byte refusal whatever the
  load order; a copy put back in `scene-validation.ts` makes the drawn-limits
  test fail when the helper loads.

Response: Fixed on `basalt/batch-5` by "Read the remaining Scene limits where
they are used (R24-1)". `scene-validation.ts` reads both limits when it checks.
The snapshot budgets are `externalSceneInputSnapshotLimits()` and
`externalSceneDocumentSnapshotLimits()`, worked out from the table at each
admission. `openSceneLimits` loads `src/index.ts` and `src/agent/index.ts`
before it stops watching, and nothing they load copies a limit; a module
loaded later, by a dynamic import, is still unseen. With the renderer loaded
first and `maxFinalSvgBytes` set to 300, `validateSceneDoc` accepted an
external Scene of 12 shapes before and refuses it now. A copy put back in
either module makes the helper throw, and one in `scene-validation.ts` fails
all 18 tests of `basalt-drawn-limits.test.ts`. The corpus digest is unchanged.

## Round 25, 25 December 2026, 08:30–08:50 UTC

Target: `basalt/one-pass` at `08f94959d` against `e9be4cde2` (+336 / -547
lines of src in 11 files): owner decision 56 (the graph writer spends fixed
work units as it writes; the recording writer's accounting replay is gone)
and owner decision 55 (one `attribute()` spells every attribute the graph
writer writes; the writer's re-checks of paints, widths, dashes, fonts, id
prefix and link schemes are gone, leaving admission and the final scan).

**Correctness reviewer: no findings.** No unsafe link, paint, font or id
prefix reached the SVG or the agent action map through render options, style
specs, registered styles, frontmatter, authored styles, links, State,
Swimlane or Agentflow sources, or typed bodies (which render from their
canonical source through the parser); the action map takes its links from
analysis through `isSafeActionHref`. 4,554 real renders in nine option sets,
cold and warm, are byte-identical to the base. The final scan refuses active
content in every mode; fetching paints are refused in strict mode and
reported in default mode, which the changed tests assert.

**Design reviewer: two findings,** both confirmed in cross-examination; the
integrator reproduced R25-1 (47 by 47 fan: stroke bottom 3,126.6 against a
viewBox height of 3,102.6; at 40 by 40 the viewBox contains it).

### R25-1 (important): when the writer's allowance runs out, paint is left out of the viewBox

- **Where:** at `08f94959d`, `src/basalt/svg/graph-document.ts:113` (units),
  `:166` (allowance), `:421` and `:459` (`pay`), `:567`
  (`if (!conditional && node.captured)` gates the extents), `:581`
  (`uncertain: work.exhausted`); `src/scene/paint-certification.ts:171`.
- **Claim:** running out skips no work: every mark is still written and the
  checker counts from zero. But marks written after it are left out of the
  viewBox extents, so their paint past the canvas is clipped in the SVG
  users receive, and the checker starts spent. Every such receipt also
  gains a false OUTPUT_SCOPE "Emitted document context or marker resource
  differs from retained paint evidence", because `uncertain` now copies
  `exhausted`.
- **Evidence:** `flowchart LR` with every `A{i} --> B{j}` for a 47 by 47 fan
  and `style B46 stroke-width:128px`: viewBox height 3,102.6, B46's stroke
  reaches 3,126.6, 24 px clipped; render "unverified". A zigzag route clips
  at 12,498 points and not at 12,497. No real diagram runs out.
- **Introduced by this change:** the clipping is already present at
  `e9be4cde2` at a different threshold; the false OUTPUT_SCOPE is new.
- **Suggested change:** the viewBox joins every written mark's paint,
  paid for or not (drop `!conditional && node.captured` at `:567`); pass
  `uncertain: false`.
- **How to confirm:** in `basalt-writer.test.ts`, `routed(most + 1)` with a
  128 px stroke has the same viewport as `routed(most)`, and no OUTPUT_SCOPE
  "differs" issue; both fail at `08f94959d`.

Response: fixed on `basalt/one-pass`. The viewBox joins every written mark's
paint, and the writer passes `uncertain: false`; running out is still recorded
as `exhausted`, so such a drawing is never certified. A route one point past
the allowance, beside a 128 px stroke, now keeps the viewport of the route
that fits, and its receipt has no OUTPUT_SCOPE issue. Both tests fail at
`08f94959d`.

### R25-2 (minor): the paint-work test restates the drawing's mark census

- **Where:** at `08f94959d`, `src/__tests__/basalt-writer.test.ts:331-335`
  (`fixed = 3 * 4 + 2 * 16 + 4 + (6 + 3 * 4) + 2 * (6 + 2 * 4)`).
- **Claim:** the expected value copies the implementation's accounting mark
  by mark, so a harmless change to the marks this drawing writes breaks it;
  decision 56's contracts (32 units a point, no growth with text, palette or
  prefix, a drawing that runs out is never certified) do not need it.
- **Introduced by this change:** yes.
- **Suggested change:** measure the fixed part, e.g.
  `paintWork(routed(2)).operations - 2 * 32`, and keep the slope and the
  `most`/`most + 1` boundary on it.
- **How to confirm:** the test passes; changing a shape's unit cost no
  longer breaks it, changing the 32-unit slope does.

Response: done on `basalt/one-pass`. The test measures the fixed part from a
two-point route. It passes with a mark at 5 units and fails with a point at 33.

## Round 26, 25 December 2026, 10:35–11:10 UTC

Target: `basalt/construct` at `e96230c57` against its merge base
`e9be4cde2` (+1,347 / -445 lines of src in 118 files, most of them tests):
owner decisions 45 and 52, paint certification computed only when asked
(library, CLI `--certificates`, MCP `certify: true`, terminal receipts,
late reads, public `certify: true`), and plan item 13, the graph writer
keeping paint records only for a request that asks.

Both reviewers found the hosted PNG gap independently. Of seven proposed
findings, six survived cross-examination; one was refuted (a layout's late
read omitting the experiment scope: that read certifies the drawing already
made and draws nothing, 0 of 66 certificates differ). Two that describe one
piece of code are merged as R26-4. The integrator reran R26-1 (CLI
`--certificates` throws cold and returns a failed certificate after a late
read in the same process; the base refuses both ways).

### R26-1 (important): whether a request that asks to be refused is refused depends on the output cache

- **Where:** at `e96230c57`, `src/graphical-render.ts:339` (a cache hit
  holding a certificate returns without `paintCertificationRefuses`);
  `src/shared/graphical-output.ts:46` (only `'refuse'` refuses); the cache
  key does not include the ask; `certificateOnRequest`'s cached return.
- **Claim:** a `'report'` ask (`certify: true`, a late read of
  `receipt.layoutCertification`, the `*WithReceipt` Code Mode calls,
  `svgWitness`) stores its certificate in the shared output cache, including
  a failure that cannot be drawn. A later `'refuse'` ask with the same
  options (CLI `--certificates`, MCP `certify: true`, documented as "refusing
  as verify does") hits the entry and returns the SVG with the failed
  certificate instead of throwing `PAINT_LAYOUT_CERTIFICATION_FAILED`.
- **Evidence:** `flowchart TD` with 70 lines `A{i}[text {i}] --> B{i}[t]`
  and `style B{i} stroke-width:120px` (certificate failed, 64 issues, not
  drawable). `renderSourceToFormatWithReceipt(src, 'svg', { certificates:
  true })` throws cold; after `renderMermaidSVGWithReceipt(src).receipt
  .layoutCertification` in the same process it returns status `failed`.
  MCP `render_svg` with `certify: true` behaves the same. Reachable when one
  process mixes the two asks (a library caller or an in-process host of the
  tool handlers); no sequence inside the stdio MCP server alone was found.
- **Introduced by this change:** yes (`1a7fabd3d`, `6040dc8b8`).
- **Suggested change:** the refusal is decided wherever a certificate is
  returned to a request that asks, cache hit or not: on a hit with a
  certificate, `paintCertificationRefuses(request, certificate)` before
  returning, and the same in `certificateOnRequest`.
- **How to confirm:** an output-cache test: render the source with
  `certify: true`, then `withCertificationAsked('refuse', () =>
  renderMermaidSVGWithReceipt(src))` throws, as it does cold; fails at
  `e96230c57`.

Response: fixed in `4f4bcce` (construct). A hit holding a certificate
decides `paintCertificationRefuses` before returning, as a cold render
does. `certificateOnRequest` needs no change: it runs under `'report'`, and
only for a render that did not ask. The output-cache test "a refusing ask is
refused on a hit holding a failed certificate, as it is cold" stores the
certificate through `certify: true` and through a late read, then asks to be
refused. It fails at `e96230c57` ("did not throw") and passes after.
The reproduction now throws after a late read, as cold, for both CLI
`--certificates` and MCP `certify: true`.

### R26-2 (important): hosted `render_png` through the isolate loses the only sign of an uncertified layout

- **Where:** at `e96230c57`, `src/shared/receipt-certification.ts:12-19`
  (`drawnLayouts`, a WeakMap beside the receipt);
  `src/mcp/hosted-tool-runtime.ts:58` (the projection crosses the isolate
  as JSON); `src/mcp/hosted-server.ts:454`, `:469`
  (`mcpDrawnLayoutWarnings(result.receipt)` on the revived receipt);
  `website/src/png-wasm.ts:87`, `:125`.
- **Claim:** without `certify`, `LAYOUT_UNCERTIFIED` is the only sign that
  a drawing's final family check failed, and its evidence lives only in a
  WeakMap keyed by the receipt object. Production sends heavy diagrams
  through the loader isolate (`isolateHeavyHostedTools`), whose payload is
  JSON, so hosted `render_png` returns no certificate and no warning: the
  missing evidence reads as a clean drawing. Hosted `render_svg` computes
  its warnings inside the isolate and still warns, so the surfaces
  disagree, and `RENDER_WARNINGS_NOTE` promises the warning.
- **Evidence:** the overlap injection of `cli-error-envelope.test.ts` with a
  hosted context whose `runTool` JSON-round-trips `runHostedTool` and whose
  `renderPng` projects through it: `render_png` inline warns
  (`nodeOverlaps`); through the isolate, no certificate and no warning;
  `render_svg` through the isolate warns. At the base every path reported
  the geometry as uncertified. The existing test passes because its
  context has no `runTool`.
- **Introduced by this change:** yes (`10591d7b1`, `1a7fabd3d`).
- **Suggested change:** carry the evidence as plain data, not in a side
  table: a field of the projection payload (or of the receipt's data), and
  delete `drawnLayouts` and its re-attachment.
- **How to confirm:** that hosted context in the "uncertified drawing" test
  expects one `LAYOUT_UNCERTIFIED` for `render_png`; fails at `e96230c57`.

Response: fixed (owner decision 63: a receipt field). Every graphical receipt
carries optional `uncertifiedLayout`, present only when the drawn layout is
uncertified. It is plain data, so it survives JSON, and it is the value an
asked certificate carries as `geometry`; frozen, as cached receipts share
it. `mcpDrawnLayoutWarnings` reads it, and
`drawnLayouts` and its re-attachments are deleted. render-contract.ts, the
Code Mode SDK declaration, docs/layout-certification.md and the CHANGELOG
are updated.

Tests, in the "uncertified drawing" test:
- the hosted context with a JSON-round-tripping `runTool` and a projecting
  `renderPng` expects one `LAYOUT_UNCERTIFIED` for isolated `render_png`
  (red at `e96230c57`: warnings `[]`);
- a library receipt's field survives `JSON.stringify`/`parse`, unasked and
  with `certify: true`, and a certified State drawing has none (red at
  `d0e409e`).

Follow-up (integrator, against decision 63's "so the warning survives every
path"): layout receipts lacked the field, and the CLI's `--json` warnings
lacked the warning, while MCP's had it. Layout receipts now record
`uncertifiedLayout` as graphical ones do. One function,
`drawnLayoutWarnings` (src/agent/uncertified-layout.ts), replaces
`mcpDrawnLayoutWarnings`, and the CLI's single, multi-input and PNG `--json`
warnings and the MCP render tools all call it. Tests:
- `layoutMermaidWithReceipt`'s receipt after JSON carries the field (red at
  `3495d1f`);
- unasked `am render --json` for svg, png and layout carries the field and
  the warning (red at `3495d1f`: warnings `[]`).

### R26-3 (important): a layout nobody asked to certify keeps its whole drawing alive

- **Where:** at `e96230c57`, `src/agent/family-layouts.ts:146-150` (the
  closure `retainRenderedPaintCertification` stores captures `request` and
  `result`; `validatePositionedDrawing` caches the drawing beside it);
  `src/agent/core.ts:523`.
- **Claim:** every caller of `layoutMermaid` or `layoutMermaidWithReceipt`
  that keeps the layout now keeps its drawing too, until it reads the
  certificate. The SVG path in the same change chose the opposite for this
  reason (`graphical-render.ts:372`: holding the drawing "would keep about
  20 times a receipt's memory alive"), so the change has two late-read
  strategies, and the layout one is worse on memory than today.
- **Evidence:** `layoutMermaidWithReceipt` over the 217 real Flowchart and
  State diagrams in one process, full GC, `heapUsed`, `BUN_OPTIONS` unset:
  results kept, base 64.3 MB, head 71.1 MB (about 4.7 against 48 KB a kept
  layout); results dropped, 63.3 against 60.5 MB; reading the certificate
  brings head to 64.5 MB. Both reviewers measured it. The memory is held
  while the caller holds the result; it does not grow across requests.
- **Introduced by this change:** yes (`1a7fabd3d`).
- **Suggested change:** one late-read strategy: keep the request and its
  captured scopes, and on first read lay out again under the ask and take
  that certificate, as `certificateOnRequest` does; delete
  `validatePositionedDrawing` if only the closure needs it. One
  `captureRenderScope()` then serves both sites instead of the three
  capture helpers.
- **How to confirm:** kept layouts over those 217 diagrams are no higher
  than the base; the late-read equality cases still pass.

Response: fixed in `efd01c0` and `0752541` (construct). A late read lays
the request out again under the ask, inside request-local caches, as
`certificateOnRequest` draws again. `validatePositionedDrawing` still draws
and validates every layout but keeps nothing. One `captureRenderScope()`
serves the three late reads. The closure is built in its own function: a
JSC closure shares its function's scope, and built inline it kept the
`FamilyLayoutResult` alive through the projection closure beside it.

heapUsed after GC, 205 real Flowchart/State diagrams (e9be4cde2 → head):
- kept, unread: 65.2 → 63.1 MB
- dropped, read: 64.1 → 67.3 MB
- kept, read: 65.3 → 68.5 MB

What kept layouts hold is 1.0 MB at both. The remainder survives dropping
the results. It is the second layout's compiled code (+746
FunctionCodeBlocks, +837 strings), bounded by work as at the base: the base
reaches 70.1 MB after laying the corpus out three times.

The agent-family-layouts test "a late read of a layout certificate" covers
six families: unread checks nothing; the late read checks once, lays out
once and equals an up-front ask. It fails at `e96230c57` (drawnAgain 0).

### R26-4 (minor): the drawn viewport is mended from the certificate's records, and the SVG change it makes is unrecorded

- **Where:** at `e96230c57`, `src/scene/paint-viewport.ts:31`, `:44-59`
  (`unobservedPaint`, `retainUnobservedPaint`, `drawnPaint`, the `leafKey`
  string surgery on `'.label.'`); `src/scene/direct-drawing.ts:185-215`;
  `src/scene/positioned.ts` (`positionedPaintRepair`).
- **Claim:** `inspectPaint` marks leaves the work allowance did not observe
  as conditional, which only the certificate needs; a WeakMap keyed by the
  inspection then marks them as paint again so the viewport includes them.
  Drawn geometry depends on certificate-only state and corrects for it.
  The correction is right (the base clipped paint past the allowance), but
  it changes SVG, which the branch describes as unchanged.
- **Evidence:** `basalt-viewport.test.ts`'s 100-edge-colour input: base
  viewBox `0 0 938.96875 6542.625` with the 200 px stroke clipped;
  `e96230c57` `-60 0 999 6960.9157653`. The stroked control is
  byte-identical. Generated input only; corpus digest unchanged.
- **Introduced by this change:** the SVG change, yes, and in the right
  direction; the clipping was already at the base.
- **Suggested change:** fold the envelope of every unconditional leaf into
  extrema as `inspectPaint` visits it, regardless of the bound, keep them
  with the `DirectDrawing`, and delete the side table and the `paints`
  parameter (as the Basalt writer does after R25-1); record the SVG change
  past the allowance in the batch's evidence.
- **How to confirm:** those names are gone from `src`; digest
  941988ad53012461; `basalt-viewport.test.ts` passes and its exhausted case
  fails at `e9be4cde2`.

Response: fixed in `03950cd` (construct). `inspectPaint` folds the
envelopes of every unconditional leaf into extrema as it visits them,
whatever the allowance observed. `DirectDrawing.extrema` sizes both the
written viewport and the certificate's (`emittedViewport`). Deleted:
`unobservedPaint`, `retainUnobservedPaint`, `drawnPaint`, the `leafKey`
surgery and the `paints` parameter. The SVG change is recorded in the
commit: e9be4cde2 `0 0 938.96875 6542.625` (clipped), now
`-60 0 999 6960.9157653`; the stroked control is byte-identical. The 822
records are equal to e9be4cde2.

After the merge of one-pass (decisions 55, 56, 59: the writer's allowance
and units deleted), the 100-colour input no longer spends the allowance on
either pipeline (no CHECK_BUDGET). Its
`basalt-viewport.test.ts` row keeps the viewBox assertions and still fails
at e9be4cde2. The writer's spent case gained the same assertion in
basalt-writer's "a very large drawing": 40,000 routed points with a 128px
stroke keep the small drawing's viewport.

Correction (`b6dc6d4`): `03950cd` left out leaves whose capture failed, which
are written all the same, so a Scene drawing that spent its allowance clipped
them again (e96230c held them). They are now in the extrema; only leaves of a
conditional or uncaptured group are left out. basalt-viewport's "once the
Scene drawing allowance is spent" covers it with a drawing not written by a
built-in producer (20,000 notes, then a 200px stroke past the canvas). It is
red at `cb5a228` and, by the same probe run outside the test, at e9be4cde2.
No author-written diagram spends this allowance through a built-in producer.

## Round 27, 25 December 2026, 13:35–14:10 UTC

Target: `basalt/kit-cutover` at `83c850699` against its merge base
`43afeac3b` (+359 / -96 lines of src in 18 files, plus website build
scripts): Swimlane and Agentflow Scenes drawn from their own retained rows,
one name for a part whose generated id an author took, the editor's chunk
naming, and owner decision 61 (an edited Swimlane, Agentflow or Class layout
handed back for drawing raises `GraphLayoutNotRetainedError`).

Three findings were proposed and all survived cross-examination; the
integrator reran R27-1's memory figures. Judged sound: no unedited layout
was refused in any sequence tried (another canvas, drawn twice, JSON read,
deep freeze, three looks); no Swimlane or Agentflow path reaches
`renderer.ts`; 1,412 of 1,440 surface rows over 45 real Swimlane and
Agentflow diagrams are identical to the base, the rest being the intended
part-id fix; chunk names are deterministic and cannot collide between the
two builds. The 1 KB gzip growth of the Flowchart and State lazy downloads
is `retained-layout.ts` merged into their topology chunk by the request
merger, never run by them. No repeated preparation was found behind the
`layoutMermaid` slowdown: one `prepareRouteDrawing` and one
`drawRouteScene` per layout.

### R27-1 (important): a kept Swimlane or Agentflow layout keeps the whole route model alive

- **Where:** at `83c850699`, `src/basalt/families/agentflow/layout.ts:27-28`
  (retains `read.state.drawing`, the `RouteDrawingInputs` built at
  `src/basalt/graph/route/model.ts:439-442`) and
  `src/basalt/families/swimlane/layout.ts:27-28` (retains the whole
  `createSwimlaneStorage` object), held through
  `src/basalt/graph/retained-drawing.ts:11-13` and
  `src/shared/retained-layout.ts:17-24`; `src/agent/public-family.ts:23`
  adds the hand-out copy.
- **Claim:** the retained object's `point`, `transferConstruction` and
  `withJournal` closures and its live geometry slab (checkpoint, undo,
  spatial index) keep the route model's scope reachable, while the drawing
  reads only the rows and the box, path and point columns. Every layout a
  host keeps holds far more than the layout.
- **Evidence (rerun by the integrator):** 100 layouts held after a full GC,
  internal `basaltLayout`, KB per layout, base then head: Agentflow 117.6
  then 275.9, Swimlane 88.3 then 142.8. Through the published
  `getFamily(id).layout`: Agentflow 157.5 then 339.2, Swimlane 120.3 then
  191.4 (the rest is the hand-out copy). A scratch drawing-only record
  (copied box and path columns, a point array, the row arrays) brought
  Agentflow to 151.8 with byte-identical strict and hand-drawn SVG.
  `layoutMermaid` and the corpus memory measure are unaffected: no layout
  cache exists, so the cost lands on hosts that keep layouts.
- **Introduced by this change:** yes (`53702f6a4`, `f007d8124`).
- **Suggested change:** `retainRouteDrawing` keeps a plain record of only
  what `prepareRouteDrawing` and `routeDrawingReads` read (row arrays,
  copied box, path and point columns, canvas size, `groupRoots`, title);
  narrow `RouteDrawingData['drawing']` to that type so no closure is held.
- **How to confirm:** the probe above reports about 150 KB or less for
  Agentflow; digest `941988ad53012461` and the strict and hand-drawn
  Swimlane and Agentflow SVGs unchanged.

Response: fixed in `cfdcd48` (kit-cutover). A kept layout holds only its drawing rows, not the route model. Integration machine, per kept layout after full GC: Swimlane 59.8 KB (base 45.8, with the fix undone 73.7), Agentflow 30.8 KB (base 21.4, undone 69.5); the rest is decision 61's hand-out copy and the kept rows.

### R27-2 (minor): a Class layout edited through a getter or Proxy is still drawn

- **Where:** `src/basalt/families/class/positioned.ts:21-22` and `:30-31`
  hand the host Basalt's own `attributes`, `methods`, `attributeBlocks` and
  `methodBlocks` arrays and `ClassMember` objects; `paint.ts:162,164` draws
  the same objects; the guard is `src/shared/retained-layout.ts:42`.
- **Claim:** the comparison and the drawing read the host's objects
  separately, so an enumerable getter or a Proxy in an array slot can show
  the original to the comparison and an edit to the drawing. Plain edits are
  refused as decision 61 intends. Swimlane and Agentflow share no mutable
  object with their rows (0 by identity; Class shares 8 for two classes).
  Output stays escaped; it needs a host that plants a stateful accessor.
- **Evidence (both reviewers):** `methods[0].isStatic = true` is refused;
  a getter on `methods[0].name` and `methods[0] = new Proxy(...)` are drawn
  with `data-id="member:Animal:EDITED"`.
- **Introduced by this change:** the sharing predates it (the base drew
  every in-place edit); `23be20ff2` adds a refusal that cannot close this
  while the rows stay reachable.
- **Suggested change:** `positionedClassView` copies the member arrays and
  member objects, as the route families' views do.
- **How to confirm:** add the Proxy case to the `describe.each` in
  `builtin-family-layout-backends.test.ts`: refused or drawn without
  `EDITED`; red at `83c850699`.

Response: fixed in `bd5822f` (kit-cutover). Over 12,440 getter/Proxy cases on the real Class, Swimlane and Agentflow diagrams, 0 edited layouts are drawn changed (base: 2,795); 704 refused, the rest identical to the unedited drawing.

### R27-3 (minor): the route families' group tags have a second Basalt spelling with its own escaping

- **Where:** `src/basalt/paint/scene-marks.ts` (new, 92 lines) re-spells
  the node, subgraph and edge-label group tags, the image placeholder, the
  icon group and the header band that `src/basalt/svg/graph-document.ts`
  (`:306`, `:320`, `:464-473`) writes through `attribute()`; it escapes with
  `escapeAttr` and `escapeDisplayAttr`.
- **Claim:** plan §4.5 has one writer and one escaping function. Strict
  layout safety and hand-drawn Swimlane and Agentflow bytes now come from
  `scene-marks.ts`, default bytes from the writer; the two agree today
  (every `<g>` open tag compared with `&`, `<b>`, quotes, a click link, an
  image and an icon) but nothing ties them. The base had the second spelling
  in `renderer.ts`, which still serves Flowchart and State, so the change
  moves it into Basalt rather than creating it. `scene-marks.ts` is about
  3.6 KB minified, most of the sync svg bundle's 1.9 KB gzip growth
  (not rechecked in cross-examination).
- **Introduced by this change:** moved, not created.
- **Suggested change:** one group-tag module that both the writer and
  `scene-marks.ts` call, using the writer's escaping.
- **How to confirm:** each of those tag spellings occurs once under
  `src/basalt`; G1 and the default, strict and hand-drawn Swimlane and
  Agentflow SVGs unchanged.

Response: fixed in `d35ac75` (kit-cutover). Both writers take their group tags from `src/basalt/svg/group-tags.ts`, so there is one spelling and one escaping.

## Round 28, 25 December 2026, 16:35–17:20 UTC

Target: `basalt/construct` at `2651a1359` against its merge base
`43afeac3b`, the fixes made since round 26 reviewed the lane at
`e96230c57`: R26-1 (a refusing ask on an output-cache hit), R26-3 (a late
certificate read lays the layout out again under request-local caches),
R26-4 (the drawn viewport folded as a direct drawing is inspected), and
owner decision 63 (`uncertifiedLayout` in graphical and layout receipts,
one `drawnLayoutWarnings` for MCP and the CLI).

Three findings were proposed and all survived cross-examination; the
integrator reran R28-1 and R28-2. Judged sound: no refusing ask draws a
refused layout through the cache, process order, the isolate or a late
read; `uncertifiedLayout` is identical across plain, asked, late-read and
layout receipts on 656 real diagrams and equals the certificate's
`geometry`; a late read's certificate is byte-equal to the base's; 168
built-in and edge cases in three styles give identical SVG, receipts and
layout JSON; no deleted test leaves a public contract unasserted.

### R28-1 (important, 0 real diagrams): hover-only paint widens the direct drawing's viewBox, so the direct and Scene paths disagree

- **Where:** at `2651a1359`, `src/scene/direct-drawing.ts:197-224`
  (`inspectPaint`'s `extend`, called at `:220` and `:224`), against
  `src/scene/paint-viewport.ts:35`, where `paintEnvelopeExtrema` skips
  `visibility: 'conditional'`. The pie hover target
  (`src/pie/renderer.ts:363`) is a leaf with `visibility: 'conditional'`
  and a wider emphasis stroke.
- **Claim:** the fold adds every primitive a leaf records and never reads
  its visibility; `b6dc6d44f` dropped the `fragment.conditional` guard,
  conflating a failed capture with conditional paint. The direct path
  counts hover-only paint, the Scene and sketch paths (Scene assertions,
  verify, strict) do not, so one input has two viewBoxes and two
  certificate viewports, and public SVG differs from the base.
- **Evidence (rerun by the integrator):** a pie with
  `pie.highlightSlice: hover`, `pieStrokeWidth: 40px`,
  `pieOuterStrokeWidth: 0px`, slices 50/30/20: `viewBox="-59 -39
  494.127773676 355"` at `2651a1359` and `03950cd7e`, `-57 -37
  488.560136789 351` at `43afeac3b`, at `efd01c0ee`, and with
  `AGENTIC_MERMAID_SCENE_ASSERTIONS=1` at every revision. At a 2 px stroke
  the viewBox is unchanged, so the digest cannot see it.
- **Introduced by this change:** yes, `03950cd7e` (bisected).
- **Suggested change:** fold only unconditional paint; keep a failed
  capture and conditional paint as separate flags, with one predicate that
  `extend` and `paintEnvelopeExtrema` both use.
- **How to confirm:** a row in `basalt-viewport.test.ts` rendering this pie
  with Scene assertions off and on: both viewBoxes equal the base's; red at
  `2651a1359`. Digest `941988ad53012461` unchanged.

Response: fixed (construct). `conditionalPaint(node, conditional,
groupOpacity)` in `src/scene/paint-viewport.ts` is the one predicate for
paint shown only in some state. The recorder sets a primitive's
`visibility` from it, or from a failed capture, now passed as its own
`uncaptured` flag (the recorded visibility is unchanged). `inspectPaint`
folds a leaf unless the predicate holds; a failed capture no longer
decides. A Scene inspection records no failed capture, so
`paintEnvelopeExtrema`'s visibility test is the same predicate. The pie
is `-57 -37 488.560136789 351` with Scene assertions off and on (it was
`-59 -39 494.127773676 355` off). The test is basalt-viewport's "hover-only
paint does not widen the viewBox", red at `2651a13`. The 822 records equal
`cb5a228` apart from the R26-2 `uncertifiedLayout` field on fail4#3, whose
SVG hash is unchanged.

### R28-2 (minor): a value written on a returned layout becomes its frozen receipt's certificate

- **Where:** `src/agent/core.ts:509-511`
  (`withLazyReceiptCertification(receipt, () =>
  renderedPaintCertification(familyLayout))`) and
  `src/scene/paint-certification.ts:76-77` (returns
  `layout.paintCertification` before the private table).
- **Claim:** with no regions, actions or debug, the returned layout is
  `familyLayout` itself, and the receipt's certificate is computed on first
  read from a caller-writable property. Writing one before the read makes
  the frozen receipt report it; a failed layout can read as passed. Only
  the caller's own receipt is affected.
- **Evidence (both reviewers; rerun by the integrator):** the 70-node,
  120 px-stroke source: after `c.layout.paintCertification = { status:
  'passed', issues: [] }`, `c.receipt.layoutCertification` is
  `{"status":"passed","issues":[]}` at `2651a1359`; at `43afeac3b` the same
  steps give the real failed certificate (the receipt was eager).
- **Introduced by this change:** yes, `1a7fabd3d` (decision 45), before
  round 26.
- **Suggested change:** the receipt reads only certificate state Basalt
  owns: a thunk returned by `positionResolvedFamilyArtifact`, or the
  private table before the own property.
- **How to confirm:** in the R26-3 late-read table of
  `agent-family-layouts.test.ts`, write `paintCertification` before the
  first read and expect the up-front certificate; red at `2651a1359`.

Response: fixed (construct). `retainedPaintCertification(layout)` reads only
the table Basalt fills (`renderedCertificates`), never the layout's own
`paintCertification`. `hasRetainedPaintCertification` replaces
`hasRenderedPaintCertification`. `layoutMermaidWithReceipt`'s receipt and
`enrichRenderedLayout`'s copy read them. `renderedPaintCertification` keeps
reading the own property first, for layouts a caller hands back (quality,
verify). The R26-3 late-read table now writes `{ status: 'passed', issues: []
}` on the returned layout before the first read, and still expects the
up-front certificate and one check: red at `97c315d` (the R28-1 commit on
`2651a13`; the forged value came back with 0 checks).

### R28-3 (minor): the "retained" drawing functions take a flag that makes them not retain

- **Where:** `src/scene/positioned.ts:40-41`, `:72`, `:85-87`, and
  `validatePositionedDrawing` at `:127` (`efd01c0ee`).
- **Claim:** `retainedDirectDrawing` and `retainedPositionedScene` gained
  `retain = false`, which skips only the final store: every unasked layout
  still registers an empty per-layout map, looks up a prior entry and
  records a `'miss'` cache observation, inflating miss counts. The split
  that matters is between drawing and memoising.
- **Evidence:** code read by both reviewers; no output effect.
- **Introduced by this change:** yes, `efd01c0ee`.
- **Suggested change:** uncached `drawPositionedDirect` and
  `lowerPositionedScene`, memoised by the `retained*` functions;
  `validatePositionedDrawing` calls the uncached ones; delete the flag.
- **How to confirm:** an unasked `layoutMermaidWithReceipt` records no
  `direct-drawing` or `positioned-scene` cache observation; `retain` is
  gone from `src`.

Response: fixed (construct). `lowerPositionedScene` and
`drawPositionedDirect` draw and keep nothing; `positionedDirectProducer`
chooses between them (observing the fallback, not the cache).
`retainedPositionedScene` and `retainedDirectDrawing` memoise them, and
`validatePositionedDrawing` calls the uncached ones after checking for a kept
drawing. The `retain` flag is gone from `src`. agent-family-layouts' late-read
table records no `direct-drawing` or `positioned-scene` cache observation
before the read (the Scene path, as the test preload turns Scene assertions
on). A subprocess case with them off sees only the read's own `miss`. Both are
red at `27623ce`: `direct-drawing bypass`, `positioned-scene miss`, and a
second `direct-drawing miss`.

## Round 30 — 2026-12-25 — Swimlane placement plus the direct-render port

Target: a combined candidate, 905c9c204 (basalt-backend 290d0115a, merged with
`basalt/swimlane-placement` d1df25a4c, then `basalt/construct` 44520cae4, the
owner's direct-render lab merged under decision 69; src tree d8ff39044).
Base: 290d0115a. Reviewers found no output difference: SVG, receipts, layout
JSON, strict, looks, ASCII and `verify` byte-identical over 656 real diagrams,
hostile and generated inputs (956 and 669 inputs, 600 random label sets, 145
parser and source edge cases). Neither reproduced the heap rise to 4.1 KB per
render, nor found the cause of the ~1% slower repeat renders of other families.
All four findings are second copies the lab adds as fast paths; none changes
output today, and which part of the lab's first-render gain each carries is not
measured.

### R30-1. Important. The request receipt's character budget is kept twice, and a second source snapshot adds freezing

- Where: `src/render-contract.ts` `GRAPH_RECEIPT_FIELDS`, `rememberGraphReceiptFields`, `graphDigest` (1273-1303), the two branches at 2222-2262, and `normalizedSourceSnapshot` (1688-1709); `EMPTY_BASE` in `src/mermaid-source.ts`.
- Claim: every part of the receipt is already admitted (options, normalized source, appearance digest, capability decision; source length checked at 2184), so `admittedRequestReceipt`'s walk only checks the combined character limit. The lab keeps that walk for every family and, for Flowchart and State SVG, caches its result per appearance context with a remaining budget derived from it, resting on the claim that only the two source strings vary. `normalizedSourceSnapshot` is a second, cheaper `immutableSnapshot` for the same two families: `freezeSnapshot(` calls in non-test src outside `src/basalt` go from 4 to 13, `Object.freeze(` from 688 to 691. Plan §4.5 and decision 8 remove both kinds.
- Evidence: the limit's boundary is equal on both revisions (Flowchart renders at a 1,995,003-character comment and fails at 1,995,004 with the same `DiagramWorkLimitError`; Sequence 1,994,972 / 1,994,973), so the copy does not diverge today. Counts by `git grep` at both revisions (checked by the integrator). Introduced by `5284dac3e`.
- Suggested change: charge the receipt's non-source text once when the appearance context is resolved, check `sourceCharacters + that` against the limit for every family, and delete the internal receipt walks, `GRAPH_RECEIPT_FIELDS` and `normalizedSourceSnapshot`.
- How to confirm: no hits for the two names; `freezeSnapshot(` back to 4 outside `src/basalt`; request digests unchanged over the corpus; the boundary above unchanged for Flowchart and one other family.

Response: fixed (construct, in `d48279711`). The receipt's non-source text is charged once per appearance context and `sourceCharacters` plus that share is checked for every family; `GRAPH_RECEIPT_FIELDS`, `normalizedSourceSnapshot` and the internal receipt walk are gone, and `freezeSnapshot(` outside `src/basalt` is back to 4. The fix left a narrower gap in the node limit, recorded as R31-1.

### R30-2. Important. A second source reader and parser front end for Flowchart and State, with no test tying it to the general one

- Where: `src/mermaid-source.ts` `plainGraphRows` and `directGraphSource` (641-695) and their dispatch (729-734); `src/parser.ts` 157-165 (`coalesceStatementLines` shortcut) and 1503-1515 (`A-->B` regex in `parseEdgeLine`); `src/flowchart-lexer.ts` `closedRow` (660-699), 846, 881.
- Claim: `directGraphSource` is a second producer of the normalized source for two families, kept equal to `normalizeSource` by hand. `plainGraphRows` runs a regex and a whole-text `split('\n')` before reading the header, on the first render of every family, and the result is discarded for all but Flowchart and State. A wholly independent Flowchart's rows are walked twice (normalization's `flowchartStatementEnds`, then `coalesceStatementLines`); otherwise `coalesceFlowchartLines` then calls `closedRow` per row, a third walk. No test names `independentFlowchartRows`, `directGraphSource` or `plainGraphRows`. None of this is in `src/basalt`, so no cutover deletes it. (Cross-examination: the shortcuts inside `normalizeSource`, `extractInitDirectives` and `coalesceFlowchartLines` serve other inputs, so they are layered fast paths, not dead copies.)
- Evidence: 0 differences over 656 real diagrams plus 22 normalization edge cases, 4,270 parse inputs and 103 parser edge cases; 95 of the 170 real flowcharts pass `independentFlowchartRows`. A 40-render flowchart-50 profile shows no front-end function above 0.5%. Introduced by `5284dac3e`, `2b7fb661f`, `ed28e5b12`.
- Suggested change: time each fast path alone; keep one only where it carries a measured share of the gain, with a property test equating it to the general path; otherwise delete it (or compute the row classification once in normalization and hand it to the parser).
- How to confirm: per-piece timing on the timing machine; corpus digest unchanged; `closedRow` calls per render at most the row count.

Response: fixed (construct, in `d48279711`) by deletion. Each of the five fast paths was timed alone, none beyond the A/A band (together 2.5% [0.25, 4.84]); all five are deleted, so Flowchart and State read and parse through the general front end only. The integration machine measures the merged head at 0.957 of the pre-port base on first render and 0.806 on repeats.

### R30-3. Minor. The caption mask rule and the fitted-text writer each have a second copy

- Where: `src/layout/label-seat.ts` `fixedCaptionQueries` (58-96, `hitsShaft`) beside `captionGeometryMasksLine` (39-47) and the pill loop in `route-finishing.ts` 842-848; `src/basalt/svg/continuous-text.ts` `writeContinuousText` beside `renderMultilineText` and `writtenPreparedTextBounds`.
- Claim: the compiled caption query restates the knockout rule (`labelHaloRectangle(pill, halo + stroke/2)`, invisible peers skipped, each segment tested), and is chosen by `ownsInputs()`. `writeContinuousText` restates the fitted-line `data-literal-text`/`xml:space` rules and band arithmetic for ASCII, unfragmented text. Each pair is kept equal by hand. (The trunk part of the reviewer's claim was refuted: `fixedTrunkTest` and `sharedTrunkGeometryConflict` share `visitSharedRuns`.)
- Evidence: byte-identical output over 956 inputs; line-by-line reading by both reviewers. Introduced by `fe6cffc18`, `b6433b653`.
- Suggested change: one implementation of each: the compiled query built per call for borrowed inputs, and the continuous writer as the common-case body of the one text writer, not a gate before it.
- How to confirm: one definition each; corpus digest unchanged.

Response: fixed (construct, in `d48279711`) with R30-2: the second copies of the caption mask rule and the fitted-text writer went with the deleted fast paths.

### R30-4. Minor. `placeLinearRanks` equals ELK on everything it accepts, but no test holds it

- Where: `src/basalt/graph/place/linear.ts:15`, called at `src/basalt/graph/production.ts:127`.
- Claim: it places one-node-per-rank chains without ELK (35 of the 217 real Flowchart and State diagrams) by copying kernel conventions (`Math.ceil(width)/2` and `(Math.ceil(height)+1)/2` caption offsets, the 40 px padding, `2 × edgeNode ≤ nodeNodeBetweenLayers`). A kernel change would move every other graph and leave these chains on the old geometry, and no test would notice.
- Evidence: both reviewers ran a differential: 680 and 839 accepted placements, 0 differing (semantic placement and raw slab). Its acceptance test rejects every input either reviewer found it should. No committed test names it. Introduced by `1b2d66d11`.
- Suggested change: a property test at the placement boundary: whenever `placeLinearRanks(t, owners)` is defined it equals `placeGraph(t, owners)`; sweep direction, node and caption size around the breadth limit, and `rankSpacing` in {31, 32, 33, 4096, 5000}.
- How to confirm: perturbing a caption offset in `linear.ts` fails the test.

Response: fixed (construct, in `d48279711`). A property test in `basalt-place.test.ts` compares `placeLinearRanks` with ELK on generated chains it accepts; it fails on three deliberate perturbations of the placer.

## Round 31 — 2026-12-26 — the ER cutover and the round-30 fixes

Targets, each against 290d0115a: the ER cutover, `basalt/kit-cutover`
a179fd2cf; and the round-30 fixes on the direct-render port,
`basalt/construct` d16a26794..d48279711. The ER cutover changes no output: 690
ER sources (440 from tests, docs and eval, 250 generated) over 15 surfaces
match the base, except the cutover's own regression source, on which the base
is not deterministic even in one fresh process (a certificate-asked receipt
throws "rendering is not deterministic") and the candidate is stable; the
lane's attribution to the deleted layout moving shared shape-profile points
holds. Every entry (sync, async, lazy chunk, preview worker, verify, ASCII)
loads ER's Basalt layout and none reaches a deleted module. The five R30-2/3
deletions fall back to the general path with no guard lost; the R30-4 test is
sound. Both reviewers found R31-1 independently.

### R31-1. Minor. The receipt's node limit now excludes the receipt's own parts, so about 48 more caller nodes pass

- Where: `src/render-contract.ts` at d48279711: `receiptCharacters` (1264), `admittedOutputOptions` (1279-1290), the appearance context's share (2088-2095) and the request's spelled-out key lengths (2208-2219).
- Claim: R30-1 charges the internal receipt parts by characters only and admits `{ outputOptions }` on a fresh budget, so the whole-receipt node and value totals (`FAMILY_DATA_MAX_NODES`, `JSON_CONFIG_ADMISSION_LIMITS.maxNodes`) no longer count the ~48 internal nodes. The budget is also a hand-written sum of key names that must match the receipt literal built lazily at 2224-2241: one hand-kept copy of the admission rule replaced by another. Separately (already at the base), the `/aggregate limit/` test at 1284 also matches the node message, so a node overflow is reported as `DiagramWorkLimitError('sourceCharacters')`.
- Evidence: `layoutMermaidWithReceipt('flowchart TD\nA-->B', { regions })` with nested arrays of `{}` or `0`: base (290d0115a and d16a26794) last accepts 99,924 and rejects 99,925 with `JsonConfigAdmissionError … $.outputOptions.regions[24][3924] exceeds the aggregate 100000-node limit`; d48279711 accepts up to 99,972. The character boundary is identical on both. Introduced by `1712443e4`.
- Suggested change: admit `outputOptions` with a budget seeded from the totals the context already recorded (characters, nodes, values), so the walk enforces every aggregate limit; compute the internal share from the receipt object (the literal less its two source strings), not from key names, and delete the spelled-out sums; narrow the regex to the character message.
- How to confirm: a row in `diagram-work-limits.test.ts`'s layout-limit table: regions of 99,925 leaves refused with the `$.outputOptions…` node error (fails at d48279711), and 100,500 reported as a node error, not `sourceCharacters`.

Response: fixed in 8be88c018 (merged with the decision-71/78 batch, c6eeb4926): output options are admitted inside the whole receipt's budget, seeded from the totals the context recorded; the boundary matches 290d0115a (99,924 nodes accepted, 99,925 refused, round 34).

### R31-2. Minor. ER's painter keeps the deleted pipeline's fallback caption search, which no input reaches

- Where: `src/basalt/families/er/paint.ts:122` (`retainedErRelationshipLabels(diagram) ?? separateRelationshipLabels(...)`); `src/basalt/families/er/labels.ts` 68-111 (`positionedErCaptionScene`, `retainedErRelationshipLabels`, `separateRelationshipLabels`); `src/er/types.ts:109` (`labelPlacement?: 'shaft-aware'`, documented as the removed backend's); `src/positioned-views/er.ts:21`.
- Claim: ER has one caption producer, `finalizeErCaptions`, which writes a final centre for every labelled route of two or more points (the search stores a centre even for a failed seat, and every step that clears one finalizes again). The layout projection throws `ER_LABEL_LAYOUT_MISSING` on a missing centre; paint, for the same state, silently re-runs the old search with `shaftAware = false`. Two surfaces, opposite policies, in a branch that cannot run. The fallback, `labelPlacement` and the positioned caption scene now serve only `er-label-reservations.test.ts` (which builds `labelPlacement` by hand and asserts it undefined at 104) and `er-subgraph-tolerance.test.ts`. Already present at 290d0115a; the cutover is where it should go.
- Evidence: 4,610 successful renders of 690 ER sources in seven ways (SVG, hand-drawn, strict safety, strict security, compact, layout JSON with regions and actions, `verify`): `retainedErRelationshipLabels` called 4,686 times, undefined 0 times; `separateRelationshipLabels` reached 0 times. 269 layouts (22 real, 247 generated): every labelled route has a final centre. No public API hands paint a caller's layout. No non-test caller besides paint.ts:122; no writer of `labelPlacement` in src.
- Suggested change: paint reads `finalLabelPosition` as the projection does and treats a missing centre as `ER_LABEL_LAYOUT_MISSING`; delete `separateRelationshipLabels`, `positionedErCaptionScene`, `retainedErRelationshipLabels` and `labelPlacement`; point the two tests at `placeRelationshipLabels` or the layout.
- How to confirm: `git grep separateRelationshipLabels labelPlacement` finds nothing in src; the ER corpus SVG digest is unchanged.

Response: fixed on `basalt/kit-cutover` b15ea780f, merged with ER's cutover (26 December). Projection, paint and layout finishing read the centre through `finalErCaption` and refuse a missing one as `ER_LABEL_LAYOUT_MISSING`; the fallback search and `labelPlacement` are deleted. Outputs identical on 26 real and 250 generated ER diagrams (2,920 rows).

## Round 32 — 2026-12-26: batch 6 (`basalt/batch-6` cfae917c5 against d48279711) and the ER caption fix (b15ea780f against a179fd2cf)

Reviewer A (correctness and safety): no findings. PNG chunk CRCs equal `zlib.crc32` and PNG bytes are identical across the two revisions; the worker strips the certificate only from PNG receipts and nothing reads a PNG receipt's certificate; ER output identical on 690 sources over 15 surfaces with no cross-render leak. Reviewer B: two minor findings, both confirmed in cross-examination and by the integrator's check.

### R32-1. Minor. The biased first-render harness and its recipe remain beside the panel that replaces them

- Where: `eval/basalt/first-render.ts` (arms at 10-14 and 38-42) and `eval/basalt/DIRECT-RENDER.md` 34-49, beside `eval/basalt/probe/first-render-panel.ts`.
- Claim: both measure first-render thread CPU on the same 217 diagrams with the same seeded shuffle and Pele peer. The recipe copies `base/dist` to `aa` and loads base twice beside one copy of the trial, the design `docs/project/basalt-perf-programme.md` row 6 shows reads a change that does nothing about 5% slow (1.056/1.064 against twins 0.997-1.002); the base/aa control cannot reveal it, since both copies share the discount. Nothing marks the recipe historical, so following it reproduces the bias.
- Evidence: `DIRECT-RENDER.md:35` (`cp -R "$lab/base/dist" ... "$lab/aa"`), `:42-44` (five paths into one process). No other caller of `first-render.ts`; `first-render-check.ts` is the output check and stays. Introduced by `66faca0f9`/`9bd37ba46` (merged at d48279711); batch 6 added the replacement without removing them.
- Suggested change: delete `eval/basalt/first-render.ts`; point the recipe at `first-render-panel.ts build` / `run` (twins by default), or mark the section historical with its recorded revision.
- How to confirm: `git grep -n "first-render.ts" -- eval docs` finds only historical rows; the remaining harness refuses an uneven arm set.

Response: fixed (integrator, after batch 6). `eval/basalt/first-render.ts` is deleted; the recipe in `eval/basalt/DIRECT-RENDER.md` builds with `first-render-panel.ts` and runs base, trial and Pele through it (twin copies by default), and says that figures from the old recipe before 26 December carry the lone-arm bias.

### R32-2. Minor. ER layout finishing reads back and re-checks caption centres it has just written

- Where: `src/basalt/families/er/route.ts` at b15ea780f: `finalizeErCaptions` (1366-1374), `erCaptionCentres` (1389-1397), and the paired calls at 1503-1504, 1675-1676, 1694-1695.
- Claim: `finalizeErCaptions` holds the search's `positions`, copies them into the layout's `'final'` anchors and returns only `failed`; each call is followed by `erCaptionCentres`, which rebuilds the same map through `finalErCaption` and re-checks existence and finiteness. The read-back is exact (Float64Array slab columns) and its throw cannot fire for a labelled route, since `placeRelationshipLabels` sets a centre for every labelled route of two or more points. This is the producer re-validating its own output (plan §4.5). Projection and paint keeping `finalErCaption` is the single policy R31-2 asked for and stays.
- Evidence: read at b15ea780f (`labels.ts` 158-258, `route.ts`); 690 ER sources over 15 surfaces show no difference against a179fd2cf and no `ER_LABEL_LAYOUT_MISSING`. Already present at 290d0115a as `retainedErCaptions(...) ?? fallback`; b15ea780f replaced the fallback with a throw rather than removing the round trip.
- Suggested change: return `positions` from `finalizeErCaptions` (or write and return them), set `labels` from it, delete `erCaptionCentres`.
- How to confirm: `git grep erCaptionCentres` finds nothing; ER corpus digests (SVG, layout JSON, verify, ASCII) unchanged over the 26 real and 250 generated diagrams.

Response: fixed on `basalt/kit-cutover` 18b45a407, merged with ER's cutover (26 December). The step that settles caption centres returns them; the read-back and re-check are deleted. Outputs unchanged.

## Round 33 — 2026-12-26: batch 7 (`basalt/batch-7` fa473318b against 439521def) and Venn stroke units (e7f916ec9)

Reviewer A (correctness and safety): no findings. 669 real diagrams and hostile cases over 19 surfaces each, identical to base with no cross-render leak; option order across 8 families and 14 option sets identical; late certificate reads under another measurement profile identical; Venn bare values now read as their quoted forms (the 1,000,000-unit bound still applies). Reviewer B: two minor findings, both confirmed in cross-examination and by the integrator's check.

### R33-1. Minor. Deferred certificate records have no deferred reader, so the direct drawing keeps two ways to compute the same extrema

- Where: `src/scene/direct-drawing.ts` at fa473318b: `paintExtrema` (236-260), the `certified` branch and `get paint()` getter with `capturedTextMeasurement` (443-460), `inspectPaint`'s own extrema fold (197-225); `src/text-measurement-profile.ts:127-131`; `src/scene/positioned.ts:93`.
- Claim: an uncertified drawing defers its certificate records behind a getter; a certified one builds them at once, so the extrema come from two walks that must agree. No public entry reads `paint` later from an uncertified drawing: late receipt and layout certificates lay out and draw again with the certificate asked; strict and verify use the Scene adapter. The only reader is `layoutMermaid` with `debug: true` (`src/agent/family-layouts.ts:142`), which draws uncertified and reads `paint` in the same call. The captured-measurement closure serves no deferred caller.
- Evidence: counters over 669 real diagrams and hostile cases on every public surface: deferred builds 0 everywhere except layout debug (656, all from `positionedPaintCertification` in the same call); immediate builds 402 under `certify: true`, late receipt reads and `withCertificationAsked`, 656 for late layout certificates. Both folds use the same bounds helpers; output identical on every surface. Introduced by c8e4c49aa.
- Suggested change: keep one mode. Either always defer (delete the `certified` parameter and `inspectPaint`'s extrema fold), or draw debug with `certified: true` passed directly (not via the process-wide `withCertificationAsked`) and delete the getter and `capturedTextMeasurement`.
- How to confirm: `git grep capturedTextMeasurement` finds nothing, or `drawDirect` has no `certified` parameter; debug layout JSON and certificates byte-equal over the corpus.

Response: fixed in 49cc10182: a direct drawing builds its certificate records only when they are asked for (a `certified` flag; layout debug asks directly, not through the process-wide flag); the deferred getter and `capturedTextMeasurement` are deleted. Always-defer was measured first and made `certify: true` 1.25% slower, so it was not taken; two extrema folds remain, one per mode, held equal by crisp-drawing.test.ts.

### R33-2. Minor. The default shell's stylesheet and scope template are split across two module singletons, a flag and two equality guards

- Where: `src/basalt/svg/common-header.ts:12-37` (`CommonHeader.default`, `defaultScoping`, `defaultShellScoping`), `src/basalt/svg/document.ts:20-21,62` (`scoped` and the `css === header.css` guard), `src/basalt/svg/graph-document.ts:558-559`, `src/theme.ts:848-857` (`commonColorPhaseKey` reads the shell singleton), 1006-1042, and the positional `rootStyle` parameter at 446/476.
- Claim: the phased default stylesheet is a constant (default palette with the shell's two constant contexts), yet its scope template lives in a second singleton found on the first render and re-checked by string equality on every render; the colour-phase key reads a third piece of state that exists only once `commonHeader` has run. `defaultShellScoping`'s equality check only re-checks that constant, and the guard in `writeSvgDocument` matters only when shadow CSS is namespaced, which the default shell (shadow off) never has. About 100 lines over 6 files for about 0.6% of a small render (inclusive profile of flowchart-7: commonHeader 0.41→0.10%, writeSvgDocument 0.78→0.52%, colour phase 0.19→0.10%, scopeCss 0.15→0%).
- Evidence: read and profiled at fa473318b; output identical over the corpus and the option-order probe. Introduced by 1b3b22e11.
- Suggested change: compute the phased default stylesheet and its scope template once with the default shell (in `common-header.ts`, so `theme.ts` need not import the scoper) and carry them on it; pass the template straight through; delete `defaultScoping`, `defaultShellScoping`, `CommonHeader.default` and both guards. The colour-phase shortcut can go only if the body's resolver is also carried on the shell.
- How to confirm: `git grep -n "defaultShellScoping\|readonly default:"` finds nothing; SVG digests unchanged over the 34 look/option/theme cells; `property-svg-style-scope.test.ts` passes.

Response: fixed in 6b2878e26: the phased default stylesheet and its scope template are computed once with the default shell and carried on its header; `defaultScoping`, `defaultShellScoping`, `CommonHeader.default` and both equality guards are deleted. The colour-phase key shortcut stays: 320 direct drawings use it.

## Round 34 — 2026-12-26: the decision-71/78 batch (`basalt/construct` c6eeb4926 against basalt-backend 6d0a59d10)

Unintegrated rewrite lane: Basalt serves every Flowchart/State consumer, the old painter and layout are deleted (non-test src +542/−4074), and G1a, G1b and the heap gate take their baseline from a fetched clone of 5ba757a3d. Reviewer A: output identical to base over 669 real diagrams and hostile cases on 19 surfaces, 520 hostile-character cells, 216 option cells and PNG, except R34-4; no cross-render leak; mutation of every public result changes no later render; the R31-1 boundary holds; nothing live reaches a deleted module; in CI the reference fetch cannot be skipped. Reviewer B: no newly unreachable file, memory unchanged (heap after GC 60.9 MB against 60.7-60.9). Five findings, all confirmed in cross-examination and by the integrator's check.

### R34-1. Important. The old layout's positioned-graph route adapters survive with only test callers

- Where (c6eeb4926): `src/route-contracts.ts` `applyRouteContracts` (68-118), `containerRepairGeometry` (1016); `src/layout/route-feedback.ts` `tightenOuterFeedback` (26), `shortenFeedbackRoute` (312); `src/layout/route-self-loops.ts` `createSelfLoopRouter` (33), `sourceSelfLoopRead` (76); `src/layout/route-lanes.ts` `directLaneBlockers` (217), `zLabelSlots` (402), `routeThroughNode` (582), `straightLaneFor` (878); `src/layout/route-neighborhood.ts` except `packedBounds`; `src/route-finishing.ts` `repairLabelsOnSharedTrunks` (377), `settleGraphEdgeLabels` (719), `seatClippedGraphCaptions` (729), `frameCrossingSignature` (1350), the positioned `closeRouteContracts` (1629); also `bundle-routes.ts` 60/64, `state-note-connector.ts:63`, `layout/passes/shared.ts:50`, `basalt/graph/place/setup.ts:929`. Two deleted modules remain as tracked empty files: `src/layout/route-crossings.ts`, `src/layout/positioned-final-read.ts`.
- Claim: `layout-engine.ts` was these adapters' only product caller; after 64db9088b only tests reach them, the adapters "that keep both paths alive" that plan §4.5 rules out. `ctx.routeIndex` is set only in `applyRouteContracts` (route-contracts.ts:89), so the branches reading it (route-lanes.ts:61-62, route-geometry.ts:606, route-marker-clearance.ts:314) never run in product. `route-contracts.test.ts`, `layout-pass.test.ts`, `basalt-route*.test.ts` still drive the adapters on hand-built positioned graphs, contrary to 64db9088b's message ("Tests that read the old layout now read Basalt"). No Open-transitions entry. The tests partly exercise the live shared core (`applyRouteContractGeometry`), through lane callbacks Basalt does not use, so they must move to Basalt's producer before the adapters go.
- Evidence: esbuild tree-shaken bundles of all 27 package entries at both revisions: about 284 source lines alive at 6d0a59d10 are dead at c6eeb4926 (per-file reached bytes fall, e.g. route-neighborhood 2,848→1,072); `git grep -w` finds no non-test caller. No payload cost; about 300 source lines and a second adapter. Introduced by 64db9088b.
- Suggested change: port the route tests to Basalt's route storage (or keep a positioned adapter only under `src/__tests__/helpers` as an oracle), then delete the wrappers, `route-neighborhood.ts` (move `packedBounds` to its user), `routeIndex` and its branches, and the two empty files; record a TODO Open transition if any of it is deferred.
- How to confirm: `git grep -nw "applyRouteContracts(\|routeNeighborhood\|repairLabelsOnSharedTrunks" -- src ':!src/__tests__'` finds nothing; no function newly dead against 6d0a59d10; digest unchanged; the ported tests fail when a Basalt route stage is removed.

Response: fixed in `c12e4c1bf` (route neighborhood index and the last positioned-only helpers deleted; route tests on Basalt storage), with the leftovers R36-2 found removed in `a96f0e22d`; integrated in batch 10.

### R34-2. Minor. Flowchart and State hooks now refuse an edited layout; the CHANGELOG and the test table leave both out

- Where: `src/svg-family-hooks/flowchart.ts:25-27`, `state.ts:23-25` (`lowerScene` is `basaltDrawing`: `drawRetainedRoute` then `retainedRows`); `CHANGELOG.md:80` names only Class, Swimlane and Agentflow; `src/__tests__/builtin-family-layout-backends.test.ts:79-83` has rows for swimlane, agentflow and class only.
- Claim: at 6d0a59d10 a host editing `getFamily('flowchart'|'state').layout`'s result in place, or shallow-copying it, had the edit drawn; at c6eeb4926 every such edit throws `GRAPH_LAYOUT_NOT_RETAINED`. Decisions 61 and 71 approve the refusal; decision 61 requires a CHANGELOG breaking-change entry, which is missing, and the contract has no test for these families.
- Evidence: in-place edits drawn at base on 145/153 Flowchart and 186/192 State probes, all refused at the candidate; shallow copy drawn at base, refused at the candidate; `structuredClone` refused at both. The refusal itself is sound (a Proxy edit hiding from the comparison draws nothing; vandalising a handed-out layout leaves later renders unchanged). Introduced by 258a8dca8.
- Suggested change: CHANGELOG "Class, Flowchart, State, Swimlane or Agentflow"; flowchart and state rows (nodes, edges, groups, title, State notes) in the table.
- How to confirm: the new rows fail at 6d0a59d10 and pass at c6eeb4926.

Response: fixed in `5dac3297c` (CHANGELOG names Flowchart and State; test rows added); integrated in batch 10.

### R34-3. Minor. `reference.ts` accepts an edited checkout and a path inside the repository

- Where: `eval/basalt/reference.ts` :33-35 (guard accepts any relative path starting with `..`, e.g. `<repo>/..x`; no realpath), :40-44 (`BASALT_REFERENCE_ROOT` never checked against the repository), :63-64 (only `HEAD` checked), :12 (comment says CI caches the directory by revision, contrary to decision 78 and `ci.yml`); `ci.yml` G1b step (`--root "$(…)"`).
- Claim: a reused clone at 5ba757a3d with edited files is silently used as the G1a/G1b/heap baseline, and the clone can be put inside the repository the guard protects. In the G1b CI step a failed fetch becomes `--root ""`, so g1b.ts reports "both arms ran the same pipeline" instead of the fetch error (the error is still printed and the step fails, so nothing passes silently). Local runs only for the first two; CI uses fresh runners.
- Evidence: an appended line in the clone's `src/layout-engine.ts` leaves `reference.ts` exiting 0 with the same root; `BASALT_REFERENCE_CACHE=<wt>/..cachedir` returns a root inside the worktree. Introduced by 30ce9a2db.
- Suggested change: refuse or rebuild a clone whose `git status --porcelain --untracked-files=no` is not empty; check the final root against the repository after realpath on both, rejecting `..x`-style names; give `ref=$(bun eval/basalt/reference.ts)` its own line in `ci.yml`; fix the comment.
- How to confirm: the edited-clone and `<repo>/..x` cases throw; a clean clone still returns its root; a planted fetch failure in the G1b step reports the fetch error.

Response: fixed in `ae6e1e49e` (an edited or misplaced reference checkout is refused; built atomically); integrated in batch 10.

### R34-4. Minor. Strict and sketch-look Flowchart SVG no longer duplicates a made id an author took; changed bytes unrecorded and untested

- Where: `src/basalt/graph/retained-drawing.ts`, `src/basalt/paint/scene-marks.ts`; tests `builtin-family-layout-backends.test.ts:146-155` (swimlane, agentflow only), `basalt-writer.test.ts:151-184` (default writer only).
- Claim: with `layoutSafety: 'strict'`, hand-drawn or blueprint, the old painter wrote the same `data-id` twice when an author's id equals a made id (`node-shape:A --> A`, `A node-shape:A@--> B`, `group-rect:S`); the candidate writes `…(part)` as the default SVG already did. A fix of a base defect (expected under R21-1's response), but these bytes changed on hostile input with no record and no test for Flowchart.
- Evidence: duplicates in all three looks at 6d0a59d10, none at c6eeb4926; plain sources byte-identical in all modes; over 669 real diagrams the only differences are these hostile ids.
- Suggested change: a flowchart row (and a `group-rect:S` case) in the `(part)` table under strict and hand-drawn; a line in the progress record.
- How to confirm: the row fails at 6d0a59d10 and passes at c6eeb4926.

Response: fixed in `23f7552ba` (the changed bytes recorded; strict and sketch SVG tested to name a taken made id once); integrated in batch 10.

### R34-5. Minor. `orderPlacementConcurrencyRegions` moved with its two-caller generic interface for one caller

- Where: `src/basalt/graph/route/concurrency-regions.ts:4-13` (`ConcurrencyRegionAccess<Node, Edge>`, 8 callbacks); `src/basalt/graph/route/prepare.ts:60-84`, the only caller.
- Claim: the function was generic for the old layout (`ElkNode`) and Basalt; with one caller left it keeps the interface, and the adapter converts integer handles to string ids and allocates `ends`/`ports` arrays on every call; the comment at prepare.ts:60-63 cites the deleted producer and JSON subtree.
- Evidence: 64db9088b copies it verbatim from layout-engine.ts; one importer. Speed effect negligible (State concurrency regions only). Introduced by this change.
- Suggested change: write it over placement and state with integer sets; drop the interface and adapter; fix the comment.
- How to confirm: State SVG and layout-JSON digests unchanged; concurrency-region tests pass; `git grep ConcurrencyRegionAccess` finds nothing.

Response: fixed in `29791a93f` (State concurrency regions ordered over Basalt placement directly, the generic interface removed); integrated in batch 10.

## Round 35 — 2026-12-26: ER's cutover (`basalt/kit-cutover` 4d5348658 against basalt-backend 029a6b66c), style admission (2882a2a2f) and the route observer (e29ec151d)

Unintegrated lane: ER's Basalt layout becomes the only ER layout (non-test src +1,496/−4,281). Reviewer A (correctness and safety): no findings. The 26 real ER diagrams plus hand-made cases in three looks, cold and warm, and ASCII (128 outputs) match base on both of base's ER engines; 250 generated ER diagrams match and are deterministic; 200 self-related frames draw or are refused, never crash, in either order; editing every returned receipt, layout and verify result changes no later render (61 diagrams); every re-check style admission removes has its admission upstream. Reviewer B (design, size and speed): four minor findings, all confirmed in cross-examination and by the integrator's check. R31-2 and R32-2 are fixed on the branch.

### R35-1. Minor. In the lazy browser build, ER runs a full placement before each on-demand module it needs is found missing

- Where: `src/basalt/families/er/index.ts:38-39` (`placeEr`, then `extractErLayout`); `route.ts:192` (`deriveErFrames` reached after placement); `frames.lazy.ts:14`; `frames.ts` imports `arches.ts`; replay loop in `src/browser-lazy/render-core.ts:43-71`.
- Claim: the frames, arches and detours stand-ins are reached only after a full placement (including the ELK solve), and each throw replays the render. Whether a diagram has a subgraph or a self-relationship is known at admission. A first render therefore places up to four times where one is needed.
- Evidence: a Bun plugin reproducing the build's redirects counted `placeEr` runs on first render: plain 2 (1 full), one subgraph 3 (2 full), a self-related card 3, subgraph plus self-relationship 4, subgraph with a self-related frame and nested frames 5 (4 full). A second render of the same source adds none; lazy and eager SVG are equal (e6e4d9285c2e93d0). 6 of the 26 real ER diagrams have subgraphs; `placeEr` is 20.8% of a real ER render. Introduced by 001a281a0.
- Suggested change: before `placeEr`, demand frames when `diagram.groups.length > 0` and arches when any relationship relates a subject to itself; keep `detours.ts` (not predictable from the source) in the ER chunk or accept its replay.
- How to confirm: the same harness counts 2 `placeEr` runs (one stopped at ELK) for each source above; the build gate's ER replay checks pass.

Response: fixed on `basalt/kit-cutover` b0785dd65, merged with ER's cutover (26 December). The lazy build requests ER's frame and arch modules before placement; a diagram that needs detours still places three times on a lazy first render, since detours are known only after routing. 3,513 lazy and eager outputs equal; 0 of 660 packed-build diagrams differ.

### R35-2. Minor. ER reads a card's border width from the authored string at eight sites, and writes the frame ink rule three times

- Where: `Number.parseFloat(...['stroke-width'])` then "finite and > 0, else `nodeLineWidth`" at `src/basalt/families/er/route.ts:98`, `:358`, `:679`, `detours.ts:29`, `arches.ts:264`, `frames.ts:287`, `labels.ts:53`, `paint.ts:183`; frame ink (header band and four 0.75 border strips) at `labels.ts:57-62`, `route.ts:362-371`, `arches.ts:270`.
- Claim: decision 81 asks that a value be read and admitted once; every ER stage and the painter rebuild this number from text. The eight copies agree today. The three ink copies differ slightly (`arches.ts` pushes the header strip out by 0.75); no output difference was shown.
- Evidence: 7 sites at 029a6b66c, 8 at 4d5348658 (the module split added one). Present at base; the split added a copy.
- Suggested change: compute `borderWidth: number` once where `extractErLayout` merges `inlineStyle` (`route.ts:174`), with the current rule so bytes stay the same; one ink helper for card and frame; the eight sites read them.
- How to confirm: `git grep "stroke-width'\]" src/basalt/families/er` finds one site; ER SVG, layout JSON and work counts unchanged over the ER corpus.

Response: fixed on `basalt/kit-cutover` 0246f8192, merged with ER's cutover (26 December). A card's border width is admitted once and the frame ink rule is written once (`ink.ts`). ER style admission: 0 differences over 18,900 sources on 8 surfaces, messages included.

### R35-3. Minor. Direct placement keeps a written copy of the ELK adapter's input-number rule for rows Basalt builds itself

- Where: `src/basalt/graph/place/direct.ts:83-91` (`inputNumber`: `hasOwn` read, a `TypeError` copying elkjs's message, non-finite to 0); `src/elk-layered/kernel/json.ts:36-39`; `src/__tests__/basalt-produce.test.ts:134-154`.
- Claim: `placeGraph`'s only callers (`er/place.ts:148`, `class/place.ts:251`, `graph/production.ts:115/130`) build plain literal objects from admitted models, so the inherited-member and present-`undefined` branches re-validate Basalt's own data (decision 8). The rule was already applied at 029a6b66c through `layoutPrimitiveNumber`; 7b50348da wrote a second copy to save a request, and a test now guards the copy.
- Evidence: counters over the 656 real diagrams: 20,378 reads, 14,100 absent keys, 0 inherited, 0 present-`undefined`, 0 non-finite, 0 non-number.
- Suggested change: read `const v = input[key]; return typeof v === 'number' && Number.isFinite(v) ? v : 0` (keep `fitSizeToLayoutGrid` where `fit` is set); delete the copied `TypeError`, the `hasOwn` branch and the scalar-protocol test. (`input[key] ?? 0` alone would let NaN and ±Infinity reach the kernel.)
- How to confirm: `git grep isNumber src/basalt` finds nothing; SVG and layout JSON unchanged over the 656 real diagrams; ER and Block still make one request fewer.

Response: fixed on `basalt/kit-cutover` d5df92369, merged with ER's cutover (26 December). Direct placement keeps only the finite check for the rows Basalt builds; an undefined dimension now reads as 0, a contract change for `placeGraph` callers (none outside Basalt). 217 Flowchart/State speed neutral (first 1.002 [0.990, 1.014], repeat 1.002 [0.997, 1.006]).

### R35-4. Minor. ER's ledger charges work the layout no longer does, unlisted, though decision 11 deletes such charges at the cutover

- Where: `src/basalt/families/er/route.ts:194` (frame checks counted when there are no frames), `:223` (`contactWork` charged for the skipped second contact pass, returned by `repairErFrameRoutes` `:85-142` and passed on by `settleErRoutes` `:146-153`), `:461` and `:638` (`glyphWork`, `inkWork` charged again), `frames.ts:46`.
- Claim: 001a281a0 keeps 1,356 work counts identical by charging what the removed passes would have cost. Decision 11 allows such Phase A compatibility charges but requires them listed under "Open transitions" in `TODO.md` and deleted at the family's cutover, the deletion going to the owner as a reviewed difference. They are not listed, and this branch is ER's cutover. The plumbing (a repair pass returning a number only to be charged) shapes the code.
- Evidence: `TODO.md` Open transitions has no entry; lump charges exhaust exactly as unit payments (`erCharge` adds then compares with 400,000); real ER diagrams use at most 4,797 operations (1.2% of the limit). Progress already records that ER's comparator-charged counts differ once compiled.
- Suggested change: list the charges now; delete them and the `contactWork` plumbing as decision 11 requires, bringing the changed work-limit outcomes (no real diagram) to the owner.
- How to confirm: a `TODO.md` entry; after deletion `git grep -n "contactWork\|inkWork\|glyphWork" src/basalt` finds nothing and ER SVG digests over the real corpus are unchanged.

Response: listed on `basalt/kit-cutover` 3bc6da369 as open transition TRANS-20 in `TODO.md`. Deleting the charges, with the list of changed work-limit outcomes for the owner, is the ER lane's next batch (decision 87).

## Round 36 — 2026-12-26: the decision-71/78 follow-up and the G7 tool (`basalt/construct` 30a71de27 merged with `basalt/g7-reference` 35d941bb3, local 2d55eafd9, against basalt-backend fc7433eef)

Unintegrated lane: R34-1..R34-5 fixes, reference.ts hardening, decision 82's heap fit, R31-1's receipt-budget admission made cheaper per call (e5c069468, 30a71de27), and cold.mjs timing the head against the pinned reference 5ba757a3d (decision 87). Non-test src −631 lines. Reviewer A (correctness and safety): no findings. Digest unchanged; 669 real and hostile inputs × 19 surfaces identical (12,711 values), no cross-render leak; R31-1's boundary exact at 99,900-99,973 regions and 1,995,000-1,999,990-character sources, cold and warm; edited Flowchart/State layouts refused on all 222 single-value edits in production (the tests skip those rows); concurrency-region handles match the string-id version; reference.ts cannot delete the repository's node_modules on relink. Reviewer B (design, size and speed): two minor findings, both confirmed in cross-examination and by the integrator's check.

### R36-1. Minor. Two new caches store receipt totals the admitted decision already carries

- Where: `src/render-contract.ts:1299-1326` (`SHARED_CAPABILITY_TOTALS`, `OUTPUT_FIELD_TOTALS` with a nested `Map` per output, `sharedCapabilityTotals`, `outputFieldTotals`), used at `:2316` and `:2320`.
- Claim: e5c069468 caches the receipt totals of capability decisions, but every decision reaching these lookups is already an admitted snapshot whose totals `omitUndefinedObjectFields` records in `ADMITTED_FAMILY_DATA`, which `chargeReceiptValue` reads in O(1). The caches repeat a stored answer behind a second identity-keyed side table; the speed came from removing `Object.entries`, closures and reduce sums, not from them. Each decision is cached per `${mode}:${output}`, so the nested map is also unneeded.
- Evidence: over 1,999 requests (400 real diagrams × five request kinds), 65 misses and 1,935 hits per cache; every decision admitted and immutable; cached totals equal a fresh walk on every hit. With both caches deleted and the fields charged inline through `chargeReceiptValue` into the existing accumulator, R31-1's boundary output matches exactly (99,924 accepted, 99,925 refused at `$.outputOptions.regions[24][3924]`) and allocations per output-cache hit are unchanged. Introduced by e5c069468.
- Suggested change: delete both maps and functions; charge `'capabilities'`/`'output'` key lengths plus `chargeReceiptValue(decision)` inline. Do not route it back through `receiptFieldTotals({ capabilities })`, which would restore the allocations 30a71de27 removed.
- How to confirm: `git grep "SHARED_CAPABILITY_TOTALS\|OUTPUT_FIELD_TOTALS"` finds nothing; R31-1's boundary rows, the 822 records and the digest unchanged; JSC `objectTypeCounts` per hit no higher than at 30a71de27.

Response: fixed in `76ad00ec0` (capability fields charged inline; both caches deleted); integrated in batch 10.

### R36-2. Minor. R34-1's deletion leaves functions with no caller and moves `packedBounds` with dead parameters

- Where: `src/basalt/graph/route/feedback.ts:33-49` (`tightenRouteOuterFeedback`, `shortenRouteFeedback`); `src/basalt/paint/nodes.ts:94,98` (`isNumericNodeBody`, `isClassicNumericNodeBody`); `src/layout/label-seat.ts:193` (`seatLayoutLabel`); `src/layout/route-marker-clearance.ts:433-488` (`packedBounds`).
- Claim: after this change none of the five functions has a caller in src, eval, scripts, bin or tests. `tightenRouteOuterFeedback` (last test moved by 1de267cbe) and `seatLayoutLabel` (last import dropped) are orphaned by this change; `shortenRouteFeedback` and the `isNumeric*` pair were already dead at base. `packedBounds`' one remaining call passes `temporary = true`, no `pad`, and calls `query` with one argument and never `read`, so the `pad` branch of `near`, `query`'s `after`, `read` and `temporary` are dead, and the comment at `:470-471` describes a deleted caller.
- Evidence: caller counts at both revisions (`git grep -w` over src, eval, scripts, bin): 0 at 2d55eafd9 for all five; at fc7433eef one test for `tightenRouteOuterFeedback`, one import for `seatLayoutLabel`.
- Suggested change: delete the five functions; reduce `packedBounds` to `(n, bounds)` returning `{ order, replace, query(b) }` with the strict overlap test, and drop the stale comment.
- How to confirm: `git grep -w` finds none of the five; typecheck and lint clean; marker-clearance and route tests pass; digest `941988ad53012461` unchanged.

Response: fixed in `a96f0e22d` (functions with no caller deleted, `packedBounds` parameters trimmed); integrated in batch 10.

## Round 37 — 2026-12-26: the next integration candidate (basalt-backend 8e91793b3 with ER, `basalt/construct` cb3bb807a, `basalt/g7-reference` 35d941bb3; local ee63f2ef8, against round 36's 2d55eafd9)

Concentrated on what no round had seen: ER's commits after round 35 (b0785dd65, 0246f8192, d5df92369, 3bc6da369) and the merge e2fc67d4d, whose resolution dropped batch 9's three re-checks of authored style in ER's router; construct's R36-1/R36-2 fixes (76ad00ec0, a96f0e22d) and cb3bb807a; and how the merges combine. Reviewer A (correctness and safety): no findings. 669 real and hostile diagrams × 19 surfaces equal at both revisions, no cross-render leak; 44 ER cases × 11 surfaces (hostile stroke widths, several classes, `classDef default`, unused and unknown-target styles, frames with self-relationships, escaping) equal including refusal messages, apart from the two frame self-loops the base crashes on; every ER layout route (SVG, PNG, strict, sketch, layout JSON, verify, lazy chunk) passes through `admitErModel`, ASCII checks the same styles, only a test helper calls `erModel` directly; lazy-path SVG equals Node's on 8 frame and arch cases; R31-1's boundary byte-identical to round 36. Reviewer B (design, size and speed): two minor findings, both confirmed in cross-examination and by the integrator's check. Non-test src +1,588/-4,421 over the candidate.

### R37-1. Minor. The ELK adapter's comment says direct placement uses the same number rule; since R35-3 they differ

- Where: `src/elk-layered/kernel/json.ts:33-35` (doc comment on `layoutPrimitiveNumber`); `src/basalt/graph/place/direct.ts:79-85` (`inputNumber`).
- Claim: the comment says direct placement "states the same primitive rule for itself". Since d5df92369, `inputNumber` reads a present `undefined` as 0, while `layoutPrimitiveNumber` throws on it. The two still agree on a missing member, NaN, ±Infinity and non-numbers. The code is right (the change is recorded as a contract change); the comment is false.
- Evidence: code read at ee63f2ef8; d5df92369 changed `direct.ts` and its test but not this comment. No output changes (full corpus equal; no caller row has a present-undefined dimension).
- Suggested change: say that direct placement reads plain numbers and maps missing, undefined and non-finite values to 0, or drop the cross-reference.
- How to confirm: read the comment against `inputNumber`.

Response: fixed in `1864a6f1c` (the comment now says direct placement reads a present `undefined` as 0 where the adapter throws); integrated in batch 11.

### R37-2. Minor. `src/er/ink-index.ts` only renames a shared function; ER's cutover left it in place

- Where: `src/er/ink-index.ts:1` (`export { createInkIndex as erInkIndex } from '../shared/ink-index.ts'`), imported by `src/basalt/families/er/route.ts:10`, `labels.ts:5`, `arches.ts:6`.
- Claim: a forwarding-only rename (decision 9 rules these out) whose only importers are Basalt's ER modules; C4 imports `createInkIndex` directly. It has no bundle-boundary role: the lazy ER redirect matches only demands, frames, arches and detours under `basalt/families/er`, and `scripts/build/runtime-render-contract.ts:429-430` redirects the shared file by resolved path, so a direct import is redirected the same way. Already present at 2d55eafd9; the new `arches.ts` added a third importer.
- Evidence: `git grep erInkIndex` over src, eval, scripts, tests, the tsup configs and website/src: the three ER files only.
- Suggested change: delete the file and import `createInkIndex` from `src/shared/ink-index.ts` in the three ER modules.
- How to confirm: `git grep erInkIndex` finds nothing; typecheck passes; ER SVG digest and work counts over the 26 real ER diagrams unchanged.

Response: fixed in `1864a6f1c` (`src/er/ink-index.ts` deleted; the three ER modules import `src/shared/ink-index.ts`); integrated in batch 11.

## Round 38 — 2026-12-27: unintegrated `basalt/kit-cutover` ef1896b7d (decision 87's ER batch, the sort-charging fix, R37 fixes, the 'current' selection removed), against its merge base 88e1ab80d

Reviewer A (correctness and safety) reported no findings: 656 real diagrams identical across default, receipt, warm repeat, strict, hand-drawn, layout JSON, verify, ASCII, Unicode, tufte and an idPrefix theme; the lazy async entry equal to sync on 229 real graph diagrams; `chargeComparisons` fuzzed against `Array.prototype.sort` (20,000 arrays, stable, counts fixed across compiled runs); ER's removed charges paid only for work not done; the agreement test certifies each arm with its own writer and holds over 17 option variants. Reviewer B's three findings below survived A's cross-examination and the integrator's check. All three are minor.

### R38-1. Minor. The removed selection's explicit-off `null` and the private `selected` layout slot survive with only test and eval setters

- Where (ef1896b7d): `src/basalt/scene/layout.ts:62-64` (`plan.stagedGraphicalRenderer === null` branch, comment rewritten by 69ad2146f); `src/render-contract.ts:705, 1927, 2171` (`StagedGraphicalRenderer | null | undefined`); `src/browser-lazy/render-core.ts:16, 33, 40-41`; `src/graphical-render.ts:278-279`; `src/basalt/scene/selection.ts:13, 19, 27-49` (`selected`, `withStagedGraphLayout`, `captureStagedGraphLayoutScope`); `src/shared/render-scope.ts:5-11` (comment still says "and graph kit").
- Claim: `null` was how the lazy path encoded the removed 'current' selection. No production entry can produce it now: `captureGraphicalSelection` returns either a non-null scoped renderer or `familyResolved`, for which `render-core` passes a forwarding function; CLI, MCP, PNG, verify, Scene and ASCII pass nothing. Only two test children (`lazy-native-lifecycle.ts:36`, the `'off'` scenario of `public-staging-async.ts:77-89`) pass `null`. `withStagedGraphLayout` is called only from `eval/basalt/kit-oracle.ts:79` and `eval/basalt/pipelines.ts:82`, yet every render captures and restores the slot.
- Evidence: callers traced by both reviewers; 136 real Flowchart/State diagrams rendered with `null` and through the Scene drawing: identical SVG and certificate status in 136 of 136.
- Suggested change: drop `| null` from the plan field, `resolveRenderRequestForExecution` and `render-core`'s `selection`; delete the branch, the `explicitOff` case and the `'off'` scenario; delete `selected`, `withStagedGraphLayout` and `captureStagedGraphLayoutScope` (eval can install and restore through `installStagedGraphLayout`); fix the comment.
- How to confirm: typecheck passes with `null` removed from those types; `basalt-lazy-native` and `basalt-public-staging-async` pass; digest unchanged.

Response: fixed in `3ba6ce22f` (explicit-off `null`, the `selected` slot, `withStagedGraphLayout` and `captureStagedGraphLayoutScope` deleted; eval installs and restores the shipped layout); integrated in batch 11.

### R38-2. Minor. Two counted stable merge sorts sit side by side in the ink-index module

- Where (ef1896b7d): `src/shared/ink-index.ts:11-25` `chargeInkSort` (top-down, allocates slices per level, charges elements and merge steps) and `:31-51` `chargeComparisons` (bottom-up natural merge, comparisons only; new in 6fc54ed94, used by route-finishing, obstacle-routing, measured-route-safety, Class and ER).
- Claim: one module holds two implementations of the same job, and the general one lives in a spatial-index file. They charge different ledgers (A measured random n=1,000: 28,488 against 9,182; reversed: 25,995 against 999), so a plain swap would move limit outcomes for ER's ink indexes (`er/route.ts`) and the Scene paint kernel (`src/scene/paint-kernels.ts:58/62`).
- Evidence: code read; A's `r38/b2.ts` counts; B's scan finds no comparator left charging inside `Array.sort`.
- Suggested change: keep `chargeComparisons` in a leaf of its own (for example `src/shared/counted-sort.ts`); have `buildInkTree` and the paint kernels call it and charge their per-level linear term explicitly so ledgers stay equal, or accept a measured ledger change with the ER/Class work sweep and the Flowchart paint-kernel corpus.
- How to confirm: one sort implementation remains; ink-index tests pass; the work-count sweep shows no limit outcome change.

Response:

### R38-3. Minor. TRANS-18 no longer lists the per-family staging predicates, which remain, and the Flowchart/State identity check compares a descriptor with itself

- Where (ef1896b7d): `TODO.md:381-388`; `src/graphical-staging-eligibility.ts:10-13` passes `{ flowchart: family, state: family }` into `src/graphical-staging-policy.ts:22-28`, which tests `family.layout === hooks.layout && family.lowerScene === hooks.lowerScene` with `hooks === family`; `GraphicalStagingHooks.swimlane` is never passed; near-copies of the predicate in `src/basalt/families/swimlane/svg.ts:23-29` and `agentflow/svg.ts:27-32`.
- Claim: 69ad2146f removed "the per-family staging predicates and their hook-identity checks" from TRANS-18, but the code is still present (the comparison has been empty since fca3a2d3b, before this lane). CLAUDE.md keeps an Open-transitions entry until the old form is gone from code. The Flowchart/State identity test is always true on its one call site (`src/basalt/graph/public-staging.ts:15`, used by the sync installer and the lazy native resolver); the Swimlane and Agentflow copies compare against their own hooks.
- Evidence: `git diff 88e1ab80d ef1896b7d -- TODO.md` (the removed line); code read by both reviewers.
- Suggested change: restore the item in TRANS-18, or finish it: one shared eligibility predicate with family-specific extras, no hook-identity comparison, no `GraphicalStagingHooks` parameter.
- How to confirm: removing the self-comparison changes no test or digest; `basalt-swimlane-family` and `basalt-agentflow-family` pass.

Response: fixed in `9c055a665` (one predicate, `graphicalStagingEligible`; the identity checks and `graphical-staging-eligibility.ts` deleted; CI machine 2: 0 of 144,320 eligibility rows differ with scene assertions off and on); integrated in batch 11.

## Round 39 — 2026-12-27: local merge 3cbc34a17 of `basalt/kit-cutover` 9c055a665 (c318788fc, R38-1, R38-3) with basalt-backend 3ab4f7d22 (the typed-edit fixes, decision 90), against round 38's ef1896b7d

Both reviewers found staging eligibility unchanged on every request kind (with and without process-wide scene assertions), SVG byte-identical through the sync and lazy entries, the explicit-off removal unreachable from production, and the rejected-syntax move pure. Three minor findings survived cross-examination and the integrator's check.

### R39-1. Minor. Source-preserving `add_member` rewrites the whole document for the Mermaid docs' annotation example instead of reopening the class block

- Where (3cbc34a17): `src/agent/source-projection.ts:1015-1020`, the sibling loop in `analogous` (6a0870e05).
- Claim: when the nearest member-line sibling's splice is rejected by Mermaid's single-line rule, the loop goes on to siblings of another kind; for `<<interface>> Shape` the splice gives `+label: String Shape`, which the rule does not reject, so it is returned, `sameSourceMeaning` refuses it, and the edit falls back to a canonical rewrite that reformats every authored line. The output is Mermaid-readable with the right meaning and reported as `preservation.method: "canonical"`; the base wrote `Shape : +label: String`, which Mermaid rejects. So this is a preservation shortfall against the fix's own intent, not a regression in meaning.
- Evidence: real diagram `official/class:classDiagram.md#24` (`classDiagram\nclass Shape\n<<interface>> Shape\nShape : noOfVertices\nShape : draw()\n`), op `add_member {class:'Shape', text:'+label: String'}`, source-preserving: whole document rewritten as a block. Over 14 real add_member probes: 3 local, 2 canonical (base 4 local, one of them Mermaid-rejected, 1 canonical).
- Suggested change: stop at the first sibling whose splice is defined (`reopen = line; break` in place of `reopen ??= line`). Cross-examined on 11 cases: the annotation case becomes local (`…Shape : draw()\nclass Shape {\n  +label: String\n}\n`), the other 10 unchanged, all parsed by Mermaid 12.2.0 with the same members, generics, labels, classes and namespaces; with no closing `}` after a rejected splice the edit is refused as stranded rather than trying unlike siblings.
- How to confirm: a row in `CASES` of `src/__tests__/agent-source-preserving-edit.test.ts` with the annotation source and reference `[['Shape : draw()\n', 'Shape : draw()\nclass Shape {\n  +label: String\n}\n']]` fails at 3cbc34a17 and passes with the change.

Response: fixed in ebbe7c816 as suggested (stop at the first sibling whose splice is defined); the CASES row fails without it. Integrated on basalt-backend.

### R39-2. Minor. A new suite test checks the unit-test preload, a test of a test helper

- Where (3cbc34a17): `src/__tests__/flowchart-state-default-routes.test.ts:24-29` (c318788fc) spawns a child `bun test svg-number.test.ts` with `AM_TEST_BACKEND=current` and asserts that `src/__tests__/basalt-backend.preload.ts:15` refuses.
- Claim: CLAUDE.md forbids tests of test helpers; the test protects no product behaviour or public contract (nothing in `.github`, `scripts`, `package.json` or `bunfig.toml` sets `AM_TEST_BACKEND` since a9ff62dcb), and it sits in a file about CLI default routes. The guard itself is worth keeping.
- Suggested change: delete the test; keep the preload guard.
- How to confirm: the suite no longer spawns a nested `bun test` for this; `AM_TEST_BACKEND=x bun test src/__tests__/svg-number.test.ts` still exits non-zero with the preload's message.

Response: fixed in `f60e9ac7c` (test deleted; the preload guard stays); integrated in batch 11.

### R39-3. Minor. The older-checkout branch kept in `eval/basalt/pipelines.ts` is not recorded under Open transitions

- Where (3cbc34a17): `eval/basalt/pipelines.ts:82-90` (`scene.withStagedGraphLayout`, used only when the checkout still has it); `TODO.md` TRANS-18 (381-387).
- Claim: R38-1 deleted `withStagedGraphLayout` from `src` but the harness keeps a path for older checkouts. The path is needed: the pinned reference 5ba757a3d's `installStagedGraphLayout` takes `(layout, active)`, so the new one-argument install would throw there, and CI's G1b reference capture (`.github/workflows/ci.yml:374`, `g1b.ts:261`) reaches it. TRANS-18 names only the older checkout's graph-kit switch, so retiring it could leave this branch behind.
- Suggested change: add "and its private layout scope (`withStagedGraphLayout`)" to TRANS-18; remove both when the gates stop using that checkout.
- How to confirm: TRANS-18 names both old forms `pipelines.ts` reads.

Response: fixed in `f60e9ac7c` (TRANS-18 names the private layout scope); integrated in batch 11.

## Round 40 — 2026-12-27: local merge 4a7089dc2 of `basalt/agent-step` 0edee6bf0 (unintegrated) with basalt-backend 2b38edc13 (lazy-depth, R39 fixes), against round 39's 3cbc34a17

The correctness reviewer found no finding: cached and uncached answers (verify, SVG, layout JSON, both receipts, late certificates) were equal over 656 real diagrams in 8 option sets, about 1,900 generated and 104 hand-picked cases, with the cache hit in 655 of 656; stored data is plain and copied both ways; graphical and layout keys cannot collide; strict, debug and certificate-asking requests bypass the layout cache; the lazy-depth change leaves no reference to the deleted modules and keeps retries to the host. Two findings on `basalt/agent-step` survived cross-examination and the integrator's check.

### R40-1. Important. Verify's stored entries are read only by bare library calls; MCP and Code Mode still lay out two or three times per step

- Where (4a7089dc2): `src/agent/verify.ts:421` (`retainPositionedOutputs`); `src/graphical-render.ts:343` (a hit is used only if it holds a certificate or none is asked); `src/agent/family-layouts.ts:169` (no layout key when a certificate is asked); `src/mcp/source-tools.ts:100` (MCP `verify` calls `verifyMermaid(parsed.value, options)` while `render_svg` and `preview` use `svgOptions(args)` with `HOSTED_RENDER_OPTIONS`); `src/mcp/facade.ts:625` (Code Mode runs every `*WithReceipt` call under `withCertificationAsked('report')`).
- Claim: the change's contract ("an agent's verify, SVG and layout JSON lay the source out once") holds only for library calls with no certificate ask and the same options. On the surfaces agents call, verify's entries are never used, and each successful verify now fills two of the 256 LRU slots nobody reads: an MCP verify + render_svg step takes 3 slots where it took 1, so the cache holds about a third as many reusable answers. Layout counts on those paths are no worse than at 3cbc34a17. Verify's certificate cannot be stored: it differs from a certified plain render on all 656 real diagrams.
- Evidence (60 real Flowchart/State diagrams, `request-layout` count per step): library 1 (60 SVG and 60 layout hits); library with receipts read 3; Code Mode local 3 (hits redrawn); Code Mode hosted 3 (misses); MCP verify then render_svg 2 (misses); MCP preview 2 (misses).
- Suggested change: either align the MCP surfaces so the stored entries are read, or do not store from verify until a surface that reads them is measured; state the contract as it is; add the Code Mode and MCP call shapes to `src/__tests__/output-cache.test.ts`. Cross-examination: aligning needs MCP `verify` to verify the source text with the hosted options (655 of 656 hits; verifying the parsed diagram keys on the serialized source and hits 29), which leaves its reported payload unchanged on all 656 real diagrams; a step whose render passes its own options would still miss. Routing `preview` through `renderAndVerifyMermaid` is not neutral: it asks certification with `refuse`, so a failing certificate would throw where `preview` returns an SVG today.
- How to confirm: per-step `request-layout` counts and cache events for the six call shapes above; after a fix, the MCP rows show 1 layout with hits, or the test records why they cannot.

Response: Fixed on `basalt/agent-step` in `8771a9049` (MCP verify and the verify inside preview verify the source text under the hosted policy, so a following `render_svg` or preview reads what verify kept: one layout per step), with `5fa4ebfa1` (verify keeps nothing outside a keeping scope; each surface opens one for the outputs its later calls read) and `dceeaf5ec`. Merged with the lane; CI machine 2 qualified the final head (84c60bcdc): MCP, Code Mode and library steps on the 656 real diagrams, 0 of 32,800 answers differ, cached equal to uncached.

### R40-2. Minor. The cache-entry evidence is assembled in three places, and the layout half of verify's store lives outside the layout module

- Where (4a7089dc2): `src/graphical-render.ts:373-384` (`retainPositionedOutputs`, building a graphical and a layout entry), `src/graphical-render.ts:386-396` (`retainRenderedOutput`), `src/agent/family-layouts.ts:178` (`finishedFamilyLayout`'s miss path); `src/output-cache.ts` imports `stagedGraphLayout` for the layout key while the graphical key takes its pipeline from the caller.
- Claim: `layoutDecisions`, `layoutOptimization` and `uncertifiedLayout` are put together at three sites, two of which build layout entries; a receipt field added at one and missed at another would make a verify-stored entry answer differently from a render-stored one. No difference today (parity runs above all equal); structure only.
- Suggested change: one helper for the evidence record; one layout store in `family-layouts.ts` used by verify and by the miss path; pass the layout pipeline into `layoutOutputKey` as `graphicalOutputKey` takes its pipeline.
- How to confirm: one construction site for the record; `output-cache.test.ts` and `property-output-cache-soundness.test.ts` pass.

Response: Fixed in `8771a9049`: one cache-entry evidence record, assembled once, with the layout half kept by the layout module.

## Round 41 — 2026-12-27: local merge 5cef814db of `basalt/kit-cutover` 454ebc70b (unintegrated; decision 89 item 5, decision 87 item 3) with basalt-backend 48ce067e1 (cache-design), against 2b38edc13

Both reviewers found the 656 real diagrams unchanged in SVG, warm render, ASCII and `verify` codes, in either order; every source that now draws instead of being refused draws byte-identically to the same source with a valid value; the removed caches change no output; and the Gantt today-marker differs only by the stated new refusals. Three minor findings survived cross-examination and the integrator's check (one proposed as important was downgraded: `verify` contradicts no drawing).

### R41-1. Minor. A C4 tag an element carries escapes its colour check when another style overrides the bad value, and `verify` says it applies to nothing drawn

- Where (5cef814db): `src/c4/projection.ts:36` (`applies = () => body.legend?.visible === true || !legend.includes(item)`), from 267279f50; legend entries carry no tag name (`src/c4/parser.ts:391-397`).
- Claim: with the legend hidden, every legend entry counts as applying to nothing, even when an element, boundary or relationship carries its tag. The carrier is checked only on its merged style, so an override (`UpdateElementStyle`, `UpdateRelStyle`, a later tag) lets the tag's bad value through while the tag's other values are drawn, and `verify` reports `INEFFECTIVE_CONFIG` "applies to nothing drawn". The Flowchart equivalent (`class A hot` with a bad `classDef hot fill`, then `style A fill:#f00`) is still refused, as is the same C4 source at 2b38edc13. Nothing unsafe is drawn.
- Evidence: `C4Context\nAddElementTag("x", $bgColor="notacolor", $fontColor="#00ff00")\nPerson(a, "A", $tags="x")\nUpdateElementStyle(a, $bgColor="#ff0000")\n` draws at 5cef814db (SVG holds the tag's `#00ff00`; verify ok with `INEFFECTIVE_CONFIG C4 c4-tag-x.fill`) and is refused at 2b38edc13 (`fill "notacolor" is not a CSS color`); the same with `AddRelTag`/`Rel`/`UpdateRelStyle` and with `$tags="x+y"`. Cross-examined: confirmed; a tag no carrier lists still correctly draws with the warning.
- Suggested change: record the tag name on each legend entry; an element-tag entry applies when the legend is visible or any element or boundary lists its tag, a relationship-tag entry when the legend is visible or any relationship lists it.
- How to confirm: the three sources above in the "refused once anything drawn uses it" table of `src/__tests__/authored-style-color-admission.test.ts` fail at 5cef814db and pass after the fix; the untagged-`Person` UNUSED row still draws.

Response: fixed in aa57daef6 (merged e906d3e97): each C4 legend entry records its tag; an element-tag entry applies when the legend is visible or any element or boundary lists it, a relationship-tag entry likewise for relationships. The three sources are rows of the refused-once-used table.

### R41-2. Minor. `verify`'s "cannot use" warning is a second, hand-written list that disagrees with what each family refuses once the value is used

- Where (5cef814db): `src/shared/authored-style-paint.ts:94-110` (`unusableStyleValues`, from 267279f50) against `checkedAuthoredStyle` (`:62-73`), the family readers (e.g. `src/basalt/families/block/place.ts:63-66`) and Scene validation.
- Claim: the report checks a fixed list (fill, stroke, color, stroke-width, stroke-dasharray, font-size, font-weight, with its own font-weight rule) instead of the checks that refuse on use. So an unused Flowchart/State/Class/ER/Treemap style with `font-weight:heavy`, `font-size:-5px`, `stroke-dasharray:abc` (Class/ER also `stroke-width:zqx`) is reported as "not a value Agentic Mermaid can use … correct it", although once used it draws silently; and an unused Block/Requirement `font-weight:bolder`, which is refused once used, gets no warning. Cross-examination: every reported case is an unused style whose drawing equals the drawing without the directive, so `verify` contradicts no drawing; the defect is the warning's claim and its gaps (hence minor). The SVG-refuses/ASCII-draws split for a used Block/Requirement `bolder` was already present at 2b38edc13.
- Evidence: `/tmp/claude-0/s/930823238241/scratchpad/review/b/agree.ts`, `used.ts`; `/tmp/claude-0/s/930823238241/scratchpad/review/a/r41/probe.ts` (both revisions). 0 of the 100 `classDef`/`style`/`linkStyle` lines in the 656 real diagrams produce such values.
- Suggested change: report exactly what that family would refuse once the value is used, from the same checks (one rule used both ways per family); this changes `verify` warnings only. Making every family refuse the whole list once used (one shared check) would turn drawn values into refusals and rewrite rows of decision 46's "as on main" table, so it is an owner decision, not part of this fix.
- How to confirm: one table of (family, value) checked unused (draws as without the directive; `INEFFECTIVE_CONFIG` exactly when the family refuses it once used) and used; Flowchart `font-weight:heavy` (no warning) and Block `font-weight:bolder` (warning) fail today.

Response: fixed in aa57daef6 (merged e906d3e97): each family says which line properties it hands the Scene, and font size and weight are judged by the check that refuses them in use, so `verify` warns exactly where use is refused (11-row table, 17 values each, unused and in use). No family refuses more; drawings unchanged.

### R41-3. Minor. The CHANGELOG says every undrawable today-marker value is now refused; several are still dropped with a warning

- Where (5cef814db): `CHANGELOG.md:368-373`; `src/gantt/today-marker.ts:33` (`SAFE_VALUE_RE`) and `:52` run before `:59` (`validatePaint`).
- Claim: 454ebc70b refuses its set (`opacity:2`, `stroke-width:abc`, …) in every output for every date, as intended, but the character sanitizer still decides first for other values: `stroke-width:-2`, `opacity:0.5!`, `stroke-dasharray:5 5 !`, `stroke-width:3px!important` are dropped with `INEFFECTIVE_CONFIG`, and `opacity:.5`, `stroke-width:+2` (which Mermaid applies) are dropped too. That split is byte-identical at 2b38edc13, so it is not a regression; the entry's "A `stroke-dasharray`, `opacity` or `stroke-width` the today line cannot be drawn with is now refused" over-claims.
- Suggested change: narrow the CHANGELOG sentence to the values the change refuses. Letting `validatePaint` alone decide the three numeric properties is a separate behaviour change (four values go from drawn-without-them to refused; `.5` and `+2` start drawing).
- How to confirm: the entry names what is refused and what is still dropped; `/tmp/claude-0/s/930823238241/scratchpad/review/a/r41/xb2.ts` agrees with it.

Response: fixed in d587e3220 (merged e906d3e97): the CHANGELOG names which todayMarker values are refused and which are still dropped. The sanitizer split itself is left for an owner decision.

## Round 42 — 2026-12-27: `basalt/agent-step` 76dc45064 (unintegrated; merged with basalt-backend e0e69a34a), against 5cef814db

Both reviewers found the keeping scope sound: MCP call sequences (verify then render_svg, preview, render_svg after preview) over the 656 real diagrams and 20 hostile sources give byte-identical payloads cold and warm; the library sequence gives 0 differences over 656 diagrams for nine option sets; verify's findings and certificates never come from the cache; heap stays bounded (verify keeps 1-4 MB more). Two minor findings survived cross-examination and the integrator's check.

### R42-1. Minor. MCP `verify` can now flip `ok` from false to true, but the CHANGELOG and doc comments say `ok` never changes

- Where (76dc45064): `CHANGELOG.md:616-624` ("where the renderer reads the text differently from its parse … `ok` does not change"); `src/mcp/source-tools.ts` doc comments on `hostedVerifyPayload` and `verifySummaryPayload` (`:115`, "equal unless the renderer reads the text differently from its parse").
- Claim: MCP `verify` now verifies the source text and `am verify` the parse, i.e. its canonical serialization. They also differ when that serialization does not read back, and then `ok` changes. `mindmap\n  root((a)\\)\n`: the serializer writes `root("(a)\")`; `am verify` gives `ok:false` with `RENDER_FAILED` ("Invalid mindmap node syntax on line 2"); MCP `verify` gives `ok:true` with one node at 76dc45064 and `ok:false` at 5cef814db; `render_svg` draws `(a)\` at both. The new MCP answer agrees with the drawing; the defect is the stated contract.
- Evidence: `/tmp/claude-0/s/930823238241/scratchpad/review/a/r42/amv.ts` (1 of 5,248 mutated real diagrams; 0 of 656 real), `a/r42/mm.ts`, `b/r42/ser.ts`. Cross-examined: confirmed; Mermaid 12.2.0 accepts the serialized `root("(a)\")` (a rounded node labelled `(a)\`), so the pre-existing defect is our mindmap reader refusing our own serializer's output, not the serializer. That reader defect was present at 5cef814db and is outside this change.
- Suggested change: the CHANGELOG entry and both comments name the second case (a canonical serialization that does not read back: MCP `ok` can be true where `am verify` reports `RENDER_FAILED`), with this source as the example.
- How to confirm: the entry and comments name it; optionally a recorded row in `src/__tests__/mcp-source-tools.test.ts` (a statement of the difference, not a bug-discriminating test).

Response: Fixed in `53d60fff1` and `8a6c98f12` (the CHANGELOG and doc comments name both cases where MCP verify, verifying the text, differs from am verify), then removed at the source by `0d567c125` (decision 92(9)): am verify also verifies the source text, so the surfaces agree.

### R42-2. Minor. A cached layout answer gives each C4 and XYChart label its own container record where a cold answer shares one

- Where (76dc45064): `src/output-cache.ts:588-592` (`evidenceCopy`, used by `retainLayoutOutput` and `cachedLayoutOutput`); the sharing is made at `src/positioned-views/c4.ts:77` (one `labelContainerBounds(legend)` for the heading and every legend entry) and `src/positioned-views/xychart.ts:14-22` (one for every axis and tick label).
- Claim: a cold `layoutMermaidWithReceipt` returns labels whose `container` is one mutable object; the cache copies a tree, so every hit gives each label its own record. The first and second calls for one source therefore differ in aliasing (JSON equal), against `evidenceCopy`'s comment that a copy "has the same shape as what a cold render hands its caller". Nothing in the result is frozen: on `official/c4:c4.md#0` a write through one label moves the other 8 in the cold result and none in the cached one. No write crosses calls. 11 C4 and 8 XYChart real diagrams. The sharing inside one result was present at 5cef814db; the cold/warm divergence is introduced by the layout cache.
- Evidence: `/tmp/claude-0/s/930823238241/scratchpad/review/b/r42/plain.ts`, `share.ts`, `alias.ts`; cross-examined with `a/r42/xalias.ts` (confirmed, both revisions).
- Suggested change: build `labelContainerBounds(...)` once per label in `c4.ts` and `xychart.ts`, as the cynefin, wardley, requirement and treeview projections do; do not make the cache copy preserve aliasing.
- How to confirm: `share.ts` reports 0 shared containers over the 656 real diagrams; a row in `src/__tests__/output-cache.test.ts` (C4 with a legend, an XYChart) asserting no two labels of a cold layout share a `container` object fails at 76dc45064 and passes after.

Response: Fixed in `c862c147d`: C4 and XYChart build one container record per label, as Cynefin, Wardley, Requirement and Treeview already did, so a cold and a cached layout answer have the same record structure (19 real cold layouts shared a record before).

## Round 43 — 2026-12-27: basalt-backend 41d747992, against e0e69a34a

New since e0e69a34a: the Mindmap and Block readers (decisions 91, 92(10)), download-level ceilings and State's early ELK fetch (92(5), 92(6)), the MCP render child's rerun (92(3)), and unused-style reports collected around the family layout. Both reviewers found sound: 32,500 fuzzed Mindmap sources change no drawing, and about 16,000 written nodes read back exactly; Block `block;` agrees across the typed body, renderer and Mermaid 12.2.0; exactly one `INEFFECTIVE_CONFIG` per unused style on every surface, cold and warm; the MCP rerun runs at most once, keeps its deadline and still refuses a fresh child over budget; the download-level fixpoint is correct. One important and two minor findings survived cross-examination and the integrator's check.

### R43-1. Important. A Mindmap icon value that starts with a quote, followed by a `%%` comment, silently drops the nodes after it

- Where (41d747992): `src/mindmap/parser.ts:171` (`mindmapStatements` runs the shape-frame scan on `::icon(` lines) with `:296` (the icon path of `stripMindmapComment`, new in 64a2f44e8).
- Claim: the frame scan reads `::icon("fa)` as an id `::icon`, an opener and an open quoted label, so it joins the following lines up to the first later quote before a closer (for example the `"(` our writer emits in `B3["(a)"]`); the icon path then cuts the joined statement at the first `%%` after the icon's `)`, and the joined lines are dropped as comment text. Mermaid 12.2.0's ICON state is `[^)]+`: it reads icon `"fa`, a comment, then the nodes.
- Evidence: `mindmap\n  root\n    A\n    ::icon("fa) %% icon note\n    B1\n    B2\n    B3["(a)"]\n    C` draws root with children A (icon `"fa`) and C; B1, B2 and B3 are gone from SVG, ASCII, the typed body and its serialization; `verify` warns nothing. e0e69a34a refused the source; Mermaid 12.2.0 reads all five. Found by a 32,500-source differential (`/tmp/claude-0/s/930823238241/scratchpad/review/a/r43/`); reproduced in cross-examination (`b/mm/`) and by the integrator. Introduced by 64a2f44e8. The same source without the comment is refused at both revisions though Mermaid accepts it (already present).
- Suggested change: join an icon line by the icon's own rule (to its first `)`, across line breaks), the rule `stripMindmapComment` already uses, and keep the shape frame for every other line. Cross-examination showed that skipping the join for every line starting `::` is wrong: it refuses `::a["x` / `y"]` (a node whose id starts `::` with a two-line label) and `::icon(fa` / `B)` (a two-line icon), both read by Mermaid and by e0e69a34a. A variant is at `/tmp/claude-0/s/930823238241/scratchpad/review/b/parser.iconjoin.ts` (547 Mindmap and parity tests pass).
- How to confirm: rows in the icon table of `src/__tests__/mindmap-gitgraph-grammar.test.ts` for the source above (with and without the comment), the two-line `::a[...]` node and the two-line icon, checked against Mermaid 12.2.0's node list. The first fails at 41d747992; the last two fail under the skip-all-`::` fix.

Response: fixed in 65e077417 (merged on basalt-backend): `statementClose` gives the line join and the comment stripper one rule; an `::icon(` line runs to its first `)` across line breaks, every other line (including an id starting `::`) keeps the shape frame. The grammar table now compares every row's node list with Mermaid 12.2.0's; four rows added (the source with and without `%%`, the two-line `::a[...]` node, the two-line icon). 3 tests fail on 23cdea30c; 0 of 656 real diagrams change; digest unchanged.

### R43-2. Minor. `parseMindmap`'s accessibility title is a second reader of `%%`, and the new quote handling serves only it

- Where (41d747992): `src/mindmap/parser.ts:61-62` (`parseMindmap` strips Mindmap comments from `accTitle`/`accDescr` lines with `stripMindmapComment(line, false)`) and `:301-312` (the `escapes` pre-scan and quoted-label skip in the `%%` loop).
- Claim: that loop is reached only for accessibility lines (bare nodes never treat `%%` as a comment; shape lines return through `frame.end`). Its result feeds only the exported `parseMindmap`'s `accessibilityTitle`; the SVG `<title>`, `meta.accessibility`, the typed body and the serializer use the shared reader, which keeps `%%`. The rewrite adds a second escape-fallback rule without making the two readers agree.
- Evidence: integrator's run: `accTitle: "a \" %% b` gives `"a \"` from `parseMindmap` and `"a \" %% b` from the shared reader (they agreed at e0e69a34a); `accTitle: a %% b` gives `a` against `a %% b` at both revisions. Cross-examination corrected the framing: over nine probes e0e69a34a disagrees on 7 and 41d747992 on 5, so the second reader predates this change. Scripts: `/tmp/claude-0/s/930823238241/scratchpad/review/b/mm/accagree.ts`, `accsvg.ts`; variant `b/parser.variant.ts` (981 tests pass, all 15 real Mindmap diagrams parse identically).
- Suggested change: give `parseMindmap` the shared reader's accessibility lines without Mindmap comment stripping, and delete the loop's quote handling and `escapes` pre-scan (about 13 lines).
- How to confirm: rows in `MINDMAP_READ_GENEROUSLY` (`src/__tests__/upstream-rejection-parity.test.ts`) for `accTitle: "a \" %% b` and `accTitle: a %% b`; the existing assertion that `parseMindmap(source).accessibilityTitle` equals the shared reader's title fails at 41d747992 and passes after.

Response: fixed in 65e077417: `parseMindmap` reads accessibility lines as the shared reader does (`%%` kept); the loop's quote handling, `escapes` pre-scan and the `shapedLabel` parameter are deleted. The comment collector no longer writes the text after an inline accessibility `%%` as an extra comment line (it did for `accTitle: a %% b` at every revision). Rows for both accTitle sources in `MINDMAP_READ_GENEROUSLY`; all 15 real Mindmap diagrams parse identically.

### R43-3. Minor. The download-level report names State as the family that fetches ELK early, a hand copy of the lazy entry

- Where (41d747992): `scripts/build/browser-lazy-report.ts:153` (`ELK_WITH_FAMILY = new Set(entryFetchesElk ? ['state'] : [])`), copying `src/browser-lazy.ts:30-38`.
- Claim: the metafile shows only that the entry imports ELK, not which loader does (the script's own comment at :149-151 says so). If the early import moves to another loader, the dynamic-import count and the "State reaches ELK" check still pass, and decision 92(5)'s ceiling misses State's extra round trip.
- Evidence: with the import moved to the Flowchart loader and rebuilt, the report exits 0 with state 4 / flowchart 5; the true values are state 5 (over its ceiling of 4) and flowchart 4 (`/tmp/claude-0/s/930823238241/scratchpad/review/b/`; confirmed in cross-examination with the report parameterised, `a/r43/b2/`). Introduced by a438a7622 and 49aac34f4.
- Suggested change: one exported set of the families whose loader fetches ELK, beside the browser catalog; `src/browser-lazy.ts` reads it in its loader wrapper and the report uses it in place of the literal.
- How to confirm: moving State's entry in that set to Flowchart (with the build) makes the report give state 5 and fail on `state levels: 5 > 4`.

Response: fixed in 7c0903b2a (merged): `ELK_WITH_FAMILY` in `src/browser-lazy/elk-with-family.ts` is read by the lazy entry's `loadFamily` wrapper and by the level report. With the set and build switched to Flowchart, `check:browser-lazy` fails with `state levels: 5 > 4`; with State, levels are unchanged for all 33 families. Entry +22 B gzip.

## Round 44 — 2026-12-27: basalt-backend 8b07844d0, against 41d747992

New since 41d747992: the round-43 fixes, and decision 92(4), (8), (11) and (12) (ink ordering charges only comparisons, derived colours on the palette record, `classDef default`, one checker for today-marker values). Both reviewers found sound: the 656 real diagrams render byte-identically except `mermaid-6131` (the recorded digest change); `classDef default` precedence (default, own classes, `style`, `:::default`) matches Mermaid 12.2.0, and edges, notes, collapsed Agentflow flows and Use Case are untouched; no render, layout, verify, ASCII, PNG or lazy browser entry reaches the palette record's uncached path (the render contract hands `resolveColors` frozen plain data; 0 slow-path lookups over 31 families and nine option sets, getter options included); ink ordering stays charged at every caller, stable and deterministic, with uncharged work bounded by O(log n) of the charge. Two minor findings, both introduced by 92(11), survived cross-examination and the integrator's check.

### R44-1. Minor. A subgraph whose id is also written as a shaped node takes `classDef default`

- Where (8b07844d0): `src/color-resolver.ts:113` chooses the default by `graph.nodes.get(nodeId)`; the group callers `src/basalt/graph/route/prepare.ts:24`, `src/basalt/swimlane/lanes.ts:352` and `src/ascii/converter.ts:162` resolve a group's style through it; `src/shared/style-props.ts:108` (`classed('default')`) has the same gap.
- Claim: a subgraph never takes `default`, except when its id is also kept as a node, which a shaped mention (`sg1[Box]`) before or after `subgraph sg1` causes. The group lookup then finds the node record and the group rectangle takes the default paint. Mermaid 12.2.0 pushes the group first and `addNodeFromVertex` keeps only the vertex's own classes (`db.getData()`: `sg1 isGroup=true cssCompiledStyles=[]`). Our own surfaces also disagree: SVG fills the group, ASCII does not colour its border.
- Evidence: `flowchart LR\n  sg1[Box] --> A\n  subgraph sg1[Group]\n    B\n  end\n  classDef default fill:#ff0000` fills `group-rect:sg1`, `node-shape:B` and `node-shape:A` at 8b07844d0 (integrator's run), none at 41d747992; the same with the shaped mention after the subgraph, and for Swimlane `group-rect:L1`. A bare `sg1 --> A` or `sg1:::q` keeps no node record and is correct. 1 of 205 real graph diagrams reuses an id this way (`flowchart.md#101`), 0 together with `classDef default`. Scripts: `/tmp/claude-0/s/930823238241/scratchpad/review/a/r44/p2.ts`, `p4.ts`, `real-sg.ts`; Mermaid data `b/x/mmdata.mjs`.
- Suggested change: groups get their own style resolver (classes, then `style`, never `default`) used by the three group callers; the `classed('default')` check skips node records whose id is a group.
- How to confirm: a row in the `classDef default styles every node and nothing else` table of `src/__tests__/renderer-css-classes.test.ts` for `sg[Box] --> A` with `subgraph sg`, expecting no default paint on `group-rect:sg`; it fails at 8b07844d0.

Response: fixed in fe6ab1aed (merged on basalt-backend): groups resolve their style with `resolveGroupInlineStyle` (classes, then `style`, never `default`) in `prepare.ts`, `lanes.ts` and the ASCII converter; the `default` check in `style-props.ts` skips node records whose id is a group. The example now paints only A and B (integrator's run). Group rows for Flowchart and Swimlane fail on b8e1d64b2.

### R44-2. Minor. State start, end and fork/join markers take authored paint in terminal output but not in SVG; a bad value in `classDef default` is refused where nothing drawn uses it

- Where (8b07844d0): `src/shared/graph-classes.ts:18` (`takesDefaultClass` lets pseudo-states through), read by `src/ascii/converter.ts:148` and `src/shared/style-props.ts:108`; pseudo-states are registered at `src/parser.ts:882` and `:1026`.
- Claim: SVG draws start, end, fork and join with their own paint whatever the classes; the terminal converter colours them with `classDef default` (and, already at 41d747992, with an explicit class on a fork). The two outputs draw one source differently. Because the unused-style check counts pseudo-states as taking `default`, a bad value there is refused although SVG applies it to nothing.
- Evidence: with `classDef default stroke:#ff0000,fill:#00ff00`, SVG `_start`, `f`, `j`, `_end` keep their own paint while `renderMermaidASCII(..., { colorMode: 'html' })` wraps `●`, `█` and the fork glyph in `#ff0000` (integrator's run: the start glyph is red). `stateDiagram-v2\n  [*] --> [*]\n  classDef default fill:notacolor` draws at 41d747992 and is refused at 8b07844d0 (integrator's run). An explicit `class f hot` on a fork is painted in ASCII and ignored in SVG at both revisions. 0 real diagrams: Mermaid 12.2.0 rejects `classDef default` in State. Scripts: `/tmp/claude-0/s/930823238241/scratchpad/review/a/r44/asc.ts`, `st.ts`, `st2.ts`; `b/x/st3.ts`, `st4.ts`.
- Suggested change: one predicate, "this State pseudo-state takes no authored paint", read by the SVG painter and the ASCII converter, with `takesDefaultClass` derived from it (cross-examination: marking each pseudo-state `noDefaultClass` fixes the default case but not the explicit-class one).
- How to confirm: at the `renderer-css-classes` boundary, compare which `data-id`s take paint in SVG and ASCII (html) for `classDef default` and for `class f hot`; a row where `[*] --> [*]` with `classDef default fill:notacolor` draws and `verify` reports the style unused. The default rows fail at 8b07844d0; the `class f hot` row also fails at 41d747992.

Response: fixed in fe6ab1aed: one predicate, `takesAuthoredPaint` (false for state start, end, fork and join), in `src/shared/graph-classes.ts`, read through `resolveNodeInlineStyle` by SVG and ASCII; `takesDefaultClass` derives from it and the unused-style check follows it. `[*] --> [*]` with `classDef default fill:notacolor` draws (integrator's run), and an explicit `class` or `style` on a fork or join no longer colours it in ASCII, as in SVG; a bad value that reaches only a marker draws with `INEFFECTIVE_CONFIG`. Marker rows for default, class and style fail on b8e1d64b2. Full suite 21,264 pass; 0 of 656 real diagrams change.

## Round 45 — 2026-12-27: 92e29881c (unmerged basalt/agent-step b63d93ada with basalt-backend 304e1bafd), against 304e1bafd

New: agent-step's fix for the byte-limit blocker (f3a8bc2fe: before keeping, `verify` makes the drawing an ordinary request would make and keeps nothing if it refuses), and on basalt-backend since round 44 the R44 fixes (fe6ab1aed) and `eval/basalt/ci/reader-diff.ts`. Both reviewers found sound: refusals, codes and bytes after `verify` equal the cold answers in 425 of 425 limit cases (25 families, up to 8 option sets, MCP `render_svg` and preview included); `verify` results, layout JSON, receipts and SVG on the 656 real diagrams equal 304e1bafd's, with keeping on and off; the cache key holds source, config, render options, appearance and family config, and callers get copies; the R44 fixes use one predicate in SVG, ASCII and the unused-style check. Reviewer B's finding that the extra drawing makes a `verify` on its own about 10% slower (A confirmed: 10.5% of verify's time) is a cost the commit states; its cleaner alternative (charging both byte budgets inside the Scene validator) would refuse hand-drawn and strict-safety renders that draw today (A's run), so it went to the owner, not this log. Three findings survived cross-examination and the integrator's check.

### R45-1. Important. `reader-diff` passes when the Mermaid reference is missing, even when real diagrams are newly refused, and crashes never fail it

- Where (92e29881c): `eval/basalt/ci/reader-diff.ts:382` (`mermaid` undefined without the reference), `:294` (a new refusal is `drew-refused-mermaid-accepts` only when `row.mermaid?.ok`), `:280` (`INVARIANT` leaves out `drew-refused`), `:416` (new / also on base split by class name alone); verify codes recorded as `THREW …` are read by no class.
- Claim: without the reference the tool prints one note and exits 0, and a candidate that refuses unmutated real diagrams the base draws passes, although that is lost content without asking Mermaid. The reference is absent by default in lane worktrees and in this environment, and decision 93(2) makes the run a lane gate. Separately, a render that throws where base refused cleanly, a `verify` that throws, and a `verify` reporting `INTERNAL_ERROR` or `RENDER_FAILED` while the render draws form no class, and a new reason for a class the base already has on that source counts as "also on base".
- Evidence: a scratch candidate refusing every pie (`/tmp/claude-0/s/930823238241/scratchpad/review/a/r45/fakecand`), `--family pie --count 5` with no reference: `drew-refused: 3 (2 unmutated real diagrams)`, every invariant class 0, exit 0 (integrator's run). Reviewer B: the same with Mindmap, 15 unmutated real diagrams, exit 0. The crash classes and the class-name split: code reading by both reviewers.
- Suggested change: exit 2 without the reference unless `--no-mermaid` is given; count a new refusal of an unmutated real diagram that base draws as an invariant break either way; add a crash class (render throws a non-refusal, `verify` throws or reports `INTERNAL_ERROR`/`RENDER_FAILED` where the render draws), split new / also on base; compare the class's reason as well as its name.
- How to confirm: the fake-candidate run exits non-zero without the reference; a scratch candidate whose `verifyMermaid` throws for one family exits 1 with the crash class non-empty.

Response: fixed on basalt/reader-diff. Without the reference the run exits 2 unless `--no-mermaid` is given; `real-drew-refused` (an unmutated real diagram base draws, candidate refuses) is invariant with or without Mermaid; a `crash` class (render throws an engine error by the checkout's own `renderErrorOrigin`, verify or the round trip throws, verify reports `INTERNAL_ERROR`, or `RENDER_FAILED` while the render draws) is split new / also on base / fixed; the split compares class and reason. The pie fake candidate exits 2 without the reference and 1 with `--no-mermaid` (`real-drew-refused` 2) or the reference; a fake whose `verifyMermaid` throws for Sankey exits 1 (`crash new` 28, 8 unmutated real diagrams); base = candidate = b473af37a, all families, count 200, exits 0 with the reference (`crash also on base` 8: an Agentflow render TypeError on 7 mutants, a Swimlane RENDER_FAILED while drawing on 1).

### R45-2. Minor. Under `layoutSafety: 'strict'` or `certify: true`, `verify` keeps an SVG and a layout entry no request can use

- Where (92e29881c): `src/agent/verify.ts:444-449` (`keepVerifiedOutputs` keeps whatever the request asks), `src/graphical-render.ts:371` (`retainVerifiedSvg` keys with `sceneAssertionsEnabled()`, the environment switch only), `src/agent/family-layouts.ts:174` and `:188` (`finishedFamilyLayout` skips the cache when a certificate is asked).
- Claim: a strict request keys its SVG as asserted and always asks for a certificate, so it misses `verify`'s entry and stores its own; a `certify: true` request finds `verify`'s entry without a certificate, draws again and replaces it; neither reads the layout entry. Each such `verify` fills two slots of the 256-entry, 32 MB cache (the SVG can be megabytes) and pushes out entries that would be read. No wrong output is served.
- Evidence: `verify` then SVG then layout JSON of one source (integrator's run of `/tmp/claude-0/s/930823238241/scratchpad/review/a/r45/strict.ts`): `{}` stores two entries, SVG hit, layout hit; `{"layoutSafety":"strict"}` stores two, SVG miss and store, layout no lookup; `{"certify":true}` stores two, SVG hit then `store:replace`, layout no lookup. Cross-examination: keying the SVG with `ordinarySceneAssertionsEnabled(request)` alone does not help, because the strict request still needs a certificate.
- Suggested change: `keepVerifiedOutputs` keeps nothing when the ordinary request would ask for a certificate (strict layout safety or the plan's `certify`).
- How to confirm: rows in `src/__tests__/output-cache.test.ts`: `verify` with `{ layoutSafety: 'strict' }` and with `{ certify: true }` records no `store` event; both fail at 92e29881c.

Response: Fixed for strict in `df5eebd1b`; for certify the premise was wrong and was corrected in `b583546ec` (see R46-2).

### R45-3. Minor. The cache property test's `verify` axis never keeps anything, and its sequences cannot catch a key term missing from `verify`'s keys

- Where (92e29881c): `src/__tests__/property-output-cache-soundness.test.ts:19` imports the internal `verifyMermaid` (`../agent/verify.ts`), used at `:26` and `:70`; its header (`:8-9`) says it covers "verify, which keeps the SVG and layout JSON". The test preload sets `AGENTIC_MERMAID_SCENE_ASSERTIONS=1` (`src/__tests__/fc-seed.preload.ts:22`).
- Claim: the internal `verifyMermaid` runs outside a keeping scope and stores nothing; only the library entry (`agent/index.ts`, `core.ts`) keeps. Importing the library entry is not enough: each generated step changes one axis and returns to the first request, so "verify with options X, then SVG or layout with options Y" is never generated, and that pair is what a key term missing from `retainVerifiedSvg` or `retainVerifiedLayout` gets wrong. Under the preload's assertions switch every request draws through the Scene, so the keep's assumption that `verify`'s Scene SVG equals the direct drawing is not exercised in unit tests.
- Evidence: the internal `verifyMermaid` records no cache events, the library one records `graphical-output:store` and `layout-output:store` (Reviewer A's `/tmp/claude-0/s/930823238241/scratchpad/review/a/r45/internal.ts`; integrator: the import is at line 19). Reviewer B dropped `padding` from `verify`'s SVG key in a scratch copy: `verify` with `padding: 120` then a plain SVG is served verify's 2,663 bytes against a cold 2,655, and the property test still passes with either import (`/tmp/claude-0/s/930823238241/scratchpad/review/b/r45/alt2`).
- Suggested change: add a step "`verify` with X, then SVG or layout with Y, Y differing from X in one option", using the library entry, run in a child process without the assertions switch (or a table row in `output-cache.test.ts` per key term).
- How to confirm: with `padding` dropped from `retainVerifiedSvg`'s key, the new step fails; it passes with the key intact.

Response: Fixed in `12ed1a767`: the property goes through the library `verify`, ends each sequence with verify and a request one option away, and also runs as a child process without the cross-checks; its sampling and replay gaps are R46-3.

## Round 46 — 2026-12-28: 3997a8480 (unmerged basalt/agent-step 12ed1a767 with basalt-backend 412db1818), against 92e29881c

New since round 45: its responses: `verify` keeps nothing for a request that asks for its certificate (df5eebd1b, `requestAsksCertification`), the cache property through the library `verify` with a step one option away (12ed1a767), and `reader-diff` failing without Mermaid, on newly refused real diagrams and on crashes (412db1818). Both reviewers found sound: `requestAsksCertification` equals the strict and plan-certify terms of `certificationAsked`, so no certification answer changed and no request that asks a certificate is served a kept entry; the child process runs without Scene assertions and with the run's seed; `reader-diff` exits 2 without the reference and `real-drew-refused` holds without Mermaid. Six findings were proposed; all survived cross-examination and the integrator's check, merged into four.

### R46-1. Important. `reader-diff`'s crash class misses serializer and facts crashes on refused sources, and Basalt's own invariant failures

- Where (3997a8480): `eval/basalt/ci/reader-diff.ts:140` and `:145` (`roundTrip` catches a `serializeMermaid` or `describeMermaidFacts` throw and returns `ok: false` without `threw`), `:340` (the crash list), `:343` (round trip judged only when the render draws), `:94` and `:337` (a render throw is a crash only when `renderErrorOrigin` says `engine`); `src/agent/error-origin.ts:9-12` (a plain `Error` is the source's).
- Claim: a serializer or facts crash on a source the typed parse accepts and the render refuses is reported nowhere, and such sources are common among mutants. Separately, Basalt states its invariants as plain `Error` (24 sites in `src/basalt`, e.g. "Direct kernel omitted an authored node"), which the origin rule and `verify` (`RENDER_FAILED`, origin source) attribute to the author, so a candidate that trips one passes unless an unmutated real diagram or a Mermaid-accepted mutant is refused.
- Evidence: a fake candidate whose `serializeMermaid` throws `TypeError` where the written text's render refuses (`/tmp/claude-0/s/930823238241/scratchpad/review/a/r46/fake`): exit 0 at count 30 (Reviewer A; 643 rows "serialize throws") and at count 10 (integrator's run); with `threw: true` on both catches, `crash new: 643`. A fake throwing that Basalt message as plain `Error` on wide-character Flowchart mutants exits 0; as `TypeError`, exit 1 with `crash new: 6` (`/tmp/claude-0/s/930823238241/scratchpad/review/b/r46/fake-plain`, `fake-type`). No real diagram or generated mutant hits one of the 24 Basalt throws today (cross-examination: 0 of 2,728 refused sources).
- Suggested change: `threw: true` on the two internal round-trip catches; Basalt's invariant throws use one error class that `ORIGINS` maps to `engine`, which fixes `verify`'s attribution and the crash class together.
- How to confirm: both fake candidates exit 1 with `crash new` non-empty; base = candidate still exits 0; a row in the error-origin test classifies a Basalt invariant throw as `engine` and `verify` reports `INTERNAL_ERROR` for it.

Response: reader-diff's part fixed on basalt/reader-diff: `roundTrip` sets `threw` on its serializer and facts catches, so they count as `crash` on any source the typed parse accepts, the render refused included. The reviewers' fake (`review/a/r46/fake`, base `review/wt`, count 10) exits 1 with `crash new` 206 (exit 0 before the change); base = candidate = 9a59334c5, all families, count 200, with the reference, exits 0 (`crash also on base` 8, unchanged). The src part, on basalt/engine-errors (decision 94(6)): 25 `throw new Error(` sites in `src/basalt` that state an engine invariant, the non-finite ELK result production rethrows, and `NonFiniteDirectPlacementError` now throw `BasaltInvariantError` (`src/basalt/invariant-error.ts`), which `ORIGINS` maps to `engine`, so `verify` reports `INTERNAL_ERROR`. `LayoutPassContractError` was not reused: it names a layout pass and one of six pass contracts, and `place-families.ts` lets it escape the candidate fallback that today retries these failures. The Swimlane routing failure (`lanes.ts` `fail`) stays a plain `Error`: it is a search outcome the controller retries, not an invariant. `src/__tests__/basalt-engine-errors.test.ts` (two real throw sites attributed to the engine; `verify` reports `INTERNAL_ERROR` for one forced in a layout) fails 3 of 3 at 5ee88b8dc. Digest 6025a75ffcc61603 unchanged; `verify` payloads equal on all 656 real diagrams. Reviewer B's fake throwing `BasaltInvariantError` on wide-character Flowchart mutants: `reader-diff` exits 1 with `crash new` 6.

### R46-2. Minor. `verify` with `certify: true` no longer keeps entries that a following ordinary request reads

- Where (3997a8480): `src/agent/verify.ts:440-448` (the guard and its comment), `src/shared/certification-ask.ts:36-38`, `src/__tests__/output-cache.test.ts:102-108`.
- Claim: `certify` is a control option outside `renderOptions` (`render-contract.ts:93`), so the output-cache keys of `verify {certify: true}` and a following SVG or layout request without it are equal. At 92e29881c that follower read `verify`'s entries; now it lays out and draws again. The comment's "would never read them" holds for `layoutSafety: 'strict'`, which is in the key, not for `certify`. No output is wrong. R45-2's claim was wrong for `certify`, and so was Reviewer A's round-46 "no ordinary request loses its keep", which A withdrew in cross-examination.
- Evidence: `verify {certify:true}`, then `renderMermaidSVG(src)`, then `layoutMermaidWithReceipt(src)`, Scene assertions off (integrator's run of `/tmp/claude-0/s/930823238241/scratchpad/review/b/r46/certkeep.ts`): 92e29881c stores two entries, SVG hit, layout hit; 3997a8480 stores nothing, SVG miss and store, layout miss and store.
- Suggested change: guard on `layoutSafety === 'strict'` only and fix the comment; a certify follower still misses the uncertified entry and replaces it, as before.
- How to confirm: the `certify` row of `output-cache.test.ts` with SVG and layout steps run without `certify`, expecting hits; it fails at 3997a8480.

Response: Fixed in `b583546ec`: the guard is strict layout safety alone (in the key); `requestAsksCertification` is removed. The certify row expects one layout and two entries (fails with `df5eebd1b`'s guard: three layouts); the strict row fails with no guard (two stores). Certify step 0.692 of the CPU (control 0.991). CI machine 2: verify with certify then plain SVG and layout over 3,000 generated and 3,280 damaged sources, 0 cached answers differ from uncached.

### R46-3. Minor. The cache property catches a missing key term only by sampling luck, and its counterexamples do not replay

- Where (3997a8480): `src/__tests__/helpers/output-cache-soundness.ts:35-37` (the final pair samples one axis and value), `:56-75` (no per-case isolation), `src/__tests__/property-output-cache-soundness.test.ts:24` (`numRuns: 40`).
- Claim: each run tests one axis and value after `verify(first)`, so at the pinned seed some single key-term mutations pass outright, and many of those it catches are caught through entries earlier runs left in the process-wide cache, so the shrunk counterexample does not contain the dropped term and `{seed, path}` replays as a pass.
- Evidence: in `/tmp/claude-0/s/930823238241/scratchpad/review/a/r46/mut`, dropping `padding` from the layout key, or `nodeSpacing` from the SVG key, passes both tests (2 pass) at the pinned seed while a direct probe finds 5 and 14 families served wrong; `MUT_LAYOUT=padding` passes seeds 1-8 and is caught at 200 runs (Reviewer A; Reviewer B reran both: 2 pass). Reviewer B's `svgmut` fails at a counterexample that sets no `padding` and replays as a pass (`/tmp/claude-0/s/930823238241/scratchpad/review/b/r46/replay.ts`).
- Suggested change (agreed in cross-examination): a per-case nonce line (`%% case <n>`) in the property's source, so each case is self-contained and replays; and one deterministic table in `output-cache.test.ts` that, for each key term, runs `verify` with it set and then SVG and layout JSON with only that term changed, each against a cold render, on Flowchart and one non-graph family. The property keeps the job of catching terms nobody listed.
- How to confirm: with each of the four scratch mutations the table fails; with `padding` dropped from the SVG key the property's printed `{seed, path}` fails when replayed in a fresh process.

Response: Fixed in `56376c43f`: a per-key-term table (16 terms, Flowchart and Event Modeling) and property cases that append `%% case <n>`, so a replay fails in a fresh process. The table fails for each of four mutations; six of its rows cannot fail on their examples, which is R49-3.

### R46-4. Minor. `fewer-texts-than-mermaid` uses the candidate's text count as its reason, so an improvement is reported as new

- Where (3997a8480): `eval/basalt/ci/reader-diff.ts:347` (reason `${render.texts}`), compared at `:451`.
- Claim: a candidate that restores one label of an old finding (base 2 texts, candidate 3, Mermaid 4), or adds any non-empty `<text>`, turns it into `fewer-texts-than-mermaid new` and fails the run. Losses are already caught by `fewer-texts-than-base`. A false failure, not a missed break.
- Evidence: base = candidate with the reference lists `official/block:block.md#4` (2 texts against Mermaid's 4) as also on base (Reviewer A's run); the flip follows from the key at `:451` (code reading, both reviewers).
- Suggested change: give the class an empty reason, or call it new only when the candidate's count is below the base's.
- How to confirm: a fake candidate that adds one `<text>` to block output exits 1 now and 0 after the change.

Response: fixed on basalt/reader-diff: `fewer-texts-than-mermaid` has an empty reason, so a source short on both checkouts is also on base whatever the counts; a further loss there is `fewer-texts-than-base`. A fake adding one `<text>` to every Block render (`--family block --count 200`) exits 1 before the change (`fewer-texts-than-mermaid new` 4) and 0 after (the 4 listed as also on base); base = candidate still exits 0.

## Round 47 (pre-merge, decision 93(1)) — 2026-12-28: basalt/kit-cutover 31777f648, against basalt-backend 9eddc33a8

Decision 94(2) (Use Case takes `classDef default`) and 94(4) (the silent style-line losses reported). Both reviewers found sound: on the 656 real diagrams only `official/usecase:usecase.md#17` changes (SVG outline and link colour), with no new warning or refusal; Use Case `default` reaches exactly what Mermaid 12.2.0's `usecaseDb.ts` styles (actors, use cases, JSON nodes, notes, boundaries, relationships, note links) with its precedence (default, own classes and `:::`, `style`), consistently in ASCII and through the serializer; a bad value in a now-used `default` is refused as a used class is in every family; Requirement `style`, `class` and `:::` and ER `class` naming nothing are reported consistently. Three findings proposed, merged into two; both survived cross-examination and the integrator's check.

### R47-1. Important. ER `class` and `style` naming a subgraph: the class is dropped with a wrong diagnosis, and `style` mints a second element with the group's id

- Where (31777f648): `src/er/parser.ts:1003` (`class` falls to `reportUnappliedStyle(..., 'entity')`), `:1006-1008` (`style` calls `ensureEntity`), the message in `src/shared/authored-style-paint.ts:100-110`.
- Claim: Mermaid 12.2.0 applies ER `class` and `style` to a subgraph (`erDb.ts` `setClass` 303-318 and `addCssStyles` 182-205 through `subGraphLookup`; the reference gives `G` `cssClasses: hot`, `cssCompiledStyles: ["fill:#ff0000"]`). Ours drops a group's class, and the warning cb62331a2 adds says "G names no entity above that line ... Correct the name, or move the line below what it names", which is false for a group declared above. `style G` on a group mints an entity `G` beside the group: two elements with `data-id="G"` (a duplicate public identity and a wrong drawing), with no warning.
- Evidence: `erDiagram\nsubgraph G\nA ||--o{ B : has\nend\nstyle G fill:#ff0000` renders two `data-id="G"` (integrator's run, and both reviewers at 31777f648 and 9eddc33a8); `... classDef hot fill:#ff0000\nclass G hot` gives that `INEFFECTIVE_CONFIG` and no `#ff0000` (integrator's run). The drop and the phantom entity were already present at 9eddc33a8; the wrong diagnosis is new. Real ER diagrams using `subgraph` (three) style no group.
- Suggested change: in ER `class` and `style`, look up groups before entities; record the class or style on the group and project it to the group's inline style, as Flowchart subgraphs do; never mint an entity for a group id.
- How to confirm: rows at the ER reader/verify boundary: with `subgraph G ... end` plus `class G hot` or `style G fill:#ff0000`, the SVG has exactly one `data-id="G"`, the group carries the paint, and `verify` reports nothing for the line; both rows fail at 31777f648.

Response: fixed. A `class`, `style` or classed relationship end naming a
subgraph styles its frame: fill, border and title colour, and the border's
width in routing and captions. No `style` line creates an entity for a
subgraph's id. The typed body, writer and terminal report follow, and a class
inside its own subgraph is reported, since Mermaid applies one only after
`end`. Left as they are: a declaration (`G`, `G:::hot`, `G { … }`), or a
relationship written above the subgraph, still draws an entity with that id.

### R47-2. Minor. The Swimlane and Agentflow `linkStyle` check is a partial copy of Flowchart's rule: it misses opaque Swimlane bodies and a `linkStyle` written before its link

- Where (31777f648): `src/agent/flowchart-unsupported.ts:290-296` (`linkStylePastEndWarnings`, new, graph-based), used at `src/agent/swimlane-body.ts:70` and `src/agent/agentflow-body.ts:143`; Flowchart's source-order rule `linkStyleIndexWarnings` (`:252-288`) is reached only through `flowchartUpstreamRejectedSyntaxWarnings` (`:141`).
- Claim: one rule now has two implementations. The new one sees only the finished graph's link count, so it misses a `linkStyle` written before its link (Mermaid 12.2.0 rejects it in both families: `agentflowDb.updateLink` checks the index against the links read so far; Swimlane uses `createFlowDiagram`), and an opaque Swimlane body takes `flowchartUnsupportedSyntaxWarnings`, which has no `linkStyle` rule, so a past-end index is not reported there at all.
- Evidence: `swimlane-beta\nsubgraph L\nA["`**x**`"] --> B\nend\nlinkStyle 0,9 stroke:#ff0000` gives only `flowchart_markdown_string` (integrator's run); `swimlane-beta\nsubgraph L\nA --> B\nend\nlinkStyle 1 stroke:#ff0000\nB --> A` and the Agentflow equivalent give no warning and draw the link red, while the reference rejects both ("Cannot set properties of undefined (setting 'style')") and Flowchart reports `flowchart_link_style_index` (Reviewer A). `flowchartUpstreamRejectedSyntaxWarnings(swimlaneFlowchartSource(src))` reports both Swimlane cases (cross-examination). 0 real Swimlane or Agentflow diagrams use `linkStyle`.
- Suggested change: one source-order rule: export `linkStyleIndexWarnings`, call it for Swimlane (opaque and typed) on `swimlaneFlowchartSource`, give it a link-counting reader parameter for Agentflow (its source is not Flowchart text), and delete `linkStylePastEndWarnings`; warnings carry a line as Flowchart's do.
- How to confirm: rows in the new table of `src/__tests__/authored-style-color-admission.test.ts` for the opaque Swimlane source and the two "before its link" sources, expecting `UNSUPPORTED_SYNTAX`; all three fail at 31777f648.

Response: fixed. One source-order rule, `linkStyleIndexWarnings`, serves
Flowchart, Swimlane (typed and opaque) and Agentflow, whose links it
counts through a reader argument. `linkStylePastEndWarnings` is gone, and the
new warnings name their line.

## Round 48 (pre-merge, decision 93(1)) — 2026-12-28: basalt/invariant-breaks 46a6ca2af, against basalt-backend 5ee88b8dc

Decision 94(5): the invariant breaks `reader-diff` found on generated input. Both reviewers found sound: 0 of 656 real diagrams change (SVG, ASCII, verify codes, serializer); classic AgentFlow shapes are untouched; the Treeview name and description encoding round-trips through our reader and upstream; (d) agrees with the renderer's decoded fallback and loses no editing. Six findings proposed, merged into four; all survived cross-examination and the integrator's check. Each fix is incomplete for its own failure class or refuses source Mermaid 12.2.0 accepts; none occurs in a real diagram.

### R48-1. Important. AgentFlow metadata after an unclosed shape is rebuilt from the fields Flowchart's reader kept, so every other key is still silently lost

- Where (46a6ca2af): `src/agentflow/parser.ts:326-342` (the rebuild from `authoredShape`, `icon`, `image`, `iconForm`). Cause: `scanFlowchart` (`src/flowchart-lexer.ts:393`) keeps the unclosed string and shape open to the statement's end (the quote inside the block closes the label string), so the AgentFlow lexer finds no top-level metadata region, while `parseMermaid` closes the label at `]` and reads the block as Flowchart v11 data.
- Claim: AgentFlow role shapes Flowchart lacks (`tool`, `refdoc`, ...) make the node a `task`; `instruction`, `model`, the image frame (`w`, `h`, `pos`) and `labelType: markdown` are dropped; `verify` reports nothing and the writer drops them for good. Mermaid rejects the unclosed quote, so this is our generous read losing part of what the author wrote.
- Evidence: in `agentflow-beta\n  flow r[R]\n    c[Check]\n    <line>\n    c --> ok\n  end`, `ok["Acc]@{ shape: tool, instruction: "x" }` draws a task with no warning (integrator's run); `ok["Acc]@{ shape: decision, instruction: "do it" }` keeps only `{shape: "decision"}` and is written without `instruction`; `ok["Acc]@{ img: ..., w: 60, h: 40, pos: "b" }` keeps only `img` (both reviewers). Already present at 5ee88b8dc; the fix closes only part of the class.
- Suggested change: read the block through `readAgentflowMetadata` wherever Flowchart's node reader finds it, and delete the rebuild loop. Not by changing `scanFlowchart` globally: cross-examination showed `parseMermaid` takes its `;` separators from it (`flowchartStatementSpans`, `:597`), so ending an unclosed string at `]` would re-read `A["x]; B[y]` as two statements, and a later closing quote (`A["x] --> B\nC --> D"]`) is one label in ours and in Mermaid. Scope it to AgentFlow (locate the block where Flowchart's node reader stops), or refuse the statement with a syntax error ("unclosed quote before AgentFlow metadata") rather than drop keys.
- How to confirm: rows in the new `test.each` of `src/__tests__/agentflow.test.ts`: `ok["Acc]@{ shape: tool, instruction: "x" }` gives role `tool` and metadata `{shape: 'tool', instruction: 'x'}` before and after `serializeMermaid` (or a named refusal); `ok["Acc]@{ img: "...", w: 60, h: 40 }` keeps `w` and `h`. Both fail at 46a6ca2af.

Response: fixed on basalt/invariant-breaks. The AgentFlow reader now scans each statement with `scanFlowchartOpenLabelQuoteAsText` (`src/flowchart-lexer.ts`): where a shape stays open to the statement's end, the first `"` in its text is text, as the line coalescer and Flowchart's node reader read it, so `ok["Acc]@{ … }` and `ok[Acc"]@{ … }` are a shape and a metadata block that goes through `readAgentflowMetadata` whole. The rebuild loop is deleted. Where a shape is still open before a `@{` after that reading (`ok["<br>("Clean?"]@{ … }`, which Mermaid rejects), the statement is refused as "Unclosed quote before AgentFlow metadata" (new row in the refusal table). `scanFlowchart`, and so `parseMermaid`'s separators, are unchanged; only AgentFlow calls the new scan. `shape: tool, instruction: "x"` gives role `tool` and both keys after either shape, `img`, `w`, `h` all stay, and `label` stays in the metadata, before and after `serializeMermaid`; the four new rows of the `test.each` fail at 46a6ca2af.

### R48-2. Important. Treeview: a box-drawing character in a multi-line `accDescr` still writes output Mermaid rejects

- Where (46a6ca2af): `src/agent/treeview-body.ts:24-27` (the accessibility description written with `writeGrammarText(..., ':;,%{}')`, no box-character escapes), `src/agent/accessibility-envelope.ts:78-80`, the reader `src/treeview/parser.ts:51`.
- Claim: Mermaid's `preprocessBoxDrawing` skips only lines starting `title`, `accTitle` or `accDescr`; the inner lines of an `accDescr { ... }` block are content lines, so a box character there switches it to box-drawing format and our indented node lines fail. Same class as fix (a).
- Evidence: `set_accessibility_description` with `'Layout of src\n├── a.ts is the entry'` returns ok and serializes to a block upstream rejects ("Unexpected indentation without box-drawing characters"); single-line `accDescr:` and `accTitle:` read fine (both reviewers). Upstream reads `#9472;` inside the block and its final `decodeEntities` shows `─` in `<desc>` (cross-examination, from the code). Already present at 5ee88b8dc.
- Suggested change: escape `TREEVIEW_BOX_CHARACTERS` in the accessibility description too, and decode them on TreeView's accessibility read path so the text round-trips.
- How to confirm: in the round-trip test of `src/__tests__/treeview.test.ts`, `accessibilityDescription: 'a\n├ b'` round-trips through our reader and `upstream.publicAccepts` is true; the upstream check fails at 46a6ca2af.

Response: fixed on basalt/invariant-breaks. The writer escapes the box-drawing characters in the accessibility title and description too, and they are decoded wherever TreeView accessibility text is read: the parser and the typed parse hook (`readTreeviewAccessibility`), and the render path's accessibility read in `src/mermaid-source.ts`, so the SVG `<desc>` shows `├` rather than `#9500;`. The set lives once, in `src/treeview/box-characters.ts`. `accessibilityDescription: 'a\n├ b'` round-trips through our reader, `upstream.publicAccepts` is true and the `<desc>` holds `a\n├ b`; the row fails at 46a6ca2af (upstream rejects the written block).

### R48-3. Important. AgentFlow `flow` headers with a trailing `%%` comment are refused, though Mermaid 12.2.0 draws them

- Where (46a6ca2af): `src/agentflow/parser.ts:256-259` (the header's rest goes to `subgraph` with the comment in it) and `:301` (the new refusal).
- Claim: Mermaid's AgentFlow lexer skips inline `%%` comments (`agentflow.jison` 225/304), so `flow f %% note`, `flow f[ok] %% note` and `flow f["ok"] %% note` are flow `f`. The change turned the base's TypeError into a syntax error instead of reading the comment as a comment (rules 2 and 3: the meaning is clear and Mermaid accepts it). The `flow f[Designer] :::c` case is rejected by Mermaid too, so its refusal is consistent.
- Evidence: upstream gives `[["f",""]]`, `[["f","ok"]]`, `[["f","ok"]]`; ours throws "AgentFlow cannot read the header of flow f" for all three (both reviewers; integrator's run for the quoted form); `verify` gives RENDER_FAILED (INTERNAL_ERROR at base). The crash was present at base; the refusal is introduced.
- Suggested change: drop a top-level `%%...` comment (outside quotes and brackets) from the header's rest before building the subgraph; keep the syntax error for rests that still read as a whole title.
- How to confirm: `flow f["ok"] %% note\na --> b\nend` gives one subgraph `f`, label `ok`, holding `a` and `b`; move the `%% note` row of the new refusal table to an accepted-source test. Fails at 46a6ca2af.

Response: fixed on basalt/invariant-breaks. A `flow` header loses its first `%%` outside label text and brackets before it becomes a subgraph, so `flow f["ok"] %% note`, `flow f[ok] %% note`, `flow f %% note` and `flow f["a %% b"] %% note` are flow `f` holding `a` and `b`. The comment is dropped from the header's line before lines are joined too, so a quote in it (`flow f["ok"] %% "x`, found by reader-diff) does not carry the header on to the next line (new `test.each`, all five rows fail at 46a6ca2af). The `%% note` row left the refusal table; `flow f[Designer] :::c`, which Mermaid rejects, is still refused at the header. Other AgentFlow statements still refuse a trailing `%%` (Mermaid's AgentFlow accepts them); that is outside this finding and was reported in the 94(5) report.

### R48-4. Minor. Mindmap: the fix grows a second statement joiner for Markdown Strings instead of deleting it; the two disagree, and a `%%` line still opens a string

- Where (46a6ca2af): `src/mindmap/parser.ts:150` (`MARKDOWN_RECT_OPENING`) and `:160-168` (the rect-only pre-join); the other joiner is `statementClose` and `scanNodeFrame` (`:172`, `:260-269`), which already opens a Markdown String at any shape's description.
- Claim: the rect pre-join keeps a `%%` line inside a string as label text and keeps indentation; `statementClose` drops `%%` lines and trims. The pre-join also opens a string on a whole-line `%%` comment, so source Mermaid accepts is refused.
- Evidence: `a["`x⏎%% c⏎y`"]` draws `%% c` as label text while `a("`x⏎%% c⏎y`")` drops it (Mermaid drops it in both); `mindmap\n  root\n    %% a["`x\n    b\n    c` gives "Unclosed mindmap Markdown String" (integrator's run) where Mermaid reads root with children b and c. Both already present at 5ee88b8dc. With the pre-join deleted (scratch copy), both new (b) cases read as expected, the `%%` cases match Mermaid, and the 15 real mindmaps give identical SVG, ASCII and serializer output; the one side effect is that a multi-line rect Markdown String's continuation indentation is trimmed, as for every other shape and the "Text that runs across lines" divergence row.
- Suggested change: delete `MARKDOWN_RECT_OPENING` and the pre-join; let `statementClose` own Markdown Strings for all shapes.
- How to confirm: rows in the shape-spanning table of `mindmap-gitgraph-grammar.test.ts` for the rect `%% c` case (same label as the round form, comment gone) and the `%% a["`x` case (root with children b, c); both fail at 46a6ca2af.

Response: fixed on basalt/invariant-breaks. `MARKDOWN_RECT_OPENING` and the rect pre-join are deleted; `statementClose` owns Markdown Strings in every shape. `a["`x⏎%% c⏎y`"]` reads `x⏎y`, as `a("`x⏎%% c⏎y`")` and Mermaid do, and `%% a["`x` is a comment, so root has children b and c (new rows in the shape-spanning table; both fail at 46a6ca2af, the round-shape control passes there). The 15 real Mindmap diagrams are unchanged. The indentation side effect is the one the "Text that runs across lines" row in `docs/project/divergences.md` already states for Mindmap shape text, so the row needs no change.

## Round 49 — 2026-12-28: 453480f26 (local merge, never pushed, of basalt/agent-step 56376c43f with basalt-backend ace07f7b9), against 3997a8480

Holds agent-step's R46-2 and R46-3 fixes (verify keeps outputs only for strict safety; the per-key-term table), the engine error class (581b1944d) and the reader-diff crash-class change. Both reviewers found sound: the strict-only keep for every option combination that reaches the output cache (verify then SVG and layout, warm and cold, 33 family examples × 4 option sets, 0 mismatches); cold SVG and layout hashes unchanged on all 132 cases; the property nonce replays; the reader-diff change hides no crash. Seven findings proposed, merged into four; all survived cross-examination (one reviewer's claim that a Swimlane edge to a lane cannot be reached was refuted and withdrawn) and the integrator's check.

### R49-1. Important. A Swimlane edge between a task and the lane that holds it is refused with a false message, now blamed on the engine

- Where (3997a8480): `src/basalt/swimlane/lanes.ts:49` and `:62-65` (an edge whose endpoint is the lane's own id counts as inside the lane and enters its local placement input), the throw at `src/basalt/graph/place/topology.ts:80`.
- Claim: `swimlane-beta LR\n  subgraph c[C]\n    r[R]\n  end\n  r --> c` (also `c --> r`, `inner --> c`, `c --> inner`) is refused with "Referenced shape does not exist: c", which is false; the same nesting under `flowchart LR` draws. 581b1944d makes the throw a `BasaltInvariantError`, so `verify` reports INTERNAL_ERROR (base: RENDER_FAILED, origin source): an author can reach a site the class says is never the source's.
- Evidence: the source above gives INTERNAL_ERROR and `renderMermaidSVG` throws `BasaltInvariantError` (integrator's run, both reviewers); `r --> t` to another lane and `c --> c` draw. The refusal was already present; the engine attribution is new.
- Suggested change: at `lanes.ts:64`, keep an edge out of the lane's local input when either endpoint is that lane's id, so the lane router (whose `ports()` resolves lane endpoints) takes it. In a scratch copy this draws `r --> c` with `verify` clean, and changes only sources that threw before.
- How to confirm: a Swimlane table row: `verify` of the source above reports no RENDER_FAILED or INTERNAL_ERROR and the SVG has an edge between `r` and lane `c`; fails at 453480f26.

Response: fixed on basalt/engine-errors-2 (the refusal predates 581b1944d; 581b1944d made it an engine error). `layoutSwimlaneGeometry` keeps an edge out of its lane's local placement input when either endpoint is that lane's id, so the lane router, which resolves lane endpoints, draws it. A `swimlane.test.ts` row (`r --> c`, `c --> r`, `inner --> c`, `c --> inner`) checks that `verify` reports no RENDER_FAILED or INTERNAL_ERROR, that the one layout edge runs from the task's (or group's) border to the lane's frame, and that the strict SVG carries the edge: 4 of 4 fail at 77702c72f ("Referenced shape does not exist: c"), pass here. Digest and real-diagram `verify` payloads unchanged.

### R49-2. Important. Spacing has no upper bound: author-written spacing exhausts memory on Swimlane, and the overflow error is now blamed on the engine

- Where (3997a8480): admission accepts any non-negative finite spacing (`src/render-contract.ts:287` `nonNegativeNumberSchema` for padding, nodeSpacing, layerSpacing; the class, flowchart and state frontmatter value rules, e.g. `src/class/config-diagnostics.ts:5`); `src/basalt/graph/place/direct.ts:67` (`NonFiniteDirectPlacementError`, now `extends BasaltInvariantError`) and `src/basalt/graph/production.ts:136` (the rewrap into the same class).
- Claim: (a) `%%{init: {"flowchart": {"nodeSpacing": 1e308}}}%%` on a Swimlane makes the render throw `RangeError: Out of memory` under a 3 GB limit; without a limit the process was killed. It is reachable from diagram text alone, and is the same at base. Spacing up to about 1e15 is refused cleanly by the Scene size cap; from about 1e20 the Swimlane path exhausts memory. (b) A Class diagram with frontmatter `class: rankSpacing: 1e308` (or option `layerSpacing: 1e308`) now reports INTERNAL_ERROR (base: RENDER_FAILED, origin source), because the Class layout calls Basalt placement without the certification wrapper and `NonFiniteDirectPlacementError` now extends the engine class; its own doc calls it the only degradable result, which the retry loop consumes, and the rewrap at `production.ts:136` now creates an identical instance of the same class. Flowchart and State already report INTERNAL_ERROR here through `LayoutCertificationError` (also at 1e20 for class), unchanged.
- Evidence: integrator's runs at 453480f26: the init-directive Swimlane gives `RangeError: Out of memory` under `ulimit -v 3000000`; the class source gives INTERNAL_ERROR with `NonFiniteDirectPlacementError`. Both reviewers reproduced; reverting the `extends` and the rewrap (scratch copy) restores RENDER_FAILED for class.
- Suggested change: bound spacing (padding, nodeSpacing, layerSpacing and the family frontmatter spacing values) at admission, near the Scene size cap, and refuse larger values as a config error with origin `config`; this stops the out-of-memory, the class misattribution and the Flowchart/State engine blame together. Keep `NonFiniteDirectPlacementError extends Error` (a retried search outcome, not an invariant) and replace the rewrap with `lastError = error`.
- How to confirm: rows at the admission boundary: Swimlane with the init directive above, Class with `rankSpacing: 1e308`, and Flowchart with option `nodeSpacing: 1e308` each give a config-origin refusal, with no out-of-memory and no INTERNAL_ERROR; the corpus digest is unchanged. The Swimlane row fails (out of memory) at 453480f26.

Response: fixed on basalt/engine-errors-2 (the out-of-memory predates 581b1944d; the Class engine blame was introduced by it). Padding and spacing are bounded at admission by the Scene's maximum extent, 1,000,000 user units (`SCENE_MAX_EXTENT`, `src/shared/scene-extent.ts`, which `SCENE_VALIDATION_LIMITS.maxExtent` now reads): a larger gap cannot fit any drawing it widens, and the real diagrams' largest spacing value is 70 (200 for Treemap's `diagramPadding`, which is out of scope). The `padding`, `nodeSpacing` and `layerSpacing` options above it are refused with RenderConfigError (origin config). Family values above it are named INEFFECTIVE_CONFIG and ignored, the existing path for an out-of-range family value, in the Class, ER (the shared `configSpacing`), Flowchart, State and Requirement readers and diagnostics. Swimlane, which reads the `flowchart` section, now names the values it ignores there (out-of-range ones were already ignored silently). Architecture clamps its spacing to 512, and its `padding` above the bound is refused as config. `NonFiniteDirectPlacementError` extends `Error` again, and production keeps `lastError = error`. Rows in `config-diagnostic-parity.test.ts` (Swimlane init directive, Class, State and Requirement frontmatter, Flowchart, Class and Swimlane options at 1e308) and the bound in `section-a-render-contract.test.ts`: 8 of 8 fail at 77702c72f (the Swimlane row runs out of memory under `ulimit -v 3000000`), pass here. Digest and real-diagram `verify` payloads unchanged.

### R49-3. Minor. Six of the new key-term table's rows cannot fail on their examples

- Where (453480f26): `src/__tests__/output-cache.test.ts:159-174` (`keyTerms`, new in 56376c43f).
- Claim: a row catches a missing key term only if the term changes the cold SVG or layout of its source. On both examples `componentSpacing`, `wrappingWidth`, `graphLayout.quality`, `mergeEdges` (true is the default) and `seed` change neither; `layerSpacing` changes nothing on Event Modeling. `seed` changes output only when both requests are hand-drawn, which the table's fixed `{}` follower cannot express, and no built-in family reads `componentSpacing` (`render-contract.ts:289`). The property's header now leaves listed terms to the table, so these terms are back to sampling luck, the gap R46-3 closed.
- Evidence: both reviewers ran each term with and without, cold: `svg SAME, layout SAME` for those rows; `wrappingWidth` does change output with a long label, `seed` with hand-drawn on both.
- Suggested change: give each row a source and per-row follower options that change the cold answer (a long label for `wrappingWidth`, `mergeEdges: false` on a fan-in, `seed` under hand-drawn); drop `componentSpacing`; assert in each row that the cold answer with the term differs from the cold answer without it.
- How to confirm: delete `wrappingWidth` or `seed` from `renderOptions` in `resolvedRequestKey` (`src/positioning.ts:110`) in a scratch copy: the current table passes, the revised one fails.

Response: fixed on basalt/key-terms. Each row of `keyTerms` now names its source and, where needed, follower options under which the term changes the cold answer, and asserts that the cold SVG and layout JSON with the term differ from those without it: a long label for `wrappingWidth`, a fan-in with `mergeEdges: false` (true is the default), `seed` with hand-drawn on both requests. `layerSpacing` keeps its Flowchart row only (it changes nothing on Event Modeling's example); `componentSpacing` (no built-in consumer) and `graphLayout.quality` (its one value is the default) are dropped, as no source can make them change an answer. With `wrappingWidth` deleted from `renderOptions` in `resolvedRequestKey` (scratch copy), the two `wrappingWidth` rows fail (both pipelines); with `seed` deleted, the four `seed` rows fail (Flowchart and Event Modeling, both pipelines); the old table passes under both mutations.

### R49-4. Minor. The engine-error sweep relabelled re-checks plan §4.5 says to delete

- Where (3997a8480): `src/basalt/graph/place/direct.ts:166` repeats `topology.ts:63` on the same compiled topology; `direct.ts:356` re-checks the singleton precondition `place/setup.ts:638` decided, and `:368` the two nodes built three lines above; `src/basalt/families/er/positioned.ts:116` checks `addRelationship`'s entities against the relationship at the implicit index both callers iterate in order.
- Claim: §4.5: "no re-validation of a field the admitted type already guarantees". The sweep gave each of these a class and an attribution path instead of deleting it; the ER check is forced by the implicit-index API.
- Evidence: from reading the lines (both reviewers); 0 `BasaltInvariantError` constructed over the 656 real diagrams (Reviewer B). Two further sites (`topology.ts:64` root ports, `direct.ts:239` port labels) are unsure and are not part of this finding.
- Suggested change: delete the four checks; make `addRelationship` take the relationship index and read the entities from the model, so a mismatch cannot be written.
- How to confirm: digest and verify payloads on the real diagrams unchanged, typecheck passes, the `BasaltInvariantError` site count drops by four.

Response: fixed on basalt/engine-errors-2. The four re-checks are deleted (`direct.ts`: the root handle `compilePlacementTopology` checks, the singleton precondition `singleGraphLeafPadding` decides, the two-node reachability). ER `addRelationship` takes the relationship index and builds the face from the model's relationship, so a mismatch cannot be written. `BasaltInvariantError` sites: 26 to 22. Typecheck passes; digest and real-diagram `verify` payloads unchanged.

## Round 50 (pre-merge, on fix commits, decision 93(1)) — 2026-12-28: basalt/kit-cutover 3bfbbd788 (R47 fixes, against 31777f648) and basalt/invariant-breaks 512e2fea1 (R48 fixes, against 46a6ca2af)

Both reviewers found sound: on the 656 real diagrams, against basalt-backend 1fd0f9af2, only `official/usecase:usecase.md#17` changes (decision 94(2)); ER group paint precedence and the `classDef default` exclusion match Mermaid 12.2.0's `erDb`, and group `className` and `style` are written back as valid Mermaid after `end`; one source-order `linkStyle` rule (R47-2); Treeview decoding touches only the eight box characters (R48-2); the Mindmap rect pre-join is deleted with no reading lost beyond the documented indentation trim (R48-4). Eight findings proposed, merged into seven; five logged. Dropped as design-only, with no wrong output: group class and style routing written in both ER readers beside `readErStatements` (the readers agree in every case run), and `src/mermaid-source.ts:715` branching on the Treeview family id to read accessibility text.

### R50-1. Important. AgentFlow metadata after an unclosed label is still lost when a later `]` closes the shape; with the rebuild deleted, an edit now moves the node out of its flow

- Where (512e2fea1): `src/flowchart-lexer.ts:403-408` (`scanFlowchartOpenLabelQuoteAsText` re-reads only a shape left open to the statement's end), `src/agentflow/parser.ts:225-231`.
- Claim: in `ok["Acc]@{ shape: decision, instruction: "a ] b" }` (or `ok["Acc]@{ ... } --> d["y]`) the first scan pairs the label's open quote with the value's, a later `]` closes the shape, no metadata block is found and the refusal does not fire; Flowchart's v11 reader takes the block, so `instruction` is lost (already so at 46a6ca2af: the R48-1 class is still partly open). Without the deleted rebuild, `applyOps` with `set_direction` now writes `c --> ok["#35;quot;Acc"]` and `ok@{ shape: "decision", label: "#quot;Acc" }` outside `flow r`: the node leaves its flow and the label is double-encoded, with `ok: true` and no warning in the `applyOps` envelope (`verifyMermaid` on the source reports `CONTENT_DROPPED_ON_ROUNDTRIP`).
- Evidence: both reviewers ran it at 512e2fea1 and 46a6ca2af.
- Suggested change: once AgentFlow has removed every block it classified, a node `parseMermaid` still gives v11 metadata (`authoredShape`, `semanticShape`, `icon`, `image`, `imageFrame`, `iconForm`) is the statement's syntax error, whatever the lexer did; word the refusal to cover an unclosed bracket too.
- How to confirm: rows in `src/__tests__/agentflow.test.ts` for the `"a ] b"` and `--> d["y]` sources: kept `{shape, instruction}` through `serializeMermaid`, or refused; never `ok: true` with `ok` outside `r`. Both fail at 512e2fea1.

Response: fixed on basalt/invariant-breaks. Flowchart's reader reports the node and edge ids it read a `@{…}` block for (`flowchartMetadataTargets`, recorded where `applyNodeMetadata` and the edge-metadata path apply a block). AgentFlow removes every block it classified before handing Flowchart the topology, so any id in that report read a block AgentFlow took for label text, and the statement is refused as "Unclosed quote or bracket before AgentFlow metadata", whatever the lexer did and whichever keys the block holds. This replaces both the six-field check of 289e406ef and the pre-parse refusal of a shape left open before a `@{`, which it covers. The two R50-1 sources and `ok["Acc]@{ label: "Y", instruction: "a ] b" }` (the gap stated at 289e406ef, which kept `label` and lost `instruction`) are refusal rows of the strict-input table, which also asserts that `applyOps` `set_direction` is refused for every row; the first two fail at 512e2fea1, the third at 289e406ef.

### R50-2. Important. The AgentFlow header comment rule cuts a multi-line label line that starts with `flow`

- Where (512e2fea1): `src/agentflow/parser.ts:199` (the per-line `withoutTrailingComment` on every physical line matching `FLOW_HEADER`, before lines are joined).
- Claim: in `agentflow-beta\n  a["Plan the\n  flow %% of work"] --> b` the second line is label text; the strip cuts it to `flow`, the label and bracket are lost and the source is refused. 46a6ca2af and Mermaid 12.2.0 draw the label `Plan the\nflow %% of work`.
- Evidence: integrator's run: "Invalid flowchart statement \"a[\"Plan the<br>flow\": could not fully consume expected edge operator"; both reviewers; verify RENDER_FAILED. Introduced by 512e2fea1.
- Suggested change: strip only a line that starts a statement: coalesce first, take each group's first line when it matches `FLOW_HEADER`, strip its comment, then join; never touch a line continuing an open string, bracket or block.
- How to confirm: an accepted-source row for the source above, giving node `a` with that label and no RENDER_FAILED; fails at 512e2fea1, the five header rows still pass.

Response: fixed on basalt/invariant-breaks (introduced by 512e2fea1, as stated). The source is coalesced first; a group whose first line is a `flow` header with a comment outside label text and brackets has that line's comment dropped, and the lines are coalesced again, until no such header is left. A line that continues an open string, bracket or block is never touched. The statement-level strip of a header's comment is unchanged. `agentflow-beta\n  a["Plan the\n  flow %% of work"] --> b` draws `a` with the label `Plan the\nflow %% of work` (new accepted-source test, fails at 512e2fea1); the five header rows still pass.

### R50-3. Important. An ER declaration naming a subgraph still draws a second element with its id, and `G:::hot` now means two things

- Where (3bfbbd788): `src/er/parser.ts:1043` (`case 'entity'` mints an entity for a subgraph id); `:1036-1039` and `src/agent/er-body.ts:281-282` (only a relationship end's `:::` goes to the group).
- Claim: `G`, `G:::hot` or `G { string a }` after `end` (or `G { ... }` before `subgraph G`) draws a frame and a card both with `data-id="G"`, with no warning (already present). f2180050e makes `G:::hot ||--|| C` paint the frame while `G:::hot` on its own line paints a new red card (new). Mermaid 12.2.0 puts the class on the subgraph (`setClass`, `erDb.ts:303-318`) and draws no entity keyed by a subgraph id (`getData`, `:417-420`): one styled frame. The R47-1 Response left this open.
- Evidence: `erDiagram\nsubgraph G\nA ||--o{ B : has\nend\nG:::hot\nclassDef hot fill:#ff0000` gives two `data-id="G"` (integrator's run, both reviewers); the reference gives G `isGroup`, `cssClasses: hot`, no entity G.
- Suggested change: decide "this id is a subgraph" once, as relationship ends already are; a declaration naming a subgraph creates no entity, its `:::` goes to the group once closed. What happens to attributes on such a declaration (`G { string a }`, which Mermaid drops) is with the owner; until answered, report them, do not draw a second card.
- How to confirm: rows in the `ER %s naming a subgraph paints its frame` table for `G:::hot` after `end` and `G { string a }`: exactly one `data-id="G"` and the frame painted; both fail at 3bfbbd788.

Response: fixed. The creation fold takes the ids of every subgraph the source
opens, so a declaration, relationship end or `style` line naming one, above or
below its block, creates no entity. Its `:::` goes to the subgraph once closed.
`verify` reports attributes, an alias, or nesting by name (`G` inside another
subgraph) as INEFFECTIVE_CONFIG, and the typed body keeps that source whole. A
typed edit cannot give an entity a subgraph's id.

### R50-4. Minor. ER `style` applies to a subgraph wherever it is written, `class` only after `end`; Mermaid applies neither before `end`

- Where (3bfbbd788): `src/er/parser.ts:1015-1020` and `src/agent/er-body.ts:255-261` (`style` reaches any group in the document) against `class` (`src/er/parser.ts:972-975`, only a closed group); the test row "style above it" in `src/__tests__/authored-style-color-admission.test.ts:160-164`, under the comment "Mermaid puts these on the subgraph".
- Claim: `erDb.addCssStyles` and `setClass` look up `subGraphLookup`, filled at `end`, so Mermaid ignores both above or inside the subgraph. Ours paints for `style` silently and reports `class`; the test pins the `style` rule as parity; `divergences.md` has no row. Introduced by f2180050e.
- Evidence: the reference gives `cssStyles: []` for `style G` above and inside, `["fill:#ff0000"]` after `end`; ours paints all three with no warning, and reports `class G` inside (both reviewers).
- Suggested change: one rule for both lines: either report both before `end` (as `class` is), or apply both anywhere with a warning and a `divergences.md` row; fix the test comment.
- How to confirm: `style G` and `class G` inside `subgraph G` give the same verify code and the same frame paint.

Response: fixed. Both lines style a subgraph only after its `end`, and `verify`
reports either one written earlier. The test comment now says so.

### R50-5. Minor. ER frame and card border width are derived twice and disagree on `stroke-width:0`

- Where (3bfbbd788): `src/basalt/families/er/frames.ts:40-46` (`erGroupPaint`: width `>= 0`, else 1.5; recomputed at three call sites `:160`, `:203`, `:547`) and `src/basalt/families/er/route.ts:163-183` (card: `> 0`, else `nodeLineWidth`).
- Claim: `classDef thin stroke-width:0` with `class G,A thin` gives the frame 0 (as Mermaid) and card A 1. The card rule predates this change; the duplicate derivation is new.
- Evidence: both reviewers ran it.
- Suggested change: one helper for card and frame (`>= 0`, as Mermaid draws 0), computed once per element; check G1 on the real corpus (cards change only for authored `stroke-width:0`).
- How to confirm: the source above gives both elements width 0.

Response: fixed. `erBorderWidth` serves cards and frames and takes an authored 0;
the model holds each frame's paint, computed once. No real diagram changes.

## Round 51 (pre-merge, decision 93(1)) — 2026-12-28: basalt/engine-errors-2 2b7b2add4 (R49-1, R49-2, R49-4 fixes), against basalt-backend 77702c72f

Both reviewers found sound: R49-1 draws an edge between a task or nested group and its own lane in LR, TD, RL and BT, with endpoints on the border and the lane frame, ASCII byte-identical to base, and only sources that threw before change; the R49-4 deletions hold (every `placeGraph` caller passes a compiled topology, the singleton precondition covers the deleted check, ER and singleton output byte-identical to base); bounded render options are refused with origin config, and the named family spacing values are ignored and reported; `NonFiniteDirectPlacementError` extends `Error` again; `src/basalt` shrinks. Eight findings proposed, merged into five; all survived cross-examination (one reviewer's `paddingY` claim was refuted) and the integrator's check. R51-1 to R51-3 were already present; R49-2's failure class (an author or caller number that exhausts memory or is blamed on the engine) is not closed.

### R51-1. Important. A Packet diagram's `bitWidth` aborts the process in ASCII

- Where (2b7b2add4): `src/ascii/packet.ts:21` (`Math.ceil(visual.bitWidth / 8)` cells per bit, no cap on the terminal canvas), `src/packet/config.ts:15` (`bitWidth` read with an unbounded `positive` rule).
- Claim: `---\nconfig:\n  packet:\n    bitWidth: 1e6\n---\npacket-beta\n0-15: "Source"` aborts the process in `renderMermaidASCII` (Bun panic, exit 134; `1e9` segfaults, exit 139): a crash from diagram text alone, which the library cannot catch. 1e6 is inside R49-2's new bound. `verify` reports only the SVG Scene cap (RENDER_FAILED), so it does not reveal the crash. Same at 77702c72f.
- Evidence: integrator's run at 2b7b2add4 under `ulimit -v 3000000`: exit 134; both reviewers.
- Suggested change: bound `bitWidth` at its config reader (INEFFECTIVE_CONFIG above the bound), and give the terminal adapter a size cap computed before allocating its document, refused with a typed error (as `AsciiWidthError` does).
- How to confirm: `renderMermaidASCII` of the source above throws a typed refusal or draws within the cap, without aborting; fails (aborts) at 2b7b2add4.

Response: fixed on basalt/engine-errors-2 (already present). `bitWidth`, with the other Packet sizes, is read through the Packet rule table (R51-3), bounded at 1,000,000 and reported above it. The terminal adapter measures its canvas (`bitsPerRow` x cells per bit, by at least four lines per row) before allocating the document, and `assertTerminalCanvas` (`src/ascii/terminal-limits.ts`) refuses one whose text could not fit the certified output ceiling (2,000,000 code units) with `TerminalWorkLimitError` (resource `canvas`, origin source); `verify` reports RENDER_FAILED with origin source. `packet-family.test.ts` (`bitWidth: 1000000` throws `TerminalWorkLimitError`) fails at 2b7b2add4 (out of memory under `ulimit -v 3000000`; the standalone probe aborts, exit 134), passes here; the `packet.bitWidth: 2e6` row of R51-3's table fails there and passes here.

### R51-2. Important. Terminal padding options have no upper bound: `boxBorderPadding: 500` on a two-node flowchart aborts the process

- Where (2b7b2add4): `src/terminal-contract.ts:152-158` (`nonNegativeInteger`, no upper limit) and `:223-233` (`paddingX`, `paddingY`, `boxBorderPadding`); the grid is sized at `src/ascii/grid.ts:84` before any work or output cap runs.
- Claim: `renderMermaidASCII('flowchart LR\nA-->B', { boxBorderPadding: 500 })` aborts the process (exit 134) or throws `RangeError: Out of memory`; `paddingX: 1e8` runs out of memory (`1e6` is refused cleanly by `TerminalWorkLimitError`). Memory runs out while the grid is sized and routed, before a document exists, so a cap on the finished drawing would not catch it. `paddingY` showed no harm. Same at 77702c72f.
- Evidence: integrator's run: exit 134; both reviewers (100 draws 83,635 characters; 300 uses 651 MB).
- Suggested change: bound the three fields at admission in `resolveTerminalOutputPolicy` (a small cap, near the 256 role-style padding and `TERMINAL_ROUTE_CHANNEL_LIMIT` use) and refuse larger values with `TerminalOutputPolicyError('INVALID_FIELD')`.
- How to confirm: `resolveTerminalOutputPolicy({ boxBorderPadding: 257 })` (and `paddingX`, `paddingY`) throws INVALID_FIELD and 256 is admitted; at 2b7b2add4 they are admitted and the 500 render aborts.

Response: fixed on basalt/engine-errors-2 (already present). `resolveTerminalOutputPolicy` admits `paddingX`, `paddingY` and `boxBorderPadding` from 0 through `TERMINAL_MAX_PADDING` = 256 cells and refuses others with `TerminalOutputPolicyError('INVALID_FIELD')`; the option schema states the maximum. 256 is the largest padding a Style role may set (`src/scene/role-style-contract.ts`) and the corridor allowance card routing already has (`TERMINAL_ROUTE_CHANNEL_LIMIT`), and a 256-cell `boxBorderPadding` on a two-node flowchart draws 533,539 characters, inside the 2,000,000 output ceiling. No test or real diagram sets more than 5 (the 60 and 90 in tests are role-style paddings). `terminal-output-contract.test.ts` (256 admitted, 257 refused for each field, the `boxBorderPadding: 500` render refused) fails at 2b7b2add4 (257 admitted; the 500 render runs out of memory under `ulimit -v 3000000`), passes here.

### R51-3. Important. Family geometry values outside the six named readers are still unbounded: overflow is blamed on the engine, and State draws empty boxes

- Where (2b7b2add4): `src/state/config.ts:144-147` and `:164-167` (`padding`, `radius`, `fontSize`, `compositTitleSize`, `forkWidth`, `forkHeight`, `noteMargin`, `dividerMargin` through local unbounded `positive`/`nonNegative`, with diagnostics at `:112-113` and a new private `spacing` copy at `:54-61`); the Mindmap, Kanban (`src/kanban/config.ts:10`, inline), Ishikawa, Sequence, Journey, Gantt, Quadrant, XYChart and Event Modeling readers; `src/requirement/layout.ts:25` (`metric` clamps at 2000 silently).
- Claim: each family states each rule twice, in its reader and its diagnostics table, so R49-2's bound was added per site and missed these. State `padding: 1e308` draws both states as 0×0 rects in the default render (content lost, only LAYOUT_UNCERTIFIED); State `padding: 1e20`, `dividerMargin`, `forkWidth`, `forkHeight`, `compositTitleSize`, `fontSize` at 1e20–1e308, and at 1e308 `mindmap.padding`, `kanban.padding`, `ishikawa.diagramPadding`, journey and sequence `diagramMarginX/Y`, `sequence.width`, `gantt.barHeight`, quadrant chart sizes and paddings (`pointRadius` at 1e9), `xychart.width/height`, `eventmodeling.rowHeight` give INTERNAL_ERROR. Requirement `rect_padding: 5000` renders byte-identically to 2000, silently, while its diagnostics accept it. All were already present.
- Evidence: both reviewers ran each case at 2b7b2add4 and 77702c72f.
- Suggested change: one rule table per family (`Record<string, ConfigValueRule>`, using the shared bounded `spacing`/`positiveSpacing` rules in `src/shared/config-value-rules.ts`), read by both the reader and the diagnostics (for example `configValue(section, key, rules)`); delete the local predicates and copies. Values above the bound are INEFFECTIVE_CONFIG and ignored, as in the six families.
- How to confirm: rows in the R49-2 table of `config-diagnostic-parity.test.ts` for each reader above at those values: exactly INEFFECTIVE_CONFIG with the field named, no INTERNAL_ERROR, and `renderMermaidSVG` draws; Requirement `rect_padding: 5000` is reported or its clamp stated. All fail at 2b7b2add4.

Response: fixed on basalt/engine-errors-2 (already present). Each family now has one exported rule table, read by its reader through `configValue(rules, section, key)` (`src/shared/config-value-rules.ts`) and by its diagnostics: `STATE_VALUE_RULES` (all eight fields, the local predicates and `spacing` copy deleted), `MINDMAP_`, `KANBAN_`, `ISHIKAWA_`, `SEQUENCE_`, `JOURNEY_` (font sizes through a `positiveCssSize` bounded at the extent), `GANTT_`, `QUADRANT_`, `XYCHART_` and `XY_AXIS_`, `EVENTMODELING_`, `REQUIREMENT_`, `PACKET_` and `ARCHITECTURE_VALUE_RULES`. Sizes and gaps use the shared bounded `spacing`/`positiveSpacing`; above the bound a value is ignored and named INEFFECTIVE_CONFIG. Requirement no longer clamps silently: its card metrics (`rect_padding`, `rect_min_width`, `rect_min_height`, `line_height`, `fontSize`) are admitted through 2000, as the clamp allowed, and larger values are ignored and reported, so `rect_padding: 5000` draws the default padding with a warning. Gantt's diagnostics now follow its reader's exact `tickInterval` match, so `1Day`, which never had an effect, is reported. Rows in the `config-diagnostic-parity.test.ts` table (exactly one INEFFECTIVE_CONFIG with the field, and SVG and ASCII draw) for State's six named fields at 1e20 and 1e308, `mindmap.padding`, `kanban.padding`, `ishikawa.diagramPadding`, journey `diagramMarginX/Y` and `taskFontSize`, sequence `diagramMarginX/Y` and `width`, `gantt.barHeight`, quadrant `chartWidth`, `chartHeight`, `quadrantPadding`, `titlePadding` (1e308) and `pointRadius` (1e9), `xyChart.width/height`, `eventmodeling.rowHeight` and `requirement.rect_padding: 5000`: 31 of 31 fail at 2b7b2add4, pass here. Every other family reader was swept at 1e308 and 2e6 for each numeric key, under `ulimit -v 3000000`: none fails. The sweep's silent clamps and ignores now read rule tables too, with today's drawing kept (SVG and ASCII byte-identical to 2b7b2add4 for each case, including `.inf`, `px` strings and the rounding edges): a rule may clamp (`clampedNumber`), and then `configValue` returns the clamped value and the diagnostic says the value is clamped to its range. Block `padding` (`BLOCK_VALUE_RULES`, `src/block/config.ts`) is drawn at most 200; Architecture `iconSize` 12-40, `fontSize` 10-24 and `nodeSeparation` 0-512 are clamped at both ends where they were, and `idealEdgeLengthMultiplier` where its layer gap leaves 8-512; treeView `paddingY` (0-1000) and `rowIndent` (1-1000) are ignored outside their range and treeView gained config diagnostics. Their rows (one INEFFECTIVE_CONFIG with the field; each clamped value draws as the end of its range) fail at 2b7b2add4 (14 of 14), pass here. Left as they are: `flowchart.wrappingWidth` (unbounded positive: a wider wrap only stops wrapping and draws); `gitGraph.mainBranchOrder` (an order, not geometry). Radar, Sankey, C4, Treemap and Pie were already bounded; Railroad, Use Case, Venn, Cynefin and AgentFlow's own section read no numeric key. Digest and real-diagram `verify` payloads unchanged.

### R51-4. Minor. Architecture and Event Modeling `padding` above the bound now refuses the whole render, ASCII included

- Where (2b7b2add4): `src/svg-family-hooks/eventmodeling.ts:12` and `src/architecture/config.ts:253` → `src/svg-family-hooks/architecture.ts:19` pass any finite padding into RenderOptions; the refusal at `src/render-contract.ts:926`.
- Claim: every other family ignores a family padding or spacing value above the bound and reports it; these two refuse the request with "Family X returned invalid normalized RenderOptions: render option \"padding\" must be ...", naming an option the author never set, and `renderMermaidASCII`, which drew these at base and does not use padding, now throws. Introduced by 53c99f2de.
- Evidence: `architecture: padding: 2e6` and `eventmodeling: padding: 2e6`: ASCII drew at 77702c72f, throws `RenderConfigError` at 2b7b2add4 (Reviewer A; Reviewer B confirmed Architecture).
- Suggested change: read `padding` in both through the `spacing` rule; above the bound, ignore it and report `architecture.padding` / `eventmodeling.padding` as INEFFECTIVE_CONFIG.
- How to confirm: rows giving INEFFECTIVE_CONFIG with the field, and both SVG and ASCII succeed; both fail at 2b7b2add4.

Response: fixed on basalt/engine-errors-2 (introduced by 53c99f2de). Architecture and Event Modeling read `padding` through their rule tables (`spacing`), so a value above 1,000,000 is ignored and named `architecture.padding` / `eventmodeling.padding` INEFFECTIVE_CONFIG instead of reaching the RenderOptions check; Event Modeling gained config diagnostics, which it lacked. Rows at `padding: 2e6` (one INEFFECTIVE_CONFIG with the field, SVG and ASCII draw): 2 of 2 fail at 2b7b2add4 (RenderConfigError in both outputs), pass here.

### R51-5. Minor. AgentFlow drops `flowchart.nodeSpacing` and `rankSpacing` above the bound without a warning

- Where (2b7b2add4): `src/svg-family-hooks/agentflow.ts:11` (`resolveFlowchartRenderOptions`, whose `configNumber` in `src/flowchart-config.ts:50,62` drops values above the bound); only Swimlane gained the diagnostic loop (`src/swimlane/config.ts:27`).
- Claim: `---\nconfig:\n  flowchart:\n    rankSpacing: 2e6\n---\nagentflow-beta\n  flow r[R]\n    a[A] --> b[B]\n  end` draws at default spacing with `verify` `[]`; at base it reported RENDER_FAILED. Flowchart and Swimlane name the key. Introduced by 53c99f2de.
- Evidence: both reviewers; `rankSpacing: 300` changes AgentFlow's output, so it reads the key.
- Suggested change: one helper for the `flowchart` section's diagnostics, used by every family that reads it through `resolveFlowchartRenderOptions` (Swimlane, AgentFlow), instead of Swimlane's own loop.
- How to confirm: an AgentFlow row giving exactly one INEFFECTIVE_CONFIG with field `flowchart.rankSpacing`; fails at 2b7b2add4.

Response: fixed on basalt/engine-errors-2 (introduced by 53c99f2de). `FLOWCHART_VALUE_RULES` (`src/flowchart-config.ts`) is read by `resolveFlowchartRenderOptions`, by Flowchart's diagnostics, and by `flowchartSectionDiagnostics` (`src/flowchart/config-diagnostics.ts`), which Swimlane and AgentFlow, the families that read the `flowchart` section without owning it, both use; Swimlane's own loop is deleted. The AgentFlow row (`flowchart.rankSpacing: 2e6`, exactly one INEFFECTIVE_CONFIG with that field) fails at 2b7b2add4 (no warning), passes here.

## Round 52 (scheduled) — 2026-12-28: the four unreviewed fix commits in basalt-backend fd0819852 (6a7195a88, fa8c51ace, 289e406ef, d97383997), against c3eb55fe4

Both reviewers found sound: no AgentFlow source drawn correctly before is now refused (244 sources plus about 1,400 generated `@{` combinations; every new refusal had lost metadata at 512e2fea1); SVG byte-identical over 157 AgentFlow and 116 ER sources; `flowchartMetadataTargets` changes no Flowchart output and retains nothing across renders; ER renderer, ASCII, typed body, writer and verify agree for subgraph ids above, below and inside their blocks, quoted and bare, `G:::hot`, `style`/`class` inside, aliases and attributes; typed edits draw no duplicate data-id; one `erBorderWidth`; deterministic over 42 warm and cold renders. Eight findings proposed, merged into five; all survived cross-examination with corrections noted, and the integrator reproduced R52-1, R52-2 and R52-3. Dropped: the two parallel ER readers (design only; no disagreement found).

### R52-1. Important. The ER writer writes a relationship end that names a subgraph without quotes: Mermaid rejects or misreads the output

- Where (fd0819852): `src/agent/er-body.ts:469-470` (`pushRelation` writes the raw `relation.from`/`relation.to` when the end is not an entity); the subgraph header at `:570` quotes the same id.
- Claim: `erDiagram\n"end" ||--|| C : x\nsubgraph "end"\nA\nend` is written `end ||--|| C : x`, which Mermaid 12.2.0 rejects (parse error, got 'END'); verify is silent and typed edits succeed, so `applyOps` writes Mermaid that Mermaid cannot read (same for `"1"`). `"Billing domain"` is written bare and read back as two entities; verify reports CONTENT_DROPPED_ON_ROUNDTRIP for that one. Divergences rows 642 and 711 say the relationship is written as authored and the id quoted. Present at c3eb55fe4 for relationships below the block; 6a7195a88 extended it to relationships above.
- Evidence: integrator at fd0819852: written `erDiagram\n  end ||--|| C : x\n  subgraph "end"…`, verify `[]`; both reviewers ran the reference.
- Suggested change: one quoting helper for a subgraph id, used by the subgraph header and by every relation end that is not an entity.
- How to confirm: rows in `src/__tests__/agent-er.test.ts` for ids `Billing domain`, `end` and `1`, relation above and below the block: the written relation end is quoted and the output re-parses to the same relations and subgraphs. Fails at fd0819852.

Response: fixed. `renderErSubgraphId` writes a subgraph's id in its header and
at every relationship end that is not an entity.

### R52-2. Important. AgentFlow metadata after a `:::class` goes to a phantom node

- Where (fd0819852): `src/agentflow/parser.ts:66-77` (`metadataDeclaration`; the id pattern at `:72` includes `:`, and the shape lookup at `:68` misses a shape followed by `:::c`).
- Claim: Mermaid 12.2.0 draws `A:::c@{ shape: tool } --> B` as one node A with class `c` and the tool role; ours attaches the block to `A:::c`, draws a third node `A:::c` and leaves A without its role (`A["x"]:::c@{…}` draws a node `:::c`). The writer emits `A:::c[A:::c]`; verify reports only CONTENT_DROPPED_ON_ROUNDTRIP. AgentFlow removes the block itself, so the R50-1 refusal cannot see it. Already present at c3eb55fe4.
- Evidence: integrator at fd0819852: data-ids `A | B | A:::c`; both reviewers ran the reference.
- Suggested change: drop a trailing class shorthand before locating the shape and id (`consumeClassShorthandPrefix`, already imported, or the shared `flowchartNodeIdLength`), so the target is `A` and the topology keeps `A:::c` for Flowchart to apply the class.
- How to confirm: accepted-source rows in `src/__tests__/agentflow.test.ts`: `A:::c@{ shape: tool } --> B` has exactly nodes {A, B}, A has the tool role and class `c`; the `A["x"]:::c@{…}` variant draws one node A. Fail at fd0819852.

Response: fixed on basalt/agentflow-r52. `metadataDeclaration` drops a trailing class shorthand (`:::name`, read with `consumeClassShorthandPrefix`, top level only) before it locates the shape and id, so the block belongs to `A` and the topology keeps `A:::c` for Flowchart to apply the class. `A:::c@{ shape: tool } --> B` and `A["x"]:::c@{ shape: tool } --> B` draw exactly nodes A and B, A with the tool role and class `c`, before and after `serializeMermaid` (new `test.each`, both rows fail at 012d9dba2).

### R52-3. Minor. The R50-1 refusal reports the wrong source line, through a side channel the reader does not need

- Where (fd0819852): `src/parser.ts:297-311` (module WeakMap, `recordMetadataTarget`, export `flowchartMetadataTargets`), written at `:314` and `:1697`; read at `src/agentflow/parser.ts:316-322` (`grammar.findIndex(line => line.includes('@') && line.includes(id))`).
- Claim: the reader knows where it read each block but records only the id; AgentFlow guesses the row by substring search, so any earlier line with an `@` and the id as a substring takes the error. Verify, CLI and MCP point at an unrelated line. Introduced by 289e406ef and d97383997.
- Evidence: integrator: `agentflow-beta\n  ab e1@--> cd\n  a["Acc]@{ label: "Y", instruction: "x ] y" }` is refused at line 2 (the harmless edge); both reviewers.
- Suggested change: have Flowchart's internal parse take an option that refuses an unclassified `@{` block where it reads it, on both the node and the edge-metadata paths (`applyNodeMetadata`, `applyFlowchartEdgeMetadata`), throwing `MermaidSyntaxError` at its row and column; AgentFlow passes it and `locateTopologyError` maps the position. Delete the WeakMap, `recordMetadataTarget`, the export and the search.
- How to confirm: the source above is refused at line 3 (and the reviewer's four-line variant at line 4); the R50-1 rows and an unclassified edge-id block are still refused. Fails at fd0819852.

Response: fixed on basalt/agentflow-r52. `parseMermaid` takes an internal `FlowchartParseOptions` with `unreadMetadata`; Flowchart's reader throws it as a `MermaidSyntaxError` where it reads a `@{…}` block, on the node paths (`consumeMetadataNode`, `consumeNodeMetadataSuffix`) and the edge-metadata path, so the statement's location is set there and `locateTopologyError` maps it. AgentFlow passes it. The WeakMap, `recordMetadataTarget`, `flowchartMetadataTargets` and the `findIndex` search are deleted. The source above is refused at line 3 and the four-line variant at line 4 (new `test.each`, both fail at 012d9dba2); the R50-1 refusal rows still pass. I found no AgentFlow source that reaches Flowchart's edge-metadata path unclassified (AgentFlow classifies `e1@{…}`, `e1 @{…}` and `e1@ {…}`), so the edge path is held at `parseMermaid` with the option (a new test, fails at 012d9dba2, where the option does not exist).

### R52-4. Minor. AgentFlow reads `%%` as a comment only after a `flow` header, in two places with a re-scan loop; Mermaid reads it after any statement

- Where (fd0819852): `src/agentflow/parser.ts:87-95` (`flowchartGroupsWithoutHeaderComments`, re-coalescing the whole source after each stripped header) called at `:212`, and the per-statement strip at `:222`; `docs/project/divergences.md:665`.
- Claim: Mermaid's AgentFlow lexer treats `%%` not followed by `{` as a comment anywhere outside strings (`agentflow.jison:225`). Ours refuses `agentflow-beta\n  x --> y %% note\n  a --> b` ("Invalid flowchart statement"), and refuses header comments that follow `;` or end a multi-line header whose comment holds a bracket (`flow F["Review\n  loop"] %% see [notes`, `a --> b; flow F %% see (notes`) with "AgentFlow container is missing end"; all draw in Mermaid. The divergences row says reading the rest of the line as a comment is what every other family does, which is false for AgentFlow. The loop is quadratic (1,000 commented headers: 2.6 s against 0.09 s at 512e2fea1). The general gap was already present; the two sites and the loop came in 512e2fea1 and 289e406ef. Real input: no AgentFlow fixture, upstream doc or spec string uses a trailing comment.
- Evidence: both reviewers ran the reference and ours.
- Suggested change: one strip inside the coalescer's per-line step, for AgentFlow, while it still carries its string and bracket state across lines: cut a top-level `%%` (not followed by `{`) to the end of the physical line. Delete `flowchartGroupsWithoutHeaderComments` and the strip at `:222`; correct the divergences row.
- How to confirm: the three sources above draw as Mermaid does; the five header rows and the R50-2 row still pass; `x["a %% b"]` keeps its label.

Response: fixed on basalt/agentflow-r52. `coalesceFlowchartLines` takes `trailingComments`; in its per-line step, with the string and bracket state earlier lines left, it cuts a `%%` that is not followed by `{`, lies outside every region and does not continue a node id to the end of the physical line, then reads the line again. Mermaid reads `b%%x` and `logs%%` as ids (its node-string characters include `%`), so a `%%` right after an id character stays in the id; reader-diff found `fix -.- logs%%`, which Mermaid draws as a node `logs%%`. AgentFlow passes it; `flowchartGroupsWithoutHeaderComments`, `withoutTrailingComment`, `FLOW_HEADER` and the per-statement strip are deleted. `x --> y %% note`, `flow F["Review⏎  loop"] %% see [notes` and `a --> b; flow F %% see (notes` draw as Mermaid 12.2.0 does (new `test.each`, all three fail at 012d9dba2); the five header rows, the R50-2 row `x["a %% b"]` (label `a %% b`) and `a --> b%%x` (target `b%%x`) pass. 1,000 commented headers parse in 97 ms against 1,497 ms at 012d9dba2. The Block `%%` row in `docs/project/divergences.md` now says ours reads it as Mermaid's AgentFlow lexer does, and that Mermaid's Flowchart rejects a `%%` there.

### R52-5. Minor. An ER relationship end inside one subgraph that names another subgraph does not nest it, silently, with no divergence row

- Where (fd0819852): `src/er/creation.ts:79` (`if (subgraphIds.has(id)) return` before the open subgraph's `names.push(id)` at `:82`).
- Claim: Mermaid 12.2.0 nests G in H for `subgraph H / A ||--|| G : x / end` with G's block elsewhere; ours leaves G at the top level, verify says nothing, and the typed body stays typed. A bare `G` listed inside H is reported (INEFFECTIVE_CONFIG `subgraph G.parent`, body opaque), so only the relationship case is silent. Flowchart has the same reading and records it (divergences.md row 686: a link endpoint does not move a subgraph); ER has no row. Partly introduced: at c3eb55fe4 G was drawn as a second card.
- Evidence: both reviewers ran the reference.
- Suggested change: record the ER reading beside Flowchart's row 686 and report the relationship case as the listing case is, or nest both; the first keeps one rule across families.
- How to confirm: verify on the source above names `subgraph G.parent`, and divergences.md has the ER row.

Response: fixed. `verify` reports the relationship as it does the listing
(`subgraph G.parent`), G stays where its block is, and divergences.md has the ER
row. A relationship to a subgraph around the line is not reported.

## Round 53 (pre-merge, decision 93(1)) — 2026-12-28: basalt/edge-names 81821e139 and basalt/layer-reuse d2645a279, merged onto basalt-backend 012d9dba2 (candidate b8004293c, integrator's local merge)

Both reviewers found sound: edge names agree across SVG data-id, layout JSON, ASCII/Unicode regions and verify on every input probed without `#` in node names (authored ids held by a node, nested or empty subgraph, swimlane lane; `style`/`class`/`click`/`@{` targets; State `[*]`, composites, notes, forks; reciprocal, parallel and self-loop edges; 300 random renders); certificate names agree with the SVG; data-ids are escaped; no existing edge selector stops resolving; no edge naming merged since 586bd1d4e was missed. The LayerReuse deletion leaves no code behind and changes no output: normalized SVG equal to 012d9dba2 on 761 real-diagram renders under balanced, strict and hand-drawn, and 959 chain renders exercising the fast path. Over the 656 real diagrams 174 SVGs differ from 012d9dba2, only in ids and the root class hash (integrator). Net −19 non-test src lines. Five findings proposed, all survived cross-examination and the integrator reproduced R53-1; Reviewer B withdrew its "no duplicate data-id is reachable".

### R53-1. Important. A node id ending in `#<digits>` gives two edges the same public name: duplicate SVG data-id, and ASCII/Unicode throws

- Where (b8004293c): `src/shared/edge-selectors.ts:19-31` (`edgeSelectorIndices`: a later edge's `#0`-stripped alias overwrites an earlier edge's full occurrence selector) and `:41-48` (`edgePublicIds`' final `A->B#k` fallback, `:46`, is not checked); consumers `src/ascii/converter.ts:112`, `src/ascii/swimlane.ts:281`, `src/basalt/svg/route-graph-source.ts:114`; the throw at `src/ascii/terminal-document.ts:339`.
- Claim: `flowchart LR\nA --> B\nA --> B\nA --> B#1` names edges 2 and 3 both `A->B#1` (`B#1` is a valid Mermaid node id). SVG writes two `data-id="A-&gt;B#1"`; `renderMermaidASCII` throws "Inconsistent terminal element A->B#1: to" and the meta form returns empty text; the certificate falls back to mark ids; the name verify's DUPLICATE_EDGE reports for edge 2 selects edge 3 in edit operations. Same in Swimlane, AgentFlow and State. The branch's table row uses the one order where the overwrite is harmless. Introduced by 81821e139 for SVG and ASCII (the base wrote unique `edge:` ids); the layout JSON duplicate and the misresolving selector were already present. Real input: 0 (no parsed real diagram has a node id ending in `#<digits>`); an invariant break.
- Evidence: integrator at b8004293c: data-ids `A->B | A->B#1 | A->B#1`, ASCII throws; both reviewers; pure-function fuzz of 20,000 edge lists: 312 duplicates, 340 misresolutions.
- Suggested change: in `edgeSelectorIndices`, set every full occurrence selector `A->B#k` first, then each alias `A->B` only where unset, then authored ids as now. A copy with this order gave 0 duplicates and 0 misresolutions over 20,000 and 50,000 random graphs. It changes which edge `remove_edge "A->B#1"` reaches on this source (edge 2, the one the surfaces name); state that and pin it.
- How to confirm: the row `{ source: 'flowchart LR\nA --> B\nA --> B\nA --> B#1', names: ['A->B', 'A->B#1', 'A->B#1#0'] }` in the "every surface names an edge alike" table of `src/__tests__/builtin-family-layout-backends.test.ts` (it checks layout JSON and ASCII regions too), and a property of `edgePublicIds` at its owner over node names containing `#k`: names unique and `edgeSelectorIndices(edges).get(name) === index`. Both fail at b8004293c.

Response: fixed on basalt/edge-names in f2a39f666 (introduced for SVG and ASCII by 81821e139, as stated; the layout JSON duplicate and the misresolving selector were on the base). `edgeSelectorIndices` sets every occurrence selector first, then each alias only where its spelling is free, then authored ids. On `A -->|first| B`, `A -->|second| B`, `A -->|to B#1| B#1`, `remove_edge "A->B#1"` removed the edge to `B#1` before and removes the second A->B edge now; `A->B#1#0` removes the edge to `B#1` (pinned in `edge-selector-contract.test.ts`). The suggested table row and a property of `edgePublicIds` (names unique, each selecting its own edge, over node names ending in `#k`, with the reduced graph as an example) fail at d03147683 (81821e139 merged with ac5f8a790; b8004293c is not on the remote) and pass after. Real input: 0.

### R53-2. Minor. One public edge name is recomputed by 14 consumers with six spellings of the held-id set

- Where (b8004293c): the rule at `src/shared/edge-selectors.ts:40-58`, `:63-72`; held sets `graphHeldIds`, `positionedHeldIds`, the `reserved` loop in `src/agent/layout-to-rendered.ts:104-108`, and three inline `new Set([...nodes, ...groups])` in `src/basalt/graph/candidate-read.ts:43`, `src/basalt/graph/route/contract-lanes.ts:134`, `src/basalt/svg/route-graph-source.ts:114`; unused default `NONE_HELD`; stale comment `src/basalt/graph/production.ts:102-103`.
- Claim: the name depends only on the admitted graph, yet each consumer rebuilds it (Basalt per candidate and per lane read, as well as at paint); agreement is held by a test table, not by the data. No disagreement was found, so this is design. The production.ts comment says public ids "retain authored edge.id" and are allocated in extraction order; neither holds after 81821e139. Computing once would not by itself fix R53-1.
- Evidence: both reviewers; edge-selector work is about 0.5% of a flowchart-50 profile (no speed claim).
- Suggested change: compute once per graph (Basalt: a `publicId` on the edge presentation row read by the three Basalt sites; elsewhere `graphEdgePublicIds(graph)` / `positionedGraphEdgePublicIds(positioned)` deriving the held set); make `held` required or private; correct the comment.
- How to confirm: no call site builds a held set; the name table passes unchanged.

Response: fixed on basalt/edge-names in 4d1e94ddf. `graphEdgePublicIds(graph)` and `positionedGraphEdgePublicIds(positioned)` derive the held ids; `edgePublicIds` takes node and group ids with no default. Basalt computes the names once per graph in the route model and holds each on the edge's presentation row as `publicId`, read by candidate reads, contract lanes and the SVG writer; Swimlane supplies it on its drawing rows. No call site builds a held set; the production.ts comment is corrected. SVG, certificate, layout JSON, ASCII text and regions, and verify are byte-identical to f2a39f666 on the 656 real diagrams.

### R53-3. Minor. `graphEdgeOccurrences` duplicates `connectorOccurrences`, documents the replaced rule, and its held check is unreachable for C4

- Where (b8004293c): `src/graph-edge-drawing.ts:14-29`; `src/basalt/families/c4/paint.ts:131` and `c4BoxIds` at `:237-243`; `src/basalt/paint/connectors.ts:29-41`.
- Claim: 81821e139 rewrote `connectorOccurrences` and left its twin, now used only by C4, describing the old `edge:A->B#k` rule. C4 relationship ids come from `allocate('c4-rel-N', …)` (`src/c4/parser.ts:609`), which avoids element and boundary ids, so the held check, the fallback and `c4BoxIds` do no work from parsed source (a hand-built positioned layout was not tested).
- Evidence: both reviewers (`Person(c4-rel-1)` plus a Rel gives `c4-rel-1#1`).
- Suggested change: make `connectorOccurrences` generic over the reference type and call it from C4 with `publicId: edge => edge.id!`; delete `graphEdgeOccurrences` and `c4BoxIds`.
- How to confirm: `graphEdgeOccurrences` gone; C4 SVG digest unchanged.

Response: fixed on basalt/edge-names in 0099e0cd5. `connectorOccurrences` is generic over the reference type; C4 passes each relationship's allocated id; `graphEdgeOccurrences` and `c4BoxIds` are deleted. C4 SVGs are unchanged (the corpus digest is unchanged by R53-2..5, ea5180c20df5db26, and no C4 real diagram is among the changed SVGs).

### R53-4. Minor. The design doc still describes the deleted LayerReuse tables

- Where (b8004293c): `docs/design/system/route-contracts.md:938-943`.
- Claim: it says the layered backend can reuse ordered rank assignments and slot plans in bounded tables; d2645a279 deleted them. The transition is finished only when the old form is gone from current docs.
- Suggested change: delete the bullet, or say candidates share no layering or slot work (decision 88).
- How to confirm: `grep -n "slot plans in equal routing gaps" docs/design` finds nothing.

Response: fixed on basalt/layer-reuse. The bullet now says candidates share no layering or slot work, each attempt ordering its own ranks and planning its own slots (decision 88); `grep -n "slot plans in equal routing gaps" docs/design` finds nothing.

### R53-5. Minor. An unnamed inline label's data-id is spelled by both the writer and the paint recorder

- Where (b8004293c): `src/scene/svg-writer.ts:218` and `src/scene/inspection.ts:496` (both `${node.id}-label-${i + 1}`).
- Claim: ae69373ca names certificate findings by the written data-id by restating the writer's formula; the indices agree today, but an edit to either drifts the certificate from the SVG, the failure ae69373ca fixes.
- Suggested change: one exported helper (for example `inlineLabelDataId(ownerId, index)`) used at both sites.
- How to confirm: the two literals are gone; the paint-certification row for an unnamed inline label passes.

Response: fixed on basalt/edge-names in fe9cffdf5. `inlineLabelDataId(ownerId, index)` in `src/scene/identity.ts` is called by the SVG writer and the paint inspection; the two literals are gone and the unnamed-inline-label paint-certification test passes unchanged.

## Round 54 (pre-merge, decision 93(1)) — 2026-12-28: basalt/kit-cutover cecadd0a4 (R52-1 and R52-5 fixes), against basalt-backend 012d9dba2

Both reviewers found sound: one helper writes a subgraph id in its header and at relationship ends, and 29 ids (`end`, `END`, digits, cardinality words, keywords, punctuation, unicode) read back as the same subgraph in ours and Mermaid 12.2.0, above and below the block; `class`/`style` on a subgraph stay guarded; the new report fires once per subgraph where Mermaid nests G in H (G at top level before or after H, in a sibling closing after H, in an ancestor of H); typed body and verify agree; 36 SVGs byte-identical to the base; +49/−11 lines. The reviewers found the same two findings independently, which served as the cross-examination; the integrator reproduced both. R54-3 is Reviewer A's finding, also remarked by Reviewer B. The briefs' stale "lines at 3997a8480" was corrected for later rounds.

### R54-1. Minor. The new `subgraph G.parent` report fires on sources that nest as Mermaid nests them

- Where (cecadd0a4): `src/er/parser.ts:1065` with the test at `:988` (`owner.get(id) !== within` checks only G's immediate owner); the listing check at `src/agent/er-body.ts:222`; `docs/project/divergences.md:643`.
- Claim: a relationship inside H naming G is reported ("Write its subgraph block inside H") when G's block is already inside H at a deeper level (`erDiagram\nsubgraph H\nsubgraph K\nsubgraph G\nB\nend\nend\nA ||--|| G : x\nend`), and when G's block is in a sibling K that closes before H. Mermaid 12.2.0 builds the same parents as ours in both (`makeUniq` keeps a member in the first subgraph to close), so there is no divergence; the divergences row's "Mermaid nests G in H" is wrong for the sibling case. Introduced by cecadd0a4 for relationship ends; the listing form already over-reported at the base and makes the typed body opaque. Real input: 0.
- Evidence: integrator: the deep source gives INEFFECTIVE_CONFIG at cecadd0a4; both reviewers ran the reference (`H<- K<H G<K`).
- Suggested change: report only when Mermaid would nest G: skip when H encloses G's owner at any depth, and when G's owner block closes before H opens; apply the same rule to the listing check; qualify the divergences row.
- How to confirm: rows in `src/__tests__/authored-style-color-admission.test.ts`: the deep and earlier-sibling sources give `[]`, the existing G-after-H row still reports. Both new rows fail at cecadd0a4.

Response: fixed. The creation fold also keeps Mermaid's own membership of
subgraphs, names included, so the report and the listing check fire exactly when
Mermaid's parent differs from ours. The divergences row says so.

### R54-2. Minor. A subgraph or entity named `accTitle` or `accDescr` is written bare at a relationship end: Mermaid rejects it or our reader reads an accessibility line

- Where (cecadd0a4): `src/agent/er-body.ts:380-382` (`renderErSubgraphId`) and entity ends through the same predicate, `erNameNeedsQuotes` at `src/er/parser.ts:339-343`; our reader's rule `src/shared/accessibility-directives.ts:35-36`.
- Claim: `erDiagram\n"accTitle" ||--|| C : x\nsubgraph "accTitle"\nA\nend` is written `accTitle ||--|| C : x`; our reader then reads the line as the accessibility title, so verify reports CONTENT_DROPPED_ON_ROUNDTRIP and every typed edit is refused. At the right-hand end (`C ||--|| accTitle : y`) Mermaid's case-insensitive lexer reads `accTitle :` as an accessibility statement and rejects the written output, with verify silent (also for an entity-only source). Already present at 012d9dba2; R52-1's class not fully closed.
- Evidence: integrator: written `  accTitle ||--|| C : x`; both reviewers ran the reference.
- Suggested change: `erNameNeedsQuotes` (or `isErKeywordName`) also matches `/^acc(?:Title|Descr)$/i`; one site serves headers, relationship ends and declarations.
- How to confirm: `accTitle` and `accDescr` in the `test.each` ids of `src/__tests__/agent-er.test.ts` ("a relationship end naming subgraph … is written quoted"), at both ends: the end is quoted and the output re-parses to the same relations and subgraphs. Fails at cecadd0a4.

Response: fixed. `erNameNeedsQuotes` covers both names in any case, for subgraph
headers, relationship ends and declarations.

### R54-3. Minor. The enclosing-subgraph exemption is not "no nesting" in Mermaid: Mermaid builds a parent cycle it cannot lay out, and verify says nothing

- Where (cecadd0a4): `src/er/parser.ts:1065` (`encloses(...) ? undefined`); `src/__tests__/authored-style-color-admission.test.ts:202-203` and its comment; no divergences row.
- Claim: a relationship inside H naming H or an ancestor P of H puts that subgraph into H's members in Mermaid, which gives H the parent H, or P and H each other; Mermaid's dagre renderer calls graphlib `setParent`, which throws on a cycle. Ours draws a sensible reading, silently, and the new test asserts `[]` as "no nesting". Already silent at 012d9dba2; cecadd0a4 makes it a deliberate exemption.
- Evidence: Reviewer A replayed Mermaid's model through its graphlib `setParent` ("Setting H as parent of H would create a cycle"); not an end-to-end render. Reviewer B saw the same cycle in the model; a jsdom render of the self case hung.
- Suggested change: keep our drawing; report the enclosing case (UNSUPPORTED_SYNTAX: Mermaid nests the subgraph inside itself and cannot lay it out); record it in the divergences row; correct the test comment.
- How to confirm: verify on `erDiagram\nsubgraph H\nA ||--|| H : x\nend` and on the ancestor case names the subgraph; R54-1's rows stay `[]`.

Response: fixed. `verify` reports every subgraph Mermaid would nest in itself
(`er_subgraph_cycle`), two subgraphs that name each other included; the drawing
is unchanged. In a browser, Mermaid 12.2.0 gave no result in 15 s for each. The
divergences row and the test comment say so.

## Round 55 (pre-merge, decision 93(1)) — 2026-12-28: basalt/agentflow-r52 6ab243866 merged onto basalt-backend 2281b25c1 (candidate 869138af5, integrator's local merge); also ER commits 129ad040b and ad008e98a

Both reviewers found sound: the Flowchart parse option keeps no state, is passed only by AgentFlow and covers every place Flowchart reads `@{` (refusal lines and columns correct, including `;`-joined, inside `flow` and multi-line blocks); the WeakMap side channel is gone; SVG, ASCII and verify byte-identical to 2281b25c1 on 279 real Flowchart, State, Swimlane, AgentFlow and ER diagrams, cold and warm; no AgentFlow source that drew before is refused; the `%%` cut agrees with Mermaid after `;`, `&`, `:::c`, labels, edge ids, `direction`, style lines, multi-line headers and blocks, and leaves `%%{…}%%` and accessibility text alone; no quadratic cost. ER: the computed Mermaid parent matches Mermaid 12.2.0 on 20 nested, aliased, repeated and cyclic cases, with verify, typed body and writer agreeing; `accTitle`/`accDescr` written quoted everywhere. Three findings proposed, all survived cross-examination; the integrator reproduced R55-1 and R55-2.

### R55-1. Important. Only AgentFlow's parser cuts trailing `%%`; its statement ends and the comment accounting do not, so comments are lost silently and a valid accessibility line is refused

- Where (869138af5): the option `src/flowchart-lexer.ts:707` (`coalesceFlowchartLines(source, { trailingComments })`), passed only at `src/agentflow/parser.ts:196`; not by AgentFlow's statement ends (`src/svg-family-hooks/agentflow.ts:10` → `flowchartStatementEnds`, `src/flowchart-lexer.ts:869`, used to find `accTitle`/`accDescr`) nor by `markDroppedComments` (`src/agent/parse.ts:485-486`).
- Claim: AgentFlow's readers disagree whenever a trailing comment holds `[`, `(` or `"`, and trailing comments are not accounted at all. (a) `agentflow-beta\n  a["x"] --> b %% see [notes\n  accTitle: T\n  c --> d` is refused (Mermaid reads it; refused at the base too, on a different line). (b) a full-line `%% keep` after `a["x"] --> b %% see (notes` is deleted by `serializeMermaid` with verify `[]`; the base refused the source and kept it verbatim. (c) `agentflow-beta\n  a --> b %% note one\n  c --> d` is written without the comment, verify `[]`, body typed; the base kept it verbatim as an opaque body. Introduced by 6ab243866 for statement comments (the `flow`-header case already lost (b) at the base). Real input: 0; lost content and our surfaces disagreeing.
- Evidence: integrator at 869138af5: (c) written `agentflow-beta TB\n  a --> b\n  c --> d\n`, verify `[]`; (a) refused at `accTitle: T`. Both reviewers.
- Suggested change: make the cut part of AgentFlow's statement reading, not a flag each caller remembers: the coalescer records each comment it cuts on its group; AgentFlow's statement ends coalesce with the cut (an `agentflowStatementEnds`, used in `src/svg-family-hooks/agentflow.ts`); `markDroppedComments` coalesces AgentFlow with the cut and counts the recorded trailing comments, so the writer keeps them or verify reports COMMENT_DROPPED as for other families.
- How to confirm: rows in `src/__tests__/agentflow.test.ts`: (a) renders with title `T`; (b) the written output keeps `%% keep` or verify reports COMMENT_DROPPED naming line 3; (c) the output keeps `note one` or verify reports COMMENT_DROPPED naming line 2. All fail at 869138af5.

Response: fixed; the writer keeps the comments. The `trailingComments` option is gone: `coalesceAgentflowLines` is AgentFlow's statement reading (Flowchart's, with the cut), and it records each comment it cuts on its group (`FlowchartLineGroup.comments`). Every AgentFlow reader of statements uses it: the parser, `agentflowStatementEnds` (`src/svg-family-hooks/agentflow.ts`, which finds `accTitle`/`accDescr`), `markDroppedComments`, and AgentFlow's source map (the `agentflow` source-map grammar and `buildFlowchartSourceMap`'s `flow` segments), whose edge spans place a comment. `markDroppedComments` counts the recorded comments with the full-line ones, so `retainBodyComments`, now run for AgentFlow as for Flowchart, anchors each to its statement and the writer puts it on a line of its own after that statement; an edit moves it as a Flowchart comment moves (`rebaseBodyComments` now covers AgentFlow edges: a rename keeps it after its edge, a removed edge leaves it at the end). Kept rather than reported: the comment is the author's, and a line of its own is a comment in Mermaid's Flowchart and AgentFlow both (the Block row of divergences.md does the same). (a) renders with title `T`; (b) is written `a[x] --> b`, `%% see (notes`, `%% keep`, `c --> d`; (c) `a --> b`, `%% note one`, `c --> d`; verify `[]` for all three. Rows: `a trailing comment is kept by the writer` in `src/__tests__/agentflow.test.ts`; all three fail at 869138af5, and (a) fails with the parser's cut alone (statement ends reverted).

### R55-2. Important. The R52-2 class strip moves a block onto the node before a `--x` link

- Where (869138af5): `src/agentflow/parser.ts:70-71` (`metadataDeclaration`; `CLASS_NAME_RE` `/^[\w-]+/` reads `c--xB` as one class name).
- Claim: in `agentflow-beta\n  A:::c--xB@{ shape: tool }\n  classDef c fill:#f00` (and `---xB`, `c-d--xB`, `A["x"]:::c--xB`), Mermaid 12.2.0 gives B the tool shape; ours now gives A the tool role and leaves B a task, verify `[]`, and the writer persists it. The base matched Mermaid. Introduced by the R52-2 fix: the same failure class R52-2 named.
- Evidence: integrator at 869138af5: A `node c agentflow-tool`, B `node agentflow-task`; Reviewer A's 512-source sweep: 16 of 448 Mermaid-accepted sources differ from the reference, all this shape, 0 at the base.
- Suggested change: strip the class only when no link starts between the `:::` and the block (`!scan.links.some(link => link.start >= classAt && link.start < end)`); with it, 0 of the 448 differ.
- How to confirm: rows in the R52-2 `test.each` of `src/__tests__/agentflow.test.ts`: `A:::c--xB@{ shape: tool }` and `A["x"]:::c--xB@{ shape: tool }` give nodes {A, B}, B the tool role, A class `c` and the task role, before and after `serializeMermaid`. Both fail at 869138af5.

Response: fixed as suggested: the class is stripped only when no link starts between the `:::` and the block. The two rows join the R52-2 `test.each` (now naming the node that takes the block): A label, class `c`, task role; B the tool role, before and after `serializeMermaid`. Both fail at 869138af5. `A:::c---xB@{…}` and `A:::c-d--xB@{…}` give B the tool role too.

### R55-3. Minor. After a digit-only id or a non-ASCII letter, Mermaid starts a comment at `%%` and ours refuses

- Where (869138af5): `src/flowchart-lexer.ts:397-403` (`startsComment` treats any `NODE_STRING_CHAR_RE` character, `\p{L}\p{N}`, as continuing an id).
- Claim: Mermaid's NODE_STRING is ASCII, and a digit-only run lexes as a number, so `a --> 12%% note` and `a --> é%% note` draw in Mermaid; ours refuses both. Already present at the base; real input 0; refused, not misdrawn.
- Suggested change: no code (CLAUDE.md, real input); name the two cases in the R52-4 Response or the comment at `coalesceFlowchartLines`.
- How to confirm: the note names both cases.

Response: no code. The comment at `coalesceAgentflowLines` names both cases: after a digit-only id (`a --> 12%% note`) or a non-ASCII letter (`a --> é%% note`) Mermaid starts a comment, where ours reads the `%%` into the id and refuses the statement.

## Round 56 (pre-merge, decision 93(1)) — 2026-12-28: basalt/engine-errors-2 2aff87336 (R51-1 to R51-5 fixes) merged onto basalt-backend c47401cd8 (candidate 0098ea7bd, integrator's local merge)

Both reviewers found sound: SVG and ASCII byte-identical to the base for every value the old readers accepted over 2,880 cases (36 values per changed key, strings, `.inf`, `.nan`, negatives, rounding edges) and 16 families × 47 keys × 21 values, except the findings below and the documented changes; every family key at its admitted bound draws without abort, out-of-memory or INTERNAL_ERROR; Block's and Architecture's `clampedNumber` rules reproduce the old clamps exactly; Packet's canvas check refuses no real or ordinary packet, and the Packet `bitWidth` abort is gone; `paddingX`/`paddingY` at 256 stay small; every key passed to `configValue` exists in its table; `src/basalt` unchanged in size. Eight findings proposed, merged into six, all survived cross-examination except the Class part of R56-3 (not reproduced); the integrator reproduced R56-1. Dropped: Architecture clamps in both its rule and its reader, and `flowchartSectionDiagnostics` copies the diagnostics loop (design only, no output difference). R51-2's Response (256 justified by a two-node diagram) does not hold: see R56-1.

### R56-1. Important. An admitted `boxBorderPadding` still aborts the process: the graph adapter never measures its canvas

- Where (0098ea7bd): `src/terminal-contract.ts:16`, `:157-163` (cap 256); the grid sized at `src/ascii/grid.ts:1016-1019` and resized in `project` at `:1085`; cells written by `TerminalDocument.fill` (`src/ascii/terminal-document.ts:1735`); `assertTerminalCanvas` (`src/ascii/terminal-limits.ts:54`) is called only by Packet.
- Claim: memory grows with nodes × padding²; under `ulimit -v 3000000`, `flowchart LR` with a chain of 6 nodes at `boxBorderPadding: 256` aborts (exit 134), a chain of 31 at 128 aborts or segfaults; a fan of 30 at 100 aborts or draws 2,501,204 characters (past the 2,000,000 ceiling) at about 1.1 GB. Same at the base: R51-2's cap does not close its class.
- Evidence: integrator: chain of 6 at 256 exits 134; both reviewers.
- Suggested change: call the shared `assertTerminalCanvas(sum(columnWidth), sum(rowHeight))` in the graph adapter once column widths and row heights are known, before routing or drawing, and again where `project` resizes; set the padding cap from a measurement (no test or real diagram sets more than 5), or stop allocating a cell for every interior cell of a box.
- How to confirm: in `terminal-output-contract.test.ts` under the memory limit, `renderMermaidASCII` of a 6-node chain at 256 and a 30-node fan at 100 throw `TerminalWorkLimitError` or draw within the ceiling, without aborting. Both abort at 0098ea7bd.

Response: fixed. The graph adapter checks its canvas with the shared
`assertTerminalCanvas` once column widths and row heights are known (before
bundling and routing) and again in `project` once protected envelopes are
reserved, before any box is drawn; Packet keeps the same check. The bound is
`TERMINAL_MAX_CANVAS_CELLS` = 1,000,000 cells, from a measurement: a painted
cell costs about 950 bytes (a six-box chain of 2353 × 387 cells peaks at
815 MB), and under `ulimit -v 3000000` drawing aborted between 1.10 and 1.37
million cells. `TERMINAL_MAX_PADDING` stays 256: one box at 256 is about 267k
cells, so the padding cap is not what runs out; the canvas bound covers every
multi-box grid. Under the limit the six-node chain at 256 and the 30-node fan
at 100 are refused with `TerminalWorkLimitError` (`canvas`); the chain at 192
draws (747 MB), a 14-node chain at 128 draws (961k cells, 777 MB) and a 16-node
one is refused. Every family example at padding 256 draws except Flowchart's,
which is refused typed. The 656 real diagrams at default options all draw in
ASCII; the largest canvas is 271,767 cells (`fixture/mermaid-6337.mmd`), so
the check refuses none. Red → green: the new `terminal-output-contract` test
aborts the process (exit 134) at 0098ea7bd under the limit, the other 39
pass; 40 pass on the head.

### R56-2. Important. Requirement and treeView still read keys around their rule tables: a value reported as having no effect changes the drawing or fails the render

- Where (0098ea7bd): `src/requirement/layout.ts:48-49` (`insetX/insetY` test raw `config.rect_padding === undefined`) and `:54-60` (`rect_fill`, `text_color`, `rect_border_color`, `rect_border_size` read by raw `typeof`); `REQUIREMENT_VALUE_RULES` at `:22-38`; `src/treeview/layout.ts:32` (`showIcons` outside `TREEVIEW_VALUE_RULES`).
- Claim: any present but ignored `rect_padding` (5000, -1, "abc") replaces the Style's node padding with the fallback 16 while verify says "no effect" (for values above 2000, introduced: the base drew the 2000 clamp); `rect_border_size: -3` or "thick" is called "no effect" but reaches `stroke-width` and the SVG render fails with SceneValidationError (present); treeView `showIcons: "yes"` is ignored with no report (present; treeView gained diagnostics in this change).
- Evidence: both reviewers (with `style.roles.node.paddingX: 60`, `rect_padding: 5000` draws 240.95 wide against 322.34 without the key).
- Suggested change: read every Requirement key through `configValue` (`insetX = configValue(...) ?? face?.node?.paddingX ?? 16`), with `rect_border_size`'s rule admitting only what `stroke-width` accepts; add `showIcons: boolean` to treeView's table.
- How to confirm: rows in `config-diagnostic-parity.test.ts`: `rect_padding: 5000` under that Style draws byte-identical to no key; `rect_border_size: -3` draws with one INEFFECTIVE_CONFIG; `showIcons: "yes"` gives one INEFFECTIVE_CONFIG. All fail at 0098ea7bd.

Response: fixed. Requirement reads every key through `configValue`: an
ignored `rect_padding` leaves the Style's node padding (`insetX = configValue(…)
?? face?.node?.paddingX ?? 16`), and `rect_border_size` admits only a stroke
width the Scene draws (`drawableStrokeWidth`, the `stroke-width` paint rule and
the extent bound), so `-3` and `"thick"` are named and ignored instead of
failing the render. The three colors stay `stringValue`: the #303
theme-color-admission table owns their paint refusals. treeView's
`showIcons: boolean` joins `TREEVIEW_VALUE_RULES` (moved to
`src/treeview/config.ts` so the terminal adapter reads it without the SVG
layout), and SVG and ASCII both read it through `configValue`. The suggested
row `rect_padding: 5000` conflicts with R56-5 (5000 now draws the 2000 clamp
and is reported as clamped, as at c47401cd8), so the row uses the values the
claim names as ignored: `rect_padding: -1` and `"abc"` under
`style.roles.node.paddingX: 60` draw byte-identical to no key. Red → green: the
five rows in `config-diagnostic-parity.test.ts` (`rect_padding` -1 and "abc",
`rect_border_size` -3 and "thick", `showIcons: "yes"`) fail at 0098ea7bd and
pass on the head.

### R56-3. Important. Small authored values inside the bounds still refuse the render as INTERNAL_ERROR

- Where (0098ea7bd): `src/er/errors.ts:8` (`ErRouteGeometryError` from the ER frame corridor); certification refusals for State, Quadrant and XYChart; values admitted by ER `spacing`, `STATE_VALUE_RULES.fontSize`, `QUADRANT_VALUE_RULES.pointRadius`, `XYCHART_VALUE_RULES.width/height`.
- Claim: `erDiagram\n  A ||--o{ B : has` with `er.rankSpacing` 0, 10 or 20 throws ER_ROUTE_BLOCKED ("no clear frame corridor"); State `fontSize: 100`, Quadrant `pointRadius: 150`, and XYChart `width`/`height` 12 on a chart with titles and series throw LayoutCertificationError; verify reports INTERNAL_ERROR, blaming the engine with no field. R49-2's class (an author number blamed on the engine) is not closed by bounding at 1e6. Identical at the base. Real input: 0 observed; a compact `rankSpacing: 20` is plausible.
- Evidence: Reviewer A's 800-case sweep; Reviewer B confirmed ER, State, Quadrant and XYChart (not the Class `nodeSpacing: 0` case).
- Suggested change: for ER, treat a corridor blocked by an authored gap as a layout input: widen the gap to the corridor's minimum, or refuse with a typed limit error naming `er.rankSpacing`; at least, have verify attribute these refusals to the config field (origin config) instead of INTERNAL_ERROR.
- How to confirm: rows for `er.rankSpacing: 20` on the two-entity source (draws, or names the field) and `state.fontSize: 100` (names the field). Both fail at 0098ea7bd.

Response: fixed for all four families; no real diagram changes (verify
payloads and the digest are unchanged, 0 of the 656 newly attributed). State
was an engine defect: a pseudo-state's empty label kept a line-height box that
grew past the canvas at `fontSize: 100`. The final check no longer reads a
zero-width or zero-height label box as off-canvas, since it has no ink; State
now draws through `fontSize: 5000`. For the other three the authored value fixed
the room the content lacks, so the render throws `AuthoredGeometryError` (code
`AUTHORED_GEOMETRY`, origin config) naming the field, and verify reports
`RENDER_FAILED` with origin config. A family layout names the config fields
that fixed its extent (`authoredExtent`: XYChart `width`/`height`, Quadrant
`chartWidth`/`chartHeight`/`pointRadius` when set), and the final check
attributes an off-canvas-only refusal to them. ER attributes a blocked corridor
to `er.rankSpacing` (or the `layerSpacing` option) only when the authored gap is
below ER's own 90. ER's corridor is not widened: that would add a special case
for input with no real occurrence. Red → green: the rows for `er.rankSpacing:
20`, `quadrantChart.pointRadius: 150`, `xyChart.width: 12` and
`xyChart.height: 12` (refused naming the field) and `state.fontSize: 100`
(draws) fail at 0098ea7bd and pass on the head.

### R56-4. Minor. XYChart still has two readers, and a top-level `useWidth` changes the drawing silently

- Where (0098ea7bd): `src/xychart/parser.ts:529-552` and `:650-658` (the parser's own unbounded checks, with a `configRoot` fallback for `useWidth`); `src/xychart/config.ts:62-110` (`XYCHART_VALUE_RULES` applied again to the parsed config).
- Claim: top-level `config.useWidth: 2000000` drew `max-width:2000000px` at the base and draws 700 px now, with verify `[]` at both; the parsed body keeps values the drawing ignores. The double reader was present; the silent `useWidth` change is introduced.
- Suggested change: the parser reads through the rule tables via `configValue` and deletes its checks; diagnose top-level `useWidth` or stop reading it.
- How to confirm: top-level `useWidth: 2e6` is reported or used; fails at 0098ea7bd.

Response: fixed both ways. `resolveXYChartConfig` and the axis reader read
every field through `XYCHART_VALUE_RULES` / `XY_AXIS_VALUE_RULES` with
`configValue`, keeping the top-level fallback for `useMaxWidth` and `useWidth`;
the parser's own checks are deleted. The diagnostics also read that top-level
fallback, so a top-level `useWidth: 2000000` the chart cannot use is named as
`INEFFECTIVE_CONFIG` (field `useWidth`) and the chart keeps its own width; an
admitted top-level `useWidth: 900` still draws 900 px, and a section value
overrides it. Red → green: the new row fails at 0098ea7bd (verify `[]`) and
passes on the head.

### R56-5. Minor. Values the old readers accepted now draw differently: Requirement metrics above 2000 and Journey font sizes like "30."

- Where (0098ea7bd): `src/requirement/layout.ts:27-31` (`range(…, 2000)` ignores where the base clamped); `src/shared/config-value-rules.ts:34-38` (`positiveCssSize` rejects a trailing dot, which `cssFontSizeToPx` accepted).
- Claim: `rect_padding`, `rect_min_width`, `rect_min_height`, `line_height`, `fontSize` above 2000 drew the 2000 clamp at the base and draw the default now, while Block and Architecture keep their clamps through `clampedNumber`; Journey `taskFontSize: "30."` or `"30.px"` (and `titleFontSize`) drew 30 px and are now ignored. Both introduced; the assignment said to keep today's drawing.
- Suggested change: `clampedNumber` for the five Requirement metrics (draw the clamp, report "clamped"); accept a trailing dot in `positiveCssSize`.
- How to confirm: `rect_padding: 2500` and `taskFontSize: "30."` render byte-identical to c47401cd8, the first with one INEFFECTIVE_CONFIG saying it is clamped. Both fail at 0098ea7bd.

Response: fixed. Requirement's five card metrics use `clampedNumber`
(minimum through 2000), so a value above 2000 draws the 2000 clamp again and is
reported as clamped; `positiveCssSize` accepts what `cssFontSizeToPx` did (digits
and dots with an optional px/em/ex unit, so "30." and "30.px" are 30). Checked
against c47401cd8 directly: `rect_padding`, `fontSize`, `line_height`,
`rect_min_width`, `rect_min_height` at 2500 and Journey `taskFontSize` "30." and
"30.px" and `titleFontSize` "30." render byte-identical. Red → green: the
`clamped` rows `requirement.rect_padding 2500` and `requirement.fontSize 2500`
and the two trailing-dot rows fail at 0098ea7bd and pass on the head.

## Round 57 (scheduled; pre-merge, decision 93(1)) — 2026-12-28: basalt/agentflow-r52 eb057981a (R55-1 to R55-3 fixes) merged onto basalt-backend 836b20134 (candidate f3fc88491, integrator's local merge), against 23fc9c4c2; includes decision 95(6) (836b20134)

Both reviewers found sound: AgentFlow reader-diff (316 and 216 sources, Mermaid 12.2.0 as third reader) 0 loss, 0 svg-differs, 0 crash, 0 round-trip breaks; Flowchart reader-diff unchanged; kept comments stay inert when re-read after flow headers, `end`, metadata blocks, multi-line labels, edge ids, `direction`, `classDef`, `style`, `linkStyle`, `click`, `&`, the header, `%%{init}%%` inside a comment, `%%%%`, CR/CRLF; `%%` inside labels, edge text and accessibility text stays text; rename, remove_edge, remove_node and set_role keep a comment with its edge or move it to the end; the source map agrees with the parser when a comment holds `"`, `(` or `[`; the R55-2 class strip; the base's silent loss of `x --> y` after `end %% c (` is fixed; the ER `er_keyword_name` warning fires only where Mermaid rejects (9 cases). `src/basalt` unchanged. Seven findings proposed, merged into four, all survived cross-examination; the integrator reproduced R57-2. R57-1 and R57-2 are the R55-1 class again: a reader that does not use AgentFlow's comment cut.

### R57-1. Important. A trailing comment on a statement after an `accDescr {…}` closer is dropped silently

- Where (f3fc88491): `src/agent/parse.ts:489` (`group.directive ? [] : …` skips directive groups' comments); `src/flowchart-lexer.ts:810` closes a directive group before the cut at `:847`; the parser reads `familyBody`, where `src/shared/accessibility-directives.ts:133-134` puts the text after `}` on its own line and `coalesceAgentflowLines` cuts it.
- Claim: `agentflow-beta\n  accDescr {\n  multi\n  } a --> b %% x\n  c --> d` draws a→b and c→d, verify `[]`, and the writer emits `accDescr: multi / a --> b / c --> d` without `%% x`; `} a["x"] --> b %% see (y` loses `see (y` the same way. Mermaid 12.2.0 accepts both. Introduced for `} stmt %% c` (the base refused and kept the source verbatim); `} %% c` and `} flow F %% c` lost the comment at the base too.
- Evidence: both reviewers, head, base and reference.
- Suggested change: cut and record a directive group's text after `}` (`parseAccessibilityDirective(...).suffixLine`) the same way, and count those recorded comments in `markDroppedComments`.
- How to confirm: the row `agentflow-beta\n  accDescr {\n  multi\n  } a --> b %% note one\n  c --> d` with `['note one']` in `a trailing comment is kept by the writer` (`src/__tests__/agentflow.test.ts`) fails at f3fc88491.

Response: fixed as suggested. `coalesceAgentflowLines` cuts a comment in the statement after an `accDescr {…}` closer (the block holds no `}`, so the first on its last line closes it) and records it on the directive group; `markDroppedComments` counts every group's recorded comments, directive groups included. The row `accDescr {⏎multi⏎} a --> b %% note one⏎c --> d` in `a trailing comment is kept by the writer` fails at f3fc88491 and passes: the writer keeps `%% note one` after `a --> b`.

### R57-2. Important. verify's AgentFlow `linkStyle` check still reads statements the Flowchart way: it warns on a working `linkStyle` and misses a rejected one

- Where (f3fc88491): `src/agent/agentflow-body.ts:133-134` (`agentflowUnsupportedSyntaxWarnings` → `flowchartStatements`, `src/agent/flowchart-unsupported.ts:411`, → `coalesceFlowchartLines` at `:422`, no comment cut).
- Claim: a quote, bracket or `;` in a trailing comment changes the statement boundaries this check sees. `agentflow-beta\n  a --> b %% x "\n  c --> e["x"]\n  linkStyle 1 stroke:red`: Mermaid accepts, we draw c→e red, verify says `linkStyle 1` names no link (our surfaces disagree). `agentflow-beta\n  a --> b %% see [notes\n  linkStyle 1 stroke:red`: Mermaid rejects, verify `[]`, and the writer drops the line (the established handling of an out-of-range `linkStyle`, warned when there is no comment). Introduced for statement comments (the base refused these sources); present at the base after a `flow` header comment.
- Design point: AgentFlow is now recognised four ways (`diagram.kind === 'agentflow'` at `src/agent/parse.ts:487`, `groupKeyword === 'flow'` at `src/agent/flowchart-body.ts:189`, an `'agentflow'` source-map grammar at `src/agent/source-map-spans.ts:497` with its validator at `src/agent/family-registry.ts:1866`, and `agentflowStatementEnds`), and a fifth reader was missed.
- Evidence: both reviewers; integrator reproduced both sources.
- Suggested change: minimal, a coalescer parameter on `flowchartStatements` with `coalesceAgentflowLines` passed from `agentflow-body.ts`; structural, the AgentFlow family carries its one statement reader on its descriptor and every reader takes it from there, so the kind and keyword tests go.
- How to confirm: verify rows: the first source gets no `agentflow_link_style_index`; the second reports it at line 3. Both fail at f3fc88491.

Response: fixed structurally. A family's statement reader is one descriptor field, `statementGroups` (it replaces `sourceMapGrammar` and its `'flowchart'`/`'agentflow'` names and validator): Flowchart and Swimlane carry `coalesceFlowchartLines`, AgentFlow `coalesceAgentflowLines`. Source-map spans and `markDroppedComments` take the reader from the descriptor (the `diagram.kind` test is gone); `buildFlowchartSourceMap` and `flowchartStatements` take it as a parameter, which AgentFlow's descriptor hooks pass (the `groupKeyword === 'flow'` test is gone), so verify's `linkStyle` check reads AgentFlow's statements; the parser and `agentflowStatementEnds` use the same function. Rows by reader: parser and statement ends (`a trailing comment is kept by the writer`, the `accTitle` row), comment accounting (the same rows), source map (the rename assertion there, which needs the edge span), verify (`verify reads linkStyle indexes against AgentFlow statements`: the first source gets no warning, the second `agentflow_link_style_index` at line 3). Both verify rows fail at f3fc88491. Kind tests left: `retainBodyComments` and `rebaseBodyComments` test the body kind to find graph spans and edges, not to read statements.

### R57-3. Minor. Sources the base refused now draw without a warning where Mermaid rejects them

- Where (f3fc88491): the comment cut, `src/flowchart-lexer.ts:847-861` via `startsComment` at `:399`.
- Claim: `agentflow-beta %% c\n  a --> b` (header without direction, Mermaid "Lexical error on line 1"); `agentflow-beta\n  a --> b %%%{x}\n  c --> d` (Mermaid parse error at `%`); `agentflow-beta\n  a --> %% mid\n  b`, also `==>` and `-.->` (Mermaid "got 'COMMENT'"). Each draws with verify `[]`; the written output is valid. Introduced (the base refused all of them). Real input: 0. CLAUDE.md rule 2: read generously, warn.
- Suggested change: verify reports UNSUPPORTED_SYNTAX for a cut comment on a header line without a direction, a comment whose text starts `%{`, and a comment on a line that is not its group's last line where the kept text ends in a link.
- How to confirm: each source gets one UNSUPPORTED_SYNTAX; `a --> b %% mid` and `agentflow-beta TB %% c` get none.

Response: fixed with the decision 95(4) AgentFlow rules (`src/agent/agentflow-unsupported.ts`, basalt/family-rejections): verify reports `agentflow_header_comment`, `agentflow_comment_directive` and `agentflow_comment_in_statement` on the three forms (`==>` and `-.->` too), and none on `a --> b %% mid` or `agentflow-beta TB %% c`. Two narrowings from the suggested change, each checked against the pinned reference: the directive rule needs `%%%{word` (Mermaid's directive pattern; `%%%{}` is accepted) and leaves style and class statements alone (Mermaid reads the left `%` as a value); the in-statement rule takes any comment cut from a line that is not its group's last, which also covers a next line beginning with a link (`a --> b %% c\n  --> d`). Red→green: the R57-3 rows fail on 379f4db8a.

### R57-4. Minor. A trailing comment after the second statement on a `;` line is anchored to the first statement

- Where (f3fc88491): `src/agent/body-comments.ts:182` (`statements.find(...)` takes the first statement covering the line).
- Claim: `a --> b; c --> d %% about cd` is written `a --> b`, `%% about cd`, `c --> d`; `remove_node a` moves the comment to the end though `c --> d` survives. No content lost; placement only. Introduced (reachable since `retainBodyComments` covers AgentFlow). Real input: 0, so under CLAUDE.md this may be recorded rather than fixed.
- Suggested change: anchor an inline comment to the last statement on the line ending before `%%` (`findLast` by span end).
- How to confirm: the written output is `a --> b\n  c --> d\n%% about cd`, and after `remove_node a` the comment still follows `c --> d`.

Response: recorded, not fixed: placement only, no content lost, real input 0, and the structural change does not touch it (`retainBodyComments` still takes the first statement covering the line).

## Round 58 (pre-merge, decision 93(1)) — 2026-12-28: basalt/engine-errors-2 af560c294 (R56-1 to R56-5 fixes) merged onto basalt-backend a812e3cb0 (candidate a44582a39, integrator's local merge); scope `git diff 3efd05f5b af560c294`

Both reviewers found sound: SVG and ASCII byte-identical to a812e3cb0 over 1,082 and 2,688 config cases (Requirement, treeView, Journey, XYChart, 27 to 56 values each) for every value the old readers drew, except the documented changes; the family-rubric zero-size label skip hides no ink (zero-size label boxes occur only with empty text: State 74, Flowchart 2 over the 656 real diagrams and family examples; the measurer gives at least 2.4 px for any non-empty string); the grid canvas bound refuses no ordinary or real diagram (largest real canvas 672k cells across default, `maxWidth: 40`, `targetWidth: 80`, `useAscii`, paddings up to 12); Requirement clamps reproduce the base; reader and diagnostics agree except Requirement colour keys (R56-2, #303). Notes, not findings: `assertGridCanvas` sits under `projectNodeEnvelopes`'s doc comment (`src/ascii/grid.ts`); Journey `taskFontSize: "60000em"` is admitted then fails as SceneValidationError (present). Five findings proposed, merged into four, all survived cross-examination; the integrator reproduced R58-1 (Quadrant) and R58-3. R58-1 was found by both reviewers independently.

### R58-1. Important. AuthoredGeometryError blames config because a field is set, not because it caused the refusal

- Where (a44582a39): `src/layout/final-family-policy.ts:19-20` (any off-canvas-only refusal goes to `authoredExtent` when it is non-empty); `src/svg-family-hooks/xychart.ts:43-45` and `src/svg-family-hooks/quadrant.ts:24` (`authoredExtent` is every size field that is set); `src/svg-family-hooks/er.ts:20-29` (any ER_ROUTE_BLOCKED with gap below 90 goes to `er.rankSpacing`).
- Claim: refusals that also happen at default config are reported RENDER_FAILED origin config, "change it or leave it unset", and leaving it unset does not help. Quadrant `P: [1, 1] radius: 30`: INTERNAL_ERROR with no key or `titleFontSize: 20`, but blamed on `pointRadius` when `pointRadius: 5` (the default) is set, and on `chartWidth` when `chartWidth: 2000` is set. XYChart with an x-axis title of about 90 characters: INTERNAL_ERROR at default size, blamed on `xyChart.height` when `height: 400` or `1000` is set (wrong axis) and on `width` when `width: 700` (the default) is set. ER: a diagram that fails at the default gap 90 is blamed on `er.rankSpacing` at 89 or 80, while 60 and 30 draw. Introduced by af560c294 (the base reported INTERNAL_ERROR); real input 0.
- Evidence: both reviewers independently; integrator reproduced the Quadrant rows.
- Suggested change: attribute only on evidence of cause: on the failure path, lay out once more with the named fields at their defaults and blame config only if that passes, otherwise rethrow the original error; at minimum name only the overflowing axis's field when below its default, drop `chartWidth`/`chartHeight` and per-point radii from Quadrant's attribution, and keep ER as INTERNAL_ERROR unless the default gap draws (see R58-3).
- How to confirm: rows in `config-diagnostic-parity.test.ts`: the Quadrant source with `chartWidth: 2000` and the XYChart source with `height: 1000` report what they report without the key; the ER source at `rankSpacing: 89` reports no `origin: 'config'`. All fail at a44582a39; the existing `rankSpacing: 20`, `width: 12`, `height: 12` rows keep passing.

Response: fixed (introduced by af560c294). A config field is blamed only on
evidence that it caused the refusal. A family that sizes its drawing from
config (XYChart `width`/`height`, Quadrant `chartWidth`/`chartHeight`/
`pointRadius`, when set) returns those fields with a way to lay the same
diagram out again with some of them at their defaults. On an off-canvas-only
final refusal, `authoredCause` lays it out with each field at its default, then
all of them together, and names the fields whose defaults draw. When none does,
the original refusal (INTERNAL_ERROR) stands. ER does the same for a blocked
corridor: it names `er.rankSpacing` (or `layerSpacing`) only when ER's default
gap draws the diagram. The R56-3 condition "below 90" is gone, and R58-3's
reciprocal pair stays INTERNAL_ERROR at any gap. This is not a retry: the
extra layouts (at most one per named field, plus one) run only on a render
that already refuses, they are only evidence, and what is drawn or refused
never changes. Two fields set when only one caused it name that one (`width:
12` on the titled chart names only `xyChart.width`). Red → green: the
`config-diagnostic-parity` rows Quadrant `chartWidth: 2000` and
`pointRadius: 5` on `P: [1, 1] radius: 30`, XYChart `height: 1000` and
`width: 700` with a long x-axis title, and ER `rankSpacing: 89` on the R58-3
source report what they report without the key. All five fail at af560c294.
The `rankSpacing: 20`, `pointRadius: 150`, `width: 12` and `height: 12` rows
still pass. `src/svg-family-hooks/er.ts` is the only ER file touched.

### R58-2. Important. The canvas bound is per canvas, but the flowchart ASCII fallback keeps two canvases alive: an admitted `boxBorderPadding` still aborts

- Where (a44582a39): `src/render-family-hooks.ts:117-131` (the first graph stays referenced while the declaration-order fallback draws a full second graph); `assertGridCanvas` (`src/ascii/grid.ts:479-484`, `:1031`, `:1091`) checks each grid alone.
- Claim: `renderMermaidASCII` of `eval/layout-compare/fixtures/cyclic-labelled-9-chains.mmd` under `ulimit -v 3000000`: `boxBorderPadding` 100 draws (931 MB), 110 and 114 die (RangeError Out of memory, segfault exit 139 or abort exit 134, varying by run; first canvas 553,425 cells, fallback 959,146), 118 is refused as TerminalWorkLimitError. R56-1's class is not closed on the fallback path. Present at the base (no canvas check at all).
- Evidence: both reviewers.
- Suggested change: release the first canvas before drawing the fallback, keeping only its verdict; or charge every canvas one render draws against the one bound (pass the remaining budget to the fallback, and keep the first drawing if the fallback does not fit).
- How to confirm: in `terminal-output-contract.test.ts` under the memory limit, the fixture at `boxBorderPadding` 110 to 117 returns text or throws TerminalWorkLimitError, never RangeError or an abort.

Response: fixed (present at the base). Both grids of one render share the
canvas bound. The declaration-order fallback is mapped with
`canvasCells` = `TERMINAL_MAX_CANVAS_CELLS` minus the first grid's cells. When
its canvas would not fit in that, it is refused before drawing
(`TerminalWorkLimitError` `canvas`, caught there) and the first drawing stands,
with its TERMINAL_GEOMETRY_COLLISION diagnostics, as when neither grid routes.
Releasing the first canvas was tried and is not enough. Under
`ulimit -v 3000000` the engine does not collect the released canvas before a
large allocation fails: 114 still gave RangeError, and eight renders in one
process fail unless `Bun.gc` runs between them. A shared budget bounds what is
allocated whatever the collector does. Under the limit, the fixture at
`boxBorderPadding` 100 through 120 now draws at every value (peak 560 MB to
1.07 GB). The fallback still draws through padding 90; at 92 and above the
first grid stands. At af560c294, 100 drew the fallback, 110 to 116 ran out of
memory, and 117 and above were refused.
Remaining gap, not fixed here: a single grid's route-closure retries in
`drawGraph` also leave earlier candidate canvases as garbage. The fallback
drawn alone at padding 116 (about 990k cells) crashed the engine under the
limit, so a lone graph within a few percent of the bound can still exhaust
memory. No real diagram comes near it (largest 271,767 cells at default
options). Red → green: the new `terminal-output-contract` test (padding 80:
the fallback routes every link; padding 110: the first grid stands, with
collisions reported) aborts at af560c294 under the limit (exit 134); 41 pass
on the head, three runs. The misplaced doc comment in `src/ascii/grid.ts` is
moved back to `projectNodeEnvelopes`.

### R58-3. Important. Small ER diagrams with a reciprocal pair and short labels fail at default settings

- Where: the `ErRouteGeometryError` throw sites in `src/basalt/families/er/route.ts` (lines 68, 353, 358, 394, 406, 422, 554-581).
- Claim: `erDiagram\n  PERSON ||--|| CAR : "is"\n  CAR }o--|| PERSON : "of"\n  DRIVER |o--o| PERSON : "to"` refuses with ER_ROUTE_BLOCKED ("no clear frame corridor from CAR to PERSON"), verify INTERNAL_ERROR; the same shape draws with longer labels. 16 of 400 and 6 of 250 random small ER diagrams fail at default spacing; 0 of the 656 real diagrams. Present before Basalt (9dd3e47). This breaks the premise of R56-3's Response that a corridor is blocked only by an authored gap, and is the cause behind R58-1's ER half.
- Evidence: both reviewers; integrator reproduced.
- Suggested change: fix the corridor search for a reciprocal pair beside a third entity (a refused valid diagram is an invariant break, which CLAUDE.md admits from any input); until then such refusals stay INTERNAL_ERROR.
- How to confirm: an ER row with the PERSON/CAR/DRIVER source renders; it fails today.

Response: fixed at the cause, which is not the corridor search. ER draws a caption on its line, but asked the placement for room beside it, so a neighbouring line could be placed through the caption's seat. The caption then had no seat, its relationship was detoured, and the detour crossed another relationship's cardinality. `placeEr` now asks for the room on the line (`elk.edgeLabels.inline`, as Flowchart does). Over 30,000 random small ER diagrams refusals fall from 727 to 5; no detour, retry or fallback was added. The 5 are four sets of five parallel relationships between two cards, where moving a crowded port takes 1.6 px of a caption's room, and one card's self-relationship among four others. (R68-1 counts both ways, over medium diagrams too, and restates this class.) Reserving 16 px of extra height instead of 6 draws the four, but moves one real diagram (official ER #12), so it was left out. 0 of the 656 real diagrams change: the real ER diagrams are all trees. Red to green: three rows in er-integration.test.ts.

### R58-4. Minor. XYChart config is still interpreted in three places, which disagree on the top-level fallback

- Where (a44582a39): `src/xychart/parser.ts:531-552` (rules, fallback at `:538-539`); `src/xychart/config.ts:78-110` re-applies the rules to admitted values; `src/xychart/config-diagnostics.ts:15-16` re-encodes the fallback; `src/xychart/parser.ts:580` (`XY_AXIS_KEYS`) copies the table's keys.
- Claim: section `xyChart.useWidth: -5` with top-level `useWidth: 2000000` draws 700 px (the base drew 2000000 px) and verify names only `xyChart.useWidth`: the diagnostic skips the top-level key whenever the section has the key, even when the section's value is invalid. The R56-4 class in one remaining case. Introduced (the duplicate fallback and second pass); real input 0.
- Suggested change: `resolveXYChartRenderConfig` only fills defaults; the diagnostics call the reader's fallback function; derive the axis keys from the table.
- How to confirm: a parity row where section `useWidth: -5` plus top-level `2e6` also reports `useWidth`; fails at a44582a39.

Response: fixed. XYChart config is read once, by the reader through its rule
tables. `resolveXYChartRenderConfig` and `resolveXYAxisRenderConfig` only fill
defaults. The top-level fallback is one function in `src/xychart/config.ts`,
`xyChartFallbackValue`: the section's valid value, otherwise the top level's.
The reader uses it, and the diagnostics call it to hear of a top-level value
read and ignored, so section `useWidth: -5` with top-level `2e6` names both
`xyChart.useWidth` and `useWidth`. The axis keys are the table's keys, less
`XY_AXIS_IGNORED_KEYS` (`labelRotation`, accepted with no effect, which the
diagnostics also read from there). The render config's
`Math.max(10, plotReservedSpacePercent)` is now the rule's clamp
(`clampedNumber`, 10 through 100): a value in (0, 10) draws as before and is
reported as clamped. Drawings are byte-identical to af560c294 for these cases.
Red → green: the parity rows (section `useWidth: -5` plus top-level `2e6`; the
clamped `plotReservedSpacePercent: 5`) fail at af560c294 and pass on the
head.

## Round 59 (pre-merge, decision 93(1)) — 2026-12-28: basalt/agentflow-r52 d6bb01910 (R57 fixes) merged onto basalt-backend 319437204 (candidate 5bf499c98, integrator's local merge); scope `git diff ef2b53ade d6bb01910`

Both reviewers found sound: Flowchart and Swimlane unchanged over 2,052 sources (SVG, body, comments, span and location maps, written text, verify) and by construction; nothing the base drew is refused or loses a comment except below; directive suffixes `} flow F %% c`, `} end %% c`, `} global %% c`, `} %% c`, CRLF, `}` or `accDescr {` inside the comment, a `%%{…}%%` after `}`, and consecutive blocks keep their comments; a kept comment cannot become a directive on re-read; apart from the suffix cut below, every reader of AgentFlow statements takes one coalescer; the R57-2 rows verify as stated; `src/basalt` unchanged. Three findings proposed, merged into two; R59-1 was found by both reviewers independently and reproduced by the integrator. Outside this change, not counted: for `a["x] --> b` the source map has no span for `edge#0` or node `b` (Flowchart at the base too; nothing lost).

### R59-1. Important. The R57-1 fix adds a second comment cut after an `accDescr {…}` closer, and it reads an unclosed leading label quote differently, so the comment is still lost silently

- Where (5bf499c98): `src/flowchart-lexer.ts:815-827` (the new suffix block scans with a fresh `scanLine(suffix)`); the ordinary cut at `:843-861` first applies `leadingLabelString` / `labelStringClosesFrom`.
- Claim: `agentflow-beta\n  accDescr {\n  multi\n  } a["x] --> b %% c\n  c --> d` (also `accDescr { m } a["x] --> b %% c`, and a node-only `} a["x] %% c`): the parser reads the suffix as its own line and cuts `%% c`; comment accounting, the source map, verify and statement ends read it through the suffix block, which sees `%%` inside an open string; the writer drops `%% c` and verify returns `[]`. The same statement on its own line keeps the comment. Present in the candidate relative to the base (which kept the source opaque); real input 0; an invariant break (lost content, surfaces disagree). Mermaid rejects the unclosed quote, so per CLAUDE.md the reading stays generous but the comment must not vanish.
- Evidence: both reviewers (fuzz of random suffixes disagrees within a few hundred cases, every disagreement with an unclosed leading `"`); integrator reproduced.
- Suggested change: one cut helper (scan with the leading-label rule, find the first `%%` `startsComment` accepts, cut and record) used by both paths; or end the directive group at the closer and let the main loop read the suffix as an ordinary statement from the closer's column, which is the parser's own view. Reviewer A's minimal patch (the leading-label re-lex in the suffix branch) kept 330 AgentFlow corpus variants identical and agreed with the ordinary cut on 80,000 fuzz suffixes.
- How to confirm: a writer-boundary row `agentflow-beta\n  accDescr { m } a["x] --> b %% c\n  c --> d` whose `meta.comments` holds `c` and whose written text contains `%% c`; fails at 5bf499c98.

Response: fixed by construction, the preferred way. AgentFlow's directive group ends at the `accDescr {…}` closer, and the main loop reads the statement after it as a line of its own from the closer's column (the block blanked to spaces, so columns stay the authored ones). That is the line source normalization hands the parser. The second cut is gone; the one cut applies the leading-label rule there as on any line. A comment alone after the closer (`} %% c`) is recorded by the reader, since source normalization records only comment lines. Flowchart's groups are unchanged. Introduced by the R57-1 fix. Rows in `a trailing comment is kept by the writer`: `accDescr { m } a["x] --> b %% c` keeps `c` through parse, write, re-read and rename, and fails at 6477a521c. `accDescr { m } %% c` keeps `c`; it passes at the base and guards the comment-only case, which the first version of this fix lost. Property `a statement after an accDescr closer reads as on a line of its own` (fast-check, 2,000 runs, with both reviewers' counterexamples as examples) fails at 6477a521c: after `accDescr { m } ` or a three-line block, the groups and cut comments match those of the same text on its own line. The reviewer's fuzz (80,000 suffixes) and scratch fuzzes found no difference: about 530,000 suffixes at the reader, and 15,000 sources end to end (comments read, comments written, COMMENT_DROPPED). Left as is: a suffix that begins with a link starts a statement, where the parser joins it to the line before the block; this changes grouping only, not comments, and has 0 real occurrences.

### R59-2. Minor (design). The statement reader can still be omitted or mismatched: optional parameters default to Flowchart's, and `statementEnds` is set separately from `statementGroups`

- Where (5bf499c98): `src/agent/flowchart-unsupported.ts:421`, `src/agent/flowchart-body.ts:158, 182` (reader parameter defaults to `coalesceFlowchartLines`); `src/svg-family-hooks/agentflow.ts:10` (`statementEnds` declared separately); `src/agent/family-registry.ts:1869-1870` (validates only that both are functions).
- Claim: no live AgentFlow caller uses a default today (every defaulting caller is Flowchart-only), but a future AgentFlow caller that omits the reader compiles and silently gets Flowchart's, which is how R57-2 happened; a mismatched `statementGroups`/`statementEnds` pair would be accepted. Introduced (the defaults); the separate `statementEnds` was present.
- Evidence: both reviewers (code reading of every call site).
- Suggested change: make the reader parameter required on `flowchartStatements`, `buildFlowchartSourceMap` and `flowchartSourceSegments` (Flowchart and Swimlane pass `coalesceFlowchartLines` explicitly); compute `statementEnds` from `statementGroups` so there is one field.
- How to confirm: typecheck with the defaults removed lists every caller; afterwards `coalesceAgentflowLines` is named only on the descriptor and in the parser.

Response: fixed. The reader parameter is now required on `flowchartStatements`, `buildFlowchartSourceMap` (with `groupKeyword`) and `flowchartSourceSegments`. Typecheck listed 8 Flowchart and Swimlane callers, which now pass `coalesceFlowchartLines`; `flowchartLinkStyleWarnings` takes its statements instead of a default. Flowchart, Swimlane and AgentFlow each declare one field, `statementGroups`, on their SVG hooks. Those hooks are the half that both the agent descriptor and the browser's SVG-only descriptor take, because source normalization reads statement ends in the browser too. `statementEnds` is computed from `statementGroups` (`statementEndsOf`, in `shared/accessibility-directives.ts`) wherever a descriptor is built (`freezeDescriptor`, `createBrowserFamilyDescriptor`), so a family with a reader cannot carry a different `statementEnds`. `flowchartStatementEnds` and `agentflowStatementEnds` are gone. `coalesceAgentflowLines` is named on the descriptor (the SVG hooks), in the parser, and in AgentFlow's agent hooks (`agentflow-body.ts`), which pass it to the now-required parameter for the source map and verify's `linkStyle` rule. The agent hooks cannot read the SVG hooks' field: importing that module would load the render half into the agent chunks, and `buildSourceMap` receives no descriptor. No new row: behaviour is unchanged (digest, real corpus, reader-diff).

## Round 60 (scheduled; pre-merge, decision 93(1)) — 2026-12-28: basalt/engine-errors-2 803e94292 (R58-1, R58-2, R58-4 fixes) merged onto basalt-backend 306add5f4 (candidate c2ad5bdd0, integrator's local merge); also the Swimlane part of decision 95(4), merged at a812e3cb0 without a round

Both reviewers found sound: XYChart draws SVG and ASCII byte-identically to the base over 926 and 3,936 config cases for every value the reader accepts, and reader and diagnostics agree on `xyChartFallbackValue`'s edge cases; `authoredCause` runs only on a render that already refuses (or in ER's catch), costs at most fields + 1 layouts, does not recurse, never replaces the drawing and does not blame a field at its default, and warm and cold renders are identical after repeated refusals; the shared ASCII budget leaves 973 real flowchart and Swimlane renders across 7 option sets unchanged; the Swimlane rules add no warning on any real Swimlane diagram or real flowchart re-headed `swimlane-beta`, with line numbers right after frontmatter, directives and comments; the `end` rule warns on no source Mermaid 12.2.0 accepts over 72 probes, removes several false unclosed-subgraph warnings, and leaves real Flowchart verify unchanged (202 real Flowchart and Swimlane diagrams); `src/basalt` untouched. Three findings proposed, merged into two; R60-1 found by both reviewers independently.

### R60-1. Important. An admitted `boxBorderPadding` still aborts on the R58-2 fixture: the cell bound counts one candidate canvas, while a render holds several, and every blank box interior twice

- Where (c2ad5bdd0): `src/ascii/draw.ts:2323-2331` (`drawGraph` draws a new candidate canvas on each route-closure retry); `src/ascii/grid.ts:490-494` (`assertGridCanvas` checks each grid alone); `src/render-family-hooks.ts:127-140` (the shared budget charges only the first graph's final grid); `src/ascii/draw.ts:172-176` and `:2361` (`drawBox` fills every blank interior cell, `fill` places one `TerminalCell` per cell at `src/ascii/terminal-document.ts:1735-1739`, and `node.drawing` stays live after the overlay); `src/ascii/terminal-limits.ts:56` (`TERMINAL_MAX_CANVAS_CELLS = 1_000_000`).
- Claim: `renderMermaidASCII` of `eval/layout-compare/fixtures/cyclic-labelled-9-chains.mmd` under `ulimit -v 3000000` aborts (exit 134 or 139) or throws RangeError Out of memory at `boxBorderPadding` 135, 140, 145, 150 and 155 (repeated runs vary; 110 to 130 draw; 160 and above are refused as intended). The first graph alone is 71 to 92% of the bound and takes one retry, so two candidate canvases are live (peak RSS 1.18 to 1.28 GB without the limit); each blank interior cell costs about 200 B of heap and is held in the box document and the canvas (an 865k-cell grid holds about 1.6M cell objects). R58-2's Response ("bounds what is allocated whatever the collector does"; the gap "a lone graph within a few percent of the bound") is too narrow. Present at the base; diagram text at default options did not reproduce it.
- Evidence: both reviewers (stack at 155: `TerminalDocument.place` ← `fill` ← `drawBox` ← `project` ← `drawGraph`'s retry ← `renderFlowchartTerminal`).
- Suggested change: charge every canvas a render allocates (first graph, each retry candidate, the fallback) against one cumulative budget, which closes the class whatever the collector does or the per-cell cost; and stop storing blank box interiors as cells (border and label cells only; interior ownership is already recorded as one rectangle by `document.frame`), keeping only the box size on the node after the overlay, which cuts memory so fewer drawings near the bound are refused. If only one lands, the budget.
- How to confirm: under the R58-2 test's memory limit, the fixture at `boxBorderPadding` 125 to 170 in steps of 5, three runs each, returns text or throws TerminalWorkLimitError, never RangeError or exit 134/139; fails today at 135 to 155.

Response: fixed, both parts (already present; R58-2's shared canvas
budget was too narrow, as found). (a) One budget per terminal render:
`TERMINAL_MAX_CELL_WRITES` = 3,000,000 cells placed, charged where
`TerminalDocument.place` allocates a cell, for every document the render
draws (each retry candidate, the fallback grid, width searches, box and
label documents, copies and layers), scoped once at `executeTerminalRender`;
it refuses with `TerminalWorkLimitError` (`cells`). It counts placed cells
rather than canvas area because cells are what is held: a sparse canvas holds
few (mermaid-6337 at `boxBorderPadding` 12 spans 1.4 million cells, places
far fewer, and was wrongly refused by the 1,000,000-cell area bound), and
copies and layers hold cells no canvas area counts. The per-canvas area
check stays, at the certified output's 2,000,000 code units, so a canvas
whose text could not be emitted is refused before drawing; R58-2's
`canvasCells` sharing is removed, since the budget covers the fallback.
(b) A box's blank interior is placed once, on the canvas (`paintNodeBox`);
the box document keeps only the label's rows, whose blank cells the label's
text block binds, and after the overlay the node keeps only the box's size.
A box-heavy render now places and holds about half as many cells (a six-box
chain at 192: 1.80 to 0.91 million cells, peak 742 to 420 MB). The bound is
measured with both parts in: under `ulimit -v 3000000` drawing first failed
at 3.8 million placed cells (the fixture's retries at 150; 110 and 130
sometimes draw at 4.0 and 5.5 million), and at 3 million every shape tried
draws or refuses, peak at most 800 MB. Confirm step: the fixture at 125 to
170 in steps of 5, three runs each, plus 90, 95 and 100, all exit 0 with
text (90) or TerminalWorkLimitError (`cells` from 95); 6-, 10-, 16- and
20-box chains at 128 to 256, a 30- and 40-leaf fan and 420- to 450-node
trees, three runs each, likewise. Refused now that drew at 803e94292 (given
unlimited memory): fixture paddings 95 to 156 (62 paddings; 135 to 155
aborted under the limit). Drawn now that were refused: the six-box chain at
256 and other canvases between 1 and 2 million cells, and mermaid-6337 at
padding 12. Every family example at padding 256 (each padding option) draws.
Real diagrams: final canvases are cell-identical (glyph, kind, role, colour,
owners, text blocks, strokes, diagnostics) to 803e94292 for 657 diagrams
(656 plus the fixture) under default, maxWidth 40, targetWidth 80, useAscii,
each padding at 4, 8 and 12 and all three at 12 (with and without ASCII),
except mermaid-6337 at `boxBorderPadding` 12, which 803e94292 refused; the
only errors are the pre-existing width errors (25 at maxWidth 40, 101 at
targetWidth 80); the release tree-300 places 1.87 million. Red → green: the
contract test (fixture at 100 refused as `cells`; six-box chain at 256 and
6337 at 12 draw) fails at 803e94292, fails with (b) reverted (the chain
places 3.19 million) and fails with the budget's charge removed (the fixture
draws); the R56-1 refusal test moves to an eight-box chain, still past the
area check.

### R60-2. Minor (design). The R58-1 attribution rule is built in two shapes, and `FamilyLayoutResult` carries a re-layout closure

- Where (c2ad5bdd0): `src/agent/family-registry.ts:69-72` (`authoredExtent: { fields, atDefaults }`); `src/svg-family-hooks/xychart.ts:40-47`, `src/svg-family-hooks/quadrant.ts:23-32` (closures attached to the result); `src/positioning.ts:156-162`, `src/layout/final-family-policy.ts:21-30, 45-53` (wrapped again); `src/svg-family-hooks/er.ts:24-33` (ER applies the rule in its own catch).
- Claim: one policy (blame a field only if the layout with it at its default passes) is written twice, a data record holds a function, and the next family with an authored extent has two patterns to copy. No wrong output; introduced by the R58-1 fix.
- Suggested change: one optional descriptor hook (for example `layoutAtDefaults(ctx, fields)`) that `positionFamily` calls on both refusal paths (an error thrown from layout, as ER's, and an off-canvas refusal at the final check), so `FamilyLayoutResult` is plain data and ER's catch becomes a declaration.
- How to confirm: the R58-1 parity rows pass unchanged; `FamilyLayoutResult` has no function-valued member; `er.ts` no longer calls `authoredCause`.

Response: fixed (introduced by the R58-1 fix). One optional descriptor
hook, `authoredExtent` (`FamilyAuthoredExtent` in
`src/agent/family-registry.ts`): `fields(ctx)`, the extent fields the request
sets; `layoutAtDefaults(ctx, fields)`, the layout with those at their
defaults; and `refusals`, the error classes the family's layout throws to
refuse geometry those fields can cause. `positionFamily` applies it on both
refusal paths, through `authoredCause` in each: an error of a listed class
thrown from layout, and the final check's off-canvas refusal. XYChart,
Quadrant and ER declare it; ER's catch becomes `refusals:
[ErRouteGeometryError]`. `FamilyLayoutResult` is plain data again, `er.ts`
no longer calls `authoredCause`, and registration snapshots the hook as it
does `existingTargets`. The one widening: a family declaring the hook gets
both paths, so an ER off-canvas refusal with an authored rank gap is now
also checked against ER's own gap (no real diagram reaches it). A
behaviour-preserving refactor, so no failing-base test: the R58-1 parity rows
pass unchanged, and SVG/ASCII digest a9c006d1974af67d and verify payloads
b76727f822ae8065 on the 656 real diagrams are unchanged.

## Round 61 (pre-merge, decision 93(1)) — 2026-12-28: basalt/verify-once 09c5102a9 (decision 95(2), verify draws once) merged onto basalt-backend df207dfbc (candidate 5b8a77232, integrator's local merge); scope `git diff c47401cd8 09c5102a9`

Both reviewers found sound: over the 656 real diagrams, 344 corpus sources, family examples and adversarial cases (and 825 example × look × option cells) with default, transparent, custom colours, strict, certify and hand-drawn options, every refusal agrees between a cold SVG and verify, and the SVG read after verify and `renderAndVerifyMermaid`'s SVG are byte-identical to an uncached render; at `maxTextBytes`/100 and `maxAggregateSerializationBytes`/100 and /1000, verify and the SVG flip at the same size to the character on Flowchart, State, Swimlane and AgentFlow sources (ids, labels, CJK, `<br/>`, markdown, entities, notes, subgraph titles, accTitle/accDescr, colours, shadow, interactive, idPrefix); a verify-first process and a cold process agree on 528 cells; verify draws once; no verify code, ok value or certificate status changed, only certificate content as the commit states; of the checks now Scene-only, the final output security gate still runs `applyOutputSecurityPolicy` on the bytes emitted, the role ledger is bookkeeping with no effect on output, and neither reviewer could build a drawing the old verify refused and the new one passes; strict, sketch, external-family and ER-over-capacity requests take the same Scene path for verify and the ordinary request; Scene validation is 3.9% of verify's self time; `src/basalt` untouched. Three findings, all survived cross-examination.

### R61-1. Important. No test protects verify's new production path: reverting this change's own guard fails no test but breaks verify on 65 real diagrams

- Where (5b8a77232): `src/scene/scene-validation-core.ts:1021` (the `!state.direct` guard); `src/__tests__/children/basalt/self-identity.ts:62` (runs `verifyMermaid` and discards the result); `src/__tests__/fc-seed.preload.ts:22` (the unit preload switches Scene assertions on, so in-process verify takes the Scene path).
- Claim: verify now draws directly with crossChecks for every family with a direct producer, a combination this change introduced; removing only the `!state.direct` term makes verify report INTERNAL_ERROR ("a part drawn as several elements must be inside a semantic group") where the SVG renders on 65 of the 656 real diagrams and 40 of 825 example cases, yet the 14 test files that switch assertions off all pass. A regression of the contract's named disproof (verify refuses what render draws) would ship green. Introduced (the path is new); related to R16-2.
- Evidence: both reviewers (the integrator did not rerun the 14 files; one reviewer's `bun test` could not load fast-check in its worktree).
- Suggested change: `self-identity.ts` records `error: true` when verify reports RENDER_FAILED or INTERNAL_ERROR, so `pipeline-self-identity.test.ts` (which asserts no row has an error) enforces "verify agrees with render" on the production path; make sure its inputs include a Flowchart shape drawn as several elements (`procs`, `docs`, `cyl`).
- How to confirm: with the guard reverted, the amended test fails (6 of its 20 sample diagrams and `fixture/mermaid-examples-state-order.mmd` fail verify); it passes on the candidate.

Response: fixed. `children/basalt/self-identity.ts` records a `verify` row, an error when verify reports `RENDER_FAILED` or `INTERNAL_ERROR` (its code and reason in the step), so `pipeline-self-identity.test.ts`, which runs with the switch off and asserts no row has an error, holds verify to the SVG on the production path; its inputs add a Flowchart with `procs`, `docs` and `cyl` shapes. With only the `!state.direct` term removed, both pipelines fail (the official State, C4 and AgentFlow samples, the new Flowchart input and `fixture/mermaid-examples-state-order.mmd` in every option cell report `INTERNAL_ERROR`); with it, both pass.

### R61-2. Minor. With `AGENTIC_MERMAID_SCENE_ASSERTIONS=1`, verify passes and keeps a Flowchart SVG that the ordinary SVG refuses at a byte budget

- Where (5b8a77232): `src/agent/verify.ts:447-453` (`keepVerifiedOutputs` skips keeping only for strict); `src/graphical-staging-policy.ts:20` (Basalt's Flowchart/State writer steps aside for `sceneChecksRequested`, not for the switch; Swimlane and AgentFlow do step aside); comments at `src/scene/assertions.ts:42-46` and `src/scene/positioned.ts:74-80`.
- Claim: under the switch, verify's drawing is a Scene without the text-bytes and aggregate-serialization budgets while the ordinary Flowchart SVG is Basalt's budgeted writer; with `maxTextBytes`/100 and 8 labels of 2,600 characters, the uncached SVG refuses "scene text bytes", verify returns `ok: true`, and a later `renderMermaidSVG` returns the kept 54,950-byte SVG. Reachable only with the switch (every unit-test process sets it). Present at the base (the deleted second drawing also skipped the check under the switch); the new comments state wrongly that under the switch the ordinary request lowers a Scene.
- Evidence: both reviewers.
- Suggested change: `keepVerifiedOutputs` keeps nothing when `ordinarySceneAssertionsEnabled(request)`, and the switch's documentation says verify's verdict can differ from Basalt's writer at byte budgets under it; correct the comments. (Making Flowchart and State step aside under the switch would also close the verdict, but would move unit tests further from how the package draws, R16-2.)
- How to confirm: a child-process case with the switch at `'1'` on the divided-budget source: `verifyMermaid(over)` then `renderMermaidSVG(over)` refuses with "scene text bytes", like the uncached SVG.

Response: fixed as suggested. `keepVerifiedOutputs` keeps nothing when the request draws a checked Scene (`drawsCheckedScene`: strict or the switch); `scene/assertions.ts` documents at the switch that under it verify's verdict can differ from Basalt's writer at the two byte budgets, and its comment and `positionedDirectProducer`'s no longer say the ordinary request lowers a Scene under the switch. Flowchart and State do not step aside. New `scene-work-limits` cases run the divided `maxTextBytes` and `maxAggregateSerializationBytes` sources in a child with the switch at `'1'`: on both drawings, `verify` then SVG and `verify` then layout JSON answer as the uncached SVG and layout do (Basalt's SVG refuses); without the change both fail (`verify, svg` accepted). The in-process tests of what verify keeps (`output-cache.test.ts`'s agent-step and key-term tests) now stub the switch off, so they test keeping as the package runs rather than pass with nothing kept.

### R61-3. Minor (design). verify's mark now has one job, but the staging rule, three predicates and two comments still say verify needs a lowered Scene

- Where (5b8a77232): `src/scene/assertions.ts:31-48` (`sceneAssertionsEnabled`, `sceneChecksRequested`, `ordinarySceneAssertionsEnabled`); `src/graphical-staging-policy.ts:13-21`; `src/graphical-render.ts:364-366` (`retainVerifiedSvg` comment says verify's certificate differs in viewport); `src/__tests__/helpers/basalt-public.ts:23-27` (stubs two predicates for one fact).
- Claim: verify, `renderAndVerifyMermaid` and the certificate re-render draw on the positioned path and never reach `graphicalStagingEligible`, so its verify half is dead (never reached over 825 cases, 656 real diagrams and 316 tests); its strict half is live and needed. The viewport half of the `retainVerifiedSvg` comment is now false (only `operations` differs). Dead branch present; the false reasons introduced.
- Suggested change: staging tests `layoutSafety === 'strict'` directly (plus the switch, per R61-2's resolution); delete `sceneChecksRequested`; rename `ordinarySceneAssertionsEnabled` for what it decides; correct the comments; the helper stubs one predicate.
- How to confirm: typecheck; outputs unchanged on the same probes; the helper needs one `spyOn`.

Response: fixed. Staging tests `layoutSafety === 'strict'` directly (R61-2 keeps the switch out of it); `sceneChecksRequested` is deleted; `ordinarySceneAssertionsEnabled` is `drawsCheckedScene`; the switch is read through one exported `sceneAssertionsSwitch`, which `sceneAssertionsEnabled` and `drawsCheckedScene` call, so the Basalt helper stubs that one predicate; the staging and `retainVerifiedSvg` comments are corrected (only `checks.operations` differs). Typecheck clean; corpus digest `a9c006d1974af67d`; verify payloads on the 656 real diagrams equal 09c5102a9's.

## Round 62 (pre-merge, decision 93(1)) — 2026-12-28: basalt/kit-cutover 7312e750b (decision 95(6) follow-up: an accessibility directive only with its colon; a colonless line read as the directive with UNSUPPORTED_SYNTAX unless it is a statement of the family; mid-line accessibility names warned) merged onto basalt-backend d1fb69511 (candidate 090004634, integrator's local merge); scope `git diff 836b20134 7312e750b -- src docs CHANGELOG.md`

Both reviewers found sound: writing the colon in never moves warning lines, offsets or other text (LF, CRLF, CR, frontmatter, single- and multi-line `%%{init}%%`, tabs, entities); source-preserving edits keep the authored colonless line byte for byte; every public entry loads the family registry, so a direct parser's result does not depend on import order; colonless lines that are statements stay content and match Mermaid 12.2.0 (Class relations with cardinalities, `..>`, ER relationships with word cardinalities, `accTitle Sales` in State and ER, Gantt tasks, Sequence arrows without a space); multi-line quoted labels in 14 families are unaffected; no false mid-line warning over about 60 probes Mermaid accepts; the class and requirement body skip, the divergences rows (but for R62-2) and the changed or removed tests (journey-parser and packed Sequence are now covered on the public path); `withAccessibilityColons` costs about 0.4% of a flowchart-50 parse; `src/basalt` untouched. Six findings proposed, two merged (the ER parts of both reviewers'), all survived cross-examination and the integrator's check; four logged.

### R62-1. Important. Sequence's packed rule writes a colon into message, alias and comment text, because it splits at every `;`

- Where (090004634): `src/shared/accessibility-colon.ts:73` (`PACKED_COLONLESS`), used at `:88` for Sequence, reaching every reader through `grammarAccessibilityEdits` (`src/mermaid-source.ts:678-694`); Sequence's own splitter is `scanStatementLines` (`src/sequence/statements.ts:42ff`).
- Claim: the regex treats any `;` as a statement break, where Sequence does not break at the `;` of a `#…;` entity, in a `%%` line, or after a non-entity `#`; normalization writes `:` into the author's text, every surface agrees on the corrupted text, and verify adds a false `accessibility_missing_colon`. Mermaid accepts each source and reads it unchanged. Introduced by 898e71bab (the base kept each byte for byte); 0 real occurrences; garbled content.
- Evidence: both reviewers, and the integrator's check: `sequenceDiagram\nA->>B: a #59; accTitle x` draws `a ; accTitle: x` and writes `A->>B: a #59; accTitle: x`. Also `hi #quot; accTitle x #quot;`, `participant A as Sales #59; accDescr Team` (alias drawn with the colon), `%% TODO; accTitle later` and `A->>B: hi #see note; accTitle x` (comment or trailing text rewritten, false warning).
- Suggested change: find packed statements with Sequence's own splitter (`scanSequenceStatementLines`), test each statement's raw text, place the colon at its column; delete `PACKED_COLONLESS` (see R62-2 for the general form).
- How to confirm: rows for `sequenceDiagram\nA->>B: a #59; accTitle x` and `sequenceDiagram\n%% TODO; accTitle later\nA->>B: hi`: no warnings, drawn text without the colon, serializer keeps `#59; accTitle x` and `%% TODO; accTitle later`. They fail at 7312e750b.

Response: fixed. The `;`-splitting pattern is gone. Sequence's descriptor supplies its own statement spans (`statementSpans`, from `scanSequenceStatementLines`), each span is tested as written, and the colon goes at that span's column. Its splitter no longer lets a colonless `accTitle ->> B: hi; C->>D: yo` swallow the second message either. Red on 7312e750b, green now: the `#59;` message, the `Sales #59; accDescr Team` alias and the `%% TODO; accTitle later` comment rows in section-a-render-contract.test.ts.

### R62-2. Important. The per-family statement table is a second copy of twenty grammars, narrower than our readers and Mermaid, so ER relationships and attributes, Sequence messages and Class members Mermaid accepts become the title

- Where (090004634): `src/shared/accessibility-colon.ts` `STATEMENT` (Sequence `:23`, ER `:26`, Block `:31`/`:37`), `ER_ATTRIBUTE` `:64` with `NAME` `:11`, `CARDINALITY` `:13`, the Class body opener `:68`; compare the ER reader's `ER_ATTRIBUTE_WORD_RE` and `isErKeyList` (`src/er/parser.ts:436-441`).
- Claim: the change's contract is that a colonless line stays content where it is a statement of the family, and an attribute-shaped line stays an attribute. The module decides that with hand-written patterns that miss shapes Mermaid 12.2.0 and our own readers accept; each such line gets a colon, is read as the title, the content disappears from the drawing, typed body and written source, and verify adds `accessibility_missing_colon`. The loss was present at the base (every colonless line was the title); this change set out to fix the class and leaves these gaps; the warning is new.
- Evidence (both reviewers; integrator's check on the first three):
  - ER relationships (a whole relationship lost; drawn empty): `accTitle u--o| B : x`, `accTitle 1+--0+ B : x`, `accTitle many(0)--1 B : x`. Our reader draws the same lines with another name.
  - ER entity attributes: `accTitle Sales(10)`, `Sales[]`, `*Sales`, `Sales pk` (keys are case-insensitive), `` `Sales total` ``, `Sales,Region`, `accDescr items[]`.
  - Sequence actor names with spaces: `accTitle Sales->>B: hi`, `accTitle Sales -->> B: hi` (message lost; the first reports EMPTY_DIAGRAM).
  - Class body opened mid-line: `class A { +a\n  accTitle kept\n}` (member lost).
  - Block: `accTitle A[/"x"/]`, `accTitle blockArrowId<["x"]>(right)`, `accTitle block:g\n x\nend` (EMPTY_DIAGRAM or RENDER_FAILED, as at the base: our Block reader does not read these lines either).
- Suggested change (both reviewers agree on the shape): no second grammar. A family's descriptor answers "is this one of my statements" from its own reader, over its own statement split (which also closes R62-1), beside `statementEnds`; ER uses its reader's attribute word, key list and cardinalities; Class uses the reader's body state; Sequence its actor/arrow rule. Block stays as at the base until its reader reads these shapes (record it, do not widen the table).
- How to confirm: the lines above in the "draws … and gives it no other meaning" table: each draws its relationship, attribute, message or member, with no warning; Block's rows as a recorded known gap.

Response: fixed; the table is deleted. A descriptor hook, `statementReader`, answers from the family's own reader: ER, Sequence, Class and Gantt from their statement readers, the other families by parsing the statement alone. Class also declares `directiveEnds`, its body extents from its statement tree, so a body line is a member with a colon or without, which closes the `accTitle: String` member loss; the writer and member edits follow. Every line in the evidence is now drawn without a warning, except two our readers do not read under any name: an ER attribute whose backticked name holds a space, and Block's `accTitle block:g` composite; both stay the title, as at the base, and are recorded in divergences.md. The other two Block shapes are drawn, because Block's reader does read them. Red on 7312e750b, green now: the ER, Sequence, Class and Block rows.

### R62-3. Minor. C4: a quoted string continuing onto a line that starts `accDescr `/`accTitle ` is read twice, and the new warning hides `c4_opaque` and says Mermaid rejects it

- Where (090004634): `src/shared/accessibility-colon.ts` (no C4 entry; normalization gets no C4 statement ends); `src/c4/parser.ts:463` (rewrites `statement.raw`).
- Claim: `C4Context\nPerson(a, "Alice", "one\naccDescr is short")` (Mermaid: accepted, no description) draws the label with `one accDescr is short` and also emits `<desc>is short")</desc>`; likewise `Rel(a, b, "uses\naccTitle Later and more")`, and with the colon written. The double reading was present at the base; new: `accessibility_missing_colon` replaces `c4_opaque` (verify adds the opaque warning only when no other UNSUPPORTED_SYNTAX is present).
- Suggested change: C4 supplies statement ends (its quoted-argument spans) through the existing `statementEnds` mechanism, so continuation lines are never read as directives, with or without the colon.
- How to confirm: a "nothing to report" row for the source above: no `<desc>`, warnings `[]` (or `c4_opaque` only, if the body stays opaque).

Response: fixed. C4 supplies its statements' extents through `directiveEnds` (not `statementEnds`, which would also join its lines), so a continuation line is never a directive, with the colon or without, and `c4_opaque` is reported again. Red on 7312e750b, green now: the three C4 rows.

### R62-4. Minor. The mid-line warning uses ER's word boundary for Flowchart, Swimlane, AgentFlow, Class and Quadrant

- Where (090004634): `src/shared/accessibility-colon.ts:115` (lookbehind `(?<![^\x00-\x7F]|[\w\-*.])` in `midlineAccessibilityWords`).
- Claim: Flowchart's lexer ends a word at a digit or a non-ASCII letter, so Mermaid rejects `A --> 1accTitle:::c`, `A --> éaccTitle:::c`, `A --> 日accTitle:::c`, `éaccTitle:::c --> B`, `A --> éaccDescr{x}` and `classDiagram\n  B -- éaccTitle : go`; verify is silent on all. Three are rewritten into forms Mermaid accepts; `A --> éaccDescr{x}` is written back unchanged, output Mermaid cannot read. Introduced (new code). Controls `xaccTitle:::c` and `-accTitle:::c` are accepted and unwarned.
- Suggested change: each family's word boundary (for Flowchart, Class and Quadrant only an ASCII letter, `_`, `-` or `.` continues the word); ER keeps its own.
- How to confirm: `flowchart TD\nA --> éaccDescr{x}`, `flowchart TD\nA --> 1accTitle:::hot` and `classDiagram\nB -- éaccTitle : go` in the "is drawn and reported" table.

Response: fixed, from the boundary measured on Mermaid 12.2.0 over 28 names, which differs from the suggested one. Flowchart: the word goes on after a letter, `_`, `-` or `.` and any later name character (`x1accTitle:::c` and `x/accTitle:::c` are accepted, `1accTitle:::c` and `*accTitle:::c` are not). Class: after an ASCII letter, digit or `_` (`x-accTitle` and `x.accTitle` are rejected). Quadrant: after an ASCII letter only. ER is unchanged. Our warnings agree with Mermaid on all 28. Red on 7312e750b, green now: six added rows, among them `x/accTitle:::hot`, which we warned about wrongly.

## Round 63 (scheduled; pre-merge for basalt/engine-errors-2, decision 93(1)) — 2026-12-28: candidate ea4ffdb96 = basalt/engine-errors-2 59373d011 (R60-1, R60-2 fixes) merged with basalt-backend a9146058d; also the fixes merged on the integrator's check, R61-1..3 (`git diff 09c5102a9 ada3aa10e`) and R59-1..2 (`git diff 6477a521c 2e7e8ff78`)

Both reviewers found sound: width errors identical to 803e94292 over 656 real diagrams at four width settings (389); text and receipts identical but for R63-3 at seven option sets and over generated flowcharts (all shapes, CJK, emoji, `<br/>`, styles, nested subgraphs, four directions) and State; memory under `ulimit -v 3000000` draws or refuses cleanly for the stress fixture in BT, CJK and wide labels at paddings 60 to 160, Sequence, Class, ER and State at padding 256 and paddingX/Y 256, targetWidth searches and a sparse 40-node chain; the budget is charged once per allocation in `place` and resets on an ordinary throw; `authoredExtent` keeps each refusal's attribution and the drawing for XYChart, Quadrant and ER, with the ER off-canvas widening as declared; `keepVerifiedOutputs`/`drawsCheckedScene`, one `sceneAssertionsSwitch()`, staging reads strict directly, corrected comments, the new `scene-work-limits` cases and the self-identity verify rows (they run on the shipped path and catch verify refusing what render draws); AgentFlow source-map columns after a blanked closer block, Flowchart and Swimlane grouping unchanged by construction, `statementEndsOf` computed in both descriptor builds, required reader parameters; `src/basalt` untouched. Five findings, all survived cross-examination.

### R63-1. Important. After an MCP Code Mode timeout inside a terminal render, every later terminal render in that process is refused

- Where (ea4ffdb96): `src/ascii/terminal-limits.ts:77-84` (`cellWrites` is module state; `if (cellWrites) return run()` treats an existing budget as an enclosing render; reset only in `finally`); opened at `src/ascii/index.ts:205`; `src/mcp/sandbox.ts:292` runs agent code in-process with `runInContext(…, { timeout })`.
- Claim: when the node:vm watchdog ends an `execute` during a host render, the host's `finally` does not run (checked in Bun 1.4.4), so the partial count survives; every later render charges that stale budget, which is never reset. Once 3,000,000 cells have been placed in total across any number of renders, every ASCII or Unicode render in the process throws `TERMINAL_WORK_LIMIT` (`cells`), even `flowchart LR\n  A --> B`, until restart. In the local MCP server ASCII and Unicode are reached through `execute`, whose `timeoutMs` the client sets (default 5 s). Introduced (803e94292 has no budget). `withRequestLocalCaches` depth (`src/shared/request-local.ts:21-24`) has the same mechanism (present before; effects not tested).
- Evidence: both reviewers ran `scripts/mcpleak2.ts` (under `/tmp/claude-0/s/930823238241/scratchpad/review/a/r63/`): one `execute` of `cyclic-labelled-9-chains.mmd` at `boxBorderPadding: 70` with `timeoutMs: 1200` returns `EXECUTE_TIMEOUT`; at 803e94292 the next 40 `execute` calls (10 renders of a 41-node chain each) draw; at the candidate call #2 fails, then `A --> B` fails. Direct `renderMermaidASCII` calls in the same process fail at the 214th render.
- Suggested change: no render's state outlives it: `executeTerminalRender` always opens its own budget and passes it down explicitly (or keeps the enclosing one only for an explicit nested call), and the sandbox resets request-scoped module state (the budget, request-local depth and maps) at the start of each `executeInSandbox` or after `EXECUTE_TIMEOUT`.
- How to confirm: a sandbox test that times out one `execute` inside a terminal render, then renders about 0.9M-cell diagrams in later calls (a six-box chain at padding 200 to 203, to miss the output cache): all draw. Fails at ea4ffdb96.

Response: fixed as suggested. `withTerminalCellBudget` opens a new budget for every render and restores the enclosing one only if its own is still current, so no render charges another's, whether it ran inside it or a timeout ended it first; `executeInSandbox` closes request-scoped module state before and after each call (`resetTerminalCellBudget`, and `resetRequestLocalCaches`, which ends request-local depth and clears its maps), since the vm timeout skips the `finally` of a host request it interrupts. No render in `src` runs inside another. Either half alone mends the reported case. New `agent-mcp` test: one `execute` of a 300-node tree (4 s, within its budget) times out at 1500 ms, then four `execute` calls each render a six-box chain at padding 200 to 203 (about 1M cells each, more than a budget together): all draw. At ea4ffdb96 it fails (`TERMINAL_WORK_LIMIT`, cells, on a later call); with the change it passes (3 of 3 runs).

### R63-2. Important. At the 3,000,000-cell ceiling, subgraph diagrams, one real, run out of memory under the limit, where 803e94292 refused them cleanly

- Where (ea4ffdb96): `src/ascii/terminal-limits.ts:75` (`TERMINAL_MAX_CELL_WRITES = 3_000_000`), `:55` (per-canvas area check raised to 2,000,000).
- Claim: R60-1's Response measured chains, fans and trees ("peak at most 800 MB"). Flowcharts with nested subgraphs reach more than 1.1 GB RSS (885 MB heap; 3.0M objects, 1.2M arrays) before the 3,000,000th placed cell, and abort, segfault or throw `RangeError: Out of memory` under `ulimit -v 3000000`. At 803e94292 the 1M area check refused both inputs in about 55 ms. Regression from 803e94292 (the base a9146058d has no bound and also runs out of memory); real input: `mermaid-8767`.
- Evidence: both reviewers: `eval/layout-compare/fixtures/mermaid-8767.mmd` at `boxBorderPadding: 160`: 5 of 6 runs RangeError (reviewer B: 2 RangeError and one silent abort of 3); 803e94292 refuses as `canvas` every run. Generated four groups with inner groups, 20 nodes (`r63/fx/subg.mmd`), padding 128: 6 of 6 runs fail (exit 139, 134, RangeError), with and without `useAscii`. With the ceiling at 2.0M or 2.5M, both refuse cleanly in 3 of 3 runs (reviewer A).
- Suggested change: charge what memory holds, not a count that holds only for some shapes: either measure the ceiling on subgraph-heavy shapes and lower it (2.5M held on both; release tree-300 places 1.87M, check its headroom), or weight each placement by what the cell carries (owner sets, stroke contributions).
- How to confirm: mermaid-8767 at padding 160 and the nested-subgraph source at 128 in the contract test's memory-limited run, three runs each: text or `TerminalWorkLimitError` every time. Fail at ea4ffdb96.

Response: fixed by lowering the ceiling to 2,000,000. Measured with the bound lifted, under `ulimit -v 3000000`, three runs each: the cost of a placed cell grows with how much of the render is alive beside it, not with what the cell holds; the failures sit in `drawGraphCandidate`'s retained copy of the canvas, beside earlier candidates not yet collected. mermaid-8767 failed from 2.58M placed cells (paddings 144 to 160), `subg.mmd` from 2.65M (128 to 136, with and without `useAscii`); the stress fixture from 3.8M. Weighting each placement by its contents would not capture this and would need its own calibration per shape, so one count with margin is kept. At 2M: 306 runs over 94 cases under the limit (mermaid-8767 at 86 to 196, `subg.mmd` at 72 to 158 in both glyph sets, generated nested-subgraph flowcharts of 1 to 5 levels and 2 to 8 groups at 48 to 256, the stress fixture at 60 to 160) all drew or were refused cleanly, peak at most 913 MB; drawn cases near the bound peak at 465 to 617 MB. Release tree-300 places 1.87M and still draws (7% headroom); the release benchmark's next largest places 0.22M; the six-box chain at padding 256 (1.61M) and mermaid-6337 at padding 12 (1.02M) still draw. Newly refused against ea4ffdb96: the stress fixture at padding 76 to 94 (74 draws at 1.92M), mermaid-8767 at 88 to 107, `subg.mmd` at 74 to 91; no real diagram at the receipt comparison's nine option sets (below). New contract test: a child under `ulimit -v 3000000` renders mermaid-8767 at padding 160 and the nested-subgraph source, generated inline, at 128; both are refused as `cells`. At ea4ffdb96 it fails 3 of 3 runs (twice `RangeError: Out of memory`, once exit 139); with the change it passes 3 of 3. `docs/ascii.md` and the bound's comment state the new figures.

### R63-3. Important. Swimlane nodes no longer own their blank interiors: owned-cell spans, action cell spans and certification counts changed on 9 real diagrams

- Where (ea4ffdb96): `src/ascii/draw.ts:189` (`drawBox` fills only the label rows), `:2339-2343` (`paintNodeBox` fills the rest, only in `drawGraphCandidate`); `src/ascii/swimlane.ts:318-325` overlays `drawNode`'s drawing directly.
- Claim: text is byte-identical, but each Swimlane node's ownership has a hole: `renderMermaidASCIIWithMeta` `ownedCellSpans` ("Exact occupied geometry, including spaces") and `renderMermaidWithActions` `cellSpans` drop every interior cell outside the label rows, so a hit test inside a Swimlane box misses the node, and Flowchart and Swimlane now disagree; receipt `layoutCertification` `cells`, `graphemes`, `ownedCells` (1004 → 872 on swimlanes.md#0) and `operations` (14363 → 13703) drop. R60-1's Response ("cell-identical on 657 diagrams") does not hold for these. Introduced.
- Evidence: reviewer A's `scripts/cmp.ts`: 106 entries over 656 real diagrams and 6 option sets differ, every one Swimlane with identical text: `official/swimlane:swimlanes.md`, fixtures `erw-one-pmd-demo-review-loop`, `mermaid-6337`, `mermaid-7822`, `mermaid-8568`, `mermaid-v13-843-swimlane-reduced`, `merman-242`, `swimlane-self-loop-8622`, `treklink-docs-rent-lifecycle`. Reviewer B: in a constructed two-lane Swimlane, node `B` owns columns 31-44 on rows 11-18 at 803e94292 and only 31-32 and 43-44 on its blank rows at the candidate.
- Suggested change: one helper that fills a box's interior and overlays it, called by both the flowchart path and `swimlane.ts`, so no adapter can draw a box without owning its interior.
- How to confirm: a Swimlane case where a node taller than its label has `ownedCellSpans` covering the full box; receipt certification counts on swimlanes.md#0 equal 803e94292's. Fails at ea4ffdb96.

Response: fixed as suggested. `paintNodeBox` in `draw.ts` fills a node box's blank interior under the node's owner, then overlays the border and label `drawNode` drew; `drawGraphCandidate` and `swimlane.ts` both paint node boxes through it, and `drawBoxWithGridDimensions` draws under the same `nodeBoxOwner`. The R60-1 comparison is redone on receipts and ownership: 656 real diagrams, the stress fixture and a tall-node Swimlane at nine option sets (default, `maxWidth: 40`, `targetWidth: 80`, `useAscii`, HTML, `boxBorderPadding`, `paddingX`, `paddingY` and all three at 12), comparing text, the receipt JSON (certification counts included) and `renderMermaidASCIIWithMeta` regions (`ownedCellSpans`), action `cellSpans` and warnings: all 5922 equal 803e94292's but mermaid-6337 at `boxBorderPadding: 12` (two sets), refused there as `canvas` and drawn now (R60-1). New `terminal-graph-ownership` test: in Flowchart and Swimlane, every cell of a node box taller than its label is in the node's `ownedCellSpans`. At ea4ffdb96 it fails (84 Swimlane cells unowned); at 803e94292 and with the change it passes.

### R63-4. Minor. The in-process output-cache soundness property no longer tests what verify keeps, and its header says it does

- Where (ea4ffdb96): `src/__tests__/property-output-cache-soundness.test.ts:7-10, 17-20`; `src/__tests__/helpers/output-cache-soundness.ts:30-38, 71`; `src/agent/verify.ts:451-452`; `src/__tests__/fc-seed.preload.ts:22`.
- Claim: since the R61-2 fix, verify keeps nothing while the Scene-assertions switch is on, which the unit preload sets; the in-process run's verify-then-follower step compares uncached with uncached, while the header lists "verify, which keeps the SVG and layout JSON" as a sampled axis and says without the switch "verify's Scene drawing answers them" (false since 09c5102a9). The child process (switch `'0'`) still tests keeping, so coverage is not lost. No other in-process test of keeping, caching, receipts, MCP or Code Mode was found to pass only because nothing is kept. Introduced by the R61-2 fix (the comment's second half was already wrong).
- Evidence: both reviewers; reviewer B's `keep.ts`: verify then SVG on Flowchart, State, Class and Pie gives `miss, store` with the switch at `1`, `hit` at `0`.
- Suggested change: the header names the split (in-process: render and layout keys on Scene-drawn requests; child process: what verify keeps); optionally drop the trailing verify pair from the in-process run.
- How to confirm: drop `padding` from the key `retainVerifiedSvg` stores under: the in-process test passes, the child-process test fails; the header says so.

Response: fixed. The header names the split: in process, under the preload's Scene cross-checks, every request draws through the Scene and verify keeps nothing, so that run checks the render and layout keys of Scene-drawn requests; the child, without them, checks what verify keeps. The in-process verify pair is kept (it still checks verify's own keys). Confirmed: with `padding` dropped from the key `retainVerifiedSvg` stores under, a direct verify-then-SVG differs from the uncached SVG; at `AM_FC_NUM_RUNS=400` the child-process test fails 2 of 2 seeds and the in-process test passes. At the pinned 40 runs neither finds it: what verify keeps reaches the follower only when the first request's padding is set and the follower's is not, about 1.4% of cases.

### R63-5. Minor. A comment alone after an AgentFlow `accDescr {…}` closer is written at the end of the diagram; Flowchart drops it silently

- Where (ea4ffdb96): `src/flowchart-lexer.ts:809-813` (the closer-line comment is recorded through `cut` as a trailing comment of the closer's line); `src/agent/parse.ts:482-489` (counted as `trailing`; the line has no body statement, so the writer puts it last).
- Claim: `agentflow-beta\n  accDescr { m } %% c\n  %% e\n  a --> b` writes `accDescr: m`, `%% e`, `a --> b`, `%% c`; the same comment on a line of its own is written in place. Nothing is lost and verify is `[]`. Present before the R59-1 fix (identical at 6477a521c) and not covered by its row, which checks only that `c` is kept. Related, present before, and lost content: `flowchart LR\n  accDescr { m } %% c\n  %% e\n  a --> b` drops `%% c` with no warning, plain and after a rename. Real-input count 0 for both.
- Evidence: reviewer B's fuzz (2,000 suffixes after `accDescr { m } ` against the same text on its own line: every disagreement outside opaque or refused sources is this one, 52 cases); reviewer A's `scripts/b2c.ts` for both families.
- Suggested change: a comment-only suffix after the closer is a full-line comment at that position (written before the next statement), in AgentFlow and Flowchart alike, so neither family moves or drops it.
- How to confirm: in `a trailing comment is kept by the writer`, the AgentFlow source above writes `%% c` before `%% e` and `a --> b`; the Flowchart source keeps `%% c` in place. Both fail at ea4ffdb96.

Response: fixed by construction (basalt/family-rejections): a comment alone after an `accDescr {…}` closer is a comment line at that position. Source normalization (`sourceComments` in `src/mermaid-source.ts`) records it as one for every family; `coalesceLines` ends the block's group at the closer for it in Flowchart as in AgentFlow, and the R59-1 cut that made it AgentFlow's trailing comment is gone; `retainBodyComments` reads the line with accessibility directives masked, so a comment after one alone is no statement's. Both sources write `%% c` before `%% e` and `a --> b` (3 rows in `a trailing comment is kept by the writer`, including the multi-line closer; fail at a9146058d). The fuzz is a writer property over both families: a comment after the closer (block or one line) writes as the same comment on its own line (500 runs; 3,000 at seed 7 with 0 disagreements; the base fails on `%% c`). The same normalization also keeps the comment in State and Mindmap, which dropped it (Class, ER, Gantt, Pie, Sequence unchanged). Mermaid rejects the form in Flowchart and Swimlane; verify still reports nothing there (recorded, not changed here). Real input: 0 of 656 changed.

## Round 64 (pre-merge, decision 93(1)) — 2026-12-28: basalt/kit-cutover 4943c5661 (R62-1..4 answered: per-family statement table replaced by family-reader hooks; class-body `accTitle:` members) merged onto basalt-backend a0102f5d7 (candidate 9d272d735, integrator's local merge); scope `git diff 7312e750b 4943c5661 -- src docs CHANGELOG.md`

Both reviewers found sound: 656 real and 271 docs-corpus SVG and ASCII renders byte-identical to the base; colonless `accTitle`/`accDescr` lines in about 25 families against Mermaid 12.2.0, with no statement reader accepting a line Mermaid rejects so as to drop a title silently (State `accTitle style` cosmetic); State `accTitle Sales (2024): up` read as states, as Mermaid does; leading comments, `%%{init}%%`, frontmatter and blank lines before the header; Class `accTitle:`/`accDescr:` members beside a real title through the writer, `mutate`, `mutatePreservingSource` and member edits, `accDescr {}` in a body, namespaces and generic classes; 17 packed Sequence cases (entities, `#`, `%%`, `rect #fff;`, `accDescr {…}`); C4 nested and escaped quotes, multi-line `$tags`, unclosed strings (R62-3 cases fixed); no reader throws out of normalization; every family that had a table entry declares a reader; readers run only on lines that could be directives; mid-line word boundaries agree with Mermaid on 39 prefixes; the changed tests still protect their claims; `src/basalt` untouched. Three findings, all survived cross-examination.

### R64-1. Important. Every Class parse reads the class statement tree once more, though no real Class diagram has a line for that read to serve

- Where (9d272d735): `src/class/parser.ts:688-711` (`classDirectiveEnds`, which returns early only when no line holds `{`), called unconditionally at `src/class/parser.ts:126, 870, 1046` and `src/agent/class-body.ts:792, 899, 1368`; the registry contract at `src/agent/family-registry.ts:354-356` says `directiveEnds` is "read only for a source that holds one of those words".
- Claim: for any Class source with a body, the hook runs a full `readClassStatements` whose extents only change which lines are tested as directives; with no `accTitle`/`accDescr` word no line can be a directive, so the read is pure cost. It also defeats the scope-free fast path in `classStatementEnds` (`:651-657`). Introduced by 0a95f6979.
- Evidence: reviewer B (counting preload): `readClassStatements` calls for a 9-line class diagram with two bodies, parse 2 → 4, verify 11 → 19 (31 with `accTitle: Pets`). Over the 38 real Class diagrams (17 with `{`, 0 with an accessibility word): parse 113 calls against 79, cold render 72 against 38; `classDirectiveEnds` 2.28 ms a pass against 0.28 ms for `classStatementEnds`, about 21% of Class parse time; with the guard below, counts return to 2 and 11. Reviewer A confirmed the missing guard by reading and found no output change.
- Suggested change: no read is made for a question the source cannot raise: `classDirectiveEnds` returns `classStatementEnds(lines)` unless some line matches `/acc(?:Title|Descr)/i` (and see R64-3: take body extents from the tree the parser already builds).
- How to confirm: `readClassStatements` is called 2 times per `parseRegisteredMermaid` and 11 per `verifyMermaid` on the plain class diagram (4 and 19 at 9d272d735).

Response: fixed. A source with neither word asks the family nothing, neither its statements nor its statement ends, at the one place every caller goes through (`readFamily` in accessibility-colon.ts). `readClassStatements` is called 2 times per parse and 11 per verify on the plain diagram again (4 and 19 before). The source map's directive search, which ran two scans of every source in any family, also returns early without either word. Class parse time over the 38 real Class diagrams against a0102f5d7, 6 balanced rounds: 0.881 [0.822, 0.945].

### R64-2. Minor. A caller's parser observation now receives events from the statement-reader probes: statements and nodes the diagram does not contain, at the wrong lines

- Where (9d272d735): `src/shared/statement-reader.ts:8-35` (`readOr`, `readsAlone`, `readsTreeNode`), called from `src/shared/accessibility-colon.ts:37-38` during normalization (`src/mermaid-source.ts:687`); `src/c4/parser.ts:405-416` (`c4DirectiveEnds` re-runs `statements()`); module-level `active` scope at `src/shared/parser-observation.ts:32`.
- Claim: `docs/api-advanced.md` ("Observe a built-in parser") promises the parser's actual consumed statements and builder writes. Normalization now parses made-up fragments (`flowchart\n<line>`, `kanban\ncolumn\n  <line>`, `mindmap\nroot\n  <line>`) inside the caller's scope, so the observer gets events for text not in the diagram, with fragment line numbers; C4 repeats its statement events on any diagram with an accessibility line, colon or not. Drawing, typed body and verify are unchanged; internal observers use non-normalizing parses. Introduced by 0a95f6979.
- Evidence: both reviewers: `flowchart TD\nA --> B\naccTitle Sales` 19 events (two `add-node "accTitle"`) against 9 at 7312e750b and 9 with the colon; `kanban\n  Todo\n    a\n accTitle Sales` 15 against 5 (`add-column "column"`, `add-task "accTitle Sales"`); C4 with `accTitle: Sales` 78 against 48 (reviewer A's source: 27 against 17).
- Suggested change: normalization-time reads run with observation suspended (one helper in `parser-observation.ts` that saves and clears `active`); with R64-3 there are no fragment parses left, but the suspension is still needed so a family's own read is not observed twice.
- How to confirm: a `parser-observation.test.ts` row: under `withParserObservation`, the colonless Flowchart and Kanban sources give the same events as with the colon, and the C4 source gives the same count as at 7312e750b.

Response: fixed. The family is asked under `withoutParserObservation` (parser-observation.ts), which saves and clears the caller's scope. Red on 4943c5661, green now, in parser-observation.test.ts: colonless Flowchart, Kanban and Class sources give the events of the colon form (Class differed at 7312e750b too). C4 gives the 7312e750b count, 85 events a parse; its row, each statement reported once by a render, holds on both and guards that.

### R64-3. Minor (design). Four hooks are views of one reader result; Class answers them with three reads, and Sequence packing is still hard-coded beside its hook

- Where (9d272d735): `src/agent/family-registry.ts:345-362` (`statementEnds`, `statementGroups`, `directiveEnds`, `statementSpans`, `statementReader`); Class `src/svg-family-hooks/class.ts:14-17` (a scan, a full tree read, and a per-line read); ER `src/er/parser.ts:850-858` (answers from one read); C4 `src/c4/parser.ts:407-416`; `src/mermaid-source.ts:706-708` (`sequenceDiagram` header match and a direct `splitSequenceStatementLines` call, next to `statementSpans`).
- Claim: how far a statement runs, where each packed statement starts and whether a line is the family's own are fields of one result, the family reader's statements over the source; splitting them across hooks lets a family read its grammar several times for one question and leaves the old Sequence special case in the shared normalizer. The three hooks were introduced by 0a95f6979; the Sequence special case was already present.
- Suggested change: one optional hook, `statements(lines) → Array<{ line, column, endLine, own }>`, computed once per source by the family's own read (Class from its statement tree, as ER does), with directive ends, packed spans and the statement test derived in `accessibility-colon.ts`; `normalizeSource` asks the descriptor for spans instead of matching `sequenceDiagram`. Together with R64-2's suspension this closes R64-2 by construction.
- How to confirm: `src/mermaid-source.ts` has no `sequenceDiagram` match for accessibility; a Class verify with `accTitle: Pets` makes one tree read per normalization.

Response: done. `statements(lines, ends?)` replaces `directiveEnds`, `statementSpans` and `statementReader`: `{ line, column, endColumn?, endLine, own }`, with `endColumn` only from a family that takes `;` for a line break (Sequence), so that its statements can be cut out as written. Directive ends, packed lines and the statement test are derived in accessibility-colon.ts, and mermaid-source.ts matches no `sequenceDiagram` for accessibility. Class, ER, C4 and Sequence answer from one read of the source. One reading serves every caller in a request (`RequestLocalMap`; a parse is a request now), so a Class verify with `accTitle: Pets` reads the tree 16 times, 5 above the plain diagram, once for each distinct text asked about, where it was 31. Not closed by construction: the families whose parser refuses a whole source for one line it cannot read (Flowchart, State, Kanban and others, through `statementsAlone`) still read the colonless line by itself, so R64-2 rests on the suspension there. `statementEnds` and `statementGroups` stay: they also join canonical text and comments.

## Round 65 (pre-merge, decision 93(1)) — 2026-12-28: basalt/family-rejections b5dadb17b (decision 95(4) for AgentFlow with R57-3; R63-5) merged onto basalt-backend 3ff6ff971 (candidate d19da57dc, integrator's local merge); scope `git diff 3ff6ff971 d19da57dc -- src docs CHANGELOG.md`

Both reviewers found sound: the AgentFlow `text` lexer port matches the compiled 12.2.0 lexer (rule list and order, `%` unlexable, `string`/`md_string`/`<*>` and text-state comments, opener/closer pairs, empty string, STR after TEXT); 0 false warnings in 297 upstream, repo and hand probes (quotes, entities, unicode and emoji offsets, `%`, markdown, every shape, flow and connector titles, `@{…}`, style/class/linkStyle/click, directives, CRLF, frontmatter, accessibility lines) and in 3,000 fuzzed labels (1,556 accepted), apart from R65-2; the three comment rules and authored-line mapping; 150k random sources without a throw, hostile 45-100k-character inputs at most 77 ms in the rule (linear, verify only); a comment after an `accDescr {…}` closer writes as the same comment on its own line in 28 other families (State with composites and notes, Mindmap, Class, ER, Gantt, Pie, Sequence, Block, Requirement, Swimlane, Journey, Timeline, Quadrant, XY, Git, Architecture, C4, Sankey, Packet, Radar, Treemap, Ishikawa, Venn, TreeView, ZenUML, Wardley), with no duplicates, ordered line numbers, unchanged warning lines and source-preserving edits as at the base; SVG byte-identical to the base on 297 sources; `src/basalt` untouched. Six findings proposed, two the same (merged), all survived cross-examination; four logged.

### R65-1. Important. The Flowchart and AgentFlow source maps read node ids inside comment lines, so comments are anchored and written by a node's wrong location

- Where (d19da57dc): `src/agent/flowchart-body.ts:158-159` (`flowchartSourceSegments` tokenizes every coalescer group, comment groups included, feeding `buildFlowchartSourceMap`); `src/agent/body-comments.ts:170-186` (`retainBodyComments` anchors comments by `source.spans`).
- Claim: a node id inside a comment becomes that node's source location and span, and comments are anchored against it. R63-5 makes the comment after an `accDescr {…}` closer its own comment group that stays in Flowchart's canonical text, so its contract (written as the same comment on its own line) fails whenever the comment names a node declared later on a node-only line; public `source.nodes` and `source.spans.nodes` point into the comment. AgentFlow, whose canonical text keeps comment lines, has the same defect for any full-line comment. The source-map defect is present at the base; the Flowchart case is exposed by R63-5 (the base dropped the comment). Real input: 0.
- Evidence: both reviewers: `flowchart LR\n  accDescr { m } %% see a\n  a[A]\n  b --> a` writes `%% see a` after `a`, the own-line form before it; `spans.nodes.get('a')` starts at line 2, column 18. `agentflow-beta\n  %% see a\n  a[A] %% note\n  b --> c` maps `a` to line 2 and writes `%% note` at the end; with `%% see x` both stay in place. The R63-5 property's tail is an edge, which needs both ids in one segment, so it misses this.
- Suggested change: no comment is read as a statement: `flowchartSourceSegments` skips comment groups (`!group.directive && group.text.trimStart().startsWith('%%')`, the test `markDroppedComments` already applies). Reviewer B verified it in a scratch copy (suffix equals own-line in Flowchart, AgentFlow and Swimlane).
- How to confirm: a writer-property row whose tail is a node-only statement named in the comment (`%% see a` with `a[A]` / `b --> a`), and `source.spans.nodes.get('a').start.line` is the statement's line. Both fail at d19da57dc.

Response: fixed (basalt/family-rejections): `flowchartSourceSegments` skips comment groups (the test `markDroppedComments` applies), so no comment is read as a statement in Flowchart, Swimlane or AgentFlow. Rows: `flowchart LR\n  accDescr { m } %% see a\n  a[A]\n  b --> a` and `agentflow-beta\n  %% see a\n  a[A] %% note\n  b --> c` locate `a` at line 3 and write each comment before or after its statement; the writer property's tail now includes the node-only `a[A]` / `b --> a` (example `%% see a`). Red→green: both rows and the property fail at b5dadb17b.

### R65-2. Minor. The AgentFlow rule warns on source Mermaid accepts where Mermaid's lexer leaves statement level: Flowchart-only links and the whole-line `direction` rule

- Where (d19da57dc): `src/agent/agentflow-unsupported.ts:196-214` (`firstRejection` reads every region our Flowchart scanner reports), `:112` (`KEYWORD_STATEMENT` matches `direction` only at a statement's start).
- Claim: (a) AgentFlow's lexer has only `--+[x>]`, `-.+-` and START_LINK `--`; any other `--` (`---`, `--o`) is START_LINK, after which Mermaid reads up to the next `--+[x>]` as edge text, across lines; our scanner reads a complete link and then a shape, and the rule reports its label. (b) The lexer tries `.*direction\s+(TB|BT|RL|LR|TD)[^\n]*` at every token start in INITIAL, so a line containing that text anywhere, labels and comments included, is one token Mermaid accepts (and drops); the rule still reads the line. Both are the "reading parts from Mermaid's lexer" case where the rule should give no verdict. Introduced by ec3401d19; real input 0 (16 real AgentFlow, 178 upstream sources, 79 repo sources).
- Evidence: both reviewers against the pinned reference: accepted by Mermaid, warned by us: `a --- b[x(y)] --> c`, `a --o b[x(y)] --> c`, `a --- b\n  c[x(y)] --> d`, `a --> b\n  c --- d[x(y)] --x e` (`agentflow_label`); `a[Flow direction LR (left to right)] --> b`, `a["Set direction TB"] --> b(x(y))` (`agentflow_label`), `a --> %% direction LR\n  b` (`agentflow_comment_in_statement`). Controls without the link or the word are rejected and warned.
- Suggested change: no verdict where Mermaid's lexer state is not statement level: stop reading (return `undefined`) once a statement holds a top-level `--` not followed by `-*[x>]` and not opening an edge-text region ours reads; and when a group's first line matches `/direction\s+(?:TB|BT|RL|LR|TD)/`, skip that line if the group is one line, otherwise no verdict.
- How to confirm: the seven sources as no-warning rows in the AgentFlow rejection table; `a --> b[x(y)]`, `a ---- b[x(y)] --> c` and `a[x(y)] --> b` still warn. Fail at d19da57dc.

Response: fixed: no verdict where Mermaid's lexer leaves statement level. (a) For a top-level `--` that is not `--+[x>]`, the rule reads Mermaid's link text from it (START_LINK, then text to the next `\s*--+[x>]`, across lines): where that ends where one of our links ends it reads on past it, otherwise it gives no verdict; a `--` in the text that is no link, or no link to end it, is Mermaid's rejection, reported as `agentflow_link` (`a ---- b[x(y)] --> c`, `a --- b`; checked against the reference). A quote or `%%` in that text gives no verdict. (b) A group with a line matching `/direction\s+(?:TB|BT|RL|LR|TD)/` is skipped when it is one line and gives no verdict otherwise. The seven sources are rows (six with no warning; `a["Set direction TB"] --> b(x(y))` is refused by ours, so only `agentflow_opaque`); the three controls still warn. Fuzz: 0 false warnings over 309 accepted drawn sources in a 2,500-source link/label fuzz, 2,678 accepted over reader-diff seeds 1-10, and the earlier probe sets; AgentFlow seed 2 unwarned 26 → 22.

### R65-3. Minor. `coalesceFlowchartLines` writes into its caller's read-only array

- Where (d19da57dc): `src/flowchart-lexer.ts:726` (`const lines = trailingComments ? [...source] : source`) with the casts at `:823-833`.
- Claim: R63-5 widened the closer cut to Flowchart and Swimlane, whose path does not copy, so the `accDescr` part of the closer line is blanked in the caller's `readonly string[]`; `labelReferencesAsEntityCodes('flowchart TD\n  accDescr { my description } %% c\n  a[x &amp; y] --> b')` returns the line without its description. No public output changes found (render and ASCII pass bodies without accessibility lines; SVG identical on 297 sources); callers that reuse the array (`buildFlowchartSourceMap` → `mapSubgraphSource`, `entitySemicolonWarnings`) do not read the blanked part today. Introduced by e0aa7e238.
- Evidence: both reviewers independently (`coalesceFlowchartLines(['flowchart TD','  accDescr { m } %% c','  a --> b'])` leaves the input `['flowchart TD','                 %% c','  a --> b']`; unchanged at the base).
- Suggested change: the input is never written: copy on the first write (or always), and drop the `as string[]` casts.
- How to confirm: a `coalesceFlowchartLines` boundary check that its argument is unchanged after coalescing `accDescr { m } %% c`. Fails at d19da57dc.

Response: fixed: `coalesceLines` copies its input on the first write (one `write` helper; the `as string[]` casts are gone). Boundary rows in `flowchart-parser-conformance.test.ts` coalesce a frozen input for Flowchart (closer comment) and AgentFlow (statement and trailing comment after the closer) and check it is unchanged; the Flowchart row fails at b5dadb17b.

### R65-4. Minor. Kanban fails to render a comment after an `accDescr {…}` closer; the comment-suffix test has three owners

- Where (d19da57dc): `src/kanban/parser.ts:113-123` (the `%%` skip runs before the directive branch substitutes `directive.suffixLine`, so `%% c` is parsed as an item); the `/^%%(?!\{)/` suffix test in `src/mermaid-source.ts:869`, `src/flowchart-lexer.ts:823` and `src/agent/body-comments.ts`.
- Claim: `kanban\n  accDescr { m } %% c\n  todo[Todo]\n    t1[Task]` throws "Empty Kanban item" (verify RENDER_FAILED, opaque parse), while the own-line comment renders, so R63-5's "every family" does not hold for Kanban (verify already warns `kanban_accessibility`, so this is a refusal where meaning is clear). Present at the base; real input 0.
- Evidence: both reviewers.
- Suggested change: one owner: `parseAccessibilityDirective` returns a comment suffix separately from a statement suffix, so every family reader treats it as a comment by construction (Kanban then needs no special case).
- How to confirm: a Kanban row: the source renders, writes as the own-line comment, no `COMMENT_DROPPED`. Fails at d19da57dc.

Response: fixed with one owner: `parseAccessibilityDirective` returns a comment alone after the closer as `suffixComment` (from its `%%`), never as `suffixLine`. `scanAccessibilityDirectives` hands it to the family as a comment line at that position (so ER, Gantt and Sequence, which keep comment lines as statements, write it in place as before), `sourceComments` records it, and `coalesceLines` ends the block's group for it; the regex copies in `mermaid-source.ts` and `flowchart-lexer.ts` are gone, and Kanban needs no special case. Kanban row: the source reads columns and tasks, writes as the own-line form with `%% c`, no `COMMENT_DROPPED` or `RENDER_FAILED`; fails at b5dadb17b. Sweep over one real diagram of each of 33 families with the comment after the closer and on its own line: writer, SVG and verify agree in every family but C4 (it reports `c4_statements_on_one_line` for the suffix form, unchanged from the base), and only Kanban changes from the base. Lines touched: `src/mermaid-source.ts` 867-870 (`sourceComments`, the accessibility branch: two lines); `src/shared/accessibility-directives.ts` the `suffixComment` field, the block return, and the suffix push in `scanAccessibilityDirectives`.

## Round 66 (pre-merge for basalt/kit-cutover, and the scheduled round) — 2026-12-28: candidate 5cc77688d = basalt-backend a41e487ba + basalt/kit-cutover 822cc52f9 (integrator's local merge); scope: kit-cutover 2166abebf and 880ead16b (`git diff 4943c5661 822cc52f9` less the backend merge), and on basalt-backend the R63 fixes (`git diff ea4ffdb96 b098da40e`) with the resolutions in 0158b15b0, f39c4c7d0 and 822cc52f9

Both reviewers found sound: verify no longer throws on Sequence or Journey hostile text (22 throws at 4943c5661 fixed, none new; a `hostileTextArb` fuzz over every family across verify, describe and the typed body leaves only R66-3); the request-local Class reading (keyed by text and hook, cleared at the outermost request; output identical with the cache disabled and to the cacheless 4943c5661); the `statements` hook (17 Sequence packed and `endColumn` edge cases, Class, C4, Block: nothing lost, moved or duplicated apart from R66-2); no leak through the unused-style sink in fragment parses; the per-render terminal budget (no terminal render nests in another; resetting at the end of `executeInSandbox` cannot drop state a later step needs; only `execute` runs in-process); the 2,000,000-cell child-process test; `paintNodeBox` ownership in Flowchart, State, Swimlane, subgraph and special shapes in both glyph sets; every descriptor hook key set at the candidate is a superset of both parents'; `src/basalt` unchanged at 24,253 lines. Four findings proposed, all survived cross-examination and the integrator's check; four logged.

### R66-1. Important. The sandbox resets two named globals after a timeout, not request scope: a timed-out verify leaves certification asked for the rest of the process

- Where (5cc77688d): `src/mcp/sandbox.ts:66-77` (`resetRequestScopedState` calls only `resetTerminalCellBudget` and `resetRequestLocalCaches`); `src/shared/certification-ask.ts:9-22` (`let asked`, restored only in `finally`); consumers `src/shared/graphical-output.ts:44-46`, `src/ascii/index.ts:399`, `src/agent/family-layouts.ts:150,174`.
- Claim: R63-1's Response says `executeInSandbox` closes request-scoped module state, but it lists two of at least ten module scopes kept the same way (a module `let` restored in `finally`, which the vm watchdog skips). When an `execute` times out inside `mermaid.verifyMermaid` (run under `withCertificationAsked('refuse')`), `asked` stays `'refuse'`, and since `withCertificationAsked` keeps `'refuse'` over a previous `'refuse'` it never clears: every later host render and `execute` computes certificates and refuses a drawing whose paint proof fails, which drew before the timeout, until restart. Also seen stale: `keeping` (`src/output-cache.ts:69-77`) and `active` (`src/layout/optimization-budget.ts:36-41`); by reading: parser observation `active`, `scoped` in `src/render-options-snapshot.ts:142-146`, render stages, deferred projection `loweringDepth`. Present before R63 (`asked` unchanged at ea4ffdb96); the R63-1 fix did not close the class it claims. Real input: 0 (all 179 layout-compare fixtures draw under a stale `'refuse'`); stale certificates cost nothing measurable; a stale optimization budget changed no SVG or receipt on 80 fixtures.
- Evidence: Reviewer B, 3 of 3 runs, `review/b/stale2.ts` under `ulimit -v 3000000`: the 70-node `stroke-width:120px` source from `output-cache.test.ts:355` draws on the host and through `execute`; one `executeInSandbox('mermaid.verifyMermaid(<900-edge tree>).ok', { timeoutMs: 1200 })` gives `EXECUTE_TIMEOUT`; the same render then throws `PaintLayoutCertificationError` on the host and in a later `execute`. Reviewer A reproduced it and read `currentCertificationAsk() === 'refuse'` after the timeout; terminal output still works.
- Suggested change: request scope owns its reset: one registry beside `RequestLocalMap` in `src/shared/request-local.ts` (for example `onRequestReset(fn)`) that every module-level request scope registers with (certification ask, verify keeping, optimization budget, parser observation, staged-renderer scope, render stages, deferred projection depth, terminal cell budget), and `executeInSandbox` calls that one reset. The root alternative is to run `execute` in the supervised renderer process like the other layout tools, so a timeout ends the state with the process.
- How to confirm: in `src/__tests__/agent-mcp.test.ts`, one `execute` of `mermaid.verifyMermaid(<900-edge tree>)` at `timeoutMs: 1200` gives `EXECUTE_TIMEOUT`, then an `execute` of `mermaid.renderMermaidSVG(<the 70-node source>)` gives `ok: true`. Fails at 5cc77688d.

Response: fixed with a registry rather than a separate process. Every module-level request scope, as its module loads, adds to a list on `globalThis` (`Symbol.for('agentic-mermaid.request-scopes.v1')`, shared as the performance observer is) a function that captures what it holds and returns how to put it back; `captureRequestScopes` in `src/shared/request-local.ts`, beside `RequestLocalMap`, reads that list, and `executeInSandbox` captures every scope on entry and puts each back as the call found it. Each module adds itself with one line rather than an import, so the browser's first download does not also hold the registry. A scope whose module loads inside the call is put back as it loaded (R67-1; the claim first written here, that no module loads within the synchronous call, is false for the installed package's kernels). The call runs synchronously to its end, the context's microtasks included, so this is exact. Restoring rather than resetting keeps a scope a host opened around `execute`. `resetTerminalCellBudget` and `resetRequestLocalCaches` are gone. The supervised process would also end the state, but it would move execute's in-process SDK membrane and hardened facade across a process boundary, and make every call pay for structured transfer; the registry keeps the call as it is. Inventory of module `let`s restored in a `finally` across `src`, all registered: certification `asked`, verify `keeping`, the optimization budget's `active`, parser observation `active` (only a registration line), the staged-renderer `scoped` (its registration line added in R67-1), render stages' observer, stage and depth, deferred projection `loweringDepth`, the terminal cell budget, request-local `depth`, `layingOut`, the performance-experiment `scoped`, the layout-decision `observer`, Basalt's route `stageObserver`, the ELK kernel's `parsedTexts`, the route-marker `markerExecutions`, route scratch `top` (whose restore zeroes the columns the interrupted frames wrote, as their exits would), style admission depth, the unused-style observer, the text-measurement `activeExecution`, the backend `backendConformanceCandidate`, and the performance observer held on `globalThis`. Not registered: the browser preview worker's `busy` and `raster` (never loaded by the MCP host), and the router's and pathfinder's pooled scratch (an interrupted call only fails to return an object to its pool; nothing stale is read). New `agent-mcp` test: an `execute` of `verifyMermaid` on a 900-edge tree times out at 1200 ms; then the 70-node `stroke-width:120px` source draws on the host and in a later `execute`. It fails at c34545e63 (3 of 3 runs, `PaintLayoutCertificationError` on the host) and passes with the change (3 of 3), as does R63-1's test. With only the certification-ask registration removed, it fails. Cost, against c34545e63's browser lazy build: initial download 6 requests at both (a registry module imported by each scope's module made `request-local` a shared chunk of the first download, a seventh request), 7845 to 7914 B gzip; all 80 chunks together grow by 1043 B gzip. Corpus digest `ea5180c20df5db26`.

### R66-2. Important. A refusing statement reader makes every colonless `accTitle`/`accDescr` line a directive, so an ER diagram silently loses an entity or a relationship

- Where (5cc77688d): `src/shared/accessibility-colon.ts:36` (`readOr(() => family.statements!(lines, ends), [])` reads a refusal as "no statements") and `:79` (`own: here.length > 0 && …`); trigger `src/er/parser.ts:848` (`erStatements` → `findErStatements` refuses a control-character entity in an attribute comment) asked on raw text from `src/mermaid-source.ts:683` (`grammarAccessibilityEdits`), which the render accepts after global cleanup.
- Claim: one unrelated refused line turns every colonless accessibility line in the source into the directive, including a line inside a multi-line quoted ER comment, and a colon is written into the text the renderer reads: the render draws a different diagram. At kit-cutover 4943c5661 a refusal left every line as the family's; 880ead16b reintroduced the loss. basalt-backend a41e487ba (without `accessibility-colon.ts`) gives the same lost output, so the merge does not make the backend worse, but the kit-cutover fix of this class is undone. Lost content, an invariant break; real input 0.
- Evidence: both reviewers: `erDiagram\nA {\n  string x "first\naccTitle y"\n}\nB {\n  int n "tab&#9;here"\n}` draws A with its comment and B at 4943c5661; at 5cc77688d the SVG title is `y"`, B is gone, A gains an attribute `here"`, and verify reports UNSUPPORTED_SYNTAX at lines 4 and 7. `…"c&#9;d"\n}\naccTitle ||--o{ B : has` loses the relationship, which becomes the title. Disabling the reading cache changes nothing.
- Suggested change: a refusal is not "no statements": `readOr(..., null)` (cached too), and `colonlessAccessibilityLines` returns `found: []` on a refusal, so the family's own parse reports it, as at 4943c5661. Reviewer A applied this (about six lines) in a scratch copy: 10,980 accessibility-mix sources across Sequence, Class, C4, ER, Block, Flowchart, State, Kanban, Mindmap, Journey and Gantt match 4943c5661 apart from the 24 intended Journey verify fixes.
- How to confirm: a row at the colon-writing boundary beside the `accTitle Sales` ER rows: the source above draws entity B and has no `<title>`. Fails at 5cc77688d.

Response: fixed. A refusal is `null`, not an empty list, and is cached as such (`readFamily` in accessibility-colon.ts). `colonlessAccessibilityLines` then finds nothing and `packedStatementLines` cuts nothing, so every line stays the family's and its parse reports the refusal, as at 4943c5661. Red on 822cc52f9, green now: both sources of the evidence, in section-a-render-contract.test.ts, keep their second entity and get no title. The 11,808 insertion sources give the same counts (0 newly refused).

### R66-3. Minor. Describing a Block diagram as JSON or a tree throws on a label entity, including a source that renders

- Where (5cc77688d): `src/agent/stable-family-source-hooks.ts:48` → `blockDisplayText` (`src/block/text.ts:12`, `src/mermaid-entity-display.ts:51`).
- Claim: `block\nA["&#1;"]` renders, verifies clean and parses, but `describeMermaidSource(src, { format: 'json' })` and `describeMermaidTree` throw "Block label entity must display printable text"; `block\nA["#1;"]` and `block\n  A\naccTitle #1;` (render refused) throw MermaidSyntaxError there too. Block is the only family whose describe throws under the hostile-text fuzz. Present at a41e487ba (the call dates from ff61af10f); the same class as the describe throw the lane is folding in. Real input 0.
- Evidence: both reviewers.
- Suggested change: describe never throws on text a reader refuses: use the stored authored label, or read it as `readOr` does for verify, at the Block tree projection.
- How to confirm: `block\nA["&#1;"]` and `block\nA["#1;"]` in a describe-total check (the validator fuzz examples): they return JSON. Throw at 5cc77688d.

Response: fixed with the describe fold-in, by one rule: text a read-back surface cannot read as drawn stands as written. Block ids and labels, ER entity names and Sequence payloads each apply it where describe and the facts read them. The validator fuzz now runs `describeMermaid`, `describeMermaidTree`, `describeMermaidFacts` and `analyzeMermaid` on every source of every family that parses, with this finding's sources among its examples; Block, ER and Sequence fail on 822cc52f9. 20,458 variants of real diagrams and 19,149 generated sources: 0 throws.

### R66-4. Minor. ER: verify reports RENDER_FAILED for an attribute comment the default render draws

- Where (5cc77688d): ER attribute comments holding `&#1;`, `&#27;` and similar: global cleanup decodes them to a control character before ER's entity check; verify's scene validation refuses it ("text: contains a control character"); the default writer draws `?`; `layoutSafety: 'strict'` refuses.
- Claim: `erDiagram\nA {\n  string x "c&#1;d"\n}` draws `c?d` with `renderMermaidSVG`, while `verifyMermaid` gives `ok: false` with RENDER_FAILED: our surfaces disagree, against the "render succeeds ⇒ no render-failure finding" property 2166abebf extended (its ER template reaches relation labels, not attribute comments). Present at a41e487ba and 4943c5661. Real input 0.
- Evidence: both reviewers, at three revisions.
- Suggested change: one judgement for control characters in ER text: the attribute-comment reader refuses the decoded control character as it does `#1;`, so render and verify agree.
- How to confirm: the source in `VERIFY_EXAMPLES.er` in `src/__tests__/property-validator-surface-fuzz.test.ts`. Fails at 5cc77688d.

Response: fixed, the other way round from the suggestion. ER's relation labels, entity names and aliases already draw a decoded control character as `?` and verify clean, through the display rule all families share (`sanitizeDisplayLines`); only the attribute comment gave the Scene its raw text. It now goes through the same rule, so render, verify and strict layout agree and no source that drew is refused. `#1;` is still refused in every ER text. Follow-up from the recheck: attribute types and names were the two positions left, and take the same rule now. Red to green is a row per ER text position in er-integration.test.ts: the comment row fails on 822cc52f9, the type and name rows on ea0981c9d. The example first added to `VERIFY_EXAMPLES.er` could not fail for this finding and is removed: under the test runner a plain render validates its Scene too, so render and verify refused together. Over 14 ER text positions and 18 spellings of control characters, NUL, DEL, C1, lone surrogates and noncharacters, the default render and verify always agree. Strict still refuses the ones drawn as U+FFFD (NUL references, lone surrogates, noncharacters), in ER as in Flowchart, Sequence and Class, because that glyph's ink is not measured; the same rule refuses `中`.

## Round 67 (pre-merge, decision 93(1)) — 2026-12-28: basalt/request-scope 77124f35a (R66-1) and basalt/family-rejections 74093c622 (R65-1..4) merged onto basalt-backend c34545e63 (candidate 3b8333c3a, integrator's local merge); scope `git diff c34545e63 77124f35a` and `git diff b5dadb17b ae6a4cbe5`

Both reviewers found sound: `execute` is synchronous (no async, `microtaskMode: 'afterEvaluate'`, no `await` in a registered module), so capture and restore cannot interleave with another request and restoring the captured values is exact for every scope in the main bundle; each registration restores the variable its module's `finally` restores (route-scratch zeroes exactly the columns interrupted frames wrote; request-local clears its maps only at depth 0); no duplicate registrations in the built chunks; the `;(` lines survive minification; library and browser users pay one closure per module; unregistered module state found (usecase parser, compaction `nextEdgeId`, pooled router scratch) is reset on entry; the output cache, `WeightedLru` and lazy family completion write whole entries only; SVG and ASCII byte-identical to the base. On R65: 71 AgentFlow probes against the pinned 12.2.0 gave no false warning beyond R67-2 (`---`, `--o`, `---->`, `-.-`, `==>`, `~~~`, `&`, `;`, `:::`, `@{…}`, link ids, subgraphs, style/classDef/linkStyle/click, accTitle, comments holding `--`, shapes inside link text, `direction` lines, multi-line link text); comments after accessibility closers in 19 families × 9 variants are not lost, duplicated or reordered, with correct line numbers; SVG byte-identical to the base except Kanban, which now renders; b5dadb17b's duplicated trailing-space comment in ER and Gantt is fixed; the R65-1 comment-group filter is exact; R65-3's copy-on-first-write is correct. Four findings proposed, all survived cross-examination; four logged.

### R67-1. Minor. In the installed Node package two kernel scopes register inside the call, after the capture, so a timed-out first `execute` leaves them open

- Where (3b8333c3a): `src/shared/request-local.ts:39-41` (the comment: a scope module "never" loads within a synchronous call); `src/layout/optimization-budget.ts:13-14` (`active`) and `src/elk-layered/kernel/options.ts:50-51` (`parsedTexts`), bundled into `dist/layout-optimization.cjs` and `dist/elk-solver.cjs` (`tsup.config.ts:59-62`) and loaded by a synchronous `require` on first use (`src/optional-kernels.node.js:7-9`, `src/layout/optimization-context.node.ts:6`, `src/elk-solver.node.cjs:8`; trigger `src/positioning.ts:190`).
- Claim: in the shipped Node build (what `agentic-mermaid-mcp` runs), each kernel bundle keeps its own copy of those scopes and loads inside the first request that needs it; if that request is an `execute` that times out inside a layout, neither scope is restored: the kernel's budget stays active outside any request and `parsedTexts` stays set, so later ELK layouts reuse and never drop the interrupted layout's tables (against `options.ts:44-47`). The R66-1 class is closed in source, not in the package. No output difference found. Also, the R66-1 Response lists `scoped` in `src/render-options-snapshot.ts` as registered; it has no registration line (restored only in `finally`, lines 99 and 143-145).
- Evidence: Reviewer A built the head with tsup and ran `review/a/probes/kernel-late.mjs` (node, `ulimit -v 3000000`, MCP `handleRequest`): 18 scopes before and after a plain render; an `execute` of a balanced-quality render of a 900-edge tree at `timeoutMs: 1500` times out, then 20 scopes and `layoutOptimizationActive()` is `true`; the source build gives `false`. Reviewer B: the same call without the timeout goes 18 → 19 and leaves `active` false; 5 sources × 3 option sets showed no SVG, receipt, layout or verify difference.
- Suggested change: no scope can stay open whenever it loads: restore also returns any scope registered during the call to its value when it loaded (each registration records its initial restore), or `executeInSandbox` loads the synchronous kernels before the capture; correct the comment, register `scoped`, and fix the Response's inventory.
- How to confirm: against the built package, a first `execute` that times out in a quality layout leaves `layoutOptimizationActive() === false` and `parsedTexts` clear. Fails at 3b8333c3a.

Response: fixed as suggested, without preloading the kernels. Each scope's value as its module loaded is kept: `request-local.ts` reads the scopes listed before it loads (while modules load and no request runs) and wraps the shared list's `push` so each scope listed later is read as it is listed; the restore `captureRequestScopes` returns puts every scope it captured back as the call found it and every scope listed since back as it loaded. The registration lines are unchanged, so the browser's first download stays at 6 requests (7910 B gzip). The comment now says a module can load inside a call. `scoped` in `src/render-options-snapshot.ts` is registered, and the R66-1 Response's inventory says when; the inventory rerun on this head (after kit-cutover) finds no other module `let` restored in a `finally` but the declared exclusions. New `agent-mcp` test: a scope listed after `captureRequestScopes` and then entered is put back as it loaded; it fails at 885cf9b21 (`entered`) and passes with the change. On a tsup build, the review's `kernel-late.mjs` under `ulimit -v 3000000`, 3 runs each: at 885cf9b21 the first `execute` times out in a balanced-quality layout and leaves the kernel budget active (`true`, scopes 18 to 20); with the change `false` (scopes 19 to 21, the extra one `scoped`). `parsedTexts` is restored by the same path; it is not exported, so the probe does not read it. Corpus digest `ea5180c20df5db26`.

### R67-2. Minor. The AgentFlow link-text reading ignores strings: false `agentflow_link` on a quoted edge label holding `--`, and any quoted edge label turns the rule off for the rest of the diagram

- Where (3b8333c3a): `src/agent/agentflow-unsupported.ts:122-133` (`edgeTextRejection`), `:249` (the `/"|%%/` check).
- Claim: in Mermaid's `edgeText` state `<*>["]` opens a string read as `STR`, so `--` inside quotes is text; `edgeTextRejection` reads through it and reports a link Mermaid accepts. And since the quote check runs after a successful end, the common `a -- "label" --> b` form returns no verdict for the whole diagram, so later rejections b5dadb17b reported are silent. Introduced by ae6a4cbe5 (R65-2); real input 0.
- Evidence: both reviewers against the pinned reference: accepted by Mermaid, warned by us: `a -- "x -- y" --> c`, `a -- "pre--post" --> c`, `a -- "x -- y" --x c`, a markdown string, `--->`, `e1@--`, a multi-line string; rejected at line 3 by Mermaid, warned at b5dadb17b, silent now: `a -- "x" --> c\n  d[x(y)] --> e`.
- Suggested change: read a `"` as Mermaid's string token: skip to its closing quote (no verdict if unclosed), and give up only on a string that is not the whole edge text. Reviewer B's scratch patch (about six lines with R67-3) removes all eight false warnings and adds none over 71 probes.
- How to confirm: rows `a -- "x -- y" --> c` → `[]` and `a -- "x" --> c\n  d[x(y)] --> e` → `agentflow_label@3` in the AgentFlow rejection table. Fail at ae6a4cbe5.

Response: fixed. In `edgeTextRejection` a `"` opens Mermaid's string: a plain one is skipped to its closing quote, a markdown one ("`…`") to its "`\"", and the closing link is looked for after it, so a `--` inside is text. A string that is not the whole link text, an empty one, or a markdown one holding a quote or backtick gives no verdict; an unclosed plain string runs Mermaid's string to the end of the source and is reported like an unclosed label (`agentflow_link`, only where no directive cut leaves the end of the source unread). The caller's quote check is gone (`%%` still gives no verdict), and a link of ours inside Mermaid's link text is not read again. Rows in the rejection table, each checked against the pinned reference: `a -- "x -- y" --> c` and `a -- "`x -- y`" --x c` → none, `a -- "x" --> c\n  d[x(y)] --> e` → `agentflow_label@3`, `a -- "x --> c\n  d[x(y)]` → `agentflow_link@2`; all four fail at ae6a4cbe5. False warnings: 0 over the reviewers' seven accepted forms, a 1,500-source quote fuzz, the earlier fuzz and probe sets and the 2,678 Mermaid-accepted mutated sources (7 at ae6a4cbe5 over these, all the reviewers' forms); unwarned rejections over the mutated sources 216 → 213; 0 of 16 real AgentFlow diagrams warned. Over 19,397 sources the verdict changes only where the source holds a quote.

### R67-3. Minor. The link-text reading is quadratic on whitespace

- Where (3b8333c3a): `src/agent/agentflow-unsupported.ts:123-128` (the sticky `/\s*-{2,}[x>]/y` tried at every cursor rescans each whitespace run); `scan.links.slice(index + 1)` per `---` link.
- Claim: round 65 recorded the rule as linear (hostile 45-100k-character inputs at most 77 ms); after a `---`, a run of spaces or blank lines now costs quadratic time in verify (render untouched). Introduced by ae6a4cbe5; real input 0.
- Evidence: both reviewers, `agentflow-beta\n  a --- b` + N spaces + `c --> d`: 20k / 40k / 80k spaces take 105-130 / 437-494 / 1,809-1,961 ms at the candidate against 3-46 ms at the bases; N blank lines 2,073 ms at 80k; a single-line chain `n0 --- m0 --> n1 …` takes 19 / 41 / 137 ms at 38k / 78k / 158k characters from the `slice`.
- Suggested change: try a link only where `source[cursor] === '-'` with `/-{2,}[x>]/y` (Mermaid's leading `\s*` only decides which token takes the whitespace), drop the pre-skip loop, and find the later link by index. Reviewer B: 14-17 ms at 80k with identical verdicts.
- How to confirm: the 80k-space source runs the rule in under 50 ms with the verdict table unchanged.

Response: fixed. The reading tries `/-{2,}[x>]/y` only where the character is `-` (whitespace is text either way; Mermaid's leading `\s*` only decides which token takes it), the pre-skip is gone, and the later link of ours that ends where Mermaid's link does is found by walking forward from the current index rather than slicing the rest of the list. At 80k: spaces 1,717 → 7.2 ms, blank lines 1,744 → 9.8 ms, the single-line chain 45 → 8.9 ms (`agentflowRejectedSyntaxWarnings`, fastest of three); verdicts unchanged on every source without a quote (19,397 compared). The test uses the repository's growth check (`expectNearLinearGrowth`, size 80,000 against 10,000) rather than a fixed 50 ms ceiling, which `helpers/complexity.ts` rules out as flaky under load; the spaces and blank-line rows fail at ae6a4cbe5 (5.6 and 8.0 s). The chain is not a row: its slice cost stays within the growth limit at that size, so the row would not fail on the regression.

### R67-4. Minor. R65-4 trims trailing whitespace off a statement after an `accDescr {…}` closer, so Kanban and Venn spans run past the statement

- Where (3b8333c3a): `src/shared/accessibility-directives.ts:82,89` (`content.slice(closing + 1).trim()`, then `indent + suffix`; b5dadb17b kept the end); consumers that right-align the suffix to the physical line: `src/kanban/parser.ts:122`, `src/venn/parser.ts:78`.
- Claim: when the closer line ends in whitespace, the column moves right by its length: spans, labels and Kanban's error and comment columns point past the statement. Writer and verify output unchanged. Introduced by ae6a4cbe5; real input 0.
- Evidence: both reviewers: `venn-beta\n  accDescr { m } set A   \n  set B` maps A to 2.21-2.26 on a 24-character line (2.18-2.23 without the spaces and at the base); Reviewer B: `kanban\n  accDescr { m } todo[Todo]   \n    t1[Task]` moves `todo` from 2.18 to 2.21 and its label from 2.23-2.27 to 2.26-2.30; only Kanban and Venn of 24 families change.
- Suggested change: a statement suffix keeps its position by construction: the directive returns the suffix's own column (from the closer's `}`) and Kanban and Venn use it instead of right-aligning; at least keep `indent + after.trimStart()` untrimmed at the end.
- How to confirm: span rows for both sources: start column 18, Venn end 23. Fail at ae6a4cbe5.

Response: fixed by construction. `parseAccessibilityDirective` reads the suffix from the closing line itself and returns its own column (`suffixColumn`) with `suffixLine` = indent + the suffix untrimmed at its end, as at b5dadb17b; `scanAccessibilityDirectives` records for that family line how far right its text stands (`familyShifts`). Kanban's line prefix is `suffixColumn` less the indent, and Venn's parser-row column is the recorded shift; neither right-aligns to the physical line any more. Span rows in agent-source-map.test.ts: `venn-beta\n  accDescr { m } set A   \n  set B` A at 2.18-2.23 (`set A`), the same after a multi-line block, Kanban `todo` from 2.18 with the trailing whitespace the family's own span keeps on a line of its own (2.3-2.16 there); the three trailing-whitespace rows fail at ae6a4cbe5, and the row with spaces after the closer is a guard (correct at the base too). Sweep over one real diagram of each of 33 families with the first statement after `accDescr { m } ` and then trailing spaces, or after the closer and three spaces: against a2dab7d5b only the Kanban spans change, and Venn's written title keeps the trailing spaces it keeps on a line of its own and at b5dadb17b (a2dab7d5b trimmed them). Lines touched: `src/shared/accessibility-directives.ts` the `suffixLine`/`suffixColumn` fields, the `familyShifts` field and its recording in `scanAccessibilityDirectives`, and the block return (the suffix read from the physical closing line); `src/mermaid-source.ts` none.

## Round 68 (pre-merge, decision 93(1)) — 2026-12-28: basalt/kit-cutover df033b252 (R58-3, R66-4 follow-up) merged onto basalt-backend 08308d1bc (candidate 4f049369d, integrator's local merge), with the round 67 fixes already on 08308d1bc; scope `git diff 885cf9b21 82daae2c1`, `git diff 7da466f55 df033b252` with fbdf17e67 and 8041a1cd2, and `git diff a2dab7d5b 4860e2482`

Both reviewers found sound: R67-1's restore of a late-loading scope to its load-time value (registration after each `let`, no temporal dead zone, the kernel bundles holding only `options.ts` and `optimization-budget.ts`, nested, repeated and timed-out calls); ER captions reserved inline (over 3,000 small random diagrams, 0 captions over cards, other lines, other captions or line ends and 0 off their line; deterministic; ASCII unchanged; the 26 real ER diagrams and 312 variants byte-identical); ER control characters, where default render, strict, verify, describe and ASCII agree at every text position; R67-2/R67-3's AgentFlow link text against the pinned Mermaid 12.2.0 lexer (66 probes and two fuzzes, 0 false warnings; linear to about 1 MB, at most 129 ms); R67-4 changes only the Kanban and Venn spans, now correct, across 26 families × 5 closer forms. Corpus digest ea5180c20df5db26 unchanged. Three findings proposed, all survived cross-examination and the integrator's check; three logged.

### R68-1. Minor. The inline caption room refuses some ER diagrams the base drew, and the remaining refusals are a wider class than the Response states

- Where (4f049369d): `src/basalt/families/er/place.ts:141` (`'elk.edgeLabels.inline': 'true'`); the refusals are `src/basalt/families/er/route.ts:554` (no free port on a crowded face) and `src/basalt/families/er/detours.ts:152` (through `repairErFrameRoutes`, `route.ts:603`).
- Claim: 8041a1cd2 cuts refusals sharply, but over medium diagrams it also refuses a few the base drew, which verify then reports as INTERNAL_ERROR. The R58-3 Response counts only refusals removed and names the remaining class as five parallel relationships between two cards or a self-relationship among four others; a parallel pair beside an attribute card fails too. Introduced by 8041a1cd2; real input 0.
- Evidence: Reviewer A, 1,200 random sources with 4-9 entities and 5-14 relationships (seed 11): 139 refused at the base now draw, 4 refused at both, 2 drawn at the base refused now; 3,000 small sources (seed 7): 71 → 0, none new. `erDiagram\nC }o--|{ D : "of"\nC |o..|{ B : "of"\nG |o..|{ F : ""\nA }o..o{ D : "has many"\nE }|..o| A : "a<br>b"\nB |o..o| F : "has many"\nE }|..o{ G : "a<br>b"\nB ||--|| G : ""\nE }|..o| B : "of"\nB }o--o| G : "long caption text here"\nA }o--o{ G : ""\nA {\n  string name PK "c"\n  int age\n}` draws at 08308d1bc (30,786 B) and throws `ER_ROUTE_BLOCKED: no clear frame corridor from A to G` at 4f049369d (integrator reproduced). Reviewer B: dropping either B–G relationship or A's attribute block draws at both. The second source (a self-relationship `D }|..|{ D` among others) throws at `detours.ts:152`.
- Suggested change: no fallback or retry for generated input. Make the evidence two-sided (count sources drawn before and refused after, over medium diagrams as well), and state the remaining class as it is; explain the face-crowding refusal if the caption seat drawn differs from the room reserved.
- How to confirm: the Response states the regressed count and class; an er-integration row for the source above, if it is made to draw, fails at 4f049369d.

Response: fixed, one line, and the evidence is now two-sided. The refusal at `route.ts:554` is not about the caption seat: the port loop leaves captions out. In nearly every case one foreign line, in the first lane beside the card, runs past the whole face. `placeEr` keeps that lane clear of the glyph, its corner and half a stroke (25.1 px at the defaults), but the port loop asked for one and three quarter strokes more, so such a line blocked every seat of the face. The loop now asks for the glyph and its corner, which is what the placement reserves; the final proof is unchanged. As first written that let a passing line touch a circle; R69-1 refuses those drawings again, and its Response holds the counts that stand. The last column below is 35ef13a36's, touching drawings included.

Random diagrams, against cf84de294 (before the inline room):

| Sample | Refused before | At 4f9b563a2 (of them drawn before) | Now (of them drawn before) |
| --- | --- | --- | --- |
| 12,000 medium (4-9 entities, 5-14 relationships) | 1,448 | 41 (7) | 9 (3) |
| 30,000 small (2-5 entities, 2-5 relationships) | 797 | 5 (4) | 4 (4) |

What remains: all 4 small ones and one medium one hold five parallel relationships between the same two cards; the other 8 medium ones hold a self-relationship on a card that other relationships also join. That class has no known lower size: the sample's 8 have 10 or more relationships, but the finding's second source has 8, drew at 08308d1bc and is still refused (from D to D, `detours.ts:152`), and removing any one of its relationships draws it. They end at `route.ts:556`, `:689` and `:696`, `detours.ts:152`, the caption work limit (`labels.ts:70`) or paint certification. Wider lines still refuse more: with `lineWidth: 2, bendRadius: 8`, 72 of 4,500 medium ones (116 before; 2 drawn before). 0 of the 656 real diagrams change, and no other ER source in the repository. Widening the lane instead gives the same counts but moves 10 real diagrams. Red to green: the row "draws a relationship whose card another line runs past"; the finding's source draws and verifies clean.

### R68-2. Minor. R67-4's column channel changes no output: once the suffix keeps its end, `suffixColumn` and `familyShifts` restate the old right-alignment

- Where (4f049369d): `src/shared/accessibility-directives.ts:25` (`suffixColumn`), `:40` (`familyShifts` on the shared `AccessibilityScan`), `:106`, `:133`, `:158`, `:169`; `src/kanban/parser.ts:123`; `src/venn/parser.ts:75,79`.
- Claim: the fix is the untrimmed `suffixLine`. With it, the physical line is indent + directive through `}` + space + statement + tail and the family line is indent + statement + tail, so `line.length - familyLine.length` equals `suffixColumn - indent`. The new field and the Map on a scan every family uses serve only Venn and store a value it already computes: code added where a one-line revert does the job. Introduced by 4860e2482.
- Evidence: Reviewer B: 200,000 random directive lines, 2,986 suffixes, 0 differences between each `familyShifts` entry or Kanban `suffixColumn` and the old right-alignment; on a2dab7d5b, changing only the trim to `indent + content.slice(closing + 1).trimStart()` makes all four R67-4 rows pass with the old Kanban and Venn code; 26 families × 5 closer forms give identical spans, serializer, verify, SVG and ASCII. Reviewer A confirmed by algebra on the candidate's code.
- Suggested change: keep the untrimmed `suffixLine`; delete `suffixColumn`, `familyShifts` and their recording, and restore the right-alignment in Kanban and Venn, or fold into the single owner of R68-3.
- How to confirm: the four rows in `a statement after an accDescr closer keeps its column` (`src/__tests__/agent-source-map.test.ts`) still pass after the deletion and fail with the trim restored.

Response: fixed with R68-3, which gives the closer suffix one owner. `suffixColumn`, `familyShifts` and their recording are deleted; `suffixLine` keeps its end (indent + the suffix, untrimmed at the end), and Kanban's line prefix and Venn's parser-row column are the right-alignment to the physical line again, as before 4860e2482. The four R67-4 rows pass; with the trim restored (`after.trim()`) the three trailing-whitespace rows fail (Kanban 1, Venn 2). SVG, verify, serializer, ASCII and comments are identical to 4f9b563a2 on 5,440 sources (the 656 real diagrams, each with up to eight closer variants on its first two statements: single-line, multi-line, trailing spaces, and `} %% c`). Introduced by 4860e2482.

### R68-3. Minor. Spans for a statement after an `accDescr {…}` closer still cover description text in about ten families

- Where (4f049369d): the source-map readers of Class, Gantt, Requirement, Block, Packet, Treemap, C4, Ishikawa, TreeView (and Usecase, not confirmed): `preservedMermaidFamilySource(…, 'authored')` in `src/mermaid-source.ts` hands each family the closing line verbatim, so each reader positions the suffix itself.
- Claim: R67-4 is titled "a statement after an accDescr closer keeps its column", which holds for Kanban, Venn, Flowchart, ER, Pie, Quadrant, Sankey, Radar and ZenUML. For text before `}` on a multi-line closer, the public `source.spans` of the statement after it start inside the description; TreeView does the same on a single-line closer. Content is not lost (a Class rename and remove stayed correct). Already present at a2dab7d5b and 08308d1bc; real input 0.
- Evidence: both reviewers, sources `<family>\n  accDescr {\n  long text } <stmt>`, integrator reproduced the first two: Class node A = `"long text } class A"`; TreeView `treeView-beta\n  accDescr { m } root\n    child` node and label treeview-0 = `"accDescr { m } root"`; Gantt section-0 = `"long text } section S"`; Requirement e = `"long text } element e {"`; Block A = `"long text } A"`; Packet field-0 = `"long text } 0-15: \"Src\""`; C4 p = `"long text } Person(p, \"P\")"`; Treemap = `"long text } \"Root\""`; Ishikawa effect = `"long text } Problem"`.
- Suggested change: give the closer suffix one owner: blank the directive through its `}` to spaces in the family text the readers map from (as R59-1 did for AgentFlow), so every reader sees the statement at its authored column and Kanban and Venn need no special case (R68-2). At least, record the remaining families as a stated gap.
- How to confirm: rows in the R67-4 table: `classDiagram\n  accDescr {\n  long text } class A\n  A <|-- B` (node A = `class A`), `treeView-beta\n  accDescr { m } root\n    child` (treeview-0 = `root`), and one Gantt section; all fail at 4f049369d.

Response: fixed at the owners of the column. Parse already hands every builder the family text with the directives blanked through their `}` (`maskAccessibilityDirectivesForSourceMap`), but `attachSourceMapSpans` turned builder locations into spans on the unblanked authored and canonical lines, so a suffix's indentation was the closer line's. It now matches lines on the authored text, as before (verify's line provenance is unchanged), and reads columns on the same text blanked; parse skips the blanking when the canonical text holds no directive. That fixes Class, Gantt, Requirement nodes, Block, Packet, Treemap, C4, Ishikawa, Usecase and ZenUML block statements at one site. Two readers computed the column themselves from the unblanked row: TreeView's slices the physical line (now read from the blanked text), and Requirement's token locations took the indent from the unblanked row though the blanked one was beside it (its label span after a closer was empty, also at the base; `payloadRows` is gone). Kanban and Venn need no special case (R68-2). Sweep over the first five statements of one real diagram of each of 33 families, three closer forms: 48 span differences from the plain source in 9 families at 4f9b563a2, 0 on the head (Cynefin and Wardley stay opaque with a closer there, as at the base). Over the 656 real diagrams and their closer variants, 343 spans or locations change, all in closer variants, none in the diagrams themselves or with `accTitle:`/inline `accDescr:`, and none where `} %% c` holds a comment. Rows in the R67-4 table: the Class multi-line, TreeView single-line and Gantt section rows above and a Requirement label row (`accDescr { m } requirement req_x {` label `req_x`); all four fail at 4f9b563a2, and reverting each part fails its own rows (the shared site: Class and Gantt; TreeView; Requirement). Corpus digest ea5180c20df5db26 unchanged; render, verify, serializer and ASCII identical (R68-2). Already present at a2dab7d5b, not introduced by a fix. Source lines (tests aside): 19 added, 25 removed.

## Round 69 (post-merge, fixes merged on the integrator's own check) — 2026-12-29: basalt-backend a9899c679 against 4f9b563a2; scope 35ef13a36 (R68-1), 92d9c666a (terminal width search) and cd97cfb14 (R68-2, R68-3)

Both reviewers found sound: the terminal width search (mermaid-6337 at boxBorderPadding 12 reports 855 at targetWidth 40 and 200 and a fresh request at 855 draws; a non-width error now gives the last measured width, never a wrongly widened one; the cell budget is per request); the ER change at default style moves no drawn diagram over 1,500 random and the 26 real ER diagrams; spans after closers across 33 families × 2 official diagrams × closer forms (single-line, multi-line, tab and wide or astral characters before `}`, consecutive directives) in LF and CRLF, 76 differences from the plain source at the base and 0 at the head beyond Kanban's own indentation; directive-like text inside labels, messages and sections is not blanked; `mutatePreservingSource` output identical to the base; R67-4's channel really deleted (net −6 source lines). Dropped after cross-examination: the change of official ER #18 under `lineWidth: 2, bendRadius: 8` (one crossing at the base and at the head; the head removes a 24 px near-parallel run at 2.25 px; not shown worse). Three findings proposed, two survived; two logged.

### R69-1. Important. The R68-1 clearance lets another relationship's line touch a cardinality circle, and the final proof passes it

- Where (a9899c679): `src/basalt/families/er/route.ts:487` (`protectedLength = glyphDepth + bendRadius`; the removed `half + style.lineWidth + .25`), the seat test at `:517`, the final proof at `:689` testing cardinality pieces against foreign shafts with the strict `intersects` at `:327`; the lane is `place.ts:111` (`markerClearance`, glyph + bend + half a stroke).
- Claim: at the default bend radius 0 the lane the placement keeps puts a passing line's ink exactly at a glyph's tip. The port loop used to refuse that seat; it now accepts it, and the proof does not object because touching is not overlap under strict `intersects`. Every diagram the fix newly draws in the reviewers' sample draws a foreign line tangent to a zero-many circle, which then reads as attached to the wrong line; the port loop's own glyph-to-glyph rule says exact touching "would visually merge their bars". A certificate passes a wrong drawing (an invariant break from any input). Introduced by 35ef13a36; real input 0.
- Evidence: Reviewer A, 1,500 medium random ER diagrams (seed 11): the base draws 1,493 with no circle closer than 1.25 px to a foreign line; the head draws 1,497 and the 4 newly drawn all have a Euclidean ink gap of exactly 0.000, no other diagram does. Reviewer B, measured independently on the rendered SVG: the committed er-integration row "draws a relationship whose card another line runs past" (D–E's circle at (210.09, 454.73), r 4, stroke 1.25, ink to y 450.109; F–G's line at y 449.609, stroke 1, ink to y 450.109) and R68-1's own source (A–G's circle at (553.75, 183.31) against B–F's line at x 558.875) both touch with gap 0.000; the row throws ER_ROUTE_BLOCKED at 4f9b563a2. Integrator checked the crop (`review/a/r69/crop2.png`).
- Suggested change: make the seat test at `:517` and the proof at `:689` require the cardinality stroke gap between a piece and a foreign shaft (`lineWidth + .25`, as the glyph-to-glyph intervals do), so these drawings are refused again and no real diagram moves; widening the lane instead moves 10 real diagrams.
- How to confirm: the new er-integration row asserts that no foreign relationship's ink comes within `lineWidth + .25` of any cardinality piece (Euclidean for circles), or the row expects ER_ROUTE_BLOCKED; it fails at a9899c679.

Response: fixed. The seat test and the final proof now ask one question (`crowdsGlyph` in route.ts): does another relationship's line come within `lineWidth + .25` of a cardinality? A circle is measured as a circle, because the corner of its box is empty; measured by the box, the rule refused dozens of diagrams whose lines were clear of it. A relationship's own line keeps the old rule. The lane is not widened. R68-1's shorter lead stays: at the defaults it no longer changes any count, but a rounded corner leaves the lane wide enough to keep the gap.

Random diagrams, the samples of R68-1:

| Sample | Before the inline room (cf84de294) | 4f9b563a2 | 35ef13a36 (R68-1) | Now |
| --- | --- | --- | --- | --- |
| 12,000 medium refused | 1,448 | 41 | 9 | 52 |
| 30,000 small refused | 797 | 5 | 4 | 14 |

So 43 medium and 10 small diagrams that R68-1 drew are refused again; 15 medium and 10 small of those refused now drew at cf84de294. The rule also refuses 11 medium and 9 small that 4f9b563a2 drew: the proof never held a gap, and in 18 of these 20 the drawing had a line 0 to 1.19 px from a tick or a circle. In the other 2 it was clear (1.39 and 2.80 px); a port that moves to keep the gap now crowds another one, and no retry was added. With `lineWidth: 2, bendRadius: 8`, 108 of 4,500 medium ones were refused as first written, by a corner's box; R70-1 makes that 83 (116 at 4f9b563a2, 72 at 35ef13a36).

0 of the 656 real diagrams change at the defaults or at `lineWidth: 4`. At `lineWidth: 2, bendRadius: 8` this moved one, official ER #18, for no defect: the 1.875 px first given here was to the empty corner of a bend's box, and the line itself was 7.25 px away. R70-1 puts it back. Red to green: the er-integration row "never draws a line against another relationship's cardinality" expects the refusal at the defaults and the drawing with rounded lines; it fails at a9899c679.

### R69-2. Minor. The span fix blanks the authored source with a second directive scan whose result the same function already receives

- Where (a9899c679): `src/agent/parse.ts:282` (`maskAccessibilityDirectivesForSourceMap(source, capturedFamily)` inside `tracedSourceMap`); `src/agent/source-map-spans.ts:494`, `:502` (the `readable.authored` argument and the per-line `columns` copy); `src/agent/treeview-body.ts:172`.
- Claim: the directive spans are already computed by `sourcePreservationSpans` and passed to `attachSourceMapSpans` as `preserved.accessibilityDirectives`, yet a second full `accessibilityDirectiveSpans` pass runs, splits and joins the source by character and copies every line; TreeView adds its own scan. One owner blanks the text three times. Every parse of a source holding an accessibility directive pays one extra pass; output unchanged. Introduced by cd97cfb14.
- Evidence: Reviewer B: blanking `preserved.accessibilityDirectives` equals the new mask on 1,610 official diagrams × 3 directive forms (0 differ); 2,000-line sources with `accTitle` and `accDescr {…}`: Flowchart 66-67 → 77-82 ms, TreeView 19.5 → 23-27, Sequence 18-19 → 22-23; real corpus with a directive added 4-8% slower; a prototype that blanks only the lines the existing spans touch (`review/b/fix.diff`) returns to base time with identical spans and 853 related tests passing. Reviewer A, cross-examining: exactly one changed line in parse.ts, the extra 8-9 ms equals one mask pass, sources without a directive unaffected (about 4 µs per line).
- Suggested change: pass only the blanked canonical text to `attachSourceMapSpans` and blank there from `preserved.accessibilityDirectives`, overriding only the lines a span touches; drop the `readable.authored` argument and its mask; optionally hand TreeView already-blanked text so its own mask goes.
- How to confirm: the R68-3 rows stay green; a profile of `parseRegisteredMermaid` on a directive-bearing source shows one `accessibilityDirectiveSpans` call fewer; the 2,000-line flowchart parse returns to the base time.

Response: fixed. Parse no longer blanks the authored source: `attachSourceMapSpans` takes only the blanked canonical text (`readableCanonical`) and blanks an authored line from `preserved.accessibilityDirectives`, the spans `sourcePreservationSpans` already computed, the first time a location reads that line (directives found by binary search on the line's start, so no line × directive loop and no copy of untouched lines). The `readable.authored` argument and its `maskAccessibilityDirectivesForSourceMap` call are gone. Spans and locations identical to a9899c679: 102,595 over the 656 real diagrams and their closer variants (single-line, multi-line, `} %% c`, inline `accTitle`/`accDescr`), 0 differ; the 33-family closer sweep still 0 differences; R68-3 rows green. 2,000-line Flowchart with `accTitle` and `accDescr {…}`, one process, three trees interleaved, thread CPU, median of 30, two runs: 4f9b563a2 78.2/75.4 ms, a9899c679 84.1/81.6, head 75.0/75.3; without a directive all three level (51.5-56.0). TreeView keeps its own blanking: its observation gives only the line and the parser's normalized text (box prefixes rewritten), and blanking the context text for every reader would change what Kanban and Venn parse (Venn's suffix tokens, Kanban's indentation), so handing it blanked text needs per-family code; on a 2,000-line TreeView it costs 1.5-2 ms (head 35.7/38.1, 4f9b563a2 34.3/36.1, a9899c679 40.2/41.2). Introduced by cd97cfb14.

## Round 70 (29 December 2026, about 04:35-05:20 UTC)

Post-merge review of fixes merged on the integrator's own check: `basalt-backend`
`911bf6def` against `a9899c679` (R69-1 `111998c96`, R69-2 `d57d29613`). Reviewer B
found R69-2 sound: spans identical to the base on 2,724 generated sources in 22
families, a 2,000-line Flowchart with directives parsing in 69 ms against 80 ms.

### R70-1. Minor. The ER gap rule measures a rounded corner by its bounding box, so correct rounded drawings move or are refused

- **Where:** `src/basalt/families/er/route.ts:405` (a corner's shaft is its quadratic's
  bounding box plus half a stroke), read by `crowdsGlyph` (`:368`), the `pastGlyph`
  seat intervals (`:532`) and the final proof (`:709`).
- **Claim:** with `bendRadius > 0` the box spans the corner's two ends, so its corner
  opposite the bend holds no ink (the curve's nearest point is about 1.06 × radius
  away). A tick or circle beside that empty corner counts as within `lineWidth + .25`
  of a foreign line. The box always contains the ink, so nothing is drawn wrong: correct
  drawings are moved or refused. The box predates R69-1; R69-1's gap checks made it
  matter. Default style draws no curves and is unaffected.
- **Evidence:** official ER #18 with `{ style: { roles: { edge: { lineWidth: 2,
  bendRadius: 8 } } } }`: the smallest foreign ink gap at `a9899c679` is 7.25 px (both
  reviewers, independent measures); the 1.875 px quoted in R69-1's Response is from the
  tick to the box of title2-C2's corner `Q1321.23,134.44 1321.23,142.44`. The head moves
  title2-title3 from y 148.69 to 151.69 for no defect. This source draws at the base with
  smallest ink gap 3.00 px (1.25 required) and throws `ER_ROUTE_BLOCKED` "A to C" at the
  head with `bendRadius: 8`: `erDiagram\ndirection RL\nD }|--o{ C : ""\nE }o..|{ B : "of"\nA ||..|{ C : ""\nE |o--o| C : "is"\nE ||--|| C : "has many"\nB }o--|| B : ""\nB }o--|{ C : x`.
  In 4,000 random diagrams per style, the newly refused drawings whose base was clear
  all trace to a corner box (2 at `bendRadius: 8`, 1 at `lineWidth: 2, bendRadius: 8`).
  Patched copies that bound each corner by 8 or 16 small boxes along the curve render #18
  and that source byte-identical to the base (reviewers A and B), and keep 0 drawings with
  a foreign line inside the gap.
- **Suggested change:** for crowding only (`crowdsGlyph`, the `pastGlyph` intervals and the
  proof's gap test), measure a corner by its curve, one shared rule, e.g. a few sub-curve
  boxes; leave the overlap checks as they are. Correct the #18 sentence in R69-1's Response.
- **How to confirm:** #18 at `lineWidth: 2, bendRadius: 8` byte-identical to `a9899c679`;
  the RL source draws at `bendRadius: 8` with every foreign ink gap at least
  `lineWidth + .25`; R69-1's row still refuses at the defaults; 0 real diagrams change at
  the default style.
- **Response:** fixed. The gap tests read a rounded corner along its curve (`inkOf` in
  route.ts): sixteen boxes, each a sixteenth of the curve grown by half a stroke, built
  only for a corner whose own box is within the gap or when a seat has to move. The
  overlap checks still use the corner's box. Eight boxes were too coarse for one of
  4,500 random diagrams, and building them for every corner ran another over the work
  limit. #18 at `lineWidth: 2, bendRadius: 8` and the RL source at `bendRadius: 8` are
  byte-identical to `a9899c679`, with smallest foreign ink gaps of 7.25 and 3.00 px. 0 of
  the 656 real diagrams differ from `a9899c679` at the defaults, `lineWidth: 4`,
  `bendRadius: 8`, `lineWidth: 2, bendRadius: 8` or `lineWidth: 7, bendRadius: 18`.
  Random refusals, `a9899c679` then now: 9 and 52 of 12,000 medium, 4 and 14 of 30,000
  small (both as in R69-1); at `lineWidth: 2, bendRadius: 8` 72 and 83 of 4,500 medium,
  at `bendRadius: 8` 60 and 59. Every rounded drawing refused again had a line inside the
  gap, and no drawing in the four samples has one now, measured from the SVG. Red to
  green: the er-integration row of R69-1 also draws the RL source; it throws at
  424f7d0b0.

## Round 71 (29 December 2026, about 07:35-08:00 UTC)

Post-merge review of R70-1's fix (`48dc84537`): `basalt-backend` `c3dd7863e` against
`911bf6def`. No findings. Reviewer A (safety): 0 drawings with a foreign line inside the
gap over 3,000 random ER diagrams in each of 9 styles (bendRadius 1 to 30, lineWidth up to
4, relationship-role styles), measured from the SVG; 0 newly refused; the sixteen boxes
contain each piece's ink because every emitted corner turns once per axis; the seat test and
the proof read the same rule. Reviewer B (cost and stability): nothing that drew at the base
is refused, up to 80 entities; first renders 0.95-1.00 of the base; ER work within 1.002 of
the base; 16 boxes and 256 give identical results; output deterministic; the 26 real ER
diagrams change only where intended (#18 at lineWidth 2 / bendRadius 8). Noted, not a
finding: at lineWidth 7 / bendRadius 18, three random diagrams the base refused with
`ER_ROUTE_BLOCKED` now fail the existing `offCanvas` certification instead (refused either way).

## Round 72 (29 December 2026, about 12:20-13:10 UTC)

Pre-merge review of two unmerged lanes: `basalt/lazy-cert` `1103737bd` against `7b92aab12`
(decision 98(1); reviewer A) and `basalt/drawing-wins` `fd96ee4c8` against `cf4b25a69`
(decision 99; reviewer B). Each reviewer cross-examined the other's findings; all four were
confirmed. Found sound: late certificates byte-identical to the base and to an up-front ask over
656 real diagrams × 7 option sets and layout JSON × 3, immune to caller and host mutation after
the call; drawing-wins byte-identical on the 656 real diagrams, no stateful regular expressions,
cache keys that cannot collide, caches bounded (about 0.5 MB worst case).

### R72-1. Minor. The late-certificate "byte bound" is not a bound: geometry laid out but not drawn is kept unmeasured

- **Where:** `src/shared/late-certificate.ts:16-29` (`KEPT_PER_SVG_BYTE = 8`, `keepsLateCertificate`),
  callers `src/basalt/svg/graph-document.ts:579`, `src/graphical-render.ts:210`,
  `src/agent/family-layouts.ts:162` (`basalt/lazy-cert` `1103737bd`).
- **Claim:** the bound is judged as 8 × the SVG's bytes before keeping. Geometry that costs heap
  but draws no bytes (invisible `~~~` links; every kept path's point columns and edge rows) is not
  counted, so one unread artifact keeps more than the 1 MiB that decision 98, the commit title and
  the constant's doc promise. 0 of 656 real diagrams exceed it (largest 382 KB).
- **Evidence:** `flowchart LR` with 12 nodes and 1,200 lines `N{i%12} ~~~ N{(i*5+1)%12}`: SVG 8.5 KB,
  kept 1.2-1.6 MB per unread artifact on the Basalt writer; hand-drawn (Scene path) SVG 23.6-32.2 KB,
  kept 1.2-2.6 MB (heap with the default bound minus heap with the bound at 0, two reviewers, under
  `ulimit -v 3000000`). Probe: `review/a/r72/kept2.ts`.
- **Suggested change:** judge the bound from what each path keeps, which it knows before keeping:
  the kept drawing's column lengths and row counts on the Basalt writer, the positioned element and
  point counts on the Scene path; or leave undrawn edges' points out if paint certification never
  reads them.
- **How to confirm:** the probe at n = 1,200 keeps at most 1 MiB per unread artifact (or nothing,
  drawing again on read); a test at the caller that the invisible-link source keeps nothing at a
  small bound; identity hash `f12531a5c4174fea` and digest `ea5180c20df5db26` unchanged.
- **Response:** fixed on `basalt/lazy-cert`. The bound is now judged from what each path would
  keep, before it keeps anything: its element count (the Basalt writer's node, edge, group and note
  rows; the Scene path's projected nodes, edges, groups and labels), each element counted whether
  or not it is drawn, so an invisible link counts. The SVG bytes still enter the estimate, because
  they carry the elements' text. The weights come from the kept heap of the 656 real diagrams: at
  most 16 KiB, plus 5.0 KiB per element, plus 4 bytes per SVG byte. The estimate weighs an element
  at 6 KiB. A Scene-path layout with no retained projection, or one drawn through a lowered Scene
  (no SVG bytes to weigh), keeps nothing. Results:
  - Probe: from n = 300 up, the `~~~` source keeps nothing on either path; its read draws again
    (`certificate-rerender` 1 and `request-layout` 1, checked at n = 300 and 1,200, default look and
    hand-drawn). At n = 1,200 `kept2.ts` shows no kept heap beyond its noise, which is about
    ±200 KB per artifact.
  - Real diagrams: 2 of 656 now fall back for each of SVG and layout JSON. The heap kept per unread
    artifact is 16.7 KB at the median, 138 KB at p99 and 344 KB at most.
  - A walk of everything reachable from the kept objects would have measured more directly. It
    cost about 2.4% of a plain render, so it was not kept.
  - The new test at the caller is in `output-cache.test.ts` ("what a render keeps for a late read
    is judged by what it keeps, drawn or not"). At a 256 KiB bound the Flowchart example is kept,
    and 12 nodes with 100 `~~~` links keep nothing, on the staged writer and hand-drawn. It fails
    on `1103737bd` (the invisible-link source was kept).
  - Identity hash `f12531a5c4174fea` (default bound and bound 0) and digest `ea5180c20df5db26` are
    unchanged.

### R72-2. Minor. A resolved-Scene render keeps its layout for a `certify` nothing reads

- **Where:** `src/graphical-render.ts:210` attaches `certify` when `capture` is set;
  `src/resolved-scene.ts:78` passes its own `{ certificate }` to `graphicalSvgArtifact`
  (`graphical-render.ts:444-447`), so `rendered.certify` is never called but stays captured.
- **Claim:** every unread `renderResolvedSceneWithReceipt` artifact holds the positioned layout
  until its receipt is read, for nothing; the line also adds an `Object.freeze` (plan §4.5,
  decision 8).
- **Evidence:** 100 unread artifacts of a 40-node flowchart (42 KB SVG): base 872 KB each, head
  1,133 KB, head with `capture` excluded 872 KB; after reading, all 909 KB (both reviewers).
- **Suggested change:** skip `certify` when `capture` is set (`|| capture` in the condition), and
  drop the freeze if `rendered` needs none.
- **How to confirm:** the `review/a/r72/rs.ts` probe shows head at the base's per-artifact heap;
  the resolved-scene tests pass.
- **Response:** fixed on `basalt/lazy-cert`: `certify` is not attached when `capture` is set,
  and the added `Object.freeze` is gone (the result is a plain spread, as `withDrawnLayout`'s input
  is). `review/a/r72/rs.ts` gives 872.1 KB per unread artifact on the base and on head, and 909.0
  vs 909.2 KB after reading. The resolved-Scene tests pass.

### R72-3. Minor. Win 1's re-ordering branch in `restFields` is dead code

- **Where:** `src/scene/marks.ts:225-247` (`ARRAY_INDEX`, `reordered`, the copy-and-spread branch;
  `basalt/drawing-wins` commit `07fb7aa93`).
- **Claim:** the branch keeps a write order nothing can observe: a rest copy lists keys in
  `Reflect.ownKeys` order, and the only consumer, `collectMarkFields`, builds an ordinary object
  that places integer keys and symbols itself. It costs a regular-expression test per key.
- **Evidence:** 20,000 ordinary objects and 1,200 Proxies with shuffled `ownKeys`, side-effect and
  throwing getters, keys `'4294967294'`, `'9007199254740993'`, `'01'`, `'-0'`, symbols and
  `__proto__`: head and a copy without the branch give identical marks, descriptors, getter call
  order and error points; the commit's own property test passes without it (both reviewers).
- **Suggested change:** delete `ARRAY_INDEX`, `reordered` and the copy branch; always write the
  values read.
- **How to confirm:** `src/__tests__/scene-text-fidelity.test.ts` passes; digest `ea5180c20df5db26`.
- **Response:** Accepted. The finding holds: `visitTextMarkFields` has one consumer,
  `collectMarkFields`, and an ordinary object places index and symbol keys itself, so the
  write order among them is unobservable. `ARRAY_INDEX`, `reordered` and the copy branch are
  deleted; `restFields` always writes the values it read, and its comment is shortened. Digest
  `ea5180c20df5db26`; receipts, strict certificates, verify output and both looks unchanged on
  the 656 real diagrams; scene-text-fidelity (including the commit's property test) passes.

### R72-4. Minor. The palette cache freezes a private copy that is never handed out

- **Where:** `src/shared/categorical-palette.ts:104` (`palettes.set(key, Object.freeze(colors.slice()), …)`,
  commit `a608a030e`).
- **Claim:** the only reader returns `known.slice()`, so the frozen array is never exposed; plan
  §4.5 and decision 8 rule out defensive freezes (one more `Object.freeze` in `src`).
- **Evidence:** read and confirmed by both reviewers; `WeightedLru` cannot iterate or export entries.
- **Suggested change:** store `colors.slice()` unfrozen, typed `WeightedLru<string, string[]>`;
  keep copy-on-insert and copy-on-hit.
- **How to confirm:** the palette test "answers a palette asked again … in the caller's own array"
  passes; the freeze count returns to the base's.
- **Response:** Accepted. The cache stores `colors.slice()` unfrozen, typed
  `WeightedLru<string, string[]>`, and keeps copy-on-insert and copy-on-hit. The palette tests
  pass, and `Object.freeze` in `src` is back to the base's 674. Output unchanged (digest
  `ea5180c20df5db26`, receipts identical).

### R72-5. Important. A caller that edits the returned layout changes or breaks its late certificate

Found after the merge by CI machine 2 while preparing its pass on `4b944c864`; reproduced by the
integrator. Round 72's reviewer reported edits to the returned layout as harmless; that check did
not change the nodes array itself.

- **Where:** `layoutMermaidWithReceipt` returns a layout whose `nodes` array and node objects are
  shared with `retainedFamilyProjection(result)`, which the late read certifies from
  (`src/scene/paint-certification.ts:130` reads `projection.nodes`). Introduced by decision 98(1)
  (`32ad97190`); the base laid the request out again on read.
- **Claim:** a certificate can pass having checked less than was drawn, or a receipt read can
  throw: an invariant break (a certificate passing a wrong drawing; a crash).
- **Evidence:** `flowchart LR / subgraph g / A[Hello]-->|yes|B / end / B-->C`, then
  `v.layout.nodes.splice(0)` before reading `v.receipt.layoutCertification`: status `passed`, 0
  labels checked (base: 3, equal to `certify: true`). `nodes.push(null)` makes the read throw
  `TypeError: null is not an object (evaluating 'node.label')`; a deep edit of a node's fields
  turned a state diagram's certificate to `unverified` with `UNMEASURED_PAINT` naming the edited
  value. Seen on flowchart, state, ER, sequence, pie and class.
- **Suggested change:** the late read certifies only from rows the caller cannot reach, kept once
  at the keep site (plan §4.5), counted in the R72-1 bound; check every keeping path for other
  sharing with caller-visible values.
- **How to confirm:** a table-driven test at the receipt boundary (splice, pop, push(null), deep
  edits of nodes, edges, groups and points before the read) gives the up-front certificate, for
  SVG and layout receipts, and fails on `4b944c864`; identity hash and digest unchanged.
- **Response:** fixed on `basalt/late-cert-own`. The late read on the Scene path read two values the
  caller holds: the projection's label rows (ids, label text, visibility, bounds and frames) and,
  for ER, the projection's node count, which chooses between the direct drawing and a lowered Scene.
  - Label rows: `retainedLayoutCertificate` now takes its own rows when it keeps the layout
    (`paintLabelRows`: id, bounds and frame per shown label, each box a new record, made once, not
    frozen), and the read certifies from those rows. `certifyDirectPaint` takes rows, not a
    projection.
  - ER: the capacity check counts `positioned.entities`, which projects one node each.
  - Bound: each row is one of the projection's nodes or labels that the R72-1 bound already counts
    at 6 KiB. Kept heap per unread artifact (656 real diagrams, against `4b944c864`): SVG 17.9 vs
    16.9 KB median, 328.8 vs 389.8 KB max; layout JSON 17.1 vs 16.1 KB median, 285.7 vs 326.7 KB
    max. The probe's noise is about 1 KB.
  - Other kept values checked:
    - The positioned layout the read draws from shares nothing with the returned layout JSON, except
      Wardley's `groups[].members` arrays, which no drawing reads. An object walk over the 656 real
      diagrams found only that one.
    - Receipts copy `uncertifiedLayout`, and the output cache copies on insert and hand-out.
    - A resolved request shares no object with the caller's options.
    - The Basalt writer's `keptDrawing` and the SVG path's kept layout are not reachable from an
      SVG caller.
    - A probe edited every writable field and array of the returned layout, of the SVG options and
      of the SVG receipt before the read, on all 656 real diagrams, with Scene assertions off and on.
      Every certificate equalled the up-front ask. Editing one call's answers changed no later
      call's answer or certificate.
  - Test: `agent-family-layouts.test.ts`, "certifies from what it kept, whatever the caller edits
    first". It runs with Scene assertions off, as the package does; under them the read lays the
    source out again. It covers 18 edits on Flowchart (the reported source), State, ER and
    Requirement: nodes, edges, groups, labels, path points and options are spliced, popped,
    pushed null, grown and edited in their fields. Each read is compared with an up-front
    `certify: true` ask, for the layout receipt and the SVG receipt. On `4b944c864` all 4 cases
    fail, with 6 to 10 layout edits differing each, including the `push(null)` throw; reverting
    only the ER count fails the ER case. SVG receipts never differed.
  - Identity hash `f12531a5c4174fea` and digest `ea5180c20df5db26` are unchanged.
  - Render with both receipts, fix ÷ `4b944c864`: 0.992 geomean [0.986, 0.999] with the fix second,
    1.005 [0.998, 1.013] with it first.

## Round 73 (29 December 2026, about 16:40-17:10 UTC)

Scheduled round on the two fixes merged on the integrator's own check (`2fbdb6d92`, R72-1/R72-2;
`bf0b91f29`, R72-5) at `ec948ef1a` against `def210ae0` (reviewer A), and on a local, unpushed
combined candidate `f279d1d13` (`basalt/drawing-wins` `41ef0d164` merged into `ec948ef1a`) against
`ec948ef1a` (reviewer B). Both reviewers found the same defect independently with different
probes, and the integrator reproduced it, so that agreement stands in for cross-examination. Found
sound: 536 caller-edit cases (everything reachable from the layout result, receipt and options,
deep-edited before the read) give the up-front certificate; the R72-5 test fails on `4b944c864`
and passes; the combined candidate's SVG, receipts, late certificates and layout JSON equal
`ec948ef1a` over 656 real diagrams × 3 option sets; late certificates after six renders under
other colours (contrast and palette caches churned, font memo evicted) equal an up-front ask on
276 cases.

### R73-1. Minor. The late-certificate bound still undercounts label text

- **Where:** `src/shared/late-certificate.ts:28-30` (`keepsLateCertificate`); callers
  `src/basalt/svg/graph-document.ts:622-624` (`lateRepaint`) and `src/scene/positioned.ts:179`
  (`retainedLayoutCertificate`).
- **Claim:** the estimate charges text only through 4 bytes per SVG byte (about 8-18 bytes per
  label character), but each kept label keeps its prepared text block, about one object per
  grapheme (45-80 bytes per character). Long labels pass the check and keep 2-6 × the 1 MiB that
  decision 98 and the R72-1 Response promise, on both paths, drawn or invisible. 0 of 656 real
  diagrams exceed it (largest kept 344 KB).
- **Evidence:** 20 nodes with 300-word labels (`review/a/r73/para20.mmd`, SVG 84 KB): kept
  1.8-2.1 MB per unread artifact (three runs, two by the integrator's check), 2.8 MB hand-drawn,
  1.8 MB layout JSON, no redraw on read; one node with a 30,000-word label: 6.2 MB; `flowchart LR`
  with 20 invisible links of 4,000 characters: 4.3 MB. Heap with the default bound minus heap at
  bound 0, under `ulimit -v`. Certificates stay correct in every case.
- **Suggested change:** charge the kept text at the two keep sites that already count elements
  (characters of kept `labelBlock.text` on the Basalt writer; projection node labels and
  `labels[].text` on the Scene path), weighed like the element weight, replacing or adding to the
  SVG-byte term; refit on the real diagrams plus a long-label case.
- **How to confirm:** the R72-1 test in `output-cache.test.ts` gains a long-label row at a 256 KiB
  bound that keeps nothing and draws again on read, failing at `ec948ef1a`; the two probes keep at
  most 1 MiB; identity hash `f12531a5c4174fea` and digest `ea5180c20df5db26` unchanged.
- **Response:** fixed on `basalt/late-cert-text`. The estimate now counts characters as well as
  elements and SVG bytes. Both keep sites count the characters of the text they would keep: on
  the Basalt writer, the `labelBlock.text` of node, edge and group rows, node icon fallbacks, note
  `textBlock.text` and the title; on the Scene path, the projection's node, edge and group labels
  and its `labels[].text`. `keepsLateCertificate(elements, characters, svgBytes)` charges 80 bytes
  a character on top of the existing terms: 16 KiB, plus 6 KiB an element, plus 4 bytes an SVG
  byte.
  - Fit: what a render actually keeps, on the 656 real diagrams (both receipts) and on the
    long-label sources, is at most 16 KiB, plus 5.0 KiB an element, plus 70 bytes a character
    (hand-drawn `para20`; 52 in the default look), plus 4 bytes an SVG byte. The new estimate is
    at least that in every case, for example 3,294 KB estimated against 2,936 KB kept for
    hand-drawn `para20`. On the real diagrams no keep decision changes: the same 2 diagrams fall
    back for each receipt as before (`official/sankey:sankey.md#0`, `fixture/mermaid-6337.mmd`).
    The largest estimate that is still kept is 0.89 MiB.
  - Probes, at the default bound: `para20` (SVG, hand-drawn SVG, layout JSON), `longlabel` (SVG,
    layout JSON) and `keptlab.ts` (20 invisible links of 4,000 characters, default look and
    hand-drawn) now keep nothing. Each first read draws again (`certificate-rerender` 1 and
    `request-layout` 1). Their heap is within the probe's noise of zero. `para5` (8,208
    characters) is still kept: 388 KB, estimated 797 KB.
  - Test: the R72-1 test in `output-cache.test.ts` gains a long-label source: 3 nodes with labels
    of 250 words each, at a 256 KiB bound. It keeps nothing and draws again on read, on the
    staged writer and when hand-drawn. Both fail at `ec948ef1a` (`long: 0`).
  - Identity hash `f12531a5c4174fea` and digest `ea5180c20df5db26` are unchanged.

### R73-2. Minor. R73-1's text charge misses notes and titles outside the projection

Found by CI machine 2 in its follow-up on `f88f4c200`; a gap in the R73-1 fix (`81e0d85f3`).

- **Where:** the Scene path's character count (`projectedCharacters` in `src/scene/positioned.ts`)
  counts node, edge, group and view labels only. Class notes and pie titles (SVG and layout reads),
  and state notes and flowchart titles (layout reads; the SVG path charges them) are kept but not
  in the projection.
- **Claim:** the R73-1 Response says the kept text is charged; these texts are not, so one unread
  render still keeps several MiB past the 1 MiB bound. Certificates stay correct. No known real
  diagram has text near this size.
- **Evidence:** 60,000-character text, heap held per unread render (already-certified render in
  brackets): class note SVG 4,538 KiB [984], layout 4,425 [735]; pie title SVG 4,188 [517], layout
  4,102 [313]; state note layout 4,490 [780]; flowchart title layout 4,241 [638]; a charged
  60,000-character node label 1,015 [920]. Of 80 single-label sources of 13,000+ characters, kept:
  SVG 75 → 8, layout 75 → 16 after R73-1, and the remainder are exactly these kinds. Repro:
  `layoutMermaidWithReceipt('classDiagram\nA <|-- B\nnote for A "<60,000 characters>"')`, receipt
  unread; its first read draws nothing again.
- **Suggested change:** charge text where all of it passes once, so no kind can be missed (for
  example the request's prepared text, or an upper bound from the source length), instead of a
  per-site list of label kinds; report the real diagrams that then fall back.
- **How to confirm:** the R72-1 test gains class-note, pie-title, state-note and flowchart-title
  rows that keep nothing at a small bound and draw again on read, failing at `f88f4c200`.
- **Response:** fixed on `basalt/late-cert-all-text`. The bound no longer charges text per
  label kind. Every text a render keeps (labels, notes, titles, members, annotations, tags,
  tooltips, descriptions) comes from the source as supplied (`source.originalText`, which holds
  the front matter) or from its configuration (`source.config`, which a caller's `mermaidConfig`
  joins: a `mermaidConfig.title` is drawn). `keepsLateCertificate(request, elements, svgBytes)`
  therefore charges the characters of both, and the two per-site label walks
  (`projectedCharacters` and the writer's block walk) are gone.
  - Weight: one long text in each of 50 text slots across the families, plus a
    `mermaidConfig` title, at the longest length that is still kept. Some texts are kept twice: a
    pie slice's name (slice and legend) and a quadrant point's label. These keep up to 114 bytes
    per source character; a text drawn once keeps about 70. A source or configuration character
    is weighed at 144 bytes.
  - Probe, all 50 slots plus the configuration title, on SVG and layout JSON reads:
    - At 60,000 characters every slot draws again.
    - At the longest length still kept (3,000-7,000 characters), the most any slot keeps is
      731 KiB in the default look (pie slice) and 815 KiB hand-drawn.
  - Real diagrams: 5 of 656 now fall back, for each of SVG and layout JSON (before: 2).
    - Unchanged: `official/sankey:sankey.md#0`, `fixture/mermaid-6337.mmd`.
    - New: `fixture/frankenmermaid-14.mmd`, `fixture/mermaid-7822.mmd`,
      `fixture/xmiksay-mermaid-396-c4.mmd`. Their source is long.
  - Test: the R72-1 test in `output-cache.test.ts` gains six rows at a 256 KiB bound: a class
    note, a pie title, a state note, a flowchart front-matter title, a sequence title and a C4
    description, each about 2,400 characters. Each must keep nothing and draw again on its first
    read, for SVG and layout JSON. They run with Scene assertions off, as the package runs. All 12
    reads fail at `f88f4c200`, where they were kept.
  - Hand-drawn layout JSON reads always draw again. This is intended (R72-1).
    - Cause: for a layout request, `positionedDirectProducer` draws directly only with the default
      backend (`request.appearance.inferredBackend === 'default'`). A hand-drawn layout is
      validated by lowering a Scene (fallback `direct-drawing`, reason `unsupported-mode`), which
      has no SVG bytes to weigh. `validatePositionedDrawing` returns no byte count, so nothing is
      kept and the read lays the request out again, as before decision 98.
    - Hand-drawn SVG renders are drawn and are kept.
  - Identity hash `f12531a5c4174fea` and digest `ea5180c20df5db26` are unchanged.

## Round 74 (29 December 2026, about 19:40-20:30 UTC)

Scheduled round on the late-certificate keep rule merged on the integrator's own check (R73-1
`81e0d85f3`, R73-2 `67ce38545`) at `e9e54146a` against `ec948ef1a`. Reviewer A: no findings (466
rows byte-identical to the base with every late certificate equal to an up-front ask; no kept text
from outside the source and configuration escapes the bound; admitted configuration cannot make
`JSON.stringify` throw or loop). Reviewer B: one finding, narrowed in cross-examination by A and
confirmed by the integrator.

### R74-1. Minor. The keep rule charges drawn text twice, so three real diagrams draw again for nothing

- **Where:** `src/shared/late-certificate.ts:36-38` (`keepsLateCertificate`), called from
  `src/basalt/svg/graph-document.ts:626` and `src/scene/positioned.ts:179`.
- **Claim:** the estimate adds 144 B per source and configuration character, 4 B per SVG byte and
  6 KiB per element, each fitted to its own worst case with the others fixed. Drawn text is charged
  both as source characters and as SVG bytes (front-matter configuration is also counted twice, a
  small part). Three real diagrams that keep far under 1 MiB are now judged over it and draw again
  on every receipt read.
- **Evidence:** `fixture/frankenmermaid-14.mmd`, `fixture/mermaid-7822.mmd`,
  `fixture/xmiksay-mermaid-396-c4.mmd`: kept at `ec948ef1a`, drawn again at `e9e54146a` on SVG and
  layout reads; estimates 1,158 / 1,240 / 1,317 KiB against 662 / 795 / 697 at the base; actual
  kept heap when forced 229-334, 105-118 and 372-404 KB. SVG render + both receipts on them 1.83 /
  1.65 / 1.81 × the kept cost (about +770 ms a pass, about 8% of the summed time over the 656
  diagrams; head ÷ base geomean 0.942, summed 1.055). **Narrowed:** dropping the SVG-byte term is
  not safe: class members are not counted as elements, and a class of 1,100 members (SVG 374 KiB)
  keeps 1,614 KB while its estimate without the SVG term is 954 KiB.
- **Suggested change:** keep a charge for drawn rows that are not elements (members, attributes),
  either the SVG term at a lower weight or rows counted directly, refit the weights jointly over the
  real diagrams and the R73 probes, and count front-matter configuration once.
- **How to confirm:** only `official/sankey:sankey.md#0` and `fixture/mermaid-6337.mmd` draw again
  among the real diagrams; the 1,100-member class still draws again; the R73-2 slots at 60,000
  characters draw again and the longest kept slot keeps at most 1 MiB; the R72-1 test rows pass;
  digest `ea5180c20df5db26` unchanged.
- **Response:** fixed on `basalt/late-cert-refit`.
  - **Rule.** `keepsLateCertificate` keeps three terms:
    - elements;
    - characters: the source body (`source.text`) plus `JSON.stringify(source.config)`. The config
      holds the front matter and any caller `mermaidConfig`, so front-matter configuration is
      counted once; `originalText` counted it twice;
    - SVG bytes. These still charge drawn rows that are not elements, such as class members and
      entity attributes.
  - **Fit.** The weights were refitted jointly on 1,828 cases: the smallest weights with estimate ≥
    kept on every case. Kept heap per unread artifact is heap at an unbounded bound minus heap at
    bound 0. Every case whose kept heap came near the estimate was measured three more times with
    more artifacts and the median taken, because the first pass's noise on small diagrams reached
    ±400 KB. The cases:
    - the 656 real diagrams, SVG and layout JSON;
    - the R73-2 text slots at 2,000 and 8,000 characters, SVG, layout JSON and hand-drawn SVG;
    - reviewer A's R74 probes (class members, ER attributes, gantt, packet, shared edge labels,
      pie, xychart and others, including the interactive pie and xychart);
    - the R73 long-label probes;
    - 12 nodes with 100 to 1,200 `~~~` links, and 100- to 1,200-node chains, each in all three
      modes.

    | | per element | per character | per SVG byte | real diagrams that fall back |
    |---|---|---|---|---|
    | R73-2 (`e9e54146a`) | 6 KiB | 144 B | 4 B | 5 |
    | smallest feasible | 1.25 KiB | 146 B | 3 B | 0 |
    | chosen (10-20% above) | 1.5 KiB | 160 B | 3.5 B | 0 |

    All rows also charge 16 KiB. Under the chosen weights the cases that come closest are the
    hand-drawn pie with a 5,000-character slice (kept/estimate 0.90) and the 450-member hand-drawn
    class (0.87). No case is judged within the bound while keeping more than 1 MiB. The most any
    kept case keeps is 786 KiB.
  - **Real diagrams.** No real diagram now draws again, on SVG or layout JSON (counted by first
    reads that draw again).
    - `fixture/frankenmermaid-14.mmd`, `fixture/mermaid-7822.mmd` and
      `fixture/xmiksay-mermaid-396-c4.mmd` are estimated at 771, 785 and 1,020 KiB, keeping
      133-347 KB.
    - `official/sankey:sankey.md#0` and `fixture/mermaid-6337.mmd` are now kept too (estimates
      827 and 912 KiB, kept 143-313 KB). Your criterion named them as the two that draw again.
      They fell back before only because 6 KiB per element overweighed them.
  - **Probes.**
    - The 1,100-member class draws again on both reads (estimate 2,361 KiB, 3,148 KiB
      hand-drawn).
    - The 450-member class is kept: estimate 967 KiB, 613 KB kept.
    - At 60,000 characters every R73-2 slot draws again.
    - At the longest length still kept, the most a slot keeps is 711 KiB in the default look
      (quadrant point) and 800 KiB hand-drawn (pie slice).
  - **Test.** The R72-1 test in `output-cache.test.ts` gains two rows at the shipped bound, run as
    packaged: the 1,100-member class draws again, and `fixture/mermaid-7822.mmd` is kept, on SVG
    and layout JSON. The first is a regression guard that also passes at `e9e54146a`. The second
    fails there (`svg: 1, layout: 1`).
  - Identity hash `f12531a5c4174fea` and digest `ea5180c20df5db26` are unchanged.

## Round 75 (29 December 2026, about 22:35-22:50 UTC)

Scheduled round on the jointly refitted late-certificate keep rule (R74-1, `b91a0a22e`, merged as
`b6573271f`) at `ff0f38ae5` against `e9e54146a`, read under decision 101. No findings from either
reviewer. Both found every late certificate on the 656 real diagrams equal to an up-front ask, SVG,
layout JSON and receipts byte-identical to the base with the output cache off and on, in several
orders of renders and reads, after caller writes to the returned result, and for PNG; front matter,
directives and caller configuration are still charged through `source.config`; no real or realistic
diagram (flowcharts with nested subgraphs and labelled edges, nested states, C4, Class, Sequence,
ER, Mindmap, gitGraph, Architecture, CJK labels) keeps more than 1 MiB, the most being 426 KB
(`xmiksay-mermaid-396-c4`). Noted, not a finding: "0 of 656 draw again" holds for the default look;
with style hand-drawn four real diagrams still draw again on an SVG read (kept 294-652 KiB against
estimates of 1,060-1,500 KiB, an over-count, the same or worse at the base), and a hand-drawn
layout read always draws again, as designed.

## Round 76 (29 December 2026, about 23:00-23:15 UTC, pre-merge)

Pre-merge round on `basalt/class-marker-verdict` `34a615261` (TRANS-11: an unfinished Class
marker-ink check leaves the certificate unverified) against `basalt-backend` `8ad739ffb`. The change
is correct for the reported case (`official/class:classDiagram.md#14` at line width 2.6, bend radius
8 is unverified on every surface; drawings unchanged on 304 real renders), but it does not yet close
TRANS-11's failure class. Three findings, each cross-examined by the other reviewer.

### R76-1. Important. A sketch-backend Class diagram with a note skips the marker check and certifies a covered marker stroke as passed

- **Where:** `src/basalt/families/class/index.ts:47` and `:75`, with `place.ts:436-440`.
- **Claim:** the marker-ink check runs only when `classMarkersAdmitted(model)` holds, which is false
  for the rough and hybrid backends when the diagram has any note and for paint backends that are
  not built in. `markerInk` then stays undefined, nothing is recorded, and the certificate says
  passed, while the same drawing in the default backend, or without the note, is refused.
- **Evidence:** `classDiagram / direction LR / Animal <|--|> Zebra / note "hi"` with
  `['hand-drawn', { roles: { edge: { lineWidth: 3 } } }]` and `certify: true`: passed with no
  issues at head and base (reproduced by both reviewers and the integrator); markers 36 px each on a
  60 px route overlap by 12 px, and the PNG at scale 2 shows the start marker's base stroke erased for
  y 58-70 at x = 196. A grid over line widths 2.5-5 and bend radii 0 and 8 gives 20 false passes
  (10 hand-drawn, 10 freehand), all LR with a note. No real diagram shows it (the 78 real Class
  certificates under hand-drawn and freehand are unchanged by the fix below). Present at the base.
- **Suggested change:** when markers are not admitted but a relationship has one, record
  'unverified' (the check's note excuse assumes a note painted over the cover, which is the very
  reason markers were not admitted, and a backend that is not built in may not draw the standard
  markers), and widen the `UNFINISHED_MARKER_INK` message to name markers that are not admitted.
- **How to confirm:** a row in the receipts table of `src/__tests__/basalt-class-paint.test.ts` with
  the source above reads 'unverified' with `POTENTIAL_OCCLUSION` on every surface (passed at
  `34a615261`); the grid's 20 false passes become 0; real Class certificates and SVG unchanged.
- **Response:** Fixed on `basalt/class-marker-verdict`. When markers are not admitted but a relationship has
  one, the verdict is never passed. On a built-in sketch backend (rough or hybrid, which leaves its
  markers unadmitted only because of notes), the check runs with no note restoring covered ink, and a
  cover is recorded as unverified rather than refused. On any other backend the verdict is unverified.
  The message now names "a paint backend whose markers it does not read". The review's grid of 20 false
  passes now has 0. The 78 real Class certificates under hand-drawn and freehand are unchanged
  (passing on everything as unverified turned `classDiagram.md#0` unverified in both looks, so the
  check runs instead). The table row reads unverified with `POTENTIAL_OCCLUSION` on all 8 surfaces,
  and fails at `34a615261` and at the base.

### R76-2. Important. The rounded-bend give-up is unnecessary and leaves a third of real Class diagrams unverified under the rounded presets

- **Where:** `src/basalt/families/class/marker-ink.ts:138-139` and `156-161`, and "a rounded bend"
  in `UNFINISHED_MARKER_INK` at `:125-128`.
- **Claim:** the check stops on rounded routes because "its written ends are curves". They are not:
  `roundedConnectorCommands` (`src/scene/rounded-connector-path.ts:106-130`) caps each corner at half
  of each leg and writes a line before every curve, so every rounded route starts and ends on a
  straight segment along its first and last legs, and its markers sit exactly in the square pose. The
  change turns the stop into a counter that gives up once two markers exist anywhere.
- **Evidence:** under `accessible-high-contrast`, `status-dashboard` and `publication-figure`, 13 of
  38 real Class diagrams are unverified at head against 3, 2 and 0 at the base (cross-examination's
  count; the first report said 14 of 39). 688 rounded marked paths over 38 real and 4 synthetic
  diagrams, line widths 1-4, bend radii 2-40, crisp and hand-drawn: none starts or ends on a curve.
  With the give-up removed (rounded routes posed as square ones, a cover on a rounded route recorded
  as 'unverified' so drawings stay as at the base): 33 certificates pass again, 0 SVG differences in
  304 renders, #14 at line width 2.6 is still caught, the new test passes 7 of 7. Introduced by this
  change (at the base the verdict was computed and never read).
- **Suggested change:** delete the rounded branch and its counter, pose rounded routes as square ones,
  record a cover found on a rounded route as 'unverified' with a definite message, and drop "a
  rounded bend" from the message.
- **How to confirm:** a row with `Animal <|-- Duck`, `Animal <|-- Fish`, `Duck --> Fish` at
  `{ lineWidth: 2.6, bendRadius: 10 }` reads 'passed' (unverified at `34a615261`); the rounded
  presets leave no more real Class diagrams unverified than the base does; SVG digest unchanged.
- **Response:** Fixed on `basalt/class-marker-verdict`. The rounded branch and its counter are deleted, and
  rounded routes are posed as square ones. A cover found on a rounded route is recorded as unverified,
  with the cover named in the issue, rather than refused, so drawings and errors stay as at the base
  (digest `ea5180c20df5db26`). "A rounded bend" is gone from the message. On the 39 real Class
  diagrams, unverified certificates (base, then head): `accessible-high-contrast` 4 then 5,
  `status-dashboard` 3 then 3, `publication-figure` 0 then 0. The one more is
  `official/class:classDiagram.md#14`: its later marker covers 13 of 48 stroke samples of the earlier
  marker, a false pass at the base. Over the 4,602 grid renders, the only status changes from the base
  are the 5 false passes on #14 at line width 2.6; every one of the 40 renders with a covered stroke
  now reads unverified. The row in the review gives `passed` on no path: the paint proof itself leaves it
  unverified ("Distinct endpoint-marker envelopes overlap") at the base and at head. Its table row
  therefore expects unverified without the marker-ink issue. A second rounded row with three markers
  (`Animal <|-- Duck`, `Duck <|-- Fish`, `Animal --> Fish`) reads passed. Both fail at `34a615261`.

### R76-3. Minor. A fourth hand-written copy of "make a certificate unverified and add an issue"

- **Where:** `src/scene/geometry-certification.ts:15-23` (new), beside `withUnmeasuredText`
  (`src/scene/positioned.ts:146-153`), `certifyWrittenGraphPaint` (`src/basalt/svg/paint-read.ts:12-15`)
  and `paintCertificationAtDeviceScale` (`src/scene/paint-certification.ts:62-68`).
- **Claim:** the copies differ on the issue cap, `limitations` and freezing. **Narrowed:** no
  certificate status can differ, because a passed certificate carries no issues, so each copy turns
  passed into unverified with one issue; the differences show only in an already unverified list at
  the cap of 64, an already failed one, or the writer's `limitations` line.
- **Suggested change:** the new site uses one shared helper rather than adding a fourth copy.
- **Response:** Fixed on `basalt/class-marker-verdict`. The new site uses one helper,
  `leaveUnverified` (`src/scene/paint-certification.ts`): passed becomes unverified and the issues
  are added unless the proof failed or is at the cap. `withUnmeasuredText` and
  `certifyWrittenGraphPaint` use it too, as their behaviour is the same; the certificates of the 656
  real diagrams (default and hand-drawn) are byte-identical to `34a615261`.
  `paintCertificationAtDeviceScale` keeps its own copy, because it also adds its issue to a failed or
  full list.

## Round 77 (30 December 2026, about 00:25-00:40 UTC, pre-merge)

Pre-merge round on `basalt/class-marker-followups` `62934ed60` (decision 103(3)) against `e07a94088`.
Reviewer A: no findings (3,280 real renders under five looks with SVG identical to the base and only
the two named status changes, both real overlaps; Class line-width grids, 800 generated marker pairs,
self-loops and two-way edges in nine families, report against strict, caches, and verify agreeing with
both receipts). Reviewer B: one finding, narrowed in cross-examination; cross-examination found a
second, older gap. Merged as `cd4a11683` on the integrator's own check.

### R77-1. Minor (narrowed from important). The Class marker-ink check changes no certificate status now that the shared proof compares a connector's own markers

- **Where:** `src/basalt/families/class/marker-ink.ts`, `index.ts:48-51` and `:78-81`, `place.ts`
  (`markerInk`), `src/class/types.ts` (`uncertifiedLayout`).
- **Claim:** after the fix to `certifyPaintReads`, the shared proof lowers every certificate the Class
  check could lower (570 sources, the check against a mock returning 'passed', Scene assertions on and
  off: 0 status differences), while the Class check costs about 2.2% of a Class render.
- **Narrowed:** the check is not redundant. A certificate is computed only when asked; the check is
  what gives a default render (CLI `am render`, MCP) its `uncertifiedLayout` `markerCovers` warning
  for a Class marker cover, and what makes `verifyMermaid` fail on the rough and hybrid backends
  (R77-2). With it mocked out, `official/class:classDiagram.md#0` under hand-drawn at line width 5
  verifies `ok: true` while its own certificate is failed. It does not feed layout
  (`classMarkerMinimums` sizes the layout independently).
- **Response:** kept. Removing it needs R77-2 resolved and an owner decision on whether a marker cover
  warns on the default path for every family (decision 63 covers final family checks, not paint).

### R77-2. Important. Verify passes a drawing whose paint certificate failed on the sketch backends

- **Where:** `src/graphical-render.ts:147-149` (`reportedPaintFailure`).
- **Claim:** verify reports a failed, drawable paint proof only when the paint backend is the default
  one; on the rough and hybrid backends a failed certificate leaves `verify.ok` true unless a family
  check of its own (the Class marker-ink check) reports it.
- **Evidence:** run by reviewer A in cross-examination, mocking the Class check: `classDiagram.md#0`
  with `['hand-drawn', { roles: { edge: { lineWidth: 5, bendRadius: 0 } } }]` verifies `ok: true`
  with no warnings while its `layoutCertification` is failed with two `MARKER_OCCLUDED`; the
  integrator read the backend condition in the code. Present long before this change; it reaches
  every family on the sketch backends.
- **Suggested change:** an owner decision first: whether verify reports a failed drawable paint proof
  on the built-in sketch backends as it does on the default one.
- **Response:** fixed (decision 104(1), merged in `f3c0510e4`, review round 80). Before the change: over the 656
  real diagrams under all 11 built-in sketch looks (7,216 verifies) no verify answer flips, because no
  real certificate fails there. Verify now reports a failed, drawable paint certificate on every built-in
  backend; the duplicate LAYOUT_UNCERTIFIED for one Class cover is dropped per covering pair of
  relationships, so parallel and self covers still warn.

## Round 78 (30 December 2026, about 01:35-02:00 UTC, scheduled)

Scheduled round on `basalt-backend` `417ad8858` against `ff0f38ae5`: the Class marker-ink work
(TRANS-11 and its decision 103(3) follow-ups) combined with lazy certification, and the test-only
`withLateCertificateBound` change. Both reviewers checked receipts, late reads, caches, verify and PNG
against the base (SVG digest `ea5180c20df5db26` holds; only `classDiagram.md#14` and `mermaid-6024`
change certificate on the real diagrams). Three minor findings, all narrowed in cross-examination.

### R78-1. Minor. Under strict safety a Class marker cover on a rounded route is refused as an engine defect, where the base refused it as a paint refusal

- **Where:** `src/basalt/families/class/marker-ink.ts:231` (the strict `LayoutCertificationError`,
  strategy `class-marker-meaning`); `src/agent/error-origin.ts:93` and `:112-113`.
- **Claim:** since the decision 103(3) follow-ups the Class check throws under strict on every cover,
  before the paint proof runs, so render gives `LAYOUT_CERTIFICATION_FAILED` and verify
  `INTERNAL_ERROR` (origin engine) instead of `PAINT_LAYOUT_CERTIFICATION_FAILED` / `RENDER_FAILED`
  (origin source). The refusal itself is right; which error a cover gets depends on which check sees
  it first.
- **Evidence:** run by both reviewers: `classDiagram\nAnimal <|--|> Zebra` at line width 4, bend
  radius 8, strict: base verify `RENDER_FAILED`, head `INTERNAL_ERROR`. `classDiagram.md#14` under
  `accessible-high-contrast` + strict: base passed (a false pass), head `INTERNAL_ERROR`; a hand-drawn
  drawing with a note at line width 3: base ok, head `INTERNAL_ERROR`.
- **Narrowed:** square-bend covers already gave `INTERNAL_ERROR` at the base in both modes; engine is
  the existing class of every strict final family check (decision 63). The defect is the inconsistency.
- **Suggested change:** under strict, record the cover as in report mode and do not throw: the
  unfinished-check issue keeps the certificate from passing and strict always asks for it, so the paint
  refusal fires on every path with one error class. Confirm: the strict line-width-4 case gives the
  base's verify code and origin; #14 under strict stays refused; digest unchanged.
- **Response:** fixed (`e0240e36c`, merged on the integrator's check). `assertClassMarkerInk` returns a verdict and
  never throws; under strict the cover is recorded as in report mode, so the certificate cannot pass and the
  paint refusal fires: SVG and layout JSON give `PAINT_LAYOUT_CERTIFICATION_FAILED`, verify `RENDER_FAILED`
  origin source, for rounded, square, width-4 and hand-drawn-with-note covers alike (receipts table rows;
  5 of 12 fail without the fix). Over the 656 real diagrams in the default look and high contrast,
  report certificates and strict accept/refuse are unchanged; only #14's error class changes.

### R78-2. Minor (latent). Overlapping async calls of the test-only `withLateCertificateBound` leave the bound changed

- **Where:** `src/shared/late-certificate.ts:45-53`.
- **Claim:** two overlapping async calls that settle first-in, first-out restore in the wrong order and
  leave the bound at the first call's value; while one is pending, code outside its callback is judged
  under it. A throw and a rejection restore correctly. Introduced by `cd6204b78`.
- **Narrowed:** no current impact: the only callers are tests, the output-cache calls are synchronous,
  the one async call runs alone in a child process, and no test runs concurrently.
- **Suggested change:** refuse a call while an async one is pending, or document "not for overlapping
  use". Confirm: after the two-call sequence, `keepsLateCertificate` keeps a tiny render.
- **Response:** fixed as suggested. `withLateCertificateBound` counts its pending asynchronous calls and refuses (throws) any call while one is pending; the synchronous restore, the restore on a throw and the restore when the promise settles are kept. New `output-cache` test: with one asynchronous call pending, a second is refused, and after the first settles a small flowchart render's certificate read does not draw again (the bound is back at 1 MiB). Without the change it fails: the second call is accepted and, settling last, leaves the bound at 0, so the read draws again.

### R78-3. Minor (narrowed). The Class marker-check dispatch passes a redundant boolean named with an overloaded term

- **Where:** `src/basalt/families/class/index.ts:47-51`, `place.ts:437-447`
  (`classMarkersAdmitted`, `classSketchMarkers`), `marker-ink.ts:147` and `:209` (`admitted`).
- **Claim:** the `admitted` parameter only skips the note loop and always equals
  `!classSketchMarkers(model)` (checked over 420 placements: 0 differences); `index.ts:51` repeats a
  clause of `classMarkersAdmitted`. "Admitted" here means "notes restore covered ink", not the glossary's
  admission.
- **Narrowed:** "marker admission" predates this change (`bede34328`) and is not in the glossary; this
  change adds the parameter and two comments.
- **Suggested change:** drop the parameter, compute the sketch case inside `assertClassMarkerInk`, one
  branch in `index.ts`; record renaming the older term under "Open transitions" in `TODO.md` if it is
  deferred. Behaviour-preserving: receipts table and digest unchanged.
- **Response:** fixed in the same commit: the `admitted` parameter is gone (the check works out the sketch
  case itself), one branch in `index.ts`; renaming "marker admission" is TRANS-19 in `TODO.md`.

## Round 79 (30 December 2026, about 01:55-02:20 UTC, pre-merge)

Pre-merge round on `basalt/layout-hints` `cb38a26f9` (decision 104(4), the port of PR #646) against
`e5ee3dad4`. Reviewer A ran 748 rank-hint sets over the 257 real Flowchart, State, Use-case and
AgentFlow diagrams; reviewer B 168 real Flowchart and State diagrams under two hints each, with
ablations of each setting the PR adds. Seven findings, merged into five; all confirmed in
cross-examination. Not merged: the port goes back to its lane.

### R79-1. Important. A valid rank on a group member with a link across the group's border now fails as INTERNAL_ERROR

- **Where:** `src/layout/layout-hints.ts:59` (`GREEDY_MODEL_ORDER`), `src/elk-layered/kernel/partitions.ts:20-31`
  (`mustReverse`), the throw at `src/elk-layered/kernel/constraints.ts:49-50`.
- **Claim:** partitioning reverses the member's link into the hierarchy-port dummy (no partition,
  `LAST_SEPARATE`); the base's model-order breaker reversed it back, the greedy breaker keeps it, and
  every candidate fails with `Node '-1' has its layer constraint set to LAST_SEPARATE`.
- **Evidence:** `flowchart LR / subgraph C / U --> K / end / U --> X` with `{ranks:{U:1}}`: base exit 0,
  head exit 4 and verify `INTERNAL_ERROR`; the same with a subgraph `direction` and in a State composite.
  Real: 14 of A's 748 hint sets fail, 7 of which (5 diagrams: official `flowchart.md#6`, `#7`, `#96`,
  `#98`, `mermaid-660`) drew at the base; B's `flowchart.md#100` with `{top2:1}` too. Introduced by the port.
- **Suggested change:** R79-2's breaker cures it (MODEL_ORDER restores the link); a guard in `mustReverse`
  never reversing an edge into a `LAST_SEPARATE` dummy is a harmless extra. Confirm: a nested row in the
  "ranks order the drawn nodes" table whose ranked member links out of its group.
- **Response:** fixed by R79-2's breaker (`5a1a4cdc0`, merged in `c8aca14d4`); no `mustReverse` guard (with the breaker it is not needed, and it changed the 14 crash cases' drawings). 0 of the 748 real hint sets fail (14 before); rows for a ranked member linking out of its group, plain, with a subgraph `direction` and in a State composite, four directions.

### R79-2. Important. The greedy breaker draws unranked flow backwards in a container with one rank

- **Where:** `src/layout/layout-hints.ts:59`; `src/elk-layered/kernel/cycle-breaking.ts:237-243`.
- **Claim:** a container with any nonzero rank switches its whole cycle breaking to the greedy breaker,
  which reverses links between unranked nodes on no cycle; the certificate still passes.
- **Evidence:** `fixture/mermaid-3856.mmd` (State, LR) with `{VOIDED:1}`: INITIAL→SAVED and SAVED→POSTED
  run right to left and the start node sits mid-diagram; the base keeps the flow and honours the rank.
  Under a "last node rank 1" hint the head flips 6 forward same-rank links in 2 real diagrams, base none.
  Introduced by the port.
- **Suggested change:** keep MODEL_ORDER and make `breakModelOrderCycles` partition-aware (reverse exactly
  when the target's partition is lower, otherwise model order), with the partition read once per node
  into a typed field. Trialled by both reviewers: 0 errors, the 4 cases the greedy breaker fixed still
  fixed, 77 of 77 tests. Confirm: forward links of unhinted `mermaid-3856` stay forward with `{VOIDED:1}`.
- **Response:** fixed (`5a1a4cdc0`): MODEL_ORDER kept; cross-partition edges are left as preprocessing oriented them (R81-3 removed the branch's dead inner reversal); 0 backwards same-rank links over 748 sets (6 before); `mermaid-3856` row.

### R79-3. Important (present at the base). A group member whose only links leave the group loses its rank

- **Where:** `src/elk-layered/kernel/layout.ts:346-347`; `src/elk-layered/kernel/constraints.ts:57-60`.
- **Claim:** `hideSeparateLayers` runs before `addPartitionConstraints`, so such a member has no links
  left, is given `LAST`, and shares one layer with its siblings whatever its rank. The port's claim that
  ranks order the drawing does not hold for it.
- **Evidence:** `flowchart LR / subgraph S / A / C / end / A --> B / C --> B` with `{A:1}`: A and C both at
  x=56 on base and head. Real: `mermaid-3739`, `-4790`, `-7964-flowchart`, `pele-128` and others; with
  the swap out-of-order drawings fall from 8 to 5 and 4 to 2 under the two hints of B's probe. Unhinted
  layout cannot change (partition constraints run only with hints; 0 of 168 unhinted drawings differ).
- **Suggested change:** call `addPartitionConstraints` before `hideSeparateLayers`. Confirm: a nested row
  whose group's members only link out of the group.
- **Response:** fixed (`fa9455a6d`): partition constraints are added before separate layers are hidden (our order, not upstream ELK's, noted in the code). The remaining case of this class, a group whose members are linked only from outside, was R81-1. Out-of-order pairs over 748 sets: 23 → 2 after both; the 2 left are `flowchart.md#92`/`#93`, where an authored long edge conflicts with the ranks.

### R79-4. Important (present at the base). Hint names are resolved per lane and per attempt: a valid hint on a Swimlane fails, now blamed on the caller

- **Where:** `src/basalt/swimlane/lanes.ts:146`; `src/layout/layout-hints.ts:9-18`, `:41`;
  `src/basalt/graph/production.ts:109`; `src/layout/certification.ts:429`.
- **Claim:** each Swimlane lane is laid out with the whole `layoutHints`, so a name from another lane is
  `unknown node`; the port reports it as `origin: config` (base: `source`; the CLI exits 2 in both).
  More generally names are resolved inside every candidate and degradation rung, which is why the port
  adds `LayoutHintError` and a `RenderConfigError` rethrow in the generic attempt loop; the range check at
  `:41` is dead (admission refuses every bad rank, run for 1.5, -1, 10001, NaN, Infinity, '1', null).
- **Evidence:** 20 of 21 real Swimlanes fail with one valid rank on base and head; a same-lane `adjacent`
  pair fails too.
- **Suggested change:** resolve hint names once per request at each family's boundary against its whole
  authored graph (Swimlane before it splits into lanes), throwing a plain `RenderConfigError` before the
  attempt loop; lanes get resolved data, not raw names (the trial that only dropped hints per lane lets
  `{Zq:1}` through). Remove the dead check, the rethrow and probably `LayoutHintError`. Confirm: a
  two-lane Swimlane with valid ranks, `adjacent` and `shortEdges` renders; a typo stays `origin: config`.
- **Response:** fixed (`6461ba50b`, R81-4 `756580f9a`): names resolved once per request at each family's boundary against the whole authored graph (Swimlane before splitting into lanes), a plain `RenderConfigError` before any attempt; `LayoutHintError`, the rethrow in `src/layout/certification.ts` and the dead range check removed. 21 of 21 real Swimlanes draw with a valid rank; typos are origin config, CLI exit 2, in all five families.

### R79-5. Minor (narrowed). Post-compaction NONE lengthens hinted drawings already in rank order

- **Where:** `src/layout/layout-hints.ts:62`.
- **Claim:** NONE applies to every node of a container with any rank. With R79-2's breaker, NONE repairs
  rank order in 48 of A's 748 hint sets and breaks none, but lengthens 49 sets already in order by more
  than 1% (e.g. `flowchart.md#99` 308→416 px, `merman-183` `{C:1}` 471→539 px). Introduced by the port.
- **Narrowed:** NONE cannot simply go: with compaction kept, 22 of the port's 77 tests fail.
- **Suggested change:** later, make post-compaction respect partitions (`src/elk-layered/kernel/compaction.ts`:
  never move a node past an adjacent partition's band), then drop NONE. Not a merge blocker.
- **Response:** kept for now, as the finding says: compaction that respects partitions is the later fix; not started.

## Round 80 (30 December 2026, about 02:30-03:10 UTC, pre-merge)

Pre-merge round on `basalt/verify-cached-certificate` `c2fee9eb0` (decision 104(1)-(2); it contains
`basalt/verify-sketch-paint` `38f85389c`) against `e42b7ae97`. Reviewer A: no findings (5,248
diagram-and-option pairs in two orders, every cached certificate equal to a fresh uncached request,
2,985 re-renders for 10,496 reads; 7,216 sketch-look verifies identical to the base; digest
`ea5180c20df5db26`). Reviewer B: two minor findings, both upheld in cross-examination, one narrowed.
Merged as `f3c0510e4` on the integrator's check.

### R80-1. Minor (narrowed). A hit on an entry verify wrote copies its certificate even when the receipt is never read

- **Where:** `src/output-cache.ts` (`cachedGraphicalOutput`, store, `evidenceCopy`); the upgrade path
  (`retainLayoutOutput`); `src/scene/paint-certification.ts:62` (`leaveUnverified`) and its callers.
- **Claim:** each hit deep-copies the certificate: 4-8 µs a hit against an A/A gap of at most 1 µs
  (about 0.05% of the render the certificate saves). The upgrade path re-copies and re-weighs the whole
  held layout to attach about 0.9 KB.
- **Narrowed:** not new: the base already pays it for any entry whose certificate was read once. The
  copy is needed today: 2 of 401 real certificates (from `leaveUnverified`, e.g. `mindmap.md#14`) are
  not deep-frozen, and sharing them would let one caller's `issues.push` reach every later receipt.
- **Suggested change:** freeze every certificate where it is made first, then share it by reference;
  in upgrades add only the certificate and its weight. Confirm: hit medians equal for plain and verify
  entries; a deep frozen walk over every real certificate finds nothing unfrozen; receipts and digest
  unchanged.
- **Response:** fixed (`6b17ab60e`, merged in `c16204ce2`): `leaveUnverified` returns a certificate frozen through (the 378 of 18,364 real unfrozen certificates were all its), and the composed geometry certificate stores frozen copies of its receipts; the output cache then shares the certificate by reference on store and hit, and an upgrade adds only it and its weight. A verify-written hit now sits inside the A/A spread (base: about +5 µs). The receipt test writes into a layout receipt served from verify's certificate; it fails with sharing but no freeze. Digest and the equality probe (5,248 cases) unchanged.

### R80-2. Minor. The staged-writer guard keeps a second copy of each writer's family list

- **Where:** `src/render-options-snapshot.ts:107-131` (`stagedFamilies`, `stagedWriterMayServe`); the
  install calls in `src/basalt/flowchart-state.ts:13`, `families/agentflow/install.ts:8`,
  `families/swimlane/install.ts:8`; `src/graphical-render.ts:391`; `src/__tests__/output-cache.test.ts:107`;
  `src/graphical-staging-policy.ts:15`.
- **Claim:** the install lists repeat each writer's own eligibility (they agree today); if they drifted,
  a receipt would carry verify's operation count instead of the writer's. The family clause at
  `graphical-render.ts:391` is always true; the policy comment "Verify never asks it" now misleads.
- **Evidence:** over all 254 real staged-family diagrams (Flowchart 180, State 37, Swimlane 21,
  Agentflow 16) verify's certificate and the writer's differ only in `checks.operations`; status, issues
  and their order are identical.
- **Suggested change:** let `installStagedGraphicalRenderer(renderer, families)` own the list, the
  writers drop their own family clause, the test derives it; fix the comment. Behaviour-preserving.
- **Response:** fixed (`1cb6de26b`): each staged writer is installed with its family list, the dispatch asks a writer only for its own families, and `stagedWriterMayServe` reads the same lists; `graphicalStagingEligible` no longer takes a family list, so the writers' and `retainVerifiedSvg`'s family clauses are gone. The unit preload's stand-in writer now names the four writer families.

## Round 81 (30 December 2026, about 03:00-03:35 UTC, pre-merge)

Pre-merge round on `basalt/layout-hints` `6461ba50b` (the fixes of R79-1..R79-4) against `cb38a26f9`.
Reviewer A found nothing the fixes introduced (all 656 real diagrams byte-identical unhinted; over 748
real rank-hint sets 0 errors, 0 backwards same-rank links, 9 out-of-order pairs against 23; 6,000
generated hinted Flowchart and State diagrams with no non-configuration error; 21 real Swimlanes under 82
hint sets) and one minor older gap, which B isolated in cross-examination. B found three minor design
points, narrowed in cross-examination. Not merged yet: the fixes go back to the lane.

### R81-1. Minor (present at the base). A ranked group whose members are linked only from outside packs them by component and ignores ranks

- **Where:** `src/elk-layered/kernel/layout.ts:79-82` (`splitComponents`, `layoutComponent`,
  `packComponents`), reached from `src/basalt/graph/production.ts:126` through
  `layoutIndependentDescendants`; `src/layout/layout-hints.ts` (~:106, the ranked parent's options).
- **Claim:** a group laid out on its own graph is split into connected components; members linked only
  from outside are single-node components, laid out separately and packed by aspect ratio, so partition
  order is lost and the certificate passes.
- **Evidence:** `flowchart LR / subgraph G / A / R / Z / B / end / Y --> B / X --> A` with `{R:1}`: R and Z in
  one column in LR, RL and TD, Flowchart and a State composite (BT happens to order). `pele-100` `{t03:1}`:
  7 of the 9 remaining out-of-order pairs. The raw kernel path orders it because `INCLUDE_CHILDREN` never
  splits components.
- **Suggested change:** set `elk.separateConnectedComponents: false` on a ranked parent with a nonzero
  rank, beside `postCompaction NONE`. Trialled: all 8 direction cases ordered, `pele-100` 7 → 0, 102 of 102
  tests, 0 errors over 748 sets; 17 of the 748 hinted drawings change (7 grow, 6 shrink by more than 1%),
  unhinted drawings cannot change. Confirm: the row above in the "ranks order the drawn nodes" table.
- **Response:** fixed (`81bc7bb06`): a ranked parent with a nonzero rank sets `elk.separateConnectedComponents: false`. 8 rows (Flowchart and State, four directions; 6 fail without it, BT orders by chance). Over 748 sets out-of-order pairs 9 → 2; 17 hinted drawings change (by node-box area 10 grow, largest ×1.40 on `mermaid-8066`; 4 shrink, largest ×0.56 on `xmiksay-397`); unhinted drawings cannot change (digest holds).

### R81-2. Minor (narrowed). Per-lane Swimlane ranks and short edges change nothing; per-lane adjacency only sets output order

- **Where:** `src/basalt/swimlane/lanes.ts:22`, `:67-72`, `:147-151`; `src/layout/layout-hints.ts:68-77`
  (`partLayoutHints`).
- **Claim:** lane measures supply sizes; `swimlaneGrid` places cells from the whole graph's ranks and
  adjacency. Over 112 hint sets no box moves without per-lane hints. Per-lane adjacency only orders nodes
  in layout JSON and paint, as Flowchart and State do. Short edges change nothing on a Swimlane (older).
- **Suggested change:** keep only per-lane adjacency (for consistent output order across families) and
  drop the per-lane ranks and short-edge renumbering; refuse `shortEdges` for Swimlane at resolution or
  document it as ignored. Confirm: 0 box differences over the 112 sets; adjacency order unchanged.
- **Response:** fixed (`f8d334514`): a lane gets only the adjacency groups of its own nodes; ranks and short-edge renumbering removed (0 box or SVG differences over 112 Swimlane sets). `shortEdges` documented as ignored on Swimlane in `docs/api-advanced.md` (no family refuses a well-formed hint it cannot honour; names are still checked).

### R81-3. Minor (narrowed). Dead code in the cycle breaker

- **Where:** `src/elk-layered/kernel/cycle-breaking.ts:247-250` and `:264-287`; `layout.ts:14`, `:342`.
- **Claim:** the reversal inside the new cross-partition branch never fires (0 times over 748 real sets
  and 3,000 generated diagrams): preprocessing has already oriented those edges. The branch's `continue`
  is load-bearing (without it ranks are lost or layout fails). `breakGreedyModelOrderCycles` has no
  caller since `5a1a4cdc0`.
- **Suggested change:** keep the condition and `continue` with a comment, delete the inner reversal;
  delete the greedy breaker, its import and dispatch.
- **Response:** fixed (`05b2b86a6`): the condition and `continue` kept with a comment, the inner reversal and `breakGreedyModelOrderCycles` (from the ELK port) deleted; 748 sets byte-identical.

### R81-4. Minor. The adjacency container rule is checked twice, with a third copy of the node-to-group map

- **Where:** `src/layout/layout-hints.ts:26-36`, `:52`, `:93`, `:113`; `src/layout/junction-contraction.ts:56`;
  `buildNodeToSubgraphMap` in the placement setup.
- **Claim:** admission checks the rule against `authoredContainers`; placement re-checks admitted data and
  would throw `BasaltInvariantError`; neither reviewer could reach it. `authoredContainers` repeats
  `buildNodeToSubgraphMap` (which placement uses) and `parentScopes`.
- **Suggested change:** admission uses `buildNodeToSubgraphMap`, so both read one function; delete the
  placement re-checks (§4.5). Confirm: the invalid-hint table still reports `adjacent nodes need the same
  container` with origin config.
- **Response:** fixed (`756580f9a`): admission reads the placement's `buildNodeToSubgraphMap`; `authoredContainers` and both placement re-checks deleted; the invalid-hint table unchanged.

## Round 82 (30 December 2026, about 03:10-03:45 UTC, pre-merge)

Pre-merge round on `2c70a83c8` (`basalt/layout-skip-parse`, option B, decision 104(3)) against
`e42b7ae97`, and its merge onto `f3c0510e4`. Both reviewers: output and receipts byte-identical wherever
both revisions lay out (16,735 sources: real, truncated, line-dropped, garbled, strict and every test
literal); the merge with verify's cached certificates is clean and agrees on all 656 real diagrams in four
configurations; speed re-measured independently at 0.837 [0.819, 0.851] with no receipt read and 0.873 with
one (A/A 1.006). Two minor findings, one found by both reviewers. Not merged yet.

### R82-1. Minor. A source option B now draws is still refused when regions, actions or debug are asked

- **Where:** `src/agent/core.ts:497-503` (`family = kind ?? diagram?.kind ?? planned`);
  `src/agent/family-layouts.ts:127-129`; `src/agent/parse.ts:216-311` (the typed parse's header detection).
- **Claim:** `erDiagram&#32;…`, `pie&#32;…` and the two Sequence colon-ID literals lay out on a plain call
  but throw with `{regions|actions|debug}` ("Resolved request planned family er, not family:unknown", or the
  colon-ID message); at the base all four variants agreed (refused). The typed parse does not decode the
  entity-separated header the request's resolution decodes. 0 of 656 real diagrams; test literals only.
- **Suggested change:** at the owning boundary, the typed parse detects the header as the request does (owner
  question on aligning the layout and SVG calls' errors); for this merge, state in the CHANGELOG that these
  sources lay out only without regions, actions or debug, and add the enriched variants to the test as the
  stated remaining gap.
- **Response:** stated, not fixed (`17020c40b`, merged in `88e89617d`): the CHANGELOG and the test say these sources lay out only without regions, actions or debug, which still read the typed parse; the test asserts today's refusal under each option, naming this finding. Then fixed under decision 106(5) (`af1a67288`, merged in `5dcc75d69`): the typed parse decodes an entity-spelled header separator as the request does, so these sources lay out under every ask, and verify warns `UNSUPPORTED_SYNTAX` (`entity_separated_header`). Sequence colon IDs still refuse regions, actions and debug (the typed body requires a portable ID), stated in the test.

### R82-2. Minor. A flowchart over the work budgets gets the layout hook's wrapper instead of the SVG call's message

- **Where:** `src/agent/family-layouts.ts:134-138` (`positionResolvedFamilyArtifact`'s catch);
  `src/agent/core.ts:543-558` (`syntaxDiagnosable`).
- **Claim:** at the base Flowchart's typed parse refused a work limit first, so the layout call threw the SVG
  call's exact message; now it throws `FamilyLayoutError` "Mermaid family "flowchart" layout hook failed:
  DIAGRAM_WORK_LIMIT: …". Confined to Flowchart; 11 other families (State, Kanban, Class, ER, Block,
  Requirement, Architecture, Treemap, Treeview, Packet, Ishikawa) already wrapped it at the base. MCP and CLI
  diagnostic codes are unchanged.
- **Suggested change:** rethrow a `DiagramWorkLimitError` unwrapped in that catch: the layout call's class and
  message then equal the SVG call's for every family (trialled on 21 over-budget sources; verify unchanged;
  the other families' diagnostic messages lose the "layout hook failed:" prefix). Confirm: a table of
  over-budget sources asserting the layout call's `{name, message}` equals the SVG call's.
- **Response:** fixed (`17020c40b`): the layout hook's catch rethrows a `DiagramWorkLimitError` unwrapped, so the layout call's class and message equal the SVG call's in every family; 13-row table (red at `2c70a83c8`). Verify, CLI and MCP codes, origins and exit statuses unchanged; 10 families' verify and CLI/MCP messages lose the "layout hook failed:" prefix. Same gap found for invalid layout hints (the hook wraps a `RenderConfigError`); not fixed here.

## Round 83 (30 December 2026, about 03:45-04:05 UTC, pre-merge)

Pre-merge round on `4b5e2169e` (`basalt/subgraph-sprawl`, #636, decision 105) against `36187075a`, and
its merge onto `1b2d5c19b`. Both reviewers: no correctness or safety blocker. Only `flowchart.md#100`,
`frankenmermaid-14` and `mermaid-6066` change over the 656 real diagrams (SVG, ASCII, Unicode, warm
re-renders, no nondeterminism); the merge with the layout-hint port is clean and its 288 turned-group hint
cases certify; 304 generated turned-group cases certify before and after; crossing routes entering a
turned group off the pinned face drop from 39 to 4 of 60 on the five real diagrams it reaches (the commit
says four; `mermaid-8066` and `pele-82` get member ports but draw identically, `mermaid-6337` gets none).
The `frankenmermaid-14` trade (2 fewer crossings, 46 more bends, sprawl cleared, a sibling row split) is
admissible under diagram-quality §2. Five findings, one important. Not merged yet.

### R83-1. Important. Node port decisions have two owners, and the first one's stated rule is now false

- **Where:** `src/basalt/graph/place/setup.ts` (`memberPort`, about 436-479; `buildRoutePortHints`,
  about 814-925, its relax of cross-hierarchy routes as `unsupported-route-class`; `turned` decided at
  about 441 from `subgraphToParent` and at about 1218 from a new positional `parentDirection`).
- **Claim:** `buildRoutePortHints` still records every cross-hierarchy route as relaxed, while the edge
  loop later appends FIXED_SIDE member ports into `byNode` (not `byEndpoint`) with its own numbering and a
  third `classifyRoutes` call; leaf construction must read `byNode` after the edge loop, an order stated
  nowhere; `route-contracts.test.ts` "pre-layout port hints skip nodes inside direction-override
  subgraphs" no longer describes placement input. Cross-examination: the two "turned" decisions agree on
  every pair (304 generated, 656 real, both hierarchy modes); the relax record has no non-test consumer;
  so design, not correctness.
- **Suggested change:** `buildRoutePortHints` owns the member hints (turned groups decided once, hints in
  `byEndpoint` and `byNode` before the relax, ids through `allocateId`), `memberPort` and the extra
  `classifyRoutes` go, `subgraphToPlacement` takes the same turned-group map. A trial refactor kept SVG,
  ASCII and Unicode byte-identical on all real diagrams. Confirm at the owning boundary in
  `route-contracts.test.ts`: `byEndpoint` holds the member hints and no relaxation for those endpoints.
- **Response:**

### R83-2. Minor. A third copy of the foreign-frame rule, attributed to a check that does not run it

- **Where:** `src/layout/passes/rank-distance.ts` (`foreignFramesClear`, about 403-420) beside
  `src/layout/route-lanes.ts` (about 272-300) and `src/family-rubric.ts` (`foreignGroupPass`, about 240).
- **Claim:** each decides "holds an end" differently (authored membership; endpoint centre inside the box
  plus clearance; occupants); the comment says final admission reads it, but `foreignGroupPass` is an
  `audit:ugly` and rubric finding, not certification; the per-edge membership is recomputed per candidate.
  Cross-examination: the definitions agree wherever no node already intrudes into a group, and never
  disagree on real input (0 `foreignGroupPass` at base and head); but the head creates 4 certified
  `foreignGroupPass` drawings on generated input (base 0; `flowchart LR` with RL groups, a route straight
  through one), so no copy guards the placement path. 0 real diagrams.
- **Suggested change:** correct the comment; compute the per-edge foreign set once outside the candidate
  loop. One shared predicate in `src/shared/frame-containment.ts` is the cleaner home; it is not required
  for this merge.
- **Response:**

### R83-3. Minor. A re-pinned test keeps a name whose contract it no longer exercises

- **Where:** `src/__tests__/basalt-route.test.ts` (about 386-408), "official flowchart100 regrows the
  moved container and preserves fractional hierarchy contacts with journal rollback".
- **Claim:** on the new geometry the route has no fractional contact (every coordinate is a multiple of
  1/128); the fractional assertion moved to the group box. `mermaid-5094` `tproxy->ProxyServer#1` keeps a
  non-dyadic bend through a rank stretch at base and head.
- **Suggested change:** rename to what it checks; if the fractional rank-stretch contract is wanted,
  assert it on `mermaid-5094`.
- **Response:**

### R83-4. Minor. A turned group with a title wider than its content can still be entered by a side face

- **Where:** `src/basalt/graph/place/setup.ts` (the port block's comment, about 1205-1216); the commit
  message ("with or without a title band").
- **Claim:** the face is pinned, but when the reached member sits under a title wider than the group's
  content, route finishing brings the route round to a side face (`flowchart TB`, `subgraph G[Turned
  group with a long title]`, `direction LR`: 8 bends against 3, `underGroupTitle` 0 to 1). Short titles
  and `[" "]` keep the pinned faces. 0 real diagrams (including `frankenmermaid-14`'s long-titled groups).
- **Suggested change:** narrow the comment and commit wording to "the face is pinned; under a title wider
  than the content, route finishing can still enter by a side face", naming this case. No code.
- **Response:**

### R83-5. Minor. A link back against the parent's flow is pinned to the flow face

- **Where:** the same port rule.
- **Claim:** a back link can lie along a forward route (`flowchart LR`, a BT group, reciprocal links: a
  shared run that reads as a branch, against 4 crossings at base); on generated input misleading findings
  are 11 worse and 8 better. On real input the cause shows only on `frankenmermaid-14`, as 3 more bends
  over four back links (`REM->V2` loses its straight run); no real shared run. `rs-renderer#152`'s new
  shared run is a different case (two forward arrivals into one target).
- **Suggested change:** none without a real diagram; recorded.
- **Response:**

## Round 84 (30 December 2026, about 04:40-05:00 UTC, pre-merge)

Pre-merge round on `af1a67288` (`basalt/layout-error-parity`, decision 106(5)) against `091f662de`. Both
reviewers: the reordered layout call is sound (no new work on the plain path, enriched calls parse once,
codes and origins kept, the error cause chain kept); SVG byte-identical on 61 header variants; serialise
and reparse hold for the newly accepted forms; verify's new warning has no false positive (pinned Mermaid
12.2.0 rejects every entity-separated header tried, including `pie&#32;title Foo`). Three findings, two
important. Not merged.

### R84-1. Important. An entity-spelled header separator parses in quadratic time, before any hosted budget

- **Where:** `src/agent/parse.ts:189-198` (`authoredPrefix` in `semanticFamilyLineSource`).
- **Claim:** it decodes `authoredHeader.slice(0, end)` for every `end`, and its early stop grows with the
  target, so `'erDiagram' + '&#32;'.repeat(n) + 'A ||--o{ B : r'` costs O(n²): n=1,000 0.24 s, 4,000 3.2-4.6
  s, 16,000 (80 KB) 59 s (base 4-16 ms); `&#x0000000020;` x4,000 (56 KB) 15-20 s; State too. Reached by
  verify, layout with regions/actions/debug, MCP parse and verify, and `hostedToolNeedsIsolate`
  (`src/mcp/hosted-tool-runtime.ts:132`), which parses inline in the Worker before the isolate and its 10 s
  budget; a hosted verify parses twice (about 40 s), bounded only by the Worker's 30 s CPU limit; the
  hosted source cap is 64 KB. The SVG call and the plain layout call are unaffected. A reachable denial of
  service (invariant break).
- **Suggested change:** one linear walk: a sticky reference regex
  `/&(?:#(?:x[0-9a-f]+|\d+)|[a-z][a-z0-9]*);/iy` at each position, a match is one token only when
  `decodeXML(match) !== match`, otherwise one literal character; accumulate the decoded text; return at the
  first exact match; stop when the decoded length reaches the target's. Trialled: 0 differences from the
  old walk over 50,523 whitespace-ending targets of 200,000 fuzzed headers; 60 KB decimal and 168 KB hex
  forms parse in 28-108 ms; no other quadratic path on the route. Confirm at the parse boundary: 8,000
  references parse as `er` within a small factor of 2,000.
- **Response:** fixed (`a5d62e088`, merged in `5dcc75d69`): one linear walk over the authored header. A 61 KB ER source parses in 48 ms (30.1 s before), verify 157 ms, `hostedToolNeedsIsolate` 38 ms; 55 KB padded hex 18 ms (16.6 s); State 61 KB 40 ms (36.9 s). A decimal and a padded-hex row (4x the references in under 8x the time) fail at `af1a67288` (14.2 s, 16.6 s) and pass. The typed parse is identical on all 18,190 harness sources.

### R84-2. Important. The split header statement is not matched to its authored line: a missing warning, wrong lines, and a State comment silently lost

- **Where:** `src/agent/source-map-spans.ts:102-108` (`authoredLineMap`), `src/family-detection.ts:195`
  (`sourcePreservationSpans`), `src/agent/parse.ts` (`meta = extractMeta(authoredEnvelope)`),
  `src/agent/upstream-rejected-syntax.ts:55-80` (`entitySeparatedHeaderWarnings`).
- **Claim:** the entity branch normalises a rewritten source, while the authored-side consumers read the
  raw header line, where nothing splits. (a) verify's `entity_separated_header` warning is missing when
  front matter, an init directive, a comment or blank lines come before the header (the warning reads
  authored line 1 by coincidence); (b) a finding on the split statement is one line late
  (`er_trailing_comment:2`, `er_statement:2` on a one-line source); (c) `stateDiagram-v2&#32;A --> B %% c`
  serialises without `%% c` and verify reports no `COMMENT_DROPPED` (the authored envelope has no comments,
  and State's `markDroppedComments` passes them through); ER, gitGraph and Class keep it. verify also
  re-detects the header instead of using the parse's decision; it is right to warn on `pie&#32;title Foo`
  and the `&#32;;` State and Quadrant forms, which the parse's `entitySeparated` leaves unset. 0 real
  diagrams; introduced (base refused these sources).
- **Suggested change:** `semanticFamilyLineSource` returns the authored offset where the statement starts;
  `authoredLineMap` and `sourcePreservationSpans` use it, so canonical header and statement map to the
  authored header line; meta comments come from the semantic envelope when the header is entity-separated
  (trialled: `%% c` restored, written as `...\n%% c\n`); verify's warning reads the parse's recorded fact
  and position (covering the pie-title and semicolon forms) instead of decoding again. Confirm: warnings at
  authored lines 2 and 4 after a comment and front matter; `er_trailing_comment` at line 1 on the one-line
  source; the State serialisation keeps `%% c`; the pie and semicolon warnings stay.
- **Response:** fixed (`e6715de94`): `semanticFamilyLineSource` returns the statement's authored offset and an `entitySeparatedLine` fact (covering the pie-title and `&#32;;` forms); `sourcePreservationSpans` and `authoredLineMap` split there; meta comments come from the semantic envelope; verify's warning reads the parse's recorded line, and the early exit is back. Rows: the warning at authored lines 2 and 4 after a comment and front matter, `er_trailing_comment` at line 1, the State `%% c` kept (4 red at `af1a67288`), and the pie and semicolon warnings kept.

### R84-3. Minor. The work-limit rethrow in the family hook now serves verify only, and its comment says otherwise

- **Where:** `src/agent/family-layouts.ts:135-137`.
- **Claim:** `core.ts` now unwraps every `FamilyLayoutError` for the layout call, so this rethrow no longer
  decides the layout call's error (deleting it keeps the R82-2 table and every layout-call diagnostic
  identical on 15 over-limit sources). It still makes verify's reason for a work limit equal the SVG call's
  message in 10 families (a work limit is the host's refusal, not a hook fault); its comment states the old
  purpose.
- **Suggested change:** keep the behaviour and rewrite the comment to say it keeps verify's work-limit reason
  equal to the SVG call's message; one verify assertion on an over-limit ER source pins it.
- **Response:** kept and commented (`4568b3140`): the rethrow keeps verify's work-limit reason equal to the SVG call's message; a verify assertion on a 65-deep ER source pins it (it fails with the rethrow removed while the R82-2 table still passes).

## Round 85 (30 December 2026, about 05:15-05:35 UTC, pre-merge)

Pre-merge round on `3bdcfce7e` (`basalt/staged-cert-reuse`, decision 106(3)) against `4a681af80`, and its
merge onto `cc05d5d45`. Reviewer A: no findings. On 50 constructed inputs across the four staged families
(hints, viewports, themes and style stacks, self-loops, nested clusters, a 400-edge graph, the writer-declines
cases) and with parsed-diagram input, verify followed by plain and certify reads equals an uncached
`certify: true` render byte for byte with nothing drawn again; public SVG, receipts and errors are identical
to the base on 24 inputs (hand-drawn, strict, seven that throw); the rebased count is exact (the check reads
its allowance only through `exhausted`); a rebuilt `checks` or an exhausted check falls back to drawing
again; the merge is clean (763 tests pass). `serves` costs 1.6% of verify on the 254 staged real diagrams.
Two minor findings from B, both diagnostics or cleanup. Not merged yet.

### R85-1. Minor. Three old staging entry points are kept for tests only

- **Where:** `src/basalt/graph/resolved-candidate.ts:110-116` (`withResolvedCertifiedRouteGraph`, its comment
  "Internal public-render staging continuation"), `src/basalt/families/swimlane/svg.ts:53-56`
  (`renderSwimlaneSvg`), `src/basalt/families/agentflow/svg.ts:55-58` (`renderAgentflowSvg`).
- **Claim:** this change moved every production caller to the writers' `serves`/`draw`; the three now have
  only test callers (`helpers/drawn-limits-child.ts`, the two family tests) and appear in no bundle or
  package export. The installed `render` closure beside `writer` is used by the dispatch, so it is a
  simplification, not dead code. The family tests use the two functions because the unit preload's
  assertions switch makes `serves` decline Swimlane and Agentflow.
- **Suggested change:** delete the three; `drawn-limits-child.ts` composes the exported
  `writableRouteGraphRequest` and `withRouteGraphSvgContinuation`; the family tests switch assertions off
  (the `asPackaged` spy) or call `draw` with an exported plan builder. Optional: the dispatch calls
  `serves`/`draw` directly, and the installer is named for what it installs.
- **Response:** fixed (`531c98bc1`, merged in `359728bcc`): the three are deleted; `drawn-limits-child.ts` composes `writableRouteGraphRequest` and `withRouteGraphSvgContinuation`; the family tests switch assertions off around the writer render, call `renderStagedSwimlane`/`renderStagedAgentflow`, and assert the writer drew (5 of 7 fail without the switch). The optional dispatch and rename changes were skipped (stage timing would be written twice; four files for a name).

### R85-2. Minor. Staged families' source preparation counts toward no render stage

- **Where:** `src/render-options-snapshot.ts:114-118` (`stagedWriterRenderer` calls `serves` before `draw`
  opens the 'layout' stage); `eval/benchmark/pipeline-audit.ts:47-60`.
- **Claim:** preparation moved into `serves`, outside every stage, so stage observers under-count layout:
  depth-0 layout share over the 254 real staged diagrams 0.817-0.826 at base, 0.761-0.791 at head; on the
  examples, unattributed time Agentflow 0.027 to 0.295, Swimlane 0.033 to 0.110. Diagnostics only: stages go
  only to eval observers, and receipts carry no timings. A new 'graph-preparation' stage would fall out of
  the pipeline audit's table (it has no such column; Other is total minus measured).
- **Suggested change:** time `serves` as 'layout' inside `stagedWriterRenderer`, so the audit and
  render-stage-bench totals return to base; confirm the depth-0 layout share is back to about 0.82.
- **Response:** fixed (`ea233142d`): a writer is `eligible` / `prepare` / `draw`; `stagedWriterRenderer` asks `eligible` outside any stage and opens one 'layout' stage across `prepare` and the layout `draw` closes (a separate 'layout' sample broke the staged-writer stage-sequence agreement); the cache asks `eligible` then `prepare`, one decision. Depth-0 layout share on the 254 staged real diagrams 0.807-0.828 (base 0.809-0.835); Agentflow unattributed 0.028 (base 0.026-0.028).

## Round 86 (30 December 2026, about 05:40-06:10 UTC, pre-merge)

Pre-merge round on `b3cdda8b4` (`basalt/layout-hints-2`: three layout-hint defects CI machine 2 found on the
merged PR #646 port) against `4e2913c1c`, and its merge onto `ffaa7184a`. Both reviewers: unhinted output
cannot change (0 of 634 unhinted renders differ); fix C keeps every reference check (a typo in an otherwise
empty hint is still refused); fix B is sound (an edge into a LAST_SEPARATE dummy is always forward; the
guard fires 169 times over the hinted corpus, ELK's search branch never); fix A's rank order holds (48 hand
cases: 44 broken at base, 0 at head; generated: 79 to 8, the 8 all from authored group directions); no
measurable cost at 100-180 ranked nodes; the merge is clean. Notes on the lane's two side findings are
under R86-2. Two findings, one important. Not merged.

### R86-1. Important. Fix A carries a long link's move to the next rank in full, so drawings already in order grow

- **Where:** `src/layout/passes/rank-distance.ts:137` (rank successors join `outgoing`), the shove loop
  (about :286, `raise(next, delta)`) and `moveSet` (about :159); `src/layout/layout-hints.ts:75`
  (`rankSuccessors`).
- **Claim:** rank successors share the authored links' adjacency, so a long link's push of d moves every node
  of the next rank by d even when the gap already absorbs it, down the chain of ranks. `flowchart TD / T --> A
  --> B --> C --> P / T ---> Q` with `{P:1}`: P at y 379.6 at base (in order, as unhinted), 467.6 at head,
  height 456.5 to 544.5; `flowchart.md#92`/`#93` `{A:1}` 274x510 in order at base, 274x618 at head;
  `mermaid-5094` `{client:1}` 982 to 1,137; a generated LR group case 894 to 3,075 wide.
- **Suggested change:** keep rank successors in their own list with a per-pair slack measured before any
  move, from the outermost group holding u but not v (u itself if none) to v, minus `nodeSpacing`, floored at
  0; raise by `delta - slack`; keep carrying them in `moveSet`. Measuring from u instead of its frame breaks
  group order in BT (the header inset eats the gap): cross-examination caught it with R86-2's rows. Trialled
  (frame-measured): 126/126 hint tests; 0 of 48 hand cases broken; 0 out-of-order over 400 generated
  long-link charts (base 217); of the 173 drawings it changes from head all shrink (median x0.96, min
  x0.26); `#92`/`#93` 274x513; the generated case 894. Confirm: a ranks-table row (the five-node chart)
  asserting P's flow position equals its unhinted one, red at head.
- **Response:** fixed (`579f14b23`, merged in `7158a8b6f`): rank successors keep their own list with a per-pair slack measured before any move from the outermost group holding u but not v; the shove raises by delta minus slack; `moveSet` still carries them in full. A five-node row asserts P keeps its unhinted position (2 of 4 directions red at `b3cdda8b4`; BT and RL guard). Over 748 hinted sets 0 out-of-order pairs and 0 errors; the five drawings fix A grew are shorter again (`#92`/`#93` firstUp {A:1} 420 tall node boxes against 418 before the fixes and 525 at `b3cdda8b4`); against `4e2913c1c` 19 drawings change: 13 shrink (fix B), 4 grow (`#92`/`#93` longest x1.147, `mermaid-5094` x1.160, all three out of order before; `frankenmermaid-14` nestedFirst x1.114), 2 within 1%. 1,000 generated long-link charts 0 out of order (217 before).

### R86-2. Minor. Nothing tests that a child group counts as rank zero

- **Where:** `src/layout/layout-hints.ts:82` (`new Map([[0, groups.flatMap(members)]])`);
  `src/__tests__/layout-hints.test.ts:286-289` (the order check compares only nodes sharing a `parentId`).
- **Claim:** with line 82 emptied the suite passes (126/126) while `T --> P / subgraph G / g1 --> g2 / end /
  T -------> g1` `{P:1}` and a nested-group variant put the group box after P in all four directions. The
  same rows are what separates a correct R86-1 fix from one that breaks group order.
- **Suggested change:** add those rows and have the order check treat each `placed.groups` entry as a
  rank-zero item of its parent. Also noted, not for this change: (1) model-order cycle breaking in nested
  graphs computes a NaN constraint offset (`assignCompoundModelOrder` deletes `maxModelOrderNodes`); ELK
  defaults it to 0, but `?? 0` changes 2 unhinted real drawings (`pele-100`, `mermaid-4790`), so it is an
  open divergence needing its own change; (2) a rank or short edge naming a member of a collapsed Agentflow
  flow is refused as "unknown node" (`agentflow.md#7` `validate`): refusing is consistent with the drawn
  graph, the wording is wrong for an authored name.
- **Response:** fixed (`f9e75926a`): the order check treats each `placed.groups` entry as a rank-zero item of its parent; both group rows in four directions (8 fail with `layout-hints.ts:82` emptied; 2 BT rows fail with the slack measured from u instead of its frame). The NaN constraint offset is TODO.md BUILD-37 (no code; `?? 0` changes `pele-100` and `mermaid-4790` unhinted); the collapsed-Agentflow wording is left as noted.

## Round 87 (30 December 2026, about 07:05-07:50 UTC, pre-merge)

Pre-merge round on `47d99d688` (`basalt/layout-hints-3`: finding D, a TypeError reading `value_0` when an
adjacency hint asks a joined child graph for model order, real on `mermaid-5094`; finding A2, ranks out of order
in a group drawn against the flow) against `4684ad857`. Both reviewers judged the code sound: D red at base and
green at head, the recovered count only offsets ENFORCED group model order, which nothing in Mermaid sets; the
lane's third crash path is not reachable from Mermaid input (forced 8 times, 336 cases, 0 errors); the 9 changed
adjacency drawings certify and mostly place the asked pair together; A2 0 out of order over 1,100 generated
two-level charts (800 merged with `basalt/subgraph-sprawl`), 5 of 1,100 layouts change, none grows; unhinted
digest unchanged; deterministic. Both found R87-1 independently. Three findings, one important. Not merged.

### R87-1. Important. Ranks in a group that lines up its children run across its direction, and the new docs say otherwise

- **Where:** `docs/api-advanced.md:424-428`; `src/basalt/graph/place/setup.ts:1133-1135` (a group whose
  children no link touches is laid out across its direction); `src/layout/layout-hints.ts:86-92` (`drawn()`
  copies that rule).
- **Claim:** the new sentence says ranks follow a container's own `direction`. A lined-up group ranks across it:
  `fixture/pele-104.mmd` `{b:1}` moves b beside a in its TB group; `mermaid-7477-tb` `{B:1}` beside the column;
  `mermaid-7477-lr` `{B:1}` below the row; `flowchart TB / subgraph G / direction LR / a / b / c / end` with
  `{a:2,b:1}` stacks a column. The reason to line children up (they share no rank) stops holding once the caller
  ranks them. Behaviour present at `4684ad857`; the sentence and `drawn()`'s copy are new.
- **Suggested change:** a group holding a nonzero rank keeps its own direction (still with
  `separateConnectedComponents=false` and `forceNodeModelOrder`, else rank-0 members reverse), and skips the
  RL/BT source-order reversal at `setup.ts:1199` with it; delete `drawn()`'s line-up branch. Trialled: 743 of 748
  real rank sets byte-identical, 5 change (`pele-104` firstUp, lastSink, nestedFirst; `mermaid-7477-tb`,
  `mermaid-7477-lr` nestedFirst), all certify; 116 State sets unchanged; unhinted output unchanged by construction.
  Confirm: a ranks-table row of `pele-104`'s shape asserting b below a, red at head.
- **Response:** fixed (`5240c2fef`, merged in `acc8eb686`): a lined-up group holding a nonzero rank keeps its own `elk.direction` (still without separated components and with forced model order) and skips the RL/BT source-order reversal; the docs sentence now holds without the line-up exception. Rows for `pele-104`'s shape, an LR lined-up group and an RL group (9 red at the previous head). 748 rank sets: 743 byte-identical, the 5 named change and certify; State, adjacency and Swimlane sets unchanged.

### R87-2. Minor. The direction a container is laid out in is derived in more than one place

- **Where:** `src/layout/layout-hints.ts:84-91` (`drawn()`) restates `src/basalt/graph/place/setup.ts:1091`,
  `:1133-1135`; `basalt/subgraph-sprawl` adds `turnedSubgraphs`, which ignores line-up.
- **Claim:** the copies agree today; a change to placement's rule would leave rank succession behind silently.
  Cross-examination: sprawl's copy cannot change a drawing (a lined-up group has no member-crossing route). With
  R87-1's change, `drawn()`'s line-up branch is dead and the copy can go.
- **Suggested change:** with R87-1, delete the line-up branch and have rank succession read the resolved
  directions placement reads; a shared `layoutDirections(graph)` only if a second reader still needs line-up.
- **Response:** fixed (`c98694eed`): rank succession reads `resolvedSubgraphDirections`, the directions placement reads; the restated rule is gone; no shared helper was needed.

### R87-3. Minor. The crash fix leaves an unreachable imitation TypeError and a stale comment

- **Where:** `src/elk-layered/kernel/crossing.ts:60-64`, `:1159-1162`.
- **Claim:** both `LayoutGraph` builders set the count; only `assignCompoundModelOrder` deletes it, on joined
  graphs, whose walk ends at the root it sets; so the getter's throw and the walk's two loop guards cannot fire.
  `requiredModelOrder` (`:79-81`) still throws and is reachable from raw ELK input (as in elkjs); keep it.
- **Suggested change:** make `ModelOrderContext.maximum` a required number, drop the getter's throw and comment,
  shorten the walk; when TODO BUILD-37 lands, record the count on joined graphs at import and delete the walk.
- **Response:** fixed (`1190869ae`): `maxModelOrderNodes` is a required number, the imitation TypeError and its comment are gone, the walk is one loop; `requiredModelOrder` keeps its throw; TODO BUILD-37 says the walk goes when the importer records the count.

## Round 88 (30 December 2026, about 07:45-08:05 UTC, pre-merge)

Pre-merge round on `80a0514b0` (`basalt/cert-foreign-frame`: finding G from CI machine 2, a node drawn across or
inside a group frame that does not hold it passed the certificate, verify and strict) against `4684ad857`. Both
reviewers: the rule is right (every newly uncertified generated flowchart opened really has a node across a foreign
frame); 260 real graph-family diagrams byte-identical in all 15 looks and under strict; all 217 real Flowchart and
State diagrams certify; nested holding, State composites and notes, duplicate membership and group-endpoint links
handled; deterministic; cost negligible (largest real case 2,366 pair tests). Three findings, all minor, all on
generated input. Not merged.

### R88-1. Minor. Rejecting a candidate can move selection onto one that flowchart:final refuses

- **Where:** `src/layout/certification.ts` `selectLayoutCandidateValues` (keeps the first certified candidate and
  compares it with the next) with `src/layout/final-family-policy.ts` (group-on-group overlap checked only after
  selection).
- **Claim:** `case231-min` (reviewer A's probes): at `4684ad857` `default` certifies and loses to
  `separate-hierarchy` on area, certified, strict draws; at `80a0514b0` `default` is refused, the window moves to
  `separate-hierarchy` vs `without-corank`, which wins on crossings and is refused by `flowchart:final` for
  `groupOverlaps G2,G1`; strict refuses. 1 of 1,600 generated. Cross-examination narrowed it: the class is already
  present (base case 128 of 300 likewise); no wrong drawing passes, since the final check refuses; most of the
  34-to-0 final refusals with a candidate-level check are the same drawings reported earlier (uncertified 130 to
  126 of 1,200). The final check cannot be deleted: it is the only group-overlap check for every projected family
  and Swimlane.
- **Suggested change:** none in this change (generated input only, no wrong drawing certified); a candidate-level
  group-overlap check would have to reuse the rubric's rule (0.5 px, containment exempt), not a second one.
- **Response:** recorded, no code (merged in `d7a495f2f`): generated input only, the class predates the change, and no wrong drawing certifies because `flowchart:final` refuses it; a candidate-level group-overlap check would reuse the rubric's rule rather than add a second.

### R88-2. Minor. In Architecture the rule judges a placement that Architecture's later stages redraw

- **Where:** `src/basalt/graph/place-families.ts:46` (purpose `placement`) and `src/layout/certification.ts`
  (correspondence runs for both purposes).
- **Claim:** found by both reviewers. Placement candidates are refused (10 times over 300 generated Architecture
  diagrams), changing 2 of 300 drawings (1 of 200 in the other sample), while no final Architecture drawing, at
  base or head, has a node across a foreign frame; e.g. a junction inside g0 in placement is nowhere near G0 when
  drawn. 0 real diagrams change.
- **Suggested change:** no code without a real diagram; say in the commit and the glossary row that for
  Architecture the rule judges placement candidates, not the drawing.
- **Response:** fixed by wording (`8e20330a7`): the comment at the rule and the glossary row say that for Architecture, which certifies placement through `withFamilyPlacement` and draws its own geometry, the rule judges placement candidates, not the drawing. No code without a real diagram.

### R88-3. Minor. The tests read the finding text, not the kind, targets and misleading status agents and selection use

- **Where:** `src/__tests__/layout-certification.test.ts:703-741` (text regex); `src/layout/certification.ts:255`,
  `MISLEADING_VIOLATIONS` (read by `bestDrawableCandidate`).
- **Claim:** with the kind changed to `groupBreaches` and targets reversed, 104 of 104 tests pass and verify reports
  `GROUP_BREACH group N1 member G0` on the repro. Dropping the kind from the misleading set also passes, yet changes
  which uncertified candidate is drawn in 2 of 1,200 generated flowcharts (case 141 draws 2 foreign overlaps
  instead of 1).
- **Suggested change:** assert the structured violation; one public-boundary row (verify on the repro gives
  `{code: 'LAYOUT_UNCERTIFIED', violation: 'foreignFrameOverlaps', targets: ['G0','N1']}`, strict throws
  `LayoutCertificationError`); one selection row where a candidate with one foreign overlap loses to one with one
  non-misleading violation.
- **Response:** fixed (`8e20330a7`): rows assert the structured violation; a public-boundary row (verify gives LAYOUT_UNCERTIFIED foreignFrameOverlaps G0,N1; strict throws LayoutCertificationError); a selection row where a candidate with one foreign overlap loses to one with one diagonal segment. The reversed-kind mutant fails 7 of 8, the non-misleading mutant fails the selection row.

## Round 89 (30 December 2026, about 08:10-08:45 UTC, pre-merge)

Pre-merge round on `fd1214b7f` (`basalt/entity-header`: findings E and F from CI machine 2, a character reference
spelling a header separator read differently by different surfaces) against `4684ad857`. Both reviewers: the
differential machine's `stateDiagram-v2&#59;A-->B`, `quadrantChart&#59;...` and `gitGraph &#32;commit` now read as
written out on every surface with one warning; byte-identical SVG and ASCII over 102 sources; 16,000 references
parse in under 0.3 s; serializers for 33 families write the separator itself; `mutatePreservingSource` now works
for State, Kanban and C4; no reference decoded where it is content; 0.3-0.5 ms over the 656 real diagrams. Three
findings, two important. Not merged.

### R89-1. Important. A keyword spelled with a reference, then a statement on the header line, is refused again

- **Where:** `src/agent/parse.ts:173-184` (`semanticHeader` falls back to the undecoded authored line when the
  decoded line splits and the raw one does not).
- **Claim:** `&#101;rDiagram A ||--o{ B : r`, `&#101;rDiagram&#32;A ...`, `&#103;itGraph   commit\n  commit` and
  `&#106;ourney section Work\n...` draw as SVG, but at `fd1214b7f` layout with regions, actions or debug throws
  `Resolved request planned family er|gitgraph|journey, not family:unknown` and verify gives RENDER_FAILED; at
  `4684ad857` all four laid out and verified with one warning (the deleted decode walk covered them). The Journey
  source also loses "Work" from the drawing at both revisions. Introduced (the refusal); confirmed in
  cross-examination; the next finding's prototype does not fix it.
- **Suggested change:** in `semanticFamilyLineSource`, decode the keyword's authored prefix for classification
  (linear, header only) while the preserved header keeps the authored bytes; Journey's header-line statement then
  draws. Rows for the four sources compared to the drawing and `verify.ok`.
- **Response:** Fixed in `be1d54ff7`: `splitHeaderStatement` reads a numeric reference to a keyword character as that character when matching and maps the match back to the authored line, so the typed parse and the authored family readers share one decision; the header keeps its authored spelling. The four sources read as written out on every surface with `verify.ok`, and Journey's header-line section draws. Still refused, as at base and stated in the CHANGELOG: a reference-spelled keyword for TreeView, Event Modeling, Railroad and Use Case, and for Block without a header-line statement, whose parsers check the header bytes.

### R89-2. Important. References before the header keyword still split the surfaces

- **Where:** `src/shared/mermaid-cleanup.ts:251-296` (`entitySeparatedHeader` finds the header in raw bytes with its
  own copy of `mermaidFirstLine` and writes out only separators after the keyword).
- **Claim:** found by both reviewers. With `&#10;`, `&#13;&#10;`, `&#32;`, `&#9;` or `&#32;&#10;` before the keyword
  (also after frontmatter), 60 of 84 variants of the change's own rows disagree with the written-out form and 36
  throw `Resolved request planned family ...` (69 and 42 at base); `&#10;journey&#32;section Work` loses "Work";
  `verifyMermaid('&#10;block\na')` throws. Present before; the change's 64-to-0 claim does not cover it.
- **Suggested change:** write out every reference before the keyword that decodes to whitespace or a line break in
  the same decision (reviewer B's prototype, about 20 lines: 60 to 6 disagreements, 36 to 0 plain errors; the 6
  left are treeView and C4 raw-byte readers slicing by wrapper length, to be fixed or stated). Prefixed rows in the
  table.
- **Response:** Fixed in `be1d54ff7`: `entitySeparatedHeader` decodes the source in one walk and finds the header in the decoded text the request reads; it writes out references before the keyword that spell a line break or line-leading whitespace outside a directive. The typed parse, the semantic envelope, the C4 hook and the serializer's wrapper use the separated offsets. Reviewer B's sweep: 0 of 84 prefixed variants disagree (60 before), 0 plain errors (36). 12 table rows, each also serializing as its written-out form.

### R89-3. Minor. Header separators are one change per reference, making the C4 hook quadratic; a split State statement names line 2

- **Where:** `src/shared/mermaid-cleanup.ts:322-330` (`authoredOffset` walks every edit; one change per reference),
  `src/svg-family-hooks/c4.ts:32-33`; `src/agent/parse.ts:251-264` (`statementStart`).
- **Claim:** `'C4Context' + '&#10;'.repeat(128000)` with 1,000 statements: 2.9-3.0 s against 0.35 s written out (about
  +0.2 s at the hosted 64 KB cap; only the C4 hook, the typed parse stays linear). `stateDiagram-v2&#59;A --> B`
  reports `state_semicolon_separator` on line 2 of a one-line source (written form: line 1); new, as the source was
  refused before. (The Kanban sourceLine part was refuted: the label is on authored line 1.)
- **Suggested change:** one change per contiguous separator run (at most 3 per source); map a statement split off
  the header line to the header's authored line. Confirm: the C4 case within a small factor of its written-out
  form; a verify-line row for the State source.
- **Response:** Fixed in `be1d54ff7`: one change per run of separators; the C4 case takes 560 ms against 355 ms written out (2.9-3.0 s before), and a second quadratic step before the keyword was removed (128,000 leading `&#32;` in 93 ms). A statement split off the header maps to the header's authored line: `stateDiagram-v2&#59;A --> B` warns on line 1.

## Round 90 (30 December 2026, about 09:00-09:25 UTC, pre-merge)

Pre-merge round on `eed2d86da` (`basalt/layout-hints-4`: an adjacency hint no longer turns a link against the
flow; found accounting for CI machine 2's changed hinted drawings) against `ccd6951bb`. Both reviewers: about 20
production lines, the kernel owns the order values and hands back a permutation of each container's own values
(non-contiguous compound numbering, groups as children, `noLayout` children and nodes without a model order
handled); nothing carries over between candidates; the option is written only when an adjacency hint applies;
unhinted output byte-identical over the 656 real diagrams; 0 nondeterministic renders and 0 errors over 654
generated hinted cases; the two new rows red at base; the 76 lost pairs all sit on different ranks unhinted, and
in each the base drawing had turned a link touching the pair. One finding, confirmed in cross-examination. Merged
with its response.

### R90-1. Minor. The adjacency hint's documented promise is wider than the change

- **Where:** `docs/api-advanced.md:430-431`, `CHANGELOG.md:1114`, `src/layout/layout-hints.ts:146`.
- **Claim:** the docs said an adjacency hint "never turns a link around". The change makes cycle breaking reverse
  exactly the links it reverses without the hint, but the hinted order still drives crossing minimization,
  compaction and candidate selection. On a generated acyclic `flowchart BT` (9 nodes, groups G0 and empty G1)
  with `{adjacent:[['n3','n5','n4','n1'],['n2','n0','n6']]}`, `n4 --> n7` runs down (base hinted turned three
  other links). 1 of 415 generated cases; 0 real diagrams. Introduced (the sentence).
- **Suggested change:** docs only (generated input does not earn layout code): narrow the sentence, the CHANGELOG
  line and the comment to the cycle-breaking guarantee, optionally with the measured real-corpus result.
- **Response:** Fixed in `a6e36a631` (docs and comment): adjacency orders nodes within a rank, and links are
  reversed to break cycles exactly as without the hint; on the real-diagram corpus no hinted drawing turns a link
  that is on no cycle.

## Round 91 (30 December 2026, about 10:08-10:25 UTC, pre-merge)

Pre-merge round on `3829afb68` (`basalt/decision-108`: owner decision 108(4), the strict sketched layout certifies
the sketch; 108(2), `rs-renderer#152` joins the real corpus; a CHANGELOG line) against `9f643a9a8`. Reviewer A,
over 657 real diagrams in four looks: SVG digests, certificate status and strict SVG outcomes unchanged on 2,624
rows; layout coordinates unchanged; strict layout and strict SVG outcomes agree on 657 of 657 in every look (0 in
the sketched looks before); report-policy layout and SVG statuses agree everywhere (about 400 per sketched look
differed); 18 tricky cases give one certificate across SVG, certify, layout cold and warm, debug and after verify;
a layout that asks for no certificate draws no sketch; no host policy can reach a layout request; the new fixture
is byte-identical to the committed evidence copy. Two findings from reviewer B, the first confirmed and the
second narrowed in cross-examination. Not merged.

### R91-1. Important. Verify's layout entry still drops a sketched certificate, so a later layout read lays out and sketches again

- **Where:** `src/agent/family-layouts.ts:198` (`retainVerifiedLayout` keeps verify's certificate only for the
  `default` backend); `src/__tests__/output-cache.test.ts:120-122` (the hand-drawn receipts-read row and its comment).
- **Claim:** the guard's reason (a sketched layout certificate differed from the SVG call's) is gone after
  `14a6c42b7`, but the guard stays, so after `verifyMermaid` a `layoutMermaidWithReceipt` on the same source in a
  sketched look lays out and draws the sketch again when its certificate is read (15-61 ms against 0.6-5.6 ms). With
  the guard removed, verify's kept certificate equals a fresh late one in full on 1,971 of 1,971 rows (657 real
  diagrams in hand-drawn, watercolor and excalidraw, every family, 660 of them verify not ok). Introduced (the guard
  lost its reason in this change); cost only, no wrong output.
- **Suggested change:** keep verify's certificate on its layout entry for every backend; set the test row to
  `staged ? 1 : 2` layouts and drop its stale comment. Confirm: the row fails at `3829afb68` and passes after; no
  `certificate-rerender` after verify in a sketched look.
- **Response:** Fixed in `b48cf2f3e`: verify's layout entry keeps its certificate for every backend; the hand-drawn receipts-read row expects `staged ? 1 : 2` layouts. Hand-drawn over the 657 real diagrams, a layout certificate read after verify redraws 1 time (13.4-13.7 s to 0.49-0.66 s); the one left is `gantt.md#6`, which verify reports not ok and keeps no layout for, in every look.

### R91-2. Minor. The paint-backend decision is a lazy closure, and the layout context still derives its id separately

- **Where:** `src/render-contract.ts:701`, `:1944-1960` (`paintBackend` as a memoized closure), `:853-854`
  (`resolvedFamilyRenderContextOf` derives `backend:${inferredBackend}` for layouts); `src/scene/positioned.ts:92`.
- **Claim:** the closure defers a host `backendPolicy` call that no layout request can carry, and the layout's paint
  backend id (read by the request key and Class `layoutReadsPaintBackend`) comes from a second expression; both agree
  on every reachable request (the rough and hybrid backends are registered by every entry point), so nothing
  observable is wrong, but "one decision" is two. Introduced.
- **Suggested change:** one eager `paintBackend` field both read; derive the context's `paintBackendId` from it and
  delete the layout fallback; `positioned.ts:92` reads it too (reviewer B's scratch version: `typecheck:core` and 311
  tests in 8 files pass).
- **Response:** Fixed in `82159d3fe`: `paintBackend` is one eager descriptor set in `resolveExecutionPlan`; the family context's `paintBackendId` reads it and the `backend:${inferredBackend}` fallback is deleted; the three readers in `positioned.ts` read the field. The request-key hash over 17,082 requests (657 diagrams, 13 looks, layout and SVG) and both digests are unchanged. A host policy is now consulted when a layout plan is built. The lane also showed the `regions`/`actions` options need no place in the layout key: they are added to a copy after the cached layout, and warm equals cold on 657 diagrams in 60 combinations.

## Round 92 (30 December 2026, about 12:37-12:52 UTC, pre-merge)

Pre-merge round on `f1fcb00e0` (`basalt/subgraph-sprawl`, #636, decisions 105 and 109) against `cda90f964`;
the first six commits were reviewed in round 83. New: `11571ddbb` (a turned member's west and south port
hints take reverse edge order) and `f1fcb00e0` (three kernel rules: model-order cycle breaking leaves alone
edges at an external-port dummy that only sends or only receives; an exit's replacement connects to the
border from its free end; a node's north and south port dummies that carry a border route take the member's
port index and are chained in-layer). Claimed: over the 657 real diagrams 4 SVGs change, all better, 0
worse, 0 certification changes (`mermaid-rs-renderer-152` crossings 8 to 1, bends 32 to 28, sharedRuns 0).
Reviewer A: no findings; 464 generated and seeded cases over 16 direction pairs, State composites and nested
turned groups give the same certification results as the parent, deterministic within and across processes;
no constraint cycle; the index reads correctly in every direction. Cross-examination: the rules also reach
separate-hierarchy groups laid out vertically that are not turned (a BT group in a BT chart); the renders are
the same or better and no wording outside two code comments claims otherwise; the ELK differential tests
have no north or south external ports, so they do not exercise the rules (the rules fire in
`subgraph-direction.test.ts`); generated `cyc:RL/TB` and `cyc:RL/BT` go from 1 to 2 crossings, and
`rowMixed:BT/BT`'s B->Z leaves its group and comes back in, 0 real diagrams, recorded as known. Three findings,
all minor, confirmed by cross-examination (one narrowed). Not merged yet.

### R92-1. Minor. A port index becomes binding on a FIXED_SIDE node through an unstated contract

- **Where:** `src/elk-layered/kernel/north-south-ports.ts` (`chainBoundaryDummies`, about 90-107);
  `src/basalt/graph/place/setup.ts` (the `along` comment, about 926-938; the node constraint, about 1034;
  `elk.port.index`, about 1042).
- **Claim:** Basalt declares turned-member hints FIXED_SIDE (order free) and writes `elk.port.index` for every
  hint; the kernel previously read the index only under FIXED_ORDER and for external ports. The new chain
  reads it on a FIXED_SIDE node, inferring that the order binds from "a dummy reaches an external port and
  every port on the side has an index", and falls back silently to the port list when one lacks it. So two
  places decide that the order binds, coupled through a contract neither names, and the setup comment
  attributes the numbering to ELK. Reading the port list instead of the index changes rs-renderer#152 and
  frankenmermaid-14; marking the members FIXED_ORDER changes 52 of 72 generated turned cases for the worse.
  Cross-examination: confirmed; the order is correct in all 16 direction pairs, so this is coupling, not a
  wrong drawing.
- **Suggested change:** Basalt states the contract once: an explicit `agentic.layered.*` node option on a
  turned member with boundary routes, which the kernel rule keys on instead of inferring it; correct the two
  comments ("a group laid out vertically, such as a turned group").
- **Response:** Fixed in `dd1bb93eb`: a turned member's boundary hint carries `boundaryOrder`, its placement input the registered option `agentic.layered.northSouthPorts.boundaryOrder`, and `chainBoundaryDummies` runs only under it, reading every port's index (a missing one throws; the port-list fallback is gone). The comments say Basalt fixes the order and the kernel binds it, and that the boundary-end cycle rule reaches any group laid out on its own. Output byte-identical: the option is set on exactly the nodes where the inferred rule fired, over the 657 real diagrams and 64 generated turned cases.

### R92-2. Minor. The new test re-implements the shared crossing predicate

- **Where:** `src/__tests__/subgraph-direction.test.ts` (about 192-199).
- **Claim:** a hand-rolled interior-crossing check duplicates `countEdgeCrossings` (`src/layout-rubric.ts`),
  the shared visible-route predicate the file already imports from. Both give 0 at the head and 3 at the
  parent.
- **Suggested change:** assert `countEdgeCrossings(...)` is 0.
- **Response:** Fixed in `7a49e54f1`: the member-row exit case asserts `countEdgeCrossings` is 0; with the parent's kernel and setup it reads 3, and the exits rise above their members.

### R92-3. Minor. Counts produced by the code under test are re-pinned on each layout commit

- **Where:** `src/__tests__/basalt-route-finishing.test.ts` (frankenmermaid-14 row: clipped [1,2] to [0,0],
  closed [2,3] to [5,3]), `basalt-balanced-candidate.test.ts` (27 to 23), `basalt-candidate.test.ts` (35 to 25).
- **Claim:** both layout commits on the branch re-pin the same three f14 values, which the code under test
  produces; f14's route-finishing row no longer exercises clipped repair. Cross-examination: narrowed;
  clipped repair stays covered by mermaid-2131, cyclic-labelled-9-chains and xmiksay-397, and the pinning
  pattern was already at the base.
- **Suggested change:** drop f14 from the route-finishing table (or assert its contract without counts), and
  have the candidate tests assert the relation (selected no worse than the alternative) rather than a number.
- **Response:** Fixed in `4e1ed4818`: frankenmermaid-14 leaves the route-finishing table; the balanced-candidate test asserts that the selected score is the selected strategy's and that each unselected alternative is worse at the criterion the preference names; the candidate test asserts the survivor's selected score equals its compared score. The two clear sources keep their 0-crossing assertion, which is that test's contract. These are regression guards: output did not change.

## Round 93 (30 December 2026, about 13:20-13:32 UTC, pre-merge)

Pre-merge round on `d8d198b26` (`basalt/scene-written-connector`: `da32e95f2`, `e86a581b0`, `d8d198b26`)
against `ca827da88`. The change makes verify's connector and State note-leader records and the Basalt writer's
certify-render records one function's output (`routeSceneConnector` / `routeSceneLeader`), holding the
numbers the SVG is written with; the writer builds those marks only when a record is kept, inside the
deferred-projection scope. Claimed: 0 SVG and certificate changes over 4,592 real renders, 5,776 steps,
3,405 reviewer cases and 700 fans; writer-against-verify connector record differences in flat looks 4,716 to
0 (real), 12,053 to 0 (steps), 57,000 to 0 (fans); certify about 3 percent slower, plain within noise. Both
reviewers: the records agree over 440 public renders in all 16 looks with plain, certify, late reads, warm
renders and strict; plain equals certify; the recorder's throw is unreachable; the merge onto `f41303290` is
clean. Two findings, both minor, confirmed by cross-examination (both narrowed). Not merged yet.

### R93-1. Minor. Sketched looks round an authored stroke width twice

- **Where:** `src/basalt/paint/scene-marks.ts` (`sceneConnectorFields` applying `writtenStroke`, about 81 and
  102-106); consumed by `src/scene/rough-backend.ts` (about 555 and 634, `strokeWidth * widthRatio`).
- **Claim:** the Scene connector mark now stores the width already spelled at 12 significant digits, and the
  sketch backends multiply that by their ratio and format again, so an authored width with more than 12
  significant digits writes different bytes: `flowchart LR` with `linkStyle 0 stroke-width:3.123456789012345px`
  in blueprint writes `4.37283950461` against `4.37283950462` at the base, and the certificate's output digest
  follows; 6 of 224 generated renders in five sketched looks. Cross-examination: narrowed; 0 of the 657 real
  diagrams author such a width and the real census found 0 SVG changes in every look, the difference is about
  1e-11 (G1b's passing numeric class), no certificate status changes, and keeping the authored width on the
  mark (spelling at two sites) would make the records equal by convention rather than by construction.
- **Suggested change:** keep the code, record the class (generated widths over 12 significant digits, sketched
  looks, G1b), and scope the "0 SVG changes" claim to real input.
- **Response:** recorded, no code (agreed). The Scene mark keeps the width written at 12 significant digits, so
  the records stay equal by construction; the claim is scoped to 0 SVG changes on real input in every look, and
  generated widths over 12 significant digits in sketched looks (about 1e-11, G1b) are recorded in `e976e131f`'s
  commit message.

### R93-2. Minor. The public viewBox takes a connector's stroke from one of two records, chosen by whether certification was asked

- **Where:** `src/basalt/svg/graph-document.ts` (`connectorPaintReadBounds(node ?? mark.painted, ...)`, about
  385; `singleCubic`, about 461; the writer's copied stroke defaults, about 251 and 288).
- **Claim:** a plain render computes each connector's envelope from the writer's painted stroke, a certify,
  verify, strict or late-read render from the Scene mark; they agree only because the writer repeats the
  Scene constructor's stroke defaults by hand. Reading `painted` at both sites is byte-identical over 217 real
  Flowchart and State diagrams in two looks. Cross-examination: confirmed, narrowed to the stroke (the
  markers are the same objects on both sides; labels and invisible links add no bounds); no input differs
  today; sketched looks never reach this writer.
- **Suggested change:** the envelope always reads `mark.painted`; the Scene mark feeds only the record.
- **Response:** fixed in `e976e131f` (agreed): `connectorPaintReadBounds` and the single-cubic stroke width read
  `mark.painted` on every render; the paragraph about two envelope sources is gone. Frozen digest
  `ef13a3d4f6884726` unchanged; plain against certify byte-identical over 4,592 real renders in 7 looks; complete
  unit suite on the merge shows only the two failures already on `basalt-backend`. Merged as `6919782f5`.

## Round 94 (30 December 2026, about 15:16-15:25 UTC, pre-merge)

Pre-merge round on `e6fffbca2` (`basalt/link-admission`: `6e9dff83e`, `456ab77c7`, `7bc1f84fc`, `e6fffbca2`)
against `f41303290`: decision 111 items 3 and 4. One link-target check (`drawableLinkTarget`) replaces five
per-family scheme checks; parsers keep targets as written; a `LINK_NOT_DRAWN` warning; C4 keeps an HTML
character reference whole in links; Sequence links decided by the same check; serializers write numbers
through `mermaidNumber`, with a writer-reader closure property. Both reviewers found no dangerous scheme the
check passes (case, whitespace, control characters, decimal, hex and named references, Mermaid codes,
`data:`, `vbscript:`, `//host`, backslashes, strict mode, PNG and ASCII paths). Four findings; the two
reviewers' reports of the second overlapped and the integrator confirmed its Gantt case, so no
cross-examination was run. Not merged yet.

### R94-1. Important. Flowchart and Class writers drop a link whose target is empty

- **Where:** `src/agent/flowchart-body.ts` (`if (node.href)`, about 620); `src/agent/class-body.ts` (about 588
  and 644); reachable since `src/parser.ts` and `src/class/parser.ts` keep every target, including `""`.
- **Claim:** `click A href ""` now parses into a typed body with `href: ''`, and the writers test truthiness,
  so serializing or any accepted edit silently removes the statement and its tooltip; the base refused the
  edit. The property excluded empty targets. Introduced.
- **Suggested change:** write the link whenever it is present; remove the property's empty-target filter.
- **Response:** Fixed in `228c77c6a`: the writers test `!== undefined`, so an empty target is written back. Fix-of-fix `e114ae84f`: a spelling Mermaid 12.2.0 rejects (Flowchart `""`, `\"` or unquoted; Gantt single-quoted or unquoted) is drawn and reported `UNSUPPORTED_SYNTAX`. Fix-of-fix `ef18c3f86`: a rename refuses a target Mermaid cannot spell (`mermaidLinkTargetSpelling`).

### R94-2. Important. Verify and the actions sidecar read link targets with their own reader

- **Where:** `src/agent/analyze.ts` (`collectActionRecords`, `collectFlowchartActions`,
  `collectSequenceActions`, `actionRecord`, `firstActionToken`, `looksLikeHref`) against the readers the
  drawing uses (`src/gantt/layout.ts`, `src/parser.ts`, `src/kanban/layout.ts`) and the render cleanup's
  reference decoding (`src/shared/mermaid-cleanup.ts`).
- **Claim:** the one check judges different strings on different surfaces. Gantt
  `click t1 href 'https://example.com'` is drawn with the quotes kept (a broken link) while the sidecar says
  safe, and a single-quoted `javascript:` target is drawn as inert text while verify says not drawn (both
  introduced); a numeric Kanban ticket under an unsafe base URL is reported nowhere (introduced; the base
  reported `INEFFECTIVE_CONFIG`); a reference that decodes to a line break or quote is judged on one reading
  by verify and another by the drawing; an unquoted Flowchart `href docs/page` is sidecar-safe but not drawn
  (already present). The property's carriers all used double quotes and string tickets.
- **Suggested change:** one target reading per family, at its parser or model, which drawing, verify and the
  sidecar consume; a law that the drawn links equal the sidecar's safe records and `LINK_NOT_DRAWN` the
  unsafe ones, over domains that reach these cases.
- **Response:** Fixed in `228c77c6a`: verify, the actions sidecar and the drawing read one drawing parse per family (`parseFlowchartDrawing`, `parseClassDrawing`, `sequence/drawing-source.ts`, `ganttClickTarget`, `kanbanTaskLink`). Fix-of-fix `ef18c3f86`: a double-quoted target is read with no escapes, as Mermaid 12.2.0 reads it (checked against its parser).

### R94-3. Minor. The link check runs at about 12 consumer sites, twice on one value in four families

- **Where:** Kanban `layout.ts` and `renderer.ts`; Sequence `geometry.ts`; Flowchart `positioned-metadata.ts`
  and `basalt/paint/nodes.ts`; Class `positioned.ts` and `paint.ts`.
- **Claim:** each consumer re-decides instead of the link being decided once where it is read. Introduced; no
  user-visible failure beyond R94-2.
- **Suggested change:** decide once with the reading from R94-2; paint applies only the security mode.
- **Response:** Fixed in `228c77c6a`: `drawableLinkTarget` decides once per value, where the drawing reads it; paint applies `linkInMode` only.

### R94-4. Minor. `c4LinkArgument` near-copies `c4DisplayArgument`

- **Where:** `src/c4/parser.ts` (about 157-163 and 179-184).
- **Claim:** the two share the last-match loop and the `$name=` strip and differ only in the final decode;
  `fields.link` is computed and no longer read. Introduced.
- **Suggested change:** one raw-argument reader plus the two decodes; drop the unused reads.
- **Response:** Fixed in `830c3ad32`: one `c4RawArgument` reader serves display and link arguments.

## Round 95 (30 December 2026, about 16:23-16:40 UTC, pre-merge)

Target: `basalt/reference-content` `7b5f3bc94` against `4df8f8b8b`. Both reviewers reported; the
integrator confirmed R95-1 and R95-2 by probe at base and head. No cross-examination: the reports did
not overlap.

### R95-1. Important (introduced). Header-line statements read as the declaration
- **Where:** header admission for Wardley, Railroad, Venn, Use Case, Cynefin, Agentflow, Tree View, Swimlane and C4.
- **Claim:** a statement on the header line is read as part of the declaration, so a character reference there is refused. Mermaid accepts these diagrams, and the base drew them.
- **Response:** Fixed in `a07e96261`: the declaration is found by the family's own detector (`claims`). Six detectors were made strict (flowchart/graph, swimlane, agentflow, xychart, pie, radar-beta). Header sweep: 0 disagreements. Kanban, packet, treemap, ishikawa, block-beta and zenuml header-line statements, and treeView-beta and C4Context header-line titles, are recorded under TRANS-20.

### R95-2. Minor (introduced). Header admission's own header-line finder misses init directives
- **Claim:** the finder does not use `INIT_DIRECTIVE_REGEX`; a separated init close makes it check a line inside the directive.
- **Response:** Fixed in `a07e96261`: one header-line finder, `mermaidHeaderLine(text)`, serves detection and both admission checks, so a multi-line init directive no longer shifts the line.

### R95-3. Minor (present). The Flowchart identifier rule uses `\p{L}`
- **Claim:** Mermaid's UNICODE_TEXT table is older; 521 BMP letters differ, so `add_node` can write IDs Mermaid rejects.
- **Response:** Fixed in `09c169494`: `scripts/generate-flowchart-unicode-text.ts` writes `src/flowchart-unicode-text.json` from the pinned `flow.jison` (and refuses any other commit); an ID Mermaid's lexer rejects makes the typed body opaque and gets a verify warning.

### R95-4. Minor (introduced). Message, divergence row and CHANGELOG out of step
- **Response:** Fixed in `a07e96261` (the `HEADER_WORDS_NOT_TAKEN` message no longer claims the header cannot take the words) and in the branch's docs commits (divergences row rewritten; the CHANGELOG names the `classifyMermaidFamilyFromFirstLine` change).

### R95-5. Minor (design). Three numeric character-reference decoders
- **Response:** Recorded under TRANS-20 (one decoder, `character-references.ts`); no code in this branch.

### R95-6. Minor (introduced). A non-letter ID warning names the wrong line
- **Response:** Fixed in `09c169494`: one walk, `flowchartIdsMermaidRejects`, gives each warning the line of the statement the ID stands in.

## Round 96 (30 December 2026, about 17:52-17:57 UTC, pre-merge)

Target: `basalt/lazy-cert-state` `52cce8226` and `basalt/mcp-certify-key` `e756a8cc9`. Both reviewers
reported no findings. Reviewer B noted that rewriting the wrapper as one pending/done value changes no
behaviour by itself; the fix is removing the hand-clearing of the held certificate at its two callers.


## Round 97 (1 January 2027, about 04:12-04:40 UTC)

Target: basalt-backend `cb28bde26` against `cad37a8b5`: how the four merged branches interact, the
merge resolutions (none: `git show --cc` is empty for all four), and the Swimlane link fix `7bd5d75c4`,
which no round had seen. Five findings; each survived cross-examination, and the integrator confirmed
R97-1 to R97-3 by probe at the head. The fixes merged on the integrator's check as fixes of reviewed work.

### R97-1. Important (introduced). LINK_NOT_DRAWN names a line the author did not write
- **Where:** `src/agent/analyze.ts` `linkNotDrawnWarnings`; `src/agent/verify.ts` adds it unmapped.
- **Claim:** the warning carried the actions sidecar's line (canonical for a typed body, the body line for
  one kept as written) while every other warning in the report names the authored line; a comment, blank
  line or front matter before the link shifts it (Flowchart 3 for 4; C4 2 for 5). Introduced with link
  admission; `7bd5d75c4` extended it to Swimlane and Agentflow.
- **Response:** Fixed in `3f2ed1a6c`: `linkNotDrawnWarnings` maps a body line past the authored wrapper and a
  canonical line through the source map; the sidecar's own `line` convention is unchanged. Six rows
  (typed and kept-as-written, comments, blank lines, front matter) fail at `cb28bde26`.

### R97-2. Minor (introduced). Swimlane and Agentflow miss a link spelling on the header line
- **Claim:** verify's separate spelling walk used Flowchart's statement reader without the families' header
  rewrite, so `swimlane-beta LR; …; click A href https://x.com` was drawn but not reported.
- **Response:** Fixed in `3f2ed1a6c` with R97-3.

### R97-3. Important (introduced). Agentflow's link readers used Flowchart's statement reader
- **Claim:** after `A --> B %% see (notes`, Flowchart's reader joins the next line into the comment's
  statement; the drawing still reads the link there, but verify gave no spelling report and the sidecar
  record and LINK_NOT_DRAWN lost their line. The rule sat at the wrong boundary: a Mermaid-rejection rule
  reached through a special case in verify.
- **Response:** Fixed in `3f2ed1a6c`: the spelling check is one rule in `flowchartUpstreamRejectedSyntaxWarnings`
  (Swimlane reads it through `swimlaneFlowchartSource`) and in `agentflowUnsupportedSyntaxWarnings` over
  Agentflow's own statements; the verify branch and `flowchartLinkSpellingWarnings` are gone, and the
  sidecar reads Agentflow with `coalesceAgentflowLines`. A Flowchart source that fails to parse no longer
  lists a link spelling among its lints: that check was never part of the parse-failure report's history.

### R97-4. Minor (introduced). Agentflow's terminal drawing kept its own copy of the drawing parse
- **Response:** Fixed in `3f2ed1a6c`: `src/ascii/agentflow.ts` reads `parseAgentflowDrawing`.

### R97-5. Minor (present). An optional `link` let a drawing-row producer leave it out
- **Claim:** `RouteNode.link?` let Swimlane's hand-built rows compile without it (CI finding L).
- **Response:** Fixed in `3f2ed1a6c`: `link: string | undefined` is a key every producer writes.

## Round 98 (1 January 2027, about 04:58-05:20 UTC, pre-merge)

Target: `basalt/settle-once` `b40dee42f` against `cb28bde26` (decision 113(4)). Both reviewers found the
atomic `--output` write independently; every finding survived cross-examination.

### R98-1. Important (introduced). The atomic `--output` write breaks writes that worked
- **Where:** `src/cli/index.ts` `writeOutputFile` (temp file and rename).
- **Claim:** a bind-mounted output file (EBUSY) and a writable file in a read-only directory now fail as
  INTERNAL_ERROR, exit 4; the rename also replaces the owner and cuts hard links. Decision 113(4) did not ask
  for atomic output.
- **Response:** Fixed in `47ca006e0`: `--output` is written in place as at the base; only a path naming the
  process's own stdout writes to the stream. A hard-link test (2 links, both names hold the new output) fails
  at `b40dee42f`.

### R98-2. Important (introduced). Terminal output loses its colour under the deadline supervisor
- **Where:** `src/cli/deadline.ts` (child stdout piped); `detectColorMode` reads `process.stdout.isTTY`.
- **Claim:** an interactive `am render --format unicode` draws 0 ANSI escapes with the default deadline, 40
  with
  `--timeout 0` and 40 at the base.
- **Response:** Fixed in `47ca006e0`: the supervisor sets `AM_CLI_STDOUT_TTY=1` for the child only when its
  own stdout is a terminal (and removes an inherited copy otherwise); the CLI's colour detection reads it.
  stdout is still never inherited, so one envelope stands. An interactive unicode render draws 50 escapes with
  the default deadline, as at the base; `NO_COLOR` and piped output draw none.

### R98-3. Minor (introduced). `rasterCancelled` repeats what `superseded` records
- **Where:** `src/browser-preview-client.ts`.
- **Claim:** a second cancel can come only from a repeat invalidate of a superseded operation; a guard on
  `superseded` replaces the fourth implicit boolean (decision 112(5)).
- **Response:** Fixed in `a5326ee8f`: `rasterCancelled` is gone; `invalidate` is guarded by
  `!active.superseded`.

### R98-4. Minor (introduced). The shared preview property never makes a PNG export
- **Where:** `src/__tests__/property-settle-once.test.ts`.
- **Claim:** the raster handshake, where the fixed bug lived, is never generated, so the property passes at
  the
  base; with a weighted png action and one reply per raster it fails at the base in 300 runs.
- **Response:** Fixed in `a5326ee8f`: a weighted `png` action, a fake worker that accepts one reply per
  raster, and a drain loop. At the pinned seed the basalt-backend client fails after 74 cases (`raster reply 1
  not awaited`).

## Round 99 (1 January 2027, about 05:20-05:35 UTC, pre-merge)

Target: `basalt/paint-promotion` `e6478a46c` against `cb28bde26` (the owner's correctness document, P0-1).
Three findings; each survived cross-examination, which narrowed R99-1's severity from critical to important.

### R99-1. Important (introduced). A compound's summary paint was written unresolved
- **Where:** `src/basalt/svg/graph-document.ts` (the compound summary shape, about :261 and :311).
- **Claim:** Basalt's writer wrote a compound's summary paint as recorded, not through the document's
  colour resolver, so a render after verify returned different public SVG from a cold render (a cylinder
  under `{border:'#0000', padding:0}`). Over the real corpus with `{fg:'#0000', line:'#0000'}`, 17 of 656
  diagrams differed.
- **Response:** Fixed in `ebaac552a` with R99-2: shapes and text resolve their fields once on entry through
  the Scene's `writtenShapeFields` and `writtenTextFields`. 0 of 656 differ; three verify-then-render rows
  and the paint property (now with compound sources) fail at `e6478a46c`.

### R99-2. Minor (introduced). Colour resolution was written twice
- **Where:** `src/basalt/svg/graph-document.ts` against `src/scene/marks.ts`.
- **Claim:** Basalt kept its own spellings cache and resolution calls beside the Scene's, which is how
  R99-1's site was missed.
- **Response:** Fixed in `ebaac552a`: one per-document `writtenColours` cache; shapes, semantic paths,
  connectors (invisible links included) and marker paint go through the Scene's functions; both `?? value`
  fallbacks are gone (the resolver is typed to return a string). Basalt's marker-definitions builder
  (`src/basalt/svg/marker-definitions.ts`) still makes its own resolution call; it was outside this finding.

### R99-3. Minor (introduced). Two paint conventions with no open transition
- **Claim:** the Scene adapter keeps unresolved paint while Basalt resolves it, and nothing recorded when
  the old form goes.
- **Response:** Fixed in `ebaac552a`: TODO.md TRANS-21 names the finishing condition and the strict refusal
  that must then render.

## Round 100 (1 January 2027, about 05:20-06:05 UTC)

Target: `basalt/admitted-values` `ad0dcff49` against `cb28bde26`: Gantt dates admitted within the Date
range, the extension parse result read once, and a route behind its own end node (CI finding I). Three
findings; each survived cross-examination. CI machine 2 found R100-1 independently (its finding O). The
fixes merged on the integrator's check as fixes of reviewed work.

### R100-1. Important (present, partly introduced). An extension's failure result was read but not checked
- **Where:** `src/agent/parse.ts`, the extension parse boundary and the parse hook's own catch.
- **Claim:** the failure branch's error list was taken as it came: `error: []` or `{}` gave EMPTY_DIAGRAM
  for a non-empty diagram, `[null]` gave a ParseError with no code, `'oops'` gave four errors, and an
  error whose text cannot be read (a throwing `message` getter, a thrown `Object.create(null)`) still made
  parse and verify throw at all four read sites. CI: 6 of 30 hostile results threw.
- **Response:** Fixed in `ba94a7160`: one reason reader that cannot throw, used in the boundary and the
  hook's catch; the error list is checked inside the boundary (`FAMILY_DESCRIPTOR_CONTRACT`, verify
  `RENDER_FAILED` with origin config) and each error is built from checked fields. 13 of 22 table rows fail
  at `ad0dcff49`.

### R100-2. Minor (introduced). Basalt's hard-record count kept a second copy of the through-node rule
- **Where:** `src/basalt/graph/route/hard-metrics.ts` against `layout-rubric.ts` `edgeThroughNode`.
- **Claim:** after finding I the rubric checks a route's own end nodes, but Basalt's count, which feeds the
  stage-14 allowance, still skipped them, so the two counted a route behind its own source differently.
  No drawing or certificate changed (final certification catches the route).
- **Response:** Fixed in `2a4b8eed6`: both use the exported `routeSegmentThroughNode`; a second equality
  row fails at `ad0dcff49`. 0 of 657 real diagrams change.

### R100-3. Minor (introduced). The extension result's data was walked four times
- **Claim:** admission ran getters on the live value, the snapshot then refused the same accessor,
  re-admitted the copy and froze it; "read once" held only for the outer fields. Not a correctness hazard:
  the re-admission kept changed answers out.
- **Response:** Fixed in `ba94a7160`: `snapshotJsonConfigAdmission` copies during the one budgeted walk,
  reading each property once through its descriptor and freezing as it leaves each container; the
  re-admission is gone. A shared reference inside data is now copied per occurrence, as the budget already
  charged it. The counting-Proxy test reads each property 3 times at `ad0dcff49`, once now.

CI machine 2 on `ad0dcff49`: finding I fixed (43 certified routes behind their own end node, 0 now; every
new refusal a true fault). Where a pass's first attempt now fails certification another attempt may be
chosen, so a layout can be redrawn: 42 of 25,623 real answers differ, on 4 diagrams, all named in the
CHANGELOG. Two generated layouts are redrawn and still uncertified; generated only, so no selection rule.

## Round 101 (1 January 2027, about 07:45-08:05 UTC)

Target: basalt-backend `341752510` against `2a84bac16`: the fix commits of rounds 98-100, merged on the
integrator's check (`ba94a7160`, `2a4b8eed6`, `47ca006e0`, `a5326ee8f`, `ebaac552a`), and the interaction
of the three merged branches. Three findings, all minor; each survived cross-examination and the
integrator's check. Reviewer A also checked hostile extension data, a 652-render paint differential (0 byte
differences), CLI output to `/dev/stdout` and preview cancellation, and found them sound.

### R101-1. Minor (introduced). A public SVG change is not in the CHANGELOG
- **Where:** `src/basalt/svg/graph-document.ts` `shape` (through `writtenShapeFields`); `CHANGELOG.md`.
- **Claim:** `ebaac552a` changes cold public SVG for constructed inputs: a compound shape whose wide stroke
  is drawn in a transparent palette colour no longer counts that stroke as ink. `flowchart LR\n  A[(db)] -->
  B\n  style A stroke-width:40px` with `{border:'transparent'}` drew `-40 -40 399.736452614 211` at
  `2a84bac16` and `0 0 248 130.90625` now. The change is correct, but only the commit message names it; the
  progress log says "digest unchanged", which holds over real input only. (Reviewer A's further claim that a
  render after verify differed at the base did not reproduce: that difference existed only on the paint
  branch before its round 99 fix.)
- **Suggested change:** a CHANGELOG "Fixed" entry; qualify "digest unchanged" as over real input.
- **Response:** Fixed in `312ec1f5c`: a CHANGELOG "Fixed" entry names the transparent-stroke viewBox change
  with its example; the progress log says "digest unchanged over real input".

### R101-2. Minor (introduced). The JSON admission module holds two rules for the same input
- **Where:** `src/shared/json-config-admission.ts` (snapshot visitors :161-227, validate visitors :288-336);
  `src/render-contract.ts:1490` `boundedImmutableJsonSnapshot` (a registered family's `normalizeRequest`
  result, :1197).
- **Claim:** `ba94a7160` moved the descriptor-reading copy into the shared module beside the existing
  validate visitors instead of replacing them. A getter, a symbol key, a non-enumerable property and a custom
  array property are accepted by `validateJsonConfigAdmission` and refused by `snapshotJsonConfigAdmission`;
  a third walker accepts them for `normalizeRequest`. No current validate caller sees a live caller graph, so
  there is no check-then-use hole: this is duplication, not a correctness fault.
- **Suggested change:** one visitor pair (the descriptor-reading one), with validate-only callers discarding
  the copy; move `normalizeRequest` onto it or record the third walker under "Open transitions".
- **Response:** Fixed in `8684a91b4`: `walkJsonConfig` is the one walk with one per-property rule, reading
  each container through its own descriptors, so validate and snapshot refuse the same values; the copy is a
  sink in `src/shared/json-config-snapshot.ts`, which only the agent's parse boundary loads, so the browser
  core drops it (shared core 175,301 to 175,154 B gzip; still about 275 B above `2a84bac16`, since the one
  rule lives there). `validateSerializableRenderOptions` now reports a getter or hidden property, which plain
  JSON cannot carry (CHANGELOG "Changed"); rendering still accepts them. `boundedImmutableJsonSnapshot` stays,
  recorded as TRANS-22.

### R101-3. Minor (partly introduced). Basalt's writer still resolves paint on more than one path
- **Where:** `src/basalt/svg/marker-definitions.ts:64`; `src/scene/marks.ts:218` (`resolvedMarkers`),
  `:182` (`writtenShapeFields`); `src/basalt/svg/graph-document.ts` `shape` and `defined`.
- **Claim:** marker bytes still resolve with `colors.attribute(source) ?? source`, whose fallback never runs
  (present at the base); `defined()` passes already-written markers to `writtenConnectorFields`, which
  re-resolves each to itself through a nested WeakMap; `shape()` runs all of `writtenShapeFields` for its
  colours, rounding geometry that `geometryPiece` rounds again and a transform half that cannot run. No
  output effect; negligible cost.
- **Suggested change:** `shape()` resolves only its paint and child paints with `writtenPaint`; written
  markers pass straight through; `buildMarker` uses the shared colour function; drop `?? source`.
- **Response:** Fixed in `05a48af2e` (behaviour-preserving): `shape()` resolves only its paint; written
  markers reach the connector unchanged; `buildMarker` resolves through `writtenColours`, and `?? source` is
  gone. `resolvedMarkers` stays for the direct writer.

**Fix-of-fix (CI finding P, introduced by `8684a91b4`).** With the stricter own-data rule, verify refused a
`mermaidConfig` carrying a non-enumerable property, a getter or a symbol key (for example a compiled
module's `__esModule`), which every render draws: the render admits a copy of its options first, while verify
handed the caller's object to the admission walk. Fixed in `3ea89a92b`: verify admits the options once with
the render's own first step (`admitRenderOptions`) and everything in verify, including the render it makes,
reads that copy. The rule is unchanged. Every other caller of the walk receives parser output, JSON or an
existing copy. An 8-row table at verify's boundary fails at `f5f13e9b1` and passes at the fix.

## Round 102 (1 January 2027, about 08:10-08:40 UTC, pre-merge)

Target: `basalt/reference-reading` `bde503a44` (TRANS-20's first group: gitGraph, Timeline, XYChart, Gantt,
Block and ER read the authored lines; CI findings J, K, M1, M1b and the Flowchart `&#32;` node) against its
merge base. Five findings survived cross-examination and the integrator's check; the lane fixed them before
merge.

### R102-1. Important (introduced). gitGraph's writer put raw terminal controls into the source
- **Where:** the gitGraph writer (commit messages, tags, branch names).
- **Claim:** a reference such as `&#27;` was decoded into the typed body and written back raw, so
  `am format` printed `ESC[2J` to the terminal.
- **Response:** Fixed in `e1ce5897c`: every writer of the group writes a remaining control character back
  as `&#N;` as its last step (gitGraph, Timeline, XY, Gantt, ER text and attributes, Class link text);
  `am format` now writes `&#27;`.

### R102-2. Important (introduced). A control-character reference refused the diagram
- **Where:** Block, XYChart, Timeline and Gantt task readers.
- **Claim:** `&#9;` or `&#10;` in a label made the family refuse the whole diagram, where the meaning is
  clear; ER had lost its line break for `&#10;`.
- **Response:** Fixed in `e1ce5897c`: one rule in `src/shared/character-references.ts`. A tab displays as
  a space; `&#10;` and `&#13;` read as a line break where the field allows one and as a space elsewhere;
  any other control displays as `?`, a noncharacter as U+FFFD; nothing is refused. NUL stays raw, since
  `&#0;` reads back as U+FFFD (`b5671173e`).

### R102-3. Minor (introduced). Five reference readers instead of one
- **Where:** ER's token and name patterns, Block's decoder, Gantt's separator pattern,
  `startsCharacterReference`, and the gitGraph and Timeline drawing hooks.
- **Claim:** each family recognised references its own way, so they disagreed on `&foo;` and on where
  a reference ends; two hooks duplicated `authoredFamilySource`.
- **Response:** Fixed in `e1ce5897c`: every reader goes through `characterReferenceAt`; the hooks call
  `authoredFamilySource` once. ER keeps a bare name only when each `&` starts a reference it can read,
  so `A&foo;B` is refused, as Mermaid refuses it.

### R102-4. Minor (introduced). ER verify reported a kept attribute as dropped
- **Where:** `portableErAttributeText`.
- **Claim:** an attribute holding a reference (`varchar&#40;10&#41;`) was drawn but reported as
  CONTENT_DROPPED.
- **Response:** Fixed in `445af7070`: the attribute is kept exactly as written.

### R102-5. Important (already present). A click target holding `&quot;` was dropped silently
- **Where:** Flowchart, Class and Gantt link readers.
- **Claim:** the decoded `"` ended the target early and the link vanished without a warning.
- **Response:** Fixed in `a8b60d5ce`: the target's bounds are found in the authored text and then decoded
  with the shared reader; a target the safety check refuses reports LINK_NOT_DRAWN; the Class writer
  writes `"` and controls in a target back as references. Still open, present at the base: a `&#10;` in a
  Class link target splits the statement, because Class reads the decoded view (TRANS-20's next group).

## Round 103 (1 January 2027, about 08:55-09:10 UTC, pre-merge)

Target: `basalt/codemode-reuse` `bff8eac33` against `db1fd96bb` (decision 113(6)). Reviewer A found nothing
wrong: 528 asked layouts against cold calls across 33 families (byte-identical, 396 hits), 357 cases with
options changed between verify and layout (0 differences), a real check that runs out of its allowance,
strict, debug, hosted, refusal and mutation. Reviewer B's two design findings survived cross-examination;
the integrator fixed them before merge.

### R103-1. Minor (introduced). The layout cache carried the request's ask in its key
- **Where:** `src/output-cache.ts` `layoutOutputKey`, `cachedLayoutOutput`, `retainLayoutOutput`;
  `src/agent/family-layouts.ts` `finishedFamilyLayout`.
- **Claim:** a frozen `{ entry, certified }` key was threaded through three signatures, one of which
  discarded the flag, and the output cache read the ambient ask only to fill it; the graphical cache makes
  the same decision with a string key at its call site. `certified` meant "asked".
- **Response:** Fixed in `f3f9a0725`: the key is the entry string; `finishedFamilyLayout` reads the ask once
  and passes it to `cachedLayoutOutput`, and an asked miss keeps nothing. Ignoring the ask fails 3 tests.

### R103-2. Minor (introduced). A complete proof was tested by rebuilding the certificate
- **Where:** `src/output-cache.ts` (`certificationWithoutEmissionCharge(...) !== undefined`);
  `src/__tests__/output-cache.test.ts`, the "incomplete proof" row.
- **Claim:** the check built a new certificate for every kept Flowchart and State certificate, and the
  test stubbed that export process-wide instead of using a real exhausted proof.
- **Response:** Fixed in `f3f9a0725`: `certificationProofComplete` in `paint-certification.ts`; the row uses a
  mindmap of 1,000 children, whose check runs out of its allowance: the asked layout misses and lays out
  once, and a plain call after it is still served. Dropping the completeness test fails the row.

## Round 106 (1 January 2027, about 13:35-13:45 UTC, post-merge)

Target: `b7ae54c8f` against `341752510`, the fix commits merged on the integrator's check without a round
(`8684a91b4`, `3ea89a92b`, `05a48af2e`, `3f3e8665b`, `8e6dc3171` with `f3f9a0725`, `6fb46b975`). Reviewer A
found nothing wrong: 657 real diagrams in two option sets give identical SVG cold, warm and after verify at
both revisions (1,314 rows); 22 hostile RenderOptions get the same answer from render and verify; entity
diagrams drawn through the lazy bundle match the source build. Reviewer B's two design findings survived.

### R106-1. Important (introduced by `8684a91b4`). Two admission rules for one caller value
- **Where:** `src/shared/json-config-admission.ts` `walkJsonConfig` (descriptor reads, refuses accessors,
  hidden and symbol properties); `src/render-contract.ts` `admitRenderOptionsInput` and
  `boundedImmutableJsonSnapshot` (ordinary reads); `validateSerializableRenderOptions`.
- **Claim:** the render admits caller options with ordinary reads, as §4.5 states, while validation applies
  the stricter descriptor rule, so `validateSerializableRenderOptions` refuses a `mermaidConfig` that SVG,
  ASCII, layout and verify all draw (CI finding P was the first case). The render also re-walked its own
  admitted copy five times per render.
- **Response:** Second half fixed in `8b50b0adc`: render options are admitted once and the copy's type
  (`JsonConfigAdmitted`) records it, so style preparation, the option schema, source normalisation and
  frontmatter take it without walking (5 walks over `themeVariables` per cold render to 2; the one kept
  checks the merged source and caller config, whose size each part alone does not bound). Which rule
  admission uses (ordinary reads everywhere, or descriptor reads for registered-family parse results as
  PR #646 chose) is an owner decision, pending.

### R106-2. Minor (introduced by `3f3e8665b`). A "frozen by me" brand on the shared uncertified receipt
- **Where:** `src/layout/uncertified-layout.ts` (`FROZEN_UNCERTIFIED`, `frozenUncertifiedLayout`).
- **Claim:** sharing the receipt between cache hits used a WeakSet brand, the branded-snapshot pattern §4.5
  removes; none of its four producers mutates it after building.
- **Response:** Fixed in `1b970108b`: one constructor, `uncertifiedLayoutReceipt`, returns it frozen; all
  four producers use it and every receipt shares it by reference; the brand is deleted. A deep walk over the
  receipts of every uncertified real diagram (beautiful-mermaid#25) finds nothing unfrozen.

## Round 107 (1 January 2027, about 15:20-15:40 UTC, pre-merge)

Target: `basalt/ci-hygiene` `c96f790c2` (the stale browser admission table, payload measurement of main, a
colonless `accTitle`/`accDescr` on the header line, the `ws` advisories) and `basalt/class-marker-gap`
`dafe6467b` (the Class layer gap holds both ends' markers plus a visible shaft), merged together onto
`a81493227`. Reviewer A found nothing wrong: about 110 header-line inputs differ from the base only where
the base refused and the head reads with the `accessibility_missing_colon` warning, and 21 header forms by
14 statements agree with the own-line form; about 1,700 Class renders in 17 looks down to `layerSpacing: 0`
draw no `MARKER_OCCLUDED` (the base failed certification in 30 at 0); the default look is byte-identical.
One behaviour change was judged a fix, not a defect: a Mindmap with its root on the header line and a
colonless `accTitle X` below it now draws `accTitle X` as a child node, as the own-line form, the render
reader and Mermaid do.

### R107-1. Minor (introduced by `dafe6467b`). The Class layer-gap change had no CHANGELOG entry
- **Where:** `src/basalt/families/class/place.ts` (`terminalDemands`, the `layerSpacing` floor);
  `docs/design/families/class.md`; `src/__tests__/basalt-class-paint.test.ts`.
- **Claim:** public SVG changes for Class in looks that scale markers, and an explicit `layerSpacing`
  below the markers' painted depth is widened, with no CHANGELOG entry. The design note said the two heads
  stand 82px apart (the classes do; the heads stand one shaft apart), and a test comment still described
  the old two-headed fixture.
- **Response:** Fixed in `797f70a64`: a CHANGELOG "Fixed" entry, the design note and the comment corrected.

## Round 105 (1 January 2027, about 13:00-13:30 UTC, pre-merge)

Target: `basalt/reference-reading-2` `4d1701359` (TRANS-20's second group: Class, Radar, Quadrant and
Requirement read character references through the one reader; CI finding Q and the writer fixes) against
`b7ae54c8f`. All 657 real diagrams were unchanged on both sides. Both reviewers found R105-1; the integrator
reproduced R105-1, R105-3 and R105-5. CI machine 2's sweep of the same head added four writer breaks (R, S,
T, U: a reference-spelled `<br>` or `%%` written back raw, a Class note's named reference escaped on
writing, and two forms Mermaid 12.2.0 accepts written as source it rejects), fixed in the same commit.

### R105-1. Important (introduced by `8ed8c116e`). Authored marker-shaped text is read as a character
- **Where:** `src/shared/character-references.ts` (the marker alphabet and its inverse).
- **Claim:** text an author writes in the reader's internal marker spelling, such as `xﬂ¤41¶ßy`, is
  projected as the character it encodes, so the drawing shows `xAy`.
- **Response:** Fixed in `29312735d`: `markCharacterReferences` owns the alphabet, escapes an authored
  opener and returns its offset map; `projectCharacterReferenceMarkers` is the only inverse. An exhaustive
  check over short strings and one render row per family fail at the base.

### R105-2. Important (introduced by `8ed8c116e`). Class projects markers at several layers
- **Where:** `projectClassMarkers` in the Class parser and analyser.
- **Claim:** Class fields were marked and projected at more than one layer, so a field could be shown twice
  or marked again; `note for A&#66;` attached to class `AB` instead of being refused.
- **Response:** Fixed in `29312735d`: `projectClassMarkers` is deleted, each field is shown once where the
  drawing's grammar finishes reading it, and a note target holding a reference is refused, as a relation
  end is.

### R105-3. Important (present before). Class notes decode references with another reader
- **Where:** the Class parser's note reading and `class-body.ts` (`decodeXML`).
- **Claim:** notes did not use the one reader, so a named reference outside XML's five read differently in
  a note than elsewhere, and the writer escaped it (CI machine 2's S).
- **Response:** Fixed in `29312735d`: notes use the one reader and hold the text they show; the `entities`
  import is gone from the Class parser.

### R105-4. Important (introduced by `8ed8c116e`). False CONTENT_DROPPED blocks edits
- **Where:** `src/agent/facts.ts` (`factsClass`), Quadrant's unquoted text.
- **Claim:** a Class relation label or Quadrant text holding a named reference reported
  CONTENT_DROPPED_ON_ROUNDTRIP although nothing was lost, which blocked `applyOps`, and no
  UNSUPPORTED_SYNTAX said Mermaid reads the reference differently.
- **Response:** Fixed in `29312735d`: facts compare shown text; named references warn
  `class_relation_label_named_reference` or `quadrant_unquoted_text`.

### R105-5. Minor (introduced by `8ed8c116e`). Radar accessibility text is escaped twice
- **Where:** the Radar parser's `accTitle`/`accDescr`.
- **Claim:** `accTitle: A &amp; B` drew `A &amp;amp; B` in the SVG title.
- **Response:** Fixed in `29312735d`: Radar stores the shown text, decoded once.

CI machine 2 on the fixed head `afad11a39`: R to U and round 105's findings pass; 0 sources Mermaid accepts
whose written form it rejects (3 before); 0 raw controls in SVG (130 at the base); the 657 real diagrams are
identical in SVG, ASCII, typed body, written source and verify. Left for a follow-up: a space beside an
encoded line break in Radar and Quadrant titles (4 generated sources, verify warns); Requirement
`element E2&#32;{` now refused (Mermaid accepts it); Quadrant terminal text one space short after writing;
a typed Class relation label and one Block label change spelling on a round trip; an authored `ﬂ°°65¶ß`
decodes differently across families, and in Sequence its written source draws another text without a
warning.

## Round 108 (1 January 2027, about 19:00-19:10 UTC)

Target: pre-merge `basalt/batch-default` (one `am batch` process as the documented default for automated
workflows; batch verify reports the codes `am verify` reports), merged onto `9f587cc56`; and post-merge the
fix commits merged without a round (`1b970108b`, `8b50b0adc`, `29312735d`) against `b7ae54c8f`. The
documented CI recipe was run on trees with broken, empty, CRLF, non-ASCII, tab-named and unknown-header
files and fails the job naming each file; MCP verify and preview are unchanged for every input tried; the
receipt freezing and admit-once changes were judged sound. Pre-merge findings are logged with the merge.

### R108-1. Blocker (introduced by `29312735d`). Class text reads a marker that an entity code produced
- **Where:** `src/class/text.ts` (`decodeClassText`, the display plan); the throw in `markerValue`,
  `src/shared/character-references.ts`.
- **Claim:** Class text now decodes Mermaid entity codes before projecting markers, so `#64258;` (the
  marker opener) followed by authored `¤…¶ß` is projected as a reference after marking. `class A["#64258;¤41¶ß"]`
  draws `A` (Mermaid and `b7ae54c8f` show the literal), in labels, notes, relation labels, cardinalities and
  annotations; `note "#64258;¤110000¶ß"` throws a RangeError from render and from `verifyMermaid`, and
  `am verify`/`am render` exit 4.
- **Evidence:** reproduced by the integrator at `9f587cc56`; absent at `b7ae54c8f`.
- **Suggested change:** read entity codes and markers in one left-to-right pass, so text one reading
  produces is never scanned by the other; `markerValue` reports instead of throwing.
- **How to confirm:** label, note and relation-label rows with the literal shown and no throw or
  `INTERNAL_ERROR`, failing at `9f587cc56`.
- **Response:** Fixed in `cc179a443`: Class, Gantt, Timeline, XYChart and Class annotations read entity codes
  and markers in one left-to-right pass; `markerValue` shows U+FFFD instead of throwing (12 rows red at
  `9f587cc56`). Timeline accessibility text was missed; CI machine 2 found it (see round 109's follow-up).

### R108-2. Important (introduced by `c921ad179`, pre-merge). Batch verify parses every source twice
- **Where:** the batch verify line in `src/cli/index.ts`; `verifySummaryPayload` in
  `src/mcp/source-tools.ts` (already twice before the change).
- **Claim:** the classification that made batch and per-file verify agree added a second full parse after
  verify's own, about 13% of a verify line on the real diagrams, on the path the new docs name as fast.
- **Response:** Fixed in `320b15a67`: `verifyParsedSource` takes the source with the parse already done;
  batch verify and `verifySummaryPayload` classify one parse and hand it on (2 parses to 1; output identical
  over 667 sources; 11% faster in one process).

### R108-3. Important (documentation introduced by `729f86222`, pre-merge). Batch SVG ids depend on line
- **Where:** the batch render `idPrefix` in `src/cli/index.ts`; the new batch docs.
- **Claim:** batch SVG ids are prefixed `d<line>-` even when the caller names a prefix, so the same diagram
  gives different bytes at different positions, and a CI job writing SVG files through the documented
  recipe would rewrite every later file when one is added.
- **Response:** Fixed in `3022482ee`: a caller's `idPrefix` is used as given (without one, ids stay
  namespaced by line for one page); the docs say workflows writing one SVG per file pass a prefix, and the
  recipe derives one from the path. CI machine 2 then found the render recipe left a `null` file and stopped
  at a broken diagram; fixed in `e436b5655`.

## Round 109 (1 January 2027, about 20:20-20:40 UTC)

Target: pre-merge `basalt/reference-reading-3` `cc179a443` against `9f587cc56`: the one-pass readers
(R108-1) and the eight follow-up gaps of round 105. Both reviewers judged sound the one-pass readers in 19
families, the crash fix, space and line-break writing, Quadrant `%%` handling, and terminal text matching
the SVG. Seven proposals; five kept after merging duplicates, all fixed in `6c840bac7`.

### R109-1. Important (introduced). A node named `accDescr` is written in a form Mermaid rejects
- **Where:** `src/agent/flowchart-body.ts` (`lineDeclaration`).
- **Claim:** `accDescr & accDescr{x}` is a parse error in Mermaid 12.2.0 (the lexer reads `accDescr{`
  anywhere), and a typed add_node the base refused was now accepted and written that way.
- **Response:** Fixed in `6c840bac7`: written `accDescr@{ shape: diam, label: "x" }` wherever declared; a
  shape with no such name keeps the base's refusal; Agentflow keeps its `&` form (no Mermaid reader).

### R109-2. Important (introduced). Class relation labels lose edge whitespace on any edit
- **Where:** the shown-text writer for Class relation labels.
- **Claim:** `A --> B : &nbsp;x` plus any edit wrote `x`; controls were written raw.
- **Response:** Fixed in `6c840bac7`: `writeShownClassText` writes trimmed edge white space as numeric
  references and applies the control rule (6 rows).

### R109-3. Important. Class members still read twice, and the escaped form leaked
- **Where:** `memberFieldText`, `memberToString`, Class paint, `parseClassDiagram`.
- **Claim:** members were escaped for a second reading with a 48-character lookahead (a longer code was
  misread), and `~T~` appeared as `#126;T#126;` in `data-id` and the public parse.
- **Response:** Fixed in `6c840bac7`: members held marked and read once with `showClassText`;
  `memberFieldText` deleted; hosts read members shown (`+x#59;y` is named `x;y`, in the CHANGELOG).

### R109-4. Minor. XYChart unquoted text not marked
- **Response:** Fixed in `6c840bac7`: marked once; unquoted `#35;` reads as a code, as quoted text does.

### R109-5. Minor. Leftovers
- **Response:** Fixed in `6c840bac7`: the XYChart terminal takes rows only; `fromEntityMarkers` moved to
  the test and eval helpers.

**Follow-up found by CI machine 2 on `6c840bac7` (present at `9f587cc56`, not introduced):** Timeline
`accTitle`/`accDescr` are not on the one-pass reader and are written so `R&amp;D` reads back `R&amp;amp;D`;
a State transition label `R&amp;D` is written `R&amp#59;D` on any edit. Assigned to
`basalt/reference-reading-4`.

## Round 111 (1 January 2027, about 22:00-22:20 UTC)

Target: pre-merge `basalt/cli-exit-drain` `e4b4f19ec` against `6dddf5b2e`: a failing command's answer
drains before exit (`process.exitCode`), and stdin is tested with `tty.isatty(0)` so the published Node `am`
reads a slow pipe. Four proposals, all kept, all fixed in `0b0720ace`.

### R111-1. Important (introduced). An early-closing reader made `am` exit 1 with a broken-pipe trace
- **Where:** `src/cli/run-entrypoint.ts`.
- **Claim:** with output drained instead of cut by `process.exit`, `am render big.mmd | head` now met
  EPIPE on stdout and crashed with status 1, losing the command's own exit code.
- **Response:** Fixed in `0b0720ace`: EPIPE and `ERR_STREAM_DESTROYED` on stdout are ignored; the
  command keeps its exit code. CI machine 2 then found `am render --watch | head` never ended (the crash had
  been its only exit); fixed in `3af9b1894`: watch writing to stdout closes its watcher once its reader is
  gone. CI machine 2: 495 early-close runs and 12 watch cases on Node, Bun and the binary pass.

### R111-2. Important. The published Node entry was untested
- **Response:** Fixed in `0b0720ace`: a Node build of `am-bin.ts` runs the rows (whole failing answer,
  early reader keeps its exit code, slow pipe read whole); each fix reverted turns its own rows red.

### R111-3. Minor. Two terminal checks
- **Response:** Fixed in `0b0720ace`: one `stdinIsTerminal()` used by `readSourceArg` and `cmdBatch`.

### R111-4. Minor. The slow-pipe row did not pause long enough to prove the fix
- **Response:** Fixed in `0b0720ace`: the pipe pauses 1.5 s with `--timeout 0`, and the row checks the
  summary content.

## Round 112 (1 January 2027, about 22:40 UTC)

Target: pre-merge `basalt/one-admission` `941d80356` against `6dddf5b2e`: decision 116's one admission
walk. Both reviewers judged sound: output identical for 351 corpus diagrams x 4 option sets, cold and warm;
each Proxy field read once by render, verify and validate; every value refusal kept; admission about 0% of
render time. Seven proposals, five kept after merging duplicates, all fixed in `a73662cdc` and `896753aea`.

### R112-1. Important (introduced). A second admission walk still took caller settings
- **Where:** `snapshotDeclarativeStyleValue` (`src/shared/declarative-style.ts`), used by the async render
  entry, `registerStyle`, the resolved async style and ZenUML style.
- **Claim:** sync and async disagreed where the base agreed (a namespace drew sync and was refused async; a
  class instance the reverse; a throwing getter reported sync, raw async); ZenUML could keep the caller's
  object uncopied.
- **Response:** Fixed in `a73662cdc`: the old walk is deleted and every surface uses the one walk; the
  admission table (11 inputs x 8 surfaces) fails in 24 cells at `941d80356`. `896753aea` moved the walk to
  its own leaf module (initial gzip 8,548 -> 8,010 B).

### R112-2. Minor (introduced). Render refused class-instance options the base drew
- **Response:** Fixed in `a73662cdc`: at the root any object's own enumerable fields are the options;
  nested values keep the value refusals; the CHANGELOG and `docs/api-advanced.md` say so.

### R112-3. Minor (introduced). A family normalizer's bad result was blamed on the caller
- **Response:** Fixed in `a73662cdc`: a `TypeError` with origin `engine` and `INTERNAL_ERROR`, as before;
  the docs sentence now limits `FAMILY_DESCRIPTOR_CONTRACT` to `body.data`.

### R112-4. Minor (introduced). Any object faking a `Module` tag passed as a namespace
- **Response:** Fixed in `a73662cdc`: a namespace's prototype must be null or have a null prototype; a
  tagged class instance, Map or Date is refused below the root.

### R112-5. Minor. Each kept copy was recorded in two registries
- **Response:** Fixed in `a73662cdc`: one record (`ADMITTED_COPIES`, kept copies only); `brandSnapshot`
  deleted; digest unchanged.
