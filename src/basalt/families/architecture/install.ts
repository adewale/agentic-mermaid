import type { ArchitectureLayoutMetrics } from '../../../architecture/config.ts'
import { architectureSourceLines, parseArchitectureDiagram } from '../../../architecture/parser.ts'
import { withFrontmatterTitle } from '../../../mermaid-source.ts'
import { withAccessibilityFields } from '../../../shared/accessibility-directives.ts'
import { installBasaltFamily } from '../installed.ts'
import { architectureRowsSelected } from './rows.ts'
import { layoutArchitectureOnBasalt } from './layout.ts'
import { drawArchitectureOnBasalt } from './paint.ts'

installBasaltFamily('architecture', {
  layout: ({ source, renderOptions, familyConfig }) => layoutArchitectureOnBasalt(
    withFrontmatterTitle(withAccessibilityFields(parseArchitectureDiagram(architectureSourceLines(source)), source.accessibility), source.frontmatter),
    renderOptions, (familyConfig as { layout: ArchitectureLayoutMetrics } | undefined)?.layout, architectureRowsSelected(source)),
  draw: drawArchitectureOnBasalt,
})
