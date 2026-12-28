# Lazy certification for SVG and layout receipts

Use the refined lazy implementation for the verify → SVG → layout workflow. Leave the public `certify` option off by default. Explicit certification still has a purpose when the caller needs the answer during its output call.

## Paired results

The table shows process CPU seconds over the same 5,776 steps in every cell. The savings column compares the two builds with `certify: false`. Positive savings mean less CPU. The final column measures the change from switching `certify` on in the refined build.

| Receipts read | Control off | Refined off | CPU saved and 95% interval | Control on | Refined on | Upfront CPU change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Neither | 176.24 | 172.87 | 1.9% (−1.5% to 4.8%) | 298.59 | 193.51 | +11.9% |
| SVG only | 236.00 | 194.63 | 17.5% (14.2% to 20.7%) | 295.64 | 198.56 | +2.0% |
| Layout only | 242.06 | 185.20 | 23.5% (20.2% to 26.6%) | 294.77 | 191.87 | +3.6% |
| Both | 314.23 | 198.65 | 36.8% (33.2% to 40.0%) | 307.93 | 199.54 | +0.4% |

| Receipts read, upfront off | Main-thread CPU, s | Mean process CPU, ms/step | Median elapsed, ms/step | P95 elapsed, ms/step |
| --- | ---: | ---: | ---: | ---: |
| Neither | 133.55 → 129.98 | 30.51 → 29.93 | 18.93 → 18.44 | 86.63 → 86.87 |
| SVG only | 181.90 → 146.47 | 40.86 → 33.70 | 23.81 → 21.00 | 122.17 → 97.46 |
| Layout only | 184.10 → 138.88 | 41.91 → 32.06 | 24.12 → 19.95 | 121.37 → 93.20 |
| Both | 239.98 → 150.20 | 54.40 → 34.39 | 30.47 → 20.94 | 160.31 → 98.09 |

## Check using the earlier benchmark setup

The original 40% figure came from a pair of long-lived Node processes on an otherwise idle machine with no CPU affinity restriction. I repeated both endpoints using those conditions, the original input order, the same warmups, the same three-layout control and the refined lazy build. Both runs use `certify: false` on the two output requests. Each left the result hashes unchanged on all 5,776 steps. They are separate checks of sensitivity to execution conditions and are not pooled with the single-CPU comparisons.

| Receipts read | Process CPU, s | CPU saved and 95% interval | Main-thread CPU, s | P95 elapsed, ms/step |
| --- | ---: | ---: | ---: | ---: |
| Neither | 161.30 → 159.74 | 1.0% (−1.0% to 2.9%) | 117.91 → 117.16 | 52.76 → 51.34 |
| Both | 294.66 → 175.84 | 40.3% (37.3% to 43.4%) | 216.57 → 130.44 | 100.14 → 57.56 |

With both receipts read, the isolated comparison reproduced the previous saving almost exactly. The paired four-way run measured a smaller gain. Use roughly 37–40% as the observed range for this corpus, and avoid treating it as a guaranteed minimum.

## Work and correctness

The untimed replay counted 5,836 layouts with upfront certification off and both receipts read. Every one of the 5,758 successfully verified steps took one layout. The other 18 preserved their negative verification outcomes and fallback behavior. The counts below include them.

| Upfront option | Paint checks after verification | After both output calls | After SVG receipt | After both receipts |
| --- | ---: | ---: | ---: | ---: |
| Off | 5,776 | 5,776 | 11,514 | 13,701 |
| On | 5,776 | 13,701 | 13,701 | 13,701 |

All timed comparisons returned identical verification, SVG and layout JSON, plus each requested receipt. The independent work-counter replay also reproduced the four response hashes for every step. There were no thrown errors in the timing inputs. The tests cover both receipt orders, repeat reads, caller mutation, delayed reads after intervening verifications, work limits and refusal behavior. The 656-original corpus, 12 targeted controls and 89 additional option cases matched the baseline on first and warm reads with upfront certification both off and on. Typechecking and lint passed, as did 753 focused tests with lazy evidence active. These checks leave other inputs and extension configurations unproven. The complete repository test suite was not run.

## Interpretation

The paired estimate with both receipts read is 36.8% CPU saved, compared with 41.5% for the earlier eager implementation against its own control. No 40% minimum is established. The 1.9% saving with neither receipt read is small and its interval includes no change. It is consistent with eliminating the large unread penalty. The two lazy variants were measured in separate experiments with different control timings, so small differences between them are inconclusive.

