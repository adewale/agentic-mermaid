/**
 * The punctuation a renderer adds to a label it composes from authored parts:
 * the separator between two parts and the brackets around a keyword. SVG uses
 * typographic marks; Unicode terminal output uses the typographic separator and
 * ASCII keyword brackets; ASCII terminal output passes
 * the ASCII set, so the punctuation follows the charset by construction and
 * the authored parts stay as written.
 */
export interface LabelPunctuation {
  readonly separator: string
  readonly keyword: (word: string) => string
}

export const TYPOGRAPHIC_LABEL_PUNCTUATION: LabelPunctuation = Object.freeze({ separator: ' · ', keyword: (word: string) => `«${word}»` })
export const ASCII_LABEL_PUNCTUATION: LabelPunctuation = Object.freeze({ separator: ' - ', keyword: (word: string) => `<<${word}>>` })

/** Unicode terminal output: the typographic separator, but keyword brackets
 * stay `<<word>>` in both charsets, as the SVG writes class and requirement
 * keywords, so a keyword reads the same whichever family added it. */
const UNICODE_TERMINAL_LABEL_PUNCTUATION: LabelPunctuation = Object.freeze({ separator: TYPOGRAPHIC_LABEL_PUNCTUATION.separator, keyword: ASCII_LABEL_PUNCTUATION.keyword })

/** The punctuation of a terminal charset. */
export function terminalLabelPunctuation(ascii: boolean): LabelPunctuation {
  return ascii ? ASCII_LABEL_PUNCTUATION : UNICODE_TERMINAL_LABEL_PUNCTUATION
}
