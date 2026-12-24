import { VISIBLE_SHAFT } from '../shared/edge-label-geometry.ts'
import { markerTerminalDepth } from './bounds.ts'
import type { MarkerDescriptor } from './ir.ts'

/** Prepare once per resource bank, before visiting edges. A marker is measured
 * when a route first ends in it: families hold banks as module constants, and a
 * process draws with few of them. Paint colours do not
 * affect these unit-width supports; carrier widths are applied arithmetically.
 * The bank belongs to the lowering/request, never to a mutable route cache. */
export function prepareMarkerTerminals(markers: readonly MarkerDescriptor[]) {
  const resources = new Map(markers.map(marker => [marker.id, marker]))
  const measured = new Map<string, { start: number; end: number; fixed: boolean }>()
  const terminal = (id: string) => {
    let value = measured.get(id)
    if (!value) {
      const marker = resources.get(id)
      if (!marker) throw new Error(`Missing terminal marker ${id}`)
      measured.set(id, value = { start: markerTerminalDepth(marker, 'start'), end: markerTerminalDepth(marker, 'end'), fixed: marker.units === 'userSpaceOnUse' })
    }
    return value
  }
  return (id: string | undefined, width: number, position: 'start' | 'end'): number => {
    if (!id) return 0
    const depth = terminal(id)
    return depth[position] * (depth.fixed ? 1 : width) + VISIBLE_SHAFT
  }
}
