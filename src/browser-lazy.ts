import { releaseAsyncRenderOptions, snapshotAsyncRenderOptions } from './render-options-snapshot.ts'
import type { FamilyDescriptor } from './agent/families.ts'
import type { RenderOptions } from './types.ts'
import { detectBrowserBuiltinFamilyFromFirstLine, type BrowserBuiltinFamilyId } from './browser-lazy/generated/catalog.ts'
import { mermaidFirstLine } from './mermaid-source-wrapper.ts'
import type { HtmlEntityTableNotLoadedError } from './shared/html-entity-table.ts'
import { captureGraphicalSelection, type FamilyStagedGraphicalResolver } from './render-options-snapshot.ts'
import { ELK_WITH_FAMILY } from './browser-lazy/elk-with-family.ts'

type FamilyModule = { default: FamilyDescriptor; resolveNativeGraphicalRenderer?: FamilyStagedGraphicalResolver }
type FamilyLoader = () => Promise<FamilyModule>

const FAMILY_LOADERS: Readonly<Record<BrowserBuiltinFamilyId, FamilyLoader>> = Object.freeze({
  agentflow: () => import('./browser-lazy/families/agentflow.ts'),
  cynefin: () => import('./browser-lazy/families/cynefin.ts'),
  railroad: () => import('./browser-lazy/families/railroad.ts'),
  swimlane: () => import('./browser-lazy/families/swimlane.ts'),
  treeview: () => import('./browser-lazy/families/treeview.ts'),
  usecase: () => import('./browser-lazy/families/usecase.ts'),
  venn: () => import('./browser-lazy/families/venn.ts'),
  wardley: () => import('./browser-lazy/families/wardley.ts'),
  zenuml: () => import('./browser-lazy/families/zenuml.ts'),
  eventmodeling: () => import('./browser-lazy/families/eventmodeling.ts'),
  packet: () => import('./browser-lazy/families/packet.ts'),
  kanban: () => import('./browser-lazy/families/kanban.ts'),
  requirement: () => import('./browser-lazy/families/requirement.ts'),
  treemap: () => import('./browser-lazy/families/treemap.ts'),
  ishikawa: () => import('./browser-lazy/families/ishikawa.ts'),
  block: () => import('./browser-lazy/families/block.ts'),
  flowchart: () => import('./browser-lazy/families/flowchart.ts'),
  state: () => import('./browser-lazy/families/state.ts'),
  sequence: () => import('./browser-lazy/families/sequence.ts'),
  timeline: () => import('./browser-lazy/families/timeline.ts'),
  class: () => import('./browser-lazy/families/class.ts'),
  er: () => import('./browser-lazy/families/er.ts'),
  journey: () => import('./browser-lazy/families/journey.ts'),
  architecture: () => import('./browser-lazy/families/architecture.ts'),
  xychart: () => import('./browser-lazy/families/xychart.ts'),
  pie: () => import('./browser-lazy/families/pie.ts'),
  quadrant: () => import('./browser-lazy/families/quadrant.ts'),
  gantt: () => import('./browser-lazy/families/gantt.ts'),
  mindmap: () => import('./browser-lazy/families/mindmap.ts'),
  gitgraph: () => import('./browser-lazy/families/gitgraph.ts'),
  radar: () => import('./browser-lazy/families/radar.ts'),
  sankey: () => import('./browser-lazy/families/sankey.ts'),
  c4: () => import('./browser-lazy/families/c4.ts'),
} satisfies Record<BrowserBuiltinFamilyId, FamilyLoader>)

/** A family's module, with ELK beside it where its render will ask for ELK
 * (`ELK_WITH_FAMILY`). A failed early fetch is ignored here; the render's own
 * ask reports it. */
function loadFamily(familyId: BrowserBuiltinFamilyId): Promise<FamilyModule> {
  if (ELK_WITH_FAMILY.has(familyId)) import('./elk-layered/kernel/layout.ts').catch(() => undefined)
  return FAMILY_LOADERS[familyId]()
}

export class BrowserFamilyDetectionError extends Error {
  readonly code = 'UNSUPPORTED_FAMILY'

  constructor(firstLine: string) {
    super(`Unsupported Mermaid family in async browser renderer: ${JSON.stringify(firstLine)}.`)
    this.name = 'BrowserFamilyDetectionError'
  }
}

/** The shared render core, from its one import site. */
const loadRenderCore = () => import('./browser-lazy/render-core.ts')

/** A header no family claims is admitted before it is reported, so a
 * reference in it, or words after a family's header that the family does
 * not take, are refused as every surface refuses them: the catalog's
 * detectors are the families' own. A named reference may first need the
 * HTML entity table, as the family's render does. */
async function refuseUnclaimedHeader(source: string): Promise<never> {
  const { assertHeaderPlaced, assertHeaderWithoutReference } = await loadRenderCore()
  const claims = (line: string) => detectBrowserBuiltinFamilyFromFirstLine(line) !== null
  try {
    assertHeaderWithoutReference(source, claims)
  } catch (error) {
    const load = (error as Partial<HtmlEntityTableNotLoadedError> | undefined)?.loadHtmlEntityTable
    if (typeof load !== 'function') throw error
    await load()
    assertHeaderWithoutReference(source, claims)
  }
  assertHeaderPlaced(source, claims)
  throw new BrowserFamilyDetectionError(mermaidFirstLine(source))
}

/** Render SVG while downloading only the selected diagram family on demand.
 * The classic synchronous `agentic-mermaid/browser` entry remains available
 * for script-tag consumers that prefer one all-in-one file. */
export async function renderMermaidSVGAsync(source: string, options: RenderOptions = {}): Promise<string> {
  return (await renderMermaidSVGWithReceiptAsync(source, options)).svg
}

/** Receipt-bearing lazy rendering retains the complete canonical contract. */
export async function renderMermaidSVGWithReceiptAsync(source: string, options: RenderOptions = {}): Promise<import('./svg-api.ts').RenderedSvg> {
  // Only the header line is needed here; the family's render normalizes the
  // whole source (frontmatter, directives) once its chunk has loaded, and
  // admits its header there.
  const familyId = detectBrowserBuiltinFamilyFromFirstLine(mermaidFirstLine(source)) ?? await refuseUnclaimedHeader(source)
  const stagedSelection = captureGraphicalSelection()
  options = snapshotAsyncRenderOptions(options)
  try {
    const [family, { renderLoadedFamilySvgWithReceipt }] = await Promise.all([loadFamily(familyId), loadRenderCore()])
    return renderLoadedFamilySvgWithReceipt(source, options, family.default, stagedSelection, family.resolveNativeGraphicalRenderer)
  } finally { releaseAsyncRenderOptions(options) }
}

export type { RenderOptions }
