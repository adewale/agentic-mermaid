import { describe, expect, test } from 'bun:test'
import { DefaultBackend, createMermaidRenderer, registerBackend, renderMermaidSVG } from '../index.ts'
import { getFamily, mutate, parseClassDiagram, parseErDiagram, parseRegisteredMermaid, parseSequenceDiagram, type FamilyDescriptor } from '../agent/index.ts'
import { effectiveFamilyLayoutContext } from '../layout/family-layout-context.ts'
import { resolveRenderRequestForExecution, resolvedFamilyRenderContextOf } from '../render-contract.ts'

// Prepared label text is shared unfrozen between our own stages. It leaves our
// code in three places: a parsed body, the document a host backend is given, and
// what a built-in family's hooks return to a host. A holder there must not be
// able to change what a later render draws.

/** Every object of prepared text under a value: a display plan, a measured
 * block, and all they hold. */
function preparedText(root: unknown): object[] {
  const found: object[] = [], seen = new Set<object>()
  const visit = (value: unknown, inside: boolean): void => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return
    seen.add(value)
    const text = inside || 'lineStarts' in value || 'lineBlocks' in value
    if (text) found.push(value)
    for (const child of value instanceof Map ? value.values() : Object.values(value)) visit(child, text)
  }
  visit(root, false)
  return found
}

/** Write to an object each way a holder can; the ways that did not throw. */
function writesAccepted(target: object): string[] {
  const key = Object.keys(target)[0] ?? 'length'
  const attempts: Record<string, () => unknown> = {
    assign: () => { Reflect.apply(Object.assign, Object, [target, { [key]: 'Forged' }]) },
    delete: () => { delete (target as Record<string, unknown>)[key] },
    define: () => Object.defineProperty(target, 'forged', { value: 'Forged' }),
    ...(Array.isArray(target) ? { push: () => target.push('Forged') } : {}),
  }
  return Object.entries(attempts).filter(([name, attempt]) => {
    if (name === 'delete' && !Object.hasOwn(target, key)) return false
    try { attempt(); return true } catch (error) { return !(error instanceof TypeError) }
  }).map(([name]) => name)
}

const LABELS: ReadonlyArray<readonly [string, string]> = [
  ['flowchart', 'flowchart LR\n  A["#lt;b#gt;one#lt;/b#gt;"] --> B[two <b>bold</b>]'],
  ['state', 'stateDiagram-v2\n  s : #lt;b#gt;one#lt;/b#gt;\n  s --> t'],
  ['class', 'classDiagram\n  class A["#lt;b#gt;one#lt;/b#gt;"]\n  A --> B : #35;1'],
  ['er', 'erDiagram\n  A["#lt;b#gt;one#lt;/b#gt;"] ||--o{ B : "#35;1"'],
  ['sequence', 'sequenceDiagram\n  participant A as #lt;b#gt;one#lt;/b#gt;\n  A->>B: #35;1'],
  ['journey', 'journey\n  section #lt;b#gt;one#lt;/b#gt;\n  Make #35;1: 5: Me'],
  ['agentflow', 'agentflow-beta\n  a[A]@{ shape: task, label: "One <b>two</b>" }\n  b[B]\n  a --> b'],
]

describe('prepared text that leaves our code cannot be written to', () => {
  test.each(LABELS)('by the holder of a parsed %s body', (_family, source) => {
    const before = renderMermaidSVG(source)
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('The source must parse')
    const text = preparedText(parsed.value)
    expect(text.length).toBeGreaterThan(0)
    expect(text.flatMap(writesAccepted)).toEqual([])
    expect(renderMermaidSVG(parsed.value)).toBe(before)
    expect(renderMermaidSVG(`${source}\n%% again`)).toBe(before)
  })

  test.each([
    ['class', parseClassDiagram, LABELS[2]![1]], ['er', parseErDiagram, LABELS[3]![1]], ['sequence', parseSequenceDiagram, LABELS[4]![1]],
  ] as ReadonlyArray<readonly [string, (source: string) => unknown, string]>)('by the holder of a %s model from its public parser', (_family, parse, source) => {
    const text = preparedText(parse(source))
    expect(text.length).toBeGreaterThan(0)
    expect(text.flatMap(writesAccepted)).toEqual([])
  })

  test('by the holder of an edited body', () => {
    const parsed = parseRegisteredMermaid(LABELS[0]![1])
    if (!parsed.ok) throw new Error('The source must parse')
    const edited = mutate(parsed.value, { kind: 'add_node', id: 'C', label: 'three' })
    if (!edited.ok) throw new Error('The edit must apply')
    const text = preparedText(edited.value)
    expect(text.length).toBeGreaterThan(0)
    expect(text.flatMap(writesAccepted)).toEqual([])
  })

  test.each([...LABELS, ['wrapped', 'flowchart LR\n  A["A label long enough that it <i>wraps</i> on to a second line, extra\u00adordinary"]'], ['gantt', 'gantt\n  dateFormat YYYY-MM-DD\n  section S\n  One <b>two</b> :a, 2024-01-01, 3d']] as const)('by a host backend drawing %s', (_family, source) => {
    const id = 'backend:test/prepared-text-writer'
    let writes: ((target: object) => string[]) | undefined, seen = 0
    const accepted: string[] = []
    const unregister = registerBackend({
      ...DefaultBackend, id,
      capabilities: DefaultBackend.capabilities.map(claim => ({ ...claim, target: id })),
      render(document, context) {
        const text = preparedText(document)
        seen += text.length
        if (writes) accepted.push(...text.flatMap(writes))
        return DefaultBackend.render(document, context)
      },
    }, { compatibility: { core: '^0.6.0', scene: '^2.0.0' }, provenance: { owner: 'prepared-text-exits-test', source: 'test' } })
    try {
      const host = createMermaidRenderer({ backendPolicy: { selectBackend: () => id } })
      const before = host.renderMermaidSVG(source)
      seen = 0
      writes = writesAccepted
      expect(host.renderMermaidSVG(`${source}\n%% written`)).toBe(before)
      expect(seen).toBeGreaterThan(0)
      expect(accepted).toEqual([])
      writes = undefined
      expect(host.renderMermaidSVG(`${source}\n%% after`)).toBe(before)
    } finally { unregister() }
  })

  // A host reaches these hooks through the public descriptor, and may wrap them
  // in a family it registers.
  test.each(LABELS)('by a host calling the %s family\'s layout and Scene hooks', (_family, source) => {
    const before = renderMermaidSVG(source)
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('The source must parse')
    const family: FamilyDescriptor = getFamily(parsed.value.kind)!
    expect(getFamily(parsed.value.kind)).toBe(family)
    const request = resolveRenderRequestForExecution(source, {}, 'svg')
    const result = family.layout!(effectiveFamilyLayoutContext(request, request.source))
    const positioned = 'positioned' in result ? result.positioned : result
    const scene = family.lowerScene!({ positioned, colors: request.appearance.colors, resolved: resolvedFamilyRenderContextOf(request) })
    for (const held of [positioned, scene]) {
      const text = preparedText(held)
      expect(text.length).toBeGreaterThan(0)
      expect(text.flatMap(writesAccepted)).toEqual([])
    }
    expect(renderMermaidSVG(`${source}\n%% after`)).toBe(before)
  })
})
