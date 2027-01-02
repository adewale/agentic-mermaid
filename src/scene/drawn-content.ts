/**
 * Drawn content: the check that a drawing shows each part of its layout's
 * content exactly once, with its identity, endpoints, arrowheads and text
 * (owner decision of 2 January 2027).
 *
 * Contract. The owning producer is the layout result. Its **content list**
 * (`DrawnContentList`) names what is drawn, keyed by the public identities the
 * family's painter writes: each item (node, container, note, a chart's period
 * or event) with the texts it shows, and each relation with its endpoints, the
 * arrowheads its model states, its texts and whether the model keeps it
 * without ink; a chart's list also holds the texts no item owns and the count
 * of its data marks. Each family's list is read from its positioned model
 * (`layoutContentList` in drawn-content-lists.ts), or, for a drawing Basalt
 * writes from its rows, from those rows (`routeDrawingContent`). The painted
 * marks are **tallied** (`DrawnContentTally`) in the walk each drawing path
 * already makes over the marks it emits: the Scene document, the direct
 * drawing's fragments and Basalt's written tokens. The check compares ids,
 * counts and text; it derives no geometry.
 *
 * - Each item is drawn as exactly one identity with its id, with a mark of
 *   its own besides text unless the list says it has none (the mark the list
 *   names, where it names one: a Class box, an ER entity box, a GitGraph
 *   commit, an Architecture service, a Requirement frame, a Wardley mark), and the texts it
 *   owns are its listed texts, as a multiset. A text is what the writer
 *   writes (its prepared block, its runs, or its source text), compared
 *   whole as `comparedText` reads it: the label parser's reading, without
 *   the spacing wrapping changes, under a case fold text transforms keep.
 * - The inked relations drawn between two listed ends (items, and the ends
 *   listed relations name: a note's leader, a ZenUML caller outside the
 *   diagram) are the listed ones between them, each with its stated arrowheads, a path of two points or
 *   more, and exactly its listed texts; a relation the list keys by id is
 *   matched to the connector with that id. A text counts for a relation only
 *   where the drawing paints it under that relation (an inline label, or a
 *   text whose owner chain reaches it); a label descriptor is not painted.
 *   A relation the model keeps without ink is not inked. A connector whose
 *   ends are not both listed ends is not content.
 * - A part's identity (`PART_ROLES`) never draws an item, whatever its id.
 * - The texts drawn with role `title` are the list's title, once, or none when the
 *   list has none; they count for no item and for no chart text.
 *
 * The list of a positioned layout is taken once, at its first drawing inside
 * the call that laid it out (`positionedDrawnContent`). Parts a family leaves
 * undrawn by design (a Journey section without a title, a Treemap section
 * title with no room) are not listed. `output: 'layout'` draws nothing and is
 * not checked.
 *
 * What it does not check. Marks a list does not name are not content: a
 * Sequence or ZenUML frame (loop, alt, ...) and its label, a participant
 * box's title, a lifeline, an activation, an ER cardinality mark, an
 * Architecture icon glyph, and any other decoration. Texts no listed item or
 * relation owns are compared only where the list holds them (Gantt, Pie,
 * Quadrant, XYChart, Radar, Timeline, and every title); elsewhere (a C4
 * legend, Wardley axis, stage and annotation labels) one lost passes. Texts
 * are compared as a multiset per item, relation or chart, not in order: two
 * texts of one owner that trade places (ER attribute rows, Class members,
 * Railroad terminals, a chart's axis labels) pass. In C4, Block,
 * Requirement, Use Case, Architecture, Wardley and Cynefin relations carry no
 * id in the list, so two relations between the same ends that trade captions
 * pass. A container (a Flowchart subgraph, State composite, Swimlane lane,
 * Class namespace, ER group, C4 boundary, Architecture group, Kanban column,
 * Timeline period, Journey section or task) counts its header strip as its
 * own mark, so one that loses its box but keeps its header passes.
 *
 * Paint an author hid (`stroke:none`, a marker turned off) is content the
 * list marks alike: a connector is counted whatever its paint, and an
 * arrowhead the author turned off is one the model does not state.
 *
 * A mismatch is an internal invariant break, as a Scene its validator refuses
 * is: the drawing throws `DrawnContentError` and nothing is returned; render
 * surfaces and verify report INTERNAL_ERROR with the error's `findings`.
 *
 * Evidence that would disprove it: a real diagram whose unmutated drawing is
 * refused, or a drawing that loses, duplicates, extends or swaps a listed part
 * and is not refused.
 */
