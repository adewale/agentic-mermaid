# CLAUDE.md

Guidance for AI agents working in this repository.

## Project

**Agentic Mermaid** (`agentic-mermaid` on npm) — a fork of `lukilabs/beautiful-mermaid`
that renders Mermaid diagrams to SVG/PNG/ASCII/Unicode with a typed, agent-native
editing surface. Source lives in `src/`; the Flowchart and State layout is
Basalt's (`src/basalt/graph/`), the deterministic layout-quality rubric in `src/layout-rubric.ts`.
Project terms (admission, receipt, custody, witness, certification, segment,
native, narrowed) are defined in `docs/contributing/glossary.md`. A term there
has one meaning: check it before naming a concept, do not give a listed word a
second meaning, and add or update its row in the same change.

## Commands

- `bun install` — install dependencies. Requires Bun 1.4.0 or later (CI pins 1.4.4);
  older Bun mishandles `node:vm` timeouts and the MCP server refuses to start. In
  cloud sessions the SessionStart hook (`scripts/ci/session-start.sh`) upgrades an
  older Bun and runs `bun install` for you, in the background: if `bun --version`
  is still below 1.4.0 right after a session starts, wait a few seconds.
- `bun run test` — prepare website fixtures once, then run the full unit suite
  with the canonical timeout (the CI gate). CI validates and reuses its build
  artifacts. Focused `bun test <file>` commands prepare website fixtures only
  when their tests consume them; rerun the command after editing build inputs.
  `bun run test:coverage` adds the weekly/on-demand coverage diagnostic. fast-check
  seeds are pinned by a preload; `AM_FC_SEED=<int>` reproduces a roll,
  `AM_FC_SEED=random` is finder mode (see `docs/testing-strategy.md` §4).
- `bun run typecheck` — canonical typecheck across core and repository surfaces.
- `bun run check:pre-push` — CI's quality gates plus the website payload budgets;
  run it before pushing a PR update so the push is not the gates' first run.
- `bun run quality:report` / `quality:impact --base <rev>` / `quality:add-real` — judge layout
  quality on real diagrams (docs corpus + user-issue fixtures). Read
  `docs/contributing/diagram-quality.md` before building or keeping a layout rule.
- `bun run track` — heuristic layout-quality tracker (improvements/regressions vs baseline).
- `bun run reference:mermaid` — clone the pinned Mermaid source to `../mermaid` and install
  the matching reference in `../mermaid-reference` (idempotent); `bun run test:mermaid-modern`
  needs both.
- `bun run bin/am.ts render <file> --format png --output out.png` — render a diagram.
- `bun run website` — build the Cloudflare Workers site into `website/public/`, a
  **gitignored build artifact** (rebuilt at deploy by `deploy-cloudflare.yml`, and
  on-demand by explicit imports of `src/__tests__/website-public-fixture.ts`). You do
  not commit it. `website/src/generated/` is also ephemeral. `website:check`
  performs an in-memory clean regeneration and contract comparison for both trees;
  run `bun run website` only when local serving, deployment, or an explicit fixture
  consumer needs materialized outputs.

Layout is **deterministic**: identical input must produce identical geometry.

## How we work (read before changing code or tests)

These rules exist because the repo once fell into a loop where every small
behaviour change had to regenerate a dozen committed derived files, satisfy
gates that tested other tests, and match Mermaid quirk-for-quirk. Work split
into tiny near-identical steps, each paying the full integration cost.

### Mermaid is our input language, not our spec

Write strictly, read generously, warn.

1. What we **write** (serializers, `createMermaid`) must be valid Mermaid 12.2.0.
2. What we **read** may be more generous than Mermaid. If the author's meaning
   is clear, parse and draw it, and have `verify` report `UNSUPPORTED_SYNTAX`
   saying Mermaid rejects it (see `journeyUnsupportedSyntaxWarnings`). Reject
   only when we cannot tell what was meant.
