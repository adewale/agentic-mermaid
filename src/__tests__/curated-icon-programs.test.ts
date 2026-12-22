import { expect, test } from 'bun:test'
import { LOCAL_ICON_PROGRAMS, MDI_ICON_PROGRAMS, iconPathLiteral } from '../shared/curated-icon-programs.ts'
import { resolveMindmapIcon } from '../mindmap/icons.ts'
import { resolveArchitectureIcon } from '../architecture/icons.ts'
import { createPathBoundsRead, geometryBounds, visitTypedPathSegments } from '../scene/bounds.ts'

test('existing registry literals and their owned numeric commands retain source envelopes and character work', () => {
  for (const [name, programs] of Object.entries(LOCAL_ICON_PROGRAMS)) expect(resolveMindmapIcon(name)?.paths).toEqual(programs.map(iconPathLiteral))
  for (const [name, program] of Object.entries(MDI_ICON_PROGRAMS)) expect(resolveArchitectureIcon(name)?.path).toBe(iconPathLiteral(program))
  const paths = [...Object.values(LOCAL_ICON_PROGRAMS).flat(), ...Object.values(MDI_ICON_PROGRAMS)]
  for (const program of paths) {
    const literal = iconPathLiteral(program), reader = createPathBoundsRead()
    for (const event of program.events) expect(reader.command(event.command, event.args)).toBe(true)
    expect(reader.bounds).toEqual(geometryBounds({ kind: 'path', d: literal }))
    let sourceWork = 0
    expect(visitTypedPathSegments(literal, () => true, () => { sourceWork++; return true })).toBe(true)
    expect(program.events.reduce((count, event) => count + event.literal.length, program.tail.length)).toBe(sourceWork)
    expect(Object.isFrozen(program)).toBe(true)
    expect(program.events.every(event => Object.isFrozen(event) && Object.isFrozen(event.args))).toBe(true)
  }
  expect(resolveMindmapIcon('fa fa-book')?.paths).toEqual([
    'M3 5.5C6 4.5 9 4.8 12 6V20C9 18.8 6 18.5 3 19.5Z',
    'M21 5.5C18 4.5 15 4.8 12 6V20C15 18.8 18 18.5 21 19.5Z',
  ])
  expect(resolveMindmapIcon('book-open')?.paths).toBe(resolveMindmapIcon('book')?.paths)
  expect(resolveMindmapIcon('skull-outline')?.paths).toBe(resolveMindmapIcon('skull')?.paths)
  expect(resolveArchitectureIcon('logos:aws')?.canonicalName).toBe('mdi:cloud')
  expect(resolveMindmapIcon('fa:user')).toBeNull()
})

import { resolveMindmapIconArtwork } from '../mindmap/icons.ts'
import { isKnownIconNode, isUnknownIconNode, renderKnownIconNode, renderNode } from '../renderer.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { parseMermaid } from '../parser.ts'
import { resolveRenderStyle } from '../styles.ts'
import { writtenMarks } from '../scene/marks.ts'
import type { GraphKnownIconArtworkRecipe, GraphKnownIconNodeFactory } from '../scene/drawing.ts'
import type { PositionedNode } from '../types.ts'
import type { SceneNode } from '../scene/ir.ts'
import { semanticChildId } from '../scene/identity.ts'
import { escapeAttr } from '../multiline-utils.ts'

import { semanticPathData } from '../basalt/svg/semantic-path.ts'
const sourcePathShape: GraphKnownIconNodeFactory<SceneNode, PositionedNode>['path'] = (marks, _reference, fields) => {
  const program = fields.geometry
  return marks.shape({ ...fields, geometry: program.kind === 'document-stack-paths' ? { kind: 'compound', children: program.sheets.map(sheet => ({ kind: 'path' as const, d: semanticPathData(sheet) })) } : { kind: 'path', d: semanticPathData(program) } })
}

