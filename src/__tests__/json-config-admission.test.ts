import { describe, expect, test } from 'bun:test'
import { type ExternalFamilyId, parseRegisteredMermaid, registerFamily } from '../agent/index.ts'
import { ok } from '../agent/types.ts'
import { renderMermaidSVG, type RenderOptions, validateSerializableRenderOptions } from '../index.ts'
import {
  formatJsonConfigAdmissionPath,
  JSON_CONFIG_ADMISSION_LIMITS,
  snapshotJsonConfigAdmission,
  validateJsonConfigAdmission,
} from '../shared/json-config-admission.ts'
import { extensionDescriptor } from './helpers/extension-descriptor.ts'
import { useTempDirs } from './helpers/temp-dir.ts'

const temp = useTempDirs()

describe('shared JSON/config admission budget', () => {
  test('accepts normal recursive Mermaid configuration', () => {
    expect(validateJsonConfigAdmission({
      theme: 'base',
      flowchart: { wrappingWidth: 160 },
      extensionData: [null, true, 4, 'value', { nested: ['ok'] }],
    })).toEqual([])
  })

  test('iteratively rejects excessive depth, nodes, and container items', () => {
    let deep: unknown = true
    for (let index = 0; index < JSON_CONFIG_ADMISSION_LIMITS.maxDepth + 2; index++) deep = { a: deep }
    expect(validateJsonConfigAdmission(deep)).toContainEqual(expect.objectContaining({
      code: 'JSON_DEPTH_LIMIT',
      message: `exceeds maximum nesting depth ${JSON_CONFIG_ADMISSION_LIMITS.maxDepth}`,
    }))

    const tooManyItems = Array(JSON_CONFIG_ADMISSION_LIMITS.maxItemsPerContainer + 1).fill(null)
    expect(validateJsonConfigAdmission(tooManyItems)).toContainEqual(expect.objectContaining({
      code: 'JSON_ITEM_LIMIT',
    }))

    const manyNodes: Record<string, unknown> = {}
    const repeated = Array(
      Math.floor(JSON_CONFIG_ADMISSION_LIMITS.maxNodes / JSON_CONFIG_ADMISSION_LIMITS.maxItemsPerContainer),
    ).fill(true)
    for (let index = 0; index < JSON_CONFIG_ADMISSION_LIMITS.maxItemsPerContainer; index++) {
      manyNodes[`k${index}`] = repeated
    }
    expect(validateJsonConfigAdmission(manyNodes)).toContainEqual(expect.objectContaining({
      code: 'JSON_NODE_LIMIT',
    }))
  })

  test('bounds aggregate text by characters and UTF-8 bytes', () => {
    expect(validateJsonConfigAdmission({
      value: 'a'.repeat(JSON_CONFIG_ADMISSION_LIMITS.maxAggregateTextCharacters + 1),
    })).toContainEqual(expect.objectContaining({ code: 'JSON_TEXT_CHARACTER_LIMIT' }))

    const threeByteCharacters = Math.floor(JSON_CONFIG_ADMISSION_LIMITS.maxAggregateTextBytes / 3) + 1
    expect(threeByteCharacters).toBeLessThan(JSON_CONFIG_ADMISSION_LIMITS.maxAggregateTextCharacters)
    expect(validateJsonConfigAdmission({ value: '€'.repeat(threeByteCharacters) }))
      .toContainEqual(expect.objectContaining({ code: 'JSON_TEXT_BYTE_LIMIT' }))
  })

  test('caps diagnostics and rejects cycles, sparse arrays, and prototype keys', () => {
    const invalid = Object.fromEntries(
      Array.from({ length: JSON_CONFIG_ADMISSION_LIMITS.maxDiagnostics + 20 }, (_, index) =>
        [`bad${index}`, () => index]),
    )
    const diagnostics = validateJsonConfigAdmission(invalid)
    expect(diagnostics).toHaveLength(JSON_CONFIG_ADMISSION_LIMITS.maxDiagnostics)
    expect(diagnostics.at(-1)?.code).toBe('JSON_DIAGNOSTIC_LIMIT')

    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(validateJsonConfigAdmission(cyclic)).toContainEqual(expect.objectContaining({
      code: 'JSON_CYCLE', path: ['self'],
    }))

    const sparse = Array(2)
    sparse[1] = true
    expect(validateJsonConfigAdmission(sparse)).toContainEqual(expect.objectContaining({
      code: 'JSON_SPARSE_ARRAY', path: [0],
    }))

    const hostile = JSON.parse('{"__proto__":{"polluted":true}}')
    expect(validateJsonConfigAdmission(hostile)).toContainEqual(expect.objectContaining({
      code: 'JSON_PROTOTYPE_KEY', path: ['__proto__'],
    }))
  })

  // One admission rule for caller settings and extension results: each own
  // enumerable string-keyed field is read once into a frozen copy, and only
  // the value decides a refusal. Every surface that admits such data agrees:
  // the shared validation and copy, validateSerializableRenderOptions, a
  // render (which draws the admitted colour), and a registered family's parse
  // result.
  test('every admission surface copies what it sees, reading each field once, and refuses the same values', async () => {
    const namespace: object = await import(temp.file('theme.mjs', "export const primaryColor = '#ff0000'\n"))
    let reads = 0
    let trapHits = new Map<string, number>()
    const counting = (target: object): object => new Proxy(target, {
      get: (inner, key, receiver) => { trapHits.set(`get ${String(key)}`, (trapHits.get(`get ${String(key)}`) ?? 0) + 1); return Reflect.get(inner, key, receiver) },
      getOwnPropertyDescriptor: (inner, key) => { trapHits.set(`descriptor ${String(key)}`, (trapHits.get(`descriptor ${String(key)}`) ?? 0) + 1); return Reflect.getOwnPropertyDescriptor(inner, key) },
      ownKeys: inner => { trapHits.set('keys', (trapHits.get('keys') ?? 0) + 1); return Reflect.ownKeys(inner) },
    })
    const COPIED = 'copied {"primaryColor":"#ff0000"}'
    const ROWS: Array<[name: string, make: () => object, outcome: string]> = [
      ['plain data', () => ({ primaryColor: '#ff0000' }), COPIED],
      ['a getter', () => ({ get primaryColor() { reads++; return '#ff0000' } }), COPIED],
      ['a hidden __esModule', () => Object.defineProperty({ primaryColor: '#ff0000' }, '__esModule', { value: true, enumerable: false }), COPIED],
      ['a module namespace', () => namespace, COPIED],
      ['a symbol key', () => ({ primaryColor: '#ff0000', [Symbol('meta')]: 'ignored' }), COPIED],
      ['an undefined field', () => ({ primaryColor: '#ff0000', accent: undefined }), COPIED],
      ['a Proxy', () => counting({ primaryColor: '#ff0000' }), COPIED],
      ['a throwing getter', () => ({ get primaryColor(): string { throw new Error('colour exploded') } }), 'refused .primaryColor could not be read: colour exploded'],
      ['a class instance', () => new (class Theme { primaryColor = '#ff0000' })(), 'refused  must be a plain JSON object'],
    ]
    const family = extensionDescriptor('admission-table', 'admissionTableDiagram')
    let data: () => object = () => ({})
    const unregister = registerFamily({
      ...family,
      capabilityEvidence: family.capabilityEvidence.map(claim => claim.capability === 'parse' || claim.capability === 'source-preservation' ? { ...claim, state: 'native' } : claim),
      parse: context => ok({ kind: 'extension', family: family.id as ExternalFamilyId, source: context.opaqueSource, data: data() }),
    })
    // Each surface's outcome, how often it ran the getter, and the most any
    // Proxy trap was hit for one field.
    const surfaces = (make: () => object): string[] => {
      const outcomes: string[] = []
      const observe = (name: string, run: () => string): void => {
        reads = 0
        trapHits = new Map()
        let outcome: string
        try { outcome = run() } catch (error) { outcome = `threw ${(error as Error).message}` }
        outcomes.push(`${name}: ${outcome}; reads ${reads}, trap hits ${Math.max(0, ...trapHits.values())}`)
      }
      const themed = (): RenderOptions => ({ mermaidConfig: { themeVariables: make() as Record<string, string> } })
      observe('validate', () => {
        const problems = validateJsonConfigAdmission(make())
        return problems.length ? `refused ${problems.map(problem => `${formatJsonConfigAdmissionPath(problem.path)} ${problem.message}`).join('; ')}` : 'accepted'
      })
      observe('copy', () => `copied ${JSON.stringify(snapshotJsonConfigAdmission(make(), 'test'))}`)
      observe('render options', () => {
        const problems = validateSerializableRenderOptions(themed())
        return problems.length ? `refused ${problems.join('; ')}` : 'accepted'
      })
      observe('render', () => renderMermaidSVG('flowchart LR\n  A --> B', themed()).includes('#ff0000') ? 'drew #ff0000' : 'drew without #ff0000')
      observe('extension parse', () => {
        data = make
        const parsed = parseRegisteredMermaid('admissionTableDiagram\n  payload')
        if (!parsed.ok) return `refused ${parsed.error.map(error => error.message).join('; ')}`
        const copy = (parsed.value.body as { readonly data?: unknown }).data
        return `copied ${JSON.stringify(copy)}${Object.isFrozen(copy) ? '' : ' (not frozen)'}`
      })
      return outcomes
    }
    try {
      const seen = ROWS.map(([name, make]) => [name, surfaces(make)])
      const expected = ROWS.map(([name, , outcome]) => {
        const counts = `reads ${name === 'a getter' ? 1 : 0}, trap hits ${name === 'a Proxy' ? 1 : 0}`
        if (outcome === COPIED) {
          return [name, [`validate: accepted; ${counts}`, `copy: ${COPIED}; ${counts}`, `render options: accepted; ${counts}`, `render: drew #ff0000; ${counts}`, `extension parse: ${COPIED}; ${counts}`]]
        }
        const [, field = '', reason = ''] = /^refused (\S*) (.*)$/.exec(outcome) ?? []
        const option = `render option "mermaidConfig.themeVariables${field}" ${reason}`
        return [name, [
          `validate: refused $${field} ${reason}; ${counts}`,
          `copy: threw test failed JSON/config admission: $${field} ${reason}; ${counts}`,
          `render options: refused ${option}; ${counts}`,
          `render: threw Invalid RenderOptions: ${option}; ${counts}`,
          `extension parse: refused Family "${family.id}" parse hook returned invalid body.data: Family "${family.id}" parse body.data failed JSON/config admission: $${field} ${reason}; ${counts}`,
        ]]
      })
      expect(seen).toEqual(expected)
    } finally {
      unregister()
    }
  })
})
