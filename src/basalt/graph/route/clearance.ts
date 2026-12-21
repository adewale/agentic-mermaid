import type { ClearanceBoxRead } from '../../../route-clearance.ts'
import { readRouteLaneInputs } from './model.ts'

/** Source order and local handles only. Each obstacle field comes directly
 * from the current authenticated slab column; no clearance boxes are stored. */
export function createRouteClearanceRead(storage: unknown): ClearanceBoxRead<number> {
  const input = readRouteLaneInputs(storage), count = input.nodes.length
  const boxes = input.nodes.map((_, at) => at)
  const groups = (values: readonly number[]): void => { for (const at of values) { boxes.push(count + at); groups(input.groups[at]!.children) } }
  groups(input.groupRoots)
  const row = (at: number) => at < count ? input.nodes[at]!.box : input.groups[at - count]!.box
  return Object.freeze({ boxes: Object.freeze(boxes),
    id: (at: number) => at < count ? input.nodes[at]!.source.id : input.groups[at - count]!.id,
    group: (at: number) => at < count ? undefined : true,
    x: (at: number) => input.geometry.boxes.x[row(at)]!, y: (at: number) => input.geometry.boxes.y[row(at)]!,
    width: (at: number) => input.geometry.boxes.width[row(at)]!, height: (at: number) => input.geometry.boxes.height[row(at)]!,
  })
}
