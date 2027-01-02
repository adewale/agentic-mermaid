# CLI (shell)

Agentic Mermaid outputs SVG, PNG, ASCII, Unicode, and JSON layout through the CLI.

<!-- complete: cli-verbs -->
```text
am render <file|-> --format svg|ascii|unicode|layout [--output FILE | -o FILE]
am render <file> --format png --output file.png [--fit-width PX|--fit-height PX] [--min-label-px PX]
am preview <file|-> [--output preview.html] [--open] [--json] [--security strict]  # strict standalone HTML
am verify <file|->            structured JSON warnings (exit 3 if not ok)
am parse <file|->             ValidDiagram JSON
am serialize                  ValidDiagram JSON (stdin) → canonical source
am mutate <file|-> --op JSON  one MutationOp → verify → new source
am mutate <file|-> --ops JSON|file  many MutationOps → verify → new source
am format <file|->            idempotent reformat
am describe <file|->          prose summary, --format json AX tree, or --format facts semantic facts
am capabilities --summary     families, editPolicy, mutationOps, warning codes, formats
am capabilities --family <id> one family's full entry: opFields, conformance, example
am styles [--json]            registered styles, looks, and palette-only themes
am batch --jsonl              JSONL stdin → JSONL envelopes (render/verify/parse/serialize/mutate)
am render-markdown <file.md> [--ascii]  render fenced Mermaid blocks
am llms-txt                   agent discovery digest
am init-agent [--dir .] [--force]  write AGENTS.md, root skills/ bundle, and .mcp.json sample
am --agent-instructions       canonical agent guide
am <cmd> --help               per-command help (-h too)
```

`am verify` always emits JSON: the compact verify payload by default, the full
layout with `--full`. `am mutate` dispatches across the live mutable
family roster reported by `am capabilities --summary`. It keeps every authored
line the ops do not touch by default; `--canonical` re-serializes the whole
diagram. Opaque fallback bodies accept only the bounded source operations and
return a structured error for others. `am mutate` verifies before emitting source; verify
failure exits 3 and omits `source`. A verify whose errors are all `INTERNAL_ERROR`
(an Agentic Mermaid defect, not the diagram) exits 4 instead; report it with the source.
An edit is still emitted when its only errors are `INTERNAL_ERROR` defects the input
already had (same reason and `defaultRender`). Use direct Mermaid source authoring plus
`am verify`/`am render` for brand-new diagrams; reserve `am mutate` for
existing structured diagrams. `am parse | am serialize` round-trips through JSON.

```bash
# Flowchart op: verifies before output
am mutate flow.mmd --op '{"kind":"rename_node","from":"X","to":"Y"}'
# Sequence op: verifies before output
am mutate seq.mmd --op '{"kind":"add_message","from":"A","to":"B","text":"Hi"}'
```

