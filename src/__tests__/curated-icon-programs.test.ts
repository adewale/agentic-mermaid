import { expect, test } from 'bun:test'
import { iconPathLiteral } from '../shared/curated-icon-programs.ts'
import { resolveMindmapIcon, resolveMindmapIconArtwork } from '../mindmap/icons.ts'
import { architectureIconManifest, resolveArchitectureIcon } from '../architecture/icons.ts'
import { createPathBoundsRead, geometryBounds, visitTypedPathSegments } from '../scene/bounds.ts'

test('existing registry literals and their owned numeric commands retain source envelopes and character work', () => {
  const names = ['book', 'skull', ...architectureIconManifest().map(icon => icon.canonicalName)]
  for (const name of names) {
    const artwork = resolveMindmapIconArtwork(name)!
    expect(artwork.programs.map(iconPathLiteral)).toEqual([...artwork.glyph.paths])
    expect(resolveMindmapIconArtwork(name)!.programs.every((program, index) => program === artwork.programs[index])).toBe(true)
  }
  for (const icon of architectureIconManifest()) expect(resolveMindmapIconArtwork(icon.canonicalName)!.glyph.paths).toEqual([icon.path])
  const paths = names.flatMap(name => resolveMindmapIconArtwork(name)!.programs)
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

import { readWrittenGraphPath } from '../basalt/svg/paint-path.ts'
import { renderMermaidSVG } from '../index.ts'
import { paintPathRings } from '../scene/paint-certification.ts'
import type { TypedPathSegment } from '../scene/bounds.ts'

test('known artwork in actual final SVG retains literal paths, source viewport and original bounded path reads', () => {
  const names = ['book', 'book-open', 'skull', 'skull-outline', ...architectureIconManifest().map(icon => icon.canonicalName), 'logos:aws-lambda']
  for (const name of names) {
    const source = `flowchart LR\nA[Start] --> B@{ icon: "${name}", form: "circle", label: "Read the docs" }`
    const output = writeCertifiedColdRouteGraphSvg(source, {}, {}).output
    expect(output.svg).toBe(renderMermaidSVG(source))
    const binding = output.inputs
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
    expect(output.inputs.creation.uncertain).toBe(false)
    expect(output.viewport.sourcePolicy).toBeDefined()
  }
  for (const source of [
    'flowchart LR\nA@{ shape: diamond, icon: "book", label: "Mixed" }',
  ]) expect(writeCertifiedColdRouteGraphSvg(source, {}, {}).output.svg).toBe(renderMermaidSVG(source))
  const ignoredImage = 'flowchart LR\nA@{ icon: "book", img: "https://example.test/image.svg", label: "Mixed" }'
  expect(writeCertifiedColdRouteGraphSvg(ignoredImage, {}, {}).output.svg).toBe(renderMermaidSVG(ignoredImage))
})
