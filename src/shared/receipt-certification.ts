/** A receipt's `layoutCertification` is computed when it is first read (plan
 * decision 45). These copy a receipt without reading it: a spread or
 * `JSON.stringify` would compute the certificate. */

const CERTIFICATION = 'layoutCertification'

/** The drawn layout's uncertified receipt (candidate selection and the final
 * family check), which every render computes; a certificate a caller asks
 * for carries the same value as its `geometry`. Kept beside the receipt, not
 * in it, so the receipt's shape is unchanged; the MCP render tools read it
 * for their LAYOUT_UNCERTIFIED warnings. */
const drawnLayouts = new WeakMap<object, unknown>()

export function retainDrawnUncertifiedLayout<R extends object>(receipt: R, uncertifiedLayout: unknown): R {
  if (uncertifiedLayout !== undefined) drawnLayouts.set(receipt, uncertifiedLayout)
  return receipt
}

export function drawnUncertifiedLayout(receipt: object): unknown { return drawnLayouts.get(receipt) }

/** `base` with a `layoutCertification` field read from `certificate` on first
 * access and the same value after. The field is enumerable, so a caller who
 * spreads or serializes the receipt asks for it. */
export function withLazyReceiptCertification<R extends object, C>(base: R, certificate: () => C | undefined): R {
  const descriptors = Object.getOwnPropertyDescriptors(base) as PropertyDescriptorMap
  delete descriptors[CERTIFICATION]
  let pending: (() => C | undefined) | undefined = certificate
  let value: C | undefined
  descriptors[CERTIFICATION] = {
    enumerable: true,
    configurable: false,
    get() {
      if (pending) {
        value = pending()
        pending = undefined
      }
      return value
    },
  }
  return retainDrawnUncertifiedLayout(Object.freeze(Object.create(Object.getPrototypeOf(base), descriptors)) as R, drawnLayouts.get(base))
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
  return retainDrawnUncertifiedLayout(Object.freeze(copy) as Omit<R, typeof CERTIFICATION>, drawnLayouts.get(receipt))
}
