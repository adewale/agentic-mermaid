import { inkCrossings, shapeRoutingProfile } from './shape-outline.ts'
import type { Point, PositionedNode } from './types.ts'

/** Independent final-geometry policy. Exact shapes are restated here rather
 * than read from the production routing boundary: this is the falsifiable
 * checker for route endpoints after every producer and repair has run. An
 * envelope shape has no routing outline to restate, so its endpoints are
 * checked against the painted outline itself (the paint authority's ink), or
 * against the box on a side the paint leaves open. */
export type RenderedEndpointPolicy = 'exact' | 'envelope' | 'none'

export interface RenderedEndpointContact {
  policy: RenderedEndpointPolicy
  onBoundary: boolean
}

/** Diagnose one endpoint against the independently restated painted geometry.
 * Open/complex shapes audit contact with their ink, or with the box where the
 * lane meets no ink before the box centre (an open side); unenclosed text
 * declares no boundary and is therefore not misreported as an exact painted
 * contact. */
export function renderedEndpointContact(
  node: PositionedNode,
  point: Point,
  tolerance = 1.5,
): RenderedEndpointContact {
  if (node.semanticShape === 'text') return { policy: 'none', onBoundary: false }
  const routing = shapeRoutingProfile(node).boundary
  if (routing.kind === 'envelope') return { policy: 'envelope', onBoundary: onEnvelopeContact(node, routing.ink ?? [], point, tolerance) }

  const semanticPolygon = semanticPolygonVertices(node)
  if (semanticPolygon) return { policy: 'exact', onBoundary: onPolygon(point, semanticPolygon, tolerance) }

  const cx = node.x + node.width / 2
  const cy = node.y + node.height / 2
  const minRadius = Math.min(node.width, node.height) / 2
  // Fixed-size symbols sit at the box centre; their labels sit beside them.
  if (node.semanticShape === 'fork') {
    return { policy: 'exact', onBoundary: onRect(point, cx - 35, cy - 4, 70, 8, tolerance) }
  }
  const symbolRadius = node.semanticShape === 'sm-circ' || node.semanticShape === 'f-circ' ? 7
    : node.semanticShape === 'fr-circ' ? 9
      : node.semanticShape === 'cross-circ' ? 12 : undefined
  if (symbolRadius !== undefined) return { policy: 'exact', onBoundary: onEllipse(point, cx, cy, symbolRadius, symbolRadius, tolerance) }

  switch (node.shape) {
    case 'diamond':
    case 'state-choice': return {
      policy: 'exact',
      onBoundary: Math.abs(
        Math.abs(point.x - cx) / (node.width / 2) +
        Math.abs(point.y - cy) / (node.height / 2) - 1,
      ) * Math.min(node.width, node.height) / 2 < tolerance,
    }
    case 'circle':
    case 'doublecircle':
    case 'state-history':
      return { policy: 'exact', onBoundary: onEllipse(point, cx, cy, minRadius, minRadius, tolerance) }
    case 'state-start':
    case 'state-end': {
      const radius = Math.max(0, minRadius - 2)
      return { policy: 'exact', onBoundary: onEllipse(point, cx, cy, radius, radius, tolerance) }
    }
    case 'stadium': {
      const radius = node.height / 2
      const coreHalf = node.width / 2 - radius
      const dx = Math.abs(point.x - cx)
      const onBoundary = dx <= coreHalf
        ? Math.abs(Math.abs(point.y - cy) - radius) < tolerance
        : Math.abs(Math.hypot(dx - coreHalf, point.y - cy) - radius) < tolerance
      return { policy: 'exact', onBoundary }
    }
    case 'hexagon': {
      const inset = node.height / 4
      return { policy: 'exact', onBoundary: onPolygon(point, [
        { x: node.x + inset, y: node.y }, { x: node.x + node.width - inset, y: node.y },
        { x: node.x + node.width, y: cy }, { x: node.x + node.width - inset, y: node.y + node.height },
        { x: node.x + inset, y: node.y + node.height }, { x: node.x, y: cy },
      ], tolerance) }
    }
    case 'cylinder': return {
      policy: 'exact',
      onBoundary: onCylinder(node, point, tolerance),
    }
    case 'trapezoid':
    case 'trapezoid-alt':
    case 'lean-r':
    case 'lean-l':
    case 'asymmetric':
      return { policy: 'exact', onBoundary: onPolygon(point, basePolygonVertices(node), tolerance) }
    default:
      return { policy: 'exact', onBoundary: onRect(point, node.x, node.y, node.width, node.height, tolerance) }
  }
}

