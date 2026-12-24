import type { SceneNode, SceneDoc, ConnectorMark, MarkerDescriptor } from './ir.ts'
import type { ScenePaintGeometryInspection, ScenePaintGeometry } from './inspection.ts'
import { scanSvgStartTags, decodedSvgAttributeValue } from '../svg-structure.ts'
import { serializeMarkerResource } from './marker-resources.ts'
import { isImmutablePixelTextPart, transferRetainedPixelText } from '../shared/prepared-text.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { safeCssFontFamily } from '../shared/css-font.ts'
import { deferredTerminalProjectionInput, copyDeferredTerminalProjection, payDeferredTerminalProjection } from './deferred-terminal-projection.ts'
import { transferSceneNodeSerialization } from './serialization.ts'
import { retainedGroupEmission } from './marks.ts'

// Immutable operands make this a finite field walk, without allocating a
// second descriptor array or JSON representation before its work is paid.
export function sameDirectPaintData(a: unknown, b: unknown, pay: (count?: number) => boolean, owned: boolean): boolean {
  if (!pay()) return false
  if (typeof a === 'string' && typeof b === 'string') return pay(a.length + b.length) && a === b
  // Preserve the same conservative logical work ledger when owned records
  // share identities that the defensive path would have copied separately.
  if (a === b && (!owned || a === null || typeof a !== 'object' || isImmutablePixelTextPart(a))) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  let na = 0, nb = 0
  if (!pay(2)) return false
  const ak = Object.getOwnPropertyNames(a), bk = Object.getOwnPropertyNames(b)
  if (!pay(ak.length + bk.length)) return false
  for (const key of ak) {
    if (!pay(3)) return false
    const da = Object.getOwnPropertyDescriptor(a, key), db = Object.getOwnPropertyDescriptor(b, key)
    if (!da) continue
    na++
    if (!db || !('value' in da) || !('value' in db) || da.enumerable !== db.enumerable || !sameDirectPaintData(da.value, db.value, pay, owned)) return false
  }
  for (const key of bk) { if (!pay()) return false; if (Object.hasOwn(b, key)) nb++ }
  return na === nb
}
// Upper bound for one resource serialization. Fields are already inert and
// immutable; pay the walk and resulting markup BEFORE calling the writer.
export function directPaintMarkupScalarCost(value: unknown): number | undefined {
  if (typeof value === 'string') return value.length * 6 + 2
  if (typeof value === 'number') return 32
  if (!value || typeof value !== 'object') return 8
}
export function directPaintMarkupObjectCost(): number { return 64 }
export function directPaintMarkupChildCost(cost: number, key: string, child: number, maxOperations: number): number | undefined {
  cost += key.length + 16 + child
  return Number.isSafeInteger(cost) && cost <= maxOperations ? cost : undefined
}
export function directPaintMarkupCost(value: unknown, pay: (count?: number) => boolean, maxOperations: number): number | undefined {
  if (!pay()) return undefined
  if (typeof value === 'string' || typeof value === 'number' || !value || typeof value !== 'object') return directPaintMarkupScalarCost(value)
  let cost = directPaintMarkupObjectCost()
  if (!pay()) return undefined
  const keys = Object.getOwnPropertyNames(value)
  if (!pay(keys.length)) return undefined
  for (const key of keys) {
    if (!pay(3)) return undefined
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor || !('value' in descriptor)) return undefined
    const child = directPaintMarkupCost(descriptor.value, pay, maxOperations)
    if (child === undefined) return undefined
    const next = directPaintMarkupChildCost(cost, key, child, maxOperations)
    if (next === undefined) return undefined
    cost = next
  }
  return cost
}

/** Original occurrence and marker-reference reservation, independent of a
 * Scene representation. Source adapters keep their actual lazy property reads. */
