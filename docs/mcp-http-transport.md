# MCP HTTP/SSE transport quickstart

`agentic-mermaid-mcp` defaults to stdio for local MCP clients. Use HTTP/SSE only when a client needs a reachable endpoint or when PNG artifacts should be fetched by file/URL instead of returned inline in the response.

> Looking for a zero-setup endpoint? A **hosted** MCP already runs at `https://agentic-mermaid.dev/mcp` (`claude mcp add --transport http agentic-mermaid https://agentic-mermaid.dev/mcp`). It is a different implementation — stateless Streamable HTTP, Cloudflare-backed, inputs capped at 64KB, and no file/URL PNG artifacts (an MCP image content block or base64 only) — with the tools <!-- BEGIN GENERATED: hosted-mcp-tools -->`execute`, `describe_sdk`, `render_svg`, `render_ascii`, `render_png`, `verify`, `describe`, `mutate`, `build`, and `preview`<!-- END GENERATED: hosted-mcp-tools -->. See the [as-built record](https://github.com/adewale/agentic-mermaid/blob/f2b3fd0ab50af0841175681f87a0b40090b9c9f5/docs/project/archive/hosted-mcp-cloudflare-plan.md). A hosted call whose diagram a pre-layout cost estimate judges heavy lays out in a CPU-bounded isolate with 10 s of CPU; other calls lay out inline. The calls in one request share 30 s of CPU, beyond which a call returns `RENDER_TIMEOUT`. Run the local server below when you need file/URL artifacts, larger inputs, longer layouts, offline use, or your own auth.
>
> **Protocol versions.** The hosted endpoint is dual-era: it accepts <!-- BEGIN GENERATED: hosted-protocol-versions -->`2025-03-26`, `2025-06-18`, `2025-11-25`, and `2026-07-28`<!-- END GENERATED: hosted-protocol-versions -->. Every revision before `2026-07-28` is handshake-based; `2026-07-28` is the stateless revision that replaces the `initialize` handshake with per-request `_meta` and a mandatory `server/discover`. Clients need do nothing special — send whatever revision you speak in `MCP-Protocol-Version`, and an unsupported one comes back as `-32022` listing the versions we accept. The hosted endpoint does not accept `2024-11-05`: that revision is the HTTP+SSE *transport* (opening with `GET` and expecting an `endpoint` event), and a client using it receives 405. The local server below accepts <!-- BEGIN GENERATED: stdio-protocol-versions -->`2024-11-05`, `2025-06-18`, `2025-11-25`, and `2026-07-28`<!-- END GENERATED: stdio-protocol-versions --> over stdio and <!-- BEGIN GENERATED: http-sse-protocol-versions -->`2024-11-05`<!-- END GENERATED: http-sse-protocol-versions --> over its HTTP+SSE transport.
>
> **Privacy and caching:** every hosted call (`execute`, `render_*`, `verify`, `describe`, `mutate`, `build`, `preview`) sends your diagram source or code to the agentic-mermaid.dev server. Successful deterministic pure-tool results may be reused by a private server-side Workers Cache for up to 24 hours; `execute`, `mutate`, and `build` bypass it. The JSON-RPC HTTP response itself is always `cache-control: no-store`; `x-agentic-mermaid-compute-cache` reports `hit`, `miss`, `mixed`, `bypass`, or `disabled`. For diagrams that must not leave your machine, use the library, the CLI, or the local stdio/HTTP server on this page — the pipeline is fully local and needs no network.

## Which endpoint returns plain JSON?

Two transports, two framings — pick by what your client expects:

| You are… | Use | Response framing |
|---|---|---|
| An MCP client (Claude Code, MCP SDKs) | hosted `/mcp`, or local `/sse` + `/message` | Handled by the client. |
| A script POSTing JSON-RPC yourself | hosted `POST /mcp`, or local `POST /rpc` | Plain `application/json` — `json.loads` the body directly. |

The local `/sse` + `/message` pair is the MCP SSE session transport: `POST /message` returns only `202 {"ok":true}`, and the actual JSON-RPC response arrives on the open `/sse` stream framed as SSE events (`event: message` / `data: {...}` lines). If you find yourself stripping `data:` prefixes before parsing, switch to `POST /rpc` (local) or `POST /mcp` (hosted) — both reply with an unframed JSON body.

## Start the server

Loopback/local development:

```sh
npx -y agentic-mermaid mcp --transport http --host 127.0.0.1 --port 3000 \
  --artifact-dir .agentic-mermaid-artifacts
```

Remote binding requires a bearer token:

```sh
npx -y agentic-mermaid mcp --transport http --host 0.0.0.0 --port 3000 \
  --artifact-dir .agentic-mermaid-artifacts \
  --auth-token "$AGENTIC_MERMAID_MCP_TOKEN"
```

HTTP endpoints:

| Endpoint | Purpose |
|---|---|
| `GET /health` | Readiness probe, returns `{ "ok": true }`. |
| `GET /sse` | MCP SSE session endpoint. First event contains the `/message?sessionId=...` URL. |
| `POST /message?sessionId=...` | JSON-RPC requests for an SSE session. Requests get `202 {"ok":true}` while the JSON-RPC response is emitted on the SSE stream; notifications get an empty `202` and no stream frame. |
| `POST /rpc` | Direct JSON-RPC endpoint for tests/scripts/simple integrations. Replies with plain `application/json` (no SSE framing). |
| `GET /artifacts/<name>` | Fetch managed artifacts returned by `render_png` `output: "url"`. |

`/rpc` and `/message` require `content-type: application/json`; browser-simple `text/plain` form posts are rejected. Non-loopback hosts require `Authorization: Bearer <token>` on `/rpc`, `/sse`, `/message`, and `/artifacts/*`, and the same Origin check covers those routes. SSE sessions are capped (32 by default); an exhausted server returns `503` instead of retaining another session.

## Direct rendering and verification

The local stdio and HTTP servers expose `render_svg`, `render_ascii`, and
`verify`, with the same input schemas and payloads as the hosted tools. Local
responses include both MCP `structuredContent` and an equivalent JSON text
block. Use `render_ascii` with `useAscii: true` for ASCII, or omit it for Unicode.
`verify` checks parsing, structure and graphical renderability.

These three local tools, and every other local tool that lays out a diagram
(`render_png`, `describe`, `mutate` and `build`), share one warm render
subprocess, with a 15-second wall-clock deadline per request, including queue
and startup time. A request that misses it returns `RENDER_TIMEOUT` and the
subprocess is terminated: layout is synchronous and cannot be interrupted any
other way. `render_png` returns its image to the server as base64 within the
16 MiB result budget (`RENDER_OUTPUT_LIMIT` beyond it); the server then delivers
it as base64, an image block or a managed artifact. At most 32
requests may wait, sharing a 16 MiB budget for serialized request payloads;
further calls receive `RENDER_BUSY` when either limit is reached. The active
request has its own 4 MiB message limit. Dequeueing, cancellation and expiration
release queued capacity. Cancelling queued work
leaves the active call intact. Cancelling or timing out active work retires its
process immediately; replacement waits for process closure. Request IDs and
receipt-time deadline checks reject late replies. Syntax errors return structured
results and leave the worker usable; fatal worker/startup failures release the
slot for a fresh process.

The subprocess uses the server's current executable. Installed Node/Bun packages
launch their built JavaScript supervisor and worker entries. The compiled Bun
binary reexecutes itself with its embedded renderer; it needs no Node installation,
source checkout or runtime bundling. An idle renderer stays warm and does not
keep the server alive.

A supervisor samples the whole render subprocess's resident memory (RSS),
including its worker and native buffers, every 10 ms. It terminates the subprocess
when a sample exceeds the 512 MiB budget. Sampling can be delayed by scheduling
or serialization and can miss transient spikes; this is a best-effort budget,
and usage can overshoot it. The parent server's memory is additional. Strict
memory containment requires OS/container enforcement. Node also has a controlled
V8 heap guard, checked before accepting work; inherited Node heap options cannot
enlarge that guard. Bun uses the sampled RSS budget without a V8 heap guarantee.
Memory-budget exits return `RENDER_MEMORY_LIMIT`. No sampled reading is reported
as an actual peak. A warm subprocess keeps memory from earlier calls, so the call
that crosses the budget need not be the one that used it: when a subprocess that
served earlier calls exits over its budget, the call runs again, once, in a fresh
subprocess within its deadline, and returns `RENDER_MEMORY_LIMIT` only if that one
exceeds the budget too.

Process messages are bounded before transfer: requests to 4 MiB and results to
16 MiB of JSON. Oversized requests/results return `RENDER_REQUEST_LIMIT` or
`RENDER_OUTPUT_LIMIT`; diagrams retain the existing source/graph/Scene work
limits. These transfer limits bound serialization work without making its
execution time a fixed guarantee.
The direct render helpers force strict output security and disable font imports.
Local `execute` retains its existing sandbox and caller-selectable render policy.

## Direct JSON-RPC examples: `render_png`

### Image output (default)

Request:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "render_png",
    "arguments": {
      "source": "flowchart TD\n  A --> B",
      "fontDirs": ["./fonts"],
      "loadSystemFonts": false
    }
  }
}
```

`curl`:

```sh
curl -sS http://127.0.0.1:3000/rpc \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"render_png","arguments":{"source":"flowchart TD\n  A --> B"}}}'
```

Response shape:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"ok\":true,\"mimeType\":\"image/png\",\"bytes\":12345,\"width\":232,\"height\":348,\"receipt\":{\"view\":\"summary\",\"version\":2,\"output\":\"png\",…},\"runtime\":{\"engine\":\"resvg\",\"binding\":\"napi\",…},\"warnings\":[]}"
      },
      { "type": "image", "data": "iVBORw0KGgo…", "mimeType": "image/png" }
    ],
    "isError": false
  }
}
```

