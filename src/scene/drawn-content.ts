/**
 * Drawn content: the check that a drawing shows each part of its layout's
 * content exactly once, with its identity, endpoints, arrowheads and text
 * (owner decision of 2 January 2027).
 *
 * Contract. The owning producer is the layout result. Its **content list**
 * (`DrawnContentList`) names what is drawn, keyed by the public identities the
 * family's painter writes: each item (node, container) with its shown text,
 * and each relation with its endpoints, its shown text, whether the model
 * keeps it without ink, and, where the model states them, its arrowheads. A
 * family's list is read from the projection its final family check certified
 * (`layoutContentList`), or, for a drawing Basalt writes from its rows, from
 * those rows. The painted marks are **tallied** (`DrawnContentTally`) in the
 * walk each drawing path already makes over the marks it emits: the Scene
 * document, the direct drawing's fragments and Basalt's written tokens. The
 * check compares ids, counts and text; it derives no geometry.
 *
 * - Each item is drawn as exactly one identity with its id, and its shown
 *   text is contained in a text that identity owns, compared as
 *   `comparedText` reads text (what wrapping, markup and styles change is
 *   not compared).
 * - The inked relations drawn between two listed items are the listed ones
 *   between them,
 *   as a multiset of endpoints and stated arrowheads; each listed shown text
 *   is drawn with its relation (its inline label, a caption naming its ends,
 *   or a text it owns). A relation the model keeps without ink (an invisible
 *   link) is not inked. A connector whose ends are not both listed items (a
 *   note's leader) is not content.
 * - Only identities with listed ids are counted, so a mark the list does not
 *   name (a node's outline, a caption's pill) claims no content, and a part's
 *   identity (`PART_ROLES`) never draws an item, whatever its id.
 *
 * The list of a positioned layout is taken once, at its first drawing inside
 * the call that laid it out (`positionedDrawnContent`): the projection it is
 * read from is the layout JSON a caller holds and may edit. Parts a family
 * leaves undrawn by design (a Journey section without a title, a Treemap
 * section title with no room) are not listed.
 *
 * Paint an author hid (`stroke:none`, a marker turned off) is content the
 * list marks alike: a connector is counted whatever its paint, and an
 * arrowhead the author turned off is one the model does not state.
 *
 * A mismatch is an internal invariant break, as a Scene its validator refuses
 * is: the drawing throws `DrawnContentError` and nothing is returned; verify
 * reports the error `DRAWN_CONTENT_MISMATCH`.
 *
 * Evidence that would disprove it: a real diagram whose unmutated drawing is
 * refused, or a drawing that loses, duplicates or swaps a listed part and is
 * not refused.
 */
import type { FamilyPositionedView } from '../agent/family-registry.ts'
import type { SvgSemanticIdentity } from './identity.ts'
import type { SceneDoc, SceneNode, SceneOwner } from './ir.ts'

/** The identity fields the tally reads. */
export type DrawnIdentity = Readonly<Pick<SvgSemanticIdentity, 'id' | 'role' | 'from' | 'to'>>

/** One listed item: drawn once as an identity with `id`, and, when `text`
 * is given, with that text among the texts its identity owns. */
export interface DrawnContentItem { readonly id: string; readonly text?: string }
/** One relation the layout holds. `start`/`end` are the arrowheads the model
 * states, where it states them; `hidden` a relation it keeps without ink. */
export interface DrawnContentRelation {
  readonly from: string
  readonly to: string
  readonly text?: string
  readonly start?: boolean
  readonly end?: boolean
  readonly hidden?: boolean
}
export interface DrawnContentList {
  readonly items: readonly DrawnContentItem[]
  readonly relations: readonly DrawnContentRelation[]
}

/** The fields of a painted leaf the tally reads. */
export interface DrawnLeaf {
  readonly kind: 'shape' | 'text' | 'connector' | 'document'
  readonly identity?: DrawnIdentity
  readonly owner?: SceneOwner
  /** A text's source text. */
  readonly text?: string
  /** A connector's arrowheads, inline labels and line style. */
  readonly markers?: Readonly<{ start?: unknown; end?: unknown }>
  readonly labels?: readonly Readonly<{ text?: string }>[]
  readonly lineStyle?: string
}

