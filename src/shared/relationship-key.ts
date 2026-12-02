/** One endpoint name inside a relationship scene key. The key's own
 * delimiters (`-`, `#`, `:`), `%` itself, `[`, `]`, `"`, `,` and control
 * characters are percent-escaped, so two endpoint pairs never share a key and
 * names without them keep their readable spelling. */
export function escapeRelationshipKeyPart(name: string): string {
  return name.replace(/[%\-#:[\]",\u0000-\u001f\u007f]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
}

/** One endpoint name inside a Class relationship key `A->B#n`. With `>` and
 * `#` escaped no name holds them, so the key's first `>` is the separator's
 * and its last `#` starts the repeat number; `-`, `:` and the other ER
 * delimiters stay readable, as namespaced names such as `ns:Domain` use them. */
export function escapeClassRelationshipKeyPart(name: string): string {
  return name.replace(/[%>#\u0000-\u001f\u007f]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
}
