import { DeferredDependencyError } from '../../layout/certification-error.ts'

// The lazy browser build's stand-in for ./merge.js, with the exports the SVG
// graph uses. Only a source with an init or wrap directive, or frontmatter,
// merges configuration, so ordinary diagrams fetch no merge program.
type Merge = typeof import('./merge.js')
let program: Merge | undefined

async function load(): Promise<void> {
  program ??= await import('./merge.js')
}

function merge(): Merge {
  if (!program) throw new DeferredDependencyError('Configuration merge', load)
  return program
}

export const mergeConfigSource: Merge['mergeConfigSource'] = (frontmatter, code, diagramType, preserveText) =>
  merge().mergeConfigSource(frontmatter, code, diagramType, preserveText)

export const configDirective: Merge['configDirective'] = (kind, payload, hasArgs) =>
  merge().configDirective(kind, payload, hasArgs)
