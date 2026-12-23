/** Architecture arrangement stages after placement: `align row|column`,
 * side-port constraints with level packing, group frames and their titles.
 * Moved from the original family layout (src/architecture/layout.ts), which
 * keeps its copy until the public path switches to Basalt. */
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import { compareCodePointStrings } from '../../../shared/deterministic-order.ts'
import { rectangleFromSize, rectangleFromEdges, type Rectangle } from '../../../shared/rectangle.ts'
import type { ArchitectureChildRef, ArchitectureDiagram, ArchitectureEndpoint, ArchitectureGroup, ArchitectureService, PositionedArchitectureGroup, PositionedArchitectureJunction, PositionedArchitectureService } from '../../../architecture/types.ts'
import { EDGE_LABEL_PADDING, GROUP_EDGE_PAD, type LayoutGroup, unitRectangle } from './shared.ts'
import { ROUTE_CLEARANCE, ROUTE_EPSILON, architectureHeaderObstacles, groupsEdgeEntersOrLeaves, rectAnchor, titleClearX } from './route.ts'

type AlignableArchitectureItem = PositionedArchitectureService | PositionedArchitectureJunction

export function applyArchitectureAlignments(
  diagram: ArchitectureDiagram,
  services: PositionedArchitectureService[],
  junctions: PositionedArchitectureJunction[],
  spacing: number,
): void {
  const byId = new Map<string, AlignableArchitectureItem>()
  for (const service of services) byId.set(service.id, service)
  for (const junction of junctions) byId.set(junction.id, junction)

  const rowConstrained = new Set(
    diagram.alignments.filter(alignment => alignment.axis === 'row').flatMap(alignment => alignment.members),
  )

  // Fixed-axis requests are declarative. Seed row lanes first, then project
  // columns; complete component normalization below preserves intersections.
  const orderedAlignments = [
    ...diagram.alignments.filter(alignment => alignment.axis === 'row'),
    ...diagram.alignments.filter(alignment => alignment.axis === 'column'),
  ]
  for (const alignment of orderedAlignments) {
    const members = alignment.members
      .map(id => byId.get(id))
      .filter((item): item is AlignableArchitectureItem => item !== undefined)
    if (members.length < 2) continue // parser validation makes this defensive

    if (alignment.axis === 'row') {
      const centerY = Math.min(...members.map(item => item.y + item.height / 2))
      let cursor = Math.min(...members.map(item => item.x))
      for (const item of members) {
        item.x = cursor
        item.y = centerY - item.height / 2
        cursor += item.width + spacing
      }
    } else {
      const centerX = Math.min(...members.map(item => item.x + item.width / 2))
      const mayPackY = members.every(item => !rowConstrained.has(item.id))
      let cursor = Math.min(...members.map(item => item.y))
      for (const item of members) {
        item.x = centerX - item.width / 2
        if (mayPackY) {
          item.y = cursor
          cursor += item.height + spacing
        }
      }
    }
  }

  // A column assignment can pull neighboring members of an already-aligned
  // row back into each other. Re-pack rows by translating the member's whole
  // column component, preserving both constraints instead of letting the last
  // directive win. Unconstrained members are singleton components.
  const parent = new Map<string, string>()
  const find = (id: string): string => {
    const p = parent.get(id) ?? id
    if (p === id) { parent.set(id, id); return id }
    const root = find(p)
    parent.set(id, root)
    return root
  }
  const union = (a: string, b: string): void => {
    const ra = find(a), rb = find(b)
    if (ra !== rb) parent.set(rb, ra)
  }
  for (const alignment of diagram.alignments) {
    if (alignment.axis !== 'column') continue
    for (let i = 1; i < alignment.members.length; i++) union(alignment.members[0]!, alignment.members[i]!)
  }

  // Collapsing a stack into a row can land on an unrelated item that occupied
  // the row's original middle rank. Move that obstacle's whole row component
  // below the aligned lane. This preserves any other row/column constraints
  // while guaranteeing the hint never hides a sibling (the db2/MCP case).
  const rowParent = new Map<string, string>()
  const rowFind = (id: string): string => {
    const p = rowParent.get(id) ?? id
    if (p === id) { rowParent.set(id, id); return id }
    const root = rowFind(p)
    rowParent.set(id, root)
    return root
  }
  const rowUnion = (a: string, b: string): void => {
    const ra = rowFind(a), rb = rowFind(b)
    if (ra !== rb) rowParent.set(rb, ra)
  }
  for (const alignment of diagram.alignments) {
    if (alignment.axis !== 'row') continue
    for (let i = 1; i < alignment.members.length; i++) rowUnion(alignment.members[0]!, alignment.members[i]!)
  }
  if (diagram.alignments.length) {
    // Distinct items cannot share both authored center coordinates. Reject
    // this contradiction instead of repeatedly separating one requested axis.
    const centers = new Map<string, Map<string, string>>()
    for (const item of byId.values()) {
      const row = rowFind(item.id), column = find(item.id)
      let columns = centers.get(row)
      if (!columns) { columns = new Map(); centers.set(row, columns) }
      const previous = columns.get(column)
      if (previous !== undefined) throw new LayoutCertificationError([{ strategy: 'architecture-alignments', violations: [`incompatible row and column constraints tie distinct items ${previous} and ${item.id}`] }])
      columns.set(column, item.id)
    }
  }
  // Overlapping directives denote one fixed-axis component. Sequential
  // pair projection can leave an earlier member at an obsolete center.
  // Normalize the complete components before the existing free-axis repair.
  if (diagram.alignments.length) {
    for (const axis of ['row', 'column'] as const) {
      const component = axis === 'row' ? rowFind : find
      const centers = new Map<string, number>()
      for (const item of byId.values()) {
        const root = component(item.id), value = axis === 'row' ? item.y + item.height / 2 : item.x + item.width / 2
        centers.set(root, Math.min(centers.get(root) ?? Infinity, value))
      }
      for (const item of byId.values()) {
        const center = centers.get(component(item.id))!
        const previous = axis === 'row' ? item.y + item.height / 2 : item.x + item.width / 2
        if (Math.abs(previous - center) <= ROUTE_EPSILON) continue
        if (axis === 'row') item.y = center - item.height / 2
        else item.x = center - item.width / 2
      }
    }
  }
  if (diagram.alignments.length) for (const axis of ['row', 'column'] as const) {
    const fixed = axis === 'row' ? rowFind : find, movable = axis === 'row' ? find : rowFind
    const coordinate = axis === 'row' ? 'x' : 'y', extent = axis === 'row' ? 'width' : 'height'
    const components = new Map<string, AlignableArchitectureItem[]>(), lanes = new Map<string, AlignableArchitectureItem[]>()
    for (const item of byId.values()) {
      const root = movable(item.id), lane = fixed(item.id)
      const members = components.get(root) ?? []; members.push(item); components.set(root, members)
      const row = lanes.get(lane) ?? []; row.push(item); lanes.set(lane, row)
    }
    const centers = new Map<string, number>(), names = new Map<string, string>()
    for (const [root, members] of components) {
      centers.set(root, Math.min(...members.map(item => item[coordinate] + item[extent] / 2)))
      names.set(root, members.map(item => item.id).sort(compareCodePointStrings)[0]!)
    }
    // Alignment constrains centers, not free-axis precedence. Choose one
    // deterministic component order for ALL lanes, so every required gap
    // propagates forward once, including cross-axis component translations.
    const order = [...components.keys()].sort((a, b) => centers.get(a)! - centers.get(b)! || compareCodePointStrings(names.get(a)!, names.get(b)!))
    const rank = new Map(order.map((root, index) => [root, index]))
    const predecessors = new Map<string, Array<{ before: AlignableArchitectureItem; after: AlignableArchitectureItem }>>()
    for (const members of lanes.values()) {
      members.sort((a, b) => rank.get(movable(a.id))! - rank.get(movable(b.id))!)
      for (let index = 1; index < members.length; index++) {
        const before = members[index - 1]!, after = members[index]!, root = movable(after.id)
        const previous = predecessors.get(root) ?? []; previous.push({ before, after }); predecessors.set(root, previous)
      }
    }
    for (const root of order) {
      let delta = 0
      for (const { before, after } of predecessors.get(root) ?? []) delta = Math.max(delta, before[coordinate] + before[extent] + spacing - after[coordinate])
      if (delta > 0) for (const item of components.get(root)!) item[coordinate] += delta
    }
  }

  for (let pass = 0; pass < 2; pass++) {
    for (const alignment of diagram.alignments) {
      if (alignment.axis !== 'row') continue
      const members = alignment.members.map(id => byId.get(id)).filter((item): item is AlignableArchitectureItem => item !== undefined)
      if (members.length < 2) continue
      const laneRoot = rowFind(members[0]!.id)
      const laneLeft = Math.min(...members.map(item => item.x))
      const laneRight = Math.max(...members.map(item => item.x + item.width))
      const laneTop = Math.min(...members.map(item => item.y))
      const laneBottom = Math.max(...members.map(item => item.y + item.height))
      for (const obstacle of byId.values()) {
        if (rowFind(obstacle.id) === laneRoot) continue
        const overlaps = obstacle.x < laneRight && obstacle.x + obstacle.width > laneLeft
          && obstacle.y < laneBottom && obstacle.y + obstacle.height > laneTop
        if (!overlaps) continue
        const obstacleRoot = rowFind(obstacle.id)
        const component = [...byId.values()].filter(item => rowFind(item.id) === obstacleRoot)
        const componentTop = Math.min(...component.map(item => item.y))
        const delta = laneBottom + spacing - componentTop
        for (const item of component) item.y += delta
      }
    }
  }
}

