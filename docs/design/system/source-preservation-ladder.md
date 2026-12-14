# Source preservation ladder

Status: implemented as the Agentic Mermaid family-adoption contract.

Agentic Mermaid edits source, not just pictures. Every family must declare how
much source it can model and what happens when it encounters syntax outside the
modeled subset. Silent loss is never an acceptable level.

## Levels

| Level | Name | Contract |
|---|---|---|
| L0 | reject/fail loud | The construct is not safely renderable/editable. Parsing or verification returns a named error/warning; no partial IR is serialized as if it were complete. |
| L1 | whole-body opaque | The family header is recognized, but the body is preserved byte-for-byte as opaque source. Typed narrowers return `null`; render/verify may use a safe legacy/family parser. |
| L2 | segment-preserving mixed body | Modeled statements are typed-editable; unmodeled blocks/directives/comments remain in ordered opaque segments and serialize without silent loss. |
| L3 | canonical structured body | Accepted body syntax is modeled; parse → serialize → parse is stable. Unsupported syntax falls back to L1/L2 or fails loud. |
| L4 | traceable structured model | L3 plus exact authored document/statement/sub-statement spans, rendered regions, and action/analysis sidecars for load-bearing semantic objects. Structured maps retain legacy canonical locations and add authored spans under `source.spans`; wrapper, frontmatter, init, accessibility, header, and body spans share one exact-source coordinate basis under `source.spans.preserved`. |

## Construct policy

| Construct class | Required behavior |
|---|---|
| Frontmatter / init directives / leading comments | Parsed source preserves the exact prefix before the family header in `meta.wrapperSource`, including `''`, while the body owns the disjoint exact suffix; re-emitted verbatim by default. Canonical wrapper synthesis is opt-in for synthesized payloads that omit `wrapperSource`. |
| In-body comments | Preserved by opaque bodies; structured bodies must either preserve them or report `COMMENT_DROPPED`. |
| Unknown family syntax | Use L1 opaque preservation when rendering remains safe; otherwise L0 named failure. |
| Mermaid v11 `@{ ... }` metadata | Must not create phantom nodes or silently drop targets. Current safety floor preserves opaque/unsupported forms and consumes supported label metadata conservatively. The full documented v11 typed-shape vocabulary (#44) parses structurally via `src/flowchart-shapes.ts`; undocumented shape names, unknown keys, and placement/dimension keys (`pos`, `h`, `w`, `constraint`) stay on the opaque floor (`src/agent/flowchart-unsupported.ts`). |
| Actions/clicks | Never execute during parse/render/analysis. Preserve source intent and expose source-only metadata where modeled. |
| Render regions | Stable IDs are required for L4 claims; V1 region coverage may be partial but must be documented and tested. |

## Current family levels

<!-- complete: family-ids -->
| Family | Body preservation level | L4 traceability status |
|---|---|---|
| flowchart | L3 for modeled graph syntax; L1 for unsupported syntax/metadata forms | Partial L4: nodes/edges/groups/labels/source map, route certs, action analysis, region MVP |
| state | L3 structured body including concurrency regions and paint | Partial L4 via graph projection, source map, route certs, region MVP |
| sequence | L2 segment-preserving structured body | Partial L4: participants/messages layout + lifeline certificates |
| timeline | L3 structured body with opaque fallback | Partial L4: sections/periods/events layout regions/certs |
| class | L3 structured body including namespaces/generics/paint | Partial L4: classes/members source map, geometry validators, orthogonal-box certs |
| er | L2/L3 ordered typed/opaque segments including direction/paint | Partial L4: entities/attrs/cardinalities source map, geometry validators, orthogonal-box certs |
| journey | L3 structured body with opaque fallback | Partial L4: sections/tasks regions/source map |
| architecture | L3 structured body | Partial L4: groups/services/junctions/side-anchored certs |
| xychart | L3 structured body with opaque fallback | Partial L4: plot/marks/labels source map + containment certs |
| pie | L3 structured body with opaque fallback | Partial L4: slices/legend source map + containment certs |
| quadrant | L3 structured body with opaque fallback | Partial L4: quadrants/points source map + containment certs |
| gantt | L2/L3 structured body with schedule resolver and named schedule errors | Partial L4: sections/tasks source map, schedule analysis, containment certs |
| mindmap | L3 indentation-sensitive structured tree; duplicate identities fail loud at L0 | Partial L4: node/edge projection and deterministic regions |
| gitgraph | L3 replayed structured history with distinct repeated-label occurrences; invalid replay and duplicate merge ids fail loud at L0 | Partial L4: commit/parent projection and deterministic regions |
| radar | L3 structured body with opaque fallback | Partial L4: axes/curves source map + containment certs |
| sankey | L3 structured body with opaque fallback | Partial L4: per-row link source map |
| c4 | L3 structured body that keeps every statement's raw source in order; an unknown statement stays in place, reports `UNSUPPORTED_SYNTAX`, and blocks rendering and typed edits | Partial L4: elements/boundaries/relationships source map, route certs, link action records, region MVP |
| packet | L3 structured body with opaque fallback | Partial L4: field source map and regions |
| kanban | L3 structured body with opaque fallback | Partial L4: columns/tasks source map with metadata key/value spans, ticket action records, regions |
| requirement | L3 structured body with opaque fallback | Partial L4: requirement/element/field and relation source map, regions |
| treemap | L3 structured body with opaque fallback | Partial L4: section/leaf source map, compartment regions |
| ishikawa | L3 indentation-sensitive structured tree | Partial L4: effect/cause source map and regions |
| block | L3 structured body with opaque fallback | Partial L4: block/connector source map and regions |
| eventmodeling | L3 structured body with opaque fallback | Partial L4: timeframe/relation source map, lane regions |
| zenuml | L3 structured body; any unmodelled statement makes the whole body L1 opaque, and rendering requires a fully modelled body | Partial L4: participant/message/scope source map, route certs, regions |
| railroad | L3 structured body with opaque fallback | Partial L4: rule/expression source map and regions |
| cynefin | L3 structured body with opaque fallback | Partial L4: domain/item/transition source map and regions |
| agentflow | L3 structured body with opaque fallback | Partial L4: node/flow/link source map, route certs, regions |
| usecase | L3 structured body with opaque fallback | Partial L4: actor/use-case/boundary/relationship source map and regions |
| wardley | L3 structured body with opaque fallback | Partial L4: component/pipeline/dependency source map and regions |
| venn | L3 structured body with opaque fallback | Partial L4: set/region/text source map and regions |
| swimlane | L3 for modeled graph syntax (shared flowchart grammar); L1 for unsupported metadata forms | Partial L4: lanes/nodes/edges/labels source map and regions |
| treeview | L3 structured body with opaque fallback | Partial L4: entry source map and regions |

## Reviewer rule

A family may advance levels incrementally, but it may not regress silently. New
syntax support must add one of: typed modeling, opaque preservation, or a named
failure with docs/tests. Mutation APIs require L3 for the affected construct;
agents must verify before serializing.
