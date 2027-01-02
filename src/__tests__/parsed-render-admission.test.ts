// One admission for a parsed Flowchart or State diagram (owner decision 20):
// every public render entry reads each field the drawing depends on once, owns
// the copy, and never reads the typed body or source map.
import { expect, test } from 'bun:test'
import {
  createMermaidRenderer, renderMermaidASCII, renderMermaidASCIIWithReceipt, renderMermaidSVG, renderMermaidSVGAsync,
  renderMermaidSVGWithReceipt, renderResolvedScene, renderResolvedSceneWithReceipt,
} from '../index.ts'
import {
  createMermaidPNGRenderer, layoutMermaid, layoutMermaidWithReceipt, parseRegisteredMermaid, renderMermaidPNG,
  renderMermaidPNGWithReceipt, renderMermaidWithActions,
} from '../agent/index.ts'
import { renderMermaidASCIIWithMeta } from '../ascii/meta.ts'
import { createMermaidBrowserPNGRenderer } from '../browser-png.ts'
import { MermaidFamilyDetectionError } from '../family-detection.ts'
import { ParsedDiagramFamilyMismatchError } from '../render-contract.ts'
import type { ParsedDiagram } from '../agent/types.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'

function parsed(source: string): ParsedDiagram {
  const result = parseRegisteredMermaid(source)
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}

const rasterStop = new Error('rasteriser reached')
const browserPng = createMermaidBrowserPNGRenderer({ async rasterize() { throw rasterStop } })
const renderer = createMermaidRenderer(), pngRenderer = createMermaidPNGRenderer()
const run = async (render: () => unknown): Promise<void> => {
  try { await render() } catch (error) { if (error !== rasterStop) throw error }
}

/** Every public entry that accepts a parsed diagram and draws it. */
const ENTRIES: ReadonlyArray<readonly [string, (input: ParsedDiagram) => unknown]> = [
  ['renderMermaidSVG', input => renderMermaidSVG(input)],
  ['renderMermaidSVGWithReceipt', input => renderMermaidSVGWithReceipt(input)],
  ['renderMermaidSVGAsync', input => renderMermaidSVGAsync(input)],
  ['renderer.renderMermaidSVG', input => renderer.renderMermaidSVG(input)],
  ['renderer.renderResolvedSceneWithReceipt', input => renderer.renderResolvedSceneWithReceipt(input)],
  ['renderResolvedScene', input => renderResolvedScene(input)],
  ['renderResolvedSceneWithReceipt', input => renderResolvedSceneWithReceipt(input)],
  ['renderMermaidPNG', input => renderMermaidPNG(input)],
  ['renderMermaidPNGWithReceipt', input => renderMermaidPNGWithReceipt(input)],
  ['pngRenderer.renderMermaidPNG', input => pngRenderer.renderMermaidPNG(input)],
  ['browser renderMermaidPNG', input => browserPng.renderMermaidPNG(input)],
  ['renderMermaidASCII', input => renderMermaidASCII(input)],
  ['renderMermaidASCIIWithReceipt', input => renderMermaidASCIIWithReceipt(input, { useAscii: false })],
  ['renderMermaidASCIIWithMeta', input => renderMermaidASCIIWithMeta(input)],
  ['layoutMermaid', input => layoutMermaid(input)],
  ['layoutMermaidWithReceipt regions+actions', input => layoutMermaidWithReceipt(input, { regions: true, actions: true })],
  ['renderMermaidWithActions svg', input => renderMermaidWithActions(input, { format: 'svg' })],
  ['renderMermaidWithActions png', input => renderMermaidWithActions(input, { format: 'png' })],
  ['renderMermaidWithActions unicode', input => renderMermaidWithActions(input, { format: 'unicode' })],
]

/** A caller object whose consumed fields count their reads and whose other
 * fields throw when read. `frontmatter` replaces the captured wrapper. */
