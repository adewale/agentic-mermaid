// Pie structured mutation (promoting pie from opaque-only fallback semantics,
// following the journey/architecture/xychart pilots). Parse / narrow / mutate /
// verify / serialize, the structured-or-opaque fallback, round-trip identity,
// and a differential check that the canonical source we emit re-parses
// identically under the legacy renderer's parsePieChart.

import { describe, test, expect } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import fc from 'fast-check'
import { fcParameters } from './helpers/fc-parameters.ts'
import { parseRegisteredMermaid as parseMermaid } from '../agent/parse.ts'
import { serializeMermaid } from '../agent/serialize.ts'
import { synthesizeFromGraph } from '../agent/synthesize.ts'
import { mutate } from '../agent/mutate.ts'
import { verifyMermaid } from '../agent/verify.ts'
import { asPie } from '../agent/types.ts'
import type { PieValidDiagram, PieMutationOp } from '../agent/types.ts'
import { parsePieChart } from '../pie/parser.ts'
import { normalizeMermaidSource } from '../mermaid-source.ts'

const SRC = `pie showData
  title Pets adopted by volunteers
  "Dogs" : 386
  "Cats" : 85
  "Rats" : 15
`

function pie(src: string = SRC): PieValidDiagram {
  const r = parseMermaid(src)
  if (!r.ok) throw new Error('parse: ' + JSON.stringify(r.error))
  const p = asPie(r.value)
  if (!p) throw new Error('not a structured pie: ' + r.value.body.kind)
  return p
}

function apply(d: PieValidDiagram, op: PieMutationOp): PieValidDiagram {
  const r = mutate(d, op)
  if (!r.ok) throw new Error('mutate: ' + JSON.stringify(r.error))
  return r.value
}

describe('pie structured parse', () => {
  test('directive-like slice labels export without changing label-based addressing', async () => {
    const { startUpstreamMermaid } = await import('./helpers/upstream-mermaid.ts')
    const upstream = startUpstreamMermaid()
    try {
      const d = pie('pie\n"%%{slice" : 2\n"Other" : 3')
      const out = serializeMermaid(d)
      expect(await upstream.accepts(out)).toBe(true)
      expect(pie(out).body).toEqual(d.body)
      expect(await upstream.project(out, diagram => [...diagram.db.getSections().entries()])).toEqual({ ok: true, value: [['%%{slice', 2], ['Other', 3]] })
      const edited = apply(d, { kind: 'set_slice_value', label: '%%{slice', value: 5 })
      expect(pie(serializeMermaid(edited)).body.slices[0]).toMatchObject({ label: '%%{slice', value: 5 })
      const renamed = apply(edited, { kind: 'rename_slice', from: 'Other', to: '%%{renamed' })
      expect(await upstream.accepts(serializeMermaid(renamed))).toBe(true)
      expect(pie(serializeMermaid(renamed)).body.slices[1]!.label).toBe('%%{renamed')
    } finally { upstream.close() }
  })
  test('models showData, title, and labelled positive-valued slices', () => {
    const d = pie()
    expect(d.kind).toBe('pie')
    expect(d.body.kind).toBe('pie')
    expect(d.body.showData).toBe(true)
    expect(d.body.title).toBe('Pets adopted by volunteers')
    expect(d.body.slices.map(s => s.label)).toEqual(['Dogs', 'Cats', 'Rats'])
    expect(d.body.slices.map(s => s.value)).toEqual([386, 85, 15])
  })

  test('inline header title, standalone title, and bare pie header all parse', () => {
    expect(pie('pie title Inline\n  "A" : 1').body.title).toBe('Inline')
    expect(pie('pie showData title Both\n  "A" : 1').body).toMatchObject({ showData: true, title: 'Both' })
    const bare = pie('pie\n  "A" : 1\n  "B" : 2')
    expect(bare.body.showData).toBe(false)
    expect(bare.body.title).toBeUndefined()
    expect(bare.body.slices).toHaveLength(2)
  })

  test('escaped quotes in a label decode and re-encode losslessly', () => {
    const d = pie('pie\n  "say \\"hi\\"" : 3')
    expect(d.body.slices[0]!.label).toBe('say "hi"')
    const d2 = pie(serializeMermaid(d))
    expect(d2.body.slices[0]!.label).toBe('say "hi"')
  })

  test('round-trips to canonical source and re-parses identically', () => {
    const d = pie()
    const out = serializeMermaid(d)
    const d2 = pie(out)
    expect(d2.body).toEqual(d.body)
    expect(serializeMermaid(d2)).toBe(out)
  })

  // Pie shows `<br/>` as text, so the writer keeps the line break inside the
  // quotes, where Mermaid reads it too.
  test('a label authored across lines stays typed and is written across lines', () => {
    const label = 'First\n  Indented\n\nLast'
    const source = `pie\n  "${label}" : 1\n  "b" : 2`
    expect(parsePieChart(source.split('\n')).entries[0]).toMatchObject({ label, displayLabel: 'First Indented Last' })
    const d = pie(source)
    expect(d.body.slices.map(slice => slice.label)).toEqual([label, 'b'])
    const out = serializeMermaid(d)
    expect(out).toContain(`  "${label}" : 1\n`)
    expect(pie(out).body).toEqual(d.body)
  })

  test('a label across lines is addressed by every slice op', () => {
    const d = pie('pie\n  "multi\n    label" : 1\n  "b" : 2')
    const labels = (op: Parameters<typeof mutate>[1]) => {
      const r = mutate(d, op)
      if (!r.ok) throw new Error(JSON.stringify(r.error))
      return pie(serializeMermaid(r.value)).body.slices.map(slice => `${slice.label}=${slice.value}`)
    }
    expect(labels({ kind: 'set_slice_value', label: 'multi\n    label', value: 5 })).toEqual(['multi\n    label=5', 'b=2'])
    expect(labels({ kind: 'rename_slice', from: 'multi\n    label', to: 'new\nname' })).toEqual(['new\nname=1', 'b=2'])
    expect(labels({ kind: 'remove_slice', label: 'multi\n    label' })).toEqual(['b=2'])
    expect(labels({ kind: 'add_slice', label: 'c\nd', value: 3 })).toEqual(['multi\n    label=1', 'b=2', 'c\nd=3'])
  })

  test('serializes Pie-authored br tags as literal one-line text', () => {
    const d = pie('pie\n  title Road<br/>map\n  "A<br/>B" : 1')
    expect(d.body.title).toBe('Road<br/>map')
    expect(d.body.slices[0]!.label).toBe('A<br/>B')
    const out = serializeMermaid(d)
    expect(out).toContain('title Road<br/>map')
    expect(out).toContain('"A<br/>B" : 1')
    expect(pie(out).body).toEqual(d.body)
  })
})

