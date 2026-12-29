import { renderStagedAgentflow } from '../basalt/families/agentflow/svg.ts'
import { renderStagedSwimlane } from '../basalt/families/swimlane/svg.ts'
import { pairedStagedRender } from '../basalt/graph/paired-render.ts'
import { renderStagedGraph } from '../basalt/graph/public-staging.ts'
import { basaltGraphLayout } from '../basalt/scene/layout.ts'
import { stagedGraphLayout } from '../basalt/scene/selection.ts'
import { drawingLayoutOf, isOwnedFamily } from '../experimental/owned-family.ts'
import { graphicalSvgArtifact, renderPositionedMermaidSVG, type GraphicalSvgArtifact } from '../graphical-render.ts'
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

const writers = [renderStagedGraph, renderStagedAgentflow, renderStagedSwimlane]

/** Experimental Node operation for a caller explicitly requesting both
 * complete receipts. Only source strings with default options are supported.
 * No geometry or proof crosses an operation boundary. */
export function renderMermaidSVGAndLayoutWithReceipts(source: string): { drawing: GraphicalSvgArtifact; positioned: RenderedLayoutArtifact } {
  if (arguments.length !== 1) throw new TypeError('The paired entry accepts only the source, without options')
  if (typeof source !== 'string') throw new TypeError('The paired entry requires Mermaid source text')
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
    const parsed = parseRegisteredMermaid(source)
    if (!parsed.ok || parsed.value.kind !== plan.family.id) return fallback()

    const result = positionFamilyForDirectRender(svg)
    const diagnostics: OutputSecurityDiagnostic[] = []
    const staged = pairedStagedRender(svg, result, diagnostics)
    // A declined or unavailable graph writer may have different checks.
    // Let the normal pipeline select it, without borrowing a Scene proof.
    if (staged === null) return fallback()
    const rendered = staged ?? renderPositionedMermaidSVG(svg, result, diagnostics)
    const view = projectResolvedFamilyLayout(svg, result)
    if (!view) return fallback()
    // The positioned producer always certifies the layout. When it also
    // drew the SVG its private request-local proof is already complete.
    const proof = positionedPaintCertification(svg, result)
    retainRenderedPaintCertification(view, copyOutputEvidence(proof))
    emitResolvedConfigDiagnostics(svg)
    emitResolvedConfigDiagnostics(layout)
    const receipt = layoutReceipt(layout, { layout: view, ...copyOutputEvidence(outputEvidence(svg, result.uncertifiedLayout)) })
    return { drawing: graphicalSvgArtifact(svg, rendered, diagnostics), positioned: { layout: view, receipt } }
  }))
}
