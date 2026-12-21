import { placeStateNoteGeometry, type StateNotePlacementAccess } from '../../../layout/state-note-seats.ts'
import { labelRectangle } from '../../../shared/edge-label-geometry.ts'
import { drawnStateNoteLeader } from '../../../state-note-connector.ts'
import { readRouteLayoutInputs, type RouteStorage } from './model.ts'
import { translateRouteRows } from './origin.ts'

/** Stage19 over actual current numeric rows. This independently exercises the
 * final placement behavior; sequential stage19 qualification still requires
 * stages1–18. No legacy positioned output is candidate input. */
export function placeRouteStateNotes(state: RouteStorage, layoutPadding: number, noteGap: number): readonly number[] {
  readRouteLayoutInputs(state)
  if (!state.graph.stateNotes?.length) return []
  if (state.notes.length) throw new Error('State notes are already placed in this request')
  const groups: number[] = []
  const flatten = (at: number): void => { groups.push(at); for (const child of state.groups[at]!.children) flatten(child) }
  for (const root of state.groupRoots) flatten(root)
  const nodes = state.nodes.map((_, at) => at), edges = state.edges.map((_, at) => at), bySource = new Map<number, number>()
  const access: StateNotePlacementAccess = {
    nodes, groups, edges,
    nodeId: at => state.nodes[at]!.source.id,
    groupId: at => state.groups[at]!.source.id,
    nodeBox: at => state.box(state.nodes[at]!.box),
    groupBox: at => ({ ...state.box(state.groups[at]!.box), headerHeight: state.groups[at]!.headerHeight }),
    edgeVisible: at => state.edges[at]!.presentation.style !== 'invisible',
    edgePointCount: at => state.geometry.paths.pointCount[state.edges[at]!.path]!,
    edgePoint: (at, index) => state.point(state.geometry.paths.pointStart[state.edges[at]!.path]! + index),
    edgePill(at) {
      const edge = state.edges[at]!
      return edge.presentation.label ? labelRectangle({ ...edge.presentation, labelBlock: edge.labelBlock, labelPosition: edge.label === undefined ? undefined : state.point(edge.label) }, state.setup.style) : null
    },
    place(sourceIndex, anchor, frame, text, across) {
      const prior = bySource.get(sourceIndex)
      if (prior !== undefined) { state.setNoteBox(prior, frame); return prior }
      const targetOwner = anchor.kind === 'node' ? state.nodes[anchor.handle]!.owner : state.groups[anchor.handle]!.owner
      const at = state.addNote(sourceIndex, anchor.kind, targetOwner, frame, text, across)
      bySource.set(sourceIndex, at)
      return at
    },
    noteId: at => state.notes[at]!.source.id,
    noteBox: at => state.box(state.notes[at]!.box),
    setNoteBox: (at, frame) => state.setNoteBox(at, frame),
    begin() {
      const checkpoint = state.checkpoint()
      return { commit: () => state.commit(checkpoint), rollback: () => state.rollback(checkpoint) }
    },
    translate: (dx, dy) => translateRouteRows(state, dx, dy),
  }
  const checkpoint = state.checkpoint()
  try {
    const placed = placeStateNoteGeometry(access, state.graph, state.setup.style, layoutPadding, noteGap)
    refreshRouteStateNoteDrawing(state, groups, placed)
    readRouteLayoutInputs(state)
    state.commit(checkpoint)
    return Object.freeze([...placed])
  } catch (error) {
    state.rollback(checkpoint)
    throw error
  }
}

/** Refresh only final drawing facts after all note frames/targets have moved.
 * The handles are the existing recursive group and authored note rosters;
 * this does not search seats or introduce a second geometry authority. */
export function refreshRouteStateNoteDrawing(state: RouteStorage, groups: readonly number[], placed: readonly number[]): void {
  // The scalar renderer derives these from final note/target boxes. Do not
  // translate a precomputed centre: Float64 addition order is observable.
  for (const at of placed) {
    const note = state.notes[at]!, box = state.box(note.box)
    state.setNoteAnchor(at, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
    const anchor = note.targetKind === 'node'
      ? state.nodes.find(row => row.owner === note.targetOwner)
      : state.groups.find(row => row.owner === note.targetOwner)
    if (!anchor) throw new Error('Note target owner is no longer present')
    const leader = drawnStateNoteLeader({ ...box, side: note.source.side, across: note.across }, state.box(anchor.box), visit => {
      for (const node of state.nodes) if (node.source.id !== note.source.target) visit(state.box(node.box))
      for (const group of groups) { const row = state.groups[group]!; if (row.source.id !== note.source.target) visit(state.box(row.box)) }
      for (const other of placed) if (other !== at && state.notes[other]!.source.id !== note.source.target) visit(state.box(state.notes[other]!.box))
    })
    state.setNoteLeader(at, leader)
  }
}
