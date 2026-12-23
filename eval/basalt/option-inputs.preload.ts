// Lets G4's child (src/__tests__/children/basalt/self-identity.ts), which
// renders plain sources, run the option matrix (option-matrix.ts): preloaded,
// each of its sources is JSON `{ source, options }`, and the agent API it calls
// renders that source with those options.

// First, as in the child: it replaces a module the agent API reads.
import '../../src/__tests__/basalt-backend.preload.ts'
import { mock } from 'bun:test'
import * as agentModule from '../../src/agent/index.ts'
import type { RenderOptions } from '../../src/types.ts'

const agent = { ...agentModule }
const read = (input: string) => JSON.parse(input) as { source: string; options: RenderOptions }

mock.module('../../src/agent/index.ts', () => ({
  ...agent,
  renderMermaidSVGWithReceipt: (input: string) => { const { source, options } = read(input); return agent.renderMermaidSVGWithReceipt(source, options) },
  layoutMermaidWithReceipt: (input: string) => { const { source, options } = read(input); return agent.layoutMermaidWithReceipt(source, options) },
  renderMermaidPNG: (input: string) => { const { source, options } = read(input); return agent.renderMermaidPNG(source, options) },
  verifyMermaid: (input: string) => { const { source, options } = read(input); return agent.verifyMermaid(source, { renderOptions: options }) },
}))