/** What a drawing painted, tallied as its marks are walked, in paint order. */
export interface DrawnContentTally {
  /** A group's identity; its descendants' marks are owned by it unless they name their owner. */
  group(identity: DrawnIdentity | undefined): void
  leaf(node: DrawnLeaf, owner: SceneOwner | undefined): void
  /** Each way the drawing differs from `list`; empty when it draws it. */
  findings(list: DrawnContentList): string[]
}

export class DrawnContentError extends Error {
  readonly code = 'DRAWN_CONTENT_MISMATCH'
  constructor(readonly findings: readonly string[]) {
    super(`The drawing does not show its layout's content: ${findings.slice(0, 5).join('; ')}${findings.length > 5 ? `; and ${findings.length - 5} more` : ''}`)
    this.name = 'DrawnContentError'
  }
}

/** Roles of a connector that draws a relation between two items. */
const RELATION_ROLES: ReadonlySet<string> = new Set(['edge', 'relationship', 'message'])
/** Roles of a part of another subject (its label, header, member, caption or
 * icon) or of the document. Such a part's identity is generated from its
 * subject's, so it does not draw a listed item, even when an author names an
 * item the same (Kanban's `t:text-0` beside node `t`'s label). A title is
 * not a part: its id is allocated apart from authored ids, and a family may
 * list it (Sankey). */
const PART_ROLES: ReadonlySet<string> = new Set(['label', 'group-header', 'edge-label', 'member', 'attribute', 'cardinality', 'icon', 'defs', 'prelude', 'chrome'])
const MAX_FINDINGS = 20
const pair = (from: string, to: string): string => `${from}\u0000${to}`
/** Text as compared: its letters, marks, numbers and symbols, in upper case.
 * Markup is dropped, and so are white space and punctuation, which wrapping
 * (a break at a space or a soft hyphen) and Markdown emphasis change, format
 * and control characters, and a character XML cannot carry, which the writer
 * replaces; case, which a style's text transform changes, is not compared. */
export const comparedText = (text: string): string =>
  text.replace(/<[^>]*>/g, '').toWellFormed().replace(/[^\p{L}\p{M}\p{N}\p{S}]|\uFFFD/gu, '').toUpperCase()

interface DrawnRelation { readonly id: string; readonly from: string; readonly to: string; readonly start: boolean; readonly end: boolean; readonly hidden: boolean }

