// The fixed option matrix of the Basalt gates (plan §10, decision 35), and the
// sample of real diagrams it runs over. G1a (kit-oracle.ts --g1a), G1b
// (g1b.ts), G4 (src/__tests__/pipeline-self-identity.test.ts) and the memory
// check (probe/cold.mjs heap) all read it from here.
//
// The gates run every diagram they select with default options, and the sample
// again once per other cell. A family that ignores an option still runs its
// cell: ignoring it the same way on both pipelines is part of the contract.

import type { RenderOptions } from '../../src/types.ts'
import { realDiagrams, type RealDiagram } from '../quality/real-diagrams.ts'

export interface OptionCell {
  id: string
  /** The cell's options for the caller's `render`-th input. Only `idPrefix`
   * reads the number: a fresh prefix per input, the same on both pipelines. */
  options: (render: number) => RenderOptions
}

export const OPTION_CELLS: readonly OptionCell[] = [
  { id: 'default', options: () => ({}) },
  // Not a bundled face, so no text has a fitted advance.
  { id: 'font-arial', options: () => ({ font: 'Arial' }) },
  { id: 'id-prefix', options: render => ({ idPrefix: `r${render}-` }) },
  { id: 'compact', options: () => ({ compact: true }) },
  { id: 'security-strict', options: () => ({ security: 'strict' }) },
  { id: 'quality-balanced', options: () => ({ graphLayout: { quality: 'balanced' } }) },
  { id: 'font-import', options: () => ({ embedFontImport: true }) },
  { id: 'shadow', options: () => ({ shadow: true }) },
  { id: 'look-tufte', options: () => ({ style: 'look:tufte' }) },
  { id: 'look-hand-drawn', options: () => ({ style: 'look:hand-drawn' }) },
]

/** One large real diagram: 34 edges across five groups, about 0.1 s a render. */
export const LARGE_DIAGRAM = 'fixture/pele-100.mmd'

const SAMPLE = [
  'official/flowchart:flowchart.md#2', // an emoji label
  'fixture/beautiful-mermaid-25.mmd', // CJK labels
  'official/flowchart:flowchart.md#95', // HTML entities
  'fixture/mermaid-4458.mmd', // decisions with edge labels
  'fixture/mermaid-4790.mmd', // nested groups
  LARGE_DIAGRAM,
  'fixture/beautiful-mermaid-11.mmd', // state with captions
  'fixture/mermaid-examples-state-order.mmd', // composite state with a note
  'official/swimlane:swimlanes.md#11',
  'official/class:classDiagram.md#0',
  'official/er:entityRelationshipDiagram.md#1',
  'official/c4:c4.md#3',
  'official/block:block.md#0', // HTML entities
  'official/architecture:architecture.md#4',
  'official/agentflow:agentflow.md#2',
  'official/usecase:usecase.md#14',
  // Drawn by the current pipeline whichever is selected.
  'official/sequence:sequenceDiagram.md#0',
  'official/mindmap:mindmap.md#14', // an emoji label
]
/** G4 renders each input about ten times per cell and pipeline, so it takes
 * one unmeasured text, one state and one family of its own hooks. */
const IDENTITY_SAMPLE = ['official/flowchart:flowchart.md#2', 'fixture/mermaid-examples-state-order.mmd', 'official/class:classDiagram.md#0']

const pick = (diagrams: readonly RealDiagram[], ids: readonly string[]) => ids.map(id => {
  const found = diagrams.find(diagram => diagram.id === id)
  if (!found) throw new Error(`option matrix: ${id} is not a real diagram any more; choose another for the sample`)
  return found
})
export const optionSample = async (): Promise<RealDiagram[]> => pick(await realDiagrams(), SAMPLE)
export const identitySample = async (): Promise<RealDiagram[]> => pick(await realDiagrams(), IDENTITY_SAMPLE)

/** The cells a `--cells a,b` flag names; every cell without one. */
export function optionCells(ids?: readonly string[]): readonly OptionCell[] {
  const unknown = ids?.filter(id => !OPTION_CELLS.some(cell => cell.id === id)) ?? []
  if (unknown.length) throw new Error(`Unknown option cell ${unknown.join(', ')} (one of ${OPTION_CELLS.map(cell => cell.id).join(', ')})`)
  return OPTION_CELLS.filter(cell => !ids || ids.includes(cell.id))
}

export interface MatrixInput<T extends RealDiagram> { cell: string; diagram: T; options: RenderOptions; id: string }
/** What a gate runs: its own diagrams with default options, then the sample's
 * diagrams among them once per other cell. An input's id names its cell, and
 * `idPrefix` counts by the sample's order, so two runs over different
 * selections still agree on both. */
export async function matrixInputs<T extends RealDiagram>(diagrams: readonly T[], cells: readonly OptionCell[]): Promise<Array<MatrixInput<T>>> {
  const sample = (await optionSample()).map(diagram => diagram.id)
  return cells.flatMap(cell => cell.id === 'default'
    ? diagrams.map(diagram => ({ cell: cell.id, diagram, options: {}, id: diagram.id }))
    : diagrams.filter(diagram => sample.includes(diagram.id)).map(diagram => ({ cell: cell.id, diagram, options: cell.options(sample.indexOf(diagram.id)), id: `${diagram.id} [${cell.id}]` })))
}
