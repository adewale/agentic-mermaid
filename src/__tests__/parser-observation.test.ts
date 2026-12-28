import { describe, expect, test } from 'bun:test'
import { getFamily, knownBuiltinFamilies } from '../agent/core.ts'
import { parseClassDiagram } from '../class/parser.ts'
import { renderMermaidSVG } from '../index.ts'
import { parseMermaid } from '../parser.ts'
import { withPerformanceExperiments } from '../experimental-performance.ts'
import { parseSequenceDiagram } from '../sequence/parser.ts'
import { observeParserMutation, observeParserStatement, type ParserObservation, withParserObservation } from '../shared/parser-observation.ts'
import { parseWardleyBody } from '../wardley/body.ts'
import { parseCynefin } from '../cynefin/parser.ts'
import { parseVennDiagram } from '../venn/parser.ts'
import { parseZenUML } from '../zenuml/parser.ts'

describe('observing a source whose lines are first told from accessibility directives', () => {
  const observed = (family: string, source: string): ParserObservation[] => {
    const events: ParserObservation[] = []
    withParserObservation(family, event => { events.push(event) }, () => renderMermaidSVG(source))
    return events
  }

  test.each([
    ['flowchart', 'flowchart TD\nA --> B\naccTitle Sales'],
    ['kanban', 'kanban\n  Todo\n    a\n accTitle Sales'],
    ['class', 'classDiagram\nclass A {\n  +a\n}\naccTitle Sales figures'],
  ])('%s reports nothing the diagram does not hold', (family, source) => {
    const events = observed(family, source)
    expect(events.length).toBeGreaterThan(0)
    expect(events).toEqual(observed(family, source.replace('accTitle', 'accTitle:')))
  })

  test('C4 reports each statement once', () => {
    const statements = ['C4Context', 'accTitle: Sales', 'Person(a, "A")', 'System(b, "B")', 'Rel(a, b, "uses")']
    expect(observed('c4', statements.join('\n')).filter(event => event.unit === 'statement' && event.kind !== 'trivia').map(event => event.text)).toEqual(statements)
  })
})

test('structured statement observations preserve authored controls without giving callbacks parser ownership', () => {
  const events: ParserObservation[] = []
  const diagram = withParserObservation('sequence', event => {
    events.push(event)
    if (event.unit === 'statement' && event.kind === 'message' && event.value) {
      ;(event.value as any).message.from = 'Callback replacement'
    }
  }, () => parseSequenceDiagram(['sequenceDiagram', 'autonumber 10 2', 'A->>B: Original', 'autonumber off', 'B->>A: Done']))
  expect(diagram.messages.map(message => [message.from, message.to, message.number])).toEqual([['A', 'B', 10], ['B', 'A', undefined]])
  expect(events.filter(event => event.unit === 'statement' && event.kind === 'autonumber').map(event => event.value)).toEqual([
    { kind: 'autonumber', numbering: { next: 10, step: 2 } },
    { kind: 'autonumber', numbering: null },
  ])
  let reads = 0
  const unobserved = { get payload() { reads++; return 'unused' } }
  observeParserStatement('sequence', 'unused', '', undefined, unobserved)
  expect(reads).toBe(0)
})