3. For source Mermaid accepts, keep the author's meaning. Where Mermaid's
   behaviour is a quirk (it drops information, or orders things by accident),
   choose the sensible behaviour and record it in `docs/project/divergences.md`.
4. Rendering, layout, styling and text display are ours. Never test them
   against Mermaid.
5. A difference from Mermaid is a bug only when it shows up without mentioning
   Mermaid: lost or garbled content, a crash, a wrong drawing, our own surfaces
   (renderer, typed body, serializer, ASCII) disagreeing, or output Mermaid
   cannot read. Otherwise it is a divergence, not a backlog item.

The current syntax/reference pin is Mermaid 12.2.0, source commit
`1fb7869866dd619168d840291c9c54b4f129758b`, recorded in
`docs/project/upstream-mermaid-policy.json`. Imported test corpora and dated
comparisons retain their own source revisions; upgrading the current pin does
not rewrite historical provenance or imply native support for every family.

### Tests protect behaviour, not other tests

Before adding a test, answer: what behaviour or public contract does it
protect; what credible regression makes it fail; why existing coverage does not
already catch it. Then:

- Test at the owning boundary, once. Extend a table-driven case instead of
  adding a near-duplicate test or file.
- No tests of tests: no "has teeth" examples for lint tables, no allow-list
  staleness checks, no tests of test helpers.
- No copied inventories, manifests or export lists, no source greps, and no
  expected values produced by the code under test.
- For property tests, apply the Hegel guidance in `docs/testing-strategy.md`
  while keeping fast-check. Wrap explicit runner options with `fcParameters`
  so finder/replay controls override local pins and raise case counts. Check
  generated values against independent expectations, choose string domains
  explicitly, and keep reduced counterexamples as `examples`.

### Real input decides what we build