type SideConstraintAxis = 'x' | 'y'

interface ArchitectureSideConstraint {
  axis: SideConstraintAxis
  parentId?: string
  before: string
  after: string
  depth: number
  /** The least room between the two units: the node spacing, or what the
   * relation's label needs to sit between them along this axis. */
  gap: number
}

/**
 * Treat authored endpoint faces as deterministic sibling-order constraints.
 * Constraints are solved at the endpoints' lowest common container: an edge
 * between nested groups moves those groups as units, while an edge inside one
 * group reorders only that group's direct children. Row/column alignment
 * components move together on their fixed axis. Cyclic or intrinsically
 * conflicting constraints remain renderable and are reported on the edge's
 * route certificate as `placement: conflicted`.
 */
export function applyArchitectureSideConstraints(
  diagram: ArchitectureDiagram,
  services: PositionedArchitectureService[],
  junctions: PositionedArchitectureJunction[],
  groups: Map<string, PositionedArchitectureGroup>,
  spacing: number,
  serviceMeta: Map<string, ArchitectureService>,
  groupMeta: Map<string, ArchitectureGroup>,
  junctionMeta: Map<string, ArchitectureDiagram['junctions'][number]>,
  positionedServices: Map<string, PositionedArchitectureService>,
  positionedJunctions: Map<string, PositionedArchitectureJunction>,
  edgeLabels: readonly ({ width: number; height: number } | undefined)[],
  labelPadding: number,
  reservedHeaderPadding?: number,
): boolean {
  let changed = false
  const unitKey = (kind: ArchitectureChildRef['kind'], id: string): string => `${kind}:${id}`
  const splitUnitKey = (key: string): { kind: ArchitectureChildRef['kind']; id: string } => {
    const separator = key.indexOf(':')
    return { kind: key.slice(0, separator) as ArchitectureChildRef['kind'], id: key.slice(separator + 1) }
  }

  const groupAncestors = (parentId: string | undefined): string[] => {
    const reversed: string[] = []
    let current = parentId
    while (current) {
      reversed.push(unitKey('group', current))
      current = groupMeta.get(current)?.parentId
    }
    return reversed.reverse()
  }
  const itemPath = (id: string, boundary: ArchitectureEndpoint['boundary'] = 'item'): string[] | null => {
    const service = serviceMeta.get(id)
    if (service) {
      const ancestors = groupAncestors(service.parentId)
      return boundary === 'group' ? ancestors : [...ancestors, unitKey('service', id)]
    }
    const junction = junctionMeta.get(id)
    if (junction) return [...groupAncestors(junction.parentId), unitKey('junction', id)]
    return null
  }

  const constraints: ArchitectureSideConstraint[] = []
  for (const [index, edge] of diagram.edges.entries()) {
    const sourcePath = itemPath(edge.source.id, edge.source.boundary)
    const targetPath = itemPath(edge.target.id, edge.target.boundary)
    if (!sourcePath || !targetPath) continue
    // A label is seated on its own route between the two units, so their gap
    // along an axis holds the label's extent on it, its painted padding and a
    // route clearance either side.
    const label = edgeLabels[index]
    let common = 0
    while (common < sourcePath.length && common < targetPath.length && sourcePath[common] === targetPath[common]) common++
    // One effective endpoint is the other's ancestor (for example a group
    // boundary pointing back into that same group). There is no sibling move
    // that can satisfy it; retain geometry and classify the legal conflict.
    if (common >= sourcePath.length || common >= targetPath.length) continue
    const parentId = common === 0 ? undefined : splitUnitKey(sourcePath[common - 1]!).id
    const sourceUnit = sourcePath[common]!
    const targetUnit = targetPath[common]!
    const addForSide = (current: string, other: string, side: ArchitectureEndpoint['side']): void => {
      const axis: SideConstraintAxis = side === 'L' || side === 'R' ? 'x' : 'y'
      const currentBeforeOther = side === 'R' || side === 'B'
      constraints.push({
        axis,
        parentId,
        before: currentBeforeOther ? current : other,
        after: currentBeforeOther ? other : current,
        depth: common,
        gap: label ? Math.max(spacing, (axis === 'x' ? label.width : label.height) + 2 * (EDGE_LABEL_PADDING + ROUTE_CLEARANCE)) : spacing,
      })
    }
    addForSide(sourceUnit, targetUnit, edge.source.side)
    addForSide(targetUnit, sourceUnit, edge.target.side)
  }

  const siblingRefs = (parentId: string | undefined): ArchitectureChildRef[] =>
    parentId ? groupMeta.get(parentId)?.children ?? [] : diagram.rootChildren
  const unitBounds = (key: string): Rectangle | undefined => {
    const { kind, id } = splitUnitKey(key)
    const unit = kind === 'group' ? groups.get(id) : kind === 'service' ? positionedServices.get(id) : positionedJunctions.get(id)
    return unit && unitRectangle(unit)
  }
  const translateUnit = (key: string, axis: SideConstraintAxis, delta: number): void => {
    if (Math.abs(delta) <= ROUTE_EPSILON) return
    const { kind, id } = splitUnitKey(key)
    if (kind !== 'group') {
      const item = kind === 'service' ? positionedServices.get(id) : positionedJunctions.get(id)
      if (item) item[axis] += delta
      return
    }
    const moveGroup = (groupId: string): void => {
      const group = groups.get(groupId)
      if (group) group[axis] += delta
      for (const child of groupMeta.get(groupId)?.children ?? []) {
        if (child.kind === 'group') moveGroup(child.id)
        else translateUnit(unitKey(child.kind, child.id), axis, delta)
      }
    }
    moveGroup(id)
  }
  const roots = [...groups.values()].filter(group => !group.parentId)
  const siblingKeysFor = (parentId?: string): string[] =>
    siblingRefs(parentId).map(ref => unitKey(ref.kind, ref.id)).filter(key => unitBounds(key) !== undefined)

  // Reuse the same alignment components for authored-side ordering and both
  // cleanup axes. Nested members constrain their direct child at this level.
  const alignmentComponents = (siblingKeys: string[], parentId: string | undefined, axis: 'row' | 'column') => {
    const parent = new Map(siblingKeys.map(key => [key, key]))
    const find = (key: string): string => {
      const next = parent.get(key) ?? key
      if (next === key) return key
      const root = find(next)
      parent.set(key, root)
      return root
    }
    for (const alignment of diagram.alignments) {
      if (alignment.axis !== axis) continue
      const keys = alignment.members.map(member => {
        const path = itemPath(member)
        if (!path) return undefined
        if (!parentId) return path[0]
        const index = path.indexOf(unitKey('group', parentId))
        return index >= 0 ? path[index + 1] : undefined
      }).filter((key): key is string => key !== undefined && parent.has(key))
      for (const key of keys.slice(1)) parent.set(find(key), find(keys[0]!))
    }
    const members = new Map<string, string[]>()
    for (const key of siblingKeys) {
      const root = find(key)
      const values = members.get(root) ?? []
      values.push(key)
      members.set(root, values)
    }
    const bounds = (root: string): Rectangle => {
      const values = members.get(root)!.map(key => unitBounds(key)!)
      const x = Math.min(...values.map(value => value.x))
      const y = Math.min(...values.map(value => value.y))
      const right = Math.max(...values.map(value => value.x + value.width))
      const bottom = Math.max(...values.map(value => value.y + value.height))
      return rectangleFromEdges(x, y, right, bottom)
    }
    return { find, members, bounds }
  }

  const grouped = new Map<string, ArchitectureSideConstraint[]>()
  for (const constraint of constraints) {
    const key = `${constraint.depth}:${constraint.parentId ?? ''}:${constraint.axis}`
    const entries = grouped.get(key) ?? []
    entries.push(constraint)
    grouped.set(key, entries)
  }
  const orderedGroups = [...grouped.values()].sort((a, b) =>
    b[0]!.depth - a[0]!.depth
      || compareCodePointStrings(a[0]!.parentId ?? '', b[0]!.parentId ?? '')
      || compareCodePointStrings(a[0]!.axis, b[0]!.axis))

  for (const entries of orderedGroups) {
    const { axis, parentId } = entries[0]!
    const siblingKeys = siblingKeysFor(parentId)
    if (siblingKeys.length < 2) continue

    // Preserve declared row/column equal-coordinate components on their fixed
    // axis by moving the component as one packing unit.
    const { find, members: componentMembers, bounds: componentBounds } =
      alignmentComponents(siblingKeys, parentId, axis === 'x' ? 'column' : 'row')

    const arcs = new Map<string, Set<string>>()
    const gaps = new Map<string, number>()
    const gapOf = (before: string, after: string): number => gaps.get(`${before}\0${after}`) ?? spacing
    let intrinsicConflict = false
    for (const entry of entries) {
      const before = find(entry.before)
      const after = find(entry.after)
      if (before === after) { intrinsicConflict = true; break }
      const targets = arcs.get(before) ?? new Set<string>()
      targets.add(after)
      arcs.set(before, targets)
      gaps.set(`${before}\0${after}`, Math.max(gapOf(before, after), entry.gap))
    }
    if (intrinsicConflict) continue

    const components = [...componentMembers.keys()]
    const constraintSatisfied = (before: string, after: string): boolean => {
      const a = componentBounds(before), b = componentBounds(after)
      return axis === 'x'
        ? a.x + a.width + gapOf(before, after) <= b.x + ROUTE_EPSILON
        : a.y + a.height + gapOf(before, after) <= b.y + ROUTE_EPSILON
    }
    // Faces in order are not enough: a relation between facing sides wants
    // its two contacts in line, and placement can satisfy every order while
    // leaving them apart (mermaid#5952: databases packed in one row, off the
    // junctions they hang from). Pack the axis whenever such a relation is
    // out of line, so the level packing below puts both ends on one line.
    const facingOutOfLine = (): boolean => diagram.edges.some((edge, index) => {
      if (edgeLabels[index] || edge.source.boundary === 'group' || edge.target.boundary === 'group' || OPPOSITE_SIDE[edge.source.side] !== edge.target.side) return false
      if ((edge.source.side === 'L' || edge.source.side === 'R' ? 'y' : 'x') !== axis) return false
      const source = itemPath(edge.source.id)?.at(-1), target = itemPath(edge.target.id)?.at(-1)
      if (!source || !target || !siblingKeys.includes(source) || !siblingKeys.includes(target)) return false
      const centre = (key: string): number => { const box = unitBounds(key)!; return axis === 'x' ? box.x + box.width / 2 : box.y + box.height / 2 }
      return Math.abs(centre(source) - centre(target)) > ROUTE_EPSILON
    })
    if ([...arcs].every(([before, afters]) => [...afters].every(after => constraintSatisfied(before, after))) && !facingOutOfLine()) continue

    const indegree = new Map(components.map(component => [component, 0]))
    for (const afters of arcs.values()) for (const after of afters) indegree.set(after, (indegree.get(after) ?? 0) + 1)
    const order: string[] = []
    while (order.length < components.length) {
      const available = components.filter(component => !order.includes(component) && indegree.get(component) === 0)
        .sort((a, b) => {
          const aa = componentBounds(a), bb = componentBounds(b)
          const delta = axis === 'x' ? aa.x - bb.x : aa.y - bb.y
          return delta || compareCodePointStrings(a, b)
        })
      if (available.length === 0) break
      const next = available[0]!
      order.push(next)
      for (const after of arcs.get(next) ?? []) indegree.set(after, indegree.get(after)! - 1)
    }
    // A cycle means the Mermaid sides are jointly impossible. Rendering is
    // still legal; leave placement intact and let the typed certificate say so.
    if (order.length !== components.length) continue

    // Pack the constrained units by longest path: a unit starts one spacing
    // past the last unit it must follow, and a unit that follows none starts
    // where the first constrained unit did. A unit no face constrains on
    // this axis keeps its place, so satisfying one relation never pushes an
    // unrelated sibling off the line of another (pele#138); the overlap
    // cleanup below separates any units this brings together.
    const predecessors = new Map(components.map(component => [component, [] as string[]]))
    for (const [before, afters] of arcs) for (const after of afters) predecessors.get(after)!.push(before)
    const constrained = new Set([...arcs].flatMap(([before, afters]) => [before, ...afters]))
    const startOf = (bounds: Rectangle): number => axis === 'x' ? bounds.x : bounds.y
    const origin = Math.min(...[...constrained].map(component => startOf(componentBounds(component))))
    // An unlabelled relation between facing sides of two siblings wants its
    // two contacts level across its own axis, which is this one. Packing each
    // unit by its own predecessors alone put a bus of junctions on as many
    // lines as they had depths, and each run between them bent across the
    // others (mermaid#5952). Units joined by such relations form one level:
    // centred on one line and packed as one unit as wide as its widest
    // member, after every level any member must follow. Where the relations
    // would put a unit level with one it must follow, or the levels' order
    // is a cycle, each unit is packed alone as before.
    const levelOrder = levelPacking(diagram, edgeLabels, axis, siblingKeys, itemPath, find, components, predecessors, member => startOf(componentBounds(member)))
    if (levelOrder) {
      const sizeOf = (bounds: Rectangle): number => axis === 'x' ? bounds.width : bounds.height
      const levelOf = new Map(levelOrder.flatMap(members => members.map(member => [member, members] as const)))
      /** Where each placed level ends. */
      const ends = new Map<readonly string[], number>()
      // Levels start where the first constrained unit did, or where the first
      // unit of a level that follows none did, so lining that unit up leaves
      // no empty space before it.
      const first = Math.min(origin, ...levelOrder.filter(members => members.length > 1 && members.every(member => predecessors.get(member)!.length === 0)).flat().map(member => startOf(componentBounds(member))))
      for (const members of levelOrder) {
        // A unit alone that no face constrains keeps its place.
        if (members.length === 1 && !constrained.has(members[0]!)) continue
        const half = Math.max(...members.map(member => sizeOf(componentBounds(member)))) / 2
        const start = Math.max(first, ...members.flatMap(member => predecessors.get(member)!.map(before => ends.get(levelOf.get(before)!)! + gapOf(before, member))))
        ends.set(members, start + 2 * half)
        for (const member of members) {
          const bounds = componentBounds(member)
          const delta = start + half - startOf(bounds) - sizeOf(bounds) / 2
          if (Math.abs(delta) <= ROUTE_EPSILON) continue
          changed = true
          for (const key of componentMembers.get(member)!) translateUnit(key, axis, delta)
        }
        // Contacts sit at side centres, and a route between two contacts
        // that differ in the last bit draws a hairline jog: put every lone
        // service or junction of the level exactly on its centre line.
        for (const member of members) {
          const keys = componentMembers.get(member)!
          const item = keys.length === 1 ? positionedServices.get(splitUnitKey(keys[0]!).id) ?? positionedJunctions.get(splitUnitKey(keys[0]!).id) : undefined
          if (!item || splitUnitKey(keys[0]!).kind === 'group') continue
          for (let step = 0, box = unitRectangle(item); step < 2 && startOf(box) + sizeOf(box) / 2 !== start + half; step++, box = unitRectangle(item)) item[axis] += start + half - startOf(box) - sizeOf(box) / 2
        }
      }
      expandGroupBounds(roots, services, junctions, true, reservedHeaderPadding)
      continue
    }
    for (const component of order) {
      if (!constrained.has(component)) continue
      const start = startOf(componentBounds(component))
      const required = Math.max(origin, ...predecessors.get(component)!.map(before => {
        const placed = componentBounds(before)
        return startOf(placed) + (axis === 'x' ? placed.width : placed.height) + gapOf(before, component)
      }))
      const delta = required - start
      if (Math.abs(delta) <= ROUTE_EPSILON) continue
      changed = true
      for (const key of componentMembers.get(component)!) translateUnit(key, axis, delta)
    }
    // A nested reorder can enlarge its container; refresh before a parent-level
    // constraint uses that group as one sibling unit.
    expandGroupBounds(roots, services, junctions, true, reservedHeaderPadding)
  }

  // A reorder inside one group can move an aligned member without its peers
  // in other groups. Reconcile at their lowest common container, translating
  // whole child groups so their internal ordering and endpoint faces survive.
  let alignmentsChanged = false
  for (const alignment of diagram.alignments) {
    const axis = alignment.axis === 'row' ? 'y' : 'x'
    const size = axis === 'y' ? 'height' : 'width'
    const entries = [...new Set(alignment.members)].flatMap(id => {
      const path = itemPath(id)
      const item = positionedServices.get(id) ?? positionedJunctions.get(id)
      return path && item ? [{ path, item }] : []
    })
    const align = (values: typeof entries, depth: number): void => {
      if (values.length < 2) return
      const limit = Math.min(...values.map(value => value.path.length))
      while (depth < limit && values.every(value => value.path[depth] === values[0]!.path[depth])) depth++
      if (depth >= limit) return
      const units = new Map<string, typeof entries>()
      for (const value of values) {
        const key = value.path[depth]!
        const members = units.get(key) ?? []
        members.push(value)
        units.set(key, members)
      }
      for (const members of units.values()) align(members, depth + 1)
      const center = Math.max(...values.map(value => value.item[axis] + value.item[size] / 2))
      for (const [key, members] of units) {
        const delta = center - (members[0]!.item[axis] + members[0]!.item[size] / 2)
        if (delta > ROUTE_EPSILON) { translateUnit(key, axis, delta); alignmentsChanged = changed = true }
      }
    }
    align(entries, 0)
  }
  if (alignmentsChanged) expandGroupBounds(roots, services, junctions, true, reservedHeaderPadding)

  // A child reorder can enlarge its parent into a formerly clear sibling (for
  // example two root groups stacked vertically). Resolve those secondary
  // overlaps bottom-up. Row-aligned siblings form one component so cleanup
  // cannot silently break an explicit alignment.
  const contexts: Array<{ parentId?: string; depth: number }> = [
    ...diagram.groups.map(group => ({ parentId: group.id, depth: groupAncestors(group.id).length })),
    { parentId: undefined, depth: 0 },
  ].sort((a, b) => b.depth - a.depth || compareCodePointStrings(a.parentId ?? '', b.parentId ?? ''))
  const overlaps = (a: Rectangle, b: Rectangle): boolean =>
    a.x < b.x + b.width - ROUTE_EPSILON && b.x < a.x + a.width - ROUTE_EPSILON
      && a.y < b.y + b.height - ROUTE_EPSILON && b.y < a.y + a.height - ROUTE_EPSILON

  for (const context of contexts) {
    const siblingKeys = siblingKeysFor(context.parentId)
    if (siblingKeys.length < 2) continue
    const { members, bounds: boundsFor } = alignmentComponents(siblingKeys, context.parentId, 'row')
    // Equal row centers constrain y, not x. Their expanded group frames can
    // overlap even when the aligned services themselves are clear. Separate
    // those siblings horizontally, moving column-aligned units together.
    const { find: column, members: columns } = alignmentComponents(siblingKeys, context.parentId, 'column')
    for (let pass = 0; pass < siblingKeys.length; pass++) {
      let moved = false
      for (const row of members.values()) {
        const order = [...row].sort((a, b) => unitBounds(a)!.x - unitBounds(b)!.x || compareCodePointStrings(a, b))
        let cursor = -Infinity
        const seen = new Set<string>()
        for (const key of order) {
          const component = column(key)
          if (seen.has(component)) continue
          seen.add(component)
          const bounds = unitBounds(key)!
          if (bounds.x < cursor - ROUTE_EPSILON) {
            const delta = cursor - bounds.x
            for (const sibling of columns.get(component)!) translateUnit(sibling, 'x', delta)
            moved = changed = true
          }
          cursor = bounds.x + bounds.width + spacing
        }
      }
      if (!moved) break
    }
    // Any two siblings side by side (their y spans overlap, their x spans do
    // not) keep the node spacing between them. The right one moves right with
    // its column, and so does a unit a face places after it, so no x order
    // a face already has reverses (conflicting faces have none to keep).
    const xFaces = constraints.filter(constraint => {
      if (constraint.axis !== 'x' || constraint.parentId !== context.parentId) return false
      const before = unitBounds(constraint.before), after = unitBounds(constraint.after)
      return before !== undefined && after !== undefined && before.x + before.width <= after.x + ROUTE_EPSILON
    })
    for (let pass = 0; pass < siblingKeys.length; pass++) {
      let moved = false
      const order = [...siblingKeys].sort((a, b) => unitBounds(a)!.x - unitBounds(b)!.x || compareCodePointStrings(a, b))
      for (const [index, key] of order.entries()) {
        const bounds = unitBounds(key)!
        let required = -Infinity
        for (const other of order.slice(0, index)) {
          const placed = unitBounds(other)!
          if (column(other) === column(key) || placed.x + placed.width > bounds.x + ROUTE_EPSILON) continue
          if (placed.y < bounds.y + bounds.height - ROUTE_EPSILON && bounds.y < placed.y + placed.height - ROUTE_EPSILON) required = Math.max(required, placed.x + placed.width + spacing)
        }
        for (const face of xFaces) {
          const before = face.after === key ? unitBounds(face.before) : undefined
          if (before) required = Math.max(required, before.x + before.width + face.gap)
        }
        if (bounds.x >= required - ROUTE_EPSILON) continue
        const delta = required - bounds.x
        for (const sibling of columns.get(column(key))!) translateUnit(sibling, 'x', delta)
        moved = changed = true
      }
      if (!moved) break
    }
    const order = [...members.keys()].sort((a, b) => {
      const aa = boundsFor(a), bb = boundsFor(b)
      return aa.y - bb.y || aa.x - bb.x || compareCodePointStrings(a, b)
    })
    const placed: string[] = []
    for (const root of order) {
      for (let pass = 0; pass <= placed.length; pass++) {
        const bounds = boundsFor(root)
        // Every other pair keeps the node spacing too, measured between the
        // nearest points of the two boxes: a unit below another moves down
        // until it is that far away.
        const gapX = (other: Rectangle): number => Math.max(0, other.x - bounds.x - bounds.width, bounds.x - other.x - other.width)
        const gapY = (other: Rectangle): number => Math.max(0, other.y - bounds.y - bounds.height, bounds.y - other.y - other.height)
        const blockers = placed.map(boundsFor).filter(other => overlaps(bounds, other) || Math.hypot(gapX(other), gapY(other)) < spacing - ROUTE_EPSILON)
        if (blockers.length === 0) break
        const targetY = Math.max(...blockers.map(other => other.y + other.height + Math.sqrt(Math.max(0, spacing * spacing - gapX(other) ** 2))))
        const delta = targetY - bounds.y
        for (const key of members.get(root)!) translateUnit(key, 'y', delta)
        changed = true
      }
      placed.push(root)
    }
    expandGroupBounds(roots, services, junctions, true, reservedHeaderPadding)
  }

  // Faces fix the order along a relation's axis and leave the other axis to
  // wherever placement put each unit, so a child could sit far to one side of
  // the face it hangs from and its relation bend across others (mermaid#1212).
  // Line up each relation between facing sides: move the target's unit (or
  // else the source's) across the axis until the two contacts are level. A
  // unit moves at most once per axis and keeps still once another lines up
  // with it; a move must keep every sibling at the node spacing (or as far as
  // it was), stay inside its group's padding, leave explicit alignments alone
  // and keep every face order it satisfied. A labelled relation keeps its
  // bend: its label and arrowheads need a longer run than a straight one
  // between units a spacing apart would give them.
  const pinned = { x: new Set<string>(), y: new Set<string>() }
  // A move never takes a unit above or left of the drawing's top-left corner,
  // which keeps the canvas margin placement gave it.
  const corner = siblingKeysFor(undefined).map(key => unitBounds(key)!).reduce((min, box) => ({ x: Math.min(min.x, box.x), y: Math.min(min.y, box.y) }), { x: Infinity, y: Infinity })
  const contact = (id: string, axis: SideConstraintAxis): number | undefined => {
    const item = positionedServices.get(id) ?? positionedJunctions.get(id)
    return item ? item[axis] + (axis === 'x' ? item.width : item.height) / 2 : undefined
  }
  // Lining up is only worth it when the straight run it makes is drawable:
  // clear of every other card and junction, every header band and every
  // group that contains neither end.
  const straightRunClear = (edge: ArchitectureDiagram['edges'][number]): boolean => {
    const source = positionedServices.get(edge.source.id) ?? positionedJunctions.get(edge.source.id)!
    const target = positionedServices.get(edge.target.id) ?? positionedJunctions.get(edge.target.id)!
    const a = rectAnchor(unitRectangle(source), edge.source.side), b = rectAnchor(unitRectangle(target), edge.target.side)
    const run = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }
    const enters = (box: Rectangle): boolean => run.x < box.x + box.width - ROUTE_EPSILON && run.x + run.width > box.x + ROUTE_EPSILON
      && run.y < box.y + box.height - ROUTE_EPSILON && run.y + run.height > box.y + ROUTE_EPSILON
    const sourcePath = new Set(itemPath(edge.source.id) ?? []), targetPath = new Set(itemPath(edge.target.id) ?? [])
    for (const item of [...positionedServices.values(), ...positionedJunctions.values()]) if (item !== source && item !== target && enters(unitRectangle(item))) return false
    for (const group of groups.values()) {
      const inSource = sourcePath.has(unitKey('group', group.id)), inTarget = targetPath.has(unitKey('group', group.id))
      const band = { ...group, height: group.headerHeight ?? 0 }
      // A run entering or leaving the group crosses its band beside the title.
      const blocking = !inSource && !inTarget ? group : inSource !== inTarget && run.width <= ROUTE_EPSILON ? { ...band, width: titleClearX(group, labelPadding) - group.x } : band
      if (enters(unitRectangle(blocking))) return false
    }
    return true
  }
  // How far out of line, in total, the facing contacts are of every relation
  // between this unit and a unit outside it: a move must not raise it, so lining
  // up one relation of a fan never pulls the hub off its middle (corpus fan-ins).
  const misalignment = (unit: string, axis: SideConstraintAxis): number => {
    let total = 0
    for (const [index, edge] of diagram.edges.entries()) {
      if (edgeLabels[index] || edge.source.boundary === 'group' || edge.target.boundary === 'group' || OPPOSITE_SIDE[edge.source.side] !== edge.target.side) continue
      if ((edge.source.side === 'L' || edge.source.side === 'R' ? 'y' : 'x') !== axis) continue
      const inSource = itemPath(edge.source.id)?.includes(unit) ?? false, inTarget = itemPath(edge.target.id)?.includes(unit) ?? false
      if (inSource === inTarget) continue
      const from = contact(edge.source.id, axis), to = contact(edge.target.id, axis)
      if (from !== undefined && to !== undefined) total += Math.abs(from - to)
    }
    return total
  }
  const nearest = (a: Rectangle, b: Rectangle): number => Math.hypot(Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width), Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height))
  // Lining one relation up can move a unit that an earlier relation was
  // already level with; a second pass lines that relation up again, still
  // moving each unit at most once per axis.
  for (let pass = 0; pass < 2; pass++) for (const [index, edge] of diagram.edges.entries()) {
    if (edgeLabels[index] || edge.source.boundary === 'group' || edge.target.boundary === 'group' || OPPOSITE_SIDE[edge.source.side] !== edge.target.side) continue
    const sourcePath = itemPath(edge.source.id), targetPath = itemPath(edge.target.id)
    if (!sourcePath || !targetPath) continue
    let common = 0
    while (common < sourcePath.length && common < targetPath.length && sourcePath[common] === targetPath[common]) common++
    if (common >= sourcePath.length || common >= targetPath.length) continue
    const parentId = common === 0 ? undefined : splitUnitKey(sourcePath[common - 1]!).id
    const axis: SideConstraintAxis = edge.source.side === 'L' || edge.source.side === 'R' ? 'y' : 'x'
    const from = contact(edge.source.id, axis), to = contact(edge.target.id, axis)
    if (from === undefined || to === undefined || Math.abs(from - to) <= ROUTE_EPSILON) continue
    const siblings = siblingKeysFor(parentId)
    const parent = parentId ? groups.get(parentId) : undefined
    const topPadding = reservedHeaderPadding === undefined ? Math.max(GROUP_EDGE_PAD, (parent?.headerHeight ?? 0) + ROUTE_CLEARANCE) : (parent?.headerHeight ?? 0) + reservedHeaderPadding
    const faces = constraints.filter(constraint => constraint.axis === axis && constraint.parentId === parentId)
    const holds = (constraint: ArchitectureSideConstraint): boolean => {
      const before = unitBounds(constraint.before), after = unitBounds(constraint.after)
      return !!before && !!after && (axis === 'x' ? before.x + before.width : before.y + before.height) + constraint.gap <= (axis === 'x' ? after.x : after.y) + ROUTE_EPSILON
    }
    const aligned = (unit: string): boolean => diagram.alignments.some(alignment => alignment.axis === (axis === 'y' ? 'row' : 'column')
      && alignment.members.some(member => itemPath(member)?.includes(unit)))
    for (const [unit, anchor, delta] of [[targetPath[common]!, sourcePath[common]!, from - to], [sourcePath[common]!, targetPath[common]!, to - from]] as const) {
      if (pinned[axis].has(unit) || aligned(unit)) continue
      const bounds = unitBounds(unit)!
      const moved = axis === 'x' ? rectangleFromSize(bounds.x + delta, bounds.y, bounds.width, bounds.height) : rectangleFromSize(bounds.x, bounds.y + delta, bounds.width, bounds.height)
      if (parent && (moved.x - GROUP_EDGE_PAD < parent.x - ROUTE_EPSILON || moved.y - topPadding < parent.y - ROUTE_EPSILON
        || moved.x + moved.width + GROUP_EDGE_PAD > parent.x + parent.width + ROUTE_EPSILON || moved.y + moved.height + GROUP_EDGE_PAD > parent.y + parent.height + ROUTE_EPSILON)) continue
      if (moved.x < corner.x - ROUTE_EPSILON || moved.y < corner.y - ROUTE_EPSILON) continue
      if (siblings.some(other => other !== unit && nearest(moved, unitBounds(other)!) < Math.min(spacing, nearest(bounds, unitBounds(other)!)) - ROUTE_EPSILON)) continue
      const kept = faces.filter(holds)
      const offBefore = misalignment(unit, axis)
      translateUnit(unit, axis, delta)
      if (kept.some(constraint => !holds(constraint)) || !straightRunClear(edge) || misalignment(unit, axis) > offBefore + ROUTE_EPSILON) { translateUnit(unit, axis, -delta); continue }
      pinned[axis].add(unit).add(anchor)
      changed = true
      break
    }
  }
  expandGroupBounds(roots, services, junctions, true, reservedHeaderPadding)
  return changed
}


