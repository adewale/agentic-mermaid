/** A Flowchart, Class or Gantt link target as Mermaid 12.2.0 spells it: the
 * target between double quotes, as written, since its grammar reads no
 * escapes there. Undefined where Mermaid has no spelling for it: an empty
 * target, which it rejects, or one holding `"`, which ends its string. Edit
 * operations refuse to write such a target. */
export function mermaidLinkTargetSpelling(href: string): string | undefined {
  return href === '' || href.includes('"') ? undefined : `"${href}"`
}

/** A link target the writer writes: Mermaid's spelling, or `""` for an empty
 * target, which only an authored link carries (edit operations refuse to
 * write one) and verify reports. A target holding `"` reads from no source
 * and has no spelling. */
export function writeMermaidLinkTarget(href: string): string {
  if (href === '') return '""'
  const spelled = mermaidLinkTargetSpelling(href)
  if (spelled === undefined) throw new Error(`The link target ${JSON.stringify(href)} holds a double quote, which no Mermaid link target can hold`)
  return spelled
}
