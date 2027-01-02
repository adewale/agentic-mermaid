import { TERMINAL_CERTIFICATION_LIMITS, TERMINAL_SHARED_CELL_OWNERS } from './terminal-limits.ts'
import { terminalPathAdmission } from './terminal-route.ts'

export { TERMINAL_CERTIFICATION_LIMITS } from './terminal-limits.ts'

import { renderContractDigest } from '../render-contract.ts'
import { observeWork } from '../performance-observations.ts'
import { secureTerminalHtmlOutput, terminalOutputPlainText } from '../terminal-security.ts'
import { type TerminalCell, type TerminalDocument, type TerminalOwner, type TerminalPort, terminalCellConnections, terminalGlyphForPaint, terminalOwnedStrokeMask, terminalStrokeProvenanceMatches, terminalUniformStrokeMask } from './terminal-document.ts'
import type { ColorMode } from './types.ts'
import { visualWidth, WIDE_CHAR_CONTINUATION } from './width.ts'

export type TerminalCertificationStatus = 'passed' | 'failed' | 'unverified'
export interface TerminalLayoutCertificationIssue {
  readonly code: string
  readonly status: Exclude<TerminalCertificationStatus, 'passed'>
  readonly message: string
  readonly elementId?: string
  readonly cell?: Readonly<{ column: number; row: number }>
}
export interface TerminalLayoutCertification {
  readonly version: 1
  readonly unit: 'cell'
  readonly scope: 'terminal-cells'
  readonly status: TerminalCertificationStatus
  /** Digest of the exact encoded text returned to this caller, not source/model data. */
  readonly outputDigest?: string
  readonly bounds?: Readonly<{ width: number; height: number }>
  readonly coverage: Readonly<{
    cells: number
    graphemes: number
    ownedCells: number
    unownedCells: number
    textAllocations: number
    textClusters: number
    identities: number
    ports: number
    markerContracts: number
  }>
  readonly budget: Readonly<{
    operations: number
    maxOperations: number
    outputCodeUnits: number
    maxOutputCodeUnits: number
    exhausted: boolean
    issuesTruncated: boolean
    projectionsTruncated: boolean
  }>
  readonly issues: readonly TerminalLayoutCertificationIssue[]
  /** Terminal representation choices are reported separately from cell-layout correctness. */
  readonly projections: readonly Readonly<{ feature: string; message: string }>[]
  readonly limitations: readonly string[]
}

export interface TerminalCertificationLimits {
  readonly maxOperations: number
  readonly maxOutputCodeUnits: number
  readonly maxIssues: number
}
const limitations = Object.freeze([
  'Checks cover the retained terminal cell projection and its emitted encoding, not pixel geometry, font ink or terminal emulator behavior.',
  'Identity and membership checks use the cell document declarations; they do not establish complete correspondence with every authored family model.',
  'Declared route bundles, perpendicular crossings and numeric marks may share cells; composition diagnostics distinguish rejected content from those intentional overlaps.',
  'Directional owned-ink connectivity is checked only for explicitly connected cell-document routes; other families retain endpoint and marker checks without a complete route proof.',
  'A passing cell contract does not certify aesthetic spacing, contrast or the legibility of a particular display.',
])
const identityKeys = new WeakMap<Pick<TerminalOwner, 'id' | 'kind'>, string>()
const keyOf = (owner: Pick<TerminalOwner, 'id' | 'kind'>) => {
  let key = identityKeys.get(owner)
  if (key === undefined) {
    key = JSON.stringify([owner.kind ?? 'node', owner.id])
    identityKeys.set(owner, key)
  }
  return key
}
const siteOf = (x: number, y: number) => `${x},${y}`
/** A stroke's arms: its bit, the step to the cell it points at, and that cell's bit pointing back. */
const ARMS = [
  [1, 0, -1, 4],
  [2, 1, 0, 8],
  [4, 0, 1, 1],
  [8, -1, 0, 2],
] as const

/** Cells shared by more owners than this (a bus, or a text its members
 * share) index their owners once per interned owner set for every route or
 * text owner checked through them, instead of scanning them per owner. */
const SHARED_CELL_INDEX = TERMINAL_SHARED_CELL_OWNERS

/** A shared owner set's positions by key, indexed once per certification:
 * every cell of a run shares one interned set. */
function sharedOwnerIndex(cell: TerminalCell, shared: Map<object, Map<string, number>>, visit: () => void): Map<string, number> {
  let index = shared.get(cell.owners)
  if (!index) {
    visit() // index map before allocation
    index = new Map()
    for (let at = 0; at < cell.owners.length; at++) {
      visit() // one scanned owner and its map slot
      index.set(keyOf(cell.owners[at]!), at)
    }
    shared.set(cell.owners, index)
  }
  return index
}

function liveOwnedMask(document: TerminalDocument, owner: TerminalOwner, x: number, y: number, visit: () => void, shared: Map<object, Map<string, number>>): number {
  visit() // one translated point predicate; two neighbor bits are one mask predicate
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || y < 0) return 0
  const cell = document.cell(x, y)
  if (!cell || !cell.glyph.trim() || cell.width !== 1) return 0
  let owned = false,
    ownMask = 0
  if (cell.owners.length > SHARED_CELL_INDEX) {
    const at = sharedOwnerIndex(cell, shared, visit).get(keyOf(owner))
    if (at !== undefined) {
      owned = true
      ownMask = terminalOwnedStrokeMask(cell, at)
    }
  } else
    for (let index = 0; index < cell.owners.length; index++) {
      visit()
      if (keyOf(cell.owners[index]!) === keyOf(owner)) {
        owned = true
        ownMask = terminalOwnedStrokeMask(cell, index)
      }
    }
  if (!owned) return 0
  return cell.kind === 'stroke' ? ownMask : cell.kind === 'marker' ? (cell.marker?.direction === 'L' || cell.marker?.direction === 'R' ? 10 : cell.marker?.direction === 'T' || cell.marker?.direction === 'B' ? 5 : 0) : 0
}

