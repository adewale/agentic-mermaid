import { entitiesPackage } from './optional-kernels.node.js'

type Entities = typeof import('entities')
let loaded: Entities | undefined
function entities(): Entities {
  return loaded ??= entitiesPackage() as Entities
}

// Text without `&` holds no reference and decodes to itself, so only text that
// may hold one loads the package.
export const decodeXML: Entities['decodeXML'] = text => text.includes('&') ? entities().decodeXML(text) : text
export const decodeHTML: Entities['decodeHTML'] = (text, mode) => text.includes('&') ? entities().decodeHTML(text, mode) : text
export const decodeHTMLStrict: Entities['decodeHTMLStrict'] = text => text.includes('&') ? entities().decodeHTMLStrict(text) : text