describe('pie differential vs legacy parsePieChart', () => {
  // The canonical source the structured serializer emits must re-parse to the
  // SAME semantics under the legacy renderer's parsePieChart.
  const samples = [
    SRC,
    'pie\n  "A" : 1\n  "B" : 2.5',
    'pie showData title T\n  "Only" : 99',
  ]
  for (const [i, src] of samples.entries()) {
    test(`sample ${i}: structured + legacy agree on canonical output`, () => {
      const d = pie(src)
      const out = serializeMermaid(d)
      const legacy = parsePieChart(normalizeMermaidSource(out).lines)
      expect(legacy.title).toBe(d.body.title)
      expect(legacy.showData).toBe(d.body.showData)
      expect(legacy.entries.map(e => e.label)).toEqual(d.body.slices.map(s => s.label))
      expect(legacy.entries.map(e => e.value)).toEqual(d.body.slices.map(s => s.value))
    })
  }
})

describe('pie structured-or-opaque fallback', () => {
  const opaqueCases: Array<[string, string]> = [
    ['unquoted label', 'pie\n  Dogs : 3'],
    ['negative value', 'pie\n  "A" : -3'],
    ['non-numeric value', 'pie\n  "A" : lots'],
    ['header EXTRA suffix', 'pie EXTRA\n  "A" : 1'],
  ]
  for (const [name, src] of opaqueCases) {
    test(`${name} falls back to opaque and round-trips verbatim`, () => {
      const r = parseMermaid(src)
      expect(r.ok).toBe(true)
      if (!r.ok) return
      expect(r.value.body.kind).toBe('opaque')
      expect(asPie(r.value)).toBeNull()
      expect(serializeMermaid(r.value).trimEnd()).toBe(src)
    })
  }

  // Mermaid admits a zero slice (no wedge, legend entry kept), so it is typed:
  // it must not turn the whole diagram into opaque source.
  test('a zero-value slice stays structured, round-trips and can be set by mutation', () => {
    const d = pie('pie\n  "A" : 0\n  "B" : 3')
    expect(d.body.slices.map(s => [s.label, s.value])).toEqual([['A', 0], ['B', 3]])
    expect(serializeMermaid(d)).toBe('pie\n  "A" : 0\n  "B" : 3\n')
    const set = apply(d, { kind: 'set_slice_value', label: 'B', value: 0 })
    expect(set.body.slices.map(s => s.value)).toEqual([0, 0])
    // A typed payload carrying the zero slice is admitted as the same diagram.
    const payload = synthesizeFromGraph(JSON.parse(JSON.stringify(d)))
    expect(payload.ok && serializeMermaid(payload.value)).toBe('pie\n  "A" : 0\n  "B" : 3\n')
  })

  test('universal accessibility stays structured and round-trips through the family serializer', () => {
    const src = 'pie\n  accTitle: Accessible\n  accDescr {\n    first line\n    second line\n  }\n  "A" : 1'
    const r = parseMermaid(src)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(asPie(r.value)?.body).toMatchObject({
      accessibilityTitle: 'Accessible',
      accessibilityDescription: 'first line\nsecond line',
    })
    expect(parseMermaid(serializeMermaid(r.value))).toMatchObject({ ok: true, value: { body: { kind: 'pie' } } })
  })
})

