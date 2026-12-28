# UseCase

Syntax target: Mermaid 12.2.0, commit `1fb7869866dd619168d840291c9c54b4f129758b`.
The [pinned official syntax](https://github.com/mermaid-js/mermaid/blob/1fb7869866dd619168d840291c9c54b4f129758b/packages/mermaid/src/docs/syntax/usecase.md)
and [domain reference](https://en.wikipedia.org/wiki/Use_case_diagram) establish the
family hallmark: Actors participate in named use cases inside system boundaries; association, inclusion, extension and generalization remain distinct relationships.

## Semantics and editing

The built-in body distinguishes actors from use cases and retains direction,
boundary membership, typed relationships, notes, JSON records, class definitions
and metadata. Typed edits operate on the modeled identities and reject broken
references atomically.

Use `asUsecase` after parsing and `describeOps('usecase')` for the current
operation schema. A parsed feature is not necessarily a dedicated mutation
operation; inspect that schema before editing it. Source outside the family
grammar remains opaque rather than being rewritten as a partial model.

For strict grammar inspection, `parseUsecaseModel` exposes the actual built-in
model and statement occurrences; see the [typed parser API](../../api.md#typed-parsers)
for source-coordinate units. Editable parsing computes its source map from that
same grammar result. Body nodes follow their first authored occurrence while
using the final resolved declaration, including references before declarations.
The serializer's independent portability check remains in place.

## Placement and limitations

Actors retain their person silhouette and use cases their ellipses, with labels
measured as part of their envelopes. A route meets an actor's side across the
head, at the hand (continuing the arm) or beside a leg, never in the space the
arms and legs enclose; routes sharing a side take those slots top to bottom
in the order they arrive. A route placement sends out of an actor's top or
bottom beside the figure and its caption keeps its own vertical leg: the
figure meets that leg from the side instead of the route running along the
actor's envelope to reach it. In a left-right flow a use case whose flank holds
two ports and a marked end is kept no flatter than a 2.2:1 ellipse, so both
ports meet it within the arrival angle; with three or more, placement centres
the flank's ports 10px apart and the ellipse grows, mostly in height, until
the band where arrivals meet it within that angle holds them all. In a
top-down flow the top or bottom face is that flank turned on its side: a use
case keeps its label's proportions while the face's band holds the ports
placement spreads over it, and past that its ports are centred and it grows,
mostly in width, the same way. A link between two use cases whose faces
overlap across the flow runs straight at one shared coordinate: a marked end
anywhere in that band, an unmarked end anywhere on the face but its last 4px.
A markdown string ("`…`") label, on a
node, boundary, relationship or note, formats its `**bold**`, `*italic*` and
`~~strike~~` in SVG and terminal output; the body keeps the text as authored
and the writer emits it back unchanged. `classDef default` styles every actor,
use case, JSON record, note, boundary and link, under its own classes and
`style`, as in Mermaid. System boundaries retain owned members.
Include/extend dependencies keep their stereotype and dashed shaft; graph
projection preserves typed endpoints. Graph placement uses ELK, including for
unconstrained forests; the Native forest producer was removed on 2026-11-17.

## Executable evidence

The [storefront scenario](../../../eval/layout-compare/fixtures/usecase-basic.mmd)
combines a customer actor, system boundary, two use cases and an include
relationship. The [independent citizenship expectations](../../../src/__tests__/helpers/family-conformance-profiles.ts)
assert node kinds, boundary membership and relation types before and after a
direction edit.

[UseCase tests](../../../src/__tests__/usecase.test.ts) independently
check ellipse-outline contacts for parallel and reciprocal links, retained JSON
property order, atomic edits and visible dashed dependency paint. The
[architectural-plan golden](../../../src/__tests__/testdata/styled/usecase-basic.architectural-plan.svg)
shows the actor, boundary and dependency artwork.

For shared style/configuration rules and cross-output checks, see the
[common rendering and verification contract](README.md#shared-rendering-and-verification).
