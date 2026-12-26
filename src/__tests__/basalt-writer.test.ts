// Basalt's one graph writer (src/basalt/svg/graph-document.ts), from the
// public path and from finished layouts with a seeded value: its bytes and
// receipts against the original pipeline's, its records against its own bytes,
// and what it refuses.
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { describe, expect, test } from 'bun:test'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { renderMermaidASCII, renderMermaidSVG } from '../index.ts'
import { verifyMermaid } from '../agent/index.ts'
import { withResolvedRouteGraphRequest } from '../basalt/graph/resolved-produce.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { commonHeader } from '../basalt/svg/common-header.ts'
import { withWrittenGraphSvgPaint, type WrittenGraphDocument } from '../basalt/svg/graph-document.ts'
import { certifyWrittenGraphPaint } from '../basalt/svg/paint-read.ts'
import { attribute } from '../basalt/svg/written-attributes.ts'
import { applyOutputSecurityPolicy } from '../output-security.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { visitTypedPathSegments, type TypedPathSegment } from '../scene/bounds.ts'
import type { PaintGeometryRead } from '../scene/inspection.ts'
import { paintFailureIsDrawable, paintPathRings } from '../scene/paint-certification.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'
import { buildStyleBlock, visitSvgOpenTagParts, type DiagramColors } from '../theme.ts'
import type { RenderOptions } from '../types.ts'
import { expectOriginalRender, onBasalt, paintRecords, renderOnBasalt, writeFinished as write } from './helpers/basalt-public.ts'
import { useTestChildren } from './helpers/test-child.ts'

const runTestChild = useTestChildren(30_000)

/** One finished layout, its rows changed by `seed` before anything is drawn. */
function finished(source: string, options: RenderOptions = {}, seed?: (state: RouteStorage) => void) {
  return withResolvedRouteGraphRequest(resolveRenderRequestForExecution(source, options, 'svg'), scope => scope.withProducer(producer => {
    const value = producer.produce()
    seed?.(value.state)
    return value
  }))
}
// Asks for certification, as verify does (plan decision 45).
const finish = (output: WrittenGraphDocument) => withCertificationAsked('refuse', () => withWrittenGraphSvgPaint(output, undefined, (paint, secure) => ({ ...secure(), paint: paint! })))

