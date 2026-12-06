// Streamable HTTP transport for the hosted MCP endpoint
// (website/src/mcp-handler.ts), driven with real Request/Response objects.
// The only fakes are the seams that need workerd: the Cache API (Map-backed,
// same match/put contract) and the execute sandbox (call-recording).
//
// Complementary coverage: mcp-client-interop.test.ts drives this same
// handler with the reference @modelcontextprotocol/sdk client over a real
// socket. This file proves each spec clause (forced versions, malformed
// frames, batch rules, CORS edges — sequences the SDK cannot be told to
// send); that file proves a real client's default path works. Neither alone
// is total coverage.

import { describe, expect, test } from 'bun:test'
import { createMcpHandler, MAX_MCP_BODY_BYTES, MAX_BATCH_ITEMS, type McpCache, type McpRequestEvent } from '../../website/src/mcp-handler.ts'
import { SUPPORTED_PROTOCOL_VERSIONS, type HostedMcpContext } from '../mcp/hosted-server.ts'
import { META_CLIENT_CAPABILITIES, META_PROTOCOL_VERSION } from '../mcp/protocol-versions.ts'
import { PNG_WASM_RUNTIME } from '../png-contract.ts'
import { HOSTED_TOOL_CPU_MS } from '../mcp/hosted-tool-runtime.ts'

const FLOW = 'flowchart LR\n  A --> B'
const MODERN = '2026-07-28'
const TEST_PNG_RECEIPT = { version: 2, output: 'png', sharedRequestDigest: 'test-shared', requestDigest: 'test-request', appearanceDigest: 'test-appearance', capabilityDecision: { version: 1, accepted: true, resolutions: [] } } as const

function makeCache(): McpCache & { store: Map<string, string> } {
  const store = new Map<string, string>()
  return {
    store,
    async match(key) {
      const hit = store.get(key.url)
      return hit === undefined ? undefined : new Response(hit, { headers: { 'content-type': 'application/json' } })
    },
    async put(key, response) {
      store.set(key.url, await response.text())
    },
  }
}

function makeHandler(overrides: { cache?: McpCache; context?: Partial<HostedMcpContext>; waitUntil?: (p: Promise<unknown>) => void; onEvent?: (e: McpRequestEvent) => void } = {}) {
  const executeCalls: string[] = []
  const context: HostedMcpContext = {
    async execute(code) {
      executeCalls.push(code)
      return { ok: true, value: 'ran', logs: [] }
    },
    ...overrides.context,
  }
  // Silence the default console.log wide event; event-shape tests inject a collector.
  const handler = createMcpHandler({ context, cache: overrides.cache, cacheVersion: 'test-1', waitUntil: overrides.waitUntil, onEvent: overrides.onEvent ?? (() => {}) })
  return { handler, executeCalls }
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return new Request('https://agentic-mermaid.dev/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: text,
  })
}

const rpc = (method: string, params?: unknown, id: number | string = 1) => ({ jsonrpc: '2.0', id, method, params })
const call = (name: string, args: Record<string, unknown>, id: number | string = 1) => rpc('tools/call', { name, arguments: args }, id)
const modernCall = (name: string, args: Record<string, unknown>, id: number | string = 1) => ({
  jsonrpc: '2.0', id, method: 'tools/call',
  params: {
    name,
    arguments: args,
    _meta: { [META_PROTOCOL_VERSION]: MODERN, [META_CLIENT_CAPABILITIES]: {} },
  },
})
const modernHeaders = (name: string) => ({
  'mcp-protocol-version': MODERN,
  'mcp-method': 'tools/call',
  'mcp-name': name,
})