The PNG travels as an MCP image content block, which clients hand to a model as
an image; the JSON block carries its byte count and pixel dimensions. `receipt`
is the summary view of the render request receipt (request digest, acceptance,
any capability that was not selected, the layout certification verdict when
the call passed `certify: true`, and diagnostics grouped by code); pass
`receipt: "full"` for the complete receipt
with its appearance digest and execution decisions. `runtime` records rasterizer
provenance (engine, binding, font sources, reproducibility). Both are also
present on base64, file and URL responses. `warnings` always appears.
`PNG_FONT_COVERAGE` names missing CJK/emoji coverage and points to
`fontDirs`/`loadSystemFonts`; source configuration diagnostics use the same
deterministic warning envelope.

### Base64 output

Pass `"output": "base64"` to receive the bytes as a `png_base64` field of the
JSON block instead of an image block:

```json
{
  "ok": true,
  "png_base64": "iVBORw0KGgo…",
  "receipt": { "view": "summary", "version": 2, "output": "png", … },
  "runtime": { "engine": "resvg", "binding": "napi", … },
  "warnings": []
}
```

### File output

Request:

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "render_png",
    "arguments": {
      "source": "flowchart TD\n  A --> B",
      "output": "file"
    }
  }
}
```

Response shape (`content[0].text` is JSON):

```json
{
  "ok": true,
  "artifact": {
    "path": "/absolute/path/.agentic-mermaid-artifacts/<name>.png",
    "mimeType": "image/png",
    "bytes": 12345,
    "sha256": "64 lowercase hex characters"
  },
  "receipt": { "view": "summary", "version": 2, "output": "png", … },
  "runtime": { "engine": "resvg", "binding": "napi", … },
  "warnings": []
}
```

Use `output: "file"` when the MCP host and consumer share a filesystem or when a local orchestrator will move the artifact elsewhere.

### URL output

Request:

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "render_png",
    "arguments": {
      "source": "flowchart TD\n  A --> B",
      "output": "url"
    }
  }
}
```

