import { displayText, normalizeMarkdownEmphasis } from '../multiline-utils.ts'
import { prepareDisplayText } from '../shared/display-text.ts'
import { generatedIds } from '../shared/generated-identity.ts'
import type { LabelPunctuation } from '../shared/label-punctuation.ts'
import { checkedAuthoredStyle, parseStyleProps } from '../shared/style-props.ts'
import type { MermaidGraph, MermaidNode, MermaidSubgraph } from '../types.ts'
import { Arrow } from './grammar/types.ts'
import type { UsecaseBody, UsecaseNode } from './types.ts'

// The grammar already split declarations and unescaped their value commas.
// Re-escape those commas before using the shared property-list reader.
const styleProps = (values: readonly string[]) => parseStyleProps(values.map(value => value.replaceAll(',', '\\,')).join(','))

/** A markdown string ("`…`") formats its `**bold**`, `*italic*` and
 * `~~strike~~`; its display reads them as formatting tags. Other strings show
 * every character. The label itself keeps the text as authored. */
const displayed = (value: string, labelType: string = 'text') => labelType === 'markdown' ? normalizeMarkdownEmphasis(value) : value
const content = (value: string, labelType: string = 'text', shown = displayed(value, labelType)) => ({ value, prepared: prepareDisplayText(shown, labelType === 'markdown' ? 'formatted' : 'literal') })
/** A Use Case label as drawn: a markdown string with its emphasis read as
 * formatting, any other string every character as written. */
export const usecaseDisplayText = (value: string, labelType: string = 'text') => displayText(displayed(value, labelType), labelType === 'markdown' ? 'formatted' : 'literal')
/** The node's text: its stereotype line, then its label (as displayed when
 * `display` is set). */
export const usecaseNodeLabel = (node: UsecaseNode, display = false, icon = '') => `${node.stereotype ? `<<${node.stereotype}>>\n` : ''}${icon}${display ? displayed(node.label, node.labelType) : node.label}`
export function usecaseJsonLabel(node: UsecaseBody['jsonNodes'][number]): string {
  const order = new Map(node.propertyOrder),
    keys = order.get('') ?? Object.keys(node.value)
  return [node.id, ...keys.map(key => `${key}: ${JSON.stringify(node.value[key])}`)].join('\n')
}
/** The graph a Use Case diagram lays out as. A terminal, which draws an
 * actor as a plain box, passes its punctuation: the actor's kind is then a
 * renderer-added keyword line (`<<actor>>`), and its icon is named before
 * the label (`[icon] label`), as every terminal family writes them. */