describe('pie mutation ops', () => {
  test('set_title / clear title', () => {
    expect(apply(pie(), { kind: 'set_title', title: 'New' }).body.title).toBe('New')
    expect(apply(pie(), { kind: 'set_title', title: null }).body.title).toBeUndefined()
  })

  test('set_show_data toggles the flag and rewrites the header', () => {
    const off = apply(pie(), { kind: 'set_show_data', showData: false })
    expect(off.body.showData).toBe(false)
    expect(off.canonicalSource).toContain('pie\n')
    expect(off.canonicalSource).not.toContain('pie showData')
    const on = apply(off, { kind: 'set_show_data', showData: true })
    expect(on.canonicalSource).toContain('pie showData')
  })

  test('add_slice / remove_slice / set_slice_value / rename_slice', () => {
    let d = apply(pie(), { kind: 'add_slice', label: 'Birds', value: 12 })
    expect(d.body.slices).toHaveLength(4)
    expect(d.body.slices[3]).toMatchObject({ label: 'Birds', value: 12 })
    expect(d.canonicalSource).toContain('"Birds" : 12')
    d = apply(d, { kind: 'set_slice_value', label: 'Birds', value: 20 })
    expect(d.body.slices.find(s => s.label === 'Birds')!.value).toBe(20)
    d = apply(d, { kind: 'rename_slice', from: 'Birds', to: 'Parrots' })
    expect(d.body.slices.map(s => s.label)).toContain('Parrots')
    d = apply(d, { kind: 'remove_slice', label: 'Parrots' })
    expect(d.body.slices.map(s => s.label)).not.toContain('Parrots')
  })

  test('reorder_slice moves a slice', () => {
    const d = apply(pie(), { kind: 'reorder_slice', from: 0, to: 2 })
    expect(d.body.slices.map(s => s.label)).toEqual(['Cats', 'Rats', 'Dogs'])
  })

  test('error paths: not-found, duplicate, bad value', () => {
    const cases: Array<[PieMutationOp, import('../agent/types.ts').MutationError['code']]> = [
      [{ kind: 'remove_slice', label: 'Nope' }, 'SLICE_NOT_FOUND'],
      [{ kind: 'set_slice_value', label: 'Nope', value: 1 }, 'SLICE_NOT_FOUND'],
      [{ kind: 'rename_slice', from: 'Nope', to: 'X' }, 'SLICE_NOT_FOUND'],
      [{ kind: 'add_slice', label: 'Dogs', value: 1 }, 'INVALID_OP'],
      [{ kind: 'rename_slice', from: 'Dogs', to: 'Cats' }, 'INVALID_OP'],
      [{ kind: 'add_slice', label: 'X', value: -1 }, 'INVALID_OP'],
      [{ kind: 'add_slice', label: 'X', value: Number.NaN }, 'INVALID_OP'],
      [{ kind: 'add_slice', label: '', value: 1 }, 'INVALID_OP'],
      [{ kind: 'reorder_slice', from: 0, to: 9 }, 'SLICE_NOT_FOUND'],
    ]
    for (const [op, code] of cases) {
      const r = mutate(pie(), op)
      expect({ op: op.kind, ok: r.ok, code: r.ok ? null : r.error.code }).toEqual({ op: op.kind, ok: false, code })
    }
  })

  test('mutation does not alias the input diagram', () => {
    const d = pie()
    apply(d, { kind: 'set_slice_value', label: 'Dogs', value: 1 })
    expect(d.body.slices[0]!.value).toBe(386)
  })
})

