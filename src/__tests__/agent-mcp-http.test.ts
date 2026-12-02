import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { createArtifactStore } from '../mcp/artifacts.ts'
import { handleRequest, readRequestBody, startHttpServer, type HttpMcpServer, HTTP_SSE_PROTOCOL_VERSIONS, STDIO_PROTOCOL_VERSIONS } from '../mcp/server.ts'
import type { JsonRpcRequest } from '../mcp/protocol.ts'
import { useTempDirs } from './helpers/temp-dir.ts'

const temp = useTempDirs()

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const textDecoder = new TextDecoder()

let servers: HttpMcpServer[] = []

afterEach(async () => {
  for (const s of servers.splice(0)) await s.close().catch(() => {})
})

function tempDir(): string {
  return temp.dir('agentic-mermaid-mcp-test-')
}

// Session teardown after an aborted SSE stream completes asynchronously on the
// server. Retry the observation until it reaches the expected state (bounded
// attempts) instead of sleeping a fixed interval and hoping teardown finished.
async function eventually<T>(observe: () => Promise<T>, settled: (value: T) => boolean, attempts = 200): Promise<T> {
  let value = await observe()
  for (let i = 1; i < attempts && !settled(value); i++) {
    await new Promise(resolve => setTimeout(resolve, 5))
    value = await observe()
  }
  return value
}

// Some hosts (including sandboxed CI containers) have no IPv6 loopback; probe
// once so the IPv6 test skips there with a reason instead of failing on
// EAFNOSUPPORT.
const HAS_IPV6_LOOPBACK = await new Promise<boolean>(resolve => {
  const probe = createServer()
  probe.once('error', () => resolve(false))
  probe.listen(0, '::1', () => probe.close(() => resolve(true)))
})

function parseToolPayload(r: Awaited<ReturnType<typeof handleRequest>>): any {
  const result = r!.result as { content: Array<{ text: string }> }
  return JSON.parse(result.content[0]!.text)
}

