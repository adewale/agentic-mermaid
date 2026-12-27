// Basalt's graph kit for the entries that draw or position a diagram
// synchronously: src/index.ts, src/svg.ts and src/agent/core.ts (with it the
// agent barrel, the CLI and the MCP servers) and the hosted PNG adapter
// (website/src/png-wasm.ts). src/ascii.ts does not load it: a terminal drawing
// computes no pixel layout, except that Architecture's cells project Basalt's
// placement, which src/ascii/architecture.ts imports. The lazy browser entry and the preview worker
// (browser-preview-worker.ts) load one family's part at a time.
import './flowchart-state.ts'
import './families/agentflow/install.ts'
import './families/architecture/install.ts'
import './families/block/install.ts'
import './families/c4/install.ts'
import './families/class/install.ts'
import './families/er/install.ts'
import './families/swimlane/install.ts'
import './families/usecase/install.ts'
import { installVerifiedSvgProducer } from '../render-options-snapshot.ts'
import { verifiedSvgCertification } from './graph/verified-svg.ts'

installVerifiedSvgProducer(verifiedSvgCertification)