import type { LabelDisplay } from '../multiline-utils.ts'
import { prepareDisplayText, type PreparedDisplayText } from '../shared/display-text-reading.ts'
import type { SvgSemanticIdentity } from './identity.ts'
import type { SceneDoc, SceneNode, SceneOwner } from './ir.ts'

/** The identity fields the tally reads. */
export type DrawnIdentity = Readonly<Pick<SvgSemanticIdentity, 'id' | 'role' | 'from' | 'to'>>

/** A text as a layout holds it: the source its label parser reads (in the
 * painting text's display mode), or what that parser yielded. */
export type DrawnText = string | PreparedDisplayText

/** One listed item: drawn once as an identity with `id`, with a mark of its
 * own besides text (its outline) unless `outline` is false, and, when
 * `texts` is given, owning exactly those texts. An `outline` that names a
 * mark is that mark: a box with dividers is not outlined by a divider. */
export interface DrawnContentItem { readonly id: string; readonly texts?: readonly DrawnText[]; readonly outline?: false | string }
/** One relation the layout holds: its ends, the arrowheads the model states,
 * and the texts it owns (its label, its end labels); `hidden` a relation the
 * model keeps without ink. */
export interface DrawnContentRelation {
  /** The id the drawing gives the relation, where the layout keys it: a
   * relation with an id is matched to its own connector, so parallel
   * relations that trade labels are told apart. */
  readonly id?: string
  readonly from: string
  readonly to: string
  readonly start: boolean
  readonly end: boolean
  readonly texts?: readonly DrawnText[]
  readonly hidden?: boolean
}
export interface DrawnContentList {
  readonly items: readonly DrawnContentItem[]
  readonly relations: readonly DrawnContentRelation[]
  /** When given, the texts the drawing shows that no listed item or relation
   * owns (a chart's title, ticks and legend), each once. */
  readonly texts?: readonly DrawnText[]
  /** When given, how many marks other than text the drawing paints with each
   * of these roles (a chart's slices, bars and points). */
  readonly marks?: Readonly<Record<string, number>>
  /** The diagram's title, when its layout draws one: the one text of role
   * `title` the drawing shows. A list without it says no title is drawn. */
  readonly title?: DrawnText
}

/** The fields of a painted leaf the tally reads. */
export interface DrawnLeaf {
  readonly kind: 'shape' | 'text' | 'connector' | 'document'
  /** The mark's own id. */
  readonly id?: string
  /** The role the mark is drawn with. */
  readonly role?: string
  readonly identity?: DrawnIdentity
  readonly owner?: SceneOwner
  /** A text's source text, its display mode and, when prepared, what its
   * label parser yielded; the writer writes the block of a prepared mark, and
   * the runs of a mark with spans. */
  readonly text?: string
  readonly display?: LabelDisplay
  readonly block?: Readonly<{ prepared: PreparedDisplayText }>
  readonly measurement?: string
  readonly spans?: readonly Readonly<{ text: string }>[]
  /** A connector's arrowheads, labels, line style and route. */
  readonly markers?: Readonly<{ start?: unknown; end?: unknown }>
  readonly labels?: readonly Readonly<{ text?: string; display?: LabelDisplay; block?: Readonly<{ prepared: PreparedDisplayText }>; visual?: Readonly<{ kind: string }> }>[]
  readonly lineStyle?: string
  readonly route?: Readonly<{ geometry: Readonly<{ kind: string; points?: readonly unknown[]; d?: string }> }>
  /** A drawing that keeps no route geometry says whether its route is empty. */
  readonly pathless?: boolean
}

