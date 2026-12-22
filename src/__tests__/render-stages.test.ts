import { expect, spyOn, test } from 'bun:test'
import { measureRenderStage, withRenderStageContinuation, withRenderStageObserver, type RenderStageSample } from '../render-stages.ts'

const record = (value: RenderStageSample) => ({ stage: value.stage, depth: value.depth, parent: value.parent })

test('a measured continuation restores its parent before observer delivery and consumer work', () => {
  const samples: ReturnType<typeof record>[] = []
  const result = withRenderStageObserver(value => {
    samples.push(record(value))
    if (value.stage === 'layout') measureRenderStage('drawing', () => {})
  }, () => measureRenderStage('request', () => withRenderStageContinuation('layout', close => {
    measureRenderStage('elk', () => {})
    close(); close()
    return measureRenderStage('paint-certification', () => 17)
  })))
  expect(result).toBe(17)
  expect(samples).toEqual([
    { stage: 'elk', depth: 2, parent: 'layout' },
    { stage: 'layout', depth: 1, parent: 'request' },
    { stage: 'drawing', depth: 1, parent: 'request' },
    { stage: 'paint-certification', depth: 1, parent: 'request' },
    { stage: 'request', depth: 0, parent: undefined },
  ])
})

test('continuation errors close once and observer errors retain original finally precedence', () => {
  const body = new Error('body'), observed = new Error('observer'), samples: string[] = []
  expect(() => withRenderStageObserver(value => { samples.push(value.stage); throw observed }, () =>
    withRenderStageContinuation('layout', () => { throw body }))).toThrow(observed)
  expect(samples).toEqual(['layout'])
  const restored: ReturnType<typeof record>[] = []
  withRenderStageObserver(value => restored.push(record(value)), () => {
    expect(() => withRenderStageContinuation('layout', close => { close(); throw body })).toThrow(body)
    measureRenderStage('drawing', () => {})
  })
  expect(restored).toEqual([{ stage: 'layout', depth: 0, parent: undefined }, { stage: 'drawing', depth: 0, parent: undefined }])
})

test('unobserved stages and continuations read no clock', () => {
  const clock = spyOn(performance, 'now').mockImplementation(() => { throw new Error('unobserved clock') })
  try {
    expect(measureRenderStage('layout', () => 13)).toBe(13)
    expect(withRenderStageContinuation('layout', close => { close(); return 19 })).toBe(19)
  } finally { clock.mockRestore() }
})
