// The Swimlane layout as Flowchart reaches it: a flowchart with
// `layout: swimlane` draws its top-level subgraphs as lanes, through Basalt's
// own storage, which runs Basalt's lane controller (layoutFlowchartLaneGeometry). The lazy browser
// build swaps this module for flowchart-lanes.lazy.ts, so only a flowchart
// that asks for lanes downloads them.
export { layoutSwimlaneGeometry as layoutFlowchartLaneGeometry } from '../basalt/swimlane/lanes.ts'
