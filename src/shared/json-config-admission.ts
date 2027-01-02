/**
 * The one admission rule for caller-owned JSON-shaped data: render options,
 * Style specs, Mermaid configuration, and what a registered family's hooks
 * return.
 * Admission copies what it sees. Each container's own enumerable string-keyed
 * fields (an array's indices) are read once, by ordinary property access, into
 * a fresh frozen copy that everything after admission reads: a getter runs
 * once, a Proxy sees each trap at most once per field read, and a
 * non-enumerable or symbol-keyed property is not part of the data. What is
 * refused is about the value: a container that is not a plain object or array,
 * a function or other non-JSON value, a non-finite number, a cycle, a sparse
 * array, a prototype key, a field that cannot be read, and anything over the
 * shared budget. An object field whose value is undefined is absent. Render
 * options may be any object at the root (`anyRoot`): its own fields are the
 * options. The walk is iterative, so hostile depth is refused before anything
 * recurses.
 */

import { boundedUtf8ByteLength } from './utf8.ts'
import { isPlainRecord } from './plain-data.ts'

import { JSON_CONFIG_ADMISSION_LIMITS } from './json-config-limits.ts'
export { JSON_CONFIG_ADMISSION_LIMITS } from './json-config-limits.ts'

export type JsonConfigAdmissionProblemCode =
  | 'JSON_DEPTH_LIMIT'
  | 'JSON_NODE_LIMIT'
  | 'JSON_ITEM_LIMIT'
  | 'JSON_TEXT_CHARACTER_LIMIT'
  | 'JSON_TEXT_BYTE_LIMIT'
  | 'JSON_DIAGNOSTIC_LIMIT'
  | 'JSON_CYCLE'
  | 'JSON_PROTOTYPE_KEY'
  | 'JSON_NON_PLAIN_OBJECT'
  | 'JSON_NON_JSON_VALUE'
  | 'JSON_SPARSE_ARRAY'
  | 'JSON_UNREADABLE'

export interface JsonConfigAdmissionProblem {
  readonly code: JsonConfigAdmissionProblemCode
  readonly path: readonly (string | number)[]
  readonly message: string
}

/** What a part of admitted data charged against the budget: its values
 * (containers included), its text (keys and strings) in characters and UTF-8
 * bytes, and how many levels lie below it. */
export interface JsonAdmissionTotals {
  readonly nodes: number
  readonly textCharacters: number
  readonly textBytes: number
  readonly depth: number
}

export interface JsonConfigAdmissionOptions {
  /** A lower aggregate character limit than the shared one: the render
   * contract's request-data bound. */
  readonly maxAggregateTextCharacters?: number
  /** What fields admitted beside `value`, as parts of one record, already
   * charged; the walk continues from these totals. */
  readonly seed?: { readonly nodes: number; readonly textCharacters: number }
  /** For a copy its caller keeps and may embed in later admitted data: each
   * container of the copy admitted without a problem is recorded with its
   * totals (admittedJsonConfigTotals), which a later admission that meets it
   * charges instead of walking it again. */
  readonly keep?: boolean
  /** Read any object at the root, whatever its prototype or a function, by
   * its own enumerable string-keyed fields (render options, which callers
   * pass as class instances and option objects with defaults on their
   * prototype). Below the root, the value refusals apply as everywhere. */
  readonly anyRoot?: boolean
  /** Offered each field of the root object once read, before admission
   * checks it: returning true takes the field out of the data (the
   * executable render options). */
  readonly take?: (key: string, value: unknown) => boolean
}

export function isForbiddenJsonConfigKey(key: string): boolean {
  return key === '__proto__' || key === 'prototype' || key === 'constructor'
}

/** What admission returns: its problems, and the copy, whole only when there
 * are none. */
export interface JsonConfigCapture {
  readonly problems: readonly JsonConfigAdmissionProblem[]
  readonly copy: unknown
}

type Path = readonly (string | number)[]

