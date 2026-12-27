# Can one plan replace Basalt’s routing corrections?

**Keep this experiment off by default.** On the 117 solver inputs the aggressive prototype saved 22.2% of first-render thread CPU. It lowered the quality score on 17 diagrams and lost two strict passes. The guarded prototype preserved the measured scores on real inputs and used 3.5% more CPU. It still regressed on generated inputs.

## What changed

The experiment starts after the layered solver. It still pays for parsing, the solver, candidate selection and SVG production. The scope is replacing work between initial geometry and the selected drawing.

1. **Give the rank gap authority over routes.** In `graph/route/pipeline.ts`, freeze solver rows, honor minimum link ranks and enter `graph/plan/planner.ts` directly. Fit legal intervals, keep fixed runs and separate disconnected components when one physical depth cannot satisfy a shared track number. Skip provisional placement and most repair passes. Keep clipping, parallel and duplicate handling, residual contracts, origin translation and notes.
2. **Fit ends together.** In `graph/plan/sides.ts`, order by approach, split at fixed barriers and subtract pitch before pooling adjacent violations. Fit each continuous run in linear time after sorting. A fixed run is optimal for its chosen pitch and cuts. Assigning ends across barriers and choosing among faces remain heuristic.
3. **Recheck only changed dependencies.** In `graph/route/contracts.ts` and `graph/route/contract-lanes.ts`, suspend write-free failures until the geometry changes. On revisions, requery the spatial index and compare the dependencies of the affected blocker query. Preserve retry order, rollback semantics and the cap. A previously empty region can acquire a blocker.
4. **Reserve ink before publication.** In `graph/plan/ink.ts` and the planner, account for marker reach, label halo and remaining shaft. Publish a complete set of label seats or keep the established placement path. Revalidate after movement. This protects label placement and still leaves a separate requirement to check marker against marker.

Paths above are relative to `src/basalt`. `graph/plan/admit.ts` declines coupled candidates early and rolls back unsuccessful attempts in guarded mode. It uses graph and geometry properties. It never reads diagram identifiers or reference outputs.

## Measurements

Basalt `e6c04d28e` (same production source as decision 90 at `c06d12aa9`) and experiment `d89f5c053`, Bun 1.4.4 on Linux x64. Each comparison has its own paired control. Use the within-row change because the host load and JIT state vary across experiments.

| Experiment | Control ms | Trial ms | Total CPU saved | 95% interval for savings | Geometric mean saving | Whole process CPU saving |
|---|---:|---:|---:|---:|---:|---:|
| Aggressive | 2,835.4 | 2,206.0 | 22.2% | 14.5% to 29.5% | 15.6% | 22.1% |
| Guarded | 3,068.3 | 3,175.5 | −3.5% | −9.0% to 4.8% | 2.2% | −3.0% |
| Dependencies only | 3,735.7 | 3,687.1 | 1.3% | −9.0% to 10.9% | 0.0% | 4.7% |

A negative saving means a slowdown. The panel shuffled 217 real Flowchart and State inputs in each of 12 new processes, with two copies of each build. The baseline classified 100 solver bypasses, 109 single-candidate and eight double-candidate inputs. The 117 are fixed by the baseline. Each source is rendered once per copy after import, with output reuse and layout caches disabled. The primary statistic is the sum of per-input medians of twin-averaged thread CPU. It excludes import time. The process CPU column includes background threads. Other checks shared the machine.

The primary 95% intervals resample processes and inputs together 1,000 times. Resampling processes alone with these 117 inputs held fixed gave 19.5% to 26.4% savings for aggressive and −6.0% to 2.7% for guarded. Only four aggressive traversals and zero guarded traversals saved 25%. On all 217 the aggregate savings were 19.9% and −3.1% respectively.

## What the speedup costs

| On the 117 | Identical SVG | Changed, tied | Better | Worse | Lost certification passes |
|---|---:|---:|---:|---:|---:|
| Aggressive | 27 | 50 | 23 | 17 | 2 |
| Guarded | 86 | 21 | 10 | 0 | 0 |

