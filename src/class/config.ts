import type { MermaidFrontmatterMap } from '../mermaid-source.ts'
import { getFrontmatterScalar } from '../mermaid-source.ts'
import { configSpacing } from '../shared/config-spacing.ts'
import type { RenderOptions } from '../types.ts'

/**
 * Fold the typed `class` frontmatter config section into RenderOptions
 * (wire-or-warn, P4): nodeSpacing/rankSpacing are the wired keys — explicit
 * RenderOptions always win over frontmatter. The documented-but-unwired keys
 * are named by verify's INEFFECTIVE_CONFIG lint (the family's config.noopKeys in
 * src/agent/families.ts), never silently accepted.
 */
export function resolveClassRenderOptions(frontmatter: MermaidFrontmatterMap | undefined, options: RenderOptions): RenderOptions {
  if (!frontmatter) return options
  const nodeSpacing = configSpacing(frontmatter, 'class', 'nodeSpacing')
  const rankSpacing = configSpacing(frontmatter, 'class', 'rankSpacing')
  const configuredHierarchy = getFrontmatterScalar<boolean>(frontmatter, ['class', 'hierarchicalNamespaces'])
  const hierarchicalNamespaces = options.class?.hierarchicalNamespaces ?? (typeof configuredHierarchy === 'boolean' ? configuredHierarchy : undefined)
  if (nodeSpacing === undefined && rankSpacing === undefined && hierarchicalNamespaces === undefined) return options
  return {
    ...options,
    nodeSpacing: options.nodeSpacing ?? nodeSpacing,
    layerSpacing: options.layerSpacing ?? rankSpacing,
    ...(hierarchicalNamespaces !== undefined ? { class: { ...options.class, hierarchicalNamespaces } } : {}),
  }
}
