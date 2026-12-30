import { configDirective } from '../shared/pinned-mermaid-config/merge.js'
import { type RenderWrapperMetadata, canonicalWrapperConfig } from './wrapper-portability.ts'
import { restoreBodyComments } from './body-comments.ts'
// ============================================================================
// serializeMermaid: ValidDiagram → canonical Mermaid source.
// ============================================================================

import type { ParsedDiagram, ValidDiagramMeta, FamilyParsedBody } from './types.ts'
import { stringifyMermaidYaml } from '../shared/mermaid-yaml.ts'
import { getFamily } from './family-registry.ts'
import { accessibilitySerializationProblem, AccessibilityTextError, metadataFromBody, ensureAccessibilityLines } from './accessibility-envelope.ts'
import type { ExtensionIdentity } from '../shared/extension-identity.ts'
import { sameExtensionIdentity } from '../shared/extension-identity.ts'
import { matchMermaidFrontmatter } from '../mermaid-source-wrapper.ts'
import { entitySeparatedHeader } from '../shared/mermaid-cleanup.ts'
import { mermaidInitDirectiveIdentity, mermaidInitDirectives, stripMermaidInitDirectives } from '../mermaid-source.ts'

// Re-export for callers that used the previous in-tree serializer home.
export { renderTimeline } from './timeline-body.ts'

export interface SerializeOptions {
  /**
   * Wrapper emission policy. 'verbatim' (default) re-emits the leading source
   * wrapper (frontmatter, init directives, comments) byte-identically from
   * `meta.wrapperSource`, except adjacent frontmatter delimiters with no content
   * line, which Mermaid rejects. It then re-emits any init directive authored *after*
   * the family header that the serialized body does not already own — a
   * structured serializer receives directive-free grammar, so without this the
   * config would be lost. Such a directive therefore moves ahead of the
   * header; source-preserving bodies keep theirs in place and are unaffected.
   * 'canonical' synthesizes Mermaid's documented shape
   * instead: one frontmatter block with `title`/`displayMode` at the top
   * level and config values nested under `config:`. A single object init
   * directive folds in; multiple init layers retain their order and boundaries.
   * Invalid configuration must be repaired before canonical export, and
   * wrapper comments dropped. Diagrams without a captured wrapper (e.g.
   * synthesized from JSON payloads) always use canonical synthesis.
   */
  wrapper?: 'verbatim' | 'canonical'
}

export function serializeMermaid(d: ParsedDiagram, opts: SerializeOptions = {}): string {
  if (d.body.kind === 'preserved') return d.body.source
  const mode = opts.wrapper ?? 'verbatim'
  const bodyMeta = metadataFromBody(d.body, d.meta)
  const renderedBody = renderBody(d.body, d.kind, bodyMeta, d.body.kind === 'extension' && 'descriptorIdentity' in d ? d.descriptorIdentity : undefined)
  // Canonical mode folds universal config into renderMeta. Opaque bodies and
  // source-preserving extension serializers may still contain the authored
  // directives, so remove them through the same grammar authority before
  // joining the canonical wrapper and family source.
  const preservedBody = restoreBodyComments(renderedBody, d.kind, d.body, bodyMeta)
  const bodySource = mode === 'canonical' ? stripMermaidInitDirectives(preservedBody) : preservedBody
  // Family writers may use configuration for values their statement token
  // cannot hold. Fold those directives after authored configuration, before
  // removing them from the body, so canonical export retains their meaning.
  const meta = mode === 'canonical' ? { ...bodyMeta, initDirectives: serializedInitLayers(bodyMeta, preservedBody) } : bodyMeta
  return wrapperPrefix(meta, mode, bodySource, d.kind) + bodySource
}

/** The family statements of a structured body, header first, without the
 * wrapper or the body comments the full serialization restores. */
export function serializeBodyStatements(d: ParsedDiagram): string {
  if (d.body.kind === 'preserved') return d.body.source
  return renderBody(d.body, d.kind, metadataFromBody(d.body, d.meta), d.body.kind === 'extension' && 'descriptorIdentity' in d ? d.descriptorIdentity : undefined)
}

/** A preserved body already owns its authored layers. Only directives newly
 * produced by a family writer extend the source metadata's ordered list. */
function serializedInitLayers(meta: ValidDiagramMeta, body: string): ValidDiagramMeta['initDirectives'] {
  const layers = [...meta.initDirectives]
  const owned = new Map<string, number>()
  for (const layer of layers) {
    const key = mermaidInitDirectiveIdentity(layer)
    owned.set(key, (owned.get(key) ?? 0) + 1)
  }
  for (const layer of mermaidInitDirectives(body)) {
    const key = mermaidInitDirectiveIdentity(layer)
    const remaining = owned.get(key) ?? 0
    if (remaining) owned.set(key, remaining - 1)
    else layers.push(layer)
  }
  return layers
}

