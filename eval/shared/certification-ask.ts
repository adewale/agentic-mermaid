// Certification is opt-in from plan decision 45. An eval tool that reads
// certificates asks for them up front, so a late read of a receipt's field
// does not draw the render again. A checkout from before the decision has no
// ask and certifies every render, so the tool runs unchanged there.
import { existsSync } from 'node:fs'

export type CertificationAsk = <T>(run: () => T) => T

/** Run under the ask of the checkout at `root`: `report` keeps a failed
 * certificate as a result; `refuse` refuses it, as verify does. */
export async function certificationAskAt(root: string, ask: 'report' | 'refuse'): Promise<CertificationAsk> {
  const at = `${root}/src/shared/certification-ask.ts`
  if (!existsSync(at)) return run => run()
  const { withCertificationAsked } = await import(at) as typeof import('../../src/shared/certification-ask.ts')
  return run => withCertificationAsked(ask, run)
}
