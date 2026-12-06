// @ts-check
// Plain Node: the pinned upstream Mermaid behind a line protocol on stdin and
// stdout. argv: the reply sentinel.
import { JSDOM } from 'jsdom'
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
for (const key of /** @type {const} */ (['window', 'document', 'navigator', 'HTMLElement', 'SVGElement', 'Element', 'Node', 'Option', 'location', 'localStorage'])) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] })
}
const { default: mermaid } = await import('mermaid')
mermaid.initialize({ startOnLoad: false })
const { createZenUMLReference } = await import('../../../../eval/mermaid-modern-compat/zenuml-reference.mjs')
const { readFileSync } = await import('node:fs')
const mermaidVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.resolve('mermaid')), 'utf8')).version
const zen = createZenUMLReference(mermaid, mermaidVersion)
const referenceDiagram = (/** @type {string} */ source) => zen.diagram(source)
const REPLY = String(process.argv[2])
// Mermaid's diagram databases differ by family; the worker reads them by shape.
/**
 * @typedef {{ id: string, text?: unknown, type?: string }} Vertex
 * @typedef {{ start: string, end: string, type?: string, stroke?: string, text?: unknown }} Edge
 * @typedef {{ id: string, title?: unknown, nodes: Iterable<string> }} Subgraph
 * @typedef {{ name: string, description?: unknown, type?: unknown, links?: Record<string, string> }} Actor
 * @typedef {{ from?: string, to?: string, message?: unknown, type?: number }} Message
 * @typedef {{
 *   getVertices?: () => Map<string, Vertex>, getEdges?: () => Edge[], getSubGraphs?: () => Subgraph[],
 *   getActors?: () => Map<string, Actor>, getMessages?: () => Message[],
 *   getCreatedActors?: () => Map<string, number>, getDestroyedActors?: () => Map<string, number>,
 * } & Record<string, unknown>} DiagramDb
 */
/** @param {DiagramDb | undefined} db */
function flowchart(db) {
  if (typeof db?.getVertices !== 'function' || typeof db?.getEdges !== 'function') return undefined
  return {
    vertices: [...db.getVertices().values()].map(v => ({ id: v.id, text: String(v.text ?? ''), type: v.type })),
    edges: db.getEdges().map(e => ({ start: e.start, end: e.end, type: e.type, stroke: e.stroke, text: String(e.text ?? '') })),
    subgraphs: (db.getSubGraphs?.() ?? []).map(s => ({ id: s.id, title: String(s.title ?? ''), nodes: [...s.nodes] })),
  }
}
/** @param {DiagramDb | undefined} db */
function sequence(db) {
  if (typeof db?.getActors !== 'function' || typeof db?.getMessages !== 'function') return undefined
  return {
    actors: [...db.getActors().values()].map(a => ({ name: a.name, description: String(a.description ?? ''), type: String(a.type ?? ''), links: { ...a.links } })),
    messages: db.getMessages().map(m => ({ from: m.from, to: m.to, message: String(m.message ?? ''), type: m.type })),
    created: Object.fromEntries(db.getCreatedActors?.() ?? []),
    destroyed: Object.fromEntries(db.getDestroyedActors?.() ?? []),
  }
}
const DB_GETTERS = ['getDiagramTitle', 'getAccTitle', 'getAccDescription', 'getSections', 'getShowData', 'getTasks',
  'getDateFormat', 'getAxisFormat', 'getTickInterval', 'getTodayMarker', 'topAxisEnabled', 'getDisplayMode', 'getIncludes',
  'getExcludes', 'getWeekday', 'getXYChartData', 'getQuadrantData', 'getAxes', 'getCurves', 'getOptions', 'getServices',
  'getGroups', 'getJunctions', 'getEdges', 'getCommits', 'getBranches', 'getDirection', 'getEntities', 'getRelationships']
/** @param {unknown} value @param {Map<object, string>} seen @returns {unknown} */
function plain(value, seen = new Map(), path = '$') {
  if (typeof value === 'function' || typeof value === 'undefined') return undefined
  if (!value || typeof value !== 'object') return value
  if (value instanceof Date) return value.toISOString()
  if (seen.has(value)) return { $ref: seen.get(value) }
  seen.set(value, path)
  if (value instanceof Map) return [...value].map(([key, entry], index) => [key, plain(entry, seen, path + '[' + index + '][1]')])
  if (value instanceof Set) return [...value].map((entry, index) => plain(entry, seen, path + '[' + index + ']'))
  if (Array.isArray(value)) return value.map((entry, index) => plain(entry, seen, path + '[' + index + ']'))
  /** @type {Record<string, unknown>} */
  const out = {}
  for (const [key, entry] of Object.entries(value)) if (typeof entry !== 'function' && key !== 'domId') out[key] = plain(entry, seen, path + '.' + key)
  return out
}
/** @param {DiagramDb | undefined} db */
function database(db) {
  /** @type {Record<string, unknown>} */
  const out = {}
  for (const getter of DB_GETTERS) {
    if (typeof db?.[getter] !== 'function') continue
    try { out[getter] = plain(db[getter]()) } catch { /* not this family's getter */ }
  }
  return JSON.stringify(out).replace(/\b\d+-[0-9a-f]{7}\b/g, '<commit>')
}
// A thrown value is unknown; only an object's message is read.
const failure = (/** @type {unknown} */ error) => ({ ok: false, error: String(/** @type {{ message?: unknown } | null | undefined} */ (error)?.message ?? error).split('\n')[0] })
/** @param {string[]} sources @param {(diagram: Awaited<ReturnType<typeof referenceDiagram>>) => unknown} projection */
async function project(sources, projection) {
  /** @type {Array<{ ok: boolean, value?: unknown, error?: string }>} */
  const results = []
  for (const source of sources) {
    try {
      results.push({ ok: true, value: await projection(await referenceDiagram(source)) })
    } catch (error) {
      results.push(failure(error))
    }
  }
  return results
}
const decoder = new TextDecoder()
let buffered = ''
for await (const chunk of process.stdin) {
  buffered += decoder.decode(chunk, { stream: true })
  for (let nl = buffered.indexOf('\n'); nl >= 0; nl = buffered.indexOf('\n')) {
    const line = buffered.slice(0, nl)
    buffered = buffered.slice(nl + 1)
    let reply
    try {
      const request = JSON.parse(line)
      if (typeof request.projection === 'string') {
        reply = { ok: true, results: await project(request.sources, (0, eval)('(' + request.projection + ')')) }
      } else {
        const source = typeof request === 'string' ? request : request.source
        if (request?.publicParse) {
          reply = { ok: !!await referenceDiagram(source) }
        } else {
          const diagram = await referenceDiagram(source)
          reply = typeof request === 'string'
            ? { ok: true, type: diagram.type, flowchart: flowchart(diagram.db), sequence: sequence(diagram.db) }
            : { ok: true, type: diagram.type, database: database(diagram.db) }
        }
      }
    } catch (error) {
      reply = failure(error)
    }
    process.stdout.write(REPLY + JSON.stringify(reply) + '\n')
  }
}
