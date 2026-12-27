// Local static server and the Chromium measurements. One fresh browser
// context per page-open (empty HTTP and code caches, cache disabled over CDP);
// one warm page per project per round for live preview.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createSecureServer, type Http2SecureServer } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize, sep } from 'node:path'
import { brotliCompressSync, gzipSync, constants as zlib } from 'node:zlib'
import type { Browser, BrowserContext, CDPSession, Page } from 'playwright'
import { hostPage, type Arm } from './arms.ts'
import { sha256 } from './prepare.ts'

const COMPRESSIBLE = new Set(['.js', '.mjs', '.cjs', '.css', '.json', '.svg', '.txt', '.wasm'])
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.ttf': 'font/ttf' }

type Bytes = Uint8Array<ArrayBuffer>
interface Encoded { raw: Bytes; gzip?: Bytes; brotli?: Bytes }
export interface Transfer { requests: number; raw: number; gzip: number; brotli: number; served: number }
interface Served { path: string; encoding: string; raw: number; gzip: number; brotli: number; served: number; status: number }

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* files(path)
    else yield path
  }
}

/** Serves each arm's root under /a/<arm>/ with brotli or gzip (maximum
 * quality, precompressed before any timing and cached by content hash) as
 * Chromium's Accept-Encoding asks, and host pages under /p/<n>. */
export class StaticServer {
  private readonly encoded = new Map<string, Encoded>()
  private readonly pages = new Map<string, string>()
  private log: Served[] = []
  private server?: Http2SecureServer
  private next = 0

  constructor(private readonly arms: readonly Arm[], private readonly cacheDir: string) {}

  /** Compresses every servable file before any timing starts. */
  precompress(): void {
    mkdirSync(this.cacheDir, { recursive: true })
    for (const root of new Set(this.arms.map(arm => arm.root))) {
      for (const path of files(root)) {
        if (this.encoded.has(path)) continue
        const raw: Bytes = new Uint8Array(readFileSync(path))
        if (!COMPRESSIBLE.has(extname(path))) { this.encoded.set(path, { raw }); continue }
        const hash = sha256(path), br = join(this.cacheDir, `${hash}.br`), gz = join(this.cacheDir, `${hash}.gz`)
        if (!existsSync(br)) writeFileSync(br, brotliCompressSync(raw, { params: { [zlib.BROTLI_PARAM_QUALITY]: zlib.BROTLI_MAX_QUALITY, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.byteLength } }))
        if (!existsSync(gz)) writeFileSync(gz, gzipSync(raw, { level: 9 }))
        this.encoded.set(path, { raw, gzip: new Uint8Array(readFileSync(gz)), brotli: new Uint8Array(readFileSync(br)) })
      }
    }
  }