export function createDrawnContentTally(): DrawnContentTally {
  const identities = new Map<string, number>()
  /** Texts by the id of the identity that owns them. */
  const owned = new Map<string, string[]>()
  const relations: DrawnRelation[] = []
  /** The ends of each caption group and relation connector, by identity id. */
  const ends = new Map<string, string>()
  /** Inline connector labels by ends. */
  const inline = new Map<string, string[]>()
  const push = (map: Map<string, string[]>, at: string, value: string) => { const list = map.get(at); if (list) list.push(value); else map.set(at, [value]) }
  const count = (id: string) => identities.set(id, (identities.get(id) ?? 0) + 1)
  return {
    group(identity) {
      if (!identity) return
      if (!PART_ROLES.has(identity.role)) count(identity.id)
      if (identity.from !== undefined && identity.to !== undefined) ends.set(identity.id, pair(identity.from, identity.to))
    },
    leaf(node, owner) {
      const identity = node.identity
      if (node.kind === 'connector') {
        if (!identity || !RELATION_ROLES.has(identity.role) || identity.from === undefined || identity.to === undefined) return
        const at = pair(identity.from, identity.to)
        relations.push({ id: identity.id, from: identity.from, to: identity.to, start: !!node.markers?.start, end: !!node.markers?.end, hidden: node.lineStyle === 'invisible' })
        ends.set(identity.id, at)
        for (const label of node.labels ?? []) if (label.text) push(inline, at, comparedText(label.text))
        return
      }
      if (identity && !PART_ROLES.has(identity.role)) count(identity.id)
      if (node.kind !== 'text' || node.text === undefined) return
      const by = node.owner ?? owner
      if (by) push(owned, by.id, comparedText(node.text))
    },
    findings(list) {
      const out: string[] = []
      const add = (finding: string) => { if (out.length < MAX_FINDINGS) out.push(finding) }
      const listed = new Map<string, number>()
      for (const item of list.items) listed.set(item.id, (listed.get(item.id) ?? 0) + 1)
      for (const [id, want] of listed) {
        const got = identities.get(id) ?? 0
        if (got !== want) add(`${id} is drawn ${got} time${got === 1 ? '' : 's'}, not ${want}`)
      }
      for (const item of list.items) {
        const want = item.text === undefined ? '' : comparedText(item.text)
        if (want && !(owned.get(item.id) ?? []).some(text => text.includes(want))) add(`${item.id} does not show its text "${item.text}"`)
      }
      // Inked relations between listed items, as a multiset by ends.
      const drawn = new Map<string, DrawnRelation[]>()
      for (const relation of relations) {
        if (relation.hidden || !listed.has(relation.from) || !listed.has(relation.to)) continue
        const at = pair(relation.from, relation.to), same = drawn.get(at)
        if (same) same.push(relation); else drawn.set(at, [relation])
      }
      const heads = (start: boolean | undefined, end: boolean | undefined) => start && end ? 'both arrowheads' : start ? 'a start arrowhead' : end ? 'an end arrowhead' : 'no arrowhead'
      const texts = new Map<string, string[]>()
      for (const relation of list.relations) {
        const at = pair(relation.from, relation.to)
        // A relation to an end the list does not hold (an external
        // endpoint) is no more content than a note's leader.
        if (relation.hidden || !listed.has(relation.from) || !listed.has(relation.to)) continue
        const same = drawn.get(at) ?? []
        const index = same.findIndex(each => (relation.start === undefined || each.start === relation.start) && (relation.end === undefined || each.end === relation.end))
        if (index >= 0) same.splice(index, 1)
        else if (same.length) { const [other] = same.splice(0, 1); add(`relation ${relation.from} -> ${relation.to} is drawn with ${heads(other!.start, other!.end)}, not ${heads(relation.start, relation.end)}`) }
        else add(`relation ${relation.from} -> ${relation.to} is not drawn`)
        if (relation.text !== undefined && comparedText(relation.text)) push(texts, at, comparedText(relation.text))
      }
      for (const same of drawn.values()) for (const extra of same) add(`relation ${extra.from} -> ${extra.to} (${extra.id}) is drawn but not in the layout`)
      if (texts.size) {
        // A relation's texts: its inline labels, then those of captions and
        // connectors naming its ends.
        const shown = new Map<string, string[]>()
        for (const [at, values] of inline) for (const value of values) push(shown, at, value)
        for (const [id, values] of owned) { const at = ends.get(id); if (at !== undefined) for (const value of values) push(shown, at, value) }
        for (const [at, want] of texts) {
          const got = [...(shown.get(at) ?? [])]
          for (const text of want) {
            const index = got.findIndex(each => each.includes(text))
            if (index >= 0) got.splice(index, 1)
            else { const [from, to] = at.split('\u0000'); add(`relation ${from} -> ${to} does not show its text "${text}"`) }
          }
        }
      }
      return out
    },
  }
}

/** The tally of a Scene document's parts. */
export function tallySceneContent(parts: SceneDoc['parts'], tally: DrawnContentTally = createDrawnContentTally()): DrawnContentTally {
  const visit = (nodes: readonly SceneNode[], owner: SceneOwner | undefined): void => {
    for (const node of nodes) {
      if (node.kind !== 'group') { tally.leaf(node, owner); continue }
      tally.group(node.identity)
      visit(node.children.map(child => child.node), node.identity ? { id: node.identity.id, role: node.identity.role } : owner)
    }
  }
  visit(parts, undefined)
  return tally
}

/** Refuse a drawing that does not show `list`. */
export function assertDrawnContent(list: DrawnContentList | undefined, tally: DrawnContentTally): void {
  if (!list) return
  const findings = tally.findings(list)
  if (findings.length) throw new DrawnContentError(findings)
}

/** Families whose projection does not key its items by the identities their
 * painter writes: their items are data points (`task#1`, `slice#0:Dogs`,
 * `point#0:…`, `bar#0:pt#0`, `period-0:period`, `axis#0:m`) drawn under
 * other names, so no content list is read for them. */
const UNKEYED_FAMILIES: ReadonlySet<string> = new Set(['gantt', 'pie', 'quadrant', 'xychart', 'timeline', 'radar'])
/** Sequence families draw an unauthored note and a block under names their
 * projection does not use, and an external endpoint without an identity. */
