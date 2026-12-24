import { acornPackage } from '../optional-kernels.node.js'

type Acorn = typeof import('acorn')
let loaded: Acorn | undefined

export function javaScriptParser(): Acorn['parse'] {
  loaded ??= acornPackage() as Acorn
  return loaded.parse
}
