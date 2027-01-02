import { expect, test } from 'bun:test'
import * as marks from '../scene/marks.ts'
import { readFileSync } from 'node:fs'
import { connectorMarkerPaintRegions, nodePaintBounds } from '../scene/bounds.ts'
import { certificationWithoutEmissionCharge, certifyDirectPaint, certifyScenePaint, leaveUnverified, prepareMarkerPolygonInk, compareMarkerStrokeInk } from '../scene/paint-certification.ts'
import type { Geometry, MarkPaint, SceneDoc, SceneNode, SceneTransform, MarkerDescriptor } from '../scene/ir.ts'
import { preparePixelText, transferRetainedPixelText } from '../shared/prepared-text.ts'
import { admitFamilyScene } from '../scene/admission.ts'
import { createDirectPaintEmission, directEmissionWorkOf } from '../scene/direct-paint-emission.ts'
import { getFamily, knownBuiltinFamilies } from '../agent/families.ts'
import { layoutMermaidWithReceipt, verifyMermaid } from '../agent/core.ts'
import { renderMermaidSVGWithReceipt, renderMermaidASCIIWithReceipt } from '../index.ts'
import { lowerPositionedFamilyScene, renderedSvgDigest } from '../graphical-render.ts'
import { resolveRenderRequestForExecution, resolvedFamilyRenderContextOf, resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import { positionResolvedFamily } from '../positioning.ts'
import { inspectScenePrimitives, scenePrimitiveSource, inspectDirectPaintGeometry, inspectSketchedScenePaintGeometry } from '../scene/inspection.ts'
import { sceneNodeSerialization } from '../scene/serialization.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { serializeMarkerResource, tipAnchoredArrow } from '../scene/marker-resources.ts'
import { drawDirect } from '../scene/direct-drawing.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { directDrawingOf, type DrawingFactory, type DrawingProducer } from '../scene/drawing.ts'
import { measureQuality } from '../agent/quality.ts'
import { replaceFamilyForTest } from '../agent/families.ts'
import '../basalt/graph-kit.ts'
import { basaltFamily, installBasaltFamily } from '../basalt/families/installed.ts'
import type { PositionedArchitectureDiagram } from '../architecture/types.ts'
import type { RenderOptions } from '../types.ts'
import type { PositionedErDiagram } from '../er/types.ts'
import type { PositionedIshikawa } from '../ishikawa/types.ts'
import { classMarkerResources } from '../class/relationship-paint.ts'
import { useTempDirs } from './helpers/temp-dir.ts'
import { useTestChildren } from './helpers/test-child.ts'
import { rectangleFromEdges } from '../shared/rectangle.ts'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { join } from 'node:path'

const paintTemp = useTempDirs('am-paint-')

const scene = (parts: SceneNode[]): SceneDoc => ({ family: 'flowchart', width: 100, height: 80, transparent: false, colors: { bg: '#fff', fg: '#111' }, parts })
const label = () => {
  const block = preparePixelText('Read', { fontSize: 12, fontWeight: 400 })
  return marks.text({ id: 'text', role: 'label', text: 'Read', block, x: 20, y: 30, fontSize: 12, anchor: 'start', paint: { fill: '#111' } })
}
const surface = (fill = '#fff') => marks.shape({ id: 'cover', role: 'node', geometry: { kind: 'rect', x: 10, y: 10, width: 80, height: 60 }, paint: { fill } })

test('an emitted viewport cannot be repaired again to hide clipped paint', () => {
  const node = marks.shape({ id: 'outside', role: 'node', geometry: { kind: 'rect', x: 95, y: 20, width: 20, height: 20 }, paint: { fill: '#111' } })
  const document = scene([node]), inspection = inspectDirectPaintGeometry(document, [{ node }])
  const planned = certifyDirectPaint(document, inspection)
  expect(planned).toMatchObject({ status: 'passed', repairs: ['expand-viewport'] })
  const written = certifyDirectPaint(document, inspection, undefined, { emittedViewport: { expanded: false, viewport: { x: 0, y: 0, width: 100, height: 80 } } })
  expect(written).toMatchObject({ status: 'failed', attempts: 1, repairs: [], viewport: { x: 0, y: 0, width: 100, height: 80 } })
  expect(written.issues).toContainEqual({ code: 'UNMEASURED_PAINT', id: 'outside', message: 'Final viewport does not contain retained paint' })
})

test('paint certification retains an already emitted nonzero viewport', () => {
  const node = marks.shape({ id: 'inside', role: 'node', geometry: { kind: 'rect', x: -5, y: -5, width: 110, height: 90 }, paint: { fill: '#111' } })
  const document = scene([node]), inspection = inspectDirectPaintGeometry(document, [{ node }])
  const viewport = { x: -20, y: -10, width: 160, height: 120 }
  const written = certifyDirectPaint(document, inspection, undefined, { emittedViewport: { expanded: true, viewport } })
  expect(written).toMatchObject({ status: 'passed', attempts: 2, repairs: ['expand-viewport'], viewport })
})

test.each(['close', 'join'] as const)('group %s cannot emit uninspected covering artwork', field => {
  const colors = { bg: '#fff', fg: '#111' }, artwork = '<rect x="10" y="10" width="80" height="60" fill="#fff"/>'
  const context = { positioned: { width: 100, height: 80 }, colors, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({ ...scene([]), parts: [
    factory.group({ id: 'group', role: 'chrome', open: '<g>', close: field === 'close' ? `</g>${artwork}` : '</g>', join: field === 'join' ? artwork : '\n', children: [{ node: factory.text({ id: 'text', role: 'label', text: 'Read', block: preparePixelText('Read', { fontSize: 12, fontWeight: 400 }), x: 20, y: 30, fontSize: 12, anchor: 'start', paint: { fill: '#111' } }), indent: 0 }] }),
  ] })
  expect(() => producer(marks, context)).toThrow('close and join must not add artwork')
  expect(() => drawDirect(producer, context, 'flowchart')).toThrow('close and join must not add artwork')
})

test('leading group whitespace preserves actual typed opacity in both adapters', () => {
  const colors = { bg: '#fff', fg: '#111' }, context = { positioned: { width: 100, height: 80 }, colors, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({ ...scene([]), parts: [factory.group({ id: 'whitespace', role: 'chrome', open: '\n <g>', close: '</g>', paint: { opacity: '0' }, children: [{ node: factory.text({ id: 'text', role: 'label', text: 'Read', block: preparePixelText('Read', { fontSize: 12, fontWeight: 400 }), x: 20, y: 30, fontSize: 12, anchor: 'start', paint: { fill: '#111' } }), indent: 0 }] })] })
  const drawing = drawDirect(producer, context, 'flowchart')
  expect(drawing.svg).toContain('opacity="0"')
  for (const proof of [certifyScenePaint(producer(marks, context)), certifyDirectPaint(drawing.header, drawing.paint)]) expect(proof).toMatchObject({ status: 'passed', issues: [] })
})

test.each(['close', 'join', 'open', 'transform', 'paint'] as const)('mutated Scene group %s cannot replace its typed emitted authority', field => {
  const group = marks.group({ id: 'group', role: 'chrome', open: '<g>', close: '</g>', children: [{ node: label(), indent: 0 }] })
  if (field === 'close') group.close = '</g><rect x="10" y="10" width="80" height="60" fill="#fff"/>'
  if (field === 'join') group.join = '<rect x="10" y="10" width="80" height="60" fill="#fff"/>'
  if (field === 'open') group.open = '<g opacity="0">'
  if (field === 'transform') group.transform = { kind: 'matrix', a: 1, b: 0, c: 0, d: 1, e: 200, f: 0 }
  if (field === 'paint') group.paint = { opacity: '0' }
  const document = scene([group])
  expect(() => certifyScenePaint(document)).toThrow('Group')
  expect(() => admitFamilyScene(getFamily('flowchart')!, document, false)).toThrow('Group')
})

test.each(['custom-property', 'inherited-fill'] as const)('scoped %s paint remains unverified in direct and emitted groups', mode => {
  const colors = { bg: '#fff', fg: '#111' }, context = { positioned: { width: 100, height: 80 }, colors, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({ ...scene([]), parts: [factory.group({ id: 'scoped', role: 'chrome', open: mode === 'custom-property' ? '<g style="--ink:transparent">' : '<g>', close: '</g>', ...(mode === 'inherited-fill' ? { paint: { fill: 'none' } } : {}), children: [{ node: factory.text({ id: 'text', role: 'label', text: 'Read', block: preparePixelText('Read', { fontSize: 12, fontWeight: 400 }), x: 20, y: 30, fontSize: 12, anchor: 'start', paint: mode === 'custom-property' ? { fill: 'var(--ink, #111)' } : {} }), indent: 0 }] })] })
  const direct = certifyScenePaint(producer(marks, context)), drawing = drawDirect(producer, context, 'flowchart'), emitted = certifyDirectPaint(drawing.header, drawing.paint)
  expect(drawing.svg).toContain(mode === 'custom-property' ? '--ink:transparent' : 'fill="none"')
  expect(direct).toMatchObject({ status: 'unverified', issues: [expect.objectContaining({ code: 'CONDITIONAL_PAINT' })] })
  expect(emitted.status).toBe('unverified')
  expect(emitted.issues.some(issue => issue.code === 'OUTPUT_SCOPE')).toBe(true)
})

test.each(['first-after', 'second-before', 'second-after', 'union-gap', 'partial-first', 'outside'] as const)('sibling text query caching preserves exact %s paint obligations', mode => {
  const colors = { bg: '#fff', fg: '#111' }, context = { positioned: { width: 100, height: 80 }, colors, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => {
    const text = (id: string, y: number) => factory.text({ id, role: 'label', text: 'Read', block: preparePixelText('Read', { fontSize: 12, fontWeight: 400 }), x: 20, y, fontSize: 12, anchor: 'start', paint: { fill: '#111' } })
    const cover = factory.shape({ id: 'cover', role: 'chrome', geometry: { kind: 'rect', x: mode === 'outside' ? 70 : mode === 'partial-first' ? 40 : 10, y: mode === 'union-gap' ? 43 : mode.startsWith('second') ? 50 : 20, width: mode === 'partial-first' ? 4 : 50, height: mode === 'union-gap' ? 4 : 20 }, paint: { fill: '#fff' } })
    const first = text('first', 30), second = text('second', 60)
    const children = mode === 'second-after' ? [first, second, cover] : [first, cover, second]
    return { ...scene([]), parts: [factory.group({ id: 'siblings', role: 'chrome', open: '<g>', close: '</g>', children: children.map(node => ({ node, indent: 0 })) })] }
  }
  const drawing = drawDirect(producer, context, 'flowchart')
  for (const proof of [certifyScenePaint(producer(marks, context)), certifyDirectPaint(drawing.header, drawing.paint)]) {
    const ids = proof.issues.filter(issue => issue.code === 'TEXT_OCCLUDED' || issue.code === 'POTENTIAL_OCCLUSION').map(issue => issue.id)
    expect(ids).toEqual(mode === 'first-after' || mode === 'partial-first' ? ['first'] : mode === 'second-after' ? ['second'] : [])
    expect(proof.status).toBe(mode === 'partial-first' ? 'unverified' : ['first-after', 'second-after'].includes(mode) ? 'failed' : 'passed')
  }
})

test.each(['wide-sibling-set', 'dense-union-gap'] as const)('sparse %s keeps independent text queries within the existing work allowance', mode => {
  const block = preparePixelText('Read', { fontSize: 12, fontWeight: 400 }), count = 1000
  const groups = Array.from({ length: count }, (_, index) => {
    const x = mode === 'wide-sibling-set' ? 20 + index * 100 : 20
    const text = (id: string, y: number) => marks.text({ id, role: 'label', text: 'Read', block, x, y, fontSize: 12, anchor: 'start', paint: { fill: '#111' } })
    const cover = marks.shape({ id: `card:${index}`, role: 'chrome', geometry: { kind: 'rect', x: x - 10, y: mode === 'wide-sibling-set' ? 10 : 42, width: 80, height: mode === 'wide-sibling-set' ? 60 : 2 }, paint: { fill: '#fff' } })
    return mode === 'wide-sibling-set' ? [cover, text(`text:${index}`, 30)] : [marks.group({ id: `group:${index}`, role: 'chrome', open: '<g>', close: '</g>', children: [text(`first:${index}`, 30), cover, text(`second:${index}`, 60)].map(node => ({ node, indent: 0 })) })]
  }).flat()
  const parts = mode === 'wide-sibling-set' ? [marks.group({ id: 'wide', role: 'chrome', open: '<g>', close: '</g>', children: groups.map(node => ({ node, indent: 0 })) })] : groups
  const proof = certifyScenePaint({ ...scene(parts), width: count * 100 + 100 })
  expect(proof).toMatchObject({ status: 'passed', issues: [], checks: { occlusionPairs: 0, maxOperations: 400000 } })
  expect(proof.checks.operations).toBeLessThan(100000)
})

test('zero-candidate union gaps abandon broad traversal before sparse text queries exhaust proof', () => {
  const count = 2048, block = preparePixelText('Read', { fontSize: 12, fontWeight: 400 })
  const groups = Array.from({ length: 256 }, (_, index) => marks.group({ id: `group:${index}`, role: 'chrome', open: '<g>', close: '</g>', children: [20, count * 30 - 20].map((x, position) => ({ node: marks.text({ id: `text:${index}:${position}`, role: 'label', text: 'Read', block, x, y: 30, fontSize: 12, anchor: 'start', paint: { fill: '#111' } }), indent: 0 })) }))
  const cards = Array.from({ length: count }, (_, index) => marks.shape({ id: `card:${index}`, role: 'node', geometry: { kind: 'rect', x: 10 + index * 30, y: index % 2 ? -100 : 100, width: 20, height: 10 }, paint: { fill: '#fff' } }))
  const proof = certifyScenePaint({ ...scene([...groups, ...cards]), width: count * 30 + 100, height: 300 })
  expect(proof).toMatchObject({ status: 'passed', issues: [], checks: { occlusionPairs: 0, maxOperations: 400000 } })
  expect(proof.checks.operations).toBeLessThan(100000)
})

// Direct drawing is the default outside the unit-test preload, which turns on
// Scene assertions; only a child process sees the emitted document context
// and family paint the direct capture retains. Beside every registry example,
// each row exercises a root or scoped paint context that a family writes.
const DIRECT_DRAWING_CONTEXTS: ReadonlyArray<readonly [string, string, Record<string, unknown>?]> = [
  ['xychart useWidth cap', '---\nconfig:\n  xyChart:\n    useWidth: 512.5\n---\nxychart-beta horizontal\n  title "Sales"\n  x-axis [a, b, c]\n  y-axis "Revenue" 0 --> 10\n  bar [1, 5, 9]\n  line [2, 4, 8]'],
  ['quadrant useMaxWidth', '%%{init: {"quadrantChart": {"useMaxWidth": true}}}%%\nquadrantChart\n  title Reach\n  A: [0.3, 0.6]'],
  ['radar useMaxWidth', '---\nconfig:\n  radar:\n    useMaxWidth: true\n---\nradar-beta\n  axis a, b, c\n  curve x{1, 2, 3}'],
  ['journey useMaxWidth', '---\nconfig:\n  journey:\n    useMaxWidth: true\n---\njourney\n  title Day\n  section Go\n    Wake: 5: Me'],
  ['timeline color families', '%%{init: {"themeVariables": {"cScale0": "#ff0000", "cScale1": "#0000ff", "cScaleLabel1": "#ffffff"}}}%%\ntimeline\n  title History\n  section 2002-2004\n    2002 : LinkedIn\n    2004 : Facebook : Google\n  section 2005-2006\n    2005 : YouTube'],
  ['c4 database curved caps', 'C4Container\n  UpdateLayoutConfig($c4ShapeInRow="1")\n  Container(api, "API")\n  ContainerDb(db, "DB")\n  Container(worker, "Worker")\n  Rel(api, db, "Writes")\n  Rel(api, db, "Reads")\n  Rel(db, worker, "Feeds")\n  BiRel(worker, db, "Syncs")'],
  ['architecture visual paint', 'architecture-beta\n  group app(cloud)[App]\n  service api(server)[API] in app\n  service db(database)[DB] in app\n  junction j in app\n  api:R --> L:db', { architecture: { visual: { groupSurface: '#ffeeee', groupBorder: '#aa0000', serviceSurface: '#eeeeff', edgeStroke: '#333333', edgeText: '#222222' } } }],
]

// Flowchart, State, Agentflow and Swimlane are drawn by Basalt's writer, which
// makes no direct drawing.
test('a cold public render draws every built-in family once, with its own producer, and certifies the document context it emits', () => {
  const entry = (path: string) => JSON.stringify(new URL(path, import.meta.url).href)
  const probe = paintTemp.file('direct-drawing-contexts.ts', `
    import {renderMermaidSVGWithReceipt} from ${entry('../index.ts')};
    import {layoutMermaidWithReceipt} from ${entry('../agent/core.ts')};
    import {getFamily, knownBuiltinFamilies} from ${entry('../agent/families.ts')};
    import {withPerformanceObserver} from ${entry('../performance-observations.ts')};
    import {withCertificationAsked} from ${entry('../shared/certification-ask.ts')};
    import {stagedGraphicalRenderer, withStagedGraphicalRenderer} from ${entry('../render-options-snapshot.ts')};
    let drawn = [];
    const writer = stagedGraphicalRenderer();
    const recorded = (request, diagnostics) => {
      const written = writer(request, diagnostics);
      if (written) drawn.push('basalt writer');
      return written;
    };
    const rows = [...knownBuiltinFamilies().map(family => [family, getFamily(family).example]), ...${JSON.stringify(DIRECT_DRAWING_CONTEXTS)}];
    const proof = certification => ({status: certification?.status, issues: (certification?.issues ?? []).map(issue => issue.code + ': ' + issue.message)});
    console.log(JSON.stringify(rows.map(([name, source, options = {}]) => {
      drawn = [];
      const observe = event => { if (event.kind === 'cache' && event.owner === 'direct-drawing') drawn.push('direct drawing ' + event.outcome) };
      const render = () => withCertificationAsked('refuse', () => renderMermaidSVGWithReceipt(source, options));
      const svg = withPerformanceObserver(observe, () => withStagedGraphicalRenderer(recorded, render)).receipt.layoutCertification;
      return {name, drawn, svg: proof(svg), layout: proof(withCertificationAsked('refuse', () => layoutMermaidWithReceipt(source, options)).receipt.layoutCertification)};
    })));
  `)
  const result = Bun.spawnSync([process.execPath, probe], { env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdout: 'pipe', stderr: 'pipe' })
  expect({ status: result.exitCode, error: new TextDecoder().decode(result.stderr) }).toEqual({ status: 0, error: '' })
  const rows: Array<{ name: string }> = JSON.parse(new TextDecoder().decode(result.stdout))
  expect(rows.map(row => row.name)).toEqual([...knownBuiltinFamilies(), ...DIRECT_DRAWING_CONTEXTS.map(([name]) => name)])
  const passed = { status: 'passed', issues: [] }
  const producer = (name: string) => ['flowchart', 'state', 'agentflow', 'swimlane'].includes(name) ? 'basalt writer' : 'direct drawing miss'
  // One list names every row whose producer or proof differs.
  expect(rows.filter(row => !Bun.deepEquals(row, { name: row.name, drawn: [producer(row.name)], svg: passed, layout: passed }))).toEqual([])
}, 30000)

// A built-in drawing's certificate trusts its marker definitions: they are
// written from the descriptors its connectors name. Drawn as a borrowed
// producer's, the same drawing has them read back and compared.
const MARKER_SOURCES: ReadonlyArray<readonly [string, string]> = [
  ...knownBuiltinFamilies().map(family => [family, getFamily(family)!.example] as const),
  ['flowchart kinds and colors', 'flowchart LR\nA x--x B\nB o--o C\nC <--> A\nA ==> C\nlinkStyle 0 stroke:#ff0000,stroke-width:3px\nlinkStyle 1 stroke:rgb(10 20 30)'],
  ['state notes', 'stateDiagram-v2\n[*] --> A\nA --> B\nB --> [*]\nnote right of A : Note'],
  ['class relations', 'classDiagram\nA <|-- B\nA *-- C\nA o-- D\nA --> E\nA ..|> F\nA ..> G\nA --() H'],
  ['sequence arrows', 'sequenceDiagram\nautonumber\nA->>B: one\nB-->>A: two\nA-xB: three\nA-)B: four\nA<<->>B: five'],
  ['block arrows', 'block\ncolumns 3\na space b\na --> b\nb x--x a'],
]
test.each(MARKER_SOURCES)('the %s drawing defines each marker its connectors name, as named', (_name, source) => {
  for (const options of [{}, { idPrefix: 'own-', style: { roles: { edge: { lineWidth: 3, bendRadius: 12 } } }, line: '#ff0000' }] satisfies RenderOptions[]) {
    const request = resolveRenderRequestForExecution(source, { ...options, embedFontImport: false }, 'svg')
    const { family } = resolvedRenderExecutionPlanOf(request)
    const drawing = drawDirect(directDrawingOf(family.lowerScene)!, {
      positioned: positionResolvedFamily(family.id, request).positioned, colors: request.appearance.colors, resolved: resolvedFamilyRenderContextOf(request),
    }, family.id, request.appearance.style)
    expect(directEmissionWorkOf(drawing.paint)).toMatchObject({ exhausted: false, uncertain: false })
  }
})

test('the public ER custody boundary selects immutable Scene proof before direct-drawing capture', () => {
  const entry = (path: string) => JSON.stringify(new URL(path, import.meta.url).href)
  const probe = paintTemp.file('paint-capacity.ts', `
    import {renderMermaidSVGWithReceipt} from ${entry('../index.ts')}
    import {withPerformanceObserver} from ${entry('../performance-observations.ts')}
    import {resolveRenderRequestForExecution} from ${entry('../render-contract.ts')}
    import {positionResolvedFamily} from ${entry('../positioning.ts')}
    import {renderPositionedMermaidSVG} from ${entry('../graphical-render.ts')}
    import {assertScenesOf} from ${entry('../scene/assertions.ts')}
    import {withCertificationAsked} from ${entry('../shared/certification-ask.ts')}
    const rows=[];
    for(const count of [256,257]) {
      const source='erDiagram\\nN0 ||--|| N1 : owns\\n'+Array.from({length:count},(_,i)=>'N'+i).join('\\n');
      const options={graphLayout:{},embedFontImport:false};
      let previous;
      for(const phase of ['cold','warm']) {
        const events=[];
        const rendered=withCertificationAsked('refuse',()=>withPerformanceObserver(e=>events.push(e),()=>renderMermaidSVGWithReceipt(source,options)));
        rows.push({count,phase,sameSvg:previous===undefined||previous===rendered.svg,proof:rendered.receipt.layoutCertification,
          entities:(rendered.svg.match(/class="entity"/g)||[]).length,
          preflight:events.some(e=>e.kind==='cache'&&e.owner==='direct-drawing'&&e.outcome==='bypass'&&e.reason==='paint-proof-capacity'),
          directAttempt:events.some(e=>e.kind==='cache'&&e.owner==='direct-drawing'&&e.outcome==='miss'),
          outputHit:events.some(e=>e.kind==='cache'&&e.owner==='graphical-output'&&e.outcome==='hit')});
        previous=rendered.svg;
      }
      const request=resolveRenderRequestForExecution(source,options,'svg');
      assertScenesOf(request);
      const scene=withCertificationAsked('refuse',()=>renderPositionedMermaidSVG(request,positionResolvedFamily('er',request),[]));
      rows.push({count,phase:'scene',sameSvg:previous===scene.svg,proof:scene.layoutCertification});
    }
    console.log(JSON.stringify(rows));
  `)
  const result = Bun.spawnSync([process.execPath, probe], { env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdout: 'pipe', stderr: 'pipe' })
  expect({ status: result.exitCode, error: new TextDecoder().decode(result.stderr) }).toEqual({ status: 0, error: '' })
  const rows = JSON.parse(new TextDecoder().decode(result.stdout))
  expect(rows).toHaveLength(6)
  for (const count of [256, 257]) {
    const cold = rows.find((row: { count: number; phase: string }) => row.count === count && row.phase === 'cold')
    const warm = rows.find((row: { count: number; phase: string }) => row.count === count && row.phase === 'warm')
    expect(warm.proof).toEqual(cold.proof)
  }
  for (const row of rows) {
    expect({ count: row.count, phase: row.phase, sameSvg: row.sameSvg, proof: row.proof }).toMatchObject({ sameSvg: true, proof: { status: 'passed', issues: [] } })
    expect(row.proof.checks.operations).toBeLessThanOrEqual(400000)
    if (row.phase !== 'scene') {
      expect(row.entities).toBe(row.count)
      // A warm request is answered by the output cache, before any drawing.
      expect(row.preflight).toBe(row.count > 256 && row.phase === 'cold')
      expect(row.directAttempt).toBe(row.count <= 256 && row.phase === 'cold')
      expect(row.outputHit).toBe(row.phase === 'warm')
    }
  }
}, 15000)

function distantMarkerTextPairs<T>(factory: DrawingFactory<T>, count: number, marker: MarkerDescriptor): T[] {
  const block = preparePixelText('Distant', { fontSize: 12, fontWeight: 400 })
  return Array.from({ length: count }, (_, index) => {
    const x = 500 + index * 80
    return [
      factory.connector({ id: `distant-route:${index}`, role: 'edge', lineStyle: 'solid', endpoints: { from: `distant-from:${index}`, to: `distant-to:${index}` }, geometry: { kind: 'line', x1: x + 70, y1: 20, x2: x + 20, y2: 20 }, paint: { stroke: '#111', strokeWidth: '1' }, markers: { start: marker } }),
      factory.text({ id: `distant-label:${index}`, role: 'label', text: 'Distant', block, x: x + 45, y: 65, fontSize: 12, anchor: 'middle', paint: { fill: '#111' } }),
    ]
  }).flat()
}

test.each([0, 32])('sparse decorative markers preserve completed direct and emitted text proof (%s markers)', markerCount => {
  const width = 200, height = 31000, colors = { bg: '#fff', fg: '#111' }
  const block = preparePixelText('x', { fontSize: 12, fontWeight: 400 })
  const marker = tipAnchoredArrow('decorative-arrow', { width: 8, height: 5 }, 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75' }, 'userSpaceOnUse')
  const context = { positioned: { width, height }, colors, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({ family: 'flowchart', width, height, colors, transparent: false, parts: [
    factory.documentOpen({ id: 'root', width, height, colors, transparent: false, font: 'Inter', hasMonoFont: false }, `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`),
    ...(markerCount ? [factory.definitions({ id: 'resources' }, `<defs>${serializeMarkerResource(marker)}</defs>`)] : []),
    ...Array.from({ length: markerCount }, (_, index) => factory.connector({ id: `chrome:${index}`, role: 'chrome', lineStyle: 'solid', geometry: { kind: 'line', x1: 20, y1: 40 + index * 20, x2: 60, y2: 40 + index * 20 }, paint: { stroke: '#111', strokeWidth: '1' }, markers: { end: marker } })),
    ...Array.from({ length: 1500 }, (_, index) => factory.text({ id: `text:${index}`, role: 'label', text: 'x', block, x: 20, y: 1000 + index * 20, fontSize: 12, anchor: 'start', paint: { fill: '#111' } })),
    factory.documentClose(),
  ] })
  const drawing = drawDirect(producer, context, 'flowchart')
  for (const proof of [certifyScenePaint(producer(marks, context)), certifyDirectPaint(drawing.header, drawing.paint)]) expect(proof).toMatchObject({ status: 'passed', issues: [] })
})

test.each(['LR', 'RL', 'TB', 'BT'] as const)('rounded endpoint contacts retain strict paint proof in %s', direction => {
  const source = `flowchart ${direction}\nN0[n0]\nN1[n1]\nN2([n2])\nN3((n3))\nN2 --> N1\nN1 <==> N2\nN0 --> N2\nN2 --> N3\nN0 --> N2`
  const rendered = renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict', embedFontImport: false })
  expect(rendered.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
})

test.each(['contact', 'rx-only', 'ry-only', 'entering', 'unrelated', 'borderless', 'translucent-border', 'unknown-width'] as const)('rounded supporting lines retain actual marker ink obligations (%s)', mode => {
  // The left semicircle is centred at (58,38), radius18. At y35 its
  // boundary is58-sqrt(18²-3²), inside the rectangle's otherwise empty corner.
  const x = 58 - Math.sqrt(18 * 18 - 3 * 3) + (mode === 'entering' ? 2 : 0)
  const marker = tipAnchoredArrow('rounded-arrow', { width: 8, height: 5 }, 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' }, 'userSpaceOnUse')
  const edge = marks.connector({ id: 'rounded-edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 10, y1: 35, x2: x, y2: 35 }, paint: { stroke: '#111' }, endpoints: { from: 'outside', to: mode === 'unrelated' ? 'another-node' : 'rounded-node' }, markers: { end: marker } })
  const card = marks.shape({ id: 'rounded-node', role: 'node', geometry: { kind: 'rect', x: 40, y: 20, width: 50, height: 36, ...(mode !== 'ry-only' ? { rx: 18 } : {}), ...(mode !== 'rx-only' ? { ry: 18 } : {}) }, paint: { fill: '#fff', stroke: mode === 'borderless' ? 'none' : '#111', strokeWidth: mode === 'unknown-width' ? '1em' : '0.75', ...(mode === 'translucent-border' ? { strokeOpacity: '0.5' } : {}) } })
  const proof = certifyScenePaint(scene([edge, card]))
  if (['contact', 'rx-only', 'ry-only'].includes(mode)) expect(proof.status).toBe('passed')
  else expect(proof.status).not.toBe('passed')
})

test.each(['default-hidden', 'explicit-hidden', 'user-space', 'start', 'reverse-start', 'vertical', 'written-tangent', 'vertical-written-tangent', 'borderless', 'matched-viewbox', 'visible', 'interior-ref', 'entering', 'tiny-entering', 'scale-hint', 'viewbox', 'rotated', 'diagonal', 'written-mismatch', 'written-axial', 'written-collapsed', 'written-width', 'unknown-width', 'unsupported-output'] as const)('a clipped endpoint viewport proves complete marker containment only for %s', mode => {
  const start = mode === 'start' || mode === 'reverse-start', vertical = mode === 'vertical' || mode === 'vertical-written-tangent'
  const marker: MarkerDescriptor = tipAnchoredArrow('viewport-arrow', { width: 8, height: 5 }, start && mode !== 'reverse-start' ? 'start' : 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' }, mode === 'user-space' ? 'userSpaceOnUse' : undefined)
  if (mode === 'reverse-start') marker.orient = 'auto-start-reverse'
  if (mode === 'explicit-hidden') marker.overflow = 'hidden'
  if (mode === 'visible') marker.overflow = 'visible'
  if (mode === 'interior-ref') marker.ref = { x: 7, y: 2.5 }
  if (mode === 'scale-hint') marker.scale = 2
  if (mode === 'viewbox') marker.viewBox = { x: 0, y: 0, width: 16, height: 5 }
  if (mode === 'matched-viewbox') marker.viewBox = { x: 0, y: 0, width: 8, height: 5 }
  if (mode === 'rotated') marker.orient = 90
  const borderless = mode === 'borderless' || mode === 'tiny-entering'
  const anchor = mode === 'entering' ? 61 : mode === 'tiny-entering' ? 60.000000001 : 60
  const points = vertical ? [{ x: 40, y: 20 }, { x: 40, y: anchor }] : start ? [{ x: anchor, y: 40 }, { x: 20, y: 40 }] : [{ x: 20, y: 40 }, { x: anchor, y: 40 }]
  if (mode === 'diagonal') points[0]!.y = 30
  if (mode === 'written-mismatch') points[1]!.y = 40.00000000000001
  if (mode === 'written-axial') points[1]!.x = 60.00000000000001
  if (mode === 'written-collapsed') points[0]!.x = 60.00000000000001
  if (mode === 'written-tangent') for (const point of points) point.y = 40.00000000000001
  if (mode === 'vertical-written-tangent') for (const point of points) point.x = 40.00000000000001
  const edge = marks.connector({ id: 'viewport-edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'polyline', points }, paint: { stroke: '#111', strokeWidth: mode === 'unknown-width' ? 'var(--host)' : mode === 'viewbox' ? '4' : mode === 'written-width' ? '2.000000000000001' : '2' }, endpoints: start ? { from: 'viewport-node', to: 'outside' } : { from: 'outside', to: 'viewport-node' }, markers: start ? { start: marker } : { end: marker } })
  const card = marks.shape({ id: 'viewport-node', role: 'node', geometry: vertical ? { kind: 'rect', x: 20, y: 60, width: 40, height: 30 } : { kind: 'rect', x: 60, y: 20, width: 30, height: 40, ...(borderless ? { rx: 5, ry: 5 } : {}) }, paint: { fill: '#fff', stroke: borderless ? 'none' : '#888', strokeWidth: '0.75' } })
  const proof = certifyScenePaint(scene([edge, card]), undefined, { outputSupported: mode !== 'unsupported-output' })
  if (['default-hidden', 'explicit-hidden', 'user-space', 'start', 'reverse-start', 'vertical', 'written-tangent', 'vertical-written-tangent', 'borderless', 'matched-viewbox'].includes(mode)) expect(proof.status).toBe('passed')
  else expect(proof.status).not.toBe('passed')
})

// A family's drawn marks hold the numbers their elements are written with, so
// the exact viewport proof above reads the route the SVG draws. Layout can
// place an end at 222.28199999999998, which the SVG writes as 222.282.
test.each([
  ['a thick arrow whose end has a long binary tail', 'flowchart LR\n   A == text ==> B'],
  ['arrows meeting a cylinder side whose far edge is a written sum', readFileSync(new URL('../../eval/layout-compare/fixtures/cyclic-labelled-9-chains.mmd', import.meta.url), 'utf8')],
] as const)('%s certifies against the coordinates it writes', (_name, source) => {
  // The certificate is read, so the render asks for it (plan decision 45).
  const result = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { embedFontImport: false }))
  expect(result.receipt.layoutCertification?.status).toBe('passed')
  const request = resolveRenderRequestForExecution(source, { embedFontImport: false }, 'svg')
  let checked = 0
  for (const primitive of inspectScenePrimitives(lowerPositionedFamilyScene(request, positionResolvedFamily('flowchart', request))).primitives) {
    const node = scenePrimitiveSource(primitive)
    if (node?.kind !== 'connector' || node.route.geometry.kind !== 'polyline') continue
    const element = result.svg.match(new RegExp(`<polyline [^>]*points="([^"]+)"[^>]*data-id="${(node.identity?.id ?? node.id).replace(/[>]/g, '&gt;')}"`))
    expect(element).not.toBeNull()
    expect(node.route.geometry.points.map(point => `${point.x},${point.y}`).join(' ')).toBe(element![1]!)
    checked++
  }
  expect(checked).toBeGreaterThan(0)
})

// A fragment title is painted after the lifelines it spans. Its tab hides
// them only while the tab fill is opaque; under a see-through tab the
// lifelines are cleared beneath the title, so every tab certifies.
test.each([
  ['the default opaque tab', undefined],
  ['a transparent tab', 'transparent'],
  ['an unfilled tab', 'none'],
  ['a translucent tab', 'rgba(255,255,255,0.4)'],
] as const)('a fragment title over lifelines with %s (fill %s) is legible', (_name, fill) => {
  const source = 'sequenceDiagram\n  participant A\n  participant B\n  participant C\n  loop a long loop title that spans every lifeline\n  A->>C: tick\n  end'
  const proof = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { embedFontImport: false, ...(fill ? { style: { roles: { group: { headerFillColor: fill } } } } : {}) })).receipt.layoutCertification!
  expect({ status: proof.status, issues: proof.issues }).toEqual({ status: 'passed', issues: [] })
})

// Text painted over an earlier line is legible only where an opaque cover
// painted between them hides the line's ink under it: an axis-aligned tab,
// or a turned one (a rotated commit label) whose rounded outline holds the
// turned text, or one whose corners round past the text's ends (an ER
// entity's placeholder row). A translucent or absent cover leaves the line
// under the text.
test.each([
  ['no cover', undefined, 0, 3, 'unverified'],
  ['an opaque cover', '#fff', 0, 3, 'passed'],
  ['an opaque cover rounded past the text\'s ends', '#fff', 0, 12, 'passed'],
  ['a translucent cover', 'rgba(255,255,255,0.94)', 0, 3, 'unverified'],
  ['an opaque turned cover', '#fff', -45, 3, 'passed'],
  ['a translucent turned cover', 'rgba(255,255,255,0.94)', -45, 3, 'unverified'],
] as const)('text over an earlier line with %s', (_name, fill, angle, radius, status) => {
  const turn: SceneTransform | undefined = angle ? { kind: 'rotate', angle, cx: 100, cy: 100 } : undefined
  const block = preparePixelText('Over the line', { fontSize: 12, fontWeight: 400 })
  const line = marks.connector({ id: 'line', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 40, y1: 96, x2: 160, y2: 96 }, paint: { stroke: '#111', strokeWidth: '2' }, transform: turn, endpoints: { from: 'A', to: 'B' } })
  const cover = fill ? [marks.shape({ id: 'tab', role: 'chrome', geometry: { kind: 'rect', x: 80, y: 84, width: block.width + 40, height: 28, rx: radius, ry: radius }, paint: { fill }, transform: turn })] : []
  const text = marks.text({ id: 'text', role: 'label', text: block.text, block, x: 100, y: 100, fontSize: 12, anchor: 'start', paint: { fill: '#111' }, transform: turn })
  const proof = certifyScenePaint({ ...scene([line, ...cover, text]), width: 240, height: 200 })
  expect(proof.status).toBe(status)
  if (status === 'unverified') expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'text', by: 'line' }))
})

test.each(['horizontal-negative', 'horizontal-positive', 'vertical-negative', 'vertical-positive'] as const)('serialized marker ink, rather than its raw witness, retains %s translation uncertainty', mode => {
  const vertical = mode.startsWith('vertical'), negative = mode.endsWith('negative')
  // These two authored coordinates round in opposite directions by about
  // 5e-8, farther than the witness slack and the complete tiny marker height.
  const raw = negative ? 10000.123456749994 : 10000.123456750007
  const written = negative ? 10000.1234567 : 10000.1234568
  const marker = tipAnchoredArrow('translated-arrow', { width: 8e-9, height: 5e-9 }, 'end', { fill: '#111', stroke: 'none' }, 'userSpaceOnUse')
  const edge = marks.connector({ id: 'translated-edge', role: 'edge', lineStyle: 'solid',
    geometry: vertical ? { kind: 'line', x1: raw, y1: 20, x2: raw, y2: 60 } : { kind: 'line', x1: 20, y1: raw, x2: 60, y2: raw },
    paint: { stroke: '#111', strokeWidth: '1' }, endpoints: { from: 'outside', to: 'translated-node' }, markers: { end: marker } })
  const card = marks.shape({ id: 'translated-node', role: 'node',
    geometry: vertical ? { kind: 'rect', x: written - (negative ? 20 : 0), y: 40, width: 20, height: 50 }
      : { kind: 'rect', x: 40, y: written - (negative ? 20 : 0), width: 50, height: 20 },
    paint: { fill: '#fff', stroke: '#111', strokeWidth: '0.00000002' } })
  expect(sceneNodeSerialization(edge)).toContain(vertical ? `x1="${written}"` : `y1="${written}"`)
  // Before serialization this entire marker clears the thin border. The
  // emitted marker lies inside that border, so no exterior raw point may
  // enable the attached-border contact allowance or skip the spatial pair.
  const rawBounds = connectorMarkerPaintRegions(edge)[0]!.bounds!
  const border = nodePaintBounds(card)!
  expect(vertical ? negative ? rawBounds.x > border.right : rawBounds.right < border.x : negative ? rawBounds.y > border.bottom : rawBounds.bottom < border.y).toBe(true)
  const proof = certifyScenePaint(scene([edge, card]))
  expect(proof.status).not.toBe('passed')
  expect(proof.issues).toContainEqual(expect.objectContaining({ id: 'translated-edge', by: 'translated-node' }))
})

test.each(['plain', 'transformed', 'cancelled'] as const)('the added axial marker support requires unchanged emitted shape coordinates (%s)', mode => {
  const marker = tipAnchoredArrow('axis-arrow', { width: 8, height: 5 }, 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' })
  const translation = mode === 'cancelled' ? 10000.123456750007 : 1e-13
  const context = { positioned: { width: 120, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({ ...scene([]), width: 120, parts: [
    factory.documentOpen({ id: 'root', width: 120, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80">'),
    factory.definitions({ id: 'resources' }, `<defs>${serializeMarkerResource(marker)}</defs>`),
    factory.connector({ id: 'axis-edge', role: 'edge', lineStyle: 'thick', geometry: { kind: 'line', x1: 110, y1: 38, x2: 90, y2: 38 }, paint: { stroke: '#111', strokeWidth: '2' }, endpoints: { from: 'outside', to: 'axis-node' }, markers: { end: marker } }),
    factory.group({ id: 'axis-node', role: 'node', open: mode === 'cancelled' ? `<g transform="translate(${-translation} 0)">` : '<g>', close: '</g>',
      ...(mode === 'cancelled' ? { transform: { kind: 'matrix' as const, a: 1, b: 0, c: 0, d: 1, e: -translation, f: 0 } } : {}),
      children: [{ node: factory.shape({ id: 'axis-shape', role: 'node', owner: { id: 'axis-node', role: 'node' }, geometry: { kind: 'rect', x: 40, y: 20, width: 50, height: 36, rx: 18, ry: 18 }, paint: { fill: '#fff', stroke: '#111', strokeWidth: '0.75' },
        ...(mode !== 'plain' ? { transform: { kind: 'matrix' as const, a: 1, b: 0, c: 0, d: 1, e: translation, f: 0 } } : {}) }), indent: 0 }] }),
    factory.documentClose(),
  ] })
  const drawing = drawDirect(producer, context, 'flowchart')
  for (const proof of [certifyScenePaint(producer(marks, context)), certifyDirectPaint(drawing.header, drawing.paint)]) {
    if (mode === 'plain') expect(proof.status).toBe('passed')
    else {
      expect(proof.status).not.toBe('passed')
      expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'axis-edge', by: 'axis-shape' }))
    }
  }
  if (mode === 'cancelled') {
    // The authored leaf and group matrices cancel, but the leaf attribute
    // normalizes while the verbatim group transform retains its raw value.
    expect(drawing.svg).toContain('transform="matrix(1 0 0 1 10000.1234568 0)"')
    expect(drawing.svg).toContain('transform="translate(-10000.123456750007 0)"')
  }
})

test('public ELK thick-arrow and borderless-state markers retain clipping and actual meaning', () => {
  for (const source of ['flowchart LR\nA ==> B', 'stateDiagram-v2\nstate fork_state <<fork>>\n[*] --> fork_state\nfork_state --> State2\nfork_state --> State3\nstate join_state <<join>>\nState2 --> join_state\nState3 --> join_state\njoin_state --> State4\nState4 --> [*]']) {
    const result = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { graphLayout: {} }))
    expect(result.receipt.layoutCertification?.status).toBe('passed')
    expect(result.svg).toContain('marker-end="url(#arrowhead)"')
    expect(result.svg).toContain('refX="8"')
    expect(result.svg).not.toContain('overflow="visible"')
    if (source.startsWith('flowchart')) {
      expect(result.svg).toContain('data-id="A-&gt;B"')
      expect(result.svg).toContain('stroke-width="2"')
    } else {
      expect(result.svg).toContain('data-id="_start-&gt;fork_state"')
      expect(result.svg).toContain('data-id="State3-&gt;join_state"')
      const join = result.svg.match(/<rect\b[^>]*data-id="node-shape:join_state"[^>]*>/)![0]
      const top = Number(join.match(/\by="([^"]+)"/)![1])
      expect(join).toContain('stroke="none"')
      for (const from of ['State2', 'State3']) {
        const edge = result.svg.match(new RegExp(`<polyline\\b[^>]*data-id="${from}-&gt;join_state"[^>]*>`))![0]
        const points = edge.match(/\bpoints="([^"]+)"/)![1]!.split(' ').map(point => point.split(',').map(Number))
        expect(points.at(-1)![1]).toBe(top)
        expect(points.at(-2)![0]).toBe(points.at(-1)![0]!)
        expect(points.at(-2)![1]!).toBeLessThan(top)
      }
    }
  }
})

test.each(['ellipse', 'circle'] as const)('a supporting line proves a diagonal marker outside a %s while retaining an entering marker as uncertain', kind => {
  const rx = kind === 'circle' ? 20 : 30, ry = 20, cx = 60, cy = 40
  const point = { x: cx - rx / Math.SQRT2, y: cy - ry / Math.SQRT2 }
  const nx = (point.x - cx) / (rx * rx), ny = (point.y - cy) / (ry * ry), norm = Math.hypot(nx, ny)
  const direction = { x: nx / norm, y: ny / norm }
  const marker = { id: 'arrow', shape: 'arrow' as const, units: 'userSpaceOnUse' as const, ref: { x: 8, y: 2.5 }, geometry: { kind: 'polygon' as const, points: [{ x: 0, y: 0 }, { x: 8, y: 2.5 }, { x: 0, y: 5 }] }, paint: { fill: '#111' } }
  const card = marks.shape({ id: 'node', role: 'node', geometry: kind === 'circle' ? { kind, cx, cy, r: rx } : { kind, cx, cy, rx, ry }, paint: { fill: '#fff' } })
  const connector = (inset: number) => marks.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', endpoints: { from: 'outside', to: 'node' },
    geometry: { kind: 'line', x1: point.x + direction.x * 20, y1: point.y + direction.y * 20, x2: point.x - direction.x * inset, y2: point.y - direction.y * inset },
    paint: { stroke: '#111', strokeWidth: '1' }, markers: { end: marker } })
  expect(certifyScenePaint(scene([connector(0), card])).status).toBe('passed')
  const entering = certifyScenePaint(scene([connector(4), card]))
  expect(entering.status).not.toBe('passed')
  expect(entering.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'edge', by: 'node' }))
})

// A horizontal dashboard arrow meets the circle on its upper-left arc.
// The radius at (40,20) is (-40,-30). The marker viewport clips the round
// join at x=40, whereas its bounding box would extend inside the circle.
test('a clipped round arrow at an oblique circle port keeps the distinction between contact and entry', () => {
  const marker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' })
  const circle = marks.shape({ id: 'node', role: 'node', geometry: { kind: 'circle', cx: 80, cy: 50, r: 50 }, paint: { fill: '#fff', stroke: '#111', strokeWidth: '1.4' } })
  const check = (inset: number, end: MarkerDescriptor = marker) => {
    const arrow = marks.connector({ id: 'arrow-edge', role: 'edge', lineStyle: 'solid', endpoints: { from: 'outside', to: 'node' },
      geometry: { kind: 'line', x1: 10, y1: 20, x2: 40 + inset, y2: 20 }, paint: { stroke: '#111', strokeWidth: '2' }, markers: { end } })
    return certifyScenePaint(scene([arrow, circle]))
  }
  expect(check(0).status).toBe('passed')
  for (const unsafe of [check(1), check(0, { ...marker, overflow: 'visible' })]) {
    expect(unsafe.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'arrow-edge', by: 'node' }))
  }
})

