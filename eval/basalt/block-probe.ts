// Block probe: Basalt's internal Block entry (src/basalt/families/block/svg.ts)
// against the public render on every real Block diagram. See
// eval/basalt/family-probe.ts for what it reports.
//
//   bun eval/basalt/block-probe.ts [--ids a,b] [--time [rounds]]
import { probeFamily } from './family-probe.ts'

await probeFamily('block', async () => (await import('../../src/basalt/families/block/svg.ts')).renderStagedBlock)