The score compares misleading findings, crossings, placement findings and bends in that order, with painted text included. Of the 17 regressions, three first worsened on misleading findings, eight on crossings and six on bends. The two lost passes are included in the 17. They changed from passed to unverified and strict rendering refused the output. Distinct marker bounds overlap. This does not establish actual painted pixel overlap.

The 217 underwent strict comparison. All 656 real diagrams underwent rendering with certification enabled. Changed drawings were checked for the ordered quality tuple and a signature over node IDs and labels, edge IDs, endpoints, visibility and labels, and group IDs, labels and membership. The signatures matched. Across 656, aggressive changed 118 SVGs with 21 regressions. Guarded changed 49, with 14 improvements and 35 ties. Guarded introduced no new exact shared target endpoint pairs on the real corpus. These checks leave spacing, aesthetics, the intent of shared paths and other properties open to visual review. The guard was developed against the real inputs, so generalization is a separate question. Of 117 inputs, 112 already passed certification on Basalt, and five were unverified. Aggressive reduced the pass count to 110. Guarded retained 112.

An independent deterministic stress probe used 200 generated drawings across four orientations plus three earlier retry counterexamples. Guarded left 140 SVGs unchanged, tied on 18, improved 15 and worsened 30. All 30 were fan-outs. The first worse dimension was crossings in 27 cases, bends in two and misleading findings in one. Certification status and strict acceptance stayed the same. For example, this drawing gained two crossings while remaining certified.

```mermaid
flowchart TD
N0[WWW]
N1[WWWW]
N2[WWWWWWWWWWWW]
N3[WW]
N4[WWWWWWWWWWWWW]
N5[WWWWWWWWWWWWWWWW]
N0 -->|caption 12| N1
N0 --> N2
N0 -->|caption 0| N3
N0 --> N4
N0 -->|caption 24| N5
```

In this case the solver's five contact x-coordinates were 374.94, 388.45, 401.96, 415.48 and 428.98 in target order. The planner changed the second to 368.94 and the fourth to 434.98, inverting each outer pair. The two outer terminals were already fixed. The free ends were sorted, yet the allocation across the fixed barriers broke the overall order. This happened in the planner, before the residual contract pass.

Ablating individual shortcuts on the 120 generated fan-outs did not restore quality. Restoring bundling produced 32 regressions, row placement 32, port alignment 31 and row plus port alignment 31. Twenty-four regressed under every one of those configurations and the initial guard. This is a reason to test the order invariant on real mixed faces, including the trunk proofs in decision 90.

A stage probe recorded strict reversals of same-direction contacts on the same node and axis from extraction to plan. Across the 63 changed guarded stress fan-outs, reversals occurred on 26 of 30 regressions and six improvements. Across the aggressive 117, they occurred on seven regressions, three ties and one improvement, including the large win on `xmiksay-mermaid-397`. Measure local crossings when an order changes. An automatic fallback on any reversal would discard valuable plans.

A separate untimed patch used original contact coordinates to choose which side of a fixed barrier each free end should use. It solved the example above and reduced stress regressions from 30 to 25. On the real corpus only two SVGs changed relative to guarded, both for the worse. `beautiful-mermaid-64` went from zero to two crossings and `mermaid-6138` from one to four. The patch is excluded from this branch.

With the experiment off, all 656 SVGs and receipts matched control byte for byte. With only dependency tracking on, all 656 also matched. The separate dependency-only timing was particularly noisy. Fixed-input savings ranged from −5.3% to 9.5% in the process bootstrap, and the geometric mean ratio was 1.000. On an intermediate planner build, instrumentation showed 58 of 232 retry attempts suspended and 1,138 of 6,713 blocker evaluations avoided. Independent recomputation agreed on the reused answers. The smaller operation count has yet to yield a reliable end-to-end CPU gain.

## Where to intervene next

A 25% reduction requires 708.8 ms on the aggressive control. The observed 629.3 ms leaves 79.5 ms to find even if all quality issues could be fixed for free. With a free fallback for every regression the gap to target is 315.4 ms.

