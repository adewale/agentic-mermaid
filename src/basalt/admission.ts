import { canonicalRenderSource, type PreparedRenderInput } from '../agent/render-input.ts'
import type { RenderWrapperMetadata } from '../agent/wrapper-portability.ts'
import type { MermaidConfigValue, MermaidFrontmatterMap } from '../mermaid-source.ts'
import { assertJsonConfigAdmission, isForbiddenJsonConfigKey, JSON_CONFIG_ADMISSION_LIMITS } from '../shared/json-config-admission.ts'

function record(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${path} must be an object`)
  return value as Record<string, unknown>
}
function text(value: unknown, path: string): string {
  if (typeof value !== 'string') throw new TypeError(`${path} must be a string`)
  return value
}

/** Copy caller configuration with ordinary Get once per field. The existing
 * JSON validator consumes only this owned copy; graph models never enter it. */
function frontmatterInput(input: unknown): MermaidFrontmatterMap {
  const active = new Set<object>(), limits = JSON_CONFIG_ADMISSION_LIMITS
  let nodes = 0, characters = 0
  const charge = (value: string): void => {
    characters += value.length
    if (characters > limits.maxAggregateTextCharacters) throw new TypeError('Parsed frontmatter exceeds its text limit')
  }
  const copy = (value: unknown, depth: number): MermaidConfigValue | undefined => {
    if (++nodes > limits.maxNodes || depth > limits.maxDepth) throw new TypeError('Parsed frontmatter exceeds its work limit')
    if (value === undefined || value === null || typeof value === 'boolean') return value
    if (typeof value === 'string') { charge(value); return value }
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value !== 'object') throw new TypeError('Parsed frontmatter must contain JSON values')
    if (active.has(value)) throw new TypeError('Parsed frontmatter must be acyclic')
    active.add(value)
    try {
      if (Array.isArray(value)) {
        const length = value.length
        if (length > limits.maxItemsPerContainer) throw new TypeError('Parsed frontmatter exceeds its array limit')
        const result: MermaidConfigValue[] = []
        for (let at = 0; at < length; at++) {
          if (!Object.hasOwn(value, at)) throw new TypeError('Parsed frontmatter must not contain sparse arrays')
          const child = copy(value[at], depth + 1)
          if (child === undefined) throw new TypeError('Parsed frontmatter arrays must contain JSON values')
          result.push(child)
        }
        return result
      }
      const prototype = Object.getPrototypeOf(value)
      if (prototype !== Object.prototype && prototype !== null) throw new TypeError('Parsed frontmatter must contain plain objects')
      const source = value as Record<string, unknown>, keys = Object.keys(source)
      if (keys.length > limits.maxItemsPerContainer) throw new TypeError('Parsed frontmatter exceeds its property limit')
      const result: MermaidFrontmatterMap = {}
      for (const key of keys) {
        charge(key)
        if (isForbiddenJsonConfigKey(key)) throw new TypeError('Parsed frontmatter contains a forbidden prototype key')
        const supplied = source[key]
        if (supplied !== undefined) result[key] = copy(supplied, depth + 1)
      }
      return result
    } finally { active.delete(value) }
  }
  const source = record(input, 'Parsed frontmatter'), result = copy(source, 0)
  // This is the shared source/config schema and byte budget, on owned data.
  assertJsonConfigAdmission(result, 'Parsed frontmatter')
  return result as MermaidFrontmatterMap
}

/** Flowchart and State execute their canonical source. Their public graph/body
 * and source-map fields are not rendering inputs and are deliberately unread.
 * The source parser constructs the pipeline's owned graph after this boundary. */
export function admitRouteRenderInput(input: unknown): PreparedRenderInput {
  if (typeof input === 'string') return { source: input, resolutionOptions: {} }
  const envelope = record(input, 'Parsed diagram'), body = record(envelope.body, 'Parsed body')
  const bodyKind = text(body.kind, 'Parsed body.kind'), kind = text(envelope.kind, 'Parsed kind')
  if (kind !== 'flowchart' && kind !== 'state') throw new TypeError('Cold direct production requires Flowchart or State input')
  if (bodyKind !== kind && bodyKind !== 'opaque') throw new TypeError('Parsed body kind does not match its family')
  const canonical = text(envelope.canonicalSource, 'Parsed canonicalSource'), supplied = record(envelope.meta, 'Parsed metadata')
  const wrapper = supplied.wrapperSource
  if (wrapper !== undefined && typeof wrapper !== 'string') throw new TypeError('Parsed wrapperSource must be a string')
  const directives = supplied.initDirectives
  if (!Array.isArray(directives)) throw new TypeError('Parsed initDirectives must be an array')
  const length = directives.length
  if (!Number.isSafeInteger(length) || length < 0) throw new TypeError('Parsed initDirectives must have a valid length')
  const initDirectives: Array<{ raw: string }> = []
  for (let at = 0; at < length; at++) {
    const raw = text(record(directives[at], 'Parsed init directive').raw, 'Parsed init directive.raw')
    initDirectives.push({ raw })
  }
  const meta: RenderWrapperMetadata = { initDirectives }
  if (wrapper !== undefined) meta.wrapperSource = wrapper
  else {
    const frontmatter = supplied.frontmatter
    if (frontmatter !== undefined) meta.frontmatter = frontmatterInput(frontmatter)
  }
  return { source: canonicalRenderSource(canonical, meta, kind), resolutionOptions: { expectedFamilyId: kind } }
}
