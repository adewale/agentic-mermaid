import type { MermaidFrontmatterMap } from '../mermaid-source.ts'
import { getFrontmatterMap } from '../mermaid-source.ts'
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
/** A ticket's link target: the configured base with the ticket in place of
 * `#TICKET#`. drawableLinkTarget decides whether it is drawn. */
export function kanbanTicketUrl(base: string, ticket: string): string | undefined {
  if (!base || !ticket) return undefined
  return base.replaceAll('#TICKET#', encodeURIComponent(ticket))
}

/** A card's link target: its ticket as the card shows it (String(ticket)) in
 * the configured base. The one reading the drawing and the actions sidecar
 * share. */
export function kanbanTaskLink(base: string, task: { readonly metadata: Readonly<Record<string, unknown>> }): string | undefined {
  const ticket = task.metadata.ticket
  return ticket ? kanbanTicketUrl(base, String(ticket)) : undefined
}