// mermaid-rs-renderer#29: the feedback paths graze LocalDB, ServerDB or
// Ke1 once the look roughens the two outlines. Keep the arrows, crossing
// budget and spaced nodes when making room for the drawn strokes.
test.each([
  { style: 'chalkboard', layerSpacing: 20 },
  { style: 'ops-schematic', layerSpacing: 20 },
  { style: 'patent-drawing', layerSpacing: 20 },
  { style: 'risograph', layerSpacing: 20 },
  { style: 'chalkboard', nodeSpacing: 24, layerSpacing: 40 },
  { style: 'status-dashboard', layerSpacing: 20 },
])('strict paint preserves all sixteen arrows beside the database and KE1 in $style at layer spacing $layerSpacing', options => {
  const source = readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures/mermaid-rs-renderer-29.mmd'), 'utf8')
  const strict = { ...options, layoutSafety: 'strict' as const }
  const { svg, receipt } = renderMermaidSVGWithReceipt(source, strict)
  expect(receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [], outputDigest: renderedSvgDigest(svg), checks: { markers: 16 } })
  expect(svg.match(/\smarker-end="url\(/g)).toHaveLength(16)
  const { layout } = layoutMermaidWithReceipt(source, strict)
  const metrics = measureQuality(layout)
  expect(metrics.paintCertification?.status).toBe('passed')
  expect(metrics.edgeCrossings).toBe(0)
  expect(metrics.minimumNodeSpacing).toBeGreaterThanOrEqual(options.nodeSpacing ?? 28)
  expect(metrics.labelConflicts?.total).toBe(0)
  expect(metrics.routeClearance?.borderRuns).toBe(0)
})

// UseCase's circle and cross ends against a later ellipse, met aslant: with
// its near side at the endpoint the end is wholly outside and proved; centred
// on the endpoint (as before a09184b44), the ellipse hides half of it.
test.each([
  ['circle', 7.5, 'passed'], ['cross', 7.5, 'passed'],
  ['circle', 4, 'not passed'], ['cross', 4, 'not passed'],
] as const)('a later ellipse decides a %s end with reference x %d exactly (%s)', (shape, refX, status) => {
  const cx = 60, cy = 40, rx = 30, ry = 20
  const point = { x: cx - rx * Math.cos(1), y: cy - ry * Math.sin(1) }
  const nx = (point.x - cx) / (rx * rx), ny = (point.y - cy) / (ry * ry), norm = Math.hypot(nx, ny)
  const marker: MarkerDescriptor = { id: `usecase-${shape}`, shape, size: { width: 8, height: 8 }, ref: { x: refX, y: 4 }, orient: 'auto', units: 'userSpaceOnUse',
    geometry: shape === 'circle' ? { kind: 'circle', cx: 4, cy: 4, r: 3 } : { kind: 'path', d: 'M1 1L7 7M7 1L1 7' },
    paint: { fill: shape === 'circle' ? '#fff' : 'none', stroke: '#111', strokeWidth: '1' } }
  const card = marks.shape({ id: 'node', role: 'node', geometry: { kind: 'ellipse', cx, cy, rx, ry }, paint: { fill: '#fff', stroke: '#111', strokeWidth: '1' } })
  const edge = marks.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', endpoints: { from: 'outside', to: 'node' },
    geometry: { kind: 'line', x1: point.x + nx / norm * 20, y1: point.y + ny / norm * 20, x2: point.x, y2: point.y },
    paint: { stroke: '#111', strokeWidth: '1' }, markers: { end: marker } })
  const proof = certifyScenePaint(scene([edge, card]))
  if (status === 'passed') expect(proof.issues).toEqual([])
  else expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'edge', by: 'node' }))
})

// A circle or cross end is another symbol once an outline hides part of its
// shape: the outline may hide at most the symbol's own stroke width (1px
// here) of it, measured in from its outermost ink. A cross's arm ends rest on
// the node's outline, so a border reaches about half its width into them;
// Flowchart's circle sits a little past its endpoint, so a border reaches a
// little further into it. Of the widths sampled, the cross is proved through
// 2px and the circle at 1px; the thicker borders hide the symbol (the 8px
// border's cross reads as `>`) and leave it unverified.
test.each([1, 2, 4, 6, 8, 10].flatMap(width => ([
  ['cross end', `flowchart LR\n  A --x B((Circle))\n  style B stroke-width:${width}px`, width <= 2],
  ['cross at both ends', `flowchart TD\n  A x--x B\n  style A stroke-width:${width}px\n  style B stroke-width:${width}px`, width <= 2],
  ['cross end on a dashed border', `flowchart LR\n  A --x B\n  style B stroke-width:${width}px,stroke-dasharray:2 1`, width <= 2],
  ['circle end', `flowchart LR\n  A --o B\n  style B stroke-width:${width}px`, width <= 1],
  ['circle start', `flowchart LR\n  A o--o B\n  style A stroke-width:${width}px`, width <= 1],
] as const satisfies readonly (readonly [string, string, boolean])[]).map(([name, source, visible]) => [name, width, source, visible] as const)))('a %s against a %ipx border is proved only while the border hides less than its line', (_, _width, source, visible) => {
  const certificate = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { embedFontImport: false })).receipt.layoutCertification
  if (visible) expect(certificate?.status).toBe('passed')
  else expect(certificate?.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', message: expect.stringContaining('endpoint marker') }))
})

// A marker's hull is where its ink is drawn: a relative move continues from
// the current point, and a `scale` hint, which the SVG does not draw, moves
// neither the hull nor the box about the reference (the circle is drawn at
// x 38.5-45.5 and the triangle at x 39-45 whatever the hint). Every end here
// enters the later card.
test.each(['relative-move', 'absolute-move', 'scaled-circle', 'thrice-scaled-circle', 'thrice-scaled-triangle'] as const)('a %s marker is held by the hull of its drawn ink', mode => {
  const scaled = mode === 'scaled-circle' || mode === 'thrice-scaled-circle' || mode === 'thrice-scaled-triangle'
  const marker: MarkerDescriptor = scaled
    ? { id: 'scaled', shape: mode === 'thrice-scaled-triangle' ? 'arrow' : 'circle', size: { width: 8, height: 8 }, ref: { x: 12, y: 4 }, orient: 'auto', units: 'userSpaceOnUse', overflow: 'visible', scale: mode === 'scaled-circle' ? 2 : 3,
      geometry: mode === 'thrice-scaled-triangle' ? { kind: 'polygon', points: [{ x: 1, y: 1 }, { x: 7, y: 4 }, { x: 1, y: 7 }] } : { kind: 'circle', cx: 4, cy: 4, r: 3 }, paint: { fill: '#fff', stroke: '#111', strokeWidth: '1' } }
    : { id: 'cross', shape: 'cross', size: { width: 8, height: 8 }, ref: { x: 4, y: 4 }, orient: 'auto', units: 'userSpaceOnUse', geometry: { kind: 'path', d: mode === 'relative-move' ? 'M1 1L7 7m0 -6L1 7' : 'M1 1L7 7M7 1L1 7' }, paint: { fill: 'none', stroke: '#111', strokeWidth: '1' } }
  const card = marks.shape({ id: 'node', role: 'node', paint: { fill: '#fff', stroke: '#111', strokeWidth: '1' }, geometry: scaled
    ? { kind: 'rect', x: mode === 'scaled-circle' ? 41.5 : 43, y: 30, width: 30, height: 20 }
    : { kind: 'polygon', points: [{ x: 47.06, y: 29.43 }, { x: 70, y: 29.43 }, { x: 70, y: 42.43 }, { x: 54.06, y: 42.43 }] } })
  const edge = marks.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', endpoints: { from: 'outside', to: 'node' },
    geometry: { kind: 'line', x1: 10, y1: 40, x2: 50, y2: 40 }, paint: { stroke: '#111', strokeWidth: '1' }, markers: { end: marker } })
  expect(certifyScenePaint(scene([edge, card])).issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'edge', by: 'node' }))
})

// A later stroked path whose box covers a label is decided by its ink: a
// timeline rail broken around the label leaves it readable; one through it
// does not.
test.each([
  ['around', 'M2 30 L14 30 M55 30 L98 30', 'passed'],
  ['through', 'M2 30 L98 30', 'not passed'],
] as const)('a later rail %s a label is decided by its ink', (_, d, status) => {
  const rail = marks.shape({ id: 'rail', role: 'node', geometry: { kind: 'path', d }, paint: { fill: 'none', stroke: '#111', strokeWidth: '2' } })
  const proof = certifyScenePaint(scene([label(), rail]))
  if (status === 'passed') expect(proof.issues).toEqual([])
  else expect(proof.status).not.toBe('passed')
})

// Real diagrams whose endpoint markers and labels are drawn visibly: circle and
// cross ends, dashed outlines, a timeline rail, a translucent leader, ellipse
// contact off its axes, curved routes, an actor's limbs, and a cross ending on
// a diamond's facet (Agentflow #4), which moves back along its route until no
// arm lies under the diamond, a Wardley sourcing tag seated clear of an
// evolution arrowhead (Wardley #18), mermaid#3856's state arrivals, which
// sit an arrowhead apart instead of running into one another, and pele#3's
// ten arrivals reseated beside a title onto a cylinder's curved rim.
const REAL_PAINT_SOURCES = new Map(officialDiagrams().map(diagram => [diagram.id, diagram.source]))
const realPaintSource = (id: string) => REAL_PAINT_SOURCES.get(id) ?? readFileSync(join(import.meta.dir, '../../eval/layout-compare/fixtures', id), 'utf8')
test.each([
  ...['flowchart:flowchart.md#89', 'flowchart:flowchart.md#90', 'flowchart:flowchart.md#91', 'flowchart:flowchart.md#106', 'flowchart:flowchart.md#107',
    'c4:c4.md#0', 'c4:c4.md#1', 'c4:c4.md#2', 'timeline:timeline.md#5', 'wardley:wardley.md#8', 'wardley:wardley.md#18',
    'usecase:usecase.md#11', 'usecase:usecase.md#13', 'usecase:usecase.md#14', 'agentflow:agentflow.md#4'].map(id => `official/${id}`),
  ...['mermaid-7492.mmd', 'mermaid-v13-1177.mmd', 'mermaid-v13-674-agentflow-markers.mmd', 'mermaid-v13-674-flowchart-markers.mmd',
    'mermaid-3856.mmd', 'pele-3-grouped-fan-in.mmd', 'xmiksay-mermaid-396-c4.mmd'],
])('real diagram %s certifies its actual paint', id => {
  const proof = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(realPaintSource(id), { embedFontImport: false })).receipt.layoutCertification!
  expect(proof.status).toBe('passed')
  expect(proof.issues).toEqual([])
})

test('final paint order catches fully hidden text, including artwork with the same owner', () => {
  const text = label(), cover = surface()
  const hidden = certifyScenePaint(scene([text, cover]))
  expect(hidden.status).toBe('failed')
  expect(hidden.issues).toContainEqual(expect.objectContaining({ code: 'TEXT_OCCLUDED', id: 'text', by: 'cover' }))
  expect(certifyScenePaint(scene([cover, text])).status).toBe('passed')
  const composed = marks.group({ id: 'same-owner', role: 'node', open: '<g>', close: '</g>', children: [{ node: text, indent: 0 }, { node: cover, indent: 0 }] })
  expect(certifyScenePaint(scene([composed])).status).toBe('failed')
  expect(certifyScenePaint(scene([text, surface('rgba(255,255,255,0.5)')])).status).toBe('passed')
})

test.each([
  ['var(--fg)', { bg: '#fff', fg: '#111' }, 'failed'],
  ['var(--unknown, #fff)', { bg: '#fff', fg: '#111' }, 'failed'],
  ['color-mix(in srgb, #000 50%, transparent)', { bg: '#fff', fg: '#111' }, 'failed'],
  ['var(--surface)', { bg: '#fff', fg: '#111', surface: '#ffffff80' }, 'unverified'],
  ['var(--host, #fff)', { bg: '#fff', fg: '#111', line: 'var(--host)' }, 'unverified'],
  ['var(--fg)', { bg: 'var(--page)', fg: '#111' }, 'unverified'],
] as const)('paint proof retains concrete and live opacity for %s with %j', (fill, colors, status) => {
  const proof = certifyScenePaint({ ...scene([label(), surface(fill)]), colors })
  expect(proof.status).toBe(status)
  expect(proof.issues[0]?.code).toBe(status === 'failed' ? 'TEXT_OCCLUDED' : 'POTENTIAL_OCCLUSION')
})

test('paint certification observes caller palette getters and mutations on each call', () => {
  let fill = '#fff'
  const colors = { bg: '#fff', fg: '#111', get surface() { return fill } }
  const doc = { ...scene([label(), surface('var(--surface)')]), colors }
  expect(certifyScenePaint(doc).status).toBe('failed')
  fill = '#ffffff80'
  expect(certifyScenePaint(doc).status).toBe('unverified')
  fill = '#fff'
  expect(certifyScenePaint(doc).status).toBe('failed')
})

