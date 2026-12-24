# Authoring styles

A **style** is a partial description of how diagrams look. Every field is
optional: a style that only sets colors is a palette; a style that sets
stroke character, fills, typography, and a palette is a full look. Styles
apply uniformly to every built-in family. An extension gets the same contract
when its `FamilyDescriptor` advertises native Scene execution (`layout` +
`lowerScene`, exposed as the `scene` capability); discovery reports extensions
without that capability instead of promising style support they cannot render.

Styles compose by **stacking**: `RenderOptions.style` accepts a name, an
inline spec, or an array of either, merged left → right (later fields win,
colors merge per channel; a layer that changes `bg` carries earlier `line`,
`accent`, `muted` and `border` ink it leaves unset onto its page, keeping ink
that still reads at 3:1 and otherwise keeping its place between page and
foreground):

```ts
import { renderMermaidSVG, registerStyle } from 'agentic-mermaid'

// a built-in look
renderMermaidSVG(source, { style: 'hand-drawn' })

// hand-drawn geometry × the dracula Palette
renderMermaidSVG(source, { style: ['hand-drawn', 'dracula'] })

// an inline custom style — no registration needed
renderMermaidSVG(source, {
  style: {
    colors: { bg: '#fffdf7', fg: '#1c1917', accent: '#e11d48' },
    font: 'Caveat',
    stroke: 'jittered',
    roughness: 0.8,
    fill: 'hachure',
  },
})

// register for reuse by canonical kind:name identity
registerStyle({ name: 'look:acme-brand', /* … */ })
renderMermaidSVG(source, { style: ['look:acme-brand', 'palette:nord'] })
```

You never pick a backend. The engine infers the machinery from what the
style asks for: `stroke: 'freehand'` or `fill: 'wash'` engages the hybrid
backend (pressure ribbons, watercolor); `stroke: 'jittered'`, hachure fills,
sketch parameters, or a page backdrop engage rough.js; anything else renders
on the crisp default backend with your palette and font.

## Progressive authoring: Levels 0–4

All five levels use the same `style` option and the same left-to-right merge
law. Moving up never requires a new package or family adapter.

```ts
import { renderMermaidSVG } from 'agentic-mermaid'
import { verifyMermaid } from 'agentic-mermaid/agent'

// Level 0 — preset
renderMermaidSVG(source, { style: 'publication-figure' })

// Level 1 — compose a Look and Palette
renderMermaidSVG(source, { style: ['hand-drawn', 'nord'] })

// Level 2 — reusable ordinary StyleSpec JSON
const palette = { colors: { bg: '#fffdf7', fg: '#211a1a', accent: '#a33b20' } }
renderMermaidSVG(source, { style: palette })

// Level 3 — semantic SceneRole defaults, shared by layout and rendering
const roleStyle = {
  roles: {
    node: { fontSize: 16, fontWeight: 700, paddingX: 28, paddingY: 14,
      cornerRadius: 8, lineWidth: 2, fillColor: '#fff7ed' },
    edge: { fontSize: 12, fontWeight: 600, lineWidth: 2, bendRadius: 10 },
    group: { fontSize: 13, fontWeight: 700, paddingX: 22, paddingY: 20 },
  },
}

// Level 4 — ordered equality bindings plus inspect-only constraints
const policyStyle = {
  ...roleStyle,
  semanticSlots: {
    selected: { fillColor: '#fecdd3', borderColor: '#881337', lineWidth: 4, cue: 'outline' },
  },
  bindings: [
    { channel: 'category', value: 'Pro', slot: 'selected', role: 'pie-slice' },
  ],
  constraints: [
    { kind: 'contrast', action: 'error', minimum: 4.5 },
    { kind: 'accent-area', action: 'warn', maxFraction: 0.25 },
  ],
}
const verification = verifyMermaid(source, { renderOptions: { style: policyStyle } })
// CLI equivalent for a saved record: am verify diagram.mmd --style brand.style.json
```