/**
 * The levels sibling units pack in along `axis`, in packing order: units
 * joined, directly or through others, by an unlabelled relation between
 * facing sides of the two units themselves whose run lies across `axis`.
 * Undefined when no two units share a level, when a level holds a unit and
 * one it must follow on `axis`, or when the levels' order is a cycle.
 */
function levelPacking(
  diagram: ArchitectureDiagram,
  edgeLabels: readonly ({ width: number; height: number } | undefined)[],
  axis: SideConstraintAxis,
  siblingKeys: readonly string[],
  itemPath: (id: string) => string[] | null,
  component: (key: string) => string,
  components: readonly string[],
  predecessors: ReadonlyMap<string, readonly string[]>,
  startOf: (component: string) => number,
): (readonly string[])[] | undefined {
  const root = new Map(components.map(member => [member, member]))
  const find = (member: string): string => { while (root.get(member) !== member) member = root.get(member)!; return member }
  const siblings = new Set(siblingKeys)
  let joined = false
  for (const [index, edge] of diagram.edges.entries()) {
    if (edgeLabels[index] || edge.source.boundary === 'group' || edge.target.boundary === 'group' || OPPOSITE_SIDE[edge.source.side] !== edge.target.side) continue
    if ((edge.source.side === 'L' || edge.source.side === 'R' ? 'y' : 'x') !== axis) continue
    const source = itemPath(edge.source.id)?.at(-1), target = itemPath(edge.target.id)?.at(-1)
    if (!source || !target || !siblings.has(source) || !siblings.has(target)) continue
    const a = find(component(source)), b = find(component(target))
    if (a === b) continue
    root.set(b, a)
    joined = true
  }
  if (!joined) return undefined
  const levels = new Map<string, string[]>()
  for (const member of components) levels.set(find(member), [...levels.get(find(member)) ?? [], member])
  const after = new Map([...levels].map(([key, members]) => [key, new Set(members.flatMap(member => predecessors.get(member)!.map(find)))]))
  if ([...after].some(([key, befores]) => befores.has(key))) return undefined
  const order: string[] = []
  while (order.length < levels.size) {
    const next = [...levels.keys()].filter(key => !order.includes(key) && [...after.get(key)!].every(before => order.includes(before)))
      .sort((a, b) => Math.min(...levels.get(a)!.map(startOf)) - Math.min(...levels.get(b)!.map(startOf)) || compareCodePointStrings(a, b))[0]
    if (next === undefined) return undefined
    order.push(next)
  }
  return order.map(key => levels.get(key)!)
}