export function reserveDirectPaintOccurrence(labelCount: number, pay: (count?: number) => boolean): boolean { return pay(2 * (1 + labelCount)) }
export function retainDirectPaintMarkerReferences(
  read: { start(): MarkerDescriptor | undefined; mid(): readonly MarkerDescriptor[]; end(): MarkerDescriptor | undefined },
  references: MarkerDescriptor[], pay: (count?: number) => boolean,
): void {
  const reference = (marker: MarkerDescriptor | undefined): void => { if (marker && pay(2)) references.push(marker) }
  reference(read.start())
  for (const marker of read.mid()) { if (!pay()) break; reference(marker) }
  reference(read.end())
}
export interface DirectPaintDefinitionTag<R> {
  readonly name: string
  readonly attributeCount: number
  marker(): { readonly id: string | undefined; readonly ended: boolean; bytes(): R }
}
export interface DirectPaintDefinitionsRead<R> {
  readonly characters: number
  tags(): Iterable<DirectPaintDefinitionTag<R>>
}
/** Character and tag work stays in the original order. A typed emitter can
 * supply its actual closed events; the existing lexical adapter remains below. */
export function captureDirectPaintDefinitions<R>(
  read: DirectPaintDefinitionsRead<R>, resources: Map<string, R | undefined>,
  pay: (count?: number) => boolean, uncertain: () => void,
): boolean {
  if (!pay(read.characters * 8)) return false
  for (const tag of read.tags()) {
    if (!pay(tag.attributeCount + 1)) break
    if (tag.name !== 'marker') continue
    const marker = tag.marker()
    if (!marker.id || !marker.ended || resources.has(marker.id)) { uncertain(); continue }
    const bytes = marker.bytes()
    if (!pay(2)) break
    resources.set(marker.id, bytes)
  }
  return true
}
/** Existing resource verification controller. Expected literal programs are
 * produced by the same original resource writer, never caller-supplied costs. */
export function verifyDirectPaintMarkerResources<R, E>(
  references: readonly MarkerDescriptor[], resources: ReadonlyMap<string, R | undefined>,
  pay: (count?: number) => boolean, maxOperations: number, owned: boolean, uncertain: () => void,
  read: { expected(marker: MarkerDescriptor): E; characters(expected: E): number; same(actual: R | undefined, expected: E): boolean;
    sameData?(a: MarkerDescriptor, b: MarkerDescriptor, pay: (count?: number) => boolean, owned: boolean): boolean;
    markupCost?(value: MarkerDescriptor, pay: (count?: number) => boolean, maxOperations: number): number | undefined },
): void {
  const checked = new Map<string, MarkerDescriptor>()
  for (const marker of references) {
    if (!pay()) break
    try {
      if (!pay(2)) break
      const prior = checked.get(marker.id)
      if (prior && (read.sameData ?? sameDirectPaintData)(prior, marker, pay, owned)) continue
      const cost = (read.markupCost ?? directPaintMarkupCost)(marker, pay, maxOperations)
      if (cost === undefined || !pay(cost * 2)) { uncertain(); break }
      const expected = read.expected(marker)
      if (!pay(read.characters(expected) * 3) || !read.same(resources.get(marker.id), expected)) uncertain()
      else if (pay(2)) checked.set(marker.id, marker)
    } catch { uncertain() }
  }
}

export const MAX_OCCLUSION_OPERATIONS = 400_000

/** One logical allowance spans source capture and the final predicates. The
 * capture path stops paying after a failed reservation. Predicate steps keep
 * the existing behaviour: they can consume the remaining allowance after an
 * earlier reservation/pair limit failed, without clearing that failure. */
export interface PaintWork {
  readonly operations: number
  readonly exhausted: boolean
  pay(count?: number): boolean
  step(): boolean
  stop(): void
}
export function createPaintWork(maxOperations: number, prefix?: Pick<DirectEmissionWork, 'operations' | 'exhausted'>): PaintWork {
  let operations = prefix?.operations ?? 0, exhausted = prefix?.exhausted ?? false
  return Object.freeze({
    get operations() { return operations },
    get exhausted() { return exhausted },
    pay(count = 1): boolean {
      if (exhausted) return false
      if (!Number.isSafeInteger(count) || count < 0 || count > maxOperations - operations) { exhausted = true; return false }
      operations += count
      return true
    },
    step(): boolean {
      if (operations >= maxOperations) { exhausted = true; return false }
      operations++
      return true
    },
    stop(): void { exhausted = true },
  })
}

