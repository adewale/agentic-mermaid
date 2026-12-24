import { parse } from 'acorn'

/** acorn's parser, behind a call so the packaged Node build can load it with
 * the first Code Mode call (acorn.node.ts). */
export function javaScriptParser(): typeof parse {
  return parse
}