Response shape (`content[0].text` is JSON):

```json
{
  "ok": true,
  "artifact": {
    "url": "http://127.0.0.1:3000/artifacts/<name>.png",
    "mimeType": "image/png",
    "bytes": 12345,
    "sha256": "64 lowercase hex characters"
  },
  "receipt": { "view": "summary", "version": 2, "output": "png", … },
  "runtime": { "engine": "resvg", "binding": "napi", … },
  "warnings": []
}
```

Fetch the artifact:

```sh
curl -L -o diagram.png 'http://127.0.0.1:3000/artifacts/<name>.png'
```

If the server is behind a reverse proxy, set `--public-url https://example.com/artifacts` so returned URLs are externally reachable. The URL must be absolute HTTP(S); its origin (here `https://example.com`) is also accepted by the `/rpc`, `/sse`, `/message`, and `/artifacts/*` browser-origin guard. Other browser origins remain forbidden.

## Sample SSE flow

Open the SSE stream and capture the first event:

```sh
curl -N http://127.0.0.1:3000/sse
```

The server immediately sends an endpoint event:

```text
event: endpoint
data: http://127.0.0.1:3000/message?sessionId=<session-id>
```

Post JSON-RPC to that message URL:

```sh
curl -sS 'http://127.0.0.1:3000/message?sessionId=<session-id>' \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":4,"method":"ping"}'
```