/** An object to walk: the path of the container holding it (none for the
 * root), its key there, and where its copy goes. */
type VisitFrame = {
  readonly kind: 'visit'
  readonly value: object
  readonly within: Path | undefined
  readonly key: string | number
  readonly depth: number
  readonly parent?: object
}

type ExitFrame = {
  readonly kind: 'exit'
  readonly value: object
  copy?: object
  readonly depth: number
  readonly nodes: number
  readonly textCharacters: number
  readonly textBytes: number
  readonly problems: number
  readonly outerDeepest: number
}

type AdmissionFrame = VisitFrame | ExitFrame

/** The budget each kept admitted copy charged, so data that holds one (a
 * cached part of a receipt) charges these totals instead of walking it again.
 * Only a complete copy, admitted without a problem, is recorded. */
const ADMITTED_COPIES = new WeakMap<object, JsonAdmissionTotals>()

/** The totals an admitted copy charged, if `value` is one. */
export function admittedJsonConfigTotals(value: object): JsonAdmissionTotals | undefined {
  return ADMITTED_COPIES.get(value)
}

function nonJsonValueMessage(value: unknown): string {
  if (typeof value === 'number') return 'must be a finite number'
  return `must be a JSON value, not ${typeof value}`
}

/** A module namespace (`import * as settings`): its exports are its own
 * enumerable fields. Its prototype is null by the language; Bun gives it an
 * object holding `__esModule` whose own prototype is null. It is known by
 * that prototype and its fixed, non-writable `Module` tag on a non-extensible
 * object, so a class instance, Map or Date given the tag is still refused. */
function isModuleNamespace(value: object): boolean {
  const tag = Reflect.getOwnPropertyDescriptor(value, Symbol.toStringTag)
  if (tag === undefined || tag.value !== 'Module' || tag.writable !== false || tag.configurable !== false || Object.isExtensible(value)) return false
  const proto = Object.getPrototypeOf(value) as object | null
  return proto === null || Object.getPrototypeOf(proto) === null
}

/** The text of what a caller's code threw. Reading it cannot throw: an Error
 * whose message getter throws, or an object with no way to become a string,
 * is described rather than read. */
export function thrownReason(thrown: unknown): string {
  try {
    if (thrown instanceof Error) {
      const message: unknown = thrown.message
      if (typeof message === 'string') return message
    }
    if (typeof thrown === 'string') return thrown
    const text: unknown = String(thrown)
    if (typeof text === 'string') return text
  } catch {
    // Described below.
  }
  return 'a value whose text cannot be read'
}

/**
 * The one admission walk, under the shared budget. Without `copying` it
 * only reports; with it, it also builds the copy, each value placed as it
 * was read. A container's fields are all read, in order, before any of its
 * children is walked; its plain values are admitted as they are read, and
 * each object it holds is walked after, depth first.
 */
