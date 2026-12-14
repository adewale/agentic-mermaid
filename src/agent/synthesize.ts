// ============================================================================
// synthesizeFromGraph: build a ValidDiagram from a JSON payload (no re-parse).
// ============================================================================

import type { ValidDiagram, ParsedDiagram, ValidDiagramMeta, DiagramBody, ValidDiagramPayload, ParseError, Result } from './types.ts'
import { ok, err } from './types.ts'
import { getFamily, knownFamilies } from './family-registry.ts'
import { parseRegisteredMermaid } from './parse.ts'
import { radarBodyProblem } from './radar-body.ts'
import { serializationDrift } from './serialization-closure.ts'
import { serializeMermaid } from './serialize.ts'

// ---- synthesizeFromGraph --------------------------------------------------

export function synthesizeFromGraph(
  payload: ValidDiagramPayload & {
    kind: ValidDiagram['kind']
    body: Exclude<ValidDiagramPayload['body'], import('./types.ts').ExtensionDiagramBody>
  },
): Result<ValidDiagram, ParseError[]>
export function synthesizeFromGraph(payload: ValidDiagramPayload): Result<ParsedDiagram, ParseError[]>
export function synthesizeFromGraph(payload: ValidDiagramPayload): Result<ParsedDiagram, ParseError[]> {
  // This is an untrusted-JSON boundary (`am serialize`, batch `serialize`, Code Mode): the
  // declared Result type promises err-not-throw for ANY payload. Guard the top-level shape for
  // a clean message, then net any deeper malformed-graph throw (e.g. `new Map` on a non-tuple
  // array) into INVALID_PAYLOAD instead of letting it escape as an unhandled crash — which used
  // to surface as `am serialize` exit 4 (and exit 0 on `null`), bypassing the `!ok` error path.
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return err([{ code: 'INVALID_PAYLOAD', message: 'payload must be a diagram object' }])
  }
  const bodyPayload = (payload as { body?: unknown }).body
  if (!bodyPayload || typeof bodyPayload !== 'object' || typeof (bodyPayload as { kind?: unknown }).kind !== 'string') {
    return err([{ code: 'INVALID_PAYLOAD', message: 'payload.body.kind must be a string' }])
  }
  const kind = (payload as { kind?: unknown }).kind
  if (typeof kind !== 'string' || !knownFamilies().includes(kind as never)) {
    return err([{ code: 'INVALID_PAYLOAD', message: `payload.kind must be a known diagram family, received ${typeof kind === 'string' ? kind : typeof kind}` }])
  }
  const bodyKind = (bodyPayload as { kind: string }).kind
  const bodyFamily = bodyKind === 'opaque' || bodyKind === 'extension' ? (bodyPayload as { family?: unknown }).family : bodyKind
  if (bodyFamily !== kind) {
    return err([{ code: 'INVALID_PAYLOAD', message: `payload kind "${kind}" does not match body family "${typeof bodyFamily === 'string' ? bodyFamily : typeof bodyFamily}"` }])
  }
  if (bodyKind === 'pie') {
    const pie = bodyPayload as { showData?: unknown; title?: unknown; slices?: unknown }
    if (
      typeof pie.showData !== 'boolean' ||
      (pie.title !== undefined && typeof pie.title !== 'string') ||
      !Array.isArray(pie.slices) ||
      pie.slices.some(
        slice =>
          !slice || typeof slice !== 'object' || typeof (slice as { id?: unknown }).id !== 'string' || typeof (slice as { label?: unknown }).label !== 'string' || typeof (slice as { value?: unknown }).value !== 'number' || !Number.isFinite((slice as { value: number }).value) || (slice as { value: number }).value < 0,
      )
    ) {
      return err([{ code: 'INVALID_PAYLOAD', message: 'payload pie body must contain typed finite slices >= 0' }])
    }
  }
  try {
    if (bodyKind === 'extension') {
      const bodySource = (bodyPayload as { source?: unknown }).source
      const canonicalSource = (payload as { canonicalSource?: unknown }).canonicalSource
      const wrapperSource = (payload as { meta?: { wrapperSource?: unknown } }).meta?.wrapperSource
      const source = typeof bodySource === 'string' && bodySource.trim() ? (typeof wrapperSource === 'string' ? wrapperSource : '') + bodySource : canonicalSource
      if (typeof source !== 'string' || !source.trim()) {
        return err([{ code: 'INVALID_PAYLOAD', message: 'extension payload must retain canonicalSource or body.source' }])
      }
      const reparsed = parseRegisteredMermaid(source)
      if (!reparsed.ok || reparsed.value.kind !== kind || reparsed.value.body.kind !== 'extension') {
        const detail = reparsed.ok ? `serialized source reparsed as ${reparsed.value.kind}/${reparsed.value.body.kind}` : reparsed.error.map(error => error.message).join('; ')
        return err([{ code: 'INVALID_PAYLOAD', message: `serialized extension payload is not a valid ${kind} diagram: ${detail}` }])
      }
      return ok(reparsed.value)
    }
    const rebuilt = rebuildFromPayload(payload)
    if (!rebuilt.ok) return rebuilt
    // A successful untrusted rehydration must be a real diagram, not merely a
    // body that happened not to throw in a serializer. Reparse the canonical
    // source and require the same family before publishing ValidDiagram.
    const reparsed = parseRegisteredMermaid(rebuilt.value.canonicalSource)
    if (!reparsed.ok || reparsed.value.kind !== rebuilt.value.kind) {
      const detail = reparsed.ok ? `serialized source reparsed as ${reparsed.value.kind}/${reparsed.value.body.kind}` : reparsed.error.map(error => error.message).join('; ')
      return err([{ code: 'INVALID_PAYLOAD', message: `serialized payload is not a valid ${kind} diagram: ${detail}` }])
    }
    // The payload is untrusted: a field holding grammar (a direction
    // `LR; click A …`, an id with a newline and a statement, an edge to an
    // undeclared node) serializes to source that reads back as a different
    // diagram. Publish only a payload its own serialization states exactly;
    // a source-preserved body is its own source.
    if (rebuilt.value.body.kind !== 'opaque') {
      const sameRepresentation = reparsed.value.body.kind === rebuilt.value.body.kind
      const emptyScaffold = !sameRepresentation && reparsed.value.body.kind === 'opaque' && getFamily(kind)?.verify?.(rebuilt.value.body, {}).some(warning => warning.code === 'EMPTY_DIAGRAM') === true
      if (!sameRepresentation && !emptyScaffold) {
        return err([{ code: 'INVALID_PAYLOAD', message: `serialized payload reads back as body kind "${reparsed.value.body.kind}", not "${rebuilt.value.body.kind}"` }])
      }
      const drift = sameRepresentation ? serializationDrift(rebuilt.value, reparsed.value) : undefined
      if (drift) return err([{ code: 'INVALID_PAYLOAD', message: `payload is not the diagram its serialization states: ${drift}` }])
    }
    // Publish the parser-admitted snapshot, not the caller's retained graph.
    // Reparse normalization prevents malformed optional metadata and nested
    // records from surviving a nominally successful synthesis.
    return ok({ ...reparsed.value, canonicalSource: serializeMermaid(reparsed.value) })
  } catch (e) {
    return err([{ code: 'INVALID_PAYLOAD', message: `could not rebuild diagram from payload: ${(e as Error).message}` }])
  }
}

