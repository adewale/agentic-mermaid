// A process whose real user id differs from its effective one (a
// set-user-id program), rendering as render-with-system-fonts.ts does with
// the same arguments.
const real = process.getuid!() + 1
;(process as { getuid: () => number }).getuid = () => real
await import('./render-with-system-fonts.ts')
