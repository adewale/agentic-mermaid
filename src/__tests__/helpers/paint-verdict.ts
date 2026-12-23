/** A paint certificate's verdict apart from text drawn without a fitted
 * advance outside the measured characters, which leaves an otherwise passed
 * proof unverified with one OUTPUT_SCOPE issue. For tests that protect
 * geometry and paint, not text measurement: any other issue keeps its status. */
export function paintVerdictBesideUnmeasuredText(certification: { readonly status: string; readonly issues: readonly { readonly code: string; readonly message: string }[] } | undefined): string | undefined {
  if (!certification) return undefined
  const others = certification.issues.filter(issue => !(issue.code === 'OUTPUT_SCOPE' && issue.message.includes('is drawn without a fitted advance')))
  return certification.status === 'unverified' && others.length === 0 ? 'passed' : certification.status
}
