import assert from 'node:assert/strict'
import { renderMermaidSVGWithReceipt as svg, renderResolvedScene } from '../../../index.ts'
import { renderMermaidPNGWithReceipt as png } from '../../../agent/index.ts'
import { PERFORMANCE_EXPERIMENTS, withPerformanceExperiments } from '../../../experimental-performance.ts'
const withoutPositionCache = <T>(run: () => T): T => withPerformanceExperiments(
  PERFORMANCE_EXPERIMENTS.filter(name => name !== 'position-cache'), run)
const options = { embedFontImport: false }
for (const lines of [
  ['classDiagram', 'CopiedPngClassA --> CopiedPngClassB'],
  ['packet-beta', '0-7: "Copied PNG packet"'],
]) {
  const source = lines.join(String.fromCharCode(10))
  const expected = withoutPositionCache(() => svg(source, options))
  for (let repeat = 0; repeat < 3; repeat++) assert.deepEqual(svg(source, options), expected)
  const pngOptions = { ...options, scale: 0.1, loadSystemFonts: false, onWarning: () => {} }
  const expectedPng = withoutPositionCache(() => png(source, pngOptions))
  assert.deepEqual(png(source, pngOptions), expectedPng)
  assert.deepEqual(svg(source, options), expected)
  const expectedScene = withoutPositionCache(() => renderResolvedScene(source, options))
  const captured = renderResolvedScene(source, options)
  assert.deepEqual(captured, expectedScene)
  assert.equal(captured.svg, expected.svg)
  assert.ok(captured.parts.length > 0)
  captured.parts[0]!.primitives.length = 0
  captured.parts.length = 0
  captured.frame.length = 0
  assert.deepEqual(svg(source, options), expected)
  assert.deepEqual(png(source, pngOptions), expectedPng)
  assert.deepEqual(renderResolvedScene(source, options), expectedScene)
}

// This public ER input exceeds direct paint custody capacity, so a warm
// copied layout must still lower and certify its immutable Scene.
const erSource = ['erDiagram', 'CopiedSceneER0 ||--|| CopiedSceneER1 : owns',
  ...Array.from({ length: 257 }, (_, index) => 'CopiedSceneER' + index)].join(String.fromCharCode(10))
const erExpected = withoutPositionCache(() => svg(erSource, options))
assert.equal(erExpected.receipt.layoutCertification!.status, 'passed')
for (let repeat = 0; repeat < 3; repeat++) assert.deepEqual(svg(erSource, options), erExpected)
const erSceneExpected = withoutPositionCache(() => renderResolvedScene(erSource, options))
const erCaptured = renderResolvedScene(erSource, options)
assert.deepEqual(erCaptured, erSceneExpected)
assert.equal(erCaptured.svg, erExpected.svg)
const entities = erCaptured.parts.filter(part => part.role === 'entity')
assert.equal(entities.length, 257)
const entity = entities[0]!.node
assert.equal(entity.kind, 'group')
const box = entity.children[0]!.node
assert.equal(box.kind, 'shape')
assert.equal(box.geometry.kind, 'rect')
box.geometry.x += 1000
entity.children.length = 0
erCaptured.parts.length = 0
erCaptured.frame.length = 0
assert.deepEqual(svg(erSource, options), erExpected)
assert.deepEqual(renderResolvedScene(erSource, options), erSceneExpected)