describe('method and header validation', () => {
  test('OPTIONS preflight answers CORS without touching the server', async () => {
    const { handler } = makeHandler()
    const res = await handler(new Request('https://agentic-mermaid.dev/mcp', { method: 'OPTIONS' }))
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-methods')).toContain('POST')
  })

  test('GET is 405: stateless server, no server-initiated stream', async () => {
    const { handler } = makeHandler()
    const res = await handler(new Request('https://agentic-mermaid.dev/mcp'))
    expect(res.status).toBe(405)
    // A pre-parse refusal answers no JSON-RPC request, so it carries no
    // JSON-RPC envelope and no error code — the status is the machine signal
    // and `error` is the readable reason.
    expect(((await res.json()) as any).error).toContain('stateless')
  })

  // Every one of these refuses BEFORE a JSON-RPC request is parsed — a GET has
  // no body, and the content-type and size checks refuse precisely because they
  // will not read one. Answering with {"jsonrpc":"2.0","id":null,error:{code}}
  // claimed to answer a request that does not exist, and the code we invented
  // for it came from the legacy sub-range whose meaning receivers "MUST NOT
  // assume" — so it carried no information at all. The envelope is kept only
  // where the spec defines a JSON-RPC error (-32020, -32022, -32601), which the
  // tests below this one cover.
  test('pre-parse transport refusals carry no JSON-RPC envelope', async () => {
    const { handler } = makeHandler()
    const oversized = JSON.stringify(call('describe', { source: 'x'.repeat(MAX_MCP_BODY_BYTES) }))
    const cases: Array<[string, number, Request]> = [
      ['GET', 405, new Request('https://agentic-mermaid.dev/mcp')],
      ['content-type', 415, post('x', { 'content-type': 'text/plain' })],
      ['body size', 413, post(oversized)],
      ['origin', 403, post(JSON.stringify(call('describe', { source: 'flowchart TD\n  A --> B' })), { origin: 'https://evil.example' })],
    ]
    for (const [label, status, request] of cases) {
      const response = await handler(request)
      const body = await response.json() as Record<string, unknown>
      expect({ label, status: response.status }).toEqual({ label, status })
      expect({ label, jsonrpc: body.jsonrpc }).toEqual({ label, jsonrpc: undefined })
      expect({ label, id: 'id' in body }).toEqual({ label, id: false })
      // `error` is the readable reason, not an object with a numeric code.
      expect({ label, kind: typeof body.error }).toEqual({ label, kind: 'string' })
      // CORS still decorates every refusal (§10 invariant 2).
      expect({ label, cors: response.headers.has('access-control-allow-methods') }).toEqual({ label, cors: true })
    }
  })

  test('bodies over the cap are 413 with the local-fallback hint, declared or not', async () => {
    const { handler } = makeHandler()
    const big = JSON.stringify(call('describe', { source: 'x'.repeat(MAX_MCP_BODY_BYTES) }))
    const declared = await handler(post(big))
    expect(declared.status).toBe(413)
    // Parity with the 64KB per-field cap: the refusal names the way out.
    expect(((await declared.json()) as any).error).toContain('agentic-mermaid.dev/docs/mcp')
    const undeclared = await handler(new Request('https://agentic-mermaid.dev/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // A stream hides the length until read.
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(big))
          controller.close()
        },
      }),
    }))
    expect(undeclared.status).toBe(413)
  })

  test('malformed JSON is a -32700 parse error', async () => {
    const { handler } = makeHandler()
    const res = await handler(post('{"jsonrpc": "2.0",'))
    expect(res.status).toBe(400)
    expect(((await res.json()) as any).error.code).toBe(-32700)
  })

  test('non-request shapes are -32600', async () => {
    const { handler } = makeHandler()
    const res = await handler(post({ id: 1, method: 'ping' })) // missing jsonrpc
    expect(await res.json()).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32600 } })
    const noId = await handler(post({ method: 'ping' }))
    expect(noId.status).toBe(200)
    const noIdBody = (await noId.json()) as any
    expect(noIdBody).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32600 } })
  })

  test.each([null, 1.5])('MCP rejects the non-integer request id %p', async id => {
    const { handler } = makeHandler()
    const res = await handler(post({ jsonrpc: '2.0', id, method: 'ping' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid JSON-RPC request' },
    })
  })

  test('HTTP-level error responses still carry CORS so a browser client can read them', async () => {
    // 405/415/413/400 all flow through the same json() helper; a browser fetch
    // needs the CORS header on the error too or it never sees the status.
    const { handler } = makeHandler()
    const errorResponses = [
      await handler(new Request('https://agentic-mermaid.dev/mcp')), // 405
      await handler(post('x', { 'content-type': 'text/plain' })), // 415
      await handler(post('{"jsonrpc": "2.0",')), // 400 parse error
    ]
    for (const res of errorResponses) {
      expect(res.status).toBeGreaterThanOrEqual(400)
      expect(res.headers.get('access-control-allow-origin')).toBe('*')
    }
  })
})

