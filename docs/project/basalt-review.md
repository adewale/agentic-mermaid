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

Response: **In progress.** `49fbdac98` joins incremental kind/role buckets, actual write/undo updates, logical rows, ordered deduplicated hits and cached metadata. The rounding fallback remains. Joined focused checks pass: 94 tests, 52,164 assertions. At clean `19573724f`, public 656/656 in two styles and ordinary 217×2×3-runtime receipts/events/revisions are exact prior `5ac`. Core/repository checks pass. At `06cc981cc`, core/index is 11.83% sampled flowchart50 self and contract-lanes 7.21%. Index195/501 timings are within noise (0.997/1.067); the under-3% target and isolated index benefit remain unestablished. `33bfdfe5e` deduplicates cell rows before bounds testing; `97f85bf71` removes obsolete point-projection maps after auditing real writes. Two diagnostic inputs perform 20.8%/11.7% fewer bounds tests with the same hits; full97/975 replay stays exact. No later timing claim. Marker-peer dependency invalidation is under a bounded read-only diagnosis.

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

Response: **Partly fixed; final input retirement pending.** `9f3a110cd` and `178d0a567` remove repeated recipe checks and marker copies, split genuine responsibilities, and replace budget-only walks with decision11 Phase A charges. Original atomic reservation order, exhaustion/uncertainty and resource equality remain; actual surface safety moves to emission. Eleven component comparisons and full178 replay preserve receipts. Read-only integration review found no concrete defect in the admitted programme. The positioned-only production adapter is being retired with genuine route/slab test migrations; no speed/size target is claimed yet.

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
