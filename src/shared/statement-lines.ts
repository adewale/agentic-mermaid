// Joining a statement that spans physical lines. Source normalization does
// this for every family, so it stays in the shared core; the comment and
// quoted-text scanners in trailing-comment.ts load only with their families.

/** Join a spanning statement; reviewed grammars can retain physical whitespace. */
export function statementText(lines: readonly string[], start: number, end: number, preserveWhitespace = false): string {
  if (end === start) return lines[start]!
  if (preserveWhitespace) return lines.slice(start, end + 1).join('\n')
  return [lines[start]!.trimEnd(), ...lines.slice(start + 1, end + 1).map(line => line.trim())].join('\n')
}

/**
 * `lines` with each statement that `ends` carries onto later lines joined into
 * its first line, and the lines it took left empty, so an index is still a
 * line number.
 */
export function joinStatementLines(lines: readonly string[], ends: readonly number[], preserveWhitespace = false): string[] {
  const joined = [...lines]
  for (let index = 0; index < lines.length; index++) {
    const end = ends[index]!
    if (end === index) continue
    joined[index] = statementText(lines, index, end, preserveWhitespace)
    joined.fill('', index + 1, end + 1)
    index = end
  }
  return joined
}
