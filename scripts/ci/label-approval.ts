#!/usr/bin/env bun
// Label approvals approve one head, not the pull request for good. CI honours
// `payload-growth-approved` when payload growth is intended and
// `layout-tradeoff-approved` when the paired layout gate reports an intended
// objective regression or slowdown. Read live, a label
// applied to one head kept approving every later push, so new code rode on an
// old approval. A label now counts only when it was applied after the event
// that brought the current head, and on each push the approval labels applied
// before it are removed, as GitHub dismisses stale reviews.
//
// Label events are read from the repository's issue events, newest first, back
// to the event that brought the head. The pull request's own events feed lists
// events oldest first and stops at a fixed count: on #639 it returned the first
// 310 events and nothing after, so the approvals applied to its last head never
// counted.

export const APPROVAL_LABELS = ['payload-growth-approved', 'layout-tradeoff-approved'] as const
export type ApprovalLabel = (typeof APPROVAL_LABELS)[number]

export interface LabelEvent {
  event: string
  label: string
  actor: string
  createdAt: string
}

export type LabelApproval =
  | { approved: true; message: string }
  | { approved: false; stale: boolean; message: string }

/**
 * Whether `label` approves the current head. `since` is when the event that
 * brought this head happened; it is undefined when the head is the one the PR
 * was opened with, which every label on the PR was applied to.
 */
export function labelApproval(label: string, attached: readonly string[], events: readonly LabelEvent[], since: string | undefined): LabelApproval {
  if (!attached.includes(label)) return { approved: false, stale: false, message: `The PR does not carry the ${label} label.` }
  if (since === undefined) return { approved: true, message: `${label} approves the head this PR was opened with.` }
  const applied = events
    .filter(event => event.event === 'labeled' && event.label === label)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .at(-1)
  const appliedAt = applied ? Date.parse(applied.createdAt) : Number.NaN
  const sinceAt = Date.parse(since)
  if (Number.isNaN(sinceAt) || (applied && Number.isNaN(appliedAt))) {
    return { approved: false, stale: true, message: `Cannot tell whether ${label} was applied after this head arrived (${since}), so it approves nothing.` }
  }
  if (!applied) {
    return { approved: false, stale: true, message: `${label} was not applied after this head arrived (${since}), so it approved an earlier head. Remove and re-add it to approve this one.` }
  }
  if (appliedAt > sinceAt) {
    return { approved: true, message: `${label} was applied by ${applied.actor} at ${applied.createdAt}, after this head arrived (${since}).` }
  }
  return {
    approved: false,
    stale: true,
    message: `${label} was applied by ${applied.actor} at ${applied.createdAt}, before this head arrived (${since}), so it approved an earlier head. Remove and re-add it to approve this one.`,
  }
}

/** A repository issue event, as `GET /repos/{repo}/issues/events` lists it. */
export interface RepositoryIssueEvent {
  issue: number | undefined
  event: string
  label: string | undefined
  actor: string
  createdAt: string
}

/** Pages read before giving up on reaching the head's event (100 events a page). */
export const MAX_EVENT_PAGES = 50

/**
 * The label events on `pr` from the newest back past `since`. `readPage`
 * returns one page of the repository's issue events, newest first; reading
 * stops at the page holding an event no later than `since`, or at the end of
 * the feed. `complete` is false only when the page budget ran out first, so a
 * later label may have gone unread.
 */
export function labelEventsSince(readPage: (page: number) => readonly RepositoryIssueEvent[], pr: number, since: string): { events: LabelEvent[]; complete: boolean } {
  const events: LabelEvent[] = []
  const sinceAt = Date.parse(since)
  for (let page = 1; page <= MAX_EVENT_PAGES; page++) {
    const rows = readPage(page)
    for (const row of rows) {
      if (row.issue === pr && row.label !== undefined && (row.event === 'labeled' || row.event === 'unlabeled')) {
        events.push({ event: row.event, label: row.label, actor: row.actor, createdAt: row.createdAt })
      }
    }
    if (rows.length === 0 || rows.some(row => Date.parse(row.createdAt) <= sinceAt)) return { events, complete: true }
  }
  return { events, complete: false }
}

/** The approval labels on the PR that were applied to an earlier head. */
export function staleApprovalLabels(attached: readonly string[], events: readonly LabelEvent[], since: string | undefined): ApprovalLabel[] {
  return APPROVAL_LABELS.filter(label => {
    const verdict = labelApproval(label, attached, events, since)
    return !verdict.approved && verdict.stale
  })
}

function gh(args: string[]): string {
  const result = Bun.spawnSync(['gh', ...args], { stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) throw new Error(`gh ${args.join(' ')} failed: ${result.stderr.toString()}`)
  return result.stdout.toString()
}

const USAGE = 'Usage: bun run scripts/ci/label-approval.ts check --label <payload-growth-approved|layout-tradeoff-approved> | expire  (in a pull_request workflow run)\n'

if (import.meta.main) {
  const [mode, ...rest] = process.argv.slice(2)
  const labelIndex = rest.indexOf('--label')
  const label = labelIndex >= 0 ? rest[labelIndex + 1] : undefined
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: runId, PR_NUMBER: pr, EVENT_ACTION: action } = process.env
  const known = (name: string | undefined): name is ApprovalLabel => APPROVAL_LABELS.includes(name as ApprovalLabel)
  if (!repo || !runId || !pr || !action || !(mode === 'expire' || (mode === 'check' && known(label)))) {
    process.stderr.write(USAGE)
    process.exit(2)
  }

  const attached = gh(['api', '--paginate', `repos/${repo}/issues/${pr}/labels`, '--jq', '.[].name']).split('\n').filter(Boolean)
  // A re-run keeps its run's created_at, so it still dates the triggering event.
  const since = action === 'opened' ? undefined : gh(['api', `repos/${repo}/actions/runs/${runId}`, '--jq', '.created_at']).trim()
  const readPage = (page: number): RepositoryIssueEvent[] => gh([
    'api', `repos/${repo}/issues/events?per_page=100&page=${page}`,
    '--jq', '.[] | {issue: .issue.number, event, label: .label.name, actor: (.actor.login // "unknown"), createdAt: .created_at}',
  ]).split('\n').filter(Boolean).map(line => JSON.parse(line) as RepositoryIssueEvent)
  const read = since === undefined ? { events: [], complete: true } : labelEventsSince(readPage, Number(pr), since)
  if (!read.complete) {
    process.stdout.write(`Read ${MAX_EVENT_PAGES} pages of issue events without reaching this head's arrival (${since}); approvals are judged on the events read.\n`)
  }
  const events = read.events

  if (mode === 'check') {
    const verdict = labelApproval(label!, attached, events, since)
    process.stdout.write(`${verdict.message}\n`)
    if (!verdict.approved && verdict.stale && process.env.GITHUB_ACTIONS === 'true') {
      process.stdout.write(`::warning title=Stale ${label} label::${verdict.message}\n`)
    }
    process.exit(verdict.approved ? 0 : 1)
  }

  const stale = staleApprovalLabels(attached, events, since)
  for (const name of stale) {
    gh(['api', '-X', 'DELETE', `repos/${repo}/issues/${pr}/labels/${name}`])
    process.stdout.write(`Removed ${name}: ${labelApproval(name, attached, events, since).message}\n`)
  }
  if (stale.length === 0) process.stdout.write('No approval label predates this head.\n')
}
