import { normalizeBrTags } from '../multiline-utils.ts'
import { prepareDisplayText, preparedDisplayTextValue, replaceDisplayTextTokens } from '../shared/display-text.ts'
import { lineBreakReferencesAs, readReferenceToken, REFERENCE_TOKEN_RE } from '../shared/character-references.ts'
import { decodeMermaidEntities } from '../shared/mermaid-entity-display.ts'

const BLOCK_TOKEN_RE = new RegExp(`${REFERENCE_TOKEN_RE.source}|#\\w+;`, 'g')

/** Preserve the authored label in the Block body. Read formatting before entity
 * expansion so an encoded tag remains visible text rather than new markup; a
 * character reference reads as its characters (a line break as one). */
export function blockTextPlan(authored: string) {
  return replaceDisplayTextTokens(prepareDisplayText(normalizeBrTags(lineBreakReferencesAs(authored, '<br>'))), BLOCK_TOKEN_RE, token =>
    token.startsWith('#') ? decodeMermaidEntities(token) : readReferenceToken(token))
}
export function blockDisplayText(authored: string): string {
  return preparedDisplayTextValue(blockTextPlan(authored))
}
