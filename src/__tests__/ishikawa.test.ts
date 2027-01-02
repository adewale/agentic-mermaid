import { afterAll, describe, expect, test } from 'bun:test'
import { parseIshikawaDiagram } from '../ishikawa/parser.ts'
import { layoutIshikawaDiagram } from '../ishikawa/layout.ts'
import { renderIshikawa } from '../agent/ishikawa-body.ts'
import { parseRegisteredMermaid, asIshikawa, layoutMermaidWithReceipt, mutate, serializeMermaid, verifyMermaid, renderMermaidSVG, renderMermaidASCII } from '../agent/core.ts'
import { startUpstreamMermaid } from './helpers/upstream-mermaid.ts'

const upstream = startUpstreamMermaid()
afterAll(() => upstream.close())

describe('built-in Ishikawa', () => {
  test('copied canonical source retains nested and sibling causes', async () => {
    const source = 'ishikawa\nProblem\nPeople\n  Training\n    Mentoring\nTools'
    const expected = [['Problem', undefined], ['People', 'effect'], ['Training', 'cause-1'], ['Mentoring', 'cause-2'], ['Tools', 'effect']]
    for (const authored of [source, `%% saved diagram\r\n${source.replaceAll('\n', '\r\n')}`]) {
      const parsed = parseRegisteredMermaid(authored)
      if (!parsed.ok || parsed.value.body.kind !== 'ishikawa') throw new Error('Expected typed Ishikawa')
      expect(parsed.value.body.nodes.map(node => [node.label, node.parentId])).toEqual(expected)
      const copied: { canonicalSource: string } = JSON.parse(JSON.stringify({ canonicalSource: parsed.value.canonicalSource }))
      const reloaded = parseRegisteredMermaid(copied.canonicalSource)
      expect(reloaded.ok && reloaded.value.body.kind).toBe('ishikawa')
      if (!reloaded.ok || reloaded.value.body.kind !== 'ishikawa') throw new Error('Expected canonical Ishikawa')
      expect(reloaded.value.body.nodes.map(node => [node.label, node.parentId])).toEqual(expected)
      expect(renderMermaidSVG(copied.canonicalSource)).toBe(renderMermaidSVG(parsed.value))
      expect(renderMermaidASCII(copied.canonicalSource)).toBe(renderMermaidASCII(parsed.value))
      expect(await upstream.publicAccepts(copied.canonicalSource)).toBe(true)
    }
  })

  test('Ishikawa header comments share one direct and typed reading', async () => {
    for (const comment of ['%% explanation', '%%{', '%%{beta']) {
      const source = `ishikawa${comment}\nProblem\nPeople\n  Training\nTools`
      expect(() => parseIshikawaDiagram(source)).not.toThrow()
      const parsed = parseRegisteredMermaid(source)
      if (!parsed.ok || parsed.value.body.kind !== 'ishikawa') throw new Error('Expected typed Ishikawa')
      const expected = [['Problem', undefined], ['People', 'effect'], ['Training', 'cause-1'], ['Tools', 'effect']]
      expect(parseIshikawaDiagram(source).nodes.map(node => [node.label, node.parentId])).toEqual(expected)
      expect(renderMermaidSVG(source)).toBe(renderMermaidSVG(parsed.value))
      expect(renderMermaidASCII(source)).toBe(renderMermaidASCII(parsed.value))
      const written = serializeMermaid(parsed.value)
      expect(await upstream.publicAccepts(written)).toBe(true)
      expect(parseIshikawaDiagram(written).nodes.map(node => [node.label, node.parentId])).toEqual(expected)
      expect(verifyMermaid(source).warnings.some(warning => warning.code === 'RENDER_FAILED')).toBe(false)
    }
  })

  test('accessibility line endings cannot create fishbone nodes or escape the Result contract', async () => {
    const parsed = parseRegisteredMermaid('ishikawa\nEffect\n  Child')
    if (!parsed.ok || parsed.value.body.kind !== 'ishikawa') throw new Error('Expected typed Ishikawa')
    const before = serializeMermaid(parsed.value)
    for (const description of ['one\rtwo', 'one\r\ntwo', 'one\n  two', 'one\nEffect\n  Injected cause']) {
      const edited = mutate(parsed.value, { kind: 'set_accessibility_description', description })
      expect(edited.ok).toBe(true)
      if (!edited.ok || edited.value.body.kind !== 'ishikawa') continue
      expect(edited.value.body.accessibilityDescription).toBe(description)
      expect(edited.value.body.nodes).toEqual(parsed.value.body.nodes)
      const written = serializeMermaid(edited.value)
      const reloaded = parseRegisteredMermaid(written)
      expect(reloaded.ok && reloaded.value.body).toEqual(edited.value.body)
      expect(verifyMermaid(written).warnings).toContainEqual(expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', syntax: 'ishikawa_accessibility' }))
    }
    for (const title of ['one\rtwo', 'one\r\ntwo', 'one\ntwo', 'one\nEffect\n  Injected cause']) {
      const edited = mutate(parsed.value, { kind: 'set_accessibility_title', title })
      expect(edited.ok).toBe(true)
      if (!edited.ok || edited.value.body.kind !== 'ishikawa') continue
      expect(edited.value.body.accessibilityTitle).toBe(title)
      expect(edited.value.body.nodes).toEqual(parsed.value.body.nodes)
      const reloaded = parseRegisteredMermaid(serializeMermaid(edited.value))
      expect(reloaded.ok && reloaded.value.body).toEqual(edited.value.body)
    }
    expect(mutate(parsed.value, { kind: 'set_accessibility_title', title: '' })).toMatchObject({ ok: false, error: { code: 'INVALID_OP' } })
    expect(mutate(parsed.value, { kind: 'set_accessibility_description', description: '' })).toMatchObject({ ok: false, error: { code: 'INVALID_OP' } })
    expect(serializeMermaid(parsed.value)).toBe(before)
  })

  test('keyword labels retain their literal cause tree through portable typed spelling', async () => {
    for (const source of ['ishikawa\nishikawa', 'ishikawa\nProblem\n  ISHIKAWA-beta guide\n    Detail']) {
      expect(await upstream.accepts(source)).toBe(false)
      const parsed = parseRegisteredMermaid(source)
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) continue
      expect(parsed.value.body.kind).toBe('ishikawa')
      expect(await upstream.publicAccepts(serializeMermaid(parsed.value))).toBe(true)
      expect(renderMermaidSVG(parsed.value)).toBe(renderMermaidSVG(source))
      expect(renderMermaidASCII(parsed.value)).toBe(renderMermaidASCII(source))
      expect(verifyMermaid(parsed.value).warnings).toContainEqual(expect.objectContaining({ code: 'UNSUPPORTED_SYNTAX', syntax: 'ishikawa_label' }))
      expect(mutate(parsed.value, { kind: 'set_effect', label: 'Changed' }).ok).toBe(true)
    }
    const parsed = parseRegisteredMermaid('ishikawa\nishikawas\n  About ishikawa')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value.body.kind).toBe('ishikawa')
    expect(await upstream.accepts(serializeMermaid(parsed.value))).toBe(true)
    for (const label of ['ishikawa', 'ISHIKAWA-beta guide']) {
      expect(mutate(parsed.value, { kind: 'set_effect', label }).ok).toBe(true)
      expect(mutate(parsed.value, { kind: 'add_cause', label }).ok).toBe(true)
      expect(mutate(parsed.value, { kind: 'set_label', id: 'cause-1', label }).ok).toBe(true)
    }
  })
  test('box padding and corners reserve real space while the spine marker follows edge ink', () => {
    const source = 'ishikawa\nSlow release\nProcess\n  Manual checks\nTools\n  Slow builds',
      style = { roles: { node: { paddingX: 31, paddingY: 37, cornerRadius: 11, fontWeight: 400 }, edge: { strokeColor: '#ff00ff' } } },
      layout = layoutMermaidWithReceipt(source, { style }).layout
    for (const node of layout.nodes.filter(node => node.role === 'box')) {
      expect(node.w - node.labelBounds!.w).toBeGreaterThanOrEqual(61)
      expect(node.h - node.labelBounds!.h).toBeGreaterThanOrEqual(73)
    }
    expect(layout.edges.map(edge => [edge.from, edge.to])).toEqual([['cause-1', 'effect'], ['cause-2', 'cause-1'], ['cause-3', 'effect'], ['cause-4', 'cause-3']])
    const svg = renderMermaidSVG(source, { style })
    expect(svg).toContain('rx="11"')
    expect([...svg.matchAll(/<text\b[^>]*font-weight="([^"]+)"/g)].every(match => match[1] === '400')).toBe(true)
    expect(svg.match(/<marker[\s\S]*?<\/marker>/)?.[0]).toContain('fill="#ff00ff"')
  })
  test('cause indentation has its own baseline even when the effect is more indented', () => {
    const body = parseIshikawaDiagram('ishikawa\n      Blurry photo\n  Process\n    Focus\n  Equipment\n    Lens\n      Dirt')
    expect(body.nodes.map(node => [node.label, node.parentId])).toEqual([
      ['Blurry photo', undefined],
      ['Process', 'effect'],
      ['Focus', 'cause-1'],
      ['Equipment', 'effect'],
      ['Lens', 'cause-3'],
      ['Dirt', 'cause-4'],
    ])
  })
  test('nested causes retain parents and actual fishbone branches on both sides of a horizontal spine', () => {
    const source = 'ishikawa\nSlow release\nProcess\n  Manual checks\n  Queues\n    Approvals\nTooling\n  Builds\n    Cold caches\nPeople\n  Ownership'
    const model = parseIshikawaDiagram(source)
    const p = layoutIshikawaDiagram(model)
    expect(p.branches).toHaveLength(model.nodes.length - 1)
    expect(p.branches.map(branch => [branch.from, branch.to])).toEqual(expect.arrayContaining(model.nodes.filter(node => node.parentId).map(node => [node.id, node.parentId])))
    expect(p.spine[0]!.y).toBe(p.spine[1]!.y)
    const main = p.nodes.filter(node => node.depth === 1)
    expect(main.some(node => node.y < p.spine[0]!.y)).toBe(true)
    expect(main.some(node => node.y > p.spine[0]!.y)).toBe(true)
    for (const n of p.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(0)
      expect(n.y).toBeGreaterThanOrEqual(0)
      expect(n.x + n.width).toBeLessThanOrEqual(p.width)
      expect(n.y + n.height).toBeLessThanOrEqual(p.height)
    }
    expect(layoutIshikawaDiagram(model)).toEqual(p)
  })
  // Official Ishikawa #0: each cause's line ends on its parent's bone, a T in
  // the ink. The public layout rounds to whole pixels; at Inter's widths the
  // "Shutter speed too slow" tick's end rounded 0.4px past the Process bone
  // and read as a crossing the drawing does not have.
  test('the public layout ends each cause on its parent bone without crossing it', () => {
    const source = 'ishikawa-beta\n    Blurry Photo\n    Process\n        Out of focus\n        Shutter speed too slow\n        Protective film not removed\n        Beautification filter applied\n    User\n        Shaky hands\n    Equipment\n        LENS\n            Inappropriate lens\n            Damaged lens\n            Dirty lens\n        SENSOR\n            Damaged sensor\n            Dirty sensor\n    Environment\n        Subject moved too quickly\n        Too dark'
    const { edges } = layoutMermaidWithReceipt(source).layout
    const bone = new Map(edges.map(edge => [edge.from, edge.path]))
    const side = ([ax, ay]: number[], [bx, by]: number[], [px, py]: number[]) => Math.sign((bx! - ax!) * (py! - ay!) - (by! - ay!) * (px! - ax!))
    let judged = 0
    for (const edge of edges) {
      const parent = bone.get(edge.to)
      if (!parent) continue
      judged++
      const [start, end] = [edge.path[0]!, edge.path.at(-1)!], [a, b] = [parent[0]!, parent.at(-1)!]
      expect(side(a, b, end) * side(a, b, start), `${edge.id} crosses ${edge.to}'s bone`).toBeGreaterThanOrEqual(0)
      // ...and still reaches it: within a pixel along its own run.
      const t = (end[1]! - a[1]!) / (b[1]! - a[1]!)
      const onBone = a[1] === b[1] ? end[0]! : a[0]! + t * (b[0]! - a[0]!)
      expect(a[1] === b[1] ? Math.abs(end[1]! - a[1]!) : Math.abs(end[0]! - onBone), `${edge.id} reaches ${edge.to}'s bone`).toBeLessThanOrEqual(1)
    }
    expect(judged).toBe(14)
  })

  test('typed edits preserve unrelated subtrees and reject self-parenting', () => {
    const parsed = parseRegisteredMermaid('ishikawa\nProblem\nPeople\n  Training\nProcess\n  Review')
    if (!parsed.ok) throw Error('fixture did not parse')
    const diagram = asIshikawa(parsed.value)!
    const authored = serializeMermaid(diagram)
    for (const label of ['  Accidental child', 'Trimmed text ']) {
      expect(mutate(diagram, { kind: 'set_label', id: 'cause-3', label }).ok).toBe(false)
      expect(mutate(diagram, { kind: 'set_effect', label }).ok).toBe(false)
      expect(mutate(diagram, { kind: 'add_cause', label }).ok).toBe(false)
      // A label held with white space at its edges (one read from `&#32;`)
      // is written as references, and reads back as held.
      const held = renderIshikawa({ ...diagram.body, nodes: diagram.body.nodes.map(node => node.id === 'cause-3' ? { ...node, label } : node) })
      expect(parseIshikawaDiagram(held.split('\n')).nodes.find(node => node.id === 'cause-3')?.label).toBe(label)
    }
    expect(() => renderIshikawa({ ...diagram.body, nodes: [...diagram.body.nodes, { id: 'other-effect', label: 'Other effect' }] })).toThrow('one effect first')
    expect(() => renderIshikawa({ ...diagram.body, nodes: [diagram.body.nodes[1]!, diagram.body.nodes[0]!, ...diagram.body.nodes.slice(2)] })).toThrow('one effect first')
    expect(serializeMermaid(diagram)).toBe(authored)
    expect(diagram.body.nodes.find(node => node.id === 'cause-3')?.parentId).toBe('effect')
    expect(mutate(diagram, { kind: 'move_cause', id: 'cause-1', parentId: 'cause-2' }).ok).toBe(false)
    const changed = mutate(diagram, { kind: 'set_label', id: 'cause-2', label: 'Documentation' })
    expect(changed.ok).toBe(true)
    if (!changed.ok) return
    expect(serializeMermaid(changed.value)).toContain('    Documentation')
    expect(serializeMermaid(changed.value)).toContain('  Process\n    Review')
    expect(verifyMermaid(changed.value).ok).toBe(true)
    expect(serializeMermaid(diagram)).toContain('Training')
  })
  test('titles, wide graphemes and full cause text survive graphical and declared terminal projections', () => {
    const source = '---\ntitle: Release analysis\n---\nishikawa\nDelayed release\nPeople\n  東京 café 👩‍💻\nProcess\n  A long approval process with several teams and reviewers'
    for (const style of ['hand-drawn', 'watercolor', 'blueprint']) {
      const svg = renderMermaidSVG(source, { style })
      expect(svg).toContain('Release analysis')
      expect(svg).toContain('Delayed release')
      expect(svg).toContain('東京')
    }
    expect(renderMermaidASCII(source)).toContain('東京')
  })
})
