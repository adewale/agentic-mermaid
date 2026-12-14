import { describe, expect, it } from 'bun:test'
import { labelApproval, labelEventsSince, MAX_EVENT_PAGES, type RepositoryIssueEvent } from '../../scripts/ci/label-approval.ts'

const LABEL = 'layout-tradeoff-approved'
const SINCE = '2026-12-14T13:34:57Z'

const row = (issue: number, event: string, createdAt: string, label?: string): RepositoryIssueEvent =>
  ({ issue, event, label, actor: 'owner', createdAt })

/** Pages of the repository's issue events, newest first, recording which pages were read. */
function feed(pages: RepositoryIssueEvent[][]) {
  const read: number[] = []
  return { read, readPage: (page: number) => (read.push(page), pages[page - 1] ?? []) }
}

describe('label approval reads the repository feed back to the head that arrived', () => {
  it('counts a label re-applied after the head even when it sits behind other issues\' events', () => {
    // #639's own events feed stopped at its first 310 events, so the 13:59
    // re-application never showed; the repository feed lists it newest first.
    const { read, readPage } = feed([
      [row(640, 'labeled', '2026-12-14T17:00:00Z', 'bug'), row(639, 'merged', '2026-12-14T17:11:26Z')],
      [row(639, 'labeled', '2026-12-14T13:59:40Z', LABEL), row(639, 'unlabeled', '2026-12-14T13:59:18Z', LABEL), row(639, 'unlabeled', '2026-12-14T13:35:11Z', LABEL)],
      [row(639, 'labeled', '2026-12-14T12:27:37Z', LABEL), row(638, 'closed', '2026-12-14T12:00:00Z')],
      [row(639, 'labeled', '2026-12-13T09:00:00Z', LABEL)],
    ])
    const { events, complete } = labelEventsSince(readPage, 639, SINCE)
    expect(complete).toBe(true)
    expect(read).toEqual([1, 2, 3])
    expect(labelApproval(LABEL, [LABEL], events, SINCE)).toMatchObject({ approved: true })
  })

  it('refuses a label last applied before the head arrived, as approving an earlier head', () => {
    const { readPage } = feed([
      [row(639, 'committed', '2026-12-14T13:40:00Z')],
      [row(639, 'labeled', '2026-12-14T12:27:37Z', LABEL)],
    ])
    const { events } = labelEventsSince(readPage, 639, SINCE)
    expect(labelApproval(LABEL, [LABEL], events, SINCE)).toMatchObject({ approved: false, stale: true })
  })

  it('refuses a label applied after the head on another pull request', () => {
    const { readPage } = feed([[row(640, 'labeled', '2026-12-14T14:00:00Z', LABEL), row(639, 'labeled', '2026-12-14T12:00:00Z', LABEL)]])
    const { events } = labelEventsSince(readPage, 639, SINCE)
    expect(labelApproval(LABEL, [LABEL], events, SINCE)).toMatchObject({ approved: false, stale: true })
  })

  it('reports an incomplete read when the page budget runs out before the head arrived', () => {
    const { read, readPage } = feed(Array.from({ length: MAX_EVENT_PAGES + 5 }, () => [row(1, 'labeled', '2026-12-15T00:00:00Z', 'x')]))
    expect(labelEventsSince(readPage, 639, SINCE)).toEqual({ events: [], complete: false })
    expect(read.length).toBe(MAX_EVENT_PAGES)
  })
})
