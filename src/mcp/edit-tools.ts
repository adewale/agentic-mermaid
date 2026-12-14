// Declarative edit tools shared by local and hosted MCP. Host limits stay at the adapter.
import { applyOps, type OpEnvelope } from '../agent/apply.ts'
import { MUTATION_OPS_BY_FAMILY } from '../agent/mutation-ops.ts'
import { boundedUtf8ByteLength } from '../shared/utf8.ts'
import { rpcError, toolResult, type JsonRpcResponse } from './protocol.ts'
import { PURE_COMPUTE_ANNOTATIONS } from './tool-surface.ts'

function mutationBatchSchema(description: string): Record<string, unknown> {
  return { type: 'array', minItems: 1, items: { type: 'object' }, description }
}

export const EDIT_TOOLS = [
  {
    name: 'mutate',
    title: 'Edit Mermaid diagram',
    description: `Apply a list of structured edit ops to an existing Mermaid \`source\` and
return the edited diagram. This is the declarative counterpart to \`execute\`:
plain JSON in, plain JSON out, no sandbox. Prefer it for straightforward edits;
reserve \`execute\` for logic the ops don't express.
Returns { ok, family, source, verify:{ ok, warnings }, mode?, preservation? } on success, or
{ ok:false, family, opIndex, error } — where \`error\` names the offending field
and lists the valid ones — when an op is malformed or cannot apply. Ops apply in
order and are all-or-nothing: the first failing op stops the batch (its position
is \`opIndex\`) and the input is left untouched.
Each op is { "kind": <op>, …fields }. Call \`describe_sdk\` for the detected
family before authoring unfamiliar ops; it returns compact signatures or exact
field types, enum values, defaults, and constraints.
Edits keep the authored source by default (mode source-preserving): every line
the ops do not touch (comments, blank lines, indentation, quoting, :::classes,
directives) is returned byte for byte and new statements are written in
portable Mermaid next to related ones. The result reads back as the same
diagram as a structured edit. When no local change does, the canonical source
is returned and \`preservation\` is { method: "canonical", reason }; otherwise
{ method: "local" }. Opaque Class or Flowchart bodies accept only their bounded
source edits and keep their portability warnings. Pass mode "structured" to
re-serialize the whole diagram canonically instead.`,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        source: { type: 'string', description: 'Mermaid source to edit.' },
        ops: mutationBatchSchema('Non-empty ordered list of edit ops; each is { kind, ...fields }.'),
        mode: { type: 'string', enum: ['structured', 'source-preserving'], default: 'source-preserving', description: 'source-preserving (default) keeps every authored line the ops do not touch; structured re-serializes the whole diagram.' },
      },
      required: ['source', 'ops'],
    },
    annotations: PURE_COMPUTE_ANNOTATIONS,
  },
  {
    name: 'build',
    title: 'Build Mermaid diagram',
    description: `Author a new Mermaid diagram from blank by folding a list of structured ops
over an empty diagram of \`family\`. The declarative counterpart to hand-writing
source. Returns the same envelope as \`mutate\`:
{ ok, family, source, verify } or { ok:false, family, opIndex, error }.
The blank diagram is the family's minimal valid one (a mindmap already has
its root, 'root'). Call \`describe_sdk\` for the family before authoring
unfamiliar ops; its field notes state identity rules such as these.`,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        family: { type: 'string', description: `Diagram family to author (one of: ${Object.keys(MUTATION_OPS_BY_FAMILY).join(', ')}).` },
        ops: mutationBatchSchema('Non-empty ordered list of ops; each is { kind, ...fields }.'),
      },
      required: ['family', 'ops'],
    },
    annotations: PURE_COMPUTE_ANNOTATIONS,
  },
]

/** The adapter-owned argument checks for mutate/build: a JSON-RPC
 * invalid-params error or a size-cap tool error, or undefined when the call may
 * run. Hosts check here before handing the call to their execution boundary. */
export function editToolRequestError(id: number | string | null, args: Record<string, unknown>, mode: 'source' | 'family', maxBytes = Infinity, tooLargeHint = 'input exceeds the size cap'): JsonRpcResponse | undefined {
  if (mode === 'family' && args.mode !== undefined) return rpcError(id, -32602, 'build does not accept an edit mode')
  const ops = args.ops
  if (!Array.isArray(ops)) return rpcError(id, -32602, `${mode === 'source' ? 'mutate' : 'build'} requires \`ops\` (array)`)
  if (ops.length === 0) return rpcError(id, -32602, `${mode === 'source' ? 'mutate' : 'build'} requires at least one op`)
  if (mode === 'source') {
    if (typeof args.source !== 'string') return rpcError(id, -32602, 'mutate requires `source` (string)')
    if (boundedUtf8ByteLength(args.source, maxBytes) > maxBytes) {
      return toolResult(id, { ok: false as const, family: null, error: { code: 'SOURCE_TOO_LARGE', message: tooLargeHint } }, true)
    }
  } else if (typeof args.family !== 'string') {
    return rpcError(id, -32602, 'build requires `family` (string)')
  }
  if (boundedUtf8ByteLength(JSON.stringify(ops), maxBytes) > maxBytes) {
    return toolResult(id, { ok: false as const, family: null, error: { code: 'OPS_TOO_LARGE', message: tooLargeHint } }, true)
  }
  return undefined
}

/** The mutate/build envelope for arguments editToolRequestError admitted.
 * mutate edits source-preserving unless the caller passes mode "structured". */
export function editToolEnvelope(args: Record<string, unknown>, mode: 'source' | 'family'): OpEnvelope {
  const ops = args.ops
  return mode === 'source'
    ? applyOps({ source: args.source as string, ops, mode: (args.mode ?? 'source-preserving') as 'structured' | 'source-preserving' })
    : applyOps({ family: args.family as string, ops })
}

export function handleEditTool(id: number | string | null, args: Record<string, unknown>, mode: 'source' | 'family', maxBytes = Infinity, tooLargeHint = 'input exceeds the size cap'): JsonRpcResponse {
  const refused = editToolRequestError(id, args, mode, maxBytes, tooLargeHint)
  if (refused) return refused
  const envelope = editToolEnvelope(args, mode)
  return toolResult(id, envelope, !envelope.ok)
}