Per-file commands suit one-shot and interactive work. For many diagrams, see
[Many diagrams: one batch process](#many-diagrams-one-batch-process).

Exit codes: 0 ok, 2 arg/parse/mutation error, a render the input refuses (`am render a b` exits 2 when any input fails, 4 when every failure is `INTERNAL_ERROR`), or an output file that cannot be written (`OUTPUT_WRITE_FAILED`), 3 verify failed, 4 internal (an `INTERNAL_ERROR` render, or a verify whose errors are all `INTERNAL_ERROR`), 124 the command exceeded `--timeout` and was stopped (`RENDER_TIMEOUT`).

`--output FILE` (short form `-o FILE`) writes the render or preview artifact to
FILE; it takes one input. An existing FILE is replaced whole: the artifact is
written beside it and renamed over it, so a failed write leaves the old file as
it was and two runs writing one path each leave a complete file. The
replacement is a new file carrying the old one's owner, group and mode.
Extended attributes and ACLs (and labels such as SELinux contexts) are not
carried; where they matter, write to a new path or to stdout and copy the
bytes. A file a rename would change in meaning (a hard link, a device), or
whose owner or group the caller cannot give a new file, is written in place. A
write the environment refuses (missing directory, permissions, a full disk)
fails with `OUTPUT_WRITE_FAILED`, exit 2; `--json` carries `details.path` and
the system's `details.reason` (for example `ENOSPC`). SIGINT, SIGTERM or SIGHUP
sent to the command (to `am`, or to its process group) while it lays out stops
it with FILE untouched; once FILE is being written, the write finishes, the
command reports it (`--json` says `ok: true` for the settled FILE) and then
ends by that signal, so a shell loop around it stops as it would for a command
stopped in layout (`--watch` stops after the write). The caller's signal
decides the exit even when it comes after the `--timeout` deadline: the report
says whether FILE was written, then the command ends by the signal. The command does not exit while any part of it can
still write FILE. SIGKILL cannot wait: one sent during the write can leave a
hidden `.am-<pid>-<hex>.tmp` beside FILE (the old FILE is intact), which is
safe to delete; a SIGKILL to `am` itself leaves the layout running to its end.
Input and output paths a shell gives for `<(…)` and `>(…)` (`/dev/fd/N`) work
as any other path.

Commands that lay out a diagram (`render`, `verify`, `mutate`, `describe`,
`preview`, `render-markdown`) stop after 120 s by default; pass `--timeout
<seconds>` to change it or `--timeout 0` for no limit. At the deadline the
layout is stopped, then killed if it has not ended 2 s later: exit 124
`RENDER_TIMEOUT` means FILE was left as it was, and a write that finished
inside those 2 s is reported as the success it is. `--watch` and `batch` take
no deadline.

PNG emits `BELOW_READABLE_SIZE` when the smallest measurable configured text
lands below `--min-label-px` after final raster sizing. The provisional default
is 9px; pass `0` to disable it. Treat the warning as evidence of one bounded
shrinkage condition, not proof that the whole image is or is not readable.

## Many diagrams: one batch process

A workflow that handles more than one diagram without a person in the loop (a
CI check, a pre-commit hook, a script over a docs tree, an agent loop that
verifies or renders many diagrams) runs one `am batch --jsonl` process and
streams one JSON request per line to it. Starting `am verify` once per file
pays process start-up and module loading every time: 40 diagrams took 22.6 s
as 40 `am verify` processes and 2.0 s through one batch process (one 4-vCPU
container, Bun).

A request is one line:
`{"op":"render"|"verify"|"parse"|"serialize"|"mutate","source":"…","options":{…}}`;
`am batch --help` gives the full shape. Envelopes come back one per line, in
input order, and carry no request id: line N of the output answers line N of
the input. `am batch` exits 0 even when lines fail, so check every envelope.
A failed line is `{"ok":false,"error":{…}}`. A verify line carries the full
verify result in `verify`; its `error.code` is `VERIFY_FAILED`, with the error
findings in `error.details`, when the diagram parses but fails verify. Source
that does not parse, or whose header names no family this build draws, has the
code per-file `am verify` and `am render` report for it: `PARSE_FAILED` with
the parser's errors in `error.details`, or the header's code: `UNKNOWN_HEADER`,
`UNSUPPORTED_FAMILY` or `FAMILY_DESCRIPTOR_MISMATCH`.

The batch path has two limits. Batch render refuses `png`: render PNG files
with per-file `am render <file> --format png --output <file.png>`. Batch has no
`--timeout` (per-file commands stop after 120 s by default): bound the whole
process from outside, for example with `timeout`.

Validate a tree in CI. It needs `jq`; file names must not contain newlines:

```bash
set -euo pipefail
find docs -name '*.mmd' | sort > diagrams.txt
# One request per file, in the same order as diagrams.txt.
while IFS= read -r f; do jq -Rsc '{op:"verify",source:.}' "$f"; done < diagrams.txt > requests.jsonl
# One am process for the whole tree, bounded from outside.
timeout 600 am batch --jsonl < requests.jsonl > results.jsonl
# No request ids: pair result line N with file line N.
test "$(wc -l < results.jsonl)" -eq "$(wc -l < diagrams.txt)"
paste results.jsonl diagrams.txt | jq -rR '
  split("\t") as $p | ($p[0] | fromjson) as $r
  | select($r.ok != true or $r.data.ok == false)
  | "FAIL \($p[1:] | join("\t")): \($r.error.code // "NOT_OK") \($r.verify.warnings // $r.error.details // [] | map(.code) | unique | join(","))"
' > failures.txt
cat failures.txt
test ! -s failures.txt
```

A broken diagram fails the job with a line such as
`FAIL docs/broken.mmd: PARSE_FAILED RENDER_FAILED,UNSUPPORTED_SYNTAX` (the
verify findings follow the code); a batch
that overruns `timeout` exits 124 and fails it too.

For render, set `op:"render"` and `options:{format:"svg"}`; the output is under
`data.svg`. Batch namespaces SVG ids by line (`d0-`, `d1-`, …) so several
diagrams from one batch can be embedded in one page, which makes a diagram's
SVG depend on its line. A workflow that writes one SVG file per diagram passes
its own `idPrefix`, used verbatim, for example one derived from the file path,
so adding or removing a file does not rewrite the others (or it renders per
file). Continuing from `diagrams.txt`:

```bash
while IFS= read -r f; do
  jq -Rsc --arg p "$f" '{op:"render",source:.,options:{format:"svg",idPrefix:(($p | gsub("[^A-Za-z0-9_.:-]"; "-")) + "-")}}' "$f"
done < diagrams.txt > render.jsonl
timeout 600 am batch --jsonl < render.jsonl > rendered.jsonl
test "$(wc -l < rendered.jsonl)" -eq "$(wc -l < diagrams.txt)"
# Write each SVG only when its line succeeded; report the others and fail the job at the end.
failed=0
while IFS=$'\t' read -r r f; do
  if jq -je '.data.svg | strings' <<<"$r" > "${f%.mmd}.svg.tmp"; then
    mv "${f%.mmd}.svg.tmp" "${f%.mmd}.svg"
  else
    rm -f "${f%.mmd}.svg.tmp"
    echo "FAIL $f: $(jq -r '.error.code // "NOT_OK"' <<<"$r")"
    failed=1
  fi
done < <(paste rendered.jsonl diagrams.txt)
test "$failed" -eq 0
```

An agent loop that decides each request after reading the previous answer
keeps the process open and reads one line per request:

```bash
coproc AM { am batch --jsonl; }
for f in docs/*.mmd; do
  jq -Rsc '{op:"verify",source:.}' "$f" >&"${AM[1]}"
  IFS= read -r reply <&"${AM[0]}"
  printf '%s %s\n' "$(jq -r '.ok' <<<"$reply")" "$f"
done
exec {AM[1]}>&-
wait "$AM_PID"
```
