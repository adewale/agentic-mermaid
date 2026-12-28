/** Bounded retained data, weighted by estimated residency rather than key count. */
export class WeightedLru<K, V> {
  #entries = new Map<K, { value: V; weight: number }>()
  #weight = 0
  readonly #maxEntries: number
  readonly #maxWeight: number
  readonly #onRemove?: (key: K, value: V) => void
  constructor(maxEntries: number, maxWeight: number, onRemove?: (key: K, value: V) => void) {
    this.#maxEntries = maxEntries
    this.#maxWeight = maxWeight
    this.#onRemove = onRemove
  }
  get(key: K): V | undefined {
    const found = this.#entries.get(key)
    if (!found) return undefined
    this.#entries.delete(key); this.#entries.set(key, found)
    return found.value
  }
  /** Whether `key` is held, without making it the most recent. */
  has(key: K): boolean { return this.#entries.has(key) }
  /** Identity check without promoting an entry on a maintenance operation. */
  peek(key: K): V | undefined { return this.#entries.get(key)?.value }
  get size(): number { return this.#entries.size }
  delete(key: K): boolean {
    const prior = this.#entries.get(key)
    if (!prior) return false
    this.#entries.delete(key); this.#weight -= prior.weight
    this.#onRemove?.(key, prior.value)
    return true
  }
  set(key: K, value: V, weight: number): void {
    if (!Number.isFinite(weight) || weight < 0 || weight > this.#maxWeight) return
    const prior = this.#entries.get(key)
    if (prior) { this.#entries.delete(key); this.#weight -= prior.weight }
    this.#entries.set(key, { value, weight }); this.#weight += weight
    // Notify only after a replacement is visible to any nested reader.
    if (prior) this.#onRemove?.(key, prior.value)
    while (this.#entries.size > this.#maxEntries || this.#weight > this.#maxWeight) {
      const oldest = this.#entries.keys().next().value as K
      this.delete(oldest)
    }
  }
  clear(): void {
    const removed = this.#entries
    this.#entries = new Map(); this.#weight = 0
    if (this.#onRemove) for (const [key, entry] of removed) this.#onRemove(key, entry.value)
  }
}
