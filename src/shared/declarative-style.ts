/** Style admission reads caller-owned accessors while reducing a public
 * StyleSpec to immutable declarative data. A getter must not be able to use a
 * nested register/dispose call to leave the registry changed when the outer
 * admission later fails. Resolution is synchronous, so one depth counter
 * protects registration, inline stacks, and disposer callbacks without
 * changing ordinary nested read-only resolution semantics. */
let styleAdmissionDepth = 0
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = styleAdmissionDepth; return () => { styleAdmissionDepth = held } })

export function assertStyleRegistryMutationAllowed(): void {
  if (styleAdmissionDepth > 0) {
    throw new Error('Style registry mutation is forbidden while a Style input is undergoing admission')
  }
}

export function withStyleAdmission<T>(admit: () => T): T {
  styleAdmissionDepth++
  try {
    return admit()
  } finally {
    styleAdmissionDepth--
  }
}