test('actual known-icon source producer preserves body, artwork pose, child identities and label order', () => {
  const style = resolveRenderStyle({}), colors = { bg: '#fff', fg: '#111' }
  for (const [icon, form] of [['fa fa-book', 'circle'], ['book-open', 'rounded'], ['skull-outline', 'square'], ['mdi:cloud', 'square'], ['logos:aws-lambda', 'circle']] as const) {
    const graph = layoutGraphSync(parseMermaid(`flowchart LR\nA[Start] --> B@{ icon: "${icon}", form: "${form}", label: "Read the docs" }`)), node = graph.nodes.find(node => node.id === 'B')!
    let actual: GraphKnownIconArtworkRecipe | undefined
    const factory: GraphKnownIconNodeFactory<SceneNode, PositionedNode> = {
      frame: node => node,
      body: (marks, _reference, fields) => marks.shape(fields), path: sourcePathShape,
      artwork(marks, _reference, recipe, source, groupSource) {
        actual = recipe
        const open = `<g class="flowchart-icon" data-icon="${escapeAttr(recipe.icon)}" transform="translate(${recipe.x} ${recipe.y}) scale(${recipe.scale})">`
        const drawn = source<SceneNode, string>({
          shape(fields) { return marks.shape({ ...fields, geometry: { kind: 'path', d: iconPathLiteral(fields.geometry.d) } }) },
          group(fields) { return marks.group(fields) },
        }, open, '</g>')
        if (drawn.kind !== 'group') throw new Error('Missing actual artwork group')
        const normalized: Record<PropertyKey, unknown> = {}
        groupSource(drawn.open, drawn.close, drawn.children, (key, value) => { normalized[key] = value })
        expect<unknown>(normalized).toEqual(drawn)
        return drawn
      },
    }
    expect(isKnownIconNode(node)).toBe(true)
    expect(isUnknownIconNode(node)).toBe(false)
    const numeric = renderKnownIconNode(writtenMarks, factory, node, node, style, colors, true)
    expect(numeric).toEqual(renderNode(writtenMarks, node, 'Inter', style, colors, true))
    if (!actual) throw new Error('Artwork producer was not called')
    const source = resolveMindmapIconArtwork(icon)!
    expect(actual.programs).toEqual(source.programs)
    expect(actual.children).toEqual(source.programs.map((_path, index) => ({ id: semanticChildId(`node:${node.id}:icon`, 'path', index), role: 'icon' })))
  }
  const unknown = layoutGraphSync(parseMermaid('flowchart TD\nA@{ icon: "fa:user", form: "square", label: "Unregistered" }')).nodes[0]!
  expect(isKnownIconNode(unknown)).toBe(false)
  expect(isUnknownIconNode(unknown)).toBe(true)
  expect(() => renderKnownIconNode(writtenMarks, { frame: () => unknown, path: sourcePathShape, body: () => { throw new Error('unreachable') }, artwork: () => { throw new Error('unreachable') } }, unknown, unknown, style, colors, true)).toThrow('Known icon source requires')
})

import { writeCertifiedColdRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { readConstructedGraphPaintInputs } from '../basalt/svg/graph-document.ts'
import { readWrittenGraphPath } from '../basalt/svg/paint-path.ts'
import { renderMermaidSVG } from '../index.ts'
import { paintPathRings } from '../scene/paint-certification.ts'
import type { TypedPathSegment } from '../scene/bounds.ts'

test('known artwork in actual final SVG retains literal paths, source viewport and original bounded path reads', () => {
  const names = ['book', 'book-open', 'skull', 'skull-outline', ...Object.keys(MDI_ICON_PROGRAMS).map(name => `mdi:${name}`), 'logos:aws-lambda']
  for (const name of names) {
    const source = `flowchart LR\nA[Start] --> B@{ icon: "${name}", form: "circle", label: "Read the docs" }`
    const output = writeCertifiedColdRouteGraphSvg(source, {}, {}).output
    expect(output.svg).toBe(renderMermaidSVG(source))
    const binding = readConstructedGraphPaintInputs(output)
    expect(binding.creation.uncertain).toBe(false)
    const glyphs = output.surfaces.flatMap((surface, index) => surface.geometry.kind === 'curated-icon' ? [{ surface, index }] : [])
    const programs = resolveMindmapIconArtwork(name)!.programs
    expect(glyphs.length).toBe(programs.length)
    for (const [at, { surface, index }] of glyphs.entries()) {
      expect(surface.geometry.kind).toBe('curated-icon')
      const d = surface.pathData!
      expect(d).toBe(iconPathLiteral(programs[at]!))
      const read = readWrittenGraphPath(output, index)
      expect(read.signature).toBe(d)
      expect(read.moveCount).toBe((d.match(/[Mm]/g) ?? []).length)
      for (const limit of [0, 1, Math.floor(d.length / 2), d.length - 1, d.length, d.length + 1]) {
        for (const stop of [false, true]) {
          const run = (owned: boolean) => {
            let operations = 0
            const parts: TypedPathSegment[] = [], work = () => ++operations <= limit
            const visit = (part: TypedPathSegment) => { parts.push(part); return !stop }
            return { complete: owned ? read.segments(visit, work) : visitTypedPathSegments(d, visit, work), parts, operations }
          }
          expect(run(true)).toEqual(run(false))
        }
        for (const refine of [false, true]) {
          const run = (owned: boolean) => { let operations = 0; const result = paintPathRings(owned ? read : { kind: 'legacy', d }, () => ++operations <= limit, () => refine); return { result, operations } }
          expect(run(true)).toEqual(run(false))
        }
      }
      expect(() => readWrittenGraphPath({ ...output }, index)).toThrow('authentic')
    }
    const icons = output.emission.tape.filter(event => event.kind === 'open' && event.wrapper.presentation.kind === 'icon')
    expect(icons.length).toBe(1)
    const icon = icons[0]!
    if (icon.kind !== 'open') throw new Error('Expected actual icon wrapper')
    expect(icon.wrapper.publicIdentity).toBeUndefined()
    expect(icon.wrapper.presentation.icon?.source).toBe(name)
    expect(Object.isFrozen(programs[0]!.events)).toBe(true)
  }
  const source = 'flowchart TD\nA@{ icon: "fa:user", form: "square", label: "Unknown fallback" }'
  const fallback = writeCertifiedColdRouteGraphSvg(source, {}, {}).output
  expect(fallback.svg).toBe(renderMermaidSVG(source))
  expect(fallback.surfaces.some(surface => surface.geometry.kind === 'curated-icon')).toBe(false)
  const diamond = 'flowchart LR\nA@{ shape: diamond, icon: "book", form: "square", label: "Mixed" }'
  expect(writeCertifiedColdRouteGraphSvg(diamond, {}, {}).output.svg).toBe(renderMermaidSVG(diamond))
})

test('known media keeps original grouped/top-label/transformed text and explicit body source policy', () => {
  for (const form of ['square', 'rounded', 'circle']) for (const pos of ['t', 'b']) {
    const source = `---\ntitle: Original icon title\n---\nflowchart TD\nsubgraph P[Actual grouped artwork]\nA@{ icon: "fa&<book fa-book", form: "${form}", label: "Read<br/>Actual docs", pos: "${pos}", h: 72 }\nend\nA --> B[Done]`
    const options = { style: { roles: { node: { textTransform: 'uppercase' as const, fontSize: 17 }, group: { cornerRadius: 7 } } } }
    const output = writeCertifiedColdRouteGraphSvg(source, options, {}).output
    expect(output.svg).toBe(renderMermaidSVG(source, options))
    expect(output.svg).toContain('data-icon="fa&amp;&lt;book fa-book"')
    expect(output.surfaces.filter(surface => surface.geometry.kind === 'curated-icon')).toHaveLength(2)
    expect(readConstructedGraphPaintInputs(output).creation.uncertain).toBe(false)
    expect(output.viewport.sourcePolicy).toBeDefined()
  }
  for (const source of [
    'flowchart LR\nA@{ shape: diamond, icon: "book", label: "Mixed" }',
  ]) expect(writeCertifiedColdRouteGraphSvg(source, {}, {}).output.svg).toBe(renderMermaidSVG(source))
  const ignoredImage = 'flowchart LR\nA@{ icon: "book", img: "https://example.test/image.svg", label: "Mixed" }'
  expect(writeCertifiedColdRouteGraphSvg(ignoredImage, {}, {}).output.svg).toBe(renderMermaidSVG(ignoredImage))
})

import { withRouteGraphProducer } from '../basalt/graph/produce.ts'
import { recordRouteGraphDocument } from '../basalt/svg/graph-connectors.ts'
import { writeFinalGraphSvg } from '../basalt/svg/graph-document.ts'
import { rectangleFromSize } from '../shared/rectangle.ts'

test('genuine known-icon custody refuses authored getters without invoking them and invalidates borrowed pose reads', () => {
  const source = 'flowchart LR\nA --> B@{ icon: "book", form: "circle", label: "Actual docs" }'
  withRouteGraphProducer(source, {}, {}, producer => {
    const produced = producer.read(producer.produce()), state = produced.state, node = state.nodes.find(node => node.source.id === 'B')!
    const original = Object.getOwnPropertyDescriptor(node.source, 'icon'), revision = state.geometry.revision
    let calls = 0
    Object.defineProperty(node.source, 'icon', { configurable: true, enumerable: true, get() { calls++; return 'book' } })
    expect(() => recordRouteGraphDocument(state, produced.canvas, produced.request)).toThrow()
    expect(calls).toBe(0)
    expect(state.geometry.revision).toBe(revision)
    if (original) Object.defineProperty(node.source, 'icon', original)
    else Reflect.deleteProperty(node.source, 'icon')
    const recorded = recordRouteGraphDocument(state, produced.canvas, produced.request), output = writeFinalGraphSvg(recorded)
    const index = output.surfaces.findIndex(surface => surface.geometry.kind === 'curated-icon')
    if (index < 0) throw new Error('Expected actual bound glyph occurrence')
    const read = readWrittenGraphPath(output, index), glyph = recorded.surfaces.find(surface => surface.kind === 'curated-icon')
    if (!glyph || glyph.kind !== 'curated-icon') throw new Error('Expected actual source pose')
    const b = state.geometry.boxes, at = glyph.pose, owner = b.owner[at]!
    const prior = { x: b.x[at]!, y: b.y[at]!, width: b.width[at]!, height: b.height[at]! }, checkpoint = state.checkpoint()
    state.geometry.setBox(at, { owner, role: 'region', ...rectangleFromSize(prior.x + 1, prior.y, prior.width, prior.height) })
    expect(() => read.segments(() => true, () => true)).toThrow()
    expect(() => readConstructedGraphPaintInputs(output)).toThrow()
    state.rollback(checkpoint)
    expect(b.x[at]).toBe(prior.x)
    expect(() => read.segments(() => true, () => true)).toThrow()
    expect(calls).toBe(0)
  })
})

import { writeCertifiedColdRouteGraphSvg } from '../basalt/graph/candidate.ts'
import { readConstructedGraphPaintInputs } from '../basalt/svg/graph-document.ts'
import { readWrittenGraphPath } from '../basalt/svg/paint-path.ts'
import { renderMermaidSVG } from '../index.ts'
import { paintPathRings } from '../scene/paint-certification.ts'
import type { TypedPathSegment } from '../scene/bounds.ts'

test('known artwork in actual final SVG retains literal paths, source viewport and original bounded path reads', () => {
  const names = ['book', 'book-open', 'skull', 'skull-outline', ...Object.keys(MDI_ICON_PROGRAMS).map(name => `mdi:${name}`), 'logos:aws-lambda']
  for (const name of names) {
    const source = `flowchart LR\nA[Start] --> B@{ icon: "${name}", form: "circle", label: "Read the docs" }`
    const output = writeCertifiedColdRouteGraphSvg(source, {}, {}).output
    expect(output.svg).toBe(renderMermaidSVG(source))
    const binding = readConstructedGraphPaintInputs(output)
    expect(binding.creation.uncertain).toBe(false)
    const glyphs = output.surfaces.flatMap((surface, index) => surface.geometry.kind === 'curated-icon' ? [{ surface, index }] : [])
    const programs = resolveMindmapIconArtwork(name)!.programs
    expect(glyphs.length).toBe(programs.length)
    for (const [at, { surface, index }] of glyphs.entries()) {
      expect(surface.geometry.kind).toBe('curated-icon')
      const d = surface.pathData!
      expect(d).toBe(iconPathLiteral(programs[at]!))
      const read = readWrittenGraphPath(output, index)
      expect(read.signature).toBe(d)
      expect(read.moveCount).toBe((d.match(/[Mm]/g) ?? []).length)
      for (const limit of [0, 1, Math.floor(d.length / 2), d.length - 1, d.length, d.length + 1]) {
        for (const stop of [false, true]) {
          const run = (owned: boolean) => {
            let operations = 0
            const parts: TypedPathSegment[] = [], work = () => ++operations <= limit
            const visit = (part: TypedPathSegment) => { parts.push(part); return !stop }
            return { complete: owned ? read.segments(visit, work) : visitTypedPathSegments(d, visit, work), parts, operations }
          }
          expect(run(true)).toEqual(run(false))
        }
        for (const refine of [false, true]) {
          const run = (owned: boolean) => { let operations = 0; const result = paintPathRings(owned ? read : { kind: 'legacy', d }, () => ++operations <= limit, () => refine); return { result, operations } }
          expect(run(true)).toEqual(run(false))
        }
      }
      expect(() => readWrittenGraphPath({ ...output }, index)).toThrow('authentic')
    }
    const icons = output.emission.tape.filter(event => event.kind === 'open' && event.wrapper.presentation.kind === 'icon')
    expect(icons.length).toBe(1)
    const icon = icons[0]!
    if (icon.kind !== 'open') throw new Error('Expected actual icon wrapper')
    expect(icon.wrapper.publicIdentity).toBeUndefined()
    expect(icon.wrapper.presentation.icon?.source).toBe(name)
    expect(Object.isFrozen(programs[0]!.events)).toBe(true)
  }
  const source = 'flowchart TD\nA@{ icon: "fa:user", form: "square", label: "Unknown fallback" }'
  const fallback = writeCertifiedColdRouteGraphSvg(source, {}, {}).output
  expect(fallback.svg).toBe(renderMermaidSVG(source))
  expect(fallback.surfaces.some(surface => surface.geometry.kind === 'curated-icon')).toBe(false)
  expect(() => writeCertifiedColdRouteGraphSvg('flowchart LR\nA@{ shape: diamond, icon: "book", form: "square", label: "Mixed" }', {}, {})).toThrow()
})

test('known media keeps original grouped/top-label/transformed text source policy and refuses unrelated media', () => {
  for (const form of ['square', 'rounded', 'circle']) for (const pos of ['t', 'b']) {
    const source = `---\ntitle: Original icon title\n---\nflowchart TD\nsubgraph P[Actual grouped artwork]\nA@{ icon: "fa&<book fa-book", form: "${form}", label: "Read<br/>Actual docs", pos: "${pos}", h: 72 }\nend\nA --> B[Done]`
    const options = { style: { roles: { node: { textTransform: 'uppercase' as const, fontSize: 17 }, group: { cornerRadius: 7 } } } }
    const output = writeCertifiedColdRouteGraphSvg(source, options, {}).output
    expect(output.svg).toBe(renderMermaidSVG(source, options))
    expect(output.svg).toContain('data-icon="fa&amp;&lt;book fa-book"')
    expect(output.surfaces.filter(surface => surface.geometry.kind === 'curated-icon')).toHaveLength(2)
    expect(readConstructedGraphPaintInputs(output).creation.uncertain).toBe(false)
    expect(output.viewport.sourcePolicy).toBeDefined()
  }
  for (const source of [
    'flowchart LR\nA@{ shape: diamond, icon: "book", label: "Mixed" }',
    'flowchart LR\nA@{ icon: "book", img: "https://example.test/image.svg", label: "Mixed" }',
  ]) expect(() => writeCertifiedColdRouteGraphSvg(source, {}, {})).toThrow()
})
