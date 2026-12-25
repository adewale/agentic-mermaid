import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { layoutOptimization } from '../../layout/optimization-context.ts'
import type { UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import { withRouteGraphSvgTitleCheck } from '../svg/graph-connectors.ts'
import type { WrittenGraphDocument } from '../svg/graph-document.ts'
import { selectRouteCandidateProduction, type CertifiedRouteLayoutEvidence, type CertifiedRouteRead } from './candidate-selection.ts'
import type { createPreparedRouteProductions } from './production.ts'

/** One cold production through the default candidate selection and its
 * title, then the family's own final check on the selected post-title rows,
 * as the uncached staging continuation runs them. `use` receives the layout
 * evidence and the deferred final emission, which it must call before it
 * returns. For a graph family other than flowchart and state that rides this
 * pipeline, inside the request's layout-optimization scope and the producer
 * of `withPreparedRouteProducer`; no cache is read or written. */
export function withCheckedColdRouteGraph<T>(producer: ReturnType<typeof createPreparedRouteProductions<ResolvedRenderRequest>>,
  check: (read: CertifiedRouteRead) => UncertifiedLayoutReceipt | undefined,
  use: (layout: CertifiedRouteLayoutEvidence, write: () => WrittenGraphDocument) => T): T {
  const request = producer.request
  return selectRouteCandidateProduction(producer, (produced, checkTitle, selected) =>
    withRouteGraphSvgTitleCheck(produced.state, produced.canvas, request, (title, write) => {
      const checked = checkTitle(title), uncertifiedLayout = check(selected().read())
      return use({ ...checked, certification: uncertifiedLayout ? undefined : checked.certification, uncertifiedLayout,
        layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) }, () => write())
    }))
}