export const OPPOSITE_SIDE: Record<ArchitectureEndpoint['side'], ArchitectureEndpoint['side']> = { L: 'R', R: 'L', T: 'B', B: 'T' }

export function mapGroup(
  group: LayoutGroup,
  groupsById: Map<string, ArchitectureGroup>,
  flatGroups: Map<string, PositionedArchitectureGroup>,
): PositionedArchitectureGroup {
  const meta = groupsById.get(group.id)
  const mapped: PositionedArchitectureGroup = {
    id: group.id,
    label: meta?.label ?? group.id,
    icon: meta?.icon,
    parentId: meta?.parentId,
    x: group.x,
    y: group.y,
    width: group.width,
    height: group.height,
    headerHeight: group.headerHeight,
    children: group.children.map((child) => mapGroup(child, groupsById, flatGroups)),
  }
  flatGroups.set(mapped.id, mapped)
  return mapped
}

/** The horizontal extent of a group's direct members (services, junctions
 * and child frames), or undefined for an empty group. */
export function memberExtentX(
  group: PositionedArchitectureGroup,
  services: readonly PositionedArchitectureService[],
  junctions: readonly PositionedArchitectureJunction[],
): { left: number; right: number } | undefined {
  const members = [...group.children, ...services.filter(item => item.parentId === group.id), ...junctions.filter(item => item.parentId === group.id)]
  if (members.length === 0) return undefined
  return { left: Math.min(...members.map(member => member.x)), right: Math.max(...members.map(member => member.x + member.width)) }
}

