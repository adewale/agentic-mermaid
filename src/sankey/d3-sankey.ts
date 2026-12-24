import * as d3 from 'd3-sankey'

/** d3-sankey, behind a call so the packaged Node build can load it with the
 * first Sankey (d3-sankey.node.ts). */
export function d3Sankey(): typeof d3 {
  return d3
}
