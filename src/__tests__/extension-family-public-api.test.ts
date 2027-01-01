import { describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { detectRegisteredFamilyFromFirstLine, type ExternalFamilyId, type FamilyDescriptor, getFamily, layoutMermaid, layoutMermaidWithReceipt, parseRegisteredMermaid, registerFamily, renderMermaidSVG, SCENE_VALIDATION_LIMITS, serializeMermaid, verifyMermaid } from '../agent/index.ts'
import { ok, toFinite } from '../agent/types.ts'
import { buildCapabilities, runBatchLine, runCli } from '../cli/index.ts'
import { createTracingMermaid } from '../mcp/facade.ts'
import { executeInSandbox } from '../mcp/sandbox.ts'
import { SDK_DECLARATION } from '../mcp/sdk-decl.ts'
import { createExtensionIdentity } from '../shared/extension-identity.ts'
import { detectDiagramType, type NormalizedMermaidSource } from '../mermaid-source.ts'
import { captureCli } from './helpers/cli-capture.ts'
import { useTempDirs } from './helpers/temp-dir.ts'

const temp = useTempDirs()

const EVIDENCE = 'src/__tests__/extension-family-public-api.test.ts'

function extensionDescriptor(localId: string, header: string): FamilyDescriptor {
  const id = `family:test/${localId}` as ExternalFamilyId
  return {
    contractVersion: 2,
    identity: createExtensionIdentity({
      id,
      kind: 'family',
      version: '1.0.0',
      compatibility: { core: '^0.6.0' },
      provenance: { owner: 'extension-public-api-test', source: 'test' },
    }),
    id,
    label: `Extension ${localId}`,
    example: `${header}\n  example payload`,
    headers: [header],
    aliases: [],
    maturity: 'experimental',
    collisionPriority: 0,
    detect: line => line === header.toLowerCase(),
    semanticRoles: [],
    semanticChannels: [],
    scenePrimitiveEvidence: [],
    capabilityEvidence: [
      { capability: 'detection', state: 'native', evidence: [EVIDENCE] },
      { capability: 'source-preservation', state: 'source-preserved', evidence: [EVIDENCE] },
      { capability: 'parse', state: 'source-preserved', evidence: [EVIDENCE] },
      { capability: 'serialize', state: 'source-preserved', evidence: [EVIDENCE] },
      { capability: 'mutation', state: 'diagnosed', evidence: [EVIDENCE] },
      { capability: 'verify', state: 'native', evidence: [EVIDENCE] },
      { capability: 'layout', state: 'native', evidence: [EVIDENCE] },
      { capability: 'scene', state: 'absent', evidence: [EVIDENCE] },
      { capability: 'svg', state: 'native', evidence: [EVIDENCE] },
      { capability: 'terminal', state: 'absent', evidence: [EVIDENCE] },
    ],
    verify: () => [],
    layout: () => ({ width: 120, height: 40 }),
    projectPositioned: () => ({
      version: 1,
      nodes: [
        {
          id: 'extension-node',
          x: toFinite(8),
          y: toFinite(8),
          w: toFinite(104),
          h: toFinite(24),
          shape: 'rectangle',
          label: 'Extension',
        },
      ],
      edges: [],
      groups: [],
      bounds: { w: toFinite(120), h: toFinite(40) },
    }),
    renderSvg: () => '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" viewBox="0 0 120 40"><text x="8" y="24">Extension</text></svg>',
  }
}

describe('registered family public layout and verify APIs', () => {
  test('keeps canonical, preserved, and upstream family identities under one authority', () => {
    const descriptorWithId = (id: ExternalFamilyId, header: string): FamilyDescriptor => {
      const base = extensionDescriptor(`reserved-${header.toLowerCase()}`, header)
      return {
        ...base,
        id,
        identity: createExtensionIdentity({
          id,
          kind: 'family',
          version: '1.0.0',
          compatibility: { core: '^0.6.0' },
          provenance: { owner: 'extension-public-api-test', source: 'test' },
        }),
      }
    }
    for (const [id, header] of [
      ['family:flowchart', 'reservedFlowchart'],
      ['family:unknown', 'reservedUnknown'],
      ['family:upstream/kanban', 'reservedUpstream'],
    ] as const) {
      expect(() => registerFamily(descriptorWithId(id, header))).toThrow(/reserved by the core family\/preservation envelope/)
    }

    const alias = extensionDescriptor('upstream-alias', 'upstreamAliasDiagram')
    expect(() =>
      registerFamily({
        ...alias,
        aliases: ['flowchart-elk'],
        detect: line => line === 'upstreamaliasdiagram' || line === 'flowchart-elk',
      }),
    ).toThrow(/alias "flowchart-elk" is an upstream public header/)

    const hiddenStrict = extensionDescriptor('hidden-strict', 'hiddenStrictDiagram')
    const unregisterStrict = registerFamily({
      ...hiddenStrict,
      detect: line => line === 'hiddenstrictdiagram' || line === 'flowchart-elk',
    })
    expect(detectRegisteredFamilyFromFirstLine('flowchart-elk')).toBeNull()
    unregisterStrict()

    const multiFamily = extensionDescriptor('multi-upstream', 'flowchart-elk')
    expect(() =>
      registerFamily({
        ...multiFamily,
        headers: ['flowchart-elk', 'eventmodeling'],
        detect: line => line === 'flowchart-elk' || line === 'eventmodeling',
      }),
    ).toThrow(/header "eventmodeling" is already owned/)
  })

  test('uses declared headers as the routing prefilter for broad or adversarial detectors', () => {
    const base = extensionDescriptor('routing-prefilter', 'auditDiagram')
    let calls = 0
    const unregister = registerFamily({
      ...base,
      collisionPriority: 1_000,
      detect: line => {
        calls++
        return line.startsWith('auditdiagram') || line === 'flowchart lr'
      },
    })
    try {
      expect(detectRegisteredFamilyFromFirstLine('auditDiagram payload')).toBe(base.id)
      const ownCalls = calls
      expect(detectRegisteredFamilyFromFirstLine('auditDiagramFuture')).toBeNull()
      expect(detectRegisteredFamilyFromFirstLine('flowchart LR')).toBe('flowchart')
      expect(calls).toBe(ownCalls)
      expect(parseRegisteredMermaid('auditDiagramFuture\n  payload')).toMatchObject({ ok: true, value: { body: { kind: 'preserved' } } })
    } finally {
      unregister()
    }
  })

  test('keeps extension source core-owned when a parse hook returns a lossy source field', () => {
    const base = extensionDescriptor('lossy-parse', 'lossyParseDiagram')
    const descriptor: FamilyDescriptor = {
      ...base,
      capabilityEvidence: base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' ? { ...claim, state: 'native' } : claim)),
      parse: () =>
        ok({
          kind: 'extension',
          family: base.id as ExternalFamilyId,
          source: '',
          data: { parsed: true },
        }),
    }
    const source = 'lossyParseDiagram\n  must survive'
    const unregister = registerFamily(descriptor)
    try {
      const parsed = parseRegisteredMermaid(source)
      expect(parsed.ok && parsed.value.body.kind).toBe('extension')
      if (!parsed.ok || parsed.value.body.kind !== 'extension') return
      expect(parsed.value.body.source).toBe(source)
      expect(parsed.value.body.data).toEqual({ parsed: true })
      expect(serializeMermaid(parsed.value)).toBe(`${source}\n`)
    } finally {
      unregister()
    }
  })

  test.each([
    {
      name: 'leading comments and blank lines',
      wrapper: '%% retained wrapper comment\n\n',
      body: 'lossyParseDiagram\n  must survive',
    },
    {
      name: 'BOM and frontmatter',
      wrapper: '\uFEFF---\ntitle: Wrapped\nconfig:\n  theme: dark\n---\n',
      body: 'lossyParseDiagram\n  must survive',
    },
    {
      name: 'standalone BOM',
      wrapper: '\uFEFF',
      body: 'lossyParseDiagram\n  must survive',
    },
    {
      name: 'leading init directives',
      wrapper: '%%{init: {"theme":"dark"}}%%\n',
      body: 'lossyParseDiagram\n  must survive',
    },
    {
      name: 'CRLF wrappers and bodies',
      wrapper: '%% retained wrapper comment\r\n\r\n',
      body: 'lossyParseDiagram\r\n  must survive',
    },
    {
      name: 'universal accessibility and non-leading init directives',
      wrapper: '',
      body: `lossyParseDiagram
  accTitle: Shared title
  %%{init: {"theme":"dark"}}%%
  must survive`,
    },
  ])('keeps exact post-wrapper extension bytes for $name', ({ wrapper, body }) => {
    const base = extensionDescriptor('lossy-parse', 'lossyParseDiagram')
    const descriptor: FamilyDescriptor = {
      ...base,
      capabilityEvidence: base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' ? { ...claim, state: 'native' } : claim)),
      parse: () =>
        ok({
          kind: 'extension',
          family: base.id as ExternalFamilyId,
          source: 'descriptor-owned lossy value',
          data: { parsed: true },
        }),
    }
    const source = wrapper + body
    const unregister = registerFamily(descriptor)
    try {
      const parsed = parseRegisteredMermaid(source)
      expect(parsed.ok && parsed.value.body.kind).toBe('extension')
      if (!parsed.ok || parsed.value.body.kind !== 'extension') return
      expect(parsed.value.meta.wrapperSource).toBe(wrapper)
      expect(parsed.value.body.source).toBe(body)
      expect(serializeMermaid(parsed.value)).toBe(`${source}\n`)
      const reparsed = parseRegisteredMermaid(serializeMermaid(parsed.value))
      expect(reparsed.ok).toBe(true)
      if (reparsed.ok) expect(serializeMermaid(reparsed.value)).toBe(`${source}\n`)
    } finally {
      unregister()
    }
  })

  test('matching extension serializers retain shared init config authored after the header', () => {
    const base = extensionDescriptor('shared-post-wrapper-init', 'sharedPostWrapperInitDiagram')
    const descriptor: FamilyDescriptor = {
      ...base,
      capabilityEvidence: base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' || claim.capability === 'serialize' ? { ...claim, state: 'native' } : claim)),
      parse: context =>
        ok({
          kind: 'extension',
          family: base.id as ExternalFamilyId,
          source: context.opaqueSource,
          data: { lines: [...context.lines] },
        }),
      serialize: body => `${(body.kind === 'extension' ? (body.data as { lines: string[] }).lines : []).join('\n')}\n`,
    }
    const unregister = registerFamily(descriptor)
    try {
      const parsed = parseRegisteredMermaid(`sharedPostWrapperInitDiagram
  payload
  %%{initialize: {"theme":"dark"}}%%`)
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) return
      expect(parsed.value.meta.wrapperSource).toBe('')
      const serialized = serializeMermaid(parsed.value)
      expect(serialized.match(/%%\{initialize:/g)).toHaveLength(1)
      expect(serialized).toStartWith('  %%{initialize: {"theme":"dark"}}%%\nsharedPostWrapperInitDiagram\n')
      const reparsed = parseRegisteredMermaid(serialized)
      expect(reparsed.ok).toBe(true)
      if (!reparsed.ok) return
      expect(reparsed.value.meta.frontmatter?.theme).toBe('dark')
      expect(serializeMermaid(reparsed.value)).toBe(serialized)
    } finally {
      unregister()
    }
  })

  test('source-returning extension serializers do not duplicate post-header init config', () => {
    const base = extensionDescriptor('source-returning-init', 'sourceReturningInitDiagram')
    const descriptor: FamilyDescriptor = {
      ...base,
      capabilityEvidence: base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' || claim.capability === 'serialize' ? { ...claim, state: 'native' } : claim)),
      parse: context =>
        ok({
          kind: 'extension',
          family: base.id as ExternalFamilyId,
          source: context.opaqueSource,
          data: { parsed: true },
        }),
      serialize: body => (body.kind === 'extension' ? body.source : ''),
    }
    const unregister = registerFamily(descriptor)
    try {
      const source = `sourceReturningInitDiagram
  %%{init:{"theme":"dark"}}%%
  payload`
      const parsed = parseRegisteredMermaid(source)
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) return
      const serialized = serializeMermaid(parsed.value)
      expect(serialized).toBe(source)
      expect(serialized.match(/%%\{init:/g)).toHaveLength(1)
      const canonical = serializeMermaid(parsed.value, { wrapper: 'canonical' })
      expect(canonical).toContain('config:\n  theme: dark\n')
      expect(canonical).toEndWith('sourceReturningInitDiagram\n  payload')
    } finally {
      unregister()
    }
  })

  test.each([
    {
      name: 'reindents',
      source: 'normalizingInitDiagram\n  %%{init:{"theme":"dark"}}%%\n  payload',
      serialize: (source: string) =>
        source
          .split('\n')
          .map(line => line.trim())
          .join('\n'),
    },
    {
      name: 'respaces the directive payload',
      source: 'normalizingInitDiagram\n  %%{init:{"theme":"dark"}}%%\n  payload',
      serialize: (source: string) => source.replace(/%%\{init:\s*/, '%%{init:   '),
    },
    {
      name: 'reorders top-level and nested config keys',
      source: 'normalizingInitDiagram\n  %%{init:{"theme":"dark","flowchart":{"htmlLabels":true,"curve":"basis"}}}%%\n  payload',
      serialize: (source: string) => source.replace('{"theme":"dark","flowchart":{"htmlLabels":true,"curve":"basis"}}', '{"flowchart":{"curve":"basis","htmlLabels":true},"theme":"dark"}'),
    },
  ])('a source-preserving serializer that $name still owns its post-header init config', ({ serialize, source }) => {
    // Ownership is a question about the directive, not about its bytes. A
    // serializer may legitimately normalise whitespace while still preserving
    // the source; matching on authored bytes would emit the directive twice.
    const base = extensionDescriptor('normalizing-init', 'normalizingInitDiagram')
    const descriptor: FamilyDescriptor = {
      ...base,
      capabilityEvidence: base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' || claim.capability === 'serialize' ? { ...claim, state: 'native' } : claim)),
      parse: context =>
        ok({
          kind: 'extension',
          family: base.id as ExternalFamilyId,
          source: context.opaqueSource,
          data: { parsed: true },
        }),
      serialize: body => (body.kind === 'extension' ? serialize(body.source) : ''),
    }
    const unregister = registerFamily(descriptor)
    try {
      const parsed = parseRegisteredMermaid(source)
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) return
      const serialized = serializeMermaid(parsed.value)
      expect(serialized.match(/%%\{init/g)).toHaveLength(1)
      const reparsed = parseRegisteredMermaid(serialized)
      expect(reparsed.ok).toBe(true)
      if (!reparsed.ok) return
      expect(reparsed.value.meta.frontmatter).toEqual(parsed.value.meta.frontmatter)
      expect(serializeMermaid(reparsed.value)).toBe(serialized)
    } finally {
      unregister()
    }
  })

  test('gives newly registered families directive-free grammar and shared accessibility metadata', () => {
    const base = extensionDescriptor('shared-accessibility', 'sharedAccessibilityDiagram')
    let observed: { lines: readonly string[]; accessibility: unknown } | undefined
    const descriptor: FamilyDescriptor = {
      ...base,
      capabilityEvidence: base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' || claim.capability === 'serialize' ? { ...claim, state: 'native' } : claim)),
      parse: context => {
        observed = { lines: [...context.lines], accessibility: context.meta.accessibility }
        return ok({
          kind: 'extension',
          family: base.id as ExternalFamilyId,
          source: context.opaqueSource,
          data: { lines: [...context.lines] },
        })
      },
      serialize: body => `${(body.kind === 'extension' ? (body.data as { lines: string[] }).lines : []).join('\n')}\n`,
    }
    const unregister = registerFamily(descriptor)
    try {
      observed = undefined
      const parsed = parseRegisteredMermaid(`sharedAccessibilityDiagram
  accTitle Shared title
  accDescr {
    Shared description
  }
  family payload`)
      expect(parsed.ok).toBe(true)
      expect(observed as { lines: readonly string[]; accessibility: unknown } | undefined).toEqual({
        lines: ['sharedAccessibilityDiagram', 'family payload'],
        accessibility: { title: 'Shared title', descr: 'Shared description' },
      })
      if (!parsed.ok) return
      const serialized = serializeMermaid(parsed.value)
      expect(serialized).toBe(`sharedAccessibilityDiagram
  accTitle: Shared title
  accDescr: Shared description
family payload
`)
      const reparsed = parseRegisteredMermaid(serialized)
      expect(reparsed.ok).toBe(true)
      if (reparsed.ok) expect(serializeMermaid(reparsed.value)).toBe(serialized)
    } finally {
      unregister()
    }
  })

  test('publishes an admitted, deeply immutable snapshot of extension parse data', () => {
    const base = extensionDescriptor('parse-data-snapshot', 'parseDataSnapshotDiagram')
    const owned = {
      nested: { value: 1 },
      entries: [{ label: 'first' }],
    }
    const descriptor: FamilyDescriptor = {
      ...base,
      capabilityEvidence: base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' ? { ...claim, state: 'native' } : claim)),
      parse: context =>
        ok({
          kind: 'extension',
          family: base.id as ExternalFamilyId,
          source: context.opaqueSource,
          data: owned,
        }),
    }
    const unregister = registerFamily(descriptor)
    try {
      const parsed = parseRegisteredMermaid('parseDataSnapshotDiagram\n  payload')
      expect(parsed.ok && parsed.value.body.kind).toBe('extension')
      if (!parsed.ok || parsed.value.body.kind !== 'extension') return
      const data = parsed.value.body.data as typeof owned
      expect(data).not.toBe(owned)
      expect(Object.isFrozen(parsed.value.body)).toBe(true)
      expect(Object.isFrozen(data)).toBe(true)
      expect(Object.isFrozen(data.nested)).toBe(true)
      expect(Object.isFrozen(data.entries)).toBe(true)
      expect(Object.isFrozen(data.entries[0])).toBe(true)
      owned.nested.value = 99
      owned.entries[0]!.label = 'mutated'
      expect(data).toEqual({ nested: { value: 1 }, entries: [{ label: 'first' }] })
      expect(() => {
        data.nested.value = 2
      }).toThrow()
      expect(JSON.parse(JSON.stringify(parsed.value.body))).toEqual({
        kind: 'extension',
        family: base.id,
        source: 'parseDataSnapshotDiagram\n  payload',
        data: { nested: { value: 1 }, entries: [{ label: 'first' }] },
      })
    } finally {
      unregister()
    }
  })

  test('returns a descriptor-contract error for a throwing parse hook, a malformed result or non-JSON parse data on non-example sources', () => {
    const base = extensionDescriptor('parse-data-admission', 'parseDataAdmissionDiagram')
    // What a hostile descriptor throws: text that reading itself throws.
    const THROWN: Record<string, () => unknown> = {
      plain: () => new Error('it exploded'),
      'message-getter': () => Object.defineProperty(new Error(), 'message', { get: () => { throw new Error('message getter exploded') } }),
      'null-prototype': () => Object.create(null),
    }
    // A returned result may carry accessors; a throwing one is the
    // descriptor's fault wherever it sits, as is a malformed error list.
    const exploding = (target: object, key: string, thrown: () => unknown): object => Object.defineProperty(target, key, { enumerable: true, get: () => { throw thrown() } })
    const ERROR_LISTS: Record<string, unknown> = {
      empty: [],
      'null-entry': [null],
      string: 'oops',
      object: {},
      'unprintable-message': [{ code: 'BAD', message: { toString: () => { throw new Error('toString exploded') } } }],
    }
    const descriptor: FamilyDescriptor = {
      ...base,
      capabilityEvidence: base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' ? { ...claim, state: 'native' } : claim)),
      parse: context => {
        let data: unknown = { safe: true }
        const [, site, how = 'plain'] = /(hook|getter-\w+|inner-data|errors)(?::([\w-]+))?/.exec(context.opaqueSource) ?? []
        const thrown = THROWN[how] ?? THROWN.plain!
        if (site === 'hook') throw thrown()
        if (site === 'errors') return { ok: false, error: ERROR_LISTS[how] } as never
        if (site === 'getter-ok' || site === 'getter-error') return exploding(site === 'getter-ok' ? {} : { ok: false }, site.slice(7), thrown) as never
        if (site?.startsWith('getter-')) return ok(exploding({ kind: 'extension', family: base.id, source: context.opaqueSource }, site.slice(7), thrown) as never)
        if (site === 'inner-data') data = { nested: new Proxy({}, { ownKeys: () => { throw thrown() } }) }
        if (context.opaqueSource.includes('cycle')) {
          const cyclic: { self?: unknown } = {}
          cyclic.self = cyclic
          data = cyclic
        } else if (context.opaqueSource.includes('non-plain')) {
          data = new Date(0)
        }
        return ok({
          kind: 'extension',
          family: base.id as ExternalFamilyId,
          source: context.opaqueSource,
          data,
        })
      },
    }
    const unregister = registerFamily(descriptor)
    const UNREADABLE = /a value whose text cannot be read/
    const rows: Array<readonly [payload: string, problem: RegExp]> = [
      ['hook', /parse hook threw: it exploded/],
      ['cycle', /acyclic/i],
      ['non-plain', /plain JSON object/i],
      ['getter-ok', /unreadable result: it exploded/],
      ['getter-error', /unreadable result: it exploded/],
      ['getter-kind', /unreadable result: it exploded/],
      ['getter-family', /unreadable result: it exploded/],
      ['getter-data', /unreadable result: it exploded/],
      ['inner-data', /invalid body.data: it exploded/],
      // Each place a reason is read, given a throw whose text cannot be read.
      ...['message-getter', 'null-prototype'].flatMap(how => ['hook', 'getter-ok', 'getter-data', 'inner-data'].map(site => [`${site}:${how}`, UNREADABLE] as const)),
      ...Object.keys(ERROR_LISTS).map(list => [`errors:${list}`, /returned an invalid error list/] as const),
    ]
    try {
      const outcome = (source: string): string => {
        try {
          const parsed = parseRegisteredMermaid(source)
          const warnings = verifyMermaid(source).warnings
          return JSON.stringify({ parse: parsed.ok ? 'ok' : parsed.error.map(error => `${error.code}: ${error.message}`), verify: warnings.map(warning => `${warning.code}/${'origin' in warning ? warning.origin : '-'}: ${'reason' in warning ? warning.reason : ''}`) })
        } catch (error) {
          return `threw ${error instanceof Error ? error.constructor.name : typeof error}`
        }
      }
      const seen = rows.map(([payload, problem]) => {
        const result = outcome(`parseDataAdmissionDiagram\n  ${payload}`)
        const parsed = result.startsWith('threw') ? undefined : JSON.parse(result) as { parse: string[] | 'ok'; verify: string[] }
        // A descriptor fault is the extension's configuration, not the source.
        const expected = parsed !== undefined && Array.isArray(parsed.parse) && parsed.parse.length === 1
          && parsed.parse[0]!.startsWith('FAMILY_DESCRIPTOR_CONTRACT: ') && problem.test(parsed.parse[0]!)
          && parsed.verify.length === 1 && parsed.verify[0]!.startsWith('RENDER_FAILED/config: ') && problem.test(parsed.verify[0]!)
        return expected ? payload : `${payload} -> ${result}`
      })
      expect(seen).toEqual(rows.map(([payload]) => payload))
    } finally {
      unregister()
    }
  })

  test('reads each field of a returned body, and each property inside its data, once and snapshots what it read', () => {
    const base = extensionDescriptor('parse-read-once', 'parseReadOnceDiagram')
    const reads = new Map<string, number>()
    // Inside data, every look at a property counts (its value or its
    // descriptor), as does every listing of an object's keys.
    const counted = <T extends object>(name: string, target: T): T => new Proxy(target, {
      ownKeys: inner => { reads.set(`${name} keys`, (reads.get(`${name} keys`) ?? 0) + 1); return Reflect.ownKeys(inner) },
      get: (inner, key, receiver) => { if (typeof key === 'string') reads.set(`${name}.${key}`, (reads.get(`${name}.${key}`) ?? 0) + 1); return Reflect.get(inner, key, receiver) },
      getOwnPropertyDescriptor: (inner, key) => { if (typeof key === 'string') reads.set(`${name}.${key}`, (reads.get(`${name}.${key}`) ?? 0) + 1); return Reflect.getOwnPropertyDescriptor(inner, key) },
    })
    const descriptor: FamilyDescriptor = {
      ...base,
      capabilityEvidence: base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' ? { ...claim, state: 'native' } : claim)),
      parse: context => {
        reads.clear()
        // Each read returns the next answer: a reader that looks twice sees
        // a cycle the first look would have refused, or a different family.
        const answers: Record<string, unknown[]> = { kind: ['extension', 'preserved'], family: [base.id, 'family:test/other'], data: [counted('data', { version: 1, nested: counted('nested', { entries: ['first'] }) }), (() => { const cyclic: { self?: unknown } = {}; cyclic.self = cyclic; return cyclic })()] }
        const value = { source: context.opaqueSource }
        for (const [key, answer] of Object.entries(answers)) {
          Object.defineProperty(value, key, { enumerable: true, get: () => { const count = reads.get(key) ?? 0; reads.set(key, count + 1); return answer[Math.min(count, answer.length - 1)] } })
        }
        return ok(value as never)
      },
    }
    const unregister = registerFamily(descriptor)
    try {
      const parsed = parseRegisteredMermaid('parseReadOnceDiagram\n  payload')
      expect<unknown>(parsed.ok && parsed.value.body).toEqual({ kind: 'extension', family: base.id, source: 'parseReadOnceDiagram\n  payload', data: { version: 1, nested: { entries: ['first'] } } })
      expect(Object.fromEntries(reads)).toEqual({ kind: 1, family: 1, data: 1, 'data keys': 1, 'data.version': 1, 'data.nested': 1, 'nested keys': 1, 'nested.entries': 1 })
    } finally {
      unregister()
    }
  })

  test('does not pass parsed extension data into a replacement descriptor version', () => {
    const source = `%% retained wrapper comment
descriptorUpgradeDiagram
  %%{init:{"theme":"dark"}}%%
  payload`
    const v1Base = extensionDescriptor('descriptor-upgrade', 'descriptorUpgradeDiagram')
    const v1: FamilyDescriptor = {
      ...v1Base,
      capabilityEvidence: v1Base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' || claim.capability === 'serialize' ? { ...claim, state: 'native' } : claim)),
      parse: context =>
        ok({
          kind: 'extension',
          family: v1Base.id as ExternalFamilyId,
          source: context.opaqueSource,
          data: { version: 1 },
        }),
      serialize: body => (body.kind === 'extension' ? body.source : ''),
    }
    const unregisterV1 = registerFamily(v1)
    const parsed = parseRegisteredMermaid(source)
    unregisterV1()
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    let v2SerializerCalls = 0
    const v2Base = extensionDescriptor('descriptor-upgrade', 'descriptorUpgradeDiagram')
    const v2: FamilyDescriptor = {
      ...v2Base,
      identity: createExtensionIdentity({
        id: v2Base.id,
        kind: 'family',
        version: '2.0.0',
        compatibility: { core: '^0.6.0' },
        provenance: { owner: 'extension-public-api-test', source: 'test' },
      }),
      capabilityEvidence: v2Base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' || claim.capability === 'serialize' ? { ...claim, state: 'native' } : claim)),
      parse: context =>
        ok({
          kind: 'extension',
          family: v2Base.id as ExternalFamilyId,
          source: context.opaqueSource,
          data: { version: 2 },
        }),
      serialize: body => {
        v2SerializerCalls++
        if (body.kind !== 'extension' || (body.data as { version?: number } | undefined)?.version !== 2) {
          throw new Error('v2 serializer received pre-upgrade body')
        }
        return body.source
      },
    }
    const unregisterV2 = registerFamily(v2)
    v2SerializerCalls = 0
    try {
      expect(serializeMermaid(parsed.value)).toBe(`${source}\n`)
      expect(v2SerializerCalls).toBe(0)
      const canonical = serializeMermaid(parsed.value, { wrapper: 'canonical' })
      expect(canonical).toContain('config:\n  theme: dark\n')
      expect(canonical).not.toContain('%%{init:')
      expect(canonical.match(/theme: dark/g)).toHaveLength(1)
      expect(v2SerializerCalls).toBe(0)
      // Rendering explicitly reparses the core-owned source under v2 rather
      // than invoking v2's serializer on v1-owned data.
      expect(renderMermaidSVG(parsed.value)).toContain('>Extension</text>')
      expect(v2SerializerCalls).toBe(0)
    } finally {
      unregisterV2()
    }
  })

  test('reparses source before a replacement descriptor verifies a stale parsed body', () => {
    const source = 'verifyUpgradeDiagram\n  payload'
    const v1Base = extensionDescriptor('verify-upgrade', 'verifyUpgradeDiagram')
    const v1: FamilyDescriptor = {
      ...v1Base,
      capabilityEvidence: v1Base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' ? { ...claim, state: 'native' } : claim)),
      parse: context =>
        ok({
          kind: 'extension',
          family: v1Base.id as ExternalFamilyId,
          source: context.opaqueSource,
          data: { version: 1 },
        }),
    }
    const unregisterV1 = registerFamily(v1)
    const parsed = parseRegisteredMermaid(source)
    unregisterV1()
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    let verifyCalls = 0
    const v2Base = extensionDescriptor('verify-upgrade', 'verifyUpgradeDiagram')
    const v2: FamilyDescriptor = {
      ...v2Base,
      identity: createExtensionIdentity({
        id: v2Base.id,
        kind: 'family',
        version: '2.0.0',
        compatibility: { core: '^0.6.0' },
        provenance: { owner: 'extension-public-api-test', source: 'test' },
      }),
      capabilityEvidence: v2Base.capabilityEvidence.map(claim => (claim.capability === 'source-preservation' || claim.capability === 'parse' ? { ...claim, state: 'native' } : claim)),
      parse: context =>
        ok({
          kind: 'extension',
          family: v2Base.id as ExternalFamilyId,
          source: context.opaqueSource,
          data: { version: 2 },
        }),
      verify: body => {
        verifyCalls++
        if (body.kind !== 'extension' || (body.data as { version?: number } | undefined)?.version !== 2) {
          throw new Error('v2 verifier received pre-upgrade body')
        }
        return []
      },
    }
    const unregisterV2 = registerFamily(v2)
    verifyCalls = 0
    try {
      const verified = verifyMermaid(parsed.value)
      expect(verified.warnings).not.toContainEqual(
        expect.objectContaining({
          code: 'RENDER_FAILED',
          reason: expect.stringContaining('pre-upgrade body'),
        }),
      )
      expect(verified.ok).toBe(true)
      expect(verifyCalls).toBeGreaterThan(0)
    } finally {
      unregisterV2()
    }
  })

  test.each([
    { name: 'plain source', source: 'detectorSnapshotDiagram\n  payload', scoped: false },
    {
      name: 'init and quoted accessibility-shaped payload',
      source: '%%{init: {"themeVariables":{"primaryColor":"#c0ffee"}}}%%\ndetectorSnapshotDiagram\npayload {\naccTitle: Owned payload\n&amp;amp;\n%% agentic-mermaid accTitle: "Family &#10;payload"\n}\naccTitle: Visible title',
      scoped: true,
    },
    {
      name: 'leading Agentic metadata text',
      source: `---\ntitle: Wrapper title\n---\n%%{init: {"themeVariables":{"primaryColor":"#c0ffee"}}}%%\n%% agentic-mermaid accDescr: ${JSON.stringify('  Exact&#10;accTitle: inside description  ')}\ndetectorSnapshotDiagram\npayload {\naccTitle: Owned payload\n&amp;amp;\n}\naccTitle: Visible title`,
      scoped: true,
    },
  ].flatMap(row => (row.scoped ? ['render', 'parse'] as const : ['render', 'parse', 'detect'] as const)
    .map(route => ({ ...row, route }))))('captures the detected immutable descriptor even when detector code mutates the registry ($route: $name)', ({ source, scoped, route }) => {
    const base = extensionDescriptor('detector-snapshot', 'detectorSnapshotDiagram')
    let armed = false
    let unregister = () => {}
    let detections = 0
    const normalized: NormalizedMermaidSource[] = []
    const descriptor: FamilyDescriptor = {
      ...base,
      capabilityEvidence: base.capabilityEvidence.map(claim => claim.capability === 'parse' || claim.capability === 'source-preservation' ? { ...claim, state: 'native' } : claim),
      detect: line => {
        const matched = line === 'detectorsnapshotdiagram'
        if (matched && armed) { detections++; unregister() }
        return matched
      },
      statementEnds: lines => lines.map((line, index) => line.trim() === 'payload {'
        ? lines.findIndex((end, endIndex) => endIndex > index && end.trim() === '}')
        : index),
      normalizeRequest: context => { if (armed) normalized.push(context.source) },
      parse: context => {
        if (armed) normalized.push(context.source)
        return ok({ kind: 'extension', family: base.id as ExternalFamilyId, source: context.opaqueSource })
      },
    }
    unregister = registerFamily(descriptor)
    armed = true
    try {
      if (route === 'detect') expect(detectDiagramType(source)).toBe(descriptor.id)
      else if (route === 'render') expect(renderMermaidSVG(source)).toContain('>Extension</text>')
      else {
        const parsed = parseRegisteredMermaid(source)
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) throw new Error('Expected the captured extension to parse')
        expect(parsed.value.kind).toBe(descriptor.id)
        if (scoped) {
          expect(parsed.value.meta.accessibility?.title).toBe('Visible title')
          const fields = parsed.value.source.spans!.preserved.accessibilityDirectives!
            .map(span => source.slice(span.start.offset, span.end.offset).trimEnd())
          expect(fields).toHaveLength(source.includes('%% agentic-mermaid accDescr:') ? 2 : 1)
          expect(fields).toContain('accTitle: Visible title')
          expect(fields).not.toContain('accTitle: Owned payload')
          if (source.includes('&#100;')) {
            const header = parsed.value.source.spans!.preserved.header
            expect(source.slice(header.start.offset, header.end.offset)).toBe('&#100;etectorSnapshotDiagram')
          }
        }
      }
      expect(getFamily(descriptor.id)).toBeUndefined()
      expect(detections).toBe(1)
      expect(normalized).toHaveLength(route === 'detect' ? 0 : 1)
      if (route === 'detect') return
      expect(normalized[0]!.originalText).toBe(source)
      if (scoped) {
        expect(normalized[0]!.config.themeVariables).toEqual({ primaryColor: '#c0ffee' })
        expect(normalized[0]!.accessibility.title).toBe('Visible title')
        expect(normalized[0]!.familyBody).toContain(`accTitle: Owned payload\n${route === 'render' ? '&amp;' : '&amp;amp;'}`)
        if (route === 'render') expect(normalized[0]!.authoredFamilyBody).toContain('accTitle: Owned payload\n&amp;amp;')
        expect(normalized[0]!.familyBody).not.toContain('accTitle: Visible title')
        if (source.includes('Family &#10;payload')) {
          expect(normalized[0]!.familyBody).toContain(route === 'render' ? '%% agentic-mermaid accTitle: "Family \npayload"' : '%% agentic-mermaid accTitle: "Family &#10;payload"')
        }
        if (source.includes('%% agentic-mermaid accDescr:')) {
          expect(normalized[0]!.accessibility.descr).toBe(route === 'render' ? '  Exact\naccTitle: inside description  ' : '  Exact&#10;accTitle: inside description  ')
          expect(normalized[0]!.wrapperSource).toStartWith('---\ntitle: Wrapper title\n---\n')
          if (route === 'render') expect(normalized[0]!.authoredHeader).toBe('detectorSnapshotDiagram')
        }
      }
    } finally {
      unregister()
    }
  })

  test('a double-encoded header is refused, not decoded, before any owner is captured', () => {
    const unregister = registerFamily(extensionDescriptor('encoded-header', 'detectorSnapshotDiagram'))
    try {
      const source = '&amp;#100;etectorSnapshotDiagram\n  payload'
      const message = 'Character reference &amp; on line 1 stands where Mermaid syntax is required; write the character itself'
      expect(parseRegisteredMermaid(source)).toEqual({ ok: false, error: [{ code: 'REFERENCE_AS_SYNTAX', message, line: 1 }] })
      expect(() => renderMermaidSVG(source)).toThrow(message)
    } finally { unregister() }
  })

  test('rejects oversized family SVG before output transforms and security scanning', () => {
    const descriptor: FamilyDescriptor = {
      ...extensionDescriptor('svg-budget', 'svgBudgetDiagram'),
      renderSvg: () => `<svg xmlns="http://www.w3.org/2000/svg"><!--${'x'.repeat(SCENE_VALIDATION_LIMITS.maxFinalSvgBytes)}--></svg>`,
    }
    expect(() => registerFamily(descriptor)).toThrow(/failed executable registration conformance.*final SVG limit/i)
    expect(getFamily(descriptor.id)).toBeUndefined()
  })

  test('compact rendering rejects malformed split attributes at the final security gate', () => {
    const descriptor: FamilyDescriptor = {
      ...extensionDescriptor('compact-security', 'compactSecurityDiagram'),
      renderSvg: () => '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" viewBox="0 0 120 40">\n  <rect on\n load="alert(1)" width="10" height="10" />\n</svg>',
    }
    expect(() => registerFamily(descriptor)).toThrow(/failed executable registration conformance.*invalid SVG document envelope/i)
    expect(getFamily(descriptor.id)).toBeUndefined()
  })

  test('CLI, batch, and Code Mode expose the canonical registered parser', async () => {
    const descriptor: FamilyDescriptor = {
      ...extensionDescriptor('transport-parse', 'transportParseDiagram'),
      example: 'transportParseDiagram\n  example payload',
    }
    const source = 'transportParseDiagram\n  extension payload'
    const unregister = registerFamily(descriptor)
    const directory = temp.dir('agentic-mermaid-open-parse-')
    const path = join(directory, 'extension.mmd')
    writeFileSync(path, source)
    try {
      const sdk = createTracingMermaid()
      expect('parseMermaid' in sdk).toBe(false)
      const open = sdk.parseRegisteredMermaid(source)
      expect(open.ok).toBe(true)
      if (open.ok) {
        expect(open.value.kind).toBe(descriptor.id)
        expect(open.value.body.kind).toBe('extension')
        if (open.value.body.kind === 'extension') {
          expect(open.value.body.family).toBe(descriptor.id as ExternalFamilyId)
          expect(open.value.body.source).toBe(source)
        }
        expect(sdk.serializeMermaid(open.value)).toBe(`${source}\n`)
      }
      expect(buildCapabilities().families.find(row => row.id === descriptor.id)).toMatchObject({
        headers: descriptor.headers,
        example: descriptor.example,
      })

      const parsed = captureCli(() => runCli(['parse', path]))
      expect(parsed.code).toBe(0)
      expect(JSON.parse(parsed.out)).toMatchObject({
        kind: descriptor.id,
        body: { kind: 'extension', family: descriptor.id, source },
      })

      expect(runBatchLine(JSON.stringify({ op: 'parse', source }))).toMatchObject({
        ok: true,
        op: 'parse',
        data: { kind: descriptor.id, body: { kind: 'extension', family: descriptor.id, source } },
      })

      const executed = await executeInSandbox(`
        const parsed = mermaid.parseRegisteredMermaid(${JSON.stringify(source)})
        if (!parsed.ok) return parsed
        const verified = mermaid.verifyMermaid(parsed.value)
        if (!verified.ok) return verified
        return { kind: parsed.value.kind, source: mermaid.serializeMermaid(parsed.value) }
      `)
      expect(executed).toMatchObject({ ok: true, value: { kind: descriptor.id, source: `${source}\n` } })
      expect(SDK_DECLARATION).toContain('parseRegisteredMermaid(source: string): Result<ParsedDiagram')
    } finally {
      unregister()
    }
  })

  test('accepts the open ParsedDiagram envelope and parses receipt-aware layout strings through the registry', () => {
    let verifyCalls = 0
    const descriptor: FamilyDescriptor = {
      ...extensionDescriptor('reachable', 'reachableDiagram'),
      verify: () => {
        verifyCalls++
        return []
      },
    }
    const unregister = registerFamily(descriptor)
    verifyCalls = 0
    try {
      const source = 'reachableDiagram\n  extension payload'
      const parsed = parseRegisteredMermaid(source)
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) return

      expect(layoutMermaid(parsed.value)).toMatchObject({
        kind: descriptor.id,
        nodes: [{ id: 'extension-node', label: 'Extension' }],
        bounds: { w: 120, h: 40 },
      })
      expect(layoutMermaidWithReceipt(source).layout).toMatchObject({
        kind: descriptor.id,
        nodes: [{ id: 'extension-node' }],
      })

      const verifiedFromSource = verifyMermaid(source)
      const verifiedFromParsed = verifyMermaid(parsed.value)
      expect(verifiedFromSource).toMatchObject({ ok: true, layout: { kind: descriptor.id } })
      expect(verifiedFromParsed).toMatchObject({ ok: true, layout: { kind: descriptor.id } })
      expect(verifyCalls).toBe(2)
    } finally {
      unregister()
    }
  })

  test('diagnoses partial layout hooks and rejects native layout or verify claims without the public projection tuple', () => {
    const base = extensionDescriptor('partial-projection', 'partialProjectionDiagram')
    const svgWithoutLayout: FamilyDescriptor = {
      ...base,
      layout: undefined,
      projectPositioned: undefined,
      capabilityEvidence: base.capabilityEvidence.map(claim => {
        if (claim.capability === 'verify') return { ...claim, state: 'diagnosed' }
        if (claim.capability === 'layout' || claim.capability === 'svg') return { ...claim, state: 'absent' }
        return claim
      }),
    }
    expect(() => registerFamily(svgWithoutLayout)).toThrow(/cannot render SVG without a layout hook/)

    const partial: FamilyDescriptor = {
      ...base,
      projectPositioned: undefined,
      capabilityEvidence: base.capabilityEvidence.map(claim => (claim.capability === 'verify' || claim.capability === 'layout' ? { ...claim, state: 'diagnosed' } : claim)),
    }

    expect(() =>
      registerFamily({
        ...partial,
        capabilityEvidence: partial.capabilityEvidence.map(claim => (claim.capability === 'verify' ? { ...claim, state: 'native' } : claim)),
      }),
    ).toThrow(/capability "verify" claims "native" but its hooks require "diagnosed"/)
    expect(() =>
      registerFamily({
        ...partial,
        capabilityEvidence: partial.capabilityEvidence.map(claim => (claim.capability === 'layout' ? { ...claim, state: 'native' } : claim)),
      }),
    ).toThrow(/capability "layout" claims "native" but its hooks require "diagnosed"/)

    const unregister = registerFamily(partial)
    try {
      const source = 'partialProjectionDiagram\n  payload'
      expect(getFamily(partial.id)?.capabilityEvidence).toEqual(expect.arrayContaining([expect.objectContaining({ capability: 'verify', state: 'diagnosed' }), expect.objectContaining({ capability: 'layout', state: 'diagnosed' }), expect.objectContaining({ capability: 'svg', state: 'native' })]))
      expect(renderMermaidSVG(source)).toContain('>Extension</text>')

      const parsed = parseRegisteredMermaid(source)
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) return
      expect(() => layoutMermaid(parsed.value)).toThrow(/no public layout projection registered/i)
      expect(verifyMermaid(parsed.value)).toMatchObject({
        ok: false,
        warnings: expect.arrayContaining([
          expect.objectContaining({
            code: 'RENDER_FAILED',
            reason: expect.stringMatching(/no public layout projection registered/i),
          }),
        ]),
      })
    } finally {
      unregister()
    }
  })

  test('rejects throwing verify and layout hooks before they can advertise native support', () => {
    const verifyFailure: FamilyDescriptor = {
      ...extensionDescriptor('verify-failure', 'verifyFailureDiagram'),
      verify: () => {
        throw new Error('verify exploded')
      },
    }
    const layoutFailure: FamilyDescriptor = {
      ...extensionDescriptor('layout-failure', 'layoutFailureDiagram'),
      layout: () => {
        throw new Error('layout exploded')
      },
    }
    expect(() => registerFamily(verifyFailure)).toThrow(/verify exploded/)
    expect(() => registerFamily(layoutFailure)).toThrow(/layout exploded/)
    expect(getFamily(verifyFailure.id)).toBeUndefined()
    expect(getFamily(layoutFailure.id)).toBeUndefined()
  })

  test('verify reports a registered hook defect as INTERNAL_ERROR with the ordinary render outcome', () => {
    // Hooks that witness their example but raise a runtime error on other
    // input: a defect in the family, not in the author's source.
    const base = extensionDescriptor('runtime-defect', 'runtimeDefectDiagram')
    const defective: FamilyDescriptor = {
      ...base,
      verify: body => {
        if (body.kind === 'extension' && body.source.includes('verify-defect')) throw new TypeError('verify defect')
        return []
      },
      layout: context => {
        if (context.source.text.includes('layout-defect')) throw new TypeError('layout defect')
        return { width: 120, height: 40, projectionDefect: context.source.text.includes('projection-defect') } as { width: number; height: number }
      },
      projectPositioned: context => {
        if ((context.positioned as { projectionDefect?: boolean }).projectionDefect) throw new TypeError('projection defect')
        return base.projectPositioned!(context)
      },
    }
    const unregister = registerFamily(defective)
    try {
      for (const [payload, reason, defaultRender] of [
        // Only verify runs the verify hook and projects the positioned view,
        // so an ordinary render still draws what nothing has checked.
        ['verify-defect', 'verify hook failed: verify defect', 'succeeds-unchecked'],
        ['projection-defect', 'projectPositioned hook failed: projection defect', 'succeeds-unchecked'],
        // Every render lays out.
        ['layout-defect', 'layout hook failed: layout defect', 'fails'],
      ] as const) {
        const source = `runtimeDefectDiagram\n  ${payload}`
        if (defaultRender === 'fails') expect(() => renderMermaidSVG(source), payload).toThrow()
        else expect(renderMermaidSVG(source), payload).toContain('<svg')
        const result = verifyMermaid(source)
        expect(result.ok, payload).toBe(false)
        expect(
          result.warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR'),
          payload,
        ).toEqual([{ code: 'INTERNAL_ERROR', reason: expect.stringContaining(reason), defaultRender }])
      }
    } finally {
      unregister()
    }
  })

  test('reports unavailable layout/verify capabilities and keeps extension mutation diagnosed', () => {
    const base = extensionDescriptor('unavailable', 'unavailableDiagram')
    const unavailable: FamilyDescriptor = {
      ...base,
      verify: undefined,
      layout: undefined,
      projectPositioned: undefined,
      renderSvg: undefined,
      capabilityEvidence: base.capabilityEvidence.map(claim => {
        if (claim.capability === 'verify') return { ...claim, state: 'diagnosed' }
        if (claim.capability === 'layout' || claim.capability === 'svg') return { ...claim, state: 'absent' }
        return claim
      }),
    }
    const mutationBase = extensionDescriptor('mutation-diagnosed', 'mutationDiagnosedDiagram')
    const mutationDiagnosed: FamilyDescriptor = {
      ...mutationBase,
      mutate: body => ok(body),
    }
    const unregisterUnavailable = registerFamily(unavailable)
    const unregisterMutation = registerFamily(mutationDiagnosed)
    try {
      const parsed = parseRegisteredMermaid('unavailableDiagram\n  payload')
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) return
      expect(() => layoutMermaid(parsed.value)).toThrow(/no public layout projection registered/i)
      const result = verifyMermaid(parsed.value)
      expect(result.ok).toBe(false)
      expect(result.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'RENDER_FAILED', reason: expect.stringMatching(/no verify hook registered/) }), expect.objectContaining({ code: 'RENDER_FAILED', reason: expect.stringMatching(/no public layout projection registered/) })]))
      expect(getFamily(mutationDiagnosed.id)?.capabilityEvidence.find(claim => claim.capability === 'mutation')?.state).toBe('diagnosed')

      const mutationClaim: FamilyDescriptor = {
        ...extensionDescriptor('mutation-native-claim', 'mutationNativeClaimDiagram'),
        mutate: body => ok(body),
        capabilityEvidence: extensionDescriptor('mutation-native-claim', 'mutationNativeClaimDiagram').capabilityEvidence.map(claim => (claim.capability === 'mutation' ? { ...claim, state: 'native' } : claim)),
      }
      expect(() => registerFamily(mutationClaim)).toThrow(/mutation.*claims "native".*require "diagnosed"/)
    } finally {
      unregisterMutation()
      unregisterUnavailable()
    }
  })
})
