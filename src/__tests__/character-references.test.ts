import { describe, expect, test } from 'bun:test'
import { decodeHTMLStrict } from 'entities/decode'

import { characterReferenceAt, characterReferences, decodeCharacterReferences, markCharacterReferences, projectCharacterReferenceMarkers, spelledCharacters, toCharacterReferenceMarkers, writeReferenceText } from '../shared/character-references.ts'

// The specification, written independently of the state machine: the
// leftmost-longest reading of the reference grammar, each match spelling what
// the HTML5 decoder (strict: a name must be whole and end in `;`) reads it
// as, an unknown name left as text.
const SPEC = /&(?:#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g
const specDecode = (text: string) => text.replace(SPEC, match => decodeHTMLStrict(match))

// One character of each class the machine distinguishes: `&`, `#`, `;`, the
// hex mark, a digit, a hex letter that starts a name, and the letters of a
// known name (`&lt;`) beside unknown ones (`&a;`, `&at;`).
const CLASSES = ['&', '#', ';', 'x', '1', 'a', 'l', 't'] as const
const MARK = '\uE000'

function* strings(maxLength: number, classes: readonly string[] = CLASSES): Generator<string> {
  let level = ['']
  for (let length = 1; length <= maxLength; length++) {
    const next: string[] = []
    for (const prefix of level) for (const char of classes) next.push(prefix + char)
    yield* next
    level = next
  }
}

describe('character references', () => {
  test('every string of up to six characters over the classes is read losslessly, as the specification decodes it, and a protected reference leaves no syntax', () => {
    const failures: string[] = []
    let count = 0
    for (const text of strings(6)) {
      count++
      const found = characterReferences(text)
      // Lossless: the references are ordered, disjoint, each `&…;` and read
      // alone as it is read in place; the text between them is the source's.
      let at = 0, rebuilt = '', protectedText = ''
      for (const reference of found) {
        const alone = characterReferenceAt(text.slice(reference.start, reference.end), 0)
        if (reference.start < at || text[reference.start] !== '&' || text[reference.end - 1] !== ';' || alone?.end !== reference.end - reference.start || alone.value !== reference.value) failures.push(`${JSON.stringify(text)}: reference ${JSON.stringify(reference)}`)
        rebuilt += text.slice(at, reference.start) + text.slice(reference.start, reference.end)
        protectedText += text.slice(at, reference.start) + MARK
        at = reference.end
      }
      rebuilt += text.slice(at)
      protectedText += text.slice(at)
      if (rebuilt !== text) failures.push(`${JSON.stringify(text)}: not lossless`)
      // Protected: with each reference replaced by one opaque character, no
      // reference remains for a grammar to read, and every other character a
      // grammar reads is the author's.
      if (characterReferences(protectedText).length > 0 || protectedText.replaceAll(MARK, '') !== text.replace(SPEC, match => decodeHTMLStrict(match) === match ? match : '')) failures.push(`${JSON.stringify(text)}: protected as ${JSON.stringify(protectedText)}`)
      if (spelledCharacters(text) !== specDecode(text)) failures.push(`${JSON.stringify(text)}: decodes to ${JSON.stringify(spelledCharacters(text))}, not ${JSON.stringify(specDecode(text))}`)
      if (failures.length > 5) break
    }
    expect(failures).toEqual([])
    expect(count).toBe(299592)
  })

  // The marker alphabet's pieces beside the reference classes: authored text
  // shaped like a marker is text, so the one inverse shows every string as
  // the reader reads it, and each marked offset maps back in order.
  test('every string of up to five characters over the classes and the marker pieces is marked and shown as it is read', () => {
    const failures: string[] = []
    for (const text of strings(5, ['&', '#', '4', '1', ';', 'a', '\uFB02', '\u00A4', '\u00B6', '\u00DF'])) {
      const { marked, unmarked } = markCharacterReferences(text)
      if (marked !== toCharacterReferenceMarkers(text) || projectCharacterReferenceMarkers(marked, true) !== decodeCharacterReferences(text, true)) failures.push(`${JSON.stringify(text)}: shown as ${JSON.stringify(projectCharacterReferenceMarkers(marked, true))}`)
      let last = 0
      for (let offset = 0; offset <= marked.length; offset++) {
        const at = unmarked(offset)
        if (at < last || at > text.length) failures.push(`${JSON.stringify(text)}: offset ${offset} maps to ${at}`)
        last = at
      }
      if (unmarked(marked.length) !== text.length) failures.push(`${JSON.stringify(text)}: end maps to ${unmarked(marked.length)}`)
      if (failures.length > 5) break
    }
    expect(failures).toEqual([])
    const authored = 'x\uFB02\u00A441\u00B6\u00DFy&amp;'
    expect(projectCharacterReferenceMarkers(toCharacterReferenceMarkers(authored))).toBe(decodeCharacterReferences(authored))
    // A marker no reference makes (a point past U+10FFFF) shows U+FFFD, as
    // such a reference does: projection never throws.
    expect(projectCharacterReferenceMarkers('a\uFB02\u00A4110000\u00B6\u00DFb')).toBe('a\uFFFDb')
  })

  // What a writer writes reads back as the text, and holds nothing a field
  // reads as syntax: a `%%` (a comment or a directive), a `<br>` tag, a raw
  // line break or control.
  test('every string of up to five characters over the syntax classes is written as references that read back to it', () => {
    const failures: string[] = []
    for (const text of strings(5, ['&', '#', '3', ';', '%', '<', 'b', 'r', '>', '\n', '\x1b'])) {
      const written = writeReferenceText(text)
      if (spelledCharacters(written) !== text || /%%|<br\s*\/?>|[\r\n\x1b]/i.test(written)) failures.push(`${JSON.stringify(text)}: written ${JSON.stringify(written)}`)
      if (failures.length > 5) break
    }
    expect(failures).toEqual([])
  })

  test.each([
    ['&#233;', 'é'],
    ['&#xE9;', 'é'],
    ['&#XE9;', 'é'],
    ['&eacute;', 'é'],
    ['&vert;&semi;&nbsp;', '|;\u00a0'],
    ['&NewLine;', '\n'],
    ['&#128;', '€'],
    ['&#0;&#xD800;&#1114112;&#99999999999999999999;', '\ufffd\ufffd\ufffd\ufffd'],
    ['&#x1F600;', '😀'],
    ['&amp;#32;', '&#32;'],
    ['&foo; &ampx; &#65 &#x; &#;', '&foo; &ampx; &#65 &#x; &#;'],
    ['#35; #quot;', '#35; #quot;'],
  ])('%j spells %j', (text, value) => {
    expect(spelledCharacters(text)).toBe(value)
    expect(specDecode(text)).toBe(value)
  })
})
