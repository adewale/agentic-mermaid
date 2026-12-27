# Basalt can answer both receipts from one layout

This is an opt-in experiment for a library caller that verifies a source, gets the SVG and the public layout, then reads both receipts. Keep the feature off by default until the caller can signal that it needs this evidence. An agent step that will always serialize both receipts is a good place to use it.

## Edit workload

Both packages used the same source on every step. The values below include all 18 negative verification results. They were identical in both packages. Restricting the sample to successful verification steps gives 40.73% process CPU savings.

| Workload | Steps | Process CPU, s | CPU saved | Elapsed p50, ms | Elapsed p95, ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Both receipts read | 5,776 | 275.99 → 163.62 | 40.7% | 20.36 → 13.37 | 94.09 → 51.98 |
| Edits only, originals excluded | 5,132 | 244.00 → 145.06 | 40.5% | 20.51 → 13.31 | 93.85 → 51.53 |
| Neither receipt read | 5,776 | 154.82 → 170.37 | **10.0% more** | 12.36 → 13.82 | 49.57 → 53.79 |

Reading both receipts saved 112.37 process CPU seconds, or 19.45 ms per step on average. Main-thread CPU went from 202.82 to 119.96 seconds. Total elapsed time in the calls fell from 202.18 to 119.45 seconds. The paired 95% bootstrap interval for the process CPU saving was 38.4–42.8%. 622 of 644 sequences were faster on process CPU. The flowchart and state sequences saved 43.0% and the other 31 families together saved 38.9%. All measured hashes matched. No calls threw in this workload.

At the two endpoints, the extra CPU paid for unread evidence was 15.55 seconds and the saving for reading both was 112.37 seconds. With the same diagram mix, linear interpolation breaks even at 15.55 / (15.55 + 112.37), or 12.2% of steps reading both. At 50% consumption the model predicts 22.5% savings. These are projections. Consumption may correlate with diagram cost, one-receipt use was not measured and the edit workload ran once. A production caller that knows it will consume both receipts can select the fast path directly.

The untimed replay of these same steps counted 17,318 → 5,836 request layouts. The control used three layouts on 5,724 successful verification steps and two on 34. All 5,758 used one on the prototype. This includes all 1,008 steps descended from the 112 editable solver-panel documents. The 18 negative results took two or five layouts and were left in the timings. Reading the receipts triggered 11,514 → 32 certificate rerenders. The observer still counted 13,744 paint certification checks, down from 17,290. Both receipts preserved 5,627 passed and 149 unverified statuses. Verification success and a passed paint certificate are different properties.

## Original flowcharts and state diagrams

Every original in this panel went from three request layouts to one with either way of asking. CPU totals are seconds per traversal. Each row is a separate comparison. The subsets overlap.

| Workflow | Process CPU, control → prototype | Saved | Main thread, control → prototype | Saved |
| --- | ---: | ---: | ---: | ---: |
| 217, receipts read afterwards | 17.23 → 10.67 | 38.1% | 10.89 → 6.89 | 36.7% |
| 117 solver diagrams | 15.43 → 9.23 | 40.2% | 9.47 → 5.77 | 39.0% |
| 8 dual-candidate diagrams | 4.89 → 2.64 | 45.9% | 2.73 → 1.46 | 46.5% |
| 100 without the solver | 1.80 → 1.44 | 20.0% | 1.42 → 1.12 | 21.3% |
| 217, explicit `certify: true` | 18.60 → 11.43 | 38.6% | 11.48 → 7.35 | 36.0% |
| 117 solver diagrams, explicit | 16.71 → 10.00 | 40.2% | 9.99 → 6.24 | 37.6% |
| 217, both receipts unread | 9.87 → 11.00 | **11.4% more** | 6.19 → 7.08 | **14.4% more** |

On the 117, delayed-read process CPU savings across three rounds were 40.7%, 39.1% and 40.7%. Of the 117 sources, 115 used less process CPU on average. The elapsed p95 fell from 298.0 to 178.8 ms. The pilot pays to collect evidence even when nobody asks. With both receipts unread the baseline already does one layout.

## Original-diagram correctness checks

Across 656 real originals the two builds returned the same verification, SVG bytes, layout JSON, both serialized receipts and certificate records. This held for both immediate and deferred certification and a warm replay in reverse receipt order. Both receipts reported 649 passed and seven unverified. Of the 656, 655 verified successfully. Every one of those went from three layouts to one, and from one more layout on a warm replay to zero. Verification of `official/gantt:gantt.md#6` already failed, so both builds took the original fallback of five layouts for delayed reads and three for explicit certification.

Twelve controls also matched. They include changed padding, caller writes, a pre-existing uncertified entry, strict security, strict unverified glyphs, reporting then refusing a paint failure, and a Scene text-budget refusal.

