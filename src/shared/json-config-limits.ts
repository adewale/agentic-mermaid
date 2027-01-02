export const JSON_CONFIG_ADMISSION_LIMITS = Object.freeze({
  maxDepth: 64,
  maxNodes: 100_000,
  maxItemsPerContainer: 4_096,
  maxAggregateTextCharacters: 5_000_000,
  maxAggregateTextBytes: 10_000_000,
  maxDiagnostics: 64,
})

/** Cap adapter/schema diagnostics with the same public admission limit. */
export function limitJsonConfigDiagnostics(messages: readonly string[], prefix: string): string[] {
  const maximum = JSON_CONFIG_ADMISSION_LIMITS.maxDiagnostics
  if (messages.length <= maximum) return [...messages]
  return [
    ...messages.slice(0, maximum - 1),
    `${prefix} exceeds the ${maximum}-diagnostic admission limit`,
  ]
}
