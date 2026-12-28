/** Mermaid's TreeView reads any of these characters on a content line (a
 * name, a description or an `accDescr { … }` line) as box-drawing format,
 * where an indented line without a branch prefix is an error. The writer,
 * which indents, spells them as entity codes; every reader of TreeView text,
 * the renderer's accessibility text included, reads those back. */
export const TREEVIEW_BOX_CHARACTERS = '─━│┃└┗├┣'
