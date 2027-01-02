import { describe, expect, test } from 'bun:test'
import { getFamily, replaceFamilyForTest } from '../agent/families.ts'
import { BUILTIN_FAMILY_METADATA } from '../agent/family-registry.ts'
import { type ExternalFamilyId, parseRegisteredMermaid, registerFamily, verifyMermaid } from '../agent/index.ts'
import { renderMermaidPNG, renderMermaidPNGWithReceipt } from '../agent/png.ts'
import { ok } from '../agent/types.ts'
import { renderMermaidSVGAsync } from '../browser-lazy.ts'
import {
  getStyle,
  registerStyle,
  renderMermaidASCII,
  renderMermaidASCIIWithReceipt,
  renderMermaidSVG,
  type RenderOptions,
  type StyleSpec,
  validateSerializableRenderOptions,
} from '../index.ts'
import { executeInSandbox } from '../mcp/sandbox.ts'
import { resolveRenderRequest } from '../render-contract.ts'
import { createUpstreamZenUMLRenderer } from '../zenuml/index.ts'
import {
  formatJsonConfigPath,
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
  // render and the async entry (which draw the admitted colour), a registered
  // family's parse result, registerStyle and the ZenUML backend's style.
  test('every admission surface copies what it sees, reading each field once, and refuses the same values', async () => {
    const namespaces: Record<string, object> = {
      primaryColor: await import(temp.file('theme.mjs', "export const primaryColor = '#ff0000'\n")),
      accent: await import(temp.file('palette.mjs', "export const accent = '#ff0000'\n")),
    }
    let reads = 0
    let trapHits = new Map<string, number>()
    const counting = (target: object): object => new Proxy(target, {
      get: (inner, key, receiver) => { trapHits.set(`get ${String(key)}`, (trapHits.get(`get ${String(key)}`) ?? 0) + 1); return Reflect.get(inner, key, receiver) },
      getOwnPropertyDescriptor: (inner, key) => { trapHits.set(`descriptor ${String(key)}`, (trapHits.get(`descriptor ${String(key)}`) ?? 0) + 1); return Reflect.getOwnPropertyDescriptor(inner, key) },
      ownKeys: inner => { trapHits.set('keys', (trapHits.get('keys') ?? 0) + 1); return Reflect.ownKeys(inner) },
    })
    // A value given the fixed `Module` tag a namespace carries.
    const disguised = <T extends object>(value: T): T => Object.preventExtensions(Object.defineProperty(value, Symbol.toStringTag, { value: 'Module' }))
    class Theme {}
    // Each row makes its value with the colour under `key`; a refused row
    // names the field below the value (`KEY` stands for the key) and why.
    const COPIED = undefined
    const ROWS: Array<[name: string, make: (key: string) => object, refusal: readonly [field: string, reason: string] | undefined]> = [
      ['plain data', key => ({ [key]: '#ff0000' }), COPIED],
      ['a getter', key => ({ get [key]() { reads++; return '#ff0000' } }), COPIED],
      ['a hidden __esModule', key => Object.defineProperty({ [key]: '#ff0000' }, '__esModule', { value: true, enumerable: false }), COPIED],
      ['a module namespace', key => namespaces[key]!, COPIED],
      ['a symbol key', key => ({ [key]: '#ff0000', [Symbol('meta')]: 'ignored' }), COPIED],
      ['an undefined field', key => ({ [key]: '#ff0000', unused: undefined }), COPIED],
      ['a Proxy', key => counting({ [key]: '#ff0000' }), COPIED],
      ['a throwing getter', key => ({ get [key](): string { throw new Error('colour exploded') } }), ['.KEY', 'could not be read: colour exploded']],
      ['a class instance', key => Object.assign(new Theme(), { [key]: '#ff0000' }), ['', 'must be a plain JSON object']],
      ['a class instance with a Module tag', key => disguised(Object.assign(new Theme(), { [key]: '#ff0000' })), ['', 'must be a plain JSON object']],
      ['a Map with a Module tag', key => disguised(new Map([[key, '#ff0000']])), ['', 'must be a plain JSON object']],
    ]
    const family = extensionDescriptor('admission-table', 'admissionTableDiagram')
    let data: () => object = () => ({})
    const unregister = registerFamily({
      ...family,
      capabilityEvidence: family.capabilityEvidence.map(claim => claim.capability === 'parse' || claim.capability === 'source-preservation' ? { ...claim, state: 'native' } : claim),
      parse: context => ok({ kind: 'extension', family: family.id as ExternalFamilyId, source: context.opaqueSource, data: data() }),
    })
    const documentGlobal = Object.getOwnPropertyDescriptor(globalThis, 'document')
    // The ZenUML backend captures its style before it needs a frame.
    Object.defineProperty(globalThis, 'document', { value: { baseURI: 'https://example.test/' }, configurable: true, writable: true })
    let styles = 0
    // Each surface's outcome, how often it ran the getter, and the most any
    // Proxy trap was hit for one field.
    const surfaces = async (make: (key: string) => object): Promise<string[]> => {
      const outcomes: string[] = []
      const observe = async (name: string, run: () => string | Promise<string>): Promise<void> => {
        reads = 0
        trapHits = new Map()
        let outcome: string
        try { outcome = await run() } catch (error) { outcome = `threw ${(error as Error).message}` }
        outcomes.push(`${name}: ${outcome}; reads ${reads}, trap hits ${Math.max(0, ...trapHits.values())}`)
      }
      const themed = (): RenderOptions => ({ mermaidConfig: { themeVariables: make('primaryColor') as Record<string, string> } })
      const drew = (svg: string): string => svg.includes('#ff0000') ? 'drew #ff0000' : 'drew without #ff0000'
      await observe('validate', () => {
        const problems = validateJsonConfigAdmission(make('primaryColor'))
        return problems.length ? `refused ${problems.map(problem => `${formatJsonConfigPath(problem.path)} ${problem.message}`).join('; ')}` : 'accepted'
      })
      await observe('copy', () => `copied ${JSON.stringify(snapshotJsonConfigAdmission(make('primaryColor'), 'test'))}`)
      await observe('render options', () => {
        const problems = validateSerializableRenderOptions(themed())
        return problems.length ? `refused ${problems.join('; ')}` : 'accepted'
      })
      await observe('render', () => drew(renderMermaidSVG('flowchart LR\n  A --> B', themed())))
      await observe('async render', async () => drew(await renderMermaidSVGAsync('flowchart LR\n  A --> B', themed())))
      await observe('extension parse', () => {
        data = () => make('primaryColor')
        const parsed = parseRegisteredMermaid('admissionTableDiagram\n  payload')
        if (!parsed.ok) return `refused ${parsed.error.map(error => error.message).join('; ')}`
        const copy = (parsed.value.body as { readonly data?: unknown }).data
        return `copied ${JSON.stringify(copy)}${Object.isFrozen(copy) ? '' : ' (not frozen)'}`
      })
      await observe('registerStyle', () => {
        const name = `palette:admission-table-${styles++}`
        const dispose = registerStyle({ name, colors: make('accent') as StyleSpec['colors'] })
        try {
          const colors = getStyle(name)?.colors
          return `registered ${JSON.stringify(colors)}${Object.isFrozen(colors) ? '' : ' (not frozen)'}`
        } finally { dispose() }
      })
      await observe('ZenUML style', () => {
        createUpstreamZenUMLRenderer({ backendURL: 'https://example.test/frame.js', style: { colors: make('accent') as StyleSpec['colors'] } }).dispose()
        return 'accepted'
      })
      return outcomes
    }
    try {
      const seen: Array<[string, string[]]> = []
      for (const [name, make] of ROWS) seen.push([name, await surfaces(make)])
      const expected = ROWS.map(([name, , refusal]): [string, string[]] => {
        const counts = `reads ${name === 'a getter' ? 1 : 0}, trap hits ${name === 'a Proxy' ? 1 : 0}`
        if (refusal === COPIED) {
          const copied = 'copied {"primaryColor":"#ff0000"}'
          return [name, [`validate: accepted; ${counts}`, `copy: ${copied}; ${counts}`, `render options: accepted; ${counts}`, `render: drew #ff0000; ${counts}`,
            `async render: drew #ff0000; ${counts}`, `extension parse: ${copied}; ${counts}`, `registerStyle: registered {"accent":"#ff0000"}; ${counts}`, `ZenUML style: accepted; ${counts}`]]
        }
        const [field, reason] = refusal
        const theme = field.replace('KEY', 'primaryColor')
        const colors = field.replace('KEY', 'accent')
        const option = `render option "mermaidConfig.themeVariables${theme}" ${reason}`
        return [name, [
          `validate: refused $${theme} ${reason}; ${counts}`,
          `copy: threw test failed JSON/config admission: $${theme} ${reason}; ${counts}`,
          `render options: refused ${option}; ${counts}`,
          `render: threw Invalid RenderOptions: ${option}; ${counts}`,
          `async render: threw Invalid RenderOptions: ${option}; ${counts}`,
          `extension parse: refused Family "${family.id}" parse hook returned invalid body.data: Family "${family.id}" parse body.data failed JSON/config admission: $${theme} ${reason}; ${counts}`,
          `registerStyle: threw Invalid style spec: $.colors${colors} ${reason}; ${counts}`,
          `ZenUML style: threw ZenUML style failed JSON/config admission: $.colors${colors} ${reason}; ${counts}`,
        ]]
      })
      expect(seen).toEqual(expected)
    } finally {
      unregister()
      if (documentGlobal) Object.defineProperty(globalThis, 'document', documentGlobal)
      else delete (globalThis as { document?: unknown }).document
    }
  })

  // The options object itself may be any object: its own enumerable fields
  // are the options, as a plain object holding just those fields gives.
  test('render options may be any object at the root: its own fields are the options', async () => {
    class Options { padding = 7; nodeSpacing = 90 }
    const withDefaults = Object.assign(Object.create({ padding: 50 }), { padding: 7, nodeSpacing: 90 })
    const callable = Object.assign(() => undefined, { padding: 7, nodeSpacing: 90 })
    const taggedMap = Object.preventExtensions(Object.defineProperty(new Map([['padding', 50]]), Symbol.toStringTag, { value: 'Module' }))
    const source = 'flowchart LR\n  A --> B'
    const ROOTS: Array<[name: string, make: () => object, twin: RenderOptions]> = [
      ['a class instance', () => new Options(), { padding: 7, nodeSpacing: 90 }],
      ['an object with defaults on its prototype', () => withDefaults, { padding: 7, nodeSpacing: 90 }],
      ['a function with option fields', () => callable, { padding: 7, nodeSpacing: 90 }],
      // A Map has no own enumerable fields: it gives no options.
      ['a Map with a Module tag', () => taggedMap, {}],
    ]
    const outcomes = async (options: RenderOptions) => ({
      validate: validateSerializableRenderOptions(options),
      render: renderMermaidSVG(source, options),
      async: await renderMermaidSVGAsync(source, options),
    })
    for (const [name, make, twin] of ROOTS) {
      expect([name, await outcomes(make() as RenderOptions)]).toEqual([name, await outcomes(twin)])
    }
    expect(renderMermaidSVG(source, new Options())).not.toBe(renderMermaidSVG(source, {}))
  })

  // What admission copies keeps the order the caller wrote: a record's
  // fields, nested records and arrays of mixed items alike.
  test('every admitted copy keeps the caller\'s field order', () => {
    const ordered = { A: 'x', B: { label: 'y' }, C: 'z', D: { label: 'w' }, E: [1, { a: 1 }, 'q', [2, { b: 2 }], 3] }
    const family = extensionDescriptor('admission-order', 'admissionOrderDiagram')
    const unregister = registerFamily({
      ...family,
      capabilityEvidence: family.capabilityEvidence.map(claim => claim.capability === 'parse' || claim.capability === 'source-preservation' ? { ...claim, state: 'native' } : claim),
      parse: context => ok({ kind: 'extension', family: family.id as ExternalFamilyId, source: context.opaqueSource, data: ordered }),
    })
    const original = getFamily('flowchart')!
    const restore = replaceFamilyForTest('flowchart', { ...original, normalizeRequest: () => ({ familyConfig: ordered }) })
    const spec: StyleSpec = { name: 'look:admission-order', colors: { accent: '#ff0000' }, font: 'Inter' }
    const dispose = registerStyle(spec)
    try {
      const parsed = parseRegisteredMermaid('admissionOrderDiagram\n  payload')
      const request = resolveRenderRequest('flowchart LR\n  A --> B', { mermaidConfig: { themeVariables: ordered } as RenderOptions['mermaidConfig'] }, 'svg')
      expect({
        copy: JSON.stringify(snapshotJsonConfigAdmission(ordered, 'test')),
        'render options': JSON.stringify((request.renderOptions.mermaidConfig as { themeVariables?: unknown }).themeVariables),
        'normalizer familyConfig': JSON.stringify(request.familyConfig),
        'extension body.data': JSON.stringify(parsed.ok ? (parsed.value.body as { data?: unknown }).data : parsed.error),
        // The fields the caller wrote; the registry adds its format version.
        style: Object.keys(getStyle(spec.name!) ?? {}).filter(field => field in spec).join(','),
      }).toEqual({
        copy: JSON.stringify(ordered),
        'render options': JSON.stringify(ordered),
        'normalizer familyConfig': JSON.stringify(ordered),
        'extension body.data': JSON.stringify(ordered),
        style: 'name,colors,font',
      })
    } finally {
      dispose()
      restore()
      unregister()
    }
  })

  // Every entry that takes render options, or source with an init
  // directive, gives one answer; `verify` reports it as the render's.
  const chain = (levels: number): unknown => {
    let value: unknown = '#ff0000'
    for (let level = 0; level < levels; level++) value = { a: value }
    return value
  }
  const refusal = (error: unknown): string => `refused: ${(error as Error).message.replace(/^Invalid RenderOptions: /, '')}`
  const renderEntries = async (source: string, options: unknown): Promise<Record<string, string>> => {
    const run = async (render: () => unknown): Promise<string> => {
      try { await render(); return 'drew' } catch (error) { return refusal(error) }
    }
    const opts = options as RenderOptions
    const failed = verifyMermaid(source, { renderOptions: opts }).warnings
      .map(warning => warning as { code: string; reason?: string; origin?: string })
      .find(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR')
    return {
      svg: await run(() => renderMermaidSVG(source, opts)),
      async: await run(() => renderMermaidSVGAsync(source, opts)),
      ascii: await run(() => renderMermaidASCII(source, opts)),
      'ascii receipt': await run(() => renderMermaidASCIIWithReceipt(source, opts)),
      png: await run(() => renderMermaidPNG(source, opts)),
      'png receipt': await run(() => renderMermaidPNGWithReceipt(source, opts)),
      verify: failed ? `refused: ${failed.reason?.replace(/^Invalid RenderOptions: /, '')} (${failed.code}, ${failed.origin})` : 'drew',
    }
  }
  const everyEntry = (problem: string | undefined): Record<string, string> => {
    const answer = problem === undefined ? 'drew' : `refused: ${problem}`
    return { svg: answer, async: answer, ascii: answer, 'ascii receipt': answer, png: answer, 'png receipt': answer, verify: problem === undefined ? answer : `${answer} (RENDER_FAILED, config)` }
  }

  // An entry that reads its own options before the render contract (the
  // terminal's, the PNG's output fields) reads the admitted copy.
  test('every render entry admits the options object by the render\'s walk', async () => {
    const ROOTS: Array<[name: string, options: unknown, problem: string]> = [
      ['null', null, 'render options must be a plain JSON object'],
      ['a throwing getter', { get padding(): number { throw new Error('boom') } }, 'render option "padding" could not be read: boom'],
      ['a null mermaidConfig', { mermaidConfig: null }, 'render option "mermaidConfig" must be omitted instead of null'],
    ]
    for (const [name, options, problem] of ROOTS) {
      expect([name, validateSerializableRenderOptions(options), await renderEntries('flowchart LR\n  A --> B', options)])
        .toEqual([name, [problem], everyEntry(problem)])
    }
  })

  // The depth budget is the caller's value's: levels an entry adds around
  // it (a family's request, a receipt) are not charged to it.
  test('options and init directives are refused one level past the depth limit on every entry', async () => {
    const LIMIT = JSON_CONFIG_ADMISSION_LIMITS.maxDepth
    // A colour `depth` levels below the options' root, or the directive's:
    // the configuration is its `mermaidConfig` field, or its `init` field.
    const deepConfig = (depth: number) => ({ themeVariables: { x: chain(depth - 3) } })
    const deepOptions = (depth: number): RenderOptions => ({ mermaidConfig: deepConfig(depth) as RenderOptions['mermaidConfig'] })
    const deepInit = (depth: number): string => `%%{init: ${JSON.stringify(deepConfig(depth))}}%%\n`
    // Every built-in family: a family's request may carry the configuration
    // (its options, or config it copies), each one level further down.
    for (const { id } of BUILTIN_FAMILY_METADATA) {
      const example = getFamily(id)!.example
      // What each entry gives the family's example without deep settings
      // (a family without a terminal drawing refuses ASCII either way).
      const plain = await renderEntries(example, {})
      for (const depth of [LIMIT, LIMIT + 1]) {
        const problem = depth > LIMIT ? `render option "mermaidConfig.themeVariables.x${'.a'.repeat(depth - 3)}" exceeds maximum nesting depth ${LIMIT}` : undefined
        expect([id, depth, validateSerializableRenderOptions(deepOptions(depth)), await renderEntries(example, deepOptions(depth))])
          .toEqual([id, depth, problem ? [problem] : [], problem ? everyEntry(problem) : plain])
        const init = depth > LIMIT ? `Mermaid init directive failed JSON/config admission: $.init.themeVariables.x${'.a'.repeat(depth - 3)} exceeds maximum nesting depth ${LIMIT}` : undefined
        expect([id, 'init', depth, await renderEntries(deepInit(depth) + example, {})]).toEqual([id, 'init', depth, init ? everyEntry(init) : plain])
      }
    }
  }, 300_000)

  // One definition of depth and one way to write a path: the same
  // configuration is as deep, and named the same, whether the render options
  // carry it (`mermaidConfig`), an init directive (`init`, `initialize`) or
  // frontmatter (`config`).
  test('the same configuration is refused at the same depth, by the same path, from options, init and frontmatter', () => {
    const LIMIT = JSON_CONFIG_ADMISSION_LIMITS.maxDepth
    // `levels` containers under themeVariables, the last an array.
    const config = (levels: number) => {
      let value: unknown = ['#ff0000']
      for (let level = 1; level < levels; level++) value = { 'a:b': value }
      return { themeVariables: { 'x-y': value } }
    }
    const body = 'flowchart LR\n  A --> B'
    const answer = (render: () => unknown): string => {
      try { render(); return 'drew' } catch (error) { return (error as Error).message }
    }
    for (let levels = 60; levels <= 66; levels++) {
      const text = JSON.stringify(config(levels))
      // From the field that holds the configuration, container `i` of the
      // chain is `2 + i` deep and the colour `levels + 3`: the first value
      // past the limit is named, the colour or the container it is in.
      const tooDeep = levels + 3 > LIMIT
      const firstTooDeep = LIMIT + 1 - 2
      const at = firstTooDeep > levels
        ? `themeVariables["x-y"]${'["a:b"]'.repeat(levels - 1)}[0]`
        : `themeVariables["x-y"]${'["a:b"]'.repeat(firstTooDeep - 1)}`
      const exceeds = `exceeds maximum nesting depth ${LIMIT}`
      const problem = `${at} ${exceeds}`
      expect([levels, {
        options: answer(() => renderMermaidSVG(body, { mermaidConfig: config(levels) as RenderOptions['mermaidConfig'] })),
        init: answer(() => renderMermaidSVG(`%%{init: ${text}}%%\n${body}`)),
        initialize: answer(() => renderMermaidSVG(`%%{initialize: ${text}}%%\n${body}`)),
        frontmatter: answer(() => renderMermaidSVG(`---\nconfig: ${text}\n---\n${body}`)),
      }]).toEqual([levels, tooDeep ? {
        options: `Invalid RenderOptions: render option "mermaidConfig.${at}" ${exceeds}`,
        init: `Mermaid init directive failed JSON/config admission: $.init.${problem}`,
        initialize: `Mermaid init directive failed JSON/config admission: $.initialize.${problem}`,
        frontmatter: `Mermaid frontmatter failed JSON/config admission: $.config.${problem}`,
      } : { options: 'drew', init: 'drew', initialize: 'drew', frontmatter: 'drew' }])
    }
  })

  // Code Mode's options cross into the host by the render's own admission,
  // not a JSON clone that turns a Map into {} and drops a function.
  test('Code Mode refuses the options the render refuses', async () => {
    const render = (options: string, call = 'renderMermaidSVG') => `return mermaid.${call}('flowchart LR\\n  A --> B', ${options}).length > 0`
    const ROWS: Array<[code: string, answer: unknown]> = [
      [render(`{ mermaidConfig: { theme: 'dark' } }`), true],
      [render(`{ mermaidConfig: { themeVariables: new Map() } }`), 'Invalid RenderOptions: render option "mermaidConfig.themeVariables" must be a plain JSON object'],
      [render(`{ mermaidConfig: { themeVariables: new Map() } }`, 'renderMermaidASCII'), 'Invalid RenderOptions: render option "mermaidConfig.themeVariables" must be a plain JSON object'],
      [render(`{ mermaidConfig: { theme: () => 'dark' } }`), 'Invalid RenderOptions: render option "mermaidConfig.theme" must be a JSON value, not function'],
      [render(`{ get padding() { throw new Error('boom') } }`), 'Invalid RenderOptions: render option "padding" could not be read: boom'],
    ]
    for (const [code, answer] of ROWS) {
      const result = await executeInSandbox(code)
      expect([code, result.ok ? result.value : result.error]).toEqual([code, answer])
    }
  })

  // Verify reports render options it refuses as the render's refusal
  // (RENDER_FAILED, config); Code Mode's verify returns that same result.
  test('Code Mode verify returns the library\'s verify result for the options it refuses', async () => {
    const source = 'flowchart LR\n  A --> B'
    class Theme {}
    const ROWS: Array<[sandbox: string, host: unknown, reason: string | undefined]> = [
      ['{ padding: 8 }', { padding: 8 }, undefined],
      ['{ mermaidConfig: { themeVariables: new Map() } }', { mermaidConfig: { themeVariables: new Map() } }, 'render option "mermaidConfig.themeVariables" must be a plain JSON object'],
      ['{ mermaidConfig: { x: new (class Theme {})() } }', { mermaidConfig: { x: new Theme() } }, 'render option "mermaidConfig.x" must be a plain JSON object'],
      ['{ mermaidConfig: { theme: () => 1 } }', { mermaidConfig: { theme: () => 1 } }, 'render option "mermaidConfig.theme" must be a JSON value, not function'],
      ['{ padding: NaN }', { padding: NaN }, 'render option "padding" must be a finite number'],
      ['{ mermaidConfig: null }', { mermaidConfig: null }, 'render option "mermaidConfig" must be omitted instead of null'],
      [`{ mermaidConfig: { themeVariables: { x: ${JSON.stringify(chain(JSON_CONFIG_ADMISSION_LIMITS.maxDepth - 2))} } } }`, { mermaidConfig: { themeVariables: { x: chain(JSON_CONFIG_ADMISSION_LIMITS.maxDepth - 2) } } },
        `render option "mermaidConfig.themeVariables.x${'.a'.repeat(JSON_CONFIG_ADMISSION_LIMITS.maxDepth - 2)}" exceeds maximum nesting depth ${JSON_CONFIG_ADMISSION_LIMITS.maxDepth}`],
    ]
    const failures = (warnings: readonly { code: string; reason?: string; origin?: string }[]) =>
      warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR').map(warning => `${warning.code}/${warning.origin}: ${warning.reason}`)
    for (const [sandbox, host, reason] of ROWS) {
      const result = await executeInSandbox(`const r = mermaid.verifyMermaid(${JSON.stringify(source)}, { renderOptions: ${sandbox} }); return [r.ok, r.warnings.filter(w => w.code === 'RENDER_FAILED' || w.code === 'INTERNAL_ERROR').map(w => w.code + '/' + w.origin + ': ' + w.reason)]`)
      const library = verifyMermaid(source, { renderOptions: host as RenderOptions })
      const expected = reason === undefined ? [true, []] : [false, [`RENDER_FAILED/config: Invalid RenderOptions: ${reason}`]]
      expect([sandbox, [library.ok, failures(library.warnings as never)], result.ok ? result.value : result.error]).toEqual([sandbox, expected, expected])
    }
  })
})