describe('JSON-RPC round trips', () => {
  test('initialize round trip carries protocol version and CORS', async () => {
    const { handler } = makeHandler()
    const res = await handler(post(rpc('initialize', {
      protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'http-test', version: '0' },
    })))
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json()) as any
    expect(body.result.protocolVersion).toBe('2025-03-26')
  })

  test('every notification gets an empty 202', async () => {
    const { handler } = makeHandler()
    for (const method of ['notifications/initialized', 'ping', 'made/up']) {
      const res = await handler(post({ jsonrpc: '2.0', method }))
      expect({ method, status: res.status, body: await res.text() }).toEqual({ method, status: 202, body: '' })
    }
  })

  // Streamable HTTP: a posted JSON-RPC response or notification is 202 with no
  // body; JSON-RPC 2.0: a message with an id is a request and is answered.
  test.each([
    { name: 'a client result response', body: { jsonrpc: '2.0', id: 1, result: {} }, status: 202, reply: undefined },
    { name: 'a client error response', body: { jsonrpc: '2.0', id: 'r', error: { code: 1, message: 'x' } }, status: 202, reply: undefined },
    { name: 'a batch of client responses', body: [{ jsonrpc: '2.0', id: 1, result: {} }], status: 202, reply: undefined },
    { name: 'notifications/initialized with an id', body: rpc('notifications/initialized', undefined, 7), status: 200, reply: { id: 7, code: -32601 } },
    { name: 'tools/list with a cursor this server never issued', body: rpc('tools/list', { cursor: 'garbage' }, 9), status: 200, reply: { id: 9, code: -32602 } },
  ])('$name', async ({ body, status, reply }) => {
    const { handler } = makeHandler()
    const res = await handler(post(body))
    const text = await res.text()
    expect({ status: res.status, reply: text ? (({ id, error }) => ({ id, code: error?.code }))(JSON.parse(text)) : undefined }).toEqual({ status, reply })
  })

  test('batches answer per-request and drop notification slots', async () => {
    const { handler } = makeHandler()
    const res = await handler(post([rpc('ping', undefined, 'a'), { jsonrpc: '2.0', method: 'notifications/initialized' }, rpc('tools/list', undefined, 'b')]))
    const body = (await res.json()) as any[]
    expect(body.map(r => r.id)).toEqual(['a', 'b'])
  })

  test('empty batches are -32600', async () => {
    const { handler } = makeHandler()
    expect((await handler(post([]))).status).toBe(400)
  })

  test('a batch over the fan-out cap is refused before any tool runs', async () => {
    const { handler, executeCalls } = makeHandler()
    const overCap = Array.from({ length: MAX_BATCH_ITEMS + 1 }, (_, i) => call('execute', { code: `${i}` }, i))
    const res = await handler(post(overCap))
    expect(res.status).toBe(400)
    expect(((await res.json()) as any).error.message).toContain(`${MAX_BATCH_ITEMS}`)
    expect(executeCalls).toHaveLength(0) // nothing executed — cap is enforced up front
  })

  test('a batch exactly at the cap still runs', async () => {
    const { handler } = makeHandler()
    const atCap = Array.from({ length: MAX_BATCH_ITEMS }, (_, i) => rpc('ping', undefined, i))
    const res = await handler(post(atCap))
    expect(res.status).toBe(200)
    expect((await res.json()) as any[]).toHaveLength(MAX_BATCH_ITEMS)
  })

  // execute is the only tool with a per-item isolate CPU budget, so it is the
  // one batch amplifier (20 × 30s cpuMs = 600 billable CPU-seconds per HTTP
  // request). Measured worst legitimate single item — a 64KB flowchart through
  // parse+verify+serialize — needs ~18s, so the per-item budget stays and the
  // per-request multiplicity goes.
  test('a batch may carry at most one execute item, refused before any isolate spins', async () => {
    const { handler, executeCalls } = makeHandler()
    const res = await handler(post([call('execute', { code: '1' }, 'a'), call('execute', { code: '2' }, 'b')]))
    expect(res.status).toBe(400)
    expect(((await res.json()) as any).error.message).toContain('at most 1 execute call')
    expect(executeCalls).toHaveLength(0)
  })

  test('one execute may ride with cheap tools up to the fan-out cap', async () => {
    const { handler } = makeHandler()
    const items = [call('execute', { code: '40 + 2' }, 'x'), ...Array.from({ length: MAX_BATCH_ITEMS - 1 }, (_, i) => rpc('ping', undefined, i))]
    const res = await handler(post(items))
    expect(res.status).toBe(200)
    expect((await res.json()) as any[]).toHaveLength(MAX_BATCH_ITEMS)
  })
})

