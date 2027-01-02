/**
 * JSON/config admission: the one walk (json-config-walk.ts), and the errors,
 * assertions and source-text bounds built on it.
 */

import { boundedUtf8ByteLength } from './utf8.ts'
import { JSON_CONFIG_ADMISSION_LIMITS } from './json-config-limits.ts'
import {
  captureJsonConfig,
  formatJsonConfigPath,
  jsonConfigDepthProblem,
  type JsonConfigAdmissionOptions,
  type JsonConfigAdmissionProblem,
  validateJsonConfigAdmission,
} from './json-config-walk.ts'

export { JSON_CONFIG_ADMISSION_LIMITS, limitJsonConfigDiagnostics } from './json-config-limits.ts'
export {
  admittedJsonConfigTotals,
  captureJsonConfig,
  formatJsonConfigPath,
  isForbiddenJsonConfigKey,
  jsonConfigDepthProblem,
  thrownReason,
  validateJsonConfigAdmission,
  type JsonAdmissionTotals,
  type JsonConfigAdmissionOptions,
  type JsonConfigAdmissionProblem,
  type JsonConfigAdmissionProblemCode,
  type JsonConfigCapture,
} from './json-config-walk.ts'

export class JsonConfigAdmissionError extends TypeError {
  readonly context: string
  readonly problems: readonly JsonConfigAdmissionProblem[]
  readonly code = 'JSON_CONFIG_ADMISSION_FAILED'

  constructor(
    context: string,
    problems: readonly JsonConfigAdmissionProblem[],
  ) {
    super(`${context} failed JSON/config admission: ${problems.map(problem =>
      `${formatJsonConfigPath(problem.path)} ${problem.message}`).join('; ')}`)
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
  const problems = validateJsonConfigAdmission(value, options)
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
  options: { readonly trackFlowDepth?: boolean; readonly at?: readonly (string | number)[] } = {},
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
    // Each open container's field in its parent (a key, or an array index),
    // so a refusal names the container as the value's admission would. Depth
    // is the admission's (jsonConfigDepthProblem), counted from where the
    // text sits (`at`): a container too deep is refused here, before a parser
    // recurses into it, and a plain value is left to the value's admission.
    const at = options.at ?? []
    const openings: ('{' | '[')[] = []
    const path: (string | number)[] = [...at]
    const indexes: number[] = []
    let key: string | undefined
    let token = ''
    let word = ''
    let quote: '"' | "'" | undefined
    let escaped = false
    let comment = false
    const endWord = (): void => { if (word) { token = word; word = '' } }
    for (let index = 0; index < value.length; index++) {
      const char = value[index]!
      if (comment) {
        if (char === '\n' || char === '\r') comment = false
        continue
      }
      if (quote) {
        if (quote === '"' && escaped) { escaped = false; token += char; continue }
        if (quote === '"' && char === '\\') { escaped = true; continue }
        if (quote === "'" && char === "'" && value[index + 1] === "'") { index++; token += "'"; continue }
        if (char === quote) quote = undefined
        else token += char
        continue
      }
      if (char === '"' || char === "'") { quote = char; token = ''; word = ''; continue }
      if (char === '#') { endWord(); comment = true; continue }
      if (char === ':') { endWord(); if (openings.at(-1) === '{') key = token; continue }
      if (char === ',') { endWord(); if (openings.at(-1) === '[') indexes[indexes.length - 1]!++; else key = undefined; continue }
      if (char === '{' || char === '[') {
        endWord()
        if (openings.length > 0) path.push(openings.at(-1) === '[' ? indexes.at(-1)! : key ?? '')
        openings.push(char)
        indexes.push(0)
        key = undefined
        const tooDeep = jsonConfigDepthProblem(at.length + openings.length - 1, path)
        if (tooDeep) {
          problems.push(tooDeep)
          break
        }
        continue
      }
      if (char === '}' || char === ']') {
        endWord()
        if (openings.length > 1) path.pop()
        openings.pop()
        indexes.pop()
        key = undefined
        continue
      }
      if (char === ' ' || char === '\t' || char === '\n' || char === '\r') endWord()
      else word += char
    }
  }

  if (problems.length > 0) throw new JsonConfigAdmissionError(context, problems)
}