test('distinct paint resolutions observe the palette supplied for each value', () => {
  const first = label()
  const second = marks.text({ id: 'second', role: 'label', text: 'Read', block: first.block, x: 60, y: 30, fontSize: 12, anchor: 'start', paint: { fill: '#111' } })
  const cover = (id: string, x: number, fill: string) => marks.shape({ id, role: 'node', geometry: { kind: 'rect', x, y: 10, width: 44, height: 60 }, paint: { fill } })
  let palettes = 0
  const doc: SceneDoc = {
    ...scene([first, second, cover('first-cover', 10, 'var(--surface)'), cover('second-cover', 55, 'var(--surface, #fff)')]),
    // Inspection reads the palette once for the document face; each paint resolution reads it again.
    get colors() { return { bg: '#fff', fg: '#111', surface: palettes++ <= 1 ? '#fff' : '#ffffff00' } },
  }
  const proof = certifyScenePaint(doc)
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'TEXT_OCCLUDED', id: 'text', by: 'first-cover' }))
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'second', by: 'second-cover' }))
  expect(proof.issues).not.toContainEqual(expect.objectContaining({ code: 'TEXT_OCCLUDED', id: 'second' }))
})

// A turned Gitgraph commit label's axis-aligned box overfills its outline by
// the two empty triangles beside it. Later artwork in such a triangle, a
// neighbouring commit mark or an unturned label's background, cannot cover
// the text; artwork on the turned band still may. Likewise a later turned
// pill whose box, but not its outline, reaches an unturned label.
test.each([
  ['later artwork in the empty corner of a turned label', 45, { x: 85, y: 22 }, 'passed'],
  ['later artwork on a turned label', 45, { x: 55, y: 62 }, 'unverified'],
  ['a later turned pill whose box reaches unturned text', 0, { x: 100, y: 80 }, 'passed'],
  ['a later turned pill over unturned text', 0, { x: 40, y: 60 }, 'unverified'],
] as const)('paint proof of %s uses its exact outline', (_name, angle, at, status) => {
  const turn = (cx: number, cy: number, by: number): SceneTransform | undefined => by ? { kind: 'rotate', angle: by, cx, cy } : undefined
  const block = preparePixelText('Turned commit label', { fontSize: 12, fontWeight: 400 })
  const text = marks.text({ id: 'text', role: 'label', text: block.text, block, x: 20, y: 30, fontSize: 12, anchor: 'start', paint: { fill: '#111' }, transform: turn(20, 30, angle) })
  const cover = marks.shape({ id: 'cover', role: 'chrome', geometry: angle ? { kind: 'rect', x: at.x, y: at.y, width: 12, height: 12 } : { kind: 'rect', x: at.x, y: at.y, width: 80, height: 14 }, paint: { fill: '#fff' }, transform: turn(at.x, at.y, angle ? 0 : -45) })
  const doc = { ...scene([text, cover]), width: 200, height: 200 }, proof = certifyScenePaint(doc)
  expect(overlapsBox(inspectScenePrimitives(doc).primitives)).toBe(true)
  expect({ status: proof.status, issues: proof.issues.map(issue => issue.code) }).toEqual({ status, issues: status === 'passed' ? [] : ['POTENTIAL_OCCLUSION'] })
})
const overlapsBox = (primitives: ReturnType<typeof inspectScenePrimitives>['primitives']) => {
  const [a, b] = primitives.map(primitive => primitive.bounds!)
  return a!.x < b!.right && b!.x < a!.right && a!.y < b!.bottom && b!.y < a!.bottom
}

test('path envelopes and affine empty corners never masquerade as solid occluders', () => {
  const path = marks.shape({ id: 'triangle', role: 'node', geometry: { kind: 'path', d: 'M10 10 L90 10 L90 70 Z' }, paint: { fill: '#fff' } })
  expect(certifyScenePaint(scene([label(), path])).issues.some(issue => issue.code === 'TEXT_OCCLUDED')).toBe(false)
  expect(certifyScenePaint(scene([label(), path])).status).toBe('unverified')
})

test('endpoint symbols use final owned repaint order rather than marker counts', () => {
  const marker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111' }, 'userSpaceOnUse')
  const fields = { id: 'relationship', role: 'edge' as const, lineStyle: 'solid' as const, geometry: { kind: 'line' as const, x1: 20, y1: 30, x2: 30, y2: 30 }, paint: { stroke: '#111', strokeWidth: '1' }, endpoints: { from: 'outside', to: 'cover' }, markers: { end: marker } }
  const svg = '<line x1="20" y1="30" x2="30" y2="30" stroke="#111" stroke-width="1" marker-end="url(#arrow)"/>'
  const edge = marks.connector(fields)
  const hidden = certifyScenePaint(scene([edge, surface()]))
  expect(hidden.issues).toContainEqual(expect.objectContaining({ code: 'MARKER_OCCLUDED', id: 'relationship', by: 'cover' }))
  const repaint = marks.connector({ ...fields, id: 'marker-artwork', role: 'chrome', owner: { id: 'relationship', role: 'edge' } })
  const visible = certifyScenePaint(scene([edge, surface(), repaint]))
  expect(visible.status).toBe('passed')
  expect(visible.checks.markers).toBe(1)
  const path = marks.shape({ id: 'path-cover', role: 'node', owner: { id: 'cover', role: 'node' }, geometry: { kind: 'path', d: 'M10 10 L90 10 L90 70 L10 70 Z' }, paint: { fill: '#fff' } })
  const unknown = certifyScenePaint(scene([edge, path]))
  expect(unknown.status).toBe('unverified')
  expect(unknown.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'relationship', by: 'path-cover' }))
  expect(certifyScenePaint(scene([edge, path, repaint])).status).toBe('passed')

})

test('one viewport repair contains negative coordinates, stroke and endpoint artwork without moving identities', () => {
  const edge = marks.connector({ id: 'authored->edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: -10, y1: 20, x2: 110, y2: 20 }, paint: { stroke: '#111', strokeWidth: '4' }, endpoints: { from: 'authored', to: 'edge' }, markers: { end: { id: 'arrow', shape: 'arrow', bounds: { x0: -5, y0: -5, x1: 5, y1: 5 }, units: 'userSpaceOnUse' } } })
  const proof = certifyScenePaint(scene([edge]))
  expect(proof.status).toBe('passed')
  expect(proof.attempts).toBe(2)
  expect(proof.repairs).toEqual(['expand-viewport'])
  expect(proof.viewport.width / proof.viewport.height).toBeCloseTo(100 / 80, 10)
  expect(proof.viewport.x).toBeLessThanOrEqual(-12)
  expect(proof.viewport.x + proof.viewport.width).toBeGreaterThanOrEqual(117)
  expect(edge.endpoints).toMatchObject({ from: 'authored', to: 'edge' })
})

test('missing preparation, opaque content and conditional output remain unverified', () => {
  const raw = marks.documentContent({ id: 'raw', role: 'chrome' }, '<path d="M0 0 L20 20"/>')
  const conditional = marks.group({ id: 'hover', role: 'chrome', visibility: 'conditional', open: '<g>', close: '</g>', children: [{ node: label(), indent: 0 }] })
  const proof = certifyScenePaint(scene([raw, conditional]))
  expect(proof.status).toBe('unverified')
  expect(proof.coverage.unmeasured).toBe(1)
  expect(proof.coverage.conditional).toBe(1)
  expect(certifyScenePaint(scene([label()]), undefined, { outputSupported: false }).status).toBe('unverified')
})

// Text drawn without a fitted advance (viewer-shaped, non-ASCII) is
// measured only inside the ink domain of the bundled face it is set in. Inter
// adds the symbols it draws inside layout's reserve; a wider one stays out:
// 60 U+2194 are wider than their node, which nothing else checks.
const unfittedTextChild = useTestChildren(30_000)
test('both drawings certify text drawn without a fitted advance only when its ink was measured', async () => {
  const node = (label: string) => `flowchart LR\nA["${label}"] --> B[x]`
  const cases = [
    [node('↔'.repeat(60)), {}, 'node-label:A', "U+2194 '↔'"],
    [node('5 ‰'), {}, 'node-label:A', "U+2030 '‰'"],
    [node('🚀 launch'), {}, 'node-label:A', "U+1F680 '🚀'"],
    [node('连接所有行并返回'), {}, 'node-label:A', "U+8FDE '连'"],
    [node('Café'), { font: 'Comic Sans MS' }, 'node-label:A', 'Comic Sans MS, not a bundled face'],
    [node('a — b'), { font: 'Arial' }, 'node-label:A', 'Arial, not a bundled face'],
    [node('a — b'), { font: 'EB Garamond' }, 'node-label:A', "U+2014 '—'"],
    // The page's mono class draws class members, whatever the document font.
    ['classDiagram\nclass A {\n +a — b\n}', {}, 'member:A:— b', "U+2014 '—'"],
    [node('Hello World'), {}, undefined, undefined],
    [node('Café Ångström přímo'), {}, undefined, undefined],
    [node('Café'), { font: 'EB Garamond' }, undefined, undefined],
    [node('—'.repeat(60)), {}, undefined, undefined],
    [node('This ❤ Unicode → Δ ≥ ∞'), {}, undefined, undefined],
  ] as const
  const child = await unfittedTextChild(process.execPath, [join(import.meta.dir, 'children', 'paint', 'unfitted-text-certification.ts'), JSON.stringify(cases.map(([source, options]) => [source, options]))],
    { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_ELK_CACHE: '0' } })
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' })
  const results = JSON.parse(child.stdout) as Array<Record<'scene' | 'basalt', { svg: string; status: string; strict: string; issues: Array<{ code: string; id?: string; message: string }> }>>
  for (const [at, [source, , id, reason]] of cases.entries()) {
    const { scene, basalt } = results[at]!
    expect(basalt.svg, source).toBe(scene.svg)
    for (const proof of [scene, basalt]) {
      expect(proof.status, source).toBe(id ? 'unverified' : 'passed')
      expect(proof.issues.map(issue => issue.code), source).toEqual(id ? ['OUTPUT_SCOPE'] : [])
      expect(proof.strict, source).toBe(id ? 'refused' : 'accepted')
    }
    if (id) expect(scene.issues[0], source).toMatchObject({ id, message: expect.stringContaining(reason) })
  }
}, 60_000)

test('built-in families expose request-bound graphical, verification, layout and quality proof', () => {
  const rows: Array<readonly [string, string]> = knownBuiltinFamilies().map(family => [family, getFamily(family)!.example])
  // A flow value is data, not a length: the trusted default render, strict
  // render and verify all draw a Sankey flow above the Scene extent (R9-1).
  rows.push(['sankey above the Scene extent', 'sankey-beta\nSolar,Grid,2500000\nGrid,Homes,2000000'])
  for (const [family, source] of rows) {
    const renderOptions = { layoutSafety: 'strict' as const }
    const expectedStatus = 'passed'
    const rendered = renderMermaidSVGWithReceipt(source, renderOptions)
    const proof = rendered.receipt.layoutCertification
    expect(proof?.status, family).toBe(expectedStatus)
    expect(proof?.outputDigest, family).toBe(renderedSvgDigest(rendered.svg))
    if (proof?.unit === 'px') {
      const actual = rendered.svg.match(/viewBox="([^"]+)"/)![1]!.split(/\s+/).map(Number)
      const retained = [proof.viewport.x, proof.viewport.y, proof.viewport.width, proof.viewport.height]
      retained.forEach((value, index) => expect(Math.abs(value - actual[index]!), family).toBeLessThanOrEqual(5e-12 * Math.max(Math.abs(value), Number.MIN_VALUE)))
    }
    const layout = layoutMermaidWithReceipt(source, { ...renderOptions, debug: true })
    expect(layout.receipt.layoutCertification?.status, family).toBe(expectedStatus)
    expect(layout.layout.paintCertification?.status, family).toBe(expectedStatus)
    expect(measureQuality(layout.layout).paintCertification?.status, family).toBe(expectedStatus)
    expect(verifyMermaid(source, { renderOptions }).layoutCertification?.status, family).toBe(expectedStatus)
  }
})

test('strict layout safety rejects unverified graphical states, naming the status, and certifies every built-in terminal family', () => {
  const source = 'pie\n"A": 4\n"B": 6'
  expect(withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { interactive: true })).receipt.layoutCertification?.status).toBe('unverified')
  expect(() => renderMermaidSVGWithReceipt(source, { interactive: true, layoutSafety: 'strict' })).toThrow(/^Final paint certification unverified: /)
  for (const family of knownBuiltinFamilies()) expect(renderMermaidASCIIWithReceipt(getFamily(family)!.example, { layoutSafety: 'strict' }).receipt.layoutCertification?.status, family).toBe('passed')
})

test('palette and crisp role styling retain direct-drawing proof while shadows remain unverified', () => {
  const source = 'flowchart LR\nA[Visible]-->B[Read]'
  const proof = renderMermaidSVGWithReceipt(source, { style: 'paper', layoutSafety: 'strict' }).receipt.layoutCertification
  expect(proof?.status).toBe('passed')
  expect(withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { shadow: true })).receipt.layoutCertification?.status).toBe('unverified')
})

test('Sankey thick cubic ribbons retain compact direct paint bounds', () => {
  const rendered = withCertificationAsked('report', () => renderMermaidSVGWithReceipt('sankey-beta\nA,B,100\nB,C,50\nB,D,50'))
  const proof = rendered.receipt.layoutCertification!
  expect(proof.status).toBe('passed')
  if (proof.unit === 'px') {
    expect(proof.viewport.x).toBe(0)
    expect(proof.viewport.width).toBeLessThan(800)
    expect(proof.viewport.height).toBeLessThan(700)
  }
})

// Issue A7: report layout safety draws a failed paint proof whose paint stays
// in the viewport, and verify names the failed check; strict safety refuses.
// So on every built-in backend: the default, rough (hand-drawn) and hybrid
// (freehand) ones (plan decision 104(1), review R77-2).
test.each([[undefined], ['hand-drawn'], ['freehand']] as const)('the production render boundary reports newly occluded text and verify fails naming it, style %p', style => {
  const family = getFamily('flowchart')!
  const options = style ? { style } : {}
  let lowerings = 0
  const restore = replaceFamilyForTest('flowchart', { ...family, lowerScene(context) {
    lowerings++
    const original = family.lowerScene!(context)
    const cover = marks.shape({ id: 'late-cover', role: 'chrome', geometry: { kind: 'rect', x: 0, y: 0, width: original.width, height: original.height }, paint: { fill: '#fff' } })
    return { ...original, parts: [...original.parts.slice(0, -1), cover, original.parts.at(-1)!] }
  } })
  try {
    const source = `flowchart LR\nA[Visible] --> B[Read]\n%% ${style}`
    const rendered = withCertificationAsked('refuse', () => renderMermaidSVGWithReceipt(source, options))
    expect(rendered.svg).toContain('Visible')
    expect(rendered.receipt.layoutCertification?.status).toBe('failed')
    const verification = verifyMermaid(source, { renderOptions: options })
    expect(verification.ok).toBe(false)
    expect(verification.layoutCertification?.status).toBe('failed')
    expect(verification.warnings).toContainEqual(expect.objectContaining({ code: 'LAYOUT_UNCERTIFIED', violation: 'TEXT_OCCLUDED', targets: expect.arrayContaining(['late-cover']) }))
    expect(() => renderMermaidSVGWithReceipt(source, { ...options, layoutSafety: 'strict' })).toThrow('Final paint certification failed')
    expect(lowerings).toBe(3)
  } finally { restore() }
})


test('inline connector text participates in actual final paint order and prepared-text coverage', () => {
  const block = preparePixelText('Read', { fontSize: 12, fontWeight: 400 })
  const edge = marks.connector({ id: 'relationship', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 5, y1: 5, x2: 95, y2: 5 }, paint: { stroke: '#111' }, labels: [{ id: 'inline-label', text: 'Read', block, anchor: { x: 20, y: 30 }, paint: { fill: '#111' }, fontSize: 12, fontWeight: 400, textAnchor: 'start', visual: { kind: 'inline' } }] })
  const hidden = certifyScenePaint(scene([edge, surface()]))
  expect(hidden.status).toBe('failed')
  expect(hidden.coverage.preparedText).toBe(1)
  expect(hidden.issues).toContainEqual(expect.objectContaining({ code: 'TEXT_OCCLUDED', id: 'inline-label', by: 'cover' }))
  expect(certifyScenePaint(scene([surface(), edge])).status).toBe('passed')
})

test('a scene finding names a connector and its unnamed inline label by the data-ids the SVG writes', () => {
  const block = preparePixelText('Read', { fontSize: 12, fontWeight: 400 })
  const edge = marks.connector({ id: 'relationship', identity: { id: 'R' }, role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 5, y1: 40, x2: 95, y2: 40 }, paint: { stroke: '#111' }, labels: [{ text: 'Read', block, anchor: { x: 20, y: 30 }, paint: { fill: '#111' }, fontSize: 12, fontWeight: 400, textAnchor: 'start', visual: { kind: 'inline' } }] })
  const written = [...sceneNodeSerialization(edge).matchAll(/ data-id="([^"]*)"/g)].map(match => match[1])
  expect(written).toEqual(['R', 'relationship-label-1'])
  // The later card hides the label and lies across the line.
  const issues = certifyScenePaint(scene([edge, surface()])).issues
  expect(issues).toContainEqual(expect.objectContaining({ code: 'TEXT_OCCLUDED', id: 'relationship-label-1', by: 'cover' }))
  expect(issues).toContainEqual(expect.objectContaining({ id: 'R', by: 'cover' }))
  expect(issues.flatMap(issue => [issue.id, issue.by]).filter(id => id?.startsWith('relationship'))).toEqual(['relationship-label-1'])
})


test.each(['transparent', 'rgba(0,0,0,0)', '#00000000'])('invisible %s direct outlines preserve the final viewport', stroke => {
  const rendered = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(`flowchart LR\nA[Visible]\nstyle A stroke:${stroke},stroke-width:1000px`))
  const proof = rendered.receipt.layoutCertification!
  expect(proof.status).toBe('passed')
  if (proof.unit === 'px') {
    expect(proof.repairs).toEqual([])
    expect(proof.viewport.width).toBeLessThan(200)
    expect(proof.viewport.height).toBeLessThan(150)
  }
})

test('repaired non-scaling strokes remain explicitly outside final containment proof', () => {
  const shape = marks.shape({ id: 'border', role: 'node', geometry: { kind: 'rect', x: 0, y: 0, width: 100, height: 80 }, paint: { stroke: '#000', strokeWidth: '10', vectorEffect: 'non-scaling-stroke' } })
  expect(certifyScenePaint(scene([shape]))).toMatchObject({ status: 'unverified', repairs: ['expand-viewport'], issues: [expect.objectContaining({ code: 'OUTPUT_SCOPE' })] })
})

test('a differently scaled marker carrier cannot erase earlier occluded artwork', () => {
  const marker = tipAnchoredArrow('arrow', { width: 2, height: 2 }, 'end', { fill: '#111' })
  const fields = { id: 'relationship', role: 'edge' as const, lineStyle: 'solid' as const, geometry: { kind: 'line' as const, x1: 20, y1: 30, x2: 30, y2: 30 }, paint: { stroke: '#111', strokeWidth: '10' }, markers: { end: marker } }
  const edge = marks.connector(fields)
  const repaint = marks.connector({ ...fields, id: 'small-carrier', role: 'chrome', owner: { id: 'relationship', role: 'edge' }, paint: { stroke: '#111', strokeWidth: '1' } })
  const proof = certifyScenePaint(scene([edge, surface(), repaint]))
  expect(proof.status).toBe('failed')
  expect(proof.checks.markers).toBe(2)
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'MARKER_OCCLUDED', id: 'relationship' }))
})

test('a zero-opacity group cannot repaint an earlier occluded endpoint marker', () => {
  const marker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111' }, 'userSpaceOnUse')
  const fields = { id: 'relationship', role: 'edge' as const, lineStyle: 'solid' as const, geometry: { kind: 'line' as const, x1: 20, y1: 30, x2: 30, y2: 30 }, paint: { stroke: '#111' }, endpoints: { from: 'outside', to: 'cover' }, markers: { end: marker } }
  const edge = marks.connector(fields)
  const repaint = marks.connector({ ...fields, id: 'repaint', role: 'chrome', owner: { id: 'relationship', role: 'edge' } })
  const hidden = marks.group({ id: 'hidden', role: 'chrome', open: '<g>', close: '</g>', paint: { opacity: '0' }, children: [{ node: repaint, indent: 0 }] })
  // The original triangle occupies x=22..30, y=27.5..32.5, fully inside
  // the later white card. The final marker reference paints no pixels.
  expect(sceneNodeSerialization(hidden)).toContain('<g opacity="0">')
  expect(sceneNodeSerialization(hidden)).toContain('marker-end="url(#arrow)"')
  const proof = certifyScenePaint(scene([edge, surface(), hidden]))
  expect(proof.status).toBe('failed')
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'MARKER_OCCLUDED', id: 'relationship', by: 'cover' }))
  expect(certifyScenePaint(scene([hidden])).checks.markers).toBe(0)
  expect(certifyScenePaint(scene([edge, surface(), repaint])).status).toBe('passed')
})

test('private emission custody cannot be discarded while fresh generic direct inspection remains available', () => {
  const header = scene([])
  const node = marks.shape({ id: 'surface', role: 'node', geometry: { kind: 'rect', x: 10, y: 10, width: 20, height: 20 }, paint: { fill: '#fff' } })
  const generic = inspectDirectPaintGeometry(header, [{ node }])
  expect(certifyDirectPaint(header, generic).status).toBe('passed')
  const producer: DrawingProducer = factory => ({ ...header, parts: [
    factory.documentOpen({ id: 'root', width: header.width, height: header.height, colors: header.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">'),
    factory.shape({ id: node.id, role: node.role, geometry: node.geometry, paint: node.paint }),
    factory.documentClose(),
  ] })
  const drawing = drawDirect(producer, { positioned: { width: header.width, height: header.height }, colors: header.colors, resolved: { renderOptions: {} } }, 'flowchart')
  expect(certifyDirectPaint(drawing.header, drawing.paint).status).toBe('passed')
  expect(certifyDirectPaint(drawing.header, { ...drawing.paint }).status).toBe('unverified')
  expect(certifyDirectPaint(drawing.header, { ...drawing.paint, primitives: [...drawing.paint.primitives] }).status).toBe('unverified')
  expect(certifyDirectPaint({ ...drawing.header }, drawing.paint).status).toBe('unverified')
})

test.each(['mutable', 'shallow-frozen', 'accessor'] as const)('a transferred text measurement brand cannot bypass %s emission custody', mode => {
  const block = preparePixelText('Read', { fontSize: 12, fontWeight: 400 })
  const alias: any = structuredClone(block)
  transferRetainedPixelText(block, alias)
  if (mode === 'accessor') Object.defineProperty(alias.lineBlocks[0], 'text', { get: () => 'Read' })
  if (mode !== 'mutable') Object.freeze(alias)
  const captured = createDirectPaintEmission(10000).snapshot({ block: alias })
  if (mode === 'accessor') expect(captured).toBeUndefined()
  else {
    expect(captured).toBeDefined()
    alias.lineBlocks[0].text = 'Changed after capture'
    expect(captured!.block.lineBlocks[0].text).toBe('Read')
    expect(Object.isFrozen(captured!.block.lineBlocks[0])).toBe(true)
  }
})

test('direct-drawing capture detaches sparse data and keeps prototype-like keys inert', () => {
  const points = new Array(4)
  points[2] = { x: 12, y: 34 }
  const input = Object.create(null)
  Object.defineProperty(input, '__proto__', { value: { points }, enumerable: true })
  Object.defineProperty(input, 'hidden', { value: { color: '#fff' }, enumerable: false })
  const captured = createDirectPaintEmission(10000).snapshot(input)!
  points[2].x = 99
  input.hidden.color = '#000'
  expect(Object.hasOwn(captured, '__proto__')).toBe(true)
  expect(Object.getPrototypeOf(captured)).toBe(Object.prototype)
  expect(captured.__proto__.points).toHaveLength(4)
  expect(Object.hasOwn(captured.__proto__.points, 0)).toBe(false)
  expect(captured.__proto__.points[2]).toEqual({ x: 12, y: 34 })
  expect(captured.hidden.color).toBe('#fff')
  expect(Object.getOwnPropertyDescriptor(captured, 'hidden')!.enumerable).toBe(false)
  expect(Object.isFrozen(captured.__proto__.points)).toBe(true)
  expect(Object.isFrozen(captured.hidden)).toBe(true)
})

test.each([[63, true], [64, false], [65, false]] as const)('numeric point capture respects the depth cutoff at %i wrappers', (depth, accepted) => {
  for (const point of [{ x: 1, y: 2 }, { y: 2, x: 1 }]) {
    let value: object = point
    for (let index = 0; index < depth; index++) value = { child: value }
    expect(createDirectPaintEmission(10000).snapshot(value) !== undefined).toBe(accepted)
  }
})

test.each([
  ['numeric', 3, false, 0],
  ['numeric', 4, false, 1],
  ['numeric', 5, true, 2],
  ['nested', 20, true, 2],
  ['accessor', 4, false, 1],
] as const)('direct-drawing capture charges descriptor work before reading %s input with budget %i', (kind, budget, accepted, reads) => {
  let descriptors = 0
  const input = kind === 'numeric' ? { x: 1, y: 2 } : kind === 'nested' ? { x: { a: 1 }, y: 2 }
    : { get x() { throw new Error('Accessors must not run') }, y: 2 }
  const value = new Proxy(input, { getOwnPropertyDescriptor(target, key) { descriptors++; return Reflect.getOwnPropertyDescriptor(target, key) } })
  expect(createDirectPaintEmission(budget).snapshot(value) !== undefined).toBe(accepted)
  expect(descriptors).toBe(reads)
})

test.each([false, true])('direct-drawing capture keeps the final source validity check when revocation is %s', revokeAtEnd => {
  const { proxy, revoke } = Proxy.revocable({ x: 1, y: 2 }, {
    getOwnPropertyDescriptor(target, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target, key)
      if (key === 'y' && revokeAtEnd) revoke()
      return descriptor
    },
  })
  expect(createDirectPaintEmission(10000).snapshot(proxy) !== undefined).toBe(!revokeAtEnd)
})

test.each(['full', 'compound', 'fill-opacity-zero', 'thin', 'partial', 'repaint', 'dashed', 'translucent', 'unknown-width', 'unknown-opacity', 'non-scaling', 'scaled', 'rotated', 'sheared', 'circle', 'ellipse', 'polygon', 'marker-none', 'marker-unknown'] as const)('%s endpoint stroke cannot hide a fully covered marker behind its contact exemption', mode => {
  const marker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: mode === 'marker-none' ? 'none' : mode === 'marker-unknown' ? 'var(--unknown)' : '#000' }, 'userSpaceOnUse')
  const context = { positioned: { width: 100, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const geometry: Geometry = mode === 'circle' ? { kind: 'circle', cx: 60, cy: 40, r: 20 } : mode === 'ellipse' ? { kind: 'ellipse', cx: 70, cy: 40, rx: 30, ry: 20 } : mode === 'polygon' ? { kind: 'polygon', points: [{ x: 40, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 70 }, { x: 40, y: 70 }] } : { kind: 'rect', x: 40, y: 10, width: 50, height: 60 }
  const paint: MarkPaint = { fill: '#fff', stroke: '#fff', strokeWidth: mode === 'thin' ? '1' : mode === 'partial' ? '4' : mode === 'unknown-width' ? 'var(--unknown,20)' : '20',
    ...(mode === 'fill-opacity-zero' ? { fillOpacity: '0' } : {}),
    ...(mode === 'dashed' ? { strokeDasharray: '4 4' } : {}),
    ...(mode === 'translucent' ? { strokeOpacity: '0.5' } : mode === 'unknown-opacity' ? { strokeOpacity: 'var(--unknown,1)' } : {}),
    ...(mode === 'non-scaling' ? { vectorEffect: 'non-scaling-stroke' as const } : {}),
  }
  const transform: SceneTransform | undefined = mode === 'scaled' ? { kind: 'matrix', a: 2, b: 0, c: 0, d: 2, e: -40, f: -40 }
    : mode === 'rotated' ? { kind: 'rotate', angle: 45, cx: 40, cy: 40 }
      : mode === 'sheared' ? { kind: 'matrix', a: 1, b: 0.3, c: 0, d: 1, e: 0, f: -12 } : undefined
  const producer: DrawingProducer = factory => {
    const fields = { id: 'edge', role: 'edge' as const, lineStyle: 'solid' as const, geometry: { kind: 'line' as const, x1: 20, y1: 40, x2: 40, y2: 40 }, paint: { stroke: '#000' }, endpoints: { from: 'outside', to: 'node', end: { owner: { id: 'node', role: 'node' as const }, point: { x: 40, y: 40 } } }, markers: { end: marker } }
    return { ...scene([]), parts: [
      factory.documentOpen({ id: 'root', width: 100, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">'),
      factory.definitions({ id: 'markers' }, `<defs>${serializeMarkerResource(marker)}</defs>`),
      factory.connector(fields),
      factory.shape({ id: 'node', role: 'node', geometry: mode === 'compound' ? { kind: 'compound', children: [{ kind: 'rect', x: 80, y: 10, width: 10, height: 10 }, geometry] } : geometry, paint: mode === 'compound' ? { fill: 'none' } : paint, ...(mode === 'compound' ? { childPaints: [{ fill: '#fff' }, paint] } : {}), ...(transform ? { transform } : {}) }),
      ...(mode === 'repaint' ? [factory.connector({ ...fields, id: 'repaint', role: 'chrome', owner: { id: 'edge', role: 'edge' } })] : []),
      factory.documentClose(),
    ] }
  }
  const drawing = drawDirect(producer, context, 'flowchart')
  expect(drawing.svg).toContain('stroke="#fff"')
  // Actual triangle bounds [32,40]×[37.5,42.5] lie entirely within the
  // opaque20px left stroke band [30,50]×[10,70], without being in the fill.
  const expected = mode === 'full' || mode === 'compound' || mode === 'fill-opacity-zero' ? 'failed' : mode === 'thin' || mode === 'partial' || mode === 'repaint' ? 'passed' : 'unverified'
  for (const proof of [certifyScenePaint(producer(marks, context)), certifyDirectPaint(drawing.header, drawing.paint)]) {
    expect(proof.status).toBe(expected)
    if (expected === 'failed') expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'MARKER_OCCLUDED', id: 'edge', by: 'node' }))
  }
})

