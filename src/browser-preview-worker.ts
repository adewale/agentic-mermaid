import type { EditorRasterResponse, EditorWorkerArtifact, PreviewWorkerRequest, PreviewWorkerResponse } from './browser-editor-protocol.ts'
import type { BrowserPngRasterResult } from './browser-png.ts'
import { detectBuiltinFamilyFromFirstLine, installBuiltinMutationHooks } from './agent/family-registry.ts'
import { normalizeMermaidRenderSource } from './mermaid-source.ts'
import { admitRenderOptions, captureRenderOptions, capturedRenderBackend } from './render-contract.ts'
import { sharedRenderOptionsOf } from './shared-render-options.ts'
import { deferredDependency } from './layout/certification-error.ts'
import { VERIFIED_FAMILY_LOADERS } from './browser-lazy/generated/verified-loaders.ts'
import { receiptWithoutCertification } from './shared/receipt-certification.ts'
import type { RenderRequestReceipt } from './render-contract.ts'

const host = globalThis as unknown as { onmessage: (event: MessageEvent<PreviewWorkerRequest | EditorRasterResponse>) => void; postMessage: (response: PreviewWorkerResponse, transfer?: Transferable[]) => void }
let busy = false
let raster: { id: number; resolve: (result: BrowserPngRasterResult) => void; reject: (error: Error) => void } | undefined

const BASALT_FAMILY_LOADERS: { readonly [family: string]: (() => Promise<unknown>) | undefined } = {
  flowchart: () => import('./basalt/flowchart-state.ts'),
  state: () => import('./basalt/flowchart-state.ts'),
  agentflow: () => import('./basalt/families/agentflow/install.ts'),
  architecture: () => import('./basalt/families/architecture/install.ts'),
  block: () => import('./basalt/families/block/install.ts'),
  c4: () => import('./basalt/families/c4/install.ts'),
  class: () => import('./basalt/families/class/install.ts'),
  er: () => import('./basalt/families/er/install.ts'),
  swimlane: () => import('./basalt/families/swimlane/install.ts'),
  usecase: () => import('./basalt/families/usecase/install.ts'),
}

class DependencyLoadError extends Error {
  constructor(cause: unknown) {
    super('Diagram code could not load. Check your connection and retry, or reload the editor.', { cause })
  }
}

async function loadDependency<T>(load: () => Promise<T>): Promise<T> {
  try { return await load() }
  catch (error) { throw new DependencyLoadError(error) }
}

async function execute(request: PreviewWorkerRequest): Promise<EditorWorkerArtifact> {
  const { source, options } = request
  // The render's own admission, read once: the family is found under the
  // config the render draws with.
  const graphicalOptions = admitRenderOptions(request.operation === 'ascii' || request.operation === 'unicode' ? sharedRenderOptionsOf(options) : options)
  const family = detectBuiltinFamilyFromFirstLine(normalizeMermaidRenderSource(source, graphicalOptions.mermaidConfig).firstLine)
  if (family) await loadDependency(VERIFIED_FAMILY_LOADERS[family])
  // The worker renders synchronously, so it installs the family's Basalt
  // before the first render rather than when a later mutation happens to load
  // the family registry.
  if (family && Object.hasOwn(BASALT_FAMILY_LOADERS, family)) await loadDependency(BASALT_FAMILY_LOADERS[family]!)
  if (capturedRenderBackend(captureRenderOptions(graphicalOptions)) !== 'default') await loadDependency(() => import('./scene/builtin-backends.ts'))
  const loaded = new Set<() => Promise<void>>()
  for (;;) {
    try { return await executeLoaded(request) }
    catch (error) {
      const deferred = deferredDependency(error)
      if (!deferred || loaded.has(deferred.load) || loaded.size >= 4) throw error
      loaded.add(deferred.load)
      await loadDependency(deferred.load)
    }
  }
}

