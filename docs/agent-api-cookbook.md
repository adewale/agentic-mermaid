# Agentic Mermaid agent API cookbook

This is the practical API reference for agents and agent authors. It complements the short [`Instructions_for_agents.md`](../Instructions_for_agents.md) guide and the deeper [`AGENT_NATIVE.md`](../AGENT_NATIVE.md) rationale.

## Mental model

Agentic Mermaid is not just a renderer. It is a structured edit loop:

1. **Parse** Mermaid source into a `ValidDiagram`.
2. **Narrow** existing structured diagrams to the family you intend to edit.
3. **Mutate** with typed operations instead of string-splicing source.
4. **Verify** before any commit point.
5. **Serialize** only after inspecting `verify.ok`, `verify.warnings`, and, when relevant, `verify.layout`.

<!-- BEGIN GENERATED: new-diagram-policy -->New diagrams: author Mermaid source directly, then parse → verify → render or return it. `buildMermaid(kind, ops)` / `createMermaid(kind)` build a diagram from typed ops when you are generating one programmatically (for example, from data).<!-- END GENERATED: new-diagram-policy --> For existing modeled diagrams, prefer typed mutation so edits preserve structure and round-trip predictably.

## Pick the right channel

| Channel | Use when | Surface |
|---|---|---|
| Library | You can run TypeScript/JavaScript | `import ... from 'agentic-mermaid/agent'` |
| MCP Code Mode | An agent needs multi-step edits in one sandboxed call | local `agentic-mermaid-mcp`, global `mermaid.*` |
| Hosted MCP | No local install is available, or a client wants bounded HTTP tools | `https://agentic-mermaid.dev/mcp` tools: `execute`, render/verify/describe, `mutate`, `build` |
| CLI | Shell-only verification, rendering, preview, or one-shot mutation; many diagrams in CI, hooks or scripts | `am ...`; one `am batch --jsonl` process for many diagrams |

