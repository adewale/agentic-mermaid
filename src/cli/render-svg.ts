import '../basalt/flowchart-state.ts'
import { BUILTIN_SOURCE_HOOKS } from '../agent/families-source-hooks.ts'
import { installBuiltinFamily, knownBuiltinFamilies, type BuiltinFamilyId } from '../agent/family-registry.ts'
import type { BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { AGENTFLOW_SVG_HOOKS } from '../svg-family-hooks/agentflow.ts'
import { ARCHITECTURE_SVG_HOOKS } from '../svg-family-hooks/architecture.ts'
import { BLOCK_SVG_HOOKS } from '../svg-family-hooks/block.ts'
import { C4_SVG_HOOKS } from '../svg-family-hooks/c4.ts'
import { CLASS_SVG_HOOKS } from '../svg-family-hooks/class.ts'
import { CYNEFIN_SVG_HOOKS } from '../svg-family-hooks/cynefin.ts'
import { ER_SVG_HOOKS } from '../svg-family-hooks/er.ts'
import { EVENTMODELING_SVG_HOOKS } from '../svg-family-hooks/eventmodeling.ts'
import { FLOWCHART_SVG_HOOKS } from '../svg-family-hooks/flowchart.ts'
import { GANTT_SVG_HOOKS } from '../svg-family-hooks/gantt.ts'
import { GITGRAPH_SVG_HOOKS } from '../svg-family-hooks/gitgraph.ts'
import { ISHIKAWA_SVG_HOOKS } from '../svg-family-hooks/ishikawa.ts'
import { JOURNEY_SVG_HOOKS } from '../svg-family-hooks/journey.ts'
import { KANBAN_SVG_HOOKS } from '../svg-family-hooks/kanban.ts'
import { MINDMAP_SVG_HOOKS } from '../svg-family-hooks/mindmap.ts'
import { PACKET_SVG_HOOKS } from '../svg-family-hooks/packet.ts'
import { PIE_SVG_HOOKS } from '../svg-family-hooks/pie.ts'
import { QUADRANT_SVG_HOOKS } from '../svg-family-hooks/quadrant.ts'
import { RADAR_SVG_HOOKS } from '../svg-family-hooks/radar.ts'
import { RAILROAD_SVG_HOOKS } from '../svg-family-hooks/railroad.ts'
import { REQUIREMENT_SVG_HOOKS } from '../svg-family-hooks/requirement.ts'
import { SANKEY_SVG_HOOKS } from '../svg-family-hooks/sankey.ts'
import { SEQUENCE_SVG_HOOKS } from '../svg-family-hooks/sequence.ts'
import { STATE_SVG_HOOKS } from '../svg-family-hooks/state.ts'
import { SWIMLANE_SVG_HOOKS } from '../svg-family-hooks/swimlane.ts'
import { TIMELINE_SVG_HOOKS } from '../svg-family-hooks/timeline.ts'
import { TREEMAP_SVG_HOOKS } from '../svg-family-hooks/treemap.ts'
import { TREEVIEW_SVG_HOOKS } from '../svg-family-hooks/treeview.ts'
import { USECASE_SVG_HOOKS } from '../svg-family-hooks/usecase.ts'
import { VENN_SVG_HOOKS } from '../svg-family-hooks/venn.ts'
import { WARDLEY_SVG_HOOKS } from '../svg-family-hooks/wardley.ts'
import { XYCHART_SVG_HOOKS } from '../svg-family-hooks/xychart.ts'
import { ZENUML_SVG_HOOKS } from '../svg-family-hooks/zenuml.ts'

// The CLI's SVG-only load: every built-in family's parser, config diagnostics
// and SVG renderer, without its terminal renderer or editing operations.
// index.ts installs the complete families; a process loads one or the other.

const SVG_HOOKS = {
  agentflow: AGENTFLOW_SVG_HOOKS,
  architecture: ARCHITECTURE_SVG_HOOKS,
  block: BLOCK_SVG_HOOKS,
  c4: C4_SVG_HOOKS,
  class: CLASS_SVG_HOOKS,
  cynefin: CYNEFIN_SVG_HOOKS,
  er: ER_SVG_HOOKS,
  eventmodeling: EVENTMODELING_SVG_HOOKS,
  flowchart: FLOWCHART_SVG_HOOKS,
  gantt: GANTT_SVG_HOOKS,
  gitgraph: GITGRAPH_SVG_HOOKS,
  ishikawa: ISHIKAWA_SVG_HOOKS,
  journey: JOURNEY_SVG_HOOKS,
  kanban: KANBAN_SVG_HOOKS,
  mindmap: MINDMAP_SVG_HOOKS,
  packet: PACKET_SVG_HOOKS,
  pie: PIE_SVG_HOOKS,
  quadrant: QUADRANT_SVG_HOOKS,
  radar: RADAR_SVG_HOOKS,
  railroad: RAILROAD_SVG_HOOKS,
  requirement: REQUIREMENT_SVG_HOOKS,
  sankey: SANKEY_SVG_HOOKS,
  sequence: SEQUENCE_SVG_HOOKS,
  state: STATE_SVG_HOOKS,
  swimlane: SWIMLANE_SVG_HOOKS,
  timeline: TIMELINE_SVG_HOOKS,
  treemap: TREEMAP_SVG_HOOKS,
  treeview: TREEVIEW_SVG_HOOKS,
  usecase: USECASE_SVG_HOOKS,
  venn: VENN_SVG_HOOKS,
  wardley: WARDLEY_SVG_HOOKS,
  xychart: XYCHART_SVG_HOOKS,
  zenuml: ZENUML_SVG_HOOKS,
} satisfies Record<BuiltinFamilyId, BrowserSvgFamilyHooks>

function renderAscii(): never { throw new Error('This process loaded only the SVG renderers') }

for (const id of knownBuiltinFamilies()) installBuiltinFamily(id, { ...BUILTIN_SOURCE_HOOKS[id], ...SVG_HOOKS[id], renderAscii })

export { runRenderCommand } from './render.ts'
