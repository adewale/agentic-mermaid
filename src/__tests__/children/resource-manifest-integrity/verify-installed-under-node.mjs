// @ts-check
// Plain Node, against a bundled resolver. argv: its file URL, the package
// root, and the resource manifest as JSON.
/** @type {typeof import('../../../node-resource-resolver.ts')} */
const { NodeResourceResolver } = await import(String(process.argv[2]))
const result = new NodeResourceResolver(
  String(process.argv[3]),
  JSON.parse(String(process.argv[4]))
).verifyInstalled()
process.stdout.write(JSON.stringify({
  resources: result.resources.length,
  diagnostics: result.diagnostics.length,
}))