function walkJsonConfig(
  value: unknown,
  initialPath: readonly (string | number)[],
  options: JsonConfigAdmissionOptions,
  copying: boolean,
): JsonConfigCapture {
  const limits = JSON_CONFIG_ADMISSION_LIMITS
  const maxTextCharacters = Math.min(options.maxAggregateTextCharacters ?? limits.maxAggregateTextCharacters, limits.maxAggregateTextCharacters)
  const problems: JsonConfigAdmissionProblem[] = []
  const active = new Set<object>()
  const holder: { root?: unknown } = {}
  const stack: AdmissionFrame[] = []
  let nodes = options.seed?.nodes ?? 0
  let textCharacters = options.seed?.textCharacters ?? 0
  // A seed's text is charged at its most UTF-8 bytes, three per code unit.
  let textBytes = textCharacters * 3
  let deepest = 0
  let stopped = false
  const keep = options.keep === true
  const anyRoot = options.anyRoot === true
  // A fresh, prototype-free descriptor, so an ambient Object.prototype.get or
  // set cannot turn a slot of the copy into an accessor.
  const slot: PropertyDescriptor = Object.create(null)
  slot.enumerable = slot.configurable = slot.writable = true
  const place = (parent: object | undefined, key: string | number, placed: unknown): void => {
    if (!parent) return
    // A record's slot is assigned unless its prototype has the key.
    if (typeof key === 'string' && !(key in parent)) {
      (parent as Record<string, unknown>)[key] = placed
      return
    }
    slot.value = placed
    Object.defineProperty(parent, key, slot)
  }
  // A value's path is built only when a problem names it.
  const pathOf = (within: Path | undefined, key: string | number): Path => within === undefined ? initialPath : [...within, key]

  const addProblem = (
    code: JsonConfigAdmissionProblemCode,
    path: Path,
    message: string,
    terminal = false,
  ): void => {
    if (stopped) return
    if (problems.length >= limits.maxDiagnostics - 1) {
      problems.push({
        code: 'JSON_DIAGNOSTIC_LIMIT',
        path: initialPath,
        message: `exceeds the ${limits.maxDiagnostics}-diagnostic admission limit`,
      })
      stopped = true
      return
    }
    problems.push({ code, path, message })
    if (terminal) stopped = true
  }

  const chargeText = (text: string, within: Path | undefined, key: string | number): void => {
    if (stopped) return
    textCharacters += text.length
    if (textCharacters > maxTextCharacters) {
      addProblem(
        'JSON_TEXT_CHARACTER_LIMIT',
        pathOf(within, key),
        `exceeds the aggregate ${maxTextCharacters}-character text limit`,
        true,
      )
      return
    }
    const remaining = limits.maxAggregateTextBytes - textBytes
    textBytes += boundedUtf8ByteLength(text, Math.max(0, remaining))
    if (textBytes > limits.maxAggregateTextBytes) {
      addProblem(
        'JSON_TEXT_BYTE_LIMIT',
        pathOf(within, key),
        `exceeds the aggregate ${limits.maxAggregateTextBytes}-byte UTF-8 text limit`,
        true,
      )
    }
  }

  const unreadable = (path: Path, error: unknown): void => {
    addProblem('JSON_UNREADABLE', path, `could not be read: ${thrownReason(error)}`)
  }

  /** Admit one value as read: a plain value now, an object by a frame walked
   * after its container's other fields. */
  const admitValue = (
    child: unknown,
    within: Path | undefined,
    key: string | number,
    depth: number,
    parent: object | undefined,
  ): void => {
    if ((typeof child === 'object' && child !== null) || (depth === 0 && anyRoot && typeof child === 'function')) {
      stack.push({ kind: 'visit', value: child, within, key, depth, parent })
      return
    }
    if (depth > limits.maxDepth) {
      addProblem('JSON_DEPTH_LIMIT', pathOf(within, key), `exceeds maximum nesting depth ${limits.maxDepth}`, true)
      return
    }
    if (depth > deepest) deepest = depth
    if (++nodes > limits.maxNodes) {
      addProblem('JSON_NODE_LIMIT', pathOf(within, key), `exceeds the aggregate ${limits.maxNodes}-node limit`, true)
      return
    }
    if (typeof child === 'string') chargeText(child, within, key)
    else if (child !== null && typeof child !== 'boolean' && (typeof child !== 'number' || !Number.isFinite(child))) {
      addProblem('JSON_NON_JSON_VALUE', pathOf(within, key), nonJsonValueMessage(child))
      return
    }
    place(parent, key, child)
  }

  /** Open a container about to be walked: place its copy, and push its exit
   * frame, under the frames of the objects it holds. */
  const open = (frame: VisitFrame, exit: ExitFrame, copy: object | undefined): number => {
    place(frame.parent, frame.key, copy)
    active.add(frame.value)
    exit.copy = copy
    stack.push(exit)
    return stack.length
  }
  /** The objects a container holds were pushed in order: walk them in order. */
  const close = (first: number): true => {
    for (let low = first, high = stack.length - 1; low < high; low++, high--) {
      const swap = stack[low]!
      stack[low] = stack[high]!
      stack[high] = swap
    }
    return true
  }

  /** Walk a container's fields; false when it is refused before any is read. */
  const visitArray = (frame: VisitFrame, current: readonly unknown[], path: Path, exit: ExitFrame): boolean => {
    let length: unknown
    try {
      length = current.length
    } catch (error) {
      unreadable(path, error)
      return false
    }
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) {
      addProblem('JSON_NON_PLAIN_OBJECT', path, 'must be a plain JSON array')
      return false
    }
    if (length > limits.maxItemsPerContainer) {
      addProblem('JSON_ITEM_LIMIT', path, `must contain at most ${limits.maxItemsPerContainer} items`, true)
      return false
    }
    const copy = frame.parent ? new Array<unknown>(length) : undefined
    const first = open(frame, exit, copy)
    for (let index = 0; index < length && !stopped; index++) {
      let child: unknown
      try {
        if (!Object.prototype.hasOwnProperty.call(current, index)) {
          addProblem('JSON_SPARSE_ARRAY', [...path, index], 'must not be a sparse array')
          continue
        }
        child = current[index]
      } catch (error) {
        unreadable([...path, index], error)
        continue
      }
      admitValue(child, path, index, frame.depth + 1, copy)
    }
    return close(first)
  }

  const visitRecord = (frame: VisitFrame, current: object, path: Path, exit: ExitFrame): boolean => {
    let keys: string[]
    try {
      if (!(frame.depth === 0 && anyRoot) && !isPlainRecord(current) && !isModuleNamespace(current)) {
        addProblem('JSON_NON_PLAIN_OBJECT', path, 'must be a plain JSON object')
        return false
      }
      keys = Object.keys(current)
    } catch (error) {
      unreadable(path, error)
      return false
    }
    if (keys.length > limits.maxItemsPerContainer) {
      addProblem('JSON_ITEM_LIMIT', path, `must contain at most ${limits.maxItemsPerContainer} properties`, true)
      return false
    }
    const copy = frame.parent ? {} : undefined
    const take = frame.depth === 0 ? options.take : undefined
    const first = open(frame, exit, copy)
    for (const key of keys) {
      if (stopped) break
      let child: unknown
      try {
        child = (current as Record<string, unknown>)[key]
      } catch (error) {
        unreadable([...path, key], error)
        continue
      }
      // A field whose value is undefined is absent.
      if (child === undefined || take?.(key, child)) continue
      chargeText(key, path, key)
      if (isForbiddenJsonConfigKey(key)) addProblem('JSON_PROTOTYPE_KEY', [...path, key], 'uses a forbidden prototype key')
      else admitValue(child, path, key, frame.depth + 1, copy)
    }
    return close(first)
  }

  admitValue(value, undefined, 'root', 0, copying ? holder : undefined)
  while (stack.length > 0 && !stopped) {
    const frame = stack.pop()!
    if (frame.kind === 'exit') {
      active.delete(frame.value)
      const copy = frame.copy
      if (copy) {
        Object.freeze(copy)
        if (keep && problems.length === frame.problems) {
          ADMITTED_COPIES.set(copy, {
            nodes: nodes - frame.nodes,
            textCharacters: textCharacters - frame.textCharacters,
            textBytes: textBytes - frame.textBytes,
            depth: deepest - frame.depth,
          })
        }
      }
      if (frame.outerDeepest > deepest) deepest = frame.outerDeepest
      continue
    }

    const current = frame.value
    // An admitted copy within the remaining budget charges its totals, unless
    // it is a root whose fields are still to be offered to `take`.
    const admitted = frame.depth > 0 || !options.take ? ADMITTED_COPIES.get(current) : undefined
    if (admitted && nodes + admitted.nodes <= limits.maxNodes
      && textCharacters + admitted.textCharacters <= maxTextCharacters
      && textBytes + admitted.textBytes <= limits.maxAggregateTextBytes
      && frame.depth + admitted.depth <= limits.maxDepth) {
      nodes += admitted.nodes
      textCharacters += admitted.textCharacters
      textBytes += admitted.textBytes
      if (frame.depth + admitted.depth > deepest) deepest = frame.depth + admitted.depth
      place(frame.parent, frame.key, current)
      continue
    }

    const path = pathOf(frame.within, frame.key)
    if (frame.depth > limits.maxDepth) {
      addProblem('JSON_DEPTH_LIMIT', path, `exceeds maximum nesting depth ${limits.maxDepth}`, true)
      continue
    }
    if (frame.depth > deepest) deepest = frame.depth
    // The container's own node counts toward its totals; its keys do too.
    const exit: ExitFrame = { kind: 'exit', value: current, depth: frame.depth, nodes, textCharacters, textBytes, problems: problems.length, outerDeepest: deepest }
    if (++nodes > limits.maxNodes) {
      addProblem('JSON_NODE_LIMIT', path, `exceeds the aggregate ${limits.maxNodes}-node limit`, true)
      continue
    }
    if (active.has(current)) {
      addProblem('JSON_CYCLE', path, 'must be acyclic')
      continue
    }

    let array: boolean
    try {
      array = Array.isArray(current)
    } catch (error) {
      unreadable(path, error)
      continue
    }
    // Depth below the container is measured from it while it is walked.
    deepest = frame.depth
    const entered = array ? visitArray(frame, current as readonly unknown[], path, exit) : visitRecord(frame, current, path, exit)
    if (!entered) deepest = exit.outerDeepest
  }

  return { problems, copy: holder.root }
}

