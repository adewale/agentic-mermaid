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
  [plan](docs/project/basalt-backend-plan.md) states the contract, gates and
  owner decisions; [progress](docs/project/basalt-progress.md) records landed
  evidence and where to resume. Work lands on `basalt-backend`, which is not
  merged into `main`.
  - On Basalt by default: Flowchart, State, Class, Architecture, C4, Block,
    Use Case, Agentflow, Swimlane and ER. Stage A1 (Flowchart and State)
    passes G1, G7 and G8 and memory on the branch; G5/G6 (Trident correctness
    and Fidelity) remain.
  - Held (decisions 74, 86, 97): Requirement and the 22 families whose
    layout is not graph layout (Sequence, ZenUML, Gantt, Timeline, Journey, Git graph, Pie, XY
    chart, Quadrant, Radar, Sankey, Treemap, Mindmap, TreeView, Kanban,
    Packet, Ishikawa, Venn, Wardley, Cynefin, Event modeling, Railroad):
    their cost is in the stages every family pays, not layout. Requirement,
    the one held family laid out by ELK, stays too: a port keeping today's
    geometry could save at most about 4% of a render (decision 97).
  - Each family on the old path stays under "Open transitions" until the old
    path is deleted.
  - Owner decisions: no tracking issue on this one occasion, so this entry is
    the record; the parallel-agent limit is raised to six writers for the
    family waves of this work only; parity with Mermaid 13 is the ideal and
    accumulated smaller improvements are acceptable, so each cutover must be
    faster than what it replaces; Phase A must reproduce today's geometry
    exactly. Trident §5.1 prerequisites are implemented on `basalt/baseline`;
    the isolated Basalt collector is pinned and reviewed. The exact original
    archive's partial Fidelity view review is admitted, and a fresh functional
    collection is retained with its failures, unsupported operations and
    adapter gaps.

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
- [ ] **BUILD-37 — Nested model-order cycle breaking has no constraint offset** (`todo`).
  In the ELK port, `assignCompoundModelOrder` (`src/elk-layered/kernel/graph.ts`)
  deletes `maxModelOrderNodes` from nested graphs, and `breakModelOrderCycles`
  (`src/elk-layered/kernel/cycle-breaking.ts`) computes its offset as
  `Math.max(nodes.length, undefined)`, which is NaN. Inside a group, model
  order therefore never reverses an edge at a FIRST, LAST or separate-layer
  node. ELK has no default here: elkjs fails on a joined child graph with
  model-order cycle breaking, as on one asking for model-order crossing
  minimization, which the port now gives the joined hierarchy's count.
  Reading that count (or 0) here changes 2 unhinted real drawings
  (`pele-100`, `mermaid-4790`), so it needs its own change with those
  drawings judged; no known failure depends on it since partitioning
  stopped reversing links into a group's exit port. When the importer
  records the count on joined graphs, `joinedMaxModelOrderNodes`
  (`src/elk-layered/kernel/crossing.ts`), the walk to the top graph that
  crossing minimization reads it through, goes too.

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

