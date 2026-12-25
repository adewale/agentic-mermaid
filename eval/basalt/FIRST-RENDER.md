# Comparing the first-render prototype

This branch changes the ordinary rendering path. It is an experiment against `56af9d84f`, with no change to the release branch. The test is whether work can be removed while preserving every built-in Flowchart and State drawing, diagnostic, limit and refusal. First compare an extraction of the base against an extraction of this branch. A changed result disqualifies a speed claim. Keep generated evidence outside Git.

| Producer | Consumer | Check |
| --- | --- | --- |
| Request resolution and Flowchart statement reader | Parser, host, receipt readers | Preserve option capture and source coordinates. Compare both digests in the serialized receipt and errors at limits. |
| Placement, route index, temporary fan proposals | Candidate selection and evidence | Preserve endpoint order, clipping, label positions, work bounds, rollback and final layout. Check geometry and failed attempts even when SVGs match. |
| Typed SVG and paint writer | Output policy, default and strict callers | Compare actual strings, scores, certification, work counters and strict refusals. No evidence may be lost by a late read. |

## Reproduce locally

Use Linux with glibc, Bun 1.4.4, the project's installed build dependencies, and a separate installation of Pele 1.13.0. Set `PELE_DIST` to its absolute `node_modules/pele/dist/pele.js` path. Start at the root of this worktree after committing any prototype changes to be evaluated. The second base copy controls for run order and runtime variation. The commands use Git archives and write no tracked outputs.

```sh
set -eu
: "${PELE_DIST:?Set PELE_DIST to the installed Pele module}"
lab=$(mktemp -d)
echo "$lab"
prepare_build () {
  mkdir "$lab/$1"
  git archive "$2" src scripts/build tsup.config.ts tsconfig.json package.json | tar -xf - -C "$lab/$1"
  ln -s "$PWD/node_modules" "$lab/$1/node_modules"
  (cd "$lab/$1" && ./node_modules/.bin/tsup --no-dts)
}
prepare_build base 56af9d84f7ad9ad1e6c1c859c31c6394d4b7c7e1
prepare_build trial HEAD
mkdir "$lab/aa"
cp -R "$lab/base/dist" "$lab/base/package.json" "$lab/aa"
ln -s "$PWD/node_modules" "$lab/aa/node_modules"

export AGENTIC_MERMAID_EXPERIMENTS=text-spans
export AGENTIC_MERMAID_ELK_CACHE=0
bun eval/basalt/first-render-check.ts "$lab/base" "$lab/base.json"
bun eval/basalt/first-render-check.ts "$lab/trial" "$lab/trial.json" "$lab/base.json"

for mode in svg receipt; do
  bun eval/basalt/first-render.ts "$lab/base/dist/index.js" "$lab/trial/dist/index.js" \
    "$PELE_DIST" "$lab/$mode.json" 7 "$mode" "$lab/aa/dist/index.js"
done
```

The panel comes from `realDiagrams()` and the family router. Check the reported input count and input digest when comparing runs. The starting panel contains 180 Flowcharts and 37 State diagrams. The independent correctness check covers default SVG plus receipt, strict and styled SVG, layout plus receipt, Scene-based quality scoring, fallback observations, ASCII and Unicode. It compares actual SHA-256 hashes for large payloads, and reports differences by source and field. It cannot establish equivalence on untested inputs.

The timing command measures the built public entries. All arms get the same seeded input order. Execution order within each input is shuffled. Set `FIRST_RENDER_SEED` to an unsigned 32-bit integer to repeat with another order. The first traversal starts after import with no prior diagram renders in those modules. Further traversals recompute each drawing with finished-output reuse disabled. Text, defaults and JIT state can survive. The first-render claim concerns a new diagram in a running engine. Startup, network cost, PNG and repeat-cache latency are outside the measure.

Times are calling-thread CPU in milliseconds. The summary reports both the geometric mean and sum of per-input medians. Use the additional base arm to judge noise, and avoid interpreting small ratios from a busy host as release evidence. `receipt` includes the first receipt read and JSON serialization. Pele is always charged for its SVG call only, so the receipt trial measures the additional AM contract. The two renderers need not produce identical SVGs. Each timed AM output must match the base and every engine must be repeatable on the same input.
