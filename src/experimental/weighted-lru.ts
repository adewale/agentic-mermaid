/** Bounded retained data, weighted by estimated residency rather than key count. */
export class WeightedLru<K, V> {
  #entries = new Map<K, { value: V; weight: number }>()
  #weight = 0
  readonly #maxEntries: number
  readonly #maxWeight: number
  constructor(maxEntries: number, maxWeight: number) { this.#maxEntries = maxEntries; this.#maxWeight = maxWeight }
  get(key: K): V | undefined {
    const found = this.#entries.get(key)
    if (!found) return undefined
    this.#entries.delete(key); this.#entries.set(key, found)
    return found.value
  }
  /** Whether `key` is held, without making it the most recent. */
  has(key: K): boolean { return this.#entries.has(key) }
  /** The weight `key` is held at, without making it the most recent. */
  weightOf(key: K): number | undefined { return this.#entries.get(key)?.weight }
  get size(): number { return this.#entries.size }
  delete(key: K): boolean {
    const prior = this.#entries.get(key)
    if (!prior) return false
    this.#entries.delete(key); this.#weight -= prior.weight
    return true
  }
  set(key: K, value: V, weight: number): void {
    if (!Number.isFinite(weight) || weight < 0 || weight > this.#maxWeight) return
    this.delete(key)
    this.#entries.set(key, { value, weight }); this.#weight += weight
    while (this.#entries.size > this.#maxEntries || this.#weight > this.#maxWeight) {
      const oldest = this.#entries.keys().next().value as K
      this.delete(oldest)
    }
  }
  clear(): void {
    this.#entries.clear(); this.#weight = 0
  }
}
