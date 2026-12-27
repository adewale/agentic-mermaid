import { expect, test } from 'bun:test'
import { downloadLevels, type DownloadLoad } from '../../scripts/build/download-levels.ts'

// The G8 level ceilings judge this count, and their recorded values come from
// it too, so the ceilings alone cannot show it counts round trips correctly.
// The expected levels below are worked out by hand from the browser's rules.
const cases: { name: string; imports: Record<string, string[]>; loads: DownloadLoad[]; levels: number; at: Record<string, number> }[] = [
  {
    // A render: the entry's chunks, then the family and render core once the
    // entry's closure has arrived, then ELK once everything else has.
    // `b` is named by `a` (level 3) before the family names it again.
    name: 'static imports one level apart, dynamic loads after their closures',
    imports: { entry: ['a'], a: ['b'], family: ['b', 'c'], c: ['d'], elk: ['e'] },
    loads: [
      { files: ['entry'] },
      { files: ['family', 'core'], after: ['entry'] },
      { files: ['elk'], after: ['entry', 'family', 'core'] },
    ],
    levels: 8,
    at: { entry: 1, a: 2, b: 3, family: 4, core: 4, c: 5, d: 6, elk: 7, e: 8 },
  },
  {
    // `s` arrives at level 3 through `k`, not 5 through `p`; the load after
    // `p` then starts after level 4 (`r`), although it is listed before `k`'s.
    name: 'a file arrives at its earliest discovery, and later loads start from it',
    imports: { p: ['q'], q: ['r'], r: ['s'], k: ['s'] },
    loads: [
      { files: ['entry'] },
      { files: ['p'], after: ['entry'] },
      { files: ['m'], after: ['p'] },
      { files: ['k'], after: ['entry'] },
    ],
    levels: 5,
    at: { p: 2, q: 3, r: 4, k: 2, s: 3, m: 5 },
  },
]

test.each(cases)('download levels: $name', ({ imports, loads, levels, at }) => {
  const result = downloadLevels(file => imports[file] ?? [], loads)
  expect(result.levels).toBe(levels)
  expect(Object.fromEntries(Object.keys(at).map(file => [file, result.level.get(file)]))).toEqual(at)
})