/** Scalar root read used by the existing lexer and constructor-owned root
 * program. It does not authorize an output or computed CSS. Attribute order
 * and decoded values belong to the actual source emitter/lexical adapter. */
export interface PaintRootRead {
  attribute(name: 'viewBox' | 'width' | 'height' | 'style'): string | undefined
  attributes(visit: (name: string) => boolean): boolean
}

/** Preserve the original root/style checks and their exact shared allowance.
 * The root is read only AFTER its character reservation succeeds. */
export function readDirectPaintHeader(
  header: Omit<SceneDoc, 'parts'>, characters: number, readRoot: () => PaintRootRead | undefined,
  maxWidth: unknown, work: Pick<PaintWork, 'pay'>, uncertain: () => void,
): Omit<SceneDoc, 'parts'> {
  const pay = work.pay
  if (!pay(characters * 8 + 128)) return header
  const root = readRoot()
  if (!root) { uncertain(); return header }
  const width = formatSvgNumber(header.width), height = formatSvgNumber(header.height)
  const viewBox = root.attribute('viewBox')
  if (viewBox !== undefined ? viewBox !== `0 0 ${width} ${height}`
    : root.attribute('width') !== width || root.attribute('height') !== height) uncertain()
  if (!root.attributes(name => {
    if (!pay()) return false
    if (!['xmlns', 'width', 'height', 'viewBox', 'style', 'role', 'class', 'id'].includes(name)
      && !name.startsWith('data-') && !name.startsWith('aria-')) uncertain()
    return true
  })) return header
  const captured = Object.freeze({ ...header, width: Number(width), height: Number(height) })
  const colors = header.colors as unknown as Readonly<Record<string, unknown>>
  const style = root.attribute('style')
  const cap = typeof maxWidth === 'number' && Number.isFinite(maxWidth) && maxWidth > 0 && viewBox !== undefined ? `${formatSvgNumber(maxWidth)}px` : undefined
  if (maxWidth !== undefined && (cap === undefined || style === undefined)) uncertain()
  if (style === undefined) return captured
  const seen = new Set<string>()
  for (const declaration of style.split(';')) {
    if (!pay(declaration.length + 4)) return captured
    if (!declaration.trim()) continue
    const colon = declaration.indexOf(':')
    const name = declaration.slice(0, colon).trim(), value = declaration.slice(colon + 1).trim()
    if (colon < 0 || seen.has(name)) { uncertain(); continue }
    seen.add(name)
    if (name === 'background' && value === 'var(--bg)') continue
    if (name === 'max-width' && cap !== undefined && value === cap) continue
    if (name === '--font') {
      if (!pay(typeof colors.font === 'string' ? colors.font.length * 4 : 1) || safeCssFontFamily(colors.font) !== value) uncertain()
      continue
    }
    if (!['bg', 'fg', 'line', 'accent', 'muted', 'surface', 'border', 'font'].some(key => `--${key}` === name) || colors[name.slice(2)] !== value) uncertain()
  }
  if (cap !== undefined && !seen.has('max-width')) uncertain()
  return captured
}

/** Original part-roster reservation and slot read. The source counter can
 * visit genuine owned handles without retaining another child roster; the
 * lexical drawing adapter retains the very same returned slot values. */
