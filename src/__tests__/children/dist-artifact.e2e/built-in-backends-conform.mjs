// @ts-check
// Plain Node, against the built entries. argv: their paths.
for (const path of process.argv.slice(2)) {
  /** @type {typeof import('../../../agent/core.ts')} */
  const { knownBackendDescriptors } = await import(path)
  console.log(JSON.stringify(knownBackendDescriptors().map(({ inputName, conformance }) =>
    [inputName, conformance.passed, conformance.checks.filter(check => !check.passed)]).sort()))
}
