import { mermaidYamlRuntime } from '../optional-kernels.node.cjs'
import { loadPackagedDependency } from './dependency-load-error.ts'
import type { MermaidYamlResult, YamlMappingRange } from './mermaid-yaml-runtime.ts'

type Runtime = typeof import('./mermaid-yaml-runtime.ts')
let loaded: Runtime | undefined

/** The packaged Node build of mermaid-yaml.ts: the same runtime, loaded by the
 * first diagram that carries YAML. */
function runtime(): Runtime {
  return loaded ??= loadPackagedDependency<Runtime>('YAML reader', mermaidYamlRuntime)
}

export function parseMermaidYaml(source: string): MermaidYamlResult {
  return runtime().parseMermaidYaml(source)
}

export function parseDirectiveYaml(source: string): unknown {
  return runtime().parseDirectiveYaml(source)
}

export function readYamlMappingRanges(source: string): YamlMappingRange[] {
  return runtime().readYamlMappingRanges(source)
}

export function stringifyMermaidYaml(value: unknown): string {
  return runtime().stringifyMermaidYaml(value)
}

export function yamlDocumentClass(): ReturnType<Runtime['yamlDocumentClass']> {
  return runtime().yamlDocumentClass()
}

export type { MermaidYamlResult }
