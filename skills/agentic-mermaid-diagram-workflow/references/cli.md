# CLI (shell-only / one-shot)

Agentic Mermaid outputs SVG, PNG, ASCII, Unicode, and JSON layout through the CLI.

<!-- complete: cli-verbs -->
```text
am render <file|-> --format svg|ascii|unicode|layout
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
am <cmd> --help               per-command help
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
# Validate a tree
find docs -name '*.mmd' -print0 | while IFS= read -r -d '' f; do
  am verify "$f" | jq -e '.ok' >/dev/null || { echo "FAIL: $f"; exit 1; }
done
# Flowchart op: verifies before output
am mutate flow.mmd --op '{"kind":"rename_node","from":"X","to":"Y"}'
# Sequence op: verifies before output
am mutate seq.mmd --op '{"kind":"add_message","from":"A","to":"B","text":"Hi"}'
```

Exit codes: 0 ok, 2 arg/parse/mutation error or a render the input refuses, 3 verify failed, 4 internal (an `INTERNAL_ERROR` render, or a verify whose errors are all `INTERNAL_ERROR`), 124 the command exceeded `--timeout` and was stopped (`RENDER_TIMEOUT`).

Commands that lay out a diagram (`render`, `verify`, `mutate`, `describe`,
`preview`, `render-markdown`) stop after 120 s by default; pass `--timeout
<seconds>` to change it or `--timeout 0` for no limit. `--watch` and `batch` take
no deadline.

PNG emits `BELOW_READABLE_SIZE` when the smallest measurable configured text
lands below `--min-label-px` after final raster sizing. The provisional default
is 9px; pass `0` to disable it. Treat the warning as evidence of one bounded
shrinkage condition, not proof that the whole image is or is not readable.
