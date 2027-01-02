import { describe, expect, test } from 'bun:test'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { BUILTIN_FAMILY_METADATA, getFamily } from '../agent/families.ts'
import { replaceFamilyForTest } from '../agent/family-registry.ts'
import { parseRegisteredMermaid, renderMermaidSVG, serializeMermaid, verifyMermaid } from '../agent/index.ts'
import { renderMermaidPNG } from '../agent/png.ts'
import type { DiagramKind } from '../agent/types.ts'
import { DEFAULT_ARCHITECTURE_VISUAL } from '../architecture/config.ts'
import { detectColorMode } from '../ascii/ansi.ts'
import { renderMermaidASCII, renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import { renderMermaidSVGWithReceipt } from '../index.ts'
import { registerStyle } from '../scene/style-registry.ts'
import { HOSTED_TOOLS } from '../mcp/hosted-server.ts'
import { LOCAL_TOOLS } from '../mcp/server.ts'
import { projectMcpRenderOptions } from '../mcp/tool-surface.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { inspectPngColorProfile, OUTPUT_COLOR_PROFILE } from '../output-color-profile.ts'
import { applyOutputSecurityPolicy, verifyNoExternalRefs } from '../output-security.ts'
import {
  captureRenderOptions,
  CLI_RENDER_FORMATS,
  deferredRenderContractDigest,
  renderContractDigest,
  RENDER_OUTPUT_DESCRIPTORS,
  receiptOf,
  resolveAppearance,
  resolvedFamilyRenderContextOf,
  resolvedRenderExecutionPlanOf,
  resolveRenderRequest,
  SHARED_RENDER_OPTION_FIELD_DESCRIPTORS,
  SHARED_RENDER_OPTION_FIELDS,
  type SharedRenderOptionField,
  sharedRenderOptionsJsonSchema,
  styleInputJsonSchema,
  validateSerializableRenderOptions,
} from '../render-contract.ts'
import { projectTerminalStyle } from '../terminal-style.ts'
import type { RenderOptions } from '../types.ts'

const SOURCE = 'flowchart LR\n  A[Start] --> B[Finish]'

// Construct the admitted JSON subset; forbidden-key and resource-budget cases
// remain with the existing JSON admission and render-authority tests.
function configJsonKeys(value: fc.JsonValue): fc.JsonValue {
  if (Array.isArray(value)) return value.map(configJsonKeys)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [`k${key}`, configJsonKeys(child!)]))
  }
  return value
}

const recursiveConfigJson = fc.jsonValue({ stringUnit: 'binary' }).map(configJsonKeys)

// One admissible value per family-scoped option; the descriptor is the only
// applicability authority.
const FAMILY_SCOPED_OPTION_VALUES = {
  layoutHints: { ranks: { A: 0, B: 1 } },
  graphLayout: {},
  mergeEdges: false,
  padding: 12,
  nodeSpacing: 77,
  layerSpacing: 91,
  wrappingWidth: 120,
  componentSpacing: 66,
  interactive: true,
  shadow: true,
  class: { hierarchicalNamespaces: false },
  kanban: { maxWidth: 600 },
  pie: { maxWidth: 360 },
  radar: { maxWidth: 360 },
  architecture: { visual: { groupCornerRadius: 12 } },
  timeline: { maxWidth: 300 },
  journey: { experienceCurve: false },
  gantt: { dependencyArrows: true, criticalPath: true },
  ganttToday: '2026-01-08',
} as const satisfies Partial<Record<SharedRenderOptionField, unknown>>

// Inputs on which a scoped option visibly acts, where the family's example is
// too small to show it (or the probe value is the default). Keyed field/family.
const OPTION_EFFECT_PROBES: Readonly<Record<string, { source?: string; value?: unknown }>> = {
  'mergeEdges/flowchart': { source: 'flowchart TD\nA1 --> A\nA2 --> A\nB1 --> B\nB2 --> B\nA --> C\nB --> C' },
  'mergeEdges/usecase': { source: 'usecase-beta\nA1("a1")\nA2("a2")\nA("a")\nB("b")\nA1 --> A\nA2 --> A\nA --> B' },
  'mergeEdges/agentflow': { source: 'agentflow-beta TB\nA1 --> A\nA2 --> A\nB1 --> B\nB2 --> B\nA --> C\nB --> C' },
  'mergeEdges/state': { source: 'stateDiagram-v2\nA --> B\nA --> C\nA --> D' },
  'layoutHints/state': { source: 'stateDiagram-v2\n  [*] --> A\n  [*] --> B\n  A --> C\n  B --> C', value: { adjacent: [['B', 'A']] } },
  'layoutHints/usecase': { source: 'usecase-beta\nactor A\nactor B\nC("c")\nA --> C\nB --> C' },
  // A lane already places A and B one after the other; the hint swaps them.
  'layoutHints/swimlane': { source: 'swimlane-beta LR\nsubgraph lane[Team]\nA[a] --> C[c]\nB[b] --> C\nend', value: { adjacent: [['B', 'A']] } },
  'layoutHints/agentflow': { value: { adjacent: [['B', 'A']] } },
  'nodeSpacing/state': { source: 'stateDiagram-v2\n  [*] --> A\n  [*] --> B\n  A --> C\n  B --> C' },
  'nodeSpacing/er': { source: 'erDiagram\n  A ||--o{ B : x\n  A ||--o{ C : y' },
  'nodeSpacing/c4': { source: 'C4Context\n  Person(a, "A")\n  System(b, "B")\n  System(c, "C")\n  Rel(a, b, "uses")\n  Rel(a, c, "uses")', value: 177 },
  'layerSpacing/c4': { source: `C4Context\n${Array.from({ length: 6 }, (_, i) => `  System(s${i}, "S${i}")`).join('\n')}`, value: 191 },
  'wrappingWidth/flowchart': { source: 'flowchart TD\n  A["a fairly long label that needs wrapping in a narrow budget"] --> B', value: 60 },
  'class/class': { source: 'classDiagram\n  namespace Outer.Inner {\n    class A\n  }\n  namespace Outer {\n    class B\n  }' },
  'kanban/kanban': { source: `kanban\n${['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'].map((column, i) => `  c${i}[${column}]\n    t${i}[task ${i}]`).join('\n')}`, value: { maxWidth: 400 } },
}

// A caller's config object that is not plain data: a compiled module's
// exports carry a hidden `__esModule`. The render reads it once, into the copy
// it admits; each form is applied at the top and inside themeVariables.
const CALLER_CONFIG_FORMS: ReadonlyArray<readonly [string, (target: Record<string, unknown>, key: string) => void]> = [
  ['a non-enumerable property', target => { Object.defineProperty(target, '__esModule', { value: true }) }],
  ['a getter', (target, key) => { const value = target[key]; Object.defineProperty(target, key, { get: () => value, enumerable: true }) }],
  ['a symbol key', target => { Object.defineProperty(target, Symbol('meta'), { value: true, enumerable: true }) }],
  ['a hidden getter', target => { Object.defineProperty(target, 'hidden', { get: () => 'unread' }) }],
]
const CALLER_CONFIGS = CALLER_CONFIG_FORMS.flatMap(([form, apply]) => (['the top', 'themeVariables'] as const).map(place => [`${form} at ${place}`, () => {
  const config = { theme: 'dark', themeVariables: { primaryColor: '#ff0000' } }
  if (place === 'the top') apply(config, 'theme')
  else apply(config.themeVariables, 'primaryColor')
  return config
}] as const))