/** Certify the final cell document without rerendering, inferring boxes or lowering a pixel Scene. */
export function certifyTerminalLayout(document: TerminalDocument | undefined, output: string, colorMode: ColorMode, limits: TerminalCertificationLimits = TERMINAL_CERTIFICATION_LIMITS): TerminalLayoutCertification {
  for (const name of ['maxOperations', 'maxOutputCodeUnits', 'maxIssues'] as const) if (!Number.isSafeInteger(limits[name]) || limits[name] < 0 || limits[name] > TERMINAL_CERTIFICATION_LIMITS[name]) throw new RangeError(`Terminal certification ${name} must be within its bounded default.`)
  observeWork('terminal-certification', 1)
  const coverage = { cells: 0, graphemes: 0, ownedCells: 0, unownedCells: 0, textAllocations: 0, textClusters: 0, identities: 0, ports: 0, markerContracts: 0 }
  const issues: TerminalLayoutCertificationIssue[] = []
  const projections: Array<Readonly<{ feature: string; message: string }>> = []
  const issueKeys = new Set<string>()
  let operations = 0,
    exhausted = false,
    issuesTruncated = false,
    projectionsTruncated = false,
    status: TerminalCertificationStatus = 'passed'
  const add = (code: string, issueStatus: Exclude<TerminalCertificationStatus, 'passed'>, message: string, elementId?: string, x?: number, y?: number) => {
    if (issueStatus === 'failed' || status === 'passed') status = issueStatus
    const issueKey = JSON.stringify([code, elementId ?? null])
    if (issueKeys.has(issueKey)) return
    issueKeys.add(issueKey)
    if (issues.length >= limits.maxIssues) {
      issuesTruncated = true
      return
    }
    issues.push(Object.freeze({ code, status: issueStatus, message, ...(elementId === undefined ? {} : { elementId }), ...(x === undefined || y === undefined ? {} : { cell: Object.freeze({ column: x, row: y }) }) }))
  }
  const budgetExceeded = Symbol('terminal certification budget')
  const sharedCells = new Map<object, Map<string, number>>()
  const visit = () => {
    if (operations >= limits.maxOperations) {
      exhausted = true
      throw budgetExceeded
    }
    operations++
  }
  let outputDigest: string | undefined
  if (output.length > limits.maxOutputCodeUnits) {
    exhausted = true
    add('TERMINAL_CERTIFICATION_LIMIT', 'unverified', 'The final encoded output exceeds the bounded certification scan.')
  } else outputDigest = renderContractDigest(output)
  let bounds: TerminalLayoutCertification['bounds']
  if (!document) add('TERMINAL_DOCUMENT_UNAVAILABLE', 'unverified', 'This renderer returned text without a retained cell document.')
  else if (!exhausted)
    try {
      if (document.hasTerminalPathWitnessState?.()) visit() // newly added witness iterator before evidence allocation
      const evidence = document.layoutEvidence()
      bounds = Object.freeze({ width: evidence.width, height: evidence.height })
      const widths = evidence.emittedWidths
      if (!widths || evidence.emittedText === undefined || evidence.colorMode === undefined) {
        add('TERMINAL_EMISSION_UNAVAILABLE', 'unverified', 'The cell document has no current final serialization evidence.')
      } else {
        const secured = evidence.colorMode === 'html' ? secureTerminalHtmlOutput(evidence.emittedText) : evidence.emittedText
        if (evidence.colorMode !== colorMode || secured !== output) add('TERMINAL_OUTPUT_MISMATCH', 'failed', "The returned bytes do not match this cell document's final encoding.")
        const plain = terminalOutputPlainText(output, colorMode)
        const lines = widths.length === 0 && plain === '' ? [] : plain.split('\n')
        if (lines.length !== widths.length) add('TERMINAL_OUTPUT_ROWS', 'failed', 'The emitted row count differs from the cell projection.')
        for (let y = 0; y < widths.length; y++) {
          visit()
          const width = widths[y]!
          if (!Number.isSafeInteger(width) || width < 0 || width > evidence.width) {
            add('TERMINAL_OUTPUT_EXTENT', 'failed', 'An emitted row has invalid cell bounds.', undefined, 0, y)
            continue
          }
          let expected = ''
          for (let x = 0; x < width; x++) {
            visit()
            const glyph = document.cell(x, y)?.glyph ?? ' '
            if (glyph !== WIDE_CHAR_CONTINUATION) expected += glyph
          }
          if (lines[y] !== expected) add('TERMINAL_OUTPUT_CELLS', 'failed', 'The emitted text differs from the retained final cells.', undefined, 0, y)
        }
      }
      const owners = new Map<string, TerminalOwner>(),
        byId = new Map<string, TerminalOwner[]>()
      for (const owner of evidence.owners) {
        visit()
        coverage.identities++
        owners.set(keyOf(owner), owner)
        const identities = byId.get(owner.id) ?? []
        identities.push(owner)
        byId.set(owner.id, identities)
      }
      for (const owner of owners.values()) {
        visit()
        if (owner.parent) {
          const parent = owners.get(keyOf(owner.parent))
          if (!parent) add('TERMINAL_PARENT_UNAVAILABLE', 'unverified', 'A parent reference has no retained identity declaration.', owner.id)
          else if (
            parent.members &&
            !parent.members.some(member => {
              visit()
              return member === owner.id
            })
          )
            add('TERMINAL_MEMBERSHIP_MISMATCH', 'failed', 'The declared parent does not include its child in its explicit membership.', owner.id)
        }
        if (owner.annotationTarget) {
          visit()
          if (!owners.has(keyOf(owner.annotationTarget))) add('TERMINAL_ANNOTATION_TARGET_UNAVAILABLE', 'unverified', 'An annotation target reference has no retained identity declaration.', owner.id)
        }
        const members = new Set<string>()
        for (const member of owner.members ?? []) {
          visit()
          if (members.has(member)) add('TERMINAL_MEMBERSHIP_DUPLICATE', 'failed', `Member ${member} is declared more than once.`, owner.id)
          members.add(member)
          const candidates = byId.get(member)
          if (!candidates?.length) add('TERMINAL_MEMBER_UNAVAILABLE', 'unverified', `Member ${member} has no retained identity declaration.`, owner.id)
          else if (
            candidates.every(child => {
              visit()
              return child.parent && keyOf(child.parent) !== keyOf(owner)
            })
          )
            add('TERMINAL_MEMBERSHIP_MISMATCH', 'failed', `Member ${member} declares a different parent.`, owner.id)
        }
        for (const endpoint of [owner.from, owner.to])
          if (endpoint !== undefined) {
            visit()
            if (!byId.has(endpoint)) add('TERMINAL_ENDPOINT_UNAVAILABLE', 'unverified', `Endpoint ${endpoint} has no retained identity declaration.`, owner.id)
          }
      }
      const frames = new Map<string, { x: number; y: number; width: number; height: number }>()
      const containers: Array<readonly [TerminalOwner, { x: number; y: number; width: number; height: number }]> = []
      const cards: Array<readonly [TerminalOwner, { x: number; y: number; width: number; height: number }]> = []
      for (const [owner, bounds] of evidence.declarations) {
        visit()
        frames.set(keyOf(owner), bounds)
        if (['group', 'cluster', 'subgraph'].includes(owner.kind ?? '')) containers.push([owner, bounds])
        else if ((owner.kind ?? 'node') === 'node' || owner.kind === 'compartment') cards.push([owner, bounds])
      }
      // A container's interior shows what belongs to it. A card drawn wholly
      // inside a container that is not one of its declared ancestors reads as
      // that container's member without touching the border checked below.
      // A note sits with what it annotates, so it may share its target's
      // containers.
      const isAncestor = (card: TerminalOwner, container: string): boolean => {
        for (const start of [card, card.annotationTarget && owners.get(keyOf(card.annotationTarget))]) {
          let parent = start ? start.parent : undefined
          for (let depth = 0; parent && depth <= owners.size; depth++) {
            visit()
            const key = keyOf(parent)
            if (key === container) return true
            parent = owners.get(key)?.parent
          }
        }
        return false
      }
      // Whether a container holds what a card annotates (not the card's own parents).
      const annotates = (card: TerminalOwner, container: string): boolean => isAncestor({ id: card.id, kind: card.kind, ...(card.annotationTarget ? { annotationTarget: card.annotationTarget } : {}) }, container)
      // A container's border shows where it ends. A card painted over that
      // border hides it, whichever container the card belongs to; routes may
      // cross it and labels may sit on it.
      for (const [container, frame] of containers) {
        const key = keyOf(container)
        const border = (x: number, y: number, along: number) => {
          visit()
          const cell = document.cell(x, y)
          if (!cell || (cell.kind !== 'text' && !cell.glyph.trim())) return
          if (cell.owners.some(owner => keyOf(owner) === key)) {
            // Another frame or a route drawn along this border merges into
            // it and reads as part of it: a fragment frame along a box, a
            // route along a subgraph. A route crosses a border only
            // perpendicularly; its end's junction on the frame (the border's
            // run and the edge's own port) is no run along it.
            const across = 15 & ~along
            const merged = cell.owners.findIndex((owner, index) => {
              if ((owner.kind !== 'compartment' && owner.kind !== 'edge') || keyOf(owner) === key) return false
              const mask = terminalOwnedStrokeMask(cell, index)
              if (owner.kind === 'edge' && (mask & along) === along && (mask & across) !== 0 && (mask & across) !== across) return false
              return (mask & along) !== 0
            })
            if (merged >= 0) add('TERMINAL_FRAME_OCCLUDED', 'failed', `A ${cell.owners[merged]!.kind === 'edge' ? 'route' : 'frame'} runs along another owner's container border.`, cell.owners[merged]!.id, x, y)
            return
          }
          const card = cell.owners.find(owner => (owner.kind ?? 'node') === 'node' || owner.kind === 'compartment')
          // A note whose target the container holds sits with that target;
          // where its other targets lie outside, it crosses the border.
          if (card && !(card.annotationTarget && annotates(card, key))) add('TERMINAL_FRAME_OCCLUDED', 'failed', 'A card is painted over another owner\'s container border.', card.id, x, y)
        }
        for (let x = frame.x; x < frame.x + frame.width; x++) { border(x, frame.y, 10); if (frame.height > 1) border(x, frame.y + frame.height - 1, 10) }
        for (let y = frame.y + 1; y < frame.y + frame.height - 1; y++) { border(frame.x, y, 5); if (frame.width > 1) border(frame.x + frame.width - 1, y, 5) }
      }
      // A card's border shows where the card ends, as a container's does: a
      // route drawn along it reads as part of the card. Routes end at a
      // card's face, perpendicular to it.
      for (const [card, box] of cards) {
        const key = keyOf(card)
        const border = (x: number, y: number, along: number) => {
          visit()
          const cell = document.cell(x, y)
          if (cell?.kind !== 'stroke' || !cell.owners.some(owner => keyOf(owner) === key)) return
          const across = 15 & ~along
          const merged = cell.owners.findIndex((owner, index) => {
            if (owner.kind !== 'edge') return false
            const mask = terminalOwnedStrokeMask(cell, index)
            return (mask & along) !== 0 && !((mask & along) === along && (mask & across) !== 0 && (mask & across) !== across)
          })
          if (merged >= 0) add('TERMINAL_FRAME_OCCLUDED', 'failed', 'A route runs along a card\'s border.', cell.owners[merged]!.id, x, y)
        }
        for (let x = box.x; x < box.x + box.width; x++) { border(x, box.y, 10); if (box.height > 1) border(x, box.y + box.height - 1, 10) }
        for (let y = box.y + 1; y < box.y + box.height - 1; y++) { border(box.x, y, 5); if (box.width > 1) border(box.x + box.width - 1, y, 5) }
      }
      for (const [card, box] of cards) {
        for (const [container, frame] of containers) {
          visit()
          if (box.x > frame.x && box.y > frame.y && box.x + box.width < frame.x + frame.width && box.y + box.height < frame.y + frame.height && !isAncestor(card, keyOf(container)))
            add('TERMINAL_FRAME_INTRUDED', 'failed', `A card sits inside container ${container.id}, which it does not belong to.`, card.id, box.x, box.y)
        }
      }
      // A frame a producer declares is closed: its four corners join their two
      // sides and its sides run unbroken. A cell may carry more ports (a
      // route's junction, a divider's tee) or be replaced by the frame's own
      // title, tab, fold or shape-cue corner, or by the end marker of a route
      // to it; openings the producer declares stay open.
      const drawn = new Set<string>()
      for (const [owner, box, openings] of evidence.frames) {
        const key = keyOf(owner), open = new Set(openings.map(({ x, y }) => `${x},${y}`))
        drawn.add(key)
        const right = box.x + box.width - 1, bottom = box.y + box.height - 1
        const closed = (x: number, y: number, required: number): boolean => {
          visit()
          if (open.has(`${x},${y}`)) return true
          const cell = document.cell(x, y)
          if (!cell) return false
          // The frame's own title (its spaces included), tab, fold or cue corner.
          if ((cell.kind === 'text' || cell.kind === 'mark' || cell.kind === 'marker') && cell.owners.some(other => keyOf(other) === key)) return true
          if (((terminalCellConnections(cell) | (cell.kind === 'stroke' ? cell.stroke?.mask ?? 0 : 0)) & required) === required) return true // a rounded corner's glyph has no port table
          return cell.kind === 'marker' && cell.owners.some(other => other.kind === 'edge' && (other.from === owner.id || other.to === owner.id))
        }
        const report = (x: number, y: number, required: number, part: string) => { if (!closed(x, y, required)) add('TERMINAL_FRAME_OPEN', 'failed', `The frame of ${owner.id} is broken at its ${part}.`, owner.id, x, y) }
        report(box.x, box.y, 6, 'top-left corner'); report(right, box.y, 12, 'top-right corner')
        report(box.x, bottom, 3, 'bottom-left corner'); report(right, bottom, 9, 'bottom-right corner')
        for (let x = box.x + 1; x < right; x++) { report(x, box.y, 10, 'top side'); report(x, bottom, 10, 'bottom side') }
        for (let y = box.y + 1; y < bottom; y++) { report(box.x, y, 5, 'left side'); report(right, y, 5, 'right side') }
      }
      type Witness = { admission: NonNullable<ReturnType<typeof terminalPathAdmission>>; dx: number; dy: number; start?: TerminalPort; end?: TerminalPort; valid: boolean; starts: number; ends: number }
      let candidates: Map<string, Witness | null> | undefined
      // Registration/overlay work is charged once in this same final operation budget.
      for (let count = 0; count < evidence.pathWitnessWork + evidence.strokeProvenanceWork; count++) visit()
      if (evidence.pathWitnesses) {
        visit()
        candidates = new Map() // candidate-table capacity before allocation
        for (const descriptor of evidence.pathWitnesses!) {
          visit() // descriptor and runtime authority inspection
          if (!descriptor) continue
          const admission = terminalPathAdmission(descriptor.token),
            owner = owners.get(keyOf(descriptor.owner))
          if (!admission || !owner || owner.route !== 'connected' || owner.id !== admission.owner.id || owner.from !== admission.owner.from || owner.to !== admission.owner.to) continue
          visit() // translated extent predicate
          const { dx, dy } = descriptor
          if (!Number.isSafeInteger(dx) || !Number.isSafeInteger(dy) || !Number.isSafeInteger(dx + admission.width) || !Number.isSafeInteger(dy + admission.height) || dx < 0 || dy < 0) continue
          const key = keyOf(owner)
          if (candidates.has(key)) {
            candidates.set(key, null)
            continue
          }
          visit()
          visit() // candidate record and map slot, before allocation
          candidates.set(key, { admission, dx, dy, valid: true, starts: 0, ends: 0 })
        }
        if (candidates.size) {
          for (let header = 0; header < 9; header++) visit() // evidence object, iterators and generator factories/objects before allocation
          for (const [owner, port] of document.layoutEvidence().ports) {
            visit() // exact live-port binding before deciding whether a cell Map is needed
            const candidate = candidates.get(keyOf(owner))
            if (!candidate) continue
            const expected = port.end === 'start' ? candidate.admission.route.source : candidate.admission.route.target
            if (port.end !== expected.end || port.nodeId !== expected.nodeId || port.side !== expected.side || port.x !== expected.x + candidate.dx || port.y !== expected.y + candidate.dy || port.markerProjection || port.boundary?.id !== expected.boundary?.id || port.boundary?.kind !== expected.boundary?.kind)
              candidate.valid = false
            if (port.end === 'start') {
              candidate.starts++
              candidate.start = port
            } else {
              candidate.ends++
              candidate.end = port
            }
          }
        }
      }
      const connected = new Map<string, { owner: TerminalOwner; ports: TerminalPort[]; cells?: Map<string, number>; witness?: Witness }>()
      for (const owner of owners.values()) {
        visit()
        if (owner.route === 'connected') {
          const candidate = candidates?.get(keyOf(owner)),
            witness = candidate?.valid && candidate.starts === 1 && candidate.ends === 1 ? candidate : undefined
          if (witness) {
            visit()
            visit()
            visit()
          } // new connected record, ports array and map slot before allocation
          connected.set(keyOf(owner), witness ? { owner, ports: [], witness } : { owner, ports: [], cells: new Map() })
        }
      }
      // Routes that join declared ports, whose every stroke arm must lead
      // on, and the cells of those ports.
      const ported = new Set<string>(),
        portSites = new Set<string>()
      for (const [owner, port] of document.layoutEvidence().ports) {
        visit()
        ported.add(keyOf(owner))
        portSites.add(keyOf(owner) + '\0' + siteOf(port.x, port.y))
      }
      const expectedText = new Set<string>()
      for (const allocation of evidence.textAllocations) {
        visit()
        coverage.textAllocations++
        const { text } = allocation
        for (const [row, clusters] of text.lines.entries())
          for (const cluster of clusters) {
            visit()
            coverage.textClusters++
            const x = allocation.x + cluster.x,
              y = allocation.y + row,
              cell = document.cell(x, y)
            expectedText.add(siteOf(x, y))
            if (widths && (y >= widths.length || x + cluster.width > widths[y]!)) add('TERMINAL_TEXT_OMITTED', 'failed', 'Retained measured text falls outside the emitted cell extent.', allocation.owners[0]?.id, x, y)
            else if (!cell || cell.kind !== 'text' || cell.glyph !== cluster.glyph || cell.width !== cluster.width || cell.head !== x) add('TERMINAL_TEXT_CHANGED', 'failed', 'Retained measured text does not survive in the final cells.', allocation.owners[0]?.id, x, y)
            else {
              const checkOwners = (expected: readonly TerminalOwner[]) => {
                const index = cell.owners.length > SHARED_CELL_INDEX ? sharedOwnerIndex(cell, sharedCells, visit) : undefined
                for (const owner of expected) {
                  visit()
                  if (
                    index
                      ? !index.has(keyOf(owner))
                      : !cell.owners.some(actual => {
                          visit()
                          return keyOf(actual) === keyOf(owner)
                        })
                  )
                    add('TERMINAL_TEXT_OWNER_CHANGED', 'failed', 'Measured text lost its declared owner.', owner.id, x, y)
                }
              }
              checkOwners(allocation.owners)
              for (const attribution of allocation.attributions ?? []) {
                visit()
                const { bounds } = attribution
                if (x >= bounds.x && x + cluster.width <= bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height) checkOwners(attribution.owners)
              }
            }
          }
        for (const row of text.emptyRows) {
          visit()
          if (widths && allocation.y + row >= widths.length) add('TERMINAL_EMPTY_TEXT_ROW_OMITTED', 'unverified', 'An authored empty text row is not distinguishable in the emitted extent.', allocation.owners[0]?.id)
        }
      }
      // A large shared cell's per-owner checks depend only on its interned
      // owner set and, for a stroke, the one direction set every owner keeps
      // there. Each such set is checked once; every cell then checks its own
      // ink and the frames its owners' containers allocate.
      const sharedSets = new Map<object, { clean: boolean; edgeGroups: number; frames: ReadonlySet<{ x: number; y: number; width: number; height: number }> }>()
      const sharedSet = (set: readonly TerminalOwner[]) => {
        let summary = sharedSets.get(set)
        if (!summary) {
          visit() // summary and map slot before allocation
          const groups = new Set<string>(),
            containers = new Set<{ x: number; y: number; width: number; height: number }>()
          let clean = true
          for (const owner of set) {
            visit()
            if (owner.kind === 'edge') groups.add(owner.bundle ? 'bundle\0' + owner.bundle : 'edge\0' + keyOf(owner))
            // A connected owner without a path witness collects its cells one by one.
            if (connected.get(keyOf(owner))?.cells || !owners.has(keyOf(owner))) clean = false
            if (owner.parent && (['group', 'cluster', 'subgraph'].includes(owner.parent.kind) || owner.kind === 'compartment')) {
              const frame = frames.get(keyOf(owner.parent))
              if (frame) containers.add(frame)
            }
          }
          summary = { clean, edgeGroups: groups.size, frames: containers }
          sharedSets.set(set, summary)
        }
        return summary
      }
      const edgeLabels = new Map<NonNullable<TerminalCell['textBlock']>, TerminalOwner>()
      // A route between two members of one undrawn container (two states of
      // one concurrency region, whose bounds are a divider and its
      // composite's sides) stays inside it: crossing a divider it would read
      // as joining two regions. A drawn frame shows where a route leaves it,
      // except round a self-loop: a loop and its label stay inside the frame
      // of the container holding its node, clear of the border, or they
      // read as leaving it and coming back.
      type Enclosure = { x: number; y: number; width: number; height: number; loop: boolean }
      const enclosing = new Map<string, Enclosure | undefined>()
      const enclosingFrame = (edge: TerminalOwner): Enclosure | undefined => {
        const key = keyOf(edge)
        if (enclosing.has(key)) return enclosing.get(key)
        const parentOf = (id: string | undefined) => {
          const candidates = id === undefined ? [] : byId.get(id) ?? []
          return candidates.length === 1 && candidates[0]!.parent && ['group', 'cluster', 'subgraph'].includes(candidates[0]!.parent.kind) ? keyOf(candidates[0]!.parent) : undefined
        }
        const from = parentOf(edge.from), bounds = from !== undefined && from === parentOf(edge.to) ? frames.get(from) : undefined
        const frame = !bounds ? undefined
          : !drawn.has(from!) ? { ...bounds, loop: false }
            : edge.from === edge.to ? { x: bounds.x + 1, y: bounds.y + 1, width: bounds.width - 2, height: bounds.height - 2, loop: true } : undefined
        enclosing.set(key, frame)
        return frame
      }
      for (const [x, y, cell] of document.entries()) {
        visit()
        coverage.cells++
        if (cell.kind === 'text' && cell.textBlock && cell.owners.length === 1 && cell.owners[0]!.kind === 'edge') edgeLabels.set(cell.textBlock, cell.owners[0]!)
        const visible = cell.kind === 'text' || cell.glyph.trim().length !== 0
        if (visible && widths && (y >= widths.length || x >= widths[y]!)) add('TERMINAL_CELL_OMITTED', 'failed', 'Visible document content lies outside the emitted cell extent.', cell.owners[0]?.id, x, y)
        if (cell.owners.length) coverage.ownedCells++
        else if (visible) {
          coverage.unownedCells++
          add('TERMINAL_CELL_OWNER_UNAVAILABLE', 'unverified', 'A visible cell has no declared semantic ownership.', undefined, x, y)
        }
        const directionalStroke = cell.kind === 'stroke' && (cell.stroke?.mask ?? terminalCellConnections(cell)) !== 0
        // A large shared cell whose owners all keep one direction set passes
        // the per-owner checks below exactly when its set passes them (two
        // such edges never cross perpendicularly, so two edge groups overlap)
        // and its own ink and container frames do. Any failure repeats those
        // checks, with their issues.
        let checked = false
        const uniform = cell.owners.length > SHARED_CELL_INDEX ? (cell.kind === 'stroke' ? terminalUniformStrokeMask(cell) : 0) : undefined
        if (uniform !== undefined) {
          const shared = sharedSet(cell.owners)
          visit()
          checked = shared.clean && (cell.kind !== 'stroke' || (Number.isInteger(uniform) && uniform >= 0 && uniform <= 15 && !(directionalStroke && (!uniform || shared.edgeGroups > 1)) && terminalStrokeProvenanceMatches(cell, uniform)))
          for (const frame of shared.frames) {
            if (!checked) break
            visit()
            if (x < frame.x || x >= frame.x + frame.width || y < frame.y || y >= frame.y + frame.height) checked = false
          }
        }
        // Edges of one declared bundle may share directions; edges of two
        // different bundles (or unbundled edges) only cross perpendicularly.
        // When every edge of a large shared cell passes that as a whole, no
        // pair needs the pairwise scan below; any failure takes that scan.
        let separated = false
        if (!checked && directionalStroke && cell.owners.length > SHARED_CELL_INDEX) {
          const groups = new Map<string, number>()
          for (let ownerIndex = 0; ownerIndex < cell.owners.length; ownerIndex++) {
            const owner = cell.owners[ownerIndex]!
            if (owner.kind !== 'edge') continue
            const group = owner.bundle ? 'bundle\0' + owner.bundle : 'edge\0' + keyOf(owner),
              mask = terminalOwnedStrokeMask(cell, ownerIndex),
              previous = groups.get(group)
            if (previous === undefined) groups.set(group, mask)
            else if (previous !== mask) groups.set(group, -1)
          }
          const masks = [...groups.values()]
          separated = masks.length <= 1 || (masks.length === 2 && ((masks[0] === 10 && masks[1] === 5) || (masks[0] === 5 && masks[1] === 10)))
        }
        let strokeUnion = 0
        for (let ownerIndex = 0; !checked && ownerIndex < cell.owners.length; ownerIndex++) {
          const owner = cell.owners[ownerIndex]!
          visit()
          const ownMask = cell.kind === 'stroke' ? terminalOwnedStrokeMask(cell, ownerIndex) : 0
          if (cell.kind === 'stroke') {
            strokeUnion |= ownMask
            if (!Number.isInteger(ownMask) || ownMask < 0 || ownMask > 15 || (directionalStroke && owner.kind === 'edge' && !ownMask)) add('TERMINAL_STROKE_PROVENANCE_CHANGED', 'failed', 'A visible route stroke lacks its original owner directions.', owner.id, x, y)
            if (directionalStroke && owner.kind === 'edge' && !separated)
              for (let previous = 0; previous < ownerIndex; previous++) {
                visit()
                const other = cell.owners[previous]!
                if (other.kind !== 'edge' || (owner.bundle && owner.bundle === other.bundle)) continue
                const otherMask = terminalOwnedStrokeMask(cell, previous)
                if (!((ownMask === 10 && otherMask === 5) || (ownMask === 5 && otherMask === 10))) add('TERMINAL_ROUTE_OVERLAP', 'failed', 'Unbundled routes share directions or turn at an occupied route cell.', owner.id, x, y)
              }
          }
          const route = connected.get(keyOf(owner))
          if (route?.cells && cell.glyph.trim() && cell.width === 1) {
            const mask = cell.kind === 'stroke' ? ownMask : cell.kind === 'marker' ? (cell.marker?.direction === 'L' || cell.marker?.direction === 'R' ? 10 : cell.marker?.direction === 'T' || cell.marker?.direction === 'B' ? 5 : undefined) : undefined
            if (mask) route.cells.set(siteOf(x, y), mask)
          }
          if (!owners.has(keyOf(owner))) add('TERMINAL_CELL_OWNER_UNKNOWN', 'failed', 'A final cell names an undeclared identity.', owner.id, x, y)
          if (owner.parent && (['group', 'cluster', 'subgraph'].includes(owner.parent.kind) || owner.kind === 'compartment')) {
            const frame = frames.get(keyOf(owner.parent))
            if (frame && (x < frame.x || x >= frame.x + frame.width || y < frame.y || y >= frame.y + frame.height)) add('TERMINAL_PARENT_FRAME_BREACH', 'failed', 'Owned content escapes its independently allocated container frame.', owner.id, x, y)
          } else if (owner.kind === 'edge') {
            const frame = enclosingFrame(owner)
            if (frame && (x < frame.x || x >= frame.x + frame.width || y < frame.y || y >= frame.y + frame.height)) add('TERMINAL_PARENT_FRAME_BREACH', 'failed', frame.loop ? 'A self-loop or its label crosses the frame of the container holding its node.' : 'A route between two members of one undrawn container (a concurrency region) leaves it.', owner.id, x, y)
          }
        }
        // Every arm of a ported route's stroke leads on: into another route
        // stroke that meets it, a marker, a label, a card's border or its
        // own port (a message from outside the diagram starts at one).
        if (directionalStroke && cell.owners.length && cell.owners.every(owner => owner.kind === 'edge' && (owner.route === 'connected' || ported.has(keyOf(owner))))) {
          const arms = cell.stroke?.mask ?? terminalCellConnections(cell)
          for (const [bit, dx, dy, opposite] of ARMS) {
            if (!(arms & bit)) continue
            visit()
            const next = x + dx >= 0 && y + dy >= 0 ? document.cell(x + dx, y + dy) : undefined,
              nextArms = next?.kind === 'stroke' ? (next.stroke?.mask ?? terminalCellConnections(next)) : 0
            const meets = next?.glyph.trim() || next?.kind === 'text'
              ? next.kind !== 'stroke' || !nextArms || !next.owners.every(owner => owner.kind === 'edge') || (nextArms & opposite) !== 0
              : cell.owners.some(owner => portSites.has(keyOf(owner) + '\0' + siteOf(x + dx, y + dy)))
            if (!meets) add('TERMINAL_ROUTE_STUB', 'failed', 'A route stroke has an arm that leads to no stroke, marker, label or card.', cell.owners[0]!.id, x, y)
          }
          // A stroke of one arm (a half glyph) is where its ink ends. A
          // route ends only at its marker, its label or its own port; one
          // that doubles back over itself ends in open space instead.
          const end = ARMS.find(([bit]) => arms === bit)
          if (end) {
            visit()
            const [, dx, dy] = end,
              beyond = x - dx >= 0 && y - dy >= 0 ? document.cell(x - dx, y - dy) : undefined
            const meets = beyond?.kind === 'marker' || beyond?.kind === 'text' || cell.owners.some(owner => portSites.has(keyOf(owner) + '\0' + siteOf(x, y)) || portSites.has(keyOf(owner) + '\0' + siteOf(x - dx, y - dy)))
            if (!meets) add('TERMINAL_ROUTE_STUB', 'failed', 'A route stroke ends in open space, away from its marker, label and ports.', cell.owners[0]!.id, x, y)
          }
        }
        if (!checked && cell.kind === 'stroke' && cell.owners.length && !terminalStrokeProvenanceMatches(cell, strokeUnion)) add('TERMINAL_STROKE_PROVENANCE_CHANGED', 'failed', 'Final stroke ink disagrees with its original owner contributions.', cell.owners[0]?.id, x, y)
        if (cell.glyph === WIDE_CHAR_CONTINUATION) {
          const head = document.cell(cell.head, y)
          if (!head || head.glyph === WIDE_CHAR_CONTINUATION || cell.head >= x || cell.head + cell.width <= x || head.width !== cell.width) add('TERMINAL_GRAPHEME_CONTINUATION', 'failed', 'A wide grapheme continuation has no complete head.', cell.owners[0]?.id, x, y)
          else if (
            head.kind !== cell.kind ||
            head.owners.length !== cell.owners.length ||
            head.owners.some(owner => {
              visit()
              return !cell.owners.some(candidate => {
                visit()
                return keyOf(candidate) === keyOf(owner)
              })
            })
          )
            add('TERMINAL_GRAPHEME_OWNER_SPLIT', 'failed', 'A wide grapheme has inconsistent semantic ownership across its cells.', head.owners[0]?.id, x, y)
          continue
        }
        coverage.graphemes++
        const expectedGlyph = terminalGlyphForPaint(cell)
        if (expectedGlyph !== undefined && cell.glyph !== expectedGlyph) add('TERMINAL_PRIMITIVE_GLYPH_CHANGED', 'failed', 'A final glyph disagrees with its retained typed stroke, marker or numeric mark.', cell.owners[0]?.id, x, y)
        if (cell.head !== x || cell.width !== visualWidth(cell.glyph) || cell.width < 1) add('TERMINAL_GRAPHEME_HEAD', 'failed', 'A final grapheme has inconsistent cell width or head coordinates.', cell.owners[0]?.id, x, y)
        for (let offset = 1; offset < cell.width; offset++) {
          visit()
          const continuation = document.cell(x + offset, y)
          if (continuation?.glyph !== WIDE_CHAR_CONTINUATION || continuation.head !== x || continuation.width !== cell.width) add('TERMINAL_GRAPHEME_SPLIT', 'failed', 'A wide grapheme has lost a protected continuation cell.', cell.owners[0]?.id, x, y)
        }
        if (cell.kind === 'text' && !expectedText.has(siteOf(x, y))) add('TERMINAL_TEXT_MEASUREMENT_UNAVAILABLE', 'unverified', 'A painted text cell has no retained measured allocation.', cell.owners[0]?.id, x, y)
      }
      for (const [owner, port] of evidence.ports) {
        visit()
        coverage.ports++
        connected.get(keyOf(owner))?.ports.push(port)
        if (port.markers) coverage.markerContracts++
        else add('TERMINAL_MARKER_CONTRACT_UNAVAILABLE', 'unverified', 'An endpoint has no independent marker expectation.', owner.id, port.x, port.y)
        const endpoint = port.end === 'start' ? owner.from : owner.to
        if (endpoint !== undefined && endpoint !== port.nodeId) add('TERMINAL_PORT_ENDPOINT_MISMATCH', 'failed', 'The allocated port disagrees with the declared endpoint identity.', owner.id, port.x, port.y)
        if (!byId.has(port.nodeId)) add('TERMINAL_PORT_TARGET_UNAVAILABLE', 'unverified', 'A port target has no retained identity declaration.', owner.id, port.x, port.y)
        if (port.boundary) {
          const boundaryKey = keyOf(port.boundary),
            seen = new Set<string>()
          let item = owners.get(keyOf({ id: port.nodeId, kind: 'node' })),
            ancestor = false
          while (item?.parent) {
            visit()
            const parentKey = keyOf(item.parent)
            if (seen.has(parentKey)) break
            seen.add(parentKey)
            if (parentKey === boundaryKey) {
              ancestor = true
              break
            }
            item = owners.get(parentKey)
          }
          if (!ancestor || !['group', 'cluster', 'subgraph'].includes(port.boundary.kind)) add('TERMINAL_PORT_BOUNDARY_MISMATCH', 'failed', 'The physical port boundary is not a declared container ancestor of its authored endpoint.', owner.id, port.x, port.y)
          const frame = frames.get(boundaryKey)
          if (!frame) add('TERMINAL_PORT_BOUNDARY_UNAVAILABLE', 'unverified', 'The physical port boundary has no allocated frame.', owner.id, port.x, port.y)
          else if (!port.markerProjection) {
            const horizontal = port.side === 'L' || port.side === 'R'
            const distance = port.side === 'L' ? frame.x - port.x : port.side === 'R' ? port.x - (frame.x + frame.width - 1) : port.side === 'T' ? frame.y - port.y : port.y - (frame.y + frame.height - 1)
            const along = horizontal ? port.y - frame.y : port.x - frame.x
            if (!port.side || distance < 0 || distance > 1 || along < 0 || along >= (horizontal ? frame.height : frame.width)) add('TERMINAL_PORT_BOUNDARY_CONTACT', 'failed', 'The physical port does not touch its declared container face.', owner.id, port.x, port.y)
          }
        }
      }
      // An edge's label over its own route hides no turn: the route's ink
      // leads into the label from two opposite sides in line (a straight run
      // under it) or not at all (the label sits beside its route). A turn,
      // a jog or a doubling back under the text would read as a straight
      // route, or as one ending at its label.
      for (const [block, owner] of edgeLabels) {
        const inBlock = (x: number, y: number) => document.cell(x, y)?.textBlock === block
        const entries: Array<{ side: number; x: number; y: number }> = []
        for (let y = block.y; y < block.y + block.height; y++) for (let x = block.x; x < block.x + block.width; x++) {
          visit()
          if (!inBlock(x, y)) continue
          for (const [bit, dx, dy, opposite] of ARMS) {
            if (inBlock(x + dx, y + dy) || x + dx < 0 || y + dy < 0) continue
            const next = document.cell(x + dx, y + dy)
            if (!next || !next.owners.some(other => other.kind === 'edge' && other.id === owner.id)) continue
            const arms = next.kind === 'stroke' ? (next.stroke?.mask ?? terminalCellConnections(next)) : next.kind === 'marker' ? (next.marker?.direction === 'L' || next.marker?.direction === 'R' ? 10 : next.marker?.direction === 'T' || next.marker?.direction === 'B' ? 5 : 0) : 0
            if (arms & opposite) entries.push({ side: bit, x: x + dx, y: y + dy })
          }
        }
        const [a, b] = entries
        const straight = !entries.length || entries.length === 2 && (a!.side | b!.side) === (a!.side & 5 ? 5 : 10) && (a!.side & 5 ? a!.x === b!.x : a!.y === b!.y)
        if (!straight) add('TERMINAL_LABEL_OVER_TURN', 'failed', "An edge label covers a turn of its own route: the route's ink does not run straight under it.", owner.id, a?.x ?? block.x, a?.y ?? block.y)
      }
      // A shared run: consecutive large shared cells along one axis with one
      // interned owner set, each a stroke whose owners all keep both axis
      // directions. Each cell's count of following run cells, per direction,
      // is walked once.
      const runs = [new Map<string, number>(), new Map<string, number>(), new Map<string, number>(), new Map<string, number>()]
      const runCell = (cell: TerminalCell | undefined, axis: number) => {
        if (!cell || cell.owners.length <= SHARED_CELL_INDEX || cell.width !== 1 || !cell.glyph.trim()) return false
        const uniform = terminalUniformStrokeMask(cell)
        return uniform !== undefined && Number.isInteger(uniform) && (uniform & axis) === axis
      }
      const sharedRunAhead = (x: number, y: number, dx: number, dy: number): number => {
        const axis = dx ? 10 : 5,
          memo = runs[dx > 0 ? 0 : dx < 0 ? 1 : dy > 0 ? 2 : 3]!,
          start = document.cell(x, y)
        if (!start || start.owners.length <= SHARED_CELL_INDEX) return 0
        const known = memo.get(siteOf(x, y))
        if (known !== undefined) return known
        visit()
        if (!runCell(start, axis)) {
          visit() // map slot before allocation
          memo.set(siteOf(x, y), 0)
          return 0
        }
        const chain: string[] = []
        let remainder = 0
        for (let cx = x, cy = y; ; cx += dx, cy += dy) {
          const site = siteOf(cx, cy),
            reached = memo.get(site)
          if (reached !== undefined) {
            remainder = reached + 1
            break
          }
          visit()
          visit() // site and its map slot before allocation
          chain.push(site)
          const following = cx + dx >= 0 && cy + dy >= 0 ? document.cell(cx + dx, cy + dy) : undefined
          if (following?.owners !== start.owners || !runCell(following, axis)) break
        }
        for (let index = 0; index < chain.length; index++) memo.set(chain[index]!, chain.length - 1 - index + remainder)
        return memo.get(siteOf(x, y))!
      }
      for (const { owner, ports, cells, witness } of connected.values()) {
        visit()
        if (ports.length === 2 && ports.every(port => port.markerProjection && port.markerProjection === ports[0]!.markerProjection)) continue
        const start = witness ? witness.start : ports.find(port => port.end === 'start'),
          end = witness ? witness.end : ports.find(port => port.end === 'end')
        for (const port of ports) {
          visit()
          const physical = port.boundary ?? { id: port.nodeId, kind: 'node' as const },
            physicalKey = keyOf(physical)
          const frame = frames.get(physicalKey),
            mask = witness ? liveOwnedMask(document, owner, port.x, port.y, visit, sharedCells) : (cells!.get(siteOf(port.x, port.y)) ?? 0)
          const dx = port.side === 'R' ? 1 : port.side === 'L' ? -1 : 0,
            dy = port.side === 'B' ? 1 : port.side === 'T' ? -1 : 0
          const inward = port.side === 'T' ? 4 : port.side === 'R' ? 8 : port.side === 'B' ? 1 : port.side === 'L' ? 2 : 0
          const distance = !frame ? -1 : dx ? (dx > 0 ? port.x - (frame.x + frame.width - 1) : frame.x - port.x) : dy > 0 ? port.y - (frame.y + frame.height - 1) : frame.y - port.y
          const contact = distance < 0 || distance > 1 ? undefined : document.cell(port.x - dx * distance, port.y - dy * distance)
          if (
            !frame ||
            !(mask & inward) ||
            !contact?.glyph.trim() ||
            (contact.kind !== 'stroke' && contact.kind !== 'marker') ||
            !contact.owners.some(candidate => {
              visit()
              return keyOf(candidate) === physicalKey
            })
          )
            add('TERMINAL_ROUTE_CONTACT_FAILED', 'failed', 'A connected route lacks visible owned connector and surface ink at its declared physical face.', owner.id, port.x, port.y)
        }
        let bfsCells = cells
        if (witness) {
          const points = witness.admission.route.points
          let valid = ports.length === 2 && !!start && !!end && points.length > 0
          for (let index = 0; index < points.length; index++) {
            const point = points[index]!,
              previous = points[index - 1],
              next = points[index + 1]
            let required = 0
            if (previous) required |= previous.x > point.x ? 2 : previous.x < point.x ? 8 : previous.y > point.y ? 4 : 1
            if (next) required |= next.x > point.x ? 2 : next.x < point.x ? 8 : next.y > point.y ? 4 : 1
            const mask = liveOwnedMask(document, owner, point.x + witness.dx, point.y + witness.dy, visit, sharedCells)
            if (!mask || (mask & required) !== required) valid = false
            if (!next) continue
            // Along a shared run every cell has this cell's owner set and keeps
            // both axis directions for each owner, so the straight points of
            // the path inside it pass exactly when this owner owns this cell.
            const dx = next.x - point.x,
              dy = next.y - point.y,
              ahead = sharedRunAhead(point.x + witness.dx, point.y + witness.dy, dx, dy)
            // Allocated paths are contiguous, so a point `k` steps on and `k`
            // cells straight ahead ends a straight stretch: search its length,
            // first trying a stretch through the whole run.
            let low = 1,
              high = Math.min(ahead + 1, points.length - 1 - index),
              steps = high
            while (low < high) {
              visit()
              const candidate = points[index + steps]!
              if (candidate.x === point.x + dx * steps && candidate.y === point.y + dy * steps) low = steps
              else high = steps - 1
              steps = (low + high + 1) >> 1
            }
            index += low - 1
          }
          if (valid) continue
          // The path is a sufficient witness, not an exact-plan requirement.
          // A later same-owner alternative may still connect the actual ports.
          // Rebuild only this owner's live mask map, charging the SAME budget.
          visit()
          bfsCells = new Map() // fallback map capacity before allocation
          for (const [x, y] of document.entries()) {
            const mask = liveOwnedMask(document, owner, x, y, visit, sharedCells)
            if (mask) {
              visit()
              visit()
              bfsCells.set(siteOf(x, y), mask)
            } // key and map slot before allocation
          }
        }
        const first = start && siteOf(start.x, start.y),
          last = end && siteOf(end.x, end.y)
        const queue = first && bfsCells!.has(first) ? [first] : [],
          seen = new Set(queue)
        for (let index = 0; index < queue.length && !seen.has(last ?? ''); index++) {
          visit()
          const here = queue[index]!,
            [x, y] = here.split(',').map(Number),
            mask = bfsCells!.get(here)!
          for (const [dx, dy, bit, opposite] of [
            [0, -1, 1, 4],
            [1, 0, 2, 8],
            [0, 1, 4, 1],
            [-1, 0, 8, 2],
          ] as const) {
            visit()
            const next = siteOf(x! + dx, y! + dy)
            if (mask & bit && (bfsCells!.get(next) ?? 0) & opposite && !seen.has(next)) {
              seen.add(next)
              queue.push(next)
            }
          }
        }
        if (ports.length !== 2 || !first || !last || !seen.has(last)) add('TERMINAL_ROUTE_DISCONNECTED', 'failed', 'Declared connected ports have no complete path through mutually connected visible owned stroke and marker cells.', owner.id, start?.x, start?.y)
      }
      try {
        document.assertMarkers(visit)
      } catch (error) {
        if (error === budgetExceeded) throw error
        add('TERMINAL_MARKER_CONTRACT_FAILED', 'failed', error instanceof Error ? error.message : 'Final marker admission failed.')
      }
      for (const diagnostic of document.diagnostics) {
        visit()
        if (['TERMINAL_TEXT_COLLISION', 'TERMINAL_ROUTE_OVERLAP', 'TERMINAL_GEOMETRY_COLLISION'].includes(diagnostic.code)) add(diagnostic.code, 'failed', diagnostic.message, diagnostic.feature, diagnostic.cell?.column, diagnostic.cell?.row)
        else if (diagnostic.code === 'TERMINAL_OWNERSHIP_UNAVAILABLE') add(diagnostic.code, 'unverified', diagnostic.message, diagnostic.feature)
        else if (diagnostic.code === 'TERMINAL_FAMILY_PROJECTION') {
          if (projections.length < limits.maxIssues) projections.push(Object.freeze({ feature: diagnostic.feature, message: diagnostic.message }))
          else projectionsTruncated = true
        }
      }
    } catch (error) {
      if (error !== budgetExceeded) throw error
      add('TERMINAL_CERTIFICATION_LIMIT', 'unverified', 'The final cell inspection exhausted its operation budget.')
    }
  return Object.freeze({
    version: 1,
    unit: 'cell',
    scope: 'terminal-cells',
    status,
    ...(outputDigest === undefined ? {} : { outputDigest }),
    ...(bounds ? { bounds } : {}),
    coverage: Object.freeze(coverage),
    budget: Object.freeze({ operations, maxOperations: limits.maxOperations, outputCodeUnits: output.length, maxOutputCodeUnits: limits.maxOutputCodeUnits, exhausted, issuesTruncated, projectionsTruncated }),
    issues: Object.freeze(issues),
    projections: Object.freeze(projections),
    limitations,
  })
}
