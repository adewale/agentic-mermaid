import { describe, expect, test } from 'bun:test'
import { createMermaidRenderer, DefaultBackend, parseRegisteredMermaid, registerBackend, renderMermaidSVG, renderMermaidSVGWithReceipt, renderResolvedScene, renderResolvedSceneWithReceipt, RESOLVED_SCENE_VERSION } from '../index.ts'
import type { SceneDoc } from '../scene/ir.ts'
import { resolveSvgScene } from '../scene/resolve-svg.ts'
import { scanSvgStartTags } from '../svg-structure.ts'
import { readFileSync } from 'node:fs'
import raynerTitles from './testdata/rayner-528/xy-axis-titles.json'
import raynerGroups from './testdata/rayner-528/architecture-groups.json'
import { createScenePartCapture } from '../scene/part-capture.ts'
import { withoutCertificationOperations } from './helpers/certification-operations.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'

describe('renderResolvedScene', () => {
  test('host-bound scenes use the snapshotted font metrics for source and parsed inputs', () => {
    const source = 'flowchart LR\nA[Hello world]'
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error('Expected a flowchart')
    const ordinary = renderResolvedScene(source)
    const textMeasurement = { id: 'test:resolved-font', version: '1.0.0', measure: ({ text }: { text: string }) => [...text].length * 10 }
    const renderer = createMermaidRenderer({ textMeasurement })
    textMeasurement.id = 'test:replacement'
    textMeasurement.measure = () => 1
    for (const style of [undefined, 'hand-drawn']) {
      const options = { ...(style ? { style } : {}), font: 'Outline Font', seed: 7, compact: true, idPrefix: 'host-', security: 'strict' as const }
      for (const input of [source, parsed.value]) {
        // The certificates are read, so the renders ask for them (plan decision 45).
        const { scene, receipt } = withCertificationAsked('report', () => renderer.renderResolvedSceneWithReceipt(input, options))
        const svg = withCertificationAsked('report', () => renderer.renderMermaidSVGWithReceipt(input, options))
        expect(scene.svg).toBe(svg.svg)
        // Each surface counts its own certification work (plan decision 28).
        expect(withoutCertificationOperations(receipt)).toEqual(withoutCertificationOperations(svg.receipt))
        expect(renderer.renderResolvedScene(input, options)).toEqual(scene)
        expect(scene.parts.flatMap(part => part.primitives)).toContainEqual(expect.objectContaining({ kind: 'text', text: 'Hello world', textLength: 110 }))
        expect(receipt.textMeasurement).toEqual({ id: 'test:resolved-font', version: '1.0.0' })
        expect(JSON.parse(JSON.stringify({ scene, receipt }))).toEqual({ scene, receipt })
        if (!style) {
          const node = scene.parts.find(part => part.id === 'node:A')!.node
          expect(node.kind).toBe('group')
          if (node.kind !== 'group') throw new Error('Expected an owned node group')
          expect(node.children.find(child => child.node.id === 'node-shape:A')?.node).toMatchObject({ kind: 'shape', geometry: { kind: 'rect', width: 150 } })
          expect(receipt.layoutCertification).toMatchObject({ status: 'passed', scope: 'builtin-scene' })
        }
        scene.parts[0]!.id = 'consumer mutation'
        expect(renderer.renderResolvedScene(input, options).parts[0]!.id).not.toBe('consumer mutation')
      }
    }
    const wider = createMermaidRenderer({ textMeasurement: { id: 'test:resolved-font', version: '2.0.0', measure: ({ text }) => [...text].length * 20 } })
    const wideScene = wider.renderResolvedScene(source)
    expect(wideScene.svg).not.toBe(renderer.renderResolvedScene(source).svg)
    expect(wideScene.parts.flatMap(part => part.primitives)).toContainEqual(expect.objectContaining({ kind: 'text', text: 'Hello world', textLength: 220 }))
    expect(renderResolvedScene(source)).toEqual(ordinary)
  })

  test('host-bound scenes preserve backend selection and reject unsupported artwork', () => {
    const id = 'backend:test/resolved-host'
    const unregister = registerBackend({
      ...DefaultBackend, id,
      capabilities: DefaultBackend.capabilities.map(claim => ({ ...claim, target: id })),
    }, { compatibility: { core: '^0.6.0', scene: '^2.0.0' }, provenance: { owner: 'resolved-scene-test', source: 'test' } })
    try {
      const renderer = createMermaidRenderer({ backendPolicy: { selectBackend: () => id } })
      const source = 'flowchart LR\nA-->B'
      const result = renderer.renderResolvedSceneWithReceipt(source)
      expect(result.scene.svg).toBe(renderer.renderMermaidSVG(source))
      expect(result.receipt.executionDecision?.backend).toMatchObject({ selectedId: id, hostPolicy: true })
      expect(() => renderer.renderResolvedSceneWithReceipt(source, { shadow: true })).toThrow(/part.*A.*filter/)
    } finally {
      unregister()
    }
  })

  test('nested and failed host measurements do not leak into default resolved scenes', () => {
    const source = 'flowchart LR\nA[Hello world]'
    const ordinary = renderResolvedScene(source)
    let nested: typeof ordinary | undefined
    let entered = false
    const reentrant = createMermaidRenderer({ textMeasurement: { id: 'test:resolved-nested', version: '1.0.0', measure: ({ text }) => {
      if (!entered) { entered = true; nested = renderResolvedScene(source) }
      return [...text].length * 10
    } } })
    expect(reentrant.renderResolvedScene(source).svg).not.toBe(ordinary.svg)
    expect(nested).toEqual(ordinary)
    const renderer = createMermaidRenderer({ textMeasurement: { id: 'test:resolved-failure', version: '1.0.0', measure: () => { throw new Error('outline unavailable') } } })
    expect(() => renderer.renderResolvedScene(source)).toThrow('outline unavailable')
    expect(() => renderer.renderResolvedSceneWithReceipt(source)).toThrow('outline unavailable')
    expect(renderResolvedScene(source)).toEqual(ordinary)
  })

  test('standalone resolved receipts certify the same SVG and retain ordinary defaults', () => {
    const source = 'flowchart LR\nA[Hello world] --> B[Ready]'
    for (const style of [undefined, 'hand-drawn']) {
      const options = { ...(style ? { style } : {}), seed: 7, idPrefix: 'receipt-', security: 'strict' as const }
      const result = withCertificationAsked('report', () => renderResolvedSceneWithReceipt(source, options))
      const svg = withCertificationAsked('report', () => renderMermaidSVGWithReceipt(source, options))
      expect(result.scene).toEqual(renderResolvedScene(source, options))
      expect(result.scene.svg).toBe(svg.svg)
      // The two surfaces certify different drawings, so only their work counts
      // may differ (decision 28); everything else in the receipt is shared.
      expect(withoutCertificationOperations(result.receipt)).toEqual(withoutCertificationOperations(svg.receipt))
      expect(result.receipt).toBe(result.receipt)
      expect(result.receipt.textMeasurement).toBeUndefined()
    }
  })

  test('Venn resolves the requested accent beside authored fill and retains lossless JSON paint', () => {
    const source = 'venn-beta\nset A["Authored fill"]:20\nset B["Requested accent"]:12\nunion A,B["Shared"]:3\nstyle A fill:#e2e8f0'
    for (const accent of ['#2b6cb0', '#b83280']) {
      const options = { accent, bg: '#ffffff', fg: '#102030', seed: 7 }
      const result = renderResolvedScene(source, options)
      expect(result.svg).toBe(renderMermaidSVG(source, options))
      const pathPaint = (id: string) => result.parts.find(part => part.id === id)?.primitives.find(primitive => primitive.kind === 'path')?.paint
      expect(pathPaint('A')).toMatchObject({ fill: '#e2e8f0', fillOpacity: 0.16 })
      expect(pathPaint('B')).toMatchObject({ fill: accent, fillOpacity: 0.16 })
      expect(result).toEqual(JSON.parse(JSON.stringify(result)))
    }
  })

  test.each([...raynerTitles, ...raynerGroups])('keeps original Rayner $id as a resolved-scene acceptance case', ({ source, style }) => {
    const result = renderResolvedScene(source, { style })
    expect(result.svg).toBe(renderMermaidSVG(source, { style }))
    expect(result.parts.flatMap(part => part.primitives).length).toBeGreaterThan(0)
    expect(result).toEqual(JSON.parse(JSON.stringify(result)))
    const renderer = createMermaidRenderer({ textMeasurement: { id: 'test:rayner-outlines', version: '1.0.0', measure: ({ text, fontSize }) => [...text].length * fontSize } })
    const measured = renderer.renderResolvedSceneWithReceipt(source, { style })
    expect(measured.scene.svg).toBe(renderer.renderMermaidSVG(source, { style }))
    expect(measured.scene.parts.flatMap(part => part.primitives).length).toBeGreaterThan(0)
    expect(measured.receipt.textMeasurement).toEqual({ id: 'test:rayner-outlines', version: '1.0.0' })
  })

  test.each([
    { family: 'class', source: 'classDiagram\nclass A\nclass B\nA <|-- B : inherits\nclassDef default fill:#ffeecc,stroke:#112233,stroke-width:3px,stroke-dasharray:7 3\nclassDef accent fill:#bbf,stroke:#f66,stroke-width:2px\nclass B accent\nstyle B stroke-dasharray:5 5,color:#fff', a: 'class:A', b: 'class:B', relationship: 'rel:A->B#0' },
    { family: 'er', source: 'erDiagram\nA ||--o{ B : links\nclassDef default fill:#ffeecc,stroke:#112233,stroke-width:3px,stroke-dasharray:7 3\nclassDef accent fill:#bbf,stroke:#f66,stroke-width:2px\nclass B accent\nstyle B stroke-dasharray:5 5,color:#fff', a: 'entity:A', b: 'entity:B', relationship: 'rel:A-B#0' },
  ])('keeps $family authored paint and dashes identical to public SVG', ({ source, a, b, relationship }) => {
    const options = { graphLayout: {}, bg: '#ffffff', fg: '#102030', seed: 7, compact: true, idPrefix: 'resolved-paint-', font: 'Inter' }
    const result = renderResolvedScene(source, options)
    expect(result.svg).toBe(renderMermaidSVG(source, options))
    expect(result.colors).toMatchObject({ bg: '#ffffff', fg: '#102030' })
    const first = result.parts.find(part => part.id === a)!, second = result.parts.find(part => part.id === b)!
    expect(first.node.kind).toBe('group')
    expect(second.node.kind).toBe('group')
    if (first.node.kind !== 'group' || second.node.kind !== 'group') throw new Error('Expected owned entity groups')
    const firstBox = first.node.children.find(child => child.node.kind === 'shape' && child.node.geometry.kind === 'rect')?.node
    const secondBox = second.node.children.find(child => child.node.kind === 'shape' && child.node.geometry.kind === 'rect')?.node
    if (firstBox?.kind !== 'shape' || secondBox?.kind !== 'shape') throw new Error('Expected retained body rectangles')
    expect(firstBox.paint).toMatchObject({ fill: '#ffeecc', stroke: '#112233', strokeWidth: '3', strokeDasharray: '7 3' })
    expect(secondBox.paint).toMatchObject({ fill: '#bbf', stroke: '#f66', strokeWidth: '2', strokeDasharray: '5 5' })
    expect(first.primitives.find(primitive => primitive.kind === 'path')?.paint).toMatchObject({ fill: '#ffeecc', stroke: '#112233', strokeWidth: 3, dashArray: [7, 3] })
    expect(second.primitives.find(primitive => primitive.kind === 'path')?.paint).toMatchObject({ fill: '#bbbbff', stroke: '#ff6666', strokeWidth: 2, dashArray: [5, 5] })
    expect(second.primitives).toContainEqual(expect.objectContaining({ kind: 'text', text: 'B', paint: expect.objectContaining({ fill: '#ffffff' }) }))
    const edge = result.parts.find(part => part.id === relationship)!
    expect(edge.node.kind === 'connector' && edge.node.endpoints).toMatchObject({ from: 'A', to: 'B' })
    expect(result).toEqual(JSON.parse(JSON.stringify(result)))
  })

  test('preserves parallel and reciprocal connector identities beside nested Unicode labels', () => {
    const source = 'flowchart LR\nsubgraph Outer["外 é"]\nsubgraph Inner[Inner]\nA["First 界"]\nend\nB[Second]\nend\nA -->|one| B\nA -->|two| B\nB -->|back| A'
    const result = renderResolvedScene(source)
    const edges = result.parts.filter(part => part.node.kind === 'connector')
    expect(edges).toHaveLength(3)
    expect(new Set(edges.map(part => part.id)).size).toBe(3)
    expect(edges.map(part => part.node.kind === 'connector' && part.node.endpoints)).toMatchObject([
      { from: 'A', to: 'B' }, { from: 'A', to: 'B' }, { from: 'B', to: 'A' },
    ])
    expect(result.svg).toBe(renderMermaidSVG(source))
    const original = JSON.stringify(result)
    result.colors.bg = '#abcdef'
    result.parts[0]!.id = 'changed-by-consumer'
    expect(JSON.stringify(renderResolvedScene(source))).toBe(original)
  })

  test.each([
    { family: 'flowchart', header: 'flowchart LR', nodes: 'A[First<br/>line] --> B[Second]' },
    { family: 'state', header: 'stateDiagram', nodes: 'state "First<br/>line" as A\n state "Second" as B\n A --> B' },
    { family: 'state', header: 'stateDiagram-v2', nodes: 'state "First<br/>line" as A\n state "Second" as B\n A --> B' },
  ])('keeps authored $header identity and deterministic JSON without DOM globals', ({ family, header, nodes }) => {
    expect(typeof document).toBe('undefined')
    expect(typeof DOMParser).toBe('undefined')
    const source = `${header}\n accTitle: Graph & notes\n accDescr: A says <ready>\n ${nodes}`
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok) throw new Error(`Expected a valid ${family}`)
    for (const style of [undefined, 'hand-drawn', 'excalidraw', 'pen-and-ink', 'watercolor']) {
      const options = { ...(style ? { style } : {}), seed: 7, compact: true, idPrefix: 'resolved-', font: 'Inter' }
      const result = renderResolvedScene(source, options)
      expect(result.family).toBe(family)
      expect(result.version).toBe(RESOLVED_SCENE_VERSION)
      expect(result.svg).toBe(renderMermaidSVG(source, options))
      expect(result).toEqual(JSON.parse(JSON.stringify(result)))
      expect(renderResolvedScene(source, options)).toEqual(result)
      expect(renderResolvedScene(parsed.value, options)).toEqual(result)
      const relation = result.parts.find(part => part.kind === 'connector')!
      expect(relation.node.kind === 'connector' && relation.node.endpoints).toMatchObject({ from: 'A', to: 'B' })
      expect(relation.primitives.some(primitive => primitive.kind === 'path' && primitive.marker)).toBe(true)
      const words = result.parts.flatMap(part => part.primitives).filter(primitive => primitive.kind === 'text').map(primitive => primitive.text)
      expect(words).toEqual(['First', 'line', 'Second'])
      expect(result.parts.every(part => part.kind !== 'document')).toBe(true)
    }
  })

  test('does not return clean Scene geometry in place of backend strokes', () => {
    const source = 'flowchart LR\nA-->B'
    const crisp = renderResolvedScene(source)
    const sketch = renderResolvedScene(source, { style: 'hand-drawn' })
    const paths = (scene: typeof crisp) => scene.parts.flatMap(part => part.primitives).filter(primitive => primitive.kind === 'path')
    expect(paths(sketch).length).toBeGreaterThan(paths(crisp).length)
    expect(paths(sketch).map(path => path.d)).not.toEqual(paths(crisp).map(path => path.d))
    expect(sketch.frame.some(primitive => primitive.paint.fill === sketch.colors.bg.toLowerCase())).toBe(true)
  })

  test('refuses live palettes and filters instead of returning incomplete artwork', () => {
    expect(() => renderResolvedScene('flowchart LR\nA-->B', { bg: 'var(--background)' })).toThrow(/Unresolved CSS|Unsupported color/)
    expect(() => renderResolvedScene('flowchart LR\nA-->B', { shadow: true })).toThrow(/part.*A.*filter/)
    const sankey = readFileSync(new URL('../../eval/layout-compare/fixtures/sankey-basic.mmd', import.meta.url), 'utf8')
    expect(() => renderResolvedScene(sankey)).toThrow(/part.*link.*paint server/)
  })
})