/** What a drawing painted, tallied as its marks are walked, in paint order. */
export interface DrawnContentTally {
  /** A group's identity and owner; `enclosing` is the nearest enclosing identity. */
  group(identity: DrawnIdentity | undefined, owner: SceneOwner | undefined, enclosing: SceneOwner | undefined): void
  leaf(node: DrawnLeaf, enclosing: SceneOwner | undefined): void
  /** Each way the drawing differs from `list`; empty when it draws it. */
  findings(list: DrawnContentList): string[]
}

export class DrawnContentError extends Error {
  constructor(readonly findings: readonly string[]) {
    super(`The drawing does not show its layout's content: ${findings.slice(0, 5).join('; ')}${findings.length > 5 ? `; and ${findings.length - 5} more` : ''}`)
    this.name = 'DrawnContentError'
  }
}

/** Roles of a connector, or of the group that holds one, that draws a
 * relation between two items. */
const RELATION_ROLES: ReadonlySet<string> = new Set(['edge', 'relationship', 'message'])
/** Roles of a part of another subject (its label, header, member, caption or
 * icon) or of the document. Such a part's identity is generated from its
 * subject's, so it does not draw a listed item. A title is not a part: a
 * family may list it (Sankey). */
const PART_ROLES: ReadonlySet<string> = new Set(['label', 'group-header', 'edge-label', 'member', 'attribute', 'cardinality', 'icon', 'defs', 'prelude', 'chrome'])
const MAX_FINDINGS = 20
const pair = (from: string, to: string): string => `${from}\u0000${to}`

/** What a text shows, as compared: what its label parser yields (recognised
 * markup removed, nothing else), without white space (where wrapping breaks
 * it), control and format characters, or a character XML cannot carry
 * (which the writer replaces), under a case fold that upper and lower case
 * transforms leave alike (İ, ẞ, ϴ), in one canonical form (NFD) before and
 * after it, so a capital spelled with combining accents (ΐ uppercased) is
 * its composed form. Punctuation and symbols are compared. */
export function comparedText(text: DrawnText, display: LabelDisplay = 'formatted'): string {
  const prepared = typeof text === 'string' ? prepareDisplayText(text, display) : text
  let shown = ''
  for (let at = 0; at < prepared.lines.length; at++) for (const run of prepared.lines[at]!) shown += run.text
  return shown.toWellFormed().replace(/[\s\p{Cc}\p{Cf}\p{Z}\uFFFD\uFFFE\uFFFF]/gu, '').normalize('NFD').toLowerCase().toUpperCase().toLowerCase().normalize('NFD')
}

/** A painted text, with the identity its ownership starts at. */
interface Painted { readonly at: string | undefined; readonly key: string; readonly text: string; readonly display?: LabelDisplay }
interface DrawnRelation { readonly id: string; readonly from: string; readonly to: string; readonly start: boolean; readonly end: boolean; readonly hidden: boolean; readonly inked: boolean }

/** Whether a connector's route has a stroke to draw. */
const inked = (leaf: DrawnLeaf): boolean => {
  if (leaf.pathless !== undefined) return !leaf.pathless
  const geometry = leaf.route?.geometry
  if (!geometry) return true
  return geometry.kind === 'path' ? !!geometry.d?.trim() && (geometry.points?.length ?? 2) >= 2 : (geometry.points?.length ?? 2) >= 2
}

const heads = (start: boolean, end: boolean) => start && end ? 'both arrowheads' : start ? 'a start arrowhead' : end ? 'an end arrowhead' : 'no arrowhead'
const quoted = (text: DrawnText) => JSON.stringify(typeof text === 'string' ? text : text.source)

/** The texts of `want` that `got` does not show and the texts of `got` that
 * `want` does not hold, each compared whole, once. */