/** Shrink each frame's left and right sides to its members plus the side
 * padding it had before packing, innermost frames first. A side only moves
 * inward, and the frame stays at least as wide as its title needs. */
export function trimGroupSides(
  groups: readonly PositionedArchitectureGroup[],
  services: readonly PositionedArchitectureService[],
  junctions: readonly PositionedArchitectureJunction[],
  sidePadding: ReadonlyMap<string, { left: number; right: number } | undefined>,
  titleWidth: (group: PositionedArchitectureGroup) => number,
): void {
  for (const group of groups) {
    trimGroupSides(group.children, services, junctions, sidePadding, titleWidth)
    const extent = memberExtentX(group, services, junctions), padding = sidePadding.get(group.id)
    if (!extent || !padding) continue
    const right = group.x + group.width
    const left = Math.max(group.x, extent.left - Math.max(GROUP_EDGE_PAD, padding.left))
    const trimmedRight = Math.min(right, Math.max(extent.right + Math.max(GROUP_EDGE_PAD, padding.right), left + titleWidth(group)))
    group.x = left
    group.width = trimmedRight - left
  }
}

export function expandGroupBounds(
  groups: PositionedArchitectureGroup[],
  services: PositionedArchitectureService[],
  junctions: PositionedArchitectureJunction[],
  refitAfterAlignment: boolean,
  reservedHeaderPadding?: number,
): void {
  for (const group of groups) expandSingleGroup(group, services, junctions, refitAfterAlignment, reservedHeaderPadding)
}

