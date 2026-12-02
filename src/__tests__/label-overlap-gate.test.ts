// Label/box overlap gate (2026-07 audit). Labels were a measurement blind spot:
// no rubric metric checked label-label or label-box occlusion in ANY family, and
// the curated corpus itself carried collisions in five families (architecture
// edge-label pairs, quadrant point labels, gantt compact rows, state reciprocal
// pills, flowchart feedback pills). The corpus gate is HARD (zero findings); the
// fuzz ratchets pin the measured residual on adversarial-density inputs so it
// can only shrink — the residual cases are geometrically over-packed (several
// oversized labels in one corridor), documented in eval/overlap-audit.
import { describe, test, expect } from 'bun:test'
import { renderMermaidSVG } from '../index.ts'
import { audit } from '../../eval/overlap-audit/audit.ts'
import { gen } from '../../eval/overlap-audit/generators.ts'
import { auditCorpus } from '../../eval/overlap-audit/corpus-gate.ts'

describe('label overlap gate', () => {
  test('curated corpus renders with zero overlap findings', () => {
    const { rendered, findings } = auditCorpus()
    expect(rendered).toBeGreaterThan(100)
    expect(findings.map(f => `${f.sample}: ${f.finding.kind} ${f.finding.a} vs ${f.finding.b}`)).toEqual([])
  })

  test('arbitrary-angle text remains visible to the overlap oracle', () => {
    const svg = `<svg viewBox="0 0 200 120">
      <g data-id="rotated"><text x="50" y="50" font-size="12" transform="rotate(45 50 50)">Rotated history label</text></g>
      <g data-id="plain"><text x="55" y="55" font-size="12">conflict</text></g>
    </svg>`
    expect(audit(svg)).toContainEqual(expect.objectContaining({ kind: 'TEXT-TEXT' }))
  })

  // A label on a ring behind a knockout box (radar value labels): the ring
  // shows through the label only when no opaque box is painted between them.
  const ring = '<circle cx="100" cy="100" r="40" fill="none" stroke="#999" />'
  const knockout = (fill: string) => `<rect x="90" y="50" width="20" height="20" fill="${fill}" />`
  const label = '<text x="100" y="60" font-size="12" text-anchor="middle">3</text>'
  test.each([
    ['opaque box painted over the ring', false, ring + knockout('#FFFFFF') + label],
    ['opaque box painted under the ring', true, knockout('#FFFFFF') + ring + label],
    ['transparent box over the ring', true, ring + knockout('none') + label],
    ['box with zero fill opacity over the ring', true, ring + knockout('#FFFFFF" fill-opacity="0') + label],
  ])('%s: the label straddles the ring = %p', (_name, straddles, body) => {
    const findings = audit(`<svg viewBox="0 0 400 400">${body}</svg>`).filter(f => f.kind === 'TEXT-STRADDLE')
    expect(findings.some(f => f.b.startsWith('circle'))).toBe(straddles)
  })

  // Deterministic fuzz smoke (hash-seeded, 40 cases per family — the deep
  // sweep is eval/overlap-audit/fuzz.ts). Ceilings are the measured level at
  // the time the gate landed; lowering them requires a fix, raising them
  // requires a documented decision.
  const CEILINGS: Record<string, number> = {
    flowchart: 10, state: 12, sequence: 0, class: 0, er: 0, timeline: 0,
    gantt: 0, journey: 0, architecture: 1, xychart: 0, pie: 0, quadrant: 11,
    mindmap: 0, gitgraph: 0,
  }
  for (const [fam, g] of Object.entries(gen)) {
    test(`${fam}: fuzz cases all render, affected-case count within ratchet (≤${CEILINGS[fam]})`, () => {
      let hit = 0
      // A render crash is its own failure, never an overlap hit hiding under the ceiling.
      const crashes: string[] = []
      for (let i = 0; i < 40; i++) {
        let findings
        try {
          const f = audit(renderMermaidSVG(g(i)))
          findings = fam === 'sequence' ? f.filter(x => x.kind !== 'BOX-BOX') : f
        } catch (error) {
          crashes.push(`case ${i}: ${error instanceof Error ? error.message : String(error)}`)
          continue
        }
        if (findings.length) hit++
      }
      expect({ fam, crashes }).toEqual({ fam, crashes: [] })
      expect(hit).toBeLessThanOrEqual(CEILINGS[fam]!)
    })
  }
})
