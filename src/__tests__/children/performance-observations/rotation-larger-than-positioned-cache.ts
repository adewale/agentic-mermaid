import { cachedPositioned, retainPositioned } from '../../../experimental/position-cache.ts'
import type { PositionedDiagram } from '../../../types.ts'
const family = {}
const use = (key: string) => {
  if (cachedPositioned(family, key)) return 1
  const positioned: PositionedDiagram & { label: string } = { width: 1, height: 1, label: key + 'x'.repeat(key.startsWith('heavy') ? 1_000_000 : key.startsWith('light') ? 40_000 : 0) }
  retainPositioned(family, key, { positioned })
  return 0
}
const pass = (keys: string[]) => keys.reduce((hits, key) => hits + use(key), 0)
const keys = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => prefix + index)
// A few heavy layouts fill the weight budget; medium ones fit only by displacing them.
const mixed = [...keys('heavy-', 12), ...keys('light-', 100)]
const mixedPasses = [pass(mixed), pass(mixed), pass(mixed)]
// A larger rotation then replaces that working set.
const rotation = keys('rotation-', 200)
const rotationPasses = Array.from({ length: 6 }, () => pass(rotation))
// Render then verify of new text while the cache is saturated.
use('fresh')
const immediate = cachedPositioned(family, 'fresh') !== undefined
const afterImmediate = pass(rotation)
// New text reused after other layouts were stored joins the cache.
use('working'); use('other'); const reused = use('working')
for (const key of keys('later-', 5)) use(key)
console.log(JSON.stringify({ mixedPasses, rotationPasses, immediate, afterImmediate, reused, working: use('working'), other: use('other') }))
