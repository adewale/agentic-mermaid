import type { RenderOptions } from './types.ts'
import { decodeXML } from 'entities'
import { mermaidFirstLine } from './mermaid-source-wrapper.ts'
import { detectsFlowchartFamily, detectsPieFamily, detectsRadarFamily } from './shared/builtin-family-detection.ts'
import { resolveAuthoredEditorOptions, type EditorRenderStateInput, type EditorRenderOptionDependencies } from './editor-option-policy.ts'

export type { EditorRenderStateInput, EditorRenderOptionDependencies } from './editor-option-policy.ts'

function dimension(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.floor(value) : undefined
}

/** Add host-only fitting after the shared authored-option and sink policy. */
export function resolveEditorRenderOptions(state: EditorRenderStateInput | null | undefined, dependencies: EditorRenderOptionDependencies): RenderOptions {
  const options = resolveAuthoredEditorOptions(state, dependencies)
  if (state?.fitLabelsToPane !== true || typeof state.source !== 'string') return options
  const width = dimension(state.paneWidth)
  if (width === undefined) return options
  const line = mermaidFirstLine(decodeXML(state.source))
  if (detectsFlowchartFamily(line)) {
    const height = dimension(state.paneHeight)
    // Only Flowchart offers viewport-guided wrapping. Source directives
    // (including wrappingWidth) are resolved in the worker before search.
    if (height !== undefined && options.graphLayout?.viewport === undefined && options.wrappingWidth === undefined) {
      options.graphLayout = { ...options.graphLayout, viewport: { width, height } }
    }
  } else {
    const family = detectsPieFamily(line) ? 'pie' : detectsRadarFamily(line) ? 'radar' : undefined
    if (family) {
      const authored = options[family] as { maxWidth?: number } | undefined
      if (authored?.maxWidth === undefined) options[family] = { ...authored, maxWidth: width }
    }
  }
  return options
}