A finding earns code only by occurring in real input. Invariant breaks (a
crash, lost content, output Mermaid cannot read, our surfaces disagreeing, a
certificate passing a wrong drawing, a reachable security hole) may come from
any input. Everything else (placement, spelling, Mermaid quirks, speed at sizes
nobody draws) needs a real diagram as defined in
`docs/contributing/diagram-quality.md` §1. Report each finding's class and its
count over the real diagrams; a fix that helps only generated inputs may not add
a fallback, retry, budget or special case. See
[A finding earns code by occurring in real input](docs/testing-strategy.md#a-finding-earns-code-by-occurring-in-real-input).

### Generated artifacts

Generate transient build outputs and one-off benchmark/evidence reports in the
build or CI and gitignore them (as `website/public/` is). Keep reviewed rendering
goldens, runtime-consumed data and published reference documentation generated
from one maintained source. Regeneration checks protect those public references;
do not add inventories or staleness gates for other derived outputs.

Git records source revisions. Hash shipped or fetched bytes when their identity
matters; avoid source-tree fingerprints and document hashes as substitutes for
explicit build ownership or behavioral verification.

### Change shape

- Work comes from issues filed by the owner or users. A PR closes an issue or
  delivers a stated contract. Report additional findings in the conversation;
  create new issues only when the user explicitly asks. Do not expand the fix
  to unrelated findings without authorization.
- One coherent change per commit, at the owning boundary: all the sites of one
  rule together, not one commit per bug.
- A change that leaves an old form in place (a renamed concept, a legacy value,
  a partly migrated model) records it under "Open transitions" in `TODO.md`.
  The transition is finished when the old form is gone from code and current
  docs, and only then is its entry removed.
- Locally run typecheck, lint and the tests that exercise what you changed. The
  full suite runs in CI (3 shards); don't run it locally per
  commit.
- Parallel agents only on disjoint files, at most 2–3 at a time.

### Contracts before implementation and review

- Before a cross-surface change, state the observable contract, its owning
  producer and consumers, the distinctions it must preserve, and evidence that
  would disprove it. Use the PR description; a separate plan is unnecessary.
  Keep independently shippable research, tooling and runtime work separate.
  If scope expands, state the added contracts and verification cost before
  implementing them; do not silently inherit a broader readiness claim.
- When fixing a finding, review the failed assumption through the whole path
  before choosing the regression case. Record whether the defect was already
  present or introduced by a fix. Resolve the demonstrated failure class or
  state the remaining gap; passing the reported example alone does not close it.
- Follow [contract review and completion](docs/testing-strategy.md#contract-review-and-completion).
  When multiple reviewers are requested, assign hypotheses and interacting
  boundaries explicitly. A reviewer may report no finding. Audit count and
  passing-test count are not completion criteria.
- Before reporting a PR ready, follow CI for the exact final head through
  completion, investigate failures, and recheck the current base and PR head.
  A new push invalidates the previous readiness result. A base update requires
  checking the combined candidate again; requalify affected evidence after
  code or dependency changes.

### Shared meaning and output-specific geometry

- Share authored identities, typed parent/endpoint references and display
  interpretation before projection. Keep pixel and terminal-cell layout rules
  in their owning adapters; a common semantic helper does not prove geometry.
- Test correspondence and connectivity alongside appearance. Inspect public
  identities, parents, endpoints and actual owned ink; raster checks cannot
  detect duplicate IDs or prove that stored ownership/ports describe a real path.
- Exercise bounded, purposeful combinations: nested containers with reciprocal
  or parallel edges, wide graphemes beside protected markers, and authored names
  that resemble generated IDs. Choose cases that challenge interacting rules,
  rather than duplicating isolated examples or creating another coverage roster.
- Bind review to the combined candidate and its final dependency revision.
  After a dependency update, rerun the affected contracts and recheck integration
  before declaring the candidate audited. An earlier review is evidence only
  for its recorded revision.
- Measure execution and download cost separately. Lazy evaluation can avoid
  computation while retaining code in the initial bundle. Check the actual
  module/request graph and compressed startup/lazy payloads before claiming a
  download reduction; report fully consumed receipts as well as text-only work.

## Pull requests — use the `good-pr` skill

Before opening or updating a PR, use the **good-pr** skill
(<https://github.com/adewale/good-pr>; install with `npx skills add adewale/good-pr`).
It evaluates a PR across seven dimensions and ships a readiness script and a
description template. Apply it to every PR in this repo.

The seven dimensions:

1. **Reproduction steps** — reference the issue; give the exact steps/probe a
   maintainer can run to reproduce the bug and confirm the fix.
2. **Visual evidence** — for visual/UI changes include captioned before/after
   renders (generated artifacts preferred). If a geometry change is below visual
   perceptibility, say so honestly and let the quantitative metric stand as the
   evidence — do not pad the PR with near-identical screenshots. Attach renders
   to the PR (uploaded images or a CI artifact) rather than committing new files
   under `docs/pr-assets/`, and never make a test read PR evidence: the
   regression protection belongs in a semantic test of the current render.
3. **Code that fits** — match existing patterns, naming, and comment density; no
   unrelated refactoring smuggled in.
4. **Tests that prove the fix** — tests must fail when the fix is reverted.
   Verify red→green and state the result (e.g. "N tests fail without the fix").
   For bug fixes, demonstrate the intended failure and passing repair at the
   owning boundary. The optional `scripts/ci/red-green.ts --base <sha>` diagnostic
   can help; one failing assertion does not prove every changed contract.
   Behavior-preserving refactors do not need a failing-base test or opt-out label.
5. **Scoped and safe** — one concern, minimal diff, full test suite run, risks flagged.
6. **Standalone description** — what / why / how / testing / risk, understandable
   without reading the diff.
7. **Trust** — be honest about readiness, limitations, and any test that is a
   regression guard rather than a bug-discriminating test.

Do not create a PR unless explicitly asked.