function rebuildFromPayload(payload: ValidDiagramPayload): Result<ValidDiagram, ParseError[]> {
  const meta: ValidDiagramMeta = {
    initDirectives: payload.meta?.initDirectives ?? [],
    comments: payload.meta?.comments ?? [],
    accessibility: payload.meta?.accessibility ?? {},
    frontmatter: payload.meta?.frontmatter,
    wrapperSource: payload.meta?.wrapperSource,
    bodyComments: payload.meta?.bodyComments,
  }

  let body: DiagramBody
  if (payload.body.kind === 'flowchart' || payload.body.kind === 'swimlane' || payload.body.kind === 'agentflow') {
    const sg = payload.body.graph
    const graph: import('../types.ts').MermaidGraph = {
      direction: sg.direction,
      nodes: sg.nodes instanceof Map ? new Map(sg.nodes) : Array.isArray(sg.nodes) ? new Map(sg.nodes) : new Map(Object.entries(sg.nodes ?? {})),
      edges: sg.edges ?? [],
      // Keep shared graph payload normalization identical across graph dialects.
      subgraphs: normalizeSubgraphs(sg.subgraphs),
      classDefs: toMap(sg.classDefs),
      classAssignments: toMap(sg.classAssignments),
      nodeStyles: toMap(sg.nodeStyles),
      linkStyles: toLinkStyleMap(sg.linkStyles),
      ...(sg.linkCurves !== undefined ? { linkCurves: toLinkStyleMap<string>(sg.linkCurves) } : {}),
    }
    body = payload.body.kind === 'agentflow' ? {
      ...payload.body,
      graph,
      metadata: toMap(payload.body.metadata),
      roles: toMap(payload.body.roles),
      connectors: toStringSet(payload.body.connectors),
      globals: toStringSet(payload.body.globals),
    } : { kind: payload.body.kind, graph }
  } else if (payload.body.kind === 'radar') {
    const problem = radarBodyProblem(payload.body)
    if (problem) return err([{ code: 'INVALID_PAYLOAD', message: problem }])
    body = payload.body
  } else if (payload.body.kind === 'extension') {
    return err([{ code: 'INVALID_PAYLOAD', message: 'extension payload must be reparsed through its registered descriptor' }])
  } else if (payload.body.kind === 'opaque' || knownFamilies().includes(payload.body.kind as never)) {
    // Structured bodies pass through verbatim (flowchart is rebuilt above).
    // Membership is derived from the family registry rather than a hand-kept
    // kind list — the old list silently dropped pie and quadrant payloads to
    // INVALID_PAYLOAD, and would have done the same to any new family.
    body = payload.body
  } else {
    return err([{ code: 'INVALID_PAYLOAD', message: 'unknown body kind' }])
  }

  const draft: ValidDiagram = {
    kind: payload.kind as ValidDiagram['kind'],
    meta,
    body,
    source: { nodes: new Map(), edges: new Map(), groups: new Map(), labels: new Map() },
    canonicalSource: '',
  }
  return ok({ ...draft, canonicalSource: serializeMermaid(draft) })
}

