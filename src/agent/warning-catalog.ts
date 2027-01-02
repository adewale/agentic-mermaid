// ============================================================================
// Warning catalog — the one description of every verify warning code.
//
// Typed as Record<WarningCode, …>, so adding a code without describing it, or
// describing a code that does not exist, fails typecheck. Key order is the
// order the generated tier lists and tables print codes in.
//
// - `summary` and `guideNote` are Markdown. `bun run doc-blocks` writes
//   `summary` into the AGENT_NATIVE.md warning tables (`warning-table:<tier>`)
//   and `guideNote`, a clause without its final period, into
//   Instructions_for_agents.md as "`CODE` means <guideNote>."
//   (`warning-summaries:<tier>`). The agent-usage evals measure that guide and
//   it must stay under 100 lines, so only codes whose name does not say
//   enough carry a guideNote.
// - `what`, `triggers` and `fix` are inline HTML (<code> spans, entities) for
//   the per-code pages under /warnings/; website/build.ts converts them to
//   Markdown for the .md siblings and capabilities.json. `what` completes the
//   page lead "CODE is a <tier> <severity>: …". `example` is a minimal source
//   the build checks still fires the code; engine-bug tripwires with no small
//   deterministic reproduction have none.
// - `origins` lists who can cause the code — the authored source, its
//   configuration, or the engine — and `am capabilities --json` emits it per
//   code. Tripwires that only a pipeline regression trips name the engine.
// ============================================================================

import type { WarningCode, WarningOrigin } from './types.ts'

export interface WarningDescription {
  readonly summary: string
  readonly guideNote?: string
  readonly what: string
  readonly triggers: string
  readonly fix: string
  readonly example?: string
  readonly origins: readonly WarningOrigin[]
}

