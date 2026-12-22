import { expect, test } from 'bun:test'
import { escapeAttr } from '../multiline-utils.ts'
import { xmlCarriableText } from '../shared/text-controls.ts'
import { projectSvgCss, transformSvgCssValues } from '../svg-structure.ts'
import { buildStyleBlock, createCommonColorPhaseResolver, inlineResolvedColors, svgOpenTag, type DiagramColors } from '../theme.ts'

function expectColorPhase(source: string, colors: DiagramColors): string {
  const raw = xmlCarriableText(source), projection = projectSvgCss(raw)
  const contexts = projection.styleContexts.map(range => raw.slice(range.start, range.end))
  const resolve = createCommonColorPhaseResolver(colors, contexts)
  const actual = transformSvgCssValues(raw, resolve, projection)
  expect(actual).toBe(inlineResolvedColors(raw, colors))
  return actual
}

test('common color phase operands match the original full document transform', () => {
  const palettes: DiagramColors[] = [
    { bg: '#ffffff', fg: '#222222' },
    { bg: 'papayawhip', fg: 'rebeccapurple', surface: 'rgb(210 230 240)', border: 'currentColor', font: 'Inter' },
    { bg: '#fff', fg: '#123', line: 'var(--host-line, #123456)', accent: 'var(--host-accent)', font: 'var(--brand-font, Georgia)' },
    { bg: '#fff', fg: '#123', surface: 'var(--_text)', muted: 'none', font: 'Inter, system-ui', shadow: true, embedFontImport: true },
    { bg: 'rgb(255\f255\f255)', fg: '#123', font: 'Inter' },
    { bg: 'var(--page)', fg: 'var(--ink)', font: 'Inter' },
  ]
  for (const colors of palettes) {
    const font = colors.font ?? 'Inter'
    const source = `${svgOpenTag(80.125, 40.75, colors)}\n${buildStyleBlock(font, false, colors.shadow, colors.embedFontImport)}\n<path fill="${escapeAttr('var(--_node-fill)')}" stroke="${escapeAttr('var(--line, color-mix(in srgb, var(--fg) 35%, var(--bg)))')}" filter="url(#bm-shadow)"/><text fill="var(--_text)" data-note="var(--fg)">var(--fg) &amp; protected</text></svg>`
    const result = expectColorPhase(source, colors)
    expect(result).toContain('data-note="var(--fg)">var(--fg) &amp; protected')
    expect(result).toContain('var(--font,')
    if (colors.font?.includes('--brand-font')) expect(result).toContain('var(--brand-font, Georgia)')
    if (colors.bg.includes('\f')) expect(result).not.toContain('\f')
  }
})

test('definition order and repeated root/style names use the original two-pass map', () => {
  const colors = { bg: '#fff', fg: '#222', font: 'Inter' }
  // The original family stylesheet owns these definitions; the later context
  // wins without decoding character references or resolving the live font.
  const source = `${svgOpenTag(80, 40, colors, false, { style: '--family:navy;--shared:red' })}<style>svg{--family:var(--other);--other:rebeccapurple;--shared:currentColor;--font:var(--host-font)}.node{fill:var(--family);stroke:var(--shared)}</style><path fill="var(--family)" stroke="var(--shared)"/><text>var(--family)</text></svg>`
  const result = expectColorPhase(source, colors)
  expect(result).toContain('fill="rebeccapurple" stroke="currentColor"')
  expect(result).toContain('--font:var(--host-font)')
  expect(result).toContain('<text>var(--family)</text>')
})
