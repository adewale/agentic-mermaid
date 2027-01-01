/**
 * One bounded admission contract for JSON-shaped public options and Mermaid
 * configuration. The walk is iterative so hostile depth is rejected before a
 * schema validator, config clone/merge, snapshot, or digest can recurse.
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

export interface JsonConfigAdmissionProblem {
  readonly code: JsonConfigAdmissionProblemCode
  readonly path: readonly (string | number)[]
  readonly message: string
}

export interface JsonConfigAdmissionOptions {
  /** Canonical object digests historically omit properties whose value is
   * undefined. Config/options admission keeps the stricter default. */
  readonly allowUndefinedObjectProperties?: boolean
}

export function isForbiddenJsonConfigKey(key: string): boolean {
  return key === '__proto__' || key === 'prototype' || key === 'constructor'
}

/**
 * What a walk that keeps a copy builds as it admits (the snapshot in
 * json-config-snapshot.ts). The walk hands it each value once, as read;
 * validation passes none. A slot says where a value goes.
 */
export interface JsonAdmissionCopy {
  /** Store an admitted primitive in its slot. */
  place(slot: unknown, value: unknown): void
  /** Store a new container for an admitted one in its slot, and return it. */
  open(slot: unknown, array: boolean, length: number): object
  /** The slot of a container's child. */
  child(container: object, key: string | number): unknown
  /** Every child of the container has been stored. */
  close(container: object): void
}

type VisitFrame = {
  readonly kind: 'visit'
  readonly value: unknown
  readonly path: readonly (string | number)[]
  readonly depth: number
  readonly slot?: unknown
}

type ExitFrame = {
  readonly kind: 'exit'
  readonly value: object
  readonly copy?: object
}

type AdmissionFrame = VisitFrame | ExitFrame

function nonJsonValueMessage(value: unknown): string {
  if (typeof value === 'number') return 'must be a finite number'
  return `must be a JSON value, not ${typeof value}`
}

/**
 * Validate one JSON-shaped tree under the shared aggregate budget. Shared
 * references are allowed, but cycles are not; every occurrence is charged so
 * a YAML alias graph cannot expand into unbounded clone work later. This is
 * snapshotJsonConfigAdmission's walk without the copy: it reads the same own
 * data descriptors and refuses what the snapshot refuses.
 */
export function validateJsonConfigAdmission(
  value: unknown,
  initialPath: readonly (string | number)[] = [],
  options: JsonConfigAdmissionOptions = {},
): JsonConfigAdmissionProblem[] {
  return walkJsonConfig(value, initialPath, options)
}

/**
 * The one admission walk, under the shared budget. Each container is read
 * through its own descriptors: once for its keys, once per key, and never
 * through a getter, so an accessor, a symbol key, a non-enumerable property
 * or a custom array property is refused. A copy, when given, receives each
 * admitted value as it was read.
 */