describe('Section A canonical render contracts', () => {
  test.each(CALLER_CONFIGS)('verify reads the mermaidConfig the render admits, with %s', (_name, config) => {
    const plain = { mermaidConfig: { theme: 'dark', themeVariables: { primaryColor: '#ff0000' } } }
    const expected = verifyMermaid(SOURCE, { renderOptions: plain })
    expect(expected.ok).toBe(true)
    expect(renderMermaidSVG(SOURCE, { mermaidConfig: config() })).toBe(renderMermaidSVG(SOURCE, plain))
    expect(verifyMermaid(SOURCE, { renderOptions: { mermaidConfig: config() } })).toEqual(expected)
  })

  test('deferred evidence captures mutable accessors once and rejects invalid data immediately', () => {
    const data = { label: 'captured' }
    let reads = 0
    const digest = deferredRenderContractDigest({ get data() { reads++; return data } })
    expect(reads).toBe(1)
    data.label = 'changed after admission'
    expect(digest()).toBe(renderContractDigest({ data: { label: 'captured' } }))
    expect(digest()).toBe(digest())
    expect(reads).toBe(1)
    const cycle: { next?: unknown } = {}
    cycle.next = cycle
    expect(() => deferredRenderContractDigest(cycle)).toThrow(TypeError)
    expect(() => deferredRenderContractDigest({ value: Number.POSITIVE_INFINITY })).toThrow(TypeError)
  })

  test('remembered source normalization gives each request its own snapshot and ends at a routing change', () => {
    const source = 'flowchart LR\n  Remembered --> Routing'
    const first = resolveRenderRequest(source)
    const repeat = resolveRenderRequest(source)
    expect(repeat.source).not.toBe(first.source)
    expect(repeat.source).toEqual(first.source)
    const original = getFamily('flowchart')!
    expect(resolvedRenderExecutionPlanOf(repeat).family).toBe(original)
    const restore = replaceFamilyForTest('flowchart', { ...original })
    try {
      const replaced = resolvedRenderExecutionPlanOf(resolveRenderRequest(source)).family
      expect(replaced).toBe(getFamily('flowchart')!)
      expect(replaced).not.toBe(original)
    } finally {
      restore()
    }
    expect(resolvedRenderExecutionPlanOf(resolveRenderRequest(source)).family).toBe(original)
  })

  test('remembered appearance is reused only for the same options, style registry and family', () => {
    const source = 'flowchart LR\n  Remembered --> Appearance'
    // Capturing empty options (async renderers do) leaves ordinary requests reusable.
    captureRenderOptions({})
    const first = resolveRenderRequest(source)
    expect(resolveRenderRequest(source).appearance).toBe(first.appearance)
    expect(resolveRenderRequest(source, { font: 'Georgia' }).appearance.font).toBe('Georgia')
    expect(resolveRenderRequest(source).appearance.font).toBe(first.appearance.font)
    const name = 'palette:test/remembered-appearance'
    const background = (): string | undefined => resolveRenderRequest(source, { style: name }).appearance.colors.bg
    let unregister = registerStyle({ name, colors: { bg: '#123456', fg: '#ffffff' } })
    try {
      expect(background()).toBe('#123456')
      unregister()
      unregister = registerStyle({ name, colors: { bg: '#654321', fg: '#ffffff' } })
      expect(background()).toBe('#654321')
    } finally {
      unregister()
    }
    const original = getFamily('flowchart')!
    const restore = replaceFamilyForTest('flowchart', { ...original, normalizeRequest: context => ({ ...original.normalizeRequest!(context), familyConfig: { replaced: true } }) })
    try {
      expect(resolveRenderRequest(source).familyConfig).toEqual({ replaced: true })
    } finally {
      restore()
    }
    expect(resolveRenderRequest(source).familyConfig).toBeUndefined()
  })

  test('a family shares one appearance among sources without configuration, and only those', () => {
    const plain = resolveRenderRequest('flowchart LR\n  Shared --> Appearance')
    expect(resolveRenderRequest('flowchart TD\n  Other --> Diagram').appearance).toBe(plain.appearance)
    const titled = resolveRenderRequest('---\ntitle: Own\nflowchart:\n  nodeSpacing: 90\n---\nflowchart LR\n  Shared --> Appearance')
    expect(titled.renderOptions.nodeSpacing).toBe(90)
    expect(resolveRenderRequest('flowchart LR\n  Back --> Again').renderOptions).toBe(plain.renderOptions)
    // Every built-in family, its second example resolved after its first: what
    // it received is what resolving its own source alone gives.
    for (const { id, example, editorExample } of BUILTIN_FAMILY_METADATA) {
      resolveRenderRequest(example)
      const request = resolveRenderRequest(editorExample)
      const direct = resolveAppearance({ family: resolvedRenderExecutionPlanOf(request).family, source: request.source, options: {} })
      expect({ id, digest: request.appearance.digest, familyConfig: request.familyConfig, renderOptions: request.renderOptions })
        .toEqual({ id, digest: direct.appearance.digest, familyConfig: direct.familyConfig, renderOptions: direct.renderOptions })
    }
  })

  test('reused admitted request data keeps every digest value and bound of a full walk', () => {
    // A cached capability decision is admitted once and later charged by its
    // recorded totals. A fresh deep copy takes the full walk: both must agree
    // on the digest and on the exact error at every bound.
    const decision = resolveRenderRequest(SOURCE, {}, 'svg').capabilityDecision
    const fresh = structuredClone(decision)
    const outcome = (value: unknown): string => { try { return renderContractDigest(value) } catch (error) { return `error: ${(error as Error).message}` } }
    const nest = (depth: number, leaf: unknown): unknown => depth === 0 ? leaf : { a: nest(depth - 1, leaf) }
    for (let depth = 55; depth <= 66; depth++) expect({ depth, reused: outcome(nest(depth, decision)) }).toEqual({ depth, reused: outcome(nest(depth, fresh)) })
    const largest = (fits: (size: number) => boolean, high: number): number => {
      let low = 0
      while (low < high) { const mid = Math.ceil((low + high) / 2); if (fits(mid)) low = mid; else high = mid - 1 }
      return low
    }
    const padded = (size: number, leaf: unknown) => ({ pad: 'x'.repeat(size), leaf })
    const chars = largest(size => !outcome(padded(size, fresh)).startsWith('error'), 2_000_000)
    for (const size of [chars, chars + 1]) expect({ size, reused: outcome(padded(size, decision)) }).toEqual({ size, reused: outcome(padded(size, fresh)) })
    expect(outcome(padded(chars + 1, fresh))).toStartWith('error')
    const repeated = (count: number, leaf: unknown) => Array.from({ length: Math.ceil(count / 100) }, (_, chunk) => Array.from({ length: Math.min(100, count - chunk * 100) }, () => leaf))
    const nodes = largest(count => !outcome(repeated(count, fresh)).startsWith('error'), 20_000)
    for (const count of [nodes, nodes + 1]) expect({ count, reused: outcome(repeated(count, decision)) }).toEqual({ count, reused: outcome(repeated(count, fresh)) })
    expect(outcome(repeated(nodes + 1, fresh))).toStartWith('error')
  })

  test('the public render-option schema is closed and exposes shared options', () => {
    const schema = sharedRenderOptionsJsonSchema() as { additionalProperties: boolean; properties: Record<string, unknown> }
    expect(schema.additionalProperties).toBe(false)
    expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(['style', 'mermaidConfig', 'security', 'idPrefix']))
  })

  test('appearance-changing family-scoped options affect exactly their applicable families', () => {
    // The descriptor is the applicability authority; this checks it against
    // what these drawing options do: a listed family must draw differently,
    // and an unlisted one must draw identically. Backend-only ELK selection
    // now names the default producer; its applicability and decision metadata
    // are checked separately, without requiring a geometry change.
    // Shadow is one stylesheet rule for every family; it draws only where its
    // selectors match an element.
    const shadowReachesAnElement = (drawn: string): boolean => {
      const selectors = /([^{}]*)\{\s*filter:\s*url\(#bm-shadow\)/.exec(drawn)?.[1] ?? ''
      const body = drawn.replace(/<style>[\s\S]*?<\/style>/, '')
      return selectors.split(',').map(selector => selector.trim().replace(/^\.am-scope\s+/, '')).some(selector => {
        const match = /^\.([\w-]+)(?:\[([\w-]+)="([^"]*)"\])?$/.exec(selector)
        if (!match) return false
        const [, cls, attr, attrValue] = match
        return [...body.matchAll(/<[a-z]+\b[^>]*\sclass="([^"]*)"[^>]*>/g)].some(([tag, classes]) =>
          classes!.split(/\s+/).includes(cls!) && (!attr || tag.includes(`${attr}="${attrValue}"`)))
      })
    }
    // The style scope token and generated ids digest the options themselves;
    // only what the option draws counts as a change.
    const svg = (source: string, options: RenderOptions) => renderMermaidSVGWithReceipt(source, options).svg
      .replace(/\bam-[a-z0-9]+\b/g, 'am-scope').replace(/\b([a-z]+)-[a-z0-9]{6}-(title|desc)\b/g, '$1-id-$2')
    const mismatches: string[] = []
    for (const field of SHARED_RENDER_OPTION_FIELDS) {
      if (field === 'graphLayout') continue
      const descriptor = SHARED_RENDER_OPTION_FIELD_DESCRIPTORS[field]
      if (!('applicableBuiltinFamilies' in descriptor)) continue
      const applicable: readonly DiagramKind[] = descriptor.applicableBuiltinFamilies
      for (const family of BUILTIN_FAMILY_METADATA) {
        const probe = OPTION_EFFECT_PROBES[`${field}/${family.id}`] ?? {}
        const source = probe.source ?? family.example
        const value = 'value' in probe ? probe.value : FAMILY_SCOPED_OPTION_VALUES[field as keyof typeof FAMILY_SCOPED_OPTION_VALUES]
        const changed = field === 'shadow' ? shadowReachesAnElement(svg(source, { shadow: true })) : svg(source, { [field]: value } as RenderOptions) !== svg(source, {})
        if (changed !== applicable.includes(family.id)) mismatches.push(`${field}/${family.id}: ${changed ? 'changes output but is not listed' : 'listed but changes nothing'}`)
      }
    }
    expect(mismatches).toEqual([])
  }, 120_000)

  test('editing an exported schema cannot change runtime admission or later exports', () => {
    const exported = sharedRenderOptionsJsonSchema() as {
      properties: { padding: { minimum: number } }
      $defs: { jsonValue: { anyOf: unknown[] } }
    }
    exported.properties.padding.minimum = -100
    exported.$defs.jsonValue.anyOf.length = 0

    expect(validateSerializableRenderOptions({ padding: -1 })).toEqual([
      expect.stringContaining('non-negative'),
    ])
    expect(validateSerializableRenderOptions({
      mermaidConfig: { c4: { personFontSize: 13 }, themeVariables: { primaryColor: '#123456' } },
    })).toEqual([])
    const fresh = sharedRenderOptionsJsonSchema() as typeof exported
    expect(fresh.properties.padding.minimum).toBe(0)
    expect(fresh.$defs.jsonValue.anyOf).toHaveLength(6)
  })

  test('family-limited options publish one applicability authority and diagnose unsupported built-ins', () => {
    const schema = sharedRenderOptionsJsonSchema() as {
      properties: Record<string, Record<string, unknown>>
    }
    const scopedFields = SHARED_RENDER_OPTION_FIELDS.filter(field => 'applicableBuiltinFamilies' in SHARED_RENDER_OPTION_FIELD_DESCRIPTORS[field])
    expect(scopedFields.filter(field => !(field in FAMILY_SCOPED_OPTION_VALUES)), 'scoped options without a probe value').toEqual([])

    for (const field of SHARED_RENDER_OPTION_FIELDS) {
      const descriptor = SHARED_RENDER_OPTION_FIELD_DESCRIPTORS[field]
      if (!('applicableBuiltinFamilies' in descriptor)) {
        expect(schema.properties[field]).not.toHaveProperty('x-agentic-mermaid-applicable-builtin-families')
        continue
      }
      const applicable: readonly DiagramKind[] = descriptor.applicableBuiltinFamilies
      const scopedField = field as keyof typeof FAMILY_SCOPED_OPTION_VALUES
      expect(Object.isFrozen(applicable), field).toBe(true)
      expect(new Set(applicable).size, field).toBe(applicable.length)
      expect(
        applicable.every(id => BUILTIN_FAMILY_METADATA.some(family => family.id === id)),
        field,
      ).toBe(true)
      expect(schema.properties[field]?.['x-agentic-mermaid-applicable-builtin-families'], field).toEqual([...applicable])
      const applicability = applicable.length === 0 ? 'No built-in family currently consumes this option.' : `Applicable built-in families: ${applicable.join(', ')}.`

      for (const family of BUILTIN_FAMILY_METADATA) {
        const request = resolveRenderRequest(family.example, {
          [field]: FAMILY_SCOPED_OPTION_VALUES[scopedField],
        } as RenderOptions)
        const diagnostics = (receiptOf(request).diagnostics ?? []).filter(diagnostic => diagnostic.code === 'RENDER_OPTION_NOT_APPLICABLE' && diagnostic.feature === `render-option:${field}`)
        if (applicable.includes(family.id)) {
          expect(diagnostics, `${field}/${family.id}`).toEqual([])
          expect(request.resolutionDiagnostics, `${field}/${family.id}`).toBeUndefined()
          continue
        }
        expect(diagnostics, `${field}/${family.id}`).toEqual([
          {
            code: 'RENDER_OPTION_NOT_APPLICABLE',
            feature: `render-option:${field}`,
            message: `Render option "${field}" does not apply to built-in Mermaid family "${family.id}". ${applicability}`,
          },
        ])
        expect(Object.isFrozen(request.resolutionDiagnostics), `${field}/${family.id}`).toBe(true)
        expect(Object.isFrozen(request.resolutionDiagnostics?.[0]), `${field}/${family.id}`).toBe(true)
      }
    }
  })

  test('idPrefix schema and runtime admission enforce the same SVG-id alphabet', () => {
    const schema = sharedRenderOptionsJsonSchema() as { properties: { idPrefix: { pattern?: string } } }
    expect(schema.properties.idPrefix.pattern).toBe('^[A-Za-z0-9_.:-]+$')
    expect(validateSerializableRenderOptions({ idPrefix: '' })).toEqual([expect.stringContaining('non-empty')])
    expect(validateSerializableRenderOptions({ idPrefix: 'diagram_1.2:-' })).toEqual([])
    expect(validateSerializableRenderOptions({ idPrefix: 'bad" onload="x-' })).toEqual([expect.stringContaining('ASCII letters, digits, underscore, hyphen, dot, and colon')])
  })

  test('geometry schemas reject impossible shared and architecture metrics at admission', () => {
    for (const options of [{ padding: -1 }, { nodeSpacing: -1 }, { layerSpacing: -1 }, { componentSpacing: -1 }, { wrappingWidth: 0 }, { timeline: { maxWidth: 0 } }]) {
      expect(validateSerializableRenderOptions(options).join(' '), JSON.stringify(options)).toMatch(/non-negative|positive|greater than 0/)
    }
    // Padding and spacing stop at the largest extent a Scene can hold.
    for (const field of ['padding', 'nodeSpacing', 'layerSpacing']) {
      expect(validateSerializableRenderOptions({ [field]: 1_000_000 }), field).toEqual([])
      expect(validateSerializableRenderOptions({ [field]: 1_000_001 }), field).toEqual([`render option "${field}" must be a non-negative finite number no greater than 1000000`])
    }

    expect(
      validateSerializableRenderOptions({
        architecture: { visual: { groupHeaderHeight: 28 } },
      }),
    ).toEqual([])
    expect(
      validateSerializableRenderOptions({
        architecture: {
          visual: { serviceCornerRadius: -1 },
        },
      }).join(' '),
    ).toMatch(/at least 0/)
    expect(
      validateSerializableRenderOptions({
        architecture: {
          visual: { groupFontWeight: 1_001 },
        },
      }).join(' '),
    ).toMatch(/at most 1000/)
    expect(
      validateSerializableRenderOptions({
        architecture: {
          visual: {
            ...DEFAULT_ARCHITECTURE_VISUAL,
            junctionOuterRadius: 4,
            junctionInnerRadius: 5,
          },
        },
      }).join(' '),
    ).toMatch(/must not exceed junctionOuterRadius/)
  })

  test('output descriptors publish CLI aliases and transport availability', () => {
    expect(CLI_RENDER_FORMATS).toEqual(['svg', 'ascii', 'unicode', 'png', 'layout'])
    const html = RENDER_OUTPUT_DESCRIPTORS.find(descriptor => descriptor.id === 'html')!
    const layout = RENDER_OUTPUT_DESCRIPTORS.find(descriptor => descriptor.id === 'layout')!
    expect(html.transports.library).toMatchObject({ availability: 'projected', entrypoint: 'renderMermaidASCII' })
    expect(html.transports.cli).toMatchObject({ availability: 'unavailable', entrypoint: 'none' })
    expect(typeof html.transports.cli.reason).toBe('string')
    expect(html.transports.codeMode).toMatchObject({ availability: 'projected', method: 'renderMermaidASCIIWithReceipt' })
    expect(html.transports.hostedMcp).toMatchObject({ availability: 'indirect', entrypoint: 'execute' })
    expect(html.transports.editor).toMatchObject({ availability: 'unavailable', entrypoint: 'none' })
    expect(html.transports.website).toMatchObject({ availability: 'unavailable', entrypoint: 'none' })
    expect(layout.transports.cli).toMatchObject({ availability: 'direct', format: 'layout' })
    expect(layout.transports.codeMode).toMatchObject({ availability: 'direct', method: 'layoutMermaidWithReceipt' })
    expect(layout.transports.localMcp).toMatchObject({ availability: 'indirect', entrypoint: 'execute' })

  })

  test('every direct render tool exposes the canonical shared option schema', () => {
    const expected = [...SHARED_RENDER_OPTION_FIELDS]
    for (const tool of [...HOSTED_TOOLS, ...LOCAL_TOOLS].filter(tool => tool.name === 'render_svg' || tool.name === 'render_ascii' || tool.name === 'render_png')) {
      const properties = tool.inputSchema.properties as Record<string, { properties?: Record<string, unknown> }>
      expect(Object.keys(properties.options?.properties ?? {}), tool.name).toEqual(expected)
    }
  })

  test('MCP render schemas expose shared fields only through canonical nested options', () => {
    // The public projection carries the StyleSpec definitions its $refs name.
    const { $defs: styleDefinitions, ...styleProjection } = styleInputJsonSchema() as Record<string, unknown>
    expect(styleProjection).toEqual(SHARED_RENDER_OPTION_FIELD_DESCRIPTORS.style.schema)
    expect(Object.keys(styleDefinitions as object)).toContain('styleSpec')
    for (const tool of [...HOSTED_TOOLS, ...LOCAL_TOOLS].filter(tool => tool.name === 'render_svg' || tool.name === 'render_png')) {
      const properties = tool.inputSchema.properties as Record<string, Record<string, unknown>>
      expect(properties.options, `${tool.name}.options`).toBeDefined()
      for (const field of ['bg', 'fg', 'style', 'seed']) expect(properties[field], `${tool.name}.${field}`).toBeUndefined()
    }
    expect(projectMcpRenderOptions({ options: { bg: '#ffffff', fg: '#111111', seed: 1, mergeEdges: false } })).toEqual({
      bg: '#ffffff',
      fg: '#111111',
      seed: 1,
      mergeEdges: false,
    })
  })

  test.each([
    { name: 'valid first field', bg: '#123456', nullOptions: false, containerChanges: false, error: undefined },
    { name: 'invalid first field', bg: 'url(https://invalid.example/first)', nullOptions: false, containerChanges: false, error: 'render option "bg" must be a safe, non-fetching CSS paint' },
    { name: 'valid first container', bg: '#123456', nullOptions: false, containerChanges: true, error: undefined },
    { name: 'invalid first container', bg: '#123456', nullOptions: true, containerChanges: true, error: 'render options must be a plain JSON object' },
  ])('MCP projection validates captured values: $name', ({ bg, nullOptions, containerChanges, error }) => {
    let reads = 0
    const options = Object.defineProperty({}, 'bg', {
      enumerable: true,
      get() { return ++reads === 1 ? bg : bg.startsWith('url(') ? '#abcdef' : 'url(https://invalid.example/changed)' },
    })
    let optionReads = 0
    const args = Object.defineProperty({}, 'options', {
      get() {
        optionReads++
        if (!containerChanges) return options
        return optionReads === 1 ? (nullOptions ? null : options) : (nullOptions ? options : null)
      },
    })
    if (error) {
      expect(() => projectMcpRenderOptions(args)).toThrow(error)
    } else {
      const projected = projectMcpRenderOptions(args)
      expect(projected).toEqual({ bg })
      expect(resolveRenderRequest(SOURCE, projected).appearance.colors.bg).toBe(bg)
    }
    expect({ optionReads, valueReads: reads }).toEqual({ optionReads: 1, valueReads: nullOptions ? 0 : 1 })
  })

  test('one appearance receipt survives graphical and terminal output choices', () => {
    const options = { style: ['hand-drawn', { colors: { accent: '#005fcc' } }], seed: 4 }
    const svg = resolveRenderRequest(SOURCE, options, 'svg')
    const png = resolveRenderRequest(SOURCE, options, 'png', { scale: 2 })
    const terminal = resolveRenderRequest(SOURCE, options, 'unicode', { colorMode: 'none' })
    expect(svg.appearance.digest).toBe(png.appearance.digest)
    expect(svg.appearance.digest).toBe(terminal.appearance.digest)
    expect(new Set([svg.requestDigest, png.requestDigest, terminal.requestDigest]).size).toBe(3)
    expect(Object.isFrozen(svg)).toBe(true)
    expect(Object.isFrozen(svg.appearance)).toBe(true)
    expect(Object.isFrozen(svg.renderOptions)).toBe(true)
  })

  test('removed Style aliases fail instead of producing compatibility diagnostics', () => {
    expect(() => renderMermaidSVGWithReceipt(SOURCE, { style: 'default' })).toThrow('Unknown style "default"')
  })

  test('appearance is a pure projection and family code receives one explicit resolved context', () => {
    const options = Object.freeze({ style: 'accessible-high-contrast' as const, seed: 4 })
    const request = resolveRenderRequest(SOURCE, options, 'svg')
    const family = resolvedRenderExecutionPlanOf(request).family
    const direct = resolveAppearance({
      family,
      source: request.source,
      options,
      style: request.appearance.style,
      styleFace: request.appearance.face,
    })
    expect(direct.appearance.digest).toBe(request.appearance.digest)
    expect(direct.renderOptions).toEqual(request.renderOptions)
    expect(options).toEqual({ style: 'accessible-high-contrast', seed: 4 })

    const context = resolvedFamilyRenderContextOf(request)
    expect(context).toEqual({
      renderOptions: request.renderOptions,
      styleFace: request.appearance.face,
      paintBackendId: 'backend:default',
    })
    expect(Object.isFrozen(context)).toBe(true)
    expect(Object.getOwnPropertySymbols(request.renderOptions)).toEqual([])
  })

  test('family appearance and config are resolved once and retain cross-output receipt parity', () => {
    const source = `---
config:
  themeVariables:
    xyChart:
      backgroundColor: "#123456"
  xyChart:
    width: 640
---
xychart-beta
  x-axis [a, b]
  y-axis 0 --> 5
  bar [1, 2]`
    const requests = (['svg', 'png', 'unicode', 'layout'] as const).map(output => resolveRenderRequest(source, {}, output))

    expect(new Set(requests.map(request => request.sharedRequestDigest)).size).toBe(1)
    expect(new Set(requests.map(request => request.appearance.digest)).size).toBe(1)
    for (const request of requests) {
      expect(request.appearance.colors.bg).toBe('#123456')
      expect(request.appearance.family).toEqual({ theme: { backgroundColor: '#123456' } })
      expect(request.familyConfig).toEqual({ config: { width: 640 } })
      expect(Object.isFrozen(request.appearance.family)).toBe(true)
      expect(Object.isFrozen(request.familyConfig)).toBe(true)
    }
    expect(resolveRenderRequest(source, { bg: '#abcdef' }, 'svg').appearance.colors.bg).toBe('#abcdef')
  })

  test('entity normalization and Mermaid theme safety are shared across outputs', () => {
    const encoded = 'flowchart LR\n  A[Tom &amp; Jerry] --> B'
    const options = { mermaidConfig: { themeVariables: { primaryTextColor: '#123456' } } }
    const svg = resolveRenderRequest(encoded, options, 'svg')
    const layout = resolveRenderRequest(encoded, options, 'layout')
    const terminal = resolveRenderRequest(encoded, options, 'unicode')
    expect(svg.source.text).toContain('Tom & Jerry')
    expect(svg.source.originalText).toBe(encoded)
    expect(svg.sharedRequestDigest).toBe(layout.sharedRequestDigest)
    expect(svg.sharedRequestDigest).toBe(terminal.sharedRequestDigest)
    expect(svg.appearance.digest).toBe(terminal.appearance.digest)
    expect(svg.appearance.colors.fg).toBe('#123456')
    const raw = resolveRenderRequest(encoded.replace('&amp;', '&'), options, 'svg')
    expect(raw.source.text).toBe(svg.source.text)
    expect(raw.source.originalText).not.toBe(svg.source.originalText)
    expect(raw.sharedRequestDigest).not.toBe(svg.sharedRequestDigest)
    const invalid = { mermaidConfig: { themeVariables: { primaryTextColor: 'url(https://evil.invalid/x)' } } }
    for (const output of ['svg', 'layout', 'unicode'] as const) {
      expect(() => resolveRenderRequest(encoded, invalid, output))
        .toThrow('themeVariables.primaryTextColor: "url(https://evil.invalid/x)" is not a CSS color')
    }
  })

  test('advanced adapters reject null, functions, prototype keys, and unknown fields', () => {
    expect(validateSerializableRenderOptions({ style: null })).toContain('render option "style" must be omitted instead of null')
    expect(validateSerializableRenderOptions({ nope: true })).toContain('unknown render option "nope"')
    expect(validateSerializableRenderOptions({ mermaidConfig: { value: () => 1 } }).length).toBeGreaterThan(0)
    const hostile = JSON.parse('{"mermaidConfig":{"__proto__":{"polluted":true}}}')
    expect(validateSerializableRenderOptions(hostile).length).toBeGreaterThan(0)
    expect(validateSerializableRenderOptions({ backendPolicy: { selected: 'backend:probe' } })).toContain('unknown render option "backendPolicy"')
    for (const tool of [...HOSTED_TOOLS, ...LOCAL_TOOLS]) {
      expect(JSON.stringify(tool.inputSchema), tool.name).not.toContain('backendPolicy')
    }
  })

  test('recursive Mermaid JSON admits finite values and repeated shared subtrees', () => {
    fc.assert(fc.property(recursiveConfigJson, value => {
      expect(validateSerializableRenderOptions({ mermaidConfig: { extensionData: { first: value, second: value } } })).toEqual([])
    }), fcParameters({ numRuns: 2_000 }))
  })

  test('recursive Mermaid JSON rejection identifies an injected non-JSON leaf', () => {
    const invalidLeaf = fc.constantFrom(
      { value: undefined, message: 'must be a JSON value, not undefined' },
      { value: () => true, message: 'must be a JSON value, not function' },
      { value: Symbol('invalid'), message: 'must be a JSON value, not symbol' },
      { value: 1n, message: 'must be a JSON value, not bigint' },
      { value: Number.NaN, message: 'must be a finite number' },
      { value: Number.POSITIVE_INFINITY, message: 'must be a finite number' },
      { value: Number.NEGATIVE_INFINITY, message: 'must be a finite number' },
    )
    fc.assert(fc.property(fc.array(recursiveConfigJson), invalidLeaf, (siblings, invalid) => {
      const options = { mermaidConfig: { extensionData: [...siblings, { badLeaf: invalid.value }] } }
      expect(validateSerializableRenderOptions(options)).toEqual([
        `render option "mermaidConfig.extensionData[${siblings.length}].badLeaf" ${invalid.message}`,
      ])
    }), fcParameters({ numRuns: 2_000 }))
  })

  test.each([
    ['contrast lower bound', { kind: 'contrast', action: 'error', minimum: 0.5 }, '"constraints[0].minimum" must be between 1 and 21'],
    ['contrast upper bound', { kind: 'contrast', action: 'warn', minimum: 22 }, '"constraints[0].minimum" must be between 1 and 21'],
    ['accent-area lower bound', { kind: 'accent-area', action: 'error', maxFraction: -0.1 }, '"constraints[0].maxFraction" must be between 0 and 1'],
    ['accent-area upper bound', { kind: 'accent-area', action: 'warn', maxFraction: 1.1 }, '"constraints[0].maxFraction" must be between 0 and 1'],
    ['mono-role domain', { kind: 'mono-role', action: 'error', role: 'not-a-role' }, '"constraints[0].role" must be a registered built-in SceneRole'],
    ['required mono-role field', { kind: 'mono-role', action: 'warn' }, '"constraints[0].role" is required for mono-role'],
    ['constraint action', { kind: 'contrast', action: 'repair' }, '"constraints[0].action" must be one of warn | error'],
    ['constraint kind', { kind: 'unknown', action: 'error' }, '"constraints[0].kind" must be one of contrast | accent-area | mono-role'],
  ])('style constraint diagnostics identify %s in inline and stacked input', (_name, constraint, diagnostic) => {
    const spec = { constraints: [constraint] }
    for (const style of [spec, ['hand-drawn', spec]]) {
      expect(validateSerializableRenderOptions({ style })).toEqual([
        `render option "style" is invalid: Invalid style spec: ${diagnostic}`,
      ])
    }
  })

  test.each([
    { kind: 'contrast', minimum: 1 },
    { kind: 'contrast', minimum: 21 },
    { kind: 'contrast' },
    { kind: 'accent-area', maxFraction: 0 },
    { kind: 'accent-area', maxFraction: 1 },
    { kind: 'mono-role', role: 'node' },
    { kind: 'mono-role', role: 'edge' },
  ])('style constraints admit valid limits and roles: %j', constraint => {
    for (const action of ['warn', 'error']) {
      const spec = { constraints: [{ ...constraint, action }] }
      for (const style of [spec, ['hand-drawn', spec]]) {
        expect(validateSerializableRenderOptions({ style })).toEqual([])
      }
    }
  })

  test('output security rejects active content in every mode and strict rejects external references', () => {
    const unsafe = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><image href="https://evil.invalid/x"/><rect onclick="x()" style="fill:url(javascript:boom)"/></svg>'
    expect(() => applyOutputSecurityPolicy(unsafe, 'default')).toThrow('rejected active content')
    expect(() => applyOutputSecurityPolicy(unsafe, 'strict')).toThrow('rejected active content')
    expect(() => applyOutputSecurityPolicy('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.invalid/x"/></svg>', 'strict')).toThrow('strict verification failed')
    expect(() => applyOutputSecurityPolicy('<svg><g></svg>', 'strict')).toThrow('invalid SVG document envelope')
    expect(() => applyOutputSecurityPolicy('<svg xmlns="http://www.w3.org/2000/svg"><script><script>x</script></script><rect/></svg>', 'strict')).toThrow('rejected active content')
  })

  test('output-security decisions remain visible in the artifact receipt', () => {
    const defaultArtifact = renderMermaidSVGWithReceipt(SOURCE)
    expect(defaultArtifact.receipt.diagnostics).toEqual([])
    const importingArtifact = renderMermaidSVGWithReceipt(SOURCE, { embedFontImport: true })
    expect(importingArtifact.receipt.diagnostics).toContainEqual(expect.objectContaining({ code: 'EXTERNAL_REFERENCE' }))
    const strictArtifact = renderMermaidSVGWithReceipt(SOURCE, { security: 'strict' })
    expect(strictArtifact.receipt.diagnostics).toEqual([])
    expect(verifyNoExternalRefs(strictArtifact.svg).ok).toBe(true)
  })

  test('terminal auto mode honors TTY disable signals before color hints', () => {
    expect(detectColorMode({ isTTY: false, env: { COLORTERM: 'truecolor' } })).toBe('none')
    expect(detectColorMode({ isTTY: true, env: { TERM: 'dumb', COLORTERM: 'truecolor' } })).toBe('none')
    expect(detectColorMode({ isTTY: true, env: { TERM: 'xterm-256color', NO_COLOR: '' } })).toBe('none')
    expect(detectColorMode({ isTTY: true, env: { TERM: 'xterm-256color' } })).toBe('ansi256')
    expect(detectColorMode({ browser: true })).toBe('html')
  })

  test('terminal projection carries the graphical palette and names losses', () => {
    const request = resolveRenderRequest(SOURCE, { style: 'hand-drawn' }, 'unicode')
    const terminal = projectTerminalStyle(request, 'none')
    expect(terminal.theme.bg).toBe(request.appearance.colors.bg)
    expect(terminal.semanticFallbacks).toEqual(['labels', 'symbols', 'markers', 'line-patterns'])
    expect(terminal.diagnostics.map(diagnostic => diagnostic.code)).toContain('TERMINAL_STROKE_CHARACTER_PROJECTED')
    const observed: string[] = []
    expect(renderMermaidASCII(SOURCE, { style: 'hand-drawn', colorMode: 'none', onProjectionDiagnostic: d => observed.push(d.code) })).toContain('Start')
    expect(observed).toContain('TERMINAL_STROKE_CHARACTER_PROJECTED')
  })

  test('terminal receipts diagnose rendered treatments, role paints, and explicit elevation', () => {
    const rendered = renderMermaidASCIIWithReceipt(SOURCE, {
      style: 'risograph',
      shadow: true,
      colorMode: 'none',
    })
    const diagnostics = rendered.receipt.diagnostics ?? []
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'TERMINAL_FILL_PROJECTED',
        feature: 'fill-treatment',
      }),
    )
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'TERMINAL_ROLE_PAINT_PROJECTED',
        feature: 'role-paint',
      }),
    )
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'TERMINAL_ELEVATION_PROJECTED',
        feature: 'elevation',
      }),
    )
    expect(rendered.receipt.diagnostics).toEqual(rendered.terminalStyle.diagnostics)
  })

  test('terminal projection diagnoses private role-surface paint without a product Style fixture', () => {
    const request = resolveRenderRequest(SOURCE, {}, 'unicode')
    const fixture = {
      ...request,
      appearance: {
        ...request.appearance,
        face: {
          node: { fillColor: 'var(--surface)' },
          group: { headerFillColor: 'var(--bg)' },
        },
      },
    }
    const diagnostics = projectTerminalStyle(fixture, 'none').diagnostics
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'TERMINAL_FILL_PROJECTED',
        feature: 'role-surface-fill',
      }),
    )
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'TERMINAL_ELEVATION_PROJECTED',
        feature: 'elevation',
      }),
    )
  })

  test('PNG declares one sRGB policy with cICP precedence and no conflicting ICC chunk', () => {
    const png = renderMermaidPNG(SOURCE, { scale: 0.25, bg: '#123456', security: 'strict' })
    const receipt = inspectPngColorProfile(png)
    expect(receipt.sRGBRenderingIntent).toBe(OUTPUT_COLOR_PROFILE.png.sRGBRenderingIntent)
    expect(receipt.cICP).toEqual([...OUTPUT_COLOR_PROFILE.png.cICP])
    expect(receipt.hasICC).toBe(false)
    expect(receipt.chunks.indexOf('cICP')).toBeLessThan(receipt.chunks.indexOf('IDAT'))
  })

  test('the universal source envelope accepts both compact and spaced accessibility syntax', () => {
    const compact = normalizeMermaidSource('flowchart LR\n  accTitle:Compact title\n  accDescr:Compact description\n  A --> B')
    const spaced = normalizeMermaidSource('flowchart LR\n  accTitle Spaced title\n  accDescr Spaced description\n  A --> B')
    expect(compact.accessibility).toEqual({ title: 'Compact title', descr: 'Compact description' })
    expect(spaced.accessibility).toEqual({ title: 'Spaced title', descr: 'Spaced description' })
  })

  // Mermaid 12.2.0 needs the colon, so it draws each of these words.
  test.each([
    ['flowchart TD\nA --> B\naccTitle --> C', 'accTitle'],
    ['flowchart TD\nA -->\naccDescr', 'accDescr'],
    ['swimlane-beta\nsubgraph L\naccTitle --> B\nend', 'accTitle'],
    ['agentflow-beta\nA[a] --> B[b]\naccTitle --> B', 'accTitle'],
    ['usecase-beta\nactor A\naccTitle --> A', 'accTitle'],
    ['erDiagram\naccTitle ||--|| C : x', 'accTitle'],
    ['stateDiagram-v2\naccDescr --> C', 'accDescr'],
    ['classDiagram\naccTitle <|-- C', 'accTitle'],
    ['sequenceDiagram\naccTitle ->> B: yo', 'accTitle'],
    ['timeline\naccDescr Sales : e', 'accDescr Sales'],
    ['journey\naccTitle Sales: 3: Me', 'accTitle Sales'],
    ['gantt\ndateFormat YYYY-MM-DD\naccTitle Sales :b, 2024-01-02, 1d', 'accTitle Sales'],
    ['quadrantChart\naccTitle Sales: [0.3, 0.4]', 'accTitle Sales'],
    ['block-beta\naccTitle Sales', 'accTitle'],
    ['mindmap\n  root\n    accTitle Sales', 'accTitle Sales'],
    ['kanban\n  Todo\n    accDescr Sales', 'accDescr Sales'],
    ['sankey-beta\naccTitle Sales,B,2', 'accTitle Sales'],
    ['treeView-beta\naccTitle Sales', 'accTitle Sales'],
    ['ishikawa-beta\nRoot\n  accDescr Sales', 'accDescr Sales'],
    // What each family's own reader takes, in its fuller spellings.
    ...['accTitle u--o| B : x', 'accTitle 1+--0+ B : x', 'accTitle many(0)--1 B : x'].map(line => [`erDiagram\n${line}`, 'accTitle']),
    ...['Sales(10)', 'Sales[]', '*Sales', 'Sales,Region'].map(name => [`erDiagram\nA {\naccTitle ${name}\n}`, name]), ['erDiagram\nA {\naccTitle Sales pk\n}', 'Sales'],
    ['sequenceDiagram\naccTitle Sales->>B: hi', 'accTitle Sales'], ['sequenceDiagram\naccTitle Sales -->> B: hi', 'accTitle Sales'],
    ['sequenceDiagram\nA->>B: a #59; accTitle x', 'a ; accTitle x'],
    ['sequenceDiagram\nparticipant A as Sales #59; accDescr Team\nA->>B: x', 'Sales ; accDescr Team'],
    ['block\naccTitle A[/"x"/]', 'accTitle'], ['block\naccTitle blockArrowId<["x"]>(right)', 'accTitle'],
    // A line of a class body is a member, with a colon or without.
    ['classDiagram\nclass A { +a\n  accTitle kept\n}', 'accTitle kept'], ['classDiagram\nclass A {\n  accTitle: String\n}', 'accTitle: String'],
    ['classDiagram\nnamespace N {\nclass A {\n  accDescr: String\n}\n}', 'accDescr: String'],
  ])('%j draws "%s" and gives it no other meaning', (source, name) => {
    const drawn = (text: string): string => renderMermaidSVG(text).replace(/<(title|desc)\b[^>]*>[^<]*<\/\1>/g, '').replace(/<[^>]*>/g, '')
    expect(drawn(source)).toContain(name)
    expect(verifyMermaid(source)).toMatchObject({ ok: true, warnings: [] })
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    expect(drawn(serializeMermaid(parsed.value))).toContain(name)
  })

  // Where the words make no statement of the family, they are the directive.
  test.each([
    ['flowchart TD\nA --> B\naccTitle Sales (2024), up', 3], ['swimlane-beta\nsubgraph L\nA --> B\nend\naccTitle Sales (2024), up', 5],
    ['agentflow-beta\nA[a] --> B[b]\naccTitle Sales (2024), up', 3], ['sequenceDiagram\nA->>B: hi\naccTitle Sales (2024), up', 3],
    ['sequenceDiagram; accTitle Sales (2024), up\nA->>B: hi', 1], ['classDiagram\nclass A\naccTitle Sales (2024), up', 3],
    ['stateDiagram-v2\nA --> B\naccTitle Sales (2024), up', 3], ['erDiagram\nA {\nint x\n}\naccTitle Sales (2024), up', 5],
    ['journey\nWake: 3: Me\naccTitle Sales (2024), up', 3], ['gantt\ndateFormat YYYY-MM-DD\na: 2024-01-01, 1d\naccTitle Sales (2024), up', 4],
    ['quadrantChart\nA: [0.3, 0.4]\naccTitle Sales (2024), up', 3], ['xychart-beta\nbar [1, 2]\naccTitle Sales (2024), up', 3],
    ['pie\n"a": 1\naccTitle Sales (2024), up', 3], ['C4Context\nPerson(a, "x")\naccTitle Sales (2024), up', 3],
    ['requirementDiagram\nrequirement r {\nid: 1\n}\naccTitle Sales (2024), up', 5], ['block\nA\naccTitle Sales (2024), up', 3],
    ['mindmap\n  root\n  accTitle Sales (2024), up', 3], ['kanban\n  Todo\n    a\n accTitle Sales (2024), up', 4],
    ['sankey-beta\nA,B,2\naccTitle Sales (2024), up', 3], ['usecase-beta\nactor A\naccTitle Sales (2024), up', 3],
    ['venn-beta\nset A\naccTitle Sales (2024), up', 3], ['wardley-beta\ncomponent A [0.5, 0.5]\naccTitle Sales (2024), up', 3],
    ['architecture-beta\nservice a(server)[A]\naccTitle Sales (2024), up', 3], ['gitGraph\ncommit\naccTitle Sales (2024), up', 3],
    // On the header line, as on a line of its own.
    ['journey accTitle Sales (2024), up\nsection S\nWake: 3: Me', 1], ['stateDiagram accTitle Sales (2024), up\nA --> B', 1],
    ['radar-beta accTitle Sales (2024), up\naxis A, B', 1], ['radar-beta\u2028accTitle Sales (2024), up\naxis A, B', 1],
    ['sequenceDiagram accTitle Sales (2024), up\nA->>B: hi', 1],
  ])('%j is titled by its last words, with a warning', (source, line) => {
    const verified = verifyMermaid(source)
    expect(verified.ok).toBe(true)
    expect(verified.warnings).toContainEqual(expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', syntax: 'accessibility_missing_colon', line }))
    expect(renderMermaidSVG(source)).toContain('>Sales (2024), up</title>')
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    expect(parsed.value.body.kind).not.toBe('opaque')
    const written = serializeMermaid(parsed.value)
    expect(verifyMermaid(written).warnings.filter(warning => 'syntax' in warning && warning.syntax === 'accessibility_missing_colon')).toEqual([])
    expect(renderMermaidSVG(written)).toContain('>Sales (2024), up</title>')
  })

  // Mermaid reads an accessibility line in mid-statement, and rejects it.
  // The name is kept: the writer declares it where no accessibility line is
  // read, so nothing is reported lost.
  test.each([
    ['flowchart TD\nA --> accDescr{x}', 'flowchart_accessibility_name'], ['flowchart TD\nA --> accTitle:::hot', 'flowchart_accessibility_name'],
    ['swimlane-beta\nsubgraph L\nA --> accDescr{x}\nend', 'flowchart_accessibility_name'], ['agentflow-beta\nA[a] --> accDescr{x}', 'agentflow_accessibility_name'],
    ['classDiagram\nB -- accTitle : go', 'class_accessibility_name'], ['stateDiagram-v2\nA --> accTitle:::hot', 'state_accessibility_endpoint'],
    ['quadrantChart\na accTitle: [0.1, 0.2]', 'quadrant_accessibility_name'],
    // Where Mermaid's lexer starts a new word before it.
    ['flowchart TD\nA --> éaccDescr{x}', 'flowchart_accessibility_name'], ['flowchart TD\nA --> 1accTitle:::hot', 'flowchart_accessibility_name'],
    ['classDiagram\nB -- éaccTitle : go', 'class_accessibility_name'], ['classDiagram\nB -- x-accTitle : go', 'class_accessibility_name'],
    ['quadrantChart\nx1accTitle: [0.1, 0.2]', 'quadrant_accessibility_name'],
    // A character reference is content: in a bare ER name, or in a Flowchart
    // id the `;` after it makes an entity code of for Mermaid.
    ['erDiagram\n&#65; ||--o{ B : x\nB ||--o{ C : y', 'er_name_reference'],
    ['flowchart LR\n&#32;A-->B', 'flowchart_non_letter_id'], ['flowchart LR\nA#1;B-->C', 'flowchart_non_letter_id'],
  ])('%j is drawn and reported', (source, syntax) => {
    expect(verifyMermaid(source)).toMatchObject({ ok: true, warnings: expect.arrayContaining([expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', syntax })]) })
    expect(verifyMermaid(source).warnings.filter(warning => warning.code === 'CONTENT_DROPPED_ON_ROUNDTRIP')).toEqual([])
  })

  // A named reference's `;` where Mermaid's lexer reads it as syntax, judged
  // on the statement as written. The text shows what it names, and the
  // writer's numeric spelling of it loses nothing.
  test.each([
    ['classDiagram\n  A --> B : uses &lt;T&gt;', 'class_relation_label_named_reference'],
    ['quadrantChart\n  quadrant-1 A &amp; B', 'quadrant_unquoted_text'], ['quadrantChart\n  x-axis A &amp; B --> C', 'quadrant_unquoted_text'],
    ['quadrantChart\n  P &lt;1&gt;: [0.3, 0.4]', 'quadrant_unquoted_text'], ['quadrantChart\n  quadrant-2 caf&eacute;', 'quadrant_unquoted_text'],
  ])('%j is drawn and reported, and nothing is lost', (source, syntax) => {
    const verified = verifyMermaid(source)
    expect(verified.warnings.map(warning => warning.code === 'UNSUPPORTED_SYNTAX' ? warning.syntax : warning.code)).toEqual([syntax])
    expect(verified.ok).toBe(true)
  })

  test.each([
    'flowchart TD\nA --> B["accDescr{x}"]', 'flowchart TD\nA -->|accTitle: x| B', 'flowchart TD\nA --> accTitle',
    'classDiagram\nB -- `accTitle` : go', 'quadrantChart\ntitle accTitle: x\nA: [0.1, 0.2]',
    'classDiagram\nclass A {\n  accTitle kept\n}', 'erDiagram\nA {\n  accTitle x\n}',
    'flowchart TD\nA --> x1accTitle:::hot', 'flowchart TD\nA --> x/accTitle:::hot', 'classDiagram\nB -- 1accTitle : go', 'quadrantChart\nxaccTitle: [0.1, 0.2]',
    'classDiagram\n  A --> B : uses &#60;T&#62;', 'quadrantChart\n  quadrant-1 A &#38; B', 'quadrantChart\n  "P &lt;1&gt;": [0.3, 0.4]',
  ])('%j has nothing to report', source => {
    expect(verifyMermaid(source)).toMatchObject({ ok: true, warnings: [] })
  })

  // The raw text holds an entity ER's reader refuses; the render reads it decoded.
  test.each([
    ['erDiagram\nA {\n  string x "first\naccTitle y"\n}\nENTITY-B {\n  int n "tab&#9;here"\n}', 'ENTITY-B'],
    ['erDiagram\nA {\n  int n "c&#9;d"\n}\naccTitle ||--o{ ENTITY-B : has', 'ENTITY-B'],
  ])('an entity refused in one line of %j loses no other', (source, entity) => {
    const svg = renderMermaidSVG(source)
    expect(svg).toContain(`>${entity}<`)
    expect(svg).not.toMatch(/<title id=/)
  })

  test('a class keeps its accTitle member beside the diagram title through a rewrite', () => {
    const parsed = parseRegisteredMermaid('classDiagram\nclass A {\n  accTitle: String\n  accDescr {\n    About A\n  }\n  +a\n}\naccTitle: Real title')
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    for (const svg of [renderMermaidSVG(parsed.value), renderMermaidSVG(serializeMermaid(parsed.value))]) {
      expect(svg).toContain('>Real title</title>')
      expect(svg).toContain('>About A</desc>')
      expect(svg.replace(/<[^>]*>/g, '')).toContain('accTitle: String')
    }
  })

  test.each([
    ['sequenceDiagram\n%% TODO; accTitle later\nA->>B: hi', '%% TODO; accTitle later'], ['sequenceDiagram\naccTitle ->> B: hi; C->>D: yo', 'C->>D: yo'],
  ])('%j keeps its statement "%s"', (source, statement) => {
    expect(verifyMermaid(source)).toMatchObject({ ok: true, warnings: [] })
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    expect(serializeMermaid(parsed.value).split('\n').map(line => line.trim())).toContain(statement)
  })

  test.each(['accDescr is short', 'accDescr: is short', 'accTitle Later and more'])('a C4 argument that runs on to "%s" is only its text', line => {
    const source = `C4Context\nPerson(a, "Alice", "one\n${line}")`
    expect(renderMermaidSVG(source)).not.toMatch(/<desc|<title[^>]*>(?:is|Later)/)
    expect(verifyMermaid(source).warnings.filter(warning => 'syntax' in warning && warning.syntax === 'accessibility_missing_colon')).toEqual([])
  })
})
