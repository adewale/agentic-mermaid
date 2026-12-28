import { nativeEnabled } from '../../native-options.ts'

// Only the original default writer can consume the private slab faces. Scope
// the authorization to the exact source. A reentrant call from a font metric
// or other hook must not change a public layout's representation.
let current: object | undefined

export function withArchitectureRows<T>(run: () => T, source: object): T {
  const prior = current
  current = nativeEnabled('rows') ? source : undefined
  try { return run() } finally { current = prior }
}

export function architectureRowsSelected(source: object): boolean {
  return current === source
}
