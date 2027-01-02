import assert from 'node:assert/strict'
import '../../../scene/default-backend.ts'
import '../../../scene/backend-conformance-kit.ts'
import { getBackendDescriptor } from '../../../scene/backend.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../../../text-measurement-profile.ts'
import { measureTextWidth } from '../../../text-metrics.ts'
const profile = createTextMeasurementExecution({ id: 'must-not-seed-proof', version: '1.0.0',
  measure(input) {
    if (input.text === 'Fixture label') throw new Error('backend fixture used caller measurements')
    return measureTextWidth(input.text, input.fontSize, input.fontWeight, input.fontStyle, input.fontFamily)
  }
}, 'Inter')
const report = withTextMeasurementExecution(profile, () => getBackendDescriptor('default')!.conformance)
assert.equal(report.passed, true)
assert.equal(getBackendDescriptor('default')!.conformance, report)
assert.equal(Object.isFrozen(report), true)
