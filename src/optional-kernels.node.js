// Shipped verbatim: unbundled Node uses createRequire; a consumer's bundler
// sees literal require edges and includes the kernels in portable bundles.
import { createRequire } from 'node:module'
export function interMetricsKernel() {
  return typeof require === 'function' ? require('./inter-metrics-kernel.cjs') : createRequire(import.meta.url)('./inter-metrics-kernel.cjs')
}
export function layoutOptimizationKernel() {
  return typeof require === 'function' ? require('./layout-optimization.cjs') : createRequire(import.meta.url)('./layout-optimization.cjs')
}
export function mermaidYamlRuntime() {
  return typeof require === 'function' ? require('./mermaid-yaml-runtime.cjs') : createRequire(import.meta.url)('./mermaid-yaml-runtime.cjs')
}
// Ordinary dependencies, resolved from the installed package as an import is.
export function d3SankeyPackage() {
  return typeof require === 'function' ? require('d3-sankey') : createRequire(import.meta.url)('d3-sankey')
}
export function acornPackage() {
  return typeof require === 'function' ? require('acorn') : createRequire(import.meta.url)('acorn')
}
export function entitiesPackage() {
  return typeof require === 'function' ? require('entities') : createRequire(import.meta.url)('entities')
}
