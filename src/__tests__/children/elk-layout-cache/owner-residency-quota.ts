import assert from 'node:assert/strict'
import { spyOn } from 'bun:test'
import type { ElkNode } from 'elkjs'
import * as solvers from '../../../elk-solver.ts'
let layouts = 0
let output = (input: ElkNode): ElkNode => ({ ...input, width: 1, height: 1 })
spyOn(solvers, 'elkSolver').mockReturnValue(input => { layouts++; return output(input) })
const { elkLayoutSync, clearElkLayoutCache } = await import('../../../elk-instance.ts')
// 'padding' is not an ELK field; it only lengthens the request's cache key.
const request = (id: string, padding = ''): ElkNode => ({ id, children: [], edges: [], padding } as ElkNode)
const solve = (id: string, padding?: string) => elkLayoutSync(request(id, padding))
const reset = () => { clearElkLayoutCache(); layouts = 0 }

// One output with a short key already exceeds the owner quota. Map
// contents must count even though JSON serialization would omit them.
output = input => ({ ...input, payload: new Map([['large', 'x'.repeat(2 * 1024 * 1024)]]) })
solve('oversized')
solve('oversized')
assert.equal(layouts, 2)

// Three individually admissible results exceed 8 MiB together. Reuse
// refreshes recency, while the least recently used result is evicted.
reset()
output = input => ({ ...input, payload: new Map([['large', 'x'.repeat(700 * 1024)]]) })
solve('first'); solve('second'); solve('third')
solve('second')
assert.equal(layouts, 3)
solve('first')
assert.equal(layouts, 4)

// Large input keys with tiny outputs still obey the original aggregate
// one-million-code-unit bound, independently of result residency.
reset()
output = input => ({ id: input.id, width: 1, height: 1 })
const padding = 'k'.repeat(300 * 1024)
for (let index = 0; index < 4; index++) solve('key-' + index, padding)
solve('key-3', padding)
assert.equal(layouts, 4)
solve('key-0', padding)
assert.equal(layouts, 5)

reset()
for (let index = 0; index < 65; index++) solve('entry-' + index)
solve('entry-64'); solve('entry-1')
assert.equal(layouts, 65)
solve('entry-0')
assert.equal(layouts, 66)
