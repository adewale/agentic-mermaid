import { d3SankeyPackage } from '../optional-kernels.node.js'

type D3Sankey = typeof import('d3-sankey')
let loaded: D3Sankey | undefined

export function d3Sankey(): D3Sankey {
  return loaded ??= d3SankeyPackage() as D3Sankey
}
