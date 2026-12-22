import { expect, test } from 'bun:test'
import { LOCAL_ICON_PROGRAMS, MDI_ICON_PROGRAMS, iconPathLiteral } from '../shared/curated-icon-programs.ts'
import { resolveMindmapIcon } from '../mindmap/icons.ts'
import { resolveArchitectureIcon } from '../architecture/icons.ts'
import { createPathBoundsRead, geometryBounds, visitTypedPathSegments } from '../scene/bounds.ts'

test('existing registry literals and their owned numeric commands retain source envelopes and character work', () => {
  for (const [name, programs] of Object.entries(LOCAL_ICON_PROGRAMS)) expect(resolveMindmapIcon(name)?.paths).toEqual(programs.map(iconPathLiteral))
  for (const [name, program] of Object.entries(MDI_ICON_PROGRAMS)) expect(resolveArchitectureIcon(name)?.path).toBe(iconPathLiteral(program))
  const paths = [...Object.values(LOCAL_ICON_PROGRAMS).flat(), ...Object.values(MDI_ICON_PROGRAMS)]
  for (const program of paths) {
    const literal = iconPathLiteral(program), reader = createPathBoundsRead()
    for (const event of program.events) expect(reader.command(event.command, event.args)).toBe(true)
    expect(reader.bounds).toEqual(geometryBounds({ kind: 'path', d: literal }))
    let sourceWork = 0
    expect(visitTypedPathSegments(literal, () => true, () => { sourceWork++; return true })).toBe(true)
    expect(program.events.reduce((count, event) => count + event.literal.length, program.tail.length)).toBe(sourceWork)
    expect(Object.isFrozen(program)).toBe(true)
    expect(program.events.every(event => Object.isFrozen(event) && Object.isFrozen(event.args))).toBe(true)
  }
  expect(resolveMindmapIcon('fa fa-book')?.paths).toEqual([
    'M3 5.5C6 4.5 9 4.8 12 6V20C9 18.8 6 18.5 3 19.5Z',
    'M21 5.5C18 4.5 15 4.8 12 6V20C15 18.8 18 18.5 21 19.5Z',
  ])
  expect(resolveMindmapIcon('book-open')?.paths).toBe(resolveMindmapIcon('book')?.paths)
  expect(resolveMindmapIcon('skull-outline')?.paths).toBe(resolveMindmapIcon('skull')?.paths)
  expect(resolveArchitectureIcon('logos:aws')?.canonicalName).toBe('mdi:cloud')
  expect(resolveMindmapIcon('fa:user')).toBeNull()
})
