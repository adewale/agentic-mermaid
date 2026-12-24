// Compact projection of a render receipt for MCP tool results, the default
// receipt view (`receipt: "full"` returns the whole receipt). It keeps what an
// agent branches on (the request identity, acceptance, any capability that was
// not selected, the layout certification verdict) and collapses diagnostics
// that differ only in the element they name into one entry with a count.
import type { RenderArtifactDiagnostic, RenderRequestReceipt } from '../render-contract.ts'
import type { CapabilityResolution } from '../capability-negotiation.ts'
import type { GraphLayoutDecision } from '../layout/backend.ts'
import type { UncertifiedLayoutReceipt } from '../layout/uncertified-layout.ts'
import { uncertifiedLayoutWarnings } from '../agent/uncertified-layout.ts'
import type { LayoutWarning } from '../agent/types.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { drawnUncertifiedLayout, receiptWithoutCertification } from '../shared/receipt-certification.ts'

export const MCP_RENDER_RECEIPT_MODES = Object.freeze(['full', 'summary'] as const)
export type McpRenderReceiptMode = typeof MCP_RENDER_RECEIPT_MODES[number]

/** The advertised `receipt` argument shared by every MCP render tool. */
export function mcpRenderReceiptProperty(): Record<string, unknown> {
  return {
    type: 'string',
    enum: [...MCP_RENDER_RECEIPT_MODES],
    description: 'summary (default): digest, acceptance, unselected capabilities, certification verdict (with certify: true), diagnostics grouped by code; or full: the complete render receipt.',
  }
}

/** The advertised `certify` argument shared by every MCP render tool (plan
 * decision 45): certification is computed only when a caller asks. */
export function mcpCertifyProperty(): Record<string, unknown> {
  return {
    type: 'boolean',
    description: 'true: compute the paint certificate into receipt.layoutCertification, refusing as verify does. Default: none computed.',
  }
}

/** Run a render tool's render, asking for certification when `certify` is true. */
export function withMcpCertification<T>(args: Readonly<Record<string, unknown>>, run: () => T): T {
  return args.certify === true ? withCertificationAsked('refuse', run) : run()
}

/** LAYOUT_UNCERTIFIED (and GROUP_BREACH) warnings for a drawing whose layout
 * candidate selection or final family check left uncertified. Every render
 * computes that evidence, so the warning needs no certificate. */
export function mcpDrawnLayoutWarnings(receipt: object): LayoutWarning[] {
  return uncertifiedLayoutWarnings(drawnUncertifiedLayout(receipt) as UncertifiedLayoutReceipt | undefined, undefined)
}

export interface RenderReceiptSummary {
  readonly view: 'summary'
  readonly version: RenderRequestReceipt['version']
  readonly output: RenderRequestReceipt['output']
  readonly requestDigest: string
  readonly accepted: boolean
  /** Only resolutions whose status is not `selected`; absent when all were. */
  readonly capabilityResolutions?: readonly CapabilityResolution[]
  /** Only graph layout decisions that did not select the requested backend. */
  readonly layoutDecisions?: readonly GraphLayoutDecision[]
  readonly layoutCertification?: { readonly status: string; readonly issues: readonly unknown[]; readonly geometry?: unknown }
  /** Diagnostics that are identical apart from `feature`/`cell`, once each, with how many there were. */
  readonly diagnostics?: readonly (Omit<RenderArtifactDiagnostic, 'feature'> & { readonly count: number })[]
}

/** Diagnostics identical except for the element they locate become one entry. */
function groupedDiagnostics(diagnostics: readonly RenderArtifactDiagnostic[]): (Omit<RenderArtifactDiagnostic, 'feature'> & { count: number })[] {
  const groups = new Map<string, Omit<RenderArtifactDiagnostic, 'feature'> & { count: number }>()
  for (const diagnostic of diagnostics) {
    const { feature: _feature, cell: _cell, ...shared } = diagnostic as RenderArtifactDiagnostic & { cell?: unknown }
    const key = JSON.stringify(shared)
    const group = groups.get(key)
    if (group) group.count++
    else groups.set(key, { ...shared, count: 1 })
  }
  return [...groups.values()]
}

export function summarizeRenderReceipt(receipt: RenderRequestReceipt): RenderReceiptSummary {
  const unselected = receipt.capabilityDecision.resolutions.filter(resolution => resolution.status !== 'selected')
  const fallbacks = (receipt.layoutDecisions ?? []).filter(decision => decision.selected !== decision.requested)
  const certification = receipt.layoutCertification as { status: string; issues: readonly unknown[]; geometry?: unknown } | undefined
  const diagnostics = receipt.diagnostics ?? []
  return {
    view: 'summary',
    version: receipt.version,
    output: receipt.output,
    requestDigest: receipt.requestDigest,
    accepted: receipt.capabilityDecision.accepted,
    ...(unselected.length > 0 ? { capabilityResolutions: unselected } : {}),
    ...(fallbacks.length > 0 ? { layoutDecisions: fallbacks } : {}),
    ...(certification ? {
      layoutCertification: {
        status: certification.status,
        issues: certification.issues,
        ...(certification.geometry === undefined ? {} : { geometry: certification.geometry }),
      },
    } : {}),
    ...(diagnostics.length > 0 ? { diagnostics: groupedDiagnostics(diagnostics) } : {}),
  }
}

/** The receipt a render tool returns for its validated `receipt` argument:
 * the summary unless the caller asks for `full`. It carries the certificate
 * only when the caller passed `certify: true`; otherwise it is copied without
 * reading the lazy field, so serializing it computes nothing. */
export function mcpRenderReceipt(receipt: RenderRequestReceipt, args: Readonly<Record<string, unknown>>): RenderRequestReceipt | RenderReceiptSummary {
  const returned = args.certify === true ? receipt : receiptWithoutCertification(receipt) as RenderRequestReceipt
  return args.receipt === 'full' ? returned : summarizeRenderReceipt(returned)
}