function expandSingleGroup(
  group: PositionedArchitectureGroup,
  services: PositionedArchitectureService[],
  junctions: PositionedArchitectureJunction[],
  refitAfterAlignment: boolean,
  reservedHeaderPadding?: number,
): PositionedArchitectureGroup {
  const childBounds: Array<PositionedArchitectureGroup | PositionedArchitectureService | PositionedArchitectureJunction> = []
  for (const child of group.children) childBounds.push(expandSingleGroup(child, services, junctions, refitAfterAlignment, reservedHeaderPadding))
  for (const service of services) {
    if (service.parentId === group.id) childBounds.push(service)
  }
  for (const junction of junctions) {
    if (junction.parentId === group.id) childBounds.push(junction)
  }

  if (childBounds.length === 0) return group

  // Re-fit the group around its members with a GROUP_EDGE_PAD interior margin.
  // The graph projection can seat a wider member flush against (or poking past)
  // the group box on same-side edge patterns; padding every member edge keeps
  // each service fully inside the drawable interior instead of drawn onto the
  // group border (#90). The graph engine reserves the header strip, but a
  // member moved up after it (a side constraint) keeps a route clearance below
  // the band: members never cover the header.
  const minX = Math.min(group.x, ...childBounds.map(child => child.x - GROUP_EDGE_PAD))
  const topPadding = reservedHeaderPadding === undefined ? Math.max(GROUP_EDGE_PAD, (group.headerHeight ?? 0) + ROUTE_CLEARANCE) : group.headerHeight! + reservedHeaderPadding
  const minY = Math.min(group.y, ...childBounds.map(child => child.y - topPadding))
  const maxX = Math.max(group.x + group.width, ...childBounds.map(child => child.x + child.width + GROUP_EDGE_PAD))
  const maxY = refitAfterAlignment
    ? Math.max(group.y + 48, ...childBounds.map(child => child.y + child.height + GROUP_EDGE_PAD))
    : Math.max(group.y + group.height, ...childBounds.map(child => child.y + child.height + GROUP_EDGE_PAD))

  group.x = minX
  group.y = minY
  group.width = maxX - minX
  group.height = maxY - minY
  return group
}

