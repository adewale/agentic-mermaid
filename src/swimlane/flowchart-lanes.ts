// The Swimlane layout as Flowchart reaches it: a flowchart with
// `layout: swimlane` draws its top-level subgraphs as lanes. The lazy browser
// build swaps this module for flowchart-lanes.lazy.ts, so only a flowchart
// that asks for lanes downloads the Swimlane layout.
export { layoutSwimlane as layoutFlowchartLanes } from './layout.ts'