- [ ] **TRANS-22 — Outer-channel spacing outlives feedback channels**
  (`todo`, #651). Links against the flow now run between the layers of their
  ends (mermaid-rs-renderer#29), but `outerChannelSpacing` in
  `src/basalt/graph/place/setup.ts` still widens ELK's edge-node spacing to
  the terminal hook only when the graph has a directed cycle, a condition
  chosen for the removed outer feedback channels. Done when the spacing is
  decided by the hooks it protects, whatever the graph's cycles, and the
  cycle test is gone.

- [ ] **TRANS-23 — `mergeEdges` and the bundling cost relaxation outlive the bundler**
  (`todo`, #651). Each link now keeps its own slot and arrowhead up to the
  node, and the SVG fan/bus bundler is removed, so the public `mergeEdges`
  option (`src/types.ts`, `src/render-contract.ts`, `src/layout/defaults.ts`)
  no longer changes a drawing, the layout cost's `'edge-bundling'` relaxation
  and its `bundleWork` threshold (`src/layout/layout-cost.ts`) relax nothing,
  and the quality scorer's bus exemption (`busPairs`, `sharedInkMisleads` in
  `eval/quality/score.ts`) judges only drawings the removed bundler made.
  The render contract already describes the option as having no effect.
  Done when the option is removed in a breaking release, the relaxation and
  its threshold are gone (or re-derived from a cost that still exists), and
  the scorer's exemption is removed.

- [ ] **TRANS-24 — Junction contraction still draws shared ink** (`todo`, #651).
  Above the layout cost thresholds, `src/layout/junction-contraction.ts`
  replaces a complete bipartite block by collector and distributor links
  through a hidden junction, so its members share ink up to the junction
  and meet on one arrowhead per node. Every other link keeps its own slot
  and arrowhead; without the bundler the contracted routes draw as combs of
  lanes, and certification refuses the shared arrowheads
  (`indistinctOccurrences`), so such a render is `LAYOUT_UNCERTIFIED` and
  strict layout safety throws. No real diagram reaches the thresholds.
  Done when large complete blocks are laid out with a slot per member (or
  the relaxation is re-derived for a form certification accepts) and
  `src/__tests__/junction-contraction.test.ts` expects certification to pass.

- [ ] **TRANS-25 — Two rules for an anchored end** (`todo`, #651).
  The rubric's port counts (`portGeometryCounts`, `portAnchoredEdgeRate` in
  `src/layout-rubric.ts`) count an end as attached when it is anchored
  (`endAnchored` in `src/layout/route-geometry.ts`): on its port, or on its
  own slot of a face other ends share, the rule route contracts use. Basalt's
  maintained route counters (`src/basalt/graph/route/counters.ts`), which the
  port-lane admission and the route-contract stage budget read, still count
  only ends on a port. Moving the counters alone makes the contract stage's
  port budget refuse the whole stage on real input (flowchart.md #97,
  beautiful-mermaid-52); refusing each move that unanchors an end instead
  makes 7 real diagrams worse and loses 3 certifications. Done when the
  route-contract stage and the port-lane admission use `endAnchored` with no
  stage refused on real input and without those regressions, the counters
  pass the node's other ends to `portAttachment`, `portAttachment` loses its
  default, and the recount in `src/__tests__/helpers/route-counts.ts` uses
  `portGeometryCounts` again.

- [ ] **TRANS-21 — Scene marks hold two paint conventions** (`todo`, #651).
  Marks drawn by a built-in producer's direct writer and by Basalt's graph
  writer hold their fills and strokes resolved through the document's colour
  resolution (`writtenColours`, `writtenPaint`, `writtenShapeFields`,
  `writtenConnectorFields`, `writtenTextFields` in `src/scene/marks.ts`), so
  what is written, the drawn viewport and the certificate read one paint. The
  Scene adapter's `writtenMarks` (strict layout safety, the assertions
  switch, alternate looks, PNG) and borrowed producers still build marks
  holding `var()` and `color-mix()`, because `colour` is optional in those
  field functions; their viewport and certificate read a paint written
  invisible as ink. Done when `writtenMarks` takes the document's colour
  resolution and `colour` is no longer optional; then
  `flowchart LR\nA-->|a|B\nstyle A stroke-width:120px` with
  `{ border: '#0000', padding: 0, layoutSafety: 'strict' }`, refused today
  (the invisible 120px stroke counts as filled artwork over the edge label),
  renders.
- [ ] **TRANS-20 — The decoded render view as a grammar input** (`todo`, owner decision 110).
  A character reference is content: admission refuses one in the header
  (`assertHeaderWithoutReference`, `mermaid-source.ts`), and the header's
  write-out reader is gone. In the body, GitGraph, Timeline, XYChart, Gantt,
  Block, ER, Radar, Quadrant, Requirement and Class read the authored lines
  with each reference as content (`src/shared/character-references.ts`:
  markers from `toCharacterReferenceMarkers`, shown once by
  `projectCharacterReferenceMarkers`). The drawings of 11 families still read
  the `'xml-entity'` decoded view (`cleanupMermaidSource`'s `text`), so a
  reference there acts as the syntax it spells: 115 of 354 structural
  positions in the family examples (Architecture 28, Flowchart 17, State 17,
  Sequence 9, Sankey 9, Packet 8, Pie 7, Kanban 6, ZenUML 6, Swimlane 6,
  TreeView 2); at none of them does the typed parse disagree with the
  drawing. Each family moves to the same one reading. Sequence's
  `sequenceGrammarText`, Journey's family source and Flowchart's
  `parseFlowchartRenderSource(authored, decoded)` fallback go with it. Done
  when no family reads `text` as grammar input and the view is deleted.
  0 of the 657 real diagrams use a reference as syntax.
  The decoder is `src/shared/character-references.ts` (its state machine is
  checked exhaustively); header admission and the families above read it,
  while display (`decodeMermaidEntities`) and the cleanup view (`decodeXML`)
  decode numeric references two other ways and disagree on `&#65534;`,
  `&#64976;` and `&#133;`. This work makes that module the one decoder for
  both, with a table case for those three references.
  Words on a header line that Mermaid reads and ours refuses at admission
  (`HEADER_WORDS_NOT_TAKEN`) move here too, read generously: `kanban foo`,
  `block-beta foo`, `zenuml foo`, `packet-beta title X`,
  `packet accTitle: X`, `treemap-beta title X`, `ishikawa-beta title X`,
  `ishikawa LR` and `ishikawa direction LR`. Each family's header reads the
  statement Mermaid reads there (splitHeaderStatement), or its detector
  takes the text for the family grammar.

- [ ] **TRANS-17 — The `AGENTIC_MERMAID_ELK_CACHE` switch in benchmark harnesses** (`todo`).
  The ELK layout cache is gone, so the switch does nothing in the current
  source. Harnesses that also load older revisions (`eval/quality/impact.ts`,
  `eval/layout-compare/gate.ts`, `eval/basalt/*`, `eval/font-layout/*`) still
  set it so those revisions run cold; keep it there while they compare such
  revisions. The `elkCache` on/off dimension in `eval/benchmark/` (release,
  micro, peer, pipeline-audit, experiment-matrix, browser and campaign runners)
  now times identical arms for the current source: drop that dimension and
  the cache-on/off wording in `docs/testing-strategy.md`.

- [ ] **TRANS-13 — C4's own connector drawing** (`todo`). `relationshipFields`
  in `src/basalt/families/c4/paint.ts` repeats the part of the old graph
  painter's `renderGraphEdge` that a C4 relationship reaches: route
  projection, stroke, markers and labels. That painter is deleted (decision
  71); Flowchart and State draw connectors with Basalt's paint
  (`src/basalt/paint/connectors.ts`), so one builder for both needs a module
  that carries no other graph drawing. C4's
  stages also still compute on the positioned graph shape, not slab rows.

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

- [ ] **TRANS-10 — One implementation behind the generic Swimlane access contract**
  (`todo`). The lane controller (`basalt/swimlane/lanes.ts`) is Basalt's. Its
  other caller, the original path over positioned records
  (`swimlane/layout.ts`, `swimlane/positioned-access.ts`), went with the old
  Flowchart and State layout (decision 71), so the generic `SwimlaneAccess`
  contract (`basalt/swimlane/access.ts`) has one implementation. Specialize
  the controller to Basalt's slab and drop the contract.

- [ ] **TRANS-18 — The reference checkout for the pipeline Basalt replaced**
  (`todo`). Basalt is the only layout and drawing of the ten graph-kit
  families here. G1a, G1b and the heap gate still compare Flowchart and State
  with the pipeline it replaced, which only a reference checkout at 5ba757a3d
  has (`eval/basalt/reference.ts`), and `eval/basalt/pipelines.ts` and
  `scripts/build/browser-lazy-report.ts` still read an older checkout's
  graph-kit switch and its private layout scope (`withStagedGraphLayout`,
  `pipelines.ts` only). Remove all of it when the gates stop using that
  checkout.

  One test marks a Basalt
  defect the public render had already drawn at 5ba757a3d as `failing`:
  `property-edge-distinctness` (mermaid-ascii-56 LR and RL, strict
  high-contrast: a caption 24.1px off its lane). `layout-equivalence`, which compares
  the public layout with a committed baseline, catches route-stage losses that
  G1a does not: with `alignRouteLayers` and `centerRoutePeers` removed, G1a
  passes and it fails.

- [ ] **TRANS-19 — "Marker admission" in the Class family** (`todo`). The
  Class marker-ink check and the paint backends whose markers it reads are
  called "marker admission" (`classMarkersAdmitted` in
  `src/basalt/families/class/place.ts`, the header of `marker-ink.ts`, the
  `class marker admission` tests in `src/__tests__/basalt-class-paint.test.ts`
  and `docs/design/families/class.md`). That overloads the glossary's
  Admission, which is checking caller data into an owned snapshot. Rename it
  to a word for "the check reads these markers", in code, tests and the design
  doc together (review R78-3).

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