export function reserveDirectPaintParts(items: readonly unknown[], max: number, pay: PaintWork['pay'], uncertain: () => void): number | undefined {
  if (!pay()) { uncertain(); return undefined }
  if (!Array.isArray(items)) { uncertain(); return undefined }
  const length = Object.getOwnPropertyDescriptor(items, 'length')?.value
  if (!Number.isSafeInteger(length) || length < 0 || length > max) throw new RangeError('Direct drawing contains too many emitted nodes')
  if (!pay(length * 4)) { uncertain(); return undefined }
  return length
}
export function readDirectPaintPart<T>(items: readonly T[], index: number, uncertain: () => void): T {
  const descriptor = Object.getOwnPropertyDescriptor(items, String(index))
  if (!descriptor || !('value' in descriptor)) { uncertain(); return items[index]! }
  return descriptor.value as T
}

/** The original normalized shell's fixed custody comparison reservation. */
export function reserveDirectPaintGroup(pay: PaintWork['pay']): boolean { return pay(3) }

type Leaf = Exclude<SceneNode, { kind: 'group' }>
export interface DirectEmissionWork { readonly operations: number; readonly exhausted: boolean; readonly uncertain: boolean; readonly header: Omit<SceneDoc, 'parts'>; readonly workModel?: 'direct-emission' | 'retained-scene' }
const emittedOccurrences = new WeakSet<ScenePaintGeometry>()
export function hasDirectEmissionOccurrence(primitive: ScenePaintGeometry): boolean { return emittedOccurrences.has(primitive) }
const emissionWork = new WeakMap<ScenePaintGeometryInspection, DirectEmissionWork>()
export function directEmissionWorkOf(inspection: ScenePaintGeometryInspection): DirectEmissionWork | undefined { return emissionWork.get(inspection) }

/** Capture lifetime only: this does not round geometry, decode SVG, or grant a
 * new contact exemption. Every occurrence retains its own immutable fields and
 * are captured BEFORE the single existing writer call, which emits that copy.
 * Accessors/unsupported data or an exhausted capture keep paint conditional. */
/** Bind the original paid emission prefix and observed logical occurrences to
 * an inspection produced from authentic written operations. This reuses the
 * existing context/occurrence authority; it does not run or reset a budget. */
export function retainDirectPaintReadEmission(inspection: ScenePaintGeometryInspection, work: DirectEmissionWork, observed: (primitive: ScenePaintGeometry) => boolean): void {
  for (const primitive of inspection.primitives) if (primitive.visibility !== 'conditional' && observed(primitive)) emittedOccurrences.add(primitive)
  emissionWork.set(inspection, Object.freeze({ operations: work.operations, exhausted: work.exhausted, uncertain: work.uncertain, header: work.header, ...(work.workModel ? { workModel: work.workModel } : {}) }))
}

/** What a drawing charges against the render's work allowance before paint
 * certification spends the rest (owner decision 17). Every drawing pays for
 * the records capture keeps, from counts the emission already has: four per
 * submitted part slot, one per fragment, three per group, two per leaf
 * occurrence plus two per connector label, and eight per character of the
 * root tag it reads back. A drawing this code did not write (`owned` false)
 * also pays for the defensive copy of each node, field by field, and for
 * reading its marker definitions back and comparing each with the descriptor
 * its connectors name. A built-in producer's node is kept as built, and its
 * definitions are written from those descriptors. */
