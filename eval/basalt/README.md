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

## Exact geometry and the per-stage parity tools

`capture.ts` and `compare.ts` copied the old Flowchart/State pipeline's
positioned payload and every graph pass checkpoint, and `place.ts` and
`route.ts` compared Basalt's direct placement and each route stage with
them. That pipeline is deleted (decisions 71 and 78), and these tools with
it; their last revision is the reference checkout's (`reference.ts`,
5ba757a3d), where they still run. The gates that compared with it (G1a, G1b,
the heap gate) take their baseline from that checkout. `oracle.ts` keeps
`snapshot` (exact values, sorted keys, no rounding), the producer
`revision` and `trackedChanges` that `bench.ts` records, and `routeGeometry`,
the evaluation projection of Basalt's route rows.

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
| `basalt` | all ten graph-kit families on Basalt: the default, plus, in a checkout older than ER's cutover, the families no entry loads. |

They are the values of `g1b.ts capture --pipeline`, `kit-oracle.ts --pipeline`
(arm B: `default` or `basalt`), `ci/digest.ts <checkout> <pipeline>` and the
unit run's `AM_TEST_BACKEND`. `probe/profile.mjs` names its arms `public`
(`current`) and `basalt` (Basalt's private public-render scope);
`probe/cold.mjs` times this head's public render (`head`) against the
reference checkout's `current` (`reference`, decision 87); `cold.mjs heap` compares the reference checkout's `current` (the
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
oracle names it and leaves it out. `probe/profile.mjs` likewise times its
`public` arm on the current pipeline. Output kinds: SVG with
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
have no arm A since decision 71: their G7 is `probe/cold.mjs paired`, this
head against the reference checkout (`reference.ts`) in one process (decision
87); `probe/first-render-panel.ts` compares a build of each, run as twin copies. A later package that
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

