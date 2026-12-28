import type { MermaidFrontmatterMap } from '../mermaid-source.ts'
import { getFrontmatterMap } from '../mermaid-source.ts'
import { isSafeActionHref } from '../output-security.ts'
import type { KanbanVisualConfig } from './types.ts'
import { boolean, configValue, positiveSpacing, spacing, stringValue, type ConfigValueRule } from '../shared/config-value-rules.ts'

export const KANBAN_CONFIG_KEYS = ['padding', 'sectionWidth', 'ticketBaseUrl', 'useMaxWidth'] as const
/** The values each `kanban` key admits, read by the resolver and the
 * diagnostics alike. */
export const KANBAN_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = { padding: spacing, sectionWidth: positiveSpacing, ticketBaseUrl: stringValue, useMaxWidth: boolean }
export function resolveKanbanConfig(frontmatter: MermaidFrontmatterMap = {}): KanbanVisualConfig {
  const raw = getFrontmatterMap(frontmatter, ['kanban']) ?? {}
  return {
    padding: configValue<number>(KANBAN_VALUE_RULES, raw, 'padding') ?? 8,
    sectionWidth: configValue<number>(KANBAN_VALUE_RULES, raw, 'sectionWidth') ?? 240,
    ticketBaseUrl: configValue<string>(KANBAN_VALUE_RULES, raw, 'ticketBaseUrl') ?? '',
  }
}
export function kanbanTicketUrl(base: string, ticket: string): string | undefined {
  if (!base || !ticket) return undefined
  const result = base.replaceAll('#TICKET#', encodeURIComponent(ticket))
  return /^(?:https?:|mailto:|\/|#)/i.test(result) && isSafeActionHref(result) && !/[\u0000-\u0020\u007f-\u009f]/.test(result) ? result : undefined
}
