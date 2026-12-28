/** Defer terminal-only derived data during trusted direct drawing. Retained
 * Scenes materialize it into their bounded immutable admission snapshot. */
import type { ConnectorMark } from './ir.ts'
import { deriveConnectorTerminalProjection, type ConnectorTerminalProjectionInput } from './connector-terminal.ts'

// Pending entries are the owned input itself. Wrap only a materialized value:
// caller edits to that public projection must not change the private state tag.
interface MaterializedProjection { readonly projection: ConnectorMark['terminalProjection'] }
const deferred = new WeakMap<object, ConnectorTerminalProjectionInput | MaterializedProjection>()
let loweringDepth = 0
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = loweringDepth; return () => { loweringDepth = held } })

/** Only built-in lowering enters this scope; caller-owned marks and external
 * families retain their eager constructor and admission behavior. */
export function withDeferredTerminalProjections<T>(lower: () => T): T {
  loweringDepth++
  try { return lower() } finally { loweringDepth-- }
}

// The receiver's private entry owns the captured input. Sharing accessors does
// not authorize a copied descriptor on an unregistered object.
const property: PropertyDescriptor = {
  enumerable: true,
  configurable: true,
  get(this: ConnectorMark) {
    // A borrowed getter has no private state and fails on the first read.
    const state = deferred.get(this)!
    if (Object.hasOwn(state, 'projection')) return (state as MaterializedProjection).projection
    const projection = deriveConnectorTerminalProjection(state as ConnectorTerminalProjectionInput, true)
    deferred.set(this, { projection })
    return projection
  },
  set(this: ConnectorMark, value: ConnectorMark['terminalProjection']) {
    if (Object.isFrozen(this)) throw new TypeError('Cannot assign to readonly terminalProjection')
    Object.defineProperty(this, 'terminalProjection', { value, enumerable: true, configurable: true, writable: true })
    deferred.delete(this)
  },
}

function install(node: ConnectorMark, input: ConnectorTerminalProjectionInput): void {
  deferred.set(node, input)
  Object.defineProperty(node, 'terminalProjection', property)
}

/** Source-owned eager/deferred selection, shared with direct field accounting.
 * The kind query remains lazy: an ordinary constructor outside trusted lowering
 * must not inspect geometry before its existing eager projection does. */
export function shouldDeferConnectorTerminalProjection<G>(
  input: { readonly geometry: G; readonly additionalDiagnostics?: readonly string[] },
  kind: (geometry: G) => ConnectorMark['route']['geometry']['kind'],
): boolean {
  return !(loweringDepth === 0 || kind(input.geometry) === 'path'
    || (input.additionalDiagnostics !== undefined && !input.additionalDiagnostics.every(value => typeof value === 'string')))
}

/** The mark constructor transfers its fresh private input record here. Nested
 * caller diagnostics still need their own snapshot; the public marker map is
 * separate. This is not an admission path for arbitrary caller-owned records. */
export function setConnectorTerminalProjection(node: ConnectorMark, input: ConnectorTerminalProjectionInput): void {
  // Path derivation also validates marker-mid ownership across contours, so it
  // stays eager. Additional diagnostics are captured before any caller can
  // change the array that supplied them.
  if (!shouldDeferConnectorTerminalProjection(input, geometry => geometry.kind)) {
    node.terminalProjection = deriveConnectorTerminalProjection(input)
    return
  }
  if (input.additionalDiagnostics) Object.defineProperty(input, 'additionalDiagnostics', {
    value: Object.freeze([...input.additionalDiagnostics]),
  })
  install(node, Object.freeze(input))
}

/** The defensive copy reserves this private input/getter custody slot after
 * ordinary properties, without materializing it. */
export function payDeferredTerminalProjection(pay: (count?: number) => boolean): boolean { return pay(3) }

/** A getter borrowed by a forged object is not registered and is never trusted. */
export function deferredTerminalProjectionInput(node: object): ConnectorTerminalProjectionInput | undefined {
  const state = deferred.get(node)
  if (!state || Object.hasOwn(state, 'projection')) return undefined
  const descriptor = Object.getOwnPropertyDescriptor(node, 'terminalProjection')
  return descriptor?.get === property.get ? state as ConnectorTerminalProjectionInput : undefined
}

/** Snapshot only our registered getter. External caller accessors still fail
 * the own-data admission rule without being invoked. */
export function materializeOwnTerminalProjection(node: object, key: string, descriptor: PropertyDescriptor): unknown {
  const state = deferred.get(node)
  return key === 'terminalProjection' && state && descriptor.get === property.get
    ? property.get!.call(node)
    : undefined
}

/** Group ownership must not read a deferred getter while copying a mark. */
export function copyDeferredTerminalProjection(source: object, target: ConnectorMark): boolean {
  const input = deferredTerminalProjectionInput(source)
  if (!input) return false
  install(target, input)
  return true
}
