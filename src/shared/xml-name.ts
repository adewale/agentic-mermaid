/** Advance over ASCII XML name characters without creating a string for each
 * code unit. Start-character and QName rules remain the admission owner's job. */
export function asciiXmlNameEnd(source: string, start: number): number {
  let end = asciiXmlNamePartEnd(source, start)
  while (source.charCodeAt(end) === 58) end = asciiXmlNamePartEnd(source, end + 1)
  return end
}

/** The same, up to the first colon: an unprefixed name, or a prefix. */
export function asciiXmlNamePartEnd(source: string, start: number): number {
  let end = start
  for (; end < source.length; end++) {
    const code = source.charCodeAt(end), lower = code | 32
    if (!((lower >= 97 && lower <= 122) || (code >= 48 && code <= 57) || code === 95 || code === 46 || code === 45)) break
  }
  return end
}
