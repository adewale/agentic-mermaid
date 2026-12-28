// The projects as a page author uses each one's released browser
// distribution, and the host page every measurement loads. Each loader ends by
// handing the project's public render call to the shared driver; nothing
// else differs between arms.
import { join } from 'node:path'
import type { Peers } from './prepare.ts'

export interface Arm {
  id: string
  project: string
  /** How the page loads the project. */
  distribution: string
  /** Directory served at /a/<id>/. */
  root: string
  /** Entry file under root, for the report's identity hash. */
  entry: string
  version: string
  /** Same files as another arm, served under a distinct URL: the A/A control. */
  twinOf?: string
  loader: string
}

/** AM revisions are package roots of the packed release (`dist/` inside);
 * `extras` are further revisions (`--am-rev`). */
export interface ArmInputs { headDir: string; headSha: string; mainDir: string; mainSha: string; extras: { label: string; dir: string; sha: string }[]; peers: Peers }

const moduleLoader = (body: string) => `<script type="module">${body}</script>`
const globalLoader = (src: string, body: string) => `<script src="${src}"></script><script>${body}</script>`

/** AM's lazy ESM entry: the family chunk and its closure load on first use. */
const amLazy = (id: string) => moduleLoader(`import{renderMermaidSVGAsync}from'/a/${id}/browser-lazy/index.js';__usage.install(s=>renderMermaidSVGAsync(s))`)

export function arms(input: ArmInputs): Arm[] {
  const nm = input.peers.root, peerVersion = input.peers.version
  const head = (sha: string) => sha.slice(0, 9)
  return [
    { id: 'am-head', project: 'AM head', distribution: 'lazy ESM (dist/browser-lazy)', root: join(input.headDir, 'dist'), entry: 'browser-lazy/index.js', version: head(input.headSha), loader: amLazy('am-head') },
    { id: 'am-head-twin', project: 'AM head (A/A twin)', distribution: 'lazy ESM (dist/browser-lazy)', root: join(input.headDir, 'dist'), entry: 'browser-lazy/index.js', version: head(input.headSha), twinOf: 'am-head', loader: amLazy('am-head-twin') },
    { id: 'am-main', project: 'AM Main', distribution: 'lazy ESM (dist/browser-lazy)', root: join(input.mainDir, 'dist'), entry: 'browser-lazy/index.js', version: head(input.mainSha), loader: amLazy('am-main') },
    ...input.extras.map(extra => ({ id: `am-${head(extra.sha)}`, project: `AM ${extra.label}`, distribution: 'lazy ESM (dist/browser-lazy)', root: join(extra.dir, 'dist'), entry: 'browser-lazy/index.js', version: head(extra.sha), loader: amLazy(`am-${head(extra.sha)}`) })),
    { id: 'am-head-global', project: 'AM head', distribution: 'global script (dist/browser.global.js)', root: join(input.headDir, 'dist'), entry: 'browser.global.js', version: head(input.headSha), loader: globalLoader('/a/am-head-global/browser.global.js', '__usage.install(s=>agenticMermaid.renderMermaidSVG(s))') },
    {
      id: 'mermaid',
      project: 'Mermaid',
      distribution: 'ESM (dist/mermaid.esm.min.mjs, lazy chunks)',
      root: join(nm('mermaid'), 'dist'),
      entry: 'mermaid.esm.min.mjs',
      version: peerVersion('mermaid'),
      loader: moduleLoader(`import mermaid from'/a/mermaid/mermaid.esm.min.mjs';mermaid.initialize({startOnLoad:false,securityLevel:'strict',logLevel:'fatal'});let n=0;__usage.install(async s=>(await mermaid.render('usage'+ ++n,s)).svg)`),
    },
    {
      id: 'mermaid-global',
      project: 'Mermaid',
      distribution: 'global script (dist/mermaid.min.js)',
      root: join(nm('mermaid'), 'dist'),
      entry: 'mermaid.min.js',
      version: peerVersion('mermaid'),
      loader: globalLoader('/a/mermaid-global/mermaid.min.js', `mermaid.initialize({startOnLoad:false,securityLevel:'strict',logLevel:'fatal'});let n=0;__usage.install(async s=>(await mermaid.render('usage'+ ++n,s)).svg)`),
    },
    { id: 'pele', project: 'Pele', distribution: 'global script (dist/pele.global.js)', root: join(nm('pele'), 'dist'), entry: 'pele.global.js', version: peerVersion('pele'), loader: globalLoader('/a/pele/pele.global.js', '__usage.install(s=>pele.render(s).svg)') },
    { id: 'pele-lazy', project: 'Pele', distribution: 'lazy ESM (pele/lazy)', root: join(nm('pele'), 'dist'), entry: 'esm/lazy.js', version: peerVersion('pele'), loader: moduleLoader(`import{renderAsync}from'/a/pele-lazy/esm/lazy.js';__usage.install(async s=>(await renderAsync(s)).svg)`) },
    { id: 'bm', project: 'BM', distribution: 'package ESM bundled to one script', root: input.peers.bundles, entry: 'bm.js', version: peerVersion('beautiful-mermaid'), loader: globalLoader('/a/bm/bm.js', '__usage.install(s=>unifiedPeer.renderMermaidSVG(s))') },
    { id: 'zm', project: 'ZM', distribution: 'package ESM + registerElk bundled to one script', root: input.peers.bundles, entry: 'zm.js', version: peerVersion('zombie-mermaid'), loader: globalLoader('/a/zm/zm.js', '__usage.install(s=>unifiedPeer.renderMermaidSVG(s))') },
  ]
}