function counted(source: string, frontmatter?: Record<string, unknown>) {
  const base = parsed(source), reads = new Map<string, number>()
  const field = (target: object, path: string, key: string, value: unknown) => Object.defineProperty(target, key, {
    enumerable: true, configurable: true, get() { reads.set(path + key, (reads.get(path + key) ?? 0) + 1); return value },
  })
  const unread = (target: object, path: string, key: string) => Object.defineProperty(target, key, {
    enumerable: true, configurable: true, get() { throw new Error(`unread caller field ${path}${key}`) },
  })
  const directives: unknown[] = []
  base.meta.initDirectives.forEach((directive, at) => {
    const copy = {}
    field(copy, `initDirectives.${at}.`, 'raw', directive.raw); unread(copy, `initDirectives.${at}.`, 'parsed')
    field(directives, 'initDirectives.', String(at), copy)
  })
  const meta = {}
  field(meta, 'meta.', 'initDirectives', directives)
  unread(meta, 'meta.', 'comments'); unread(meta, 'meta.', 'accessibility')
  if (frontmatter) {
    field(meta, 'meta.', 'wrapperSource', undefined)
    const owned = {}
    for (const [key, value] of Object.entries(frontmatter)) field(owned, 'frontmatter.', key, value)
    field(meta, 'meta.', 'frontmatter', owned)
  } else {
    field(meta, 'meta.', 'wrapperSource', base.meta.wrapperSource)
    unread(meta, 'meta.', 'frontmatter')
  }
  const body = {}
  field(body, 'body.', 'kind', base.body.kind)
  for (const key of Object.keys(base.body)) if (key !== 'kind') unread(body, 'body.', key)
  const input = {}
  for (const [key, value] of [['kind', base.kind], ['body', body], ['meta', meta], ['canonicalSource', base.canonicalSource]] as const) field(input, '', key, value)
  unread(input, '', 'source')
  return { input: input as ParsedDiagram, reads, reference: base }
}

test.each([
  ['flowchart with captured wrapper', 'flowchart TD\n%%{init: {"theme":"dark"}}%%\nA[Start] --> B\nclick A "https://example.com"', undefined],
  ['state with captured wrapper', '---\ntitle: Owned\n---\nstateDiagram-v2\nstate Group {\nA --> B: next\n}', undefined],
  ['flowchart with caller frontmatter', 'flowchart LR\nA --> B', { title: 'Owned', config: { flowchart: { nodeSpacing: 31 } } }],
])('every public entry reads each consumed field of a %s once', async (_name, source, frontmatter) => {
  for (const [entry, render] of ENTRIES) {
    const { input, reads } = counted(source, frontmatter)
    await run(() => render(input))
    const expected = [...reads.keys()].map(key => [key, 1] as [string, number])
    expect({ entry, reads: [...reads] }).toEqual({ entry, reads: expected })
    expect({ entry, fields: [...reads.keys()].sort() }).toEqual({ entry, fields: [
      'body', 'body.kind', 'canonicalSource', 'kind', 'meta', 'meta.initDirectives', 'meta.wrapperSource',
      ...(frontmatter ? ['frontmatter.config', 'frontmatter.title', 'meta.frontmatter'] : []),
      ...(frontmatter ? [] : source.includes('%%{init') ? ['initDirectives.0', 'initDirectives.0.raw'] : []),
    ].sort() })
  }
})

test('a caller getter that changes its answer cannot split one render between two values', () => {
  // The old preparation read `kind` for the family check and again for the
  // wrapper and the identity assertion; one read cannot disagree with itself.
  const base = parsed('flowchart LR\nA --> B'), answers = ['flowchart', 'state']
  let reads = 0
  const input = { ...base, get kind() { return answers[Math.min(reads++, 1)] } } as unknown as ParsedDiagram
  expect(renderMermaidSVG(input)).toBe(renderMermaidSVG(base))
})

test('mutating the caller object after a call changes neither the results nor the next render', () => {
  const input = parsed('flowchart LR\nA[Start] --> B') as ParsedDiagram & { meta: { frontmatter?: Record<string, unknown>; wrapperSource?: string } }
  delete input.meta.wrapperSource
  const config = { flowchart: { nodeSpacing: 31 } }
  input.meta.frontmatter = { title: 'Before', config }
  // The certificates are read, so the renders ask for them (plan decision 45).
  const svg = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(input)), scene = withCertificationAsked('report', () => renderResolvedSceneWithReceipt(input))
  const layout = layoutMermaidWithReceipt(input, { regions: true, actions: true })
  const snapshot = JSON.stringify([svg, scene, layout])
  config.flowchart.nodeSpacing = 99
  input.meta.frontmatter.title = 'After'
  Object.assign(input, { canonicalSource: 'flowchart LR\nA[Changed] --> B' })
  expect(JSON.stringify([svg, scene, layout])).toBe(snapshot)
  expect(svg.svg).toContain('Before')
  const next = renderMermaidSVG(input)
  expect(next).toContain('After')
  expect(next).toContain('Changed')
})