describe('protocol-version header validation', () => {
  test('a supported version header is accepted', async () => {
    const { handler } = makeHandler()
    const res = await handler(post(rpc('ping'), { 'mcp-protocol-version': '2025-03-26' }))
    expect(res.status).toBe(200)
  })

  test('an unsupported version header is 400, preserves the request id, and does no work', async () => {
    const { handler, executeCalls } = makeHandler()
    const res = await handler(post(call('execute', { code: '1' }), { 'mcp-protocol-version': '1999-01-01' }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      jsonrpc: '2.0',
      id: 1,
      error: {
        code: -32022,
        message: 'Unsupported protocol version: 1999-01-01',
        data: { supported: [...SUPPORTED_PROTOCOL_VERSIONS], requested: '1999-01-01' },
      },
    })
    expect(executeCalls).toHaveLength(0)
  })

  test('a 2025-06-18 client cannot batch (batching was removed in that revision)', async () => {
    const { handler } = makeHandler()
    const res = await handler(post([rpc('ping', undefined, 'a'), rpc('ping', undefined, 'b')], { 'mcp-protocol-version': '2025-06-18' }))
    expect(res.status).toBe(400)
    expect(((await res.json()) as any).error.message).toContain('2025-06-18')
  })

  test('a batch with no version header still works (pre-2025-06-18 semantics)', async () => {
    const { handler } = makeHandler()
    const res = await handler(post([rpc('ping', undefined, 'a'), rpc('ping', undefined, 'b')]))
    expect(res.status).toBe(200)
    expect(((await res.json()) as any[]).map(r => r.id)).toEqual(['a', 'b'])
  })
})

