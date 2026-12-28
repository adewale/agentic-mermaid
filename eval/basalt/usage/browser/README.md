# Real-usage browser benchmark (issue #651)

What a person waits for when a web page or a live editor draws Mermaid with
each project's released browser distribution, in Chromium, on the real-diagram
corpus (`docs/contributing/diagram-quality.md` §1) and the typed agent edit
sequences of `eval/basalt/usage/` (frozen format in `../README.md`).

## Projects (arms)

| Arm | Project | How the page loads it | Render call |
| --- | --- | --- | --- |
| `am-head` | AM head (default `origin/basalt-backend`) | lazy ESM `dist/browser-lazy/index.js`; each family fetches its own closure | `renderMermaidSVGAsync` |
| `am-head-twin` | the same files under another URL | A/A control, in every run | same |
| `am-main` | AM Main (default `78dc57487`, pre-Basalt) | lazy ESM, its packed release | same |
| `am-<sha9>` | each `--am-rev LABEL=REV` (repeatable) | lazy ESM, its packed release | same |
| `am-head-global` | AM head | global script `dist/browser.global.js` | `agenticMermaid.renderMermaidSVG` |
| `mermaid` | Mermaid 13.0.0 | ESM `dist/mermaid.esm.min.mjs`, lazy chunks | `mermaid.render` |
| `mermaid-global` | Mermaid 13.0.0 | global script `dist/mermaid.min.js` (Trident's lane) | `mermaid.render` |
| `pele` | Pele 1.13.0 | global script `dist/pele.global.js` (Trident's lane) | `pele.render().svg` |
| `pele-lazy` | Pele 1.13.0 | lazy ESM `pele/lazy` | `renderAsync().svg` |
| `bm` | beautiful-mermaid 1.1.3 | package ESM bundled to one IIFE (Trident's recipe) | `renderMermaidSVG` |
| `zm` | zombie-mermaid 5.17.0 | package ESM + `registerElk(ELK)` bundled to one IIFE (Trident's recipe) | `renderMermaidSVG` |

The bundling recipes, globals and Mermaid configuration (`startOnLoad: false`,
`securityLevel: 'strict'`) mirror Trident's DaveBench Chromium lane
(`unified/community-browser.ts` and `unified/public-svg-browser.ts` at the
revision in `eval/basalt/trident-config.json`). Every project renders with its
default options; no addon is registered (Mermaid 13.0.0 draws ZenUML without
one).

## Measures

- **Page open** (`open` records): a fresh browser context per page (empty HTTP
  and code caches, cache disabled over CDP), one real diagram embedded in the
  host page. Per family the median-sized ("small") and the largest real
  diagram. Recorded: requests the page made to the project, bytes raw, gzip,
  brotli and as served, and time from navigation start to the SVG in the DOM.
  The local server speaks HTTP/2 over TLS (a self-signed key pair for
  127.0.0.1, made with `openssl` in the work directory), as a CDN does, and
  sends brotli or gzip at maximum quality as Chromium asks. Run
  under `local` (no throttling) and, for `--throttled-rounds`, `4g` (Chromium's
  network model: 170 ms round trip, 9 Mbit/s down, 1.5 Mbit/s up), which
  charges a lazy entry's request waterfall as a real network would.
- **Live preview** (`preview` records): one warm page per project per round
  renders every step of each edit sequence, as an editor would after each edit
  (no debounce). Step 0 (the diagram opened in the already loaded editor,
  including any family code not yet fetched) is reported apart from the edit
  steps.
- **Heap** (`memory` records): JS heap used after a forced GC, after the
  library loaded and after the whole preview run.

A render counts only if the call returned a string that parses as an SVG
document (`DOMParser`), the SVG is in the DOM, and it is not Mermaid's error
diagram. A thrown error, a 15 s render, a hang (the page is replaced) or a
non-SVG result is a failure, counted per project and family and kept out of
the timings. External requests are refused offline and counted. The report's
**Timed steps** table accounts for every page open and every preview step
each arm was given, per round: timed, or untimed with the reason (the failure
class and the page's message).

## Timing discipline

- `am-head-twin` loads the same files as `am-head` from another URL in every
  run: the A/A control.
- Each round runs every (project, diagram) page-open in one seeded shuffled
  order, then the live preview with projects in a seeded shuffled order; the
  sequence order is shuffled per round and shared by every project in it.
- Ratios are geometric means of project/`am-head` over the units (diagrams or
  sequences) where the project, `am-head` and `am-head-twin` all succeeded in
  every round, with `am-head-twin`/`am-head` (AA) over the same units printed
  beside each. 95% intervals bootstrap over units and rounds together. A ratio
  whose interval overlaps its AA interval does not show a difference.

## Run it on a quiet machine

From a fresh clone (Bun 1.4.0 or later, npm and `openssl`). The script
prepares everything itself, sharing the Node harness's cache (`--cache`, else
`$AM_USAGE_CACHE`, else `~/.cache/agentic-mermaid/usage`; see `../README.md`):
each AM revision is built in a one-commit clone and packed as a release is, and
the page serves the installed package's `dist/`; the peers are the same npm
installs the Node harness times. BM and ZM bundles, compressed files and
results go to the work directory (`--work`, default `../am-usage-browser`),
outside the source tree:

```sh
git clone https://github.com/adewale/agentic-mermaid.git && cd agentic-mermaid
git checkout basalt/usage-browser
bun install --frozen-lockfile
bunx playwright install chromium            # or pass --chromium <path>
bun eval/basalt/usage/browser/run.ts --quick   # smoke: minutes, not a result
bun eval/basalt/usage/browser/run.ts           # full
```

Without `--edits` the runner writes the edit sequences with
`eval/basalt/usage/sequences.ts` (its `--quick` set in quick mode) into the
work directory; `--edits <file.jsonl>` takes any file in the frozen format.
The full run is five page-open rounds (three of them also under `4g`, three
also with the live preview) over 64 page-open diagrams, about 640 edit
sequences and ten arms; expect about two and a half hours on 4 vCPUs. Results go to
`../am-usage-browser/results/<UTC stamp>/`: `raw.jsonl` (every sample),
`meta.json` (revisions, versions, entry hashes, Chromium, machine, load
average at start and end), `summary.json` and `report.md`. Rebuild the report
from raw records with `--report <dir>/raw.jsonl`. Nothing is written to the
repository. `--help` lists every option (`--arms`, `--am-rev`, `--cache`, `--families`, `--rounds`,
`--throttled-rounds`, `--preview-rounds`, `--max-sequences`, `--seed`, `--wait-for <lock>`).

## Limits

- Localhost transfers cost no network time under `local`; `4g` is Chromium's
  throttling model, not a field network, and charges latency per request.
- Time to first SVG stops when the SVG is in the DOM; `laidOut` (a forced
  layout) is recorded but not reported, and paint is not measured.
- One machine, one Chromium; desktop CPU, no CPU throttling.
- BM and ZM publish ESM only; their single-file bundle stands in for a page
  author's own bundler output.