interface LooseSubgraph {
  id: string
  label?: string
  nodeIds?: string[]
  children?: LooseSubgraph[]
  direction?: import('../types.ts').Direction
}

function normalizeSubgraphs(input: unknown, seen: Set<unknown> = new Set()): import('../types.ts').MermaidSubgraph[] {
  if (!Array.isArray(input)) return []
  const out: import('../types.ts').MermaidSubgraph[] = []
  for (const sg of input as Array<LooseSubgraph | null | undefined>) {
    // Skip null/undefined elements rather than crashing.
    if (!sg || typeof sg !== 'object') continue
    // Cycle guard: a subgraph that points at itself (transitively) would
    // recurse forever. Drop the cyclic edge by returning [] for children
    // we've already visited on this branch.
    if (seen.has(sg)) continue
    seen.add(sg)
    out.push({
      id: String(sg.id ?? ''),
      label: sg.label ?? String(sg.id ?? ''),
      nodeIds: Array.isArray(sg.nodeIds) ? sg.nodeIds.map(String) : [],
      children: normalizeSubgraphs(sg.children, seen),
      direction: sg.direction,
    })
    seen.delete(sg)
  }
  return out
}

function toStringSet(input: unknown): Set<string> {
  if (!(input instanceof Set) && !Array.isArray(input)) throw new Error('identity sets must be arrays or Sets')
  if ([...input].some(value => typeof value !== 'string')) throw new Error('identity sets must contain strings')
  return new Set(input as Iterable<string>)
}

function toMap<V>(input: unknown): Map<string, V> {
  if (input instanceof Map) {
    // Coerce keys to string so callers can look up by string consistently.
    const out = new Map<string, V>()
    for (const [k, v] of input as Map<unknown, V>) out.set(String(k), v)
    return out
  }
  if (Array.isArray(input)) {
    // Only accept well-formed [k, v] tuples; ignore the rest rather than
    // throwing 'Iterator value X is not an entry object'.
    const out = new Map<string, V>()
    for (const entry of input as unknown[]) {
      if (Array.isArray(entry) && entry.length >= 2) {
        out.set(String((entry as unknown[])[0]), (entry as unknown[])[1] as V)
      }
    }
    return out
  }
  if (input && typeof input === 'object') {
    return new Map(Object.entries(input as Record<string, V>))
  }
  return new Map()
}

function toLinkStyleMap<T = Record<string, string>>(input: unknown): Map<number | 'default', T> {
  const raw = toMap<T>(input)
  const out = new Map<number | 'default', T>()
  for (const [k, v] of raw) {
    if (k === 'default') {
      out.set('default', v)
      continue
    }
    // Only accept non-negative integer keys; silently drop anything else
    // rather than producing NaN- or float-keyed entries that downstream
    // index lookups can never find.
    const n = Number(k)
    if (Number.isInteger(n) && n >= 0) out.set(n, v)
  }
  return out
}
