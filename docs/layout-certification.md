# Bounded layout certification

Every built-in family exposes layout evidence through the existing SVG, PNG,
ASCII and layout receipt APIs. `verifyMermaid` includes graphical evidence;
debug layout includes `paintCertification`, which `measureQuality` and
`checkQuality` consume. Quality reports paint confidence under its own
`paintCertification` metric; it does not change the label-fit score. A certificate reports `passed`, `failed` or `unverified`,
its own coordinate unit, coverage, bounded work and limitations.

```ts
const result = renderMermaidSVGWithReceipt(source, { layoutSafety: 'strict' })
console.log(result.receipt.layoutCertification)
```

## Certification is computed when asked

A render computes its paint certificate only when a caller asks for it:

- `layoutSafety: 'strict'`, `verifyMermaid` and `renderAndVerifyMermaid`
  certify every render;
- a debug layout (`layoutMermaid(d, { debug: true })`) carries
  `paintCertification`;
- reading `receipt.layoutCertification` asks: the field is computed on its
  first read by drawing the same request again, which draws the same bytes
  (layout is deterministic, and the render checks it), and the answer is
  stored with the cached output, so a later read or cache hit pays nothing;
- `am render --certificates` (batch: `"certificates": true`) and the MCP
  render tools' `certify: true` ask and return the certificate. Without them
  the CLI and MCP receipts carry no `layoutCertification` and none is
  computed.

What a render validates does not depend on the ask. The Scene validator, the
final whole-document security scan, the host work limits and the final family
check, which refuses non-finite, off-canvas or content-losing geometry, run on
every render. The drawn viewport also does not depend on it: the viewBox is
widened from the painted envelopes on every render (see Pixel geometry), and
an asked certificate reports the same viewport. LAYOUT_UNCERTIFIED for a
layout no candidate certified needs no certificate either: every graphical
and layout receipt records the drawn layout's failed checks as
`uncertifiedLayout` (present only when the layout is uncertified; the same
value an asked certificate carries as `geometry`), and the `am render --json`
warnings and the MCP render tools' warnings report it.

A paint failure that saturates its checks is refused by `verifyMermaid` and
by an explicit CLI or MCP ask for a drawing (SVG or PNG), as before. A render
that does not ask draws it; reading its receipt's certificate later reports
the failure without refusing. Layout output never refuses it, asked or not:
`layoutMermaid` and `am render --format layout` (with or without
`--certificates`) return the layout with the failed certificate, as they did
before certification became opt-in, because they emit coordinates, not the
painted drawing the failure describes.

The default `report` policy preserves explicit limitations and enforces
production layout-pass contracts. When no layout candidate certifies, or the
final paint proof fails, it still draws the diagram if the failures are
drawable (routes, title bands, overlaps, containment, covered text or
markers, a connector across an unrelated card) and nothing is lost or clipped: the receipt's `uncertifiedLayout`, and an asked certificate's `layoutCertification.geometry`, name the
candidate drawn and its failed checks, `status` stays the paint verdict, and
`verifyMermaid` fails with `LAYOUT_UNCERTIFIED` (or `GROUP_BREACH`). A
candidate that would change authored content, and paint outside the final
viewport, are still refused. `strict` requires a passed final certificate,
including for plain string renders; missing evidence, exhausted checks, custom
graphical backends, uncertified geometry and unverified interactive states
cannot become successful strict renders. Output security remains a separate
policy.

A layout call's certificate is the SVG call's: the layout of a request is
certified from the paint the SVG call of the same request draws, chosen by the
same backend decision. A sketched look's layout reads the ink the sketch draws,
so under `strict` `layoutMermaidWithReceipt` returns the layout exactly where
`renderMermaidSVGWithReceipt` draws, and otherwise refuses with the SVG call's
error. Over the 656 real diagrams in each of the eleven sketched looks the two
calls agree on every one; they used to agree on none, since the layout call
refused each with `scene: …` for want of the sketch's proof.

## Pixel geometry

The graphical checker consumes the admitted Scene from the exact positioned
artifact and the retained family projection. It does not reparse source or run
layout again. Text uses the original prepared runs and occupied bands. Typed
paths, strokes, joins, caps, markers and composed transforms contribute paint
envelopes. Unknown artwork and lowering-time text fallback are explicit.

One outward viewport expansion can contain these envelopes without moving
nodes, changing data values, rerouting relationships or changing membership.
The expansion is decided from every measured, visible primitive as the
drawing is written, on every render; the work budget below limits only the
certificate, so a drawing whose checks run out of budget is not clipped.
The final viewport is checked again. The SVG keeps its requested display
dimensions and aspect ratio; its viewBox describes the expanded user-unit region. The receipt
binds the proof to the secured SVG digest also used for PNG rasterization.

Paint order determines occlusion. A later opaque rectangle that contains a
whole occupied text region proves that text is hidden. Conservative path
envelopes, rotated empty corners and partial intersections do not prove hidden
ink; an unresolved candidate remains unverified. A straight connector segment,
slanted or dashed, is proved clear of a card when its half-width body and its
cap and join neighbourhoods miss the card's painted box; proving that it
crosses the card also needs solid ink and owned endpoints. Tree visits and primitive
comparisons share a 400,000-operation budget, in addition to the 100,000-pair
limit. The count is the work the final drawing needs. Frozen prepared text
counts as one visit, in a cached layout as in a fresh one, so a repeated
request reports the same count as the first. Identical marker artwork
repainted by an owned carrier is evaluated at its final paint position.
Occlusion scans stop at their explicit comparison budget instead of returning
a successful result from an unfinished scan.

