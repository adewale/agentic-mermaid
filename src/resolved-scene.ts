import { ResolvedSceneError } from './scene/resolved-error.ts'
import type { ParsedDiagram } from './agent/types.ts'
import type { RenderOptions } from './types.ts'
import { prepareRenderInput } from './agent/render-input.ts'
import { resolveRenderRequestForExecution, resolvedRenderExecutionPlanOf, type RenderExecutionResolutionOptions, type RenderRequestReceipt } from './render-contract.ts'
import { positionFamilyForDirectRender } from './positioning.ts'
import { graphicalSvgArtifact, renderPositionedMermaidSVG, type GraphicalSvgArtifact } from './graphical-render.ts'
import { emitResolvedConfigDiagnostics } from './render-config-diagnostics.ts'
import { observeGraphicalExecution, observeWork } from './performance-observations.ts'
import { withRequestLocalCaches } from './shared/request-local.ts'
import { createScenePartCapture } from './scene/part-capture.ts'
import { resolveSvgScene } from './scene/resolve-svg.ts'
import type { ResolvedScene } from './scene/resolved-types.ts'
import { scanSvgStartTags } from './svg-structure.ts'
import type { OutputSecurityDiagnostic } from './output-security.ts'
import { withCertificationAsked } from './shared/certification-ask.ts'
import { captureStagingScope } from './render-options-snapshot.ts'
import { captureStagedGraphLayoutScope } from './basalt/scene/selection.ts'

export interface RenderedResolvedScene {
  scene: ResolvedScene
  receipt: RenderRequestReceipt
}

/**
 * Render a diagram as final backend-painted paths and text, in root user
 * space, with no DOM, network, asynchronous work or remaining CSS dependency.
 * Unsupported artwork fails with its owning part id instead of being omitted.
 */
export function renderResolvedScene(text: ParsedDiagram | string, options: RenderOptions = {}): ResolvedScene {
  return executeResolvedScene(text, options).scene
}

/** Render the same detached artwork with its graphical request and paint proof. */
export function renderResolvedSceneWithReceipt(text: ParsedDiagram | string, options: RenderOptions = {}): RenderedResolvedScene {
  return executeResolvedScene(text, options)
}

/** Private host seam; executable policy never enters serializable options. */
export function executeResolvedScene(
  text: ParsedDiagram | string,
  options: RenderOptions,
  host: RenderExecutionResolutionOptions = {},
): RenderedResolvedScene {
  return withRequestLocalCaches(() => {
    observeGraphicalExecution()
    const input = prepareRenderInput(text)
    const request = resolveRenderRequestForExecution(input.source, options, 'svg', undefined, { ...host, ...input.resolutionOptions })
    const plan = resolvedRenderExecutionPlanOf(request)
    if (plan.mode !== 'scene') throw new ResolvedSceneError('RESOLVED_SCENE_UNAVAILABLE', 'frame', 'scene-lowering', 'Resolved Scene requires a family with Scene lowering')
    emitResolvedConfigDiagnostics(request)
    const draw = () => {
      const layout = positionFamilyForDirectRender(request)
      const capture = createScenePartCapture()
      const securityDiagnostics: OutputSecurityDiagnostic[] = []
      return { capture, securityDiagnostics, rendered: renderPositionedMermaidSVG(request, layout, securityDiagnostics, capture) }
    }
    const { capture, securityDiagnostics, rendered } = draw()
    const { svg } = rendered
    if (!capture.scene || !capture.owners) throw new ResolvedSceneError('RESOLVED_SCENE_UNAVAILABLE', 'frame', 'ownership', 'Backend did not provide resolved Scene ownership')
    if (scanSvgStartTags(svg).length !== capture.owners.length) throw new ResolvedSceneError('RESOLVED_SCENE_UNAVAILABLE', 'frame', 'ownership', 'Resolved Scene ownership changed during SVG postprocessing')
    // The drawing may widen the final SVG viewport around painted strokes.
    // Keep the reported canvas tied to that projection, not its pre-repair Scene.
    const viewport = rendered.repairedViewport
    const scene = {
      ...capture.scene,
      family: plan.family.id,
      ...(viewport ? { width: viewport.width, height: viewport.height } : {}),
    }
    // A receipt read that asks for the certificate draws the request again,
    // asking, on this same path (plan decision 45).
    const scope = captureStagingScope(), layoutScope = captureStagedGraphLayoutScope()
    const certificate = () => scope(() => layoutScope(() => withCertificationAsked('report', () => withRequestLocalCaches(() => {
      observeWork('certificate-rerender', 1)
      const again = draw().rendered
      if (again.svg !== svg) throw new Error('A render asked for its certificate drew different output; rendering is not deterministic')
      return again.layoutCertification
    }))))
    return resolvedSceneArtifact(resolveSvgScene(svg, scene, capture.owners), graphicalSvgArtifact(request, rendered, securityDiagnostics, { certificate }))
  })
}

// Preserve the SVG adapter's lazy receipt without retaining this render's
// request/capture scope after the receipt has been materialized.
function resolvedSceneArtifact(scene: ResolvedScene, artifact: GraphicalSvgArtifact): RenderedResolvedScene {
  return Object.freeze({ scene, get receipt() { return artifact.receipt } })
}