describe('CORS Origin validation', () => {
  test('a request with no Origin (agent/server) keeps wildcard CORS', async () => {
    const { handler } = makeHandler()
    const res = await handler(post(rpc('ping')))
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
  })

  test('an allowlisted browser Origin is echoed back, not wildcarded', async () => {
    const { handler } = makeHandler()
    const res = await handler(post(rpc('ping'), { origin: 'https://agentic-mermaid.dev' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe('https://agentic-mermaid.dev')
    expect(res.headers.get('vary')).toContain('Origin')
  })

  test('a disallowed cross-origin browser request is 403 with no ACAO, before any tool runs', async () => {
    const { handler, executeCalls } = makeHandler()
    const res = await handler(post(call('execute', { code: '1' }), { origin: 'https://evil.example' }))
    expect(res.status).toBe(403)
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    expect(executeCalls).toHaveLength(0)
  })

  test('same host with a different or non-HTTP scheme is not same-origin', async () => {
    const { handler } = makeHandler()
    for (const origin of ['http://agentic-mermaid.dev', 'ftp://agentic-mermaid.dev']) {
      const res = await handler(post(rpc('ping'), { origin, host: 'agentic-mermaid.dev' }))
      expect({ origin, status: res.status, reflected: res.headers.get('access-control-allow-origin') })
        .toEqual({ origin, status: 403, reflected: null })
    }
  })

  test('invalid JSON media-type lookalikes are rejected', async () => {
    const { handler } = makeHandler()
    for (const contentType of ['application/jsonp', 'application/json-patch+json', 'application/json garbage']) {
      const res = await handler(post(rpc('ping'), { 'content-type': contentType }))
      expect({ contentType, status: res.status }).toEqual({ contentType, status: 415 })
    }
  })

  test('a disallowed Origin is refused on the OPTIONS preflight too (no ACAO granted)', async () => {
    const { handler } = makeHandler()
    const res = await handler(new Request('https://agentic-mermaid.dev/mcp', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }))
    expect(res.status).toBe(403)
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('tool errors still travel as 200-with-isError, not HTTP failures', async () => {
    const { handler } = makeHandler()
    const res = await handler(post(call('render_svg', { source: 'flowchart XX\n  A --> B' })))
    expect(res.status).toBe(200)
    const body = (await res.json()) as any
    expect(body.result.isError).toBe(true)
  })
})

describe('deterministic-response caching', () => {
  test('identical deterministic tools/call requests hit the cache; ids are re-stamped', async () => {
    const cache = makeCache()
    const { handler, executeCalls } = makeHandler({ cache })
    const first = (await (await handler(post(call('describe', { source: FLOW }, 'first')))).json()) as any
    const second = (await (await handler(post(call('describe', { source: FLOW }, 'second')))).json()) as any
    expect(executeCalls).toHaveLength(0)
    expect(cache.store.size).toBe(1)
    expect(first.id).toBe('first')
    expect(second.id).toBe('second')
    expect(second.result).toEqual(first.result)
  })

  test('cache hits cannot answer notifications or echo malformed ids', async () => {
    const cache = makeCache()
    const { handler } = makeHandler({ cache })
    const request = call('describe', { source: FLOW }, 'warm')
    expect((await handler(post(request))).status).toBe(200)
    expect(cache.store.size).toBe(1)

    const notification = structuredClone(request) as any
    delete notification.id
    const notificationResponse = await handler(post(notification))
    expect({ status: notificationResponse.status, body: await notificationResponse.text() })
      .toEqual({ status: 202, body: '' })

    const malformed = { ...request, id: { invalid: true } }
    const malformedResponse = await handler(post(malformed))
    expect(malformedResponse.status).toBe(200)
    expect(await malformedResponse.json()).toEqual({
      jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid JSON-RPC request' },
    })
  })

  test('argument key order does not split the cache', async () => {
    const cache = makeCache()
    const { handler } = makeHandler({ cache })
    await handler(post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'describe', arguments: { source: FLOW } } }))
    await handler(post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { arguments: { source: FLOW }, name: 'describe' } }))
    expect(cache.store.size).toBe(1)
  })

  test('legacy and modern cache fills are redecorated for the requesting era in either order', async () => {
    for (const firstEra of ['legacy', 'modern'] as const) {
      const cache = makeCache()
      const { handler } = makeHandler({ cache })
      const legacyRequest = call('describe', { source: FLOW }, 'legacy')
      const modernRequest = modernCall('describe', { source: FLOW }, 'modern')
      const sendLegacy = async () => (await (await handler(post(legacyRequest))).json()) as any
      const sendModern = async () => (await (await handler(post(modernRequest, modernHeaders('describe')))).json()) as any
      const first = firstEra === 'legacy' ? await sendLegacy() : await sendModern()
      const second = firstEra === 'legacy' ? await sendModern() : await sendLegacy()
      const legacy = firstEra === 'legacy' ? first : second
      const modern = firstEra === 'modern' ? first : second
      expect(legacy.result.resultType).toBeUndefined()
      expect(modern.result.resultType).toBe('complete')
      // Partitioning prevents version-dependent payload reuse; cache entries
      // themselves are still protocol-neutral and decorated on every hit.
      expect(cache.store.size).toBe(2)
      for (const stored of cache.store.values()) {
        expect(JSON.parse(stored).resultType).toBeUndefined()
      }
    }
  })

  test('a warm valid modern call cannot bypass required per-request metadata', async () => {
    const cache = makeCache()
    const { handler } = makeHandler({ cache })
    const valid = modernCall('describe', { source: FLOW }, 'valid')
    expect((await handler(post(valid, modernHeaders('describe')))).status).toBe(200)

    const malformed = modernCall('describe', { source: FLOW }, 'malformed') as any
    delete malformed.params._meta[META_CLIENT_CAPABILITIES]
    const response = await handler(post(malformed, modernHeaders('describe')))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ id: 'malformed', error: { code: -32602 } })
  })

  // Both tools are cacheable (a success would be stored), so an empty store
  // after two identical error calls proves the isError gate, not eligibility.
  test('error results from a cacheable tool are never cached', async () => {
    const cache = makeCache()
    const { handler } = makeHandler({ cache })
    const invalid = call('render_svg', { source: 'flowchart XX\n  A --> B' })
    const results = []
    for (let i = 0; i < 2; i++) results.push(((await (await handler(post(invalid))).json()) as any).result.isError)
    expect({ isError: results, stored: cache.store.size }).toEqual({ isError: [true, true], stored: 0 })
  })

  test('a transient tool failure is re-executed, not replayed from the cache', async () => {
    const cache = makeCache()
    let pngCalls = 0
    const { handler } = makeHandler({
      cache,
      context: {
        renderPng: async () => {
          if (++pngCalls === 1) throw new Error('transient rasterizer failure')
          return { png: new Uint8Array([1]), warnings: [], receipt: TEST_PNG_RECEIPT, runtime: PNG_WASM_RUNTIME }
        },
      },
    })
    const request = call('render_png', { source: FLOW, output: 'base64' })
    const first = ((await (await handler(post(request))).json()) as any).result.isError
    const storedAfterError = cache.store.size
    const second = ((await (await handler(post(request))).json()) as any).result.isError
    expect({ first, storedAfterError, second, pngCalls, storedAfterSuccess: cache.store.size })
      .toEqual({ first: true, storedAfterError: 0, second: false, pngCalls: 2, storedAfterSuccess: 1 })
  })

  test('cache writes ride waitUntil when provided', async () => {
    const cache = makeCache()
    const deferred: Promise<unknown>[] = []
    const { handler } = makeHandler({ cache, waitUntil: p => { deferred.push(p) } })
    await handler(post(call('describe', { source: FLOW })))
    expect(deferred).toHaveLength(1)
    await Promise.all(deferred)
    expect(cache.store.size).toBe(1)
  })

  test('a broken cache degrades to uncached, not to failure', async () => {
    const cache: McpCache = {
      match: async () => { throw new Error('cache backend down') },
      put: async () => { throw new Error('cache backend down') },
    }
    const { handler } = makeHandler({ cache })
    const res = await handler(post(call('describe', { source: FLOW })))
    expect(res.status).toBe(200)
    expect(((await res.json()) as any).result.isError).toBe(false)
  })

  test('non-tool methods bypass the cache entirely', async () => {
    const cache = makeCache()
    const { handler } = makeHandler({ cache })
    await handler(post(rpc('tools/list')))
    await handler(post(rpc('initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'cache-test', version: '0' },
    })))
    expect(cache.store.size).toBe(0)
  })
})