export function walkJsonConfig(
  value: unknown,
  initialPath: readonly (string | number)[],
  options: JsonConfigAdmissionOptions,
  copy?: JsonAdmissionCopy,
  root?: unknown,
): JsonConfigAdmissionProblem[] {
  const limits = JSON_CONFIG_ADMISSION_LIMITS
  const problems: JsonConfigAdmissionProblem[] = []
  const active = new WeakSet<object>()
  const stack: AdmissionFrame[] = [{ kind: 'visit', value, path: initialPath, depth: 0, slot: root }]
  let nodes = 0
  let textCharacters = 0
  let textBytes = 0
  let stopped = false

  const addProblem = (
    code: JsonConfigAdmissionProblemCode,
    path: readonly (string | number)[],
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

  const chargeText = (text: string, path: readonly (string | number)[]): void => {
    if (stopped) return
    textCharacters += text.length
    if (textCharacters > limits.maxAggregateTextCharacters) {
      addProblem(
        'JSON_TEXT_CHARACTER_LIMIT',
        path,
        `exceeds the aggregate ${limits.maxAggregateTextCharacters}-character text limit`,
        true,
      )
      return
    }
    const remaining = limits.maxAggregateTextBytes - textBytes
    textBytes += boundedUtf8ByteLength(text, Math.max(0, remaining))
    if (textBytes > limits.maxAggregateTextBytes) {
      addProblem(
        'JSON_TEXT_BYTE_LIMIT',
        path,
        `exceeds the aggregate ${limits.maxAggregateTextBytes}-byte UTF-8 text limit`,
        true,
      )
    }
  }

  const ownDataMessage = 'must contain only enumerable data properties'
  const visitOwnArray = (frame: VisitFrame, current: object): void => {
    const lengthDescriptor = Reflect.getOwnPropertyDescriptor(current, 'length')
    const length = lengthDescriptor && 'value' in lengthDescriptor ? lengthDescriptor.value as unknown : undefined
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) {
      addProblem('JSON_NON_PLAIN_OBJECT', frame.path, 'must be a plain JSON array')
      return
    }
    if (length > limits.maxItemsPerContainer) {
      addProblem('JSON_ITEM_LIMIT', frame.path, `must contain at most ${limits.maxItemsPerContainer} items`, true)
      return
    }
    const keys = Reflect.ownKeys(current)
    if (keys.length > length + 1 || keys.some(key => key !== 'length' && (typeof key !== 'string' || !/^(?:0|[1-9]\d*)$/.test(key) || Number(key) >= length))) {
      addProblem('JSON_NON_PLAIN_OBJECT', frame.path, 'must not define custom array properties')
      return
    }
    const container = copy?.open(frame.slot, true, length)
    active.add(current)
    stack.push({ kind: 'exit', value: current, copy: container })
    for (let index = length - 1; index >= 0; index--) {
      const descriptor = Reflect.getOwnPropertyDescriptor(current, String(index))
      if (!descriptor) {
        addProblem('JSON_SPARSE_ARRAY', [...frame.path, index], 'must not be a sparse array')
        continue
      }
      if (!('value' in descriptor) || !descriptor.enumerable) {
        addProblem('JSON_NON_PLAIN_OBJECT', [...frame.path, index], ownDataMessage)
        continue
      }
      stack.push({ kind: 'visit', value: descriptor.value, path: [...frame.path, index], depth: frame.depth + 1, slot: container && copy!.child(container, index) })
    }
  }
  const visitOwnRecord = (frame: VisitFrame, current: object): void => {
    if (!isPlainRecord(current)) {
      addProblem('JSON_NON_PLAIN_OBJECT', frame.path, 'must be a plain JSON object')
      return
    }
    const keys = Reflect.ownKeys(current)
    if (keys.length > limits.maxItemsPerContainer) {
      addProblem('JSON_ITEM_LIMIT', frame.path, `must contain at most ${limits.maxItemsPerContainer} properties`, true)
      return
    }
    const container = copy?.open(frame.slot, false, keys.length)
    active.add(current)
    stack.push({ kind: 'exit', value: current, copy: container })
    for (let index = keys.length - 1; index >= 0; index--) {
      const key = keys[index]!
      if (typeof key !== 'string') {
        addProblem('JSON_NON_PLAIN_OBJECT', frame.path, 'must not contain symbol keys')
        continue
      }
      const childPath = [...frame.path, key]
      chargeText(key, childPath)
      if (isForbiddenJsonConfigKey(key)) {
        addProblem('JSON_PROTOTYPE_KEY', childPath, 'uses a forbidden prototype key')
        continue
      }
      const descriptor = Reflect.getOwnPropertyDescriptor(current, key)
      if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) {
        addProblem('JSON_NON_PLAIN_OBJECT', childPath, ownDataMessage)
        continue
      }
      if (descriptor.value === undefined && options.allowUndefinedObjectProperties) continue
      stack.push({ kind: 'visit', value: descriptor.value, path: childPath, depth: frame.depth + 1, slot: container && copy!.child(container, key) })
    }
  }

  while (stack.length > 0 && !stopped) {
    const frame = stack.pop()!
    if (frame.kind === 'exit') {
      active.delete(frame.value)
      if (frame.copy) copy!.close(frame.copy)
      continue
    }

    if (frame.depth > limits.maxDepth) {
      addProblem(
        'JSON_DEPTH_LIMIT',
        frame.path,
        `exceeds maximum nesting depth ${limits.maxDepth}`,
        true,
      )
      continue
    }
    nodes++
    if (nodes > limits.maxNodes) {
      addProblem(
        'JSON_NODE_LIMIT',
        frame.path,
        `exceeds the aggregate ${limits.maxNodes}-node limit`,
        true,
      )
      continue
    }

    const current = frame.value
    if (current === null || typeof current === 'boolean' || typeof current === 'string' || typeof current === 'number') {
      if (typeof current === 'string') chargeText(current, frame.path)
      else if (typeof current === 'number' && !Number.isFinite(current)) addProblem('JSON_NON_JSON_VALUE', frame.path, nonJsonValueMessage(current))
      copy?.place(frame.slot, current)
      continue
    }
    if (typeof current !== 'object') {
      addProblem('JSON_NON_JSON_VALUE', frame.path, nonJsonValueMessage(current))
      continue
    }

    if (active.has(current)) {
      addProblem('JSON_CYCLE', frame.path, 'must be acyclic')
      continue
    }

    if (Array.isArray(current)) visitOwnArray(frame, current)
    else visitOwnRecord(frame, current)
  }

  return problems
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

declare const JSON_CONFIG_ADMITTED: unique symbol
/** Data that passed JSON/config admission, or a part or a JSON-value copy of
 * such data: it is within every limit, so what takes it does not walk it
 * again. The type is the guarantee; nothing checks it at run time. */
export type JsonConfigAdmitted<T> = T & { readonly [JSON_CONFIG_ADMITTED]: true }

/** Admit `value` under the strict rule, or throw: the one way data becomes
 * `JsonConfigAdmitted`, apart from the render options' own admission. */
export function admitJsonConfig<T>(value: T, context: string): JsonConfigAdmitted<T> {
  assertJsonConfigAdmission(value, context)
  return value as JsonConfigAdmitted<T>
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