function textDifference(want: readonly DrawnText[], got: readonly Painted[]): { missing: DrawnText[]; extra: Painted[] } {
  // A text that shows nothing (white space alone) is not content.
  const left = got.filter(painted => painted.key), missing: DrawnText[] = []
  for (const text of want) {
    if (!comparedText(text)) continue
    const at = left.findIndex(painted => comparedText(text, painted.display) === painted.key)
    if (at >= 0) left.splice(at, 1)
    else missing.push(text)
  }
  return { missing, extra: left }
}

export function createDrawnContentTally(): DrawnContentTally {
  /** Where each identity's ownership continues: its owner, else the
   * identity enclosing it. */
  const parent = new Map<string, string | undefined>()
  /** Identities with a relation role: a connector with both ends draws a
   * relation, and the group of relation role that holds it (a Sequence
   * message) is that relation too. */
  const relational = new Set<string>()
  const appearances = new Map<string, number>()
  /** Marks other than text, by role. */
  const roles = new Map<string, number>()
  /** Each non-text mark: the identity its ownership starts at, and its id. */
  const bodies: Readonly<{ at: string | undefined; id: string | undefined }>[] = []
  const texts: Painted[] = []
  /** The texts of role `title`. */
  const titles: Painted[] = []
  const connectors: DrawnRelation[] = []
  const note = (identity: DrawnIdentity, owner: SceneOwner | undefined, enclosing: SceneOwner | undefined) => {
    if (!parent.has(identity.id)) parent.set(identity.id, owner && owner.id !== identity.id ? owner.id : enclosing?.id)
    if (RELATION_ROLES.has(identity.role)) relational.add(identity.id)
    if (!PART_ROLES.has(identity.role)) appearances.set(identity.id, (appearances.get(identity.id) ?? 0) + 1)
  }
  const paint = (at: string | undefined, text: string, display: LabelDisplay | undefined, prepared?: PreparedDisplayText, into = texts) =>
    into.push({ at, text, key: comparedText(prepared ?? text, display), ...(display ? { display } : {}) })
  return {
    group(identity, owner, enclosing) { if (identity) { note(identity, owner, enclosing); roles.set(identity.role, (roles.get(identity.role) ?? 0) + 1) } },
    leaf(node, enclosing) {
      const identity = node.identity
      if (identity) note(identity, node.owner, enclosing)
      if (identity && node.kind !== 'text' && node.kind !== 'document') roles.set(identity.role, (roles.get(identity.role) ?? 0) + 1)
      const at = identity?.id ?? node.owner?.id ?? enclosing?.id
      if (node.kind === 'connector' && identity && RELATION_ROLES.has(identity.role) && identity.from !== undefined && identity.to !== undefined) {
        connectors.push({ id: identity.id, from: identity.from!, to: identity.to!, start: !!node.markers?.start, end: !!node.markers?.end, hidden: node.lineStyle === 'invisible', inked: inked(node) })
        // A connector paints an inline label; any other is a descriptor.
        for (const label of node.labels ?? []) if (label.visual?.kind === 'inline' && label.text) paint(identity.id, label.text, label.display, label.block?.prepared)
        return
      }
      if (node.kind === 'text') {
        // What the writer writes: a mark's runs, its prepared block, or its text.
        const into = node.role === 'title' ? titles : texts
        if (node.spans) paint(at, node.spans.map(span => span.text).join(''), 'literal', undefined, into)
        else if (node.text !== undefined) paint(at, node.text, node.display, node.measurement === 'prepared' ? node.block?.prepared : undefined, into)
        return
      }
      if (node.kind !== 'document') bodies.push({ at, id: node.id })
    },
    findings(list) {
      const out: string[] = []
      const add = (finding: string) => { if (out.length < MAX_FINDINGS) out.push(finding) }
      const listed = new Map<string, number>()
      for (const item of list.items) listed.set(item.id, (listed.get(item.id) ?? 0) + 1)
      /** The listed item or the outermost relation an identity belongs to. */
      const resolve = (id: string | undefined): string | undefined => {
        for (let steps = 0; id !== undefined && steps <= parent.size; steps++) {
          if (listed.has(id)) return id
          if (relational.has(id)) {
            for (let up = parent.get(id); up !== undefined && relational.has(up) && steps <= parent.size; up = parent.get(up), steps++) id = up
            return id
          }
          id = parent.get(id)
        }
        return undefined
      }
      const owned = new Map<string, Painted[]>(), unowned: Painted[] = []
      for (const text of texts) {
        const by = resolve(text.at)
        if (by === undefined) { unowned.push(text); continue }
        const list = owned.get(by)
        if (list) list.push(text); else owned.set(by, [text])
      }
      const outlined = new Map<string, number>(), marked = new Set<string>()
      for (const { at, id } of bodies) {
        const by = resolve(at)
        if (by === undefined) continue
        outlined.set(by, (outlined.get(by) ?? 0) + 1)
        if (id !== undefined) marked.add(JSON.stringify([by, id]))
      }
      for (const [id, want] of listed) {
        const got = appearances.get(id) ?? 0
        if (got !== want) add(`${id} is drawn ${got} time${got === 1 ? '' : 's'}, not ${want}`)
      }
      // Items listed under one id (a Class namespace and a class of one name)
      // own their texts together.
      const merged = new Map<string, DrawnContentItem>()
      for (const item of list.items) {
        const same = merged.get(item.id)
        merged.set(item.id, same ? {
          id: item.id,
          ...(same.texts && item.texts ? { texts: [...same.texts, ...item.texts] } : {}),
          ...(same.outline === false && item.outline === false ? { outline: false as const } : {}),
        } : item)
      }
      for (const item of merged.values()) {
        if (item.outline !== false && (appearances.get(item.id) ?? 0) > 0 && !outlined.get(item.id)) add(`${item.id} is drawn without its outline`)
        if (item.texts === undefined) continue
        const { missing, extra } = textDifference(item.texts, owned.get(item.id) ?? [])
        for (const text of missing) add(`${item.id} does not show its text ${quoted(text)}`)
        for (const text of extra) add(`${item.id} shows the text ${quoted(text.text)}, which its layout does not hold`)
      }
      // An outline the list names is that mark, drawn under its item.
      for (const item of list.items) {
        if (typeof item.outline === 'string' && (appearances.get(item.id) ?? 0) > 0 && !marked.has(JSON.stringify([item.id, item.outline]))) add(`${item.id} is drawn without its outline ${item.outline}`)
      }
      // Drawn relations between listed ends (an item, or an end a listed
      // relation names), by their outermost relation.
      const ends = new Set(listed.keys())
      for (const relation of list.relations) ends.add(relation.from).add(relation.to)
      const drawn = new Map<string, (DrawnRelation & { texts: readonly Painted[] })[]>()
      for (const connector of connectors) {
        if (connector.hidden || !ends.has(connector.from) || !ends.has(connector.to)) continue
        const id = resolve(connector.id) ?? connector.id
        const at = pair(connector.from, connector.to), relation = { ...connector, id, texts: owned.get(id) ?? [] }
        const same = drawn.get(at)
        if (same) same.push(relation); else drawn.set(at, [relation])
      }
      const wanted = list.relations.filter(relation => !relation.hidden)
      const exact = (relation: DrawnContentRelation, candidate: DrawnRelation & { texts: readonly Painted[] }) => {
        if (candidate.start !== relation.start || candidate.end !== relation.end || !candidate.inked) return false
        const { missing, extra } = textDifference(relation.texts ?? [], candidate.texts)
        return missing.length === 0 && extra.length === 0
      }
      const rest: DrawnContentRelation[] = []
      for (const relation of wanted) {
        const same = drawn.get(pair(relation.from, relation.to)) ?? []
        const keyed = relation.id !== undefined && same.some(candidate => candidate.id === relation.id)
        const at = same.findIndex(candidate => (!keyed || candidate.id === relation.id) && exact(relation, candidate))
        if (at >= 0) same.splice(at, 1); else rest.push(relation)
      }
      for (const relation of rest) {
        const same = drawn.get(pair(relation.from, relation.to)) ?? [], name = `relation ${relation.from} -> ${relation.to}`
        if (!same.length) { add(`${name} is not drawn`); continue }
        const own = relation.id === undefined ? -1 : same.findIndex(candidate => candidate.id === relation.id)
        const at = own >= 0 ? own : Math.max(0, same.findIndex(candidate => candidate.start === relation.start && candidate.end === relation.end))
        const [other] = same.splice(at, 1)
        if (other!.start !== relation.start || other!.end !== relation.end) add(`${name} (${other!.id}) is drawn with ${heads(other!.start, other!.end)}, not ${heads(relation.start, relation.end)}`)
        if (!other!.inked) add(`${name} (${other!.id}) is drawn without a path`)
        const { missing, extra } = textDifference(relation.texts ?? [], other!.texts)
        for (const text of missing) add(`${name} (${other!.id}) does not show its text ${quoted(text)}`)
        for (const text of extra) add(`${name} (${other!.id}) shows the text ${quoted(text.text)}, which its layout does not hold`)
      }
      for (const same of drawn.values()) for (const extra of same) add(`relation ${extra.from} -> ${extra.to} (${extra.id}) is drawn but not in the layout`)
      if (list.texts) {
        const { missing, extra } = textDifference(list.texts, unowned)
        for (const text of missing) add(`the drawing does not show the text ${quoted(text)}`)
        for (const text of extra) add(`the drawing shows the text ${quoted(text.text)}, which its layout does not hold`)
      }
      const title = textDifference(list.title === undefined ? [] : [list.title], titles)
      for (const text of title.missing) add(`the drawing does not show its title ${quoted(text)}`)
      for (const text of title.extra) add(`the drawing shows the title ${quoted(text.text)}, which its layout does not hold`)
      for (const [role, want] of Object.entries(list.marks ?? {})) {
        const got = roles.get(role) ?? 0
        if (got !== want) add(`${got} mark${got === 1 ? '' : 's'} of role ${role} ${got === 1 ? 'is' : 'are'} drawn, not ${want}`)
      }
      return out
    },
  }
}