describe('cache eligibility and validation isolation', () => {
  test('invalid execute arguments are rejected and valid execute calls bypass the cache', async () => {
    const cache = makeCache()
    const { handler, executeCalls } = makeHandler({ cache })
    const first = await handler(post(call('execute', { code: '1 + 1', nonce: 'a' })))
    const second = await handler(post(call('execute', { code: '1 + 1', nonce: 'b' })))
    expect(((await first.json()) as any).error.code).toBe(-32602)
    expect(((await second.json()) as any).error.code).toBe(-32602)
    await handler(post(call('execute', { code: '1 + 1' })))
    await handler(post(call('execute', { code: '1 + 1' })))
    expect(executeCalls).toHaveLength(2)
    expect(cache.store.size).toBe(0)
  })

  test('execute timeouts cannot be hidden by a warm response cache entry', async () => {
    const cache = makeCache()
    const { handler, executeCalls } = makeHandler({ cache })
    await handler(post(call('execute', { code: '1 + 1', timeoutMs: 1000 })))
    const invalid = await handler(post(call('execute', { code: '1 + 1', timeoutMs: 0 })))
    expect(executeCalls).toHaveLength(1)
    expect(cache.store.size).toBe(0)
    expect(((await invalid.json()) as any).error).toEqual(expect.objectContaining({ code: -32602 }))
  })

  test('distinct positive scales remain distinct cache entries', async () => {
    const cache = makeCache()
    const pngCalls: number[] = []
    const { handler } = makeHandler({
      cache,
      context: { renderPng: async (_s, opts) => { pngCalls.push(opts.scale ?? -1); return { png: new Uint8Array([1]), warnings: [], receipt: TEST_PNG_RECEIPT, runtime: PNG_WASM_RUNTIME } } },
    })
    await handler(post(call('render_png', { source: FLOW, scale: 100, output: 'base64' })))
    await handler(post(call('render_png', { source: FLOW, scale: 999, output: 'base64' })))
    expect(pngCalls).toEqual([100, 999])
    expect(cache.store.size).toBe(2)
  })

  test('semantically distinct calls still get distinct entries', async () => {
    const cache = makeCache()
    const { handler } = makeHandler({ cache })
    await handler(post(call('describe', { source: FLOW })))
    await handler(post(call('describe', { source: 'flowchart TD\n  X --> Y' })))
    expect(cache.store.size).toBe(2)
  })

  test('unknown tool names bypass the cache without a lookup or store', async () => {
    const cache = makeCache()
    let matches = 0
    const spied: McpCache = {
      match: async k => { matches++; return cache.match(k) },
      put: (k, r) => cache.put(k, r),
    }
    const { handler } = makeHandler({ cache: spied })
    const res = await handler(post(call('render_gif', { source: FLOW })))
    expect(((await res.json()) as any).error.code).toBe(-32602)
    expect(matches).toBe(0)
    expect(cache.store.size).toBe(0)
  })
})

