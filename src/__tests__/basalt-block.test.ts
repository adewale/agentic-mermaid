import { expect, test } from 'bun:test'
import { realDiagrams } from '../../eval/quality/real-diagrams.ts'
import type { FamilyLayoutContext } from '../agent/family-registry.ts'
import { layoutBasaltBlock, positionedBlockView } from '../basalt/families/block/positioned.ts'
import { renderMermaidSVG } from '../index.ts'
import { effectiveFamilyLayoutContext } from '../layout/family-layout-context.ts'
import { withStagedGraphicalRenderer } from '../render-options-snapshot.ts'
import { BLOCK_SVG_HOOKS } from '../svg-family-hooks/block.ts'
import { onOriginalPath } from './helpers/original-path.ts'

// Until the public path switches, Basalt's Block layout (grid placement and
// routing on the slab through the placed-graph kit) must place what the
// original places, from the same request. A fix made to one copy and not the
// other fails here.
test('Basalt Block layout equals the original on every real Block diagram, default and tufte', async () => {
  const diagrams = (await realDiagrams()).filter(row => row.family === 'block')
  expect(diagrams.length).toBeGreaterThan(0)
  for (const options of [{}, { style: 'look:tufte' }]) for (const row of diagrams) {
    let context: FamilyLayoutContext | undefined
    withStagedGraphicalRenderer(request => { context ??= effectiveFamilyLayoutContext(request); return undefined }, () => renderMermaidSVG(row.source, options))
    expect(context, row.id).toBeDefined()
    // Basalt measures no text for a space, which draws none.
    const read = (view: ReturnType<typeof positionedBlockView>) => ({ ...view, nodes: view.nodes.map(node => node.block.type === 'space' ? { ...node, label: undefined } : node) })
    expect(read(positionedBlockView(layoutBasaltBlock(context!))), row.id).toEqual(read(onOriginalPath(() => BLOCK_SVG_HOOKS.layout(context!)).positioned as ReturnType<typeof positionedBlockView>))
  }
})