* The aggressive run saved 302.5 ms on 109 single-candidate inputs and 326.8 ms on eight double-candidate inputs. One input, `xmiksay-mermaid-397`, saved 133.2 ms and improved from 33 to 32 crossings and 99 to 92 bends. The guard excludes it. Reuse the independent parts of a coupled drawing, with ownership and old/new extents tracked for each affected component.
* The 17 lower-scoring diagrams contributed 235.9 of 629.3 ms saved. A hypothetical free selector restoring Basalt on those inputs leaves 393.5 ms, or **13.9%**. Retaining only the 73 measured faster, non-regressing cases leaves **14.7%**. Even ignoring quality and choosing the faster build retrospectively on every input saves **23.8%**. This comparison does not bound a redesigned planner.
* Guarded accepted at least one plan on 45 diagrams, saving 77.7 ms there. Nine had rollbacks and cost 55.5 ms extra. The other 63 cost 129.3 ms extra. Differences on those 63 include build, JIT and dependency effects. The accepted subset contains only **19.0%** of control CPU. Even zero total rendering time on that subset cannot save 25% alone.
* In `mermaid-4458`, the contacts E→F and M→F are 1.70 px apart. In `pele-100`, t01→t12 and PDE_1030→t12 are 3.23 px apart. Pin residual terminals and their transformed marker envelopes before assigning straights. Test the entire face after clipping. Fit the contested region jointly or send it back to original routing together. Preserve owner order through channels, turns and branches.
* In `mermaid-660` and `mermaid-7964-flowchart`, parallel runs land 3.625 px from a group wall. Reserve parallel wall exclusion strips for the actual span and recheck the clipped path. Permit legal perpendicular crossings. In `pele-3-grouped-fan-in`, treat the group title and all entering strands as one decision.

## Algorithms worth testing

