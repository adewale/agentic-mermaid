# MCP Code Mode rationale

<!-- complete: local-mcp-tools -->
Local `agentic-mermaid-mcp` and hosted MCP expose the same declarative `mutate`
and `build` tools. Prefer them for ordered structured edits: JSON ops go through
one shared validator, transaction, and verify-before-emit gate. `execute(code)`
remains available for custom synchronous logic against `mermaid.*`. Locally it
runs in `node:vm`, which is not an OS/container security boundary.
The local helpers are `describe_sdk`, `render_svg`, `render_ascii`, `render_png`,
`verify`, and `describe`. Direct SVG/text/verify calls share one render subprocess with a sampled memory budget; see
the [transport guide](./mcp-http-transport.md#direct-rendering-and-verification) for limits.

<!-- complete: hosted-mcp-tools -->
There is now also a **hosted** MCP at `https://agentic-mermaid.dev/mcp` (stateless Streamable HTTP; see the [as-built record](https://github.com/adewale/agentic-mermaid/blob/f2b3fd0ab50af0841175681f87a0b40090b9c9f5/docs/project/archive/hosted-mcp-cloudflare-plan.md)). It keeps `execute` but runs agent code in a per-request Cloudflare Dynamic Worker isolate (`globalOutbound: null`, empty env, `cpuMs` budget) instead of a local `node:vm` — there the isolate configuration *is* the security boundary — and adds `describe_sdk` plus direct `render_svg`/`render_ascii`/`render_png`/`verify`/`describe` tools so schema discovery and common render/verify paths avoid a billable isolate, plus the declarative `mutate`/`build` tools and the `preview` tool with its MCP Apps view (see below). Both share the same hardened `mermaid.*` facade; their semantics are pinned against each other by a differential test suite, with one explicit host-policy divergence: both hosted `renderMermaidSVG*` execute methods and the direct `render_svg` and `preview` tools force `security: 'strict'` and `embedFontImport: false`, even if agent code asks for weaker values. Local Code Mode retains the library's caller-selectable policy.

## Why the MCP server exists

Agents often need a multi-step diagram transaction:

1. parse source;
2. narrow to a mutable family;
3. apply one or more typed mutations;
4. verify and inspect the result;
5. serialize only after verify passes.

As separate MCP tools, that workflow becomes many tool calls and loses useful in-call state. In Code Mode it is one call: the agent writes the small algorithm and the server preserves lineage/tracing inside the execution.

## Declarative edits first; Code Mode for custom logic

Code Mode handles custom multi-step logic. However, `execute` asks the
model to write correct sandboxed JavaScript, and a weaker model drives that
poorly (serialization pitfalls, provenance rules, sync-only constraints) when
all it wanted was to apply a few structured edits. Both surfaces therefore expose
**two** declarative tools — `mutate` (edit a `source`) and `build`
(author from a `family`) — that take a JSON op list and return one canonical
`{ ok, family, source, verify }` envelope. They run verify internally and only
emit source when it passes, so the verify-before-commit contract holds without
the model writing it. Both funnel through the same validated `mutateChecked`
core as Code Mode's `mermaid.mutate`, so an op is rejected identically either
way — there is no second implementation to drift.

We still do **not** explode the surface into `parse`/`narrow`/`serialize`/… as
separate tools: those are the composable steps `execute` exists to sequence in
one call, and a full per-operation MCP API would multiply round trips, weaken
in-call lineage, and be another public contract to keep in lockstep. `mutate`
and `build` are the deliberate exception because a *structured edit* is the one
workflow that (a) is common, (b) needs no arbitrary logic, and (c) a weak model
gets wrong through `execute`. For everything richer, use `execute`, the CLI
(`am mutate --ops`, `am verify`, `am render`), or a library import.

## What the non-Code-Mode MCP tools are for

Local MCP also provides three helpers:

- `describe_sdk({ family, detail })` returns version-matched mutation operations for one family without running Code Mode. `detail: "signatures"` returns a compact menu; `detail: "fields"` returns the exact field schema. The initial `execute` declaration stays limited to the core SDK, while `mermaid.describeOps` and `mermaid.opSignatures` expose the same registry inside an execution.

- `render_png(source)` exists because PNG is binary output and returning base64 from a dedicated MCP tool is simpler than putting binary handling into Code Mode snippets. Local and hosted tools share portable `scale`, `background`, `minLabelPx`, and mutually exclusive `fitTo.width`/`fitTo.height` controls; local additionally accepts trusted-host `fontDirs`/`loadSystemFonts` remedies. Both return deterministic configuration and raster-legibility warnings, with native hosts also reporting glyph coverage. By default (local and hosted) it returns the bytes as an MCP image content block beside a small JSON block, so a client does not carry a large base64 payload as text; `output:"base64"` returns them in the JSON instead, `render_png({source, output:"file"})` writes a managed local artifact and `output:"url"` returns an HTTP-served artifact when the server runs with HTTP/SSE transport. Because those modes create managed files, the local tool is annotated as non-read-only and non-idempotent.
- `describe(source)` exists because one-shot natural-language summaries are common for screen readers, docs, and context compaction.

<!-- complete: hosted-mcp-tools -->
The hosted endpoint adds the same direct discovery tool (`describe_sdk`) and direct pure tools (`render_svg`, `render_ascii`, `render_png`, `verify`, `describe`) because every hosted `execute` contacts a Dynamic Worker; schema discovery and common render/verify calls should be ordinary Worker invocations eligible for the private compute cache. Hosted `mutate` and `build` are the only declarative authoring tools, and they exist to apply typed op lists with the verify-before-emit contract without asking a weaker model to write JavaScript. They do not introduce a separate mutation engine. Hosted `preview` is `render_svg` plus `verify` in one call, and it is the one tool linked to an MCP Apps view (below).

Direct render tools accept shared render fields only through the canonical
nested `options` object, generated from the shared RenderOptions descriptors.
Palette selection uses `options.style`; `theme` and top-level
`bg`/`fg`/`style`/`seed` are not tool inputs.

Local managed artifacts are generated under one exclusively owned server artifact directory with safe names, per-file and aggregate limits, persisted TTL cleanup, MIME type, byte count, and SHA-256 integrity metadata; they are not arbitrary user-chosen file writes. A second live owner fails closed instead of racing a stale manifest. Hosted `render_png` returns an image content block or base64 only.

## The preview view: MCP Apps, read-only

The hosted server publishes one MCP resource, `ui://agentic-mermaid/preview`:
an MCP Apps view (extension `io.modelcontextprotocol/ui`, specification
2026-01-26, MIME type `text/html;profile=mcp-app`) that the `preview` tool
links through `_meta.ui.resourceUri`. A host that supports MCP Apps renders the
view in a sandboxed iframe and forwards the tool result to it; the person sees
the diagram, its family, the verify verdict, and any warnings. The text result
carries only the verdict, summary and warnings: the SVG is in
`structuredContent`, which the spec keeps out of model context, so showing a
diagram to the person does not spend the model's context on markup it never
reads. Every other host ignores the link and still gets the verify facts, so
the tool stays useful without the extension.

The view is deliberately read-only and passive. It is one self-contained HTML
document (inline style and script, no network), so its declared CSP lists no
external origin of any kind, and it runs under the spec's default policy. It
never calls tools: it completes the `ui/initialize` handshake and renders the
result it is given. The SVG is shown as an `<img>` with a `data:` URL, so the
diagram cannot run script or reach the view's document even if a renderer bug
let markup through; every other value is written as text, never parsed as
HTML. An editable view would need host-mediated tool calls and is future work.

Because the transport is stateless and `tools/list` is publicly cacheable, the
server lists `preview` and its link for every client rather than gating them
on the client's declared UI capability. The roster is static per package
version (`listChanged: false`; `resources/subscribe` is unimplemented and
declared as such), `resources/read` carries the spec's caching hints in the
modern era, and an off-roster URI fails with `-32602`. The local server
publishes no resources. There are no MCP prompts: the agent skill and
`describe_sdk` already deliver the authoring doctrine and op schemas.

## Equivalence example

`examples/mcp-vs-cli-complex-diagrams.ts` builds the same complicated diagrams two ways: an Auth Flow flowchart with feedback loops and an Order Domain ER diagram.

- MCP Code Mode: `tools/call execute` runs parse → narrow → mutate[] → verify → serialize.
- CLI: `am mutate <diagram>.mmd --ops ops.json --canonical --json` runs the same typed mutation batch and verify-before-emit contract, with the same canonical serialization.

The example asserts that both channels produce byte-identical Mermaid source for every case. This is the supported equivalence story: **MCP Code Mode and CLI/library can produce the same diagrams**. Hosted `mutate`/`build` are a bounded shortcut for the same typed op-list workflows, not a replacement for Code Mode when custom control flow is needed.

## Transports

The default transport is stdio for local MCP clients:

```sh
agentic-mermaid-mcp
```

HTTP/SSE reachability is available when a client needs a network endpoint. See [`mcp-http-transport.md`](./mcp-http-transport.md) for the full quickstart, JSON-RPC examples, option table, and security defaults:

```sh
agentic-mermaid-mcp --transport http --host 127.0.0.1 --port 3000 \
  --artifact-dir .agentic-mermaid-artifacts
```

The HTTP transport exposes `/sse` for MCP SSE sessions, `/message?sessionId=...` for session messages, `/rpc` for direct JSON-RPC tests/integrations, `/health`, and `/artifacts/<name>` for managed outputs. It binds to loopback by default; non-loopback binding requires `--auth-token`, and `/rpc`/`/message` require `content-type: application/json` so browser-simple CSRF posts are rejected. Use an explicit host only when you have reviewed the sandbox and artifact exposure boundary.

Example stdio `.mcp.json` entry:

```json
{
  "mcpServers": {
    "agentic-mermaid": {
      "command": "npx",
      "args": ["-y", "agentic-mermaid", "mcp"]
    }
  }
}
```

Example HTTP launch command for clients that manage MCP SSE URLs separately:

```sh
npx -y agentic-mermaid mcp --transport http --host 127.0.0.1 --port 3000
# non-loopback requires --auth-token <token>
```

## When to add more MCP tools

Add another non-Code-Mode MCP tool only with evidence that a real client cannot use `execute`, `mutate`/`build`, or the CLI/library path. Until then, keep the surface small: one compositional tool, direct pure render/verify/describe tools where they avoid hosted isolate cost, and the two declarative structured-edit tools.