  /** HTTP/2 over TLS, as a CDN serves a page's modules: a lazy entry's
   * requests share one connection instead of HTTP/1.1's six. The key pair is
   * self-signed for 127.0.0.1 and made once in the work directory. */
  async start(): Promise<string> {
    const key = join(this.cacheDir, 'localhost-key.pem'), cert = join(this.cacheDir, 'localhost-cert.pem')
    if (!existsSync(key) || !existsSync(cert)) {
      const made = Bun.spawnSync(['openssl', 'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', key, '-out', cert, '-days', '3650', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stderr: 'pipe' })
      if (made.exitCode !== 0) throw new Error(`openssl could not make the local TLS key pair: ${made.stderr.toString()}`)
    }
    const roots = new Map(this.arms.map(arm => [arm.id, arm.root]))
    const server = createSecureServer({ key: readFileSync(key), cert: readFileSync(cert), allowHTTP1: true }, (request, response) => {
      const url = new URL(request.url ?? '/', 'https://127.0.0.1')
      const page = url.pathname.startsWith('/p/') ? this.pages.get(url.pathname) : undefined
      if (page !== undefined) {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        response.end(page)
        return
      }
      const match = url.pathname.match(/^\/a\/([^/]+)\/(.+)$/)
      const root = match && roots.get(match[1]!)
      const path = root && normalize(join(root, decodeURIComponent(match![2]!)))
      const file = path && path.startsWith(root + sep) ? this.encoded.get(path) : undefined
      if (!file) {
        this.log.push({ path: url.pathname, encoding: 'none', raw: 0, gzip: 0, brotli: 0, served: 0, status: 404 })
        response.writeHead(404)
        response.end()
        return
      }
      const accept = String(request.headers['accept-encoding'] ?? '')
      const [encoding, body] = file.brotli && /\bbr\b/.test(accept) ? ['br', file.brotli] : file.gzip && /\bgzip\b/.test(accept) ? ['gzip', file.gzip] : ['identity', file.raw]
      this.log.push({ path: url.pathname, encoding, raw: file.raw.byteLength, gzip: (file.gzip ?? file.raw).byteLength, brotli: (file.brotli ?? file.raw).byteLength, served: body.byteLength, status: 200 })
      const headers: Record<string, string> = { 'content-type': TYPES[extname(path!)] ?? 'application/octet-stream', 'cache-control': 'no-store' }
      if (encoding !== 'identity') headers['content-encoding'] = encoding
      response.writeHead(200, headers)
      response.end(body)
    })
    this.server = server
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    return `https://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  stop(): void { this.server?.close() }

  page(html: string): string {
    const path = `/p/${++this.next}.html`
    this.pages.clear()
    this.pages.set(path, html)
    return path
  }

  /** Requests since the last call, excluding host pages. */
  take(): { transfer: Transfer; missing: string[]; paths: string[] } {
    const log = this.log
    this.log = []
    const ok = log.filter(entry => entry.status === 200)
    const sum = (key: 'raw' | 'gzip' | 'brotli' | 'served') => ok.reduce((total, entry) => total + entry[key], 0)
    return { transfer: { requests: ok.length, raw: sum('raw'), gzip: sum('gzip'), brotli: sum('brotli'), served: sum('served') }, missing: log.filter(entry => entry.status !== 200).map(entry => entry.path), paths: ok.map(entry => entry.path) }
  }
}

export interface NetworkProfile { id: string; latencyMs: number; downKbps: number; upKbps: number }
export const NETWORK_PROFILES: Record<string, NetworkProfile | null> = {
  local: null,
  /** Chromium's per-request latency and throughput model: 9 Mbit/s down,
   * 1.5 Mbit/s up, 170 ms round trip. */
  '4g': { id: '4g', latencyMs: 170, downKbps: 9000, upKbps: 1500 },
}

export interface StepResult { start: number; inDom: number; laidOut: number; failure: string | null; error?: string; chars: number }

async function freshPage(browser: Browser, profile: NetworkProfile | null): Promise<{ context: BrowserContext; page: Page; cdp: CDPSession; external: string[] }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', ignoreHTTPSErrors: true })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  if (profile) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: profile.latencyMs, downloadThroughput: (profile.downKbps * 1000) / 8, uploadThroughput: (profile.upKbps * 1000) / 8 })
  const external: string[] = []
  page.on('requestfailed', request => { if (new URL(request.url()).hostname !== '127.0.0.1') external.push(request.url()) })
  return { context, page, cdp, external }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([promise, new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), ms) })]).finally(() => clearTimeout(timer))
}

export interface OpenResult { ttfdMs?: number; readyMs?: number; renderMs?: number; laidOutMs?: number; failure: string | null; error?: string; transfer: Transfer; missing: string[]; external: string[]; pageErrors: string[]; svgChars: number }

/** Navigation to the first diagram's SVG in the document, in a fresh context. */
export async function pageOpen(browser: Browser, server: StaticServer, origin: string, arm: Arm, source: string, profile: NetworkProfile | null, timeoutMs: number): Promise<OpenResult> {
  const { context, page, external } = await freshPage(browser, profile)
  try {
    server.take()
    const url = origin + server.page(hostPage(arm, source))
    await page.goto(url, { waitUntil: 'commit', timeout: timeoutMs })
    const done = await withTimeout(page.waitForFunction(() => (window as unknown as { __usage?: { done?: boolean } }).__usage?.done === true, null, { timeout: timeoutMs }).then(() => true, () => false), timeoutMs + 1000)
    const state = done === true ? await page.evaluate(() => { const s = (window as unknown as { __usage: { open: StepResult; ready: number; errors: string[] } }).__usage; return { open: s.open, ready: s.ready, errors: s.errors } }) : undefined
    const { transfer, missing } = server.take()
    if (!state) return { failure: 'timeout', transfer, missing, external, pageErrors: [], svgChars: 0 }
    const open = state.open
    return { ttfdMs: open.inDom, readyMs: state.ready, renderMs: open.inDom - open.start, laidOutMs: open.laidOut, failure: open.failure, ...(open.error ? { error: open.error } : {}), transfer, missing, external, pageErrors: state.errors, svgChars: open.chars }
  } finally {
    await context.close().catch(() => undefined)
  }
}

export interface PreviewResult { sequences: { id: string; steps: (StepResult | null)[]; failure?: string }[]; heapAfterLoad: number; heapAfterPreview: number; reloads: number; transfer: Transfer; external: string[] }

async function heapUsed(cdp: CDPSession): Promise<number> {
  await cdp.send('HeapProfiler.collectGarbage')
  return (await cdp.send('Runtime.getHeapUsage')).usedSize
}

/** A warm editor page renders every step of each sequence, as an editor
 * would after each edit with no debounce. A sequence that hangs costs the page;
 * the next sequence gets a fresh one. */
export async function livePreview(browser: Browser, server: StaticServer, origin: string, arm: Arm, sequences: readonly { id: string; steps: readonly string[] }[], stepTimeoutMs: number): Promise<PreviewResult> {
  const open = async () => {
    const fresh = await freshPage(browser, null)
    await fresh.page.goto(origin + server.page(hostPage(arm)), { waitUntil: 'commit' })
    await fresh.page.waitForFunction(() => typeof (window as unknown as { __usage?: { ready?: number } }).__usage?.ready === 'number', null, { timeout: 60_000 })
    return fresh
  }
  server.take()
  let current = await open(), reloads = 0
  const heapAfterLoad = await heapUsed(current.cdp)
  const results: PreviewResult['sequences'] = []
  for (const sequence of sequences) {
    const steps = await withTimeout(current.page.evaluate(steps => (window as unknown as { __usage: { sequence(steps: string[]): Promise<StepResult[]> } }).__usage.sequence(steps), [...sequence.steps]), stepTimeoutMs * sequence.steps.length + 5000).catch((error: unknown) => String(error))
    if (Array.isArray(steps)) { results.push({ id: sequence.id, steps }); continue }
    results.push({ id: sequence.id, steps: sequence.steps.map(() => null), failure: steps === 'timeout' ? 'timeout' : `page: ${steps.slice(0, 200)}` })
    await current.context.close().catch(() => undefined)
    current = await open()
    reloads++
  }
  const heapAfterPreview = await heapUsed(current.cdp)
  const external = current.external
  await current.context.close().catch(() => undefined)
  return { sequences: results, heapAfterLoad, heapAfterPreview, reloads, transfer: server.take().transfer, external }
}
