/**
 * An admitted, deep-frozen copy of caller-owned JSON-shaped data, built by the
 * admission walk itself (walkJsonConfig): each property is read once, through
 * its descriptor, and the copy holds exactly what was checked. Kept apart from
 * json-config-admission.ts so that validation, which every bundle loads, does
 * not carry the copy.
 */

import { JsonConfigAdmissionError, walkJsonConfig, type JsonAdmissionCopy } from './json-config-admission.ts'

type Slot = { readonly target: object; readonly key: string | number }

const store = (slot: unknown, value: unknown): void => {
  const { target, key } = slot as Slot
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

const COPY: JsonAdmissionCopy = {
  place: store,
  open(slot, array, length) {
    const container = array ? new Array<unknown>(length) : {}
    store(slot, container)
    return container
  },
  child: (container, key): Slot => ({ target: container, key }),
  close: container => { Object.freeze(container) },
}

/** Admit `value` and return its deep-frozen copy, or throw the admission's
 * problems as a JsonConfigAdmissionError. */
export function snapshotJsonConfigAdmission(value: unknown, context: string): unknown {
  const holder: { root?: unknown } = {}
  const problems = walkJsonConfig(value, [], {}, COPY, { target: holder, key: 'root' } satisfies Slot)
  if (problems.length > 0) throw new JsonConfigAdmissionError(context, problems)
  return holder.root
}
