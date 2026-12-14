import { MAX_OCCLUSION_OPERATIONS } from '../scene/paint-certification.ts'

export interface ClassMarkerAdmissionWork {
  operations: number
  pairs: number
  exhausted: boolean
}
export function createClassMarkerAdmissionWork(): ClassMarkerAdmissionWork {
  return { operations: 0, pairs: 0, exhausted: false }
}

/** Shared by reservation and final proof; a backend retry never restores work. */
export function chargeClassMarkerAdmissionWork(ledger: ClassMarkerAdmissionWork): boolean {
  if (ledger.exhausted || ledger.operations >= MAX_OCCLUSION_OPERATIONS) {
    ledger.exhausted = true
    return false
  }
  ledger.operations++
  return true
}
