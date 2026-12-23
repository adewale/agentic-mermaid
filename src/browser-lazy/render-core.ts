import type { FamilyDescriptor } from '../agent/families.ts'
import { installLoadedFamilyDescriptor } from '../shared/family-router.ts'
import { executeResolvedGraphicalRequest } from '../graphical-render.ts'
import type { HtmlEntityTableNotLoadedError } from '../shared/html-entity-table.ts'
import type { RenderOptions } from '../types.ts'
import type { GraphicalSvgArtifact } from '../graphical-render.ts'
import { captureRenderOptions, capturedRenderBackend, resolveRenderRequestForExecution, type ResolvedRenderRequest } from '../render-contract.ts'
import { deferredDependency } from '../layout/certification-error.ts'
import { measureRenderStage } from '../render-stages.ts'
import { captureGraphicalSelection, type CapturedGraphicalSelection, type FamilyStagedGraphicalResolver, type StagedGraphicalRenderer } from '../render-options-snapshot.ts'

/** The named on-demand providers a render may fetch once and replay (the
 * HTML entity table demands itself through its own error). */
const REPLAYED_DEPENDENCIES: ReadonlySet<string> = new Set(['ELK', 'YAML', 'Agentic layout', 'Forest layout', 'Bundled Inter metrics', 'Layout optimization', 'Authored parser positions', 'State comments', 'Indexed crossings', 'Swimlane layout', 'Architecture layout', 'C4 layout', 'Class layout', 'ER layout'])

export async function renderLoadedFamilySvg(
  source: string,
  options: RenderOptions,
  family: FamilyDescriptor,
  selection: CapturedGraphicalSelection | null = captureGraphicalSelection(),
  nativeResolver?: FamilyStagedGraphicalResolver,
): Promise<string> {
  return (await renderLoadedFamilySvgWithReceipt(source, options, family, selection, nativeResolver)).svg
}

export async function renderLoadedFamilySvgWithReceipt(
  source: string,
  options: RenderOptions,
  family: FamilyDescriptor,
  selection: CapturedGraphicalSelection | null = captureGraphicalSelection(),
  nativeResolver?: FamilyStagedGraphicalResolver,
): Promise<GraphicalSvgArtifact> {
  options = captureRenderOptions(options)
  if (capturedRenderBackend(options) !== 'default') await import('../scene/builtin-backends.ts')
  installLoadedFamilyDescriptor(family)
  const resolveAsync = selection?.resolveAsync
  let renderer = selection?.render ?? null, acquired = false
  const stagedRenderer: StagedGraphicalRenderer | null = resolveAsync
    ? (request, diagnostics) => renderer?.(request, diagnostics)
    : renderer
  let request: ResolvedRenderRequest | undefined
  const loaded = new Map<string, () => Promise<void>>()
  for (;;) {
    try {
      request ??= measureRenderStage('request', () => resolveRenderRequestForExecution(source, options, 'svg', undefined, {
        expectedFamilyId: family.id,
        familyDescriptor: family,
      }, stagedRenderer))
      if (resolveAsync && !acquired) {
        renderer = await resolveAsync(request, nativeResolver)
        acquired = true
      }
      return executeResolvedGraphicalRequest(request)
    } catch (error) {
      // Only the dependency demanded by this render is fetched. Replay the
      // admitted request so callbacks, options and host registrations retain
      // their original snapshot across each dependency await. Each named
      // provider may be demanded only once; another loader for the same name
      // cannot turn a failed replay into an unbounded retry.
      const deferred = deferredDependency(error)
      const load = deferred ? deferred.load
        : (error as Partial<HtmlEntityTableNotLoadedError> | undefined)?.loadHtmlEntityTable
      const dependency = deferred
        ? REPLAYED_DEPENDENCIES.has(deferred.dependency) ? deferred.dependency : undefined
        : typeof load === 'function' ? 'HTML entities' : undefined
      if (!dependency || typeof load !== 'function' || loaded.has(dependency) || [...loaded.values()].includes(load)) throw error
      loaded.set(dependency, load)
      await load()
    }
  }
}
