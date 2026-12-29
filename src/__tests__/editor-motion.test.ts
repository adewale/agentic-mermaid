import { evaluateBrowserScript } from './browser-script-harness.ts'
import { editorModuleScript } from './helpers/editor-module-harness.ts'
import { describe, expect, test } from 'bun:test'

const source = await editorModuleScript('motion.js')

type Frame = (time: number) => void
type Motion = {
  adaptiveRenderDelay(value: number | null, hasStartedPreview: boolean, gapMs: number): number
  makeVelocityTracker(): { push(time: number, x: number, y: number): void; get(): { vx: number; vy: number }; reset(): void }
  springTo(options: { from: number; to: number; velocity?: number; response?: number; onFrame?(value: number, velocity: number): void; onDone?(): void }): { cancel(): void; getState(): { value: number; velocity: number } }
  decay2d(options: { vx: number; vy: number; rate?: number; onFrame(dx: number, dy: number, vx: number, vy: number): boolean | void; onDone?(): void }): { cancel(): void }
}

function loadMotion() {
  let now = 0
  let nextId = 1
  const frames = new Map<number, Frame>()
  const motion = evaluateBrowserScript<Motion>(source, {
    window: { matchMedia: () => ({ matches: false }) },
    performance: { now: () => now },
    requestAnimationFrame: (frame: Frame) => { const id = nextId++; frames.set(id, frame); return id },
    cancelAnimationFrame: (id: number) => { frames.delete(id) },
  }, 'EditorMotion')
  return {
    motion,
    step(ms: number) {
      now += ms
      const queued = [...frames.entries()]
      frames.clear()
      queued.forEach(([, frame]) => frame(now))
    },
    pending: () => frames.size,
  }
}

describe('editor motion primitives', () => {
  test('starts the first preview immediately, then bounds delays even before a successful result', () => {
    const { motion } = loadMotion()
    expect(motion.adaptiveRenderDelay(null, false, Infinity)).toBe(0)
    expect(motion.adaptiveRenderDelay(null, true, Infinity)).toBe(24)
    expect(motion.adaptiveRenderDelay(10, true, Infinity)).toBe(24)
    expect(motion.adaptiveRenderDelay(80, true, Infinity)).toBe(120)
    expect(motion.adaptiveRenderDelay(400, true, Infinity)).toBe(300)
  })

  test('coalesces rapid edits without delaying isolated input or overriding expensive work', () => {
    const { motion } = loadMotion()
    // The next key in an 80 ms burst can arrive a few milliseconds late.
    for (const [gap, delay] of [[0, 60], [40, 60], [55, 67], [72, 84], [80, 92], [90, 102], [119, 120], [120, 24], [150, 24]] as const) {
      expect(motion.adaptiveRenderDelay(null, true, gap)).toBe(delay)
      expect(motion.adaptiveRenderDelay(10, true, gap)).toBe(delay)
    }
    expect(motion.adaptiveRenderDelay(80, true, 30)).toBe(120)
    expect(motion.adaptiveRenderDelay(400, true, 30)).toBe(300)
  })

  test('tracks signed pointer velocity over the recent sample window', () => {
    const { motion } = loadMotion()
    const tracker = motion.makeVelocityTracker()
    tracker.push(0, 10, 20)
    tracker.push(50, 35, 5)
    expect(tracker.get()).toEqual({ vx: 500, vy: -300 })
    tracker.reset()
    expect(tracker.get()).toEqual({ vx: 0, vy: 0 })
  })

  test('exposes live spring velocity for interruption and settles exactly once', () => {
    const { motion, step, pending } = loadMotion()
    const frames: Array<{ value: number; velocity: number }> = []
    let done = 0
    const spring = motion.springTo({
      from: 1,
      to: 2,
      response: 0.3,
      onFrame(value, velocity) { frames.push({ value, velocity }) },
      onDone() { done++ },
    })
    step(16)
    expect(frames).toHaveLength(1)
    expect(frames[0]!.velocity).toBeGreaterThan(0)
    expect(spring.getState().velocity).toBeGreaterThan(0)
    for (let i = 0; i < 120 && pending(); i++) step(16)
    expect(done).toBe(1)
    expect(frames.at(-1)).toEqual({ value: 2, velocity: 0 })
    expect(spring.getState()).toEqual({ value: 2, velocity: 0 })
  })

  test('cancels decay without calling its completion callback', () => {
    const { motion, step, pending } = loadMotion()
    let done = 0
    let frames = 0
    const decay = motion.decay2d({ vx: 800, vy: 0, onFrame() { frames++ }, onDone() { done++ } })
    step(16)
    decay.cancel()
    for (let i = 0; i < 20 && pending(); i++) step(16)
    expect(frames).toBe(1)
    expect(done).toBe(0)
  })
})
