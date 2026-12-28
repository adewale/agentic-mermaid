import { describe, expect, test } from 'bun:test'
import { renderErrorOrigin } from '../agent/error-origin.ts'
import { getFamily, replaceFamilyForTest } from '../agent/families.ts'
import { verifyMermaid } from '../agent/index.ts'
import { basaltFamily, basaltLayout, type BasaltFamilyId } from '../basalt/families/installed.ts'
import { edgeMarker } from '../basalt/paint/markers.ts'
import type { GraphEdgeDrawingMetadata } from '../scene/drawing.ts'
import type { ResolvedRenderStyle } from '../styles.ts'

// A Basalt invariant that does not hold is the engine's defect, never the
// author's (decision 94(6), R46-1): the error-origin rule attributes it to the
// engine, so verify reports INTERNAL_ERROR rather than RENDER_FAILED.
describe('Basalt invariant failures', () => {
  const missing = 'missing' as BasaltFamilyId
  test.each([
    ['a family layout no entry installed', () => basaltFamily(missing)],
    ['a marker resource never declared', () => edgeMarker({ resources: [], byId: new Map(), backoffs: new Map() }, {} as GraphEdgeDrawingMetadata, 0, 'end', { edgeStrokeColor: '#333333' } as ResolvedRenderStyle)],
  ] as const)('%s is attributed to the engine', (_, fail) => {
    let thrown: unknown
    try { fail() } catch (error) { thrown = error }
    expect(thrown).toBeInstanceOf(Error)
    expect(renderErrorOrigin(thrown)).toBe('engine')
  })

  test('verify reports one met while laying out as INTERNAL_ERROR', () => {
    const flowchart = getFamily('flowchart')!
    const restore = replaceFamilyForTest('flowchart', { ...flowchart, layout: context => context.source.text.includes('BasaltDefect') ? basaltLayout(missing, context) : flowchart.layout!(context) })
    try {
      const failures = verifyMermaid('flowchart LR\n  BasaltDefect --> B').warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR')
      expect(failures).toEqual([{ code: 'INTERNAL_ERROR', reason: expect.stringContaining('No Basalt layout is loaded for missing'), defaultRender: 'fails' }])
    } finally {
      restore()
    }
  })
})
