import type { MermaidGraph, MermaidSubgraph } from '../types.ts'
import { displayText } from '../multiline-utils.ts'
import { resolveLabelContent, type LabelContent } from '../shared/display-text.ts'

/** Read prose from the interpreted topology, including nested group titles,
 * as each label is drawn: its display text, with markdown and formatting
 * tags read rather than repeated. A node standing for a group (an edge to a
 * subgraph) is listed once, as the group. */
/** A graph label as the renderer draws it: its display reading, when the
 * parser kept one, else the label read for its formatting tags. */
export function shownGraphLabel(label: string, content?: LabelContent): string {
  return displayText(resolveLabelContent(label, content))
}

export function graphLabels(graph: MermaidGraph): Array<{ target: string; text: string }> {
  const shown = shownGraphLabel
  const groups = new Set<string>()
  const collect = (group: MermaidSubgraph): void => { groups.add(group.id); group.children.forEach(collect) }
  graph.subgraphs.forEach(collect)
  const labels = [...graph.nodes.values()].filter(node => !groups.has(node.id)).map(node => ({ target: node.id, text: node.label ? shown(node.label, node.labelContent) : node.id }))
  graph.edges.forEach((edge, index) => { if (edge.label) labels.push({ target: edge.id ?? `edge#${index}`, text: shown(edge.label, edge.labelContent) }) })
  const visit = (group: MermaidSubgraph): void => {
    labels.push({ target: group.id, text: group.label ? shown(group.label, group.labelContent) : group.id })
    group.children.forEach(visit)
  }
  graph.subgraphs.forEach(visit)
  return labels
}
