import type { GraphEvent, RecordedGraphDocument, WrittenGraphConnectors, GraphSourceConnectorRead, SourceMarkerLiteral, GraphSourceEmissionWork } from './graph-records.ts'
import { drawingHeaderFields } from '../../scene/drawing.ts'
import { createPaintWork, MAX_OCCLUSION_OPERATIONS, reserveDirectPaintOccurrence, retainDirectPaintMarkerReferences, captureDirectPaintDefinitions, verifyDirectPaintMarkerResources } from '../../scene/direct-paint-emission.ts'
import { phaseACompatibilityCharge, payPhaseACompatibilityCharge, phaseAData, phaseAValue, phaseAComparison } from './phase-a-work.ts'
import type { MarkerDescriptor } from '../../scene/ir.ts'
import { formatSvgNumber } from '../../shared/svg-number.ts'

export function readRecordedGraphConnectorPaint(value: RecordedGraphDocument, event: GraphEvent): GraphSourceConnectorRead | undefined {
  if (event.kind !== 'connector') return undefined
  const authority = value.data
  const operation = event.noteLeader ? value.noteLeaders[event.index] : value.operations[event.index]
  return operation && authority.connectors.get(operation)?.read
}

export function readRecordedGraphEmissionWork(recorded: RecordedGraphDocument, components: WrittenGraphConnectors): GraphSourceEmissionWork {
  const source = recorded.data, emitted = components.emission, input = recorded.paint
  if (emitted.emission.value) return emitted.emission.value
  const retain = (value: GraphSourceEmissionWork): GraphSourceEmissionWork => { emitted.emission.value = value; return value }
  if (!source.initialHeader || emitted.outsideOriginalLimits.length) {
    // The low-level positioned adapter has no source-capture prefix. An
    // operand beyond an actual original limit also has no whole-source paint
    // receipt. Neither context can manufacture admission from partial fees.
    return retain(({ scope: 'partial-source-emission', operations: input.work.operations, exhausted: input.work.exhausted, uncertain: true, complete: false, missingCaptureFacts: input.program.occurrences.length + 1, outsideOriginalLimits: emitted.outsideOriginalLimits,
      header: (drawingHeaderFields(source.finalHeader?.family ?? 'flowchart', Number(formatSvgNumber(recorded.header.width)), Number(formatSvgNumber(recorded.header.height)), recorded.header.colors, recorded.header.transparent)),
      observations: (input.program.occurrences.map(occurrence => ({ key: occurrence.key, captured: undefined, observed: undefined }))) }))
  }
  // Retained-Scene inspection has the same context/resource evidence, but
  // its capture does not consume the subsequent predicate allowance.
  const work = createPaintWork(input.program.workModel === 'retained-scene' ? Infinity : MAX_OCCLUSION_OPERATIONS, input.work)
  let uncertain = input.work.uncertain || !input.work.initialHeaderCaptured, missingCaptureFacts = 0
  const unknown = () => { uncertain = true }
  const finalHeader = source.finalHeader
  let capturedFinal = false
  if (finalHeader) { capturedFinal = payPhaseACompatibilityCharge(phaseACompatibilityCharge(pay => phaseAData(finalHeader, pay)), work.pay); if (!capturedFinal) unknown() }
  else { unknown(); missingCaptureFacts++ }
  const captured = input.program.capturedHeader ?? (input.work.initialHeaderCaptured ? source.initialHeader : undefined)
    ?? ({ ...(source.initialHeader ?? drawingHeaderFields('flowchart', recorded.header.width, recorded.header.height, recorded.header.colors, recorded.header.transparent)), colors: ({ bg: 'none', fg: 'none' }) })
  const header = ({ ...captured, family: capturedFinal && finalHeader ? finalHeader.family : source.initialHeader?.family ?? 'flowchart' })
  if (!capturedFinal || !finalHeader) unknown()
  else {
    const comparison = phaseAValue(pay => phaseAComparison({ ...finalHeader, width: Number(formatSvgNumber(finalHeader.width)), height: Number(formatSvgNumber(finalHeader.height)) }, header, pay))
    if (!payPhaseACompatibilityCharge(comparison.charge, work.pay) || !comparison.value) unknown()
  }
  const references: MarkerDescriptor[] = [], resources = new Map<string, SourceMarkerLiteral | undefined>()
  const observations: Array<GraphSourceEmissionWork['observations'][number]> = []
  for (const occurrence of input.program.occurrences) {
    if (occurrence.kind === 'connector') {
      const event = recorded.events[occurrence.eventStart]
      const operation = event?.kind === 'connector' ? event.noteLeader ? recorded.noteLeaders[event.index] : recorded.operations[event.index] : undefined
      const fields = operation && source.connectors.get(operation)
      if (!fields || fields.captured === undefined) { missingCaptureFacts++; unknown(); observations.push(({ key: occurrence.key, captured: undefined, observed: undefined })); continue }
      if (!fields.captured || !reserveDirectPaintOccurrence(fields.labelCount, work.pay)) { observations.push(({ key: occurrence.key, captured: fields.captured, observed: false })); continue }
      retainDirectPaintMarkerReferences({ start: () => fields.markers.start, mid: () => fields.markers.mid, end: () => fields.markers.end }, references, work.pay)
      observations.push(({ key: occurrence.key, captured: true, observed: !work.exhausted }))
    } else {
      if (occurrence.sourceCapture === undefined) { missingCaptureFacts++; unknown(); observations.push(({ key: occurrence.key, captured: undefined, observed: undefined })); continue }
      if (!occurrence.sourceCapture || !reserveDirectPaintOccurrence(0, work.pay)) { observations.push(({ key: occurrence.key, captured: occurrence.sourceCapture, observed: false })); continue }
      if (occurrence.kind === 'document' && occurrence.element === 'definitions') captureDirectPaintDefinitions(emitted.definitions, resources, work.pay, unknown)
      observations.push(({ key: occurrence.key, captured: true, observed: !work.exhausted }))
    }
  }
  verifyDirectPaintMarkerResources(references, resources, work.pay, MAX_OCCLUSION_OPERATIONS, true, unknown, {
    expected(marker) { const value = emitted.markerLiterals.get(marker); if (!value) throw new TypeError('Source marker was not emitted by this definition program'); return value },
    characters: expected => expected.trimmedCharacters,
    same: (actual, expected) => actual === expected,
    sameData(prior, marker, pay) {
      const comparison = prior === marker ? emitted.markerLiterals.get(marker)?.phaseA.same : phaseAValue(read => phaseAComparison(prior, marker, read))
      return comparison !== undefined && payPhaseACompatibilityCharge(comparison.charge, pay) && comparison.value === true
    },
    markupCost(marker, pay) {
      const cost = emitted.markerLiterals.get(marker)?.phaseA.markup
      return cost && payPhaseACompatibilityCharge(cost.charge, pay) ? cost.value : undefined
    },
  })
  return retain(({ scope: 'partial-source-emission', operations: work.operations, exhausted: work.exhausted, uncertain, complete: false, missingCaptureFacts, outsideOriginalLimits: emitted.outsideOriginalLimits, observations: (observations), header }))
}