The built packages also agreed on 89 extra cases with non-default options. In each mode 85 produced both receipts, including 82 that verified successfully. Four refused invalid widths, invalid colors, strict unverified glyphs or bad styles. All first and warm responses matched. The two typechecks and lint of changed TypeScript files passed. The focused tests passed with verification evidence enabled and disabled, with nine additional work-limit cases and 723 layout, paint and certified-SVG checks on the prototype. I did not run the complete repository test suite.

## What the prototype actually removes

Verification already selects geometry and draws a cross-checked Scene. The control retains the SVG and layout values for the next public calls. The missing pieces are the proofs their respective producers would give. Delayed reads ask those producers for certificates and each repeats layout. An explicit ask also repeats layout because an uncertified entry cannot satisfy the request.

The prototype extends ordinary drawing validation in `src/scene/positioned.ts` to capture the layout evidence. When the staged graph writer serves SVG, `src/basalt/graph/verified-svg.ts` writes the selected rows, runs the actual paint and work-limit checks, secures the SVG and requires identical bytes. The writer supplies its own viewport. Copying the verification certificate would be unsafe. For example, the ordinary writer reported width 2535.24248047 on `fixture/mermaid-6131.mmd` while verification reported 2535.2424804687503. The resulting receipt must preserve the ordinary value.

The existing output cache holds private copies under the resolved output keys, charges them against its weight budget and can upgrade an earlier uncertified entry. It retains no live layout graph for a future read. The public receipt code still builds each answer, including its own digest. An unsupported producer, a changed request, missing evidence, an evicted entry or a verification failure can still lead to fresh work. Requests with different strictness, paint rules and refusal policies must keep their normal outcomes.

There is still one initial layout and sometimes more than one paint pass. A request can try multiple solver candidates. No result here measures a change to the solver or a speedup for an isolated SVG render.

## What was measured

Control `f9f7519b0` combines `basalt-backend` at `304e1bafd` with `basalt/agent-step` at `b63d93ada`. Its product source matches that agent-step commit. This isolates the gain beyond the pre-existing three-layout workflow. Prototype `243b0f6dd` turns on `AGENTIC_MERMAID_VERIFY_EVIDENCE=1` before import. Both use the standard text spans and output cache. The public library verification scope keeps both answers. Code Mode, MCP and standalone drawing have different call shapes.

The packages were built separately with tsup 8.5.1 and run in Node 24.19.0 on Linux x86-64, AMD EPYC 9V74. Each round used fresh worker processes warmed with 16 unrelated sources. One worker at a time processed a whole sequence in shuffled arm order. The step timed verification, SVG with receipt, layout with receipt, JSON serialization of the layout and, where specified, JSON serialization of both receipts. A SHA-256 over the complete returned values was compared outside the clocks. The process CPU clock includes helper threads during those calls. Main-thread CPU and elapsed time were recorded separately. Imports, edit generation, interprocess communication, hash comparison and transport were excluded.

The edit suite used the usage lane's `sequences.ts` at `605ac41f7` with the control package. The edits are deterministic typed operations on real documents. Live traffic may have a different mix. The 644 admitted diagrams span 33 families. Twelve additional flowcharts could not be edited with the typed model. They remain in the original-diagram checks. There were 5,132 edits, 5,776 total steps and 5,667 distinct inputs. Each edit changed the preceding source. The edit workload ran once per arm per mode. Its intervals resample complete paired diagrams 4,000 times and express sensitivity to document mix. A single traversal cannot estimate run-to-run variation.

The 217 original flowcharts and state diagrams ran three times per arm per mode. The 117 originals that use the layered solver include the eight dual-candidate diagrams. Reported totals are means per traversal. On the delayed-read workload a duplicate baseline differed from the first baseline by 0.86% in process CPU over the 217 and 0.42% over the 117. Timing uses `eval/basalt/probe/one-layout-bench.mjs`. Work counts and receipt comparisons use separate, untimed runs, including `eval/basalt/probe/one-layout-quality.ts`.

## Before enabling this in production

1. Give callers that know they will need both receipts an explicit way to request the evidence at verification. Keep ordinary verify calls cheap. Avoid process-wide enablement for a mixed workload.
2. Let each staged SVG writer own the decision to certify retained rows. Today the prototype mirrors eligibility checks, including authored-width support, and may prepare the graph source a second time. Capture that decision on the selected layout. Retain the writer's own validation, final-byte comparison and fallback.
3. Preserve changed-option misses, work budgets, strict and refusal behavior, and the private copies charged to the cache. Verify equality on newly supported writers before allowing them to reuse evidence. Measure delayed reads, explicit reads and unread calls separately.