const failure = new Error('caller getter failed')
const withMeta = (meta: Record<string, unknown>) => { const base = parsed('flowchart TD\nA --> B'); return { ...base, meta: { ...base.meta, ...meta } } }
const withFrontmatter = (frontmatter: unknown) => withMeta({ wrapperSource: undefined, frontmatter })
const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic

/** Rejections every entry shares, because they come from the one admission.
 * A pattern names the message; caller-object refusals are TypeErrors. */
const CONFIG = /^Mermaid frontmatter failed JSON\/config admission: /
const REJECTIONS: ReadonlyArray<readonly [string, () => unknown, RegExp | (new (...args: never[]) => Error) | Error]> = [
  ['a preserved body', () => parsed('futureFamily\npayload'), MermaidFamilyDetectionError],
  ['a kind its canonical source does not draw', () => ({ ...parsed('flowchart TD\nA --> B'), kind: 'state' }), ParsedDiagramFamilyMismatchError],
  ['a throwing caller getter', () => ({ ...parsed('flowchart TD\nA --> B'), get meta() { throw failure } }), failure],
  ['a non-object diagram', () => null, /^Parsed diagram must be an object$/],
  ['a missing body', () => ({ ...parsed('stateDiagram-v2\nA --> B'), body: undefined }), /^Parsed body must be an object$/],
  ['a non-string canonical source', () => ({ ...parsed('flowchart TD\nA --> B'), canonicalSource: 4 }), /^Parsed canonicalSource must be a string$/],
  ['missing metadata', () => ({ ...parsed('flowchart TD\nA --> B'), meta: undefined }), /^Parsed metadata must be an object$/],
  ['a non-string wrapper', () => withMeta({ wrapperSource: 4 }), /^Parsed wrapperSource must be a string$/],
  ['non-array init directives', () => withMeta({ initDirectives: {} }), /^Parsed initDirectives must be an array$/],
  ['a non-string init directive', () => withMeta({ initDirectives: [{ raw: 4 }] }), /^Parsed init directive.raw must be a string$/],
  ['cyclic frontmatter', () => withFrontmatter(cyclic), /^Parsed frontmatter must be acyclic$/],
  // The canonical source's config admission judges the config the wrapper writes.
  ['a non-finite config number', () => withFrontmatter({ config: { flowchart: { nodeSpacing: Number.NaN } } }), CONFIG],
  ['a forbidden config key', () => withFrontmatter({ constructor: 'x' }), CONFIG],
  ['a config array over its item limit', () => withFrontmatter({ config: { list: Array(4097).fill(0) } }), CONFIG],
]

test.each(REJECTIONS)('every public entry rejects %s the same way', async (_name, make, expected) => {
  for (const [entry, render] of ENTRIES) {
    let thrown: unknown, result: unknown
    try { result = await render(make() as ParsedDiagram) } catch (error) { thrown = error }
    // The terminal metadata entry reports a refused config as its generic
    // ASCII_RENDER_FAILED warning (and the unicode action surface rethrows
    // that); caller-object refusals still throw there.
    const terminal = entry === 'renderMermaidASCIIWithMeta' || entry === 'renderMermaidWithActions unicode'
    if (terminal && expected === CONFIG) {
      if (!thrown) expect((result as { warnings: Array<{ code: string }> }).warnings.map(warning => warning.code)).toContain('ASCII_RENDER_FAILED')
      else expect(String(thrown)).toContain('ASCII/Unicode renderer failed')
      continue
    }
    const matches = expected === CONFIG ? thrown instanceof Error && CONFIG.test(thrown.message)
      : expected instanceof RegExp ? thrown instanceof TypeError && expected.test(thrown.message)
        : expected instanceof Error ? thrown === expected : thrown instanceof expected
    expect({ entry, matches, thrown: String(thrown) }).toEqual({ entry, matches: true, thrown: String(thrown) })
  }
})