/** Posting a receipt copies it, and copying reads its lazy certificate, which
 * draws a PNG's diagram again to certify it (decision 45). Like the CLI and
 * MCP, the worker posts a PNG receipt's certificate only when asked for one.
 * Text receipts keep theirs: the editor's text contract includes it, and a
 * terminal certificate reads the kept cells without drawing again. */
function withPostedReceipt<A extends { readonly receipt: RenderRequestReceipt }>(artifact: A, options: { readonly certify?: boolean }): A {
  return options.certify === true ? artifact : { ...artifact, receipt: receiptWithoutCertification(artifact.receipt) as RenderRequestReceipt }
}

async function executeLoaded(request: PreviewWorkerRequest): Promise<EditorWorkerArtifact> {
  const { source, options } = request
  switch (request.operation) {
    case 'mutate': {
      const [{ applyOps }, { BUILTIN_AGENT_HOOKS }] = await loadDependency(() => Promise.all([import('./agent/apply.ts'), import('./agent/families-builtin.ts')]))
      const family = detectBuiltinFamilyFromFirstLine(normalizeMermaidRenderSource(source).firstLine)
      if (family) installBuiltinMutationHooks(family, BUILTIN_AGENT_HOOKS[family])
      return { mutation: applyOps({ source, ops: request.ops, mode: request.mode }) }
    }
    case 'preview': {
      const { renderAndVerifyMermaid } = await loadDependency(() => import('./agent/verify.ts'))
      const started = performance.now()
      const result = renderAndVerifyMermaid(source, { ...options, security: 'strict', embedFontImport: false })
      return { svg: result.svg, receipt: result.receipt,
        verification: { ok: result.verification.ok, warnings: result.verification.warnings, checks: result.verification.checks }, computeMs: performance.now() - started }
    }
    case 'ascii': case 'unicode': {
      const { renderMermaidASCIIWithReceipt } = await loadDependency(() => import('./ascii/index.ts'))
      const artifact = renderMermaidASCIIWithReceipt(source, { ...options, useAscii: request.operation === 'ascii' })
      return { text: artifact.text, receipt: artifact.receipt, terminalStyle: artifact.terminalStyle, outputPolicy: artifact.outputPolicy }
    }
    case 'png': {
      const { renderMermaidPNGInBrowserWithReceipt } = await loadDependency(() => import('./browser-png.ts'))
      return withPostedReceipt(await renderMermaidPNGInBrowserWithReceipt(source, options, request.output, (svg, context) => new Promise((resolve, reject) => {
        raster = { id: request.id, resolve, reject }
        try { host.postMessage({ id: request.id, kind: 'rasterize', svg, context: withPostedReceipt(context, options) }) }
        catch (error) { raster = undefined; reject(error) }
      })), options)
    }
    default: throw new Error('Unknown background operation')
  }
}

// The standalone entry initializes this module only inside its worker realm.
if (typeof window === 'undefined') host.onmessage = async ({ data: request }) => {
  if (!request || !Number.isSafeInteger(request.id) || request.id <= 0) return
  if ('kind' in request) {
    if (request.kind !== 'rasterized' || request.id !== raster?.id) return
    const pending = raster; raster = undefined
    if (request.ok) pending.resolve({ png: request.png })
    else pending.reject(new Error(request.error))
    return
  }
  if (busy) { host.postMessage({ id: request.id, ok: false, error: 'Background renderer is already processing an operation' }); return }
  busy = true
  try {
    if (typeof request.source !== 'string') throw new TypeError('Background rendering requires source text')
    const artifact = await execute(request)
    host.postMessage({ id: request.id, ok: true, artifact }, 'png' in artifact ? [artifact.png.buffer as ArrayBuffer] : [])
  } catch (error) {
    host.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.message : String(error), ...(error instanceof DependencyLoadError ? { dependencyLoadFailed: true as const } : {}) })
  } finally { raster = undefined; busy = false }
}
