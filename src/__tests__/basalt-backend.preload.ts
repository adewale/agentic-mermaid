// The unit run's graph-kit selection (render-options-snapshot.ts), loaded by
// fc-seed.preload.ts in every run:
//   AM_TEST_BACKEND=default  (or unset) Basalt serves the families the shipped entries
//                            load (basalt/graph-kit.ts).
//   AM_TEST_BACKEND=basalt   Basalt serves those not cut over too
//                            (basalt/graph-kit-pending.ts; the unit-basalt job).
//   AM_TEST_BACKEND=current  the current pipeline serves every family but
//                            Flowchart and State, which have only Basalt's
//                            layout (decision 71), for comparing a failure
//                            with it.
// A request Basalt declines takes the current pipeline, as do the other
// families and ASCII. A scope a test opens itself (`withBasaltPublicSvg`, a
// probe renderer, the async native selection) still wins, and `onOriginalPath`
// selects the current pipeline.
//
// A process a test spawns makes the same selection when it loads
// fc-seed.preload.ts; other child processes (the CLI, MCP servers, examples)
// make the shipped default.
import { createRequire } from 'node:module'
import { basaltGraphKitSelected, installStagedGraphicalRenderer, selectBasaltGraphKit } from '../render-options-snapshot.ts'
import { type BasaltFamily, basaltFamily, basaltServes, installBasaltFamily } from '../basalt/families/installed.ts'
import { installStagedGraphLayout, type StagedGraphLayout, stagedGraphLayout } from '../basalt/scene/selection.ts'
import type { PositionedDiagram } from '../types.ts'

class BasaltStandInError extends Error {
  override name = 'BasaltStandInError'
  constructor(slot: string) { super(`basalt/graph-kit.ts is loaded but installed nothing for ${slot}`) }
}

const backend = process.env.AM_TEST_BACKEND
if (backend !== undefined && backend !== 'current' && backend !== 'default' && backend !== 'basalt') {
  throw new Error(`AM_TEST_BACKEND must be 'current', 'default', 'basalt' or unset, got: ${JSON.stringify(backend)}`)
}

// The synchronous entries install Basalt when a test loads them. A test that
// renders through a lower module gets the same, loaded on first use so the
// preload adds no render modules to a test's graph. Loading
// basalt/graph-kit.ts installs the real family layouts and Scene adapter in
// place of these, and its staged writers after this one, which declines.
const pending = backend === 'basalt', require = createRequire(import.meta.url)
const load = () => { require('../basalt/graph-kit.ts'); if (pending) require('../basalt/graph-kit-pending.ts') }
// A stand-in fills a slot only while it is empty: a file that imports the
// preload as a module may have loaded the real kit first. One still in place
// after loading has nothing to hand over to, and says so.
const installedAfterLoad = <T>(standIn: T, installed: () => T | undefined, slot: string): T => {
  load()
  const real = installed()
  if (!real || real === standIn) throw new BasaltStandInError(slot)
  return real
}
const installed = (id: Parameters<typeof basaltFamily>[0]): boolean => { try { basaltFamily(id); return true } catch { return false } }
const installStandIn = (id: Parameters<typeof basaltFamily>[0]): void => {
  if (installed(id)) return
  const standIn: BasaltFamily<PositionedDiagram> = { layout: ctx => installedAfterLoad(standIn, () => basaltFamily<PositionedDiagram>(id), id).layout(ctx) }
  installBasaltFamily(id, standIn)
}
// Flowchart and State have no current pipeline: in every selection their
// layout hook is Basalt's.
for (const id of ['flowchart', 'state'] as const) installStandIn(id)

if (backend === 'current') selectBasaltGraphKit('current')
else {
  installStagedGraphicalRenderer(() => { load(); return undefined })
  if (!stagedGraphLayout()) {
    const standIn: StagedGraphLayout = (request, source) => installedAfterLoad(standIn, stagedGraphLayout, 'the Scene adapter')(request, source)
    installStagedGraphLayout(standIn, basaltGraphKitSelected)
  }
  for (const id of ['agentflow', 'architecture', 'c4', 'class', 'usecase', 'swimlane', ...(pending ? ['er'] as const : [])] as const) {
    if (!basaltServes(id)) installStandIn(id)
  }
}
