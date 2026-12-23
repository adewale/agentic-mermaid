// Agentflow probe: Basalt's internal Agentflow entry
// (src/basalt/families/agentflow/svg.ts) against the public render on every
// real Agentflow diagram. See eval/basalt/family-probe.ts for what it reports.
//
//   bun eval/basalt/agentflow-probe.ts [--ids a,b] [--time [rounds]]
import { probeFamily } from './family-probe.ts'

await probeFamily('agentflow', async () => (await import('../../src/basalt/families/agentflow/svg.ts')).renderStagedAgentflow)
