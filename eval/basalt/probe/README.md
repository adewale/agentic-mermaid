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
| `bun --cpu-prof --cpu-prof-dir=<dir> eval/basalt/probe/profile.mjs run [fixture\|real:<id>] [renders]` | Nothing; writes a `.cpuprofile` into `<dir>`. Renders through the public SVG API with the ELK and output caches off. `real:<id>` profiles one real diagram, for example `real:fixture/pele-100.mmd`. |
| `bun eval/basalt/probe/cold.mjs heap [renders] [text-spans]` | Heap kept per render over a long process, the reference checkout's old pipeline against what ships, each render with a fresh `idPrefix` and a changed label; exits 1 when Basalt keeps over 5 KB a render more than the old pipeline. `lane-check.sh` runs it. See "Memory over a long process". |
| `bun eval/basalt/probe/scale.mjs [checkout]` | CPU against diagram size, the growth exponent of each pass, and the share of the heaviest 10% of real diagrams, as described in [the diagnostics README](../README.md#growth-with-size-probescalemjs). |
| `bun eval/basalt/probe/profile.mjs summary <file.cpuprofile> [rows]` | Self time by function and by file. |

To tell whether a change makes the renderer faster or slower, run
`first-render-panel.ts` over builds of the two checkouts.

`cold.mjs heap [renders]` checks what a long-lived process keeps (decision 35).
It renders `fixture/pele-100.mmd` 600 times, each render with a fresh
`idPrefix` and one label changed, so a store keyed by prefix, by source or by
text grows with the renders. The reference checkout's old pipeline (`public`) and
what ships (`basalt`) run at once, in a process each, with every cache at its
shipped default (it clears `AGENTIC_MERMAID_ELK_CACHE` and
`AGENTIC_MERMAID_EXPERIMENTS`). From render 300 it reads the JavaScript heap
after four full collections every 10 renders (31 points) and fits a line by
least squares: the KB each render leaves behind. It exits 1 when Basalt's
slope is over 5 KB a render above the old pipeline's. The slopes are
compared, not the levels, so a fixed difference between the pipelines passes.
`heap 600 text-spans` turns the output cache off in both arms, so what still
grows is kept outside it. A run takes 51 to 57 s on a quiet 4-vCPU machine.
`lane-check.sh` runs it for a lane that changes `src` outside the tests.

Sampling starts at render 300 because the output cache holds 256 renders.
While it fills, the heap grows about 40 KB a render on both pipelines, and the
cache holds each SVG itself, so a second holder of that SVG costs nothing
until the cache evicts it.

The limit comes from measurement on the tree that deleted the unread written
fields (review B15-1), each leak planted in a scratch copy of
`src/basalt/graph/public-staging.ts`:

| Run | Basalt's slope above public's, KB a render | Verdict |
| --- | --- | --- |
| clean, 13 runs | 0.5, −0.4, 0.4, −1.0, −0.5, −0.3, 0.3, −0.4, 1.5, 0.0, 0.7, 0.3, 0.2 | pass |
| every render's tape kept | 11.3 | fail |
| every output SVG string kept | 35.3 | fail |
| one written document kept per distinct source | 748.0 | fail |
| every render's written components and SVG kept | 602.7 | fail |

5 KB is over three times the largest clean reading and under half the
smallest plant. A leak under about 5 KB a render passes. The check
it replaces compared growth from render 20 to 80 on one source with a 10 MB
limit, and passed the first three plants (review B15-2). It exists for review
R11-1: at `47b6deac6`, with the ELK cache off, the current pipeline grew 5 MB
and Basalt 36 MB, because the marker cache kept each render's drawing.

`fixtures.mjs` holds the sources. Mermaid 12 needs a DOM and is not covered.