// Every mark the writer draws, under the presentation options that change its
// bytes. The original pipeline is the oracle: same SVG, same receipt.
const SOURCES: Record<string, string> = {
  'an empty graph': 'flowchart TD',
  'a title alone': '---\ntitle: Empty state title\n---\nstateDiagram-v2',
  'nodes, typography and authored paint': 'flowchart LR\nA["Protected var(--_node-fill) url(#bm-shadow) & <b>Read</b> 界 é"] --> B("Rounded<br/>second line")\nclassDef hot fill:#ccffcc,stroke:#116633,stroke-width:3px,stroke-dasharray:5px 2px,color:#003300\nclass A hot\nclick A "https://example.com/a?x=1&y=2"',
  'accessible text': '---\ntitle: "A wider source title"\n---\nflowchart TD\nA[Alpha]\naccTitle: Accessible & protected\naccDescr: Description var(--_node-fill)',
  'links holding a tab, a control character or their references': 'flowchart LR\nA --> B --> C --> D\nclick A href "https://example.test/a\tb"\nclick B "https://example.test/a\u0001b"\nclick C href "https://example.test/a&Tab;b&#1;"\nclick D "mailto:a\u0085@example.test"',
  'terminals, decisions and double circles': 'flowchart LR\nA((Ready)) --> D{Proceed?}\nD --> E(-Result-)\nE --> F(((Double)))\nF --> G([Stadium])',
  'compound outlines': 'flowchart LR\nA[(Database)] --> B[[Subroutine]] --> C@{ shape: div-rect, label: "Divided" } --> D@{ shape: win-pane, label: "Pane" } --> E@{ shape: lin-rect, label: "Lined" } --> F[|borders:none|Borderless] --> G[|borders:l|Left]\nstyle A stroke-width:2.125px,stroke-dasharray:5px 2px\nstyle F stroke-width:32px,fill:none',
  'semantic paths': 'flowchart LR\nA@{ shape: doc, label: "Doc" } --> B@{ shape: docs, label: "Docs" } --> C@{ shape: lin-doc, label: "Lined" } --> D@{ shape: tag-doc, label: "Tagged" } --> E@{ shape: flag, label: "Flag" }\nE --> F@{ shape: bow-rect, label: "Bow" } --> G@{ shape: cloud, label: "Cloud" } --> H@{ shape: brace, label: "Brace" } --> I@{ shape: braces, label: "Both" } --> J@{ shape: delay, label: "Delay" } --> K@{ shape: text, label: "Text" }',
  'icons and images': 'flowchart LR\nI@{ icon: "book", form: "square", h: 50, label: "<b>Read</b><br/>Known" }\nF@{ icon: "fa:user", label: "Fallback" }\nP@{ img: "https://example.test/image.svg", label: "Image" }\nM@{ icon: "book", shape: "cloud", label: "Media" }\nI --> F --> P --> M',
  'edges, markers and link styles': 'flowchart LR\nA[Alpha] o--o B[Beta]\nB x--x C{Gamma}\nC <--> A\nA -.-> C\nB ==> A\nC ~~~ B\nA A@--> C\nB --> B\nlinkStyle 0 stroke:#ff0000,stroke-width:3px\nlinkStyle 1 stroke:rgb(10 20 30),stroke-width:2.123456789012345px',
  'curves, animation and edge labels': 'flowchart LR\nA named@-->|"Read <b>bold</b><br/>second line 界 é"| B\nA -->|مرحبا| C\nB ~~~|Still labeled| C\nnamed@{ curve: basis, animate: true }',
  'nested styled groups': 'flowchart LR\nsubgraph outer [Outer & title]\nsubgraph inner [Inner]\nA[Alpha] --> B(Beta)\nend\nC[Gamma]\nend\nB --> C\nouter --> D\nstyle inner fill:#ddffdd,stroke:#116633,stroke-width:2px,stroke-dasharray:3 1\nstyle outer stroke:#00f',
  'state terminals, regions and notes': 'stateDiagram-v2\n[*] --> Active\nstate Active {\n[*] --> Off\nOff --> On : press\n--\n[*] --> Idle\n}\nstate fork <<fork>>\nActive --> fork\nfork --> Done\nnote right of Done : Actual node note\nnote left of Active\nSecond line\nend note\nnote "floating" as N1',
  'swimlane bands and turned titles': '---\nconfig:\n  layout: swimlane\n---\nflowchart LR\nsubgraph One[First lane]\nA[Alpha]\nend\nsubgraph Two[Second lane]\nB[Beta]\nend\nA -->|caption| B\nstyle One stroke:#663399,stroke-width:3px',
  'paint past the canvas': '---\ntitle: Wider title\n---\nflowchart TD\nA[Action]\nstyle A stroke-width:128px',
}
const OPTIONS: Record<string, RenderOptions> = {
  default: {},
  'compact, prefixed, shadowed, styled': { compact: true, idPrefix: 'w-', shadow: true, font: 'IBM Plex Sans', padding: 13.141592653589793, style: { roles: { node: { cornerRadius: 7.25 }, group: { cornerRadius: 7 }, edge: { bendRadius: 12, lineWidth: 0.9 } } } },
  'strict, transparent, another palette': { security: 'strict', transparent: true, fg: '#00ff00' },
}
describe('the writer draws the original bytes with the original receipt', () => {
  test.each(Object.keys(SOURCES))('%s', name => { for (const options of Object.values(OPTIONS)) expectOriginalRender(SOURCES[name]!, options) })
})

