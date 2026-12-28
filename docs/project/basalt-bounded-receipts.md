# Retaining certification inputs across documents

This opt-in experiment extends [lazy certification](https://github.com/adewale/agentic-mermaid/blob/2d1aa8121/docs/project/basalt-lazy-certification.md).
It targets an agent that verifies a document, takes the SVG and layout, works
on other documents and later reads both receipts. A successful verify already
paid for its layout. Keep only enough private inputs for the actual ordinary
writers to certify what they produced. A verified Scene receipt is not
interchangeable with an SVG or layout receipt.

**For 32 interleaved documents, use 6 MiB of extra pending-proof allowance
per worker.** With both receipts read it retained one layout for every
successful verification. In an isolated, unpinned rerun, process CPU fell
from **295.04 s to 182.95 s** (38.0% saved, paired 95% interval 34.0–41.5%).
Main-thread CPU fell from 214.47 s to 132.58 s. P95 active process CPU per
step fell from 148.97 ms to 84.91 ms. At the same budget the pinned sweep
saved 39.1%. This supports a roughly 38–40% saving under this workload.
It does not demonstrate a 40% minimum.

The earlier sequential unpinned experiment measured 294.67 s vs 175.85 s.
Delayed FIFO reads with the previous single-slot strategy recovered only
4.4% in the new paired sweep. The isolated rerun above uses the earlier
control build and CPU availability, alongside the guarded prototype
and delayed order. All 5,776 public answers matched. On the separate unread pass the 6 MiB policy had no measurable
penalty. A 5 MiB pool with overflow bypass came close on CPU and required
occasional recomputation.

## Handoff to the implementing agents

1. **Use a per-worker byte limit.** For up to 32 delayed documents on this
   workload, start with 6 MiB (6,291,456 bytes) of estimated pending
   retention. Reserve 8 MiB when the document mix is less predictable.
   Use 4 MiB for eight documents or 12 MiB for 64 as starting points.
   Treat these as additional to the ordinary cache. Watch peak live charge
   and forced rerenders, then resize from traces of the actual consumer.
2. **Choose admission from the delivery pattern.** For known FIFO consumers
   near capacity, try `skip` with 5 MiB at width 32. Preserve the next
   drawing due for a read. For consumers that may abandon receipts or
   read only one, start with passive LRU. Before adopting skip globally,
   add explicit release on cancellation or supersession and test stale
   unread groups, reverse order, bursts and changing document sizes.
3. **Keep certification lazy by default.** If both receipts are guaranteed
   and memory is tight, try 1 MiB with `certify` on pressure. Measure the
   triggering verify's tail latency and cap speculative work per call.
   A zero-byte policy can precompute everything, but still needs space
   to store completed proofs. This mode is expensive for unread workloads.
4. **Gate by correctness and actual work.** Compare complete answers and
   refusals with the cold oracle. Track verified successes with one layout,
   certificate rerenders, admissions, pressure decisions, failed upgrades,
   releases and peak charges. Never suppress a producer or turn missing
   evidence into a successful certificate to meet the budget. Recalibrate
   the estimator on large real inputs and in each supported runtime.

## How much to retain

All elapsed and CPU figures below are for an entire corpus pass. Use the **paired process CPU savings** column to compare policies. Each row measures 5,776 versions with both receipts read, in a separate process per arm pinned to the same core as its control.

| Pending documents | Estimated budget, MiB | Control CPU, s | Prototype CPU, s | Paired process CPU savings | 95% interval |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 8 | 1 | 394.42 | 358.31 | 9.2% | 4.2–14.5% |
| 8 | 2 | 394.42 | 269.18 | 31.8% | 26.3–36.8% |
| 8 | 4 | 394.42 | 240.04 | 39.1% | 35.5–42.3% |
| 32 | 4 | 411.98 | 340.88 | 17.3% | 11.6–22.9% |
| 32 | 6 | 411.98 | 251.07 | 39.1% | 33.1–44.3% |
| 32 | 8 | 411.98 | 248.77 | 39.6% | 35.1–43.4% |
| 64 | 8 | 404.28 | 364.66 | 9.8% | 3.2–18.6% |
| 64 | 12 | 404.28 | 247.34 | 38.8% | 35.2–42.7% |
| 64 | 16 | 404.28 | 240.93 | 40.4% | 37.7–43.4% |

Ordinary eviction is LRU across pending groups. Within this schedule a
capacity miss often discards exactly the drawing to be read next. A budget
near the median working set leaves a large fraction of the CPU cost in place.
Once everything fits there is no evidence for buying another few percentage
points with more memory. Apparent small differences between large budgets
are within the scatter of the benchmark.

| Pending documents | Median charge | 95th | 99th | Peak | First tested LRU budget near 40% |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 8 | 0.95 | 1.61 | 2.25 | 2.43 | 4 |
| 16 | 1.99 | 2.99 | 3.19 | 3.38 | Untimed |
| 32 | 4.06 | 5.16 | 5.60 | 5.78 | 6 |
| 64 | 8.15 | 9.83 | 10.31 | 10.39 | 12 |
| 128 | 16.32 | 19.65 | 20.31 | 20.37 | Untimed |

All sizes in this table are MiB. Charge percentiles replay per-version
admissions from the 32-document observer run with a generous limit, assuming
the same charge when the rotation changes. The observed peak there was
**6,064,946 bytes**. Other widths are modelled, whereas the CPU table above
is measured. Duplicates and the finished-output LRU can change occupancy.
At 128 simultaneous pairs the existing 256-entry cap is already relevant.

### Independent heap probe

For each round keep caller handles and finished outputs live, force two
collections, remove pending producers without certifying them, and collect
twice more. Repeat the purge to measure drift. Across all 189 rounds of up
to 32 documents (5,776 inputs), the difference in V8 heap used was **2.63
MiB median, 3.42 MiB p95 and 3.68 MiB maximum**. Total released heap was
64% of charged bytes, about 87 KiB per version on average. All measured
batch deltas were below the batch charges. Absolute control drift was
0.31 MiB at p95 and 1.22 MiB at worst, so individual small differences
are noisy. Array-buffer and external changes were below 1 KiB.

Separate probes selected nine full windows per width near the median,
95th percentile and highest charge. Their largest observed heap deltas
were 1.96, 3.84, 6.95 and 13.48 MiB at 8, 32, 64 and 128 documents.
These samples use different groupings from the 189 rounds. They measure
incremental live heap on this Node build. They do not establish upper
bounds for other inputs or allocators. Do not discount the estimator to
the average heap ratio.

## Handling pressure in request order

A cache that is full of pending reads behaves differently from a cache
of completed answers. With first-in, first-out consumption the least
recently used drawing is about to become the most valuable one. Dropping
that drawing can repeat the mistake at every admission.

| Same 32-document run | CPU, s | Savings | 95% interval | P95 active CPU per version |
| --- | ---: | ---: | ---: | ---: |
| Original | 376.89 | — | — | 180.12 ms |
| Evict oldest, 4 MiB | 321.50 | 14.7% | 6.3–23.2% | 167.41 ms |
| Skip incoming, 4 MiB | 256.03 | 32.1% | 25.1–38.2% | 119.36 ms |
| Skip incoming, 5 MiB | 227.54 | 39.6% | 34.6–43.9% | 108.40 ms |

At identical memory, changing admission alone saved another **65.47 CPU
seconds** and avoided **5,906 layout executions**. This is a paired
comparison from the final guarded implementation, separate from the
initial sweep. Inputs that were skipped took the ordinary path on read.
At 5 MiB the 33 skips cost 66 extra layouts, leaving 99.4% of successful
steps with just one layout. This is the smallest tested passive budget
near 40% for this width. It does not locate an exact minimum.

## Spending CPU instead of keeping geometry

On 32 interleaved documents, a 1 MiB budget can preserve the saving if both
proofs will definitely be read. This makes almost all certification eager.
The bounded run finished 11,158 of 11,444 new producer slots on pressure,
including nine oversized arrivals. Only 286 were resolved by an actual read.
Zero pending bytes with this policy computes both proofs immediately. Both
policies still use the normal cache for completed certificates.

| Read pattern | Mode | Paired CPU, s | Savings vs control | 95% interval |
| --- | --- | ---: | ---: | ---: |
| Both | Original | 416.32 | — | — |
| Both | Previous lazy, last verify only | 397.81 | 4.4% | −0.4–9.2% |
| Both | Certify on pressure, 1 MiB | 242.05 | 41.9% | 38.1–45.1% |
| Both | Certify on arrival, 0 MiB | 259.25 | 37.7% | 33.5–41.2% |
| Neither | Original | 206.65 | — | — |
| Neither | Ordinary eviction, 6 MiB | 204.02 | 1.3% | −6.0–8.3% |
| Neither | Certify on pressure, 1 MiB | 235.45 | −13.9% | −25.1 to −4.2% |
| Neither | Certify on arrival, 0 MiB | 237.09 | −14.7% | −24.9 to −6.1% |

The unread result for 6 MiB is consistent with no change. A forced
certification can do work for multiple older documents inside the current
verify call, including for consumers who will never read either receipt.
Keep that mode opt-in. An outer refusal policy may prevent precomputation
for an older drawing. If it fails, preserve the ordinary read and retry.
The pressure replay recorded no such failures on this corpus.

## Work counts from the final prototype

These counts come from separate observer replays with 32 documents and
both receipts read. They include all 5,776 steps. The one-layout column
counts just the 5,758 successful verifications. The 18 unsuccessful inputs
took 78 layouts in every arm. Repeated versions can reuse completed
certificates.

| Mode | One-layout successes | Total layouts | Certificate rerenders | Paint checks | Groups lost or bypassed |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original | 0 | 17,316 | 11,512 | 17,288 | — |
| LRU, 4 MiB | 2,474 | 12,391 | 6,587 | 15,731 | 3,284 evicted |
| Skip, 4 MiB | 5,433 | 6,485 | 681 | 13,870 | 325 bypassed |
| Skip, 5 MiB | 5,725 | 5,902 | 98 | 13,706 | 33 bypassed |
| LRU, 6 MiB | 5,758 | 5,836 | 32 | 13,696 | 0 |
| Certify on pressure, 1 MiB | 5,758 | 5,836 | 32 | 13,696 | 0 lost |

The 6 MiB cap admitted 5,722 new groups. All 11,444 producer slots were
read and all groups released. The other 36 successful versions needed
no new group. It avoided 11,480 layouts relative to the original and
matched the generous-cap trace. No observed pending charge exceeded its
limit. Checks are shared only when evidence is produced by the same
writer. The original verification, SVG and layout answers were independently
compared on every version.

## Correctness and scope

The replay checks serialized verification results, SVG bytes, layout JSON
and both receipts against the original sequential hashes. Every arm matched
its expected results. The extra pressure checks used a deliberately small
64 KiB cap. All 656 corpus diagrams, 12 controls and 89 non-default option
cases matched in deferred and explicit modes, including warm reads, refusals
and expected errors. The targeted tests also exercise caller mutation,
receipt order, partially consumed pairs, oversize inputs, zero budgets and
late reads. The 8 MiB run passed 753 tests across six files. The two tests
specific to last-verify behavior passed in a separate unset-budget run.
Both typecheck targets and lint on changed TypeScript files passed. The
full repository suite was not run.

These are synchronous Node library measurements on one synthetic delayed
schedule with real document contents. They do not establish a saving for
isolated first renders, other cache eviction patterns, readers of just one
receipt or arbitrary document sizes. If only one receipt is ever read, the
sibling can keep the charge until eviction. A nearby answer can also be
evicted by the finished-output LRU independently of the pending limit.

## How to run the prototype

Set these before importing the Node agent library in a fresh process.

```sh
export AGENTIC_MERMAID_EXPERIMENTS=text-spans,output-cache
export AGENTIC_MERMAID_VERIFY_EVIDENCE=lazy
export AGENTIC_MERMAID_PENDING_BYTES=6291456
unset AGENTIC_MERMAID_PENDING_PRESSURE
```

With no byte limit configured the previous single-verify behavior remains.
A zero limit holds no pending geometry. The limit counts estimated pending
bytes per module instance. It is separate from the existing finished-output
LRU (256 entries, 32 MiB of estimated weight), caller-owned results, current
render scratch space and V8 memory. Several worker processes multiply the
allowance. Neither estimate is an RSS ceiling.

| Pressure setting | When an incoming drawing won't fit | Consequence |
| --- | --- | --- |
| Unset | Evict whole groups starting with the least recently used | A late read can repeat layout. Unread proofs cost no extra paint checks. |
| `skip` | Decline the incoming group, leave existing groups alone | Useful when the oldest pending drawing is about to be read. Older unread drawings can occupy space until their outputs leave the cache. |
| `certify` | Produce remaining proofs before discarding geometry, including oversized arrivals | Uses spare capacity in the ordinary output cache. Can do unwanted work and move latency onto another document's verify. |

## Invariants to keep

- Group the SVG and layout producers created by one verification. They can
  share fragments. Charge once and keep the full charge until the last
  unresolved producer leaves. On a partial read promote the remaining group.
- Index by the existing request and pipeline keys. Bind slots to the private
  output objects, unlink them on replacement or eviction and recheck identity
  after a producer runs. Receipt getters capture keys, never geometry.
- Keep different producers for staged SVG and ordinary layout. Require the
  staged writer to reproduce the secured SVG bytes before using its proof.
  Keep refusal behavior, paint limits, viewport checks and independent caller
  copies. If evidence is missing, stale or fails, use ordinary certification.
- Do not retain host diagnostic callbacks or text-measurement executions and
  their private width caches under a diagram-size estimate. The guarded build
  declines those groups. An explicitly selected pressure certification can
  still compute their proofs synchronously.
- Size from existing fragment/markup, projection, diagnostics, retained route
  rows and coordinate counts, source views and SVG length. Do not serialize
  the graph to measure it. Treat the weights as a calibration for this
  workload. Use the `proof-budget` observer to check live and peak estimates,
  admissions, skips, misses and pressure work. Keep observers off in CPU runs.

## Benchmark protocol

Use `eval/basalt/probe/interleaved-receipts.mjs` as `bench.mjs` with independent
production builds and the saved input and oracle files. The heap-only probe
is `eval/basalt/probe/pending-proof-heap.mjs`. It requires a private build
that re-exports `purgePendingProofs` from the agent entry point. An example for a 32-document
window follows.

```sh
node bench.mjs edits.jsonl answers.json 32 runs/skip.json base=base 4=guarded 4s=guarded 5s=guarded
TRACE=1 node bench.mjs edits.jsonl answers.json 32 traces/fit.json 6=guarded 1c=guarded base=base
SCHEDULE=unread node bench.mjs edits.jsonl unread.json 32 runs/unread.json base=base 6=guarded 1c=guarded 0c=guarded
```

The 644 source documents span 33 families. Their originals and 5,132 edits
give 5,776 versions. The inputs, document shuffle and expected hashes come
from the earlier sequential experiment. The interleaving is synthetic. For
a window of W documents, issue one step per document in rotation. Verify,
obtain SVG and layout with `certify: false` and serialize the layout. Once W
pending handles exist, read and serialize the oldest pair of receipts. Drain
at the end of each group and before the next edit to the same document.
Shorter sequences and the last partial group can reduce the window.
The unread control discards handles immediately and never asks for proofs.

Each build has a separate warm process. Arm order is shuffled per group.
Sum user and system CPU over the two active phases of each step, excluding
queue delay, IPC and hash comparison. Each arm must reproduce the original
per-step SHA-256 over verification, SVG, layout and requested receipts,
including unsuccessful outcomes. Trace and forced-GC builds run separately.
A paired bootstrap resamples whole groups, keeping interdependent documents
together. Its intervals describe sensitivity to this document mix, not
run-to-run timing jitter.

### Builds and interpretation

Node 24.19.0, production bundles from `tsup --no-dts`, with the normal
text-spans and output-cache experiments enabled. The control is
`f9f7519b0` with verification evidence disabled, the same three-layout
control used in the sequential study. The previous lazy implementation
is `3d5f576fb`. The initial size and certification-pressure sweeps used
`9da0a7550`. The 64 KiB non-default checks used `51dc2cbfc` after
excluding callbacks and text-measurement caches. The skip comparison,
unread control, matched work traces and isolated rerun used `5a7cf8a08`.
The sweeps ran concurrently on separate pinned cores with some overlapping
diagnostics. The isolated run used the worker's normal CPU availability
without these other jobs. Use controls within each sweep. Small differences
across sweeps do not identify a faster policy.

The exact JSONL input has SHA-256
`166d74e4282625075288dd2d16bf4ce137104f222d4bbca5468e570810250a0c`.
The evidence archive contains inputs, hashes, the two original sequential
runs, full delayed timings and traces, heap samples, quality comparisons,
test logs, analysis and reproduction scripts. No full documents, diagrams
or raw benchmark dumps are required in the runtime package.