test.each([
  { markerKind: 'triangle', x: 35, singular: true },
  { markerKind: 'triangle', x: 45, singular: true },
  { markerKind: 'triangle', x: 45, singular: false },
  { markerKind: 'circle', x: 45, singular: false },
  { markerKind: 'cross', x: 45, singular: false },
  { markerKind: 'cross-non-scaling', x: 45, singular: false },
  { markerKind: 'none', x: 55, singular: false },
  { markerKind: 'unknown', x: 55, singular: false },
] as const)('$markerKind marker ancestor singular=$singular at x=$x retains world measurement evidence', ({ markerKind, x, singular }) => {
  const noInkProof = markerKind === 'none' || markerKind === 'unknown'
  const unsupportedInk = noInkProof || markerKind === 'cross-non-scaling'
  const marker: MarkerDescriptor = markerKind === 'triangle' || noInkProof ? tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: markerKind === 'none' ? 'none' : markerKind === 'unknown' ? 'var(--unknown)' : '#000' }, 'userSpaceOnUse')
    : { id: 'arrow', shape: markerKind === 'circle' ? 'circle' : 'cross', size: { width: 4, height: 4 }, ref: { x: 2, y: 2 }, units: 'userSpaceOnUse', orient: 0, overflow: 'visible', geometry: markerKind === 'circle' ? { kind: 'circle', cx: 2, cy: 2, r: 2 } : { kind: 'path', d: 'M0,2 L4,2 M2,0 L2,4' }, paint: markerKind === 'circle' ? { fill: '#000' } : { fill: 'none', stroke: '#000', strokeWidth: '1', ...(markerKind === 'cross-non-scaling' ? { vectorEffect: 'non-scaling-stroke' as const } : {}) } }
  const context = { positioned: { width: 100, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const a = singular ? 0 : 1, e = singular ? x : x - 40
  const producer: DrawingProducer = factory => ({ ...scene([]), parts: [
    factory.documentOpen({ id: 'root', width: 100, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">'),
    factory.definitions({ id: 'markers' }, `<defs>${serializeMarkerResource(marker)}</defs>`),
    factory.group({ id: 'ancestor', role: 'chrome', transform: { kind: 'matrix', a, b: 0, c: 0, d: 1, e, f: 0 }, open: `<g transform="matrix(${a} 0 0 1 ${e} 0)">`, close: '</g>', children: [{ node: factory.connector({ id: 'edge', role: 'chrome', lineStyle: 'solid', geometry: { kind: 'line', x1: 20, y1: 40, x2: 40, y2: 40 }, paint: { stroke: '#000' }, endpoints: { from: 'outside', to: 'node' }, markers: { end: marker } }), indent: 0 }] }),
    factory.shape({ id: 'node', role: 'node', geometry: { kind: 'rect', x: 40, y: 10, width: 50, height: 60 }, paint: { fill: '#fff', stroke: '#fff', strokeWidth: '20' } }),
    factory.documentClose(),
  ] })
  const drawing = drawDirect(producer, context, 'flowchart')
  expect(drawing.svg).toContain(`matrix(${a} 0 0 1 ${e} 0)`)
  // A singular ancestor collapses the triangle to x=35 in the stroke band,
  // or x=45 inside the fill. Neither has positive-area marker ink evidence.
  for (const proof of [certifyScenePaint(producer(marks, context)), certifyDirectPaint(drawing.header, drawing.paint)]) {
    expect(proof.status).toBe(singular || unsupportedInk ? 'unverified' : 'failed')
    if (singular) {
      expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'UNMEASURED_PAINT', id: 'edge' }))
      expect(proof.issues.some(issue => issue.code === 'MARKER_OCCLUDED')).toBe(false)
    } else if (unsupportedInk) expect(proof.issues.some(issue => issue.code === 'MARKER_OCCLUDED')).toBe(false)
    else expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'MARKER_OCCLUDED', id: 'edge', by: 'node' }))
  }
})

test.each([
  { opacity: ['1'], status: 'failed' },
  { opacity: ['1', '1'], status: 'failed' },
  { opacity: ['0.5'], status: 'passed' },
  { opacity: ['2', '0.5'], status: 'passed' },
  { opacity: ['-1', '-1'], status: 'passed' },
  { opacity: ['var(--unknown,0.5)'], status: 'unverified' },
  { opacity: ['var(--unknown,0.5)', '0'], status: 'passed' },
] as const)('group opacity $opacity preserves actual occluder certainty', ({ opacity, status }) => {
  const cover = opacity.reduce<SceneNode>((node, value, index) => marks.group({ id: `opacity:${index}`, role: 'chrome', open: '<g>', close: '</g>', paint: { opacity: value }, children: [{ node, indent: 0 }] }), surface())
  expect(sceneNodeSerialization(cover)).toContain(`opacity="${opacity.at(-1)}"`)
  expect(certifyScenePaint(scene([label(), cover])).status).toBe(status)
})

test.each(['1', '0.5', 'var(--unknown,0)', 'conditional', 'conditional-unrelated', '-1'] as const)('a later %s marker carrier preserves repaint certainty in both paint producers', opacity => {
  const marker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111' }, 'userSpaceOnUse')
  const context = { positioned: { width: 100, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => {
    const fields = { id: 'relationship', role: 'edge' as const, lineStyle: 'solid' as const, geometry: { kind: 'line' as const, x1: 20, y1: 30, x2: 30, y2: 30 }, paint: { stroke: '#111' }, endpoints: { from: 'outside', to: 'cover' }, markers: { end: marker } }
    const repaint = factory.connector({ ...fields, id: opacity === 'conditional-unrelated' ? 'unrelated' : 'repaint', role: opacity === 'conditional-unrelated' ? 'edge' : 'chrome', owner: { id: opacity === 'conditional-unrelated' ? 'unrelated' : 'relationship', role: 'edge' } })
    return { ...scene([]), parts: [
      factory.documentOpen({ id: 'root', width: 100, height: 80, colors: { bg: '#fff', fg: '#111' }, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">'),
      factory.definitions({ id: 'markers' }, `<defs>${serializeMarkerResource(marker)}</defs>`),
      factory.connector(fields),
      factory.shape({ id: 'cover', role: 'node', geometry: { kind: 'rect', x: 10, y: 10, width: 80, height: 60 }, paint: { fill: '#fff' } }),
      factory.group({ id: 'repaint-group', role: 'chrome', open: '<g>', close: '</g>', ...(opacity.startsWith('conditional') ? { visibility: 'conditional' as const } : { paint: { opacity } }), children: [{ node: repaint, indent: 0 }] }),
      factory.documentClose(),
    ] }
  }
  const lowered = producer(marks, context)
  const expected = opacity === 'conditional' || opacity.startsWith('var(') ? 'unverified' : opacity === '-1' || opacity === 'conditional-unrelated' ? 'failed' : 'passed'
  expect(certifyScenePaint(lowered).status).toBe(expected)
  // Out-of-range alpha is refused by direct-drawing admission; the direct inspector
  // above still must follow the SVG clamp semantics for its typed input.
  if (opacity === '-1') return
  const drawing = drawDirect(producer, context, 'flowchart')
  expect(drawing.svg).toContain('marker-end="url(#arrow)"')
  expect(certifyDirectPaint(drawing.header, drawing.paint).status).toBe(expected)
})

test.each(['1', 'var(--unknown,0.5)'])('direct group opacity %s admits only certain opaque occluders', opacity => {
  const context = { positioned: { width: 100, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => {
    const cover = factory.shape({ id: 'cover', role: 'node', geometry: { kind: 'rect', x: 10, y: 10, width: 80, height: 60 }, paint: { fill: '#fff' } })
    return { ...scene([]), parts: [
      factory.documentOpen({ id: 'root', width: 100, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">'),
      factory.text({ id: 'text', role: 'label', text: 'Read', block: preparePixelText('Read', { fontSize: 12, fontWeight: 400 }), x: 40, y: 50, fontSize: 12, anchor: 'start', paint: { fill: '#111' } }),
      factory.group({ id: 'cover-group', role: 'chrome', open: '<g>', close: '</g>', paint: { opacity }, children: [{ node: cover, indent: 0 }] }),
      factory.documentClose(),
    ] }
  }
  const drawing = drawDirect(producer, context, 'flowchart')
  expect(drawing.svg).toContain(`opacity="${opacity}"`)
  expect(certifyDirectPaint(drawing.header, drawing.paint).status).toBe(opacity === '1' ? 'failed' : 'unverified')
})

test.each([
  { first: { fill: 'rgba(255,255,255,0.5)' }, second: { fill: '#fff' }, status: 'failed' },
  { first: { fill: '#fff', fillOpacity: '0' }, second: { fill: '#fff' }, status: 'failed' },
  { first: { fill: '#fff', opacity: '0' }, second: { fill: '#fff' }, status: 'failed' },
  { first: { fill: 'none' }, second: { fill: '#fff' }, status: 'failed' },
  { first: { fill: '#fff' }, second: { fill: 'rgba(255,255,255,0.5)' }, status: 'passed' },
  { first: { fill: '#fff' }, second: { fill: '#fff', fillOpacity: '0' }, status: 'passed' },
  { first: { fill: '#fff' }, second: { fill: '#fff', fillOpacity: 'var(--unknown,0.5)' }, status: 'unverified' },
  { first: { fill: '#fff' }, second: { fill: '#fff', opacity: 'var(--unknown,0.5)' }, status: 'unverified' },
  { first: { fill: '#fff' }, second: { stroke: 'none' }, status: 'unverified' },
] satisfies Array<{ first: MarkPaint; second: MarkPaint; status: 'passed' | 'failed' | 'unverified' }>)('compound child fills $first / $second retain independent occluder evidence', ({ first, second, status }) => {
  const marker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111' }, 'userSpaceOnUse')
  const context = { positioned: { width: 100, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({ ...scene([]), parts: [
    factory.documentOpen({ id: 'root', width: 100, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">'),
    factory.definitions({ id: 'markers' }, `<defs>${serializeMarkerResource(marker)}</defs>`),
    factory.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 20, y1: 30, x2: 30, y2: 30 }, paint: { stroke: '#111' }, endpoints: { from: 'outside', to: 'cover' }, markers: { end: marker } }),
    factory.text({ id: 'text', role: 'label', text: 'Read', block: preparePixelText('Read', { fontSize: 12, fontWeight: 400 }), x: 36, y: 50, fontSize: 12, anchor: 'start', paint: { fill: '#111' } }),
    factory.shape({ id: 'cover', role: 'node', geometry: { kind: 'compound', children: [{ kind: 'rect', x: 80, y: 10, width: 10, height: 10 }, { kind: 'rect', x: 10, y: 10, width: 60, height: 60 }] }, paint: { fill: 'none', opacity: '0' }, childPaints: [first, second] }),
    factory.documentClose(),
  ] })
  const lowered = producer(marks, context)
  const drawing = drawDirect(producer, context, 'flowchart')
  expect(drawing.svg).toContain('<rect x="10" y="10" width="60" height="60"')
  for (const proof of [certifyScenePaint(lowered), certifyDirectPaint(drawing.header, drawing.paint)]) {
    expect(proof.status).toBe(status)
    // The entire actual triangle and prepared text are inside child1. A
    // translucent or absent sibling cannot erase this opaque child's ink.
    if (status === 'failed') {
      expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'MARKER_OCCLUDED', id: 'edge', by: 'cover' }))
      expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'TEXT_OCCLUDED', id: 'text', by: 'cover' }))
    }
  }
})

test.each(['unfilled-rect', 'filled-rect', 'unfilled-polygon', 'stroke-only-compound', 'standalone-unfilled-rect', 'standalone-line', 'standalone-clear-line', 'clear-rect'] as const)('%s child strokes retain their full outer ink envelope', mode => {
  const marker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111' }, 'userSpaceOnUse')
  const context = { positioned: { width: 100, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const clear = mode === 'clear-rect' || mode === 'standalone-clear-line'
  const standalone = mode.startsWith('standalone')
  const geometry: Geometry = mode === 'unfilled-polygon' ? { kind: 'polygon', points: [{ x: 40, y: 10 }, { x: 70, y: 10 }, { x: 70, y: 70 }, { x: 40, y: 70 }] } : mode.endsWith('line') ? { kind: 'line', x1: 40, y1: 10, x2: 40, y2: 70 } : { kind: 'rect', x: 40, y: 10, width: 30, height: 60 }
  const strokePaint = { fill: mode === 'filled-rect' ? '#fff' : 'none', stroke: '#111', strokeWidth: '20' }
  const producer: DrawingProducer = factory => ({ ...scene([]), parts: [
    factory.documentOpen({ id: 'root', width: 100, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">'),
    factory.definitions({ id: 'markers' }, `<defs>${serializeMarkerResource(marker)}</defs>`),
    factory.connector({ id: 'edge', role: 'chrome', lineStyle: 'solid', geometry: { kind: 'line', x1: 5, y1: 30, x2: clear ? 20 : 39, y2: 30 }, paint: { stroke: '#111' }, endpoints: { from: 'outside', to: 'another' }, markers: { end: marker } }),
    factory.shape({ id: 'cover', role: 'node', geometry: standalone ? geometry : { kind: 'compound', children: [{ kind: 'rect', x: 80, y: 10, width: 10, height: 10 }, geometry] }, paint: standalone ? strokePaint : { fill: 'none' }, ...(!standalone ? { childPaints: [{ fill: mode === 'stroke-only-compound' ? 'none' : '#fff' }, strokePaint] } : {}) }),
    factory.documentClose(),
  ] })
  const drawing = drawDirect(producer, context, 'flowchart')
  expect(drawing.svg).toContain('stroke-width="20"')
  // Marker x=31..39 lies wholly in the left stroke band x=30..50,
  // although it is outside the rectangle's fill beginning at x=40. Exact
  // continuous rectangle bands prove coverage; polygon/line bounds alone do not.
  const expected = clear ? 'passed' : mode === 'unfilled-polygon' || mode === 'standalone-line' ? 'unverified' : 'failed'
  expect(certifyScenePaint(producer(marks, context)).status).toBe(expected)
  expect(certifyDirectPaint(drawing.header, drawing.paint).status).toBe(expected)
})

test('the Ishikawa spine declares its actual effect-head contact', () => {
  const request = resolveRenderRequestForExecution(getFamily('ishikawa')!.example, {}, 'svg')
  const positioned = positionResolvedFamily('ishikawa', request)
  const inspection = inspectScenePrimitives(lowerPositionedFamilyScene(request, positioned))
  const spine = scenePrimitiveSource(inspection.primitives.find(primitive => primitive.id === 'spine')!)!
  const effect = (positioned.positioned as PositionedIshikawa).nodes.find(node => node.depth === 0)!
  if (spine.kind !== 'connector') throw new Error('Expected the direct effect spine')
  if (spine.route.geometry.kind !== 'polyline') throw new Error('Expected the direct polyline spine')
  const last = spine.route.geometry.points.at(-1)!
  expect(last).toEqual({ x: effect.x, y: effect.y + effect.height / 2 })
  expect(spine.endpoints).toMatchObject({ to: effect.node.id, end: { owner: { id: effect.node.id, role: 'node' }, point: last } })
  const first = spine.route.geometry.points[0]!
  expect(sceneNodeSerialization(spine)).toContain(`points="${first.x},${first.y} ${effect.x},${effect.y + effect.height / 2}"`)
})

test.each((['transparent', 'translucent', 'dashed', 'group-opacity', 'compound-piece'] as const).flatMap(mode => [0, 12].map(distant => ({ mode, distant }))))('$mode outlines cannot certify the filled endpoint border band among $distant same-owner outlines', ({ mode, distant }) => {
  const marker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111' }, 'userSpaceOnUse')
  const edge = marks.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 10, y1: 40, x2: 40.4, y2: 40 }, paint: { stroke: '#111' }, endpoints: { from: 'outside', to: 'node' }, markers: { end: marker } })
  const geometry = { kind: 'rect' as const, x: 40, y: 10, width: 50, height: 60 }
  const paint: MarkPaint = { fill: '#fff', stroke: '#111', strokeWidth: '10', ...(mode === 'dashed' ? { strokeDasharray: '1 100' } : mode === 'transparent' || mode === 'translucent' ? { strokeOpacity: mode === 'transparent' ? '0' : '0.5' } : {}) }
  const card = marks.shape({ id: 'node', role: 'node', geometry: mode === 'compound-piece' ? { kind: 'compound', children: [geometry] } : geometry, paint: mode === 'group-opacity' ? { fill: '#fff' } : paint, ...(mode === 'compound-piece' ? { childPaints: [{ fill: '#fff', stroke: 'none' }] } : {}) })
  const parts: SceneNode[] = [edge, card]
  if (mode === 'group-opacity') {
    const outline = marks.shape({ id: 'outline', role: 'node', owner: { id: 'node', role: 'node' }, geometry, paint: { ...paint, fill: 'none' } })
    parts.push(marks.group({ id: 'translucent-outline', role: 'chrome', open: '<g>', close: '</g>', paint: { opacity: '0.5' }, children: [{ node: outline, indent: 0 }] }))
  }
  for (let index = 0; index < distant; index++) parts.push(marks.shape({ id: `distant-outline:${index}`, role: 'node', owner: { id: 'node', role: 'node' },
    geometry: { kind: 'rect', x: 200 + index * 20, y: 10, width: 10, height: 20 }, paint: { fill: 'none', stroke: '#111', strokeWidth: '10' } }))
  // The triangle tip enters the opaque fill by 0.4px. A transparent,
  // translucent or dashed outline supplies no continuous opaque border band.
  const emitted = parts.map(sceneNodeSerialization).join('\n')
  expect(emitted).toContain(mode === 'dashed' ? 'stroke-dasharray="1 100"' : mode === 'group-opacity' ? '<g opacity="0.5">' : mode === 'compound-piece' ? 'stroke="none"' : `stroke-opacity="${paint.strokeOpacity}"`)
  expect(certifyScenePaint(scene(parts))).toMatchObject({ status: 'unverified', issues: [expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'edge', by: 'node' })] })
})

test.each([0, 6, 7, 8, 12])('outline matching keeps the last physical width across key order and %s distant same-owner outlines', distant => {
  const marker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111' }, 'userSpaceOnUse')
  const edge = marks.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 10, y1: 40, x2: 44, y2: 40 }, paint: { stroke: '#111' }, endpoints: { from: 'outside', to: 'node' }, markers: { end: marker } })
  const geometry = { kind: 'rect' as const, x: 40, y: 10, width: 50, height: 60 }
  const reordered = { kind: 'rect' as const, y: 10, x: 40, width: 50, height: 60 }
  const parts: SceneNode[] = [edge,
    marks.shape({ id: 'node', role: 'node', geometry, paint: { fill: '#fff' } }),
    marks.shape({ id: 'thick', role: 'node', owner: { id: 'node', role: 'node' }, geometry, paint: { fill: 'none', stroke: '#111', strokeWidth: '10' } }),
    marks.shape({ id: 'thin', role: 'node', owner: { id: 'node', role: 'node' }, geometry: reordered, paint: { fill: 'none', stroke: '#111', strokeWidth: '2' } }),
  ]
  for (let index = 0; index < distant; index++) parts.push(marks.shape({ id: `distant:${index}`, role: 'node', owner: { id: 'node', role: 'node' }, geometry: { kind: 'rect', x: 200 + index * 20, y: 10, width: 10, height: 20 }, paint: { fill: 'none', stroke: '#111', strokeWidth: '10' } }))
  const proof = certifyScenePaint({ ...scene(parts), width: 600, height: 100 })
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'edge', by: 'node' }))
})

test.each(['before', 'after'] as const)('separated artwork painted %s text retains the actual traversal obligation', order => {
  const parts: SceneNode[] = [], count = 2048
  for (let i = 0; i < count; i++) {
    const y = Math.floor(i / 8) % 2 === 0 ? 100 : -100
    parts.push(marks.shape({ id: `surface:${i}`, role: 'chrome', geometry: { kind: 'rect', x: 0, y, width: 1000, height: 10 }, paint: { fill: '#fff' } }))
  }
  const block = preparePixelText('X', { fontSize: 12, fontWeight: 400 })
  for (let i = 0; i < count; i++) parts.push(marks.text({ id: `text:${i}`, role: 'label', text: 'X', block, x: 500, y: 0, fontSize: 12, anchor: 'start', paint: { fill: '#111' } }))
  const proof = certifyScenePaint({ ...scene(order === 'after' ? parts.reverse() : parts), width: 1000, height: 200 })
  expect(proof.status).toBe(order === 'before' ? 'passed' : 'unverified')
  expect(proof.checks.occlusionPairs).toBe(0)
  expect(proof.checks.operations).toBeLessThanOrEqual(proof.checks.maxOperations)
  if (order === 'after') expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'CHECK_BUDGET' }))
  else expect(proof.issues).toEqual([])
})


test('self-crossing filled polygons cannot prove that an overlapped marker is visible', () => {
  const points = [0, 2, 4, 1, 3].map(i => ({ x: 50 + 45 * Math.cos(-Math.PI / 2 + 2 * Math.PI * i / 5), y: 50 + 45 * Math.sin(-Math.PI / 2 + 2 * Math.PI * i / 5) }))
  const edge = marks.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 40, y1: 15, x2: 50, y2: 15 }, paint: { stroke: '#111' }, markers: { end: { id: 'arrow', shape: 'arrow', bounds: { x0: -1, y0: -1, x1: 1, y1: 1 }, units: 'userSpaceOnUse' } } })
  const cover = marks.shape({ id: 'star', role: 'node', geometry: { kind: 'polygon', points }, paint: { fill: '#fff' } })
  const proof = certifyScenePaint(scene([edge, cover]))
  expect(proof.status).toBe('unverified')
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', by: 'star' }))
})


test.each(['non-scaling-stroke', 'rgba(0,0,0,0)', '#00000000'] as const)('%s outlines cannot hide a marker inside their endpoint body', mode => {
  const edge = marks.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 10, y1: 50, x2: 40, y2: 50 }, paint: { stroke: '#111' }, endpoints: { from: 'outside', to: 'node' }, markers: { end: tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111' }, 'userSpaceOnUse') } })
  const cover = marks.shape({ id: 'node', role: 'node', geometry: { kind: 'rect', x: 2, y: 2, width: 6, height: 6 }, paint: { fill: '#fff', stroke: mode === 'non-scaling-stroke' ? '#111' : mode, strokeWidth: '10', ...(mode === 'non-scaling-stroke' ? { vectorEffect: mode } : {}) }, transform: { kind: 'matrix', a: 10, b: 0, c: 0, d: 10, e: 0, f: 0 } })
  expect(certifyScenePaint({ ...scene([edge, cover]), height: 100 })).toMatchObject({ status: 'failed', issues: [expect.objectContaining({ code: 'MARKER_OCCLUDED', by: 'node' })] })
})


test('omitted marker orientation follows the emitted auto tangent', () => {
  const marker = { id: 'arrow', shape: 'arrow' as const, units: 'userSpaceOnUse' as const, ref: { x: 8, y: 2.5 }, geometry: { kind: 'polygon' as const, points: [{ x: 0, y: 0 }, { x: 8, y: 2.5 }, { x: 0, y: 5 }] }, paint: { fill: '#111' } }
  const edge = marks.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 10, y1: 10, x2: 10, y2: 50 }, paint: { stroke: '#111' }, markers: { end: marker } })
  const hull = connectorMarkerPaintRegions(edge)[0]!.hull!
  expect(hull[0]!.x).toBeCloseTo(12.5)
  expect(hull[0]!.y).toBeCloseTo(42)
  expect(hull[1]).toEqual({ x: 10, y: 50 })
  expect(hull[2]!.x).toBeCloseTo(7.5)
  expect(hull[2]!.y).toBeCloseTo(42)
})

test('concurrent State labels retain visible own and neighboring endpoint markers', () => {
  const source = `stateDiagram-v2
    [*] --> Active

    state Active {
        [*] --> NumLockOff
        NumLockOff --> NumLockOn : EvNumLockPressed
        NumLockOn --> NumLockOff : EvNumLockPressed
        --
        [*] --> CapsLockOff
        CapsLockOff --> CapsLockOn : EvCapsLockPressed
        CapsLockOn --> CapsLockOff : EvCapsLockPressed
        --
        [*] --> ScrollLockOff
        ScrollLockOff --> ScrollLockOn : EvScrollLockPressed
        ScrollLockOn --> ScrollLockOff : EvScrollLockPressed
    }`
  const rendered = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source))
  expect(rendered.receipt.layoutCertification?.status).toBe('passed')
  expect(rendered.receipt.layoutCertification?.issues).toEqual([])
  expect(() => renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' })).not.toThrow()
  const request = resolveRenderRequestForExecution(source, {}, 'svg')
  const positioned = positionResolvedFamily(resolvedRenderExecutionPlanOf(request).family.id, request)
  const primitives = inspectScenePrimitives(lowerPositionedFamilyScene(request, positioned)).primitives
  const halos = primitives.filter(part => part.id.endsWith(':halo'))
  const incoming = ['NumLockOff', 'CapsLockOff', 'ScrollLockOff'].flatMap(target => {
    const edges = primitives.filter(part => part.id.startsWith('edge:') && part.id.endsWith(`->${target}#0`))
    expect(edges).toHaveLength(2) // contextual start and the paired authored On state
    return edges
  })
  for (const primitive of incoming) {
    const edge = scenePrimitiveSource(primitive)!
    expect(edge.kind).toBe('connector')
    if (edge.kind !== 'connector') throw new Error('Expected the retained direct connector')
    const marker = connectorMarkerPaintRegions(edge).find(region => region.position === 'end')!
    expect(marker.hull).toBeDefined()
    for (const halo of halos) {
      const a = marker.bounds!, b = halo.bounds!
      expect(a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y, `${primitive.id} hidden by ${halo.id}`).toBe(false)
    }
  }
})

const SIDE_CONSTRAINED_ARCHITECTURE = `architecture-beta
  group g0(cloud)[Group 0]
  service s0_0(server)[Svc s0_0] in g0
  service s0_1(server)[Svc s0_1] in g0
  service s0_2(server)[Svc s0_2] in g0
  group g1(cloud)[Group 1]
  service s1_0(server)[Svc s1_0] in g1
  service s1_1(server)[Svc s1_1] in g1
  s1_0:L --> L:s0_1
  s1_1:L --> T:s0_0`

test('final Architecture certification preserves authored sides and rejects a later shaft through an unrelated card', () => {
  const positive = layoutMermaidWithReceipt(SIDE_CONSTRAINED_ARCHITECTURE, { debug: true, layoutSafety: 'strict' })
  expect(positive.receipt.layoutCertification?.status).toBe('passed')
  for (const [from, to, targetSide] of [['s1_0', 's0_1', 'L'], ['s1_1', 's0_0', 'T']] as const) {
    const edge = positive.layout.edges.find(edge => edge.from === from && edge.to === to)!
    const source = positive.layout.nodes.find(node => node.id === from)!
    const target = positive.layout.nodes.find(node => node.id === to)!
    expect(edge.route).toMatchObject({ sourceSide: 'L', targetSide, sourceAnchored: true, targetAnchored: true })
    expect(edge.path[0]![0]).toBe(source.x)
    expect(targetSide === 'L' ? edge.path.at(-1)![0] : edge.path.at(-1)![1]).toBe(targetSide === 'L' ? target.x : target.y)
  }
  const family = getFamily('architecture')!
  let layouts = 0
  const restore = replaceFamilyForTest('architecture', { ...family, layout(context) {
    layouts++
    const value = family.layout!(context)
    const positioned = ('positioned' in value ? value.positioned : value) as PositionedArchitectureDiagram
    const edge = positioned.edges.find(edge => edge.source.id === 's1_1' && edge.target.id === 's0_0')!
    const card = positioned.services.find(service => service.id === 's0_1')!
    const first = edge.points[0]!, lead = edge.points[1]!, tail = edge.points.at(-2)!, last = edge.points.at(-1)!
    const cy = card.y + card.height / 2, left = card.x - 10, right = card.x + card.width + 10
    // Preserve both declared contacts and their approach segments, but introduce
    // a real positive-length crossing after all family routing/translations.
    edge.points = [first, lead, { x: lead.x, y: cy }, { x: left, y: cy }, { x: right, y: cy }, { x: right, y: tail.y }, tail, last]
    expect(right - left).toBeGreaterThan(card.width)
    expect(cy).toBeGreaterThan(card.y)
    expect(cy).toBeLessThan(card.y + card.height)
    return value
  } })
  try {
    expect(() => renderMermaidSVGWithReceipt(SIDE_CONSTRAINED_ARCHITECTURE, { layoutSafety: 'strict' })).toThrow('Final paint certification failed')
    const verified = verifyMermaid(SIDE_CONSTRAINED_ARCHITECTURE)
    expect(verified.ok).toBe(false)
    expect(verified.layoutCertification?.status).toBe('failed')
    expect(verified.layoutCertification?.issues).toContainEqual(expect.objectContaining({ code: 'CONNECTOR_CARD_CROSSING', by: expect.stringContaining('s0_1') }))
    expect(layouts).toBe(2)
  } finally { restore() }
})