const NUMBERS = { rect: ['x', 'y', 'width', 'height'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'] } as const
describe('what the paint checker reads of a mark is what the mark was written with', () => {
  test.each(Object.keys(SOURCES))('%s', name => {
    const dom = new JSDOM('')
    try {
      for (const options of Object.values(OPTIONS)) {
        const { output } = renderOnBasalt(SOURCES[name]!, options), xml = new dom.window.DOMParser().parseFromString(output.svg, 'image/svg+xml')
        const elements = [...xml.querySelectorAll('rect, circle, ellipse, line, polygon, polyline, path, text')].filter(element => !element.closest('defs') && !element.hasAttribute('data-backdrop'))
        let at = 0
        const compare = (geometry: PaintGeometryRead, paint: Readonly<{ fill?: string; stroke?: string; strokeWidth?: string; strokeDasharray?: string }> | undefined) => {
          const element = elements[at++]!, attribute = (attribute: string) => element.getAttribute(attribute) ?? undefined
          expect(element.localName).toBe(geometry.kind)
          if (geometry.kind === 'path') { const path = geometry.path(); expect(path.kind === 'owned' && path.signature).toBe(attribute('d')!) }
          else if (geometry.kind === 'polygon' || geometry.kind === 'polyline') expect(attribute('points')!.split(' ').map(pair => { const [x, y] = pair.split(',').map(Number); return { x, y } })).toEqual(geometry.points().map(({ x, y }) => ({ x, y })))
          else if (geometry.kind !== 'compound') for (const field of NUMBERS[geometry.kind]) expect((geometry as unknown as Record<string, () => number>)[field]!()).toBe(Number(attribute(field)))
          if (paint) expect({ fill: paint.fill, stroke: paint.stroke, width: paint.strokeWidth, dash: paint.strokeDasharray }).toEqual({ fill: attribute('fill'), stroke: attribute('stroke'), width: attribute('stroke-width'), dash: attribute('stroke-dasharray') })
        }
        for (const { read } of paintRecords(output)) {
          if (read.kind === 'text') { const element = elements[at++]!; expect(element.localName).toBe('text'); expect(read.paint.fill).toBe(element.getAttribute('fill')!) }
          else if (read.kind === 'shape') {
            const { geometry } = read
            if (geometry.kind === 'compound') geometry.children.forEach((child, index) => { compare(child, read.childPaints![index]) })
            else compare(geometry, read.paint)
          } else if (read.kind === 'connector' && read.lineStyle !== 'invisible') compare(read.route.geometry, { fill: 'none', stroke: read.stroke.color, strokeWidth: String(read.stroke.width), strokeDasharray: read.stroke.dash && String(read.stroke.dash.array) })
        }
        expect(at).toBe(elements.length)
        const [x, y, width, height] = xml.documentElement.getAttribute('viewBox')!.split(' ').map(Number)
        expect(output.viewport.viewport).toEqual({ x: x!, y: y!, width: width!, height: height! })
      }
    } finally { dom.window.close() }
  })

  test('a path is read back exactly as its written `d` is, whatever work the checker has left', () => {
    let paths = 0
    for (const name of ['semantic paths', 'nested styled groups', 'curves, animation and edge labels', 'swimlane bands and turned titles', 'icons and images']) for (const { read } of paintRecords(renderOnBasalt(SOURCES[name]!, OPTIONS['compact, prefixed, shadowed, styled']).output)) {
      const geometry = read.kind === 'shape' ? read.geometry : read.kind === 'connector' ? read.route.geometry : undefined
      for (const part of geometry?.kind === 'compound' ? geometry.children : geometry ? [geometry] : []) {
        const path = part.kind === 'path' ? part.path() : undefined
        if (path?.kind !== 'owned') continue
        const d = path.signature
        expect(path.moveCount).toBe((d.match(/[Mm]/g) ?? []).length)
        for (const limit of [0, 1, Math.floor(d.length / 2), d.length - 1, d.length, d.length + 1]) for (const stop of [false, true]) {
          const segments = (owned: boolean) => {
            let operations = 0
            const parts: TypedPathSegment[] = [], work = () => ++operations <= limit, visit = (part: TypedPathSegment) => { parts.push(part); return !stop }
            return { complete: owned ? path.segments(visit, work) : visitTypedPathSegments(d, visit, work), parts, operations }
          }
          expect(segments(true)).toEqual(segments(false))
          const rings = (owned: boolean) => { let operations = 0; const result = paintPathRings(owned ? path : { kind: 'legacy', d }, () => ++operations <= limit, () => stop); return JSON.stringify({ result, operations }) }
          // As JSON: an arc's -0 and 0 are one coordinate.
          expect(rings(true)).toBe(rings(false))
        }
        paths++
      }
    }
    expect(paths).toBeGreaterThan(20)
  })

  // Review finding R11-1: a certificate kept, or computed later, must not keep
  // the layout and the request it was drawn from; R27-1: nor must a layout a
  // host keeps. The child holds every record and kept layout.
  test('finished renders release their route models and requests while their paint records and layouts are kept', async () => {
    // Concurrent compilation is off in the child: a compilation in progress can
    // hold a finished drawing through many collections, which is not a leak.
    const child = await runTestChild(process.execPath, [fileURLToPath(new URL('./children/basalt/released-drawings.ts', import.meta.url))],
      { env: { ...process.env, BUN_JSC_useConcurrentJIT: '0' } })
    expect(child).toMatchObject({ status: 0, stdout: '[]\n' })
  }, 35_000)
})

describe('ids', () => {
  /** Every part the SVG names inside a group is recorded for the paint checker
   * under that name, with that group as its owner: what an issue calls it is
   * what the document calls it. */
  const expectRecordedNames = (output: WrittenGraphDocument, named: readonly Element[]) => {
    const parts = named.filter(element => element.localName !== 'g' && element.closest('g[data-id]'))
      .map(element => [element.getAttribute('data-id')!, element.closest('g[data-id]')!.getAttribute('data-id')!])
    const recorded = new Set(parts.map(([id]) => id)), records = output.paint!.inspection.primitives.filter(({ id }) => recorded.has(id))
    expect(parts.length).toBeGreaterThan(0)
    expect(records.map(({ id, owner }) => [id, owner.id]).sort()).toEqual(parts.sort())
  }
  // Basalt refused these from its first release as the default until its writer
  // stopped keeping an identity table (`A --> node-shape:A` crashed).
  test.each([
    ['a node named like another node\'s outline', 'flowchart TD\nA --> node-shape:A', { A: 'node', 'node-shape:A': 'node' }],
    ['a group named like another group\'s frame', 'flowchart TD\nsubgraph S\nA\nend\nsubgraph group-rect:S\nB\nend', { S: 'group', 'group-rect:S': 'group', A: 'node', B: 'node' }],
    ['a node named like a group\'s frame', 'flowchart TD\nsubgraph S\nA\nend\nA --> group-rect:S', { S: 'group', A: 'node', 'group-rect:S': 'node' }],
    ['an edge named like a node\'s outline', 'flowchart TD\nA node-shape:A@--> B', { A: 'node', B: 'node', 'node-shape:A': 'edge' }],
  ] as const)('%s keeps its authored id, and every id is unique', (_name, source, authored) => {
    const { svg, output } = renderOnBasalt(source), dom = new JSDOM('')
    try {
      const xml = new dom.window.DOMParser().parseFromString(svg, 'image/svg+xml'), named = [...xml.querySelectorAll('[data-id]')]
      const ids = named.map(element => element.getAttribute('data-id')!)
      expect(new Set(ids).size).toBe(ids.length)
      const element = (id: string) => named.find(element => element.getAttribute('data-id') === id)!
      for (const [id, role] of Object.entries(authored)) {
        expect(element(id).getAttribute('data-role')).toBe(role)
        expect(element(id).localName === 'g').toBe(role !== 'edge')
      }
      // The outline or frame that lost its made id is still its owner's own.
      const [made] = ids.filter(id => id.endsWith('(part)')), owner = Object.keys(authored)[0]!
      expect(made).toBe(`${Object.keys(authored).find(id => id.includes(':'))}(part)`)
      expect(element(made!).closest('g') === element(owner)).toBe(true)
      expectRecordedNames(output, named)
    } finally { dom.window.close() }
    const { ok, layout } = verifyMermaid(source)
    expect(ok).toBe(true)
    expect([...layout.nodes.map(node => node.id), ...layout.groups.map(group => group.id)].sort()).toEqual(Object.entries(authored).filter(([, role]) => role !== 'edge').map(([id]) => id).sort())
    const ascii = renderMermaidASCII(source)
    for (const node of layout.nodes) expect(ascii).toContain(node.id)
  })
  test('an issue names the outline that lost its made id as the SVG does', () => {
    const covered = 'flowchart LR\nA --> node-shape:A\nstyle node-shape:A stroke-width:300px'
    expect(renderOnBasalt(covered).paint.issues.map(({ id, by }) => [id, by])).toContainEqual(['node-shape:A(part)', 'node-shape:node-shape:A'])
    const covering = 'flowchart LR\nnode-shape:A --> A\nstyle A stroke-width:300px'
    expect(new Set(renderOnBasalt(covering).paint.issues.map(({ by }) => by))).toEqual(new Set(['node-shape:A(part)']))
  })
  // No State source can hold this name (a colon starts a label), so it is planted.
  test('a note leader whose made id is taken', () => {
    const taken = 'state-note:note#0:connector', output = write(finished('stateDiagram-v2\nA\nB\nnote right of A : attached', {}, state => {
      state.nodes[1] = { ...state.nodes[1]!, source: { ...state.nodes[1]!.source, id: taken } }; state.refreshInputs()
    })), dom = new JSDOM('')
    try {
      const named = [...new dom.window.DOMParser().parseFromString(output.svg, 'image/svg+xml').querySelectorAll('[data-id]')]
      expect(named.filter(element => element.getAttribute('data-id')!.startsWith(taken)).map(element => [element.localName, element.getAttribute('data-id')])).toEqual([['g', taken], ['polyline', `${taken}(part)`]])
      expectRecordedNames(output, named)
    } finally { dom.window.close() }
  })
})

describe('values past admission', () => {
  test.each<[string, Parameters<typeof attribute>[1], string]>([
    ['a string', `a"b'c<d>&\n\u0001\ud83c`, ' data-x="a&quot;b&#39;c&lt;d&gt;&amp;&#10;?\ufffd"'],
    ['a number', 1 / 3, ' data-x="0.333333333333"'],
    ['a boolean', false, ' data-x="false"'],
    ['an empty string', '', ' data-x=""'],
    ['encoded text, which can end neither its attribute nor its tag', { xml: `font:'A &amp; B'"></svg><script>` }, ` data-x="font:'A &amp; B'&quot;>&lt;/svg>&lt;script>"`],
    ['nothing', undefined, ''],
  ])('an attribute holding %s', (_kind, value, written) => { expect(attribute('data-x', value)).toBe(written) })

  test('an active link is refused by admission', () => {
    expect(renderMermaidSVG('flowchart TD\nA[Box]\nclick A "javascript:alert(1)"')).not.toContain('data-href')
  })

  // Admission alone settles what a value may be. The writer keeps one planted
  // past it inside its own attribute, and the finish reads the bytes and not
  // the writer's account of them.
  describe.each([
    ['flowchart', 'flowchart LR\nA[one] -->|lab| B[two]\nstyle A fill:#ab0001,stroke:#ab0002,color:#ab0003'],
    ['state', 'stateDiagram-v2\nA --> B : lab\nclassDef c fill:#ab0001,stroke:#ab0002,color:#ab0003\nclass A c'],
  ])('a hostile value planted past %s admission', (_family, source) => {
    const fetching = 'url(http://zq.example/f#a)', active = 'url(javascript:alert(1))'

    test.each(['fill', 'stroke', 'color'])('as a node %s stays in its attribute and is found by the finish', property => {
      const written = (hostile: string, security: 'default' | 'strict' = 'default') => {
        const value = finished(source, { security }), style = value.state.layout.nodes[0]!.inlineStyle!
        expect(style[property]).toStartWith('#ab000')
        Object.assign(style, { [property]: hostile })
        return write(value)
      }
      const breaking = `red" onload="alert(1)"><script>`, dom = new JSDOM('')
      try {
        const parsed = new dom.window.DOMParser().parseFromString(written(breaking).svg, 'image/svg+xml')
        expect(parsed.querySelectorAll('parsererror, script, [onload]')).toHaveLength(0)
        expect([...parsed.querySelectorAll('*')].some(element => ['fill', 'stroke'].some(name => element.getAttribute(name) === breaking))).toBe(true)
      } finally { dom.window.close() }
      expect(finish(written(fetching)).diagnostics).toContainEqual({ code: 'EXTERNAL_REFERENCE', reference: expect.stringContaining(fetching) })
      expect(() => finish(written(fetching, 'strict'))).toThrow('OutputSecurityPolicy strict verification failed')
      expect(() => finish(written(active))).toThrow('OutputSecurityPolicy rejected active content')
    })

    const places: [string, (svg: string, value: string) => string][] = [
      ['a node fill', (svg, value) => svg.replace('fill="#ab0001"', `fill="${value}"`)],
      ['a label fill', (svg, value) => svg.replace('fill="#ab0003"', `fill="${value}"`)],
      ['a connector stroke', (svg, value) => svg.replace(/(<(?:path|polyline|line)[^>]*class="edge[^>]*? stroke=")[^"]*/, `$1${value}`)],
      ['a style block', (svg, value) => svg.replace('</style>', `.node{fill:${value}}</style>`)],
    ]
    test.each(places)('is found by the finish in %s', (_place, plant) => {
      const finishPlanted = (security: 'default' | 'strict', hostile: string) => {
        const output = write(finished(source, { security })), svg = plant(output.svg, hostile)
        expect(svg).toContain(hostile)
        return finish({ ...output, svg }).diagnostics
      }
      expect(finishPlanted('default', fetching)).toEqual([{ code: 'EXTERNAL_REFERENCE', reference: expect.stringContaining(fetching) }])
      expect(() => finishPlanted('strict', fetching)).toThrow('OutputSecurityPolicy strict verification failed')
      for (const security of ['default', 'strict'] as const) expect(() => finishPlanted(security, active)).toThrow('OutputSecurityPolicy rejected active content')
    })
  })

  test('a canvas past the extent limit, by its raw width', () => {
    for (const width of [1_000_000, 1_000_000.000000001]) {
      const value = finished('flowchart LR\nA[Raw header]'), frame = value.state.box(value.canvas)
      value.state.geometry.setBox(value.canvas, { owner: value.state.geometry.boxes.owner[value.canvas]!, role: 'region', ...rectangleFromSize(frame.x, frame.y, width, frame.height) })
      if (width > 1_000_000) expect(() => write(value)).toThrow('scene.width')
      else expect(finish(write(value)).svg).toContain('width="1000000"')
    }
  })
  test('one path longer than the path data limit', () => {
    const value = finished('flowchart LR\nA --> B', { style: { roles: { edge: { bendRadius: .125 } } } }, state => zigzag(state, 19_995))
    expect(() => write(value)).toThrow('must use bounded SVG path data')
  })
})

/** Give the first edge `count` route points between its own two ends. */
function zigzag(state: RouteStorage, count: number): void {
  const route = state.pathPoints(state.edges[0]!.path), first = route[0]!, last = route.at(-1)!
  state.setRoute(0, Array.from({ length: count }, (_, at) => ({ x: first.x + (last.x - first.x) * at / (count - 1), y: first.y + (last.y - first.y) * at / (count - 1) + (at > 0 && at < count - 1 && at % 2 ? 1 : 0) })))
}

describe('finishing', () => {
  test('authored characters XML cannot carry are written as the original render writes them', () => {
    for (const source of ['stateDiagram-v2\n  \ud800\u202e --> B', 'stateDiagram-v2\n  s1: x\ud83d\ude00y\n  s1 --> s2: a\udfffb'])
      for (const options of [{}, { compact: true, idPrefix: 'p-' }] as RenderOptions[]) expectOriginalRender(source, options)
    for (const [value, written] of [['\u0000', '?'], ['\v', '?'], ['\f', '?'], ['\ud800', '\ufffd'], ['\ufffe', '\ufffd']] as const) {
      const output = write(finished('flowchart LR\nA[Label]', {}, state => { state.nodes[0] = { ...state.nodes[0]!, source: { ...state.nodes[0]!.source, id: `Actual${value}ID` } }; state.refreshInputs() }))
      expect(output.svg).toContain(`data-id="Actual${written}ID"`)
      expect(finish(output).svg).toBe(output.svg)
    }
  })
  test('illegal palette scalars are refused at admission', () => {
    // A colour holding a character XML cannot carry (VT is not even CSS
    // whitespace; FF is, but XML forbids it) would otherwise be replaced and
    // silently draw some other colour.
    for (const [bg, code] of [['rgb(1,\v2,3)', 'U+000B'], ['color-mix(in srgb, red 50%,\fblue)', 'U+000C'], ['\fred', 'U+000C']] as const)
      expect(() => renderMermaidSVG('flowchart TD\nA', { bg })).toThrow(`render option "bg" must be a safe, non-fetching CSS paint: it contains ${code}, which SVG (XML) cannot carry`)
    for (const source of ['flowchart TD\nA:::c\nclassDef c fill:rgb(1,\v2,3)', 'flowchart TD\nA\nstyle A stroke:rgb(1,\f2,3)']) expect(() => renderMermaidSVG(source)).toThrow('is not a CSS color')
    expect(() => renderMermaidSVG('flowchart TD\nA', { bg: 'url(javascript:alert(1))' })).toThrow('safe, non-fetching CSS paint')
  })
  test('a header takes the default shell only when its own programme would write the same root and stylesheet', () => {
    const recipe = { id: 'prelude', width: 10.5, height: 20, colors: { bg: '#FFFFFF', fg: '#27272A', font: 'Inter' } as DiagramColors, transparent: false, font: 'Inter', hasMonoFont: false }
    const colours = ['line', 'accent', 'muted', 'surface', 'border'].map(field => ({ [field]: '#123456' }))
    for (const changed of [{}, { transparent: true }, { font: 'Arial' }, ...[{ bg: '#fff' }, { fg: '#000000' }, { font: 'Arial' }, { font: undefined }, { shadow: true }, { embedFontImport: true }, ...colours].map(colors => ({ colors: { ...recipe.colors, ...colors } }))]) {
      const each = { ...recipe, ...changed }
      let root = ''
      visitSvgOpenTagParts(each.width, each.height, each.colors, each.transparent, undefined, part => { root += part })
      expect(commonHeader(each).source).toBe(`${root}\n${buildStyleBlock(each.font, false, each.colors.shadow, each.colors.embedFontImport)}`)
    }
  })
  test('keeps the final bytes and gives the whole-document scan\'s diagnostics, however often it runs', () => {
    const source = '---\ntitle: Protected <script> & title\n---\nflowchart LR\naccTitle: Protected "double" and \'single\' & <script>\naccDescr: Inert url(https://description.invalid)\nA["<b>Bold</b><br/>url(https://text.invalid) & 界"]\nB@{ img: "https://image.invalid/a.png", label: "Inert image URL" }\nA -->|Read| B'
    let imported = 0
    for (const font of ['Inter', 'IBM Plex Sans', 'var(--diagram-font)']) for (const security of ['default', 'strict'] as const) {
      const output = write(finished(source, { font, embedFontImport: true, shadow: true, compact: true, idPrefix: 'safe-', security }))
      const evaluate = (run: () => { svg: string; diagnostics: readonly unknown[] }) => { try { const { svg, diagnostics } = run(); return { svg, diagnostics } } catch (error) { return String(error) } }
      const expected = evaluate(() => applyOutputSecurityPolicy(output.svg, security))
      expect(evaluate(() => finish(output))).toEqual(expected)
      expect(evaluate(() => finish(output))).toEqual(expected)
      expect(output.svg).toContain('data-image-src="https://image.invalid/a.png"')
      expect(output.svg).toContain('<title id="safe-svg-title">Protected "double" and \'single\' &amp; &lt;script&gt;</title>')
      if (!output.svg.includes('@import')) continue
      expect(security).toBe('default')
      expect(expected).toMatchObject({ diagnostics: [{ reference: '@import' }, { reference: expect.stringContaining('fonts.googleapis.com') }] })
      imported++
    }
    expect(imported).toBeGreaterThan(0)
  })
  test('a paint failure stays failed after security, up to the checker\'s 64 issues', () => {
    const covered = (count: number) => write(finished(`flowchart LR\n${Array.from({ length: count }, (_, at) => `A${at}[Wide actual target] -->|C${at}| B${at}`).join('\n')}`, {}, state => {
      for (let at = 0; at < count; at++) { const node = state.nodes.find(node => node.source.id === `A${at}`)!, body = state.box(node.box); state.setLabel(at, { x: body.x + body.width / 2, y: body.y + body.height / 2 }) }
    }))
    for (const count of [1, 63]) {
      const output = covered(count), { paint, svg } = finish(output)
      expect(svg).toBe(output.svg)
      expect(paint.status).toBe('failed')
      expect(paint.issues).toHaveLength(count)
      expect(paint.issues.every(issue => issue.code === 'TEXT_OCCLUDED')).toBe(true)
      expect(paintFailureIsDrawable(paint)).toBe(true)
    }
    // More findings than the checker lists: the unlisted ones are unknown.
    expect(() => finish(covered(70))).toThrow('Final paint certification failed')
  })
})

describe('a very large drawing', () => {
  const routed = (points: number, style = '') => onBasalt(() => write(finished(`flowchart LR\nA -->|Caption| B\n${style}`, {}, state => zigzag(state, points))))
  test('is drawn and checked as a small one is while the checker has work left', () => {
    // The stroke reaches past the canvas and covers the arrowhead.
    const wide = 'style B stroke-width:128px', small = routed(3, wide), large = routed(13_000, wide)
    const paint = certifyWrittenGraphPaint(small)
    expect(small.viewport.expanded).toBe(true)
    expect(large.viewport).toEqual(small.viewport)
    expect(paint.issues.map(issue => issue.code)).toContain('MARKER_OCCLUDED')
    expect(certifyWrittenGraphPaint(large)).toMatchObject({ status: paint.status, issues: paint.issues, coverage: paint.coverage })
  })
  test('is never certified once the checker allowance is spent', () => {
    const paint = certifyWrittenGraphPaint(routed(40_000))
    expect(paint.status).toBe('unverified')
    expect(paint.issues.map(issue => issue.code)).toEqual(['CHECK_BUDGET'])
    // The viewBox still holds a stroke past the canvas: the allowance belongs
    // to the certificate, never to the drawing (plan decision 45).
    const wide = 'style B stroke-width:128px'
    expect(routed(40_000, wide).viewport).toEqual(routed(3, wide).viewport)
  })
})

// Plan decision 45: the records only a certificate reads are kept for a
// request that asks for one, and asking changes no byte and no viewport.
test('a drawing keeps its paint records only for a request that asks for certification', () => {
  // A swimlane drawing is not produced through `finished`.
  for (const [source, seed] of [...Object.values(SOURCES).filter(source => !source.includes('layout: swimlane')).map(source => [source] as const), ['flowchart LR\nA -->|Caption| B', (state: RouteStorage) => zigzag(state, 13_000)] as const]) {
    const unasked = write(finished(source, {}, seed), false), asked = write(finished(source, {}, seed))
    expect(unasked.paint).toBeUndefined()
    expect(asked.paint?.inspection.primitives.length).toBeGreaterThan(0)
    expect({ svg: unasked.svg, viewport: unasked.viewport }).toEqual({ svg: asked.svg, viewport: asked.viewport })
  }
})

test('the viewBox grows past the canvas only for paint beyond layout arithmetic noise', () => {
  for (const [x, expanded] of [[-.0000005, false], [-.000002, true]] as const) {
    const { viewport } = write(finished('flowchart TD\nA[" "]\nstyle A stroke-width:0', {}, state => {
      const node = state.nodes[0]!, box = state.box(node.box)
      state.geometry.setBox(node.box, { owner: node.owner, role: 'node', ...rectangleFromSize(x, box.y, box.width, box.height) })
    }))
    expect(viewport.expanded).toBe(expanded)
    expect(viewport.viewport.x).toBe(expanded ? -1 : 0)
  }
  const { svg } = renderOnBasalt('flowchart TD\nA[Action]\nstyle A stroke-width:128px')
  expect(svg).toContain('viewBox="-24 -24 228.710906175 165"')
  // An expanded viewBox follows the style attribute, as the original writes it.
  expect(svg.indexOf('style=')).toBeLessThan(svg.indexOf('viewBox='))
})
