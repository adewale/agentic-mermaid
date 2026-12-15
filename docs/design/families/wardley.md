# Wardley

Syntax target: Mermaid 12.2.0, commit `1fb7869866dd619168d840291c9c54b4f129758b`.
The [pinned official syntax](https://github.com/mermaid-js/mermaid/blob/1fb7869866dd619168d840291c9c54b4f129758b/packages/mermaid/src/docs/syntax/wardley.md)
and [domain reference](https://en.wikipedia.org/wiki/Wardley_map) establish the
family hallmark: Components occupy authored visibility and evolution coordinates; dependencies form a value chain, and evolution arrows describe movement along the evolution axis.

## Semantics and editing

The built-in body preserves components and anchors, dependency direction and
labels, pipelines, evolution targets, notes, annotations, accelerators and
component decorators. Moving a pipeline parent keeps its children at the
parent's visibility coordinate and keeps related evolution targets coherent.

Use `asWardley` after parsing and `describeOps('wardley')` for the current
operation schema. Edits must have a complete Mermaid spelling; unsupported
source stays opaque instead of losing map features. Authored coordinates are
semantic input, not suggestions for an automatic graph layout.

## Placement and limitations

The renderer preserves component coordinates and adjusts automatic captions
rather than moving components to remove text collisions. Short owned leaders
connect displaced captions to their components. Explicit label offsets remain
authored constraints. No line strikes through a caption, not even the
component's own dependencies: they attach at the mark, an automatic caption
takes a side none of them leaves by, and a dependency turns around an authored
caption of either of its components (unless the author placed the caption over
the mark). No dependency or evolution arrow passes through the mark of a
component it does not attach to: where authored points lie in line, it turns
around the mark, keeping the 4px route clearance (below it, or above a mark
whose sourcing tag sits below), passes a row of marks in line one by one, and
a pipeline frame grows to hold such a turn. It passes through a mark only when
it cannot turn: an evolution target on another component, or marks drawn over
each other. A leader meets no other component's line where a seat within one
more ring allows, or where a caption seated earlier can take another such
seat and give up its room; past that a short leader across a line beats a
caption far from its mark. A sourcing tag stays against
its mark, flush with the mark when a line passes close by. Pipeline spans, axes and evolution/dependency artwork
retain their distinct roles; dense caption avoidance can increase layout work.
Dependency carriers meet visible component outlines, including stroke and inertia
rings; evolution keeps its exact authored destination. Intentionally overlapping
marks can still hide arrowheads. When overlap consumes a short carrier, it keeps
the authored direction without moving the components or claiming visibility.
Terminal output lists coordinates as percentages at twelve significant digits,
so a stored fraction times 100 prints as authored (55%, not 55.00000000000001%).

## Executable evidence

The [platform-evolution scenario](../../../eval/layout-compare/fixtures/wardley-basic.mmd)
combines a value chain, pipeline, decorators, annotations and an evolution
arrow. The [independent citizenship expectations](../../../src/__tests__/helpers/family-conformance-profiles.ts)
assert exact component coordinates, pipeline membership, dependency direction
and annotation content before and after an evolution edit.

[Wardley tests](../../../src/__tests__/wardley.test.ts) protect
pipeline visibility, complete builder-value round-trips, negative authored label
offsets, dense caption separation without coordinate changes, lines clear of
the marks of components they do not attach to, and dashed relationship paint,
visible directional arrowheads, legend clearance and short overlapping-carrier
direction. The [publication-figure golden](../../../src/__tests__/testdata/styled/wardley-basic.publication-figure.svg)
shows the map in the shared typographic system.

For shared style/configuration rules and cross-output checks, see the
[common rendering and verification contract](README.md#shared-rendering-and-verification).
