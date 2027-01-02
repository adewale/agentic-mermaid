import { d3SankeyPackage } from '../optional-kernels.node.cjs'
import { loadPackagedDependency } from '../shared/dependency-load-error.ts'

type D3Sankey = typeof import('d3-sankey')
let loaded: D3Sankey | undefined

export function d3Sankey(): D3Sankey {
  return loaded ??= loadPackagedDependency<D3Sankey>('d3-sankey dependency', d3SankeyPackage)
}
