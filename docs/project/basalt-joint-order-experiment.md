# Joint terminal and channel ordering in Basalt

**The prototype missed the 25% target.** Across the 117 real diagrams that invoke the layered solver, direct joint routing saved 10.1% of calling-thread CPU and guarded routing saved 4.7%. Neither configuration saved 25% on any of the 12 traversals. Keep these switches experimental.

The [prototype branch](https://github.com/adewale/agentic-mermaid/tree/prototype/basalt-joint-order) descends from [the four-intervention experiment](https://github.com/adewale/agentic-mermaid/tree/0e4102231). The control was [Basalt c06d12aa9](https://github.com/adewale/agentic-mermaid/tree/c06d12aa9). Both timed modes used one compiled renderer from [e3d528223](https://github.com/adewale/agentic-mermaid/tree/e3d528223). The remaining changes through [1b0472c2d](https://github.com/adewale/agentic-mermaid/tree/1b0472c2d) cover a regression test, diagnostics and the latest plan document. The renderer defaults to the original route pipeline. The CPU results include the earlier prototype changes as well as the additions described below. The individual ablations measure quality only.

## What ran

1. **Joint ordering.** In `plan/channel-order.ts` and `plan/planner.ts`, include pinned contacts, retained routes and moving ends in a common face order. Look through the first turn to the separate lane. Require every straight reservation to leave space for the terminals on either side. Fit the remaining ends in channel order. Choose feasible track depths by counting crossings on the turn and both adjoining legs against fixed channels. Keep room beside the physical group title and check the proposed marker envelopes. Depth choices are local and bounded.
2. **Component fallback.** In `plan/components.ts`, capture the original paths and label positions. Form connected components over route ordinals. Join competing departures, arrivals and shared tracks. Check for crossings between original and newly proposed routes as well as between new routes, since a partial restoration can introduce a collision absent from either full drawing. Restore the geometry and captions of a conflicted component and include its routes in the residual contract pass.
3. **Two policies.** Direct mode tries the planner on all eligible graphs. After restoring components it allows the existing bundler to run. A long labelled reciprocal return can request an additional obstacle and approach repair. Guarded mode can bypass the planner for inseparable fans, paired caption conflicts, loops and unsupported inputs. It can also roll back the candidate on failed allocation or unsafe group clearance. It enables rebundling after restoration. Some later steps still examine the whole drawing, including caption placement when reservations fail.
4. **Separate experiment.** An optional title-width bound in `candidate-selection.ts` can skip routing an unreadable first placement when group widths cannot change and a certified readable alternative has already won. The main CPU comparisons kept it disabled. Its internal comparison list omits the unscored candidate, while the placement attempt count remains two.

All paths above are relative to `src/basalt/graph`. The runtime has no per-diagram switches, cached reference output, or access to evaluation scores.

## First-render measurements

Each comparison uses its own control. A positive number is a saving. The primary 95% intervals resample paired processes and diagrams. Fixed-panel intervals resample paired processes only, keeping these exact diagrams.

| Arm | Inputs | Basalt ms | Trial ms | Saved | 95% interval | Fixed-panel 95% |
|---|---|---:|---:|---:|---:|---:|
| Direct | 117 solver | 2,711.3 | 2,436.3 | 10.1% | 2.6% to 17.7% | 7.9% to 13.8% |
| Guarded | 117 solver | 2,638.1 | 2,513.8 | 4.7% | −4.6% to 13.9% | 0.3% to 7.5% |
| Direct | 8 dual | 861.1 | 715.5 | 16.9% | −1.9% to 30.0% | 11.5% to 23.7% |
| Guarded | 8 dual | 886.6 | 754.6 | 14.9% | −11.4% to 35.4% | 5.9% to 22.7% |

On the 109 single-candidate diagrams the savings were 7.0% and −0.4%. On all 217, including 100 solver bypasses, they were 9.3% and 4.3%. The geometric mean reductions on the 117 were 9.6% and 3.2%. Counting the CPU of the whole process, including concurrent JIT and collection work, gave 9.5% and 5.6%.

## Where the savings came from

Each pair of CPU times is control → trial, in ms. The last two columns use the direct results. Guarded had the same score outcomes. The counts include both attempted candidates.

| Diagram | Direct ms | Guarded ms | Change against Basalt | Planned edges restored |
|---|---:|---:|---|---:|
| flowchart #6 | 26.0 → 20.5 | 27.2 → 24.1 | 2 fewer bends | 0 |
| flowchart #7 | 24.9 → 22.2 | 31.7 → 30.2 | 2 fewer bends | 0 |
| flowchart #98 | 34.8 → 24.9 | 37.3 → 27.6 | tied | 0 |
| frankenmermaid-14 | 196.0 → 159.6 | 198.5 → 151.9 | tied | 13 |
| mermaid-3739 | 115.1 → 128.9 | 111.9 → 129.3 | tied | 12 |
| mermaid-5094 | 65.4 → 75.6 | 67.2 → 80.5 | tied | 0 |
| pele-100 | 139.5 → 112.2 | 141.8 → 157.4 | 8 fewer bends | 36 |
| xmiksay-mermaid-397 | 259.3 → 171.6 | 270.9 → 153.6 | 1 fewer crossing, 2 fewer bends | 20 |

* The eight used 31.8% of the direct control’s CPU and contributed 145.6 ms, or 5.4 percentage points, to the saving across 117. If the other 109 diagrams stayed unchanged, the eight alone would have to become 78.7% cheaper to deliver 25% overall. Holding the measured single-candidate gains constant, they would still have to become **63.7% cheaper**. Holding the measured dual gains constant, the 109 would need a **28.8%** reduction.
* Direct saved 275.0 ms against a 677.8 ms target, leaving 402.8 ms to find. Even choosing the faster renderer for each input retrospectively, at zero selection cost and ignoring quality, saves only 15.6% in this comparison. This is a diagnostic based on point estimates.
* `xmiksay-mermaid-397` contributed 87.7 ms of the direct improvement and 117.4 ms of the guarded improvement. Excluding it leaves **7.6% direct and 0.3% guarded** savings across the other 116. Individual rows are noisy. In particular, the guarded version bypassed some cases, so an apparent slowdown there is not a clean estimate of the cost of a single branch.

## Quality and correctness

The score compares misleading findings first, then crossings, placement issues and finally bends, with lower counts preferred. Equal scores include unchanged SVGs. We separately compared ordinary certification and strict API acceptance, the content and order of layout elements, declared connector decorations, and pairs of edges sharing a destination point. The extra challenges contain 200 generated graphs, three retry cases and 24 changes of direction on the original eight. Counts below overlap since the 656 include the 217, and the 117 include the eight.

| Inputs | Policy | Better | Equal | Worse | Ordinary passes lost | Strict successes lost |
|---|---|---:|---:|---:|---:|---:|
| 8 dual | Both policies individually | 4 | 4 | 0 | 0 | 0 |
| 117 solver | Direct | 27 | 78 | 12 | 0 | 2 |
| 117 solver | Guarded | 19 | 98 | 0 | 0 | 0 |
| 656 real | Direct | 32 | 608 | 16 | 0 | 2 on the 217 checked |
| 656 real | Guarded | 23 | 633 | 0 | 0 | 0 on the 217 checked |
| 203 stress | Direct | 28 | 145 | 30 | 1 | 2 |
| 203 stress | Guarded | 0 | 203 | 0 | 0 | 0 |
| 24 direction changes | Direct | 13 | 4 | 7 | 0 | 2 |
| 24 direction changes | Guarded | 12 | 8 | 4 | 0 | 2 |

* All eight passed ordinary and strict certification in both policies. Direct changed all eight SVGs. Guarded changed six and bypassed the planner entirely on `mermaid-3739` and `mermaid-5094`. The eight kept identical canvas areas, ordered content and decoration signatures, and had no new shared destination pairs or increases in individual quality findings. These checks and side-by-side previews are limited evidence of legibility.
* On the 117, direct lost strict acceptance for `frankenmermaid-16` and `mermaid-660`. The strict checker rejected deviations of 74.4 px on Recording → Stopping and 18.3 px on Sa0 → Sa1 despite clear lanes. Ordinary certification alone would miss both. Guarded kept 74 SVGs byte-identical and changed 43. Four changed drawings grew in area, including two 10.6% increases on flowchart examples 92 and 93 that eliminated a crossing and two bends each.
* Guarded kept 197 of 203 stress SVGs unchanged. Direct lost ordinary certification on stress case 39, with a text overlap and caption conflict. It also introduced four shared destination pairs across the stress suite.
* Both policies failed strict rendering of the LR and RL versions of `frankenmermaid-14` after three attempts. In LR, T → O deviated 27.7 px despite a clear lane. Crossings rose from 20 to 39 and area grew 44.9%. In RL, K → O deviated 38.7 px and crossings rose from 56 to 59. In the TB versions of `pele-100` and `xmiksay-mermaid-397`, guarded introduced two and three additional under-title findings respectively. The latter also added two crossings. On RL `mermaid-3739`, direct reordered the edges. Comparing the sorted content confirmed the same 19 nodes, 24 edges and one group.

## Mechanism and next work

### Which interventions earned their keep?

An untimed comparison on the eight held the inputs and scorer fixed and changed one set of switches at a time.

| Change from the previous prototype | Better | Equal | Worse | Lost ordinary passes |
|---|---:|---:|---:|---:|
| Previous four interventions | 3 | 2 | 3 | 1 |
| Add joint ordering alone | 3 | 2 | 3 | 0 |
| Add component fallback alone | 3 | 3 | 2 | 0 |
| Add both | 4 | 3 | 1 | 0 |
| Both plus rebundling | 4 | 3 | 1 | 0 |
| Both plus rebundling and reciprocal return repair | 4 | 4 | 0 | 0 |

* On `pele-100`, the previous prototype had 34 crossings and an unverified result. Joint ordering alone passed but left 28 crossings. Restoring components alone recovered Basalt’s 20 crossings with 130 bends. Combining them kept 20 crossings and cut bends to 122. Rebundling reduced this to 118, against Basalt’s 126.
* On `mermaid-3739`, even rebundling left three crossings and 36 bends. Repairing the labelled return from E to B restored one crossing and 32 bends. The direct policy requested this repair on both candidates. On the 117 it requested seven repairs overall.
* On the eight, 16 placements yielded 15 finished routes. Direct returned 12 of 78 components to existing contract handling. Those components contained 203 edge instances, 81 of which the planner had already decided. Nine attempts mixed retained and returned components. Guarded returned 7 of 53 components and reversed 69 decisions. Six attempts mixed both outcomes before any whole-candidate rollback.

### How much would perfect candidate prediction save?

A separate source trace matched the selected state by object identity. It measured preparation through placement and initial route extraction, followed by route completion through final canvas and junction expansion. Three fresh, shuffled runs per mode verified every rendered hash against the production panel. All modes selected the second candidate on seven diagrams and the first on `pele-100`. For `mermaid-5094`, which abandoned its first route, we charged the interval up to the second placement, including exception handling.

| Source mode | Unselected route CPU as share of 117 | Unselected placement plus route CPU | Range for both across three runs |
|---|---:|---:|---:|
| Basalt | 8.9% | 14.3% | 13.9% to 14.6% |
| Direct | 6.9% | 12.9% | 11.2% to 13.7% |
| Guarded | 7.9% | 13.9% | 13.8% to 14.1% |

These are fractions of each mode’s own remaining CPU. They exclude most scoring and certification. They assume zero-cost prediction with no effects on reuse, JIT or collection. Applying the direct fraction to the 89.9% of production CPU still consumed gives roughly **21.7%** total savings. The corresponding guarded estimate is **18.0%**. Both are illustrations combining separate runs, with no evidence that such a predictor exists. The fixed-title bound actually skipped just one completion, on `xmiksay-mermaid-397`. The direct trace put that completion at 1.8% of its 117 CPU. Enabling the bound preserved public SVGs and receipts on 217 comparisons against direct. No speedup from this optional switch is included in the production results.

### Where the CPU went

A second instrumented source experiment split route stages in three shuffled runs. On the eight, mean direct route time was 407 ms against 243 ms for the earlier aggressive prototype. Snapshotting and identifying components took just 5 ms direct. Rebundling and post-freeze obstacle repair took 44 and 59 ms respectively. Contract settlement rose from 58 to 86 ms and caption handling from 36 to 59 ms. The stages include the work of all attempted candidates. These runs overlapped other checks, so use them to prioritize investigations. The production panel supplies the speed estimates.

On the 117, guarded rolled back 15 candidates on 15 diagrams. Those diagrams together consumed 81 ms more than their controls, or 3.1% of baseline panel CPU. The measurement includes the full render. Eliminating the rollback bookkeeping alone cannot recover that whole difference.

1. **Give the planner a safe way to decline earlier.** Before committing to a turn, check the straight corridor and the swept title band, including neighboring faces and the last approach to a marker. Use the four direction failures as regression tests. Validate the resulting suffix to catch a clear lane that appears after a neighboring route moves.
2. **Make repairs local too.** Record which tracks, obstacles, caption boxes and endpoints each decision reads. After restoration, revisit only the connected set of edges sharing those resources, expanding on first new contact. Keep global handling for unresolved interactions. Compare all changed edge paths, labels and strict results against the reference. Optimizing the component lookup alone would recover little.
3. **Address work on the other 109.** In direct source traces, planning, contract settlement, and caption reservation and placement consumed 283, 233 and 129 ms there. Avoid recomputing the same occupancy and clearance facts in each pass. Track the number of unchanged routes revisited. Gate the change on the total CPU of the 117 and on separate strict, score and visual checks for each challenge case.

### Validation limits

With the experiment off, all 656 real SVGs and public receipt digests matched the control, including identical strict results on the 217 checked. The focused routing, planning and selection tests passed (169 tests in 26 files), as did typechecking and lint on the changed TypeScript files. The full repository CI suite was not run on this branch. A score tie does not establish visual equivalence. Both experimental modes have known counterexamples.

## Reproduction

Use Linux x64, Bun 1.4.4 and installed sibling trees for the control and prototype. Build each with `node_modules/.bin/tsup --no-dts`. Run from the prototype root. Set `extra` to the absolute path of extra.json in the evidence archive. For a real-only probe, omit the last two arguments in the second loop.

```bash
set -eu
unset BUN_OPTIONS
base="$(cd ../basalt-control && pwd)"
out="$(mktemp -d)"
export AGENTIC_MERMAID_JOINT_PAIR=0
export AGENTIC_MERMAID_GAP_PLANNER=skip
features=declined,close,captions,clipped,gaps,sides,ink,deps,rawsides,joint,components
for arm in direct protected; do
  if [ "$arm" = direct ]; then
    export AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT="$features,cbundle,returns"
  else
    export AGENTIC_MERMAID_GAP_PLANNER_CONSTRUCT="$features,guard"
  fi
  bun "$base/eval/basalt/probe/first-render-panel.ts" run --out "$out/panel-$arm" \
    --arm "base=$base" --arm "$arm=$PWD" --traversals 12
done
for arm in direct protected; do
  mode=joint
  if [ "$arm" = protected ]; then mode=joint-guarded; fi
  bun eval/basalt/probe/gap-four.ts "$base" "$out/panel-$arm/classes.json" \
    "$mode" "$out/real-$arm.json" "$extra" "$out/svgs"
done
echo "$out"
```

The panel uses 12 fresh processes for each comparison, a shuffle starting at seed 412775, two copies of each arm per process, and one uncached public SVG render per input per copy after import. Text spans were enabled. Output reuse and the layout cache were disabled. Both builds used the same inputs and order in each process. The cohort is defined by the original Basalt solver count, even when the prototype changed candidate behavior. Reported totals are sums of per-diagram medians of twin means. They exclude module import. Timing ran before the heavier tests, instrumented diagnostics and quality probes. All timed hashes were checked against separately certified output.
