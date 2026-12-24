# Project Backlog

`TODO.md` is the canonical owner-facing inventory of unfinished work, owner
decisions, blocked observations, and evidence-triggered watch items. Explicitly
status-marked landing/completion evidence lives under `docs/project/archive/`;
current capabilities live in `docs/features.md` and generated registry
surfaces. IDs are stable names, not ordering.

Status legend: `todo` | `blocked` | `owner-decision` | `parked`.

Reconciliation updated on 2026-10-25 against merged code and current issue
dispositions; [completed and retired entries](docs/project/archive/backlog-reconciliation-2026-10-25.md)
retain their evidence. Candidate implementation does not establish merge,
publication or deployment; a closed issue is not completion evidence when its
acceptance conditions still fail. Plans supply design context, never additional
queues. Retired IDs are not reused.
Completed publication and production verification are recorded in the
[release record](docs/project/archive/releases.md), including retired release
and agent-workflow tasks. AGENT-1 consolidation is delivered in 0.5.6;
AGENT-2 is deferred past 0.6.0.
CONS-43 is retired: `src/layout/passes/index.ts` contains only re-exports;
cohesive implementations already live in their owning pass modules. Further
route-contract extraction preserves the existing pipeline manifest and order.

## Release / owner decisions

- [ ] **PERF-1 — Close the remaining measured performance gaps**
  (`todo`, owner requested 2026-10-22). PRs #467 and #468 merged. Their
  [campaign report](docs/project/archive/performance-campaign-2026-10-22.md),
  [recommendation crosswalk](docs/project/archive/performance-campaign-2026-10-22-crosswalk.md)
  and [follow-up report](docs/project/archive/performance-followup-2026-10-23.md)
  retain their measured revisions, rejected trials and mixed timing/memory
  results. Later performance work also landed in #433, #479, #480, #495 and
  #496; those merges do not establish current release qualification or general
  superiority over peers. Finish the current candidate's semantic, peer,
  tail-latency and allocation comparisons, qualify the SVG-number conversion
  follow-up to #505. The #449 owned graph backend this item once targeted for
  **0.6.0** was removed on 17 November 2026 (`c6fb360c`); its records are in
  [the archive](docs/project/archive/pr449-owned-layout/README.md). The rejected
  direct-drawing paint-recorder rewrite and blocked renderer-lifetime prototype
  are not shipped improvements. Production
  SVG-only distribution remains unimplemented. Renderer-lifetime controls still
  need qualification within the payload caps; broader geometry reuse requires
  explicit geometry/proof ownership. Keep the
  [campaign preservation contract](docs/design/system/performance-campaign.md).

