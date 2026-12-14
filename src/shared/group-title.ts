/**
 * Where an SVG plain group starts its title: one group-label inset in from
 * the frame's left edge, start-anchored, in the band across the frame's top.
 * A plain group is a frame drawn around its members: a Flowchart or
 * Swimlane subgraph, a State composite, a Class namespace, an Architecture
 * group, a Block composite and a Use Case system boundary or package (UML
 * puts a subject's name in its top-left corner and a package's name at its
 * tab).
 *
 * Containers whose title placement carries other meaning keep their own:
 * a Swimlane lane names its track in a header band down its side; a
 * Sequence combined fragment names its operator in a tab on its top-left
 * border; a C4 boundary aligns its title as the author asks.
 */
export function groupTitleStartX(frameX: number, style: { readonly groupLabelPaddingX: number }): number {
  return frameX + style.groupLabelPaddingX
}
