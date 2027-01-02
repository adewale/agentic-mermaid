# Direct rendering experiment

This branch asks how much work can be deleted while preserving the rendered result on the real Flowchart and State panel. It uses Basalt `cb517b993` as the reference. The product changes are on the normal path. The disruptive comparison only runs in a separate Bun process under `kernel-trial.mjs`.

## Contract and evidence

| Producer | Consumers | What would disqualify the replacement |
| --- | --- | --- |
| Request reader and grammar | Layout, editor, diagnostics and receipts | Changed property access, cleanup, errors, digests, parsed graph or source location |
| Placement | Routing, candidate comparison, budget and fallback | Different snapped edges, labels, identity, clipping, selection, work refusal or failure order |
| Candidate searches | Route certification, drawing and layout API | Loss of an admissible winner, tie change, new work refusal, changed geometry or leaked proposal |
| SVG and ink production | Paint checks, security, SVG and receipt callers | Different bytes, evidence, accessors, warnings, strict results or resource charges |

The normal path must recompute each input. Compare real outputs before interpreting timings. The supplied checks reject differences in default SVG, serialized receipt, layout and its receipt, painted SVG, scored metrics, observed fallback, strict and styled results and both terminal forms. A clean panel cannot prove equivalence for every input. Use the owning unit suites for limits, malformed inputs, callback observations and rollback. Any change that intentionally moves geometry needs its own visual review.

## Reproduce the public API run

Use Linux with glibc, Bun 1.4.4 and the project's installed build dependencies. Supply `PELE_DIST` as the absolute path to the released Pele 1.13.0 `dist/pele.js`. Set `PELE_ROOT` to a separate source checkout of obsidianmd/pele at `3a2f075ee0c3d914f0fad3545fc0f193693975ac` for the optional placement experiment. Run from this worktree with no local modifications.

```sh
set -eu
: "${PELE_DIST:?point to pele/dist/pele.js}"
lab=$(mktemp -d)
echo "$lab"
panel=eval/basalt/probe/first-render-panel.ts
git worktree add --detach "$lab/base-tree" cb517b9936f938c257462462c6b38f3efa0248f3
bun "$panel" build "$lab/base-tree" "$lab/base"
bun "$panel" build . "$lab/trial"
export AGENTIC_MERMAID_EXPERIMENTS=text-spans
export AGENTIC_MERMAID_ELK_CACHE=0
bun eval/basalt/first-render-check.ts "$lab/base" "$lab/base.json"
bun eval/basalt/first-render-check.ts "$lab/trial" "$lab/ship.json" "$lab/base.json"
for seed in 936759 412775 532822; do
  bun "$panel" run --out "$lab/svg-$seed" --seed "$seed" --traversals 20 \
    --arm base="$lab/base" --arm trial="$lab/trial" --arm pele="$PELE_DIST"
done
bun "$panel" run --out "$lab/receipt" --mode receipt --traversals 20 \
  --arm base="$lab/base" --arm trial="$lab/trial" --arm pele="$PELE_DIST"
```

The panel measures calling-thread CPU in milliseconds, one fresh process per traversal, with a seeded order of diagrams and arms. It loads every Basalt build as two copies and pools them, because identical code loaded twice in one process renders about 5% cheaper; the copies' ratio is the A/A control, and it refuses a third build or uneven copy counts (`docs/project/basalt-perf-programme.md` row 6). An earlier recipe ran `eval/basalt/first-render.ts` with base loaded twice beside one trial, which reads a change that does nothing about 5% slow; its figures before 26 December carry that bias. Compare ratios from one run, never absolute times from two. For receipts AM reads and serializes the entire receipt. Pele supplies only SVG. Input imports, process launch, network, PNG, cache hits and worker CPU are outside the claim.

## Experiment with an alternative solver and a shorter route pipeline

```sh
bun eval/basalt/kernel-trial.mjs "$PELE_ROOT" matrix "$lab/base.json" \
  "$lab/matrix.json" 3 "$PELE_DIST"
```

Bun module substitution is local to this command. The harness leaves source interpretation, text measurement, node sizes, output policy, final layout and paint checks, and the receipt API with Agentic Mermaid. Its four source variants are interleaved with released Pele. The full source control must match the independent Basalt captures.

| Mode | Placement | Route pipeline |
| --- | --- | --- |
| standard | Prototype | Prototype |
| peer | Pele compound layout where admitted | Prototype |
| short | Prototype | Shape clipping, parallel lanes, closing checks, translation and notes |
| both | Same as peer | Same as short |

The third and fourth modes deliberately remove alignment, bundling, candidate searches and caption repair. They test what those operations cost and what breaks. The adapter rejects unsupported hierarchy segments, group endpoints and self-loops, and uses the ordinary solver for those cases. Direct singletons and linear paths can bypass the adapter. Count actual substitutions and include all fallback costs. The adapter is an experiment with specific spacing and routing choices. Losses can also arise from the translation between engines. There is no general claim about the visual quality of an independently rendered Pele SVG.

These modes are diagnostics only. They must not select production results or consult the reference to decide which renderer gets an input. Compare the prototype and the released Pele entry within each experiment because build format, warm-up and module sharing differ.