export const WARNING_CATALOG: Readonly<Record<WarningCode, WarningDescription>> = {
  EMPTY_DIAGRAM: {
    summary: 'Diagram contains no renderable elements',
    what: 'the source parses to a diagram with no drawable content.',
    triggers: 'A bare header like <code>flowchart TD</code> with no statements after it, a body containing only comments, or a mutation sequence that removed the last node, message, or task.',
    fix: 'Add at least one element — <code>add_node</code>/<code>add_edge</code> for flowcharts, <code>add_participant</code>/<code>add_message</code> for sequence, <code>add_task</code> for gantt/journey — or check that the intended body was not lost before serializing.',
    example: 'flowchart TD',
    origins: ['source'],
  },
  EDGE_MISANCHORED: {
    summary: 'Edge endpoint does not attach to a real node / participant',
    what: 'an edge, message, or dependency references an endpoint that is not in the diagram.',
    triggers:
      'A gantt <code>after</code>/<code>until</code> dependency naming a missing task, a class <code>note for</code> a class that does not exist, or a diagram body assembled outside the parser whose edges, messages, or commit parents name missing endpoints. The typed <code>remove_node</code> and <code>remove_participant</code> mutations drop the attached edges and messages themselves.',
    fix: 'Add the missing endpoint (<code>add_node</code>, <code>add_participant</code>, <code>add_task</code>) or retarget/remove the dangling edge (<code>remove_edge</code>, <code>remove_message</code>).',
    example: 'gantt\n  dateFormat YYYY-MM-DD\n  section Build\n    Design :design, 2026-01-01, 2d\n    Ship :ship, after review, 3d',
    origins: ['source'],
  },
  OFF_CANVAS: {
    summary: 'Node or edge segment lies outside the canvas',
    what: 'a positioned node or edge route extends past the computed canvas on the reported axis.',
    triggers: 'Never in normal operation — the engine sizes the canvas around content, so this is a tripwire that fires only when a layout pass moves geometry after the canvas was sized. Layout is deterministic, so a firing input reproduces byte-identically.',
    fix: 'Not fixable by editing the diagram content itself: simplify or remove the construct that provokes it, and report the source as a renderer bug so the layout defect gets fixed.',
    origins: ['engine'],
  },
  GROUP_BREACH: {
    summary: "Member node lies outside its group's bounds",
    what: 'a node that belongs to a subgraph or group is positioned outside its group rectangle.',
    triggers: 'An engine-bug tripwire like <code>OFF_CANVAS</code>: deeply nested subgraphs combined with cross-group edges are historically where containment slipped. The warning names both the group and the escaping member.',
    fix: 'Flatten the nesting or move the member out of the group (source edit, or <code>remove_node</code> then re-add outside the subgraph). A reproducible breach is a renderer bug worth reporting with the source.',
    origins: ['engine'],
  },
  UNKNOWN_SHAPE: {
    summary: 'Shape name unrecognized; default used',
    what: 'a node carries a shape outside the renderer’s known vocabulary and falls back to a plain rectangle, or an architecture service names an icon the renderer cannot resolve and gets a text glyph instead.',
    triggers: 'Shape syntax the parser modeled but the renderer does not draw — typically newer Mermaid shape names reaching a structured flowchart or state graph — or an architecture icon that is neither built in nor in the bundled icon set.',
    fix: 'Switch the node to a supported shape (rectangle, rounded, diamond, stadium, circle, hexagon, cylinder, …) or the service to a supported icon with a source edit; the diagram still renders meanwhile, so this is a warning rather than an error.',
    origins: ['source'],
  },
  LABEL_OVERFLOW: {
    summary:
      "A label's longest rendered line exceeds the character cap (default 40, `labelCharCap`): `<br>` and `\\n` split lines, XML entities count as one character, and formatting tags are stripped. Families that draw text literally (Pie, Timeline, Gantt, XYChart, GitGraph, Radar) count `<br>` and tags as characters, as drawn. Families that wrap text to its box (Timeline, Kanban) count the longest word instead, since only an unbroken word can run past the box. Payload includes `charCount` and `limit`. Character-based, no font-table dependency.",
    guideNote:
      "a label's longest displayed line is over the char cap — `<br>`/`\\n` split lines, XML entities decode to one char, formatting tags strip (families that draw text literally count them); default cap 40, raise via `labelCharCap` / `am verify --label-cap N` when long labels are intentional instead of truncating the user's text",
    what: 'a label\u2019s longest rendered line exceeds the character cap (default 40), which hurts layout and readability. The count measures what the renderer draws: <code>&lt;br&gt;</code> starts a new line, XML entities like <code>&amp;#160;</code> count as one character, and formatting tags are stripped, except in the families that draw text literally (Pie, Timeline, Gantt, XYChart, GitGraph, Radar), where <code>&lt;br&gt;</code> and tags count as characters. Timeline and Kanban wrap text to its box, so there the count is the longest word.',
    triggers: 'Prose sentences pasted into node labels, edge labels, message text, or section/period titles — common when an agent copies requirement text verbatim into the diagram. Multi-line labels fire only when a single rendered line exceeds the cap.',
    fix: 'Shorten the text with <code>set_label</code>, <code>set_message_text</code>, or the matching family mutation; raise <code>labelCharCap</code> in <code>VerifyOptions</code> only when long labels are genuinely intended.',
    example: 'flowchart LR\n  A[This label is far longer than the forty character cap] --> B[Done]',
    origins: ['source'],
  },
  UNRESOLVABLE_SCHEDULE: {
    summary:
      "The diagram parses and round-trips but its semantics cannot resolve, so rendering will fail loudly. Emitted for structured gantt bodies whose scheduler raises a named `GANTT_*` error (unknown task reference, bad calendar date, dependency cycle, everything-excluded calendar); the payload's `reason` carries that error.",
    guideNote: 'a gantt parses but its schedule cannot resolve, so render would fail; `reason` names the `GANTT_*` error',
    what: 'a gantt schedule cannot be resolved to concrete dates, so bars cannot be positioned.',
    triggers: 'A task whose <code>after</code>/<code>until</code> expression references a task id that does not exist, a start/end that cannot be parsed against the declared <code>dateFormat</code>, a dependency cycle, or <code>excludes</code> that leave no working day. The warning carries the engine reason string.',
    fix: 'Point the reference at a real task id or give the task explicit dates with the <code>set_task_dates</code> mutation (or edit the offending source line named in the reason).',
    example: 'gantt\n  title Release\n  dateFormat YYYY-MM-DD\n  section Build\n    Ship :ship, after review, 3d',
    origins: ['source'],
  },
  RENDER_FAILED: {
    summary:
      "Any family: the parser, the strict render parser, layout, or theme colors reject the source or its configuration, so rendering would fail; `origin` says which (`source` or `config`). Generalizes `UNRESOLVABLE_SCHEDULE`'s seam-closing — a clean verify proves the diagram actually renders; the payload's `reason` carries the renderer error. A defect in Agentic Mermaid itself is `INTERNAL_ERROR` instead.",
    guideNote: 'the parser, the strict render parser, layout, or theme colors reject the source or its configuration (any family; `origin` says which), so rendering would fail; `reason` carries the renderer error — a clean verify proves the diagram actually renders',
    what: 'the source or its configuration makes parsing or rendering throw, so <code>am render</code> would fail instead of producing an artifact.',
    triggers:
      'With <code>origin: "source"</code>, source the parser or the render path rejects: malformed frontmatter or statements, an unrecognized diagram header, a construct the strict render parser cannot handle, an invalid authored style color, or a diagram over a host work limit. With <code>origin: "config"</code>, configuration the render path rejects: an invalid theme or family config color, malformed config, or an invalid render option. A refused configuration value does not hide the body’s own findings: verify still reports the body’s source and structural checks (such as <code>LABEL_OVERFLOW</code>) beside it, though checks that measure the drawing have nothing to measure until the value is fixed. The warning’s <code>reason</code> carries the renderer’s message. A failure caused by a defect in Agentic Mermaid is reported as <code>INTERNAL_ERROR</code>, not as this code.',
    fix: 'Return the structured error and the source rather than a fabricated artifact; fix what <code>reason</code> names, in the source or the configuration as <code>origin</code> says (for example the invalid color), or simplify, split, or drop the construct it points at. A reproducible failure on well-formed source is still a renderer bug worth reporting.',
    origins: ['source', 'config'],
  },
  INTERNAL_ERROR: {
    summary:
      "Agentic Mermaid hit an internal defect while drawing this source; it is not caused by the source. `defaultRender` says whether an ordinary render still produces output: `succeeds-unchecked` — it does, but the extra consistency checks verify runs failed, so its layout evidence cannot be trusted; `fails` — rendering throws. The payload's `reason` carries the internal error. Do not rewrite the diagram to work around it; report it with the source.",
    guideNote:
      'Agentic Mermaid hit an internal defect, not caused by the source; `defaultRender` is `succeeds-unchecked` when an ordinary render still produces output that the failed consistency checks cannot vouch for, or `fails` when rendering throws — do not rewrite the diagram to work around it; report it with the source',
    what: 'Agentic Mermaid hit an internal defect while drawing this source; the failure is not caused by the source.',
    triggers: 'A failed internal consistency check — a lowered Scene that disagrees with its own derivation, a broken layout-pass contract, or no layout candidate that keeps every authored element and stays on the canvas — or a runtime error such as a <code>TypeError</code> inside the engine. A layout that is drawable but fails certification is <code>LAYOUT_UNCERTIFIED</code> instead. <code>defaultRender</code> says whether an ordinary render still produces output: <code>succeeds-unchecked</code> when it does, but the extra consistency checks verify runs failed, so its layout evidence cannot be trusted; <code>fails</code> when rendering throws.',
    fix: 'Do not rewrite the diagram to work around it. Report it with the source and the warning’s <code>reason</code>; layout is deterministic, so the source reproduces it exactly. A typed edit to a diagram that already had this defect is still accepted.',
    origins: ['engine'],
  },
  DRAWN_CONTENT_MISMATCH: {
    summary:
      "Agentic Mermaid drew this source without part of its layout's content: a node, container, relation, arrowhead or label is drawn other than exactly once, or without its text. An internal defect, not caused by the source; the render that drew it throws. The payload's `findings` name each difference. Do not rewrite the diagram to work around it; report it with the source.",
    guideNote:
      "the drawing does not show its layout's content exactly once (a lost, duplicated or swapped node, relation, arrowhead or label); an internal defect, not caused by the source — report it with the source and `findings`",
    what: 'the drawing Agentic Mermaid painted does not show its layout’s content: a listed node, container, relation, arrowhead or label is missing, drawn twice, or drawn with another part’s text.',
    triggers: 'A painter that omits, duplicates or swaps a part the layout holds. Each render compares the parts it paints with its layout’s content list by identity, endpoints, arrowheads and text, and refuses the drawing on any difference. Paint the author hid (an invisible link, <code>stroke:none</code>, an arrowhead turned off) is content the layout marks alike, so it does not fire this.',
    fix: 'Do not rewrite the diagram to work around it. Report it with the source and the warning’s <code>findings</code>; layout is deterministic, so the source reproduces it exactly.',
    origins: ['engine'],
  },
  NODE_OVERLAP: {
    summary: 'Two laid-out node bounding boxes intersect',
    what: 'two nodes’ boxes intersect in the final layout; the warning reports the pair and the overlap area in pixels.',
    triggers: 'The deterministic layout separates nodes by construction, so no small flowchart source fires this — it appears only when a family adapter or post-pass produces colliding boxes on dense inputs. It is a tripwire, not an everyday lint.',
    fix: 'Shorten the labels of the named pair or reduce local density; if the overlap persists on a stable input, treat it as a layout defect and report the source.',
    origins: ['source', 'engine'],
  },
  CONTENT_OCCLUDED: {
    summary: 'Final layout hides authored text or an interaction marker',
    what: 'a measured label plate, card or header covers authored text or an interaction marker in the final drawing.',
    triggers: 'Dense relationships competing for a label corridor, containment relationships with insufficient clearance, or authored label offsets that move text over protected content. The warning names the affected interaction.',
    fix: 'Remove the conflicting label offset, increase available space or split the view. Persistent occlusion without authored offsets is a renderer defect. Verification fails because retained metadata alone does not make hidden content readable.',
    origins: ['source', 'engine'],
  },
  LAYOUT_LIMIT_EXCEEDED: {
    summary: 'Preserved content exceeds an explicitly requested layout budget, or a graph exceeds the host layout cost bound (`constraint: "layout.cost"`) and was laid out with a bounded search',
    what: 'the minimum measured geometry or explicit placement constraints exceed a requested layout budget, or a graph\'s estimated layered layout work exceeds the host bound and the layout search was reduced.',
    triggers: 'A compact C4 width budget smaller than a card, nested boundary, protected label corridor or authored placement constraint can accommodate; content is retained at its legible size. With <code>constraint: "layout.cost"</code>: a graph with many long edges (1,000 or more long-edge dummy segments) or one very dense layer gap (400 or more edges), such as a complete DAG of 20+ nodes or a 20 × 20 all-to-all fan, relaxes ELK model-order crossing minimisation and tries fewer layout candidates; very large fans (about 500 or more edges in fan-outs and fan-ins) keep individual routes instead of shared bundle trunks. The decision depends only on the graph, and <code>receipt.layoutCertification.layoutCost</code> records the estimate.',
    fix: 'Increase the requested width, allow wrapping, remove explicit placement constraints or split the diagram. For <code>layout.cost</code>, split the diagram or reduce long or parallel edges to restore the full layout search. The warning reports a limitation rather than silently shrinking or dropping content.',
    origins: ['source', 'config'],
  },
  LAYOUT_UNCERTIFIED: {
    summary: 'No layout candidate passed certification, so the diagram was drawn from the best one anyway (fewest misleading, then fewest violations). One warning per failed check: `violation` names it (a hard rubric metric such as `endpointApproaches` or `edgeThroughNode`, `groupHeaderBand`, or a paint issue such as `CONNECTOR_CARD_CROSSING`) and `targets` the ids involved; a containment failure is `GROUP_BREACH`. Render still succeeds, and the MCP render tools report this warning too; an asked certificate names the candidate drawn as `receipt.layoutCertification.geometry` (read the field, `am render --certificates`, MCP `certify: true`). `layoutSafety: "strict"` refuses instead.',
    guideNote: 'no layout candidate passed certification, so the drawing was rendered from the best one anyway; `violation` names the failed check and `targets` its ids — an engine limitation, not a source error: report it rather than rewriting the diagram, or render with `layoutSafety: "strict"` to refuse such drawings',
    what: 'no bounded layout candidate passed certification, so the drawing was made from the best candidate anyway and may look wrong where <code>targets</code> point.',
    triggers: 'Edges that leave or enter a node through its body, cross a group title band, a node or a label, or run diagonally; overlapping nodes or groups; a label away from its edge; or final paint where artwork covers text or a marker, a connector crosses an unrelated card, or text runs past its region. Dense subgraphs, self-loops in groups with their own direction, and looks that enlarge nodes make these likelier.',
    fix: 'Not a source error, so do not rewrite the diagram to clear it; report the source. To trade the drawing for a refusal, render with <code>layoutSafety: "strict"</code>. Removing the named edge or splitting a crowded group may avoid it meanwhile.',
    origins: ['engine'],
  },
  ROUTE_SELF_CROSS: {
    summary: 'An edge route crosses itself',
    what: 'a single edge’s routed polyline crosses over itself.',
    triggers: 'A routing tripwire on the final geometry: the router avoids self-intersection, so a firing means dense cyclic routing degraded. The warning names the edge and the crossing count.',
    fix: 'Remove or redirect the redundant edge (<code>remove_edge</code>, then <code>add_edge</code> along a simpler path); a persistent self-cross on unchanged source is an engine bug to report.',
    origins: ['engine'],
  },
  ROUTE_HITCH: {
    summary: 'An edge bends although a direct lane for it is provably clear (route-contract tripwire)',
    what: 'an edge bends although a clear straight lane exists for it; the warning reports how far the route strays from that lane, in pixels.',
    triggers: 'The layout certifies clear lanes when routes are frozen; a hitch means a later pass mutated geometry after certification. Agents cannot cause this from source alone.',
    fix: 'Simplify the crossing edges near the named edge if a quick fix is needed, and report the reproducing source — the certificate/geometry mismatch is an engine defect.',
    origins: ['engine'],
  },
  ROUTE_UNEXPLAINED_BEND: {
    summary: 'An edge contains a diagonal segment under orthogonal routing (route-contract tripwire)',
    what: 'an orthogonally-routed edge contains a diagonal segment, a bend its route certificate cannot explain.',
    triggers: 'Flowchart and state routes are orthogonal and certified; a diagonal segment on a forward or feedback edge means post-certification geometry drift. Not reachable from well-formed source in normal operation.',
    fix: 'No source-level fix is expected to be needed; if verify reports it, capture the source and report it as a renderer bug — determinism makes the reproduction exact.',
    origins: ['engine'],
  },
  ROUTE_LABEL_ON_SHARED_TRUNK: {
    summary: 'A label pill sits on a line segment another edge shares (route-contract tripwire)',
    what: 'an edge label sits on a line segment shared with another edge, so it is ambiguous which edge it names.',
    triggers: 'Fan-in/fan-out patterns where several labeled edges merge onto a shared trunk and a label pill lands on the shared piece rather than the edge’s own segment.',
    fix: 'Shorten the label with <code>set_label</code> so it fits the edge’s exclusive segment, or restructure the fan so the labeled edge has its own approach.',
    origins: ['source', 'engine'],
  },
  ROUTE_SELF_LOOP_OCCUPANCY: {
    summary: 'A self-loop certificate has invalid side/boundary geometry or collides with another loop/label (route-contract tripwire)',
    what: 'a self-loop cannot reserve a clear side, boundary span, route corridor, or label area without colliding with another loop or route.',
    triggers: 'Several self-loops competing for the same node side, or a later route/label pass entering space already certified for a loop. The warning names the conflict kind and, when applicable, the other edge.',
    fix: 'Move one relationship to a different endpoint or remove a redundant loop. If it persists on unchanged source, report it as a route-allocation defect.',
    origins: ['source', 'engine'],
  },
  ROUTE_CONTAINER_MISANCHOR: {
    summary: 'A container edge does not terminate on the container border (route-contract tripwire)',
    what: 'an edge attached to a subgraph or group does not terminate on the container’s border.',
    triggers: 'Container-anchored edges must end exactly on the group rectangle; a miss means the border moved after routing. This is a tripwire over final geometry rather than a source mistake.',
    fix: 'Re-anchor the edge to a member node instead of the container as a workaround, and report the source — the container anchor contract is the engine’s to uphold.',
    origins: ['engine'],
  },
  ROUTE_SHAPE_MISANCHOR: {
    summary: 'An endpoint is off the rendered shape boundary (route-contract tripwire)',
    what: 'an edge endpoint does not sit on the outline of the node shape it connects to (e.g. off a diamond’s facet).',
    triggers: 'Endpoint-on-shape is checked against the final node geometry; a miss usually accompanies a node that changed size or shape after routes were frozen.',
    fix: 'Switching the node to a simpler shape (rectangle) is the mechanical workaround; the underlying anchor drift is an engine defect worth reporting with the source.',
    origins: ['engine'],
  },
  ROUTE_STALE_AFTER_NODE_MOVE: {
    summary: "An endpoint detached from its node entirely, or another node sits on the edge's route (route-contract tripwire)",
    what: 'an edge still follows a corridor computed before a node moved: an endpoint anchors where its node used to be, or another node now sits on the route.',
    triggers: 'A compaction or alignment pass moved a node after edge routing without re-anchoring the affected edges. Not producible from source alone in normal operation.',
    fix: 'No diagram edit reliably clears it; report the reproducing source. If it blocks a task, removing and re-adding the named edge forces a fresh route.',
    origins: ['engine'],
  },
  DUPLICATE_EDGE: {
    summary: 'Flowchart/state contains an exact repeated edge with the same endpoints, label, style, and markers. Usually accidental regeneration or duplicate mutation.',
    what: 'two edges with identical endpoints, label, style, and arrowheads — the second adds ink but no information.',
    triggers: 'An agent re-adding an edge that already exists, typically an <code>add_edge</code> issued without checking the current edge list, or copy-pasted source lines.',
    fix: 'Remove one copy with <code>remove_edge</code> (or delete the duplicate source line); if two parallel edges are intentional, give them distinct labels so they stop being duplicates.',
    example: 'flowchart LR\n  A[Start] --> B[Finish]\n  A --> B',
    origins: ['source'],
  },
  UNREACHABLE_NODE: {
    summary: 'Flowchart/state contains a node not reachable from any entry root of its connected part, when that part has roots. Usually a stranded branch after an edit.',
    what: 'a node cannot be reached from any root (a node with no incoming edges) of its connected part by following edges.',
    triggers: 'A cycle with no entry edge from the flow it feeds, often left behind after <code>remove_edge</code>/<code>remove_node</code> mutations.',
    fix: 'Connect the node into the flow with <code>add_edge</code> from a reachable node, or delete it with <code>remove_node</code> if it is leftover.',
    example: 'flowchart LR\n  A[Start] --> B[Done]\n  C[Orphan] --> D[Cycle]\n  D --> C\n  D --> B',
    origins: ['source'],
  },
  DECISION_BRANCH_UNLABELED: {
    summary: 'A decision diamond has two or more exits and this branch carries no condition label. ISO 5807 (10.3.1.2) and ANSI X3.5 (4.10.2) require every exit of a multi-exit decision to be labeled with its condition value.',
    guideNote: 'a multi-exit decision diamond has an unlabeled branch',
    what: 'a decision diamond with two or more exits has at least one unlabeled exit, so the branch condition is ambiguous.',
    triggers: 'Adding a second exit to a diamond without a condition label. ISO 5807 / ANSI X3.5 require each exit of a multi-exit decision to be labeled with its condition value.',
    fix: 'Label every exit — <code>set_label</code> on the unlabeled edge (e.g. <code>yes</code>/<code>no</code>) or add <code>|condition|</code> to the source line.',
    example: 'flowchart TD\n  A{Ready?} -->|yes| B[Ship]\n  A --> C[Wait]',
    origins: ['source'],
  },
  FLOW_IMBALANCE: {
    summary:
      "A sankey intermediate node (one with both inflow and outflow) receives a different total than it emits. Conservation across stages is the domain's defining property — the ribbon widths are an account — and the layout silently renders `max(in, out)`, hiding the unaccounted quantity. Payload carries `node`, `inflow`, `outflow`, and a `message` naming the unaccounted amount. Balance the flows or add an explicit remainder link (e.g. a `Losses` sink).",
    guideNote:
      "a sankey intermediate node receives a different total than it emits — conservation across stages is the domain's defining property, so the warning names the node, its inflow, its outflow, and the unaccounted amount (which otherwise renders silently as node height); balance the flows or add an explicit remainder link",
    what: 'a Sankey intermediate node receives a different total flow than it emits, leaving part of its height without a matching ribbon.',
    triggers: 'A node appears as both a link target and source, but the sum of incoming values differs from the sum of outgoing values beyond floating-point tolerance.',
    fix: 'Balance the incoming and outgoing values, or add an explicit remainder link so every unit of flow has a named destination.',
    example: 'sankey-beta\n  Supply,Hub,10\n  Hub,Used,7',
    origins: ['source'],
  },
  COMMENT_DROPPED: {
    summary:
      'A parsed payload carries a known comment-loss receipt, including payloads produced by older serializers. Current built-in serializers retain detected comments; Flowchart and State anchor them to statements, and other structured families append unassociated comments. The warning carries occurrence count and original line numbers.',
    guideNote: 'a payload carries known comment loss; current serializers retain detected comments, but cannot recover text already omitted from an older payload',
    what: 'a record of comments already lost from a parsed artifact.',
    triggers: 'Parsed metadata records a missing comment occurrence. No current built-in source-only reproducer is known; legacy or externally assembled payloads can still carry this receipt.',
    fix: 'Recover the named comment text from the original source before committing the edit. Do not treat an ok flag as a losslessness certificate.',
    origins: ['source'],
  },
  VENN_APPROXIMATION: {
    summary: 'Venn circle overlap areas approximate authored intersection values when there are three or more sets, or when an intersection exceeds a containing set. The model and terminal output retain the exact values.',
    guideNote: 'inspect the exact intersection values before using the circle areas as a quantitative comparison',
    what: 'the circle geometry cannot promise every authored intersection area.',
    triggers: 'Three or more sets, or an intersection larger than a containing set.',
    fix: 'Use the exact model or terminal values for quantitative comparisons. For exact two-circle geometry, keep the overlap at or below the smaller set.',
    example: 'venn-beta\nset A:10\nset B:5\nunion A,B:8',
    origins: ['source'],
  },
  UNSUPPORTED_SYNTAX: {
    summary:
      'The source uses Mermaid syntax that is preserved losslessly but not fully modeled by local structured mutation/render semantics (for example flowchart edge IDs, edge metadata, click/href directives, or markdown strings), or, with `syntax: "empty_layout"`, the source carries content but the local layout renders a 0x0 canvas with no nodes, edges, or groups. Payload includes `syntax`, optional `line`, and `message`.',
    guideNote:
      'either a Mermaid construct (for example flowchart edge IDs, edge metadata, click/href, or markdown strings) is preserved losslessly as source but is not fully modeled by local structured mutation/render semantics, or `syntax: "empty_layout"` means the source carries content but the local layout produced a 0x0 canvas with no nodes, edges, or groups. Inspect the warning message and `verify.layout` before accepting the artifact',
    what: 'the source uses syntax or content the local structured model cannot faithfully express.',
    triggers:
      'Flowchart <code>click</code>/<code>href</code> directives, edge IDs and edge metadata, v11 <code>@{ shape: … }</code> node metadata, markdown strings, unclosed delimiters that would silently drop content, or <code>syntax: "empty_layout"</code> when content-bearing source lays out to a 0×0 canvas with no nodes, edges, or groups.',
    fix: 'For preserved Mermaid syntax, remove the directive if local rendering fidelity matters, or keep it knowing the local renderer ignores it; edits touching those lines need source-level editing rather than typed mutations. For <code>empty_layout</code>, inspect the warning message and <code>verify.layout</code>, then repair the malformed or unsupported source before accepting the artifact.',
    example: 'flowchart LR\n  A[Start] --> B[Docs]\n  click B callCallback',
    origins: ['source'],
  },
  CONTENT_DROPPED_ON_ROUNDTRIP: {
    summary: 'A parse → serialize → re-parse cycle states different semantic facts, so canonical serialization is silently dropping, adding or altering content even though the bytes may re-parse (payload carries the `lost`/`gained` facts and `before`/`after` `{nodes, edges, groups}` counts). The faithfulness analogue of `COMMENT_DROPPED` — "100% parse success is not faithfulness". Runs on every verify, for every family; opaque bodies (byte-verbatim) are exempt.',
    guideNote: 'a parse → serialize → re-parse cycle states different facts (`lost`/`gained` name them) — canonical serialization is silently dropping, adding or altering content even though the bytes may re-parse; treat it as a faithfulness bug to report',
    what: 'a parse → serialize → re-parse cycle lost or gained semantic facts.',
    triggers: 'A serializer defect on unusual syntax, or a diagram holding a value no spelling carries (an id holding `;` re-reads as two statements): the facts before and after the round trip disagree, even when the counts agree. This is a tripwire that guards every verify; it should not fire on supported syntax.',
    fix: 'Do not serialize the typed tree for this diagram — fall back to source-level edits so nothing is lost, and report the source; the `lost` and `gained` facts on the warning pinpoint what changed.',
    origins: ['engine'],
  },
  EVENT_SOURCE_TYPE: {
    summary: 'An explicit Event Modeling input connects frame types outside the domain source rules. The source and connection remain renderable; inspect node, source and message.',
    guideNote: 'inspect the named Event Modeling source and target frame types; rendering preserves the authored connection',
    what: 'an explicit source frame has the wrong domain type for its target.',
    triggers: 'A command sourced from something other than UI/processor, an event from something other than a command, a read model from something other than an event, or UI/processor from something other than a read model.',
    fix: 'Correct the source reference or the authored frame type. Keep the connection when it deliberately documents a domain violation; the diagnostic remains advisory.',
    example: 'eventmodeling\ntf 01 rmo CartItems\ntf 02 evt CartChanged ->> 01',
    origins: ['source'],
  },
  INEFFECTIVE_CONFIG: {
    summary:
      "A Mermaid config field has no effect on this family's geometry or paint: it is accepted for config-shape compatibility but not wired (e.g. Journey's sequence-era fields `boxMargin`, `rightAngles`, …), unknown to the family's config section, or given an invalid value. Also an authored style value that cannot be used, in a style that applies to nothing drawn (an unused `classDef`, a `linkStyle` past the last link); the same value on something drawn is `RENDER_FAILED`. Payload names the `field`. Accepting-and-ignoring silently misleads migrating users; this lint says so.",
    guideNote: "a Mermaid config field has no effect on this family's output — it was accepted for compatibility but is not wired, is unknown to the family, or has an invalid value, or an unused style holds a value that cannot be drawn (the warning names the field)",
    what: 'a Mermaid config field has no effect on this family’s geometry or paint: it was accepted for compatibility but is not wired, is unknown to the family, or has an invalid value. Also reported for an authored style value that cannot be used, when the style applies to nothing drawn.',
    triggers: 'Copying configuration between diagram families, using a documented upstream option that this deterministic renderer has not wired, supplying an unknown field under a known family section, or giving a field a value of the wrong type or range. In the source, a value such as <code>fill:notacolor</code> in a <code>classDef</code> nothing uses. The warning names the exact field.',
    fix: 'Remove the inert field, correct an invalid value, move the setting under the family that supports it, or use a wired render option. Do not rely on the accepted value until verify stops reporting it.',
    example: '---\nconfig:\n  flowchart:\n    madeUpKey: 1\n---\nflowchart LR\n  A --> B',
    origins: ['source', 'config'],
  },
  LINK_NOT_DRAWN: {
    summary:
      'An authored link (a Flowchart or Class `click`, a Gantt `click … href`, a Sequence `link`/`links` entry, a Kanban ticket, a C4 `$link`) is kept in the source and the typed body but left out of the drawing, because its target is empty or has an active scheme (`javascript:`, `data:`, …) or a control character. Payload names the `target` element, the `href` as the drawing reads it and its `line`. The drawing, the actions sidecar and this report read the same parsed link, and one check decides it; strict security draws no link at all and is not reported.',
    what: 'an authored link is kept in the source and the typed body, but its target is refused, so the drawing leaves the link out.',
    triggers: 'A link target with a scheme other than <code>http:</code>, <code>https:</code> or <code>mailto:</code> (for example <code>javascript:</code>), an empty one, or one holding a control character. A relative target such as <code>/docs</code> is drawn.',
    fix: 'Point the link at an http(s) or mailto URL, or a relative path; remove it if no safe target exists.',
    example: 'flowchart LR\n  A --> B\n  click A href "javascript:alert(1)"',
    origins: ['source', 'config'],
  },
  LOW_CONTRAST: {
    summary:
      'A concrete authored paint remains authoritative but misses a measurable contrast threshold against the final resolved opaque background. Payload names the `field`, `foreground`, `background`, measured `ratio`, and required `minimum`; verification diagnoses without repainting authored intent. Transparent output is not measured because its host backdrop is unknown.',
    guideNote: 'a concrete authored paint remains authoritative but misses a measurable contrast threshold against the final resolved opaque background; the warning reports both colors, the measured ratio, and the minimum without repainting. Transparent output is not measured because its host backdrop is unknown',
    what: 'a concrete authored paint remains in the output but misses a measurable contrast threshold against the final resolved page background.',
    triggers: 'An authored color such as <code>themeVariables.radar.axisColor</code> resolves to less than 4.5:1 against an opaque page. Transparent output is not measured because its host backdrop is unknown.',
    fix: 'Choose a foreground or page color that meets the warning’s <code>minimum</code> ratio. The renderer preserves explicit authored paint, so re-run verify after changing the source rather than expecting an automatic repaint.',
    example: '---\nconfig:\n  themeVariables:\n    radar:\n      axisColor: "#dddddd"\n---\nradar-beta\n  axis speed, cost, safety\n  curve current{4,3,5}\n  max 5',
    origins: ['config'],
  },
  LABELS_HIDDEN: {
    summary:
      'A chart\'s layout left out text the source asked for because it did not fit. XY chart: `target: "x-axis"` lists the authored category names the axis does not draw (tick labels thinned to avoid overlap, or the whole category axis dropped when its widest name does not fit); `target: "data-labels"` lists the bars (`category = value`) whose value label fits neither inside the bar nor in the plot beyond its end — shorten the names, flip with `set_orientation {horizontal: true}`, or widen the value range. Quadrant chart: `target: "point-labels"` lists the points whose label collides with labels placed first — spread the points, shorten the names, or enlarge the chart. The chart still renders; `describe` still lists every category and point, so this lint is the only signal that a reader cannot see them.',
    guideNote:
      'a chart left out text the source asked for because it did not fit: for an XY chart, `target: "x-axis"` lists the category names the axis does not draw (thinned or dropped) and `target: "data-labels"` lists the bars whose value label has no room (shorten the names, flip the chart with `set_orientation {horizontal: true}`, or widen the value range); for a quadrant chart, `target: "point-labels"` lists the points whose label collides with labels placed first (spread the points, shorten the names, or enlarge the chart)',
    what: 'an XY or quadrant chart left out text the source asked for because it did not fit: category names on the x-axis, bar value labels, or quadrant point labels.',
    triggers:
      'Many or long category names under a vertical chart, where the axis thins its tick labels to avoid overlap or drops a category axis whose widest name does not fit; a bar whose value label fits neither inside the bar nor in the plot beyond its end; or a quadrant point whose label collides with labels placed before it. <code>target</code> says which, and <code>labels</code> lists exactly what is missing.',
    fix: 'Shorten the category names, flip the chart with <code>set_orientation {horizontal: true}</code> so categories run down the side, or widen the value range so labels have room beyond the bars. For a quadrant chart, spread the points, shorten the names, or enlarge the chart.',
    example: 'xychart-beta\n  x-axis ["North region", "South region", "East region", "West region", "Central region", "Coastal region", "Mountain region", "Desert region", "Island region", "Border region"]\n  bar [12, 18, 9, 22, 15, 11, 7, 5, 3, 8]',
    origins: ['source', 'config'],
  },
  SCALE_RANGE_EXCLUDES_ZERO: {
    summary: 'The radial scale excludes zero.',
    guideNote: 'a radar chart measures its radii from an authored non-zero `min`, so radii are not proportional to the values; use `min 0`, or keep the truncation and disclose the scale',
    what: 'Radar radii are measured from an authored non-zero minimum.',
    triggers: 'A radar chart sets min above zero.',
    fix: 'Use min 0 for proportional radii, or retain the deliberate truncation and disclose the scale.',
    example: 'radar-beta\n  axis a, b, c\n  curve x{95, 96, 99}\n  min 90\n  max 100',
    origins: ['source'],
  },
  BAR_RANGE_EXCLUDES_ZERO: {
    summary:
      'An XY chart with bar series has an authored y-axis range that excludes zero. Bars grow from zero clamped into the range, so they start at the reported `baseline` and their lengths stop being proportional to their values (a truncated axis). The authored range is kept. Include zero with `set_y_axis`, or draw the series as a line.',
    guideNote: 'an XY chart with bar series has an authored y-axis range that excludes zero, so bars start at the reported `baseline` and their lengths are not proportional to their values; include zero with `set_y_axis`, or draw the series as a line',
    what: 'an XY chart with bar series has an authored y-axis range that excludes zero, so bar lengths are not proportional to their values.',
    triggers: 'A <code>y-axis min --> max</code> range entirely above or below zero. Bars grow from zero clamped into the range, so every bar starts at the reported <code>baseline</code> and small differences look large.',
    fix: 'Include zero in the range with <code>set_y_axis</code>, or draw the series as a <code>line</code>, whose position (not length) carries the value.',
    example: 'xychart-beta\n  x-axis [Q1, Q2, Q3]\n  y-axis 90 --> 100\n  bar [92, 95, 97]',
    origins: ['source'],
  },
  VALUES_OUTSIDE_RANGE: {
    summary:
      'An XY chart series has values outside the authored y-axis range. A bar stops at the edge of the range, so its length understates the value, and a line point is drawn past the plot. The warning names the `series`, the `values` outside the range, and the `range`; the range is kept. Widen it with `set_y_axis`, or remove it so the axis fits the data.',
    guideNote: 'an XY chart series has values outside the authored y-axis range: a bar stops at the edge of the range, so its length understates the value, and a line point is drawn past the plot; the warning names the `series` and its `values` outside the `range`. Widen the range with `set_y_axis`, or remove it',
    what: 'an XY chart has values outside its authored y-axis range, so the chart misstates them: a bar stops at the edge of the range and a line point is drawn past the plot.',
    triggers:
      'A <code>y-axis min --> max</code> range that does not reach every value of a series. The warning names the <code>series</code>, the <code>values</code> outside the range, and the <code>range</code> itself; a bar chart drawn with <code>bar [5, 20]</code> on <code>0 --> 10</code> shows the two bars at a 1:2 length ratio instead of 1:4.',
    fix: 'Widen the range with <code>set_y_axis</code> so it reaches every value, or remove the range so the axis fits the data.',
    example: 'xychart-beta\n  x-axis [a, b]\n  y-axis 0 --> 10\n  bar [5, 20]',
    origins: ['source'],
  },
  EDGE_RANK_SLACK: {
    summary:
      'Flowchart/state: a forward edge crosses at least two more node layers than the longest forward path between its endpoints needs (authored link lengths such as `--->` count), so its target could sit nearer its source. Payload carries `edge`, `spannedLayers`, `requiredLayers` and `message`. Back edges, self-loops and invisible links are never reported.',
    what: 'a forward edge crosses node layers that no path between its endpoints needs, so the drawing is longer than the graph requires.',
    triggers:
      'The layout placed an edge’s target two or more layers further along the flow than any chain of edges from its source demands — typically a sink or a short side branch pulled down to the level of a longer parallel branch. Layers are the bands of node boxes along the diagram direction; an authored long link (<code>---></code>) asks for its extra layers and is not slack.',
    fix: 'The source is not wrong: this reports a placement the layout could tighten. To keep the distance deliberately, spell the link with extra shaft characters (<code>---></code>) so the layers are authored and the warning stops; otherwise suppress it or report the source as a layout-quality case.',
    origins: ['engine'],
  },
  EDGE_UNDER_GROUP_TITLE: {
    summary:
      'Flowchart, state, class namespace, architecture and C4 groups: a visible horizontal route segment runs inside a titled group between the bottom of its title band and the top of its first member or child group, crowding the title and padding the group. Payload carries `edge`, `group`, `clearancePx` (distance below the band) and `message`. Routes that run inside the title band, cross the title or end in the band are refused by layout certification instead; a route may cross the band edge to edge beside the title.',
    what: 'a visible edge runs horizontally just below a group’s title, above everything the group contains.',
    triggers:
      'An edge entering or crossing a group is routed along the strip between the group’s title band and its first member, so the route reads as underlining the title and the group grows to make room for it.',
    fix: 'The source is not wrong: this reports a route the layout could tighten. Suppress it when the route is acceptable, or report the source as a layout-quality case; the warning never flips <code>verify.ok</code>.',
    origins: ['engine'],
  },
  NOTE_NEAR_OTHER_STATE: {
    summary:
      'State: a note sits level with and within the note gap plus 22px of another state’s or frame’s facing side but not of its own state’s, or farther than that from its own state with another state or frame nearer, so it can read as that state’s note. Payload carries `note` (the note id), `state` (the state it annotates), `other` (the state or frame it reads as belonging to) and `message`. The drawing keeps the seat, its connector and its certification.',
    what: 'a State note is drawn beside, or nearer to, another state than the one it annotates, so a reader can take it for that state’s note.',
    triggers:
      'Placement seats each note beside its own state within a bounded search. A crowded layout can still leave a note level with a neighbour’s side (a tall note between transitions) or above its composite nearer another concurrency region. Frames that enclose the note’s state are not another state, and a tall note level with its own state as well as a neighbour reads as its own.',
    fix: 'The source is not wrong: this reports a seat the layout could improve. Put the note on the other side of its state, shorten it, or suppress the warning; it never flips <code>verify.ok</code>, and typed edits are accepted.',
    example: 'stateDiagram-v2\n  state P {\n    a --> b\n    --\n    c --> d\n  }\n  note right of a : region a\n  note left of d : region d',
    origins: ['engine'],
  },
  NODE_OUTSIDE_LANE: {
    summary: 'Swimlane: a node is written outside every lane (top-level subgraph), so no participant owns it. It is drawn in an untitled lane placed where its first such node is written among the lanes. Payload carries `node` and `message`.',
    what: 'a Swimlane node belongs to no lane, so the drawing cannot say who does that step.',
    triggers: 'A start or end event, or a task, written before, between or after the <code>subgraph</code> blocks instead of inside one, often a start event declared on its first edge.',
    fix: 'Move the node into the lane of the participant who does it: declare it inside that <code>subgraph</code>, or use <code>move_node</code> to put it in the lane.',
    example: 'swimlane-beta LR\n  start([Order placed])\n  subgraph Sales\n    quote[Prepare quote]\n  end\n  start --> quote',
    origins: ['source'],
  },
  BRAND_CONSTRAINT_WARNING: {
    summary: 'A caller-selected inspect-only `contrast`, `accent-area`, or `mono-role` Brand constraint failed or could not be measured. Payload reports the constraint, `measurement`, applicable role/mark, and concrete evidence without repainting or relayout.',
    what: 'an explicitly requested inspect-only Brand constraint failed or could not be measured.',
    triggers: 'A StyleSpec <code>contrast</code>, <code>accent-area</code>, or <code>mono-role</code> constraint with <code>action: "warn"</code> inspects final Scene paint. Transparent or unresolved compositing contexts report unmeasurable evidence without inventing a ratio.',
    fix: 'Inspect the structured measurement payload and adjust the role/slot paint or the constraint threshold. The renderer deliberately preserves the authored artifact and never repaints or relayouts it.',
    origins: ['source', 'config'],
  },
  BRAND_CONSTRAINT_ERROR: {
    summary: 'The same inspect-only Brand constraint contract with `action: "error"`; it preserves authored output but flips `verify.ok` so a caller can enforce its declared brand policy.',
    what: 'a caller-selected Brand constraint failed with error action and therefore blocks verification.',
    triggers: 'The same final-Scene rules as <code>BRAND_CONSTRAINT_WARNING</code>, selected with <code>action: "error"</code> when a project wants its declared brand policy to flip <code>verify.ok</code>.',
    fix: 'Correct the StyleSpec or diagram paint named by the payload, or deliberately change that constraint to <code>action: "warn"</code>. Suppression does not repair the visual issue.',
    origins: ['source', 'config'],
  },
}