/**
 * A route from a top contact leaves each group that holds only its end
 * straight up across that group's header band, which it may cross beside the
 * title (architectureHeaderObstacles). Where the contact's line runs under a
 * title, widen the frame to the left so the title moves off that line, when
 * the frame and the ancestors that grow to hold it stay clear of every other
 * unit. Returns whether any frame moved.
 */
export function clearGroupTitlesOverTopContacts(
  diagram: ArchitectureDiagram,
  roots: PositionedArchitectureGroup[],
  groups: Map<string, PositionedArchitectureGroup>,
  services: PositionedArchitectureService[],
  junctions: PositionedArchitectureJunction[],
  servicesById: Map<string, ArchitectureService>,
  labelPadding: number,
  reservedHeaderPadding?: number,
): boolean {
  const junctionsById = new Map(junctions.map(junction => [junction.id, junction]))
  const items = new Map<string, PositionedArchitectureService | PositionedArchitectureJunction>([...services, ...junctions].map(item => [item.id, item]))
  const ancestors = (id: string | undefined): string[] => {
    const result: string[] = []
    for (let current = id; current && !result.includes(current); current = groups.get(current)?.parentId) result.push(current)
    return result
  }
  const within = (group: PositionedArchitectureGroup, parentId: string | undefined) => ancestors(parentId).includes(group.id)
  let moved = false
  for (let pass = 0; pass <= groups.size; pass++) {
    let changed = false
    for (const edge of diagram.edges) {
      const crossed = groupsEdgeEntersOrLeaves(edge, servicesById, groups, junctionsById)
      for (const end of [edge.source, edge.target]) {
        const item = items.get(end.id)
        if (end.boundary === 'group' || end.side !== 'T' || !item) continue
        const line = item.x + item.width / 2
        for (const id of ancestors(servicesById.get(end.id)?.parentId ?? junctionsById.get(end.id)?.parentId)) {
          const group = groups.get(id)!
          const shift = titleClearX(group, labelPadding) - line
          if (!crossed.has(id) || !(group.headerHeight! > 0) || shift <= ROUTE_EPSILON) continue
          // The strips this frame and each ancestor would grow by, and every
          // unit outside the grown frame they must keep a frame pad from.
          let left = group.x - shift, clear = true
          for (const owner of ancestors(id)) {
            const frame = groups.get(owner)!
            if (owner !== id) left = Math.min(frame.x, left - GROUP_EDGE_PAD)
            if (left >= frame.x - ROUTE_EPSILON) break
            const strip = { x: left - GROUP_EDGE_PAD, y: frame.y, width: frame.x - left + GROUP_EDGE_PAD, height: frame.height }
            const overlaps = (box: Rectangle) => box.x < strip.x + strip.width && box.x + box.width > strip.x && box.y < strip.y + strip.height && box.y + box.height > strip.y
            const outside = [
              ...[...services, ...junctions].filter(unit => !within(frame, unit.parentId)),
              ...[...groups.values()].filter(other => other.id !== owner && !within(frame, other.parentId) && !ancestors(owner).includes(other.id)),
            ]
            if (outside.some(unit => overlaps(unitRectangle(unit)))) { clear = false; break }
          }
          if (!clear) continue
          group.width += shift
          group.x -= shift
          expandGroupBounds(roots, services, junctions, false, reservedHeaderPadding)
          changed = moved = true
        }
      }
    }
    if (!changed) break
  }
  return moved
}

