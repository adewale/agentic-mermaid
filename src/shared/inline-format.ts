// Shared inline-format parser for measurement, wrapping, and SVG emission.
// Input is the repository's normalized label form (<b>, <i>, <u>, <s>).

export interface StyledSegment {
  text: string
  bold: boolean
  italic: boolean
  underline: boolean
  strikethrough: boolean
}

/** The formatting tags, opening or closing: <b>/<strong>, <i>/<em>, <u>,
 * <s>/<del>, in any case. The one definition of which tags are formatting;
 * every other tag-like text in a label is text. */
export const FORMAT_TAG_SOURCE = '<\\/?(?:b|strong|i|em|u|s|del)\\s*>'
/** FORMAT_TAG_SOURCE with a capture group per style. */
const FORMAT_TAG_REGEX = /<(\/)?(?:(b|strong)|(i|em)|(u)|(s|del))\s*>/gi
export const HAS_FORMAT_TAGS = new RegExp(FORMAT_TAG_SOURCE, 'i')

/** The styles open at a point in a label. */
export interface InlineFormatState { bold: boolean; italic: boolean; underline: boolean; strikethrough: boolean }

export const openInlineFormat = (): InlineFormatState => ({ bold: false, italic: false, underline: false, strikethrough: false })

/** Parse one line into styled runs. An opening tag keeps its style until its
 * closing tag. A multi-line label passes one `state` to every line in order,
 * so `<b>first\nsecond</b>` keeps both lines bold; the state is updated to
 * the styles still open at the end of the line. Without `state` the line
 * starts unstyled and unclosed tags last to its end. */
export function parseInlineFormatting(line: string, state: InlineFormatState = openInlineFormat()): StyledSegment[] {
  const segments: StyledSegment[] = []
  let { bold, italic, underline, strikethrough } = state
  let lastIndex = 0
  FORMAT_TAG_REGEX.lastIndex = 0

  let match: RegExpExecArray | null
  while ((match = FORMAT_TAG_REGEX.exec(line)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: line.slice(lastIndex, match.index), bold, italic, underline, strikethrough })
    }
    lastIndex = match.index + match[0].length
    const isClosing = Boolean(match[1])
    if (match[2]) bold = !isClosing
    else if (match[3]) italic = !isClosing
    else if (match[4]) underline = !isClosing
    else if (match[5]) strikethrough = !isClosing
  }

  if (lastIndex < line.length) {
    segments.push({ text: line.slice(lastIndex), bold, italic, underline, strikethrough })
  }
  state.bold = bold; state.italic = italic; state.underline = underline; state.strikethrough = strikethrough
  return segments
}

/** Canonical formatting-tag serialization used when wrapping reconstructs a
 * line from styled runs. */
export function plainTextFromInlineFormatting(text: string): string {
  const state = openInlineFormat()
  return text.split('\n').map(line => parseInlineFormatting(line, state).map(segment => segment.text).join('')).join('\n')
}

export function serializeStyledSegment(segment: StyledSegment): string {
  let text = segment.text
  if (segment.strikethrough) text = `<s>${text}</s>`
  if (segment.underline) text = `<u>${text}</u>`
  if (segment.italic) text = `<i>${text}</i>`
  if (segment.bold) text = `<b>${text}</b>`
  return text
}
