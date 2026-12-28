import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseArchitectureDiagram } from '../architecture/parser.ts'
import { layoutArchitectureOnBasalt } from '../basalt/families/architecture/layout.ts'
import { nativeEnabled, withNativeObserver } from '../basalt/native-options.ts'
import { toMermaidLines } from '../mermaid-source.ts'
import { withRenderStageObserver } from '../render-stages.ts'

const source = readFileSync(new URL('../../eval/layout-compare/fixtures/mermaid-6120.mmd', import.meta.url), 'utf8')

test('a two-client fan reserves separate contacts on the target before routing', () => {
  const diagram = parseArchitectureDiagram(toMermaidLines(source))
  const stages: string[] = []
  const drawing = withRenderStageObserver(sample => stages.push(sample.stage), () => layoutArchitectureOnBasalt(diagram))
  if (nativeEnabled('architecture')) expect(stages).not.toContain('elk')
  const server = drawing.services.find(service => service.id === 'middleware')!
  const contacts = drawing.edges.map(edge => edge.points.at(-1)!)
  expect(contacts[0]!.x).toBe(server.x)
  expect(contacts[1]!.x).toBe(server.x)
  expect(contacts[1]!.y).toBeGreaterThan(contacts[0]!.y)
  expect(drawing.edges.map(edge => edge.points.length)).toEqual([2, 4])
})

test('repeated directed edges leave the complete diagram to normal placement', () => {
  const diagram = parseArchitectureDiagram(toMermaidLines(source + '\nmobile_app:R -- L:middleware'))
  const outcomes: string[] = []
  const result = withNativeObserver((part, event) => {
    if (part === 'architecture') outcomes.push(event)
  }, () => layoutArchitectureOnBasalt(diagram))
  expect(outcomes).toEqual(nativeEnabled('architecture') ? ['fallback'] : [])
  expect(result.edges).toHaveLength(3)
  expect(result).toEqual(layoutArchitectureOnBasalt(diagram, { graphLayout: {} }))
})
