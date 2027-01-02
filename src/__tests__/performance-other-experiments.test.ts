import { expect, test } from 'bun:test'
import { performanceExperimentEnabled, withPerformanceExperiments } from '../experimental-performance.ts'
import { prepareDisplayText } from '../shared/display-text.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { withRequestLocalCaches } from '../shared/request-local.ts'
import { createTextMeasurementExecution, withTextMeasurementExecution } from '../text-measurement-profile.ts'
import { renderMermaidSVG } from '../index.ts'
import { parseRegisteredMermaid } from '../agent/index.ts'
import { renderMermaidASCIIWithMeta } from '../ascii/meta.ts'
import { decodedSvgAttributeValue, scanSvgStartTags } from '../svg-structure.ts'
import { resolveRenderRequestForExecution } from '../render-contract.ts'
import { positionResolvedFamily } from '../positioning.ts'
import type { PositionedKanbanDiagram } from '../kanban/types.ts'
import { withRenderStageObserver } from '../render-stages.ts'

test('performance scope restores nested flags after exceptions', () => {
  withPerformanceExperiments([], () => {
    expect(performanceExperimentEnabled('text-spans')).toBe(false)
    expect(() => withPerformanceExperiments(['text-spans'], () => { expect(performanceExperimentEnabled('text-spans')).toBe(true); throw Error('probe') })).toThrow('probe')
    expect(performanceExperimentEnabled('text-spans')).toBe(false)
  })
})

test('text reuse preserves Unicode, typography, source spans and custom measurer isolation', () => {
  for (const source of ['a **bold** word', '東京 👩‍💻 café\nΩ', '<i>x</i> &lt;span&gt;', '']) {
    const baseline = withPerformanceExperiments([], () => prepareDisplayText(source))
    withPerformanceExperiments(['text-spans'], () => {
      expect(prepareDisplayText(source)).toEqual(baseline)
      // A request reuses its own display plan.
      withRequestLocalCaches(() => expect(prepareDisplayText(source)).toBe(prepareDisplayText(source)))
      const options = { fontSize: 16, fontWeight: 500, maxWidth: 72 }
      expect(preparePixelText(source, options)).toEqual(withPerformanceExperiments([], () => preparePixelText(source, options)))
    })
  }
  withPerformanceExperiments(['text-spans'], () => {
    const measured = (width: number) => withTextMeasurementExecution(createTextMeasurementExecution({ id: 'test-measurer', version: '1.0.0', measure: () => width }, 'Inter'), () => preparePixelText('custom', { fontSize: 16, fontWeight: 500 }).width)
    expect(measured(40)).not.toBe(measured(90))
  })
})

test('a request-local cache is shared by nested requests and keeps nothing once the outermost returns', () => {
  withPerformanceExperiments(['text-spans'], () => {
    const source = 'held 界 text'
    const plan = withRequestLocalCaches(() => {
      const first = prepareDisplayText(source)
      withRequestLocalCaches(() => expect(prepareDisplayText(source)).toBe(first))
      return first
    })
    // Nothing the request read is left, and outside a request nothing is kept.
    expect(prepareDisplayText(source)).not.toBe(plan)
    expect(prepareDisplayText(source)).not.toBe(prepareDisplayText(source))
    expect(prepareDisplayText(source)).toEqual(plan)
  })
})

test('the output cache reuses a complete render and respects the experiment opt-out', () => {
  const input = 'flowchart LR\n CacheA[Prepared label] --> CacheB[Other label]'
  const stages = (run: () => string) => { const seen: string[] = []; const svg = withRenderStageObserver(s => { seen.push(s.stage) }, run); return { svg, seen } }
  withPerformanceExperiments(['output-cache'], () => {
    const first = renderMermaidSVG(input), second = stages(() => renderMermaidSVG(input))
    expect(second.svg).toBe(first); expect(second.seen).not.toContain('layout')
    expect(renderMermaidSVG(input, { idPrefix: 'different-' })).not.toBe(first)
  })
  const uncached = withPerformanceExperiments([], () => stages(() => renderMermaidSVG(input)))
  expect(uncached.svg).toBe(withPerformanceExperiments(['output-cache'], () => renderMermaidSVG(input)))
  expect(uncached.seen).toContain('layout')
})


test('entity-heavy source remains eligible for output reuse', () => {
  withPerformanceExperiments(['output-cache'], () => {
    const source = 'flowchart LR\n' + Array.from({ length: 100 }, (_, index) => `ReceiptCache${index}["&amp; #quot; label ${index}"]`).join('\n')
    const firstStages: string[] = [], secondStages: string[] = []
    const first = withRenderStageObserver(stage => { firstStages.push(stage.stage) }, () => renderMermaidSVG(source))
    const second = withRenderStageObserver(stage => { secondStages.push(stage.stage) }, () => renderMermaidSVG(source))
    expect(firstStages).toContain('elk')
    expect(secondStages).not.toContain('elk')
    expect(second).toBe(first)
  })
})

test('output reuse keeps distinct authored CR and entity identities and their source spans', () => {
  withPerformanceExperiments(['output-cache'], () => {
    const cases = [
      { payload: 'Cache&amp;\rX', id: 'Cache&\rX' },
      { payload: 'Cache&#38;\nX', id: 'Cache&\nX' },
    ]
    for (const sample of [...cases, ...cases.slice().reverse()]) {
      const source = `kanban\n["${sample.payload}"]`
      for (let repeat = 0; repeat < 2; repeat++) {
        const tags = scanSvgStartTags(renderMermaidSVG(source, { embedFontImport: false }))
        expect(tags.filter(tag => decodedSvgAttributeValue(tag, 'data-id') !== undefined).map(tag => decodedSvgAttributeValue(tag, 'data-id'))).toEqual([sample.id])
        expect(renderMermaidASCIIWithMeta(source, { colorMode: 'none' }).regions.filter(region => region.kind === 'band').map(region => region.id)).toEqual([sample.id])
        const parsed = parseRegisteredMermaid(source)
        if (!parsed.ok) throw Error(JSON.stringify(parsed.error))
        if (parsed.value.body.kind !== 'kanban') throw Error('Expected typed Kanban')
        const span = parsed.value.source.spans?.labels.get(`group:${parsed.value.body.columns[0]!.id}`)
        expect(span).toBeDefined()
        expect(source.slice(span!.start.offset, span!.end.offset)).toBe(sample.payload)
      }
    }
  })
})


test('explicit positioning source overrides retain their payload authority', () => {
  withPerformanceExperiments(['output-cache'], () => {
    const request = resolveRenderRequestForExecution('kanban\nOriginal', {}, 'svg')
    // Kanban draws its source as written: both payload views are overridden.
    const override = (payloadText: string) => ({ ...request.source, cleanup: { ...request.source.cleanup!, payloadText, authoredPayloadText: payloadText } })
    const first = override('kanban\nFirstOverride'), second = override('kanban\nSecondOverride')
    const ids = (source: typeof first) => (positionResolvedFamily('kanban', request, source).positioned as PositionedKanbanDiagram).columns.map(column => column.id)
    expect(ids(first)).toEqual(['FirstOverride'])
    expect(ids(second)).toEqual(['SecondOverride'])
    expect(ids(first)).toEqual(['FirstOverride'])
  })
})

