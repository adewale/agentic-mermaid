// Selected performance paths. Read configuration before startup; an explicit
// list replaces the defaults, including an empty list for the legacy paths.
export const PERFORMANCE_EXPERIMENTS = ['text-spans', 'output-cache'] as const
export type PerformanceExperiment = (typeof PERFORMANCE_EXPERIMENTS)[number]
const host = globalThis as { process?: { env?: Record<string, string | undefined> }; AGENTIC_MERMAID_EXPERIMENTS?: unknown }
const raw = host.process?.env?.AGENTIC_MERMAID_EXPERIMENTS ?? host.AGENTIC_MERMAID_EXPERIMENTS
const configured = new Set(
  typeof raw === 'string'
    ? raw
        .split(',')
        .map(value => value.trim())
        .filter(Boolean)
    : PERFORMANCE_EXPERIMENTS,
)
let scoped: ReadonlySet<string> | undefined
;((globalThis as unknown as Record<symbol, (() => () => void)[]>)[Symbol.for('agentic-mermaid.request-scopes.v1')] ??= []).push(() => { const held = scoped; return () => { scoped = held } })
export function performanceExperimentEnabled(name: PerformanceExperiment): boolean {
  return (scoped ?? configured).has(name)
}
/** Internal synchronous diagnostic boundary, never a public render option. */
export function withPerformanceExperiments<T>(names: readonly PerformanceExperiment[], run: () => T): T {
  const previous = scoped
  scoped = new Set(names)
  try {
    return run()
  } finally {
    scoped = previous
  }
}

/** The diagnostic experiment scope now in force, to restore around a later
 * render of the same request. */
export function capturePerformanceExperimentScope(): <T>(run: () => T) => T {
  const captured = scoped
  return run => {
    const previous = scoped
    scoped = captured
    try {
      return run()
    } finally {
      scoped = previous
    }
  }
}