/** A drawing's parts as the tally walks them: a group with its identity,
 * owner and children, or a leaf. A group shown only in an interactive state
 * (`interactive`: a hover tooltip) is not content. */
export type DrawnPart<T> = Readonly<{ identity?: DrawnIdentity; owner?: SceneOwner; interactive?: boolean; children: readonly T[] }> | Readonly<{ leaf: DrawnLeaf }>

/** The tally of a drawing's parts, walked in paint order: the Scene
 * document's nodes or the direct drawing's fragments. */
export function tallyDrawnParts<T>(parts: readonly T[], read: (part: T) => DrawnPart<T>, tally: DrawnContentTally = createDrawnContentTally()): DrawnContentTally {
  const visit = (nodes: readonly T[], enclosing: SceneOwner | undefined): void => {
    for (const node of nodes) {
      const part = read(node)
      if ('leaf' in part) { tally.leaf(part.leaf, enclosing); continue }
      if (part.interactive) continue
      tally.group(part.identity, part.owner, enclosing)
      visit(part.children, part.identity ? { id: part.identity.id, role: part.identity.role } : enclosing)
    }
  }
  visit(parts, undefined)
  return tally
}

/** The tally of a Scene document's parts. */
export function tallySceneContent(parts: SceneDoc['parts']): DrawnContentTally {
  return tallyDrawnParts<SceneNode>(parts, node => node.kind === 'group' ? { identity: node.identity, owner: node.owner, interactive: node.visibility === 'conditional', children: node.children.map(child => child.node) } : { leaf: node })
}

/** Refuse a drawing that does not show `list`. */
export function assertDrawnContent(list: DrawnContentList | undefined, tally: DrawnContentTally): void {
  if (!list) return
  const findings = tally.findings(list)
  if (findings.length) throw new DrawnContentError(findings)
}
