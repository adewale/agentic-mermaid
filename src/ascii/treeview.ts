import type { AsciiContext } from '../agent/families.ts'
import { configValue } from '../shared/config-value-rules.ts'
import { TREEVIEW_VALUE_RULES } from '../treeview/config.ts'
import { treeviewIconLabel, treeviewRows } from '../treeview/hierarchy.ts'
import { parseTreeviewDiagram } from '../treeview/parser.ts'
import { terminalArtifact } from './terminal-artifact.ts'
import { outlineBranch, outlineRail } from './outline-guides.ts'
import { TerminalDocument } from './terminal-document.ts'
import { visualWidth } from './width.ts'
import { wrapText } from './wrap.ts'

export function renderTreeviewTerminal(ctx: AsciiContext) {
  const body = parseTreeviewDiagram(ctx.source.authoredFamilyBody ?? ctx.source.familyBody)
  const document = new TerminalDocument(),
    config = ctx.source.config.treeView as Record<string, unknown> | undefined
  const title = body.title ?? ctx.config.title
  if (title) for (const line of wrapText(title, ctx.options.targetWidth)) document.line([{ text: line, role: 'text', owner: { id: 'title', kind: 'label' } }])
  for (const { node, depth, ancestorsContinue, last } of treeviewRows(body.nodes)) {
    const rails = ancestorsContinue.map(more => outlineRail(ctx.config.useAscii, more, 4)).join('')
    const prefix = depth ? rails + outlineBranch(ctx.config.useAscii, last, 2) : ''
    const continuation = depth ? rails + outlineRail(ctx.config.useAscii, !last, 4) : ''
    const icon = treeviewIconLabel(node.icon, node.nodeType, configValue<boolean>(TREEVIEW_VALUE_RULES, config, 'showIcons') === true)
    const label = `${icon ? `${ctx.config.useAscii && icon === '▱' ? '[dir]' : ctx.config.useAscii && icon === '▤' ? '[file]' : icon} ` : ''}${node.label}${node.nodeType === 'directory' ? '/' : ''}${node.description !== undefined ? `  ${ctx.config.useAscii ? '--' : '—'} ${node.description}` : ''}`
    const owner = { id: node.id, kind: 'node' as const, ...(node.parentId ? { parent: { id: node.parentId, kind: 'node' as const } } : {}) }
    const lines = wrapText(label, ctx.options.targetWidth ? Math.max(1, ctx.options.targetWidth - visualWidth(prefix)) : undefined)
    for (const [index, line] of lines.entries())
      document.line([
        { text: index ? continuation : prefix, kind: 'surface', owner },
        { text: line, role: 'text', owner },
      ])
  }
  return terminalArtifact(document, { colorMode: ctx.colorMode, theme: ctx.theme })
}