describe('family parser observation', () => {
  test('selective mutation observation avoids reading excluded payloads and restores the enclosing scope', () => {
    const events: ParserObservation[] = []
    const unused = { get children(): never { throw new Error('excluded payload was traversed') } }
    withParserObservation('block', event => events.push(event), () => {
      withParserObservation('block', event => events.push(event), () => {
        observeParserMutation('block', 'upsert-block', unused)
        observeParserMutation('block', 'generate-id', 'anonymous-1')
      }, { mutations: ['generate-id'] })
      observeParserMutation('block', 'upsert-block', { id: 'outer' })
    })
    expect(events.map(event => [event.kind, event.value])).toEqual([['generate-id', 'anonymous-1'], ['upsert-block', { id: 'outer' }]])
  })
  for (const family of knownBuiltinFamilies()) {
    test(`${family}: public SVG is identical with actual family-parser consumption/build observation`, () => {
      const source = getFamily(family)!.example
      const events: ParserObservation[] = []
      // Observe actual parser work rather than an exact positioned-cache hit.
      const render = () => withPerformanceExperiments(['text-spans'], () => renderMermaidSVG(source))
      const control = render()
      const observed = withParserObservation(
        family,
        event => events.push(event),
        render,
      )
      expect(observed).toBe(control)
      expect(events.some(event => event.unit === 'statement')).toBe(true)
      expect(events.some(event => event.unit === 'mutation')).toBe(true)
      expect(events.every(event => event.family === family)).toBe(true)
    })
  }
  test('snapshots Wardley writes before a component is redeclared', () => {
    const events: ParserObservation[] = []
    const source = 'wardley-beta\ncomponent API [0.8,0.2]\ncomponent API [0.6,0.4]\ncomponent DB [0.3,0.7]\nAPI -> DB'
    const body = withParserObservation('wardley', event => events.push(event), () => parseWardleyBody(source))
    expect(body.nodes.find(node => node.id === 'API')).toMatchObject({ x: 40, y: 60 })
    expect(events.filter(event => event.kind === 'add-node').map(event => event.value)).toEqual([
      expect.objectContaining({ id: 'API', x: 20, y: 80 }),
      expect.objectContaining({ id: 'API', x: 40, y: 60 }),
      expect.objectContaining({ id: 'DB', x: 70, y: 30 }),
    ])
    expect(events.filter(event => event.kind === 'add-link').map(event => event.value)).toEqual([{ source: 'API', target: 'DB', dashed: false }])
    for (const event of events.filter(event => event.unit === 'statement')) expect(source.slice(event.source!.offset, event.source!.endOffset)).toBe(event.text!)
  })

  test('records Cynefin domain items and transitions at their actual ordered writes', () => {
    const events: ParserObservation[] = []
    const source = 'cynefin-beta\ncomplex\n  "Explore"\nclear\n  "Operate"\ncomplex --> clear: "Learn"'
    withParserObservation('cynefin', event => events.push(event), () => parseCynefin(source))
    expect(events.filter(event => event.unit === 'mutation').map(event => [event.kind, event.value])).toEqual([
      ['add-item', { domain: 'complex', index: 0, item: { $type: 'DomainItem', label: 'Explore' } }],
      ['add-domain', { $type: 'DomainBlock', domain: 'complex', items: [{ $type: 'DomainItem', label: 'Explore' }] }],
      ['add-item', { domain: 'clear', index: 0, item: { $type: 'DomainItem', label: 'Operate' } }],
      ['add-domain', { $type: 'DomainBlock', domain: 'clear', items: [{ $type: 'DomainItem', label: 'Operate' }] }],
      ['add-transition', { $type: 'Transition', from: 'complex', to: 'clear', label: 'Learn' }],
    ])
    for (const event of events.filter(event => event.unit === 'statement')) expect(source.slice(event.source!.offset, event.source!.endOffset)).toBe(event.text!)
  })

  test('Venn observation keeps authored subset values and style ownership', () => {
    const events: ParserObservation[] = []
    const source = 'venn-beta\nset A["Frontend"]:20\nset B["Backend"]:12\nunion A,B["Shared"]:3\nstyle A,B fill: "#fff"'
    withParserObservation('venn', event => events.push(event), () => parseVennDiagram(source))
    expect(events.filter(event => event.kind === 'add-subset').map(event => event.value)).toEqual([
      { sets: ['A'], size: 20, label: 'Frontend' },
      { sets: ['B'], size: 12, label: 'Backend' },
      { sets: ['A', 'B'], size: 3, label: 'Shared' },
    ])
    expect(events.filter(event => event.kind === 'add-style').map(event => event.value)).toEqual([{ targets: ['A', 'B'], styles: [['fill', '#fff']] }])
    expect(events.filter(event => event.unit === 'statement').map(event => event.source?.line)).toEqual([2, 3, 4, 5])
  })

  test('snapshots actual Class writes before later member and label changes, keeping endpoint sides and namespace membership', () => {
    const source = ['classDiagram', 'namespace Outer {', 'class A', 'class A["Alpha"] {', '+String name', '}', 'A <-- B : calls', '}']
    const events: ParserObservation[] = []
    const observed = withParserObservation(
      'class',
      event => events.push(event),
      () => parseClassDiagram(source),
    )
    expect(observed).toEqual(parseClassDiagram(source))
    expect(events.find(event => event.kind === 'add-class')?.value).toMatchObject({ id: 'A', label: 'A', attributes: [], methods: [] })
    expect(events.filter(event => event.kind === 'claim-member').map(event => event.value)).toEqual([{ id: 'A', parent: 'Outer' }])
    expect(events.find(event => event.kind === 'add-relationship')?.value).toMatchObject({ from: 'A', to: 'B', type: 'association', markerAt: 'from', label: 'calls' })
    expect(events.find(event => event.unit === 'statement' && event.kind === 'relationship')?.source).toMatchObject({ line: 7, unit: 'normalized' })
  })

  test('records consumed Flowchart fragments and ordered class/group mutations without replaying final graph state', () => {
    const source = 'flowchart TD\nsubgraph S[First]\nA["Nested [label]"] o--x B\nend\nclass A warm\nclass A cool\nsubgraph S[Later]\nC\nend'
    const events: ParserObservation[] = []
    const observed = withParserObservation(
      'flowchart',
      event => events.push(event),
      () => parseMermaid(source),
    )
    expect(observed).toEqual(parseMermaid(source))
    expect(events.filter(event => event.kind === 'append-class').map(event => event.value)).toEqual([
      { id: 'A', name: 'warm', classes: 'warm' },
      { id: 'A', name: 'cool', classes: 'warm cool' },
    ])
    expect(events.filter(event => event.kind === 'close-group').map(event => event.value)).toEqual([
      { id: 'S', label: 'First', members: ['A', 'B'], children: [] },
      { id: 'S', label: 'First', members: ['A', 'B', 'C'], children: [] },
    ])
    expect(events.find(event => event.kind === 'add-edge')?.value).toMatchObject({ source: 'A', target: 'B', startMarker: 'circle', endMarker: 'cross', hasArrowStart: true, hasArrowEnd: true })
    expect(events.filter(event => event.unit === 'token').map(event => [event.kind, event.text])).toEqual([
      ['quoted-node', 'A["Nested [label]"]'],
      ['link', 'o--x'],
      ['node', 'B'],
      ['node', 'C'],
    ])
  })

  test('records a reopened State composite under the parent it was first declared in', () => {
    const source = 'stateDiagram-v2\nstate P {\nstate A {\nx\n--\ny\n}\n}\nstate A {\nz\n}\nstate Q {\nstate P {\nw\n}\n}'
    const events: ParserObservation[] = []
    const observed = withParserObservation('state', event => events.push(event), () => parseMermaid(source))
    expect(observed).toEqual(parseMermaid(source))
    const groups = (kind: string) => events.filter(event => event.kind === kind).map(event => [(event.value as { id: string }).id, (event.value as { parent?: string }).parent])
    expect(groups('open-group')).toEqual([['P', undefined], ['A', 'P'], ['A', 'P'], ['Q', undefined], ['P', undefined]])
    expect(groups('close-group')).toEqual([['A', 'P'], ['P', undefined], ['A', 'P'], ['P', undefined], ['Q', undefined]])
    expect(groups('resolve-group-owner')).toEqual([['P', undefined], ['A', 'P'], ['Q', undefined]])
  })

  test('records Sequence builder calls with both marker sides, labels and block parentage', () => {
    const source = ['sequenceDiagram', 'participant A as Alice', 'alt Outer', 'loop Inner', 'A<<->>B: hello', 'end', 'end']
    const events: ParserObservation[] = []
    const observed = withParserObservation(
      'sequence',
      event => events.push(event),
      () => parseSequenceDiagram(source),
    )
    expect(observed).toEqual(parseSequenceDiagram(source))
    expect(events.find(event => event.kind === 'participant.apply')?.value).toMatchObject({ kind: 'declare', id: 'A', label: 'Alice' })
    expect(events.find(event => event.kind === 'add-message')?.value).toMatchObject({ from: 'A', to: 'B', label: 'hello', startHead: 'filled', endHead: 'filled' })
    expect(events.filter(event => event.kind === 'open-block').map(event => event.value)).toEqual([expect.objectContaining({ id: 1, block: expect.objectContaining({ type: 'alt', label: 'Outer' }) }), expect.objectContaining({ id: 2, block: expect.objectContaining({ type: 'loop', label: 'Inner', parent: 1 }) })])
  })

  test('Zen observes actual consumed spans and copied appends before readdressing or a later rejection', () => {
    const source = '---\r\ntitle: Observed\r\n---\r\nzenuml\r\naccTitle: Request\r\nAPI as Gateway\r\nAPI.call("🙂,{ }") {\r\n  B->API: https://example/a//b?x={}\r\n}\r\n'
    const events: ParserObservation[] = []
    const body = withParserObservation('zenuml', event => events.push(event), () => parseZenUML(source))
    expect(body).toEqual(parseZenUML(source))
    const statements = events.filter(event => event.unit === 'statement')
    expect(statements.map(event => event.text)).toEqual(['API as Gateway', 'API.call("🙂,{ }")', '{', 'B->API: https://example/a//b?x={}', '}'])
    for (const event of statements) {
      expect(event.source?.unit).toBe('physical')
      expect(source.slice(event.source!.offset, event.source!.endOffset)).toBe(event.text!)
    }
    expect(events.filter(event => event.kind === 'append-statement').map(event => event.value)).toMatchObject([
      { kind: 'message', from: 'B', to: 'API', label: 'https://example/a//b?x={}' },
      { kind: 'call', to: 'API', label: 'call("🙂,{ }")', children: [{ kind: 'message', from: 'B', to: 'API' }] },
    ])
    const readdressed: ParserObservation[] = []
    const renamed = withParserObservation('zenuml', event => readdressed.push(event), () => parseZenUML('zenuml\n"statement:1"\nA->B: first'))
    expect(renamed.statements[0]!.id).toBe('statement:2')
    expect(readdressed.find(event => event.kind === 'append-statement')?.value).toMatchObject({ id: 'statement:1' })
    expect(readdressed.find(event => event.kind === 'readdress-statement')?.value).toEqual({ from: 'statement:1', to: 'statement:2' })
    const rejected: ParserObservation[] = []
    expect(() => withParserObservation('zenuml', event => rejected.push(event), () => parseZenUML('zenuml\nA->B: consumed\n}'))).toThrow('Unmatched ZenUML closing brace')
    expect(rejected.find(event => event.kind === 'append-statement')?.value).toMatchObject({ kind: 'message', label: 'consumed' })
    expect(rejected.filter(event => event.unit === 'statement').map(event => event.text)).toEqual(['A->B: consumed', '}'])
  })

  test('restores nested observers after rejection and isolates parser calls made by callbacks', () => {
    const outer: ParserObservation[] = [],
      inner: ParserObservation[] = []
    let nested = false
    withParserObservation(
      'class',
      event => {
        outer.push(event)
        if (!nested) {
          nested = true
          parseClassDiagram(['classDiagram', 'class CallbackOnly'])
        }
      },
      () => {
        parseClassDiagram(['classDiagram', 'class Before'])
        expect(() =>
          withParserObservation(
            'flowchart',
            event => inner.push(event),
            () => parseMermaid('flowchart TD\nA -->'),
          ),
        ).toThrow()
        parseClassDiagram(['classDiagram', 'class After'])
      },
    )
    parseClassDiagram(['classDiagram', 'class Outside'])
    expect(outer.filter(event => event.kind === 'add-class').map(event => (event.value as { id: string }).id)).toEqual(['Before', 'After'])
    expect(inner.some(event => event.kind === 'add-node')).toBe(true)
    expect(() =>
      withParserObservation(
        'class',
        () => {
          throw new Error('observer failed')
        },
        () => parseClassDiagram(['classDiagram', 'class Throws']),
      ),
    ).toThrow('observer failed')
    expect(() => parseClassDiagram(['classDiagram', 'class Safe'])).not.toThrow()
  })

  test('does not retain an observation scope across an async return', async () => {
    const events: ParserObservation[] = []
    let finish: Promise<void> | undefined
    expect(() =>
      withParserObservation(
        'class',
        event => events.push(event),
        () => {
          finish = Promise.resolve().then(() => {
            parseClassDiagram(['classDiagram', 'class Later'])
          })
          return finish
        },
      ),
    ).toThrow('must be synchronous')
    await finish
    expect(events).toEqual([])
  })
})
