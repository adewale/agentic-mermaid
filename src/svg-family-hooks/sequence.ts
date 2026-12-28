import { colonlessWord } from '../shared/statement-reader.ts'
import { scanSequenceStatementLines } from '../sequence/statements.ts'
import { diagnoseSequenceConfig } from '../sequence/config-diagnostics.ts'
import { projectSequencePositioned } from '../positioned-views/sequence.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { withFrontmatterTitle } from '../mermaid-source.ts'
import { resolveSequenceConfig } from '../sequence/config.ts'
import { layoutSequenceDiagram } from '../sequence/layout.ts'
import { sequenceFamilySource } from '../sequence/family-source.ts'
import { authoredSequenceColumn, authoredSequenceLine, parseSequenceDiagram, parseSequenceStatement } from '../sequence/parser.ts'
import { lowerSequenceScene } from '../sequence/renderer.ts'
import { withAccessibilityFields } from '../shared/accessibility-directives.ts'

/** The sequence SVG hooks: one definition for the complete renderer
 * (src/render-family-hooks.ts) and the lazy browser chunk. */
export const SEQUENCE_SVG_HOOKS = {
  // Each `;` ends a statement, except in text (scanSequenceStatementLines).
  statements: lines => scanSequenceStatementLines(lines).map(({ raw, line, column, endColumn }) => ({ line, column, endColumn, endLine: line,
    own: colonlessWord(raw) === undefined || parseSequenceStatement(raw.trim()) !== null })),
  configDiagnostics: diagnoseSequenceConfig,
  // Wire-or-warn config threading (src/sequence/config.ts): the typed
  // `sequence` frontmatter/init section's wired keys reach the parser
  // (showSequenceNumbers) and layout (margins/sizes); unwired keys are named
  // by verify's INEFFECTIVE_CONFIG lint. Absent config resolves to {} and
  // keeps default geometry byte-identical.
  normalizeRequest: ctx => ({
    familyConfig: { sequence: resolveSequenceConfig(ctx.source.frontmatter) },
  }),
  layout: ctx => {
    const seqConfig = (ctx.familyConfig as {
      sequence?: ReturnType<typeof resolveSequenceConfig>
    } | undefined)?.sequence ?? {}
    const family = sequenceFamilySource(ctx.source, 'decoded')
    const coordinates = family === ctx.source ? family : { ...ctx.source, familyLines: family.familyLines }
    const diagram = withFrontmatterTitle(withAccessibilityFields(
      parseSequenceDiagram(family.familyLines, { ...seqConfig, authoredLine: authoredSequenceLine(coordinates), authoredColumn: authoredSequenceColumn(coordinates) }),
      ctx.source.accessibility,
    ), ctx.source.frontmatter)
    return layoutResult(layoutSequenceDiagram(diagram, ctx.renderOptions, seqConfig, ctx.styleFace))
  },
  projectPositioned: positionedView(projectSequencePositioned),
  lowerScene: scene(lowerSequenceScene),
} satisfies BrowserSvgFamilyHooks