1. **Respect order through the entire channel.** [Graphviz’s orthogonal router](https://gitlab.com/graphviz/graphviz/-/blob/65627dabff6a057b9268c7c660b6843b6fed93c2/lib/ortho/ortho.c#L689-855) and [MSAGL’s bundle base fitter](https://github.com/microsoft/automatic-graph-layout/blob/06178b7a9909ba97481a9d2a0def486c1f4b250f/GraphLayout/MSAGL/Routing/Spline/Bundling/BundleBasesCalculator.cs#L15-L62) separate relative order and physical position. Carry the relative order of a pair through shared corridors. Track whether a turn reverses the coordinate convention. Delay slot assignment until the split order is known. Test the mixed cases below alongside the trunk proofs in decision 90.
2. **Choose among discrete placements around held ends.** Keep the [isotonic projection](https://github.com/cran/isotone/blob/5295bef1992d4756d1e42561dce8aa860312f6c0/inst/doc/isotone.pdf) for a known continuous run. For a face with holes, generate a small sorted set of feasible seats and compute `D(i,j) = min(D(i,j−1), cost(i,j) + D(i−1,pred(i,j)))`. A state fits the first i ordered terminals in the first j seats. The first term skips a seat. The second spends it and leaves a compatible prefix. This assumes earlier compatible choices form a prefix and the cost is additive. Check tiny instances against exhaustive enumeration. A cross-face move, shared marker or pairwise crossing cost can break these assumptions.
3. **Make the labelled section private.** [ELK’s LabelDummySwitcher](https://github.com/eclipse-elk/elk/blob/b00ee8ada86fbb0ee19b107a4f26c81886d9da44/plugins/org.eclipse.elk.alg.layered/src/org/eclipse/elk/alg/layered/intermediate/LabelDummySwitcher.java#L46-L78) splits the owner key across labels. Disallow a shared trunk across a label that needs its own leg. Carry only a few non-dominated alternatives with identical future feasibility, following [Knuth’s TeX active and passive lists](https://github.com/TeX-Live/texlive-source/blob/trunk/texk/web2c/tex.web#L16096-L16217). The final paint certificate remains required.
4. **Retry an interacting region.** [Adapton](https://github.com/matthewhammer/matthewhammer.github.io/blob/7d2b54d07721f5eb68ab1c1f36da87fa32ad00f0/adapton/adapton-pldi2014.pdf), [Dynadag](https://gitlab.com/graphviz/graphviz.gitlab.io/-/blob/4f7b93cc2abf761b1e7560f60ac38f55c448c942/static/documentation/NW01.pdf) and [libavoid](https://github.com/mjwybrow/adaptagrams/blob/840ebcff20dbba36ad03a2160edf7cbaf9859984/cola/libavoid/router.cpp#L1550-L1635) suggest retaining dependency incidence. Index both occupied and empty query regions. One unchanged blocking witness can suffice for a Boolean answer, as in [Knuth’s watched literals](https://github.com/shreevatsa/knuth-literate-programs/blob/7329bc594a3afc004ef850241abe6c399dc05aa8/programs-orig/sat13.w#L746-L815). A nearest free coordinate has stronger dependencies. Charge the maintenance time to each render.
5. **Use search sparingly.** For a small contested fan, one primary item per edge needs one alternative. Secondary items represent exclusive slots. [Knuth’s DLX2](https://github.com/shreevatsa/knuth-literate-programs/blob/7329bc594a3afc004ef850241abe6c399dc05aa8/programs-orig/dlx2.w#L17-L28) colors allow a proved compatible shared trunk and [SSXCC](https://github.com/shreevatsa/knuth-literate-programs/blob/7329bc594a3afc004ef850241abe6c399dc05aa8/programs-orig/ssxcc.w#L203-L266) gives a reversible sparse active set. A matching color alone cannot prove clear ink. Limit search and preserve deterministic output order separately. Ordinary well-separated single jogs give acyclic strict crossing preferences, so reserve [GraphBase’s component algorithm](https://github.com/ascherer/sgb/blob/bf93bd70fa1e0dbfb011214ca97c9c2cf8763edf/roget_components.w#L247-L358) for actual cycles.

These are implementation hypotheses from selected primary sources. The existing prototype already implements the continuous fit, conservative dependency validation and a split into independent components on infeasible common depths.

## Reproduction

Use two installed worktrees in sibling directories and build each with `node_modules/.bin/tsup --no-dts`. Run the following from the prototype root. Keep the two build directories separate. The first-render probe copies each build. It also verifies repeatable output across copies and processes.

```bash
set -eu
unset BUN_OPTIONS
base="$(cd ../basalt-control && pwd)"
out="$(mktemp -d)"
panel="$base/eval/basalt/probe/first-render-panel.ts"
export AGENTIC_MERMAID_GAP_PLANNER=skip
features=declined,close,captions,clipped,gaps,sides,ink,deps,rawsides
for arm in broad safe deps; do
  export AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT="$features"
  if [ "$arm" = safe ]; then export AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT="$features,guard"; fi
  if [ "$arm" = deps ]; then
    export AGENTIC_MERMAID_GAP_PLANNER=off
    export AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT=deps
  fi
  bun "$panel" run --out "$out/panel-$arm" --arm "base=$base" --arm "$arm=$PWD" --traversals 12
done
unset AGENTIC_MERMAID_GAP_PLANNER AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT
for mode in broad guarded off deps; do
  bun eval/basalt/probe/gap-four.ts "$base" "$out/panel-broad/classes.json" "$mode" "$out/real-$mode.json"
done
echo "$out"
```

Use `samples.json` for paired raw timings and the paired `real-*.json` for hashes, receipts, statuses, plan traces and changed-layout findings. The timed hashes matched the independently scored SVGs. Keep generated data outside the source tree.

## Validation scope

The expanded experiment kept the original renderer on by default. All 154 focused tests passed. Core and repository type checks, lint, dependency audit, G1a, website regeneration and lazy and synchronous browser bundle checks passed individually. G1a covered the available graph-kit cases. Its log lists 20 variants it could not construct. The default-path corpus audit ran in 12 shards after the single-process audit exceeded local memory. Across 4,448 inputs including looks and 7,997 format checks it reported 0 hard findings, 72 soft findings and 0 render errors. This default-path coverage does not extend to the opt-in planner. The local run skipped Docker font regeneration and Chromium website payload checks. The full unit suite and human visual sign-off remain outstanding.