describe('pie verify + render', () => {
  test('verify passes on a healthy chart and serializes after the loop', () => {
    const d = apply(pie(), { kind: 'add_slice', label: 'Fish', value: 7 })
    const v = verifyMermaid(d)
    expect(v.ok).toBe(true)
    expect(v.warnings).toHaveLength(0)
    expect(serializeMermaid(d)).toContain('"Fish" : 7')
  })

  test('EMPTY_DIAGRAM fires on a header-only chart', () => {
    const v = verifyMermaid('pie')
    expect(v.warnings.map(w => w.code)).toContain('EMPTY_DIAGRAM')
    expect(v.ok).toBe(false)
  })

  test('LABEL_OVERFLOW fires on an over-cap title and slice label', () => {
    const long = 'X'.repeat(80)
    const title = verifyMermaid(pie(`pie title ${long}\n  "A" : 1`))
    expect(title.warnings.find(w => w.code === 'LABEL_OVERFLOW')).toMatchObject({ target: 'title', limit: 40 })
    const slice = verifyMermaid(pie(`pie\n  "${long}" : 1`))
    expect(slice.warnings.find(w => w.code === 'LABEL_OVERFLOW')).toBeDefined()
  })

  test('mutated chart renders through the legacy renderer', async () => {
    const { renderMermaidSVG } = await import('../agent/index.ts')
    const d = apply(pie(), { kind: 'set_title', title: 'Rendered' })
    const svg = renderMermaidSVG(d)
    expect(svg).toContain('<svg')
    expect(svg).toContain('Rendered')
  })
})

describe('pie corpus round-trip (every testdata sample)', () => {
  // testdata files are `<source>\n---\n<expected render>`; we round-trip only
  // the source half. Structured bodies normalize to canonical source, so the
  // contract here is canonical round-trip STABILITY (serialize(parse(...)) is
  // idempotent), matching the cross-family corpus gate. Opaque samples would
  // round-trip byte-verbatim instead.
  const TESTDATA = join(import.meta.dir, 'testdata')
  const samples: Array<[string, string]> = []
  for (const variant of ['ascii', 'unicode']) {
    const dir = join(TESTDATA, variant)
    for (const f of readdirSync(dir).filter(n => /^pie_/.test(n))) {
      const raw = readFileSync(join(dir, f), 'utf8')
      const src = raw.split(/^---$/m)[0]!.replace(/\n+$/, '\n')
      samples.push([`${variant}/${f}`, src])
    }
  }

  test('at least three pie samples are present', () => {
    expect(samples.length).toBeGreaterThanOrEqual(3)
  })

  for (const [name, src] of samples) {
    test(`${name}: parses structured, verifies, round-trips stably`, () => {
      const r = parseMermaid(src)
      expect(r.ok).toBe(true)
      if (!r.ok) return
      expect(r.value.body.kind).toBe('pie')
      const s1 = serializeMermaid(r.value)
      const r2 = parseMermaid(s1)
      expect(r2.ok).toBe(true)
      if (!r2.ok) return
      // Idempotent canonical round-trip + structurally identical body.
      expect(serializeMermaid(r2.value)).toBe(s1)
      expect(r2.value.body).toEqual(r.value.body)
    })
  }
})

describe('pie round-trip property', () => {
  const labelArb = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,12}[A-Za-z0-9]$/)
  const valueArb = fc.oneof(
    fc.integer({ min: 1, max: 1000 }),
    fc.constantFrom(0.1, 2.5, 3.14, 99.99, 0.5),
  )

  test('parse(serialize(parse(src))) is identity on generated charts', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.option(labelArb, { nil: undefined }),
        fc.uniqueArray(fc.record({ label: labelArb, value: valueArb }), {
          minLength: 1, maxLength: 6, selector: s => s.label,
        }),
        (showData, title, slices) => {
          const lines = [showData ? 'pie showData' : 'pie']
          if (title) lines.push(`  title ${title}`)
          for (const s of slices) lines.push(`  "${s.label}" : ${s.value}`)
          const d = pie(lines.join('\n'))
          const expected = { showData, title, slices }
          const meaning = (diagram: PieValidDiagram) => ({
            showData: diagram.body.showData,
            title: diagram.body.title,
            slices: diagram.body.slices.map(({ label, value }) => ({ label, value })),
          })
          expect(meaning(d)).toEqual(expected)
          const out = serializeMermaid(d)
          const d2 = pie(out)
          expect(meaning(d2)).toEqual(expected)
          expect(serializeMermaid(d2)).toBe(out)
        },
      ),
      fcParameters({ numRuns: 50 }),
    )
  })

  test('canonical number format survives 0.1, integers, and decimals', () => {
    const d = pie('pie\n  "a" : 0.1\n  "b" : 42\n  "c" : 3.14')
    const out = serializeMermaid(d)
    expect(out).toContain('"a" : 0.1')
    expect(pie(out).body.slices.map(s => s.value)).toEqual([0.1, 42, 3.14])
  })
})
