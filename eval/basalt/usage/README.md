# Real-usage performance (issue #651)

What a person or an agent waits for when they use a Mermaid renderer the way
it is really used, on the repository's real diagrams (`realDiagrams`: the
pinned official syntax examples and the user-issue fixtures; see
`docs/contributing/diagram-quality.md` §1).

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
`<out>.coverage.json` gives, per family, how many diagrams got sequences and
why the others did not.