- [ ] **PERF-2 — Basalt: one end-to-end rendering pipeline for every family**
  (`todo`, owner approved the plan's direction 2026-12-21). The
  [plan](docs/project/basalt-backend-plan.md) states the contract, the Trident
  baseline procedure against Mermaid 12 and 13, Pele, Beautiful Mermaid and
  Zombie Mermaid, the gates and the sub-agent lanes. Implementation started:
  exact geometry/identity storage, transactional rollback, a provisional spatial
  index, the measured-text table and the real-input oracle are in place. The
  rectangle/prepared-text leaves, complete packet backend documents and a bounded
  graph document writer with classic diamonds, source-compatible unconnected
  viewport finishing, and an observer-free constructor for empty/flat unconnected
  plain/rounded requests are in place. Direct graph placement and the complete
  nineteen-stage ordinary route pipeline match the observed reference corpus.
  Ordinary final output and warm Swimlane have qualified slices; cold Swimlane,
  complete paint/budget qualification, family gates, performance, remaining ports
  and all cutovers remain unfinished.
  [Progress and resume instructions](docs/project/basalt-progress.md)
  record landed evidence; lane `STATUS.md` files record work in progress.
  Owner decisions: no tracking issue on this one occasion, so this entry is
  the record; the parallel-agent limit is raised to six writers for the
  family waves of this work only; parity with Mermaid 13 is the ideal and
  accumulated smaller improvements are acceptable, so each cutover must be
  faster than what it replaces; Phase A must reproduce today's geometry
  exactly. Trident §5.1 prerequisites are implemented on `basalt/baseline`;
  the isolated Basalt collector is pinned and reviewed. Node, browser and terminal
  observations are retained with A/A noise; full baseline/correctness qualification
  remains open. The exact original archive's partial Fidelity view review is
  admitted, and a fresh functional collection is retained with its failures,
  unsupported operations and adapter gaps.
  Work lands on `basalt-backend`;
  each family still on the old path is listed under "Open transitions" from
  its first cutover until the old path is deleted.

- [ ] **DEC-6 — Decide the hosted `execute` boundary from usage evidence**
  (`owner-decision`, [#204](https://github.com/adewale/agentic-mermaid/issues/204)).
  Compare hosted direct tools, hosted Code Mode and local Code Mode for real
  tasks, demand, cost and compatibility before deciding retain/gate/remove.
  This does not authorize removing the tool. Keep SEC-4 relevant to every
  compute-capable route retained publicly.
- [ ] **DEC-1 — Get one real external consumer** (`todo`). Validate
  `agentic-mermaid/agent`, `am`, or `agentic-mermaid-mcp` in a real agent,
  TUI, CI gate, or editor integration outside this repo.
- [ ] **DEC-4 — Establish Google and Bing search visibility**
  (`owner-decision`). In ownership-verified Google Search Console and Bing
  Webmaster Tools, submit `https://agentic-mermaid.dev/sitemap.xml`, request
  indexing for the homepage and core docs, and monitor coverage plus exact-name
  queries for "Agentic Mermaid" and "agentic-mermaid". Fix crawl/canonical
  findings before pursuing relevant external references and backlinks; do not
  manufacture low-quality links. These consoles require a signed-in owner and
  the anonymous sitemap ping endpoints are retired, so this cannot be automated
  in the repo.
- [ ] **DEC-5 — Finish Cloudflare's managed `robots.txt` policy**
  (`owner-decision`). Production serves Cloudflare's managed content-signals
  file in preference to a repository asset. In **Manage robots.txt**, choose the
  intended crawler/content-signals policy, preserve access for the public pages
  meant to be indexed, and add
  `Sitemap: https://agentic-mermaid.dev/sitemap.xml`. Then verify the live body
  and status with `curl` and both search consoles. The repo deliberately ships
  no competing `robots.txt`, so the dashboard remains the single source.
- [ ] **WEB-2 — Ratchet public-site payloads after measured reductions** (`todo`).
  Follow [`docs/project/website-payload-plan.md`](docs/project/website-payload-plan.md):
  reproducible Inter delivery and retryable standalone/deferred Examples are
  complete. Next, produce the editor composition report and split only if
  optional cold-feature boundaries clear the documented 20% checkpoint. The initial
  request graphs and raw/gzip/Brotli ceilings are executable authorities; ratchet
  the affected route after each reduction and retain cold/warm Chromium transfer
  evidence without promoting network timing to a source gate.
## Security backlog

- [ ] **SEC-4 — Implement and drill hosted MCP abuse controls** (`todo`; the
  outer WAF covers both compute-capable POST routes, while the application
  controls and production game day remain unfinished).
  Execute the bounded admission,
  payload-proportional CPU, per-item rate/fan-out, concurrency, disable-gate,
  and redacted-observability contract in
  `docs/project/mcp-abuse-controls-plan.md`. That document provides threat-model
  and acceptance detail; this ID is the sole backlog owner. Do not add durable
  coordination or metering infrastructure without observed demand.


## Ready build backlog

- [ ] **AGENT-2 — Reduce library import decisions** (`todo`, owner requested
  2026-10-27; deferred to 0.6.0 by the owner on 2026-10-29, and past 0.6.0 on
  2026-12-06 so that release carries only the announced default changes). Recommend one
  portable agent entry for parsing,
  typed editing, verification and rendering, including resolved-scene parity;
  make native PNG an explicit runtime-specific addition. Preserve existing
  import paths and aliases. Reuse the current entries rather than adding another
  SDK layer, and verify shipped declarations/runtime behavior in Node, Bun,
  browsers and Workers before changing the recommendation.
- [ ] **BUILD-27 — MCP Apps support** (`todo`). The portable read-only view
  is in place: the hosted `preview` tool links `ui://agentic-mermaid/preview`
  (`text/html;profile=mcp-app`, a CSP that allows no external origin) through
  `_meta.ui.resourceUri`. Its text result gives the model and hosts that
  ignore the UI extension the verify verdict, summary and warnings; the SVG
  travels only in `structuredContent`, which the view renders. Tests cover the
  resource roster and, in a real browser, the handshake in a sandboxed frame
  and that the view never makes a request of its own. Remaining: try the view
  in real MCP Apps hosts (Claude, ChatGPT developer mode, VS Code) and fix
  what they surface, then add an editable surface — edits through
  host-mediated `mutate` calls that keep verify-before-emit — once the
  read-only view has proven itself.
- [ ] **BUILD-28 — Experimental page-local WebMCP support** (`todo`). The
  current Web Machine Learning Community Group report is not a W3C Standard or
  Standards Track document. In the browser editor, feature-detect
  `document.modelContext` and register a narrow active-document surface with
  `document.modelContext.registerTool()` using exact JSON Schemas, truthful
  `readOnlyHint` / `untrustedContentHint` annotations, and an `AbortSignal` for
  lifecycle cleanup. Start with read source, verify, describe, and render; add
  structured mutation only after explicit user-action and state-consistency
  tests. Gate it behind supported-browser detection and test with both a shim
  and a compatible browser trial. This is not `/.well-known/mcp`, CORS, or
  Streamable HTTP parity: the draft is an in-page browser API and does not
  prescribe MCP as the browser agent's transport.
- [ ] **BUILD-29 — Submit a ChatGPT app as a plugin** (`todo`, after
  BUILD-27; WebMCP is not a dependency). Validate the public MCP + MCP Apps
  experience in ChatGPT Developer Mode on web and mobile, define an exact CSP,
  and audit tool schemas, `_meta`, instructions, and annotations before scanning
  the endpoint. Complete organization verification and `api.apps.write`
  access, then prepare the plugin submission's name, logo, description, company
  and privacy-policy URLs, screenshots, test prompts/responses, localization,
  and review notes. Submit through the plugin portal only when the live endpoint
  and UI are stable enough to preserve the reviewed metadata contract.

- [ ] **BUILD-2 — `process --mode validate|canonicalize` triage** (`todo`).
  Current verbs are `verify` and `format`; do not add another command until it
  proves agent value. Needed: inventory overlap with `verify`, `format`,
  `parse`, `serialize`, `mutate`, and `batch`; write the exact JSON/exit-code
  contract for `validate` and `canonicalize`; test whether it reduces agent
  routing errors in docs/evals; then either implement as a thin, schema-tested
  wrapper or explicitly park/decline it. Independent of other items.
- [ ] **BUILD-26 — Promote ecosystem issues into migration fixtures** (`todo`).
  Upstream issue searches are research input, not a second queue. Promote an
  issue only when a minimal, version-pinned reproduction exposes an Agentic
  Mermaid gap in supported syntax, semantic preservation, determinism,
  security, or workflow ergonomics. Each promotion must cite the source issue,
  add a failing fixture or capability-evidence case, name its owning TODO ID,
  and define the parity outcome. Unpromoted issue lists are deliberately not
  retained in this backlog.
- [ ] **BUILD-6 — Built-in adoption of upstream Mermaid families** (`todo`).
  The owner requested delivery of Swimlane, TreeView, UseCase, AgentFlow,
  Wardley, Cynefin, Railroad and Venn in one PR on 5 November 2026, alongside
  source-preserving edits, production-backed Mermaid model projections and
  upstream assertions, and measured reuse under PERF-1. These eight built-in
  families and Class/Timeline statement preservation (the body keeps the
  authored source and typed edits apply to it; this retired SRC-1) merged in
  [PR #601](https://github.com/adewale/agentic-mermaid/pull/601) (`50b3ddfb`).
  Select subsequent
  work from the pinned upstream syntax references, current family descriptors
  and `am capabilities --json`, using demand, maturity, syntax stability and
  semantic leverage; the former upstream manifest/report was removed in #361.
  Do not rebuild it or pre-rank a shadow queue here. Each
  promoted family passes the citizenship ratchet and the current source,
  primitive, backend, output, transport and extension contracts. Section A
  supplies the recognition floor: official and unknown headers are
  preserved or diagnosed and never fall through to Flowchart. Maturity comes
  from reviewed upstream evidence rather than a `-beta` spelling heuristic.
  Built-in C4 from [#387](https://github.com/adewale/agentic-mermaid/issues/387)
  is implemented in source; see [its dispositions and validation](docs/design/families/c4.md).
  Built-in admission does not imply a published package or deployed site update.
- [ ] **BUILD-1 — Collapsible subgraphs (#7785)** (`todo`). Track Mermaid PR
  <https://github.com/mermaid-js/mermaid/pull/7785> (`@{ view: collapsed }`
  metadata syntax) and stay syntax-compatible. Large, but a real readability
  win for agent-generated architecture diagrams; pairs naturally with typed
  `collapse`/`expand` mutation ops.

## Agent-usage verification backlog

- [ ] **EVAL-3 — Eval the `agentic-mermaid-diagram-workflow` skill for
  helpfulness** (`todo`). The public skill
  (`skills/agentic-mermaid-diagram-workflow/SKILL.md` +
  `references/`) is the site's main agent call-to-action, now linked from the
  footer. Verify it actually improves outcomes: run agent-usage cases with vs.
  without the skill loaded and compare on task success, verify-before-return
  discipline, Code-Mode vs. prose answers, and source-level-vs-structured edit
  choice — reuse the existing `eval/agent-usage/` sandbox, task oracle, and
  trace linter.
  A two-task fresh-agent comparison on 2026-10-21 produced correct diagrams
  in both conditions (2/2 each); skill-guided runs used the hosted typed edit
  and verify path. This small sample supplies no efficacy or cost estimate.
  The API runner now captures usage (including Anthropic cache tokens), actual
  execution timing and paired skill/no-skill results, but model credentials
  were unavailable and the existing Codex CLI could not initialize on its
  read-only state directory. Finish a larger instrumented comparison, fold any
  gaps into the skill, and make the footer decision from that evidence.


## Parked / evidence-required ideas

- [ ] **PARK-2 — Agent Skills discovery and skills.sh visibility** (`parked`,
  experimental draft). Reassess Cloudflare's Agent Skills Discovery draft when
  its `agent-skills` well-known suffix is registered or the ecosystem contract
  stabilizes. If adopted earlier, generate a v0.2.0
  `/.well-known/agent-skills/index.json`, package the workflow skill plus its
  references as a safe archive, publish its SHA-256 digest, support GET/HEAD +
  JSON/Markdown/archive content types + CORS/cache headers, and test fetch,
  extraction, and digest verification against the published schema. Once that
  endpoint exists, change the homepage `Link` header from the direct `SKILL.md`
  to the index. Separately document `npx skills add adewale/agentic-mermaid`;
  skills.sh has no submission API and gains visibility from real CLI installs.
- [ ] **PARK-3 — Fork feature ports** (`parked`). Vercel themes,
  browser/package export tweaks, ArchiMate (upstream PR #34), and
  animation remain fork-audit ideas. Promote one only with a focused issue
  and owner.


## Testing architecture backlog

- [ ] **TEST-3 — Review observed test/release outcomes** (`todo`). The July
  portfolio migration is complete and its
  [measurement record](docs/project/archive/complexity-aware-test-portfolio-plan.md)
  is historical. Inspect actual macOS/Windows release-job runs and compare CI
  p50/p95, retries/flakes, human findings, churn and escaped defects over a
  documented post-migration window of at least 30 merges. The window has
  elapsed; the analysis has not been supplied. Account for #361 and later
  runtime/suite changes rather than attributing every difference to July's
  migration. Do not recreate removed reports, receipts or mandatory review gates.
  Upstream cost/covering-array research is tracked in
  [`testing-best-practices#21`](https://github.com/adewale/testing-best-practices/issues/21).
- [ ] **TEST-8 — Complete identity-aware label correspondence** (`todo`).
  The independent reference census now records raw labels and model, layout,
  SVG, terminal metadata, ASCII, facts and describe surfaces for the docs,
  official fences, upstream bench and authored witnesses; it supports paired
  base/head reports. This is existential text-presence evidence, not a proof
  of label identity, multiplicity or complete equality. Extend its scoped
  projections to Class/ER member signatures, accessibility and Sequence
  note/control text. Preserve explicit unavailable results and documented
  display/configuration differences. Metrics expose aggregate counts rather
  than per-label text. The bench's self-harvested `labelsContain` admission
  hints still need independent replacement; do not treat them as the oracle.
- [ ] **TEST-9 — Finish display-oriented grammar differentials** (`todo`).
  The seeded grammar comparison mutates with fixed lexer-boundary fragments
  (`eval/mermaid-modern-compat/grammar-fragments.ts`: entity codes, directives,
  keyword and digit-led names, `@`, `||`, `:::`, Unicode blanks), reports silent
  reads per family with reduced examples, and a nightly rolling-seed lane
  records them in one issue. Flowchart properties cover additional entity
  codes, literal `\n`, styles and nested membership; Sequence generates boxes,
  properties, activation, metadata, aliases and punctuation. The reference
  worker observes Class, ER and State DBs. Remaining work is broader Markdown
  and `@{}` combinations plus browser-displayed text for families where DB
  text differs from display. Source admission differences alone are not bugs.
  Triage finder reports by real-world use before adding code (see the
  likelihood paragraph in `docs/project/divergences.md`): most mutated
  spellings occur in no real diagram.

- [ ] **TEST-12 — Sweep for Bun's asymmetric-matcher write-back** (`todo`). In
  Bun 1.4.2, `toMatchObject`/`toEqual` with `expect.any`, `arrayContaining` or
  `closeTo` overwrite the checked field of the received object with the matcher,
  so a later read of that field sees the matcher, not the data. Find tests that
  read an object after such an assertion, and report the bug upstream.

## Consolidation / dedup backlog

- [ ] **CONS-30 — Decide residual body-helper consolidation** (`owner-decision`).
  The `agent/body-utils.ts` extraction landed: optional fields, insert positions,
  overflow collection and accessibility serialization are shared. Per-family
  validators, move-target codes and seeded IDs differ intentionally. Decide
  whether insert-position error wording should converge; promote any further
  extraction only with a demonstrated repeated behavior and characterization.
  Do not mechanically unify the intentionally different code.
- [ ] **CONS-45 — Finish terminal-context convergence** (`todo`). Move remaining
  family-local cell writers and context argument lists onto shared grapheme-safe
  canvas/context helpers without projecting pixel Scene geometry. Build on the
  shared terminal compositor delivered by #394 under
  [#386](https://github.com/adewale/agentic-mermaid/issues/386), prepared text
  landed in #395, shared identities/compound routes in #404, and marker and
  State-note/atomic-route fixes in #401/#405. The old pre-merge reconciliation
  is complete. Promote a remaining adapter extraction only with a concrete
  repeated behavior; this is not a request to redo those delivered contracts.

- [ ] **CONS-48 — Tie hand-written family facts to the registry** (`todo`).
  The 2026-12-05 registry audit found one coherent model (one seed table, one
  descriptor type, one validator and router; restructuring would buy nothing)
  and these unchecked copies: the seed's `narrower` string is not tied to the
  exported `as*` function; `src/agent/generated/mutation-op-kinds.ts` and the
  per-family `…MutationOp` unions are not tied to `OP_SCHEMAS`; and the CLI
  derives "mutable" from that table rather than from the descriptor or its
  `mutation` capability. All agree today. Fix each where it sits; do not merge
  the registry files.

## Open transitions

A transition is a change that leaves an old form in place: a renamed concept,
a legacy value that consumers still read, a model only partly migrated. List it
here when a change leaves one, and remove the entry only when the old form is
gone from code and current docs. Dated documents may keep old words.

- [ ] **PERF-2 — C4 Phase A metadata charge.** The fixed-label rescue keeps
  the former metadata walk's budget units, computed once without validation
  (`c4MetadataCompatibilityUnits` in `layout/graph-paint-support.ts`). Remove
  this compatibility charge at C4 cutover after the owner reviews the resulting
  G1 geometry difference (Basalt plan, decision 11).

- [ ] **TRANS-16 — Backend-SVG capture in the Basalt SVG writer** (`todo`).
  The drawing cache that replayed a captured `backendSvg` is gone; the output
  cache (`src/output-cache.ts`) stores the finished SVG instead. The writers in
  `src/basalt/svg/` (`writeFinalGraphSvg`, `writeGraphConnectors`,
  `writeLeaves` and the route writers in `graph-connectors.ts`) still take a
  `captureBackend` flag that no production caller sets; only tests pass it.
  Remove the flag, `backendSvg` and the tests that read it.
- [ ] **TRANS-17 — The `AGENTIC_MERMAID_ELK_CACHE` switch in benchmark harnesses** (`todo`).
  The ELK layout cache is gone, so the switch does nothing in the current
  source. Harnesses that also load older revisions (`eval/quality/impact.ts`,
  `eval/layout-compare/gate.ts`, `eval/basalt/*`, `eval/font-layout/*`) still
  set it so those revisions run cold; keep it there while they compare such
  revisions. The `elkCache` on/off dimension in `eval/benchmark/` (release,
  micro, peer, pipeline-audit, experiment-matrix, browser and campaign runners)
  now times identical arms for the current source: drop that dimension and
  the cache-on/off wording in `docs/testing-strategy.md`.

- [ ] **TRANS-15 — `withSwimlanePlacement`, the old name of the family
  placement routine** (`todo`). The graph engine's placement lifecycle for
  families that finish with their own stages moved from
  `src/basalt/swimlane/place.ts` to `withFamilyPlacement` in
  `src/basalt/graph/place-families.ts`; Architecture calls the new name.
  `swimlane/place.ts` re-exports it as `withSwimlanePlacement` for
  `swimlane/storage.ts` and `basalt-swimlane-placement.test.ts`. Point
  those at `withFamilyPlacement`, then delete `swimlane/place.ts`.

- [ ] **TRANS-14 — Basalt Block placement beside the positioned Block layout**
  (`todo`). `src/basalt/families/block/{place,route}.ts` hold moved copies
  of `layoutBlockDiagram`'s sizing, routing and fitting steps
  (`src/block/layout.ts`) on the placed-graph kit's slab
  (`src/basalt/kits/placed/**`), until the graph-kit cutover (decision 14)
  switches Block's hook and deletes them from `layout.ts`; `BLOCK_SHAPES`
  and `blockShapeNode` stay shared with ASCII and the renderer.
  `basalt-block.test.ts` fails if the copies diverge. Block's paint
  (`src/block/renderer.ts`) is still the original's, drawing the view read
  from the slab.

- [ ] **TRANS-13 — Basalt c4 kit beside the positioned c4 pipeline**
  (`todo`). `src/basalt/families/c4/**` holds moved copies of the c4
  family's pixel stages until the graph-kit cutover (decision 14) deletes
  `src/c4/layout.ts`, `routing.ts`, `compaction.ts`, `pixel-labels.ts` and
  `renderer.ts`. `paint.ts` repeats the part of `lowerGraphDrawing`
  (`src/renderer.ts`) that C4 reaches: header, marker definitions, title and
  routed connectors. `PositionedC4Diagram` is declared in both layouts, and
  `positioned-views/c4.ts` reads `c4BoundaryTitleAnchor` from the original
  `routing.ts`. The stages still compute on the positioned graph shape, not
  slab rows. The semantic modules (parser, config, projection, identity,
  legend, placement) stay shared with ASCII and the agent surfaces.

- [ ] **TRANS-12 — Basalt er kit beside the positioned er pipeline**
  (`todo`). `src/basalt/families/er/**` holds moved copies of the er
  family's stages until the graph-kit cutover (decision 14) deletes
  `src/er/layout.ts`, `label-layout.ts` and `renderer.ts`: `ER_METRICS` and
  `ER_STYLE` duplicate `ER` and `ER_STYLE_DEFAULTS`, and the text blocks,
  caption seats and drawing repeat their positioned counterparts. From the
  ELK solve on, every stage (`route.ts`, the caption search in `labels.ts`)
  reads and writes the slab rows, and the positioned view is read from them
  (`positioned.ts`); only these duplicated copies remain.

- [ ] **TRANS-11 — Basalt class kit beside the positioned class pipeline**
  (`todo`). `src/basalt/families/class/**` holds moved copies of the class
  layout's stages until the graph-kit cutover (decision 14) deletes
  `src/class/layout.ts`, `owned-surfaces.ts`, `header-lanes.ts`,
  `elk-contacts.ts` and `annotation-seats.ts`: `CLASS_METRICS` duplicates
  `CLS`, `HeaderRouteCapacityError` duplicates `ClassHeaderRouteCapacityError`,
  and `header-lanes.ts` and the self-loop contact construction in `route.ts`
  repeat their positioned counterparts on the slab. The class model's
  `ambientTextTable` measures under the request's installed measurement
  profile rather than installing its own; it goes when Basalt owns the
  request's measurement profile. The marker-ink
  verdict (`ClassPlacement.markerInk`) is not yet read by any receipt; at
  cutover an `'unverified'` verdict must make the layout certification
  unverified, never passed (decision 15).

- [ ] **TRANS-7 — Basalt writer imports of moved path and work helpers**
  (`todo`). The shared browser core no longer holds the header, lane and node
  path templates, the rounded connector projection, or the per-family work
  checks. `scene/node-path-literals.ts` still re-exports
  `collectNodePathLiteral`, `rawNodePathNumber` and the two header literals
  from `scene/path-literal-writer.ts` because `basalt/svg/{paint-path,
  graph-document,semantic-path}.ts` import them from the old module, and
  `assertMermaidGraphWork` stays in `shared/diagram-limits.ts` (so in the core)
  because `basalt/graph/resolved-produce.ts` imports it there. Point those imports at the new modules, then drop the
  re-export and move the graph check beside the other family checks.
- [ ] **TRANS-9 — Graph placement setup re-exported by `layout-engine.ts`**
  (`todo`). The placement input (ELK graph construction, port hints, state
  note room) moved to `basalt/graph/place/setup.ts` and the candidate policy
  (production, degradation ladder, strategy recipes, order improvement, title
  preference) to `basalt/graph/place/candidates.ts`; the old pipeline imports
  them from there. `layout-engine.ts` re-exports `prepareGraphPlacement`,
  `buildRoutePortHints`, `placementPortPitches`, `ELK_PORT_SPACING`,
  `graphPlacementSetup`, `graphCandidatePolicy`, `graphPlacementRoutingSetup`,
  `groupsNarrowerThanTitlesBy` and `prepareGraphLayoutText` for
  `basalt/graph/place-families.ts`, `basalt/graph/route/ports.ts` and
  `usecase/layout.ts`. Point those at the
  new modules, then drop the re-exports. Basalt's placement cache still keys
  and stores through `elk-instance.ts`, shared with the old path so a public
  render and a Basalt render of one graph reuse one ELK result; give Basalt
  its own store only when the old graph path is gone.

- [ ] **TRANS-10 — Swimlane's original path on Basalt's lane controller**
  (`todo`). The lane controller (`basalt/swimlane/lanes.ts`, with its retry
  controller and access contract beside it) is Basalt's. The Swimlane family
  and flowcharts with `layout: swimlane` still draw through the original
  path, `swimlane/layout.ts`, which runs that controller on positioned
  records (`swimlane/positioned-access.ts`). At the Swimlane cutover delete
  both, then specialize the controller to Basalt's slab and drop the generic
  `SwimlaneAccess` contract.

- [ ] **TRANS-20 — Two Flowchart and State SVG writers on Basalt**
  (`owner-decision`). `src/basalt/svg/one-pass.ts` writes and records each mark
  in one pass, behind the internal `selectBasaltGraphWriter` (default
  `'recorded'`, today's writer, which also draws the marks the new one does not
  cover). If the owner approves the replacement, finish its coverage, flip the
  default, and delete the recording writer, the selector, `one-pass-oracle.ts`
  and `one-pass-ab.ts`; if not, delete the one-pass writer and the selector.
- [ ] **TRANS-18 — Private Basalt scopes beside the graph-kit switch**
  (`todo`). The graph-kit switch (`basaltGraphKit` in
  `render-options-snapshot.ts`) defaults to `'flowchart-state'` since the
  Flowchart and State cutover: every entry that draws or positions them
  installs Basalt's Flowchart and State writer and Scene adapter
  (`src/basalt/flowchart-state.ts`); `/ascii` does neither. `'kit'`
  adds Swimlane, Agentflow, Use Case and Block (staged SVG producers) and
  Class, ER, Architecture and C4 (hook-level kits), installed only by
  `src/basalt/graph-kit.ts` for the Basalt unit run and the kit oracle;
  `'current'` selects the current pipeline for comparisons
  (`AM_TEST_BACKEND=current`). The earlier private scopes remain:
  `withBasaltPublicSvg`, `withBasaltAsyncPublicSvg`, `withBasaltGraphLayout`,
  the per-family staging predicates and their hook-identity checks. When the
  rest of the kit cuts over and the current graph-kit path is deleted (W4.6),
  delete the scopes and the switch with them, and point the tests that open a
  scope at the default path.

  **Dead for Flowchart and State by default, and what still holds it.** No
  shipped entry reaches the old Flowchart or State layout under the default
  selection (`flowchart-state-default-routes.test.ts`).
  - The bodies of the `layout` hooks in `src/svg-family-hooks/flowchart.ts` and
    `state.ts`, `layoutFlowchartViewport` (`src/layout/flowchart-viewport.ts`)
    and the `layoutFlowchartLanes` re-export with its lazy twin
    (`src/swimlane/flowchart-lanes.ts`, `flowchart-lanes.lazy.ts`): held only
    by the `'current'` selection, which runs them for G1b, G7, the kit oracle,
    `pipeline-self-identity.test.ts` and `onOriginalPath`. Delete them with
    that selection. A descriptor must still have a `layout`, because
    `familyLayoutPolicy` and the public projection checks require one.
  - `layoutGraphSync`: also held by Agentflow
    (`src/svg-family-hooks/agentflow.ts`) and Use Case
    (`src/usecase/layout.ts`), which have not cut over, and by the tests listed
    below.
  - `layoutElkGraphPlacementSync`: held by Architecture
    (`src/architecture/layout.ts`) and Swimlane
    (`src/swimlane/positioned-access.ts`).
  - `src/layout-engine.ts`, `LAYOUT_PIPELINE` and `runPipeline`
    (`src/layout/pass.ts`): held by those two functions. Basalt still imports
    helpers from `layout-engine.ts` (`orderPlacementConcurrencyRegions`,
    `stateNoteRoomFromFrames`, `estimateNodeSize`, `translateGraphGeometryY`,
    and the re-exports of TRANS-9) and error classes from `layout/pass.ts`;
    move those first.
  - `projectGraphPositioned` (`src/positioned-views/graph.ts`): Basalt's Scene
    adapter does not use it (it projects through `projectGraphFields`). On the
    default path only debug layout JSON (`layoutMermaid` with `debug: true`)
    reaches it, through the Flowchart and State hooks' `projectPositioned`. Its
    importers are those two hooks, the Swimlane and Agentflow hooks and
    `src/agent/family-layouts.ts`: it goes when those two families cut over
    and the debug projection has another source.
  - Not dead: `lowerGraphScene` (`src/renderer.ts`). Strict and sketch renders,
    `verify` and the resolved-Scene API lower the positioned result that the
    Scene adapter returns. `src/layout/flowchart-viewport.ts` and
    `src/flowchart/layout-input.ts` stay too: Basalt's own producer
    (`src/basalt/graph/resolved-produce.ts`) imports both.

  **Before the parity tests or the old engine go: tests that still read it.**
  Since the cutover `layoutGraphSync` lays out no shipped Flowchart or State
  diagram, but these tests judge its geometry, so a Basalt regression passes
  them. Each contract below needs a test on the public layout
  (`eval/shared/public-graph-layout.ts`, or the public API) before its
  old-engine arm is deleted. `heuristic-tracker.test.ts`, `bun run track` and
  the visual rubric already read the public layout.
  - `layout-equivalence` is the catcher that survives. With two route stages
    removed (`alignRouteLayers` and `centerRoutePeers`), G1a and the tracker
    test pass and nine tests in seven files fail: this one, which compares the
    public layout with a committed baseline, and six that compare with the old
    engine and go with it (`basalt-certified-candidate`,
    `basalt-balanced-candidate`, `basalt-produce`, `basalt-agentflow-family`,
    `basalt-usecase-family`, `basalt-architecture`). Keep it when W4.6 deletes
    the comparisons.
  - 21 `basalt-*` test files compare Basalt with the engine: W4.6 deletes the
    comparison, and any rule only they check on Basalt joins this list.
  - Hard metrics and route contracts over a corpus or generator. The tracker
    test, the visual rubric batteries (`scoreFixture`) and G1a read Basalt for
    the tracked, battery and real diagrams; these files' own inputs have no
    Basalt-path test:
    - `property-hard-invariants`: an independent oracle finds no hard violation
      on the corpus and generated graphs.
    - `property-corner-cases`: corner-case generators stay hard-clean and
      re-lay out identically.
    - `property-route-contracts-fuzz`: generated graphs are finite, contained
      and route-contract clean.
    - `property-all-families-fuzz`: the Flowchart and State route oracle; the
      file's render, verify and serializer checks use the public API.
    - `layout-metamorphic`: renamed ids, mirroring, an isolated node and
      wrapping keep the route contracts.
    - `certificate-completeness`: every edge leaves the pipeline with a
      certificate (#83).
    - `contact-sheet`: pinned scenario geometry and hard metrics; the file also
      renders the SVG.
    - `heuristic-coverage`: node snaps, reroutes and direction overrides end to
      end.
    - `layout-rubric`: the rubric on named cases (fan-out centring, detours,
      circle and pseudostate rings); its batteries are covered.
    - `issue-88-closure-idempotence`: the final closer is idempotent and keeps
      certificates.
    - `issue-88-minimal-hitch-closure`: arrivals stay normal after sub-pixel
      rounding.
  - One routing or placement rule. Only a parity test or a render of a few
    examples reads Basalt for it:
    - `arrival-slots`: arrivals and rebuilt departures keep separate terminals.
    - `edge-approach-direction`: first and last segments follow the graph
      direction.
    - `fanout-symmetry`: grouped fan-out targets keep their containment.
    - `feedback-reroute`: feedback clears nodes and wide arrowheads.
    - `flowchart-terminal-readability`: a straight shaft remains behind each
      arrowhead (#566, #584).
    - `junction-contraction`: contracted buses keep every authored edge's
      identity.
    - `label-mid-port`: a labelled fan-in edge keeps its mid-port.
    - `label-placement`: captions are centred on their routes.
    - `label-seat`: captions follow the routes that passes rebuild.
    - `labeled-source-port-property`: a labelled source leaves at its mid-port.
    - `layout-bundle-proposals`: bundling keeps captions, markers and lanes.
    - `layout-disconnected`: disconnected components do not overlap and stack
      by direction.
    - `layout-symmetry`: hubs centre over their peers; duplicate decisions take
      two lanes (#373).
    - `link-grammar`: longer links reserve more ranks.
    - `linkrank-packing`: long links keep their gap without overlaps (#87).
    - `property-edge-distinctness`: every edge occurrence keeps its own route
      and arrowhead.
    - `route-contracts`: each route contract and repair on the real and named
      cases (79 call sites of 181 tests); the rest of the file is the shared
      contract code.
    - `route-contracts-syntax-range`: bidirectional, dotted and thick edges
      route by the same contracts.
    - `self-loop-arcs`: self-loops are arcs with clear labels on the outline.
    - `subgraph-direction`: nested direction overrides keep absolute
      coordinates.
    - `subgraph-hierarchy-exhaustive`: endpoints, title bands and labels across
      nested scopes; the file also renders the SVG.
  - Shapes, text, notes and options read from the positioned graph. The public
    tests in the same file cover the drawing, not these geometry assertions:
    - `agentflow`: edge curves of a collapsed flow; Agentflow has not cut over.
    - `curated-icon-programs`: icon poses survive layout.
    - `custom-font-geometry`: face preparation does not change the authored
      graph.
    - `edge-crossings`: a zero-padding canvas holds a fractional node.
    - `flowchart-edge-ids`: the authored class reaches the Scene connector.
    - `flowchart-runtime-config`: spacing and wrapping settings change the
      layout.
    - `flowchart-v11-shapes`: ports lie on the drawn polygon or curve.
    - `lean-shapes`: ports lie on slanted sides and painted circles.
    - `linkstyle`: interpolation reaches the positioned edge.
    - `renderer-css-classes`: group borders and headers fit; its layout only
      feeds the renderer.
    - `shape-outline-authority`: routes end on the outline the renderer paints.
    - `state-notes`: notes sit beside their state or region.
    - `state-pseudostates`: fork bars, regions and separators.
  - The old engine's own machinery. Deleted or moved with it, except where a
    public rule is named:
    - `layout-pass`: `runPipeline` and `LAYOUT_PIPELINE` contracts; its
      geometry cases (detours, lanes, feedback labels) need a public test
      first.
    - `layout-certification`: candidate selection, fallbacks and receipts;
      `basalt-certified-candidate` compares Basalt with it, so the refusal and
      receipt rules need a public test first.
    - `graph-layout-selection`: wide nested headers are contained; the options
      tests are public.
    - `diagram-work-limits`: a programmatic graph is refused before conversion;
      Basalt admits no graph objects, so the edge limit needs a source test.
    - `elk-layered-differential`: free siblings compact around their parent;
      the solver comparison itself does not use this engine.
    - `performance-graph-experiments`: variable node sizes do not overlap.
    - `performance-observations`: retry and fallback counters.
    - `svg-entry`: unconnected leaves are placed without the solver.
    - `children/performance-startup/startup-layout-paths`: the engine starts in
      a process without a solver.
  - Outside the unit tests: `eval/degenerate-etn/enumerate.ts` (hitches, hard
    metrics, certificates and layout time on generated graphs),
    `eval/benchmark/micro-bench-cases.ts` (`layout:graph-*`, the engine's
    speed, and the input of `layout:rubric-mesh50`),
    `eval/basalt/kit-oracle.ts` (the B arm's old layout),
    `eval/elk-layered/capture.ts` (solver inputs) and
    `scripts/pr-assets/linkrank-feedback-packing-evidence.ts` (evidence for one
    old PR). None has a Basalt-path equivalent but the oracle.

- [ ] **TRANS-2 — Retire the last legacy "native" key** (`blocked`). Release
  0.6.0 renamed the public values and repository keys that kept the old word
  (see the CHANGELOG). One remains because another repository reads it: the
  stable-support benchmark row's `nativeSemantic` field, defined by the
  `trident` module (`trident/unified/stable-support.ts`) and written by
  `eval/benchmark/unified/stable-support-{run.ts,worker.mjs}`. Rename it in
  trident first, then here. The skill-evaluation fixtures keep it for the same
  reason: `skill-evals/fixtures/*-native/` and the `pos-family-*-native-fixture`
  ids in `skill-evals/shared-benchmark.json` and `artifact-expectations.json`
  are compared with results recorded by the external evaluation harness.
- [ ] **TRANS-3 — "Stable" family files are not a maturity level** (`todo`).
  `src/agent/stable-family-*.ts` and the browser generator's six "stable" ids
  name a group of families with the maturity word `stable`, but the metadata
  file also holds `eventmodeling` (`experimental`). Rename the files and the
  generator's list for what groups them.
- [ ] **TRANS-4 — Typed mutation ops for every built-in family** (`todo`).
  `BuiltinFamilyMutationOps` narrows `MutationOpForFamily` for 8 of 33 families;
  the other 25 accept any op at compile time and rely on `validateOp` at run
  time.
- [ ] **TRANS-6 — Group custom-property paint admission has no built-in user**
  (`todo`). Timeline and Architecture now write paint on each mark, so no
  built-in family declares CSS custom properties on a group or the root. The
  admission for them in `assertInertGroup` (`src/scene/group-emission.ts`) and
  the conditional-descendant handling that inspection keeps for it remain.
  Remove both, or keep them only if an extension family needs them and say so
  in the extension docs.

## Contribution governance backlog

- [ ] **GOV-2 — Require canonical CI on `main`** (`blocked`,
  [#331](https://github.com/adewale/agentic-mermaid/issues/331)). Configure the
  repository rule requiring `CI complete` on main. The owner has approved the
  ruleset, but the integration cannot write repository rules (HTTP 403). Main
  was still unprotected with no rulesets on 25 October. Apply the prepared
  policy through a credential with repository-rules permission; no further
  approval or additional CI implementation is needed.

## Source-preservation defects


## Documentation / issue triage

TRIAGE-2 and CONS-46 are retired after merged #418/#419. The wholesale ER
serializer WIP and Flowchart rejection proposal are superseded by the existing
declaration planner and read-and-warn codecs. Publication completed with [0.5.4](docs/project/archive/releases.md#054--2026-10-30);
terminal convergence remains under CONS-45.

## Export limits

The original BUG-20 ellipse and BUG-54/58 Quadrant witnesses are implemented
and removed from the active backlog. The [completion record](docs/project/archive/backlog-reconciliation-2026-10-25.md)
names the owning tests and distinguishes portable structured output from
warning-bearing source preservation. Their historical decisions remain in
[the #363 record](docs/project/divergences.md#mermaid-input-decisions-363).

Unsupported Architecture IDs/icons remain subject to the explicit
source-preservation and typed-authoring refusal boundary. An empty Class
diagram has no accepted bare-header spelling; do not invent classes or replace
identities to conceal these limits. BUG-57 is a documented reading divergence.
A new defect needs a current reproduction at its owning boundary.

## Non-goals

- Do not port Vercel-specific package rename, committed `dist/`, `.vercel`, or Vercel branding.
- Do not fold `zhenhuaa/mdv` wholesale into this package; terminal Markdown viewing belongs in a separate tool or companion package.
- Do not port old dagre-specific layout code directly; translate only ideas that still apply to the current ELK/layout-engine architecture.
- Do not treat historical archives or process notes as backlog unless an item is promoted here with an ID.

## Carried over from the retired PR #449 qualification

The owned graph backend from PR #449 was removed on 17 November 2026
(`c6fb360c`); ELK is the only graph engine. That section's contracts, history
and backend-specific open items are archived with the PR #449 studies in
[`docs/project/archive/pr449-owned-layout/`](docs/project/archive/pr449-owned-layout/README.md).
These open items do not depend on that backend:

- [ ] Test full painted-caption reservations as a separate ELK input experiment. Actual State requests reserve text+8/+6 while width-one halos paint text+24/+24; two unsafe loop seats already exist in stock output. A third unsafe seat is introduced later, so changing ELK inputs cannot replace final clearance. Preserve all changed ranks/routes/ports/frames, loop allocation warnings and existing limits; the two retained loops still lack constructed allocation authority despite corrected caption paint.
- [ ] Close the remaining paint-context and raw-to-served geometry gaps before promoting the seven original unverified diagrams. Private safety experiment `97de3245` makes demonstrated rounding unsafe passes and zero-dimension false failures honestly unverified, but is not adopted: six ordinary passes become unverified and valid large connectors exhaust the unchanged proof budget. Test sole-writer, occurrence-owned actual token receipts to avoid reparsing; require complete final emitted-token mapping, exact outward bounds before broadphase, actual stylesheet/palette/viewport applicability and independent full-ink witnesses before granting new passes.
- [ ] Integrate and acquire the separately developed Trident painted-attachment observer. Its local controls repair zero-area fill and unresolved-carrier omissions; local observer correctness does not establish Mermaid/Pele parity, whole-route continuity or whole-head visibility.
- [ ] Confirm the serial-isolation workaround across further combined CI heads; the first rebased run passes all required lanes, but the prior parallel-shard stall root cause remains unidentified. Retain adverse runs.