test('shaft checking distinguishes proved straight crossings, uncertain curves and clear routed detours', () => {
  const fields = { id: 'route', role: 'edge' as const, lineStyle: 'solid' as const, paint: { stroke: '#111', strokeWidth: '1' }, endpoints: { from: 'A', to: 'B' } }
  const straight = marks.connector({ ...fields, geometry: { kind: 'line', x1: 5, y1: 30, x2: 95, y2: 30 } })
  expect(certifyScenePaint(scene([straight, surface()])).issues).toContainEqual(expect.objectContaining({ code: 'CONNECTOR_CARD_CROSSING', id: 'route', by: 'cover' }))
  const path = marks.connector({ ...fields, geometry: { kind: 'path', d: 'M5 30 H95', points: [{ x: 5, y: 30 }, { x: 95, y: 30 }] } })
  expect(certifyScenePaint(scene([path, surface()])).issues).toContainEqual(expect.objectContaining({ code: 'CONNECTOR_CARD_CROSSING', id: 'route', by: 'cover' }))
  const curved = marks.connector({ ...fields, geometry: { kind: 'path', d: 'M5 5 C5 75 95 75 95 5', points: [{ x: 5, y: 5 }, { x: 50, y: 57.5 }, { x: 95, y: 5 }] } })
  expect(certifyScenePaint(scene([curved, surface()]))).toMatchObject({ status: 'unverified', issues: [expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'route' })] })
  // Its first control point lies inside the card, but the curve itself stays
  // at x >= 93.15 beside the card's right side at x=90.
  const beside = marks.connector({ ...fields, geometry: { kind: 'path', d: 'M95 0 C85 20 120 60 95 100', points: [{ x: 95, y: 0 }, { x: 95, y: 100 }] } })
  expect(certifyScenePaint(scene([beside, surface()])).status).toBe('passed')
  const detour = marks.connector({ ...fields, geometry: { kind: 'polyline', points: [{ x: 5, y: 5 }, { x: 95, y: 5 }, { x: 95, y: 75 }] } })
  expect(certifyScenePaint(scene([detour, surface()])).status).toBe('passed')
  expect(certifyScenePaint(scene([straight, surface('rgba(255,255,255,0.5)')])).status).toBe('passed')
  expect(certifyScenePaint(scene([straight, surface()]), undefined, { outputSupported: false }).status).toBe('unverified')
  const unknown = marks.connector({ ...fields, endpoints: undefined, geometry: { kind: 'line', x1: 5, y1: 30, x2: 95, y2: 30 } })
  expect(certifyScenePaint(scene([unknown, surface()])).status).toBe('unverified')
})

// A curve bulging toward the empty bounding-box corner of a round or slanted
// card. Its clearance is measured here, from samples of the curve against the
// card's own outline: the stroke of each is 2px wide, so the ink misses only
// when the centreline stays more than 2px from the outline. Each card is
// tried with the curve shifted to a clear offset and to one that touches.
const DIAMOND = [{ x: 50, y: 10 }, { x: 80, y: 40 }, { x: 50, y: 70 }, { x: 20, y: 40 }]
const toSegment = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
  const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}
const toDiamond = (p: { x: number; y: number }) => Math.min(...DIAMOND.map((a, i) => toSegment(p, a, DIAMOND[(i + 1) % 4]!)))
test.each([
  { card: 'circle', geometry: { kind: 'circle', cx: 50, cy: 40, r: 30 }, join: undefined, outline: (p: { x: number; y: number }) => Math.abs(Math.hypot(p.x - 50, p.y - 40) - 30), clear: 0, touch: 4 },
  { card: 'polygon', geometry: { kind: 'polygon', points: DIAMOND }, join: undefined, outline: toDiamond, clear: 7, touch: 10 },
  { card: 'closed path', geometry: { kind: 'path', d: 'M50 10 C60 20 70 30 80 40 C70 50 60 60 50 70 C40 60 30 50 20 40 C30 30 40 20 50 10 Z' }, join: 'round', outline: toDiamond, clear: 7, touch: 10 },
] as const)('a curve beside the empty corner of a $card card is proved clear only while its ink misses the outline', ({ geometry, join, outline, clear, touch }) => {
  const card = marks.shape({ id: 'cover', role: 'node', geometry, paint: { fill: '#fff', stroke: '#111', strokeWidth: '2', ...(join ? { strokeLinejoin: join } : {}) } })
  for (const shift of [clear, touch]) {
    const [p0, p1, p2, p3] = [{ x: 98, y: 45 }, { x: 85, y: 55 }, { x: 65, y: 75 }, { x: 55, y: 88 }].map(p => ({ x: p.x - shift, y: p.y - shift })) as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }]
    const curve = Array.from({ length: 4001 }, (_, k) => {
      const t = k / 4000, u = 1 - t
      return { x: u ** 3 * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t ** 3 * p3.x, y: u ** 3 * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t ** 3 * p3.y }
    })
    const gap = Math.min(...curve.map(outline)) - 2
    // Both sides are exercised, and the curve enters the card's box, so the
    // box alone proves nothing.
    expect(shift === clear ? gap > 1 : gap < -1).toBe(true)
    expect(curve.some(p => p.x < 80 && p.y < 70)).toBe(true)
    const route = marks.connector({ id: 'route', role: 'edge', lineStyle: 'solid', paint: { stroke: '#111', strokeWidth: '2' }, endpoints: { from: 'A', to: 'B' }, geometry: { kind: 'path', d: `M${p0.x} ${p0.y} C${p1.x} ${p1.y} ${p2.x} ${p2.y} ${p3.x} ${p3.y}`, points: [p0, p3] } })
    expect(certifyScenePaint(scene([route, card])).status === 'passed').toBe(gap > 0)
  }
})

test('the repaired built-in Architecture BUG-37 route receives a passed public certificate', () => {
  const source = `${SIDE_CONSTRAINED_ARCHITECTURE.slice(0, SIDE_CONSTRAINED_ARCHITECTURE.indexOf('  s1_0:L'))}  s0_0:L --> L:s1_0
  s0_0:T --> T:s0_1
  s0_2:L --> L:s1_0
  s0_1:L --> L:s1_0`
  const rendered = renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' })
  expect(rendered.receipt.layoutCertification?.status).toBe('passed')
  expect(rendered.receipt.layoutCertification?.outputDigest).toBe(renderedSvgDigest(rendered.svg))
  const verified = verifyMermaid(source)
  expect(verified.ok).toBe(true)
  expect(verified.layoutCertification?.status).toBe('passed')
  expect(verified.layoutCertification?.issues).toEqual([])
})

test.each(['dashed', 'zero-width', 'transparent', 'resolved-transparent', 'zero-opacity'] as const)('%s shaft paint never proves hidden ink from an unpainted crossing', mode => {
  const paint = { stroke: mode === 'transparent' ? 'rgba(0,0,0,0)' : mode === 'resolved-transparent' ? 'var(--surface)' : '#111', strokeWidth: mode === 'zero-width' ? '0' : '1', ...(mode === 'zero-opacity' ? { opacity: '0' } : {}), ...(mode === 'dashed' ? { strokeDasharray: '1 100' } : {}) }
  const edge = marks.connector({ id: 'route', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 5, y1: 30, x2: 95, y2: 30 }, paint, endpoints: { from: 'A', to: 'B' } })
  const proof = certifyScenePaint({ ...scene([edge, surface()]), colors: { bg: '#fff', fg: '#111', surface: '#00000000' } })
  expect(proof.status).toBe(mode === 'dashed' ? 'unverified' : 'passed')
  expect(proof.issues.some(issue => issue.code === 'CONNECTOR_CARD_CROSSING')).toBe(false)
})

test('shaft checks use composed final transforms and preserve only incident card exemptions', () => {
  const edge = marks.connector({ id: 'route', role: 'edge', owner: { id: 'route', role: 'edge' }, lineStyle: 'solid', geometry: { kind: 'line', x1: 5, y1: 30, x2: 95, y2: 30 }, paint: { stroke: '#111' }, endpoints: { from: 'A', to: 'B' } })
  const card = marks.shape({ id: 'unrelated', role: 'node', owner: { id: 'C', role: 'node' }, geometry: { kind: 'rect', x: 10, y: 10, width: 80, height: 60 }, paint: { fill: '#fff' } })
  const group = marks.group({ id: 'translated', role: 'chrome', transform: { kind: 'matrix', a: 2, b: 0, c: 0, d: 3, e: 100, f: 50 }, open: '<g transform="matrix(2 0 0 3 100 50)">', close: '</g>', children: [{ node: edge, indent: 0 }, { node: card, indent: 0 }] })
  expect(certifyScenePaint({ ...scene([group]), width: 400, height: 400 }).issues).toContainEqual(expect.objectContaining({ code: 'CONNECTOR_CARD_CROSSING', id: 'route', by: 'unrelated' }))
  const ownCard = marks.shape({ ...card, owner: { id: 'B', role: 'node' } })
  expect(certifyScenePaint(scene([edge, ownCard])).status).toBe('passed')
})

// Plan decision 106(3): a direct drawing's emission charges the allowance
// before its check begins (decision 17). The same check on the same paint
// records, started from nothing, counts only its own work, so the certificate
// without the charge is the uncharged check's. A certificate made from it
// keeps the record; a check that ran out of its allowance keeps none.
test('a certificate without its emission charge is the same check started from nothing', () => {
  const context = { positioned: { width: 100, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({ ...scene([]), parts: [factory.shape({ id: 'card', role: 'node', owner: { id: 'card', role: 'node' }, geometry: { kind: 'rect', x: 10, y: 10, width: 80, height: 60 }, paint: { fill: '#fff', stroke: '#111' } })] })
  const drawing = drawDirect(producer, context, 'flowchart', undefined, true)
  const charged = certifyDirectPaint(drawing.header, drawing.paint), uncharged = certifyScenePaint(producer(marks, context))
  expect(charged.checks.operations).toBeGreaterThan(uncharged.checks.operations)
  expect(certificationWithoutEmissionCharge(charged)).toEqual(uncharged)
  expect(certificationWithoutEmissionCharge(uncharged)).toBe(uncharged)
  const derived = leaveUnverified(charged, [{ code: 'OUTPUT_SCOPE', message: 'derived' }])
  expect(certificationWithoutEmissionCharge(derived)).toEqual(leaveUnverified(uncharged, [{ code: 'OUTPUT_SCOPE', message: 'derived' }]))
  const d = `M5 5${' L95 5 L5 5'.repeat(35_000)}`
  const edge = marks.connector({ id: 'long-route', role: 'edge', lineStyle: 'solid', geometry: { kind: 'path', d, points: [{ x: 5, y: 5 }, { x: 95, y: 5 }, { x: 5, y: 5 }] }, paint: { stroke: '#111' }, endpoints: { from: 'A', to: 'B' } })
  const spent = certifyScenePaint(scene([edge, surface()]))
  expect(spent.issues).toContainEqual(expect.objectContaining({ code: 'CHECK_BUDGET' }))
  expect(certificationWithoutEmissionCharge(spent)).toBeUndefined()
})

test('typed shaft parsing shares the finite final-check work budget', () => {
  const d = `M5 5${' L95 5 L5 5'.repeat(35_000)}`
  const edge = marks.connector({ id: 'long-route', role: 'edge', lineStyle: 'solid', geometry: { kind: 'path', d, points: [{ x: 5, y: 5 }, { x: 95, y: 5 }, { x: 5, y: 5 }] }, paint: { stroke: '#111' }, endpoints: { from: 'A', to: 'B' } })
  const proof = certifyScenePaint(scene([edge, surface()]))
  expect(proof.status).toBe('unverified')
  expect(proof.checks.operations).toBeLessThanOrEqual(proof.checks.maxOperations)
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'CHECK_BUDGET' }))
})

test('drawing or repainting a semantic shaft above an unrelated card does not excuse the crossing', () => {
  const fields = { id: 'route', role: 'edge' as const, lineStyle: 'solid' as const, geometry: { kind: 'line' as const, x1: 5, y1: 30, x2: 95, y2: 30 }, paint: { stroke: '#111' }, endpoints: { from: 'A', to: 'B' } }
  const svg = '<line x1="5" y1="30" x2="95" y2="30" stroke="#111"/>'
  const edge = marks.connector(fields)
  const repaint = marks.connector({ ...fields, id: 'repaint', role: 'chrome', owner: { id: 'route', role: 'edge' } })
  for (const parts of [[surface(), edge], [edge, surface(), repaint]]) {
    const proof = certifyScenePaint(scene(parts))
    expect(proof.status).toBe('failed')
    expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'CONNECTOR_CARD_CROSSING', by: 'cover' }))
  }
})

test('downscaled non-scaling shafts retain their world-unit collision envelope', () => {
  const edge = marks.connector({ id: 'scaled', role: 'edge', geometry: { kind: 'line', x1: 100, y1: 100, x2: 900, y2: 100 }, lineStyle: 'solid', paint: { stroke: '#f00', strokeWidth: '10', vectorEffect: 'non-scaling-stroke' }, transform: { kind: 'matrix', a: 0.1, b: 0, c: 0, d: 0.1, e: 0, f: 0 }, endpoints: { from: 'A', to: 'B' } })
  const card = marks.shape({ id: 'C', role: 'node', geometry: { kind: 'rect', x: 30, y: 12, width: 40, height: 30 }, paint: { fill: '#fff' } })
  const proof = certifyScenePaint(scene([edge, card]))
  expect(proof.status).toBe('unverified')
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'scaled', by: 'C' }))
  expect(proof.issues.some(issue => issue.code === 'CONNECTOR_CARD_CROSSING')).toBe(false)
})

test.each(['miter', 'square'] as const)('%s shaft ink outside its centerline remains an uncertain card intersection', mode => {
  const points = mode === 'miter' ? [{ x: 20, y: 80 }, { x: 50, y: 50 }, { x: 35, y: 85 }] : [{ x: 30, y: 30 }, { x: 50, y: 50 }]
  const geometry = mode === 'miter' ? { kind: 'polyline' as const, points } : { kind: 'line' as const, x1: 30, y1: 30, x2: 50, y2: 50 }
  const edge = marks.connector({ id: 'join-or-cap', role: 'edge', geometry, lineStyle: 'solid', paint: { stroke: '#f00', strokeWidth: '10', strokeLinejoin: 'miter', strokeMiterlimit: '10', ...(mode === 'square' ? { strokeLinecap: 'square' } : {}) }, endpoints: { from: 'A', to: 'B' } })
  const cardGeometry = mode === 'miter' ? { kind: 'rect' as const, x: 60, y: 26, width: 10, height: 10 } : { kind: 'rect' as const, x: 55.5, y: 48, width: 1, height: 4 }
  const card = marks.shape({ id: 'C', role: 'node', geometry: cardGeometry, paint: { fill: '#fff' } })
  const proof = certifyScenePaint({ ...scene([edge, card]), height: 100 })
  expect(proof.status).toBe('unverified')
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'join-or-cap', by: 'C' }))
  expect(proof.issues.some(issue => issue.code === 'CONNECTOR_CARD_CROSSING')).toBe(false)
})

test('authored edge and card names do not share an ownership exemption across roles', () => {
  expect(() => renderMermaidSVGWithReceipt('flowchart LR\nA C@--> B\nC[Unrelated]', { layoutSafety: 'strict' })).not.toThrow()
  const edge = marks.connector({ id: 'edge:C', identity: { id: 'C' }, role: 'edge', geometry: { kind: 'line', x1: 10, y1: 30, x2: 90, y2: 30 }, lineStyle: 'solid', paint: { stroke: '#111' }, endpoints: { from: 'A', to: 'B' } })
  const card = marks.shape({ id: 'node:C', identity: { id: 'C' }, role: 'node', geometry: { kind: 'rect', x: 30, y: 10, width: 40, height: 60 }, paint: { fill: '#fff' } })
  expect(certifyScenePaint(scene([edge, card]))).toMatchObject({ status: 'failed', issues: [expect.objectContaining({ code: 'CONNECTOR_CARD_CROSSING', id: 'edge:C', by: 'node:C' })] })
})

test('built-in Class note attachments identify their actual class and note subjects', () => {
  const source = 'classDiagram\nclass Account\nnote for Account "Owner"'
  expect(renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' }).receipt.layoutCertification?.status).toBe('passed')
  const request = resolveRenderRequestForExecution(source, {}, 'svg')
  const result = positionResolvedFamily('class', request)
  const inspection = inspectScenePrimitives(lowerPositionedFamilyScene(request, result))
  const primitive = inspection.primitives.find(primitive => primitive.id === 'class-note:0:connector')!
  const connector = scenePrimitiveSource(primitive)!
  expect(connector.kind).toBe('connector')
  if (connector.kind !== 'connector') throw new Error('Expected the built-in note attachment')
  expect(connector.endpoints).toMatchObject({ from: 'Account', to: 'class-note:0' })
  expect(inspection.primitives.some(primitive => primitive.owner.id === connector.endpoints?.from && primitive.owner.role === 'class-box')).toBe(true)
  expect(inspection.primitives.some(primitive => primitive.owner.id === connector.endpoints?.to && primitive.owner.role === 'note')).toBe(true)
  expect(connector.endpoints).toMatchObject({ start: { owner: { id: 'Account', role: 'class-box' } }, end: { owner: { id: 'class-note:0', role: 'note' } } })
  expect(renderMermaidSVGWithReceipt('classDiagram\nnamespace Account {\nclass Account\n}\nAccount --> Other', { layoutSafety: 'strict' }).receipt.layoutCertification?.status).toBe('passed')
})

test('typed group endpoints do not exempt a same-named entity; ambiguous legacy endpoints remain unverified', () => {
  const card = marks.shape({ id: 'entity:q', role: 'entity', owner: { id: 'q', role: 'entity' }, geometry: { kind: 'rect', x: 30, y: 10, width: 40, height: 60 }, paint: { fill: '#fff' } })
  const frame = marks.shape({ id: 'group:q', role: 'group', owner: { id: 'q', role: 'group' }, geometry: { kind: 'rect', x: 5, y: 5, width: 90, height: 70 }, paint: { fill: 'none', stroke: '#111' } })
  const fields = { id: 'relation', role: 'relationship' as const, geometry: { kind: 'line' as const, x1: 10, y1: 30, x2: 90, y2: 30 }, lineStyle: 'solid' as const, paint: { stroke: '#111' } }
  const svg = '<line x1="10" y1="30" x2="90" y2="30" stroke="#111"/>'
  const typed = marks.connector({ ...fields, endpoints: { from: 'p', to: 'q', end: { owner: { id: 'q', role: 'group' } } } })
  expect(certifyScenePaint(scene([frame, typed, card]))).toMatchObject({ status: 'failed', issues: [expect.objectContaining({ code: 'CONNECTOR_CARD_CROSSING', by: 'entity:q' })] })
  const legacy = marks.connector({ ...fields, endpoints: { from: 'p', to: 'q' } })
  expect(certifyScenePaint(scene([frame, legacy, card]))).toMatchObject({ status: 'unverified', issues: [expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', by: 'entity:q' })] })
  const attached = marks.connector({ ...fields, endpoints: { from: 'p', to: 'q', end: { owner: { id: 'q', role: 'entity' } } } })
  expect(certifyScenePaint(scene([frame, attached, card])).status).toBe('passed')
})

test('final ER certification rejects a group route corrupted through a same-named sibling entity after layout', () => {
  // Source cannot give a card a subgraph's id, so the layout below does: the
  // certificate must not take that card for the route's own end.
  const source = 'erDiagram\nsubgraph p\nsubgraph q\nX\nend\nY\nend\np ||--|| q : contains'
  const family = getFamily('er')!
  const throughCard = (positioned: PositionedErDiagram) => {
    const card = positioned.entities.find(entity => entity.id === 'q')!, points = positioned.relationships[0]!.points
    const first = points[0]!, last = points.at(-1)!
    const cy = card.y + card.height / 2, left = card.x - 10, right = card.x + card.width + 10
    return [first, { x: first.x, y: first.y - 20 }, { x: left, y: first.y - 20 }, { x: left, y: cy }, { x: right, y: cy }, { x: right, y: last.y + 20 }, { x: last.x, y: last.y + 20 }, last]
  }
  const restore = replaceFamilyForTest('er', { ...family, lowerScene(context) {
    const value = context.positioned
    const positioned = ('positioned' in value ? value.positioned : value) as PositionedErDiagram
    const { points } = positioned.relationships[0]!
    const lowered = family.lowerScene!(context)
    const primitive = inspectScenePrimitives(lowered).primitives.find(primitive => primitive.role === 'relationship')!
    const connector = scenePrimitiveSource(primitive)!
    if (connector.kind !== 'connector') throw new Error('Expected the built-in ER relationship')
    // The drawn connector holds its route as written.
    const written = (point: { x: number; y: number }) => ({ x: Number(formatSvgNumber(point.x)), y: Number(formatSvgNumber(point.y)) })
    expect(connector.endpoints).toMatchObject({ from: 'p', to: 'q', start: { point: written(points[0]!), owner: { id: 'p', role: 'group' } }, end: { point: written(points.at(-1)!), owner: { id: 'q', role: 'group' } } })
    return lowered
  } })
  const installed = basaltFamily<PositionedErDiagram>('er')
  installBasaltFamily<PositionedErDiagram>('er', { ...installed, layout(context) {
    const positioned = installed.layout(context)
    positioned.entities.find(entity => entity.id === 'Y')!.id = 'q'
    positioned.relationships[0]!.points = throughCard(positioned)
    return positioned
  } })
  try {
    expect(() => renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' })).toThrow('Final connector shaft crosses')
    const verified = verifyMermaid(source)
    expect(verified.layoutCertification?.status).toBe('failed')
    expect(verified.layoutCertification?.issues).toContainEqual(expect.objectContaining({ code: 'CONNECTOR_CARD_CROSSING', by: expect.stringContaining('q') }))
  } finally { installBasaltFamily('er', installed); restore() }
})

test.each(['solid', 'dashed'] as const)('an open two-point %s polyline has the same join-free clearance as a line', lineStyle => {
  const fields = { id: 'near-card', role: 'relationship' as const, lineStyle,
    paint: { stroke: '#111', strokeWidth: '1', ...(lineStyle === 'dashed' ? { strokeDasharray: '6 4' } : {}) }, endpoints: { from: 'A', to: 'B' } }
  const polyline = marks.connector({ ...fields, geometry: { kind: 'polyline', points: [{ x: 10, y: 8 }, { x: 90, y: 8 }] } })
  const line = marks.connector({ ...fields, geometry: { kind: 'line', x1: 10, y1: 8, x2: 90, y2: 8 } })
  const card = marks.shape({ id: 'C', role: 'node', geometry: { kind: 'rect', x: 40, y: 10, width: 10, height: 10 }, paint: { fill: '#fff', stroke: '#111', strokeWidth: '1' } })
  expect(nodePaintBounds(polyline)).toEqual(nodePaintBounds(line))
  expect(certifyScenePaint(scene([line, card])).status).toBe('passed')
  expect(certifyScenePaint(scene([polyline, card])).status).toBe('passed')
})

test.each(['solid', 'dashed'] as const)('a genuinely entering %s two-point polyline keeps the collision guard', lineStyle => {
  const edge = marks.connector({ id: 'entering', role: 'relationship', lineStyle,
    geometry: { kind: 'polyline', points: [{ x: 10, y: 15 }, { x: 90, y: 15 }] },
    paint: { stroke: '#111', strokeWidth: '1', ...(lineStyle === 'dashed' ? { strokeDasharray: '6 4' } : {}) }, endpoints: { from: 'A', to: 'B' } })
  const card = marks.shape({ id: 'C', role: 'node', geometry: { kind: 'rect', x: 40, y: 10, width: 10, height: 10 }, paint: { fill: '#fff' } })
  const proof = certifyScenePaint(scene([edge, card]))
  expect(proof.status).toBe(lineStyle === 'solid' ? 'failed' : 'unverified')
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: lineStyle === 'solid' ? 'CONNECTOR_CARD_CROSSING' : 'POTENTIAL_OCCLUSION', id: 'entering', by: 'C' }))
})

// A later solid card hides the earlier card's ink beneath it, unless the
// producer drew them to overlap: one owner, or one declared overlap group.
test.each([
  ['a solid card over another', {}, {}, 'unverified'],
  ['a translucent card over another', {}, { paint: { fill: '#fff', fillOpacity: '0.5', stroke: '#111' } }, 'passed'],
  ['cards apart', {}, { geometry: { kind: 'rect', x: 60, y: 10, width: 30, height: 30 } }, 'passed'],
  ['cards of one owner', { owner: { id: 'X', role: 'node' }, identity: false }, { owner: { id: 'X', role: 'node' }, identity: false }, 'passed'],
  ['cards of one declared overlap group', { overlapGroup: 'sets' }, { overlapGroup: 'sets' }, 'passed'],
  ['cards of different overlap groups', { overlapGroup: 'sets' }, { overlapGroup: 'other' }, 'unverified'],
  ['an overlap group declared by one card only', { overlapGroup: 'sets' }, {}, 'unverified'],
] as const)('card over card: %s', (_name, first, second, status) => {
  const base = { role: 'node' as const, paint: { fill: '#fff', stroke: '#111', strokeWidth: '1' } }
  const a = marks.shape({ id: 'A', ...base, geometry: { kind: 'rect', x: 10, y: 10, width: 40, height: 30 }, ...first } as Parameters<typeof marks.shape>[0])
  const b = marks.shape({ id: 'B', ...base, geometry: { kind: 'rect', x: 30, y: 20, width: 40, height: 30 }, ...second } as Parameters<typeof marks.shape>[0])
  const proof = certifyScenePaint(scene([a, b]))
  expect(proof.status).toBe(status)
  if (status === 'unverified') expect(proof.issues).toEqual([expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'A', by: 'B' })])
})

test('a Venn diagram with solid authored fills declares its sets and regions overlap', () => {
  const issues = withCertificationAsked('report', () => renderMermaidSVGWithReceipt('venn-beta\nset A:20\nset B:12\nunion A,B:3\nstyle A,B fill:#00ff00, fill-opacity:1', { layoutSafety: 'report' })).receipt.layoutCertification?.issues ?? []
  expect(issues.filter(issue => 'id' in issue && String(issue.id).startsWith('circle:'))).toEqual([])
})

// A bend's reach is its join's: a right-angle miter reaches half the width
// times sqrt(2) from the vertex, a bevel half the width, a 39 degree miter
// three half-widths (within the default limit 4). The ends reach their cap.
test.each([
  ['a right-angle miter bend beside a card at its corner', [{ x: 10, y: 50 }, { x: 50, y: 50 }, { x: 50, y: 78 }], {}, { x: 52, y: 40, width: 10, height: 8 }, 'passed'],
  ['a square-capped end beside a card', [{ x: 10, y: 50 }, { x: 50, y: 50 }, { x: 50, y: 78 }], { strokeLinecap: 'square' }, { x: 2, y: 40, width: 6.4, height: 20 }, 'passed'],
  ['an acute miter bend whose tip reaches the card', [{ x: 10, y: 50 }, { x: 50, y: 50 }, { x: 26.67, y: 68.84 }], {}, { x: 52.5, y: 40, width: 10, height: 9.5 }, 'unverified'],
  ['the same acute bend with a bevel join', [{ x: 10, y: 50 }, { x: 50, y: 50 }, { x: 26.67, y: 68.84 }], { strokeLinejoin: 'bevel' }, { x: 52.5, y: 40, width: 10, height: 9.5 }, 'passed'],
  // A 0.0006px segment after the bend: a renderer may skip it and draw the
  // acute miter, so the two blunt joins it would make prove nothing.
  ['the same acute bend beside a near repeat', [{ x: 10, y: 50 }, { x: 50, y: 50 }, { x: 50.0004, y: 50.0004 }, { x: 26.67, y: 68.84 }], {}, { x: 52.5, y: 40, width: 10, height: 9.5 }, 'unverified'],
] as const)('a straight multi-segment shaft proves %s from its joins and caps', (_name, points, paint, rect, status) => {
  const edge = marks.connector({ id: 'bent', role: 'edge', lineStyle: 'solid', geometry: { kind: 'polyline', points: [...points] }, paint: { stroke: '#111', strokeWidth: '2', ...paint }, endpoints: { from: 'A', to: 'B' } })
  const card = marks.shape({ id: 'C', role: 'node', geometry: { kind: 'rect', ...rect }, paint: { fill: '#fff' } })
  expect(certifyScenePaint(scene([edge, card])).status).toBe(status)
})

// Skia skips a segment shorter than 1/16384 of a device pixel. The
// certificate states the least device scale its proof holds at; at that
// scale a segment after the acute bend is drawn when it is 0.0011px long and
// may be skipped at 0.0009px, letting the acute miter reach the card. Only a
// segment drawn at the stated scale may prove the bend's blunt joins.
test.each([
  ['0.0009px', 0.0009, 'unverified'],
  ['0.0011px', 0.0011, 'passed'],
  ['0.02px', 0.02, 'passed'],
] as const)('a segment of %s after an acute bend proves its joins only where it is drawn at the stated device scale', (_name, length, status) => {
  const edge = marks.connector({ id: 'bent', role: 'edge', lineStyle: 'solid', geometry: { kind: 'polyline', points: [{ x: 10, y: 50 }, { x: 50, y: 50 }, { x: 50 + 0.6 * length, y: 50 + 0.8 * length }, { x: 26.67, y: 68.84 }] }, paint: { stroke: '#111', strokeWidth: '2' }, endpoints: { from: 'A', to: 'B' } })
  const card = marks.shape({ id: 'C', role: 'node', geometry: { kind: 'rect', x: 52.5, y: 40, width: 10, height: 9.5 }, paint: { fill: '#fff' } })
  const proof = certifyScenePaint(scene([edge, card]))
  expect(proof.status).toBe(status)
  expect(length * proof.minimumDeviceScale > 1 / 16384).toBe(status === 'passed')
})

// A curve at y=6 passes above a diamond card's top corner (50,10). Its
// sides meet there at 2·atan(6/20), so the miter ratio is 3.48: within the
// limit 4, the miter tip of a width-4 stroke reaches y=3.04 and paints over
// the curve (y 5.5 to 6.5) in every renderer. `arcs` is drawn as a miter by
// resvg and computed to `miter` by the browsers; `miter-clip` within its
// limit draws the same tip. A round join reaches only y=8. A repeated vertex,
// or a ring closed by repeating its first point, is a zero-length side the
// renderers skip: the corner keeps its full miter. A side short enough that
// a renderer may skip it leaves either join possible.
const diamond = [{ x: 50, y: 10 }, { x: 56, y: 30 }, { x: 50, y: 50 }, { x: 44, y: 30 }]
test.each([
  ['a miter', 'miter', diamond, 'unverified'],
  ['an arcs join', 'arcs', diamond, 'unverified'],
  ['a miter-clip join', 'miter-clip', diamond, 'unverified'],
  ['a round join', 'round', diamond, 'passed'],
  ['a miter at a repeated vertex', 'miter', [diamond[0]!, ...diamond], 'unverified'],
  ['a miter at a closing repeat', 'miter', [...diamond, diamond[0]!], 'unverified'],
  ['a miter beside a near repeat', 'miter', [{ x: 50, y: 10.00001 }, ...diamond], 'unverified'],
  ['a round join at a closing repeat', 'round', [...diamond, diamond[0]!], 'passed'],
] as const)('a curve above a diamond card\'s corner under %s is proved clear only past the join\'s reach', (_name, strokeLinejoin, points, status) => {
  const card = marks.shape({ id: 'C', role: 'node', geometry: { kind: 'polygon', points: [...points] }, paint: { fill: '#fff', stroke: '#111', strokeWidth: '4', strokeLinejoin } })
  const route = marks.connector({ id: 'route', role: 'edge', lineStyle: 'solid', paint: { stroke: '#111', strokeWidth: '1' }, endpoints: { from: 'A', to: 'B' }, geometry: { kind: 'path', d: 'M0 6 C33 6 66 6 100 6', points: [{ x: 0, y: 6 }, { x: 100, y: 6 }] } })
  expect(certifyScenePaint(scene([route, card])).status).toBe(status)
})

