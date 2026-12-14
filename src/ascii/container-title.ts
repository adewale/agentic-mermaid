import { measuredText, type TerminalBounds, type TerminalDocument, type TerminalOwner } from './terminal-document.ts'
import { visualWidth } from './width.ts'

/**
 * What a container means to a reader, which decides where its title sits.
 * `group` is a plain group of members: a Flowchart subgraph, a State
 * composite, a Use Case system boundary, a Block composite, a Class
 * namespace and an Architecture group.
 */
export type ContainerTitleKind = 'group' | 'lane' | 'fragment' | 'boundary'
export type ContainerTitlePlacement = 'inside-centre' | 'inside-left' | 'border-left' | 'authored'

/**
 * The one placement table for container titles. A plain group's title is
 * centred in the rows just inside its top border. The SVGs start every plain
 * group's title at the left (groupTitleStartX in src/shared/group-title.ts,
 * Block composites and Use Case boundaries included; a Sequence box title
 * stays centred); the terminal keeps the centred title its Flowchart routing
 * already keeps lines clear of, for every plain group. Every other placement
 * carries its reason.
 */
export const CONTAINER_TITLE_PLACEMENT: Readonly<Record<ContainerTitleKind, { readonly placement: ContainerTitlePlacement; readonly reason?: string }>> = Object.freeze({
  group: { placement: 'inside-centre' },
  lane: { placement: 'inside-left', reason: 'A Swimlane lane or Kanban column header labels a track that is read down from its start, like a table column header, not a group drawn around members.' },
  fragment: { placement: 'border-left', reason: 'A Sequence combined fragment names its operator in a tab on its top-left border (UML combined-fragment convention), leaving the inside rows to its messages.' },
  boundary: { placement: 'authored', reason: 'A C4 boundary aligns its name and type as the author asks (Node_L, Node_R; centred as one block otherwise), above the rule C4 draws to close its header.' },
})

/** An author's alignment for an `authored` placement (a C4 boundary's style). */
export type ContainerTitleAlignment = 'left' | 'right'

/** The cell each title line starts at, for a container of `kind` framed by
 * `box`. An `authored` title is aligned as the author asked, or centred as
 * one block (its lines left-aligned together) when the author asked nothing. */
export function containerTitleCells(kind: ContainerTitleKind, box: TerminalBounds, lines: readonly string[], alignment?: ContainerTitleAlignment): { x: number; y: number; line: string }[] {
  const placement = CONTAINER_TITLE_PLACEMENT[kind].placement
  const blockWidth = Math.max(0, ...lines.map(visualWidth))
  return lines.map((line, index) => ({
    line,
    // An inside-left title keeps one space from the left border when a space
    // also fits on its right; a frame only as wide as its title starts it
    // at the border.
    x: placement === 'border-left' ? box.x + 1
      : placement === 'inside-left' ? box.x + (box.width - 2 - visualWidth(line) >= 2 ? 2 : 1)
      : placement === 'inside-centre' ? box.x + 1 + Math.max(0, Math.floor((box.width - 2 - visualWidth(line)) / 2))
      : alignment === 'left' ? box.x + 2
      : alignment === 'right' ? box.x + box.width - 2 - visualWidth(line)
      : box.x + Math.floor((box.width - blockWidth) / 2),
    y: box.y + index + (placement === 'border-left' ? 0 : 1),
  }))
}

/** Paint a container's title where its kind places it. Lines aligned one by
 * one share a text group, so the title still reads as one header. */
export function paintContainerTitle(document: TerminalDocument, kind: ContainerTitleKind, box: TerminalBounds, lines: readonly string[], owner: TerminalOwner, alignment?: ContainerTitleAlignment): void {
  const placement = CONTAINER_TITLE_PLACEMENT[kind].placement
  const cells = containerTitleCells(kind, box, lines, alignment).filter(cell => cell.y < box.y + box.height - 1 || placement === 'border-left')
  if (placement === 'authored' && !alignment) {
    if (cells.length) document.textBlock(cells[0]!.x, cells[0]!.y, measuredText(cells.map(cell => cell.line)), { owner, role: 'text' })
    return
  }
  document.scope(owner, () => { for (const { x, y, line } of cells) document.textBlock(x, y, measuredText(line), { owner, role: 'text', ...(placement === 'authored' ? { textGroup: `${owner.id}:header` } : {}) }) })
}
