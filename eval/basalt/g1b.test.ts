// G1b's classifier is a gate (plan §6, decision 25): which differences pass,
// which need an approval naming the diagram and class, and which fail. Each
// candidate below is the baseline capture with one constructed edit whose
// class is evident from the edit itself; the classifier is read only through
// its CLI.

import { expect, test } from 'bun:test'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { useTempDirs } from '../../src/__tests__/helpers/temp-dir.ts'

const temp = useTempDirs('am-g1b-')
const tool = join(import.meta.dir, 'g1b.ts')
const cli = (...args: string[]) => {
  const run = Bun.spawnSync([process.execPath, tool, ...args], { stdout: 'pipe', stderr: 'pipe' })
  return { code: run.exitCode, out: run.stdout.toString(), err: run.stderr.toString() }
}

const SOURCE = 'flowchart LR\n  A[Alpha] --> B[Beta 1.10]\n  B --> C[Gamma]\n  style C fill:#0e1117\n'
const CASES = ['same', 'numeric', 'geometric', 'worse', 'respelled', 'recoloured', 'certificate', 'numeric-certificate'] as const

test('classify: numeric passes, geometric and worse fail until approved by diagram and class, one-sided diagrams are unclassified', () => {
  const sources = temp.file('sources.json', JSON.stringify(CASES.map(id => ({ id, source: SOURCE }))))
  const baseline = temp.dir(), candidate = temp.dir()
  const captured = cli('capture', '--out', baseline, '--sources', sources)
  expect(captured.code, captured.err).toBe(0)
  cpSync(baseline, candidate, { recursive: true })
  const index = JSON.parse(readFileSync(join(candidate, 'index.json'), 'utf8')) as { entries: Array<{ id: string; file: string; certificate: string }> }
  const edit = (id: string, change: (svg: string) => string) => {
    const file = join(candidate, index.entries.find(entry => entry.id === id)!.file), before = readFileSync(file, 'utf8'), after = change(before)
    expect(after).not.toBe(before)
    writeFileSync(file, after)
  }
  // One node box moved by 4e-7 px: below the 1e-6 tolerance.
  const moveA = (dx: number) => (svg: string) => svg.replace(/<rect x="([-\d.]+)"([^>]*data-id="node-shape:A")/, (_, x, rest) => `<rect x="${Number(x) + dx}"${rest}`)
  edit('numeric', moveA(4e-7))
  // One node box moved by half a pixel; the drawn content and the measured layout are the baseline's.
  edit('geometric', moveA(0.5))
  // One drawn edge removed: content lost.
  edit('worse', svg => svg.replace(/<polyline class="edge"[^>]*data-from="B"[^>]*\/>/, ''))
  // A label's number respelled with the same value: garbled text, not a numeric difference.
  edit('respelled', svg => svg.replaceAll('Beta 1.10', 'Beta 1.1'))
  // A fill changed between two colours that both parse as the number 0e…: a visible change.
  edit('recoloured', svg => svg.replaceAll('#0e1117', '#0e9999'))
  // The same status, but the certificate reports an issue the baseline's does
  // not: on the same drawing, and on one that is otherwise only numeric.
  edit('numeric-certificate', moveA(4e-7))
  for (const id of ['certificate', 'numeric-certificate']) {
    const entry = index.entries.find(item => item.id === id)!
    entry.certificate = JSON.stringify({ ...JSON.parse(entry.certificate), issues: [{ code: 'OUTPUT_SCOPE', id: 'written-graph', message: 'constructed' }] })
  }
  // A diagram only the candidate has, in another option cell.
  writeFileSync(join(candidate, 'index.json'), JSON.stringify({ ...index, entries: [...index.entries, { id: 'extra', cell: 'font-arial', error: 'not rendered' }] }))

  const none = temp.file('none.json', '[]')
  const first = cli('classify', baseline, candidate, '--approvals', none, '--json')
  expect(first.code, first.err).toBe(1)
  const report = JSON.parse(first.out) as { cells: unknown; differences: Array<{ id: string; class: string; approved?: string }>; failing: Array<{ id: string }> }
  expect(Object.fromEntries(report.differences.map(d => [d.id, d.class]))).toEqual({ numeric: 'numeric', geometric: 'geometric', worse: 'worse', respelled: 'worse', recoloured: 'geometric', certificate: 'unclassified', 'numeric-certificate': 'unclassified', extra: 'unclassified' })
  expect(report.cells).toEqual({ default: { compared: 8, differ: 7, failing: 6 }, 'font-arial': { compared: 1, differ: 1, failing: 1 } })
  expect(report.failing.map(d => d.id).sort()).toEqual(['certificate', 'extra', 'geometric', 'numeric-certificate', 'recoloured', 'respelled', 'worse'])

  // An approval passes only the class it names.
  const wrongClass = temp.file('wrong.json', JSON.stringify([{ id: 'worse', class: 'geometric', reason: 'names the wrong class' }]))
  expect(JSON.parse(cli('classify', baseline, candidate, '--approvals', wrongClass, '--json').out).failing.map((d: { id: string }) => d.id).sort()).toEqual(['certificate', 'extra', 'geometric', 'numeric-certificate', 'recoloured', 'respelled', 'worse'])
  const approvals = temp.file('approvals.json', JSON.stringify([
    { id: 'geometric', class: 'geometric', reason: 'owner approved by name' },
    { id: 'worse', class: 'worse', reason: 'layout-tradeoff-approved' },
    { id: 'respelled', class: 'worse', reason: 'constructed' },
    { id: 'recoloured', class: 'geometric', reason: 'constructed' },
    { id: 'certificate', class: 'unclassified', reason: 'constructed' },
    { id: 'numeric-certificate', class: 'unclassified', reason: 'constructed' },
    { id: 'extra', class: 'unclassified', reason: 'new diagram' },
  ]))
  const approved = cli('classify', baseline, candidate, '--approvals', approvals, '--json')
  expect(approved.code, approved.err).toBe(0)
  expect(JSON.parse(approved.out).differences.filter((d: { approved?: string }) => d.approved).length).toBe(7)
}, 120_000)