The clearest effect of setting `certify: true` in the refined version is the 11.9% extra CPU when neither receipt is read. With both read, switching it on changes the total by 0.4%, well inside the observed uncertainty. The count replay shows why. On successful verifications, it moves the same 7,893 additional paint checks from reads to output calls. An SVG-only or layout-only reader can avoid a distinct proof by leaving certification deferred. The two producers often share evidence, so skipping a receipt does not necessarily avoid a second proof.

For rollout, retain the producer-specific byte and envelope checks, the work-budget fallback and the caller-isolation tests. Add a byte budget for pending fragments and selected rows before wider use. Recheck the cache-hit behavior when verification and receipt access alternate between different documents.

## How the result was obtained

The control is the three-layout agent-step code at `f9f7519b0`. That commit combines Basalt `304e1bafd` with `basalt/agent-step` at `b63d93ada`. It already reuses both outputs. Its public receipt getters can still require fresh layout when the certificate is missing. The earlier eager prototype is `243b0f6dd`. It computes proof during verification even if neither output will be certified.

The first lazy implementation, `01ada55e3`, retains the selected geometry long enough to generate producer-specific evidence when requested. It avoids solving again but still runs the ordinary drawing producer again for a direct proof. With upfront certification disabled, the first comparison measured these process CPU seconds over the same 5,776 steps.

| Receipts read | Control | Eager | Lazy from geometry | Lazy saving vs control |
| --- | ---: | ---: | ---: | ---: |
| Neither | 162.33 | 179.28 | 164.45 | −1.3% |
| SVG | 232.24 | 178.65 | 180.47 | 22.3% |
| Layout | 233.20 | 179.16 | 181.16 | 22.3% |
| Both | 305.12 | 178.61 | 189.26 | 38.0% |

The refined build, `3d5f576fb`, keeps the validated direct drawing's original fragments and inspection allowance until evidence is demanded. On a direct proof it resumes paint inspection and checks the original envelope. It no longer invokes the drawing producer a second time. Where SVG and layout use that same producer, either receipt can initiate the proof and the other can reuse it. Staged SVG still uses its own writer, original selected rows, viewport and work checks, and requires exact agreement on the secured SVG. There is no shortcut from a verification verdict to a paint certificate. The refinement also eliminates intermediate field arrays while copying caller-visible records. The timing difference between versions does not isolate those two changes.

The library keeps the latest verification's proof factories in a weak map keyed by private output cache entries. The first read upgrades a still-current output with a private certificate charged to the existing weight budget. Neither the receipt nor a long-lived public layout owns the geometry. The next verification drops pending factories. An eviction, changed key, unsupported producer or unavailable proof leaves the normal fallback active. Late reads across multiple interleaved sources can therefore cost more than the immediate sequence measured here. Outstanding fragments and rows are outside the cache's byte accounting until consumed or released. The lifetime is limited to one verification. There is no independent byte cap on that pending state.

## Benchmark contract

- Used the same 5,776 source versions as the previous experiment. The 644 real documents span 33 families. The 5,132 edits are deterministic applications of the typed editing API. Twelve flowcharts unsupported by that editing model remain in the original-diagram correctness corpus. This replay is a workload proxy. No user traffic was sampled.
- Used separate Node 24.19.0 processes with tsup 8.5.1 builds, the normal text spans and output cache, and 16 throwaway warmups. Each reading pattern ran on its own CPU under Linux. A single worker at a time processed a complete sequence in randomized build order, preserving edit order and using the same shuffled document order. For the final comparison the control and refined builds ran with both settings on the same CPU. The earlier experiment ran the two settings in separate rounds. Compare each version to its own matched control. Single-CPU affinity changes the absolute times from the earlier unpinned experiment.
- Each step includes verification, rendering SVG, obtaining and serializing layout JSON and serializing the selected receipts. Hashing and comparing the entire requested response takes place outside the clocks. Reported CPU is process user plus system CPU during the calls. This excludes source editing, imports, IPC, server transport and client work. A separate cumulative process counter includes hashing and background work between steps.
- Each configuration traversed the complete set once. The paired 95% intervals use 4,000 bootstrap resamples of whole diagram sequences, keeping all edits and all arms together. These describe sensitivity to the mix of diagrams. They cannot establish run-to-run reproducibility of a small difference.
- The path is opt-in with `AGENTIC_MERMAID_VERIFY_EVIDENCE=lazy` before import. The public boolean `certify` is separate. It is passed to both output requests and controls when proofs are demanded. Verification always runs its own required checks. The evidence here is specific to the library workflow.
