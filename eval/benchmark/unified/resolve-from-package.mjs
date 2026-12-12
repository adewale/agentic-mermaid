// @ts-check
// Plain Node with --experimental-import-meta-resolve: print where a specifier
// resolves from a parent URL. argv: the specifier, then the parent URL.
process.stdout.write(import.meta.resolve(String(process.argv[2]), String(process.argv[3])))