describe('MCP HTTP/SSE transport and managed artifacts', () => {
  test('request body decoding preserves UTF-8 split across transport chunks', async () => {
    const raw = Buffer.from('{"source":"東🚀"}', 'utf8')
    const splitAt = raw.indexOf(Buffer.from('東')[0]!) + 1
    const request = {
      headers: {},
      async *[Symbol.asyncIterator]() {
        yield raw.subarray(0, splitAt)
        yield raw.subarray(splitAt, splitAt + 2)
        yield raw.subarray(splitAt + 2)
      },
    }
    expect(await readRequestBody(request as any)).toBe('{"source":"東🚀"}')
  })

  test.skipIf(!HAS_IPV6_LOOPBACK)(`IPv6 loopback spellings advertise bracketed URLs and serve requests${HAS_IPV6_LOOPBACK ? '' : ' (skipped: this host has no ::1 loopback)'}`, async () => {
    for (const host of ['::1', '0:0:0:0:0:0:0:1']) {
      const started = await startHttpServer({ host, port: 0, artifactDir: tempDir() })
      servers.push(started)
      expect(started.url).toMatch(/^http:\/\/\[::1\]:\d+$/)

      const health = await fetch(`${started.url}/health`)
      expect(health.status).toBe(200)
      expect(await health.json()).toEqual({ ok: true })

      const rpc = await fetch(`${started.url}/rpc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      })
      expect(rpc.status).toBe(200)
      expect(await rpc.json()).toMatchObject({ jsonrpc: '2.0', id: 1, result: {} })
    }
  })

  test('render_png can write a managed file artifact', async () => {
    const store = createArtifactStore({ dir: tempDir() })
    const r = await handleRequest({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'render_png', arguments: { source: 'flowchart TD\n  A[東京] --> B', output: 'file', loadSystemFonts: false } },
    }, { artifactStore: store })
    const payload = parseToolPayload(r)
    expect(payload.ok).toBe(true)
    expect(payload.artifact.mimeType).toBe('image/png')
    expect(payload.artifact.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(payload.artifact.bytes).toBeGreaterThan(100)
    expect(payload.warnings).toContainEqual(expect.objectContaining({ code: 'PNG_FONT_COVERAGE' }))
    expect(statSync(payload.artifact.path).size).toBe(payload.artifact.bytes)
    store.close()
  })

  test('url artifacts are served back with PNG bytes', async () => {
    const started = await startHttpServer({ port: 0, artifactDir: tempDir() })
    servers.push(started)
    const rpc = await fetch(`${started.url}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: { name: 'render_png', arguments: { source: 'flowchart TD\n  A[東京] --> B', output: 'url', loadSystemFonts: false } },
      }),
    })
    expect(rpc.status).toBe(200)
    const response = await rpc.json() as any
    const payload = JSON.parse(response.result.content[0].text)
    expect(payload.ok).toBe(true)
    expect(payload.artifact.url.startsWith(`${started.url}/artifacts/`)).toBe(true)
    expect(payload.artifact.path).toBeUndefined()
    expect(payload.warnings).toContainEqual(expect.objectContaining({ code: 'PNG_FONT_COVERAGE' }))

    const artifact = await fetch(payload.artifact.url)
    expect(artifact.status).toBe(200)
    expect(artifact.headers.get('content-type')).toBe('image/png')
    expect(artifact.headers.get('cache-control')).toMatch(/^private, max-age=(?:3599|3600), immutable$/)
    const bytes = new Uint8Array(await artifact.arrayBuffer())
    expect(bytes.length).toBe(payload.artifact.bytes)
    for (let i = 0; i < PNG_MAGIC.length; i++) expect(bytes[i]).toBe(PNG_MAGIC[i]!)
  })

  test('artifact store only serves tracked, unexpired artifacts', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'preexisting.png'), Buffer.from(PNG_MAGIC))
    let now = 1000
    const store = createArtifactStore({ dir, ttlMs: 5, now: () => now })
    expect(store.read('preexisting.png')).toBeNull()
    const record = store.write(Buffer.from(PNG_MAGIC), { extension: '.png', mimeType: 'image/png' })
    expect(store.read(record.name)?.bytes.length).toBe(PNG_MAGIC.length)
    now += 10
    expect(store.read(record.name)).toBeNull()
    store.close()
  })

  test('artifact TTL and aggregate quotas survive store recreation', () => {
    const dir = tempDir()
    let now = 10_000
    writeFileSync(join(dir, 'preexisting.png'), Buffer.from(PNG_MAGIC))
    const first = createArtifactStore({
      dir, ttlMs: 2_500, maxBytes: 16, maxTotalBytes: 16, maxArtifacts: 2, now: () => now,
    })
    const a = first.write(Buffer.from([1, 2, 3, 4]), { extension: '.png', mimeType: 'image/png' })
    const b = first.write(Buffer.from([5, 6, 7, 8]), { extension: '.png', mimeType: 'image/png' })
    expect(() => first.write(Buffer.from([9]), { extension: '.png', mimeType: 'image/png' })).toThrow(/maxArtifacts/)
    first.close()

    now = 11_000
    const restarted = createArtifactStore({
      dir, ttlMs: 2_500, maxBytes: 16, maxTotalBytes: 16, maxArtifacts: 2, now: () => now,
    })
    expect(restarted.read(a.name)).toMatchObject({ cacheMaxAgeSeconds: 1, expiresAt: 12_500 })
    expect(restarted.read(b.name)?.bytes).toEqual(Buffer.from([5, 6, 7, 8]))
    restarted.close()

    now = 12_500
    const expired = createArtifactStore({
      dir, ttlMs: 2_500, maxBytes: 16, maxTotalBytes: 16, maxArtifacts: 2, now: () => now,
    })
    expect(expired.read(a.name)).toBeNull()
    expect(expired.read(b.name)).toBeNull()
    expect(existsSync(join(dir, 'preexisting.png'))).toBe(true)
    expired.close()

    const total = createArtifactStore({
      dir: tempDir(), maxBytes: 8, maxTotalBytes: 8, maxArtifacts: 3, now: () => now,
    })
    total.write(Buffer.from([1, 2, 3, 4]), { extension: '.png', mimeType: 'image/png' })
    total.write(Buffer.from([5, 6, 7, 8]), { extension: '.png', mimeType: 'image/png' })
    expect(() => total.write(Buffer.from([9]), { extension: '.png', mimeType: 'image/png' })).toThrow(/maxTotalBytes/)
    total.close()
  })

  test('artifact directories have one owner so concurrent stores cannot bypass aggregate quotas', () => {
    const dir = tempDir()
    const first = createArtifactStore({ dir, maxBytes: 8, maxTotalBytes: 10, maxArtifacts: 2 })
    const record = first.write(Buffer.alloc(6, 1), { extension: '.png', mimeType: 'image/png' })
    expect(() => createArtifactStore({ dir, maxBytes: 8, maxTotalBytes: 10, maxArtifacts: 2 })).toThrow(/already owned/)
    first.close()

    const successor = createArtifactStore({ dir, maxBytes: 8, maxTotalBytes: 10, maxArtifacts: 2 })
    expect(successor.read(record.name)?.bytes).toEqual(Buffer.alloc(6, 1))
    expect(() => successor.write(Buffer.alloc(5, 2), { extension: '.png', mimeType: 'image/png' })).toThrow(/maxTotalBytes/)
    successor.close()
  })

  test('implicit namespaces retain live artifacts and reap expired closed stores', () => {
    const namespaceRoot = tempDir()
    let now = 100_000
    const first = createArtifactStore({ namespaceRoot, ttlMs: 100, now: () => now })
    const record = first.write(Buffer.from(PNG_MAGIC), { extension: '.png', mimeType: 'image/png' })
    first.close()
    // Make the closed namespace older than the construction-race grace period.
    utimesSync(first.dir, new Date(0), new Date(0))

    now = 100_050
    const second = createArtifactStore({ namespaceRoot, ttlMs: 100, now: () => now })
    expect(existsSync(record.path)).toBe(true)
    expect(existsSync(first.dir)).toBe(true)
    second.close()
    utimesSync(second.dir, new Date(0), new Date(0))

    now = 100_101
    const third = createArtifactStore({ namespaceRoot, ttlMs: 100, now: () => now })
    expect(existsSync(record.path)).toBe(false)
    expect(existsSync(first.dir)).toBe(false)
    expect(existsSync(second.dir)).toBe(false)
    third.close()
  })

  test('HTTP RPC requires JSON content-type and bounds request bodies', async () => {
    const startedForType = await startHttpServer({ port: 0, artifactDir: tempDir() })
    servers.push(startedForType)
    const plain = await fetch(`${startedForType.url}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    })
    expect(plain.status).toBe(415)
    for (const contentType of ['application/jsonp', 'application/json-patch+json', 'application/json garbage']) {
      const invalid = await fetch(`${startedForType.url}/rpc`, {
        method: 'POST', headers: { 'content-type': contentType },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      })
      expect({ contentType, status: invalid.status }).toEqual({ contentType, status: 415 })
    }

    const notification = await fetch(`${startedForType.url}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'ping' }),
    })
    expect(notification.status).toBe(202)
    expect(await notification.text()).toBe('')

    await startedForType.close()
    servers = servers.filter(s => s !== startedForType)

    const started = await startHttpServer({ port: 0, artifactDir: tempDir(), maxRpcBodyBytes: 32 })
    servers.push(started)
    const huge = 'x'.repeat(33)
    const res = await fetch(`${started.url}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: huge,
    })
    expect(res.status).toBe(413)
  })

  test('local HTTP preserves exact numeric JSON-RPC ids in every JSON number form', async () => {
    const started = await startHttpServer({ port: 0, artifactDir: tempDir() })
    servers.push(started)
    for (const id of ['-0', '9007199254740993', '9007199254740993.0', '9007199254740993e0', '9.007199254740993e15']) {
      const response = await fetch(`${started.url}/rpc`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: `{"jsonrpc":"2.0","id":${id},"method":"ping"}`,
      })
      expect(await response.text()).toContain(`"id":${id}`)
    }
  })

  test('remote HTTP bind requires a bearer auth token', async () => {
    await expect(startHttpServer({ host: '0.0.0.0', port: 0, artifactDir: tempDir() })).rejects.toThrow(/auth-token/)
    const started = await startHttpServer({ host: '0.0.0.0', port: 0, artifactDir: tempDir(), authToken: 'secret' })
    servers.push(started)
    expect(new URL(started.url).hostname).toBe('127.0.0.1')
    expect(started.server.address()).toMatchObject({ address: '0.0.0.0' })
    const unauthorized = await fetch(`${started.url}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    })
    expect(unauthorized.status).toBe(401)

    const unauthorizedSse = await fetch(`${started.url}/sse`)
    expect(unauthorizedSse.status).toBe(401)
    const unauthorizedArtifact = await fetch(`${started.url}/artifacts/missing.png`)
    expect(unauthorizedArtifact.status).toBe(401)
    const unauthorizedMessage = await fetch(`${started.url}/message?sessionId=missing`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    })
    expect(unauthorizedMessage.status).toBe(401)
    const crossOriginSse = await fetch(`${started.url}/sse`, {
      headers: { authorization: 'Bearer secret', origin: 'https://evil.example' },
    })
    expect(crossOriginSse.status).toBe(403)
    const crossOriginArtifact = await fetch(`${started.url}/artifacts/missing.png`, {
      headers: { authorization: 'Bearer secret', origin: 'https://evil.example' },
    })
    expect(crossOriginArtifact.status).toBe(403)
    const authorizedMissingArtifact = await fetch(`${started.url}/artifacts/missing.png`, {
      headers: { authorization: 'Bearer secret' },
    })
    expect(authorizedMissingArtifact.status).toBe(404)

    const controller = new AbortController()
    const authorizedSse = await fetch(`${started.url}/sse`, {
      headers: { authorization: 'Bearer secret' },
      signal: controller.signal,
    })
    expect(authorizedSse.status).toBe(200)
    await authorizedSse.body?.cancel()
    controller.abort()
  })

  test('configured public origin can fetch artifacts and open SSE', async () => {
    const publicUrl = 'https://proxy.example/artifacts'
    const started = await startHttpServer({
      port: 0,
      artifactDir: tempDir(),
      publicUrl,
    })
    servers.push(started)

    const record = started.artifactStore.write(Buffer.from(PNG_MAGIC), {
      extension: '.png',
      mimeType: 'image/png',
    })
    expect(record.url).toBe(`${publicUrl}/${record.name}`)

    const artifact = await fetch(`${started.url}/artifacts/${record.name}`, {
      headers: { origin: 'https://proxy.example' },
    })
    expect(artifact.status).toBe(200)
    expect(new Uint8Array(await artifact.arrayBuffer())).toEqual(new Uint8Array(PNG_MAGIC))

    const controller = new AbortController()
    const sse = await fetch(`${started.url}/sse`, {
      headers: { origin: 'https://proxy.example' },
      signal: controller.signal,
    })
    expect(sse.status).toBe(200)
    const reader = sse.body!.getReader()
    const first = textDecoder.decode((await reader.read()).value)
    expect(first).toContain('data: https://proxy.example/message?sessionId=')
    await reader.cancel()
    controller.abort()
  })

  test('SSE sessions are bounded', async () => {
    const started = await startHttpServer({ port: 0, artifactDir: tempDir(), maxSseSessions: 1 })
    servers.push(started)
    const firstController = new AbortController()
    const first = await fetch(`${started.url}/sse`, { signal: firstController.signal })
    expect(first.status).toBe(200)
    const refused = await fetch(`${started.url}/sse`)
    expect(refused.status).toBe(503)
    await first.body?.cancel()
    firstController.abort()
    const replacementController = new AbortController()
    const replacement = await eventually(() => fetch(`${started.url}/sse`, { signal: replacementController.signal }), response => response.status !== 503)
    expect(replacement.status).toBe(200)
    await replacement.body?.cancel()
    replacementController.abort()
  })

  test('SSE endpoint dispatches JSON-RPC responses and closes sessions', async () => {
    const started = await startHttpServer({ port: 0, artifactDir: tempDir() })
    servers.push(started)
    const controller = new AbortController()
    const sse = await fetch(`${started.url}/sse`, { signal: controller.signal })
    expect(sse.status).toBe(200)
    const reader = sse.body!.getReader()
    const first = await reader.read()
    const endpointEvent = textDecoder.decode(first.value)
    expect(endpointEvent).toContain('event: endpoint')
    const endpoint = endpointEvent.match(/data: (.+)\n/)![1]!
    expect(endpoint.startsWith(`${started.url}/message?sessionId=`)).toBe(true)

    const notification = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'ping' }),
    })
    expect(notification.status).toBe(202)
    expect(await notification.text()).toBe('')

    const posted = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }),
    })
    expect(posted.status).toBe(202)
    const second = await reader.read()
    const messageEvent = textDecoder.decode(second.value)
    expect(messageEvent).toContain('event: message')
    expect(messageEvent).toContain('"id":3')

    await reader.cancel()
    controller.abort()
    const stale = await eventually(() => fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'ping' }),
    }), response => response.status === 404)
    expect(stale.status).toBe(404)
  })
})

