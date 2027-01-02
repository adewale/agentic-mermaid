// Installs Basalt for the unit run, loaded by fc-seed.preload.ts in every run,
// so a test that renders through a lower module than an entry draws the ten
// graph-kit families as every shipped entry does (basalt/graph-kit.ts).
//
// A process a test spawns gets the same when it loads fc-seed.preload.ts;
// other child processes (the CLI, MCP servers, examples) load an entry.
import { createRequire } from 'node:module'
import { installStagedGraphicalRenderer } from '../render-options-snapshot.ts'
import { type BasaltFamily, type BasaltFamilyId, basaltFamily, installBasaltFamily } from '../basalt/families/installed.ts'
import { installStagedGraphLayout, type StagedGraphLayout, stagedGraphLayout } from '../basalt/scene/selection.ts'
import type { PositionedDiagram } from '../types.ts'

// The run has one mode. A name for a removed one, taken silently, would report
// the default run as that mode's pass.
if (process.env.AM_TEST_BACKEND !== undefined) throw new Error(`AM_TEST_BACKEND is set (${JSON.stringify(process.env.AM_TEST_BACKEND)}), but the unit suite has only one mode now: unset it`)

class BasaltStandInError extends Error {
  override name = 'BasaltStandInError'
  constructor(slot: string) { super(`basalt/graph-kit.ts is loaded but installed nothing for ${slot}`) }
}

// The synchronous entries install Basalt when a test loads them. A test that
// renders through a lower module gets the same, loaded on first use so the
// preload adds no render modules to a test's graph. Loading
// basalt/graph-kit.ts installs the real family layouts, drawings and Scene
// adapter in place of these, and its staged writers after this one, which
// declines. The dispatch asks a writer only for its own families, so this one
// stands in for the families graph-kit's writers draw.
const require = createRequire(import.meta.url)
const load = () => { require('../basalt/graph-kit.ts') }
// A stand-in fills a slot only while it is empty: a file that imports the
// preload as a module may have loaded the real kit first. One still in place
// after loading has nothing to hand over to, and says so.
const installedAfterLoad = <T>(standIn: T, installed: () => T | undefined, slot: string): T => {
  load()
  const real = installed()
  if (!real || real === standIn) throw new BasaltStandInError(slot)
  return real
}
const loaded = (id: BasaltFamilyId): boolean => { try { basaltFamily(id); return true } catch { return false } }
for (const id of ['agentflow', 'architecture', 'c4', 'class', 'er', 'flowchart', 'state', 'usecase', 'swimlane'] as const) {
  if (loaded(id)) continue
  const real = () => installedAfterLoad(standIn, () => basaltFamily<PositionedDiagram>(id), id)
  const standIn: BasaltFamily<PositionedDiagram> = { layout: ctx => real().layout(ctx), draw: (marks, ctx) => real().draw!(marks, ctx) }
  installBasaltFamily(id, standIn)
}
installStagedGraphicalRenderer({ eligible: () => { load(); return false }, prepare: () => undefined, draw: () => { throw new BasaltStandInError('a staged writer') } }, ['flowchart', 'state', 'agentflow', 'swimlane'])
if (!stagedGraphLayout()) {
  const standIn: StagedGraphLayout = (request, source) => installedAfterLoad(standIn, stagedGraphLayout, 'the Scene adapter')(request, source)
  installStagedGraphLayout(standIn)
}