/**
 * Validate one JSON-shaped tree by the admission rule, without keeping a
 * copy. Shared references are allowed, but cycles are not; every occurrence
 * is charged so a YAML alias graph cannot expand into unbounded clone work
 * later. For data the caller then reads, use a copy (captureJsonConfig).
 */
export function validateJsonConfigAdmission(
  value: unknown,
  initialPath: readonly (string | number)[] = [],
  options: JsonConfigAdmissionOptions = {},
): JsonConfigAdmissionProblem[] {
  return walkJsonConfig(value, initialPath, options, false).problems as JsonConfigAdmissionProblem[]
}

/** Admit `value`: its problems, and its deep-frozen copy, which is whole
 * only when there are none. */
export function captureJsonConfig(
  value: unknown,
  options: JsonConfigAdmissionOptions = {},
  initialPath: readonly (string | number)[] = [],
): JsonConfigCapture {
  return walkJsonConfig(value, initialPath, options, true)
}

export function formatJsonConfigAdmissionPath(path: readonly (string | number)[]): string {
  let result = '$'
  for (const part of path) {
    if (typeof part === 'number') result += `[${part}]`
    else if (/^[A-Za-z_$][\w$]*$/.test(part)) result += `.${part}`
    else result += `[${JSON.stringify(part)}]`
  }
  return result
}

