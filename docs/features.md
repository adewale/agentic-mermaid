# Features — capability inventory

What Agentic Mermaid can do, organized by capability area. The npm import paths are `agentic-mermaid` and `agentic-mermaid/agent`; audit and trusted host-resource helpers remain repository tooling. Implementation history lives in [`project/divergences.md`](https://github.com/adewale/agentic-mermaid/blob/f2b3fd0ab50af0841175681f87a0b40090b9c9f5/docs/project/divergences.md); active backlog is only [`../TODO.md`](https://github.com/adewale/agentic-mermaid/blob/f2b3fd0ab50af0841175681f87a0b40090b9c9f5/TODO.md).

## Core IR & editing loop

- **Typed `ValidDiagram` IR** — parse Mermaid into a sealed, typed value.
- **`parseRegisteredMermaid(source)`** → `Result<ValidDiagram, ParseError[]>`. Never
  throws on malformed input; structured errors.
- **`mutate(d, op)`** — family-overloaded typed mutation. The generated
  `am capabilities --json` response and SDK declaration expose the authoritative
  operation menu for every registered family.
- **`verifyMermaid(d, opts)`** — structural and geometric verification plus a
  strict render-parity gate, with deterministic semantic facts available for
  meaning-level checks.
- **`serializeMermaid(d)`** — back to canonical source.
- **Round-trip** — structured bodies serialize to canonical, idempotent
  source; opaque bodies preserve original indentation/comments verbatim.
- **Narrowers** — each family descriptor owns its generated SDK narrower;
  discover the current names through `am capabilities --json`. A narrower
  returns `null` on a non-matching or source-level/opaque body, steering agents
  off the unsafe path without maintaining a second family roster here.

## Diagram families

The canonical `FamilyDescriptor` registry owns headers, discovery, examples,
operations, rendering hooks, positioned projections, semantic roles, and
capability evidence. Run `am capabilities --json` for the current roster and
per-family operation shapes. (The Section A capability report is no longer
published.)

**Structured-or-opaque rule:** every family either has a structured body
or preserves source verbatim. Constructs are never silently dropped.

## Output formats

Agentic Mermaid outputs **SVG, PNG, ASCII, Unicode, and JSON layout** from the same renderer foundation.

- **Styles** — every SVG/PNG render accepts `style`: any registered Look or
  Palette discovered through `knownStyleDescriptors()`, an inline JSON record,
  or a stack merged left → right
  (`{ style: ['hand-drawn', 'dracula'] }`). `seed` re-rolls styled ink and
  never moves layout. CLI: `am render --style … --seed N`, `am styles`;
  MCP render tools take `options.style`/`options.seed`; RENDER_FAILED-gated
  verify means a clean verify proves the styled source renders. Authoring guide, schema, and
  cookbook: `docs/style-authoring.md`, `docs/schemas/style-spec.schema.json`,
  and `docs/custom-style-cookbook.md`. Custom font selection and resolution:
  `docs/custom-fonts.md`.

- **SVG** — `renderMermaidSVG` (`compact`, `security:'strict'`, CSS
  variable fonts, all-family semantic `data-id`/`data-role` identities, typed
  relation ARIA, and `idPrefix` namespacing for markers, filters, clip paths,
  paints, hrefs, and ARIA references). CLI exposes `--security strict`.
- **ASCII / Unicode** — `renderMermaidASCII` uses grapheme/display-cell geometry
  across every family. `targetWidth` is a hard bound with typed impossible-width
  errors; deprecated `maxWidth` remains best-effort only.
- **PNG** — `renderMermaidPNG(source, { ...sharedRenderOptions, fitTo, background, fontDirs, loadSystemFonts, onWarning })` or `am render diagram.mmd --format png --output diagram.png` (offline `@resvg/resvg-js`; bundled Inter — the metrics font — with DejaVu and Noto Emoji fallbacks plus the built-in style faces,
  cross-runtime deterministic on same-machine x86_64/ARM64 where Node + built `dist/` are present; explicit sRGB + cICP metadata with no conflicting ICC profile). Characters without bundled coverage (CJK) fall back to installed system fonts, and warn loudly when nothing covers them; supply `--font-dirs <dir>` / `fontDirs`, or pass `--no-system-fonts` / `loadSystemFonts: false` for host-independent bytes.
  Trusted hosts can bind one registered graphical backend across SVG, native
  PNG, and browser PNG with `createMermaidRenderer`,
  `createMermaidPNGRenderer`, and `createMermaidBrowserPNGRenderer`; backend
  selection is host policy and cannot be smuggled through serializable render
  options or Styles.
- **JSON layout** — `layoutMermaid` / `am render --format layout`; add `--certificates` (or `layoutMermaid(d, { debug: true })`) to include the paint certificate and opt-in graph route certificates, family edge-route certificates (class/ER/architecture/sequence), region-containment certificates (timeline/charts), V1 region/action sidecars, exact ports, and side/slot/role assignments where applicable.
- **ASCII with metadata** — `renderMermaidASCIIWithMeta` → `{ ascii, regions, actions, warnings, routeParity }`
  for TUI click-mapping.
- **Reverse** — `asciiToMermaid` reconstructs flowchart source from ASCII
  (best-effort, lossy, structural round-trip).

## Verification tiers

- **Tier 1 (structural, universal):** <!-- BEGIN GENERATED: warning-codes:structural -->`EMPTY_DIAGRAM`, `EDGE_MISANCHORED`, `OFF_CANVAS`, `GROUP_BREACH`, `UNKNOWN_SHAPE`, `LABEL_OVERFLOW`, `UNRESOLVABLE_SCHEDULE`, `RENDER_FAILED`, `INTERNAL_ERROR`, `DRAWN_CONTENT_MISMATCH`<!-- END GENERATED: warning-codes:structural -->. `RENDER_FAILED` is structural, so a clean verify proves the source actually renders.
- **Tier 2 (geometric — route tripwires for flowchart/state, anchor/overlap checks for class/ER):** <!-- BEGIN GENERATED: warning-codes:geometric -->`NODE_OVERLAP`, `CONTENT_OCCLUDED`, `LAYOUT_LIMIT_EXCEEDED`, `LAYOUT_UNCERTIFIED`, `ROUTE_SELF_CROSS`, `ROUTE_HITCH`, `ROUTE_UNEXPLAINED_BEND`, `ROUTE_LABEL_ON_SHARED_TRUNK`, `ROUTE_SELF_LOOP_OCCUPANCY`, `ROUTE_CONTAINER_MISANCHOR`, `ROUTE_SHAPE_MISANCHOR`, `ROUTE_STALE_AFTER_NODE_MOVE`<!-- END GENERATED: warning-codes:geometric -->.
- **Tier 3 (lint and inspect-only policy):** <!-- BEGIN GENERATED: warning-codes:lint -->`DUPLICATE_EDGE`, `UNREACHABLE_NODE`, `DECISION_BRANCH_UNLABELED`, `FLOW_IMBALANCE`, `COMMENT_DROPPED`, `VENN_APPROXIMATION`, `UNSUPPORTED_SYNTAX`, `CONTENT_DROPPED_ON_ROUNDTRIP`, `EVENT_SOURCE_TYPE`, `INEFFECTIVE_CONFIG`, `LINK_NOT_DRAWN`, `LOW_CONTRAST`, `LABELS_HIDDEN`, `SCALE_RANGE_EXCLUDES_ZERO`, `BAR_RANGE_EXCLUDES_ZERO`, `VALUES_OUTSIDE_RANGE`, `EDGE_RANK_SLACK`, `EDGE_UNDER_GROUP_TITLE`, `NOTE_NEAR_OTHER_STATE`, `NODE_OUTSIDE_LANE`, `BRAND_CONSTRAINT_WARNING`, `BRAND_CONSTRAINT_ERROR`<!-- END GENERATED: warning-codes:lint -->. Only the caller-selected `action: "error"` Brand constraint code flips `verify.ok`.
- **Perceptual quality** — `measureQuality` / `checkQuality` (edge
  crossings, label legibility, whitespace balance, …). See [`quality.md`](./quality.md).

Each code's page under <https://agentic-mermaid.dev/warnings/> says what triggers it and
how to clear it; the tier tables in [`AGENT_NATIVE.md`](../AGENT_NATIVE.md#2-verifiable-rendering)
describe every code. Both are generated from `src/agent/warning-catalog.ts`.

## Accessibility

- `accTitle`→`<title>`, `accDescr`→`<desc>`, `role="img"`, `aria-labelledby`.
- **AX tree** — `describeMermaid(d, {format:'json'})` → `{nodes, edges,
  entryPoints, sinks}`; prose summary in `{format:'text'}`.
- Auto-contrast node text on custom fills (WCAG luminance).
- External CSS class emission (Mermaid `classDef` assignments → SVG classes).

## Security

- **Strict mode** (`security:'strict'`) — zero external-fetch references in
  the SVG (no Google Fonts `@import`) after one shared transform plus residual
  verification policy.
- **`verifyNoExternalRefs(svg)`** — scanner / CI gate / agent self-check.
- No `<image>`/`<script>`/external-href injection; click directives
  sanitized. See [`../SECURITY.md`](../SECURITY.md).

## CLI (`am`)

`render` (svg/ascii/unicode/layout with multi-input results; png uses one
input plus `--output`; `--security strict`, `--watch`), `render-markdown` (skip bad blocks),
`parse`, `verify`, `mutate` (`--op` or `--ops`), `preview` (strict standalone HTML + optional `--open`), `format`, `describe` (text/json/facts),
`capabilities --json` (including `families[].editPolicy` and
`families[].mutationOps`),
`batch --jsonl` (one process for many diagrams, the default for CI, hooks and scripts; including mutate),
`serialize`, `styles`, `llms-txt`, `init-agent`, `--agent-instructions`. The complete
verb list is <!-- BEGIN GENERATED: cli-verbs -->`render`, `verify`, `parse`, `serialize`, `mutate`, `preview`, `format`, `describe`, `capabilities`, `styles`, `llms-txt`, `init-agent`, `batch`, `render-markdown`<!-- END GENERATED: cli-verbs -->. `mutate` verifies before emitting source; `init-agent` writes a non-clobbering `AGENTS.md` section, root `skills/` bundle, and `.mcp.json` sample into a consumer repo.
Exit codes 0/2/3/4; parse and verify-failure errors include structured `error.details` arrays.

## MCP server

<!-- complete: local-mcp-tools -->
Local `agentic-mermaid-mcp` exposes declarative `mutate` and `build` for JSON edit
batches. For custom logic, `execute(code)` runs synchronous
JavaScript in a local `node:vm` sandbox with a typed `mermaid.*` SDK declaration,
plus narrow `describe_sdk`, `render_svg`, `render_ascii`, `render_png`, `verify` and
`describe` helpers. The initial
Code Mode declaration carries only the core SDK; `describe_sdk` returns one
family's mutation schema on demand. It supports stdio by default and
HTTP/SSE via `agentic-mermaid-mcp --transport http`; local `render_png` returns
an MCP image content block by default, or base64 bytes or managed file/URL
artifacts with MIME type, byte count, and SHA-256 metadata.

<!-- complete: hosted-mcp-tools -->
The hosted endpoint at `https://agentic-mermaid.dev/mcp` is stateless
Streamable HTTP. It exposes bounded MCP JSON-RPC tools: `execute` in a
Cloudflare Dynamic Worker isolate, pure `describe_sdk` / `render_svg` /
`render_ascii` / `render_png` / `verify` / `describe`, declarative `mutate` / `build` for
structured edits, and `preview`, which hosts that support MCP Apps show as a
read-only diagram view. Hosted inputs are capped at 64 KB, PNG returns in the response
only (an MCP image content block, or base64), and the
endpoint is a convenience surface rather than a REST render API.

## Distribution

- npm library (`agentic-mermaid` and `agentic-mermaid/agent`) with Node-runnable bins (`am`, the package-runner alias `agentic-mermaid`, and `agentic-mermaid-mcp`).
- **Single binary** — `bun run build:binary` → `dist/am`, standalone
  executable for rendering and local MCP (#1018), including `render_svg`,
  `render_ascii` and `verify` without an external Node installation. See the
  [process and memory budgets](./mcp-http-transport.md#direct-rendering-and-verification).
- **llms.txt** agent-discovery digest, derived from capabilities.

## Guarantees & evidence

- **Determinism** — byte-identical across repeated runs and processes for
  SVG layout/ASCII; full-corpus ASCII repeated-run guard; cross-runtime guards
  exist for bun ≡ node on same-machine x86_64/ARM64 when Node + built `dist/`
  artifacts are present.
- **Corpus gates** — pinned Mermaid documentation and MermaidSeqBench corpora,
  gated in CI; their manifests, rather than this prose, own current counts.
- **Benchmarks** — [Trident `RESULTS.md`](https://github.com/adewale/trident/blob/main/RESULTS.md) (measured vs mmdc, termaid).
- **Agent-usage validation** — `eval/agent-usage/` scenarios,
  anti-pattern linter, sandbox trace instrumentation, and stored Code Mode eval runner.
- **Unit, browser/e2e, typecheck, build, binary-build, eval, and lint gates**
  are part of the verification contract.

## Not browser-dependent

The entire core (parse/verify/mutate/serialize/ASCII/PNG/SVG) runs with no
DOM, no headless browser, synchronously. This is the structural
differentiator vs Puppeteer-based Mermaid CLIs.
