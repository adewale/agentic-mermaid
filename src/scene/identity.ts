import { decodeXML } from 'entities'
import type { SceneRole } from './roles.ts'
import { sceneRoleTraits } from './roles.ts'
import { escapeAttr } from '../multiline-utils.ts'
import { generatedIds } from '../shared/generated-identity.ts'

/** Public semantic identity carried by every structured Scene mark. */
export interface SvgSemanticIdentity {
  /** Stable within one rendered SVG and derived from source semantics. */
  id: string
  /** Core or namespaced Scene role; consumers never infer it from CSS classes. */
  role: SceneRole
  /** Source endpoints when the mark is a relation. */
  from?: string
  to?: string
  /** Sanitized Mermaid class tokens preserved on the semantic element. */
  classNames?: readonly string[]
}

function readableIdentityAtom(value: string): boolean {
  return !value.includes('->') && !/[#:"\[\],\u0000-\u001f]/.test(value)
}

/** The data-id the SVG writes for a connector's inline label that has no id
 * of its own, the `index`-th label (from 0) of connector `ownerId`. The
 * writer and the paint inspection both read it here, so a certificate names
 * the label as the drawing does. */
export function inlineLabelDataId(ownerId: string, index: number): string {
  return `${ownerId}-label-${index + 1}`
}

/** Keep established readable IDs for ordinary Mermaid identifiers while
 * switching delimiter-bearing source identities to an injective JSON tuple. */
export function semanticRelationId(from: string, to: string, prefix = ''): string {
  const body = readableIdentityAtom(from) && readableIdentityAtom(to)
    ? `${from}->${to}`
    : `relation:${JSON.stringify([from, to])}`
  return prefix ? `${prefix}:${body}` : body
}

/** Relation IDs for one SVG, unique beside the authored node IDs it reserves:
 * a node authored as `a->b` keeps its name, and the relation a→b, or a
 * second relation between the same endpoints, takes an occurrence suffix. */
export function semanticRelationIds(reserved: Iterable<string>, prefix = ''): (from: string, to: string) => string {
  const allocate = generatedIds(reserved)
  let occurrence = 0
  return (from, to) => allocate(semanticRelationId(from, to, prefix), ['relation', occurrence++])
}

export function semanticChildId(base: string, ...parts: Array<string | number>): string {
  const textParts = parts.map(String)
  return readableIdentityAtom(base) && textParts.every(readableIdentityAtom)
    ? [base, ...textParts].join(':')
    : `part:${JSON.stringify([base, ...textParts])}`
}

export function semanticNamespacedId(namespace: string, value: string, ...parts: Array<string | number>): string {
  const textParts = parts.map(String)
  return readableIdentityAtom(value) && textParts.every(readableIdentityAtom)
    ? [namespace, value, ...textParts].join(':')
    : `${namespace}:${JSON.stringify([value, ...textParts])}`
}


/** A markup fragment's first opening tag. */
const OPENING_TAG = /^\s*<([A-Za-z][\w:-]*)\b[^>]*>/
/** The identity attributes read and written here, each with the expression a
 * per-call `new RegExp` built for it: its value, and the whole attribute.
 * Neither is global or sticky, so a shared expression keeps no state. */
const IDENTITY_ATTRIBUTES = ['class', 'data-id', 'data-role', 'data-from', 'data-to'] as const
type IdentityAttribute = typeof IDENTITY_ATTRIBUTES[number]
const ATTRIBUTE_VALUE = new Map<IdentityAttribute, RegExp>(IDENTITY_ATTRIBUTES.map(name => [name, new RegExp(`\\s${name}="([^"]*)"`)]))
const ATTRIBUTE = new Map<IdentityAttribute, RegExp>(IDENTITY_ATTRIBUTES.map(name => [name, new RegExp(`\\s${name}="[^"]*"`)]))

export function semanticIdentityForSvg(
  svg: string,
  fallback: Pick<SvgSemanticIdentity, 'id' | 'role'>,
): SvgSemanticIdentity {
  const opening = svg.match(OPENING_TAG)?.[0] ?? ''
  const attr = (name: IdentityAttribute): string | undefined => {
    const value = opening.match(ATTRIBUTE_VALUE.get(name)!)?.[1]
    return value === undefined ? undefined : decodeXML(value)
  }
  const classNames = (attr('class') ?? '').split(/\s+/).filter(Boolean)
  const from = attr('data-from')
  const to = attr('data-to')
  return {
    id: attr('data-id') ?? fallback.id,
    role: fallback.role,
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to } : {}),
    ...(classNames.length > 0 ? { classNames } : {}),
  }
}

export function hasDomSvgIdentityRole(role: SceneRole): boolean {
  return sceneRoleTraits(role).domIdentity
}

/**
 * Attach the all-family X4 identity attributes to the first source-semantic
 * SVG element of markup (a group's open tag, a rough sketch's first element);
 * the typed identity overwrites any value already there. Layout
 * furniture (grids, axes, halos, labels) keeps typed Scene identity but does
 * not bloat the DOM contract.
 */
export function ensureSvgIdentity(svg: string, identity: SvgSemanticIdentity): string {
  if (!hasDomSvgIdentityRole(identity.role)) return svg
  const opening = svg.match(OPENING_TAG)?.[0]
  if (!opening || opening.startsWith('<style') || opening.startsWith('<defs') || opening.startsWith('<svg')) return svg

  const set = (source: string, name: IdentityAttribute, value: string): string => {
    const encoded = escapeAttr(value)
    const pattern = ATTRIBUTE.get(name)!
    // A function replacement: authored text may spell `$&` or `$'`.
    if (pattern.test(source)) return source.replace(pattern, () => ` ${name}="${encoded}"`)
    const close = source.endsWith('/>') ? '/>' : '>'
    const body = source.slice(0, -close.length).trimEnd()
    return `${body} ${name}="${encoded}"${close === '/>' ? ' /' : ''}>`
  }
  let authoritativeOpening = set(set(opening, 'data-id', identity.id), 'data-role', identity.role)

  if (identity.from !== undefined) authoritativeOpening = set(authoritativeOpening, 'data-from', identity.from)
  if (identity.to !== undefined) authoritativeOpening = set(authoritativeOpening, 'data-to', identity.to)
  return authoritativeOpening === opening ? svg : svg.replace(opening, () => authoritativeOpening)
}