/** The wrapper text to emit before the diagram body for the given policy. */
export function wrapperPrefix(meta: RenderWrapperMetadata, mode: 'verbatim' | 'canonical' = 'verbatim', bodySource = '', family?: string): string {
  if (mode === 'verbatim' && meta.wrapperSource !== undefined) {
    const frontmatter = matchMermaidFrontmatter(meta.wrapperSource)
    // Mermaid requires a content line between delimiters, even if blank.
    // Adjacent delimiters carry no config; retain the rest of the wrapper.
    const kept = frontmatter && frontmatter.yaml === '' ? meta.wrapperSource.slice(frontmatter.source.length) : meta.wrapperSource
    // A separator a reference spells before the header (`&#10;kanban`) is
    // written out, as the body writes the header's own, so Mermaid finds the
    // header (entitySeparatedHeader decides which).
    let wrapper = kept
    for (const separator of entitySeparatedHeader(kept + bodySource).toReversed()) {
      if (separator.end <= kept.length) wrapper = wrapper.slice(0, separator.start) + separator.text + wrapper.slice(separator.end)
    }
    return wrapper + postWrapperInitDirectives(meta, bodySource)
  }
  return renderMeta(meta, family)
}

/**
 * Structured serializers receive directive-free grammar, so universal config
 * authored after the family header must be re-emitted alongside the exact
 * leading wrapper. A source-preserving body or extension serializer may retain
 * those authored bytes itself, so actual rendered output—not descriptor
 * identity—decides whether each directive still needs the shared envelope.
 */
function postWrapperInitDirectives(meta: RenderWrapperMetadata, bodySource: string): string {
  // Without authored directives there is nothing to restore or deduplicate.
  if (meta.initDirectives.length === 0) return ''
  // Count what the emitted text already owns through the shared grammar, not
  // by searching for the authored bytes: a serializer that re-indents or
  // re-spaces preserved source still owns that directive, and a byte search
  // would duplicate it. Counts (not a set) keep a directive authored twice
  // emitted twice.
  const owned = new Map<string, number>()
  for (const text of [meta.wrapperSource ?? '', bodySource]) {
    for (const directive of mermaidInitDirectives(text)) {
      const key = mermaidInitDirectiveIdentity(directive)
      owned.set(key, (owned.get(key) ?? 0) + 1)
    }
  }
  const parts: string[] = []
  for (const directive of meta.initDirectives) {
    const key = mermaidInitDirectiveIdentity(directive)
    const remaining = owned.get(key) ?? 0
    if (remaining > 0) {
      owned.set(key, remaining - 1)
      continue
    }
    parts.push(directive.raw.trimEnd() + '\n')
  }
  return parts.join('')
}

/**
 * Canonical wrapper synthesis (Mermaid's documented frontmatter shape):
 * `title`/`displayMode` stay top-level, all other keys nest under `config:`.
 * A single object init layer folds into frontmatter. Multiple init layers
 * retain their order and boundaries: the pin sanitizes each before merging,
 * which changes null/type transitions. The raw YAML layer is read separately
 * so no already-folded directive is applied twice.
 * Unparseable directives fail canonical export; verbatim mode preserves
 * their authored source for repair.
 */
export function renderMeta(meta: RenderWrapperMetadata, family?: string, ownedFrontmatter = false): string {
  const parts: string[] = []
  const canonical = canonicalWrapperConfig(meta, family, ownedFrontmatter)
  if (Object.keys(canonical.metadata).length || Object.keys(canonical.config).length) {
    const doc: Record<string, unknown> = { ...canonical.metadata }
    if (Object.keys(canonical.config).length) doc.config = canonical.config
    parts.push(`---\n${stringifyMermaidYaml(doc)}---\n`)
  }
  for (const layer of canonical.directives) {
    parts.push(configDirective(layer.kind, layer.payload, layer.hasArgs) + '\n')
  }
  return parts.join('')
}

function renderBody(body: FamilyParsedBody, kind: ParsedDiagram['kind'], meta: ValidDiagramMeta, parsedDescriptorIdentity?: ExtensionIdentity<'family'>): string {
  // Opaque bodies re-emit preserved source verbatim. Every structured body
  // serializes through its FamilyDescriptor hook — looked up by DIAGRAM kind,
  // not body kind. State diagrams (BUILD-19) own a dedicated StateBody and the
  // state descriptor emits the stateDiagram-v2 header.
  if (body.kind === 'opaque' && (body.family === 'eventmodeling' || body.family === 'zenuml')) return body.source
  // A final newline completes the last row; after a bare CR it would instead
  // turn that CR into a CRLF and change how the source reads back.
  if (body.kind === 'opaque') return /[\r\n]$/.test(body.source) ? body.source : body.source + '\n'
  if (body.kind === 'preserved') return body.source
  const plugin = getFamily(kind)
  // Descriptor-owned `data` is meaningful only to the exact registration
  // contract that parsed it. After an extension upgrade, preserve/reparse the
  // core-owned source instead of passing stale data into a new serializer.
  const descriptorMatches = body.kind !== 'extension' || sameExtensionIdentity(parsedDescriptorIdentity, plugin?.identity)
  if (plugin?.serialize && descriptorMatches) {
    const rendered = plugin.serialize(body, meta)
    const source = ensureAccessibilityLines(rendered, meta.accessibility)
    const accessibilityProblem = body.kind === 'extension' ? undefined : accessibilitySerializationProblem(source, plugin)
    if (accessibilityProblem) throw new AccessibilityTextError(accessibilityProblem)
    return source
  }
  if (body.kind === 'extension') return body.source.endsWith('\n') ? body.source : body.source + '\n'
  throw new Error(`No serializer registered for diagram kind "${kind}"`)
}
