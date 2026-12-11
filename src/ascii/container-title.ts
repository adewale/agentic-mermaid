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
 * centred in the rows just inside its top border. The SVGs give no single
 * rule to follow (Flowchart, State, Class and Architecture start a group
 * title at the left, Block and Use Case centre it); the terminal keeps the
 * centred title its Flowchart routing already keeps lines clear of, for
 * every plain group. Every other placement carries its reason.
 */
export const CONTAINER_TITLE_PLACEMENT: Readonly<Record<ContainerTitleKind, { readonly placement: ContainerTitlePlacement; readonly reason?: string }>> = Object.freeze({
  group: { placement: 'inside-centre' },
  lane: { placement: 'inside-left', reason: 'A Swimlane lane or Kanban column header labels a track that is read down from its start, like a table column header, not a group drawn around members.' },
  fragment: { placement: 'border-left', reason: 'A Sequence combined fragment names its operator in a tab on its top-left border (UML combined-fragment convention), leaving the inside rows to its messages.' },
  boundary: { placement: 'authored', reason: 'A C4 boundary aligns its name and type as the author styles it (centred by default), above the rule that closes its header; C4 paints it with the same header rule as its element cards.' },
})

/** The cell each title line starts at, for a container of `kind` framed by `box`. */
export function containerTitleCells(kind: ContainerTitleKind, box: TerminalBounds, lines: readonly string[]): { x: number; y: number; line: string }[] {
  const placement = CONTAINER_TITLE_PLACEMENT[kind].placement
  return lines.map((line, index) => ({
    line,
    // An inside-left title keeps one space from the left border when a space
    // also fits on its right; a frame only as wide as its title starts it
    // at the border.
    x: placement === 'border-left' ? box.x + 1
      : placement === 'inside-left' ? box.x + (box.width - 2 - visualWidth(line) >= 2 ? 2 : 1)
      : box.x + 1 + Math.max(0, Math.floor((box.width - 2 - visualWidth(line)) / 2)),
    y: box.y + index + (placement === 'border-left' ? 0 : 1),
  }))
}

/** Paint a container's title where its kind places it. */
export function paintContainerTitle(document: TerminalDocument, kind: ContainerTitleKind, box: TerminalBounds, lines: readonly string[], owner: TerminalOwner): void {
  document.scope(owner, () => { for (const { x, y, line } of containerTitleCells(kind, box, lines)) if (y < box.y + box.height - 1 || CONTAINER_TITLE_PLACEMENT[kind].placement === 'border-left') document.textBlock(x, y, measuredText(line), { owner, role: 'text' }) })
}
