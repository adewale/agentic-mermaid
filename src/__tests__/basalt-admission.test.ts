import { expect, test } from 'bun:test'
import { parseRegisteredMermaid } from '../agent/parse.ts'
import { prepareRenderInput } from '../agent/render-input.ts'
import { admitRouteRenderInput } from '../basalt/admission.ts'
import { withRouteGraphRequest } from '../basalt/graph/produce.ts'
import { JSON_CONFIG_ADMISSION_LIMITS } from '../shared/json-config-admission.ts'
import type { RenderOptions } from '../types.ts'

function parsed(source: string) {
  const result = parseRegisteredMermaid(source)
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}

test('canonical Flowchart and State admission preserve the existing source/wrapper programme', () => {
  for (const source of [
    'flowchart TD\nA[Start] --> B[Stop]',
    '---\ntitle: Owned title\nconfig:\n  flowchart:\n    nodeSpacing: 31\n---\nflowchart LR\nsubgraph G[Group]\nA@{icon: "book", img: "local.png"} --> B\nend',
    'flowchart TD\n%%{init: {"theme":"dark"}}%%\nA --> B',
    'stateDiagram-v2\nstate Group {\nA --> B: next\n}\nnote right of Group : observed',
  ]) {
    const input = parsed(source), expected = prepareRenderInput(input)
    expect(admitRouteRenderInput(input)).toEqual(expected)
  }
})

test('admission reads each consumed caller field once and leaves unused body/model fields unread', () => {
  const input = parsed('flowchart TD\nA --> B'), calls: string[] = []
  const once = (value: object, key: string, result: unknown) => Object.defineProperty(value, key, { configurable: true, get() { calls.push(key); return result } })
  const unused = () => { throw new Error('unused caller field') }
  const body = Object.create(input.body), meta = Object.create(input.meta), envelope = Object.create(input)
  once(body, 'kind', input.body.kind)
  Object.defineProperties(body, { graph: { get: unused }, states: { get: unused } })
  once(meta, 'wrapperSource', '')
  const directive = { get raw() { calls.push('raw'); return '%%{init: {"theme":"dark"}}%%' }, get parsed() { return unused() } }
  once(meta, 'initDirectives', [directive])
  Object.defineProperties(meta, { frontmatter: { get: unused }, comments: { get: unused }, accessibility: { get: unused } })
  once(envelope, 'body', body); once(envelope, 'kind', 'flowchart'); once(envelope, 'canonicalSource', input.canonicalSource); once(envelope, 'meta', meta)
  Object.defineProperty(envelope, 'source', { get: unused })
  const admitted = admitRouteRenderInput(envelope)
  expect(calls).toEqual(['body', 'kind', 'kind', 'canonicalSource', 'meta', 'wrapperSource', 'initDirectives', 'raw'])
  Object.setPrototypeOf(envelope, null); Object.setPrototypeOf(meta, null); Object.setPrototypeOf(body, null)
  expect(admitted.source).toBe('%%{init: {"theme":"dark"}}%%\nflowchart TD\nA --> B')
})

test('canonical rendering ignores edited or cyclic public graph models and retains source authority', () => {
  for (const source of ['flowchart TD\nA --> B', 'stateDiagram-v2\nA --> B']) {
    const input = parsed(source), body = input.body as object
    const cyclic = new Map<string, unknown>()
    for (let at = 0; at < 5000; at++) cyclic.set(`node${at}`, { id: `node${at}` })
    cyclic.set('cycle', cyclic)
    Object.defineProperty(body, 'graph', { value: cyclic })
    Object.defineProperty(body, 'states', { get() { throw new Error('unused states') } })
    expect(admitRouteRenderInput(input).source).toBe(prepareRenderInput(input).source)
  }
})

test('request admission owns metadata and options before caller mutation', () => {
  const input = parsed('flowchart TD\nA --> B'), frontmatter = { title: 'Before', config: { flowchart: { nodeSpacing: 31 } } }
  Object.defineProperty(input, 'meta', { value: { ...input.meta, wrapperSource: undefined, frontmatter } })
  let optionReads = 0, nestedReads = 0
  const viewport = { get width() { nestedReads++; return 500 }, height: 300 }
  const options: RenderOptions = { get nodeSpacing() { optionReads++; return 29 }, graphLayout: { viewport } }
  withRouteGraphRequest(input, options, {}, scope => {
    const source = scope.request.source.originalText
    frontmatter.title = 'After'; frontmatter.config.flowchart.nodeSpacing = 999
    Object.setPrototypeOf(frontmatter, { get title() { throw new Error('late metadata') } })
    Object.defineProperty(options, 'nodeSpacing', { get() { throw new Error('late options') } })
    Object.defineProperty(viewport, 'width', { get() { throw new Error('late nested options') } })
    expect(scope.request.source.originalText).toBe(source)
    expect(source).toContain('Before')
    expect(source).not.toContain('After')
    expect(scope.request.renderOptions.nodeSpacing).toBe(29)
  })
  expect(optionReads).toBe(1); expect(nestedReads).toBe(1)
})

test('wrong types, throwing getters, cycles and configuration limits fail at admission', () => {
  const input = parsed('flowchart TD\nA --> B')
  for (const value of [null, 4, {}, { body: null }, { body: { kind: 'flowchart' }, kind: 'flowchart', canonicalSource: 4 }]) expect(() => admitRouteRenderInput(value)).toThrow(TypeError)
  const failure = new Error('caller getter failed')
  expect(() => admitRouteRenderInput({ get body() { throw failure } })).toThrow(failure)
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic
  const withFrontmatter = (frontmatter: unknown) => ({ ...input, meta: { ...input.meta, wrapperSource: undefined, frontmatter } })
  expect(() => admitRouteRenderInput(withFrontmatter(cyclic))).toThrow('acyclic')
  expect(() => admitRouteRenderInput(withFrontmatter({ value: Array(JSON_CONFIG_ADMISSION_LIMITS.maxItemsPerContainer + 1).fill(0) }))).toThrow('array limit')
  expect(() => withRouteGraphRequest(input, { get nodeSpacing(): number { throw failure } }, {}, () => {})).toThrow(failure)
  const options: RenderOptions = {}; Object.defineProperty(options, 'graphLayout', { enumerable: true, value: options })
  expect(() => withRouteGraphRequest(input, options, {}, () => {})).toThrow('acyclic')
})
