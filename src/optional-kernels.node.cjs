// Shipped verbatim as CommonJS so every require is a literal, lexical edge:
// unbundled Node loads each kernel or dependency on first use, and a
// consumer's bundler (esbuild, webpack, Rollup) follows the same edges and
// carries them into a Node bundle. No createRequire or computed path, which
// bundlers cannot follow.
exports.interMetricsKernel = function interMetricsKernel() {
  return require('./inter-metrics-kernel.cjs')
}
exports.layoutOptimizationKernel = function layoutOptimizationKernel() {
  return require('./layout-optimization.cjs')
}
// The YAML reader bundles yaml's ESM build, which needs no Node built-in.
exports.mermaidYamlRuntime = function mermaidYamlRuntime() {
  return require('./mermaid-yaml-runtime.cjs')
}
// Ordinary dependencies, resolved from the installed package as an import is.
exports.d3SankeyPackage = function d3SankeyPackage() {
  return require('d3-sankey')
}
exports.entitiesPackage = function entitiesPackage() {
  return require('entities')
}