/** In-page driver. `show` times the public call until its SVG is in the
 * document (`inDom`) and until the browser has laid it out (`laidOut`, a
 * forced layout); validation runs after both marks and costs nothing timed. */
const DRIVER = `(() => {
  const host = document.getElementById('diagram')
  const state = window.__usage = { errors: [] }
  addEventListener('error', e => state.errors.push(String(e.message)))
  addEventListener('unhandledrejection', e => state.errors.push(String(e.reason && e.reason.message || e.reason)))
  const classify = svg => {
    if (typeof svg !== 'string') return 'no-svg'
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
    if (doc.getElementsByTagName('parsererror').length || doc.documentElement.localName !== 'svg') return 'unparsable'
    if (!host.querySelector('svg')) return 'not-in-dom'
    if (/aria-roledescription="error"|Syntax error in text/.test(svg)) return 'error-diagram'
    return null
  }
  const cleanup = () => { for (const node of [...document.body.children]) if (!node.hasAttribute('data-usage')) node.remove() }
  state.show = async source => {
    const start = performance.now()
    let svg, error, timer
    try { svg = await Promise.race([Promise.resolve().then(() => state.render(source)), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('render exceeded 15s')), 15000) })]) }
    catch (e) { error = String(e && e.message || e).slice(0, 300) }
    clearTimeout(timer)
    if (typeof svg === 'string') host.innerHTML = svg
    const inDom = performance.now()
    const el = host.querySelector('svg')
    if (el) el.getBoundingClientRect()
    const laidOut = performance.now()
    const failure = error ? 'exception' : classify(svg)
    cleanup()
    return { start, inDom, laidOut, failure, error, chars: typeof svg === 'string' ? svg.length : 0 }
  }
  state.sequence = async steps => {
    const out = []
    for (const step of steps) { out.push(await state.show(step)); await new Promise(r => setTimeout(r, 0)) }
    return out
  }
  state.install = async render => {
    state.render = render
    state.ready = performance.now()
    const source = document.getElementById('usage-source')
    state.open = source ? await state.show(JSON.parse(source.textContent)) : null
    state.done = true
  }
})()`

const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')

/** A host page: the diagram (page-open) or none (live preview), the driver,
 * then the project's loader. */
export function hostPage(arm: Arm, source?: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>${arm.id}</title></head><body>` +
    `<div id="diagram" data-usage></div>` +
    (source === undefined ? '' : `<script type="application/json" id="usage-source" data-usage>${scriptJson(source)}</script>`) +
    `<script data-usage>${DRIVER}</script>` +
    arm.loader.replace(/<script/g, '<script data-usage') +
    '</body></html>'
}
