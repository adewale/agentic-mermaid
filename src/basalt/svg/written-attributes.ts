import { escapeAttr } from '../../multiline-utils.ts'
import { formatSvgNumber } from '../../shared/svg-number.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'

export interface LeafPaint { readonly fill?: string; readonly stroke?: string; readonly strokeWidth?: string; readonly strokeDasharray?: string }
/** A value already spelled as XML: the root's style, whose palette resolver
 * works on encoded text and whose quoted font names keep their apostrophes. */
export interface EncodedValue { readonly xml: string }

/** The one way Basalt's graph writer spells an attribute, with its leading
 * space; nothing for a value that is not there. No value can end its attribute
 * or its tag: a string is escaped, a number formatted, and an encoded value
 * loses the two characters that could.
 *
 * Authored identities and data attributes keep their text, but XML cannot
 * carry C0 controls, U+FFFE/U+FFFF or lone surrogates: each is written as the
 * inert character display text draws, as the public writer does. What a value
 * may be (a safe paint, a link's scheme) is settled at admission. */
export function attribute(name: string, value: string | number | boolean | EncodedValue | undefined): string {
  return spell(name, value, text => escapeAttr(xmlCarriableText(text)))
}
export type AttributeSpeller = typeof attribute
/** `attribute` for a Scene's tags: a string keeps its authored characters. */
export function sceneAttribute(name: string, value: string | number | boolean | EncodedValue | undefined): string {
  return spell(name, value, escapeAttr)
}
function spell(name: string, value: string | number | boolean | EncodedValue | undefined, escape: (text: string) => string): string {
  if (value === undefined) return ''
  const text = typeof value === 'string' ? escape(value)
    : typeof value === 'number' ? formatSvgNumber(value)
      : typeof value === 'boolean' ? String(value)
        : value.xml.replace(/["<]/g, character => character === '"' ? '&quot;' : '&lt;')
  return ` ${name}="${text}"`
}