Role/slot values are defaults. Concrete Mermaid theme/config and element paint
remain authoritative. Bindings never target `emphasis`: family syntax such as
Pie `highlightSlice` owns its target and quantitative geometry. Constraints
inspect the admitted final Scene and return measurable, unmeasurable, or
not-applicable evidence; they never repaint or relayout. Transparent output has
no known host backdrop, so contrast reports unmeasurable rather than inventing
a ratio.

Treemap retains explicit Scene text ink when deriving automatic category fills. Its
shared palette chooses readable, page-visible and distinguishable colors
together, before brand constraints inspect the Scene. Sketch labels that already
read on the selected backend's page-colored halo do not constrain the cell fill.
The actual graphical backend includes host overrides; layout models its nominal
Style backend. Authored fills stay exact.
The shared sketch backend still applies its existing page-halo readability
policy to ink that does not read on that page.
If bounded search cannot satisfy concrete ink/page choices, choose another text
color or an explicit readable fill; the renderer reports that configuration
limit. Unresolved and translucent inks retain their authored values without a
contrast guarantee.

### Host contrast preferences

The renderer takes an explicit Style; it does not read OS preferences. A browser
host can select the existing high-contrast look before rendering:

```ts
const preference = window.matchMedia('(prefers-contrast: more), (forced-colors: active)')
const svg = renderMermaidSVG(source, {
  style: preference.matches ? 'accessible-high-contrast' : undefined,
  security: 'strict',
})
```

The host owns preference-change handling and re-rendering. The SVG keeps its
explicit palette when embedded as an image or exported to PNG/PDF, and identical
source and options still produce identical bytes. Explicit authored paint
remains authoritative; choosing this look is not a universal contrast guarantee.
Check the selected paint with the existing contrast constraints.

