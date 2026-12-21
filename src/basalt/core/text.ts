import { prepareCellText, type CellTextOptions } from '../../ascii/prepared-text.ts'
import { isImmutableDisplayTextPart, prepareDisplayText, type DisplayRun, type DisplayTextInput, type PreparedDisplayText } from '../../shared/display-text.ts'
import { preparePixelText, type PixelTextOptions } from '../../shared/prepared-text.ts'
import { withTextMeasurementExecution, type TextMeasurementExecution } from '../../text-measurement-profile.ts'
import type { MeasuredText, MeasuredTextTable, MeasurementOptions, TextUnit } from './tables.ts'

/** JSON's null spelling for NaN/Infinity/undefined must not let a cache hit
 * bypass preparePixelText's validation or merge distinct option values. */
function optionKey(values: readonly unknown[]): string {
  return JSON.stringify(values.map(value => value === undefined ? ['undefined']
    : typeof value === 'number' && !Number.isFinite(value) ? ['number', String(value)]
      : Object.is(value, -0) ? ['number', '-0'] : value))
}

function sameRun(a: DisplayRun, b: DisplayRun): boolean {
  if (a === b) return true
  if (a.text !== b.text || a.bold !== b.bold || a.italic !== b.italic || a.underline !== b.underline || a.strikethrough !== b.strikethrough || a.sourceStart !== b.sourceStart || a.sourceEnd !== b.sourceEnd || a.clusters?.length !== b.clusters?.length) return false
  return !a.clusters || a.clusters.every((cluster, i) => {
    const other = b.clusters![i]!
    return cluster.text === other.text && cluster.sourceStart === other.sourceStart && cluster.sourceEnd === other.sourceEnd
  })
}

function sameDisplay(a: PreparedDisplayText, b: PreparedDisplayText): boolean {
  if (a === b) return true
  return a.source === b.source && a.display === b.display && a.transform === b.transform && a.lines.length === b.lines.length && a.lineStarts.length === b.lineStarts.length
    && a.lineStarts.every((start, i) => start === b.lineStarts[i])
    && a.lines.every((line, i) => line.length === b.lines[i]!.length && line.every((run, j) => sameRun(run, b.lines[i]![j]!)))
}

/** Request-local interning. The existing preparers remain measurement authority;
 * this table shares their retained blocks, never a re-derived metric record.
 * Snapshot option fields once before either keying or invoking a preparer.
 */
function table<Unit extends TextUnit>(
  unit: Unit,
  capture: (options: MeasurementOptions<Unit>) => { options: MeasurementOptions<Unit>; key: string },
  measure: (prepared: PreparedDisplayText, options: MeasurementOptions<Unit>) => MeasuredText<Unit>,
): MeasuredTextTable<Unit> {
  const blocks: MeasuredText<Unit>[] = []
  const bySource = new Map<string, Map<string, { prepared: PreparedDisplayText; index: number }[]>>()
  const refuse = (): never => { throw new TypeError('Measured text entries are read-only') }
  const entries: readonly MeasuredText<Unit>[] = new Proxy(blocks, {
    set: refuse, deleteProperty: refuse, defineProperty: refuse, setPrototypeOf: refuse, preventExtensions: refuse,
  })
  return Object.freeze({
    unit,
    // The roster stays live while only this closure may append to it. In
    // particular entries[measure(...)] reads the just-appended preparation.
    entries,
    measure(input: DisplayTextInput, supplied: MeasurementOptions<Unit>) {
      const { options, key } = capture(supplied)
      const prepared = prepareDisplayText(input, options.display ?? (unit === 'cell' ? 'literal' : 'formatted'), options.transform)
      // Ordinary declared input is captured by prepareDisplayText. Undeclared
      // live nested extensions cannot acquire ownership via a shallow freeze;
      // admitting those would require a separate producer contract.
      if (!isImmutableDisplayTextPart(prepared)) throw new TypeError('Basalt measured text requires an immutable display interpretation')
      let byOptions = bySource.get(prepared.source)
      let candidates = byOptions?.get(key)
      const existing = candidates?.find(candidate => sameDisplay(candidate.prepared, prepared))
      if (existing) return existing.index
      const block = measure(prepared, options)
      const index = blocks.length
      blocks.push(block)
      if (!byOptions) { byOptions = new Map(); bySource.set(prepared.source, byOptions) }
      if (!candidates) { candidates = []; byOptions.set(key, candidates) }
      candidates.push({ prepared, index })
      return index
    },
  })
}

export function createMeasuredTextTable(unit: 'px', execution?: TextMeasurementExecution): MeasuredTextTable<'px'>
export function createMeasuredTextTable(unit: 'cell'): MeasuredTextTable<'cell'>
export function createMeasuredTextTable(unit: TextUnit, execution?: TextMeasurementExecution): MeasuredTextTable<'px'> | MeasuredTextTable<'cell'> {
  if (unit !== 'px' && unit !== 'cell') throw new TypeError('Measured text unit must be px or cell')
  if (unit === 'px') return table<'px'>(unit, supplied => {
    const options: PixelTextOptions = {
      display: supplied.display, transform: supplied.transform, fontSize: supplied.fontSize, fontWeight: supplied.fontWeight,
      letterSpacing: supplied.letterSpacing, maxWidth: supplied.maxWidth, safeFont: supplied.safeFont, monospace: supplied.monospace, fontFamily: supplied.fontFamily,
    }
    return { options, key: optionKey([options.fontSize, options.fontWeight, options.letterSpacing, options.maxWidth, options.safeFont, options.monospace, options.fontFamily]) }
  }, (prepared, options) => withTextMeasurementExecution(execution, () => preparePixelText(prepared, options)))
  return table<'cell'>(unit, supplied => {
    const options: CellTextOptions = { display: supplied.display, transform: supplied.transform, maxWidth: supplied.maxWidth, hyphenate: supplied.hyphenate }
    return { options, key: optionKey([options.maxWidth, options.hyphenate]) }
  }, prepareCellText)
}
