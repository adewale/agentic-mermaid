// A host without process user ids (as on Windows), rendering as
// render-with-system-fonts.ts does with the same arguments.
;(process as { getuid?: unknown }).getuid = undefined
;(process as { geteuid?: unknown }).geteuid = undefined
await import('./render-with-system-fonts.ts')
