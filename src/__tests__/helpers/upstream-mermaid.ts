// A long-lived child process that parses sources with the pinned upstream
// Mermaid (devDependency, 12.2.0) for grammar and differential oracles.
//
// Run the public Mermaid implementation in Node with an isolated DOM. The
// worker owns real DOMPurify state; no sanitizer hooks or identity shim enter
// either the test process or the independent reference process. ZenUML calls
// the pinned registered addon plus its real core parser; the shim alone is not
// counted as syntax acceptance.

import { join } from 'node:path'

/** Upstream's entity markers (`ﬂ°°123¶ß`, `ﬂ°name¶ß`) in text its DB holds,
 * spelled back as the `#…;` codes they came from. */
export function fromEntityMarkers(text: string): string {
  return text.replace(/ﬂ°°(\d+)¶ß|ﬂ°(\w+)¶ß/g, (_token, numeric: string | undefined, named: string | undefined) => `#${numeric ?? named};`)
}

export interface UpstreamFlowchartVertex {
  id: string
  text: string
  type?: string
}

export interface UpstreamFlowchartEdge {
  start: string
  end: string
  type?: string
  stroke?: string
  text: string
}

export interface UpstreamFlowchartSubgraph {
  id: string
  title: string
  nodes: string[]
}

export interface UpstreamSequenceActor {
  name: string
  description: string
  type: string
  /** The actor's menu links (label → href), as upstream stores them. */
  links: Record<string, string>
}

export interface UpstreamSequenceMessage {
  from?: string
  to?: string
  message: string
  /** Upstream LINETYPE: arrows, notes and block open/close markers share it. */
  type: number
}

export type UpstreamParse =
  | {
      ok: true
      type: string
      /** Present when the diagram DB exposes the flowchart vertex/edge API. */
      flowchart?: {
        vertices: UpstreamFlowchartVertex[]
        edges: UpstreamFlowchartEdge[]
        subgraphs: UpstreamFlowchartSubgraph[]
      }
      /** Present when the diagram DB exposes the sequence actor/message API. */
      sequence?: {
        actors: UpstreamSequenceActor[]
        messages: UpstreamSequenceMessage[]
        /** Actor name → index into `messages` of the message that creates
         * (`create`) or destroys (`destroy`) it. */
        created: Record<string, number>
        destroyed: Record<string, number>
      }
    }
  | { ok: false; error: string }

/** The diagram `getDiagramFromText` returns, as a projection receives it. */
export interface UpstreamDiagram {
  type: string
  text: string
  // Upstream's per-family DB and parser: untyped, as each probe reads its own getters.
  db: any
  parser: any
}

export type UpstreamProjection<T> = { ok: true; value: T } | { ok: false; error: string }

export interface UpstreamMermaid {
  parse(source: string): Promise<UpstreamParse>
  /** Whether upstream parses `source` without error. */
  accepts(source: string): Promise<boolean>
  /** Public parser acceptance, including wrapper/directive preprocessing. */
  publicAccepts(source: string): Promise<boolean>
  /** What `projection` returns for the parsed diagram (it may be async), or
   * the rejection. The projection runs in the worker: it is sent as source
   * text, so it may use only its argument and globals, never a test's
   * variables, and must return plain JSON (spread a Map or Set). */
  project<T>(source: string, projection: (diagram: UpstreamDiagram) => T | Promise<T>): Promise<UpstreamProjection<T>>
  /** `project` over each source in order, in one round trip. */
  projectEach<T>(sources: readonly string[], projection: (diagram: UpstreamDiagram) => T | Promise<T>): Promise<Array<UpstreamProjection<T>>>
  /** `projectEach` for sources upstream must accept: a rejection throws,
   * naming the source. */
  projectAll<T>(sources: readonly string[], projection: (diagram: UpstreamDiagram) => T | Promise<T>): Promise<T[]>
  /** Plain JSON of the diagram DB's getters (titles, sections, tasks, axes,
   * commits, ...) for families without a dedicated projection above, or
   * undefined when Mermaid rejects the source. GitGraph's random commit ids
   * are masked so two parses of one source compare equal. */
  database(source: string): Promise<string | undefined>
  close(): void
}

const REPO = join(import.meta.dir, '..', '..', '..')
// Replies carry a sentinel so any stray upstream console output on stdout
// cannot be mistaken for a reply.
const REPLY = '\u0001am-upstream\u0001'


type UpstreamReply = UpstreamParse & { database?: string; results?: Array<UpstreamProjection<unknown>> }

export function startUpstreamMermaid(): UpstreamMermaid {
  const child = Bun.spawn({
    cmd: ['node', join(import.meta.dir, '..', 'children', 'upstream-mermaid', 'reference-worker.mjs'), REPLY],
    cwd: REPO,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'inherit',
  })
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  let buffered = ''
  // Requests are strictly serialized: one line out, one reply back.
  let queue: Promise<unknown> = Promise.resolve()

  async function readReply(): Promise<UpstreamReply> {
    for (;;) {
      const nl = buffered.indexOf('\n')
      if (nl >= 0) {
        const line = buffered.slice(0, nl)
        buffered = buffered.slice(nl + 1)
        if (line.startsWith(REPLY)) return JSON.parse(line.slice(REPLY.length)) as UpstreamReply
        continue
      }
      const { value, done } = await reader.read()
      if (done) throw new Error(`upstream Mermaid worker exited (code ${await child.exited})`)
      buffered += decoder.decode(value, { stream: true })
    }
  }

  function request(payload: unknown): Promise<UpstreamReply> {
    const next = queue.then(() => {
      child.stdin.write(`${JSON.stringify(payload)}\n`)
      child.stdin.flush()
      return readReply()
    })
    queue = next.catch(() => undefined)
    return next
  }

  async function projectEach<T>(sources: readonly string[], projection: (diagram: UpstreamDiagram) => T | Promise<T>): Promise<Array<UpstreamProjection<T>>> {
    const reply = await request({ sources, projection: projection.toString() })
    if (!reply.ok) throw new Error(`upstream Mermaid worker could not run the projection: ${reply.error}`)
    return reply.results as Array<UpstreamProjection<T>>
  }

  return {
    parse(source: string): Promise<UpstreamParse> {
      return request(source)
    },
    async accepts(source: string): Promise<boolean> {
      return (await request(source)).ok
    },
    async publicAccepts(source: string): Promise<boolean> {
      return (await request({ source, publicParse: true })).ok
    },
    async project<T>(source: string, projection: (diagram: UpstreamDiagram) => T | Promise<T>): Promise<UpstreamProjection<T>> {
      return (await projectEach([source], projection))[0]!
    },
    projectEach,
    async projectAll<T>(sources: readonly string[], projection: (diagram: UpstreamDiagram) => T | Promise<T>): Promise<T[]> {
      return (await projectEach(sources, projection)).map((reply, index) => {
        if (!reply.ok) throw new Error(`upstream Mermaid rejected ${JSON.stringify(sources[index])}: ${reply.error}`)
        return reply.value
      })
    },
    async database(source: string): Promise<string | undefined> {
      const reply = await request({ source })
      return reply.ok ? reply.database : undefined
    },
    close(): void {
      child.stdin.end()
      child.kill()
    },
  }
}
