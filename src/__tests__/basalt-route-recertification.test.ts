import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { officialDiagrams } from '../../eval/quality/real-diagrams.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { parseMermaid } from '../parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'
import { recertifyReroutedEdge, recertifyReroutedGeometry } from '../route-finishing.ts'
import { portAt } from '../layout/route-geometry.ts'
import { hasConstructedBundleRoute, transferConstructedBundleRoute } from '../layout/bundle-routes.ts'
import type { RouteCertificate } from '../types.ts'

const straightSource = officialDiagrams().find(row => row.source.trim() === 'flowchart LR\n    Start --> Stop')!.source

test('source recertification keeps actual metadata references and explicit absent-claim publication', () => {
  const positioned = layoutGraphSync(parseMermaid(straightSource)), edge = { ...positioned.edges[0]! }, saved = edge.routeCertificate
  if (!saved || saved.invariant !== 'straight') throw new Error('Missing genuine source straight claim')
  const source = positioned.nodes.find(node => node.id === edge.source), target = positioned.nodes.find(node => node.id === edge.target)
  recertifyReroutedEdge(edge, saved, source, target)
  expect(edge.routeCertificate?.invariant).toBe('straight')
  expect(edge.routeCertificate?.sourcePort).toBe(saved.sourcePort)
  expect(edge.routeCertificate?.targetPort).toBe(saved.targetPort)
  expect(edge.routeCertificate?.directLaneBlockedBy).toBe(saved.directLaneBlockedBy)
  expect(edge.routeCertificate?.sourcePortAssignment).toBe(saved.sourcePortAssignment)
  expect(edge.routeCertificate?.targetPortAssignment).toBe(saved.targetPortAssignment)
  expect(Object.hasOwn(edge.routeCertificate!, 'loopSide')).toBe(false)
  expect(edge.routeCertificate).not.toBe(saved)
  expect(Object.hasOwn(edge.routeCertificate!, 'straightened')).toBe(false)
  const first = edge.points[0]!, last = edge.points.at(-1)!
  edge.points = [first, { x: (first.x + last.x) / 2, y: first.y }, last]
  recertifyReroutedEdge(edge, saved, source, target)
  expect(edge.routeCertificate?.bendCount).toBe(0)
  expect(edge.routeCertificate?.invariant).toBe('explained-detour')
  delete edge.routeCertificate
  recertifyReroutedEdge(edge, undefined, source, target)
  expect(Object.hasOwn(edge, 'routeCertificate')).toBe(true)
  expect(edge.routeCertificate).toBeUndefined()
})

test('recertification uses actual private bundle construction, not a copied bundle claim', () => {
  const source = officialDiagrams().find(row => row.id === 'official/flowchart:flowchart.md#82')!.source, positioned = layoutGraphSync(parseMermaid(source))
  const original = positioned.edges.find(edge => edge.routeCertificate?.invariant === 'bundle' && edge.points.length > 2 && hasConstructedBundleRoute(edge))
  if (!original?.routeCertificate) throw new Error('Missing genuine real-source constructed bundle')
  const edge = { ...original }, saved = original.routeCertificate
  transferConstructedBundleRoute(original, edge)
  expect(hasConstructedBundleRoute(edge)).toBe(true)
  recertifyReroutedEdge(edge, saved)
  expect(edge.routeCertificate?.invariant).toBe('bundle')
  edge.points = edge.points.map((point, at) => at === 1 ? { ...point, x: point.x + 6 } : { ...point })
  expect(hasConstructedBundleRoute(edge)).toBe(false)
  recertifyReroutedEdge(edge, saved)
  expect(edge.routeCertificate?.invariant).toBe('explained-detour')
  expect(edge.routeCertificate?.sourcePortAssignment).toBe(saved.sourcePortAssignment)
  expect(edge.routeCertificate?.directLaneBlockedBy).toBe(saved.directLaneBlockedBy)
})

test('real self-loop side presence survives recertification and scalar handle zero does not skip a real port read', () => {
  const text = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-5060.mmd', import.meta.url), 'utf8'), graph = parseMermaid(normalizeMermaidSource(text).familyText), positioned = layoutGraphSync(graph)
  const original = positioned.edges.find(edge => edge.source === edge.target && edge.routeCertificate?.loopSide !== undefined)
  if (!original?.routeCertificate) throw new Error('Missing actual real-source loop side')
  const edge = { ...original }, saved = original.routeCertificate, source = positioned.nodes.find(node => node.id === edge.source)!
  recertifyReroutedEdge(edge, saved, source, source)
  expect(edge.routeCertificate?.loopSide).toBe(saved.loopSide)
  expect(Object.hasOwn(edge.routeCertificate!, 'loopSide')).toBe(true)
  const trace: string[] = []
  let published: RouteCertificate | undefined
  // Scalar handles exercise the required shared helper only. All geometry,
  // ports and construction reads remain the actual legacy source authority.
  recertifyReroutedGeometry({ points() { trace.push('points'); return edge.points },
    port(node, point) { trace.push(`port:${node}`); return portAt(source, point) },
    constructed() { return hasConstructedBundleRoute(edge) },
    setClaim(_edge, claim) { published = claim },
  }, 0, saved, 0, 0)
  expect(trace.filter(row => row === 'port:0')).toHaveLength(2)
  expect(published).toEqual(edge.routeCertificate)
  expect(published?.sourcePortAssignment).toBe(saved.sourcePortAssignment)
})
