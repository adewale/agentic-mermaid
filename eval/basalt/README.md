# Basalt oracle and diagnostics

## Pinned public-artifact collector

`trident-config.json` pins Basalt's reviewed collector independently of the
product diagnostics' older library API. Preparation verifies its clean source
and locked dependencies without replacing product-library links.
The current pin is the exact collector used for the fresh reviewed original-AM
Fidelity panel; historical timing rows retain their own recorded revisions.
Set `MERMAID_REFERENCE_DIR` to an installed pinned oracle for collection: the
CLI's global guard checks it before dispatching command-specific `--reference`.

```sh
bun eval/basalt/trident.ts --prepare-only
bun eval/basalt/trident.ts davebench:node --help
```

The launcher forwards collector commands and their exit status. Collection is
local-only; static preparation and help are CI-safe. Artifact/corpus selection,
A/A calibration and remaining qualification follow
[the plan](../../docs/project/basalt-backend-plan.md#5-baseline-with-trident).

## Exact geometry oracle

The oracle copies the **actual** current pipeline's positioned payload,
its public family view, and every enabled graph pass after its contracts and
rollback complete. Each graph attempt has a distinct number; the `initial`
checkpoint precedes its first pass. Schema 2 additionally captures each actual
post-snap kernel placement before family extraction: ordered boxes, ports,
labels, edge sections and junctions, including single-node bypass. Cache
hit/miss/disabled and bypass kinds remain in the evidence; exact comparison
checks placement geometry and checkpoint order independently of cache policy.
Schema 1 captures are rejected and must be recaptured. Rejected attempts remain
visible. Positioned
geometry includes prepared text and route metadata; producer decisions and
top-level certification reports are excluded. This exact structural comparison
is deliberately stronger than coordinate equality. A metadata-only difference
must be classified in review, never hidden with a numeric tolerance.

The corpus is `realDiagrams`: official syntax examples at the harness's pin and
user-issue fixtures from the selected checkout. Sources are byte-hashed into the
manifest so different inputs cannot pass as equal work. Numeric values stay
exact, including coordinates outside the ELK grid; `offGrid` reports these in
the public view. It never rounds them to make Phase A pass. Missing diagrams,
geometry, pass checkpoints, or changed sources fail comparison. Equal refusals
are **not run**, not matches, and produce a nonzero exit status.

```sh
# Use a clean checkout with the observation hook. Keep artifacts outside Git.
bun eval/basalt/capture.ts --root /path/to/oracle --out /workspace/basalt-evidence/reference
bun eval/basalt/capture.ts --root /path/to/candidate --out /workspace/basalt-evidence/candidate
bun eval/basalt/compare.ts --oracle /workspace/basalt-evidence/reference \
  --candidate /workspace/basalt-evidence/candidate --out /workspace/basalt-evidence/diff.json
```

`--family <id>` and `--id <substring>` narrow capture. `--look <name>` selects a
look. A pre-existing manifest is never overwritten. A capture records the
producer checkout's HEAD and dirty paths, including untracked source;
dirty-source comparisons
exit nonzero and are exploratory evidence only. A repeated-current-pipeline
match checks harness repeatability, **not G1 against Basalt**. It establishes
none of G2–G8. The synchronous diagnostic observation scope is internal,
restores on throw, and cannot leak into async work or callback-triggered layout.

A slab lane can pass `--adapter /path/to/adapter.ts`. Its default export must
implement `OracleAdapter` from `oracle.ts`, synchronously copying slab geometry
into the same semantic placement/final/view/pass checkpoint shapes. Each
placement must include its owned port/label rosters, even when empty. The schema describes
comparison output, not production storage. Identity references, prepared text,
route points, label seats, ports, and marker metadata must survive that
projection; a public-view-only match is insufficient. Adapters outside the
selected checkout or absent from Git are marked unqualified. Adapter
dependencies must also belong to the candidate revision when making a gate claim.

## Direct graph placement

`place.ts` checks the flowchart/state direct builder against a frozen schema 2
reference. It observes the actual family-prepared graph and options, including
current degradation overrides, and supplies a target closure to the same
maintained authored-input rules. The direct target records flat local handles,
resolves endpoints once, builds the existing kernel model without an ElkNode
input/output tree or stringified result cache, and retains placement in an
identity-bound grid slab. The unconnected-leaf path shares the existing size
arithmetic and avoids resolving the kernel provider. Diagnostic probes receive
private numeric LayerReuse copies and cannot change the legacy candidate's reuse.

```sh
bun eval/basalt/place.ts --reference /workspace/basalt-evidence/place-kernel-reference \
  --out /workspace/basalt-evidence/direct-placement.json
```

The report distinguishes **direct kernel placement** from the downstream
checks, which still execute the legacy pipeline. It does not claim a family
cutover or G1–G8. Its private source-occurrence identity table is diagnostic;
production `placeGraph` accepts the caller's existing semantic identity table
and explicit root/edge owner indices. Public Scene identity admission and direct
slab downstream integration remains separately qualified. Class/ER/requirement
have different producers and are not covered by these two builders.

The direct slab consumer currently refuses port-label geometry rather than
rounding or dropping it. The frozen flowchart/state portfolio contains 900
source ports and no port labels across its 224 checkpoints; this limitation
therefore affects none of those observed cases. Existing kernel unsupported
cells remain unsupported; this lane changes no placement algorithm. Clean
revision/provenance is required for a qualified report, as for the full oracle.

## Direct graph routing checkpoints

`route.ts` compares the actual slab extraction, layer alignment, peer-sizing
port-lane, peer-centering, rank-distance, bundle, shape-clipping, symmetric-fanout, symmetric-parallel and duplicate-lane consumers against the same frozen flowchart/state source. It retains
source occurrences, prepared text, hierarchy segments and presentation separately from
mutable raw-pixel boxes, paths and anchors. Shared controllers use the existing
iteration order, arithmetic and shape/marker admission predicates. Candidate
writes and rejected proposals use the slab journal; variable-length replacements
retire the old point range while preserving the path and unrelated row references.
Retired capacity is currently retained and the spatial index rebuilds by revision;
this makes no performance claim.

Fanout retains the default producer's private staged-label factory. The direct
consumer stages actual paths/anchors in a nested journal and restores them before
publishing selected seats. Grouped captions use the same simple clearance,
complete shape/header/shaft/marker paint supports and four-million-unit policy.
The source plain-data walker and revision authority remain unchanged. Direct
stability admission walks the shared metadata projection and charges numeric
scalar slots separately; it never constructs positioned geometry records.
Route arrays and their vertices stay disjoint through the current source
constructors. A label may borrow an own-route vertex, including the degenerate
midpoint fallback. Request-local write provenance retains that relation without
coordinate comparisons or old geometry records. Path/anchor publication, source
private-copy publication and rollback preserve the original reference decisions;
the stability meter saves the four duplicate x/y field/value visits. Owning tests
compare the actual old and direct whole-paint admission at that work boundary,
including an invisible short route whose ink guard does not refuse it.

Parallel routing discharges the genuine placement reservation against current
faces, or runs the original general-lane search. Reserved seats publish only
paths/anchors; general lanes also clear certificates and record construction.
The harness compares that actual `tracksSeated` decision, current construction
membership and source symmetry/crossing budgets as well as geometry. Later
passes must consume the decision returned by this execution. Each source attempt
also compares actual stage10 enablement. Disabled executions must preserve the
post-fanout geometry and slab revision; absent source checkpoints cannot hide
candidate writes.

Duplicate lanes consume the actual preceding reservation decision. Their
journalled proposals retain the original directed-pair/span overlap authority,
local crossing allowance per repaired pair and single work budget shared across
the bounded endpoint-offset trials. Numeric pair measurements borrow each path
once and discard those reads before editing. Only integer contributions survive
between writes; actual incident route writes and rollback update them. Labelled
inner rescue retains the private marker-bound and label-peer semantics. Both
enabled and skipped source11 executions compare the unconditional post-state;
skips must leave the slab revision unchanged.

```sh
bun eval/basalt/route.ts --reference /workspace/basalt-evidence/place-kernel-reference \
  --reference-source /path/to/clean/reference-checkout \
  --out /workspace/basalt-evidence/direct-route.json
```

Each retained checkpoint compares exact geometry and the source's before/after
bend, straight-route, port-attachment, crossing and peer-symmetry measurements. The source
checkout must be clean at the capture revision; its original rubric measures
the retained source payload independently of the candidate's lifted helpers.
The report follows all nineteen graph stages over real flowchart/state inputs.
It compares original per-pass budgets, source bundle construction and actual
parallel, duplicate and note-stage execution decisions. Disabled note stages
must preserve geometry and revision. Final candidate selection, canvas/title,
writer integration and direct warm-cache equivalence remain separate gates.
Centering keeps the original bounded
paint-support packing, source ordering and soft budgets. Its direct candidate
stages real slab edits in a nested journal and republishes only the accepted
edit sequence; the default path retains its established private candidate.
The symErr metric still uses the rubric's strict body-gap predicate, distinct
from the controller's center-distance preference. On soft-budget rejection,
rollback restores bodies, group/canvas frames, active point/path ranges, source
contacts, reserved label frames, anchors/presence and metadata. Prepared text,
source semantics and effective style are unchanged by the controller. The
frozen source's original hard rubric independently reads both before/after
payloads in evaluation; production does not add an unused hard sweep.
Symmetry is currently measured over the actual numeric roster before/after;
this checkpoint makes no incremental-counter or G7 claim.

Rank distance preserves authored classification, scope units, monotone shove
and overlap ordering, bottom-up container insets, exact section-stretch/contact
arithmetic and bounded reconnect search. The direct path writes actual body and
group frames, source contacts, route ranges and anchors. Indexed candidates
retain the original narrow overlap/frame predicates, including prior active
pairs that part after movement. Nested journals implement both the placement
`unmoved` fallback and the routes-only occurrence retry; existing refusal and
prepared-text fallback behavior remain unchanged.

Bundling retains the current fan/bus ordering, paint/marker gates, contact and
false-reading trade. Direct route-range trials use the actual slab journal and
restore before publishing accepted paths. The legacy path keeps its private
staged roster, cache-copy behavior and neighborhood factory. Source member
indices and valid construction records are observed from an unchanged frozen
producer execution, whose geometry must itself match the saved capture; missing
ownership checkpoints fail. Candidate construction tokens stay attached to
paths through label metadata replacement, and records/membership roll back.
Relative construction coordinates remain only as the existing decision evidence.
Pre-certificate bend contributions require both membership and current valid
construction evidence. Real path writes, construction and preserving rewrites
update those contributions; straight-route counts remain independent. The old
producer's live rubric, with its actual member set/records, independently checks
before/after bundle budgets. Post-bundle route mutations must use the owned
`setRoute`/access setters so evidence and counters are revalidated.

Clipping shares the original duplicate-filter→boundary-trim→source-clip→target-
clip sequence, followed by explicit construction renewal. Its actual port-rate
and endpoint-approach contributions enforce the existing improve-only approach
budget and conditional port-rate allowance; failure escapes without cosmetic
rollback. Approach contributions are initialized only when consumed, follow
real route/body writes, and restore lazy absence as well as numeric values on
nested rollback. The frozen producer supplies both live metric readings and
post-clip construction ownership; unknown or missing boundaries fail.

Ordinary caption shifts, terminal-slot seating and labelled off-outline repair
share the existing source rules. Caption seating uses simple paint clearance,
then explicitly retries off-trunk seats; it retains the installed midpoint when
both searches fail. Missing anchors append owned text points and journalled
edge metadata, so nested rollback restores absence without a removal shortcut.
Live cache eligibility uses the same execution, effective-style identity and
current custom-profile authority as default layout; it does not survive scope
escape or a nested execution.

Arrival trials execute the genuine route-contract producer inside a fresh
points-only copy lifetime, with the input eligibility the stage itself has; the
default layout's trials run on an unregistered roster. The constructor journal restores source
references, claims, construction and geometry on return or failure; the original
label reference is retained while point arrays and vertices are fresh. Closing
keeps the original required straight/bends allowance. The sequential runner uses
the existing numeric consumers and retains the actual parallel and repair results.

Legacy downstream comparison checks source preservation and does not count as
direct final geometry or G1. An in-order positioned-layout cache hit has no
direct checkpoints and stays not run; a separate cold execution can supplement
it without replacing its retained warm capture.

## Stage and typed-edit diagnostic

```sh
bun eval/basalt/bench.ts --family flowchart --id flowchart.md#0 \
  --out /workspace/basalt-evidence/stages.json
bun eval/basalt/bench.ts --family flowchart --id flowchart.md#0 \
  --edits /workspace/basalt-evidence/edits.json --dry-run \
  --out /workspace/basalt-evidence/edit-validation.json
```

An edits file is an array of `{ "id": "<real diagram id>", "op": <typed mutation> }`.
It invokes `mutate` then the public SVG API on the changed typed diagram. Use
`@@` inside a label to insert the iteration number and avoid retained output
answers. Edits absent from the file are explicitly **not run**; invalid edits
are errors. `--dry-run` validates rendering and typed edits without publishing
timings. Normal runs default to five source warmups and twenty repetitions.

Stage durations are inclusive: ELK nested inside layout is not additional work.
Repeated-source rows permit caches and are labelled as such; they cannot stand
in for distinct-input warm rendering. Samples retain consumed output byte
counts, runtime, CPU, source revision and dirty status. Only the bench role
publishes timings collected on a quiet machine. These diagnostics do not replace
Trident's equal-work/A-A baseline or any cutover gate. Existing exploratory
scripts under `probe/` retain their original narrower claims.

## Pipelines

Every gate and probe here that takes a pipeline takes one of three values
(`pipelines.ts`) and refuses any other:

| value | what renders |
|---|---|
| `current` | the graph-kit switch at `'current'`. A family whose old layout is deleted has no current pipeline, so Basalt serves it here too. |
| `default` | what ships: the switch and the installed families as a package entry leaves them. |
| `basalt` | all ten graph-kit families on Basalt: the default, plus the families in `src/basalt/graph-kit-pending.ts`. |

They are the values of `g1b.ts capture --pipeline`, `kit-oracle.ts --pipeline`
(arm B: `default` or `basalt`), `ci/digest.ts <checkout> <pipeline>` and the
unit run's `AM_TEST_BACKEND`. `probe/cold.mjs` and `probe/profile.mjs` name
their arms `public` (`current`) and `basalt` (Basalt's private public-render
scope); `cold.mjs heap` compares the reference checkout's `current` (the
diagram is a Flowchart, whose old pipeline is deleted here) with `default`.

