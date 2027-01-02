// Realistic inputs: the real-diagram corpus (docs/contributing/diagram-quality.md
// §1) for page-open, and typed agent edit sequences (eval/basalt/usage JSONL)
// for live preview.
import { readFileSync } from 'node:fs'
import { realDiagrams } from '../../../quality/real-diagrams.ts'
import { detectBrowserBuiltinFamilyFromFirstLine } from '../../../../src/browser-lazy/generated/catalog.ts'
import { mermaidFirstLine } from '../../../../src/mermaid-source-wrapper.ts'

export interface Diagram { id: string; family: string; source: string; bytes: number }
export interface OpenCase { key: string; family: string; size: 'small' | 'large'; diagram: Diagram }
export interface EditSequence { id: string; family: string; steps: string[] }

/** Every real diagram with a family. Issue fixtures carry none, so the
 * header line decides, as the lazy browser entry decides. */
export async function corpus(repoRoot: string): Promise<{ diagrams: Diagram[]; undetected: string[] }> {
  const diagrams: Diagram[] = [], undetected: string[] = []
  for (const diagram of await realDiagrams(repoRoot)) {
    const family = diagram.family ?? detectBrowserBuiltinFamilyFromFirstLine(mermaidFirstLine(diagram.source))
    if (family) diagrams.push({ id: diagram.id, family, source: diagram.source, bytes: Buffer.byteLength(diagram.source) })
    else undetected.push(diagram.id)
  }
  return { diagrams, undetected }
}

/** Per family, the median-sized real diagram ("small": what most pages
 * show) and the largest one. A family with one diagram has only "small". */
export function openCases(diagrams: readonly Diagram[], families?: ReadonlySet<string>): OpenCase[] {
  const byFamily = new Map<string, Diagram[]>()
  for (const diagram of diagrams) if (!families || families.has(diagram.family)) byFamily.set(diagram.family, [...(byFamily.get(diagram.family) ?? []), diagram])
  const cases: OpenCase[] = []
  for (const [family, list] of [...byFamily].sort(([a], [b]) => a.localeCompare(b))) {
    const sorted = [...list].sort((a, b) => a.bytes - b.bytes || a.id.localeCompare(b.id))
    const small = sorted[Math.floor((sorted.length - 1) / 2)]!, large = sorted.at(-1)!
    cases.push({ key: `${family}/small`, family, size: 'small', diagram: small })
    if (large !== small) cases.push({ key: `${family}/large`, family, size: 'large', diagram: large })
  }
  return cases
}

/** One JSON object per line: {"id","family","steps":[source0, source1, ...]}. */
export function readEdits(path: string): EditSequence[] {
  return readFileSync(path, 'utf8').split('\n').filter(line => line.trim()).map((line, index) => {
    const value = JSON.parse(line) as EditSequence
    if (typeof value.id !== 'string' || typeof value.family !== 'string' || !Array.isArray(value.steps) || !value.steps.length || value.steps.some(step => typeof step !== 'string')) {
      throw new Error(`${path}:${index + 1}: expected {"id","family","steps":[string, ...]}`)
    }
    return value
  })
}
