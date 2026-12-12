// A host without process.getuid (as on Windows), rendering as
// render-with-system-fonts.ts does with the same arguments.
;(process as { getuid?: unknown }).getuid = undefined
await import('./render-with-system-fonts.ts')
