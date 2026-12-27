import { drawnStateNoteLeader } from '../../state-note-connector.ts'
import type { Point, PositionedGroup, PositionedNode, PositionedStateNote } from '../../types.ts'

/** The leader a placed note should carry, stated over projected records:
 * anchored on the node, else the frame (at any depth), that the note targets,
 * and dropped by the shared leader predicate when it would cross any other
 * node, frame or note. Absent anchors draw no leader. */
export function expectedNoteLeader(graph: { nodes: readonly PositionedNode[]; groups: readonly PositionedGroup[]; notes: readonly PositionedStateNote[] }, note: PositionedStateNote): Point[] | undefined {
  const frames: PositionedGroup[] = []
  const flatten = (groups: readonly PositionedGroup[]): void => { for (const group of groups) { frames.push(group); flatten(group.children) } }
  flatten(graph.groups)
  const anchor = graph.nodes.find(node => node.id === note.target) ?? frames.find(group => group.id === note.target)
  if (!anchor) return undefined
  return drawnStateNoteLeader(note, anchor, visit => {
    for (const box of [...graph.nodes, ...frames, ...graph.notes]) if (box !== note && box.id !== note.target) visit(box)
  })
}
