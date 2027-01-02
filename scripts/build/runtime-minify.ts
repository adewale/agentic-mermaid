import { minify } from '@swc/core'

/** Private browser delivery uses ordinary semantics-preserving compression.
 * Getters remain observable, function arity stays intact, and unsafe rewrites
 * are disabled. This changes emitted JavaScript, never rendering contracts. */
export async function minifyBrowserRuntime(source: string, preserveDeclarations?: string[]): Promise<string> {
  const result = await minify(source, {
    ecma: 2022, module: true, mangle: preserveDeclarations ? { reserved: preserveDeclarations } : true,
    compress: {
      defaults: true, ecma: 2022, toplevel: true,
      unsafe: false, pure_getters: false, keep_fargs: true,
      reduce_funcs: false, inline: 3, passes: 6,
      ...(preserveDeclarations ? { top_retain: preserveDeclarations } : {}),
    },
    format: { comments: 'some', inlineScript: true },
  })
  // A side-effect-free generated chunk may legitimately compress to an empty
  // ESM module. Missing output and empty output are different results.
  if (typeof result.code !== 'string') throw new Error('Browser runtime compression produced no module')
  return result.code
}

/** Classic site scripts keep global declarations and non-module `this`.
 * Remove only authoring whitespace/comments, without compression or mangling. */
export async function minifyBrowserScript(source: string): Promise<string> {
  const result = await minify(source, {
    ecma: 2022, module: false, compress: false, mangle: false,
    format: { comments: 'some', inlineScript: true },
  })
  if (typeof result.code !== 'string') throw new Error('Browser script minification produced no script')
  return result.code
}
