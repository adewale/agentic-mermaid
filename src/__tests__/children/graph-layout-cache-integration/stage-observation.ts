// Shared by the graph-layout cache children: render stages a call runs, and
// the single graph-layout decision a request's receipt reports.
import assert from 'node:assert/strict'
import { receiptOf } from '../../../render-contract.ts'
import { withRenderStageObserver } from '../../../render-stages.ts'
import type { GraphLayoutDecision } from '../../../layout/backend.ts'
import type { ResolvedRenderRequest } from '../../../render-contract.ts'

export const observe = <T>(run: () => T): { value: T; stages: string[] } => {
  const stages: string[] = []
  const value = withRenderStageObserver(sample => stages.push(sample.stage), run)
  return { value, stages }
}

export const decision = (request: ResolvedRenderRequest, selected: string, role: string): GraphLayoutDecision => {
  const receipt = receiptOf(request)
  assert.equal(receipt.layoutDecisions!.length, 1)
  assert.equal(receipt.layoutDecisions![0]!.requested, 'elk')
  assert.equal(receipt.layoutDecisions![0]!.selected, selected)
  assert.equal(receipt.layoutDecisions![0]!.role, role)
  return receipt.layoutDecisions![0]!
}