These are guarantees about Agentic Mermaid's own geometry. They do not prove every antialiased
pixel for an arbitrary installed font, host stylesheet, custom backend or
interactive state. Crisp palettes and role styles use the same retained
geometry; rough backends and shadow ink remain outside the proof. Declared translucency and intentional overlap between data
marks retain their meaning. Text/source correspondence and quantitative chart
placement remain separate from aesthetic preferences.

## Terminal cells

Terminal proof consumes the final cell document and exact encoded
output, independently of pixel geometry. It checks retained measured text,
wide-grapheme continuations, typed stroke/marker glyphs, ownership,
memberships, endpoint references and allocated containment frames. Encoded
ANSI/HTML output is compared with the same retained cells. A renderer returning
text without a cell document is unverified.

Receipt evaluation remains lazy under `report`: text-only callers do not pay
for a certificate, and a receipt computes it only when its
`layoutCertification` is read, as for graphical receipts (`am render
--certificates`, MCP `certify: true` and verify ask). Strict callers require it
before receiving output. The scan
has explicit operation, output-size and issue limits. Terminal representation
choices, such as replacing a continuous curve with cells, are reported
separately from cell-layout correctness. Unrelated edge shafts may share cells
as straight perpendicular crossings; declared bundles retain their intentional
joins. The checker uses each owner's painted direction, so a merged junction
cannot lend one route another route's stroke.

Explicitly connected routes prove a path through their final visible owned
stroke and marker cells. An internally allocated immutable path can witness
that proof, but every point is checked again after composition. Missing, stale
or ambiguous witnesses use the same bounded traversal and cumulative budget.
Other routes retain endpoint and marker checks without a complete path proof.
Full correspondence with authored source remains the family renderer's contract.

Class keeps a valid compact layout. If allocation fails or its actual contacts
are invalid, bounded recovery reserves separate routes, endpoint labels and
namespace crossings before painting. It keeps text upright in all four layout
directions and preserves authored identities, markers and note targets. Unboxed
interfaces keep their captions and publish the actual owned lollipop as their
physical surface. Hyperlink footer rows and their complete text extents are
reserved before recovery is painted; safe links stay inert and unsafe actions
remain source-only under the existing security policy. Both representations
still use the same final operation and output limits. An unfinished check cannot
become a passed certificate.

## Priority and pass budgets

Preserve authored identities, labels, endpoints, membership and chart values.
Then satisfy hard geometry and content visibility. Route clarity, crossings,
bends, preferred ports, symmetry and compactness can improve within those
constraints; a lower-priority preference cannot silently break a higher one.

Production passes enforce their declared order, geometry freeze, metric
allowances and renewed route certificates. Measurements come from actual
before/after geometry. Metric requests are selective; enabling a budget does
not request every rubric metric for every pass. Bounded final graph candidates
cannot hide a pass-contract error behind another successful layout.

Some priorities require explicit local tradeoffs. Separating ambiguous shared
duplicate routes can justify a bounded crossing cost for that same proposal.
Fewer bends alone cannot buy a new crossing. An actual repair of a route through
a node, a diagonal or an invalid endpoint approach can justify a bounded bend
cost or losing a preferred port. An endpoint approach is checked against the
actual shape boundary, separately from its preferred attachment ports.
Opposite-direction shafts sharing positive-length collinear ink are measured
separately from ordinary crossings and deliberate same-direction fan trunks.
A merely symmetric reciprocal lane must keep an already valid canonical
contact. The owning regressions record these cases alongside the existing final
hard checks.

Final graph candidates first pass authored correspondence and hard geometry.
The bounded preference comparison follows the
[graph priority order](quality.md#layout-priorities-and-their-limits): readable
group titles, crossings, padded label conflicts, avoidable bends, preferred
endpoint contacts, peer alignment and canvas area. A candidate with a better
lower-priority score cannot displace one with a better earlier score. This final
comparison does not excuse a production pass-contract error. A placement whose
routes certify only after a detour around a group's reserved title band ranks
like one with an unreadable title: the next bounded candidate is tried, and the
detoured placement is drawn only when that alternative does not certify.

C4 bounds its work per layout, in a fixed number of phases that never
repeat. Its routes are searched once, within 400,000 corridor steps; past them
the layout is refused with `C4_ROUTE_WORK_LIMIT`. The trials of free faces
then search pairs of routes again with the steps that search left; a trial
past them is dropped and never refuses the layout. The routed drawing is then
compacted (`src/basalt/families/c4/compact.ts`): two passes over each axis, each comparing
at most 8,000,000 pairs of drawn items and taking at most 40,000,000 constraint
relaxations, and one more pass over each axis for each of at most 16 caption
seats tried. An axis past either bound keeps the routed drawing on that axis;
compaction never refuses a layout. The compacted drawing is checked once
against the routed one: if it hides a caption or arrowhead the routed drawing
showed, the routed drawing is drawn instead.

A repaired viewport with non-scaling strokes is unverified: keeping the display
size changes the stroke extent in user units. Endpoint checks allow an arrow’s
stroke to meet its declared endpoint’s owned outline; the marker body must stay
outside the filled interior. Repaint equality includes resource geometry,
orientation, stroke units and the composed transform.
