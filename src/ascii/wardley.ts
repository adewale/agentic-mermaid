import type { AsciiContext } from '../agent/families.ts'
import { parseWardleyBody } from '../wardley/body.ts'
import { TerminalDocument } from './terminal-document.ts'
import { terminalArtifact } from './terminal-artifact.ts'
import { wrapText } from './wrap.ts'

/** A percentage at twelve significant digits: the map stores fractions times
 * 100, whose float noise (0.55 -> 55.00000000000001) is not the author's. */
const pct = (value: number): string => `${Number(value.toPrecision(12))}%`

/** A component's visibility and evolution. The map refuses a component
 * without both (WardleyBuilder.build), as the SVG does, so the typed node's
 * optional coordinates are always present here; one that were missing would
 * be omitted, never printed as "undefined%". */
const placement = (node: { x?: number; y?: number }): string => {
  const parts = [node.y === undefined ? '' : `visibility ${pct(node.y)}`, node.x === undefined ? '' : `evolution ${pct(node.x)}`].filter(Boolean)
  return parts.length ? ` [${parts.join(', ')}]` : ''
}

export function renderWardleyTerminal(ctx: AsciiContext) {
  const body = parseWardleyBody(ctx.source.authoredFamilyBody ?? ctx.source.familyBody), document = new TerminalDocument()
  document.report({ code: 'TERMINAL_FAMILY_PROJECTION', feature: 'wardley.coordinates', message: 'The map is projected as component coordinates, pipeline memberships and dependencies. Visibility and evolution percentages are retained.' })
  const line = (text: string, id: string, kind: 'node' | 'edge' | 'label' = 'label') => { for (const part of wrapText(text, ctx.options.targetWidth)) document.line([{ text: part, role: 'text', owner: { id, kind } }]) }
  if (body.title ?? ctx.config.title) line(body.title ?? ctx.config.title!, 'title')
  line(`Evolution: ${(body.axes.stages ?? ['Genesis', 'Custom built', 'Product', 'Commodity']).map((stage, index) => stage + (body.axes.stageBoundaries?.[index] === undefined ? '' : ` <= ${pct(body.axes.stageBoundaries[index]! * 100)}`)).join(' | ')}`, 'axis:evolution')
  if (body.size) line(`Plot size: ${body.size.width} x ${body.size.height}`, 'plot:size')
  for (const node of body.nodes) line(`${node.label}${placement(node)}${node.inertia ? ' (inertia)' : ''}${node.sourceStrategy ? ` (${node.sourceStrategy})` : ''}`, node.id, 'node')
  for (const pipeline of body.pipelines) line(`Pipeline ${pipeline.nodeId}: ${pipeline.componentIds.join(', ')}`, `pipeline:${pipeline.nodeId}`)
  body.links.forEach((link, index) => line(`${link.source} ${link.flow === 'bidirectional' ? '<->' : link.flow === 'backward' ? '<-' : link.flow === 'forward' ? '->' : '--'} ${link.target}${link.dashed ? ' (dashed)' : ''}${link.label === undefined ? '' : `: ${link.label}`}`, `dependency:${index}`, 'edge'))
  body.trends.forEach((trend, index) => line(`Evolve ${trend.nodeId} -> ${pct(trend.targetX)} evolution`, `evolve:${index}`, 'edge'))
  body.notes.forEach((note, index) => line(`Note [${pct(note.y)}, ${pct(note.x)}]: ${note.text}`, `note:${index}`))
  body.annotations.forEach((annotation, index) => line(`[${annotation.number}] ${annotation.text ?? ''} @ ${annotation.coordinates.map(at => `${pct(at.y)}, ${pct(at.x)}`).join('; ')}`, `annotation:${index}`))
  if (body.annotationsBox) line(`Annotation legend [${pct(body.annotationsBox.y)}, ${pct(body.annotationsBox.x)}]`, 'annotations-box')
  body.accelerators.forEach((force, index) => line(`Accelerator ${force.name} [${pct(force.y)}, ${pct(force.x)}]`, `accelerator:${index}`))
  body.deaccelerators.forEach((force, index) => line(`Deaccelerator ${force.name} [${pct(force.y)}, ${pct(force.x)}]`, `deaccelerator:${index}`))
  return terminalArtifact(document, { colorMode: ctx.colorMode, theme: ctx.theme })
}
