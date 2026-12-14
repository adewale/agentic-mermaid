import '../index.ts'
import { describe, expect, spyOn, test } from 'bun:test'
import { BUILTIN_FAMILY_METADATA } from '../agent/families.ts'
import { renderMermaidASCIIWithReceipt } from '../ascii/index.ts'
import * as terminalCertification from '../ascii/terminal-certification.ts'
import { certifyTerminalLayout, TERMINAL_CERTIFICATION_LIMITS } from '../ascii/terminal-certification.ts'
import { measuredText, TerminalDocument, type TerminalOwner, terminalDocumentOf } from '../ascii/terminal-document.ts'
import { paintTerminalFrame, paintTerminalNote } from '../ascii/terminal-geometry.ts'
import { allocateTerminalRoute, paintTerminalRoute } from '../ascii/terminal-route.ts'
import type { ColorMode } from '../ascii/types.ts'
import { renderContractDigest } from '../render-contract.ts'
import { secureTerminalHtmlOutput } from '../terminal-security.ts'
import { flowchartTree } from '../../eval/shared/graph-fixtures.ts'

const owner = (id: string): TerminalOwner => ({ id, kind: 'node' })
const inspect = (document: TerminalDocument, colorMode: ColorMode = 'none') => {
  const encoded = document.serialize({ colorMode })
  return certifyTerminalLayout(document, colorMode === 'html' ? secureTerminalHtmlOutput(encoded) : encoded, colorMode)
}

function markerDocument(connected = false) {
  const document = new TerminalDocument(10, 4)
  const edge: TerminalOwner = { id: 'r', kind: 'edge', from: 'A', to: 'B', ...(connected ? { route: 'connected' as const } : {}) }
  paintTerminalFrame(document, { x: 0, y: 0, width: 3, height: 3 }, owner('A'), false)
  paintTerminalFrame(document, { x: 7, y: 0, width: 3, height: 3 }, owner('B'), false)
  document.port(edge, { nodeId: 'A', end: 'start', side: 'R', x: 3, y: 1, markers: [] })
  document.port(edge, { nodeId: 'B', end: 'end', side: 'L', x: 6, y: 1, markers: [{ shape: 'arrow', direction: 'R' }] })
  for (let x = 3; x < 6; x++) document.stroke(x, 1, 10, { owner: edge })
  document.marker(6, 1, { shape: 'arrow', direction: 'R' }, { owner: edge })
  document.textBlock(0, 3, measuredText('界 👩‍💻'), { owner: owner('wide') })
  return document
}