The [30 October evaluation](https://github.com/adewale/agentic-mermaid/blob/f2b3fd0ab50af0841175681f87a0b40090b9c9f5/docs/project/upstream-lessons-2026-10-30.md#contrast-preferences)
checked inline SVG and image embedding with Chromium media emulation on Linux.
It does not establish real Windows High Contrast or screen-reader behavior.

### Export and edit a built-in

Built-ins dogfood this same record format. Export one with `getStyle`, validate
or save the returned JSON, then pass it inline; selecting the name and importing
its export are behaviorally equivalent.

```ts
import { getStyle, validateStyleSpec } from 'agentic-mermaid'
const exported = getStyle('publication-figure')!
if (validateStyleSpec(exported).length) throw new Error('invalid exported style')
renderMermaidSVG(source, { style: exported })
```

### Terminal projection

ASCII/Unicode receives the same resolved Style and compiled role face. Family
terminal adapters consume supported semantic projections—the Pie witness turns
an applicable category cue into a no-color marker while keeping
`highlightSlice` authoritative. Terminal output preserves hierarchy, emphasis,
symbols, line patterns, and available color; typography, radius, shared shadow,
and detailed graphical paint produce explicit projection diagnostics rather
than pretending pixel parity.

### Why there is no BrandPack yet

Level 4 is the active ceiling. No external consumer has shown that ordinary
version-controlled StyleSpec files are insufficient for repeated distribution,
exact selection, or installed-resource integrity, so the evidence-gated B4
BrandPack registry is deliberately **not promoted**. Render-time semver ranges,
dependency solving, ambient resource loading, and a second inheritance system
remain absent.

The [reviewed all-family rendering golden](https://raw.githubusercontent.com/adewale/agentic-mermaid/f2b3fd0ab50af0841175681f87a0b40090b9c9f5/src/__tests__/testdata/section-b-brand-evidence.png)
shows one deliberately distinctive sentinel plus three holdout styles; its review record
and honest hard-error baseline live in `eval/section-b-brand-evidence/`.

Every field is optional in a reusable fragment, but the resolved final stack
must make each renderer parameter applicable. `hachureAngle`, `hachureGap`,
and `fillWeight` require `fill: 'hachure'`; `washOpacity` and `washEdge`
require `fill: 'wash'`. Crisp/default rendering does not reinterpret
`fill: 'none'` or `fill: 'solid'`, so those values must be combined with a
field that selects the rough or hybrid backend. Rendering fails with a stable
`Invalid style spec` dependency diagnostic when a final stack would otherwise
change request identity without realizing that customization.

Canonical registered identities say what is being named: `look:hand-drawn`
and `palette:dracula`. Discovery exposes exactly one `kind` (`look` or
`palette`), an explicit `isDefault`, and a stable `inputName`. Stable short
inputs such as `hand-drawn` and `dracula` are descriptor-owned names, not
aliases. Light Tufte is intentionally one full Look with the canonical-only
input `look:tufte`; the ambiguous bare `tufte` input and duplicate
`palette:tufte` are not registered. The distinct `tufte-dark` palette is
unchanged. Use the stable `crisp` input for the default Look; `default` is not
accepted as a Style name.

## The contract you get for free

- **Any Look × any Palette.** Your `colors` are *defaults*: anything the user
  sets via `RenderOptions` colors or Mermaid `themeVariables` wins. The full
  precedence is one line: `defaults < style stack (left→right) <
  themeVariables < explicit color options`.
- **Determinism.** All stochastic artwork is seeded
  `hash(options.seed, stableNodeId, substream)`. Source, resolved options,
  frozen registry/capability/resource snapshots, runtime contract and seed fix
  the bytes. `seed` re-rolls wobble without moving layout. Caller fonts, and
  system fonts loaded for characters no bundled face covers, make PNG
  provenance `host-dependent`; the logical request receipt is not a
  final-byte digest.
- **Semantics survive the graphical pipeline.** Markers, hit geometry and
  strict-security guarantees pass through every backend. SVG retains
  inspectable `class`/`data-*` identity and ARIA; PNG rasterizes the same
  secured geometry and appearance but cannot embed DOM attributes in pixels.
  Text is drawn last, never perturbed, with a page-colored halo (labels stay
  legible on any fill).
- **Crisp is the canonical default.** `style: 'crisp'` (or unset) selects the
  precise default backend.

## Field reference

<!-- BEGIN GENERATED STYLE SPEC FIELDS -->
| Group | Field | Type / values | Meaning |
|---|---|---|---|
| metadata | `formatVersion` | `1` | Persisted wire-format version. Optional on input and normalized to 1 on output. |
| metadata | `$schema` | `string` | Optional JSON Schema pointer for file-backed styles; ignored while rendering. |
| metadata | `name` | `string` | Canonical look:name or palette:name identity; required only when registering a style. |
| metadata | `blurb` | `string` | Short human-readable description used by discovery surfaces. |
| palette | `colors` | object: `bg`, `fg`, `line`, `accent`, `muted`, `surface`, `border` | Partial palette of safe, non-fetching CSS color tokens. |
| typography | `font` | `string` | Safe, non-fetching CSS font family or stack; the rendering environment supplies the font face. |
| roles | `roles` | object: partial records keyed by exact-style `SceneRole` | Partial semantic SceneRole defaults. Family-authored styling remains authoritative. |
| policy | `semanticSlots` | `Record<string, RoleStyleSpec>` | Named brand-neutral role-style slots selected by semantic bindings. |
| policy | `bindings` | `SemanticBinding[]` | Ordered equality bindings from authored/domain meaning to semantic slots. |
| policy | `constraints` | `BrandConstraint[]` | Closed inspect-only brand constraints with warn or error actions. |
| stroke | `stroke` | `crisp` \| `jittered` \| `freehand` | Stroke treatment; crisp is the default renderer. |
| stroke | `roughness` | `number`; minimum 0; maximum 10 | Rough.js stroke irregularity. |
| stroke | `bowing` | `number`; minimum 0; maximum 10 | Rough.js line bowing. |
| stroke | `passes` | `integer`; minimum 1; maximum 8 | Number of sketch strokes; 1 is single-pass and 2 is the usual double stroke. |
| stroke | `strokeWidth` | `number`; greater than 0; maximum 20 | Base stroke width in SVG user units. |
| fill | `fill` | `none` \| `hachure` \| `solid` \| `wash` | Fill policy for rough/hybrid rendering; none and solid require a final stack that activates one of those backends. |
| fill | `hachureAngle` | `number`; minimum -360; maximum 360 | Hachure line angle in degrees; requires fill hachure in the final stack. |
| fill | `hachureGap` | `number`; greater than 0; maximum 100 | Gap between hachure lines; requires fill hachure in the final stack. |
| fill | `fillWeight` | `number`; greater than 0; maximum 20 | Hachure line weight; requires fill hachure in the final stack. |
| fill | `washOpacity` | `number`; minimum 0; maximum 1 | Watercolor glaze opacity; requires fill wash in the final stack. |
| fill | `washEdge` | `number`; minimum 0; maximum 1 | Watercolor edge-darkening opacity; requires fill wash in the final stack. |
| page | `backdrop` | `plain` \| `paper-ruled` \| `grid` | Flat page furniture drawn behind the diagram. |
| advisory | `intent` | `premium` \| `draft` \| `lofi` | Advisory intent metadata for pickers and quality tooling. |
| advisory | `mono` | `boolean` | Advisory monochrome contract: express tone through shading and weight. |
<!-- END GENERATED STYLE SPEC FIELDS -->

The field table is generated from the same descriptors that define the
TypeScript type, runtime validator, and published JSON Schema. SVG declares a
style's `font`; PNG resolves verified bundled faces plus caller-supplied
`fontDirs` and then uses its documented fallback. See
[Fonts in custom styles](./custom-fonts.md).

JSON style records are first-class: `validateStyleSpec(json)` returns a list
of problems (`[]` means the value is structurally admissible as a fragment;
final-stack applicability is checked during resolution). Renderer-consumed
fields are declarative-only and cannot carry markup, scripts, or fetching URLs,
so validated records are safe to load from files and prompts and compatible with
`security: 'strict'`.
`$schema` is ignored metadata and may, intentionally, be a schema URL.

For file-backed styles, use the schema at
[`docs/schemas/style-spec.schema.json`](./schemas/style-spec.schema.json), also
published as `agentic-mermaid/style-spec.schema.json`. The
[`custom style cookbook`](./custom-style-cookbook.md) has complete JSON files,
screenshots, and CLI commands. For font resolution across SVG, PNG, browser,
and MCP surfaces, see [Fonts in custom styles](./custom-fonts.md).

JSON Schema provides editor discovery plus all structurally expressible type,
enum, and numeric constraints. Runtime `validateStyleSpec` is the normative
admission boundary and additionally enforces the recursive safe-color grammar;
the generated schema marks those leaves with
`x-agentic-mermaid-runtime-validator: safeCssColor` instead of pretending a
portable regular expression can validate nested CSS color functions.

Only a genuinely **new capability** (a new fill algorithm, compositor, or
layout-aware dialect) justifies code. Trusted hosts can implement and register
a namespaced `StyleBackend`; selection is an in-process `HostBackendPolicy`,
not serializable Style data or a CLI/MCP/editor field. Keep the determinism rule
(seed in, bytes out). Backends never dispatch on diagram family — they see
semantic Scene parts and paint channels. Existing `SceneNode` and `*Mark` type
names refer to those parts; see the [shared vocabulary](./api.md#vocabulary).
A registered backend also declares
feature/operation-level `PrimitiveCapabilityClaim`s for every core Scene
primitive; registration rejects empty, duplicate, or cross-target claims so an
extension cannot imply support it has not described. Registration then executes
a frozen document fixture plus one exact witness for each declared built-in
core Scene primitive/feature/operation claim. It rejects a backend that varies
identical `drawNode`/`render` calls, emits unsafe or malformed SVG, drops the
document sentinels, or fails any claim-keyed witness. Namespaced extension claims
with no core witness remain explicitly `unverified-extension`.
`runBackendConformance` exposes the immutable report and
`knownBackendDescriptors()` retains it for discovery. The
built-in backends pass the same kit in this repository's tests, on the source
and on the built package, so rendering with them does not run it; reading a
built-in descriptor's `conformance` does, once.

Host backends must opt into both the versioned core lifecycle and Scene wire
contract explicitly; no built-in compatibility default is borrowed by
`registerBackend`:

```ts
registerBackend(backend, {
  version: '1.0.0',
  compatibility: { core: '^0.6.0', scene: '^2.0.0' },
  provenance: { owner: 'acme-diagrams', source: 'application-startup' },
})
```

The host validates this identity and both ranges before executing any
conformance witness. Every external `FamilyDescriptor` declares a compatible
`core` range; one that provides `lowerScene` must additionally include
`scene: '^2.0.0'` in `identity.compatibility`. A family that remains
source-only or uses the direct-SVG extension fallback does not consume Scene.

Every external family supplies one bounded canonical `example`.
`registerFamily` stages the immutable descriptor and runs every declared
native capability twice through the canonical parse/serialize, layout, strict
SVG, portable PNG pre-raster, terminal, Scene and verification paths. It rolls
the candidate back if a hook throws, changes output between runs, mutates the
registry reentrantly, emits an invalid raster envelope, or fails to witness a
positive Scene role/primitive declaration. `getFamilyConformanceReport`
exposes the complete immutable evidence. The bounded `am capabilities --json`
discovery projection keeps every declared state, status, and diagnostic but
omits stable witness identifiers; a declaration without a passed witness is
never projected as `native`.

Each admission report is deliberately bounded. Backend admission directly proves SVG behavior
for the named document and exact core claim witnesses; it does not certify a
namespaced extension claim or family-scale visual, bounds, hit-testing, and
performance behavior. Extension authors still need those tests for what they
advertise. PNG is not a second backend conformance target: it inherits the
admitted secured SVG through canonical rasterizers, whose own parity and
color-profile suites are separate.

## The quality rubric — what makes a style GOOD

The mechanics above are the easy part. Across the built-in catalog, the
difference between a cheap style and a premium one was never the wiring —
always the judgement:

1. **Source it.** Start from real references (photos, the actual product),
   not memory. Name the reference in your blurb. Naive-from-memory looks cheap.
2. **Premium defaults.** No pure `#000`/`#fff` — warm or desaturated neutrals.
   A real typeface, not a bare fallback. Refined line weights. ONE accent per
   figure unless the aesthetic is intrinsically polychrome.
3. **Monochrome discipline** (`mono: true`): tone comes from hatch density and
   line weight, never from extra hues. And don't shade a region people write
   inside — hand-drawn boxes stay open (`fill: 'none'`).
4. **Legibility gates.** Text must clear WCAG 4.5:1 against the page the halo
   reveals; non-text strokes 3:1. Hairline + serif styles collapse at
   thumbnail size — declare `intent` honestly and test small.
5. **Diagram-fit, not illustration-fit.** Outline + flat fill beats texture +
   depth; edges are first-class; the style must read at a glance from stroke +
   palette alone.
6. **Fidelity, not caricature.** Capture the 2–3 signatures that make the
   reference recognisable and stop. Judge the result against its declared
   `intent` — a lo-fi mock that looks polished has failed, exactly like a
   premium style that looks cheap.

Worked example (the clearest lesson from the prototype): "Making Software"
*before* — pure black on white, generic serif, blue everywhere — read as
cheap. *After* — warm neutrals (`#fafaf9`/`#0c0a09`), Fraunces, hairlines,
rounded corners, one blue accent — read as premium. Same mechanics, different
judgement.

## Verify before you ship

```bash
bun run style:audit                         # Style + Palette contract across families
bun test src/__tests__/styled-output.test.ts --timeout 30000   # determinism + goldens + composition
bun test src/__tests__/scene-fidelity.test.ts  # semantic/backend agreement
```

Then render your style across every registered diagram family and *look at it small*
— the optional research poster/contact-sheet harness in `scripts/sketch-prototype/` is the
visual-review surface. A style ships when it is distinctive at a glance,
legible at cell size, and honest to its intent.
