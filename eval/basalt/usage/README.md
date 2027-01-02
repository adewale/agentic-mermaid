# Real-usage performance (issue #651)

What a person or an agent waits for when they use a Mermaid renderer the way
it is really used, on the repository's real diagrams (`realDiagrams`: the
pinned official syntax examples and the user-issue fixtures; see
`docs/contributing/diagram-quality.md` §1), compared with Mermaid 13, Pele,
Beautiful Mermaid (BM) and Zombie Mermaid (ZM), and with Agentic Mermaid's
main before Basalt (AM Main).

## Edit sequences (frozen format)

```sh
bun eval/basalt/usage/sequences.ts [--out eval/basalt/usage/out/sequences.jsonl] [--quick]
```

`--out` names the file (default `eval/basalt/usage/out/sequences.jsonl`; the
`out/` directory is gitignored, and generated data is never committed). The
file is JSON Lines: UTF-8, one JSON object per line, `\n` after every line, and
each object has exactly these three keys, in this order:

```json
{"id":"official/flowchart:flowchart.md#3","family":"flowchart","steps":["<source0>","<source1>","..."]}
```

| key | meaning |
| --- | --- |
| `id` | the real diagram's id as `realDiagrams` names it (`official/<family>:<page>#<n>` or `fixture/<file>.mmd`) |
| `family` | the family Agentic Mermaid parses it as (a `DiagramKind`, e.g. `flowchart`, `sequence`) |
| `steps` | `steps[0]` is the real diagram's source, byte for byte; `steps[k]` is the Mermaid text after the k-th agent edit |

Lines are in corpus order. A line is written only for a diagram that received
at least one edit, so `steps` has two or more entries (about nine: the source
and eight edits). Every project renders exactly these strings. A sidecar
`<out>.coverage.json` gives, per family, how many diagrams got sequences, the
edits applied, and why the others did not. `--quick` keeps every eighth
diagram.