const HTTP_SSE = { supportedVersions: HTTP_SSE_PROTOCOL_VERSIONS }

// F4: the local server answers over two transports whose obligations differ, so
// what it ADVERTISES has to differ too. Its HTTP+SSE path is literally the
// 2024-11-05 transport — `event: endpoint`, a `?sessionId=` URL, a session map
// — while the shared dispatcher behind it implements everything up to the
// 2026-07-28 stateless era. Before this, era selection was a pure function of
// the request, so a modern `_meta` request was served the modern envelope over
// BOTH transports while server/discover advertised only 2024-11-05: one
// response that used modern-only fields and denied supporting modern.
describe('local server: per-transport protocol versions', () => {
  const modern = (method: string): JsonRpcRequest => ({
    jsonrpc: '2.0', id: 1, method,
    params: { _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientCapabilities': {},
    } },
  })

  test('stdio discovery advertises every revision this transport accepts', async () => {
    const response = await handleRequest(modern('server/discover'))
    expect((response?.result as { supportedVersions: string[] }).supportedVersions)
      .toEqual([...STDIO_PROTOCOL_VERSIONS])
    // 2025-03-26 receivers must accept JSON-RPC batches. This newline-delimited
    // stdio transport does not, so claiming that revision would be dishonest.
    expect(STDIO_PROTOCOL_VERSIONS).not.toContain('2025-03-26')
  })

  test('HTTP+SSE does not expose modern discovery on its legacy transport', async () => {
    const response = await handleRequest({ jsonrpc: '2.0', id: 1, method: 'server/discover' }, {}, HTTP_SSE)
    expect(response?.error?.code).toBe(-32601)
  })

  // The half that makes the advertisement true rather than decorative: a client
  // declaring a revision this transport does not serve is refused with the list
  // it can retry from, instead of being silently served a different era.
  test('HTTP+SSE refuses a modern request with -32022 and a retry list', async () => {
    const response = await handleRequest(modern('tools/list'), {}, HTTP_SSE)
    expect(response?.error?.code).toBe(-32022)
    expect(response?.error?.data).toEqual({ supported: ['2024-11-05'], requested: '2026-07-28' })
  })

  test('stdio serves the same modern request', async () => {
    const response = await handleRequest(modern('tools/list'))
    expect(response?.error).toBeUndefined()
    expect((response?.result as { resultType?: string }).resultType).toBe('complete')
  })

  test('stdio rejects a legacy revision carried in modern per-request metadata with -32022', async () => {
    const request = modern('tools/list')
    ;((request.params as any)._meta as Record<string, unknown>)['io.modelcontextprotocol/protocolVersion'] = '2025-11-25'
    const response = await handleRequest(request)
    expect(response?.error?.code).toBe(-32022)
    expect(response?.error?.data).toEqual({ supported: ['2026-07-28'], requested: '2025-11-25' })
  })

  test('a stdio process pinned by initialize cannot switch to modern result shapes', async () => {
    const response = await handleRequest(modern('tools/list'), {}, {
      protocolEra: 'legacy',
      protocolVersion: '2025-11-25',
      supportedVersions: ['2025-11-25'],
    })
    expect(response?.error?.code).toBe(-32022)
    expect(response?.error?.data).toEqual({ supported: ['2025-11-25'], requested: '2026-07-28' })
  })

  test('a modern-pinned stdio process cannot fall back to an unversioned legacy request', async () => {
    const response = await handleRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, {}, {
      protocolEra: 'modern',
      supportedVersions: STDIO_PROTOCOL_VERSIONS,
    })
    expect(response?.error?.code).toBe(-32022)
    expect(response?.error?.data).toEqual({ supported: ['2026-07-28'], requested: 'unversioned' })
  })

  test('negotiated state rejects an unsupported version without fabricating a header mismatch', async () => {
    const response = await handleRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, {}, {
      protocolVersion: '2099-01-01',
    })
    expect(response?.error?.code).toBe(-32022)
    expect(response?.error?.data).toEqual({ supported: [...STDIO_PROTOCOL_VERSIONS], requested: '2099-01-01' })
  })

  // A transport list narrows the surface; it can never introduce a revision the
  // dispatcher does not implement.
  test('a transport cannot advertise a revision the surface lacks', async () => {
    const response = await handleRequest(
      modern('server/discover'), {},
      { supportedVersions: ['2026-07-28', '2099-01-01'] },
    )
    expect((response?.result as { supportedVersions: string[] }).supportedVersions).toEqual(['2026-07-28'])
  })

  test('initialize echoes a version this transport serves, and downgrades otherwise', async () => {
    const offer = (version: string, options = {}) => handleRequest(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: version, capabilities: {}, clientInfo: { name: 't', version: '0' } } },
      {}, options,
    )
    // Served on stdio → echoed. This is the downgrade that was silently
    // happening to the reference SDK client, which offers 2025-11-25.
    expect(((await offer('2025-11-25'))?.result as { protocolVersion: string }).protocolVersion).toBe('2025-11-25')
    // initialize is legacy-only. The full stdio surface also serves modern
    // requests, but a modern revision can never be selected by this handshake.
    expect(((await offer('2026-07-28'))?.result as { protocolVersion: string }).protocolVersion).toBe('2025-11-25')
    expect(((await offer('2099-01-01'))?.result as { protocolVersion: string }).protocolVersion).toBe('2025-11-25')
    // Not served over HTTP+SSE → falls back to the transport's own revision.
    expect(((await offer('2025-11-25', HTTP_SSE))?.result as { protocolVersion: string }).protocolVersion).toBe('2024-11-05')
  })
})
