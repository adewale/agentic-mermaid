// The default target of package.json `#entities`, which the Node package build
// puts in place of the two `entities` imports (tsup.config.ts).
export { decodeXML } from 'entities'
export { decodeHTML, decodeHTMLStrict } from 'entities/decode'