// An independent SVG witness exercises interacting presentation rules without
// relying on the current family writers to happen to emit those combinations.
const doc: SceneDoc = {
  family: 'flowchart', width: 120, height: 80, transparent: false,
  colors: { bg: '#ffffff', fg: '#000000' },
  parts: [{ id: 'owned-ink', kind: 'shape', role: 'node', geometry: { kind: 'rect', x: 0, y: 0, width: 20, height: 10 }, paint: {} }],
}
function resolve(svg: string) {
  return resolveSvgScene(svg, doc, scanSvgStartTags(svg).map(() => 0)).parts[0]!.primitives
}

describe('resolved SVG values', () => {
  test('refuses missing backend ownership instead of misclassifying a part as frame ink', () => {
    const capture = createScenePartCapture()
    capture.begin({ seed: 0 }, doc)
    expect(() => capture.finish('<svg><rect width="2" height="2" /></svg>')).toThrow(/owned-ink.*ownership/)
  })

  test('resolves tspan selectors and inheritance before projecting an independent text run', () => {
    const [run] = resolve(`<svg><style>text { fill: blue } tspan { stroke: red }</style>
      <g opacity="0.5"><text x="5" y="7" font-size="10" opacity="0.6" style="font-weight:bold">
        <tspan dy="1em" opacity="0.5" style="font-size:2em">Visible</tspan>
      </text></g></svg>`)
    expect(run).toMatchObject({ kind: 'text', text: 'Visible', x: 5, y: 27, fontSize: 20, fontWeight: 700,
      paint: { fill: '#0000ff', stroke: '#ff0000', opacity: 0.15 } })
  })

  test('retains visible descendants of hidden containers and computed custom-property aliases', () => {
    const primitives = resolve(`<svg style="--base:red;--alias:var(--base)">
      <g visibility="hidden"><rect width="2" height="2" />
        <rect visibility="visible" width="3" height="3" style="--base:blue;fill:var(--alias)" />
        <text visibility="hidden" style="fill:var(--alias)"><tspan visibility="visible">Shown</tspan><tspan>Hidden</tspan></text>
      </g></svg>`)
    expect(primitives).toHaveLength(2)
    expect(primitives[0]).toMatchObject({ kind: 'path', paint: { fill: '#ff0000' } })
    expect(primitives[1]).toMatchObject({ kind: 'text', text: 'Shown', paint: { fill: '#ff0000' } })
  })

  test('copies an omitted corner radius before clamping each rectangle axis', () => {
    // Chromium's own fill for width 20, height 30, rx 12 retains ry=12,
    // while limiting rx to 10. Copying the limited rx would change its ink.
    const [rounded] = resolve('<svg><rect width="20" height="30" rx="12" /></svg>')
    expect(rounded).toMatchObject({ kind: 'path', d: 'M10 0H10A10 12 0 0 1 20 12V18A10 12 0 0 1 10 30H10A10 12 0 0 1 0 18V12A10 12 0 0 1 10 0Z' })
  })

  test('keeps rem relative to the initial document font while em follows each element', () => {
    const [rect, text] = resolve('<svg font-size="20"><rect width="1rem" height="1em" /><text x="1rem" y="1em" font-size="10">Units</text></svg>')
    expect(rect).toMatchObject({ kind: 'path', d: 'M0 0h16v20h-16Z' })
    expect(text).toMatchObject({ kind: 'text', x: 16, y: 10, fontSize: 10 })
  })

  test('ignores unused definitions but attributes an unresolved marker style to the consuming part', () => {
    const unused = '<defs><marker id="unused"><path d="M0 0L2 2" stroke-width="calc(1px + 1em)" /></marker></defs>'
    expect(resolve(`<svg>${unused}<rect width="2" height="2" /></svg>`)).toHaveLength(1)
    expect(() => resolve(`<svg>${unused}<path d="M0 0L2 2" marker-end="url(#unused)" /></svg>`))
      .toThrow(/owned-ink.*Unsupported length/)
  })

  test('cascades stylesheet, inline and inherited values with alpha and transforms', () => {
    const primitives = resolve(`<svg><style>
      svg { --ink: #ff000080; font-family: 'Example Font', serif; }
      .shape { fill: var(--ink); stroke: blue; stroke-width: 4; }
      g .shape { stroke-width: 1.468125 !important; stroke-linejoin: bevel; }
      .shape:hover { fill: green; }
    </style><g opacity="50%" fill-opacity="40%" font-size="10" stroke-width="0.1em" transform="translate(10 20)">
      <rect class="shape" x="2" y="3" width="20" height="10" opacity="0.6" paint-order="stroke fill"
        style="stroke-width:9;stroke-dasharray:2 3;stroke-dashoffset:1" transform="scale(2)" />
      <g display="none"><rect width="1" height="1" /></g>
      <rect visibility="hidden" width="1" height="1" />
      <text x="5" y="7" dy="0.35em" font-size="20" font-weight="bold" font-style="italic"
        dominant-baseline="middle" textLength="30" lengthAdjust="spacingAndGlyphs">Hi &amp; bye</text>
    </g></svg>`)
    expect(primitives).toHaveLength(2)
    expect(primitives[0]).toMatchObject({
      kind: 'path', d: 'M2 3h20v10h-20Z', matrix: [2, 0, 0, 2, 10, 20],
      paint: { fill: '#ff0000', fillOpacity: 0.4 * 128 / 255, stroke: '#0000ff', strokeWidth: 1.46812, opacity: 0.3, lineJoin: 'bevel', dashArray: [2, 3], dashOffset: 1, paintOrder: 'stroke' },
    })
    expect(primitives[1]).toMatchObject({
      kind: 'text', text: 'Hi & bye', x: 5, y: 14, fontSize: 20,
      fontFamily: ['Example Font', 'serif'], fontWeight: 700, fontStyle: 'italic', baseline: 'middle',
      textLength: 30, lengthAdjust: 'spacingAndGlyphs', matrix: [1, 0, 0, 1, 10, 20], paint: { strokeWidth: 1 },
    })
  })

  test('expands start/end markers after their path and resolves tspan overrides', () => {
    const primitives = resolve(`<svg><defs><marker id="tip" orient="auto-start-reverse"
      markerUnits="strokeWidth" markerWidth="4" markerHeight="4" viewBox="0 0 4 4" refX="4" refY="2">
      <path d="M0 0L4 2L0 4Z" fill="red" />
    </marker></defs><g opacity="0.5"><line x1="10" y1="20" x2="30" y2="20" stroke-width="2"
      marker-start="url(#tip)" marker-end="url(#tip)" />
      <text x="5" y="7" font-size="10" fill="blue"><tspan dy="1em"><tspan>One</tspan></tspan><tspan x="8" dy="2em" fill="red">Two</tspan></text>
    </g></svg>`)
    expect(primitives).toHaveLength(5)
    expect(primitives[1]).toMatchObject({ marker: true, paint: { fill: '#ff0000', opacity: 0.5 } })
    expect(primitives[1]!.matrix[0]).toBeCloseTo(-2, 10)
    expect(primitives[1]!.matrix[4]).toBeCloseTo(18, 10)
    expect(primitives[1]!.matrix[5]).toBeCloseTo(24, 10)
    expect(primitives[2]).toMatchObject({ marker: true, matrix: [2, 0, 0, 2, 22, 16] })
    expect(primitives[3]).toMatchObject({ kind: 'text', text: 'One', x: 5, y: 17, paint: { fill: '#0000ff' } })
    expect(primitives[4]).toMatchObject({ kind: 'text', text: 'Two', x: 8, y: 27, paint: { fill: '#ff0000' } })
  })

  test('keeps diagonal marker rotation aligned with float-distance endpoint samples', () => {
    // Chromium SVGGeometryElement returns endpoint (572,306.8671569824219)
    // and the point 0.1 units before it (571.90625,306.832275390625).
    const primitives = resolve(`<svg><defs><marker id="tip" orient="auto"
      markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" viewBox="0 0 8 8" refX="0" refY="0">
      <path d="M0 0L8 4L0 8Z" />
    </marker></defs><polyline points="274,195.932846715 572,306.867153285" marker-end="url(#tip)" /></svg>`)
    const marker = primitives[1]!
    expect(marker).toMatchObject({ marker: true })
    const dx = 572 - 571.90625, dy = 306.8671569824219 - 306.832275390625
    const length = Math.hypot(dx, dy)
    expect(marker.matrix[0]).toBeCloseTo(dx / length, 12)
    expect(marker.matrix[1]).toBeCloseTo(dy / length, 12)
    expect(marker.matrix[2]).toBeCloseTo(-dy / length, 12)
    expect(marker.matrix[3]).toBeCloseTo(dx / length, 12)
  })

  test('samples a bent route\'s end marker along the whole route, as Chromium does', () => {
    // Chromium SVGGeometryElement measures this polyline as 259.9544677734375
    // long, and returns its end (733.739990234375,250.0500030517578) and the
    // point 0.1 units before it (733.6403198242188,250.05841064453125).
    const primitives = resolve(`<svg><defs><marker id="tip" orient="auto"
      markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" viewBox="0 0 8 8" refX="0" refY="0">
      <path d="M0 0L8 4L0 8Z" />
    </marker></defs><polyline points="474.630621141,250.866998717 588.89,260.5 609.79,260.5 733.74,250.05" marker-end="url(#tip)" /></svg>`)
    const marker = primitives[1]!
    const dx = 733.739990234375 - 733.6403198242188, dy = 250.0500030517578 - 250.05841064453125
    const length = Math.hypot(dx, dy)
    expect(marker.matrix[0]).toBeCloseTo(dx / length, 12)
    expect(marker.matrix[1]).toBeCloseTo(dy / length, 12)
  })

  test('matches Chromium marker orientation for nearly vertical fractional routes', () => {
    const primitives = resolve(`<svg><defs><marker id="tip" orient="auto-start-reverse">
      <path d="M0 0L12 5L0 10Z" />
    </marker></defs><path d="M145.066666667 186.1L145.067 191.1L160 191.1"
      stroke-width="2.6" marker-start="url(#tip)" /></svg>`)
    expect(primitives[1]!.matrix[0]).toBeCloseTo(0, 10)
    expect(primitives[1]!.matrix[1]).toBeCloseTo(-2.6, 10)
  })

  test.each([
    ['filter', '<g filter="url(#f)"><rect width="2" height="2" /></g>'],
    ['clip-path', '<rect width="2" height="2" clip-path="url(#c)" />'],
    ['mask', '<rect width="2" height="2" mask="url(#m)" />'],
    ['marker-mid', '<path d="M0 0L2 2L4 0" marker-mid="url(#m)" />'],
    ['paint server', '<rect width="2" height="2" fill="url(#gradient)" />'],
    ['image', '<image href="data:image/png;base64,AA==" />'],
    ['Non-finite', '<rect width="2" height="2" stroke-miterlimit="1e100" />'],
    ['Non-finite', '<g transform="scale(1e200)"><rect width="2" height="2" transform="scale(1e200)" /></g>'],
    ['Unsupported color', '<rect width="2" height="2" fill="color-mix(in srgb, red 0%, blue 0%)" />'],
  ])('names the owning part and refused %s feature', (feature, fragment) => {
    expect(() => resolve(`<svg>${fragment}</svg>`)).toThrow(new RegExp(`owned-ink.*${feature}`))
  })
})


test('unsupported resolved artwork exposes a stable code, part and feature', () => {
  try {
    renderResolvedScene('flowchart LR\n A --> B', { shadow: true })
    throw new Error('expected refusal')
  } catch (error) {
    expect(error).toMatchObject({ code: 'RESOLVED_SCENE_UNSUPPORTED_ARTWORK', partId: 'node:A', feature: 'filter' })
    expect((error as Error).message).toMatch(/part.*A.*filter/)
  }
})


test('gradient refusal carries the consuming part and paint-server feature', () => {
  const source = readFileSync(new URL('../../eval/layout-compare/fixtures/sankey-basic.mmd', import.meta.url), 'utf8')
  const ordinary = renderMermaidSVG(source)
  try { renderResolvedScene(source); throw new Error('expected gradient refusal') }
  catch (error) {
    expect(error).toMatchObject({ code: 'RESOLVED_SCENE_UNSUPPORTED_ARTWORK', feature: 'paint-server' })
    expect((error as {partId:string}).partId).toMatch(/link/)
    expect(renderMermaidSVG(source)).toBe(ordinary)
  }
})
