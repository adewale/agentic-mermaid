# Retaining certification inputs across documents

This opt-in experiment extends [lazy certification](basalt-lazy-certification.md).
It targets an agent that verifies a document, takes the SVG and layout, works
on other documents and later reads both receipts. A successful verify already
paid for its layout. Keep only enough private inputs for the actual ordinary
writers to certify what they produced. A verified Scene receipt is not
interchangeable with an SVG or layout receipt.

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

Use `eval/basalt/probe/interleaved-receipts.mjs` with independent production
builds and the saved input and oracle files. An example for a 32-document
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
