/** A layout refused because authored config leaves its content no room:
 * content outside the extent `fields` fixed, or ranks closer than a
 * relationship can be routed between. The author's to fix (origin config). */
export class AuthoredGeometryError extends Error {
  readonly fields: readonly string[]
  readonly code = 'AUTHORED_GEOMETRY'
  constructor(fields: readonly string[], cause: Error) {
    super(`The drawing does not fit ${fields.join(', ')}; change ${fields.length > 1 ? 'them' : 'it'} or leave ${fields.length > 1 ? 'them' : 'it'} unset (${cause.message})`, { cause })
    this.fields = fields
    this.name = 'AuthoredGeometryError'
  }
}