export function createDirectPaintEmission(maxOperations: number, owned = false) {
  const budget = createPaintWork(maxOperations), pay = budget.pay
  let uncertain = false
  const markUncertain = () => { uncertain = true }
  const resources = new Map<string, string | undefined>()
  const references: NonNullable<Extract<Leaf, { kind: 'connector' }>['markers']['start']>[] = []
  const failed = Symbol('unsupported-emission')
  const copy = (value: unknown, depth = 0, parents: object[] = []): unknown => {
    if (depth > 64) throw failed
    if (value === null || value === undefined || typeof value === 'boolean') return value
    if (typeof value === 'number' || typeof value === 'string') return value
    if (typeof value !== 'object' || !pay() || parents.includes(value)) throw failed
    if (Object.isFrozen(value) && isImmutablePixelTextPart(value)) return value
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) throw failed
    // The object-entry visit covers constant prototype/reflection work. Key
    // slots and subsequent descriptor/copy visits are distinct paid work.
    const keys = Object.getOwnPropertyNames(value)
    if (!pay(keys.length)) throw failed
    const deferredProjection = deferredTerminalProjectionInput(value)
    // Pay before reading caller data and reuse each descriptor if the typed
    // constructor declines, so fallback cannot repeat uncharged proxy work.
    let inspected = 0
    let x: PropertyDescriptor | undefined, y: PropertyDescriptor | undefined
    // Coordinate buffers dominate direct geometry. Capture their fixed scalar
    // records directly; descriptors still prove that no accessor or hidden
    // field can acquire immutable authority through this constructor.
    if (!deferredProjection && depth < 64 && keys.length === 2 && keys[0] === 'x' && keys[1] === 'y') {
      if (!pay()) throw failed
      x = Object.getOwnPropertyDescriptor(value, 'x')
      inspected = 1
      if (x && 'value' in x && x.enumerable && typeof x.value === 'number') {
        if (!pay()) throw failed
        y = Object.getOwnPropertyDescriptor(value, 'y')
        inspected = 2
        if (y && 'value' in y && y.enumerable && typeof y.value === 'number') {
          // Keep the generic path's final validity check: the last descriptor
          // trap may have revoked its source Proxy after returning the data.
          if (Array.isArray(value)) throw failed
          const point = Object.freeze({ x: x.value as number, y: y.value as number })
          transferRetainedPixelText(value, point)
          return point
        }
      }
    }
    parents.push(value)
    const result: Record<string, unknown> | unknown[] = Array.isArray(value) ? [] : {}
    let arrayLength: PropertyDescriptor | undefined
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index]!
      // This property visit owns descriptor retention and scalar assignment;
      // a primitive needs no second visit or numeric formatting/replay.
      let descriptor: PropertyDescriptor | undefined
      if (index < inspected) descriptor = index === 0 ? x : y
      else {
        if (!pay()) throw failed
        descriptor = Object.getOwnPropertyDescriptor(value, key)
      }
      if (!descriptor) continue
      if (key === 'length' && Array.isArray(value)) { arrayLength = descriptor; continue }
      // Deferred terminal geometry is neither read nor used by paint writing.
      if (key === 'terminalProjection' && deferredProjection) continue
      if (!('value' in descriptor)) throw failed
      const captured = copy(descriptor.value, depth + 1, parents)
      // Own data keys cannot invoke inherited setters. Keep descriptor writes
      // for arrays, hidden fields and names installed on Object.prototype.
      if (!Array.isArray(result) && descriptor.enumerable && !Object.hasOwn(Object.prototype, key)) {
        (result as Record<string, unknown>)[key] = captured
      } else Object.defineProperty(result, key, { value: captured, enumerable: descriptor.enumerable, configurable: true, writable: true })
    }
    if (Array.isArray(value)) {
      if (!arrayLength || !('value' in arrayLength)) throw failed
      Object.defineProperty(result, 'length', { value: arrayLength.value, writable: false })
    }
    if (deferredProjection) {
      if (!payDeferredTerminalProjection(pay) || !copyDeferredTerminalProjection(value, result as unknown as ConnectorMark)) throw failed
      const descriptor = Object.getOwnPropertyDescriptor(result, 'terminalProjection')!
      Object.defineProperty(result, 'terminalProjection', { ...descriptor, configurable: false })
    }
    transferRetainedPixelText(value, result)
    parents.pop()
    return Object.freeze(result)
  }
  const snapshot = <T>(value: T): T | undefined => {
    // A built-in producer's own node is trusted as built and kept as it is.
    if (owned) return value
    try { return copy(value) as T } catch { return undefined }
  }
  const same = (a: unknown, b: unknown): boolean => sameDirectPaintData(a, b, pay, owned)
  return {
    snapshot,
    same,
    retainFragment(): boolean { return pay() },
    parts<T>(items: readonly T[], max: number): readonly T[] {
      const length = reserveDirectPaintParts(items, max, pay, markUncertain)
      if (length === undefined) return items
      const retained: T[] = []
      for (let index = 0; index < length; index++) retained.push(readDirectPaintPart(items, index, markUncertain))
      return owned ? retained : Object.freeze(retained)
    },
    uncertain(): void { uncertain = true },
    /** `maxWidth` is the producer's declared root cap. Only with a viewBox
     * does it scale the whole drawing uniformly instead of cropping it. */
    header(header: Omit<SceneDoc, 'parts'>, svg: string, maxWidth?: unknown): Omit<SceneDoc, 'parts'> {
      return readDirectPaintHeader(header, svg.length, () => {
        const root = scanSvgStartTags(svg).find(tag => tag.name === 'svg')
        return root && {
          attribute: name => decodedSvgAttributeValue(root, name),
          attributes: visit => { for (const attribute of root.attributes) if (!visit(attribute.name)) return false; return true },
        }
      }, maxWidth, budget, () => { uncertain = true })
    },
    group(shell: Extract<SceneNode, { kind: 'group' }>, original?: object) {
      const retained = original && retainedGroupEmission(original)
      if (!reserveDirectPaintGroup(pay)) return undefined
      if (!retained || retained.open !== shell.open || retained.opacity !== shell.paint?.opacity) { uncertain = true; return undefined }
      if (retained.style || shell.paint?.fill !== undefined) uncertain = true
      return retained.matrix
    },
    observe(node: Leaf, svg: string): boolean {
      // Reserve the actual occurrence's custody records before inspection.
      // Every inline label can add one primitive; noninline labels only make
      // this a conservative upper bound. Failed reservations are conditional.
      if (!reserveDirectPaintOccurrence(node.kind === 'connector' ? node.labels.length : 0, pay)) return false
      // A built-in producer writes its definitions from the descriptors its
      // connectors name, so only another drawing's are read back and compared.
      if (owned) return !budget.exhausted
      if (node.kind === 'connector') {
        retainDirectPaintMarkerReferences({ start: () => node.markers.start, mid: () => node.markers.mid, end: () => node.markers.end }, references, pay)
      } else if (node.kind === 'document' && node.element === 'definitions') {
        if (!captureDirectPaintDefinitions({ characters: svg.length, *tags() {
          for (const tag of scanSvgStartTags(svg)) yield { name: tag.name, attributeCount: tag.attributes.length, marker() {
            const id = decodedSvgAttributeValue(tag, 'id'), end = svg.indexOf('</marker>', tag.end)
            return { id, ended: end >= 0, bytes: () => svg.slice(tag.start, end + 9).replace(/(^|\n)[ \t]+(?=<)/g, '$1') }
          } }
        } }, resources, pay, markUncertain)) return false
      }
      return !budget.exhausted
    },
    leaf(node: Leaf): { node: Leaf; conditional: boolean } {
      const captured = snapshot(node)
      if (!captured) return { node, conditional: true }
      if (node !== captured) transferSceneNodeSerialization(node, captured)
      return { node: captured, conditional: false }
    },
    finish(inspection: ScenePaintGeometryInspection, header: Omit<SceneDoc, 'parts'>): void {
      if (!owned) verifyDirectPaintMarkerResources(references, resources, pay, maxOperations, false, markUncertain, {
        expected: marker => serializeMarkerResource(marker, { indent: 0 }).replace(/(^|\n)[ \t]+(?=<)/g, '$1'),
        characters: expected => expected.length,
        same: (actual, expected) => actual === expected,
      })
      // Paid in observe before these immutable occurrences were created.
      // Conditional fallback occurrences already prohibit P, even if rewrapped.
      retainDirectPaintReadEmission(inspection, { operations: budget.operations, exhausted: budget.exhausted, uncertain, header }, () => true)
    },
  }
}
