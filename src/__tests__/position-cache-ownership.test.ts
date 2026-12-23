import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { WeightedLru } from '../experimental/weighted-lru.ts'
import { useTestChildren } from './helpers/test-child.ts'

const runChild = useTestChildren(20_000)
// Each case runs in a fresh process so module-level caches start empty.
const program = (name: string): string => join(import.meta.dir, 'children', 'position-cache-ownership', name)

test('flat final owners share original drawing and finished-output retention without layout materialization', async () => {
  const child = await runChild(process.execPath, [program('flat-final-drawing-owner.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('copied direct-drawing snapshots skip drawing and certification replay without exposing cached geometry', async () => {
  const child = await runChild(process.execPath, [program('copied-snapshots-skip-replay.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_ELK_CACHE: '1' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('private cache copies preserve text custody without trusting mutable measurement aliases', async () => {
  const child = await runChild(process.execPath, [program('private-copies-preserve-text-custody.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

// The cache freezes a finished graph to share it. Freezing must stop at the
// graph's own objects: the authored MermaidGraph, and the caller holding it,
// keep their rich-text label readings mutable after a cached layout.
test('caching a finished graph freezes nothing the authored graph owns', async () => {
  const child = await runChild(process.execPath, [program('cached-graph-leaves-authored-text-mutable.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('private text reuse preserves every frozen descendant alias independent of traversal order', async () => {
  const child = await runChild(process.execPath, [program('private-text-reuse-preserves-aliases.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('a pass-through built-in Pie producer observes the same text aliases cold and warm', async () => {
  const child = await runChild(process.execPath, [program('pie-producer-sees-same-aliases-cold-and-warm.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_ELK_CACHE: '1' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('constructor text custody excludes mutable, accessor and function descendants', async () => {
  const child = await runChild(process.execPath, [program('constructor-text-custody-exclusions.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('releasing weight keeps the same LRU entry and cannot discount a replacement', () => {
  const removed: string[] = []
  const cache = new WeightedLru<string, object>(2, 10, key => removed.push(key))
  const oldest = {}
  cache.set('a', oldest, 7)
  cache.set('b', {}, 3)
  const visits: string[] = []
  expect(cache.decreaseFirstWeight(key => {
    if (visits.length === 2) throw new Error('the live scan revisited a refreshed entry')
    visits.push(key)
    cache.get(key)
    return undefined
  })).toBe(false)
  expect(visits).toEqual(['a', 'b'])
  for (const invalid of [undefined, NaN, Infinity, -1, 7, 8]) {
    expect(cache.decreaseFirstWeight(() => invalid)).toBe(false)
  }
  expect(cache.canFit('b', 4)).toBe(false)
  expect(cache.decreaseFirstWeight(() => 4)).toBe(true)
  expect(cache.size).toBe(2)
  expect(cache.peek('a')).toBe(oldest)
  expect(cache.canFit('b', 6)).toBe(true)
  expect(cache.canFit('b', 7)).toBe(false)
  expect(removed).toEqual([])
  cache.set('c', {}, 2)
  expect(removed).toEqual(['a'])

  const replacement = {}
  expect(cache.decreaseFirstWeight(key => {
    cache.set(key, replacement, 8)
    return 0
  })).toBe(false)
  expect(cache.peek('b')).toBe(replacement)
  expect(cache.canFit('c', 3)).toBe(false)
  expect(removed).toEqual(['a', 'b'])
})

test('a repeated drawing keeps its finished output when the drawing tier is full', async () => {
  const child = await runChild('node', [program('repeated-drawing-keeps-finished-output.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('a held render request cannot pin evicted private geometry through a drawing proof', async () => {
  const child = await runChild('node', ['--expose-gc', program('held-request-cannot-pin-evicted-geometry.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('direct-drawing admission retains only certified artifacts without burdening fresh or public layouts', async () => {
  const child = await runChild(process.execPath, [program('drawing-admission-retains-certified-artifacts.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('drawing pressure preserves geometry and cyclic admission avoids repeated artifact walks', async () => {
  const child = await runChild(process.execPath, [program('drawing-pressure-preserves-geometry.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('the drawing tier retains compact certificates without construction geometry', async () => {
  const child = await runChild(process.execPath, [program('drawing-tier-retains-compact-certificates.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('an interleaved drawing working set replaces stale drawings without adjacent repeats', async () => {
  const child = await runChild(process.execPath, [program('interleaved-drawing-working-set.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('repeated private direct drawings preserve receipts, policy and final security with bounded derived retention', async () => {
  const child = await runChild(process.execPath, [program('repeated-private-drawings-preserve-receipts.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_ELK_CACHE: '1' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
}, 30_000)

test('a producer changed between drawing and certification cannot publish a retained artifact', async () => {
  const child = await runChild(process.execPath, [program('changed-producer-cannot-publish-artifact.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_ELK_CACHE: '1' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
}, 30_000)


test('family ownership follows constructed identities and backend ownership follows successful original enrollment', async () => {
  for (const mode of ['original', 'changed-before-enrollment', 'failed-enrollment', 'family']) {
    const child = await runChild(process.execPath, [program('enrollment-ownership.ts'), mode], { cwd: `${import.meta.dir}/../..` })
    expect(child.stderr).toBe('')
    expect(child.status).toBe(0)
    expect(child.stdout).toContain('immutable enrollment proof passed')
  }
})

for (const family of ['flowchart', 'state'] as const) {
  for (const backend of ['elk', ...(family === 'flowchart' ? ['long-link'] : [])]) test(`${backend} ${family} geometry stays isolated across private/public/PNG order and replacement hooks`, async () => {
    const child = await runChild(process.execPath, [program('geometry-isolated-across-render-order.ts'), family, backend], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_ELK_CACHE: '1' } })
    expect(child.stderr).toBe('')
    expect(child.status).toBe(0)
  }, 30_000)
}

test('direct cached rendering stays isolated from public geometry and replacement projectors', async () => {
  const child = await runChild(process.execPath, [program('cached-rendering-isolated-from-public-geometry.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_ELK_CACHE: '1' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
}, 30_000)

test('Architecture cached rings stay isolated from mutable public layouts across radius changes', async () => {
  const child = await runChild(process.execPath, [program('architecture-rings-isolated-from-public-layouts.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_ELK_CACHE: '1' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
}, 30_000)

test.each([process.execPath, 'node'])('private cache copies preserve intrinsic built-in object kinds independently of prototypes and ignore collection overrides (%s)', async runtime => {
  const child = await runChild(runtime, [program('private-copies-preserve-intrinsic-kinds.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test.each([process.execPath, 'node'])('direct-drawing snapshots capture getters once and reject later uncloneable values (%s)', async runtime => {
  const child = await runChild(runtime, [program('snapshots-capture-getters-once.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test.each([process.execPath, 'node'])('direct-drawing admission precedes custody reflection and custody cannot coalesce captured aliases (%s)', async runtime => {
  const child = await runChild(runtime, [program('admission-precedes-custody-reflection.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test.each([process.execPath, 'node'])('direct-drawing snapshots retain mutable descriptors, sparse arrays and own prototype-named aliases (%s)', async runtime => {
  const child = await runChild(runtime, [program('snapshots-retain-descriptors-and-sparse-arrays.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})


test('private Pie ownership survives public mutation, replacement producers and immutable metrics', async () => {
  const child = await runChild(process.execPath, [program('private-pie-ownership.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_ELK_CACHE: '1' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})


test.each([process.execPath, 'node'])('unrelated built-in object and accessor siblings preserve independent prepared-text custody (%s)', async runtime => {
  const child = await runChild(runtime, [program('accessor-siblings-keep-independent-custody.ts')], { cwd: `${import.meta.dir}/../..` })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
})

test('copied-family SVG reuse survives PNG and resolved Scene consumers', async () => {
  const child = await runChild(process.execPath, [program('copied-family-svg-reuse.ts')], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, AGENTIC_MERMAID_SCENE_ASSERTIONS: '0', AGENTIC_MERMAID_ELK_CACHE: '1' } })
  expect(child.stderr).toBe('')
  expect(child.status).toBe(0)
}, 30_000)
