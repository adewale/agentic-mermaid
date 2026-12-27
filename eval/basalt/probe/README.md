# Basalt session probe

The scripts behind the probe numbers in
[the Basalt plan, §2.2](../../../docs/project/basalt-backend-plan.md). They size
the gap between Agentic Mermaid and its peers on one machine. They are not a
baseline: outputs are not checked for correctness, the fixtures are hand-built
or generated, and the Trident campaign in the plan's §5 replaces them. Do not
quote their numbers as a comparison between projects.

Run everything from the repository root with Bun. Nothing here runs in CI, and
nothing is written to the repository.

## Peers

The peer renderers are not dependencies of this package. Install them outside
the source tree; `bench-report/` is ignored by Git:

```sh
npm install --prefix bench-report/basalt-probe-peers --ignore-scripts \
  pele@1.13.0 mermaid@13.0.0 beautiful-mermaid@1.1.3 zombie-mermaid@5.18.0
```

`probe.mjs` resolves peers from that directory, from `BASALT_PROBE_PEERS`, or
from its third argument.

## Scripts

| Command | What it prints |
| --- | --- |
| `bun eval/basalt/probe/probe.mjs <am\|am-ascii\|pele\|mermaid13\|bm\|zm> [renders]` | Median and minimum warm render time and output size per fixture, as one JSON line. Fifteen warm-up calls, then `renders` timed calls (default 60), each with a never-seen label. |
| `bun eval/basalt/probe/stages.mjs [renders]` | Agentic Mermaid's inclusive time per render stage, from `withRenderStageObserver`. |
| `bun --cpu-prof --cpu-prof-dir=<dir> eval/basalt/probe/profile.mjs run [fixture\|real:<id>] [renders] [public\|basalt]` | Nothing; writes a `.cpuprofile` into `<dir>`. Every arm runs with the ELK and position caches off. `basalt` is the staged public API, which is what G7 measures. `real:<id>` profiles one real diagram, for example `real:fixture/pele-100.mmd`. |
| `bun eval/basalt/probe/cold.mjs check [quick\|corpus]` | One command for a lane or the integrator: the reference checkout's public render and this head's in separate processes, then the comparison below. `quick` (default, about 16 s on 4 vCPUs, 26 December) is the five slowest real diagrams of 22 December plus every tenth real Flow/State diagram; `corpus` is all of them. |
| `bun eval/basalt/probe/cold.mjs <reference\|head> <fixtures\|quick\|corpus> > out.json` | Per-input time and output hash for one tree, with the ELK and position caches off, plus the process's peak RSS and heap after a full collection. |
| `bun eval/basalt/probe/cold.mjs compare <reference.json> <head.json>` | Inputs compared, failures, identical outputs, geometric-mean time ratio (`timeRatio`, head ÷ reference), peak RSS and heap after GC for both trees, and the five slowest ratios. |
| `bun eval/basalt/probe/cold.mjs paired <cold\|warm> [quick\|corpus]` | Time only, both trees in one process, interleaved per input, each tree timed twice so every comparison has a self-against-self control in the same run. Prints the geometric-mean head / reference ratio (`timeRatio`) with a 95% bootstrap interval, the same for the reference against itself (`aaRatio`), the A/A band (`aaBand`), the inputs slower than that band (`slowerThanBand`, G7's second clause) and the self-against-self ratios beyond it (`selfFlags`). `cold` is G7(a): new renders with the ELK and position caches off, timed in this thread's CPU time (`measure: 'thread-cpu'`, decision 27) with rounds sized to about 100 ms per arm; the same figures in wall time are under `wall` and are not the gate. `warm` is G7(b): repeated renders with the caches on, in wall time (see the caveat below). Quick takes about 7 s warm on 4 vCPUs; corpus about 140 s cold (26 December). |
| `bun eval/basalt/probe/cold.mjs paired-both <run1.json> <run2.json>` | G7(a)'s count over two `paired cold` runs: the inputs slower than their run's band in both runs, and the self-against-self ratios beyond it in both (decision 32). Each input flagged in both runs is timed again with 100 interleaved rounds per arm, against the smaller of the two runs' bands. `slowerConfirmed` and `selfFlagsConfirmed` count those still beyond it (decision 31), and `slowerThanGate` counts the inputs confirmed slower than 1.15. G7 needs no `slowerThanGate` and no confirmed self-flag; the inputs in `slowerConfirmed` are listed in the progress log (decision 34). Run it from the checkout that made the two runs. |
| `bun eval/basalt/probe/cold.mjs heap [renders] [text-spans]` | Heap kept per render over a long process, the current pipeline against the shipped default, each render with a fresh `idPrefix` and a changed label; exits 1 when Basalt keeps over 5 KB a render more than the current pipeline. `lane-check.sh` runs it. See "Memory over a long process". |
| `bun eval/basalt/probe/scale.mjs [checkout]` | CPU against diagram size, the growth exponent of each pass, and the share of the heaviest 10% of real diagrams, as described in [the diagnostics README](../README.md#growth-with-size-probescalemjs). |
| `bun eval/basalt/probe/profile.mjs summary <file.cpuprofile> [rows]` | Self time by function and by file. |

To tell whether a change makes the Basalt path faster or slower, run
`cold.mjs paired cold quick` before and after it and compare `timeRatio` and
its `interval95`. Interleaving cancels most machine drift. In CPU time on a
loaded 4-vCPU container (23 December 2026, `875038e4b`), the whole corpus read
A/A 0.998 (0.992–1.004) and 1.000 (0.994–1.005) in two runs, so a change of
about 1% is visible when the two intervals do not overlap. `aaBand` (1.09 in
both runs; 1.27–1.31 in wall time) is the per-input noise. By its definition
(the 95th percentile of |log A/A|) about 2.5% of self-against-self ratios sit
above it in one run, so `selfFlags` is not zero in one run (8 and 10 of 434):
a diagram counts as slower only when it is above the band in two runs, which
no self-against-self ratio was (`paired-both`).

The CPU clock is `clock_gettime(CLOCK_THREAD_CPUTIME_ID)` through `bun:ffi`
(Linux only). It counts this thread alone: a worker thread busy for 800 ms
moved it by under 1 ms. It advances every read, at about 350 ns a read.
`process.threadCpuUsage()` is not used: it reads `getrusage`, which here
advanced only 28 times in 200,000 reads (steps of about 1.4 ms), coarser than a
small render. CPU on other threads (concurrent GC, JIT) is outside the gate;
`otherThreadsShare` reports it, 23–26% of process CPU for both paths alike.

The two trees (decision 87). Decision 71 deleted the old Flowchart and State
path, so this head's public renderer is Basalt and has nothing to be compared
with in its own tree. `head` is this checkout's synchronous public SVG API as
it ships; `reference` is the same call in the reference checkout
(`eval/basalt/reference.ts`, revision `5ba757a3d`, decision 78) on its
`'current'` selection, the old layout and painter. `paired` imports each tree
from its own root, so the two module graphs are separate, and draws the
diagrams and the harness from this checkout; `check` runs each tree in a
process of its own. Before timing, one untimed render of each arm checks that
its own tree drew it (each tree's render-stage observer sees only its own
code) and that the reference drew with its old pipeline. Figures before
decision 87 compared two pipelines of one tree and are not directly comparable.

`cold.mjs check` runs each path in its own process and is the tool for memory.
Its time ratio drifts between the two processes: treat a change smaller than
about 10% as noise. On unchanged source
it read 4.73, 4.60 and 4.22 in one container and 4.07, 3.87 and 3.57 on the
integrator's quiet machine. Run before and after back to back, and repeat when
the result is close. Every two hours the
owner's monitoring session publishes the same quick check at the current
`basalt-backend` head, a full-corpus run with an A/A noise band, peer ratios and
memory to the results-only branch `basalt-perf-watch`:
`git fetch origin basalt-perf-watch && git show FETCH_HEAD:README.md`.

`cold.mjs heap [renders]` checks what a long-lived process keeps (decision 35).
It renders `fixture/pele-100.mmd` 1,500 times (at least), each render with a fresh
`idPrefix` and one label changed, so a store keyed by prefix, by source or by
text grows with the renders. The current pipeline (`public`) and the shipped
default (`basalt`) run at once, in a process each, with every cache at its
shipped default (it clears `AGENTIC_MERMAID_ELK_CACHE` and
`AGENTIC_MERMAID_EXPERIMENTS`). It reads the JavaScript heap after four full
collections every 10 renders and fits a line by least squares to the samples
from render 900 on (61 points): the KB each render leaves behind. It exits 1 when Basalt's
slope is over 5 KB a render above the current pipeline's. The slopes are
compared, not the levels, so a fixed difference between the pipelines passes.
`heap 1500 text-spans` turns the output cache off in both arms, so what still
grows is kept outside it. A run takes 179 to 204 s on a quiet 4-vCPU machine.
`lane-check.sh` runs it for a lane that changes `src` outside the tests.

The fit starts at render 900 (decision 82). The output cache holds 256
renders; while it fills, the heap grows about 40 KB a render on both
pipelines, and the cache holds each SVG itself, so a second holder of that SVG
costs nothing until the cache evicts it. After the cache is full both
pipelines still climb, about 0.7 to 1.1 KB a render, until render 900, and are
flat after it (three 2,400-render runs of each, 26 December: -1.0 to +0.45 KB
a render from 900 on). A fit that starts at 300 measures that settling; from
900 it measures what a render keeps.

The limit comes from measurement on the tree that deleted the unread written
fields (review B15-1), each leak planted in a scratch copy of
`src/basalt/graph/public-staging.ts`:

| Run (fit from render 300) | Basalt's slope above public's, KB a render | Verdict |
| --- | --- | --- |
| clean, 13 runs | 0.5, −0.4, 0.4, −1.0, −0.5, −0.3, 0.3, −0.4, 1.5, 0.0, 0.7, 0.3, 0.2 | pass |
| every render's tape kept | 11.3 | fail |
| every output SVG string kept | 35.3 | fail |
| one written document kept per distinct source | 748.0 | fail |
| every render's written components and SVG kept | 602.7 | fail |

From render 900 (decision 82), on the tree after the old layout's deletion
(26 December), public in the reference checkout:

| Run (fit from render 900, 61 points) | Basalt's slope above public's, KB a render | Verdict |
| --- | --- | --- |
| clean, 3 runs | −0.2, 0.2, −0.2 | pass |
| every output SVG string kept (in `renderMermaidSVG`) | 34.5 | fail |

5 KB is over three times the largest clean reading and under half the
smallest plant. A leak under about 5 KB a render passes. The check
it replaces compared growth from render 20 to 80 on one source with a 10 MB
limit, and passed the first three plants (review B15-2). It exists for review
R11-1: at `47b6deac6`, with the ELK cache off, the current pipeline grew 5 MB
and Basalt 36 MB, because the marker cache kept each render's drawing.

`fixtures.mjs` holds the sources. Mermaid 12 needs a DOM and is not covered.
