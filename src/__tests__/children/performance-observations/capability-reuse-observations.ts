import '../../../index.ts'
import { getFamily, replaceFamilyForTest } from '../../../agent/families.ts'
import { resolveRenderRequest } from '../../../render-contract.ts'
import { withPerformanceObserver, type PerformanceObservation } from '../../../performance-observations.ts'
const original = getFamily('flowchart')!
const source = 'flowchart LR\n PrivateCapabilitySource --> End'
const capture = (version: string) => {
  const restore = replaceFamilyForTest('flowchart', {
    ...original, identity: Object.freeze({ ...original.identity, version }),
  })
  const events: PerformanceObservation[] = []
  try {
    const request = withPerformanceObserver(event => {
      if (event.kind === 'cache' && event.owner === 'capability-decision') events.push(event)
    }, () => resolveRenderRequest(source))
    const row = request.capabilityDecision.resolutions.find(value => value.id === original.identity.id)
    return { events, correct: row?.version === version && row!.range === version && row!.status === 'selected' }
  } finally { restore() }
}
const filled = Array.from({length: 40}, (_, index) => capture('1.0.' + (100 + index)))
console.log(JSON.stringify({ filled, first: capture('1.0.100'), last: capture('1.0.139'), huge: capture('1.0.' + '1'.repeat(5000)) }))
