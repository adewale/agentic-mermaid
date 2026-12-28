import { resolveNodeInlineStyle } from './color-resolver.ts'
import { authoredNodeFontFamily } from './shared/authored-font.ts'
// ============================================================================
// Flowchart typed runtime config: wire-or-warn (plan §Flowchart 6, P4).
//
// Upstream's documented FlowchartDiagramConfig keys (schema verified
// 2026-07-10) split into:
//   WIRED — nodeSpacing → RenderOptions.nodeSpacing, rankSpacing →
//           RenderOptions.layerSpacing (both feed the ELK layered options the
//           flowchart engine already reads — the class/er
//           resolve*RenderOptions pattern), and wrappingWidth →
//           measured-pixel auto-wrap of node labels at layout sizing.
//   LINT  — every other documented key is accepted for Mermaid config-shape
//           compatibility and named by verify's INEFFECTIVE_CONFIG Tier-3
//           lint (the registry's flowchart config.noopKeys in
//           src/agent/families.ts), never silently swallowed.
//
// wrappingWidth semantics: upstream defaults it to 200 but applies the wrap
// ONLY to markdown-string labels; regular labels never auto-wrap upstream.
// Mirrored here: markdown-string labels (MermaidNode.markdownLabel) wrap at
// FLOWCHART_DEFAULT_WRAPPING_WIDTH even with no config, while regular labels
// wrap only when flowchart.wrappingWidth is explicitly present — so existing
// corpus geometry cannot drift unless the config asks for it.
// ============================================================================

import type { MermaidFrontmatterMap } from './mermaid-source.ts'
import { getFrontmatterScalar } from './mermaid-source.ts'
import type { MermaidGraph, RenderOptions } from './types.ts'
import type { InternalStyleFace } from './scene/style-registry.ts'
import { resolveRenderStyle } from './styles.ts'
import { preparePixelText } from './shared/prepared-text.ts'
import { resolveLabelContent } from './shared/display-text.ts'
import { positive, positiveSpacing, type ConfigValueRule } from './shared/config-value-rules.ts'

/** Upstream's default `flowchart.wrappingWidth` (applies to markdown-string
 *  labels even when the key is absent — upstream parity). */
export const FLOWCHART_DEFAULT_WRAPPING_WIDTH = 200

/**
 * Fold the typed `flowchart` frontmatter config section into RenderOptions:
 * nodeSpacing/rankSpacing/wrappingWidth are the wired keys — explicit
 * RenderOptions always win over frontmatter.
 */
export function resolveFlowchartRenderOptions(
  frontmatter: MermaidFrontmatterMap | undefined,
  options: RenderOptions,
): RenderOptions {
  if (!frontmatter) return options
  const nodeSpacing = configNumber(frontmatter, 'nodeSpacing', positiveSpacing)
  const rankSpacing = configNumber(frontmatter, 'rankSpacing', positiveSpacing)
  const wrappingWidth = configNumber(frontmatter, 'wrappingWidth', positive)
  if (nodeSpacing === undefined && rankSpacing === undefined && wrappingWidth === undefined) return options
  return {
    ...options,
    nodeSpacing: options.nodeSpacing ?? nodeSpacing,
    layerSpacing: options.layerSpacing ?? rankSpacing,
    wrappingWidth: options.wrappingWidth ?? wrappingWidth,
  }
}

/** Read a number from the `flowchart` config section that its rule admits. */
function configNumber(frontmatter: MermaidFrontmatterMap, key: string, rule: ConfigValueRule): number | undefined {
  const value = getFrontmatterScalar<number>(frontmatter, ['flowchart', key])
  return rule.valid(value) ? value as number : undefined
}

/**
 * Prepare measured-width node labels before layout sizing, so ELK and the
 * renderer consume the same fitted runs without rewriting authored labels:
 *   - every node label wraps at options.wrappingWidth when it is set;
 *   - markdown-string labels additionally wrap at the upstream default of
 *     200 even when the option is absent (upstream wraps ONLY those).
 * Uses the shared pixel fitter with the resolved node typography.
 */
export function applyFlowchartLabelWrapping(
  graph: MermaidGraph,
  options: RenderOptions,
  styleFace?: Readonly<InternalStyleFace>,
): void {
  const explicit = options.wrappingWidth
  const style = resolveRenderStyle(options, undefined, styleFace)
  for (const node of graph.nodes.values()) {
    const budget = explicit ?? (node.markdownLabel ? FLOWCHART_DEFAULT_WRAPPING_WIDTH : undefined)
    const fontFamily = authoredNodeFontFamily(resolveNodeInlineStyle(node.id, graph)?.['font-family'])
    if ((budget === undefined && fontFamily === undefined) || !node.label) { delete node.labelBlock; continue }
    node.labelBlock = preparePixelText(resolveLabelContent(node.label, node.labelContent), {
      maxWidth: budget,
      fontFamily,
      transform: style.nodeTextTransform,
      fontSize: style.nodeLabelFontSize,
      fontWeight: style.nodeLabelFontWeight,
      letterSpacing: style.nodeLetterSpacing,
    })
  }
}
