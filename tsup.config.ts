import { copyFileSync } from 'node:fs'
import { defineConfig } from 'tsup'
import { build } from 'esbuild'
import { dropUnreachableChunksPlugin, writeMetafilePlugin } from './scripts/build/emitted-graph.ts'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    ascii: 'src/ascii.ts',
    svg: 'src/svg.ts',
    'svg-styles': 'src/svg-styles.ts',
    agent: 'src/agent/index.ts',
    'agent-core': 'src/agent/core.ts',
    // Node-runnable bins for npm consumers (shebang preserved from source).
    am: 'src/cli/am-bin.ts',
    'agentic-mermaid-mcp': 'src/mcp/mcp-bin.ts',
    'source-worker': 'src/mcp/source-worker.ts',
    'source-supervisor': 'src/mcp/source-supervisor.ts',
    // The default target of package.json `#elk-solver`; see the plugin below.
    'elk-solver': 'src/elk-solver.ts',
    'builtin-font-metrics': 'src/builtin-font-metrics.ts',
    'builtin-font-metrics.node': 'src/builtin-font-metrics.node.ts',
    'layout-optimization': 'src/layout/optimization-context.ts',
    'layout-optimization.node': 'src/layout/optimization-context.node.ts',
    'mermaid-yaml': 'src/shared/mermaid-yaml.ts',
    'mermaid-yaml.node': 'src/shared/mermaid-yaml.node.ts',
    'd3-sankey': 'src/sankey/d3-sankey.ts',
    'd3-sankey.node': 'src/sankey/d3-sankey.node.ts',
    entities: 'src/entities.ts',
    'entities.node': 'src/entities.node.ts',
  },
  format: ['esm'],
  // Type declarations only for importable library entries, not CLI bins.
  dts: { resolve: ['elkjs'], entry: { index: 'src/index.ts', ascii: 'src/ascii.ts', zenuml: 'src/zenuml/index.ts', svg: 'src/svg.ts', 'svg-styles': 'src/svg-styles.ts', agent: 'src/agent/index.ts', 'agent-core': 'src/agent/core.ts' } },
  // Node/bundler ESM entries share the renderer and agent substrate. The
  // directly served optional ZenUML browser ESM is built separately so it
  // cannot inherit bare Node-runtime dependency imports from these chunks.
  splitting: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  outDir: 'dist',
  // Keep Node syntax intact: syntax folding slowed the first repeated State
  // renders in installed Node comparisons. Compact whitespace and identifiers
  // independently; documented diagnostic names remain explicit in the source.
  // The lazy ELK loader stays external; browser builds minify independently.
  esbuildOptions(options) {
    options.minifyWhitespace = true
    options.minifyIdentifiers = true
  },
  // Bundle roughjs/perfect-freehand into every installed entry: Node ESM
  // cannot resolve roughjs' extensionless bin/generator subpath. They remain
  // development inputs, not runtime dependencies of the published artifact.
  // `entities` is listed so the plugin below sees its imports; it stays external.
  noExternal: ['roughjs', 'perfect-freehand', /^entities(?:\/|$)/],
  external: ['./inter-metrics-kernel.cjs', './layout-optimization.cjs', '@resvg/resvg-js', './elk-solver.cjs', 'node:vm', 'node:fs', 'node:path', 'node:url', 'node:http', 'node:crypto', 'node:os'],
  // Keep the solver provider external so installed Node entries load the CJS
  // kernel on first ELK use. Other bundlers resolve the ESM provider.
  onSuccess: async () => {
    copyFileSync('src/elk-solver.node.cjs', 'dist/elk-solver.node.cjs')
    copyFileSync('src/optional-kernels.node.cjs', 'dist/optional-kernels.node.cjs')
    for (const [entry, output] of [['src/elk-solver.ts', 'elk-solver'], ['src/inter-metrics-kernel.ts', 'inter-metrics-kernel'], ['src/layout/optimization-runtime.ts', 'layout-optimization']]) {
      await build({ entryPoints: [entry!], outfile: `dist/${output}.cjs`, bundle: true, platform: 'node', format: 'cjs', target: 'es2022', minify: true })
    }
    // The YAML reader carries yaml's ESM build (the `default` condition a
    // neutral platform selects), which requires no Node built-in: yaml's
    // CommonJS `node` build requires 'process', which an ESM Node bundle
    // cannot load. Copyright notices stay with the package's LICENSES/.
    await build({ entryPoints: ['src/shared/mermaid-yaml-runtime.ts'], outfile: 'dist/mermaid-yaml-runtime.cjs', bundle: true, platform: 'neutral', format: 'cjs', target: 'es2022', minify: true })
  },
  esbuildPlugins: [{
    name: 'conditional-runtime-providers',
    setup(build) {
      // Reuse the pure kernels for synchronous non-Node consumers too.
      // Their bundler resolves CJS; installed Node still defers its require.
      build.onResolve({ filter: /\/inter-metrics-kernel\.ts$/ }, () => ({ path: './inter-metrics-kernel.cjs', external: true }))
      build.onResolve({ filter: /\/optimization-runtime\.ts$/ }, () => ({ path: './layout-optimization.cjs', external: true }))
      build.onResolve({ filter: /\/optional-kernels\.node\.cjs$/ }, () => ({ path: '#optional-kernels', external: true }))
      build.onResolve({ filter: /\/builtin-font-metrics\.ts$/ }, args =>
        args.kind === 'entry-point' ? undefined : { path: '#builtin-font-metrics', external: true })
      build.onResolve({ filter: /\/optimization-context\.ts$/ }, args =>
        args.kind === 'entry-point' ? undefined : { path: '#layout-optimization', external: true })
      build.onResolve({ filter: /\/mermaid-yaml\.ts$/ }, args =>
        args.kind === 'entry-point' ? undefined : { path: '#mermaid-yaml', external: true })
      build.onResolve({ filter: /\/d3-sankey\.ts$/ }, args =>
        args.kind === 'entry-point' ? undefined : { path: '#d3-sankey', external: true })
      build.onResolve({ filter: /^entities(?:\/decode)?$/ }, args =>
        ({ path: /[\\/]src[\\/]entities\.ts$/.test(args.importer) ? args.path : '#entities', external: true }))
      build.onResolve({ filter: /\/elk-solver\.ts$/ }, args =>
        args.kind === 'entry-point' ? undefined : { path: '#elk-solver', external: true })
    },
  },
  // Write only chunks an entry loads, and record them for the publish check.
  dropUnreachableChunksPlugin(), writeMetafilePlugin('dist/metafile-node.json')],
})