test('classify: a non-numeric difference between bare SVG files, with no captured layout to measure, is unclassified', () => {
  const svg = (label: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g class="node" data-id="A" data-role="node"><rect x="1" y="1" width="4" height="4"/><text>${label}</text></g></svg>`
  const baseline = temp.dir(), candidate = temp.dir()
  writeFileSync(join(baseline, 'a.svg'), svg('Alpha'))
  writeFileSync(join(candidate, 'a.svg'), svg('Alpha').replace('<rect x="1"', '<path d="M1 1h4v4h-4z"/><rect x="1"'))
  writeFileSync(join(baseline, 'b.svg'), svg('Alpha'))
  writeFileSync(join(candidate, 'b.svg'), svg('Alpha').replace('x="1"', 'x="1.0000002"'))
  const result = cli('classify', baseline, candidate, '--approvals', temp.file('none.json', '[]'), '--json')
  expect(result.code, result.err).toBe(1)
  expect(Object.fromEntries((JSON.parse(result.out).differences as Array<{ id: string; class: string }>).map(d => [d.id, d.class]))).toEqual({ 'a.svg': 'unclassified', 'b.svg': 'numeric' })
})

// Both of these pipelines draw a Flowchart with Basalt, so a comparison of
// them would find nothing whatever Basalt drew.
test('classify: two pipelines of one checkout that drew every render the same way compare nothing, and fail', () => {
  const sources = temp.file('one.json', JSON.stringify([{ id: 'one', family: 'flowchart', source: SOURCE }]))
  const [a, b] = [temp.dir(), temp.dir()]
  for (const [out, pipeline] of [[a, 'default'], [b, 'basalt']] as const) expect(cli('capture', '--out', out, '--pipeline', pipeline, '--sources', sources).code).toBe(0)
  const result = cli('classify', a, b, '--json')
  expect(JSON.parse(result.out)).toMatchObject({ compared: 0, notCompared: { flowchart: { basalt: 1 } }, failing: [] })
  expect(result.code).toBe(1)
  expect(result.err).toContain('both arms ran the same pipeline')
}, 60_000)

// The set a failed capture leaves looks complete: every SVG is written.
test('classify: a set whose capture failed is refused, even against itself', () => {
  const sources = temp.file('mislabelled.json', JSON.stringify([{ id: 'one', family: 'flowchart', source: 'pie\n  "A" : 1\n' }])), out = temp.dir()
  const captured = cli('capture', '--out', out, '--pipeline', 'basalt', '--sources', sources)
  expect(captured.code).not.toBe(0)
  expect(captured.err).toContain('drew flowchart on the current pipeline')
  const result = cli('classify', out, out)
  expect(result.code).not.toBe(0)
  expect(result.err).toContain('unfinished capture')
}, 60_000)

test('capture: a pipeline name that is not one of the three is refused', () => {
  const result = cli('capture', '--out', temp.dir(), '--pipeline', 'flowchart-state')
  expect(result.code).not.toBe(0)
  expect(result.err).toContain('current, default, basalt')
})
