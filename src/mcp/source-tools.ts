import { parseRegisteredMermaid } from '../agent/parse.ts'
import { renderConfigWarningsForMermaid, verifyMermaid } from '../agent/verify.ts'
import { renderMermaidSVGWithReceipt, renderMermaidASCIIWithReceipt } from '../agent/core.ts'
import { BUILTIN_FAMILY_METADATA } from '../agent/family-registry.ts'
import { verifyNoExternalRefs } from '../output-security.ts'
import { projectMcpRenderOptions } from './tool-surface.ts'
import { mcpDescribePayload, mcpVerificationSummary } from './describe-payload.ts'
import { editToolEnvelope } from './edit-tools.ts'
import { mcpRenderReceipt, withMcpCertification } from './receipt-summary.ts'
import { drawnLayoutWarnings } from '../agent/uncertified-layout.ts'
import { HOSTED_RENDER_OPTIONS } from '../render-host-policy.ts'
import { withVerifyKeeping, type VerifyKeeping } from '../output-cache.ts'
import { familyDetectionDiagnosticFromPreservedBody, MermaidFamilyDetectionError } from '../family-detection.ts'
import { projectRenderErrorDiagnostic } from '../render-error-diagnostic.ts'
import { isPlainRecord } from '../shared/plain-data.ts'
import type { RenderOptions } from '../types.ts'
import type { ParsedDiagram, VerifyOptions, VerifyResult } from '../agent/types.ts'

export type SourceToolName = 'render_svg' | 'render_ascii' | 'verify' | 'describe' | 'mutate' | 'build' | 'preview'

/** Shared structured results for the hosted tools and the local worker: every
 * runtime-neutral tool that parses and lays out a diagram. Adapters check
 * their own arguments and caps first and own the catch for a thrown error. */
export function runSourceTool(name: SourceToolName, args: Record<string, unknown>): { ok: boolean } & Record<string, unknown> {
  return withVerifyKeeping(sourceToolKeeping(name, args), () => sourceTool(name, args))
}

/** What verify keeps during one source tool: the SVG that render_svg, or
 * this preview's own render, draws when it takes the hosted options alone,
 * which verify then verifies under; never layout JSON, which no MCP tool
 * draws. A preview passing no options, or an empty options object, renders
 * under the hosted options alone. describe, mutate and build keep nothing: no
 * tool reads what their verify drew. */
function sourceToolKeeping(name: SourceToolName, args: Record<string, unknown>): VerifyKeeping {
  return { svg: name === 'verify' || (name === 'preview' && passesNoOptions(args)), layout: false }
}

/** Whether a tool call's render options are absent or an empty object. An
 * invalid options value counts as passed; its render refuses it. */
function passesNoOptions(args: Record<string, unknown>): boolean {
  return args.options === undefined || (isPlainRecord(args.options) && Object.keys(args.options).length === 0)
}

function sourceTool(name: SourceToolName, args: Record<string, unknown>): { ok: boolean } & Record<string, unknown> {
  const source = args.source as string
  switch (name) {
    case 'render_svg': {
      const rendered = withMcpCertification(args, () => renderStrictSvg(source, args))
      return {
        ok: true as const,
        svg: rendered.svg,
        receipt: mcpRenderReceipt(rendered.receipt, args),
        warnings: [...sourceConfigWarnings(source, args), ...drawnLayoutWarnings(rendered.receipt)],
      }
    }
    case 'render_ascii': {
      // The host's SVG policy (security, embedFontImport) has nothing to
      // enforce on terminal text, so it is not added here: an option the
      // caller did not pass must not be reported as one terminals ignore.
      // Terminal projection diagnostics (TERMINAL_*) are receipt evidence, in
      // receipt.diagnostics, as on the CLI; `warnings` carries the same
      // catalogued source/config warnings every render surface reports.
      const rendered = withMcpCertification(args, () => renderMermaidASCIIWithReceipt(source, {
        ...projectMcpRenderOptions(args),
        useAscii: args.useAscii === true,
        targetWidth: args.targetWidth as number | undefined,
        colorMode: 'none',
      }))
      return {
        ok: true as const,
        text: rendered.text,
        receipt: mcpRenderReceipt(rendered.receipt, args),
        warnings: sourceConfigWarnings(source, args),
      }
    }
    case 'verify': return hostedVerifyPayload(source)
    case 'preview': return previewPayload(source, args)
    case 'describe': return mcpDescribePayload(source, args)
    case 'mutate': return editToolEnvelope(args, 'source')
    case 'build': return editToolEnvelope(args, 'family')
  }
}

/**
 * The compact verification of a parsed diagram: verify's findings with the
 * layout reduced to its bounds and element counts. MCP verify returns it, and
 * `am verify` and `am mutate --json --canonical` print it by default, from this one
 * function so the payload's shape cannot drift (what each verifies is
 * described at verifySummaryPayload).
 */
