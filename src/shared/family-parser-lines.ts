/** Header-relative physical rows keep whitespace inside the family's text tokens. */
export function familyParserLines(source: { familyBody: string; familyLines: readonly string[] }): string[] {
  const raw = source.familyBody.split(/\r?\n/)
  const header = raw.findIndex(line => line.trim() === source.familyLines[0])
  return [raw[header]?.trim() ?? source.familyLines[0] ?? '', ...raw.slice(header + 1)]
}

/** The family lines a drawing reads: the authored view the typed parse
 * reads, where a character reference is content (owner decision 110), not
 * the decoded view where it would spell syntax. */
export function authoredFamilySource(source: { readonly familyBody: string; readonly familyLines: string[]; readonly authoredFamilyBody?: string; readonly authoredFamilyLines?: string[] }): { familyBody: string; familyLines: string[] } {
  return { familyBody: source.authoredFamilyBody ?? source.familyBody, familyLines: source.authoredFamilyLines ?? source.familyLines }
}
