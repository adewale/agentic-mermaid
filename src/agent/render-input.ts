import { familyDetectionDiagnosticFromPreservedBody, MermaidFamilyDetectionError } from '../family-detection.ts'
import { getFamily } from './families.ts'
import { sameExtensionIdentity } from '../shared/extension-identity.ts'
import { renderMeta, serializeMermaid, wrapperPrefix } from './serialize.ts'
import type { FamilyParsedBody, ParsedDiagram, PreservedDiagramBody } from './types.ts'
import type { RenderExecutionResolutionOptions } from '../render-contract.ts'
import type { MermaidConfigValue, MermaidFrontmatterMap } from '../mermaid-source.ts'
import type { RenderWrapperMetadata } from './wrapper-portability.ts'
import { ownedParsedRenderBody, prepareParsedModelHandoff } from './owned-render-model.ts'

/**
 * Prepared form of a public source-or-parsed render input.
 *
 * Parsed diagrams retain an identity assertion alongside their serialized
 * source. The canonical request waist verifies that assertion after entity
 * decoding and family detection, so serialization can never silently turn a
 * parsed diagram into another family. Preserved unknown/upstream envelopes
 * are deliberately non-executable and fail before serialization.
 */
export interface PreparedRenderInput {
  readonly source: string
  readonly resolutionOptions: Pick<RenderExecutionResolutionOptions, 'expectedFamilyId' | 'parsedModelHandoff'>
}

/** Every render transport consults the owning descriptor once. Source-sensitive
 * families preserve canonical order; body-owned families publish typed edits.
 * Opaque whitespace/wrapper exceptions live with their family operations. */
export function renderSourceForParsedDiagram(input: ParsedDiagram): string {
  return admitParsedDiagram(input).source
}

/** The canonical source under its config wrapper. Admitted metadata already
 * owns its frontmatter copy, so the wrapper does not copy it again. */
function canonicalRenderSource(body: string, meta: RenderWrapperMetadata, kind: string, admitted = false): string {
  const wrapper = admitted && meta.wrapperSource === undefined ? renderMeta(meta, kind, true) : wrapperPrefix(meta, 'verbatim', body, kind)
  return body.startsWith(wrapper) ? body : wrapper + body
}

/**
 * The one admission of a public render input (owner decision 20). Every
 * public render entry calls it once and passes on only its result.
 *
 * Flowchart and State execute their canonical source under the diagram's
 * config wrapper. Admission reads each field that source depends on once,
 * with ordinary property access, and copies it into data this call owns;
 * later changes to the caller's object cannot reach the render. Their typed
 * body (graph, states) and source map are not rendering inputs and are not
 * read. Other families keep their descriptor's render-source policy.
 */
export function prepareRenderInput(input: ParsedDiagram | string): PreparedRenderInput {
  if (typeof input === 'string') return { source: input, resolutionOptions: {} }
  return admitParsedDiagram(input)
}

function admitParsedDiagram(input: ParsedDiagram): PreparedRenderInput {
  const envelope = record(input, 'Parsed diagram'), body = record(envelope.body, 'Parsed body') as FamilyParsedBody | PreservedDiagramBody
  const bodyKind = body.kind
  if (bodyKind === 'preserved') throw new MermaidFamilyDetectionError(familyDetectionDiagnosticFromPreservedBody(body as PreservedDiagramBody))
  const kind = envelope.kind
  if ((kind === 'flowchart' || kind === 'state') && bodyKind !== 'extension') {
    const canonical = text(envelope.canonicalSource, 'Parsed canonicalSource')
    const meta = admitWrapperMetadata(record(envelope.meta, 'Parsed metadata'))
    return { source: canonicalRenderSource(canonical, meta, kind, true), resolutionOptions: { expectedFamilyId: kind } }
  }
  return descriptorRenderInput(input, body as FamilyParsedBody, kind as ParsedDiagram['kind'])
}

/** Families other than Flowchart and State, unchanged by decision 20: their
 * descriptor decides between canonical source and the typed serializer. */
