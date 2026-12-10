/**
 * The punctuation a renderer adds to a label it composes from authored parts:
 * the separator between two parts and the brackets around a keyword. SVG and
 * Unicode terminal output use typographic marks; ASCII terminal output passes
 * the ASCII set, so the punctuation follows the charset by construction and
 * the authored parts stay as written.
 */
export interface LabelPunctuation {
  readonly separator: string
  readonly keyword: (word: string) => string
}

export const TYPOGRAPHIC_LABEL_PUNCTUATION: LabelPunctuation = Object.freeze({ separator: ' · ', keyword: (word: string) => `«${word}»` })
export const ASCII_LABEL_PUNCTUATION: LabelPunctuation = Object.freeze({ separator: ' - ', keyword: (word: string) => `<<${word}>>` })

/** The punctuation of a terminal charset. */
export function terminalLabelPunctuation(ascii: boolean): LabelPunctuation {
  return ascii ? ASCII_LABEL_PUNCTUATION : TYPOGRAPHIC_LABEL_PUNCTUATION
}
