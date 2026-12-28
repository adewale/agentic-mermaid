// Private, process-wide switches for the C4 and Architecture experiment.
// Read once, before any cache keys are issued. Never a render option.
type Part = 'architecture' | 'c4' | 'writer' | 'mixed' | 'request' | 'evidence' | 'rows'
type Outcome = 'used' | 'fallback' | 'evicted' | 'replay'
const host = globalThis as { process?: { env?: Record<string, string | undefined> } }
const modes = host.process?.env?.AGENTIC_MERMAID_NATIVE ?? 'all'
const selected = new Set(modes.split(','))
export function nativeEnabled(part: Part): boolean {
  return selected.has('all') || selected.has(part)
}

let observer: ((part: Part, result: Outcome) => void) | undefined
export function observeNative(part: Part, result: Outcome): void {
  observer?.(part, result)
}
export function withNativeObserver<T>(read: NonNullable<typeof observer>, run: () => T): T {
  const previous = observer
  observer = read
  try { return run() } finally { observer = previous }
}
