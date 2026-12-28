import { expect, test } from 'bun:test'
import { withPerformanceExperiments } from '../experimental-performance.ts'
import { renderMermaidSVGWithReceipt } from '../index.ts'

// The ordinary writer emits groups as they open, while a proof keeps the
// occurrences and their ancestry. Losing a nested indentation level, emitting
// an unselected mark, or measuring a different viewport changes these bytes.
test.each([
  ['nested C4 cards, repeated endpoints and legend', `C4Deployment
title Runtime
Node(host,"Production","Linux") {
  Container(api,"API","Go")
}
Person(user,"User")
Rel(user,api,"First","HTTPS")
Rel(user,api,"Second","HTTPS")`, ['data-id="host"', 'First', 'Second', 'c4-legend']],
  ['nested Architecture icons, junction and connectors', `architecture-beta
group cloud(cloud)[Cloud]
group zone(server)[Zone] in cloud
service api(server)[API] in zone
junction hub in zone
service db(database)[Database] in zone
api:R --> L:hub
hub:R --> L:db`, ['architecture-junction-ring', 'data-id="zone"', 'data-icon="server"', 'data-icon="database"']],
] as const)('receipt timing preserves the written drawing for %s', (_name, source, visible) => {
  withPerformanceExperiments(['text-spans'], () => {
    const settings = { padding: 1, idPrefix: 'diagram-' }
    const ordinary = renderMermaidSVGWithReceipt(source, settings)
    const certified = renderMermaidSVGWithReceipt(source, { ...settings, certify: true })
    for (const token of visible) expect(ordinary.svg).toContain(token)
    expect(ordinary.svg).toBe(certified.svg)
    expect(ordinary.receipt.layoutCertification).toEqual(certified.receipt.layoutCertification)
  })
})