function semanticPolygonVertices(node: PositionedNode): Point[] | null {
  const { x, y, width: w, height: h } = node
  const right = x + w, bottom = y + h, cx = x + w / 2, cy = y + h / 2
  switch (node.semanticShape) {
    case 'bang': return Array.from({ length: 16 }, (_, index) => {
      const angle = -Math.PI / 2 + index * Math.PI / 8
      const radius = index % 2 === 0 ? 1 : .62
      return { x: cx + Math.cos(angle) * w / 2 * radius, y: cy + Math.sin(angle) * h / 2 * radius }
    })
    case 'notch-rect': return [{ x: x + 10, y }, { x: right, y }, { x: right, y: bottom }, { x, y: bottom }, { x, y: y + 10 }]
    case 'hourglass': {
      const left = cx - 15, top = cy - 15
      return [{ x: left, y: top }, { x: left + 30, y: top }, { x: left + 18.6, y: cy }, { x: left + 30, y: top + 30 }, { x: left, y: top + 30 }, { x: left + 11.4, y: cy }]
    }
    case 'bolt': {
      const left = cx - 12, top = cy - 18
      return [{ x: left + 12.84, y: top }, { x: left + 5.64, y: cy }, { x: left + 11.16, y: cy }, { x: left + 8.04, y: top + 36 }, { x: left + 18.36, y: top + 14.4 }, { x: left + 12.84, y: top + 14.4 }]
    }
    case 'tri': return [{ x: cx, y }, { x: right, y: bottom }, { x, y: bottom }]
    case 'notch-pent': return [{ x: x + 10, y }, { x: right - 10, y }, { x: right, y: y + 10 }, { x: right, y: bottom }, { x, y: bottom }, { x, y: y + 10 }]
    case 'flip-tri': return [{ x, y }, { x: right, y }, { x: cx, y: bottom }]
    case 'sl-rect': return [{ x, y: y + 12 }, { x: right, y }, { x: right, y: bottom }, { x, y: bottom }]
    default: return null
  }
}

function basePolygonVertices(node: PositionedNode): Point[] {
  const { x, y, width: w, height: h } = node
  const right = x + w, bottom = y + h, cy = y + h / 2
  const inset = w * .15
  switch (node.shape) {
    case 'trapezoid': return [{ x: x + inset, y }, { x: right - inset, y }, { x: right, y: bottom }, { x, y: bottom }]
    case 'trapezoid-alt': return [{ x, y }, { x: right, y }, { x: right - inset, y: bottom }, { x: x + inset, y: bottom }]
    case 'lean-r': return [{ x: x + inset, y }, { x: right, y }, { x: right - inset, y: bottom }, { x, y: bottom }]
    case 'lean-l': return [{ x, y }, { x: right - inset, y }, { x: right, y: bottom }, { x: x + inset, y: bottom }]
    default: return [{ x: x + 12, y }, { x: right, y }, { x: right, y: bottom }, { x: x + 12, y: bottom }, { x, y: cy }]
  }
}

function onEnvelopeContact(node: PositionedNode, ink: readonly (readonly Point[])[], point: Point, tolerance: number): boolean {
  if (ink.some(line => line.some((first, index) => index > 0 && pointToSegmentDistance(point, line[index - 1]!, first) <= tolerance))) return true
  if (!onRect(point, node.x, node.y, node.width, node.height, tolerance)) return false
  // On the box: only an open side, where the lane reaches the centre unmet.
  const horizontal = Math.min(Math.abs(point.x - node.x), Math.abs(point.x - node.x - node.width)) < tolerance
  const axis = horizontal ? 'x' : 'y', centre = horizontal ? node.x + node.width / 2 : node.y + node.height / 2
  return !ink.some(line => inkCrossings(line, axis, horizontal ? point.y : point.x)
    .some(main => (main - point[axis]) * (centre - main) > 0))
}

function onRect(point: Point, x: number, y: number, width: number, height: number, tolerance: number): boolean {
  const onVertical = Math.abs(point.x - x) < tolerance || Math.abs(point.x - (x + width)) < tolerance
  const onHorizontal = Math.abs(point.y - y) < tolerance || Math.abs(point.y - (y + height)) < tolerance
  return (onVertical && point.y >= y - tolerance && point.y <= y + height + tolerance) ||
    (onHorizontal && point.x >= x - tolerance && point.x <= x + width + tolerance)
}

function onEllipse(point: Point, cx: number, cy: number, rx: number, ry: number, tolerance: number): boolean {
  if (rx <= 0 || ry <= 0) return false
  return Math.abs(Math.hypot((point.x - cx) / rx, (point.y - cy) / ry) - 1) * Math.min(rx, ry) < tolerance
}

function onPolygon(point: Point, vertices: readonly Point[], tolerance: number): boolean {
  let best = Infinity
  for (let index = 0; index < vertices.length; index++) {
    best = Math.min(best, pointToSegmentDistance(point, vertices[index]!, vertices[(index + 1) % vertices.length]!))
  }
  return best <= tolerance
}

function onCylinder(node: PositionedNode, point: Point, tolerance: number): boolean {
  const cx = node.x + node.width / 2
  const cy = node.y + node.height / 2
  const halfWidth = node.width / 2
  const capRadius = 7
  if (point.y >= node.y + capRadius - tolerance && point.y <= node.y + node.height - capRadius + tolerance &&
    Math.abs(Math.abs(point.x - cx) - halfWidth) < tolerance) return true
  const capY = point.y < cy ? node.y + capRadius : node.y + node.height - capRadius
  return Math.abs(Math.hypot((point.x - cx) / halfWidth, (point.y - capY) / capRadius) - 1) * Math.min(halfWidth, capRadius) < tolerance * 2
}

function pointToSegmentDistance(point: Point, first: Point, second: Point): number {
  const dx = second.x - first.x, dy = second.y - first.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return Math.hypot(point.x - first.x, point.y - first.y)
  const ratio = Math.max(0, Math.min(1, ((point.x - first.x) * dx + (point.y - first.y) * dy) / lengthSquared))
  return Math.hypot(point.x - (first.x + ratio * dx), point.y - (first.y + ratio * dy))
}