The names do not prove what ran, so each tool observes, untimed, whether
Basalt laid out or wrote a render before it compares anything, and fails
with "both arms ran the same pipeline" when an arm is not what it claims.
Where a family has no current pipeline, the comparison is between checkouts:
capture the baseline from one that has it, or from the base revision.

```sh
bun eval/basalt/g1b.ts capture --out /tmp/g1b/base --root ../base-checkout --pipeline current --families c4
bun eval/basalt/g1b.ts capture --out /tmp/g1b/head --pipeline default --families c4
bun eval/basalt/g1b.ts classify /tmp/g1b/base /tmp/g1b/head
```

## Kit oracle

`kit-oracle.ts` is the identity proof for moving the graph kit to Basalt
(decision 14). It renders every real diagram of the ten graph-kit families
(flowchart, state, agentflow, usecase, swimlane, c4, block, er, class,
architecture: 370 of `realDiagrams`) through arm A, the public call with the
graph-kit switch at `'current'` (the current pipeline), and arm B, the same
call on Basalt (`--pipeline`, see [Pipelines](#pipelines)): Basalt where it
serves the request (the synchronous staging scope, or the lazy async one for
`svg-lazy:default`). A family whose old layout is deleted has no arm A: the
oracle names it and leaves it out. `probe/cold.mjs` and
`probe/profile.mjs` likewise time their `public` arm on the current pipeline. Output kinds: SVG with
the default style, `look:tufte`, the three sketch looks and
`layoutSafety: 'strict'`, lazy async SVG, PNG, the resolved Scene, layout
JSON and `verify`. Every SVG kind also compares the certificate's verdicts
(`#cert`: status, scope, attempts, repairs, issue codes) and the full receipt
(`#receipt`, which includes work counts).

```sh
bun eval/basalt/kit-oracle.ts --quick              # every eighth diagram per family + landmarks
bun eval/basalt/kit-oracle.ts --families class,er  # one package's families
bun eval/basalt/kit-oracle.ts --aa --time none     # A/A: both arms public, expect all identical
bun eval/basalt/kit-oracle.ts --cache --kinds svg:default,svg:tufte --quick
bun eval/basalt/kit-oracle.ts --json > report.json # differences, declines and timing rows
```

The table counts identical / different / B-declined per output and family.
B-declined means Basalt's staged renderer declined or was never asked, and
the reason column says which: a declined arm still renders through the public
path, and a bracketed count is a declined output that nevertheless differs
(a leak). Differences give the first differing byte and the bytes around it.
The ELK cache and the position cache are off: with them on, whichever arm
renders a source first decides the certificate the other reports. `--cache`
checks that explicitly, in two child processes with the caches on (A then B,
and B then A), against each arm's cold output.

`--time` (default `svg:default`) interleaves A, B and A again per diagram, as
`probe/cold.mjs paired cold` does, and prints per family the geometric-mean
B/A ratio with a seeded 95% bootstrap interval, the A/A control and the
per-input A/A band, which is how per-family G7 is read. Flowchart and State
have no arm A since decision 71: their G7 is `probe/first-render-panel.ts`
with two arms, a build of the reference checkout (`reference.ts`) as the base
and a build of the head, each run as twin copies. A later package that
gives Basalt its own Scene or PNG producer adds a `basalt` function to that
kind in `KINDS`; nothing else changes. Like the other tools here it writes
nothing to the repository and has no tests of its own. Each diagram costs
about 37 renders (22 compared, 15 timed), so the whole corpus took 28
minutes on a shared 4-vCPU machine; use `--quick`, `--families` or `--kinds`
per package.

## Verification gates G1a and G1b (decision 25)

`kit-oracle.ts --g1a` is G1a (plan §6): over the selected real graph-kit
diagrams and two one-step variants of each (an edge added between the first
and last top-level node, an isolated node added), written by the typed
editing surface, the current pipeline and the one compared with it
(`--pipeline`) must render without
error, draw every node, container and relation of the parsed model exactly
once (`g1a.ts` reads `data-id`, `data-from` and `data-to`), have no hard
rubric violation, and give a certificate no worse than the current
pipeline's unless `g1a-allow.json` lists the source with a reason. Flowchart
and State have no current pipeline since decision 71: their baseline
certificate comes from the reference checkout (`reference.ts`, revision
5ba757a3d, a one-commit clone made on first use under the user cache
directory, outside the repository so `bun run test` does not collect it),
rendered in a child process (`reference-status.ts`). Another family with no
current pipeline is checked on Basalt alone. It exits
1 on any failure and reports time per pipeline and option cell. On a quiet 4-vCPU machine the ten
families take about 1.5 minutes.

`g1b.ts` is G1b: `capture` writes one SVG set (per diagram the SVG, and in
`index.json` the certificate, public layout and painting), for a
pipeline (`--pipeline`) and a checkout (`--root`); `classify` puts each byte
difference between two sets in numeric (within 1e-6, passes), geometric
(invariants and `quality:impact` metrics unchanged), worse, or unclassified,
and fails on any of the last three without an entry in
`g1b-approvals.json` naming the diagram and class. Two certificates agree when
everything in them does but the work count (`checks.operations`, decision 28).

Both gates also run a fixed option matrix (`option-matrix.ts`, decision 35):
a sample of real diagrams again under each of `font: 'Arial'`, a fresh
`idPrefix`, `compact`, `security: 'strict'`, `graphLayout: { quality:
'balanced' }`, `embedFontImport`, `shadow`, `look:tufte` and `look:hand-drawn`. A finding's id carries its
cell, `fixture/pele-100.mmd [font-arial]`, and so does the approval that would
pass it. `--cells a,b` narrows the cells; `--families` and `--ids` narrow the
sample too, so the sample's other families run only without `--families`.
G4 (`src/__tests__/pipeline-self-identity.test.ts`) and the memory check
(`probe/cold.mjs heap`) read the same module.

```sh
bun eval/basalt/kit-oracle.ts --g1a --families flowchart,state
bun eval/basalt/g1b.ts capture --out /tmp/g1b/reference --root "$(bun eval/basalt/reference.ts)" --families flowchart,state
bun eval/basalt/g1b.ts capture --out /tmp/g1b/basalt --pipeline basalt --families flowchart,state
bun eval/basalt/g1b.ts classify /tmp/g1b/reference /tmp/g1b/basalt
bun eval/basalt/g1b.ts capture --out /tmp/g1b/base --root ../base-checkout   # two revisions
```

## One-shot start cost

`bun eval/basalt/probe/oneshot.mjs [checkout] [base-checkout]` prints import and
first-render time in fresh processes for the packaged Node entry, the CLI and
the library from source under Bun, with quartiles and the paired change against
a base. Run `bun run build` in each checkout first. About a minute; no threshold.

## Growth with size (`probe/scale.mjs`)

`bun eval/basalt/probe/scale.mjs [checkout]` prints, as JSON in about two minutes, thread CPU against size for the
real Flow/State diagrams and five generated families (chain, fan, grid, labelled DAG, nested groups; 10 to 200 nodes),
the growth exponent of every pass with a 95% interval, and the CPU share of the heaviest 10% of real diagrams.
Inputs are fixed, so two checkouts are measured on the same sources; real exponents still move by about 0.1 between runs. It is a
reported measure without a threshold. Real diagrams decide: growth seen only in a generated family is not a reason to change a pass.

## Local CI (`ci/`)

GitHub CI is not used for the Basalt work (plan decision 26), so these scripts
run its steps on any machine with the repository and `bun install` done.

| Command | What it does |
| --- | --- |
| `eval/basalt/ci/ci-local.sh <checkout> [base-rev]` | Runs the steps of `.github/workflows/ci.yml` that need no other platform, in order, and writes one log per step and a PASS/FAIL summary under `${CI_OUT:-/tmp/am-ci-local}/runs/<sha9>/`. It includes the browser end-to-end files on the installed Chromium (`CI_BROWSER_E2E=0` skips them). The header lists the steps it covers and the jobs it cannot. |
| `eval/basalt/ci/diff.sh <base-sha9> <candidate-sha9>` | Compares two runs: step status, new failures and fixed ones. Rerun each new failure's file alone before calling it real; a loaded machine produces timeouts. |
| `eval/basalt/ci/lane-check.sh <checkout> [--output-change]` | What a lane runs before it reports: both typechecks, lint of the changed files, the corpus digest, the heap kept per render (`probe/cold.mjs heap`) when `src` changed outside the tests, and the test files related to the change in the default and Basalt modes. Rules for lanes and reviewers are in `docs/project/basalt-lanes.md`. |
| `bun eval/basalt/ci/digest.ts <checkout>` | The G1 corpus digest: every real diagram rendered cold then warm. A change meant to keep output unchanged prints its base's digest with `errors 0`. |