export function compactVerification(diagram: ParsedDiagram, v: VerifyResult) {
  // Echo the detected family + a one-line summary so `ok:true` is never a
  // silent pass on the wrong kind of diagram: an agent that asked for an
  // architecture diagram and reads `family:"flowchart"` here sees the
  // mismatch in the same result it was already going to read, without
  // having to know to call `describe` separately.
  return { ok: v.ok, family: diagram.kind, summary: mcpVerificationSummary(diagram), warnings: v.warnings, checks: v.checks, layout: { bounds: v.layout.bounds, nodes: v.layout.nodes.length, edges: v.layout.edges.length } }
}

/** The MCP verify payload for source, verifying the source text under the
 * hosted render policy, as render_svg and preview draw it, so their render of
 * the same source can read the SVG verify kept. The policy changes none of
 * verify's findings, but the text can, in two cases. Where the renderer reads
 * the text differently from its parse, verify reports what render_svg draws
 * (its RENDER_FAILED reason, its layout counts), while `summary` still
 * describes the parse. Where the parse's canonical source does not read back,
 * verifying the parse fails while the text renders, so `ok` differs:
 * `mindmap\n  root((a)\)` serializes as `root("(a)\")`, which the mindmap
 * reader refuses, while render_svg draws `(a)\`. `am verify` verifies the
 * parse, so on such sources its payload differs from this one. */
function hostedVerifyPayload(source: string): { ok: boolean } & Record<string, unknown> {
  return verifySummaryPayload(source, { renderOptions: { ...HOSTED_RENDER_OPTIONS } }, true)
}

/** The verify payload for source. `am verify` prints it with its own verify
 * options, verifying the parse; MCP verify sets `fromText`, verifying the
 * source text as a render of the text draws it. The two payloads are equal
 * unless the renderer reads the text differently from its parse, or the
 * parse's canonical source does not read back (see hostedVerifyPayload). */
export function verifySummaryPayload(source: string, options: VerifyOptions = {}, fromText = false): { ok: boolean } & Record<string, unknown> {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) {
    // Self-describing tool: when the header names a known family, hand back
    // that family's canonical example so a failed authoring attempt gets the
    // correct dialect in the same response — no need to fetch capabilities.json.
    // It also carries verify's own findings, so its warning codes match
    // the library and CLI verify.
    const hint = familyExampleForSource(source)
    const v = verifyMermaid(source, options)
    return { ok: false as const, errors: parsed.error, warnings: v.warnings, checks: v.checks, ...(hint ?? {}) }
  }
  if (parsed.value.body.kind === 'preserved') {
    const v = verifyMermaid(fromText ? source : parsed.value, options)
    return {
      ok: false as const,
      error: projectRenderErrorDiagnostic(new MermaidFamilyDetectionError(familyDetectionDiagnosticFromPreservedBody(parsed.value.body))),
      warnings: v.warnings,
      checks: v.checks,
    }
  }
  return compactVerification(parsed.value, verifyMermaid(fromText ? source : parsed.value, options))
}

/** The hosted preview payload: verify's facts without the layout, plus the
 * strict SVG that only the linked MCP Apps view reads (the hosted adapter keeps
 * `svg` out of the model-visible text). A source that does not parse returns
 * verify's failure payload and no diagram. */
function previewPayload(source: string, args: Record<string, unknown>): { ok: boolean } & Record<string, unknown> {
  const verified = hostedVerifyPayload(source)
  if (typeof verified.summary !== 'string') return verified
  const { layout: _layout, ...facts } = verified
  return { ...facts, svg: renderStrictSvg(source, args).svg }
}

/** Render under the host's SVG policy and enforce its no-external-reference
 * invariant, so no client receives markup that fetches. */
function renderStrictSvg(source: string, args: Record<string, unknown>) {
  const rendered = renderMermaidSVGWithReceipt(source, svgOptions(args))
  const safety = verifyNoExternalRefs(rendered.svg)
  if (!safety.ok) throw new Error(`strict SVG safety invariant failed: ${safety.refs.join(', ')}`)
  return rendered
}

/** Config warnings for the source and for the mermaidConfig the caller passed. */
function sourceConfigWarnings(source: string, args: Record<string, unknown>) { return renderConfigWarningsForMermaid(source, projectMcpRenderOptions(args)) }

function familyExampleForSource(source: string): { family: string; example: string } | undefined {
  const first = source.split('\n').map(l => l.trim()).find(l => l.length > 0) ?? ''
  const header = first.split(/\s+/)[0] ?? ''
  for (const f of BUILTIN_FAMILY_METADATA) {
    if (f.headers.some(h => header === h)) return { family: f.id, example: f.example }
  }
  return undefined
}

function svgOptions(args: Record<string, unknown>): RenderOptions {
  // Public MCP SVG is commonly embedded by downstream agent UIs. It must
  // never carry active tags/event handlers or external fetches from Mermaid
  // init/config payloads; unlike the local library, this direct tool exposes no
  // caller-selectable security mode.
  const opts = projectMcpRenderOptions(args)
  // The hosted boundary owns this policy. An advanced options object cannot
  // weaken it even though the same canonical request fields are accepted.
  return { ...opts, ...HOSTED_RENDER_OPTIONS }
}

