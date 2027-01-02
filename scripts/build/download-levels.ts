/** Sequential download levels of a lazy render: how many requests in a row
 * each wait for the previous one to arrive. A browser reads a module's static
 * imports only once the module has arrived, so a file a static import names
 * starts one level after the first file that names it, and files that one
 * file names share a level. A load started by code (a dynamic `import()`)
 * starts one level after every file it waits for has arrived. Level 1 is the
 * first request after the page. */
export interface DownloadLoad {
  /** Files the load requests. */
  readonly files: readonly string[]
  /** Files whose static closures must have arrived before the load starts;
   * none for the page's own request. */
  readonly after?: readonly string[]
}

/** The level at which each file arrives, and the deepest. A file several
 * loads or importers name arrives at the earliest, as the module map fetches
 * it once. */
export function downloadLevels(staticImports: (file: string) => readonly string[], loads: readonly DownloadLoad[]): { levels: number; level: ReadonlyMap<string, number> } {
  const closure = (files: readonly string[]): string[] => {
    const seen = new Set<string>()
    const visit = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      for (const imported of staticImports(file)) visit(imported)
    }
    for (const file of files) visit(file)
    return [...seen]
  }
  const level = new Map<string, number>()
  const arrive = (file: string, at: number) => {
    if ((level.get(file) ?? Infinity) <= at) return
    level.set(file, at)
    for (const imported of staticImports(file)) arrive(imported, at + 1)
  }
  // A load's start depends on levels an earlier pass may still lower, so
  // repeat until no level changes: levels only decrease and are at least 1.
  for (let changed = true; changed;) {
    const before = [...level.values()].join()
    for (const load of loads) {
      const waits = load.after?.length ? closure(load.after).map(file => level.get(file) ?? Infinity) : [0]
      const start = Math.max(...waits) + 1
      if (Number.isFinite(start)) for (const file of load.files) arrive(file, start)
    }
    changed = [...level.values()].join() !== before
  }
  const loaded = closure(loads.flatMap(load => load.files))
  if (loaded.some(file => !level.has(file))) throw new Error('A download load waits for a file no earlier load fetches')
  return { levels: Math.max(...loaded.map(file => level.get(file)!)), level }
}
