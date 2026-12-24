import type { RenderOptions } from '../types.ts'
import { applyGanttFrontmatterConfig, parseGanttModel } from '../gantt/parser.ts'
import { GANTT_TODAY_MARKER_STYLE_PROPS, parseTodayMarkerStyle } from '../gantt/today-marker.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { explicitFamilyConfigDiagnostics, familyConfigDiagnostics } from '../shared/family-config-diagnostics.ts'
import { familyRoutingRevision } from '../shared/family-router.ts'
import { WeightedLru } from '../experimental/weighted-lru.ts'
// The registry itself, not families.ts: a caller that installed one family
// must not load the others to report its config.
import { getFamily } from './family-registry.ts'
import { parseRegisteredMermaid } from './parse.ts'
import { canonicalWrapperConfig } from './wrapper-portability.ts'
import type { LayoutWarning, ParsedDiagram, ValidDiagram } from './types.ts'

function familyConfigShapeWarnings(d: ValidDiagram): LayoutWarning[] {
  const roots: unknown[] = [d.meta.frontmatter, ...d.meta.initDirectives.map(directive => directive.parsed)]
  const family = getFamily(d.kind)
  const warnings: LayoutWarning[] = familyConfigDiagnostics(d.kind, roots, family?.config, family?.configDiagnostics)
  try { canonicalWrapperConfig(d.meta, d.kind) }
  catch (error) { warnings.push({ code: 'UNSUPPORTED_SYNTAX', syntax: 'mermaid_wrapper_config', message: error instanceof Error ? error.message : String(error) }) }
  return warnings
}

// Gantt's todayMarker directive style payload: the wired line-paint
// properties apply to the today line (src/gantt/today-marker.ts, the single
// sanitize/wire table); every other property present in the payload — or a
// wired one whose value failed sanitation — is named here per P4 instead of
// being silently swallowed.
function ganttTodayMarkerWarnings(d: ValidDiagram): LayoutWarning[] {
  try {
    const normalized = normalizeMermaidSource(d.canonicalSource)
    const model = applyGanttFrontmatterConfig(parseGanttModel(normalized.lines), normalized.frontmatter)
    const payload = model.todayMarker?.style
    if (payload === undefined) return []
    return [...parseTodayMarkerStyle(payload).ignored].sort().map(prop => ({
      code: 'INEFFECTIVE_CONFIG',
      field: `todayMarker.${prop}`,
      message: `Gantt todayMarker style property "${prop}" is accepted for Mermaid compatibility but is not applied to the today line (wired, sanitized properties: ${GANTT_TODAY_MARKER_STYLE_PROPS.join(', ')}).`,
    }))
  } catch {
    return [] // unparseable gantt bodies surface via UNRESOLVABLE_SCHEDULE instead
  }
}

export function configWarningsForDiagram(d: ParsedDiagram): LayoutWarning[] {
  if (d.body.kind === 'preserved') return []
  if (d.body.kind === 'extension') {
    const family = getFamily(d.kind)
    return family?.configDiagnostics ? familyConfigDiagnostics(d.kind, [d.meta.frontmatter, ...d.meta.initDirectives.map(directive => directive.parsed)], family.config, family.configDiagnostics) : []
  }
  const builtin = d as ValidDiagram
  const familySpecific = builtin.kind === 'gantt' ? ganttTodayMarkerWarnings(builtin) : []
  return dedupedConcat(familySpecific, familyConfigShapeWarnings(builtin))
}

/**
 * The config warnings a render reports in its `warnings`: the source's own
 * config (frontmatter, init directives) and the explicit
 * `RenderOptions.mermaidConfig` the caller passed, read by the same family
 * diagnostics the render pipeline gives `onConfigDiagnostic`. Every render
 * surface (MCP render tools, CLI render) reports both, so an option the caller
 * passed is never named only on a console. Never lays out or renders.
 */
export function renderConfigWarningsForMermaid(source: string, options: Pick<RenderOptions, 'mermaidConfig'> = {}): LayoutWarning[] {
  // A pure function of the text, the explicit config and the family registry:
  // repeated renders of one source reuse it instead of parsing the diagram again.
  const config = options.mermaidConfig === undefined ? '' : JSON.stringify(options.mermaidConfig)
  const key = `${familyRoutingRevision()}\u0000${config}\u0000${source}`
  const remembered = RENDER_CONFIG_WARNINGS.get(key)
  if (remembered) return structuredClone(remembered)
  const warnings = computeRenderConfigWarnings(source, options)
  RENDER_CONFIG_WARNINGS.set(key, structuredClone(warnings), key.length * 2 + JSON.stringify(warnings).length * 2 + 256)
  return warnings
}
const RENDER_CONFIG_WARNINGS = new WeightedLru<string, LayoutWarning[]>(64, 4 * 1024 * 1024)

function computeRenderConfigWarnings(source: string, options: Pick<RenderOptions, 'mermaidConfig'>): LayoutWarning[] {
  const parsed = parseRegisteredMermaid(source)
  if (!parsed.ok) return []
  const fromSource = configWarningsForDiagram(parsed.value)
  if (options.mermaidConfig === undefined || parsed.value.body.kind === 'preserved') return fromSource
  return dedupedConcat(fromSource, explicitFamilyConfigDiagnostics(parsed.value.kind, options.mermaidConfig) as LayoutWarning[])
}

export function dedupedConcat(a: LayoutWarning[], b: LayoutWarning[]): LayoutWarning[] {
  if (b.length === 0) return a
  const seen = new Set(a.map(warningKey))
  const novel = b.filter(w => !seen.has(warningKey(w)))
  return novel.length === 0 ? a : [...a, ...novel]
}

function warningKey(w: LayoutWarning): string {
  // node disambiguates per-node lints that share a syntax and carry no line
  // (flowchart_shape_substitution) so two substituted nodes both surface.
  if (w.code === 'UNSUPPORTED_SYNTAX') return `${w.code}:${w.syntax}:${w.line ?? ''}:${w.node ?? ''}`
  if (w.code === 'RENDER_FAILED' || w.code === 'INTERNAL_ERROR') return `${w.code}:${w.reason}`
  if (w.code === 'EDGE_UNDER_GROUP_TITLE') return `${w.code}:${w.edge}:${w.group}`
  if (w.code === 'NOTE_NEAR_OTHER_STATE') return `${w.code}:${w.note}`
  if ('target' in w) return `${w.code}:${w.target}`
  if ('edge' in w) return `${w.code}:${w.edge}`
  if ('node' in w) return `${w.code}:${w.node}`
  if ('group' in w) return `${w.code}:${w.group}`
  if ('a' in w && 'b' in w) return `${w.code}:${w.a}|${w.b}`
  return w.code
}