The response is delivered on the open SSE stream:

```text
event: message
data: {"jsonrpc":"2.0","id":4,"result":{}}
```

## Options

| Option | Default | Purpose |
|---|---:|---|
| `--transport stdio\|http` | `stdio` | Select stdio or HTTP transport. |
| `--host <host>` | `127.0.0.1` | HTTP bind host. Non-loopback hosts require `--auth-token`. |
| `--port <port>` | `3000` | HTTP bind port. Use `0` for an ephemeral test port. |
| `--artifact-dir <dir>` | OS temp dir | Directory for managed file/URL artifacts. Files use generated safe names. |
| `--public-url <url>` | `http://<host>:<port>/artifacts` | Absolute HTTP(S) prefix returned by `output: "url"`; its origin is accepted by the HTTP/SSE browser-origin guard. |
| `--auth-token <token>` | unset | Bearer token required for every non-health HTTP route when binding non-loopback. Optional on loopback. |
| `--max-artifact-bytes <n>` | `20971520` | Maximum bytes for a single managed artifact. |
| `--max-artifact-total-bytes <n>` | `209715200` | Aggregate byte budget for unexpired managed artifacts. |
| `--max-artifacts <n>` | `1000` | Maximum number of unexpired managed artifacts. |
| `--artifact-ttl-ms <n>` | `3600000` | How long managed artifacts remain fetchable. |
| `--max-rpc-body-bytes <n>` | `1048576` | Maximum HTTP JSON-RPC request body size. |
| `--max-sandbox-timeout-ms <n>` | `30000` | Maximum `execute` timeout accepted over any transport. |
| `--tool-profile full\|slim` | `full` | Advertised tool schemas. `slim` (~26 KB `tools/list` instead of ~99 KB, server name `agentic-mermaid-mcp-slim`) lists render arguments one level deep without `$defs` and points `execute` at `describe_sdk` `capability: "code-mode"` for the SDK declaration. Validation and results are unchanged; `describe_sdk` `capability: "render-options"` gives the full option schemas. Local only; the hosted endpoint serves the full profile. |

## Security defaults

- HTTP binds to loopback by default.
- Non-loopback binding requires `--auth-token`.
- `/rpc` and `/message` reject non-JSON content types; every non-health route rejects browser origins other than the internal server or configured public origin.
- Request bodies and artifact sizes are bounded.
- URL/file artifacts use a persisted, integrity-checked manifest; aggregate quotas and TTL survive clean restarts, and cache headers never outlive the stored expiry.
- Exactly one live store owns an artifact directory. A second server fails before reading or writing state, preventing stale-manifest quota bypass. After an unclean stop, remove `.agentic-mermaid-artifacts-v1.lock` only after confirming no server still uses that directory.
- `execute(code)` still runs in local `node:vm`, not an OS/container security boundary. Do not expose HTTP/SSE to hostile users without an outer isolation layer.