export function projectUsecaseGraph(body: UsecaseBody, terminal?: LabelPunctuation): MermaidGraph {
  const nodes = new Map<string, MermaidNode>(),
    styles = new Map<string, Record<string, string>>(),
    assignments = new Map<string, string>()
  for (const node of body.nodes) {
    const kind = terminal && node.kind === 'actor' ? `${terminal.keyword('actor')}\n` : '', icon = terminal && node.kind === 'actor' && node.icon ? `[${node.icon}] ` : ''
    const label = `${kind}${usecaseNodeLabel(node, false, icon)}`
    nodes.set(node.id, { id: node.id, label, labelContent: content(label, node.labelType, `${kind}${usecaseNodeLabel(node, true, icon)}`), shape: node.kind === 'usecase' && node.shape === 'ellipse' ? 'ellipse' : 'rectangle' })
    styles.set(node.id, checkedAuthoredStyle(styleProps(node.styles), `style ${node.id}`))
    assignments.set(node.id, node.classes.join(' '))
  }
  for (const node of body.jsonNodes) {
    const label = usecaseJsonLabel(node)
    nodes.set(node.id, { id: node.id, label, shape: 'rectangle', labelContent: content(label) })
    styles.set(node.id, checkedAuthoredStyle(styleProps(node.styles), `style ${node.id}`))
    assignments.set(node.id, node.classes.join(' '))
  }
  const allocate = generatedIds([...nodes.keys(), ...body.boundaries.map(node => node.id), ...body.relationships.map(edge => edge.id)])
  const subgraphs: MermaidSubgraph[] = body.boundaries.map(boundary => ({ id: boundary.id, label: boundary.label, labelContent: content(boundary.label, boundary.labelType), nodeIds: body.nodes.filter(node => node.parentId === boundary.id).map(node => node.id), children: [] }))
  // As in Mermaid, `classDef default` comes before the own classes of every
  // element. Nodes and notes take it as graph nodes do; boundaries and links,
  // which other graphs leave out, are given the class here.
  const defaults = body.classDefs.some(cls => cls.id === 'default') ? ['default'] : []
  for (const boundary of body.boundaries) {
    styles.set(boundary.id, checkedAuthoredStyle(styleProps(boundary.styles), `style ${boundary.id}`))
    assignments.set(boundary.id, [...defaults, ...boundary.classes].join(' '))
  }
  const edges: MermaidGraph['edges'] = body.relationships.map(edge => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.type === 'include' || edge.type === 'extend' ? `<<${edge.type}>>` : edge.label,
    style: edge.type === 'include' || edge.type === 'extend' ? 'dotted' : 'solid',
    hasArrowStart: ([Arrow.BACK_ARROW, Arrow.CIRCLE_ARROW_REVERSED, Arrow.CROSS_ARROW_REVERSED] as readonly number[]).includes(edge.arrowType),
    hasArrowEnd: edge.arrowType !== Arrow.LINE_SOLID && !([Arrow.BACK_ARROW, Arrow.CIRCLE_ARROW_REVERSED, Arrow.CROSS_ARROW_REVERSED] as readonly number[]).includes(edge.arrowType),
    ...(edge.arrowType === Arrow.CIRCLE_ARROW || edge.arrowType === Arrow.CIRCLE_ARROW_REVERSED ? ({ startMarker: 'circle', endMarker: 'circle' } as const) : edge.arrowType === Arrow.CROSS_ARROW || edge.arrowType === Arrow.CROSS_ARROW_REVERSED ? ({ startMarker: 'cross', endMarker: 'cross' } as const) : {}),
    length: edge.minlen,
    animate: edge.animate,
    animation: edge.animation,
    ...(edge.label !== undefined ? { labelContent: content(edge.type === 'include' || edge.type === 'extend' ? `<<${edge.type}>>` : edge.label, edge.labelType) } : {}),
  }))
  const linkStyles = new Map<number | 'default', Record<string, string>>()
  for (const [index, edge] of body.relationships.entries()) {
    linkStyles.set(index, checkedAuthoredStyle(styleProps(edge.styles), `style ${edge.id}`))
    assignments.set(edge.id, [...defaults, ...edge.classes].join(' '))
  }
  for (const note of body.notes) {
    if (nodes.has(note.id) || subgraphs.some(group => group.id === note.id)) throw new Error(`UseCase note identity ${note.id} collides with an authored node`)
    nodes.set(note.id, { id: note.id, label: note.label, shape: 'state-note', labelContent: content(note.label, note.labelType) })
    const id = allocate(`${note.id}:link`, ['note-link', note.id])
    assignments.set(id, defaults.join(' '))
    edges.push({ id, source: note.target, target: note.id, style: 'dotted', hasArrowStart: false, hasArrowEnd: false })
  }
  const styled = [...body.nodes, ...body.jsonNodes, ...body.boundaries, ...body.relationships]
  return { direction: body.direction, nodes, edges, subgraphs, classDefs: new Map(body.classDefs.map(cls => [cls.id, checkedAuthoredStyle(styleProps(cls.styles), `classDef ${cls.id}`, () => styled.some(item => cls.id === 'default' || item.classes.includes(cls.id)))])), classAssignments: assignments, nodeStyles: styles, linkStyles }
}
