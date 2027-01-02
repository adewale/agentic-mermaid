// The Scene limit table, open to change, for a process that asks what a
// renderer does at another limit. Call it before the renderer is loaded.
import type { SCENE_VALIDATION_LIMITS } from '../../scene/scene-validation-core.ts'

export type SceneLimits = Record<keyof typeof SCENE_VALIDATION_LIMITS, number>
const HOOK = '__openSceneLimits', FROZEN = 'SCENE_VALIDATION_LIMITS = Object.freeze({'

/** Load the renderer with its table left open. It throws when the table is not
 * where it was, when a module of the renderer copies a limit as it loads (a
 * later change would not reach the copy), and when a limit that does not exist
 * is set. */
export async function openSceneLimits(): Promise<SceneLimits> {
  let loaded = false
  Object.assign(globalThis, { [HOOK]: (table: Record<string, number>) => new Proxy(table, {
    get(limits, name) {
      if (!loaded) throw new Error(`The renderer copies ${String(name)} when it loads: read SCENE_VALIDATION_LIMITS.${String(name)} where it is used`)
      return limits[name as string]
    },
    set(limits, name, value: number) {
      if (!Object.hasOwn(limits, name)) throw new Error(`${String(name)} is not in the Scene limit table`)
      limits[name as string] = value
      return true
    },
  }) })
  Bun.plugin({ name: 'open-scene-limits', setup: build => { build.onLoad({ filter: /scene-validation-core\.ts$/ }, async ({ path }) => {
    const source = await Bun.file(path).text(), contents = source.replace(FROZEN, `SCENE_VALIDATION_LIMITS = globalThis.${HOOK}({`)
    if (contents === source) throw new Error('The Scene limit table is not where it was')
    return { contents, loader: 'ts' }
  }) } })
  const core = await import('../../scene/scene-validation-core.ts')
  await import('../../index.ts')
  await import('../../agent/index.ts')
  loaded = true
  return core.SCENE_VALIDATION_LIMITS
}
