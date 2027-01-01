/** Header-relative physical rows keep whitespace inside the family's text tokens. */
export function familyParserLines(source: { familyBody: string; familyLines: readonly string[] }): string[] {
  const raw = source.familyBody.split(/\r?\n/)
  const keyword = source.familyLines[0] ?? ''
  const header = raw.findIndex(line => line.trim() === keyword)
  if (header >= 0) return [keyword, ...raw.slice(header + 1)]
  // A header line that holds the first statement (`radar-beta title T`):
  // the statement is read as its own line, as familyLines reads it.
  const shared = raw.findIndex(line => line.trimStart().startsWith(keyword) && /^\s/.test(line.trimStart().slice(keyword.length)))
  if (shared < 0) return [keyword, ...raw]
  return [keyword, raw[shared]!.trimStart().slice(keyword.length).trim(), ...raw.slice(shared + 1)]
}

/** The family lines a drawing reads: the authored view the typed parse
 * reads, where a character reference is content (owner decision 110), not
 * the decoded view where it would spell syntax. */
export function authoredFamilySource(source: { readonly familyBody: string; readonly familyLines: string[]; readonly authoredFamilyBody?: string; readonly authoredFamilyLines?: string[] }): { familyBody: string; familyLines: string[] } {
  return { familyBody: source.authoredFamilyBody ?? source.familyBody, familyLines: source.authoredFamilyLines ?? source.familyLines }
}