All channels expose the same core contract: parse, select the typed family when
editing, mutate, verify, serialize/render. Selecting the family is called
**narrowing**, not selecting one source object or fixing its coordinates. See
the [shared vocabulary](./api.md#vocabulary). Agentic Mermaid outputs SVG, PNG,
ASCII, Unicode, and JSON layout.

## Recipe: author a new diagram

Use direct source authoring for new diagrams. Do not construct a diagram by calling `mutate` repeatedly unless you specifically need a mutation trace.

```ts
import { parseRegisteredMermaid, verifyMermaid, renderMermaidSVG } from 'agentic-mermaid/agent'

const source = `flowchart LR
  User --> Login
  Login --> Dashboard`

const parsed = parseRegisteredMermaid(source)
if (!parsed.ok) throw new Error(parsed.error.map(e => e.message).join('\n'))

const verify = verifyMermaid(parsed.value)
if (!verify.ok) throw new Error(JSON.stringify(verify.warnings, null, 2))

const svg = renderMermaidSVG(parsed.value, { security: 'strict' })
```

CLI equivalent:

```bash
am verify diagram.mmd
am preview diagram.mmd --security strict --open
am render diagram.mmd --format svg > diagram.svg
```

## Recipe: edit an existing flowchart safely

```ts
import { parseRegisteredMermaid, asFlowchart, mutate, verifyMermaid, serializeMermaid } from 'agentic-mermaid/agent'

const parsed = parseRegisteredMermaid('flowchart TD\n  API --> DB')
if (!parsed.ok) throw new Error('parse failed')

const flow = asFlowchart(parsed.value)
if (!flow) throw new Error(`not a structured flowchart: ${parsed.value.kind}`)

const r1 = mutate(flow, { kind: 'add_node', id: 'Cache', label: 'Cache' })
if (!r1.ok) throw new Error(r1.error.message)

const r2 = mutate(r1.value, { kind: 'add_edge', from: 'API', to: 'Cache' })
if (!r2.ok) throw new Error(r2.error.message)

const verify = verifyMermaid(r2.value)
if (!verify.ok) throw new Error(JSON.stringify(verify.warnings, null, 2))

const source = serializeMermaid(r2.value)
```

CLI equivalent:

```bash
am mutate flow.mmd --ops '[
  {"kind":"add_node","id":"Cache","label":"Cache"},
  {"kind":"add_edge","from":"API","to":"Cache"}
]'
```

`am mutate` verifies before emitting source. If verification fails, it exits `3` and omits `source`.

## Recipe: batch mutations with rollback

When applying several edits, keep the previous verified value. If a mutation or verification fails, return the last known-good diagram and the failure reason.

```ts
import { parseRegisteredMermaid, asFlowchart, mutate, verifyMermaid, serializeMermaid, type FlowchartMutationOp } from 'agentic-mermaid/agent'

export function applyFlowchartOps(source: string, ops: FlowchartMutationOp[]) {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) return { ok: false as const, phase: 'parse', error: parsed.error }

  let current = asFlowchart(parsed.value)
  if (!current) return { ok: false as const, phase: 'narrow', family: parsed.value.kind }

  const initialVerify = verifyMermaid(current)
  if (!initialVerify.ok) return { ok: false as const, phase: 'initial-verify', warnings: initialVerify.warnings }
  let lastGood = current

  for (const op of ops) {
    const next = mutate(current, op)
    if (!next.ok) return { ok: false as const, phase: 'mutate', op, error: next.error, source: serializeMermaid(lastGood) }

    const verify = verifyMermaid(next.value)
    if (!verify.ok) {
      return { ok: false as const, phase: 'verify', op, warnings: verify.warnings, source: serializeMermaid(lastGood) }
    }

    current = next.value
    lastGood = current
  }

  return { ok: true as const, source: serializeMermaid(current), verify: verifyMermaid(current) }
}
```

## Recipe: handle opaque fallback bodies

Every built-in renderable family has a typed mutation path when its modeled subset narrows successfully. Unmodeled syntax is preserved as an opaque fallback body: it still parses, verifies, renders, and serializes losslessly, but family narrowers return `null` for that particular body.

```ts
import { parseRegisteredMermaid, asFlowchart, verifyMermaid, serializeMermaid } from 'agentic-mermaid/agent'

const parsed = parseRegisteredMermaid(source)
if (!parsed.ok) return { phase: 'parse', errors: parsed.error }

const flow = asFlowchart(parsed.value)
if (!flow) {
  return {
    phase: 'unsupported-family',
    family: parsed.value.kind,
    source: serializeMermaid(parsed.value),
    note: 'This body is opaque. Use source-level editing only if explicitly requested; then re-parse and verify.'
  }
}

const verify = verifyMermaid(flow)
```

For source-level edits, preserve as much original source as possible, then run `parseRegisteredMermaid` and `verifyMermaid` again before returning it.

## Recipe: inspect quality without screenshots

`verifyMermaid` is structural. It catches reliable warning codes and returns layout JSON; it is not a subjective aesthetics score.

```ts
import { parseRegisteredMermaid, verifyMermaid, measureQuality, layoutMermaid, analyzeMermaid } from 'agentic-mermaid/agent'

const parsed = parseRegisteredMermaid(source)
if (!parsed.ok) throw new Error('parse failed')

const verify = verifyMermaid(parsed.value, { labelCharCap: 28 })
const quality = measureQuality(layoutMermaid(parsed.value))
const routes = layoutMermaid(parsed.value, { debug: true }) // opt-in route, family-edge, and region certificates
const analysis = analyzeMermaid(parsed.value) // feedback edges, actions, Gantt critical path/slack

return {
  ok: verify.ok,
  warnings: verify.warnings,
  bounds: verify.layout.bounds,
  quality,
  routeCertificates: routes.edges.map(e => e.route).filter(Boolean),
  familyCertificates: routes.certificates ?? [],
  analysis,
}
```

For a unified render plus inert action regions, use
`renderMermaidWithActions`. ASCII and Unicode artifacts include structured
terminal `warnings`; an `ASCII_RENDER_FAILED` condition throws instead of
returning an empty output as a successful artifact. SVG actions are marked
`embedded-inert` only when their target metadata is present in that SVG.
This includes Sequence `link`/`links` actor menus as well as admitted
Flowchart, Class, and Gantt interactions; strict SVG removes authored href
metadata and reports those actions through the sidecar only.

Route, family-edge, and region certificates are opt-in; when graph-edge or family-edge certificates are present, `sourcePort`/`targetPort` are exact endpoint anchors where the family exposes them, and `sourcePortAssignment`/`targetPortAssignment` describe side, ordered slot, slot count, and semantic role for graph routes. Timeline/chart certificates use region-containment fields instead. Debug layouts also expose V1 `regions` and source-only `actions` sidecars so agents can attach UI affordances without executing Mermaid callbacks.

For a renderer-neutral hit surface, use the same API for every output:

```ts
import { renderMermaidWithActions } from 'agentic-mermaid/agent'

const rendered = renderMermaidWithActions(source, {
  format: 'png',
  options: { fitTo: { width: 1200 } },
})
// rendered.output is PNG bytes; actionSurface actions reference pixel regions.
for (const action of rendered.actionSurface.actions) {
  if (action.region) console.log(action.target, action.disposition, action.region.bounds)
}
```

Use render artifacts for human visual review:

```ts
import { renderMermaidSVG, renderMermaidASCII, renderMermaidPNG } from 'agentic-mermaid/agent'

const svg = renderMermaidSVG(diagram, { security: 'strict' })
const ascii = renderMermaidASCII(diagram, { useAscii: true, targetWidth: 80 })
const png = renderMermaidPNG(diagram, { fitTo: { width: 1600 }, background: '#fff' })
```

## Recipe: write SVG, PNG, and ASCII artifacts

Library channel:

```ts
import { writeFileSync } from 'node:fs'
import { parseRegisteredMermaid, verifyMermaid, renderMermaidSVG, renderMermaidPNG, renderMermaidASCII } from 'agentic-mermaid/agent'

const parsed = parseRegisteredMermaid(source)
if (!parsed.ok) throw new Error(parsed.error.map(e => e.message).join('\n'))

const verify = verifyMermaid(parsed.value)
if (!verify.ok) throw new Error(JSON.stringify(verify.warnings, null, 2))

writeFileSync('diagram.svg', renderMermaidSVG(parsed.value, { security: 'strict' }))
writeFileSync('diagram.png', renderMermaidPNG(parsed.value, { fitTo: { width: 1200 }, background: '#fff' }))
writeFileSync('diagram.txt', renderMermaidASCII(parsed.value, { useAscii: true }))
```

CLI channel:

```bash
am verify diagram.mmd
am render diagram.mmd --format svg > diagram.svg
am render diagram.mmd --format png --output diagram.png
am render diagram.mmd --format ascii > diagram.txt
```

MCP channel:

<!-- complete: hosted-mcp-tools -->
- Local MCP: use Code Mode for parse/narrow/mutate/verify/serialize.
- Local MCP: use the `render_png` helper when the host needs a raster artifact. By default (local and hosted) it returns the PNG as an MCP image content block next to a small JSON block; pass `output: "base64"` for base64 inside the JSON text. Render tools return a summary receipt; pass `receipt: "full"` for the complete one.
- Local HTTP/SSE mode: use `render_png` with `output: "file"` or `output: "url"` when the host wants a managed artifact instead of inline base64.
- Hosted MCP: call `describe_sdk` for one family's compact op signatures or exact field schema, then use direct `render_svg`, `render_ascii`, `render_png`, `verify`, and `describe` for one-shot work; `render_ascii` accepts `targetWidth` as a hard display-cell bound and returns `ASCII_TARGET_WIDTH_IMPOSSIBLE` details when it cannot fit. Use declarative `mutate`/`build` for straightforward op-list edits; reserve hosted `execute` for logic those tools do not express.
- Hosted MCP: call `preview` when a person should see the result. You get the verify verdict, summary and warnings; hosts that support MCP Apps show the rendered diagram in a read-only view, and its SVG stays out of your context (call `render_svg` when you need the SVG).
- Use local library/CLI/MCP for sensitive diagrams, offline work, larger inputs, or local file/URL PNG artifacts.

## Recipe: MCP Code Mode

In MCP Code Mode, do not import. The server injects `mermaid.*` as a global. Return JSON-serializable values.

```ts
const parsed = mermaid.parseRegisteredMermaid('flowchart TD\n  API --> DB')
if (!parsed.ok) return { phase: 'parse', errors: parsed.error }

const flow = mermaid.asFlowchart(parsed.value)
if (!flow) return { phase: 'narrow', family: parsed.value.kind }

const next = mermaid.mutate(flow, { kind: 'rename_node', from: 'DB', to: 'Database' })
if (!next.ok) return { phase: 'mutate', error: next.error }

const verify = mermaid.verifyMermaid(next.value)
if (!verify.ok) return { phase: 'verify', warnings: verify.warnings }

return { source: mermaid.serializeMermaid(next.value) }
```

Code Mode constraints:

- No imports, dynamic imports, `async`/`await`, or Promise jobs.
- SDK-returned diagrams are read-only; edit through `mermaid.mutate`.
- Binary output such as PNG should usually be produced by a narrow helper or host code, not by large Code Mode payloads. `agentic-mermaid-mcp --transport http` serves managed URL artifacts from `/artifacts/<name>`.

## Mutation operation discovery

Use `am capabilities --json` for the registry-derived family roster, edit policy, narrower, and mutation-op names. In the library or Code Mode, use `describeOps(family)` or `opSignatures(family)` for exact fields, requiredness, enums, constraints, and defaults. Hosted MCP callers can request one family's schema with `describe_sdk`. These surfaces are generated from the same registry; this cookbook deliberately does not maintain another crib sheet.

Unsupported typed mutation is a stop signal, not a prompt to fake structure. Either report the unsupported family or perform explicit source-level editing followed by parse/verify.

## Warning-code crib sheet

Tier 1 warnings are reliable structural/source checks. Do not suppress Tier 1 errors unless you fully understand the consequence.

<!-- BEGIN GENERATED: warning-table:structural -->
| Code | Severity | Description |
|---|---|---|
| `EMPTY_DIAGRAM` | error | Diagram contains no renderable elements |
| `EDGE_MISANCHORED` | error | Edge endpoint does not attach to a real node / participant |
| `OFF_CANVAS` | error | Node or edge segment lies outside the canvas |
| `GROUP_BREACH` | error | Member node lies outside its group's bounds |
| `UNKNOWN_SHAPE` | warning | Shape name unrecognized; default used |
| `LABEL_OVERFLOW` | warning | A label's longest rendered line exceeds the character cap (default 40, `labelCharCap`): `<br>` and `\n` split lines, XML entities count as one character, and formatting tags are stripped. Families that draw text literally (Pie, Timeline, Gantt, XYChart, GitGraph, Radar) count `<br>` and tags as characters, as drawn. Families that wrap text to its box (Timeline, Kanban) count the longest word instead, since only an unbroken word can run past the box. Payload includes `charCount` and `limit`. Character-based, no font-table dependency. |
| `UNRESOLVABLE_SCHEDULE` | error | The diagram parses and round-trips but its semantics cannot resolve, so rendering will fail loudly. Emitted for structured gantt bodies whose scheduler raises a named `GANTT_*` error (unknown task reference, bad calendar date, dependency cycle, everything-excluded calendar); the payload's `reason` carries that error. |
| `RENDER_FAILED` | error | Any family: the parser, the strict render parser, layout, or theme colors reject the source or its configuration, so rendering would fail; `origin` says which (`source` or `config`). Generalizes `UNRESOLVABLE_SCHEDULE`'s seam-closing — a clean verify proves the diagram actually renders; the payload's `reason` carries the renderer error. A defect in Agentic Mermaid itself is `INTERNAL_ERROR` instead. |
| `INTERNAL_ERROR` | error | Agentic Mermaid hit an internal defect while drawing this source; it is not caused by the source. `defaultRender` says whether an ordinary render still produces output: `succeeds-unchecked` — it does, but the extra consistency checks verify runs failed, so its layout evidence cannot be trusted; `fails` — rendering throws. The payload's `reason` carries the internal error. Do not rewrite the diagram to work around it; report it with the source. |
| `DRAWN_CONTENT_MISMATCH` | error | Agentic Mermaid drew this source without part of its layout's content: a node, container, relation, arrowhead or label is drawn other than exactly once, or without its text. An internal defect, not caused by the source; the render that drew it throws. The payload's `findings` name each difference. Do not rewrite the diagram to work around it; report it with the source. |
<!-- END GENERATED: warning-table:structural -->

Tier 2 contains geometric checks. Measured `CONTENT_OCCLUDED` and `LAYOUT_UNCERTIFIED` (a drawing no layout candidate certified) are errors; width-limit and route/overlap warnings are advisory: <!-- BEGIN GENERATED: warning-codes:geometric -->`NODE_OVERLAP`, `CONTENT_OCCLUDED`, `LAYOUT_LIMIT_EXCEEDED`, `LAYOUT_UNCERTIFIED`, `ROUTE_SELF_CROSS`, `ROUTE_HITCH`, `ROUTE_UNEXPLAINED_BEND`, `ROUTE_LABEL_ON_SHARED_TRUNK`, `ROUTE_SELF_LOOP_OCCUPANCY`, `ROUTE_CONTAINER_MISANCHOR`, `ROUTE_SHAPE_MISANCHOR`, `ROUTE_STALE_AFTER_NODE_MOVE`<!-- END GENERATED: warning-codes:geometric -->.

Tier 3 covers advisory lint plus caller-selected inspect-only Brand policy: <!-- BEGIN GENERATED: warning-codes:lint -->`DUPLICATE_EDGE`, `UNREACHABLE_NODE`, `DECISION_BRANCH_UNLABELED`, `FLOW_IMBALANCE`, `COMMENT_DROPPED`, `VENN_APPROXIMATION`, `UNSUPPORTED_SYNTAX`, `CONTENT_DROPPED_ON_ROUNDTRIP`, `EVENT_SOURCE_TYPE`, `INEFFECTIVE_CONFIG`, `LINK_NOT_DRAWN`, `LOW_CONTRAST`, `LABELS_HIDDEN`, `SCALE_RANGE_EXCLUDES_ZERO`, `BAR_RANGE_EXCLUDES_ZERO`, `VALUES_OUTSIDE_RANGE`, `EDGE_RANK_SLACK`, `EDGE_UNDER_GROUP_TITLE`, `NOTE_NEAR_OTHER_STATE`, `NODE_OUTSIDE_LANE`, `BRAND_CONSTRAINT_WARNING`, `BRAND_CONSTRAINT_ERROR`<!-- END GENERATED: warning-codes:lint -->. Advisory findings do not flip `verify.ok`; `BRAND_CONSTRAINT_ERROR` does only because the caller explicitly selected `action: "error"`.

Each code's page under <https://agentic-mermaid.dev/warnings/> says what triggers it and how to clear it, and the tier tables in [`AGENT_NATIVE.md`](../AGENT_NATIVE.md#2-verifiable-rendering) describe every code; both are generated from `src/agent/warning-catalog.ts`.

## Common anti-patterns

- Regenerating an existing structured diagram instead of mutating it.
- Concatenating source for an edit covered by a typed op.
- Serializing before reading `verify.ok` and `verify.warnings`.
- Treating `verify.ok` as a human aesthetics score.
- Calling `mutate` on opaque fallback bodies.
- Hiding unsupported-family results. Return them explicitly so the caller can choose a source-level path.

## Minimal decision tree

```text
Do you have a brand-new diagram?
  yes → write Mermaid source → parse → verify → render/return
  no  → parse existing source
        structured narrower exists?
          yes → mutate → verify → serialize
          no  → preserve source; report unsupported-family unless source-level editing was requested
```
