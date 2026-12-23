// The Swimlane layout as Flowchart reaches it: a flowchart with
// `layout: swimlane` draws its top-level subgraphs as lanes, through the
// original pipeline (layoutFlowchartLanes) or Basalt's own storage
// (layoutFlowchartLaneGeometry). The lazy browser build swaps this module for
// flowchart-lanes.lazy.ts, so only a flowchart that asks for lanes downloads
// the Swimlane layout.
export { layoutSwimlane as layoutFlowchartLanes, layoutSwimlaneGeometry as layoutFlowchartLaneGeometry } from './layout.ts'
