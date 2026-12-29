import { renderStagedAgentflow } from '../basalt/families/agentflow/svg.ts'
import { renderStagedSwimlane } from '../basalt/families/swimlane/svg.ts'
import { pairedStagedRender } from '../basalt/graph/paired-render.ts'
import { renderStagedGraph } from '../basalt/graph/public-staging.ts'
import { basaltGraphLayout } from '../basalt/scene/layout.ts'
import { stagedGraphLayout } from '../basalt/scene/selection.ts'
import { drawingLayoutOf, isOwnedFamily } from '../experimental/owned-family.ts'
import { graphicalSvgArtifact, renderPositionedMermaidSVG, type GraphicalSvgArtifact } from '../graphical-render.ts'
import { frozenUncertifiedLayout } from '../layout/uncertified-layout.ts'
import { copyOutputEvidence, outputEvidence } from '../output-cache.ts'
import type { OutputSecurityDiagnostic } from '../output-security.ts'
import { positionFamilyForDirectRender, resolvedRequestKey } from '../positioning.ts'
import { emitResolvedConfigDiagnostics } from '../render-config-diagnostics.ts'
import { resolveRenderRequestForExecution, resolvedRenderExecutionPlanOf } from '../render-contract.ts'
import { usesOnlyStagedWriters } from '../render-options-snapshot.ts'
import { sceneAssertionsEnabled } from '../scene/assertions.ts'
import { isOriginalEnrolledDefaultBackend } from '../scene/backend.ts'
import { retainRenderedPaintCertification } from '../scene/paint-certification.ts'
import { positionedPaintCertification } from '../scene/positioned.ts'
import { withCertificationAsked } from '../shared/certification-ask.ts'
import { withRequestLocalCaches } from '../shared/request-local.ts'
import { layoutMermaidWithReceipt, renderMermaidSVGWithReceipt, type RenderedLayoutArtifact } from './core.ts'
import { projectResolvedFamilyLayout } from './family-layouts.ts'
import { layoutReceipt } from './layout-receipt.ts'
import { parseRegisteredMermaid } from './parse.ts'
import type { VerifyResult } from './types.ts'
import { verifyForPairedRender } from './verify.ts'

interface RenderedPair {
  drawing: GraphicalSvgArtifact
  positioned: RenderedLayoutArtifact
}

const writers = [renderStagedGraph, renderStagedAgentflow, renderStagedSwimlane]

/** Experimental Node operation for a caller explicitly requesting both
 * complete receipts. Only source strings with default options are supported.
 * No geometry or proof crosses an operation boundary. */
export function renderMermaidSVGAndLayoutWithReceipts(source: string): RenderedPair {
  if (arguments.length !== 1) throw new TypeError('The paired entry accepts only the source, without options')
  if (typeof source !== 'string') throw new TypeError('The paired entry requires Mermaid source text')
  return renderPair(source)
}

/** Explicit verify-first operation. As with three ordinary library calls,
 * a nonpassing verdict can still have renderable SVG and layout answers.
 * If an output cannot be produced its normal refusal propagates. */
export function verifyMermaidWithReceipts(source: string): RenderedPair & { verification: VerifyResult } {
  if (arguments.length !== 1 || typeof source !== 'string') throw new TypeError('The verify-first entry accepts only Mermaid source text')
  const { verification, shared } = verifyForPairedRender(source)
  return { verification, ...renderPair(source, shared) }
}

function renderPair(source: string, shared?: ReturnType<typeof verifyForPairedRender>['shared']): RenderedPair {
  return withCertificationAsked('report', () => withRequestLocalCaches(() => {
    const fallback = () => ({ drawing: renderMermaidSVGWithReceipt(source), positioned: layoutMermaidWithReceipt(source) })
    const svg = resolveRenderRequestForExecution(source, {}, 'svg')
    const plan = resolvedRenderExecutionPlanOf(svg)
    if (plan.mode !== 'scene' || plan.backend?.inputName !== 'default' || !isOriginalEnrolledDefaultBackend(plan.backend.backend)
      || !isOwnedFamily(plan.family) || drawingLayoutOf(plan.family) || !plan.family.projectPositioned || sceneAssertionsEnabled(svg)
      || svg.renderOptions.layoutSafety === 'strict' || svg.appearance.inferredBackend !== 'default'
      || stagedGraphLayout() !== basaltGraphLayout || !usesOnlyStagedWriters(plan.stagedGraphicalRenderer, writers)) return fallback()

    const layout = resolveRenderRequestForExecution(source, {}, 'layout', { debug: undefined, regions: undefined, actions: undefined })
    const other = resolvedRenderExecutionPlanOf(layout)
    const a = resolvedRequestKey(svg), b = resolvedRequestKey(layout)
    if (other.family !== plan.family || !('key' in a) || !('key' in b) || a.key !== b.key) return fallback()
    const checked = shared?.artifact
    const verified = shared?.rendered
    if (shared) {
      if (!checked || !verified?.layoutCertification) return fallback()
      const from = resolvedRenderExecutionPlanOf(checked.request)
      const key = resolvedRequestKey(checked.request)
      if (from.family !== plan.family || from.backend?.backend !== plan.backend.backend || !('key' in key) || key.key !== a.key) return fallback()
    } else {
      const parsed = parseRegisteredMermaid(source)
      if (!parsed.ok || parsed.value.kind !== plan.family.id) return fallback()
    }

    const result = checked?.layoutResult ?? positionFamilyForDirectRender(svg)
    const diagnostics: OutputSecurityDiagnostic[] = []
    const staged = pairedStagedRender(svg, result, diagnostics)
    // A declined or unavailable graph writer may have different checks.
    // Let the normal pipeline select it, without borrowing a Scene proof.
    if (staged === null || (staged && verified && staged.svg !== verified.svg)) return fallback()
    // Verify's request owns the recorded positioning decisions. The ordinary
    // request selects its own staged writer, whose proof counts different work.
    const producer = checked?.request ?? svg
    const drawn = staged ?? verified ?? renderPositionedMermaidSVG(svg, result, diagnostics)
    // Even a separate staged proof can borrow geometry and cost records
    // from verify. Snapshot these before returning the lazy SVG receipt.
    const paint = drawn.layoutCertification
    const rendered = checked && paint && (!staged || paint.geometry || paint.layoutCost || drawn.uncertifiedLayout)
      ? {
          ...drawn, layoutCertification: copyOutputEvidence(paint),
          ...(drawn.uncertifiedLayout ? { uncertifiedLayout: frozenUncertifiedLayout(drawn.uncertifiedLayout) } : {}),
        }
      : drawn
    const view = checked?.rendered ?? projectResolvedFamilyLayout(svg, result)
    if (!view) return fallback()
    // The verifier can expose its layout and nested issues to a caller.
    // Preserve the exact mutability of each answer without aliasing either.
    const evidence = outputEvidence(producer, result.uncertifiedLayout)
    const output = checked ? copyOutputEvidence({ layout: view, ...evidence }) : { layout: view, ...copyOutputEvidence(evidence) }
    const proof = verified?.layoutCertification ?? positionedPaintCertification(svg, result)
    retainRenderedPaintCertification(output.layout, copyOutputEvidence(proof))
    emitResolvedConfigDiagnostics(svg)
    emitResolvedConfigDiagnostics(layout)
    const receipt = layoutReceipt(layout, output)
    const drawing = graphicalSvgArtifact(producer, rendered, !staged && shared ? shared.diagnostics : diagnostics)
    return { drawing, positioned: { layout: output.layout, receipt } }
  }))
}
