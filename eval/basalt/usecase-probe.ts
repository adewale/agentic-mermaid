// Use Case probe: Basalt's internal Use Case entry
// (src/basalt/families/usecase/svg.ts) against the public render on every
// real Use Case diagram. See eval/basalt/family-probe.ts for what it reports.
//
//   bun eval/basalt/usecase-probe.ts [--ids a,b] [--time [rounds]]
import { probeFamily } from './family-probe.ts'

await probeFamily('usecase', async () => (await import('../../src/basalt/families/usecase/svg.ts')).renderStagedUsecase)
