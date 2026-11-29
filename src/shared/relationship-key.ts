/** One endpoint name inside a relationship scene key. The key's own
 * delimiters (`-`, `#`, `:`), `%` itself, `[`, `]`, `"`, `,` and control
 * characters are percent-escaped, so two endpoint pairs never share a key and
 * names without them keep their readable spelling. */
export function escapeRelationshipKeyPart(name: string): string {
  return name.replace(/[%\-#:[\]",\u0000-\u001f\u007f]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
}
