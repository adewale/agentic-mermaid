/**
 * The guides of an outline projection — Treeview, Railroad, Mindmap,
 * Timeline, Treemap, Ishikawa and Sankey draw a hierarchy as indented rows —
 * from one table, so a branch, the last branch, the rail under a branch that
 * has later siblings and a flow's arrow tip read the same in every family.
 * Unicode uses the line table's junction, corner and runs and the filled
 * arrowhead; ASCII uses the classic `|--`/`` `-- `` outline.
 */
export interface OutlineGuides {
  readonly branch: string
  readonly last: string
  readonly run: string
  readonly through: string
  readonly tip: string
}

const ASCII_OUTLINE: OutlineGuides = Object.freeze({ branch: '|', last: '`', run: '-', through: '|', tip: '>' })
const UNICODE_OUTLINE: OutlineGuides = Object.freeze({ branch: '├', last: '└', run: '─', through: '│', tip: '►' })

export function outlineGuides(ascii: boolean): OutlineGuides {
  return ascii ? ASCII_OUTLINE : UNICODE_OUTLINE
}

/** A row's guide, `├── ` or `└─► `: its junction, `run` run cells, the tip
 * when the row is a flow, then one space. */
export function outlineBranch(ascii: boolean, last: boolean, run: number, tip = false): string {
  const guides = outlineGuides(ascii)
  return `${last ? guides.last : guides.branch}${guides.run.repeat(run)}${tip ? guides.tip : ''} `
}

/** The rail under a guide `width` cells wide: `│` while later siblings
 * follow, blank once the last one is drawn. */
export function outlineRail(ascii: boolean, more: boolean, width: number): string {
  return `${more ? outlineGuides(ascii).through : ' '}${' '.repeat(width - 1)}`
}

/** Each pre-order node's first-row guide and later-row rail, from its parent
 * chain: every child of one parent is drawn with the branch, the last with
 * the last branch, and ancestors with later siblings keep their rail. Roots
 * are drawn bare, or as branches of an unseen root when `branchRoots`. */
export function outlinePrefixes(nodes: readonly { readonly id: string; readonly parentId?: string }[], ascii: boolean, run: number, options: { tip?: boolean; branchRoots?: boolean } = {}): Map<string, { first: string; rest: string }> {
  const lastChild = new Map<string | undefined, string>()
  for (const node of nodes) lastChild.set(node.parentId, node.id)
  const rails = new Map<string, string>()
  const prefixes = new Map<string, { first: string; rest: string }>()
  const width = run + (options.tip ? 1 : 0) + 2
  for (const node of nodes) {
    if (node.parentId === undefined && !options.branchRoots) {
      rails.set(node.id, '')
      prefixes.set(node.id, { first: '', rest: '' })
      continue
    }
    const last = lastChild.get(node.parentId) === node.id
    const above = node.parentId === undefined ? '' : (rails.get(node.parentId) ?? '')
    const rail = above + outlineRail(ascii, !last, width)
    rails.set(node.id, rail)
    prefixes.set(node.id, { first: above + outlineBranch(ascii, last, run, options.tip), rest: rail })
  }
  return prefixes
}