function descriptorRenderInput(input: ParsedDiagram, body: FamilyParsedBody, kind: ParsedDiagram['kind']): PreparedRenderInput {
  const family = getFamily(kind)
  // A replaced registration must not inspect data owned by its predecessor.
  const current = body.kind !== 'extension' || ('descriptorIdentity' in input && sameExtensionIdentity(input.descriptorIdentity, family?.identity))
  const policy = current ? family?.renderSource : undefined
  const choice = policy ? policy(body) : (body.kind === 'extension' ? 'serialized' : 'canonical')
  if (choice !== 'canonical' && choice !== 'serialized') throw new TypeError(`Family ${kind} returned an invalid render source policy`)
  // A parsed body has no config envelope; a mutated one is serialized with
  // it. Render either under the wrapper serialization emits (frontmatter title
  // and config, init directives), so a parsed diagram draws what its saved
  // source draws.
  const source = choice === 'serialized' ? serializeMermaid(input) : canonicalRenderSource(ownedParsedRenderBody(input) ?? input.canonicalSource, input.meta, kind)
  const parsedModelHandoff = prepareParsedModelHandoff(input, family, source)
  return { source, resolutionOptions: { expectedFamilyId: kind, ...(parsedModelHandoff ? { parsedModelHandoff } : {}) } }
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object') throw new TypeError(`${path} must be an object`)
  return value as Record<string, unknown>
}

function text(value: unknown, path: string): string {
  if (typeof value !== 'string') throw new TypeError(`${path} must be a string`)
  return value
}

/** The wrapper fields the canonical source is drawn under. Frontmatter is
 * the effective config only when no authored wrapper was captured. */
function admitWrapperMetadata(supplied: Record<string, unknown>): RenderWrapperMetadata {
  const wrapper = supplied.wrapperSource
  if (wrapper !== undefined && typeof wrapper !== 'string') throw new TypeError('Parsed wrapperSource must be a string')
  const directives = supplied.initDirectives
  if (!Array.isArray(directives)) throw new TypeError('Parsed initDirectives must be an array')
  const length = directives.length
  if (!Number.isSafeInteger(length) || length < 0) throw new TypeError('Parsed initDirectives must have a valid length')
  const initDirectives: Array<{ raw: string }> = []
  for (let at = 0; at < length; at++) initDirectives.push({ raw: text(record(directives[at], 'Parsed init directive').raw, 'Parsed init directive.raw') })
  if (wrapper !== undefined) return { wrapperSource: wrapper, initDirectives }
  const frontmatter = supplied.frontmatter
  return frontmatter === undefined || frontmatter === null ? { initDirectives } : { frontmatter: frontmatterInput(frontmatter), initDirectives }
}

/** Copy caller frontmatter once. The copy keeps the conversions the wrapper
 * has always applied (absent values dropped, any other object read through
 * its own enumerable keys); the source and config admission of the canonical
 * source then validates the configuration this wrapper writes. */
function frontmatterInput(input: unknown): MermaidFrontmatterMap {
  const active = new Set<object>()
  const entries = (value: object): MermaidFrontmatterMap => {
    if (active.has(value)) throw new TypeError('Parsed frontmatter must be acyclic')
    active.add(value)
    const result: MermaidFrontmatterMap = {}
    for (const [key, entry] of Object.entries(value)) result[key] = copy(entry)
    active.delete(value)
    return result
  }
  const copy = (value: unknown): MermaidConfigValue | undefined => {
    if (value === undefined || value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
    if (!Array.isArray(value)) return entries(Object(value))
    if (active.has(value)) throw new TypeError('Parsed frontmatter must be acyclic')
    active.add(value)
    const length = value.length, result: MermaidConfigValue[] = new Array(length)
    for (let at = 0; at < length; at++) if (at in value) result[at] = copy(value[at])!
    active.delete(value)
    return result
  }
  const source: object = Object(input), result: MermaidFrontmatterMap = {}
  active.add(source)
  for (const [key, entry] of Object.entries(source)) if (entry !== undefined) result[key] = copy(entry)
  return result
}