describe('final terminal cell certification', () => {
  test.each(BUILTIN_FAMILY_METADATA.map(family => [family.id, family.example] as const))('built-in %s exposes complete final cell evidence', (_id, source) => {
    const result = renderMermaidASCIIWithReceipt(source, { colorMode: 'none' })
    const certificate = result.receipt.layoutCertification
    expect(certificate).toMatchObject({ status: 'passed', unit: 'cell', scope: 'terminal-cells', coverage: { unownedCells: 0 }, budget: { exhausted: false } })
    expect(certificate?.issues).toEqual([])
  })

  test('State note attachments retain explicit marker expectations under strict safety', () => {
    const source = 'stateDiagram-v2\n s1 : Sa Sb\n s1 --> s2 : Ta Tb\n note right of s1 : Na Nb'
    const rendered = renderMermaidASCIIWithReceipt(source, { colorMode: 'none', layoutSafety: 'strict' })
    expect(rendered.text).toContain('Na Nb')
    expect(rendered.receipt.layoutCertification).toMatchObject({ status: 'passed', unit: 'cell', issues: [] })
  })

  test.each([
    ['vertical grid', 'xychart\nx-axis [comedy, romance, mystery, crime, other, last]\ny-axis 0 --> 30\nbar [12,2,20,25,17,24]', [12, 2, 20, 25, 17, 24], 1],
    [
      'vertical mixed series',
      'xychart\nx-axis [jan,feb,mar,apr,may,jun,jul,aug,sep,oct,nov,dec]\ny-axis 4000 --> 11000\nbar [5000,6000,7500,8200,9500,10500,11000,10200,9200,8500,7000,6000]\nline [5000,6000,7500,8200,9500,10500,11000,10200,9200,8500,7000,6000]',
      [5000, 6000, 7500, 8200, 9500, 10500, 11000, 10200, 9200, 8500, 7000, 6000],
      1,
    ],
    ['horizontal mixed series', 'xychart horizontal\nx-axis [A,B,C]\ny-axis 0 --> 30\nbar [2,17,24]\nline [2,17,24]', [2, 17, 24], 1],
    ['paired vertical bars', 'xychart\nx-axis [A,B,C,D,E,F]\ny-axis 4000 --> 11000\nbar [10500,11000,10200,9200,8500,7000]\nbar [10500,11000,10200,9200,8500,7000]', [10500, 11000, 10200, 9200, 8500, 7000], 2],
  ] as const)('retained %s value labels reserve their actual cells before plot paint', (_name, body, values, seriesCount) => {
    const source = `---\nconfig:\n  xyChart:\n    showDataLabel: true\n---\n${body}`
    for (const colorMode of ['none', 'ansi16', 'html'] as const) {
      const rendered = renderMermaidASCIIWithReceipt(source, { colorMode, layoutSafety: 'strict' })
      expect(rendered.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
      const document = terminalDocumentOf(rendered)!
      const allocations = [...document.layoutEvidence().textAllocations]
      for (let series = 0; series < seriesCount; series++)
        for (const [index, value] of values.entries()) {
          const allocation = allocations.find(item => item.owners.some(identity => identity.id === `series-${series}:value-${index}`))!
          expect(allocation.text.lines.map(line => line.map(cluster => cluster.glyph).join('')).join('\n')).toBe(String(value))
          for (const cluster of allocation.text.lines[0]!) {
            const cell = document.cell(allocation.x + cluster.x, allocation.y)!
            expect(cell.glyph).toBe(cluster.glyph)
            expect(cell.owners).toContainEqual(expect.objectContaining({ id: `series-${series}:value-${index}`, kind: 'label' }))
          }
          if (seriesCount > 1) expect(document.cell(allocation.x + Math.floor(allocation.text.width / 2), allocation.y + 1)?.owners).toContainEqual(expect.objectContaining({ id: `series-${series}`, kind: 'node' }))
        }
    }
  })

  test('cross-group Sequence message text reserves its full footprint before participant frames', () => {
    const source = 'sequenceDiagram\nbox Purple Alice & John\nparticipant A\nparticipant J\nend\nbox Another Group\nparticipant B\nparticipant C\nend\nA->>J: Hello John, how are you?\nJ->>A: Great!\nA->>B: Hello Bob, how is Charley?\nB->>C: Hello Charley, how are you?'
    for (const colorMode of ['none', 'ansi16', 'html'] as const) {
      const rendered = renderMermaidASCIIWithReceipt(source, { colorMode, layoutSafety: 'strict' })
      expect(rendered.receipt.layoutCertification).toMatchObject({ status: 'passed', issues: [] })
      const document = terminalDocumentOf(rendered)!
      const allocation = [...document.layoutEvidence().textAllocations].find(item => item.owners.some(identity => identity.id === 'message:2'))!
      expect(allocation.text.lines[0]!.map(cluster => cluster.glyph).join('')).toBe('Hello Bob, how is Charley?')
      for (const cluster of allocation.text.lines[0]!) {
        const cell = document.cell(allocation.x + cluster.x, allocation.y)!
        expect(cell.glyph).toBe(cluster.glyph)
        expect(cell.owners).toContainEqual(expect.objectContaining({ id: 'message:2', kind: 'edge', from: 'A', to: 'B' }))
      }
    }
  })

  test.each(['none', 'ansi16', 'html'] as const)('binds stable certification to the actual %s output', colorMode => {
    // Report-mode text-only callers must not pay for certification
    // (docs/layout-certification.md). Internal evidence enumeration is free
    // to change; the expensive certificate boundary is the work budget.
    const certify = spyOn(terminalCertification, 'certifyTerminalLayout')
    try {
      const result = renderMermaidASCIIWithReceipt('flowchart LR\n A["界 & <b>wide</b>"] --> B[Done]', { colorMode })
      expect(result.text).toContain('界')
      expect(certify).not.toHaveBeenCalled()
      const certificate = structuredClone(result.receipt.layoutCertification)
      expect(certificate).toMatchObject({ version: 1, scope: 'terminal-cells', unit: 'cell', status: 'passed', outputDigest: renderContractDigest(result.text), budget: { exhausted: false } })
      expect(certify).toHaveBeenCalled()
      expect(result.receipt.layoutCertification).toEqual(certificate)
    } finally {
      certify.mockRestore()
    }
  })

  test('retains every measured occurrence through grouped composition and readable reflection', () => {
    const layer = new TerminalDocument(12, 5),
      identity = owner('value'),
      first = measuredText('界\n\nB'),
      second = measuredText('🧑🏽‍💻')
    layer.textBlock(1, 0, first, { owner: identity, textGroup: 'label' })
    layer.textBlock(8, 1, second, { owner: identity, textGroup: 'label' })
    const document = new TerminalDocument()
    document.overlay(layer, 2, 1)
    document.flip(true, true)
    const allocations = [...document.layoutEvidence().textAllocations]
    expect(allocations).toHaveLength(2)
    expect(allocations[0]!.text).toBe(first)
    expect(allocations[1]!.text).toBe(second)
    expect(inspect(document)).toMatchObject({ status: 'passed', coverage: { textAllocations: 2, textClusters: 3 } })
    expect(inspect(layer).status).toBe('passed')
  })

  test.each(['whole-document', 'partial-compartment', 'scoped-overlay'] as const)('retains semantic attribution from the actual %s composition boundary', boundary => {
    const document = new TerminalDocument(),
      identity = owner('actual')
    if (boundary === 'scoped-overlay') {
      const layer = new TerminalDocument()
      layer.textBlock(0, 0, measuredText('界 AB'))
      document.scope(identity, () => document.overlay(layer, 1, 1))
    } else {
      document.textBlock(0, 0, measuredText('界 AB'), boundary === 'whole-document' ? {} : { owner: identity })
      if (boundary === 'whole-document') document.attribute(identity)
      else document.attributeWithin({ id: 'field', kind: 'compartment', parent: { id: identity.id, kind: 'node' } }, { x: 3, y: 0, width: 2, height: 1 })
    }
    document.flip(true, true)
    expect(inspect(document).status).toBe('passed')
    const allocation = [...document.layoutEvidence().textAllocations][0]!
    const x = allocation.x + (boundary === 'partial-compartment' ? 3 : 0),
      y = allocation.y
    // The forged owner is also declared, so an identity tally cannot detect the reassignment.
    const replacement = boundary === 'partial-compartment' ? document.owners([identity]) : document.owners([owner('other')])
    document.cell(x, y)!.owners = replacement
    const certificate = inspect(document)
    expect(certificate.status).toBe('failed')
    expect(certificate.issues).toContainEqual(expect.objectContaining({ code: 'TERMINAL_TEXT_OWNER_CHANGED', elementId: boundary === 'partial-compartment' ? 'field' : identity.id }))
  })

  test('retains an entirely empty measured allocation without fabricating occupied cells', () => {
    const document = new TerminalDocument(),
      prepared = measuredText(['', ''])
    document.textBlock(0, 0, prepared, { owner: owner('blank') })
    const layer = new TerminalDocument()
    layer.overlay(document, 2, 1)
    layer.flip(false, true)
    expect([...layer.layoutEvidence().textAllocations][0]!.text).toBe(prepared)
    expect(layer.occupiedCells).toBe(0)
    expect(inspect(layer)).toMatchObject({ status: 'passed', coverage: { cells: 0, textAllocations: 1, textClusters: 0 } })
  })

  test('checks final wide graphemes and endpoint markers against retained allocations', () => {
    const document = markerDocument()
    expect(inspect(document)).toMatchObject({ status: 'passed', coverage: { ports: 2, markerContracts: 2 } })
    // Fault injection represents a corrupt final paint adapter after successful allocation.
    document.cell(1, 3)!.glyph = 'x'
    document.cell(6, 1)!.marker = { shape: 'open-arrow', direction: 'R' }
    const certificate = certifyTerminalLayout(document, document.layoutEvidence().emittedText!, 'none')
    expect(certificate.status).toBe('failed')
    expect(certificate.issues.map(issue => issue.code)).toEqual(expect.arrayContaining(['TERMINAL_OUTPUT_CELLS', 'TERMINAL_GRAPHEME_HEAD', 'TERMINAL_GRAPHEME_SPLIT', 'TERMINAL_MARKER_CONTRACT_FAILED']))
  })

  test('rejects same-width primitive substitutions and split wide-character ownership', () => {
    const document = markerDocument()
    document.cell(4, 1)!.glyph = '|'
    document.cell(1, 3)!.owners = document.owners([owner('foreign')])
    const certificate = inspect(document)
    expect(certificate.status).toBe('failed')
    expect(certificate.issues.map(issue => issue.code)).toEqual(expect.arrayContaining(['TERMINAL_PRIMITIVE_GLYPH_CHANGED', 'TERMINAL_GRAPHEME_OWNER_SPLIT']))
  })

  test('does not equate a measured count with retained text or ownership', () => {
    const document = new TerminalDocument()
    document.textBlock(0, 0, measuredText('AB'), { owner: owner('authored') })
    document.cell(1, 0)!.glyph = 'Z'
    const output = document.serialize()
    expect(certifyTerminalLayout(document, output, 'none').issues).toContainEqual(expect.objectContaining({ code: 'TERMINAL_TEXT_CHANGED', elementId: 'authored' }))
    document.cell(0, 0)!.owners = new TerminalDocument().owners([owner('foreign')])
    const certificate = certifyTerminalLayout(document, document.serialize(), 'none')
    expect(certificate.status).toBe('failed')
    expect(certificate.issues.map(issue => issue.code)).toEqual(expect.arrayContaining(['TERMINAL_TEXT_OWNER_CHANGED', 'TERMINAL_CELL_OWNER_UNKNOWN']))
  })

  test('checks explicit membership and endpoint identities without inferring from boxes', () => {
    const document = new TerminalDocument()
    const parent: TerminalOwner = { id: 'group', kind: 'cluster', members: ['child'] }
    document.element(parent)
    document.element({ id: 'other', kind: 'cluster' })
    document.text(0, 0, 'child', { owner: { id: 'child', kind: 'node', parent: { id: 'other', kind: 'cluster' } } })
    document.port({ id: 'edge', kind: 'edge', from: 'group', to: 'child' }, { end: 'end', nodeId: 'other', side: 'L', x: 6, y: 0, markers: [] })
    const certificate = inspect(document)
    expect(certificate.status).toBe('failed')
    expect(certificate.issues.map(issue => issue.code)).toEqual(expect.arrayContaining(['TERMINAL_MEMBERSHIP_MISMATCH', 'TERMINAL_PORT_ENDPOINT_MISMATCH']))
  })

  // A stub: a junction arm leading to no stroke, marker, label, card or port
  // (a shared trunk's fixed junction glyph once drew one, and passed). A
  // spur: a branch whose own cells all meet, ending in a half glyph in open
  // space (a route doubling back over itself once drew one, and passed).
  test.each(['gap', 'foreign', 'corner', 'label', 'missing-face', 'stub', 'spur'] as const)('rejects a declared connected route with misleading %s ink', damage => {
    const document = markerDocument(true)
    expect(inspect(document).status).toBe('passed')
    if (damage === 'foreign') document.cell(4, 1)!.owners = document.owners([owner('foreign')])
    else if (damage === 'label') document.textBlock(4, 1, measuredText('x'), { owner: { id: 'r', kind: 'edge' } })
    else if (damage === 'spur') {
      document.cell(4, 1)!.stroke = { mask: 11 }
      document.cell(4, 1)!.glyph = '┴'
      document.stroke(4, 0, 4, { owner: { id: 'r', kind: 'edge', from: 'A', to: 'B', route: 'connected' } })
    } else if (damage === 'corner' || damage === 'stub') {
      document.cell(4, 1)!.stroke = { mask: damage === 'corner' ? 3 : 11 }
      document.cell(4, 1)!.glyph = damage === 'corner' ? '└' : '┴'
    } else document.cell(damage === 'missing-face' ? 2 : 4, 1)!.glyph = ' '
    const certificate = inspect(document)
    const code = { 'missing-face': 'TERMINAL_ROUTE_CONTACT_FAILED', stub: 'TERMINAL_ROUTE_STUB', spur: 'TERMINAL_ROUTE_STUB' }[damage as string] ?? 'TERMINAL_ROUTE_DISCONNECTED'
    expect(certificate.issues).toContainEqual(expect.objectContaining({ code, elementId: 'r' }))
  })

  // An edge label sits on a straight run of its own route: a turn under the
  // text reads as a straight route, or as one ending at its label.
  test.each([['turn', 4, 1, 'failed'], ['straight run', 5, 2, 'passed']] as const)('checks an edge label over a %s of its own route', (_case, x, y, status) => {
    const document = new TerminalDocument(10, 7)
    const edge: TerminalOwner = { id: 'r', kind: 'edge', from: 'A', to: 'B' }
    paintTerminalFrame(document, { x: 0, y: 0, width: 3, height: 3 }, owner('A'), false)
    paintTerminalFrame(document, { x: 7, y: 3, width: 3, height: 3 }, owner('B'), false)
    document.port(edge, { nodeId: 'A', end: 'start', side: 'R', x: 3, y: 1, markers: [] })
    document.port(edge, { nodeId: 'B', end: 'end', side: 'L', x: 6, y: 4, markers: [{ shape: 'arrow', direction: 'R' }] })
    for (const [cx, cy, mask] of [[3, 1, 10], [4, 1, 10], [5, 1, 12], [5, 2, 5], [5, 3, 5], [5, 4, 3]] as const) document.stroke(cx, cy, mask, { owner: edge })
    document.marker(6, 4, { shape: 'arrow', direction: 'R' }, { owner: edge })
    document.textBlock(x, y, measuredText(_case === 'turn' ? 'ab' : 'a'), { owner: edge })
    const certificate = inspect(document)
    expect(certificate.issues.filter(issue => issue.code === 'TERMINAL_LABEL_OVER_TURN').length).toBe(status === 'failed' ? 1 : 0)
    expect(certificate.status).toBe(status)
  })

  // A concurrency region is an undrawn container bounded by its composite's
  // sides and a divider. A transition between two of its states stays in
  // it: drawn across the divider it would read as joining two regions. A
  // self-loop stays inside the drawn frame of the container holding its
  // node, clear of the border (mermaid#5876's `.provide` crossed it).
  test.each([
    ['a route between two states of one region', 'inside it', 5, 'passed'],
    ['a route between two states of one region', 'out across its divider', 8, 'failed'],
    ['a self-loop in a drawn container', 'inside it', 6, 'passed'],
    ['a self-loop in a drawn container', 'along its border', 7, 'failed'],
    ['a self-loop in a drawn container', 'out across its frame', 9, 'failed'],
  ] as const)('checks %s running %s', (route, _case, far, status) => {
    const loop = route.startsWith('a self-loop')
    const document = new TerminalDocument(11, 9)
    const region: TerminalOwner = { id: 'R', kind: loop ? 'subgraph' : 'cluster', members: loop ? ['A'] : ['A', 'B'] }
    const edge: TerminalOwner = { id: 'r', kind: 'edge', from: 'A', to: loop ? 'A' : 'B' }
    if (loop) paintTerminalFrame(document, { x: 0, y: 0, width: 8, height: 9 }, region, false)
    else document.region(region, { x: 0, y: 0, width: 7, height: 9 })
    const member = (id: string): TerminalOwner => ({ ...owner(id), parent: { id: 'R', kind: region.kind! } })
    if (loop) paintTerminalFrame(document, { x: 1, y: 1, width: 3, height: 7 }, member('A'), false)
    else {
      paintTerminalFrame(document, { x: 1, y: 1, width: 3, height: 3 }, member('A'), false)
      paintTerminalFrame(document, { x: 1, y: 5, width: 3, height: 3 }, member('B'), false)
    }
    document.port(edge, { nodeId: 'A', end: 'start', side: 'R', x: 4, y: 2, markers: [] })
    document.port(edge, { nodeId: loop ? 'A' : 'B', end: 'end', side: 'R', x: 4, y: 6, markers: [{ shape: 'arrow', direction: 'L' }] })
    for (let x = 4; x < far; x++) document.stroke(x, 2, 10, { owner: edge })
    document.stroke(far, 2, 12, { owner: edge })
    for (let y = 3; y < 6; y++) document.stroke(far, y, 5, { owner: edge })
    document.stroke(far, 6, 9, { owner: edge })
    for (let x = 5; x < far; x++) document.stroke(x, 6, 10, { owner: edge })
    document.marker(4, 6, { shape: 'arrow', direction: 'L' }, { owner: edge })
    const certificate = inspect(document)
    expect([...new Set(certificate.issues.filter(issue => issue.code === 'TERMINAL_PARENT_FRAME_BREACH').map(issue => issue.elementId))]).toEqual(status === 'failed' ? ['r'] : [])
    expect(certificate.status).toBe(status)
  })

  test.each(['ancestor', 'unrelated', 'wrong-kind', 'wrong-face'] as const)('checks explicit physical container contacts against authored item ancestry: %s', contact => {
    const document = new TerminalDocument(12, 5)
    const group: TerminalOwner = { id: 'G', kind: 'group', members: ['A'] }
    const edge: TerminalOwner = { id: 'r', kind: 'edge', from: 'A', to: 'B' }
    document.region(group, { x: 0, y: 0, width: 5, height: 5 })
    document.region({ ...owner('A'), parent: { id: 'G', kind: 'group' } }, { x: 1, y: 1, width: 3, height: 3 })
    document.region(owner('B'), { x: 9, y: 1, width: 3, height: 3 })
    // The unrelated boundary is a second group on G's rectangle; A, drawn
    // inside it without belonging to it, also fails there.
    if (contact === 'unrelated') document.region({ id: 'other', kind: 'group' }, { x: 0, y: 0, width: 5, height: 5 })
    // The same string can name a different typed surface; its rectangle is not authority.
    document.region(owner('G'), { x: 0, y: 0, width: 5, height: 5 })
    document.port(edge, { nodeId: 'A', boundary: { id: contact === 'unrelated' ? 'other' : 'G', kind: contact === 'wrong-kind' ? 'node' : 'group' }, end: 'start', side: contact === 'wrong-face' ? 'T' : 'R', x: 5, y: 2, markers: [{ shape: 'arrow', direction: contact === 'wrong-face' ? 'B' : 'L' }] })
    document.port(edge, { nodeId: 'B', end: 'end', side: 'L', x: 8, y: 2, markers: [{ shape: 'arrow', direction: 'R' }] })
    document.marker(5, 2, { shape: 'arrow', direction: contact === 'wrong-face' ? 'B' : 'L' }, { owner: edge })
    for (let x = 6; x < 8; x++) document.stroke(x, 2, 10, { owner: edge })
    document.marker(8, 2, { shape: 'arrow', direction: 'R' }, { owner: edge })
    if (contact === 'wrong-face') expect(() => inspect(document)).toThrow('Terminal marker contract failed')
    else {
      const certificate = inspect(document)
      if (contact === 'ancestor') expect(certificate.status).toBe('passed')
      else expect(certificate.issues).toContainEqual(expect.objectContaining({ code: 'TERMINAL_PORT_BOUNDARY_MISMATCH', elementId: 'r' }))
    }
  })

  test('checks owned content against allocated container frames without treating hierarchy as a guessed box', () => {
    const rendered = renderMermaidASCIIWithReceipt('flowchart LR\nsubgraph outer[Outer]\nsubgraph inner[Inner]\nA["界 A"] --> B[B]\nend\nend\nB --> C[C]', { colorMode: 'none' })
    expect(rendered.receipt.layoutCertification?.status).toBe('passed')
    for (const annotationTarget of [undefined, { id: 'frame', kind: 'cluster' as const }]) {
      const document = new TerminalDocument()
      document.region({ id: 'frame', kind: 'cluster', members: ['child'] }, { x: 0, y: 0, width: 2, height: 2 })
      document.textBlock(3, 1, measuredText('outside'), { owner: { id: 'child', kind: 'node', parent: { id: 'frame', kind: 'cluster' }, annotationTarget } })
      expect(inspect(document)).toMatchObject({ status: 'failed', issues: [expect.objectContaining({ code: 'TERMINAL_PARENT_FRAME_BREACH', elementId: 'child' })] })
    }
  })

  // An opaque note drawn across a nested namespace's border once passed: its
  // surface replaced the border ink, and no containment check looked at a
  // card that is no member of the frame.
  test.each([
    ['an unrelated card', { id: 'note', kind: 'node' }, ['card'], 'TERMINAL_FRAME_OCCLUDED'],
    ['a member card', { id: 'note', kind: 'node', parent: { id: 'outer', kind: 'group' } }, ['card', 'note'], 'TERMINAL_FRAME_OCCLUDED'],
    ['a route', { id: 'note', kind: 'edge' }, ['card'], undefined],
    // A note crossing the border of the container that holds its target sits with that target.
    ['a note on a member', { id: 'note', kind: 'node', annotationTarget: { id: 'card', kind: 'node' } }, ['card'], undefined],
  ] as const)('a container border painted over by %s', (_, painter, members, code) => {
    const document = new TerminalDocument()
    paintTerminalFrame(document, { x: 0, y: 0, width: 20, height: 8 }, { id: 'outer', kind: 'group', members: [...members] }, false)
    paintTerminalFrame(document, { x: 2, y: 2, width: 7, height: 3 }, { id: 'card', kind: 'node', parent: { id: 'outer', kind: 'group' } }, false)
    if (painter.kind === 'edge') for (let x = 16; x < 24; x++) document.stroke(x, 3, 10, { owner: painter })
    else paintTerminalNote(document, { x: 14, y: 2, width: 10, height: 3 }, ['hi'], painter, false)
    const issues = inspect(document).issues.filter(issue => issue.code === 'TERMINAL_FRAME_OCCLUDED')
    expect(issues).toEqual(code ? [expect.objectContaining({ code, elementId: 'note', cell: { column: 19, row: 2 } })] : [])
  })

  // `inner` (in `outer`) spans columns 2-13; a card at columns 4-8 touches no
  // border. `member` belongs to `inner`; `loose` stands outside both.
  test.each([
    ['a member of the inner frame', { id: 'inner', kind: 'group' }, undefined, []],
    ['a member of the outer frame only', { id: 'outer', kind: 'group' }, undefined, ['inner']],
    // Both frames are foreign; the issue names the first, the outer one.
    ['a card of no container', undefined, undefined, ['outer']],
    // A note sits with what it annotates.
    ['a note on a member of the inner frame', undefined, 'member', []],
    ['a note on a card outside both frames', undefined, 'loose', ['outer']],
  ] as const)('a card wholly inside frames, as %s', (_, parent, annotates, intruded) => {
    const document = new TerminalDocument()
    paintTerminalFrame(document, { x: 0, y: 0, width: 30, height: 12 }, { id: 'outer', kind: 'group', members: parent?.id === 'outer' ? ['inner', 'card'] : ['inner'] }, false)
    paintTerminalFrame(document, { x: 2, y: 2, width: 12, height: 7 }, { id: 'inner', kind: 'group', parent: { id: 'outer', kind: 'group' }, members: parent?.id === 'inner' ? ['card', 'member'] : ['member'] }, false)
    paintTerminalFrame(document, { x: 9, y: 3, width: 3, height: 3 }, { id: 'member', kind: 'node', parent: { id: 'inner', kind: 'group' } }, false, true)
    paintTerminalFrame(document, { x: 32, y: 3, width: 3, height: 3 }, { id: 'loose', kind: 'node' }, false, true)
    paintTerminalFrame(document, { x: 4, y: 4, width: 5, height: 3 }, { id: 'card', kind: 'node', ...(parent ? { parent } : {}), ...(annotates ? { annotationTarget: { id: annotates, kind: 'node' as const } } : {}) }, false, true)
    const issues = inspect(document).issues.filter(issue => issue.code === 'TERMINAL_FRAME_INTRUDED')
    expect(issues.map(issue => [issue.elementId, issue.message.match(/container (\w+)/)?.[1]])).toEqual(intruded.map(frame => ['card', frame]))
  })

  // A sequence box holds its participants and the notes on them; a note over
  // participants on both sides of its border crosses it.
  test.each([
    ['a note over both members', 'Note over A,B: shared note', true],
    ['a wide note over the first member', 'Note over A: a note wider than its participant', true],
    ['a note left of the first member', 'Note left of A: left note', true],
    ['a note right of the last member', 'Note right of B: right of b', true],
    ['a note across the border', 'Note over B,C: crosses box', false],
  ] as const)('a sequence box certifies %s', (_, note, inside) => {
    for (const useAscii of [false, true]) {
      const result = renderMermaidASCIIWithReceipt(`sequenceDiagram\nbox Team\nparticipant A\nparticipant B\nend\nparticipant C\nA->>B: a longer message\n${note}`, { useAscii, colorMode: 'none' })
      expect(result.receipt.layoutCertification, result.text).toMatchObject({ status: 'passed', issues: [] })
      const regions = terminalDocumentOf(result)!.regions()
      const box = regions.find(region => region.kind === 'group')!, card = regions.find(region => region.kind === 'node' && region.projectedText?.includes(note.split(': ')[1]!))!
      const within = card.canvasColStart > box.canvasColStart && card.canvasColEnd < box.canvasColEnd
      expect(within, result.text).toBe(inside)
    }
  })

  // A route drawn along a container's or a card's border reads as part of
  // the frame. The frame spans columns 0-9 and rows 0-5 of the listed
  // coordinates (painted one row down, so a route can start above it). A
  // route along a note's border once passed: only container borders were
  // checked.
  test.each((['subgraph', 'node'] as const).flatMap(kind => ([
    ['along the top border', [[3, 0, 10], [4, 0, 10], [5, 0, 10]], 'failed'],
    ['along a side', [[9, 2, 5], [9, 3, 5]], 'failed'],
    ['turning onto the border', [[4, -1, 5], [4, 0, 6], [5, 0, 10]], 'failed'],
    ['across the top border', [[4, -1, 5], [4, 0, 5], [4, 1, 5]], 'passed'],
    ['ending in a junction on a side', [[9, 2, 7], [10, 2, 10]], 'passed'],
  ] as const).map(([name, cells, status]) => [kind, name, cells, status] as const)))('a route %s %s', (kind, _, cells, status) => {
    const document = new TerminalDocument()
    paintTerminalFrame(document, { x: 0, y: 1, width: 10, height: 6 }, kind === 'subgraph' ? { id: 'frame', kind, members: [] } : { id: 'frame', kind }, false)
    for (const [x, y, mask] of cells) document.stroke(x, y + 1, mask, { owner: { id: 'route', kind: 'edge' } })
    const issues = inspect(document).issues.filter(issue => issue.code === 'TERMINAL_FRAME_OCCLUDED')
    expect(issues.length > 0 ? 'failed' : 'passed').toBe(status)
  })

  // A frame a producer declares is closed in the drawn cells: four corners
  // and unbroken sides. Its own title or fold, a route's junction and the end
  // marker of a route to it may replace border cells, and so may declared
  // openings; anything else breaks it. Reflection carries the frame with its
  // cells (a note's fold keeps its corner and the border stays closed).
  const box = { x: 0, y: 0, width: 8, height: 5 }
  const frame = (owner: TerminalOwner) => (document: TerminalDocument) => paintTerminalFrame(document, box, owner, false)
  const group: TerminalOwner = { id: 'card', kind: 'group' }
  test.each([
    ['closed', frame(group), 'passed'],
    ['under a foreign label on its top side', (document: TerminalDocument) => { frame(group)(document); document.text(2, 0, 'x', { owner: { id: 'label', kind: 'label' } }) }, 'failed'],
    ['with a corner blanked by another owner', (document: TerminalDocument) => { frame(group)(document); document.put(7, 4, ' ', { owner: { id: 'other', kind: 'node' }, kind: 'mark' }) }, 'failed'],
    ['titled on its top side, spaces included', (document: TerminalDocument) => { frame(group)(document); document.text(1, 0, 'a b', { owner: group }) }, 'passed'],
    ['met by a route junction', (document: TerminalDocument) => { frame(group)(document); document.stroke(7, 2, 2, { owner: { id: 'route', kind: 'edge' } }); document.stroke(8, 2, 10, { owner: { id: 'route', kind: 'edge' } }) }, 'passed'],
    ['replaced by the end marker of a route to it', (document: TerminalDocument) => { frame(group)(document); document.put(3, 4, '▲', { owner: { id: 'route', kind: 'edge', from: 'elsewhere', to: 'card' }, kind: 'marker' }) }, 'passed'],
    ['replaced by the marker of a route to another card', (document: TerminalDocument) => { frame(group)(document); document.put(3, 4, '▲', { owner: { id: 'route', kind: 'edge', from: 'elsewhere', to: 'other' }, kind: 'marker' }) }, 'failed'],
    ['folded as a note', (document: TerminalDocument) => paintTerminalNote(document, box, ['n'], { id: 'note', kind: 'node' }, false), 'passed'],
  ] as const)('a declared frame %s', (_, paint, status) => {
    for (const [horizontal, vertical] of [[false, false], [true, false], [false, true], [true, true]] as const) {
      const document = new TerminalDocument()
      paint(document)
      document.flip(horizontal, vertical)
      const issues = inspect(document).issues.filter(issue => issue.code === 'TERMINAL_FRAME_OPEN')
      expect(issues.length > 0 ? 'failed' : 'passed').toBe(status)
    }
  })

  test('a frame opening its producer declares stays open', () => {
    const document = new TerminalDocument()
    paintTerminalFrame(document, box, group, false, false, (x, y) => y === 0 && x > 1 && x < 5)
    document.flip(true, false)
    expect(inspect(document).issues.filter(issue => issue.code === 'TERMINAL_FRAME_OPEN')).toEqual([])
  })

  // A fragment frame drawn along a box's border merges into it, so the two
  // frames read as one. Sequence still lays a fragment over its participants'
  // box border; until it insets the frame, certification reports it. A
  // fragment beside the box, crossing nothing, passes.
  test.each([
    ['inside the box', 'alt ok\nA->>B: hi\nend', 'failed'],
    ['across the box', 'loop every\nA->>C: hi\nend', 'failed'],
    ['outside the box', 'loop every\nC->>C: hi\nend', 'passed'],
  ] as const)('a sequence fragment %s', (_, fragment, status) => {
    for (const useAscii of [false, true]) {
      const result = renderMermaidASCIIWithReceipt(`sequenceDiagram\nbox Team\nparticipant A\nparticipant B\nend\nparticipant C\n${fragment}`, { useAscii, colorMode: 'none' })
      const certification = result.receipt.layoutCertification!
      expect(certification.status, result.text).toBe(status)
      expect(certification.issues.map(issue => [issue.code, 'elementId' in issue ? issue.elementId : undefined]), result.text).toEqual(status === 'failed' ? certification.issues.map(() => ['TERMINAL_FRAME_OCCLUDED', 'block:0']) : [])
    }
  })

  test.each(['node', 'cluster'] as const)('annotation targets resolve by identity without implying %s containment', kind => {
    const target: TerminalOwner = { id: 'target', kind, members: [] }
    const valid = new TerminalDocument()
    valid.region(target, { x: 0, y: 0, width: 2, height: 2 })
    valid.textBlock(3, 0, 'Note', { owner: { id: 'note', kind: 'node', annotationTarget: { id: 'target', kind } } })
    expect(structuredClone(inspect(valid))).toMatchObject({ status: 'passed', issues: [] })
    for (const reference of [
      { id: 'missing', kind },
      { id: 'target', kind: kind === 'node' ? ('cluster' as const) : ('node' as const) },
    ]) {
      const invalid = new TerminalDocument()
      invalid.region(target, { x: 0, y: 0, width: 2, height: 2 })
      invalid.textBlock(3, 0, 'Note', { owner: { id: 'note', kind: 'node', annotationTarget: reference } })
      expect(structuredClone(inspect(invalid))).toMatchObject({ status: 'unverified', issues: [expect.objectContaining({ code: 'TERMINAL_ANNOTATION_TARGET_UNAVAILABLE', elementId: 'note' })] })
      expect(invalid.regions().find(region => region.id === 'note')?.annotationTarget).toEqual(reference)
    }
  })

  test('preserves intentional bundles, perpendicular crossings and numeric-mark occlusion', () => {
    const document = new TerminalDocument()
    const first: TerminalOwner = { id: 'first', kind: 'edge', bundle: 'trunk' },
      second: TerminalOwner = { id: 'second', kind: 'edge', bundle: 'trunk' }
    for (let x = 0; x < 5; x++) {
      document.stroke(x, 2, 10, { owner: first })
      document.stroke(x, 2, 10, { owner: second })
    }
    document.stroke(2, 1, 5, { owner: { id: 'crossing', kind: 'edge' } })
    document.stroke(2, 2, 5, { owner: { id: 'crossing', kind: 'edge' } })
    document.numericMark(3, 2, { axis: 'vertical', coverage: 3 }, { owner: { id: 'point', kind: 'node' } })
    expect(inspect(document).status).toBe('passed')
    expect(document.cell(3, 2)!.occludedOwners?.map(identity => identity.id)).toEqual(['first', 'second'])
  })

  test('reports missing geometry/ownership/measurement as unverified and declared projections separately', () => {
    expect(certifyTerminalLayout(undefined, 'arbitrary text', 'none')).toMatchObject({ status: 'unverified', issues: [expect.objectContaining({ code: 'TERMINAL_DOCUMENT_UNAVAILABLE' })] })
    const document = new TerminalDocument()
    document.text(0, 0, 'label')
    document.report({ code: 'TERMINAL_FAMILY_PROJECTION', feature: 'radar.axes', message: 'A family-owned ruler retains polar values in ordered rows.' })
    const certificate = inspect(document)
    expect(certificate).toMatchObject({ status: 'unverified', coverage: { unownedCells: 5 }, projections: [{ feature: 'radar.axes' }] })
    document.attribute(owner('label'))
    expect(inspect(document).status).toBe('passed')
    expect(certifyTerminalLayout(document, 'different', 'none').issues[0]?.code).toBe('TERMINAL_OUTPUT_MISMATCH')
  })

  test('bounds final inspection and never reports an exhausted check as passed', () => {
    const document = markerDocument(),
      output = document.serialize()
    const certificate = certifyTerminalLayout(document, output, 'none', { ...TERMINAL_CERTIFICATION_LIMITS, maxOperations: 5 })
    expect(certificate).toMatchObject({ status: 'unverified', budget: { operations: 5, maxOperations: 5, exhausted: true } })
    expect(certificate.issues).toContainEqual(expect.objectContaining({ code: 'TERMINAL_CERTIFICATION_LIMIT' }))
    const tooLarge = certifyTerminalLayout(document, output, 'none', { ...TERMINAL_CERTIFICATION_LIMITS, maxOutputCodeUnits: 1 })
    expect(tooLarge).toMatchObject({ status: 'unverified', budget: { exhausted: true } })
    expect(tooLarge.outputDigest).toBeUndefined()
    expect(() => certifyTerminalLayout(document, output, 'none', { ...TERMINAL_CERTIFICATION_LIMITS, maxOperations: Infinity })).toThrow(RangeError)
  })

  test('a rejected allocation produces an explicit failed cell contract rather than disappearing', () => {
    const document = new TerminalDocument()
    document.textBlock(0, 0, measuredText('kept'), { owner: owner('first') })
    expect(document.textBlock(0, 0, measuredText('lost'), { owner: owner('second') })).toBeUndefined()
    expect(inspect(document)).toMatchObject({ status: 'failed', issues: [expect.objectContaining({ code: 'TERMINAL_TEXT_COLLISION' })] })
  })
})

describe('original owner stroke directions', () => {
  const edge = (id: string, bundle?: string): TerminalOwner => ({ id, kind: 'edge', ...(bundle ? { bundle } : {}) })
  const crossing = (a = 10, b = 5) => {
    const document = new TerminalDocument()
    document.stroke(1, 1, a, { owner: edge('A') })
    document.stroke(1, 1, b, { owner: edge('B') })
    return document
  }
  test.each([
    [12, 5],
    [12, 3],
  ])('unbundled masks %i and %i cannot borrow straight crossing directions', (a, b) => {
    const document = crossing(a, b)
    expect(inspect(document)).toMatchObject({ status: 'failed', issues: expect.arrayContaining([expect.objectContaining({ code: 'TERMINAL_ROUTE_OVERLAP' })]) })
  })
  test.each([
    [10, 'passed'],
    [5, 'failed'],
  ] as const)('same-owner repaint %i retains its accumulated directions', (mask, status) => {
    const document = crossing()
    document.stroke(1, 1, mask, { owner: edge('A') })
    expect(inspect(document).status).toBe(status)
  })
  test('explicit bundles permit three owners without assigning their union to each', () => {
    const document = new TerminalDocument()
    document.stroke(1, 1, 10, { owners: [edge('A', 'bundle'), edge('B', 'bundle')] })
    document.stroke(1, 1, 5, { owner: edge('C') })
    expect(inspect(document).status).toBe('passed')
  })
  test.each([false, true])('a growing shared trunk retains each crossing direction (crossing first=%s)', crossingFirst => {
    const source = new TerminalDocument()
    // Reverse registration exercises canonical owner order as the trunk grows.
    for (let route = 95; route >= 0; route--) for (let x = 0; x < 8; x++) source.stroke(x, 1, 10, { owner: edge(`route-${route}`, 'trunk') })
    const document = new TerminalDocument()
    if (crossingFirst) document.stroke(3, 1, 5, { owner: edge('crossing') })
    document.overlay(source)
    expect(inspect(document).status).toBe('passed')
    expect(document.cell(3, 1)!.owners).toHaveLength(crossingFirst ? 97 : 96)
    if (!crossingFirst) document.stroke(3, 1, 5, { owner: edge('crossing') })
    document.overlay(source)
    expect(inspect(document).status).toBe('passed')
    document.stroke(3, 1, 8, { owner: edge('crossing') })
    expect(inspect(document)).toMatchObject({ status: 'failed', issues: expect.arrayContaining([expect.objectContaining({ code: 'TERMINAL_ROUTE_OVERLAP' })]) })
  })
  test('the release tree-300 workload remains admitted with bounded terminal evidence', () => {
    const rendered = renderMermaidASCIIWithReceipt(flowchartTree(300), { colorMode: 'none' })
    const labels = new Set([...rendered.text.matchAll(/\bNode (\d+)\b/g)].map(match => Number(match[1])))
    expect([...labels].sort((a, b) => a - b)).toEqual(Array.from({ length: 300 }, (_, index) => index))
    const certificate = rendered.receipt.layoutCertification!
    if (certificate.scope !== 'terminal-cells') throw new Error('Expected built-in terminal cell evidence')
    expect(certificate.status).not.toBe('failed')
    expect(certificate.budget).toMatchObject({ maxOperations: 1_000_000, maxOutputCodeUnits: 2_000_000 })
    if (certificate.status === 'unverified') {
      expect(certificate.budget.exhausted).toBe(true)
      expect(certificate.issues.map(issue => issue.code)).toEqual(['TERMINAL_CERTIFICATION_LIMIT'])
    }
  }, 120_000)
  test.each([false, true])('overlay and copied cell imports retain original directions (put=%s)', usePut => {
    const source = crossing(),
      document = new TerminalDocument()
    if (usePut) document.put(1, 1, source.cell(1, 1)!.glyph, { ...source.cell(1, 1)! })
    else document.overlay(source)
    document.stroke(1, 1, 10, { owner: edge('A') })
    expect(inspect(document).status).toBe('passed')
    document.stroke(1, 1, 5, { owner: edge('A') })
    expect(inspect(document).status).toBe('failed')
  })
  test('serialized cell snapshots cannot recreate a split from the aggregate mask', () => {
    const source = crossing(),
      document = new TerminalDocument()
    const cell = structuredClone(source.cell(1, 1)!)
    document.put(1, 1, cell.glyph, cell)
    expect(inspect(document).status).toBe('failed')
  })
  test.each([
    [true, false],
    [false, true],
    [true, true],
  ])('reflection preserves each owner mask (x=%s,y=%s)', (horizontal, vertical) => {
    const document = crossing(12, 3)
    document.flip(horizontal, vertical)
    expect(inspect(document).status).toBe('failed')
  })
  test('attribution claims unowned strokes but cannot invent an edge split for a prior crossing', () => {
    const document = new TerminalDocument()
    document.put(1, 1, '─')
    document.attribute(edge('A'))
    expect(inspect(document).status).toBe('passed')
    document.stroke(1, 1, 5, { owner: edge('B') })
    document.attribute({ id: 'part', kind: 'compartment' })
    expect(inspect(document).status).toBe('passed')
    expect(() => document.attribute(edge('invented'))).toThrow('ambiguous merged stroke')
  })
  test.each(['node', 'edge'] as const)('scope explicitly attributes previously unowned merged primitives (%s)', kind => {
    const source = new TerminalDocument()
    source.stroke(1, 1, 10)
    source.stroke(1, 1, 5)
    const document = new TerminalDocument()
    document.scope({ id: 'scoped', kind }, () => document.overlay(source))
    expect(inspect(document).status).toBe('passed')
    expect(document.cell(1, 1)!.owners.map((owner: TerminalOwner) => owner.id)).toEqual(['scoped'])
  })
  test('opaque numeric marks retire the original stroke proof', () => {
    const document = crossing(12, 3)
    document.numericMark(1, 1, { axis: 'vertical', coverage: 3 }, { owner: owner('mark') })
    expect(inspect(document).status).toBe('passed')
  })
  test.each(['mask', 'owners', 'nondirectional'] as const)('exposed %s mutation cannot acquire original directions', mutation => {
    const document = new TerminalDocument()
    document.stroke(1, 1, 10, { owner: edge('A') })
    const cell = document.cell(1, 1)!
    if (mutation === 'mask') {
      cell.stroke = { mask: 5 }
      cell.glyph = '│'
    } else if (mutation === 'nondirectional') {
      delete cell.stroke
      cell.glyph = '█'
    } else cell.owners = document.owners([edge('B')])
    expect(inspect(document)).toMatchObject({ status: 'failed', issues: expect.arrayContaining([expect.objectContaining({ code: 'TERMINAL_STROKE_PROVENANCE_CHANGED' })]) })
  })
  const fragments = () => {
    const document = new TerminalDocument(),
      route = { ...edge('A'), from: 'S', to: 'T', route: 'connected' as const }
    for (const [id, x, y] of [
      ['S', 3, 0],
      ['T', 4, 3],
    ] as const) {
      document.region(owner(id), { x, y, width: 1, height: 1 })
      document.stroke(x, y, 10, { owner: owner(id) })
    }
    document.port(route, { nodeId: 'S', end: 'start', side: 'B', x: 3, y: 1, markers: [] })
    document.port(route, { nodeId: 'T', end: 'end', side: 'T', x: 4, y: 2, markers: [] })
    for (const x of [3, 4]) for (const y of [1, 2]) document.stroke(x, y, 5, { owner: route })
    for (const x of [3, 4]) document.stroke(x, 1, 10, { owner: edge('B') })
    return { document, route }
  }
  test('BFS cannot join adjacent vertical fragments using another owner horizontal shaft', () => {
    const { document } = fragments()
    expect(inspect(document)).toMatchObject({ status: 'failed', issues: expect.arrayContaining([expect.objectContaining({ code: 'TERMINAL_ROUTE_DISCONNECTED', elementId: 'A' })]) })
  })
  test('a replayed canonical path witness still checks each original owner direction', () => {
    const { document, route } = fragments(),
      source = new TerminalDocument(5, 4)
    const path = allocateTerminalRoute('A', { nodeId: 'S', end: 'start', side: 'B', x: 3, y: 1, markers: [] }, { nodeId: 'T', end: 'end', side: 'T', x: 4, y: 2, markers: [] }, [
      { x: 3, y: 1 },
      { x: 4, y: 1 },
      { x: 4, y: 2 },
    ])
    expect(paintTerminalRoute(source, path, route, false)).toBe(true)
    const witness = [...source.layoutEvidence().pathWitnesses!][0]!
    expect(witness).toBeTruthy()
    document.registerTerminalPathWitness(route, witness.token)
    expect(inspect(document)).toMatchObject({ status: 'failed', issues: expect.arrayContaining([expect.objectContaining({ code: 'TERMINAL_ROUTE_DISCONNECTED', elementId: 'A' })]) })
  })
})
