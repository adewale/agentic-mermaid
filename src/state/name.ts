import { readStateText } from './text.ts'

// The State name grammar both State parsers, the comment scan and the writer
// read. Pinned Mermaid's State lexer reads a name as `[^:\n\s\-\{]+`
// (stateDiagram.jison): any run of characters but a colon, a blank, a hyphen
// or `{`, so `ContainerRuntime.process`, `a/b` and `x(y)` are names. Ours
// reads those names, and a hyphen inside one, as before. It leaves out the
// characters that are syntax of its own: `;` and `}` end a statement, `"`
// quotes a label, `[` and `]` spell `[*]` and history endpoints, `<` and `>`
// a stereotype or an arrow (`a->b`), and `,` separates the names a class or
// style statement lists. A name does not start with `#`, which starts a
// comment in Mermaid, or with `//`, which starts a line ours reads as a
// comment, and holds no control character.

/** One unit of a name, other than a hyphen: a character, a character
 *  reference or an entity code (`#59;`, which Mermaid reads before its
 *  grammar), read whole so its `;` ends no statement (owner decision 110:
 *  a reference is content). */
const NAME_CHARACTER = String.raw`(?:&(?:#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);|#\w+;|[^\s:;,{}\[\]"<>\p{Cc}-])`

/** A whole state name; a hyphen may appear anywhere in it. Needs the `u` flag. */
export const STATE_NAME_SOURCE = String.raw`(?!#|//)(?:${NAME_CHARACTER}|-)+`

/** A name where a statement starts: it starts with a character other than a
 *  hyphen, and a hyphen continues it unless it starts an arrow (`A-->B`).
 *  Needs the `u` flag. */
export const STATE_STATEMENT_NAME_SOURCE = String.raw`(?!#|//)${NAME_CHARACTER}(?:${NAME_CHARACTER}|-(?!->))*`

/** The names a `style` statement lists, separated by commas. Needs the `u` flag. */
export const STATE_NAME_LIST_SOURCE = String.raw`(?!#|//)(?:${NAME_CHARACTER}|[-,])+`

/** A state's name as shown where it has no label, wherever it is declared
 *  or named: its references and entity codes are read in one pass, as State
 *  text reads them (`A&amp;B` shows `A&B`, `A#59;B` shows `A;B`); the name
 *  as written is its identity. */
export function stateName(id: string): string {
  return id.includes('&') || id.includes('#') ? readStateText(id).text : id
}
