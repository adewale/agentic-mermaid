# Cynefin

Syntax target: Mermaid 12.2.0, commit `1fb7869866dd619168d840291c9c54b4f129758b`.
The [pinned official syntax](https://github.com/mermaid-js/mermaid/blob/1fb7869866dd619168d840291c9c54b4f129758b/packages/mermaid/src/docs/syntax/cynefin.md)
and [domain reference](https://en.wikipedia.org/wiki/Cynefin_framework) establish the
family hallmark: Items belong to the complex, complicated, clear, chaotic or confusion domain; directed transitions describe movement between decision contexts.

## Semantics and editing

The native body preserves ordered domain items, repeated item labels, transition
endpoints and captions, plus title and accessibility text. An item is identified
within its domain rather than deduplicated by label. Repeated domain declarations
that would overwrite earlier items are refused by the native parser.

Use `asCynefin` after parsing and `describeOps('cynefin')` for the current
operation schema. Source without a complete typed spelling stays opaque.
Authored self-transitions are retained rather than dropped to copy Mermaid;
see the [recorded divergence](../../project/divergences.md).

## Placement and limitations

Five named domains remain visible, with confusion at the center. Measured item
rows can enlarge the domains; their areas are not a quantitative encoding.
A transition between ring neighbours (complex–complicated, complicated–clear,
clear–chaotic, chaotic–complex) crosses their shared boundary directly: straight
across the row gap for a column pair, or a short bridge just above or below the
confusion column for the top and bottom pairs, with reverse and repeated
transitions spread or nested so they do not cross. Confusion borders every
ring domain: a transition between confusion and a ring domain goes straight
across the column gap beside confusion (the gap widens to hold its caption),
spread down the ring domain's side, and a confusion self-transition loops just
above confusion, nested inside any top bridge. Confusion is enclosed by the
ring's direct routes, so none of its transitions climbs over them. Other
transitions (diagonal, ring self-transitions) and a direct transition whose
caption would not fit beside the others use separate exterior channels with
owned captions; only such a fallback from confusion (many transitions to one
ring domain) can still cross a bridge. This trades canvas size for legibility
and does not establish readability at arbitrary density.

## Executable evidence

The [decision scenario](../../../eval/layout-compare/fixtures/cynefin-native.mmd)
combines all five domains and two transitions. The
[independent citizenship expectations](../../../src/__tests__/helpers/family-conformance-profiles.ts)
assert domain membership, item containment and exact transition endpoints before
and after an item edit.

[Cynefin tests](../../../src/__tests__/cynefin-native.test.ts) independently
check label-box separation, unrelated-domain avoidance, retained loop labels and
large confusion-domain containment. The [chalkboard golden](../../../src/__tests__/testdata/styled/cynefin-basic.chalkboard.svg)
shows the styled domain metaphor.

For shared style/configuration rules and cross-output checks, see the
[common rendering and verification contract](README.md#shared-rendering-and-verification).