Each edit is one call of `applyOps` in source-preserving mode, the core of the
MCP `mutate` tool an agent calls: one or two typed ops (add a node and an edge
to it, rename a label, add an edge, retarget an edge, change the direction,
delete a node, style a node; each family's own equivalents). An edit counts
only if it applies, changes the text, and the result parses and renders in
Agentic Mermaid. The planner prefers the scheduled kind of edit, then any
other, and stops a sequence when none applies. Targets are chosen by a hash of
the diagram id and step: the same checkout writes the same bytes.

## The benchmark

```sh
bun install --frozen-lockfile
git fetch origin basalt-backend main
env -u BUN_OPTIONS bun eval/basalt/usage/run.ts --quick   # smoke: about 30 minutes on a shared 4-vCPU machine
env -u BUN_OPTIONS bun eval/basalt/usage/run.ts           # full run: quiet machine only, several hours
```

The runner prepares everything itself, under a cache outside the repository
(`--cache`, else `$AM_USAGE_CACHE`, else `~/.cache/agentic-mermaid/usage`):

- **AM head** (`--head-rev`, default `origin/basalt-backend`) and **AM Main**
  (`--main-rev`, default `78dc57487`) are each built in a one-commit clone
  (`bun install --frozen-lockfile`, `bun run build`, `npm pack`) and the
  tarball installed with npm into its own prefix. AM head is installed twice,
  **A** and **B**: the same bytes in two directories, the A/A control.
  `--am-rev LABEL=REV` (repeatable; a bare `REV` is labelled by its commit)
  adds another revision as an arm, built the same way (for example a fix
  branch, or the previous head to see the change since the last run).
- The preview and Code Mode lanes call MCP surfaces that are not package
  entries (`executeInSandbox`, `runUserCode`, `runSourceTool`): each AM
  revision's clone bundles them with its own esbuild (Node, ESM, `node24`),
  as its MCP server is bundled, into `surface.mjs` beside its tarball.
- **Mermaid 13.0.0, Pele 1.13.0, BM 1.1.3, ZM 5.17.0** are npm installs, each
  in its own prefix (`--ignore-scripts`). Mermaid's CLI `mmdc`
  (`@mermaid-js/mermaid-cli@12.2.0`) is installed with its scripts so
  Puppeteer fetches its browser as a user's install does; where that download
  is blocked, an installed Chrome is used (`PUPPETEER_EXECUTABLE_PATH`, else
  `/usr/bin/google-chrome` or Chromium). `--no-mmdc` skips it.
- Every arm imports the installed package's public entry as Node resolves it
  (`agentic-mermaid/agent`, `mermaid`, `pele`, `beautiful-mermaid`,
  `zombie-mermaid`) and calls its public render API, mirroring Trident's Node
  SVG lane (`unified/svg-renderer.mjs` at the revision
  `eval/basalt/trident-config.json` pins): Mermaid `initialize` + `render`,
  Pele `render`, the others `renderMermaidSVG` (ZM after `registerElk`). No DOM
  shim. Peers run under Node; AM head also runs under Bun (`--no-bun` skips
  it), as its own twinned boundary.

Other options: `--scenarios agent-edit-loop,library-receipts,preview,code-mode,mcp,docs-build,one-shot`
(the default, all of them), `--surface-stride N` (default 3: the preview and
Code Mode lanes time every Nth edit sequence), `--out
DIR` (default `eval/basalt/usage/out/run-<time>/`), `--sequences FILE` (reuse
a sequences file instead of writing one), `--seed N`, `--rounds N`,
`--wait-lock PATH` (repeatable; also `USAGE_WAIT_LOCKS`, colon-separated: each
timed phase waits while any of them exists), `--prepare-only`, `--gate-only`.
The run writes `report.md` (the tables) and `results.json` (every sample) to
the output directory, and the sequences it generated.

### Correctness gate

Before anything is timed, every arm renders every distinct source once in its
own process, untimed. An output is admitted only if it is well-formed XML
(`saxes`, namespaces on) with an `svg` root and no error placeholder (a
renderer's error phrase not present in the source). Agentic Mermaid's timed
outputs must also hash equal to its own gate render, and the report shows how
many of each AM arm's outputs equal head A's. Failures are counted per arm and
reason and are never timed.

### Scenarios

| scenario | what is timed | arms |
| --- | --- | --- |
| `agent-edit-loop` | a warm persistent process renders SVG for every step of every sequence (the first included), after warm-up renders of sources outside the timed set; per-step wall and thread CPU inside the process around the public call | all; plus, AM only, the agent's real step (`verifyMermaid` + `renderMermaidSVG` + `layoutMermaidWithReceipt` serialized to JSON) in separate processes |
| `mcp` | each server over stdio as an agent client calls it: per step the verify tool, then the SVG render tool; latency from request write to response line, transport included. A verify call that returns a verdict is timed whether the verdict passes or fails (AM's `verify` answers an empty diagram with `isError` and its verdict); every step a server's gate does not admit, and every admitted step missing from a round, is counted with its reason in the report's timed-steps table | AM head A/B and Main (`verify`, `render_svg`); ZM (`validate_mermaid`, `render_mermaid_svg`). Mermaid 13, Pele and BM ship no MCP server |
| `library-receipts` | AM's library step as a program reading receipts makes it, in a warm persistent process per arm and lane (the edit loop's loop): `verifyMermaid` + `renderMermaidSVGWithReceipt` + `layoutMermaidWithReceipt` with the layout serialized, then the same with both receipts serialized too | AM Node arms |
| `preview` | the `preview` source tool (`runSourceTool`), warm, on every third sequence | AM Node arms |
| `code-mode` | a Code Mode program (verify, SVG, layout; then with the receipt calls) run by `executeInSandbox` (local: each call includes the sandbox start) and by the hosted entry's runner `runUserCode` (hosted: run in Node, not in a Worker isolate, so no isolate start or transport), warm, on every third sequence | AM Node arms |
| `docs-build` | a fresh process imports the package and renders every real diagram once, as a static-site build does: spawn-to-exit wall, process CPU, peak RSS; and in-process render time summed over the diagrams every arm renders | all library arms |
| `one-shot` | spawn to exit: the library's import + first render of one small real flowchart, and each CLI as typed (`am render`, Mermaid 13's `mermaid render`, `zombie-mermaid render`, `mmdc`) | all; Pele and BM ship no CLI |

### Timing discipline

- AM head is twinned (A, B) in every scenario, and every ratio against head A
  is printed beside the A/A ratio (head B / head A) on the same items, with
  both intervals.
- Arms are interleaved in a seeded shuffled order per step (loops) or per
  repetition (fresh processes). Each round of a loop uses fresh processes.
- Wall and thread CPU are both reported for the loops; docs-build reports
  process CPU and peak RSS.
- Intervals are 95% bootstrap intervals (2,000 seeded draws) over items
  (sequences or diagrams) and, within an item, the process (round) each value
  came from; process-level figures resample processes or runs.
- Each family table and the overall tables use the common-success subset of
  the arms compared (every arm admitted the step and every round timed it);
  per-arm admission counts are shown beside them. Pairwise tables compare each
  peer with the AM head twins on their own common subset, so a project's
  narrow support does not empty the others' comparison.
- Measured processes run without `BUN_OPTIONS` and `NODE_OPTIONS`; run the
  runner itself with `env -u BUN_OPTIONS` too.

Results from a shared machine are smoke runs, not results. Run the full mode
on a quiet machine with nothing else running. The first run also builds both
Agentic Mermaid revisions (about three minutes each) and installs the peers;
later runs reuse the cache. On a shared, loaded 4-vCPU machine the smoke run
took about 30 minutes (preparation cached), most of it the edit loop; the full
run has eight times the sequences and three rounds instead of two, so expect
several hours.

### Reading the report

`report.md` has one section per scenario. In the comparison tables an item is
one sequence (its mean milliseconds per step) or one diagram; "per-item
geomean" is the geometric mean over items and "summed" the total over them.
The ratio columns divide each arm by AM head A on the same items (below 1 is
faster than AM head); head A's own row reads "reference", and the A/A columns
(head B against head A, same items, same resampling) show how far two
identical installs differ in this run: a ratio whose interval overlaps the A/A
interval is not a difference this run can resolve. Per-family cells with no
common items show each arm's admitted count instead. The Bun boundary is its
own table with its own twins.
