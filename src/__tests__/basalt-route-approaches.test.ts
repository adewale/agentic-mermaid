import { expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import '../index.ts'
import * as obstacles from '../layout/passes/obstacle-routing.ts'
import { withRouteStageObserver } from '../basalt/graph/route/observation.ts'
import { repairRoutePostFreeze } from '../basalt/graph/route/post-freeze.ts'
import type { RouteStorage } from '../basalt/graph/route/model.ts'
import { graphLayout } from './helpers/placed-routes.ts'

// The public request lays these sources out as the old pipeline did through
// it (checked at the reference revision, eval/basalt/reference.ts); the
// deleted bare layoutGraphSync entry measured mermaid-3739 differently, where
// E arrived too steep and the repair paid 197 and 203.
test('actual inward source repair retains both3739 attempts, exact local work and zero-work source controls', () => {
  const attempts: Array<{ name: string; changed: number; work: number }> = []
  const inward = obstacles.repairInwardApproachGeometry, endpointRepairMoves = obstacles.endpointRepairMoves
  let failure: unknown, name = '', state: RouteStorage | undefined
  const spy = spyOn(obstacles, 'repairInwardApproachGeometry').mockImplementation((generic => {
    // Basalt's route stage reads nodes, edges and groups by slab index.
    const read = generic as unknown as obstacles.InwardApproachRead<number, number, number>
    if (!state) return inward(read)
    try {
      const lanes = state!.lanes, node = (id: string) => read.nodes.find(at => read.id(at) === id)
      // Actual private skip authority prevents the same real repair and all
      // of its trial payments, without substituting a structural bundle flag.
      let skippedWork = 0
      expect(inward({ ...read, skip: () => true, chargeWork: units => { skippedWork += units } })).toBe(0)
      expect(skippedWork).toBe(0)
      const ends = (edge: number) => [node(lanes.edges[edge]!.presentation.source), node(lanes.edges[edge]!.presentation.target)] as const
      const before = read.edges.map(edge => ({ points: read.points(edge), claim: lanes.edges[edge as number]!.presentation.routeCertificate, steep: read.steep(edge, read.points(edge), ...ends(edge as number)) }))
      const moves = { ...endpointRepairMoves }
      let work = 0
      const changed = inward({ ...read, chargeWork: units => { work += units } })
      attempts.push({ name, changed, work })
      const altered = read.edges.filter((edge, at) => JSON.stringify(read.points(edge)) !== JSON.stringify(before[at]!.points)) as number[]
      if (name === 'mermaid-3739') {
        expect(changed).toBe(1)
        // The attempts order their edges differently, so a refused trial stops
        // at a different peer. A seat behind its own end is refused before
        // its trial is paid for.
        expect(work).toBe([465, 463][attempts.filter(row => row.name === name).length - 1]!)
        expect(altered).toHaveLength(1)
        const edge = altered[0]!, [source, target] = ends(edge), presentation = lanes.edges[edge]!.presentation
        expect([presentation.source, presentation.target]).toEqual(['E', 'B'])
        // E's arrival at the circle B reaches it from beyond its far face: a
        // wrap, not a too-steep end.
        expect(before[edge]!.steep).toBe(0)
        expect(read.steep(edge, read.points(edge), source, target)).toBe(0)
        expect(read.invalid(edge, undefined, source, target)).toBe(0)
        expect(presentation.routeCertificate).not.toBe(before[edge]!.claim)
        expect(endpointRepairMoves.tooSteep - moves.tooSteep).toBe(0)
        expect(endpointRepairMoves.broken - moves.broken).toBe(0)
        expect(endpointRepairMoves.wrapped - moves.wrapped).toBe(1)
      } else {
        expect(changed).toBe(0); expect(work).toBe(0); expect(altered).toEqual([])
      }
      return changed
    } catch (error) { failure ??= error; return 0 }
  }) as typeof inward)
  try {
    for (const fixture of ['mermaid-3739', 'pele-110', 'mermaid-3430']) {
      name = fixture
      const text = readFileSync(new URL(`../../eval/layout-compare/fixtures/${fixture}.mmd`, import.meta.url), 'utf8')
      withRouteStageObserver((pass, observed) => {
        if (pass !== 'applyRouteContracts') return
        // The obstacle reroute and marker repair precede the inward repair.
        const frame = observed.checkpoint()
        state = observed
        try { repairRoutePostFreeze(observed) } finally { observed.rollback(frame); state = undefined }
      }, () => graphLayout(text, {}, text.includes('stateDiagram') ? 'state' : 'flowchart'))
    }
  } finally { spy.mockRestore() }
  if (failure) throw failure
  expect(attempts.filter(row => row.name === 'mermaid-3739')).toHaveLength(2)
  expect(attempts).toHaveLength(4)
})
