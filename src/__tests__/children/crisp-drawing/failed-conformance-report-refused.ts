import { spyOn } from 'bun:test'
import * as conformance from '../../../scene/backend-conformance.ts'
import { renderMermaidSVG, type RenderOptions } from '../../../index.ts'
// Only the fields the refusal reads are supplied.
spyOn(conformance, 'runBackendConformance').mockReturnValue({ passed: false,
  checks: [{ id: 'draw-node-semantics', passed: false, diagnostic: 'forced failure' }] } as unknown as conformance.BackendConformanceReport)
for (const options of [{}, { layoutSafety: 'strict' }] satisfies RenderOptions[]) {
  let failure: Error | undefined
  try { renderMermaidSVG('flowchart LR\nA-->B', options) } catch (error) { failure = error as Error }
  if (!failure?.message.includes('failed SVG conformance: draw-node-semantics: forced failure'))
    throw new Error('unproven writer produced output')
}
