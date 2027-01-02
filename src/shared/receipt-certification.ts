/** A receipt's `layoutCertification` is computed when it is first read (plan
 * decision 45). These copy a receipt without reading it: a spread or
 * `JSON.stringify` would compute the certificate. */

const CERTIFICATION = 'layoutCertification'

/** `base` with a `layoutCertification` field read from `certificate` on first
 * access and the same value after. The field is enumerable, so a caller who
 * spreads or serializes the receipt asks for it.
 *
 * The field is pending, holding `certificate`, until a read returns; then it
 * holds the value and lets `certificate` go, and with it whatever geometry the
 * certificate was to be computed from. A read that throws (an interruption,
 * as a Code Mode timeout ends one) leaves it pending, so a later read computes
 * it again: each `certificate` computes from what it holds without using it
 * up, and caches it holds keep only finished values. */
export function withLazyReceiptCertification<R extends object, C>(base: R, certificate: () => C | undefined): R {
  const descriptors = Object.getOwnPropertyDescriptors(base) as PropertyDescriptorMap
  delete descriptors[CERTIFICATION]
  let state: { readonly pending: () => C | undefined } | { readonly value: C | undefined } = { pending: certificate }
  descriptors[CERTIFICATION] = {
    enumerable: true,
    configurable: false,
    get() {
      if ('pending' in state) state = { value: state.pending() }
      return state.value
    },
  }
  return Object.freeze(Object.create(Object.getPrototypeOf(base), descriptors)) as R
}

/** `receipt` with its certificate passed through `map` when read, still lazy. */
export function mapReceiptCertification<R extends object, C>(receipt: R, map: (certification: C) => C): R {
  const descriptor = Object.getOwnPropertyDescriptor(receipt, CERTIFICATION)
  if (!descriptor) return receipt
  return withLazyReceiptCertification(receipt, () => {
    const certification = (descriptor.get ? descriptor.get.call(receipt) : descriptor.value) as C | undefined
    return certification === undefined ? undefined : map(certification)
  })
}

/** A copy of `receipt` without `layoutCertification`, never computing it: the
 * receipt a CLI or MCP caller receives unless it asked for certification. */
export function receiptWithoutCertification<R extends object>(receipt: R): Omit<R, typeof CERTIFICATION> {
  const descriptors = Object.getOwnPropertyDescriptors(receipt) as PropertyDescriptorMap
  delete descriptors[CERTIFICATION]
  const copy: Record<string, unknown> = {}
  for (const [key, descriptor] of Object.entries(descriptors)) if (descriptor.enumerable) copy[key] = descriptor.get ? descriptor.get.call(receipt) : descriptor.value
  return Object.freeze(copy) as Omit<R, typeof CERTIFICATION>
}
