// The caller sets or clears AGENTIC_MERMAID_SCENE_ASSERTIONS; modules load in
// this order after it does.
import type { SceneDoc, SceneNode } from '../../../scene/ir.ts'

const { getFamily, replaceFamilyForTest } = await import('../../../agent/families.ts')
const { renderMermaidSVG, renderMermaidASCIIWithReceipt } = await import('../../../index.ts')
const { verifyMermaid } = await import('../../../agent/verify.ts')
const { resolveRenderRequest } = await import('../../../render-contract.ts')
const { positionResolvedFamily } = await import('../../../positioning.ts')
const { renderPositionedMermaidSVG } = await import('../../../graphical-render.ts')
const { assertScenesOf } = await import('../../../scene/assertions.ts')
type Connector = Extract<SceneNode, { kind: 'connector' }>
const descriptor = getFamily('flowchart')!
const lowerScene = descriptor.lowerScene!
const connectors = (node: SceneNode): Connector[] => node.kind === 'connector' ? [node] : node.kind === 'group' ? node.children.flatMap(child => connectors(child.node)) : []
replaceFamilyForTest('flowchart', { ...descriptor, lowerScene(context) {
  const scene: SceneDoc = lowerScene(context)
  const connector = scene.parts.flatMap(connectors)[0]!
  // Store a projection that disagrees with the one the connector derives.
  ;(connector as { terminalProjection: unknown }).terminalProjection = { ...connector.terminalProjection, relationship: 'not-derived' }
  return scene
} })
const source = 'flowchart LR\n  A --> B'
const attempt = (run: () => unknown) => { try { run(); return 'rendered' } catch (error) { return (error as Error).message } }
const render = attempt(() => renderMermaidSVG(source))
const strict = attempt(() => renderMermaidSVG(source, { layoutSafety: 'strict' }))
const verify = verifyMermaid(source).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR')
const ascii = renderMermaidASCIIWithReceipt(source).terminalStyle.diagnostics.map(diagnostic => diagnostic.code)
const request = resolveRenderRequest(source)
const positioned = positionResolvedFamily('flowchart', request)
const retainedBefore = attempt(() => renderPositionedMermaidSVG(request, positioned, []))
assertScenesOf(request)
const retainedAfter = attempt(() => renderPositionedMermaidSVG(request, positioned, []))
console.log(JSON.stringify({ render, strict, verify, ascii, retainedBefore, retainedAfter }))
