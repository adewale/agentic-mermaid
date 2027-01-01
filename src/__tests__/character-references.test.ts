import { describe, expect, test } from 'bun:test'
import { decodeHTMLStrict } from 'entities/decode'

import { characterReferenceAt, characterReferences, decodeCharacterReferences } from '../shared/character-references.ts'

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

function* strings(maxLength: number): Generator<string> {
  let level = ['']
  for (let length = 1; length <= maxLength; length++) {
    const next: string[] = []
    for (const prefix of level) for (const char of CLASSES) next.push(prefix + char)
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
      if (decodeCharacterReferences(text) !== specDecode(text)) failures.push(`${JSON.stringify(text)}: decodes to ${JSON.stringify(decodeCharacterReferences(text))}, not ${JSON.stringify(specDecode(text))}`)
      if (failures.length > 5) break
    }
    expect(failures).toEqual([])
    expect(count).toBe(299592)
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
    expect(decodeCharacterReferences(text)).toBe(value)
    expect(specDecode(text)).toBe(value)
  })
})
