// Run by plain Node, which strips the types of this file and of the Trident
// module it loads. argv: the project-records module path, the output path and
// the document as JSON.
type ProjectRecords = typeof import('trident/portable/project-records.ts')
const [module, output, document] = process.argv.slice(2) as [string, string, string]
const { writeBenchmarkDocument } = await import(module) as ProjectRecords
writeBenchmarkDocument(output, JSON.parse(document))
