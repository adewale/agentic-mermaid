/** Offline developer tool. No lexer is imported by the committed glyph data. */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(process.argv[2] ?? '.'), output = resolve(root, 'src/shared/curated-icon-programs.ts')
const boundsSource = readFileSync(resolve(root, 'src/scene/bounds.ts'), 'utf8')
const start = boundsSource.indexOf('function pathBounds('), end = boundsSource.indexOf('/** Visit the same admitted typed-path segments', start)
if (start < 0 || end < start) throw new Error('Original source lexer boundary not found')
const bounds = await import(resolve(root, 'src/scene/bounds.ts'))
// Execute the unchanged lexical function with the same numeric reader. Only
// its reader dependency records the emitted commands and consumed positions.
const lexical = new Bun.Transpiler({ loader: 'ts' }).transformSync(boundsSource.slice(start, end))
type Event = readonly [literal: string, command: string, args: readonly number[]]
type Program = { events: Event[]; tail: string }
const compile = (literal: string): Program => {
  let offset = 0, previous = 0
  const events: Event[] = []
  const factory = () => {
    const reader = bounds.createPathBoundsRead()
    return { get bounds() { return reader.bounds }, command(command: string, args: readonly number[]) {
      events.push([literal.slice(previous, offset), command, [...args]]); previous = offset
      return reader.command(command, args)
    } }
  }
  const read = new Function('createPathBoundsRead', 'consumePathCharacters', 'typedPathArgumentCount', `${lexical}; return pathBounds`)(factory, bounds.consumePathCharacters, bounds.typedPathArgumentCount)
  if (!read(literal, undefined, () => { offset++; return true }) || offset !== literal.length) throw new Error('Existing lexer did not admit a curated glyph')
  return { events, tail: literal.slice(previous) }
}
const literalRecord = (file: string, name: string): Record<string, string | readonly string[]> | undefined => {
  const source = readFileSync(resolve(root, file), 'utf8'), marker = source.indexOf(`const ${name}`), begin = source.indexOf('Object.freeze({', marker), finish = source.indexOf('\n})', begin)
  if (marker < 0 || begin < 0 || finish < 0 || begin > source.indexOf('\n', marker)) return undefined
  return new Function(`return ${source.slice(begin, finish + 3)}`)()
}
let local = literalRecord('src/mindmap/icons.ts', 'LOCAL_ICONS'), mdi = literalRecord('src/architecture/icons.ts', 'MDI_PATHS')
if (!local || !mdi) {
  const data = await import(output), icons = await import(resolve(root, 'src/mindmap/icons.ts')), architecture = await import(resolve(root, 'src/architecture/icons.ts'))
  local = Object.fromEntries(Object.keys(data.LOCAL_ICON_PROGRAMS).map(name => [name, icons.resolveMindmapIcon(name)!.paths]))
  mdi = Object.fromEntries(Object.keys(data.MDI_ICON_PROGRAMS).map(name => [name, architecture.resolveArchitectureIcon(name)!.path]))
}
const lines = [`// Generated OFFLINE by eval/basalt/generate-icon-programs.ts using the unchanged source lexer.`, `// Runtime uses only static literal/command events. No SVG/path parser runs here.`, `export interface CuratedIconPath { readonly events: readonly Readonly<{ literal: string; command: string; args: readonly number[] }>[]; readonly tail: string }`, `function path(events: readonly (readonly [string, string, readonly number[]])[], tail = ''): CuratedIconPath {`, `  return Object.freeze({ events: Object.freeze(events.map(([literal, command, args]) => Object.freeze({ literal, command, args: Object.freeze([...args]) }))), tail })`, `}`, `export function iconPathLiteral(program: CuratedIconPath): string { return program.events.map(event => event.literal).join('') + program.tail }`, `export function iconPathLiterals<T extends Readonly<Record<string, CuratedIconPath>>>(programs: T): { readonly [K in keyof T]: string } {`, `  return Object.freeze(Object.fromEntries(Object.entries(programs).map(([name, program]) => [name, iconPathLiteral(program)]))) as { readonly [K in keyof T]: string }`, `}`]
const emit = (literal: string): string => {
  const program = compile(literal)
  return `path(${JSON.stringify(program.events)}${program.tail ? `, ${JSON.stringify(program.tail)}` : ''})`
}
lines.push('export const LOCAL_ICON_PROGRAMS = Object.freeze({')
for (const [name, values] of Object.entries(local)) lines.push(`  ${JSON.stringify(name)}: Object.freeze([${(values as readonly string[]).map(emit).join(',')}]),`)
lines.push('})', 'export const MDI_ICON_PROGRAMS = Object.freeze({')
for (const [name, literal] of Object.entries(mdi)) lines.push(`  ${JSON.stringify(name)}: ${emit(literal as string)},`)
lines.push('})', '')
const result = lines.join('\n')
if (process.argv.includes('--check')) { if (readFileSync(output, 'utf8') !== result) throw new Error('Curated glyph source events differ from the unchanged lexer') }
else writeFileSync(output, result)
console.log(`Compiled ${Object.values(local).reduce((count, paths) => count + paths.length, 0) + Object.keys(mdi).length} existing source paths offline`)
