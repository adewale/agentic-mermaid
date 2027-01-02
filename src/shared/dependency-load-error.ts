import { recordDependencyLoadFailure } from './request-local.ts'

/** A provider the package ships and the library needs (the YAML reader,
 * d3-sankey, the entity decoder, an opt-in kernel) failed to load: a broken
 * install, or a bundle that left the provider behind. It says nothing about
 * the diagram: the request that met it throws it (request-local.ts), even
 * where a parser's fallback caught it and read the source as opaque. */
export class DependencyLoadError extends Error {
  readonly dependency: string
  constructor(dependency: string, cause: unknown) {
    super(`Agentic Mermaid could not load its ${dependency}: ${cause instanceof Error ? cause.message : String(cause)}. Reinstall the package; a bundle must carry the package's dist files.`, { cause })
    this.name = 'DependencyLoadError'
    this.dependency = dependency
  }
}

/** Load a packaged provider; a failure is a DependencyLoadError. */
export function loadPackagedDependency<T>(dependency: string, load: () => unknown): T {
  try {
    return load() as T
  } catch (error) {
    const failure = new DependencyLoadError(dependency, error)
    recordDependencyLoadFailure(failure)
    throw failure
  }
}