const SEQUENCE_FAMILIES: ReadonlySet<string> = new Set(['sequence', 'zenuml'])
/** Families whose item labels are drawn as texts no identity owns. */
const UNOWNED_ITEM_TEXT: ReadonlySet<string> = new Set(['sankey'])

type Arrowheads = Readonly<{ start: boolean; end: boolean }>
/** The arrowheads each relation's model states, in projection order, where
 * the family's positioned model states them. */
function modelArrowheads(family: string, positioned: unknown): readonly (Arrowheads & { from: string; to: string })[] | undefined {
  const model = positioned as Record<string, unknown>
  if (family === 'flowchart' || family === 'state' || family === 'swimlane' || family === 'agentflow') {
    const edges = model.edges as readonly { source: string; target: string; hasArrowStart?: boolean; hasArrowEnd?: boolean }[] | undefined
    return edges?.map(edge => ({ from: edge.source, to: edge.target, start: !!edge.hasArrowStart, end: !!edge.hasArrowEnd }))
  }
  if (family === 'class') {
    const relations = model.relationships as readonly { from: string; to: string; markerAt: 'from' | 'to' | 'both' | 'none' }[] | undefined
    return relations?.map(relation => ({ from: relation.from, to: relation.to, start: relation.markerAt === 'from' || relation.markerAt === 'both', end: relation.markerAt === 'to' || relation.markerAt === 'both' }))
  }
  if (family === 'sequence') {
    const messages = model.messages as readonly { from: string; to: string; startHead: string; endHead: string }[] | undefined
    return messages?.map(message => ({ from: message.from, to: message.to, start: message.startHead !== 'none', end: message.endHead !== 'none' }))
  }
  return undefined
}

/** Groups the projection lists that the family draws without a part of
 * their own: a Journey section with no title frames nothing. */
function unframedGroups(family: string, positioned: unknown): ReadonlySet<string> | undefined {
  if (family !== 'journey') return undefined
  const sections = (positioned as { sections?: readonly { id: string; framed: boolean }[] }).sections ?? []
  return new Set(sections.filter(section => !section.framed).map(section => section.id))
}

/** Groups the family draws without their label, by design: a Treemap section
 * with no room for its title (verify reports it as LABELS_HIDDEN). */
function unlabelledGroups(family: string, positioned: unknown): ReadonlySet<string> | undefined {
  if (family !== 'treemap') return undefined
  const cells = (positioned as { cells?: readonly { node: { id: string; value?: number }; label?: unknown }[] }).cells ?? []
  return new Set(cells.filter(cell => cell.node.value === undefined && !cell.label).map(cell => cell.node.id))
}

/** The content list of a built-in family's layout, read from the projection
 * its final family check certified and, for arrowheads, its positioned
 * model; undefined for a family whose projection is not keyed by drawn
 * identities. */
export function layoutContentList(family: string, view: Pick<FamilyPositionedView, 'nodes' | 'edges' | 'groups'>, positioned: unknown): DrawnContentList | undefined {
  if (UNKEYED_FAMILIES.has(family) || family.startsWith('family:')) return undefined
  const sequence = SEQUENCE_FAMILIES.has(family), itemText = !UNOWNED_ITEM_TEXT.has(family)
  const items: DrawnContentItem[] = []
  for (const node of view.nodes) {
    if (sequence && (node.shape === 'note' || node.shape === 'external-anchor')) continue
    items.push(itemText && node.label && node.labelVisibility === undefined ? { id: node.id, text: node.label } : { id: node.id })
  }
  const unframed = unframedGroups(family, positioned), unlabelled = unlabelledGroups(family, positioned)
  if (!sequence) for (const group of view.groups) if (!unframed?.has(group.id)) items.push(itemText && group.label && !unlabelled?.has(group.id) ? { id: group.id, text: group.label } : { id: group.id })
  const heads = modelArrowheads(family, positioned)
  const relations = view.edges.map((edge, at): DrawnContentRelation => {
    const stated = heads?.[at]
    return {
      from: edge.from, to: edge.to,
      ...(edge.label?.text ? { text: edge.label.text } : {}),
      ...(edge.visibility === 'hidden' ? { hidden: true } : {}),
      ...(stated && stated.from === edge.from && stated.to === edge.to ? { start: stated.start, end: stated.end } : {}),
    }
  })
  return { items, relations }
}