test('closed, bent and path connectors retain conservative painted bounds and card warnings', () => {
  const card = marks.shape({ id: 'C', role: 'node', geometry: { kind: 'rect', x: 40, y: 10, width: 10, height: 10 }, paint: { fill: '#fff', stroke: '#111', strokeWidth: '1' } })
  // Width 1 and miter limit 4 retain a 2 px envelope. The quadratic's control
  // hull reaches y=20; sampled endpoint count never replaces its curve bound.
  // The straight dashed runs at y=8 keep their half-width body 1px above the
  // card's painted top and their joins and caps 29px or more from it, so
  // those runs are proved apart; the curve's envelope stays a warning.
  const cases = [
    { geometry: { kind: 'path' as const, d: 'M10 8 H90 V2 H10 Z', points: [{ x: 10, y: 8 }, { x: 90, y: 8 }, { x: 90, y: 2 }, { x: 10, y: 2 }] }, closed: true, bounds: rectangleFromEdges(8, 0, 92, 10), straight: true },
    { geometry: { kind: 'polyline' as const, points: [{ x: 10, y: 8 }, { x: 90, y: 8 }, { x: 90, y: 20 }] }, closed: false, bounds: rectangleFromEdges(8, 6, 92, 22), straight: true },
    { geometry: { kind: 'path' as const, d: 'M10 8 H90', points: [{ x: 10, y: 8 }, { x: 90, y: 8 }] }, closed: false, bounds: rectangleFromEdges(8, 6, 92, 10), straight: true },
    { geometry: { kind: 'path' as const, d: 'M10 8 Q50 20 90 8', points: [{ x: 10, y: 8 }, { x: 90, y: 8 }] }, closed: false, bounds: rectangleFromEdges(8, 6, 92, 22), straight: false },
  ]
  for (const { geometry, closed, bounds, straight } of cases) {
    const edge = marks.connector({ id: 'conservative', role: 'relationship', lineStyle: 'dashed', geometry, route: { closed },
      paint: { stroke: '#111', strokeWidth: '1', strokeDasharray: '6 4' }, endpoints: { from: 'A', to: 'B' } })
    expect(nodePaintBounds(edge)).toEqual(bounds)
    expect(certifyScenePaint(scene([edge, card]))).toMatchObject(straight ? { status: 'passed', issues: [] } : { status: 'unverified', issues: [expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'conservative', by: 'C' })] })
  }
})

test.each(['butt', 'round', 'square'] as const)('%s dash caps remain inside the straight polyline envelope', strokeLinecap => {
  const fields = { id: 'capped', role: 'relationship' as const, lineStyle: 'dashed' as const,
    paint: { stroke: '#111', strokeWidth: '2', strokeLinecap, strokeDasharray: '6 4' }, endpoints: { from: 'A', to: 'B' } }
  const line = marks.connector({ ...fields, geometry: { kind: 'line', x1: 10, y1: 8, x2: 90, y2: 8 } })
  const polyline = marks.connector({ ...fields, geometry: { kind: 'polyline', points: [{ x: 10, y: 8 }, { x: 90, y: 8 }] } })
  expect(nodePaintBounds(polyline)).toEqual(nodePaintBounds(line))
})

// A width-6 arch whose dash (29.7121, the arc length to the apex) ends at
// the apex (50, 31.5), beside a 3px card 3.36px from the curve. A square
// cap there spans x 50..53, y 28.5..34.5 and paints into the card's corner
// (52.7..53, 28.5..29.1); a butt cap adds nothing and a round cap's disc
// stays within 3px of the curve, as does the undashed stroke.
test.each([
  ['square', '29.7121 200', 'unverified'],
  ['round', '29.7121 200', 'passed'],
  ['butt', '29.7121 200', 'passed'],
  ['square', undefined, 'passed'],
] as const)('a curved shaft with %s caps and dashes %s is proved apart from a card only past its dash caps', (strokeLinecap, strokeDasharray, status) => {
  const card = marks.shape({ id: 'C', role: 'node', geometry: { kind: 'rect', x: 52.7, y: 26.1, width: 3, height: 3 }, paint: { fill: '#0ff' } })
  const edge = marks.connector({ id: 'arch', role: 'edge', lineStyle: strokeDasharray ? 'dashed' : 'solid', geometry: { kind: 'path', d: 'M44 60 C47 22 53 22 56 60', points: [{ x: 44, y: 60 }, { x: 56, y: 60 }] },
    paint: { stroke: '#f0f', strokeWidth: '6', strokeLinecap, ...(strokeDasharray ? { strokeDasharray } : {}) }, endpoints: { from: 'A', to: 'B' } })
  expect(certifyScenePaint(scene([edge, card])).status).toBe(status)
})

test('a downscaled non-scaling two-point polyline still reports actual stroke/card overlap', () => {
  const edge = marks.connector({ id: 'scaled-polyline', role: 'edge', geometry: { kind: 'polyline', points: [{ x: 300, y: 100 }, { x: 700, y: 100 }] },
    lineStyle: 'dashed', paint: { stroke: '#f00', strokeWidth: '10', strokeDasharray: '6 4', vectorEffect: 'non-scaling-stroke' },
    transform: { kind: 'matrix', a: 0.1, b: 0, c: 0, d: 0.1, e: 0, f: 20 }, endpoints: { from: 'A', to: 'B' } })
  const card = marks.shape({ id: 'C', role: 'node', geometry: { kind: 'rect', x: 40, y: 32, width: 20, height: 18 }, paint: { fill: '#fff' } })
  expect(certifyScenePaint(scene([edge, card]))).toMatchObject({ status: 'unverified', issues: [expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'scaled-polyline', by: 'C' })] })
})

// Its emoji names are drawn without a fitted advance, so strict safety would
// refuse it: the proof holds every clearance check and names only that text.
test('the retained Class clearance witness certifies with the sole ELK backend', () => {
  const { source } = JSON.parse(readFileSync(new URL('./fixtures/class-clearance-witness.json', import.meta.url), 'utf8')) as { source: string }
  const rendered = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { class: { hierarchicalNamespaces: true }, graphLayout: {}, idPrefix: 'class-clearance-' }))
  const proof = rendered.receipt.layoutCertification!
  expect(proof).toMatchObject({ status: 'unverified', issues: [{ code: 'OUTPUT_SCOPE', message: expect.stringContaining("U+1F469 '👩'") }] })
  expect(proof.issues).toHaveLength(1)
  expect(Object.hasOwn(proof, 'geometry')).toBe(false)
  expect(rendered.receipt.layoutDecisions).toContainEqual(expect.objectContaining({ requested: 'elk', selected: 'elk' }))
})

const cylinderMarker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.5', strokeLinejoin: 'round' }, 'userSpaceOnUse')
function cylinderWitness(inset = 0, extra?: { geometry: Geometry; paint: MarkPaint }, scale = 1) {
  const local = (value: number) => value / scale
  const geometry: Geometry = { kind: 'compound', children: [
    { kind: 'rect', x: local(20), y: local(27), width: local(60), height: local(26) },
    { kind: 'line', x1: local(20), y1: local(27), x2: local(20), y2: local(53) },
    { kind: 'line', x1: local(80), y1: local(27), x2: local(80), y2: local(53) },
    { kind: 'ellipse', cx: local(50), cy: local(53), rx: local(30), ry: local(7) },
    { kind: 'ellipse', cx: local(50), cy: local(27), rx: local(30), ry: local(7) },
    ...(extra ? [extra.geometry] : []),
  ] }
  const stroke = { stroke: '#111', strokeWidth: String(1 / scale) }
  const childPaints: MarkPaint[] = [{ fill: '#fff', stroke: 'none' }, { ...stroke, fill: 'none' }, { ...stroke, fill: 'none' }, { ...stroke, fill: '#fff' }, { ...stroke, fill: '#fff' }, ...(extra ? [extra.paint] : [])]
  const card = marks.shape({ id: 'cylinder', role: 'node', geometry, paint: { ...stroke, fill: '#fff' }, childPaints, ...(scale !== 1 ? { transform: { kind: 'matrix' as const, a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 } } : {}) })
  const edge = marks.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 50, y1: 2, x2: 50, y2: 20 + inset }, paint: { stroke: '#111' }, endpoints: { from: 'outside', to: 'cylinder' }, markers: { end: cylinderMarker } })
  return { card, proof: certifyScenePaint(scene([edge, card])) }
}

test('a cap-attached cylinder marker clears both independently stroked side lines', () => {
  const { card, proof } = cylinderWitness()
  // Arrow points downward from (52.5,12),(50,20),(47.5,12). Cap upper
  // boundary is y=20; side strokes occupy x=19.5..20.5 and 79.5..80.5.
  expect(sceneNodeSerialization(card)).toContain('<line x1="20" y1="27" x2="20" y2="53" fill="none" stroke="#111" stroke-width="1"')
  expect(proof.status).toBe('passed')
})

test('a cap-entering marker stays unverified', () => {
  expect(cylinderWitness(2).proof.status).toBe('unverified')
})