export class JsonConfigAdmissionError extends TypeError {
  readonly context: string
  readonly problems: readonly JsonConfigAdmissionProblem[]
  readonly code = 'JSON_CONFIG_ADMISSION_FAILED'

  constructor(
    context: string,
    problems: readonly JsonConfigAdmissionProblem[],
  ) {
    super(`${context} failed JSON/config admission: ${problems.map(problem =>
      `${formatJsonConfigAdmissionPath(problem.path)} ${problem.message}`).join('; ')}`)
    this.context = context
    this.problems = problems
    this.name = 'JsonConfigAdmissionError'
  }
}

export function assertJsonConfigAdmission(
  value: unknown,
  context: string,
  options: JsonConfigAdmissionOptions = {},
): void {
  const problems = validateJsonConfigAdmission(value, [], options)
  if (problems.length > 0) throw new JsonConfigAdmissionError(context, problems)
}


/** Admit `value` and return its deep-frozen copy, or throw the admission's
 * problems as a JsonConfigAdmissionError. */
export function snapshotJsonConfigAdmission(value: unknown, context: string, options: JsonConfigAdmissionOptions = {}): unknown {
  const { problems, copy } = captureJsonConfig(value, options)
  if (problems.length > 0) throw new JsonConfigAdmissionError(context, problems)
  return copy
}

