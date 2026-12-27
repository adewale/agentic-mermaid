// The pipelines a gate here can render a checkout through, and which one
// actually did.
//
//   default   what ships: the checkout as a package entry leaves it.
//   current   the pipeline Basalt replaced, in a checkout old enough to have
//             it (the reference checkout, reference.ts). This checkout has
//             none, so the name is refused for it.
//   basalt    all ten graph-kit families on Basalt: the default, plus,
//             in a checkout older than ER's cutover, the families no entry
//             loads (src/basalt/graph-kit-pending.ts).
//
// A gate that compares two of them asks `servedByBasalt` which pipeline drew
// each side, because the name does not say: a comparison whose two sides ran
// one pipeline finds nothing and looks like a pass.
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

export const PIPELINES = ['default', 'current', 'basalt'] as const
export type PipelineName = typeof PIPELINES[number]

/** The families Basalt draws. */
export const GRAPH_KIT = ['flowchart', 'state', 'agentflow', 'usecase', 'swimlane', 'c4', 'block', 'er', 'class', 'architecture']

export class PipelineError extends Error {}

export function pipelineNamed(value: string): PipelineName {
  if (!(PIPELINES as readonly string[]).includes(value)) throw new PipelineError(`Unknown pipeline ${JSON.stringify(value)}: one of ${PIPELINES.join(', ')}`)
  return value as PipelineName
}

export interface Pipelines {
  /** Put the process on a pipeline, for renders until the next call. */
  select(name: PipelineName): void
  /** Whether Basalt laid out or wrote anything during `run`, under whatever
   * selection or private scope is open. */
  servedByBasalt(run: () => unknown): boolean
}

/** The pipelines of a checkout. `all` also loads the families no entry loads,
 * which `basalt` needs; without it `default` is exactly what ships. */
export async function pipelinesOf(root: string, all: boolean): Promise<Pipelines> {
  const at = (path: string) => resolve(root, 'src', path)
  // An older checkout may lack any of these modules.
  const optional = async (path: string) => existsSync(at(path)) ? await import(at(path)) : undefined
  await import(at('index.ts'))
  const snapshot = await optional('render-options-snapshot.ts'), installed = await optional('basalt/families/installed.ts'), scene = await optional('basalt/scene/selection.ts')
  const shipped = snapshot?.basaltGraphKitSelection?.() as string | undefined
  if (all) {
    await optional('basalt/graph-kit.ts')
    await optional('basalt/graph-kit-pending.ts')
  }
  return {
    select(name) {
      if (name === 'basalt' && !all) throw new PipelineError('The basalt pipeline was not loaded')
      if (name === 'default' && all && existsSync(at('basalt/graph-kit-pending.ts'))) throw new PipelineError('The families no entry loads are installed: this process is not the shipped default')
      if (shipped === undefined) {
        // Without the graph-kit switch, a checkout is older than the kit or
        // has nothing else.
        const kit = existsSync(at('basalt/graph-kit.ts'))
        if (name === 'basalt' && !kit) throw new PipelineError(`${root} is older than the graph kit`)
        if (name === 'current' && kit) throw new PipelineError(`${root} has no current pipeline, only Basalt: capture the baseline from an older checkout (reference.ts)`)
        return
      }
      const wanted = name === 'default' ? shipped : name === 'basalt' ? 'kit' : 'current'
      snapshot.selectBasaltGraphKit(wanted)
      if (snapshot.basaltGraphKitSelection() !== wanted) throw new PipelineError(`The graph-kit switch did not take ${wanted}`)
    },
    servedByBasalt(run) {
      let served = false
      // Basalt declines with undefined; a refusal it throws is its own output.
      const asked = <T>(ask: () => T): T => {
        try { const value = ask(); if (value !== undefined) served = true; return value } catch (error) { served = true; throw error }
      }
      const restore: Array<() => void> = []
      if (installed) for (const id of GRAPH_KIT) {
        let family: { layout: (context: unknown) => unknown }
        try { family = installed.basaltFamily(id) } catch { continue }
        installed.installBasaltFamily(id, { ...family, layout: (context: unknown) => asked(() => family.layout(context)) })
        restore.push(() => installed.installBasaltFamily(id, family))
      }
      const writer = snapshot?.stagedGraphicalRenderer?.(), layout = scene?.stagedGraphLayout?.()
      const watched = (...args: unknown[]) => asked(() => layout(...args))
      // An older checkout's installer also takes when the layout serves, which
      // cannot be read back to restore: use its private scope there.
      const scope = layout && scene.withStagedGraphLayout as undefined | ((layout: unknown, run: () => unknown) => unknown)
      if (layout && !scope) {
        scene.installStagedGraphLayout(watched)
        restore.push(() => scene.installStagedGraphLayout(layout))
      }
      const positioned = () => scope ? scope(watched, run) : run()
      try {
        if (writer) snapshot.withStagedGraphicalRenderer((...args: unknown[]) => asked(() => writer(...args)), positioned)
        else positioned()
      } finally { for (const undo of restore) undo() }
      return served
    },
  }
}

/** Fail unless Basalt served `run` exactly when it should have. Call it inside
 * any private scope the arm opens: an inner scope hides an outer one's marks. */
export function assertArm({ servedByBasalt }: Pipelines, arm: string, pipeline: 'current' | 'basalt', run: () => unknown): void {
  const served = servedByBasalt(run) ? 'basalt' : 'current'
  if (served !== pipeline) throw new PipelineError(`${arm} ran the ${served} pipeline, not ${pipeline}: both arms ran the same pipeline`)
}