test.each(['right-end', 'left-end', 'right-start', 'left-start', 'entering', 'tiny-entering', 'extra-line', 'translucent', 'dashed', 'dashed-entering', 'unknown-width', 'non-scaling', 'transformed', 'covered', 'borrowed-outline', 'borrowed-body-outline', 'reordered'] as const)('a side-attached cylinder marker requires its actual opaque boundary (%s)', mode => {
  const left = mode.startsWith('left'), start = mode.endsWith('start')
  const x = left ? 20 : 80 - (mode === 'entering' || mode === 'dashed-entering' ? 1 : mode === 'tiny-entering' ? 1e-9 : 0)
  const sidePaint: MarkPaint = { stroke: '#111', strokeWidth: mode === 'covered' ? '40' : mode === 'unknown-width' ? '1em' : '0.75',
    ...(mode === 'translucent' || mode === 'borrowed-outline' ? { strokeOpacity: '0.5' } : {}), ...(mode.startsWith('dashed') ? { strokeDasharray: '1 100' } : {}), ...(mode === 'non-scaling' ? { vectorEffect: 'non-scaling-stroke' } : {}) }
  const marker = tipAnchoredArrow('side-arrow', { width: 8, height: 5 }, start ? 'start' : 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' }, 'userSpaceOnUse')
  if (mode === 'borrowed-outline' || mode === 'borrowed-body-outline') marker.ref = { x: 7, y: 2.5 }
  const children: Geometry[] = [
    { kind: 'rect', x: 20, y: 27, width: 60, height: 26 },
    { kind: 'line', x1: 20, y1: 27, x2: 20, y2: 53 },
    { kind: 'line', x1: 80, y1: 27, x2: 80, y2: 53 },
    { kind: 'ellipse', cx: 50, cy: 53, rx: 30, ry: 7 },
    { kind: 'ellipse', cx: 50, cy: 27, rx: 30, ry: 7 },
    ...(mode === 'extra-line' ? [{ kind: 'line' as const, x1: 82, y1: 40, x2: 90, y2: 40 }] : []),
  ]
  const childPaints: MarkPaint[] = [
    { fill: '#fff', stroke: 'none' }, sidePaint, sidePaint,
    { fill: '#fff', stroke: '#111', strokeWidth: '0.75' }, { fill: '#fff', stroke: '#111', strokeWidth: '0.75' },
    ...(mode === 'extra-line' ? [{ stroke: '#111', strokeWidth: '4' }] : []),
  ]
  if (mode === 'reordered') {
    children.splice(0, 2, ...children.slice(0, 2).reverse())
    childPaints.splice(0, 2, ...childPaints.slice(0, 2).reverse())
  }
  const card = marks.shape({ id: 'cylinder', role: 'node', geometry: { kind: 'compound', children }, paint: { fill: '#fff', stroke: '#111', strokeWidth: '0.75' }, childPaints,
    ...(mode === 'transformed' ? { transform: { kind: 'matrix' as const, a: 1, b: 0, c: 0, d: 1, e: 0.25, f: 0 } } : {}) })
  const outside = left ? 2 : 98
  const edge = marks.connector({ id: 'side-edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: start ? x : outside, y1: 40, x2: start ? outside : x, y2: 40 }, paint: { stroke: '#111', strokeWidth: '1' },
    endpoints: start ? { from: 'cylinder', to: 'outside' } : { from: 'outside', to: 'cylinder' }, markers: start ? { start: marker } : { end: marker } })
  const oldOutline = marks.shape({ id: 'old-outline', role: 'node', owner: { id: 'cylinder', role: 'node' }, geometry: mode === 'borrowed-body-outline' ? { kind: 'rect', x: 20, y: 27, width: 60, height: 26 } : { kind: 'line', x1: 80, y1: 27, x2: 80, y2: 53 }, paint: { fill: 'none', stroke: '#111', strokeWidth: '40' } })
  const proof = certifyScenePaint(scene([...(mode === 'borrowed-outline' || mode === 'borrowed-body-outline' ? [oldOutline] : []), edge, card]))
  // A dashed side line is an outline to rest against from outside, not a band to enter.
  if (mode.endsWith('end') || mode.endsWith('start') || mode === 'dashed') expect(proof.status).toBe('passed')
  else expect(proof.status).not.toBe('passed')
})

test.each(['top-end', 'bottom-end', 'top-start', 'entering', 'covered', 'translucent'] as const)('a horizontal cylinder marker requires its actual top or bottom line (%s)', mode => {
  const bottom = mode.startsWith('bottom'), start = mode.endsWith('start')
  const y = bottom ? 50 : 20 + (mode === 'entering' ? 1 : 0)
  const linePaint: MarkPaint = { stroke: '#111', strokeWidth: mode === 'covered' ? '40' : '0.75', ...(mode === 'translucent' ? { strokeOpacity: '0.5' } : {}) }, capPaint: MarkPaint = { fill: '#fff', stroke: '#111', strokeWidth: '0.75' }
  const marker = tipAnchoredArrow('face-arrow', { width: 8, height: 5 }, start ? 'start' : 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' }, 'userSpaceOnUse')
  const children: Geometry[] = [
    { kind: 'ellipse', cx: 27, cy: 35, rx: 7, ry: 15 },
    { kind: 'rect', x: 27, y: 20, width: 46, height: 30 },
    { kind: 'line', x1: 27, y1: 20, x2: 73, y2: 20 },
    { kind: 'line', x1: 27, y1: 50, x2: 73, y2: 50 },
    { kind: 'ellipse', cx: 73, cy: 35, rx: 7, ry: 15 },
  ]
  const card = marks.shape({ id: 'cylinder', role: 'node', geometry: { kind: 'compound', children }, paint: capPaint,
    childPaints: [capPaint, { fill: '#fff', stroke: 'none' }, linePaint, linePaint, capPaint] })
  const outside = bottom ? 68 : 2
  const edge = marks.connector({ id: 'face-edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 50, y1: start ? y : outside, x2: 50, y2: start ? outside : y }, paint: { stroke: '#111', strokeWidth: '1' },
    endpoints: start ? { from: 'cylinder', to: 'outside' } : { from: 'outside', to: 'cylinder' }, markers: start ? { start: marker } : { end: marker } })
  const proof = certifyScenePaint(scene([edge, card]))
  if (mode.endsWith('end') || mode.endsWith('start')) expect(proof.status).toBe('passed')
  else expect(proof.status).not.toBe('passed')
})

// A concave card (an hourglass) painted over an arrowhead: one resting on a
// side from outside, the waist's slanted sides included, is proved visible;
// one entering the fill, or ending inside the waist, is not.
test.each([
  ['top side', { x: 50, y: 2 }, { x: 50, y: 20 }, true],
  ['slanted side', { x: 98, y: 30 }, { x: 68, y: 30 }, true],
  // Arriving aslant, its back corner reaches past the top side's end: the
  // whole head stays above the card (y <= 20), only its 0.375px stroke
  // within the 0.375px half border.
  ['top side by its corner', { x: 90.91, y: 13.84 }, { x: 74, y: 20 }, true],
  ['top side at its corner', { x: 91.57, y: 6.21 }, { x: 80, y: 20 }, true],
  ['into the fill', { x: 50, y: 2 }, { x: 50, y: 22 }, false],
  ['into the fill by its corner', { x: 90.91, y: 15.84 }, { x: 74, y: 22 }, false],
  ['past the slanted side', { x: 98, y: 30 }, { x: 66, y: 30 }, false],
  ['inside the waist', { x: 98, y: 40 }, { x: 50, y: 40 }, false],
] as const)('a concave card proves a marker resting on its %s', (_, from, tip, visible) => {
  const marker = tipAnchoredArrow('face-arrow', { width: 8, height: 5 }, 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' }, 'userSpaceOnUse')
  const card = marks.shape({ id: 'card', role: 'node', paint: { fill: '#fff', stroke: '#111', strokeWidth: '0.75' },
    geometry: { kind: 'polygon', points: [{ x: 20, y: 20 }, { x: 80, y: 20 }, { x: 56, y: 40 }, { x: 80, y: 60 }, { x: 20, y: 60 }, { x: 44, y: 40 }] } })
  const edge = marks.connector({ id: 'card-edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: from.x, y1: from.y, x2: tip.x, y2: tip.y }, paint: { stroke: '#111', strokeWidth: '1' },
    endpoints: { from: 'outside', to: 'card' }, markers: { end: marker } })
  const proof = certifyScenePaint(scene([edge, card]))
  if (visible) expect(proof.status).toBe('passed')
  else expect(proof.status).not.toBe('passed')
})

// An arrowhead entering an L-shaped card at its reflex corner, its tip 1.41px
// from the corner, past both sides' ends: a round join paints over it there;
// a bevel (or a miter past its limit) stops at its chord, 1.06px from the
// corner, and leaves the tip showing.
test.each([
  ['round', '4', true],
  ['miter', '1.2', false],
  // The browsers compute miter-clip to miter, which bevels past the limit;
  // arcs is drawn as a miter everywhere.
  ['miter-clip', '1.2', false],
  ['arcs', '1.2', false],
  ['bevel', '4', false],
] as const)('a reflex corner under a %s join (limit %s) proves an entering marker covered only by the join it draws', (join, limit, visible) => {
  const marker = tipAnchoredArrow('reflex-arrow', { width: 12, height: 8 }, 'end', { fill: '#111' }, 'userSpaceOnUse')
  const card = marks.shape({ id: 'card', role: 'node', paint: { fill: '#fff', stroke: '#111', strokeWidth: '3', strokeLinejoin: join, strokeMiterlimit: limit },
    geometry: { kind: 'polygon', points: [{ x: 20, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 75 }, { x: 60, y: 75 }, { x: 60, y: 40 }, { x: 20, y: 40 }] } })
  const edge = marks.connector({ id: 'card-edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 46, y1: 64.98, x2: 61, y2: 39 }, paint: { stroke: '#111', strokeWidth: '1' },
    endpoints: { from: 'outside', to: 'card' }, markers: { end: marker } })
  const proof = certifyScenePaint(scene([edge, card]))
  if (visible) expect(proof.status).toBe('passed')
  else expect(proof.status).not.toBe('passed')
})

// A card drawn as one path (a document's wavy foot, a delay's arc, a brace's
// open curve) painted over an arrowhead. The tip rests on a stroked straight
// side or on a brace's cusp (whose bevelled stroke stops there), or the whole
// marker stays clear of every curve and a butt end's own half width, and is
// proved visible; a tip in the fill or past a curve or cusp, an open subpath's stroke across
// the marker, or ink resting on a side the path never strokes (a subpath's
// implicit closing edge) is not. `enter` arrows poke 0.2px past their anchor,
// inside the 0.375px half border of a stroked side.
test.each([
  ['resting on the top side', 'M20 20H80V50Q65 60 50 50Q35 40 20 50Z', { x: 50, y: 2 }, { x: 50, y: 20 }, false, true],
  ['resting on the closing side', 'M20 20H80V50Q65 60 50 50Q35 40 20 50Z', { x: 2, y: 30 }, { x: 20, y: 30 }, false, true],
  ['into the fill', 'M20 20H80V50Q65 60 50 50Q35 40 20 50Z', { x: 50, y: 2 }, { x: 50, y: 22 }, false, false],
  ['clear of the wavy foot', 'M20 20H80V50Q65 60 50 50Q35 40 20 50Z', { x: 65, y: 78 }, { x: 65, y: 57 }, false, true],
  ['resting on the wavy foot', 'M20 20H80V50Q65 60 50 50Q35 40 20 50Z', { x: 65, y: 78 }, { x: 65, y: 55 }, false, true],
  ['past the wavy foot', 'M20 20H80V50Q65 60 50 50Q35 40 20 50Z', { x: 65, y: 78 }, { x: 65, y: 53 }, false, false],
  ['entering the wavy foot', 'M20 20H80V50Q65 60 50 50Q35 40 20 50Z', { x: 65, y: 78 }, { x: 65, y: 54.5 }, false, false],
  ['resting on the top side beside an arc', 'M20 20H60A20 20 0 0 1 60 60H20Z', { x: 58, y: 2 }, { x: 58, y: 20 }, false, true],
  ['clear of an arc', 'M20 20H60A20 20 0 0 1 60 60H20Z', { x: 98, y: 40 }, { x: 82, y: 40 }, false, true],
  ['past an arc', 'M20 20H60A20 20 0 0 1 60 60H20Z', { x: 98, y: 40 }, { x: 79, y: 40 }, false, false],
  ['crossed by an open subpath stroke', 'M20 20H80V60H20ZM40 15H60', { x: 50, y: 2 }, { x: 50, y: 20 }, false, false],
  ['entering a stroked side', 'M20 20H80V60H20Z', { x: 2, y: 40 }, { x: 20, y: 40 }, true, true],
  ['entering an unstroked closing edge', 'M20 20H80V60H20', { x: 2, y: 40 }, { x: 20, y: 40 }, true, false],
  ['between two open braces', 'M45 20C30 20 39 40 30 40C39 40 30 60 45 60M55 20C70 20 61 40 70 40C61 40 70 60 55 60', { x: 50, y: 2 }, { x: 50, y: 20 }, false, true],
  ['across an open brace', 'M45 20C30 20 39 40 30 40C39 40 30 60 45 60', { x: 2, y: 40 }, { x: 33, y: 40 }, false, false],
  ['resting on an open brace\'s cusp', 'M45 20C30 20 39 40 30 40C39 40 30 60 45 60', { x: 2, y: 40 }, { x: 30, y: 40 }, false, true],
  ['a hair past an open brace\'s cusp', 'M45 20C30 20 39 40 30 40C39 40 30 60 45 60', { x: 2, y: 40 }, { x: 30.05, y: 40 }, false, false],
  ['beside an open brace\'s butt end', 'M45 20C30 20 39 40 30 40C39 40 30 60 45 60', { x: 45, y: 2 }, { x: 45, y: 19 }, false, true],
  ['onto an open brace\'s butt end', 'M45 20C30 20 39 40 30 40C39 40 30 60 45 60', { x: 45, y: 2 }, { x: 45, y: 19.7 }, false, false],
] as const)('a path card proves a marker %s', (_, d, from, tip, enter, visible) => {
  const marker = tipAnchoredArrow('path-arrow', { width: 8, height: 5 }, 'end', enter ? { fill: '#111' } : { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' }, 'userSpaceOnUse')
  if (enter) marker.ref = { x: 7.8, y: 2.5 }
  const card = marks.shape({ id: 'card', role: 'node', paint: { fill: d.includes('C') ? 'none' : '#fff', stroke: '#111', strokeWidth: '0.75' }, geometry: { kind: 'path', d } })
  const edge = marks.connector({ id: 'card-edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: from.x, y1: from.y, x2: tip.x, y2: tip.y }, paint: { stroke: '#111', strokeWidth: '1' },
    endpoints: { from: 'outside', to: 'card' }, markers: { end: marker } })
  const proof = certifyScenePaint(scene([edge, card]))
  if (visible) expect(proof.status).toBe('passed')
  else expect(proof.status).not.toBe('passed')
})

// A display card: a bare filled pentagon, its two flat sides and pointed end
// drawn by later stroke-only lines and its right side by none. A marker
// resting on a drawn side or the pointed corner, or beside a slanted line
// it stays clear of, is proved visible; one past a drawn side, crossing a
// line, or 1px past the undrawn side (nothing strokes over the bare fill
// there) is not.
test.each([
  ['resting aslant on a drawn side', { x: 40, y: 2 }, { x: 58, y: 20 }, true],
  ['past a drawn side', { x: 40, y: 4 }, { x: 58, y: 22 }, false],
  ['at the pointed corner', { x: 2, y: 40 }, { x: 20, y: 40 }, true],
  ['beside a slanted line', { x: 2, y: 52 }, { x: 27, y: 52 }, true],
  ['resting square on a slanted line', { x: 2, y: 52 }, { x: 29.6, y: 52 }, true],
  ['a hair past a slanted line', { x: 2, y: 52 }, { x: 30, y: 52 }, false],
  ['across a slanted line', { x: 2, y: 52 }, { x: 30.5, y: 52 }, false],
  ['past the undrawn side', { x: 98, y: 40 }, { x: 79, y: 40 }, false],
] as const)('a card drawn as a bare fill and side lines proves a marker %s', (_, from, tip, visible) => {
  const marker = tipAnchoredArrow('side-arrow', { width: 8, height: 5 }, 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' }, 'userSpaceOnUse')
  const line = { stroke: '#111', strokeWidth: '0.75' }, bare = { fill: '#fff', stroke: 'none' }
  const card = marks.shape({ id: 'card', role: 'node', paint: { fill: '#fff', ...line }, childPaints: [bare, line, line, line, line], geometry: { kind: 'compound', children: [
    { kind: 'polygon', points: [{ x: 20, y: 40 }, { x: 36, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 60 }, { x: 36, y: 60 }] },
    { kind: 'line', x1: 36, y1: 20, x2: 80, y2: 20 }, { kind: 'line', x1: 36, y1: 60, x2: 80, y2: 60 },
    { kind: 'line', x1: 20, y1: 40, x2: 36, y2: 20 }, { kind: 'line', x1: 20, y1: 40, x2: 36, y2: 60 },
  ] } })
  const edge = marks.connector({ id: 'side-edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: from.x, y1: from.y, x2: tip.x, y2: tip.y }, paint: { stroke: '#111', strokeWidth: '1' },
    endpoints: { from: 'outside', to: 'card' }, markers: { end: marker } })
  const proof = certifyScenePaint(scene([edge, card]))
  if (visible) expect(proof.status).toBe('passed')
  else expect(proof.status).not.toBe('passed')
})

// A border band is credited to a filled piece only from an opaque outline of
// the same geometry painted at or after it. An outline painted first lies
// under the bare fill, which hides the 0.2px of arrowhead past the face.
test.each([
  ['its own stroke', 'own', true],
  ['a later sibling outline', 'later-child', true],
  ['an earlier sibling outline', 'earlier-child', false],
  ['an earlier stroked twin', 'earlier-twin', false],
  ['a later outline primitive', 'later-primitive', true],
  ['an earlier outline primitive', 'earlier-primitive', false],
] as const)('a bare body face is credited a border band from %s', (_, mode, visible) => {
  const marker = tipAnchoredArrow('face-arrow', { width: 8, height: 5 }, 'end', { fill: '#111' }, 'userSpaceOnUse')
  marker.ref = { x: 7.8, y: 2.5 }
  const body: Geometry = { kind: 'rect', x: 20, y: 20, width: 60, height: 40 }
  const outline: MarkPaint = { fill: 'none', stroke: '#111', strokeWidth: '0.75' }, bare: MarkPaint = { fill: '#fff', stroke: 'none' }
  const children: Geometry[] = mode === 'later-child' ? [body, { ...body }] : mode === 'earlier-child' || mode === 'earlier-twin' ? [{ ...body }, body] : [body, { kind: 'rect', x: 0, y: 0, width: 1, height: 1 }]
  const childPaints: MarkPaint[] = mode === 'own' ? [{ fill: '#fff', ...outline }, bare] : mode === 'later-child' ? [bare, outline]
    : mode === 'earlier-child' ? [outline, bare] : mode === 'earlier-twin' ? [{ ...outline, fill: '#fff' }, bare] : [bare, bare]
  const card = marks.shape({ id: 'card', role: 'node', geometry: { kind: 'compound', children }, paint: { fill: '#fff', ...outline }, childPaints })
  const separate = marks.shape({ id: 'card-outline', role: 'node', owner: { id: 'card', role: 'node' }, geometry: body, paint: outline })
  const edge = marks.connector({ id: 'face-edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 50, y1: 78, x2: 50, y2: 60 }, paint: { stroke: '#111', strokeWidth: '1' },
    endpoints: { from: 'outside', to: 'card' }, markers: { end: marker } })
  const parts = mode === 'later-primitive' ? [edge, card, separate] : mode === 'earlier-primitive' ? [separate, edge, card] : [edge, card]
  const proof = certifyScenePaint(scene(parts))
  if (visible) expect(proof.status).toBe('passed')
  else expect(proof.status).not.toBe('passed')
})

// A data store's rails are bare side lines: a marker resting on one from
// outside is proved visible; one crossing it is not.
test.each([
  ['resting on the top rail', { x: 50, y: 2 }, { x: 50, y: 20 }, true],
  ['resting on the bottom rail', { x: 50, y: 78 }, { x: 50, y: 60 }, true],
  ['crossing the top rail', { x: 50, y: 2 }, { x: 50, y: 24 }, false],
  ['crossing the bottom rail', { x: 50, y: 78 }, { x: 50, y: 57 }, false],
] as const)('a stroke-only rail proves a marker %s', (_, from, tip, visible) => {
  const marker = tipAnchoredArrow('rail-arrow', { width: 8, height: 5 }, 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' }, 'userSpaceOnUse')
  const rail = { stroke: '#111', strokeWidth: '0.75' }
  const card = marks.shape({ id: 'card', role: 'node', paint: { fill: 'none', ...rail },
    geometry: { kind: 'compound', children: [{ kind: 'line', x1: 20, y1: 20, x2: 80, y2: 20 }, { kind: 'line', x1: 20, y1: 60, x2: 80, y2: 60 }] }, childPaints: [rail, rail] })
  const edge = marks.connector({ id: 'rail-edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: from.x, y1: from.y, x2: tip.x, y2: tip.y }, paint: { stroke: '#111', strokeWidth: '1' },
    endpoints: { from: 'outside', to: 'card' }, markers: { end: marker } })
  const proof = certifyScenePaint(scene([edge, card]))
  if (visible) expect(proof.status).toBe('passed')
  else expect(proof.status).not.toBe('passed')
})

test.each(['butt', 'round', 'square'] as const)('%s line-child stroke through marker cannot be excluded with its zero-area fill', strokeLinecap => {
  const { proof } = cylinderWitness(0, { geometry: { kind: 'line', x1: 40, y1: 15, x2: 60, y2: 15 }, paint: { fill: 'none', stroke: '#111', strokeWidth: '4', strokeLinecap } })
  expect(proof.status).toBe('unverified')
})

test.each((['top', 'bottom', 'left', 'right'] as const).flatMap(side =>
  (['clear', 'crossing', 'thick', 'unknown-width'] as const).map(mode => ({ side, mode }))))('marker beside a compound divider retains its actual ink separation ($side, $mode)', ({ side, mode }) => {
  const point = (x: number, y: number) => side === 'top' ? { x, y } : side === 'bottom' ? { x, y: 100 - y }
    : side === 'left' ? { x: y, y: x } : { x: 100 - y, y: x }
  const first = point(20, 30), last = point(80, 70)
  const a = point(mode === 'crossing' ? 73 : 70.3, mode === 'crossing' ? 22 : 30)
  const b = point(mode === 'crossing' ? 73 : 70.3, 70)
  const marker = tipAnchoredArrow('divider-arrow', { width: 8, height: 5 }, 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' }, 'userSpaceOnUse')
  const from = point(73, 10), to = point(73, 30)
  const edge = marks.connector({ id: 'divider-edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: from.x, y1: from.y, x2: to.x, y2: to.y },
    paint: { stroke: '#111', strokeWidth: '1' }, endpoints: { from: 'outside', to: 'card' }, markers: { end: marker } })
  const card = marks.shape({ id: 'card', role: 'node', geometry: { kind: 'compound', children: [
    { kind: 'rect', x: Math.min(first.x, last.x), y: Math.min(first.y, last.y), width: Math.abs(last.x - first.x), height: Math.abs(last.y - first.y) },
    { kind: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y },
  ] }, paint: { fill: '#fff', stroke: '#111', strokeWidth: '0.75' }, childPaints: [
    { fill: '#fff', stroke: '#111', strokeWidth: '0.75' },
    { stroke: '#111', strokeWidth: mode === 'thick' ? '8' : mode === 'unknown-width' ? '1em' : '0.75', strokeLinecap: 'square' },
  ] })
  const proof = certifyScenePaint(scene([edge, card]))
  if (mode === 'clear') expect(proof.status).toBe('passed')
  else expect(proof.status).not.toBe('passed')
})

test('a downscaled non-scaling square-capped line retains its world-space stroke', () => {
  const { proof } = cylinderWitness(0, { geometry: { kind: 'line', x1: 350, y1: 150, x2: 430, y2: 150 }, paint: { fill: 'none', stroke: '#111', strokeWidth: '10', strokeLinecap: 'square', vectorEffect: 'non-scaling-stroke' } }, 0.1)
  expect(proof.status).toBe('unverified')
})

test('unknown line-child stroke units preserve uncertainty', () => {
  const { proof } = cylinderWitness(0, { geometry: { kind: 'line', x1: 40, y1: 15, x2: 60, y2: 15 }, paint: { fill: 'none', stroke: '#111', strokeWidth: '1em' } })
  expect(proof.status).toBe('unverified')
})

test('nested compound paint indices cannot provide an emitted border-band proof', () => {
  const marker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111' }, 'userSpaceOnUse')
  const edge = marks.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 10, y1: 40, x2: 40.4, y2: 40 }, paint: { stroke: '#111' }, endpoints: { from: 'outside', to: 'node' }, markers: { end: marker } })
  const card = marks.shape({ id: 'node', role: 'node', geometry: { kind: 'compound', children: [
    { kind: 'rect', x: 70, y: 70, width: 5, height: 5 },
    { kind: 'compound', children: [{ kind: 'rect', x: 40, y: 10, width: 50, height: 60 }] },
  ] }, paint: { fill: '#fff' }, childPaints: [{ fill: '#fff', stroke: '#111', strokeWidth: '10' }, { fill: '#fff', stroke: 'none' }] })
  expect(() => sceneNodeSerialization(card)).toThrow('nests compound geometry')
  // The nested first piece must not borrow the root sibling's 10px band.
  expect(certifyScenePaint(scene([edge, card])).status).toBe('unverified')
})

// A slanted shaft's box covers the card's painted box; the shaft itself
// passes the box's corner 2.3px (slanted-clear) or 0.18px (slanted-reach) away,
// against a 0.5px half width. Wardley dependencies are slanted and its
// evolution arrows dashed (docs/diagram-families.md's Wardley example).
test.each(['clear-body', 'slanted-clear', 'dashed-clear', 'body-crossing', 'join-reach', 'slanted-reach', 'square-cap', 'affine', 'non-scaling', 'unsupported-join', 'unknown-color'] as const)('straight stroke union retains exact body/cap/join authority for %s', mode => {
  const context = { positioned: { width: 200, height: 160 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => {
    const points = mode === 'square-cap' ? [{ x: 10, y: 40 }, { x: 40, y: 40 }]
      : mode === 'slanted-clear' ? [{ x: 34, y: 70 }, { x: 94, y: 10 }]
        : mode === 'slanted-reach' ? [{ x: 31, y: 70 }, { x: 91, y: 10 }]
          : [{ x: 52, y: 70 }, { x: 52, y: 10 }, { x: 80, y: 10 }]
    const edge = factory.connector({ id: 'route', role: 'edge', lineStyle: mode === 'dashed-clear' ? 'dashed' : 'solid', endpoints: { from: 'A', to: 'B' }, geometry: { kind: 'polyline', points },
      ...(mode === 'affine' ? { transform: { kind: 'matrix' as const, a: 0.99, b: 0, c: 0, d: 0.99, e: 0, f: 0 } } : {}),
      paint: { stroke: mode === 'unknown-color' ? 'var(--host)' : '#111', strokeWidth: mode === 'square-cap' ? '8' : '1', strokeLinecap: mode === 'square-cap' ? 'square' : 'butt',
        strokeLinejoin: mode === 'unsupported-join' ? 'miter-clip' : 'miter', strokeMiterlimit: '4', ...(mode === 'non-scaling' ? { vectorEffect: 'non-scaling-stroke' } : {}) } })
    const geometry: Geometry = mode === 'body-crossing' ? { kind: 'rect', x: 50, y: 30, width: 4, height: 20 }
      : mode === 'join-reach' ? { kind: 'circle', cx: 51.65, cy: 9.65, r: 0.1 }
        : mode === 'square-cap' ? { kind: 'circle', cx: 43, cy: 40, r: 0.5 }
          : { kind: 'circle', cx: 40, cy: 40, r: 10 }
    const card = factory.shape({ id: 'foreign', role: 'node', geometry, paint: { fill: '#fff', stroke: '#111', strokeWidth: '0.75' } })
    const parts = [edge, card]
    return { ...scene([]), width: 200, height: 160, parts }
  }
  const doc = producer(marks, context), drawing = drawDirect(producer, context, 'flowchart')
  for (const proof of [certifyScenePaint(doc), certifyDirectPaint(drawing.header, drawing.paint)]) {
    const clear = mode === 'clear-body' || mode === 'slanted-clear' || mode === 'dashed-clear'
    expect(proof.status).toBe(clear ? 'passed' : mode === 'body-crossing' ? 'failed' : 'unverified')
    if (clear) expect(proof.issues).toEqual([])
    else expect(proof.issues).toContainEqual(expect.objectContaining({ code: mode === 'body-crossing' ? 'CONNECTOR_CARD_CROSSING' : 'POTENTIAL_OCCLUSION', id: 'route', by: 'foreign' }))
  }
})

test('straight stroke union leaves nonfinite geometry unmeasured', () => {
  const edge = marks.connector({ id: 'nonfinite-route', role: 'edge', lineStyle: 'solid', endpoints: { from: 'A', to: 'B' }, geometry: { kind: 'polyline', points: [{ x: 52, y: 70 }, { x: 52, y: 10 }, { x: 80, y: 10 }] }, paint: { stroke: '#111', strokeWidth: '1' } })
  const raw: SceneNode = { ...edge, route: { ...edge.route, geometry: { kind: 'polyline', points: [{ x: 52, y: Number.POSITIVE_INFINITY }, { x: 52, y: 10 }] } } }
  const proof = certifyScenePaint(scene([raw, surface()]))
  expect(proof.status).toBe('unverified')
  expect(proof.coverage.unmeasured).toBeGreaterThan(0)
})

test.each(['clear-contact', 'centroid-on-line-body', 'all-witnesses-on-stroke', 'opaque-child', 'split-cover'] as const)('an attached line piece retains the same strict marker witness for %s', mode => {
  const marker = tipAnchoredArrow('arrow', { width: 8, height: 5 }, 'end', { fill: '#111', stroke: '#111', strokeWidth: '0.75', strokeLinejoin: 'round' }, 'userSpaceOnUse')
  const context = { positioned: { width: 100, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => {
    const body: Geometry = { kind: 'rect', x: 30, y: 30, width: 40, height: 30 }
    const internal: Geometry = mode === 'centroid-on-line-body' ? { kind: 'line', x1: 50, y1: 20, x2: 50, y2: 60 }
      : mode === 'all-witnesses-on-stroke' ? { kind: 'line', x1: 45, y1: 25, x2: 55, y2: 25 }
      : mode === 'split-cover' ? { kind: 'line', x1: 51.25, y1: 20, x2: 51.25, y2: 32 }
        : { kind: 'line', x1: 50, y1: 30, x2: 50, y2: 60 }
    const extra: Geometry[] = mode === 'opaque-child' ? [{ kind: 'rect', x: 45, y: 20, width: 10, height: 12 }]
      : mode === 'split-cover' ? [{ kind: 'rect', x: 45, y: 20, width: 5, height: 12 }] : []
    const bodyPaint = { fill: '#fff', stroke: '#111', strokeWidth: '0.75' }
    const linePaint = { fill: 'none', stroke: '#111', strokeWidth: mode === 'all-witnesses-on-stroke' ? '8' : mode === 'split-cover' ? '2' : '0.75' }
    return { ...scene([]), parts: [
      factory.documentOpen({ id: 'root', width: 100, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">'),
      factory.definitions({ id: 'markers' }, `<defs>${serializeMarkerResource(marker)}</defs>`),
      factory.connector({ id: 'edge', role: 'edge', lineStyle: 'solid', endpoints: { from: 'outside', to: 'target' }, geometry: { kind: 'line', x1: 50, y1: 10, x2: 50, y2: 30 }, paint: { stroke: '#111', strokeWidth: '1' }, markers: { end: marker } }),
      factory.shape({ id: 'target', role: 'node', geometry: { kind: 'compound', children: [body, internal, ...extra] }, paint: bodyPaint, childPaints: [bodyPaint, linePaint, ...extra.map(() => bodyPaint)] }),
      factory.documentClose(),
    ] }
  }
  const doc = producer(marks, context), drawing = drawDirect(producer, context, 'flowchart')
  expect(drawing.svg).toContain('<line')
  for (const proof of [certifyScenePaint(doc), certifyDirectPaint(drawing.header, drawing.paint)]) {
    expect(proof.status).toBe(mode === 'clear-contact' ? 'passed' : mode === 'opaque-child' ? 'failed' : 'unverified')
    if (mode === 'clear-contact') expect(proof.issues).toEqual([])
    else expect(proof.issues).toContainEqual(expect.objectContaining({ code: mode === 'opaque-child' ? 'MARKER_OCCLUDED' : 'POTENTIAL_OCCLUSION', id: 'edge', by: 'target' }))
  }
})

const opaqueNoteCore = (fill = '#fff') => marks.shape({
  id: 'note:N:body', role: 'note', owner: { id: 'N', role: 'note' },
  geometry: { kind: 'rect', x: 30, y: 20, width: 40, height: 40, rx: 2, ry: 2 }, paint: { fill },
})
const noteSubject = (id: string, x: number) => marks.shape({
  id: `subject:${id}`, role: 'node', owner: { id, role: 'node' },
  geometry: { kind: 'rect', x, y: 30, width: 10, height: 20 }, paint: { fill: '#fff' },
})
const noteCrossing = (dashed = false) => marks.connector({
  id: 'S-to-T', role: 'edge', lineStyle: dashed ? 'dashed' : 'solid', geometry: { kind: 'line', x1: 15, y1: 40, x2: 85, y2: 40 },
  paint: { stroke: '#111', strokeWidth: '1', ...(dashed ? { strokeDasharray: '6 4' } : {}) },
  endpoints: { from: 'S', to: 'T', start: { owner: { id: 'S', role: 'node' } }, end: { owner: { id: 'T', role: 'node' } } },
})

test.each([false, true])('known semantic shafts cannot cross an unrelated opaque note (note paints later: %s)', later => {
  const note = opaqueNoteCore(), edge = noteCrossing()
  const proof = certifyScenePaint(scene([noteSubject('S', 5), noteSubject('T', 85), ...(later ? [edge, note] : [note, edge])]))
  expect(proof.status).toBe('failed')
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'CONNECTOR_CARD_CROSSING', id: 'S-to-T', by: 'note:N:body' }))
})

// A dashed shaft (a sequence reply, a class note's leader) has no exact ink
// to prove a crossing, but its dashes still pass under or over the note's
// opaque core: never proved clear.
test.each([false, true])('a dashed semantic shaft across an unrelated opaque note stays unverified (note paints later: %s)', later => {
  const note = opaqueNoteCore(), edge = noteCrossing(true)
  const proof = certifyScenePaint(scene([noteSubject('S', 5), noteSubject('T', 85), ...(later ? [edge, note] : [note, edge])]))
  expect(proof.status).toBe('unverified')
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'S-to-T', by: 'note:N:body' }))
})

test.each([false, true])('a typed annotation connector may touch its own opaque note (dashed: %s)', dashed => {
  const attachment = marks.connector({
    id: 'S-to-note', role: 'edge', lineStyle: dashed ? 'dashed' : 'solid', geometry: { kind: 'line', x1: 15, y1: 40, x2: 30, y2: 40 },
    paint: { stroke: '#111', strokeWidth: '1', ...(dashed ? { strokeDasharray: '6 4' } : {}) },
    endpoints: { from: 'S', to: 'N', start: { owner: { id: 'S', role: 'node' } }, end: { owner: { id: 'N', role: 'note' } } },
  })
  expect(certifyScenePaint(scene([noteSubject('S', 5), opaqueNoteCore(), attachment])).status).toBe('passed')
})

test.each(['lifeline', 'edge'])('nonsemantic %s artwork retains an intentional note overlay', role => {
  const lifeline = marks.connector({ id: 'lifeline', role, lineStyle: 'solid', geometry: { kind: 'line', x1: 50, y1: 5, x2: 50, y2: 75 }, paint: { stroke: '#111', strokeWidth: '1' } })
  expect(certifyScenePaint(scene([lifeline, opaqueNoteCore()])).status).toBe('passed')
})

test('an ambiguous legacy note endpoint remains unverified rather than gaining an ownership exemption', () => {
  const legacy = marks.connector({
    id: 'ambiguous-note', role: 'edge', lineStyle: 'solid', geometry: { kind: 'line', x1: 15, y1: 40, x2: 85, y2: 40 },
    paint: { stroke: '#111', strokeWidth: '1' }, endpoints: { from: 'S', to: 'N' },
  })
  const proof = certifyScenePaint(scene([noteSubject('S', 5), noteSubject('N', 85), opaqueNoteCore(), legacy]))
  expect(proof.status).toBe('unverified')
  expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'ambiguous-note', by: 'note:N:body' }))
  expect(proof.issues.some(issue => issue.code === 'CONNECTOR_CARD_CROSSING')).toBe(false)
})

test('a translucent note has no proved opaque core to reject a semantic shaft', () => {
  expect(certifyScenePaint(scene([noteSubject('S', 5), noteSubject('T', 85), opaqueNoteCore('rgba(255,255,255,0.4)'), noteCrossing()])).status).toBe('passed')
})

// These are ordinary polygon resources: the proof must not depend on a family
// name or marker id. The first midpoint (61,32.5) lies strictly inside the
// second fill, away from its 0.75px outline, at the covered offset.
test.each((['covered', 'separate', 'aabb-corner', 'coincident', 'rounded-tangent', 'rounded-anchor', 'rounded-end', 'rounded-vertical', 'rounded-auto-start', 'written-tangent', 'written-anchor', 'rounded-transform', 'rounded-opacity', 'rounded-dash', 'rounded-width', 'rounded-fill', 'rounded-stroke', 'collapsed-terminal', 'rounded-mid', 'different-coincident', 'owned-repaint', 'same-owner-cover', 'unknown-fill', 'transparent-fill', 'affine', 'clipped', 'nonsemantic', 'no-earlier-stroke', 'unemitted-opacity', 'later-restoration', 'overlay-repaint', 'same-color', 'thick-outline', 'unmeasured-restoration', 'late-open', 'early-open-covered', 'early-open-clear', 'no-closing-stroke', 'string-marker-units', 'vertex-only-cover', 'partial-restoration', 'no-earlier-ink'] as const).flatMap(mode => [0, ...(['covered', 'separate', 'later-restoration', 'overlay-repaint'].includes(mode) ? [64] : [])].map(distant => ({ mode, distant }))))('distinct marker stroke/fill proof preserves $mode among $distant distant pairs', ({ mode, distant }) => {
  const first: MarkerDescriptor = { id: 'diamond-resource', shape: 'diamond', units: 'userSpaceOnUse', orient: 'auto-start-reverse',
    size: { width: 14, height: 12 }, viewBox: { x: 0, y: 0, width: 14, height: 12 }, ref: { x: 13, y: 6 },
    geometry: mode === 'no-closing-stroke' ? { kind: 'polyline', points: [{ x: 7, y: 1 }, { x: 13, y: 6 }, { x: 7, y: 11 }] } : ['early-open-covered', 'early-open-clear'].includes(mode) ? { kind: 'polyline', points: [{ x: 7, y: 11 }, { x: 1, y: 6 }, { x: 7, y: 1 }] } : { kind: 'polygon', points: [{ x: 7, y: 1 }, { x: 13, y: 6 }, { x: 7, y: 11 }, { x: 1, y: 6 }] },
    paint: { fill: mode === 'no-earlier-ink' ? 'none' : mode === 'vertex-only-cover' ? '#111' : mode.startsWith('early-open') || mode === 'no-closing-stroke' ? 'none' : '#fff', stroke: ['no-earlier-stroke', 'no-earlier-ink'].includes(mode) ? 'none' : '#111', strokeWidth: mode === 'aabb-corner' ? '0.25' : '1.5' } }
  if (mode === 'rounded-auto-start') first.orient = 'auto'
  const duplicate = mode.startsWith('rounded-') || ['written-tangent', 'written-anchor', 'collapsed-terminal'].includes(mode)
  let later: MarkerDescriptor = duplicate || ['coincident', 'owned-repaint'].includes(mode) ? first : { id: 'triangle-resource', shape: 'arrow', units: 'userSpaceOnUse', orient: 'auto-start-reverse', overflow: mode === 'clipped' ? 'hidden' : 'visible',
    size: { width: mode === 'clipped' ? 6 : 12, height: mode === 'clipped' ? 5 : 10 }, ref: { x: 12, y: 5 },
    geometry: { kind: mode === 'late-open' ? 'polyline' : 'polygon', points: [{ x: 0, y: 0 }, { x: 12, y: 5 }, { x: 0, y: 10 }] },
    paint: { fill: mode === 'late-open' ? 'none' : mode === 'unknown-fill' ? 'var(--host)' : mode === 'transparent-fill' ? 'rgba(255,255,255,0.5)' : mode === 'same-color' ? '#111' : '#fff', stroke: '#111', strokeWidth: mode === 'thick-outline' ? '20' : '1.5', ...(mode === 'unemitted-opacity' ? { fillOpacity: '0', strokeOpacity: '0' } : {}) } }
  if (['rounded-opacity', 'rounded-dash', 'rounded-width', 'rounded-fill', 'rounded-stroke'].includes(mode)) {
    later = { ...later, id: 'changed-resource', paint: { ...later.paint, ...(mode === 'rounded-opacity' ? { opacity: '0.5' } : mode === 'rounded-dash' ? { strokeDasharray: '1 1' } : mode === 'rounded-width' ? { strokeWidth: '4' } : mode === 'rounded-fill' ? { fill: '#f00' } : { stroke: '#fff' }) } }
  }
  if (mode === 'vertex-only-cover') { later.size = { width: 14, height: 12 }; later.ref = { x: 13, y: 6 }; later.viewBox = { x: 0, y: 0, width: 14, height: 12 }; later.geometry = first.geometry }
  if (mode === 'no-closing-stroke') { later.size = { width: 1, height: 1 }; later.ref = { x: 0.5, y: 0.5 }; later.geometry = { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }] }; later.paint!.strokeWidth = '0.1' }
  if (mode === 'string-marker-units') { first.units = 'strokeWidth'; later.units = 'strokeWidth' }
  const y = mode === 'vertex-only-cover' ? 38 : ['separate', 'early-open-clear'].includes(mode) ? 55 : mode === 'aabb-corner' ? 39.5 : duplicate || ['coincident', 'different-coincident', 'owned-repaint', 'no-closing-stroke'].includes(mode) ? 30 : 33.865217391
  const width = distant ? 6000 : 100
  const context = { positioned: { width, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => {
    const connector = (id: string, marker: MarkerDescriptor, cy: number, overlay = false) => {
      const changed = id === 'later' && duplicate
      const noise = mode.startsWith('written-') ? 1e-8 : 1e-13
      const anchorNoise = changed && ['rounded-anchor', 'written-anchor', 'rounded-end'].includes(mode) ? noise : 0
      const tangentNoise = changed ? noise : 0
      const a = { x: mode === 'no-closing-stroke' && id === 'later' ? 64 : 70, y: cy + (mode === 'rounded-end' ? tangentNoise : anchorNoise) }
      const b = { x: mode === 'collapsed-terminal' && changed ? 70 + noise : 20, y: cy + (mode === 'rounded-end' ? anchorNoise : tangentNoise) }
      if (mode === 'rounded-vertical') for (const point of [a, b]) [point.x, point.y] = [point.y, point.x]
      const geometry = mode === 'rounded-mid' ? { kind: 'polyline' as const, points: [a, { x: 45, y: cy }, b] } : { kind: 'line' as const, x1: a.x, y1: a.y, x2: b.x, y2: b.y }
      return factory.connector({ id, role: mode === 'nonsemantic' || overlay ? 'chrome' : 'edge', owner: { id: ['owned-repaint', 'same-owner-cover'].includes(mode) ? 'earlier' : overlay ? id.replace('overlay:', '') : id, role: mode === 'nonsemantic' ? 'chrome' : 'edge' },
        lineStyle: 'solid', endpoints: { from: 'shared-source', to: id }, geometry,
        ...(['affine', 'rounded-transform'].includes(mode) ? { transform: { kind: 'matrix' as const, a: 1, b: 0, c: 0, d: 1, e: 1, f: 0 } } : {}),
        paint: { stroke: '#111', strokeWidth: mode === 'string-marker-units' ? ' 1.004000000000001px ' : '1' }, ...(overlay ? { stroke: { opacity: 0 } } : {}), markers: mode === 'rounded-mid' ? { mid: [marker] } : mode === 'rounded-end' ? { end: marker } : { start: marker } })
    }
    return { ...scene([]), width, parts: [
      factory.documentOpen({ id: 'root', width, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="80">`),
      factory.definitions({ id: 'resources' }, `<defs>${serializeMarkerResource(first)}${later === first ? '' : serializeMarkerResource(later)}</defs>`),
      connector('earlier', first, 30), connector('later', later, y),
      ...distantMarkerTextPairs(factory, distant, first),
      ...(mode === 'overlay-repaint' ? [connector('overlay:earlier', first, 30, true), connector('overlay:later', later, y, true)] : []),
      ...(mode === 'later-restoration' ? [factory.connector({ id: 'restorer', role: 'chrome', lineStyle: 'solid', geometry: { kind: 'polyline', points: [{ x: 64, y: 25 }, { x: 70, y: 30 }, { x: 64, y: 35 }, { x: 58, y: 30 }, { x: 64, y: 25 }] }, paint: { stroke: '#111', strokeWidth: '1' } })] : []), ...(mode === 'partial-restoration' ? [factory.connector({ id: 'partial-restorer', role: 'chrome', lineStyle: 'solid', geometry: { kind: 'polyline', points: [{ x: 60, y: 31.35 }, { x: 65.5, y: 31.35 }, { x: 65.5, y: 38.5 }, { x: 60, y: 38.5 }] }, paint: { stroke: '#111', strokeWidth: '0.1' } })] : []), ...(mode === 'unmeasured-restoration' ? [factory.shape({ id: 'unmeasured-restorer', role: 'chrome', geometry: { kind: 'rect', x: 58, y: 30, width: 10, height: 6 }, paint: { fill: 'none', stroke: '#111', strokeWidth: 'var(--host)' } })] : []), factory.documentClose(),
    ] }
  }
  const drawing = drawDirect(producer, context, 'flowchart')
  expect(drawing.svg).toContain(mode === 'rounded-end' ? 'marker-end' : mode === 'rounded-mid' ? 'marker-mid' : 'marker-start')
  if (mode === 'string-marker-units') expect(drawing.svg).toContain('stroke-width=" 1.004000000000001px "')
  if (mode === 'transparent-fill' || mode === 'late-open') {
    // The narrower opaque-fill loss API still proves no opaque fill loss.
    // The complete semantic pair has overlapping visible strokes, so the
    // scene's stronger all-paint separation contract must retain uncertainty.
    const connectors = producer(marks, context).parts.filter((node): node is Extract<SceneNode, { kind: 'connector' }> => node.kind === 'connector')
    expect(compareMarkerStrokeInk(prepareMarkerPolygonInk({ colors: context.colors }, connectors[0]!, first, 'start', () => true), prepareMarkerPolygonInk({ colors: context.colors }, connectors[1]!, later, 'start', () => true), () => true)).toBe('clear')
  }
  const expected = ['covered', 'different-coincident', 'same-owner-cover', 'unemitted-opacity', 'overlay-repaint', 'early-open-covered', 'string-marker-units', 'vertex-only-cover', 'partial-restoration'].includes(mode) ? 'failed' : ['unknown-fill', 'affine', 'clipped', 'later-restoration', 'same-color', 'thick-outline', 'unmeasured-restoration', 'no-closing-stroke', 'no-earlier-stroke', 'transparent-fill', 'late-open', 'written-tangent', 'written-anchor', 'rounded-transform', 'rounded-opacity', 'rounded-dash', 'rounded-width', 'rounded-fill', 'rounded-stroke', 'collapsed-terminal', 'rounded-mid'].includes(mode) ? 'unverified' : 'passed'
  // The raw Scene keeps a 1e-13 pose the SVG cannot write; the direct writer
  // draws its marks as written, where a rounded transform or mid vertex
  // repeats the earlier marker exactly.
  const writtenSame = ['rounded-transform', 'rounded-mid'].includes(mode)
  for (const [proof, status] of [[certifyScenePaint(producer(marks, context)), expected], [certifyDirectPaint(drawing.header, drawing.paint), writtenSame ? 'passed' : expected]] as const) {
    expect(proof.status).toBe(status)
    if (status === 'failed') expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'MARKER_OCCLUDED', id: mode === 'overlay-repaint' ? 'overlay:earlier' : 'earlier', by: mode === 'overlay-repaint' ? 'overlay:later' : 'later' }))
    else if (status === 'unverified') expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'earlier', by: 'later' }))
    else expect(proof.issues).toEqual([])
  }
})

// One connector paints its start marker, then its end marker: on a short
// connector the end marker's fill can cover the start marker's stroke
// (official/class:classDiagram.md#14 at line width 2.6).
test.each([
  ['covers the start marker', 21, '#fff', 'failed', 'MARKER_OCCLUDED'],
  ['stands apart', 40, '#fff', 'passed', undefined],
  ['merges in one colour', 21, '#111', 'unverified', 'POTENTIAL_OCCLUSION'],
] as const)('an end marker over its own connector\'s start marker: %s', (_, length, fill, status, code) => {
  const marker: MarkerDescriptor = { id: 'arrow-resource', shape: 'arrow', units: 'userSpaceOnUse', orient: 'auto-start-reverse', overflow: 'visible',
    size: { width: 12, height: 10 }, ref: { x: 12, y: 5 }, geometry: { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 12, y: 5 }, { x: 0, y: 10 }] },
    paint: { fill, stroke: '#111', strokeWidth: '1.5' } }
  const context = { positioned: { width: 100, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({ ...scene([]), parts: [
    factory.documentOpen({ id: 'root', width: 100, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">'),
    factory.definitions({ id: 'resources' }, `<defs>${serializeMarkerResource(marker)}</defs>`),
    factory.connector({ id: 'relation', role: 'edge', lineStyle: 'solid', endpoints: { from: 'A', to: 'B' }, geometry: { kind: 'line', x1: 20, y1: 40, x2: 20 + length, y2: 40 }, paint: { stroke: '#111', strokeWidth: '1' }, markers: { start: marker, end: marker } }),
    factory.documentClose(),
  ] })
  const drawing = drawDirect(producer, context, 'flowchart')
  for (const proof of [certifyScenePaint(producer(marks, context)), certifyDirectPaint(drawing.header, drawing.paint)]) {
    expect({ status: proof.status, issues: proof.issues.map(issue => [issue.code, issue.id, issue.by]) }).toEqual({ status, issues: code ? [[code, 'relation', 'relation']] : [] })
  }
})

test.each(['covered-white', 'covered-same-black', 'separate', 'unknown-fill'] as const)('filled-only marker visibility retains uncertainty for %s', mode => {
  const black: MarkerDescriptor = { id: 'small-filled-marker', shape: 'diamond', units: 'userSpaceOnUse', orient: 'auto-start-reverse',
    size: { width: 14, height: 12 }, viewBox: { x: 0, y: 0, width: 14, height: 12 }, ref: { x: 13, y: 6 },
    geometry: { kind: 'polygon', points: [{ x: 4, y: 8 }, { x: 5, y: 9 }, { x: 4, y: 10 }, { x: 3, y: 9 }] }, paint: { fill: mode === 'unknown-fill' ? 'var(--host)' : '#000', stroke: 'none' } }
  const white: MarkerDescriptor = { id: 'large-white-marker', shape: 'arrow', units: 'userSpaceOnUse', orient: 'auto-start-reverse', overflow: 'visible',
    size: { width: 12, height: 10 }, ref: { x: 12, y: 5 }, geometry: { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 12, y: 5 }, { x: 0, y: 10 }] },
    paint: { fill: mode === 'covered-same-black' ? '#000' : '#fff', stroke: '#111', strokeWidth: '1.5' } }
  const context = { positioned: { width: 100, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({ ...scene([]), parts: [
    factory.documentOpen({ id: 'root', width: 100, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">'),
    factory.definitions({ id: 'resources' }, `<defs>${serializeMarkerResource(black)}${serializeMarkerResource(white)}</defs>`),
    factory.connector({ id: 'black-relation', role: 'edge', lineStyle: 'solid', endpoints: { from: 'A', to: 'B' }, geometry: { kind: 'line', x1: 70, y1: 30, x2: 20, y2: 30 }, paint: { stroke: '#111', strokeWidth: '1' }, markers: { start: black } }),
    factory.connector({ id: 'white-relation', role: 'edge', lineStyle: 'solid', endpoints: { from: 'C', to: 'D' }, geometry: { kind: 'line', x1: 70, y1: mode === 'separate' ? 55 : 33.865217391, x2: 20, y2: mode === 'separate' ? 55 : 33.865217391 }, paint: { stroke: '#111', strokeWidth: '1' }, markers: { start: white } }),
    factory.documentClose(),
  ] })
  const doc = producer(marks, context), drawing = drawDirect(producer, context, 'flowchart')
  const proofs = [certifyScenePaint(doc), certifyDirectPaint(drawing.header, drawing.paint)]
  for (const proof of proofs) {
    expect(proof.status).toBe(mode === 'separate' ? 'passed' : 'unverified')
    if (mode !== 'separate') expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'black-relation', by: 'white-relation' }))
  }
})


test.each((['foreign', 'owned', 'separated', 'nonpainting', 'transparent', 'same-paint', 'before', 'owned-repaint', 'empty-marker'] as const).flatMap(mode => [0, ...(['foreign', 'separated', 'before', 'owned-repaint'].includes(mode) ? [64] : [])].map(distant => ({ mode, distant }))))('prepared text and canonical marker visibility retain uncertainty for $mode among $distant distant pairs', ({ mode, distant }) => {
  const canonical = classMarkerResources({ lineWidth: 1, edgeStrokeColor: '#47474a' } as any).find(marker => marker.id === 'cls-inherit')!
  const marker: MarkerDescriptor = mode === 'empty-marker' ? { ...canonical, paint: { fill: 'none', stroke: 'none' } } : canonical
  const block = preparePixelText('0..1', { fontSize: 11, fontWeight: 400 })
  const width = distant ? 6000 : 100
  const context = { positioned: { width, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => {
    const carrier = () => factory.connector({ id: 'relation', role: 'relationship', endpoints: { from: 'A', to: 'B' }, lineStyle: 'solid', geometry: { kind: 'line', x1: 70, y1: 40, x2: 20, y2: 40 }, paint: { stroke: '#47474a', strokeWidth: '1' }, markers: { start: marker } })
    const label = () => factory.text({ id: 'count', role: 'cardinality', ...(mode === 'owned' || mode === 'owned-repaint' ? { owner: { id: 'relation', role: 'relationship' } } : {}), text: '0..1', block, x: 61, y: mode === 'separated' ? 65 : 40, fontSize: 11, anchor: 'middle', paint: { fill: mode === 'nonpainting' ? 'none' : mode === 'same-paint' ? '#47474a' : '#69696c', stroke: mode === 'nonpainting' ? 'none' : mode === 'same-paint' ? '#47474a' : '#fff', strokeWidth: '3', strokeLinejoin: 'round', paintOrder: 'stroke', ...(mode === 'transparent' ? { opacity: '0' } : {}) } })
    const parts = [factory.documentOpen({ id: 'root', width, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="80">`), factory.definitions({ id: 'defs' }, `<defs>${serializeMarkerResource(marker)}</defs>`), ...(mode === 'before' ? [label(), carrier()] : [carrier(), label()])]
    if (mode === 'owned-repaint') parts.push(factory.connector({ id: 'repaint', role: 'chrome', owner: { id: 'relation', role: 'relationship' }, lineStyle: 'solid', geometry: { kind: 'line', x1: 70, y1: 40, x2: 20, y2: 40 }, paint: { stroke: '#47474a', strokeWidth: '1' }, stroke: { opacity: 0 }, markers: { start: marker } }))
    parts.push(...distantMarkerTextPairs(factory, distant, marker), factory.documentClose())
    return { ...scene([]), width, parts }
  }
  const drawing = drawDirect(producer, context, 'class')
  expect(drawing.svg).toContain('marker-start="url(#cls-inherit)"')
  const clear = ['separated', 'nonpainting', 'transparent', 'empty-marker'].includes(mode)
  for (const proof of [certifyScenePaint(producer(marks, context)), certifyDirectPaint(drawing.header, drawing.paint)]) {
    expect(proof.status).toBe(clear ? 'passed' : 'unverified')
    if (clear) expect(proof.issues).toEqual([])
    else {
      const inverse = mode === 'before' || mode === 'owned-repaint'
      expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: inverse ? 'count' : 'relation', by: inverse ? mode === 'owned-repaint' ? 'repaint' : 'relation' : 'count' }))
      expect(proof.issues.some(issue => issue.code === 'MARKER_OCCLUDED' || issue.code === 'TEXT_OCCLUDED')).toBe(false)
      if (mode === 'owned-repaint') expect(proof.issues).toHaveLength(1)
    }
  }
})

test.each(['clear', 'later-stroke', 'round-join', 'affine', 'clipped', 'unknown-width', 'filled-open'] as const)('marker paint-piece separation preserves %s', mode => {
  // Literal final Class37 resource/pose pair, with no family/id exemption.
  // Independent emitted-piece readback gives0.241519px minimum all-ink gap.
  const earlier: MarkerDescriptor = {
    id: 'open-resource',
    shape: 'open-arrow',
    orient: 'auto-start-reverse',
    overflow: mode === 'clipped' ? 'hidden' : 'visible',
    size: { width: 8, height: 6 },
    ref: { x: 8, y: 3 },
    geometry: {
      kind: 'polyline',
      points: [
        { x: 0, y: 0 },
        { x: 8, y: 3 },
        { x: 0, y: 6 },
      ],
    },
    paint: { fill: mode === 'filled-open' ? '#111' : 'none', stroke: '#111', strokeWidth: mode === 'unknown-width' ? 'var(--host)' : '1.5', ...(mode === 'round-join' ? { strokeLinejoin: 'round' as const } : {}) },
  }
  const later: MarkerDescriptor = {
    id: 'filled-resource',
    shape: 'arrow',
    orient: 'auto-start-reverse',
    overflow: 'visible',
    size: { width: 12, height: 10 },
    ref: { x: 12, y: 5 },
    geometry: {
      kind: 'polygon',
      points: [
        { x: 0, y: 0 },
        { x: 12, y: 5 },
        { x: 0, y: 10 },
      ],
    },
    paint: { fill: '#fff', stroke: mode === 'later-stroke' ? '#fff' : '#111', strokeWidth: mode === 'later-stroke' ? '20' : '1.5' },
  }
  const context = { positioned: { width: 280, height: 750 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({
    ...scene([]),
    width: 280,
    height: 750,
    parts: [
      factory.documentOpen({ id: 'root', width: 280, height: 750, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="280" height="750">'),
      factory.definitions({ id: 'resources' }, `<defs>${serializeMarkerResource(earlier)}${serializeMarkerResource(later)}</defs>`),
      factory.connector({
        id: 'earlier',
        role: 'edge',
        owner: { id: 'earlier', role: 'edge' },
        endpoints: { from: 'A', to: 'B' },
        lineStyle: 'solid',
        geometry: { kind: 'line', x1: 196, y1: 705.9, x2: 196, y2: 645.9 },
        paint: { stroke: '#111', strokeWidth: '1' },
        stroke: { opacity: 0 },
        markers: { end: earlier },
        ...(mode === 'affine' ? { transform: { kind: 'matrix' as const, a: 1, b: 0, c: 0, d: 1, e: 0.001, f: 0 } } : {}),
      }),
      factory.connector({ id: 'later', role: 'edge', owner: { id: 'later', role: 'edge' }, endpoints: { from: 'C', to: 'D' }, lineStyle: 'solid', geometry: { kind: 'line', x1: 204, y1: 645.9, x2: 204, y2: 699.9 }, paint: { stroke: '#111', strokeWidth: '1' }, stroke: { opacity: 0 }, markers: { start: later } }),
      factory.documentClose(),
    ],
  })
  const drawing = drawDirect(producer, context, 'flowchart')
  expect(drawing.svg).toContain('marker-end="url(#open-resource)"')
  expect(drawing.svg).toContain('marker-start="url(#filled-resource)"')
  if (mode === 'clear') {
    const connectors = producer(marks, context).parts.filter((node): node is Extract<SceneNode, { kind: 'connector' }> => node.kind === 'connector')
    const first = prepareMarkerPolygonInk({ colors: context.colors }, connectors[0]!, earlier, 'end', () => true)
    const second = prepareMarkerPolygonInk({ colors: context.colors }, connectors[1]!, later, 'start', () => true)
    let completeWork = 0
    expect(compareMarkerStrokeInk(first, second, () => { completeWork++; return true })).toBe('clear')
    let remaining = completeWork - 1, stopped = false
    expect(compareMarkerStrokeInk(first, second, () => {
      if (stopped) throw new Error('geometry work continued after exhaustion')
      if (--remaining < 0) { stopped = true; return false }
      return true
    })).toBe('unknown')
    expect(stopped).toBe(true)
  }
  for (const proof of [certifyScenePaint(producer(marks, context)), certifyDirectPaint(drawing.header, drawing.paint)]) {
    expect(proof.status).toBe(['clear', 'round-join'].includes(mode) ? 'passed' : 'unverified')
    if (['clear', 'round-join'].includes(mode)) expect(proof.issues).toEqual([])
    else expect(proof.issues.some(issue => issue.code === 'POTENTIAL_OCCLUSION' || issue.code === 'UNMEASURED_PAINT')).toBe(true)
  }
})

test.each(['overlap', 'separated', 'empty', 'sharing', 'unknown'] as const)('stroke-only semantic marker pairs retain %s paint evidence', mode => {
  // Literal resources and contacts the retired Native backend returned (Native14). Its lower diamond stroke
  // and later open arrow intersect near(2091.9712,163.7273); neither same RGB
  // nor the arrow's absent fill proves two distinct marker meanings visible.
  const resources = classMarkerResources({ lineWidth: 1, edgeStrokeColor: '#47474a' } as any)
  const earlier = { ...resources.find(marker => marker.id === 'cls-aggregation')!, id: 'earlier-resource' }
  const later: MarkerDescriptor = mode === 'sharing' ? earlier : {
    ...resources.find(marker => marker.id === 'cls-arrow')!, id: 'later-resource',
    paint: { fill: 'none', stroke: mode === 'empty' ? 'none' : '#47474a', strokeWidth: '1.5', ...(mode === 'unknown' ? { strokeLinecap: 'round' as const } : {}) },
  }
  const context = { positioned: { width: 2300, height: 300 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const sharing = mode === 'sharing', y = mode === 'separated' ? 186.9 : 166.9
  const producer: DrawingProducer = factory => ({
    ...scene([]), width: 2300, height: 300,
    parts: [
      factory.documentOpen({ id: 'root', width: 2300, height: 300, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="2300" height="300">'),
      factory.definitions({ id: 'resources' }, `<defs>${serializeMarkerResource(earlier)}${sharing ? '' : serializeMarkerResource(later)}</defs>`),
      factory.connector({ id: 'earlier', role: 'relationship', owner: { id: 'earlier', role: 'relationship' }, endpoints: { from: 'A', to: 'B' }, lineStyle: 'solid', geometry: { kind: 'line', x1: 2098.968, y1: 158.9, x2: 2083.968, y2: 158.9 }, paint: { stroke: '#939395', strokeWidth: '1' }, stroke: { opacity: 0 }, markers: { start: earlier } }),
      factory.connector({ id: 'later', role: 'relationship', owner: { id: 'later', role: 'relationship' }, endpoints: { from: 'C', to: 'D' }, lineStyle: 'solid', geometry: sharing ? { kind: 'line', x1: 2098.968, y1: 158.9, x2: 2083.968, y2: 158.9 } : { kind: 'line', x1: 2083.968, y1: y, x2: 2098.968, y2: y }, paint: { stroke: '#939395', strokeWidth: '1' }, stroke: { opacity: 0 }, markers: sharing ? { start: later } : { end: later } }),
      factory.documentClose(),
    ],
  })
  const drawing = drawDirect(producer, context, 'class')
  expect(drawing.svg).toContain(sharing ? 'marker-start="url(#earlier-resource)"' : 'marker-end="url(#later-resource)"')
  for (const proof of [certifyScenePaint(producer(marks, context)), certifyDirectPaint(drawing.header, drawing.paint)]) {
    const clear = mode === 'separated' || mode === 'empty' || sharing
    expect(proof.status).toBe(clear ? 'passed' : 'unverified')
    if (clear) expect(proof.issues).toEqual([])
    else {
      expect(proof.issues).toContainEqual(expect.objectContaining({ code: 'POTENTIAL_OCCLUSION', id: 'earlier', by: 'later' }))
      expect(proof.issues.some(issue => issue.code === 'MARKER_OCCLUDED')).toBe(false)
    }
  }
})

test.each(['clear', 'hidden-overlap', 'unknown-view', 'aspect-mismatch', 'round-join-separated', 'opaque-covered'] as const)('hidden marker superset separation preserves %s', mode => {
  // Actual retained capacity14 marker10/11 poses; all original resource and
  // paint attributes remain unchanged in the Scene and emitted SVG.
  const resources = classMarkerResources({ lineWidth: 1, edgeStrokeColor: '#47474a' } as any)
  const earlier: MarkerDescriptor = { ...resources.find(marker => marker.id === 'cls-aggregation')!, id: 'hidden-diamond',
    ...(mode === 'unknown-view' ? { viewBox: undefined } : {}),
    ...(mode === 'aspect-mismatch' ? { size: { width: 14, height: 24 } } : {}),
    ...(mode === 'round-join-separated' ? { paint: { fill: '#fff', stroke: '#47474a', strokeWidth: '1.5', strokeLinejoin: 'round' } } : {}),
  }
  const covered = mode === 'opaque-covered'
  const later: MarkerDescriptor = { ...resources.find(marker => marker.id === (covered ? 'cls-inherit' : 'cls-arrow'))!, id: 'later-resource' }
  const y = covered ? 167.315217391 : mode === 'hidden-overlap' ? 171.45 : 176.294264046
  const context = { positioned: { width: 2300, height: 300 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({ ...scene([]), width: 2300, height: 300, parts: [
    factory.documentOpen({ id: 'root', width: 2300, height: 300, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="2300" height="300">'),
    factory.definitions({ id: 'resources' }, `<defs>${serializeMarkerResource(earlier)}${serializeMarkerResource(later)}</defs>`),
    factory.connector({ id: 'earlier', role: 'relationship', owner: { id: 'earlier', role: 'relationship' }, endpoints: { from: 'A', to: 'B' }, lineStyle: 'solid', geometry: { kind: 'line', x1: 2098.968, y1: 163.45, x2: 2083.968, y2: 163.45 }, paint: { stroke: '#939395', strokeWidth: '1' }, stroke: { opacity: 0 }, markers: { start: earlier } }),
    factory.connector({ id: 'later', role: 'relationship', owner: { id: 'later', role: 'relationship' }, endpoints: { from: 'C', to: 'D' }, lineStyle: 'solid', geometry: covered ? { kind: 'line', x1: 2098.968, y1: y, x2: 2083.968, y2: y } : { kind: 'line', x1: 2083.968, y1: y, x2: 2098.968, y2: y }, paint: { stroke: '#939395', strokeWidth: '1' }, stroke: { opacity: 0 }, markers: covered ? { start: later } : { end: later } }),
    factory.documentClose(),
  ] })
  const originalResource = JSON.stringify(earlier)
  const drawing = drawDirect(producer, context, 'class')
  expect(drawing.svg).toContain('overflow="hidden"')
  expect(drawing.svg).toContain('markerWidth="14"')
  if (mode === 'clear') {
    expect(drawing.svg).toContain('viewBox="0 0 14 12" overflow="hidden"')
    const before = JSON.stringify(earlier)
    const connector = producer(marks, context).parts.find((node): node is Extract<SceneNode, { kind: 'connector' }> => node.kind === 'connector')!
    let calls = 0
    expect(prepareMarkerPolygonInk({ colors: context.colors }, connector, earlier, 'start', () => { calls++; return false })).toBeUndefined()
    expect(calls).toBe(1)
    expect(JSON.stringify(earlier)).toBe(before)
  }
  for (const proof of [certifyScenePaint(producer(marks, context)), certifyDirectPaint(drawing.header, drawing.paint)]) {
    // Round-join padding already proves these particular envelopes separate;
    // unsupported extra stencil proof must not erase that earlier authority.
    const clear = mode === 'clear' || mode === 'round-join-separated'
    expect(proof.status).toBe(clear ? 'passed' : covered ? 'failed' : 'unverified')
    if (clear) expect(proof.issues).toEqual([])
    else expect(proof.issues).toContainEqual(expect.objectContaining({ code: covered ? 'MARKER_OCCLUDED' : 'POTENTIAL_OCCLUSION', id: 'earlier', by: 'later' }))
    if (!covered) expect(proof.issues.some(issue => issue.code === 'MARKER_OCCLUDED')).toBe(false)
  }
  expect(JSON.stringify(earlier)).toBe(originalResource)
})

test.each(['LR', 'RL'] as const)('ELK cyclic15 uses the serialized terminal pose for shared markers in %s', direction => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/cyclic-labelled-15.mmd', import.meta.url), 'utf8').replace(/^flowchart LR/, `flowchart ${direction}`)
  const result = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, { graphLayout: {}, security: 'strict', embedFontImport: false }))
  expect(result.receipt.layoutCertification?.status).toBe('passed')
  expect(result.receipt.layoutCertification?.issues).toEqual([])
  expect(result.svg.match(/data-role="edge"/g)).toHaveLength(31)
  expect(result.svg.match(/data-marker-end="arrow"/g)).toHaveLength(31)
  expect(result.svg).toContain('data-from="n6" data-to="n11"')
  expect(result.svg).toContain('data-from="n4" data-to="n11"')
})


test.each(['exact', 'rounded'].flatMap(pose => ['known', 'known-vars', 'known-transform', 'context-stroke', 'context-fill', 'currentColor', 'inherited', 'unknown-var', 'mixed-fill', 'mixed-stroke', 'omitted-fill', 'omitted-stroke', 'opacity-var', 'width-var', 'offset-var'].map(paint => [pose, paint] as const)))('shared marker repaint keeps %s pose and %s paint distinct', (pose, mode) => {
  const paint: MarkPaint = { fill: '#fff', stroke: '#111', strokeWidth: '1.5' }
  if (['context-stroke', 'context-fill', 'currentColor', 'inherited', 'unknown-var'].includes(mode)) paint.fill = paint.stroke = mode === 'inherited' ? 'inherit' : mode === 'unknown-var' ? 'var(--host)' : mode
  if (mode === 'known-vars') { paint.fill = 'var(--bg)'; paint.stroke = 'var(--fg)' }
  if (mode === 'mixed-fill') paint.fill = 'context-stroke'
  if (mode === 'mixed-stroke') paint.stroke = 'context-stroke'
  if (mode === 'omitted-fill') delete paint.fill
  if (mode === 'omitted-stroke') delete paint.stroke
  if (mode === 'opacity-var') paint.opacity = 'var(--host)'
  if (mode === 'width-var') paint.strokeWidth = 'var(--host)'
  if (mode === 'offset-var') paint.strokeDashoffset = 'var(--host)'
  const marker: MarkerDescriptor = { id: 'shared-resource', shape: 'diamond', units: 'userSpaceOnUse', orient: 'auto-start-reverse', overflow: 'visible', size: { width: 14, height: 12 }, viewBox: { x: 0, y: 0, width: 14, height: 12 }, ref: { x: 13, y: 6 }, geometry: { kind: 'polygon', points: [{ x: 7, y: 1 }, { x: 13, y: 6 }, { x: 7, y: 11 }, { x: 1, y: 6 }] }, paint }
  const context = { positioned: { width: 100, height: 80 }, colors: { bg: '#fff', fg: '#111' }, resolved: { renderOptions: {} } }
  const producer: DrawingProducer = factory => ({ ...scene([]), parts: [
    factory.documentOpen({ id: 'root', width: 100, height: 80, colors: context.colors, transparent: false, font: 'Inter', hasMonoFont: false }, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">'),
    factory.definitions({ id: 'resources' }, `<defs>${serializeMarkerResource(marker)}</defs>`),
    ...['earlier', 'later'].map(id => factory.connector({ id, role: 'edge', owner: { id, role: 'edge' }, lineStyle: 'solid', endpoints: { from: 'shared-source', to: id }, geometry: { kind: 'line', x1: 70, y1: 30, x2: 20, y2: pose === 'rounded' && id === 'later' ? 30 + 1e-13 : 30 }, paint: { stroke: id === 'earlier' ? '#111' : '#fff', strokeWidth: '1' }, ...(mode === 'known-transform' ? { transform: { kind: 'matrix' as const, a: 1, b: 0, c: 0, d: 1, e: 1, f: 0 } } : {}), markers: { start: marker } })),
    factory.documentClose(),
  ] })
  const drawing = drawDirect(producer, context, 'flowchart')
  expect(drawing.svg.match(/id="shared-resource"/g)).toHaveLength(1)
  expect(drawing.svg.match(/<line x1="70" y1="30" x2="20" y2="30"/g)).toHaveLength(2)
  const expected = ['known', 'known-vars'].includes(mode) || mode === 'known-transform' && pose === 'exact' ? 'passed' : 'unverified'
  // The direct writer draws the rounded pose as written: the same pose.
  const direct = mode === 'known-transform' ? 'passed' : expected
  for (const [proof, status] of [[certifyScenePaint(producer(marks, context)), expected], [certifyDirectPaint(drawing.header, drawing.paint), direct]] as const) {
    expect(proof.status).toBe(status)
    if (status === 'unverified') expect(proof.issues.some(issue => issue.code === 'POTENTIAL_OCCLUSION' || issue.code === 'UNMEASURED_PAINT')).toBe(true)
    else expect(proof.issues).toEqual([])
  }
})

// A sketch backend replaces a crisp leaf with the ink it actually draws. The
// text "Read" at (20, 30) sits inside the ring below and under the bar.
const sketchedCertificate = (d: string, ink: 'stroke' | 'filled', options: { readonly halo?: boolean; readonly gaps?: readonly { readonly id: string; readonly message: string }[] } = {}) => {
  const crisp = marks.shape({ id: 'outline', role: 'node', geometry: { kind: 'rect', x: 12, y: 12, width: 50, height: 30 }, paint: { fill: 'none', stroke: '#111', strokeWidth: '2' } })
  const text = marks.text({ ...label(), owner: { id: 'outline', role: 'node' }, ...(options.halo ? { paint: { fill: '#111', stroke: '#fff', strokeWidth: '3', paintOrder: 'stroke' } } : {}) })
  const doc = scene([crisp, text])
  const drawn = marks.shape({ id: 'outline', role: 'node', geometry: { kind: 'path', d }, paint: ink === 'filled' ? { fill: '#111', stroke: 'none' } : { fill: 'none', stroke: '#111', strokeWidth: '2' } })
  const evidence = { leaves: new Map([['scene.0', [{ node: drawn, ink }]]]), backdrop: [], unproved: options.gaps ?? [] }
  return certifyDirectPaint(doc, inspectSketchedScenePaintGeometry(doc, evidence), undefined, { outputGaps: evidence.unproved, fixedViewport: true })
}
const RING = 'M 12 12 L 62 12 L 62 42 L 12 42 Z'
test.each([
  ['a jittered outline around its own label', RING, 'stroke', {}, 'passed', []],
  ['sketched ink through its own unhaloed label', 'M 12 26 L 62 26', 'stroke', {}, 'unverified', ['POTENTIAL_OCCLUSION']],
  ['sketched ink under a haloed label', 'M 12 26 L 62 26', 'stroke', { halo: true }, 'passed', []],
  ['a ribbon whose region covers the label', RING, 'filled', {}, 'unverified', ['POTENTIAL_OCCLUSION']],
  ['a drawing the evidence does not describe', RING, 'stroke', { gaps: [{ id: 'edge', message: 'Inline connector label paint is not described' }] }, 'unverified', ['OUTPUT_SCOPE']],
] as const)('sketch paint evidence: %s', (_name, d, ink, options, status, codes) => {
  const proof = sketchedCertificate(d, ink, options)
  expect(proof.status).toBe(status)
  expect([...new Set(proof.issues.map(issue => issue.code))]).toEqual([...codes])
})

test('a fixed canvas leaves sketched paint past its edge unverified instead of repairing the viewport', () => {
  const doc = scene([surface()])
  const evidence = { leaves: new Map([['scene.0', [{ node: marks.shape({ id: 'cover', role: 'node', geometry: { kind: 'path', d: 'M 10 10 L 130 10' }, paint: { fill: 'none', stroke: '#111', strokeWidth: '2' } }), ink: 'stroke' as const }]]]), backdrop: [], unproved: [] }
  const inspection = inspectSketchedScenePaintGeometry(doc, evidence)
  expect(certifyDirectPaint(doc, inspection, undefined, { fixedViewport: true })).toMatchObject({ status: 'unverified', repairs: [], viewport: { width: 100, height: 80 }, issues: [expect.objectContaining({ code: 'UNMEASURED_PAINT' })] })
  expect(certifyDirectPaint(doc, inspection)).toMatchObject({ status: 'passed', repairs: ['expand-viewport'] })
})

test.each(['hand-drawn', 'freehand', 'watercolor', 'chalkboard'])('a %s render is certified from the ink it draws', look => {
  const proof = withCertificationAsked('report', () => renderMermaidSVGWithReceipt('flowchart LR\nA[Start] --- B[End]', { embedFontImport: false, style: [look] })).receipt.layoutCertification!
  expect(proof).toMatchObject({ status: 'passed', issues: [] })
})

// A built-in direct drawing is kept as built, so it pays for the records
// capture keeps and not for a field-by-field copy (owner decision 17), nor for
// reading its marker definitions back, which made 2,000 messages too many. The
// rest of the 400,000-operation allowance belongs to the paint checks: a
// large document still completes them, and a huge one is still refused. The
// unit-test preload selects the Scene path, so the public render runs in a child.
test('a large direct drawing completes its paint checks and a huge one exhausts the work allowance', () => {
  const entry = (path: string) => JSON.stringify(new URL(path, import.meta.url).href)
  const probe = paintTemp.file('direct-work-allowance.ts', `
    import {renderMermaidSVGWithReceipt} from ${entry('../index.ts')}
    const sources = {
      sequence: count => 'sequenceDiagram\\n  participant A\\n  participant B\\n' + Array.from({length: count}, (_, index) => '  A->>B: message ' + index + '\\n').join(''),
      mindmap: count => 'mindmap\\n  root((r))\\n' + Array.from({length: count}, (_, index) => '    n' + index + '\\n').join(''),
    }
    console.log(JSON.stringify([['sequence', 600], ['sequence', 2000], ['sequence', 5500], ['mindmap', 500], ['mindmap', 1000]].map(([family, count]) => {
      const proof = renderMermaidSVGWithReceipt(sources[family](count)).receipt.layoutCertification
      return {family, count, status: proof.status, issues: [...new Set(proof.issues.map(issue => issue.code))], withinAllowance: proof.checks.operations <= proof.checks.maxOperations}
    })))
  `)
  const result = Bun.spawnSync([process.execPath, probe], { env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' }, stdout: 'pipe', stderr: 'pipe' })
  expect({ status: result.exitCode, error: new TextDecoder().decode(result.stderr) }).toEqual({ status: 0, error: '' })
  const rows = JSON.parse(new TextDecoder().decode(result.stdout))
  expect(rows).toEqual([
    { family: 'sequence', count: 600, status: 'passed', issues: [], withinAllowance: true },
    { family: 'sequence', count: 2000, status: 'passed', issues: [], withinAllowance: true },
    { family: 'sequence', count: 5500, status: 'unverified', issues: expect.arrayContaining(['CHECK_BUDGET']), withinAllowance: true },
    { family: 'mindmap', count: 500, status: 'passed', issues: [], withinAllowance: true },
    { family: 'mindmap', count: 1000, status: 'unverified', issues: expect.arrayContaining(['CHECK_BUDGET']), withinAllowance: true },
  ])
}, 60000)