describe('wide-event canonical log lines', () => {
  // One structured event per HTTP request (Stripe canonical-log-lines shape),
  // collected through the injectable onEvent seam instead of stdout capture.
  function capture() {
    const events: McpRequestEvent[] = []
    return { events, onEvent: (e: McpRequestEvent) => events.push(e) }
  }

  test('a verify call emits exactly one success event; the repeat is a cache hit', async () => {
    const { events, onEvent } = capture()
    const { handler } = makeHandler({ cache: makeCache(), onEvent })
    await handler(post(call('verify', { source: FLOW })))
    await handler(post(call('verify', { source: FLOW })))
    expect(events).toHaveLength(2)
    const [first, second] = events as [McpRequestEvent, McpRequestEvent]
    expect(first).toEqual(expect.objectContaining({
      event: 'mcp_request', method: 'tools/call', http_status: 200, outcome: 'success',
      deploy_version: 'test-1', batch_size: 1, protocol_version: null, has_origin: false,
    }))
    expect(first.request_id).not.toBe(second.request_id) // high-cardinality by design
    expect(Number.isNaN(Date.parse(first.timestamp))).toBe(false)
    expect(first.body_bytes).toBeGreaterThan(0)
    expect(first.duration_ms).toBeGreaterThanOrEqual(0)
    expect(first.items).toEqual([expect.objectContaining({ tool: 'verify', is_error: false, error_code: null, cache_eligible: true, cache_hit: false })])
    expect(second.items).toEqual([expect.objectContaining({ tool: 'verify', is_error: false, cache_eligible: true, cache_hit: true })])
  })

  test('events carry sizes and codes, never the diagram payload', async () => {
    const { events, onEvent } = capture()
    const { handler } = makeHandler({ onEvent })
    await handler(post(call('verify', { source: FLOW })))
    expect(JSON.stringify(events)).not.toContain('flowchart')
  })

  test('execute events carry only the configured CPU limit and loader-attempt proxy', async () => {
    const { events, onEvent } = capture()
    const { handler } = makeHandler({ onEvent })
    const code = '/* private agent code */ 20 + 22'
    await handler(post(call('execute', { code, timeoutMs: 1234 })))
    expect(events).toHaveLength(1)
    expect(events[0]!.items).toEqual([expect.objectContaining({
      tool: 'execute', cache_eligible: false, cache_hit: false, loader_attempts: 1, configured_cpu_limit_ms: 1234,
    })])
    expect(JSON.stringify(events)).not.toContain(code)
  })

  test('a batch\'s layout calls share one request CPU allowance, one call at a time, and each event records its budget', async () => {
    const { events, onEvent } = capture()
    const budgets: number[] = []
    let active = 0
    let overlapped = false
    const { handler } = makeHandler({
      onEvent,
      context: {
        async runTool(request, cpuMs, onStart) {
          onStart?.(cpuMs)
          budgets.push(cpuMs)
          if (++active > 1) overlapped = true
          // Each call spends its whole budget, as a pathological layout would.
          await new Promise(resolve => setTimeout(resolve, 0))
          active--
          return { ok: false, error: { code: 'RENDER_TIMEOUT', message: `${request.name} exceeded its ${cpuMs}ms CPU budget` } }
        },
      },
    })
    const sources = Array.from({ length: 5 }, (_, index) => call('verify', { source: `flowchart LR\n  A${index} --> B` }, index + 1))
    const response = await handler(post(sources))
    const bodies = await response.json() as Array<{ result: { content: Array<{ text: string }> } }>
    expect(bodies.map(body => JSON.parse(body.result.content[0]!.text).error.code)).toEqual(Array(5).fill('RENDER_TIMEOUT'))
    expect(overlapped).toBe(false)
    expect(budgets.every(budget => budget > 0 && budget <= HOSTED_TOOL_CPU_MS)).toBe(true)
    expect(events[0]!.items.map(item => item.configured_cpu_limit_ms)).toEqual(budgets)
  })

  test('the handler preserves a statement-fallback loader-attempt count', async () => {
    const { events, onEvent } = capture()
    const { handler } = makeHandler({
      onEvent,
      context: {
        async execute(_code, _timeoutMs, onTelemetry) {
          onTelemetry?.({ loaderAttempts: 2 })
          return { ok: true, value: 'ran', logs: [] }
        },
      },
    })
    await handler(post(call('execute', { code: 'const x = 42; return x', timeoutMs: 1234 })))
    expect(events[0]!.items).toEqual([expect.objectContaining({
      tool: 'execute', loader_attempts: 2, configured_cpu_limit_ms: 1234,
    })])
  })

  test('pre-screened execute errors do not claim a loader attempt or CPU allocation', async () => {
    const { events, onEvent } = capture()
    const { handler } = makeHandler({ onEvent })
    await handler(post(call('execute', { code: 'await fetch("https://example.test")', timeoutMs: 1234 })))
    expect(events[0]!.items).toEqual([expect.objectContaining({
      tool: 'execute', is_error: true, loader_attempts: 0, configured_cpu_limit_ms: null,
    })])
  })

  test('an unknown tool is a tool_error carrying the JSON-RPC error code', async () => {
    const { events, onEvent } = capture()
    const { handler } = makeHandler({ onEvent })
    await handler(post(call('render_gif', { source: FLOW })))
    expect(events).toHaveLength(1)
    expect(events[0]!.outcome).toBe('tool_error')
    expect(events[0]!.items).toEqual([expect.objectContaining({ tool: 'render_gif', is_error: true, error_code: -32602 })])
  })

  test('a structured tool error surfaces its code, not its message', async () => {
    const { events, onEvent } = capture()
    const { handler } = makeHandler({ onEvent })
    await handler(post(call('verify', { source: 'flowchart TD\n' + 'x'.repeat(64 * 1024) })))
    expect(events[0]!.outcome).toBe('tool_error')
    expect(events[0]!.http_status).toBe(200) // tool errors are in-band, not HTTP failures
    expect(events[0]!.items[0]).toEqual(expect.objectContaining({ tool: 'verify', is_error: true, error_code: 'SOURCE_TOO_LARGE' }))
  })

  test('an oversized body is a transport_error with http_status 413 and no items', async () => {
    const { events, onEvent } = capture()
    const { handler } = makeHandler({ onEvent })
    await handler(post(JSON.stringify(call('describe', { source: 'x'.repeat(MAX_MCP_BODY_BYTES) }))))
    expect(events).toHaveLength(1)
    expect(events[0]).toEqual(expect.objectContaining({ outcome: 'transport_error', http_status: 413, items: [] }))
    expect(events[0]!.body_bytes).toBeGreaterThanOrEqual(MAX_MCP_BODY_BYTES)
  })

  test('a batch emits ONE event with an item entry per JSON-RPC item', async () => {
    const { events, onEvent } = capture()
    const { handler } = makeHandler({ onEvent })
    await handler(post([rpc('ping', undefined, 'a'), call('render_gif', {}, 'b'), call('describe', { source: FLOW }, 'c')]))
    expect(events).toHaveLength(1)
    expect(events[0]).toEqual(expect.objectContaining({ method: 'batch', batch_size: 3, outcome: 'tool_error' }))
    expect(events[0]!.items.map(i => ({ tool: i.tool, is_error: i.is_error }))).toEqual([
      { tool: null, is_error: false },
      { tool: 'render_gif', is_error: true },
      { tool: 'describe', is_error: false },
    ])
  })

  test('an escaping exception still emits the event, then answers a clean 500', async () => {
    const { events, onEvent } = capture()
    const { handler } = makeHandler({
      cache: makeCache(),
      onEvent,
      waitUntil: () => { throw new Error('waitUntil rejected') },
    })
    const res = await handler(post(call('describe', { source: FLOW })))
    expect(res.status).toBe(500)
    expect(((await res.json()) as any).error.code).toBe(-32603)
    expect(events).toHaveLength(1)
    expect(events[0]!.outcome).toBe('exception')
    expect(events[0]!.http_status).toBe(500)
    expect(events[0]!.error).toEqual({ type: 'Error', code: 'INTERNAL_ERROR' })
    expect(JSON.stringify(events[0])).not.toContain('waitUntil rejected')
  })

  test('OPTIONS and other pre-dispatch requests emit transport-level events', async () => {
    const { events, onEvent } = capture()
    const { handler } = makeHandler({ onEvent })
    await handler(new Request('https://agentic-mermaid.dev/mcp', { method: 'OPTIONS' }))
    await handler(new Request('https://agentic-mermaid.dev/mcp')) // GET → 405
    expect(events.map(e => ({ status: e.http_status, outcome: e.outcome, items: e.items.length }))).toEqual([
      { status: 204, outcome: 'success', items: 0 },
      { status: 405, outcome: 'transport_error', items: 0 },
    ])
  })
})
