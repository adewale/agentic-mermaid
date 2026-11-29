import { describe, expect, test } from 'bun:test'
import { createStdioMessageProcessor } from '../mcp/server.ts'
import { reply } from '../mcp/protocol.ts'

const PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion'
const CLIENT_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities'

function modern(id: number) {
  return {
    jsonrpc: '2.0', id, method: 'tools/list',
    params: { _meta: { [PROTOCOL_VERSION]: '2026-07-28', [CLIENT_CAPABILITIES]: {} } },
  }
}

function deferred(): { promise: Promise<void>; resolve(): void } {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

describe('stdio scheduling and cancellation', () => {
  test('a cancellation accepted before dispatch prevents the request from starting', async () => {
    const output: string[] = []
    let dispatches = 0
    const processor = createStdioMessageProcessor({}, line => output.push(line), async message => {
      dispatches++
      return reply(message.id, { completed: true })
    })

    processor.accept(JSON.stringify(modern(7)))
    processor.accept(JSON.stringify({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 7 },
    }))
    await processor.drain()

    expect(dispatches).toBe(0)
    expect(output).toEqual([])
  })

  test('a modern cancellation notification aborts work and suppresses its response', async () => {
    const output: string[] = []
    const started = deferred()
    const release = deferred()
    let signal: AbortSignal | undefined
    const processor = createStdioMessageProcessor({}, line => output.push(line), async (message, context) => {
      signal = context.signal
      started.resolve()
      await release.promise
      return reply(message.id, { completed: true })
    })

    processor.accept(JSON.stringify(modern(7)))
    await started.promise
    processor.accept(JSON.stringify({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 7, reason: 'client no longer needs the result' },
    }))
    release.resolve()
    await processor.drain()

    expect(signal?.aborted).toBe(true)
    expect(output).toEqual([])
  })

  test.each([
    ['1e3', '1000'],
    ['1000', '10.00e2'],
    ['-0', '0e10'],
    ['0', '-0.0'],
    ['9007199254740993', '90071992547409930e-1'],
    ['9007199254740993.0', '9007199254740993'],
    ['-9007199254740993e2', '-900719925474099300'],
    ['1e100', '10e99'],
  ])('cancellation matches exact numeric identity across %s and %s', async (id, target) => {
    const output: string[] = []
    const started = deferred()
    const release = deferred()
    let signal: AbortSignal | undefined
    const processor = createStdioMessageProcessor({}, line => output.push(line), async (message, context) => {
      signal = context.signal
      started.resolve()
      await release.promise
      return reply(message.id, { completed: true })
    })
    processor.accept(JSON.stringify(modern(0)).replace('"id":0', `"id":${id}`))
    await started.promise
    processor.accept(`{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":${target}}}`)
    release.resolve()
    await processor.drain()
    expect(signal?.aborted).toBe(true)
    expect(output).toEqual([])
  })

  test.each([
    ['1e3', '"__agentic_mermaid_exact_id_0__"', '"__agentic_mermaid_exact_id_0__"'],
    ['9007199254740993', '9007199254740992', '9007199254740992'],
    ['1e3', '"1000"', '"1000"'],
  ])('requests %s and %s retain distinct cancellation identities', async (first, second, target) => {
    const output: string[] = []
    const started = deferred()
    const release = deferred()
    const signals: AbortSignal[] = []
    const processor = createStdioMessageProcessor({}, line => output.push(line), async (message, context) => {
      signals.push(context.signal!)
      if (signals.length === 2) started.resolve()
      await release.promise
      return reply(message.id, { completed: true })
    })
    for (const id of [first, second]) processor.accept(JSON.stringify(modern(0)).replace('"id":0', `"id":${id}`))
    await started.promise
    processor.accept(`{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":${target}}}`)
    const aborted = signals.map(signal => signal.aborted)
    release.resolve()
    await processor.drain()
    expect(aborted).toEqual([false, true])
    expect(output).toEqual([`{"jsonrpc":"2.0","id":${first},"result":{"completed":true}}\n`])
  })

  test.each(['request', 'cancellation'])('escaped string IDs cannot inherit a shadowed numeric %s identity', async boundary => {
    const escaped = String.raw`"__agentic_mermaid_exact_id_0_\u005f"`
    const output: string[] = []
    const started = deferred()
    const release = deferred()
    const signals: AbortSignal[] = []
    const processor = createStdioMessageProcessor({}, line => output.push(line), async (message, context) => {
      signals.push(context.signal!)
      if (signals.length === 2) started.resolve()
      await release.promise
      return reply(message.id, { completed: true })
    })
    const stringId = boundary === 'request' ? `1e3,"id":${escaped}` : escaped
    processor.accept(JSON.stringify(modern(0)).replace('"id":0', `"id":${stringId}`))
    processor.accept(JSON.stringify(modern(1000)))
    await started.promise
    const target = boundary === 'cancellation' ? `1e3,"requestId":${escaped}` : escaped
    processor.accept(`{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":${target}}}`)
    const aborted = signals.map(signal => signal.aborted)
    release.resolve()
    await processor.drain()
    expect(aborted).toEqual([true, false])
    expect(output).toEqual(['{"jsonrpc":"2.0","id":1000,"result":{"completed":true}}\n'])
  })

  test('exact cancellation identities are registered before admission and honor escaped keys', async () => {
    const output: string[] = []
    const starts: Array<number | string | null> = []
    const processor = createStdioMessageProcessor({}, line => output.push(line), async message => {
      starts.push(message.id)
      return reply(message.id, { completed: true })
    })
    processor.accept(JSON.stringify(modern(0)).replace('"id":0', '"id":1e3'))
    processor.accept(JSON.stringify(modern(0)).replace('"id":0', '"id":"__agentic_mermaid_exact_id_0__"'))
    processor.accept('{"jsonrpc":"2.0","method":"notifications/cancelled","par\\u0061ms":{"nested":{"requestId":123},"request\\u0049d":10000e-1}}')
    await processor.drain()
    expect(starts).toEqual(['__agentic_mermaid_exact_id_0__'])
    expect(output).toEqual(['{"jsonrpc":"2.0","id":"__agentic_mermaid_exact_id_0__","result":{"completed":true}}\n'])
  })

  test.each(['9007199254740993.1', '1e-400', '1.5'])('a fractional cancellation target %s cannot cancel an integer request', async target => {
    const output: string[] = []
    let dispatches = 0
    const id = target === '1e-400' ? '0' : '9007199254740993'
    const processor = createStdioMessageProcessor({}, line => output.push(line), async message => {
      dispatches++
      return reply(message.id, { completed: true })
    })
    processor.accept(JSON.stringify(modern(0)).replace('"id":0', `"id":${id}`))
    processor.accept(`{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":${target}}}`)
    await processor.drain()
    expect(dispatches).toBe(1)
    expect(output).toHaveLength(1)
  })

  test('established-era requests dispatch concurrently instead of blocking cancellation behind a queue', async () => {
    const output: string[] = []
    const releaseFirst = deferred()
    const secondStarted = deferred()
    const starts: number[] = []
    const processor = createStdioMessageProcessor({}, line => output.push(line), async message => {
      const id = message.id as number
      starts.push(id)
      if (id === 1) await releaseFirst.promise
      else secondStarted.resolve()
      return reply(id, { completed: true })
    })

    processor.accept(JSON.stringify(modern(1)))
    processor.accept(JSON.stringify(modern(2)))
    await secondStarted.promise
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(starts).toEqual([1, 2])
    expect(output.map(line => JSON.parse(line).id)).toEqual([2])

    releaseFirst.resolve()
    await processor.drain()
    expect(output.map(line => JSON.parse(line).id)).toEqual([2, 1])
  })

  test('initialize commits the legacy revision before the next line is admitted', async () => {
    const output: string[] = []
    const releaseInitialize = deferred()
    const initializeStarted = deferred()
    const starts: number[] = []
    const processor = createStdioMessageProcessor({}, line => output.push(line), async message => {
      const id = message.id as number
      starts.push(id)
      if (id === 1) {
        initializeStarted.resolve()
        await releaseInitialize.promise
        return reply(id, { protocolVersion: '2025-11-25' })
      }
      return reply(id, { tools: [] })
    })

    processor.accept(JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
    }))
    processor.accept(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }))
    await initializeStarted.promise
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(starts).toEqual([1])

    releaseInitialize.resolve()
    await processor.drain()
    expect(starts).toEqual([1, 2])
    expect(output.map(line => JSON.parse(line).id)).toEqual([1, 2])
  })
})