declare const JSON_CONFIG_ADMITTED: unique symbol
/** Data that passed JSON/config admission, or a part or a JSON-value copy of
 * such data: it is within every limit, so what takes it does not walk it
 * again. The type is the guarantee; nothing checks it at run time. */
export type JsonConfigAdmitted<T> = T & { readonly [JSON_CONFIG_ADMITTED]: true }

/** Admit `value` and return its copy, or throw: the one way data becomes
 * `JsonConfigAdmitted`, apart from the render options' own admission. */
export function admitJsonConfig<T>(value: T, context: string): JsonConfigAdmitted<T> {
  return snapshotJsonConfigAdmission(value, context) as JsonConfigAdmitted<T>
}

/**
 * Reject over-budget source config text and pathological flow nesting before a
 * YAML/fallback parser can create a recursively walked object. Braces inside
 * quoted strings and YAML comments do not affect the structural depth.
 */
export function assertJsonConfigSourceTextAdmission(
  value: string,
  context: string,
  options: { readonly trackFlowDepth?: boolean } = {},
): void {
  const limits = JSON_CONFIG_ADMISSION_LIMITS
  const problems: JsonConfigAdmissionProblem[] = []
  if (value.length > limits.maxAggregateTextCharacters) {
    problems.push({
      code: 'JSON_TEXT_CHARACTER_LIMIT', path: [],
      message: `exceeds the aggregate ${limits.maxAggregateTextCharacters}-character text limit`,
    })
  } else if (boundedUtf8ByteLength(value, limits.maxAggregateTextBytes) > limits.maxAggregateTextBytes) {
    problems.push({
      code: 'JSON_TEXT_BYTE_LIMIT', path: [],
      message: `exceeds the aggregate ${limits.maxAggregateTextBytes}-byte UTF-8 text limit`,
    })
  }

  if (problems.length === 0 && options.trackFlowDepth) {
    const openings: string[] = []
    let quote: '"' | "'" | undefined
    let escaped = false
    let comment = false
    for (let index = 0; index < value.length; index++) {
      const char = value[index]!
      if (comment) {
        if (char === '\n' || char === '\r') comment = false
        continue
      }
      if (quote) {
        if (quote === '"' && escaped) { escaped = false; continue }
        if (quote === '"' && char === '\\') { escaped = true; continue }
        if (quote === "'" && char === "'" && value[index + 1] === "'") { index++; continue }
        if (char === quote) quote = undefined
        continue
      }
      if (char === '"' || char === "'") { quote = char; continue }
      if (char === '#') { comment = true; continue }
      if (char === '{' || char === '[') {
        openings.push(char)
        if (openings.length > limits.maxDepth) {
          problems.push({
            code: 'JSON_DEPTH_LIMIT', path: [],
            message: `exceeds maximum nesting depth ${limits.maxDepth}`,
          })
          break
        }
      } else if (char === '}' || char === ']') openings.pop()
    }
  }

  if (problems.length > 0) throw new JsonConfigAdmissionError(context, problems)
}

/** Cap adapter/schema diagnostics with the same public admission limit. */
export function limitJsonConfigDiagnostics(messages: readonly string[], prefix: string): string[] {
  const maximum = JSON_CONFIG_ADMISSION_LIMITS.maxDiagnostics
  if (messages.length <= maximum) return [...messages]
  return [
    ...messages.slice(0, maximum - 1),
    `${prefix} exceeds the ${maximum}-diagnostic admission limit`,
  ]
}
