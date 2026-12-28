import { describe, expect, test } from 'bun:test'
import { explicitFamilyConfigDiagnostics } from '../shared/family-config-diagnostics.ts'
import { verifyMermaid } from '../agent/index.ts'
import { renderMermaidSVG, type ConfigDiagnostic, type RenderOptions } from '../index.ts'
import { renderErrorOrigin } from '../agent/error-origin.ts'

const tuple = (diagnostic: { code: string; field?: string; message?: string }) =>
  [diagnostic.code, diagnostic.field, diagnostic.message]

describe('family config diagnostics have one schema-owned contract', () => {
  // Spacing past what a Scene can hold (R49-2): an option is refused as
  // config, a family config value is named and ignored, as any out-of-range
  // value of each path is. Neither runs out of memory or blames the engine.
  const huge = 1e308
  test.each([
    ['Swimlane init directive', `%%{init: {"flowchart": {"nodeSpacing": ${huge}}}}%%\nswimlane-beta LR\n  subgraph L[Lane]\n    a[A]\n  end\n  subgraph M[Other]\n    b[B]\n  end\n  a --> b`, {}, 'flowchart.nodeSpacing'],
    ['Class frontmatter', `---\nconfig:\n  class:\n    rankSpacing: ${huge}\n---\nclassDiagram\n  A <|-- B`, {}, 'class.rankSpacing'],
    ['State frontmatter', `---\nconfig:\n  state:\n    rankSpacing: ${huge}\n---\nstateDiagram-v2\n  A --> B`, {}, 'state.rankSpacing'],
    ['Requirement frontmatter', `---\nconfig:\n  requirement:\n    nodeSpacing: ${huge}\n---\nrequirementDiagram\n  requirement r1 {\n    id: 1\n  }\n  element e1 {\n    type: sim\n  }\n  e1 - satisfies -> r1`, {}, 'requirement.nodeSpacing'],
    ['Flowchart option', 'flowchart LR\n  A --> B\n  A --> C', { nodeSpacing: huge }, undefined],
    ['Class option', 'classDiagram\n  A <|-- B', { layerSpacing: huge }, undefined],
    ['Swimlane option', 'swimlane-beta LR\n  subgraph L[Lane]\n    a[A]\n  end\n  subgraph M[Other]\n    b[B]\n  end\n  a --> b', { padding: huge }, undefined],
  ] as const)('spacing past the Scene extent is a config refusal: %s', (_, source, renderOptions, field) => {
    const failures = verifyMermaid(source, { renderOptions }).warnings.filter(warning => warning.code === 'RENDER_FAILED' || warning.code === 'INTERNAL_ERROR' || warning.code === 'INEFFECTIVE_CONFIG')
    if (field) {
      expect(failures).toEqual([expect.objectContaining({ code: 'INEFFECTIVE_CONFIG', field })])
      expect(renderMermaidSVG(source)).toContain('<svg')
    } else {
      expect(failures).toEqual([expect.objectContaining({ code: 'RENDER_FAILED', origin: 'config' })])
      let thrown: unknown
      try { renderMermaidSVG(source, renderOptions) } catch (error) { thrown = error }
      expect(renderErrorOrigin(thrown)).toBe('config')
    }
  })

  test('source wrappers and explicit config use the same fully qualified Journey diagnostic', () => {
    const source = `---\nconfig:\n  journey:\n    boxMargin: 10\n---\njourney\n  Task: 3: Me`
    const sourceDiagnostics = verifyMermaid(source).warnings.filter(warning => warning.code === 'INEFFECTIVE_CONFIG').map(tuple)
    const explicit = explicitFamilyConfigDiagnostics('journey', { journey: { boxMargin: 10 } }).map(tuple)
    expect(sourceDiagnostics).toEqual(explicit)
    expect(sourceDiagnostics[0]?.[1]).toBe('journey.boxMargin')
  })

  test('duplicate wrapper diagnostics are deduplicated and deterministically ordered', () => {
    const source = `---\nconfig:\n  journey:\n    rightAngles: true\n    boxMargin: 10\n---\n%%{init: {"journey":{"boxMargin":10,"rightAngles":true}}}%%\njourney\n  Task: 3: Me`
    const fields = verifyMermaid(source).warnings
      .filter(warning => warning.code === 'INEFFECTIVE_CONFIG')
      .map(warning => warning.field)
    expect(fields).toEqual(['journey.boxMargin', 'journey.rightAngles'])
  })

  test('explicit diagnostics use code-point order for Unicode keys regardless of insertion order', () => {
    const first = explicitFamilyConfigDiagnostics('journey', { journey: { ä: 1, z: 1, boxMargin: 10 } })
    const second = explicitFamilyConfigDiagnostics('journey', { journey: { z: 1, boxMargin: 10, ä: 1 } })
    expect(first).toEqual(second)
    expect(first.map(item => item.field)).toEqual(['journey.boxMargin', 'journey.z', 'journey.ä'])
  })

  // `theme` is shared by every family; a misspelling silently left the
  // default colors, with no warning on verify or render.
  test.each(['flowchart LR\n  A --> B', 'pie\n  "A": 1', 'gitGraph\n  commit'])('an invalid Mermaid theme is named on verify and render: %j', body => {
    const themeWarnings = (source: string) => verifyMermaid(source).warnings.filter(warning => warning.code === 'INEFFECTIVE_CONFIG' && warning.field === 'theme')
    const renderDiagnostics = (theme: unknown) => {
      const seen: ConfigDiagnostic[] = []
      // Config is untyped JSON at the boundary; a number reaches it too.
      renderMermaidSVG(body, { mermaidConfig: { theme: theme as string }, onConfigDiagnostic: diagnostic => seen.push(diagnostic) })
      return seen.filter(diagnostic => diagnostic.field === 'theme')
    }
    const misspelled = expect.objectContaining({ field: 'theme', message: expect.stringMatching(/"darkk".*Did you mean "dark"\?.*Valid themes: .*\bdefault\b/) })
    for (const source of [`%%{init: {"theme":"darkk"}}%%\n${body}`, `---\nconfig:\n  theme: darkk\n---\n${body}`]) {
      expect(themeWarnings(source)).toEqual([misspelled])
    }
    expect(renderDiagnostics('darkk')).toEqual([misspelled])
    expect(renderDiagnostics(5)).toEqual([expect.objectContaining({ field: 'theme', message: expect.stringContaining('5') })])
    for (const theme of ['default', 'base', 'dark', 'Forest', 'neutral', 'null']) {
      expect(themeWarnings(`%%{init: {"theme":"${theme}"}}%%\n${body}`)).toEqual([])
      expect(renderDiagnostics(theme)).toEqual([])
    }
  })

  // Mermaid's hand-drawn look is config here and a style option in this
  // renderer; the config was accepted with no output change and no warning.
  test.each(['flowchart LR\n  A --> B', 'pie\n  "A": 1', 'sequenceDiagram\n  A->>B: hi'])('Mermaid look and handDrawnSeed are named on verify and render: %j', body => {
    const lookFields = new Set(['look', 'handDrawnSeed'])
    const verified = (source: string) => verifyMermaid(source).warnings
      .filter(warning => warning.code === 'INEFFECTIVE_CONFIG' && lookFields.has(warning.field ?? '')).map(tuple)
    const rendered = (config: NonNullable<RenderOptions['mermaidConfig']>) => {
      const seen: ConfigDiagnostic[] = []
      renderMermaidSVG(body, { mermaidConfig: config, onConfigDiagnostic: diagnostic => seen.push(diagnostic) })
      return seen.filter(diagnostic => lookFields.has(diagnostic.field)).map(tuple)
    }
    const handDrawn = ['INEFFECTIVE_CONFIG', 'look', expect.stringContaining("style 'hand-drawn'")]
    const seed = ['INEFFECTIVE_CONFIG', 'handDrawnSeed', expect.stringContaining('seed')]
    for (const source of [`---\nconfig:\n  look: handDrawn\n  handDrawnSeed: 7\n---\n${body}`, `%%{init: {"look":"handDrawn","handDrawnSeed":7}}%%\n${body}`]) {
      expect(verified(source)).toEqual([seed, handDrawn])
    }
    expect(rendered({ look: 'handDrawn', handDrawnSeed: 7 })).toEqual([seed, handDrawn])
    expect(rendered({ look: 'neo' })).toEqual([['INEFFECTIVE_CONFIG', 'look', expect.stringContaining('"neo"')]])
    expect(verified(`---\nconfig:\n  look: classic\n---\n${body}`)).toEqual([])
    expect(rendered({ look: 'classic' })).toEqual([])
  })
})
