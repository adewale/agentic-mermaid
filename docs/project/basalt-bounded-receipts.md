# Retaining certification inputs across documents

This opt-in experiment extends [lazy certification](basalt-lazy-certification.md).
It targets an agent that verifies a document, takes the SVG and layout, works
on other documents and later reads both receipts. A successful verify already
paid for its layout. Keep only enough private inputs for the actual ordinary
writers to certify what they produced. A verified Scene receipt is not
interchangeable with an SVG or layout receipt.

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
