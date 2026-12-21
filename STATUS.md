# Basalt writer lane

Branch `basalt/writer`; worktree `/workspace/basalt-lanes/writer`.
Base `47421838b`; shared slab identity-table helper root `346d94c07` cherry-picked
as `9439cbb38`. Owns `src/basalt/svg/` and `src/__tests__/basalt-writer.test.ts`.
Plan contract and commit protocol: `docs/project/basalt-backend-plan.md` §§3, 8.3.

2026-12-21T11:26Z | `d278911674b4092cb94c0bb88917df0fb9812748` pushed | PASS 4 focused tests/808 assertions, final core typecheck, focused lint, diff check | FAIL none | G1–G8 not run | Next: independent root review; pause all CPU work for the browser baseline window. Integrate this code-only commit after the root helper, excluding lane STATUS commits.

Actual `lowerPacketDrawing` feeds a recording DrawingFactory. Supported rects,
prepared text and packet owner groups are retained as typed tokens, then group
ownership is resolved before flattening. Unsupported primitives/presentation
are refused. Candidate SVG is emitted directly from slab primitives and closed
typed payloads. Separate tests use existing Scene leaf writers as byte oracles
over real official packet sources with default and styled options.

Text uses the actual retained immutable PixelTextBlocks: wrapping cannot be
reconstructed from their lost maxWidth. The dense readonly roster is a view of
these genuine existing preparations, not a new measurement engine. Ownership
brands do not establish request execution/profile provenance.

Rectangle observations retain exact post-format coordinates, dimensions,
radii, numeric stroke width and paint strings in a detached observation. Text
observations retain only root anchors/typography: descendant glyph positions,
advances and complete paint certification are explicitly unverified.

The wrong-table same-index case (slab owner A index 0, supplied table B index 0)
failed its regression without the new association guard and passed with it.
Slab ownership is checked before snapshotting the list.

Remaining: document shell, CSS and font resources, color resolution,
accessibility injection, resource namespaces, complete text observations and
whole-document/family qualification. No renderer routing changed; no family
cutover or speed improvement is claimed.

Commands: prepend `/workspace/basalt-tools/node_modules/@oven/bun-linux-x64/bin`
to PATH; `bun test src/__tests__/basalt-writer.test.ts`; `bun run typecheck:core`;
`node_modules/.bin/biome lint src/basalt/svg src/__tests__/basalt-writer.test.ts`.

2026-12-21T12:01Z | `220ed5957032bec917580ee89096385585cc1ab7` pushed | PASS 45 tests across writer/direct-scene-validation/crisp-drawing, final core typecheck, focused lint, diff check | FAIL none | G1–G8 not run | Next: independent root review/integration of this code-only commit; final public finishing and complete glyph observations remain.

Before this checkpoint, verified integration `2dd0614e8` was merged into this
lane, retaining STATUS only here. Source changes include the approved optional
common-document recipe hook in `scene/drawing.ts` + `shared/scene-document.ts`,
and the packet field-group hook in `packet/renderer.ts`. Existing factories
keep their previous path. Basalt no longer constructs discarded shell/group
strings during capture. Closed recipes compile through existing legitimate
theme/font builders, with canonical root order and exact field-group metadata,
indentation, backdrop and closing tag.

All actual official packet examples match current DefaultBackend bytes before
graphical finishing. Font stacks/live variables/optional imports, transparency,
shadows/backdrops, title bands, descending partial fields, Unicode and wrapping
also match drawDirect bytes. Header observations retain post-format numbers
(for example a raw layout height 550.5999999999999 writes as 550.6, exactly as
today). No raw SVG/CSS header/footer operand is accepted.

Still outside this boundary: final color resolution, accessibility injection,
namespaces, viewport repairs, CSS scoping, compaction and final security policy.
Prepared text observations still do not prove descendant glyph geometry.
No public routing/cutover changed and no timing improvement is claimed.

2026-12-21T12:27Z | `aecb090bb2165ae5f554923722b7d06500fa3c71` pushed | PASS final core typecheck, focused lint/diff, affected helper suites (488 tests), expanded writer suite (8 tests/1881 assertions) | FAIL none | G1–G8 not run | Next: root review and independent combined checks; viewport/glyph containment and paint/security qualification remain unverified.

Typed final packet construction now writes common resolved paints/root CSS,
known resource namespaces, request accessibility, numeric attributes, existing
incremental style hash/scoped CSS and protected-region compaction at construction
time. It does not call a completed-SVG finishing walk. All real packet public
outputs match, including scoped/prefixed/compact/styled cases. Prior font,
resource and accessibility scenarios match across fresh and already-prefixed
resource names and compact modes. Semantic strings resembling CSS/URLs remain
authored data.

Preserved current namespace behavior: changing a non-CDATA stylesheet resource
URL decodes XML references and escapes the whole CSS range with escapeAttr
before scope hashing/scoping. This includes newline/quote encoding; it is not
silently normalized or fixed as an unrelated behavior change.

Approved shared edits: `theme.ts` common root-style/palette helpers,
`svg-style-scope.ts` incremental existing hash reused by the legacy wrapper,
`multiline-utils.ts` explicit optional prepared emission observer. Existing
default helper suites retain their behavior. Emission records report actual
written root/line/fragment/shaped positions and fitted advances, tested against
independently parsed output attributes for plain/wrapped/styled/tracked/RTL
text and all anchors.

These emission facts are NOT an independent glyph/ink containment or paint
proof. The experimental final result always marks viewport coverage unverified;
it does not copy an old certificate, claim a strict/offline/security pass,
select public rendering, repair a viewport without evidence or cut over a family.
No compiler or other CPU work is currently running on this lane.

2026-12-21T12:52Z | `4c5c4473a` pushed | PASS final core typecheck, 9 writer tests/2008 assertions, focused lint/diff | FAIL none | G1–G8 not run | Next: certify lane consumes authentic final output facts for bounded rectangle checks; root reviews producer join. Compiler slot released.

The packet emitter now authenticates exact frozen output objects through
`isConstructedPacketSvg`; clones, inherited wrappers and substituted contexts
cannot acquire that association. `emission` binds source and written geometry
identity/revision, source palette, actual root/scoped CSS/resource context,
fixed-unrepaired viewport relation, optional written backdrop, and actual leaf
occurrence order and ancestor groups.

Observed versus source is explicit: `diagnosticIdentity` and `declaredOwner`
are source diagnostic/ownership data, while `publicIdentity` exists only when
its DOM attributes were actually emitted. `ancestors` follows the actual field
wrapper append; post-format `numbers` and resolved `paint` remain written-value
observations. The source palette is not promoted to computed paint. Absent own
transform/opacity/display/visibility/paint-order attributes do not assert CSS
visibility or effective paint order; the closed common template and actual
shadow/import flags let a bounded checker retain unknown cases explicitly.

The independent XML test verifies these distinctions and emitted ordering,
including a rectangle with no public identity but its retained `:box` diagnostic
name, and rejects same-index/wrong-context/forged-output substitutions. No old
certificate is copied; whole glyph/ink/paint/viewport/security coverage is still
unverified. No public routing or cutover changed.

2026-12-21T13:08Z | `24791634e` typography + `913d7c640` node writer pushed | PASS focused 181 tests/3252 assertions, 7-file lint, diff check | FAIL none remaining | NOT RUN canonical core (queued after route), G1–G8 | Next: run serialized core compiler, then root independent source/default byte review. No CPU checks active.

The isolated typography fact commit gives certify `emission.fontFamily`, the
exact common style-builder argument (not installed/computed-face proof), and
`WrittenLeafOperation.typography`, actual emitted font-family (when explicit),
font-size/weight/letter-spacing strings. It was independently integrated by root.

The graph checkpoint records the SAME `renderNode` subproducer called by
`lowerGraphDrawing`. Its optional `graphNodeGroup` hook receives closed semantic
fields before wrapper serialization; it constructs no discarded fallback string.
The still-public fallback allocates no recipe. `graphDrawingAppearance` keeps
font/style/state appearance selection identical in both consumers. Candidate
emits slab-backed rect/prepared-text leaves and typed wrapper directly, preserving
node data-id versus node:/node-shape:/node-label: diagnostics, declared owner,
classes, display label, semantic shape, safe inert href and child order.

The exact Scene number-or-px parser moved to `shared/css-pixel-length.ts` and is
reused without broad CSS evaluation; original Scene grammar/trim/custom-var/range
diagnostics stay unchanged. Leaf numeric trailing-dot admission remains accepted.
Graph canonical dash patterns and actual post-format numeric widths are recorded.

Evidence commands: `bun test src/__tests__/{basalt-writer,direct-scene-validation,
crisp-drawing,renderer,renderer-css-classes,renderer-security}.test.ts` (explicit
file list in actual invocation); `biome lint` on seven changed source/test files;
`git diff --check`. Public oracle comparisons cover eight real flowchart and
eight state fixtures plus concrete styled px/dash/rounded/wrapped/protected text,
metadata, safe href, strict interaction omission and alternate-font cases.
An attempted retained-output test mutation initially hit a genuine frozen
positioned node; the test now records a mutable copied input then mutates it,
verifying captured output remains unchanged. Final 181 tests all pass.

This serves rectangular/rounded graph NODE SUBTREES only. Nonrectangular/compound
shapes, media, opaque groups, unsafe paints/links refuse rather than disappear.
Graph shell/group surfaces/connectors/resources/full finishing remain unimplemented;
this is no family cutover, complete glyph/CSS/paint/viewport certificate, timing
result or G7 claim. The per-node recorder is not yet a shared whole-graph list.

2026-12-21T13:12Z | `6f8f4c992` pushed | PASS isolated test type correction/diffcheck; root independent focused121tests3870assertions and owning111tests2895assertions | FAIL root core TS2345 (fixed test-only complete inert Paint argument) | NOT RUN root queued canonical rerun | Next: root integrates fix+curve-control role then compiles; writer starts approved connector producer changes without lane compiler. No CPU work active.

2026-12-21T13:22Z | `e4733e4fc` pushed (isolated packet cert dependency) | PASS 9 packet tests/2035 assertions, 4-file lint/diff | FAIL none remaining | NOT RUN canonical (root owns) | Next: certify consumes explicit field-label obligation; resume unstaged connector byte differential. Root curve-control62b4401c8 cherry-picked asb3853df6c.

PacketFieldGroupRecipe now identifies labelChild by actual producer token and
labelObligation only for nonblank raw field.label. Recorder requires exactly one
matching prepared-text child and maps it to labelOperation. Final authenticated
occurrence attaches source id/frame:'document' plus available band from actual
formatted final viewport. Bit/title/blank labels are not inferred obligations;
source declaration does not constitute glyph/ink or containment proof. Existing
packet bytes remain unchanged. A staging helper accidentally truncated only the
uncommitted test working file; restored saved committed baseline, reapplied intended
packet assertions and reran actual nine tests. An initial name filter ran zero tests
and is not reported as validation. Pending connector source files are excluded.

2026-12-21T13:26Z | `116d9b6f9` pushed | PASS 291 tests/5646 assertions in7owningsuites, six-file lint, diffcheck | FAIL none remaining | NOT RUN canonical core/repo and656fullpublicbyteproof (root owns combined queue), G1–G8 | Next: root independent source review+combined validation; source frozen, no CPU active.

Connector producer/writer: shared actual marker resources/backoffs and actual
final graph.edges loop retain <2-point skip, pair counting, source spelling,
authored edge ID collision selection and companion-label lookup. The optional
typed marker/connector hook avoids discarded defs strings and uses closed
semantic fields, not raw SVG/CSS/attrs. Default path allocates no typed semantic
closure or command recipe. Rounded/cubic producers retain their existing L/Q/C
controls only for the selected consumer at creation, not from d/samples.

Owned commands reference detached slab points: endpoints role route, off-curve
controls role curve-control. No PathColumns pretend controls are polyline vertices.
Candidate independently writes exact path punctuation/numeric spellings, polyline
leaves, current marker polygon/circle/cross compound-lines, palette-resolved attrs,
fixed/custom/backed-off definitions and namespaced IDs/URLs. Invisible operations
retain source occurrence but expose written:false, no public DOM identity/route/ink.

Validation command explicitly listed seven tests: basalt-writer, renderer,
direct-scene-validation, crisp-drawing, arrowhead-terminal-clearance,
flowchart-marker-raster, class-layout-backends. Writer itself is14tests2745assertions.
Independent public byte oracle compares connector elements and marker-def spans
from eight real flowchart + eight state fixtures, plus supported per-edge cubic
metadata/animation, real requested rounded bends, marker kinds/colors/rgb/px/fixed
widths, real diamond/circle/stadium backoffs, prefixes, compact/shadow, repeated
pairs and node/edge ID collisions, invisible occurrences and protected labels.

Initial false-negative oracle extraction used next-tag position in compact XML;
fixed actual opening position. Initial bend/config coverage selected zero bends
and an ineffective global curve config; corrected to actual role bend and modeled
per-edge metadata. Actual compact shadow indentation mismatch fixed in emitter.
Final focused/owning checks all pass. Canonical compiler is intentionally deferred
to root's combined source, avoiding duplicate concurrent compiler work.

This is connector LEAVES plus typed marker definitions. Visual companion labels
must be explicitly excluded; a request for their output refuses until a typed
pill/text hook exists. No complete visual edge/graph document, marker/curve ink,
glyph/CSS visibility, viewport/security certificate, public selection or cutover.
The existing source projection still computes old d/sampled metadata; candidate
never reads it. No timing result, speed or G7 claim. Wait for root review before
new implementation.

2026-12-21T13:43Z | `6e6ad26a6` pushed | PASS292tests5985assertions/7owningsuites, finalwriter15tests3084assertions, six-file lint/diff | FAIL none remaining | NOT RUN canonical core/repo/full656defaultbytes (root owns afterroute slot), G1–G8 | Next: root independent review+combined validation. Source frozen, no CPU active.

The selected connector path now chooses numeric commands before serialization:
roundedConnectorCommands and graph cubic controls contain no d formatting or
flattening. Actual legacy projection consumers call compatibility serialization
and sampling with unchanged controls/derivative contour math. Selected typed
marker resource/backoff path uses only exact endpoint anchors plus derivative
contours, never presenting its two-point proxy as full curve/stroke geometry.
Default marker/layout projection remains complete. Obsolete retainCommands
flag/projection commands retention is removed; new writer alone formats typed d.

Actual companion label pass now uses the existing returned edgeSceneIds, label
truthiness and order after all connectors. A selected-only map carries the exact
connector token into its later label recipe. Owned recorder private WeakMap joins
that token to the current operation, not index0, string prefix or inferred ID.
Halo/pill rectangles and genuine already-wrapped PixelTextBlocks use the same slab,
identity roster and snapshot. Candidate emits typed wrapper, leaves, indentation,
resolved paints and protected text compaction directly. labelGroup ownership and
connectorPublicId remain source declarations; actual edge-label wrapper emits
neither data-id nor data-role. The independent byte oracle caught and corrected
that mistaken initial role assumption. No ownership is inferred from absent DOM IDs.

Checks: bun test basalt-writer, renderer, direct-scene-validation, crisp-drawing,
arrowhead-terminal-clearance, flowchart-marker-raster, class-layout-backends:
292 passed/5985 assertions. Final focused writer after avoiding a duplicate slab
snapshot passed15/3084. Six changed source/test files linted; diffcheck passed.
Actual public label group/connector/defs bytes match over8realflowchart+8state
fixtures plus rich/wrapped/Unicode/RTL/protected text, authored edge ID differences
and collision, rounded/cubic/thick/invisible-with-label, font/style/compact/shadow/
idPrefix cases. Old visual-label refusal expectation replaced by actual bytes.

This completes selected visual edge COMPONENTS, not a whole graph document.
No default output selection/cutover, marker/curve/glyph ink, computed CSS visibility,
viewport or output-security certificate is claimed. No inherited old certification,
performance timing, speed/G7 or complete single-writer claim. Wait root review.

2026-12-21T14:33Z | `1f256c7fd` hourly WIP pushed14:32:55 | PASS focused18tests3204assertions/lint/diff | FAIL finalcoreTS2322 headerpaint optional→required (local checked fix applied, not yet rerun) | NOT RUN broader owning/currentfull656proof | Next: actual emitted tape/typed surface facts, then stable combined checks; root/route own canonical slot. Complete admitted backend/fixed-viewport byte comparisons pass, but no family/certification/cutover qualification. Opaque handles now index one flat pending registry; no recursive recipe tree retained. Missing unified output occurrence/ancestor tape and typed surface operands are explicit work remaining. No compiler active in writer.

2026-12-21T14:43Z | `fc9398663` tape +`4cd0873dc` finaldocument facts pushed | PASS owning296tests6266assertions for tape; currentfocused19tests3520assertions/lint/diff | FAIL priorheaderPaintTS2322 fixed bycheckedrequiredfields, finalcanonicalnotyet rerun | NOT RUN currentcore/repo/full656proof (route/root own queue) | Next: combined integration checks before quietFidelity; certify consumes authentic finaldocument context/tape. No writerCPUworkactive. Actual append-loop tape binds source/observed tuples and immutable ancestor chain, typedpostformat line/top-band operands; final-only emission.document binds root/scopedCSS/fonttemplate/shadow/import and actual ownattributeabsence. Backend has no finalcontext. Restored standalonevisualLabels-only optionadmission and dedicateddocumentWeakSet (inheritedevents rejected). No computedfont/CSS/ink/viewport/security/G3/family/cutover/timing claim. First tape push auth failed inlane; root scopedretry succeeded, finalfacts push fromintegrationcwd succeeded withno checkout/credentialinspection. Source checkpoints are coherent; STATUS stays lane-only.

2026-12-21T14:48Z | `c5e9b0d05` test-only fix pushed | PASS diffcheck; root905focused/direct896comparison reportedgreen | FAIL rootcore two noUncheckedIndexedAccess assertions (exactequal comparisons reversed here, fixed) | NOT RUN lanecompiler (root owns rerun), public656 stillcollecting | Next: root cherry-picks after comparisons; await ellipsecoreownership. Runtime source/evidence unchanged, no writerCPUworkactive.

2026-12-21T14:52Z | `e3e9a9f7c` core consumer prerequisite pushed | PASS14slabtests13426assertions/diff | FAIL none observed | NOT RUN canonical (root occupies), ellipsewriter integration/performance/certification | Next: actual circle/ellipse/polygon +boundedtwo-circle producer consumer. Exact cx/cy/rx/ry Float64 storage/log/snapshot validates owner/unit/radii/finitebounds; index appends newkind after existingorder. Independent row/transaction/brutebounds models extended. shape-vertex spans remain non-route for replacePathPoints. No shared source beyond approvedgeometry/slab/index/tests/glossary; no G3/G7/cutover claim.

2026-12-21T15:01Z | `3d6b0d818` source-only numericconsumer WIP pushed | PASS none claimed for draft | FAIL unknown untilchecks | NOT RUN rendering/tests/compiler/lint/diff while quietcollectionactive | Next afterrootrelease: focusedstore/writer+owningchecks, coordinatedcanonical, fixconcretefailures beforeintegration. e3core14tests13426assertions passedbeforepause only. Draftusesexactellipseoperands andowner/active shapevertices; boundedtwo-circlechildren preservepaint/order/firstDOMhooks; sourceSolidFill/statusseparatefromDOM. No CPUjobsactive, noG3/G7/fullfamily/cutover/performanceclaim. Keepcore+consumerlaneunqualifieduntilverification.

2026-12-21T15:12Z | `f6cefabb5` numericverification pushed | PASS311owningtests20369assertions/seven-filelint/diff; all136officialflowchart/state inputs:101admitted101backend/direct/publicexact,35explicitrefused,0repairs/0failures | FAIL none observed | NOT RUN lanecanonical (root combinedqueue) | Next: approved subroutine3piece consumer inownedSVG, preserving sourcecompound grouping across leaf/surface facts. e3core+3dconsumer nowfunctionallyverified ondeclaredsubset, notG3/G7/fullfamily/cutover/performancequalified. No CPUjobsactive.

2026-12-21T15:21Z | `16d32ade0` subroutine pushed | PASS writer21/4188assertions; all136officialgraph inputs103admitted103backend/direct/publicexact,33refused,0repairs/failures; three-filebiomelint/diff | FAIL sandbox8-fileowningbatch251pass/1upstreamchildEPERM; exactfailedcase passes1/144 unsandboxed | NOT RUN lanecanonical (rootcombinedslot); biomecheckformat/importdiagnostics notrewritten | Next: separate approved actualmarkerdefinition/bindingfacts, coordinateAPIwithcertify. Actualsubroutineonly rect/rail/rail preservesmixedleaf/surfaceorder/paint/firstDOMhooks/sourcecompoundcustody; partial-borderboxesstillrefuse. NoCPUjobsactive, no G3/G7/fullfamily/cutover/performanceclaim.

2026-12-21T15:28Z | `6c2ecc7a9` markerfacts pushed | PASS84owningtests17199assertions atrepo30000mstimeout, XMLreadback ofactualdefs/URLrowbindings/default+fixedunits/localoperands/resolvedpaint/roundedrefs/absence/immutability; two-filebiomelint/diff | FAIL earlierdefault5000ms whole136corpuscasetimeout duringconcurrentchecks, fixedbyrepocanonicaltimeout (no expectation weakened) | NOT RUN lanecore/repo (rootcombinedqueue) | Next: certifier consumespushedactualfinalmarkerfacts; parentindependentintegrationreview. SourceonlyownedSVG+writer test; rowsremainmarker-local, declaredShapeissourceselectoronly. No markerplacementmath/certification/worldslab/defaultcutover/performanceclaim. NoCPUjobsactive.

2026-12-21T15:38Z | `55080a20a` verticalcylinder checkpoint | PASS23writertests16838assertions; all136officialgraph inputs107admitted107backend/direct/publicexact,29refused,0repairs/failures; three-filebiomelint/diff | FAIL noneobserved | NOT RUN lanecanonical (rootcombinedqueue) | Next: approvedofficialdoc numeric pre-serialization hook inshape-outline/renderer/drawing plusownedSVG/tests/glossary. Exactfive-childcap/body/rails/cap preservesarithmetic,paint/order/first-onlyDOMhooks; h-cyl/lin-cyl andothercompoundsstillrefuse. NoCPUjobsactive; noG3/G7/family/cutover/performanceclaim.

2026-12-21T15:46Z | `d866658a9` officialDocument checkpoint | PASS148owningtests17481assertions +4affectedv11tests615assertions; all136officialgraph inputs108admitted108backend/direct/publicexact,28refused,0repairs/failures; six-filebiomelint/diff | FAIL noneobserved | NOT RUN lanecanonical/frozenoriginal656defaultproof (rootcombinedqueue) | Next: parentindependentreview/typecheck/defaultbyteproof; ordinaryscopedreviewfixesonlyuntilnewunitassigned. Sourcehelperhasoneoperandauthority, legacyrawtemplate/defaultdashpreserved; selectedbranchbuildsno d/Scene/samples. Actualformattedfixedcommandfactsretainfivevertices/twocontrols, nopolylineprimitive/broadphase/inkproof; otherpathshapesstillrefuse. NoCPUjobsactive; noG3/G7/family/cutover/performanceclaim.

2026-12-21T15:54Z | `44612505b` isolatedDocumenttypefix +`d4226b43a` decoratedRect checkpoint | PASSfullwriter25/17172assertions, finaldecorated/refusal2/198, priorDocumenttarget1/137; all136officialgraph inputs111admitted111backend/direct/publicexact,25refused,0repairs/failures; two-filebiomelint/diff | FAIL parentcoretwoDocumentstrict-types fixedin446 bycapturedvalidatedowner+missing-coordinateguard, pendingrootrerun | NOT RUN lanecanonical (rootcombinedqueue) | Next: parentreview/proof; sendexactstate-note wrapper/leader/source-vs-DOMidentitycontractbeforesharededit. Closeddiv/lin/winsemanticownersonly, ruleorder/paint/firsthooks preserved; othercompoundsrefuse. NoCPUjobsactive; noG3/G7/family/cutover/performanceclaim.

2026-12-21T18:35Z | Native same-slab ordinary-rectangle document checkpoint: source `4774605d5`, static repair `81ae3e0c4`, actual public input qualification `c46303bb7`; all pushed. The entry authenticates the original RouteStorage and identity table, borrows its exact readonly column objects without a source snapshot, preflights the whole closed roster, preserves semantic owners and original body handles, internally prepares the genuine request title, and publishes title/paint/final output in one outer journal. Source revisions, table association and captured metadata are checked before/after actual emission. Mutation, owner growth and value-restoring rollback stale retained records. Legacy and packet snapshot behavior is unchanged.

PASS: `bun test --timeout 30000 src/__tests__/basalt-writer.test.ts src/__tests__/basalt-graph-certify.test.ts src/__tests__/lean-shapes.test.ts` — 91 tests/23,779 assertions; focused native/default-radius 11 tests/208 assertions; earlier outline-authority 43 tests/379 assertions. Nine source/test files Biome lint and diff check passed before behavior commit; final metadata/test pair lint and diff check passed afterward. Root independently reported 133 affected tests/24,132 assertions green before the isolated static repair. Canonical core/repo are root-owned and the repair rerun is NOT RUN in this lane.

PASS: actual frozen `9dd3e47360a3a96c0c10aabb943b342bb650a5bb` backend and public final functions versus clean candidate `c46303bb7cfe5b9f54251cb2511c8d6f3675e14b`: 56/56 backend bytes, 56/56 final bytes and 56/56 original-column joins. Seven genuine source cases × four appearance/options sets × default/custom active measurement include empty/title-only, flat rectangles, genuine empty State, multiline/widened/accessibility titles, protected text, classes/hrefs, px radii/dashes, font/shadow/prefix/compaction/strict/transparency and fractional 13.14159 padding. This is forced-cold writer functional evidence: actual current resolved family positioning runs under `withPerformanceExperiments(PERFORMANCE_EXPERIMENTS.filter(name => name !== 'position-cache'), capture)` during producer capture; it does not qualify default/warm-cache reuse; the candidate consumes that producer input, not legacy positioned output. Actual origin and final-canvas consumers run before the native writer. Before/after clean source guards bind both exact revisions.

Evidence outside Git: `/workspace/basalt-artifacts/writer/native-frozen-proof.ts`, `native-frozen-proof.log`, `native-frozen-report.json`; report SHA256 `de2d1a65329b013db77a855247741a38aff948953f80cb5776f905b4ab858aaa`, runner SHA256 `51da240c04661e7c3f0901b33c2ef772819e7bf55e335a13dc44bbc57e520d37`. Initial raw-layout proof FAILED 12 of 56 sub-eight-padding cases because direct family invocation skipped the genuine public paint-margin reservation; retained as `native-frozen-initial-raw-layout-report.json`. Corrected ledger retains all 14 sub-eight cases as explicitly refused/unverified with no geometry/identity writes when supplied request and captured public layout setup disagree; these were not silently removed. A first corrected proof attempt hit the legitimate warm position cache and lacked fresh producer observations; the final runner disables that existing experiment during capture and requires actual observation.

PASS additional default-cache control: six independent fresh processes, no experiment override, capture the genuine first producer input for empty/titled/singleton × backend/final. All 6/6 match actual frozen bytes and preserve original columns, with clean before/after source guards at STATUS-only `67c28b122` (runtime `c46303bb7`) and frozen9dd. `/workspace/basalt-artifacts/writer/native-default-cache-control.ts` and `native-default-cache-report.json` retain exact process/source/byte hashes. Report SHA256 `4ec34c62b8840f819331a79c2878a6137f92a33d825236889d18b0b32adf54ff`; runner SHA256 `afedf0f302ec243341e4932aa52611e50f9f2bec919a698594f43e91db600736`. These are default-cache first-input functional controls, not warm-cache or direct-cache qualification.

Limits: only empty or flat unconnected ordinary rectangles and genuine title are admitted. Rounded nodes, edges, groups, notes, media and other node shapes refuse before publication. Fixed/unrepaired viewport and glyph/paint coverage remain unverified. Supplied title request authenticity does not attest prior-layout measurement pairing; the future joined constructor must bind that execution. Full sequential stages 1–19/G1, default selection/family cutover, viewport repair, G3/G7 and performance claims are NOT RUN/unclaimed. Next: root independent source/typecheck review; ordinary demonstrated boundary fixes only. No lane CPU jobs remain active.

2026-12-21T18:56Z | Observer-free paired direct request constructor: shared source extraction `e4e353ca7`, scalar helper typing `807b3b590`, behavior `7f4d4ff91`, ownership regression `529fa18d6`; all pushed. Based on verified `3e6287fda`. Original `prepareRenderInput` + admission semantics remain authoritative (Flowchart/State keep their ordinary single source parse; Agentflow's distinct parsed-model handoff is not appropriated). Positioning delegates the exact effective-family-context block, including `reservePaintMargin`; Flowchart/State hooks delegate the same source parser/setup; source placement preprocessing/conversion/routing/singleton selection is shared. The internal constructor owns the authentic original enrolled family/backend, actual request, graph, effective options and active measurement through direct topology/place/extraction, real applicable node preparation, origin18, canvas, title and existing final writer. No runtime observer, whole legacy layout, PositionedGraph, model/core change, new registry or caller-supplied state/request/title pairing enters this boundary. Existing low-level tuple API still does not attest prior measurement pairing.

PASS source extraction: `bun test --timeout 30000` over prepared-graph-families, flowchart-runtime-config, state-config, host-text-measurement, parsed-model-handoff, basalt-place and graph-layout-cache-integration — 173 tests/1,974 assertions; final placement/prepared rerun 27/163. PASS behavior: writer/route-title/graph-certify 62 tests/24,341 assertions; initial constructor+effective-padding focused 5/605; final constructor-only focused with copied-hook regression 5/603. Nine-file Biome lint and diff check passed. The real parser observation trace equals the default uncached trace, and a real placement observer that would throw on whole-layout invocation remains untouched by constructor execution. A copied same-name descriptor with the original layout function is refused because private original enrollment is required; restoration succeeds. Measurement/title callback failure does not expose a partial artifact and subsequent default/custom executions remain exact. Initial focused test failures were incorrect observation reads (textEmission is a roster; the document header is a third parser statement), corrected to actual root-event block identity and full original trace equality, with no runtime workaround. Canonical core/repo and full default public656 are NOT RUN in this lane; root owns them.

PASS actual frozen original proof: clean before/after candidate `7f4d4ff91b0c2edc37646ce613a54a810f536788` and frozen `9dd3e47360a3a96c0c10aabb943b342bb650a5bb`; 480/480 exact backend bytes, 480/480 final public SVG bytes, 480/480 original-column, owner and actual emitted-root prepared-block joins. Ten genuine source cases × six option sets × default/custom actual host execution × source/ParsedDiagram × two repeated requests. This includes configured markdown wrapping/local font, all flow directions, empty/singleton/title-only/State-empty, protected text, accessibility, styles/font/shadow/prefix/compaction/transparency, fractional padding, and 160 padding0/sub8 cases now exact through the actual shared effective8 authority without changing authored request metadata. No performance experiment override is used. Repeated calls demonstrate functional independence, not an implemented direct warm cache, cache receipt or speed qualification. Expected bytes invoke actual frozen prepareRenderInput/admission/positionResolvedFamilyArtifact/DefaultBackend/lowerGraphScene and createMermaidRenderer only; legacy output never populates candidate geometry.

Evidence: `/workspace/basalt-artifacts/writer/direct-constructor-frozen-proof.ts`, `direct-constructor-frozen-proof.log`, `direct-constructor-frozen-report.json`; report SHA256 `c7ea1389a4a097ecedf07ecb68f38d545009c8ed0699135aaa788aec1e6036d1`, runner SHA256 `8e57806ed4b3fccdb5b276b6397b35b59765863896b25cefc6d1739e79094f5b`. Prior low-level forced-cold56/default-cache6 proof and initial raw-family12 failures/14 sub8 refused outcomes remain intact as historical evidence; the joined boundary supersedes that sub8 limitation rather than deleting it.

Limits: internal closed empty/flat-unconnected ordinary-rectangle plus genuine-title constructor only. Connected edges, groups/notes/media/other shapes, graphLayout alternatives/swimlane, strict-layout and cost-degraded requests explicitly refuse. No invented candidate/layout/certification/cache receipt, public selection/cutover, complete connected-route G1, glyph/paint/viewport repair/G3/G7 or performance claim. Next: root independent shared/default source review and canonical/public656 checks; ordinary demonstrated fixes only. No lane CPU jobs active.

2026-12-21T19:40Z | Connected same-slab writer: source kernels `50f27de35`, binding `fcf883b35`, marker declaration typing `bc951bdfb`, endpoint custody `20e487de2`, observation-test repair `3ca82623a`, exact animation admission `f5067e68b`; all pushed. Based on verified `1197806ce`. The low-level authentic RouteStorage document entry admits flat ordinary-rectangle graphs with actual connector/marker/prepared-label rows. The paired source/request constructor STILL refuses connected requests. Source metadata, actual route/anchor/block handles and semantic edge owner are separate from diagnostic final-order pair IDs and actual printed IDs. Original polyline refs remain original; derived rounded/cubic endpoints and off-curve controls enter the same slab, never a fake polyline or second retained raw store. Label halo/pill operands append once, genuine text reuses its actual semantic anchor/block, and midpoint fallback produces only a paint anchor without changing routing metadata/proofs. Selected source kernels avoid discarded Scene metadata/d/samples. No model/core/routing edit or candidate/certification/cache receipt was added.

PASS source prerequisite: writer/marker-raster/terminal-clearance 64 tests/18,344 assertions, three-file lint/diff. PASS owning binding: writer/marker/terminal/graph-certifier 82 tests/24,989 assertions, six-file lint/diff. PASS corrected final source: five connected tests/367 assertions with actual inspected exit0, source/test lint and diff. Coverage includes current-geometry backend/final parity, resources/public-ID collisions, parallel/reverse routes, thick/dotted/animation, rounded/cubic control roles, source path/anchor/block custody, short/invisible/fallback conditions, active-label construction (setter deliberately cannot remove one), rollback staleness, getter-free captured metadata and late class edits. Source descriptor captures compare actual defining owner/presence/data without executing accessors; unused metadata is not generically audited.

FAILURES retained honestly: initial focused tests caught a broad text-ID replacement affecting State notes (restored) and a test attempting unsupported active-label removal (reseeded via the genuine owning RouteStorage constructor, no model edit). Root core identified edgeMarkerId's unnecessary whole-edge type and animation's too-wide string inference; fixed by exact read-field/literal admission, with no casts/dummy geometry. Independent review then demonstrated authentic state.box replacement changing circle/cross resources to bogus back601 variants while source columns stayed unchanged. The exact real regression failed before the fix; endpoint reads now use all six authenticated producer-owned columns, preserving corners rather than rederiving them. The existing wrong-anchor state.point rejection/rollback is unchanged. I committed20e before inspecting its final exit: marker/resource SVG checks passed, but its later spread of non-iterable NumericColumn failed (4 pass/1 fail,361 assertions). 3ca changed only the owning observation to Array.from and the subsequent completed run is5/367 GREEN; no history rewrite. The20e success text was premature. Thefcf commit body's final392 count is also a typo; actual pre-box focused result was4/359. Actual logs/results supersede both body errors.

PASS fresh guarded actual frozen writer-only proof at clean candidate `f5067e68bd7db1cddd7eb9bcc9dbd471f5b5374a` versus clean `9dd3e47360a3a96c0c10aabb943b342bb650a5bb`:84/84 backend bytes,84/84 actual frozen final-finisher bytes,84/84 original path/column/semantic-owner/block joins and84/84 frozen/current genuine block equivalence;0 repair/difference/refusal cases. Seven real connected sources × three option sets × default/custom active metrics × actual extract/prefix11 current states. Prefix input carries the actual reserved tracks into stage10 and its actual returned decision into stage11. An initial missing stage11 argument failed the external harness; corrected after inspecting its owning signature, with `connected-writer-initial-stage-seam-error.log` retained. Earlier no-reserved-track report is retained as `connected-writer-without-reserved-tracks-report.json`, not claimed as the full prefix handoff. The originalfcf84 report/runner remain `connected-writer-fcf-frozen-{report.json,proof.ts}`; fresh proof binds the repaired source.

Expected-only geometry is a projection of the SAME current raw rows into the actual frozen renderer, using actual frozen semantic metadata/prepared blocks and source edgeIndex mapping. It never populates candidate geometry, and original final-layout coordinates are not the candidate oracle. Actual frozen renderPositionedMermaidSVG runs freshly on that expected-only view, without carrying its old certification. Existing positioned-cache override is used ONLY to obtain genuine current producer inputs in the evaluation helper; the writer does not change cache policy. No full routing G1 or direct/warm-cache/speed claim follows from this proof.

Artifacts: `/workspace/basalt-artifacts/writer/connected-writer-frozen-proof.ts`, `connected-writer-frozen-proof.log`, `connected-writer-frozen-report.json`; report SHA256 `ab7532f966400a3d854a92948c7448745e861126e237661ba32856cacf2c1637`, runner SHA256 `d90a58c8cc6e59c99eb00adaf5802bb465fc998b40c25091629c14d25c77af37`. Owning logs: `connected-native-owning.log`, `connected-final-focused.log` (4/359), `connected-box-custody-red.log`, `connected-box-custody-green.log` (5/367), `connected-animation-focused.log`. Independent review evidence `/workspace/basalt-evidence/writer-helper-override-review.{ts,json,log}`. The first post-fix NumericColumn assertion failure is recorded in the tool transcript/parent ledger and following3ca body; the green log now records the corrected run.

Limits/next: connected request construction remains refused pending actual remaining route stages. Groups/notes/media/other shapes remain outside this direct writer subset. Current observations are source/as-written facts, not marker/glyph/visibility/viewport or whole-output certification. No public selection/cutover, complete routeG1, G3/G7, cache or performance claim. Canonical/core/repo/public656 remain root-owned; no lane compiler run. Root independent final review/checks next; ordinary substantiated fixes only. No lane CPU jobs active.

2026-12-21T20:00Z | Ordinary plain/rounded writer pair `9b4da0f3f` plus test-only same-roster narrowing `a7e283691`, pushed from verified428 base. Exact shared shape policy defaults rounded6/plain0; authored rx/ry override/clamp and surface/dash arithmetic remain in their original kernels. Original renderNode now delegates for the closed ordinary pair, with metadata separate from frame refs; old isPlainRectangleNode/renderPlainRectangleNode remain rectangle-only. The direct writer retains actual body boxes, source shape, owners and prepared blocks, including State's already-filtered inline metadata. No core/model/routing/profile/label-room/bounds/new factory or geometry store. Paired constructor admission is unchanged in this checkpoint.

PASS completed exits:152 owning writer/shape-authority/lean/prepared-family tests19,005 assertions; final3 rounded/unsupported tests101 assertions including authored clamp, followed by the test typing repair's same3/101 exit0; five-file source/test lint and diff GREEN. Root reported independent124shape tests702 assertions and656default bytes exact. FAIL root core found test-only noUncheckedIndexedAccess at expect(op.primitive.index).toBe(bodies[at]); a7e guards the genuine same-roster captured value before comparison, no cast/runtime policy change. Canonical rerun remains root-owned; no lane compiler. Restart interrupted the turn after the first clean frozen run; source/worktree persisted and no reset occurred.

PASS fresh clean final-source proof `a7e28369112d757478e3b07ba38b0d3dbdcd3733` and frozen `9dd3e47360a3a96c0c10aabb943b342bb650a5bb` before/after unchanged:84/84 backend bytes,84/84 actual frozen final-finisher bytes,84/84 source column/path/owner/block joins and frozen/current genuine block equivalence;0repair/difference/refusal cases. Seven real State/Flowchart/rounded/mixed/symbol/title/authored/fractional cases × three option sets × default/custom actual measurement × extract/prefix11 current geometry. Default6/plain0, explicit0, fractional radius/body geometry, State radius config and filtered rx/ry/dash, authored px override/clamp, actual markers/labels/titles and source rollback are covered. Expected-only current numeric projection uses actual frozen metadata/prepared blocks; no legacy final coordinates feed candidate. Input capture explicitly disables the existing positioned-cache experiment only to obtain genuine current producer inputs; writer has no override. This is writer-only geometry evidence, not paired request/cache/warm-cache/routeG1/ink/repair/performance qualification.

Evidence `/workspace/basalt-artifacts/writer/rounded-writer-frozen-{proof.ts,proof.log,report.json}`; report SHA256 `852cb7ec11d4d1aaa779b584912c9b81be55d325a278303263b94241baf15bd5`, runner SHA256 `a77c37c454f2fe64b4e268d0064552e93b4a0be89b584795292c89e1737441fb`. Old clean9b4 proof/report/log preserved as rounded-writer-9b4-frozen-*. Owning logs rounded-owning.log, rounded-final-focused.log, rounded-type-focused.log. No CPU jobs active. Next authorized unit is separate paired unconnected plain+rounded admission using the same source constructor; connected/groups/notes/media/semantic/strict/alternate/degraded/public selection remain refused. No new G1/G3/G7 or cutover claim.

2026-12-21T20:07Z | Separate paired unconnected rounded constructor `a63a7000c`, pushed. Runtime changes only the existing constructor's node predicate import/use to the already qualified ordinary plain+rounded pair. It keeps the same original admission/parsed handoff/hooks/parser/measurement/effective context/direct placement/preparation/origin/canvas/title/writer and private pairing. No observer, legacy whole layout, fallback, facade, registry, algorithm or public selection. Connections/groups/notes/media/semantic shapes/strict/alternate/degraded requests remain refused; old plain producer APIs remain rectangle-only.

PASS completed exit0: seven constructor/rounded tests1,157 assertions; two-file lint/diff GREEN. Actual source/Parsed Flowrounded/mixed/authored px styles and State singleton/multinode/config/title/filtering join the existing backend/final comparisons. Initial focused failure was a connected styled writer-only fixture incorrectly changed to expect constructor success: runtime correctly refused it. The expectation was restored and a distinct unconnected style positive added, with no connected runtime admission. Initial failure retained at rounded-constructor-initial-connected-expectation-failure.log; corrected exit at rounded-constructor-focused.log. No lane compiler; root owns canonical checks.

PASS clean guarded actual paired-request proof: candidate `a63a7000c82e8ba2a314e0f7af1b501ad641d074` and frozen `9dd3e47360a3a96c0c10aabb943b342bb650a5bb` unchanged/clean before and after;384/384 backend bytes,384/384 actual original public final SVG bytes,384/384 original-column/semantic-owner/emitted prepared-block joins;128 zero/sub-eight-padding cases. Eight genuine State/Flowrounded/mixed/authored/style/title/filtering sources × six options including default6/explicit0/fractional radius/padding0/sub8 × default/custom active measurement × source/ParsedDiagram × two functional repeats. Candidate is the genuine paired constructor; expected calls actual frozen prepareRenderInput/admission/positionResolvedFamilyArtifact/DefaultBackend/lowerGraphScene/createMermaidRenderer. No old layout geometry populates candidate, no observer or cache experiment override runs in candidate/proof. Repeated requests demonstrate functional independence only, not implemented direct warm-cache or speed qualification.

Evidence `/workspace/basalt-artifacts/writer/rounded-constructor-frozen-{proof.ts,proof.log,report.json}`; report SHA256 `5cddbc0434646935b293f2a8d4a9f9e1dd872bfd813c04f68a6ddc0591de4f69`, runner SHA256 `3fdeb712a762d6b6e27f50de64a8c1937139155fd52450f67ec96b5ae341d7b5`. Earlier rounded writer84 proof and all historical failures remain intact. Limits: internal unconnected ordinary pair only; no connected/family cutover, complete routeG1, new glyph/marker/viewport/whole-output certification, cache or G7/performance claim. Next root review/canonical; no other unit started and no lane CPU jobs active.

2026-12-21T20:22Z | Ordinary Flowchart diamond same-slab writer source `9cc79aec4`, pushed after verified main69 merge. Oracle released the exact shape-outline hunk. The old diamond/state-choice outline and selected classic diamond factory share the existing cx±width/2,cy±height/2 operand grouping; default State-choice behavior remains unchanged and direct State-choice/semantic/media admission remains refused. Original six-field body, semantic owner and genuine prepared block remain authoritative. Four derived shape-vertex rows and one polygon span append on the original request slab; sourceBox custody remains distinct from detached actual written operands. Rectangle APIs and the paired plain/rounded unconnected constructor stay closed. No new core/model/routing/profile/bounds or label-room logic.

PASS actual completed exits: owning writer/shape-outline-authority/lean-shapes/prepared-family suites155tests19,553assertions; final diamond-focused3tests75assertions. Biome lint7files and diffcheck GREEN. Tests exercise raw fractional grouping (1.3000000000000003 differs from x+width and authoritative right), original columns/body/block/owners, exact backend/final current renderer bytes, marker/style/title/custom blocks, same-slab polygon roles, rollback/stale records, and whole-request refusal without publication. Final lookup-only change avoids a per-node linear scan. Canonical core/repo and public656 NOT RUN in this lane, reserved for root.

PASS bounded raw/backend frozen proof: clean before/after candidate `9cc79aec4420930e48290f883b312623d5fab237` and frozen `9dd3e47360a3a96c0c10aabb943b342bb650a5bb` unchanged.84/84 backend bytes, raw ordered vertices from ACTUAL frozen shapeOutline, source column/path/semantic owner/block joins, frozen/current block equivalence and fractional grouping controls are exact. Seven genuine decisions/mixed/symbol/protected/title/authored/fractional sources × three options × default/custom measurement × extract/prefix11 current inputs. Expected-only current raw frames/routes replace geometry in authentic frozen metadata/block projection; candidate only consumes genuine current state. Input capture alone disables the existing positioned-cache experiment to obtain actual producer events; writer has no experiment override.

FINAL BYTE LIMIT:66/84 exact;18/84 DIFFERENT because the actual old public finisher performs expand-viewport. All original near-origin12 differences remain present; additional interior controls supply6 exact final comparisons and6 custom-text-width overflow/repair differences. These18 are NOT passes and no viewport repair is implemented or inferred. Initial72 proof/report/log and every mismatch file are retained, not filtered. Fixed/unrepaired viewport, polygon paint/containment/ink, full sequential routingG1, cache/warm-cache/performance/G7 and public cutover remain unverified/unclaimed.

Evidence `/workspace/basalt-artifacts/writer/diamond-writer-frozen-{proof.ts,proof.log,report.json}`, initial72 at `diamond-writer-initial-72-frozen-*`, differences `diamond-mismatch-*`; owning logs diamond-owning.log and diamond-final-focused.log. Report SHA256 `0e00df65752bc3333b48ab9ce21fcab29898409aaa9d206e79d204cebdd665dd`; runner SHA256 `66f67b71c4e629183b96f366816bc38e36253ded618e03afb3e88f999c105637`. Next: root independent review/canonical/default-byte checks; ordinary demonstrated boundary fixes only. No CPU jobs active.

2026-12-21T20:47Z | Bounded viewport policy checkpoints: shared authorities `c817e3664`, owned consumer `67dfc2467`, demonstrated boundary correction `86cec94b1`; all pushed. Existing default certifier/marks/bounds/inspection delegate to exact scalar viewport, text-layout/occupied-band and nonpainting authorities. Only genuine empty/flat UNCONNECTED plain/rounded/classic Flowdiamond documents plus genuine title select the new existing-paint-envelope policy. Connected/legacy/unsupported contexts stay fixed/unrepaired. No constructor admission or public selection change. The old raw stroke strings and raw prepared text positions/layout/ink allowance remain authoritative, while the actual original direct producer projects header dimensions and shape geometry through written-number formatting BEFORE envelope computation. Reuse pure writtenShapeFields on transient geometry without Mark/Scene hydration, casts, SVG/d parsing, source writes or another retained store. Root viewBox follows style when expanded, then existing namespace/accessibility/hash/compact construction. Actual formatted final viewport and original formatted sourceFrame are separately frozen; whole status stays unverified. Common-template shadow matches the old primitive-only policy and does not prove filter/shadow ink. Cert owner coordinates the sourceFrame containment special-case separately.

PASS completed checks: shared paint-certification/inspection/effective-paint/prepared-text/outline owning suites741tests3,842assertions; initial consumer owning78/27,087; corrected owning79/27,090; final focused4/173. Biome affected-file lint and diff checks passed. Natural128px rectangle,32px diamond, mixed dimensions/aspect, title/custom/multiline/transparent context, unchanged backend/body/slab columns/revision, raw stroke/noise boundary, unknown connected scope, caller/copy policy refusal, stale/value-restoring rollback are covered. No lane compiler; root owns canonical/default656.

RETAINED FAILURE: initial clean67df normal-default frozen proof had108/108 backend,104/108 final and44/48 viewport decisions exact. Four natural fractional-style cases failed because the original trace omitted written header/shape projection (...727 vs ...728). Actual tests reproduced the known numeric failure before repair. Failed report SHA256 `971b09948f65e05ea7f6f89acc28f73b810e0cfd92f5a4492ede8ee01fe4ece6`, runner/log/report preserved as viewport-writer-initial-108-failed-*; four viewport-mismatch-natural-rectangle-* files and the original diamond84/18 ledgers remain intact. Bun unit preload deliberately selects the separate asserted Scene path, which retains raw Scene header and ...727. The fractional regression uses actual drawDirect+certifyDirectPaint plus the independent known ...728; no environment/default policy change. First post-fix Scene mismatch focus log was overwritten by the green rerun; the original numeric red log remains, and a clean-source explicit Scene/direct control reproduces C Scene==frozen Scene (...727) vs direct (...728) with otherwise identical body after scope substitution. Control report SHA256 `296799e75adc19f3224770da47b7096bbc5a98e3e536d99002c2eb9b1f7bf346`.

PASS final guarded normal-default proof: candidate `86cec94b1e6295e974cb2bc9e0a65fd068b61f49` and frozen `9dd3e47360a3a96c0c10aabb943b342bb650a5bb` clean/unchanged before and after.108/108 backend and final SVG bytes,48/48 actual original viewport-policy decisions, all84 original final cases (including the18 previously different),96 actual diamond raw-vertex rows and108 source/owner/block joins exact;0 final difference/refusal. Nine actual sources include unchanged original84 matrix plus natural thick rectangle/diamond. Expected-only current geometry is rendered by ACTUAL frozen producer/certifier/finisher; candidate gets only authentic current state. Input capture alone disables position-cache to obtain genuine producer events, not a writer/cache qualification. Report `/workspace/basalt-artifacts/writer/viewport-writer-corrected-frozen-report.json` SHA256 `7129d363a94e0a980e306fbe22e74304a1dda7f6222535ca7a3403ff36db2ae6`; runner SHA256 `ccd7a863b722a87da681ee32f2e8e70f4b7160585f4497a93831ec2daa0f565c`.

PASS separate genuine paired requests:36/36 backend/final/column/owner/block joins,12 zero-padding cases, same clean86cec/9dd guards. Natural128px plain, rounded multiline title and transparent control × three options × default/custom actual measurement × source/ParsedDiagram. No geometry seeding, observer or cache override in this proof or candidate. Report viewport-constructor-frozen-report.json SHA256 `0d0228471318d00117404856dbcba17f52b764f30bd2dcd9be620b7962e2d3b4`; runner SHA256 `4351d4b094d565872561715ade0ad4117315b29a00fb9d88afcdfae2ce4c3c4a`. Independent reviewer repeated original128px and80.0000020000001px raw-stroke/noise witnesses on86cec, exact frozen decisions/bytes and custody/rollback, no new finding; `/workspace/basalt-evidence/viewport-review-86cec.*`.

Limits: this ports the existing direct envelope policy, not final glyph/filter/computed-style/whole paint certification, and never upgrades existing known failures. No connected repair, strict/Scene selection, family cutover, full sequentialG1, cache/warm-cache, timing/G7 or performance claim. Next root independent canonical/public656 and cert sourceFrame adaptation integration; ordinary demonstrated fixes only. No CPU jobs active.

2026-12-21T21:10Z | Classic numeric node cohort `f7bf5d54b`, pushed. One frame/outline factory reuses the existing shapeOutline, label and wrapper programs for ordinary classic Flowchart shapes and actual State start/end/fork/join/choice/history. No new geometry algorithm, profile, bounds/core/model/routing change or general shape interpreter. Plain/pair/diamond APIs and paired source/Parsed constructor admission remain closed. Full-body rectangle reuse is producer-declared; coordinate equality is only a safety check. Cylinder interior ALWAYS appends a derived box, including the coincident Float64 control. Other derived ellipses, shape vertices/rails and concrete compound pieces remain on the original slab with sourceBox/tape association, exact child paint/order and first-only public identity. Actual State empty-label omission, H/H* or authored labels, start/end status and bar solid SOURCE hints are retained. Private original source roster explicitly keeps viewport eligibility at plain/rounded/Flowdiamond; a real State bar remains fixed/unverified despite rect output.

PASS actual completed checks: cohort focus3tests105assertions; writer/outline-authority/lean/prepared-family/State-pseudostate/State-config suites218tests20,069assertions; seven-file Biome lint and diff check. Initial broader exit1 (215pass/3fail) retained in classic-owning.log: existing corpus eligibility still excluded newly admitted solid State bars, and two replacement negatives used compact semantic syntax that the actual parser treated as ordinary nodes. Canonical spaced/quoted semantic fixtures and exact bar expectation corrected, no runtime workaround; classic-final-owning.log is the completed green exit. No lane compiler.

PASS bounded frozen raw/source proof: candidate `f7bf5d54bcbff80dc3e697b0fce4dbc0f42d98fe` and frozen `9dd3e47360a3a96c0c10aabb943b342bb650a5bb` clean/unchanged before/after;24 sources192 cases,192 exact raw numeric primitive/per-child paint comparisons from ACTUAL frozen lowerGraphDrawing and192 original body-handle/column/block joins.11 pinned classic Flow examples,7 flat official State examples, real connected workflow/ellipse/history plus explicit fractional/tiny-end/coincident-cylinder controls × two options × default/custom actual measurement × extract/prefix11. Actual original producer/backend/finisher consume expected-only current numeric projection with genuine frozen metadata/blocks; no old values populate candidate. Input capture alone disables existing positioned cache for genuine producer events, no candidate cache override or speed claim.

BYTE RESULTS:184/184 admitted backend SVGs and184/184 independently attempted original public-default finals exact;0 byte differences. Eight intentional coincident-cylinder1e18 cases are RAW-ONLY, not byte passes: actual frozen DefaultBackend(Scene) separately refuses coordinate fields beyond1,000,000, and actual renderPositionedMermaidSVG separately refuses scene.height beyond1,000,000. Both genuine boundary refusal strings are retained per row; no inference from one boundary to the other, no filtered seed or production limit change. Initial runner abort at the backend oracle limit is preserved as classic-writer-initial-oracle-limit-{proof.ts,proof.log}; revised harness records each boundary independently. Report `/workspace/basalt-artifacts/writer/classic-writer-frozen-report.json` SHA256 `e943b710e4da08bc37e562b00053809a672c0124f9db5e2d219ae251f7519def`; runner SHA256 `36dedc3790b243c9bc0ab02fdff759f7eb2d00a1983f896b4ead7e4da5d79bee`. Raw-only/refused evidence files classic-evidence-coincident-cylinder-* remain explicit.

Limits: semantic/media/artwork/groups/notes and partial rectangles stay refused. New cohort viewport expansion and complete glyph/paint/computed-style/strict/output-security certification remain unverified; no full sequentialG1, default family selection/cutover, cache/warm-cache, timing/G7 or performance claim. Next: root independent source/canonical/default656 review; no additional primitive unit started and no active CPU jobs.


2026-12-21T21:37Z | Ordinary group/hierarchy source `d403212aad8e04ec0aa0d0e5fa8b7b5b7423b6c0`, pushed. The whole existing group renderer now reads numeric frame/header/hierarchy access and preserves the default pool/side-header program. Direct ordinary top-header Flow/State groups require the authentic complete lane publication plus getter-free record-time label/paint capture; this does not attest prior measurement execution. Semantic parents/roles and original six-field group boxes remain authoritative, with no parent allocation, positioned-group hydration or numeric-equality provenance. Original body/perimeter rects reuse their source box explicitly; header bands/dividers/separators/text append only derived operands on the same slab with sourceBox association. Exact inherited backdrop, actual prepared blocks, root/child order, nonpainting State concurrency wrappers and existing separator arithmetic are retained. Marker backoff remains node-only even for group endpoints. Paired source/Parsed admission and zero-group viewport cohort are unchanged.

PASS completed commands: `bun test --timeout 30000 src/__tests__/basalt-writer.test.ts src/__tests__/state-pseudostates.test.ts src/__tests__/state-notes.test.ts src/__tests__/subgraph-direction.test.ts src/__tests__/public-group-mutability.test.ts` exit0,240 tests20,488 assertions; final group controls3 tests175 assertions. Five-file Biome lint and git diff --check exit0. Original broader shared check exit1 preserved385pass/1fail: upstream Mermaid child stdin.flush sandbox pipe EPERM in the checked Swimlane label test; identical sandbox retry failed. SAME scoped Swimlane test with require_escalated then passed1test5assertions (148filtered), no workaround/environment/capability change. Logs groups-{shared-owning,swimlane-retry,swimlane-escalated,owning,direct-first,direct-second,direct-controls,direct-final}.log. First direct assertion failure retained: genuine title intentionally shifts group positions; test corrected to preserve sizes and compare actual shifted geometry with the independent renderer. No runtime failure was hidden.

PASS bounded ACTUAL frozen source/backend proof: clean unchanged candidate d403212aa and frozen9dd3e47360a3a96c0c10aabb943b342bb650a5bb before/after.11sources88cases:88 exact raw primitive/header/text/paint observations and original column/body/block joins;88/88 actual frozen backend SVG bytes exact,0 refusals. Four pinned official Flow subgraph examples plus nested/styled/multiple/empty roots, source endpoint collision, State nested/three-region concurrency, protected wrapped title/header and explicit fractional group/body control, crossed with2options, actualdefault/custommeasurement and directextract/prefix11. Expected-only recursive projection uses actual frozen metadata/blocks/current geometry; no legacy output or recursive DTO reaches candidate. Existing position-cache is disabled ONLY for genuine producer input capture; no runtime observer, default-cache or timing qualification.

FINAL LIMIT: independently attempted all88 actual frozen public-default finals:80 exact,8 DIFFERENT,0 refusals. All8 belong to unmodified wrapped-protected-header-title source (default/custom and both options/stages); frozen output applies existing expand-viewport repair. Candidate grouped viewport remains fixed/unverified as required. All8 mismatch artifacts and repair receipts are retained, never parity passes. Report `/workspace/basalt-artifacts/writer/groups-writer-frozen-report.json` SHA256 `5905da22591e40130aa6c4fbba4162ce4858491dbb095f29da38bf18b7c939ff`; runner SHA256 `a05c5f5dcc9a6223f1cc290731554fd85a25457f3502a0abbf21f6f13d657822`. Initial external helper export abort is retained in groups-writer-frozen-helper-export-abort.log; corrected harness uses the actual frozen resolveRenderStyle binding and graphGroupHeader authority.

NOT RUN: lane canonical compiler (root-owned), full sequential G1, group viewport/whole glyph/paint/computed-style/output-security qualification, paired grouped constructor, public family cutover and performance claims. Root independent canonical/default656 integration next. No checks or CPU jobs active at checkpoint.


2026-12-21T21:54Z | Full current-cohort source viewport policy `f78564d8d59b1e0bb157fbd1e7f98388617d9a32` + immutable raw-extrema fact `36b5185f7df8e52441ef685c04fb2e4ea15ed38c`, both pushed. Parent's existing group generic-only repair a223 is lane cherry f12f3da2a, not a second runtime change. The authentic complete direct classic Flow/State/group/concurrency/connector/marker/companion-label/title program now supplies the whole existing envelope. Unsupported original programs remain wholly fixed/unknown. Formatted header/shape operands, RAW paint/prepared text and RAW captured marker descriptors retain the old boundary. Numeric Q/C controls stay distinct point refs; no d parsing, Scene/PosGraph or retained geometry shadow. Concrete compound occurrences retain actual source summary paint independently of emitted child paints, so the existing whole-compound/max-paint envelope is preserved. Exact old corrected arc ellipse/ribbon scalars and connector envelope are shared with legacy wrappers; the actual top-header operand recipe is shared with legacy template and typed writer. Source geometry/revision/backend/backdrop, sourceFrame compatibility, failed/unknown certification semantics and paired parser gates are unchanged. Four immutable source-envelope extrema are diagnostic policy facts, not verified ink.

PASS completed checks: `bun test --timeout 30000 src/__tests__/basalt-writer.test.ts`62tests19,536assertions; paint-certification/scene-svg-writer/compound-paint-compatibility/scene-effective-paint-contract/transformed-bounds/styled-backend-paint suites1,984tests6,802assertions; actual basalt-graph-certify/basalt-certify suites24tests8,021assertions, including known failed TEXT_OCCLUDED/MARKER_OCCLUDED and uncertainty/sourceFrame controls. Final whole-source extrema focus1test144assertions. Six-file Biome lint and diff check exit0. Initial writer57pass/4fail preserved in cohort-viewport-first.log: prior fixed-scope expectations were updated only for the approved expansion. Mistaken cert test filenames matched no files (exit1, NOT RUN), preserved cohort-viewport-cert-path-error.log; corrected actual two owning files pass. No lane compiler.

PASS four independent guarded frozen requalifications on EXACT clean/unchanged36b5185f7 and9dd3e47360a3a96c0c10aabb943b342bb650a5bb. Raw source extrema come from VERBATIM actual frozen certifyDirectPaint emission-context/extrema block, bytes142099:143167, with genuine frozen drawDirect header/inspection and original directEmissionWorkOf/hasDirectEmissionOccurrence bindings; only diagnostic callbacks collect messages. Full source SHA256 `b92bf95ea97596833d0e93a7c9a40720b45fd55b50a9c063b7bdd59fa220b0e2`, slice SHA256 `62e16877072ec8c6cd21b4995195e365e1bfa22c342d34ca0f7cc083c99cf6c5`. Actual frozen public finisher independently supplies decision/final bytes; no copied extrema algorithm, old final geometry or expected-only recursive group projection enters candidate. Input capture alone disables original position cache; writer has no override/default-cache/timing qualification.

RESULTS (overlapping functional controls, not unique corpus totals): classic24sources192cases:192 raw numeric/source joins exact;184 admitted raw extrema/decisions/backend/final exact;8 intentional1e18 coincident-cylinder controls still separately refused by original extrema/backend/final authorities, RAW-ONLY and never byte/decision passes. Groups11sources88cases:88 raw primitive/header/text/paint/extrema/decision/backend/final/joins exact, including ALL8 previously different wrapped-title finals. Connector84cases and boundary108cases each have all raw extrema/decisions/backend/final/refs exact; boundary108 retains original84 ledger and all natural128px rectangle/32px diamond and fractional grouping/noise cases. No differences in admitted boundaries. ALL earlier88/80/8,84/18,failed108 and huge-refusal artifacts remain unchanged. Initial boundary runner-only duplicate-variable syntax abort preserved as cohort-viewport-boundaries-helper-abort.{ts,log}; no production failure. Classic initial permissive unavailable-decision tally preserved; final runner explicitly reports184exact +8oracle-refused decisions.

Reports `/workspace/basalt-artifacts/writer/cohort-viewport-{classic,groups,connectors,boundaries}-report.json`, SHA256 respectively `582db733397ea11939bc806af689a9f94103db27d76ee125e6a48b956c11a68e`, `383c5b1727b38107c9b334fb121d0c588b0e3e4e828f1e2418d367529882ea0a`, `b447cf095ab2ad1d4b60ba0c2e9a8b260e1566a73c7f5e9712b38e28b35ab456`, `ecf738eff6d4d09bf13e04206e581e6ba07254b5443ddd66c719c7aed10e3be8`. Matching runner SHA256 respectively `d86ec70750a14925bf31e7324d9073e2140657d8bb12a8cc6b30a2c5b531d750`, `fe951840bd34a46170555fb523843f10fe03ea8f812a838f291002fe8da330a8`, `cf0ce53ff670fa32c65c72cb8c4bdc97ea9c8e28bdcaa5934164e0b0a623b2e5`, `f75ce08be51a4771e76d817e8ac0c07742652e8e54054baf58cc9a4f1cd66fc9`.

Limits: this reproduces existing occupied-envelope/viewport policy, including conservative full-arc/control-hull/radial-marker behavior; it is not glyph/filter/computed-style/marker ink or whole-output-security certification. No failure promoted to pass, routing/full sequentialG1, strict/alternate backend, new paired admission, public family selection/cutover, cache/warm-cache, timing/G7 or performance claim. Root independent canonical/public656 integration next. Worktree otherwise clean; no checks/CPU jobs active.


2026-12-21T22:31Z | Attached-State-note unit: constructor reader `5a8a681c16451f72bdea6c2aef85a34a0c079ce5` (parent independently integrated/verified), full drawing `aad10ec0d40944dacbcea57c450b572bf0040304`, callback repair `7cd078704563b14e666377c5e8c882368749ff18`, all pushed. Merged verified843dd995d asedccb0d6b and retained parent's genuine measurement-execution test repair. Existing layoutReaders entry now owns separate live note/source capability, no new registry or geometry copy. Consumed initial graph/spec/textContent getters are never invoked; unavailable notes retain an error while existing partial/lane readers stay usable. Public roster/source replacement, changed relevant descriptors/foreign rows/wrong primitives reject; private journal updates/rollback and missing-target authored identities remain genuine constructor facts, not complete-drawing or prior measurement attestation. Model source released back to parent/oracle after5a; no later model edits.

The WHOLE existing note renderer now selects a closed numeric factory/wrapper before serialization: original semantic note owner/region-box/text-anchor/block/conditional-leader path/target relation, existing noteOutline five-vertex fold and drawnStateNoteLeader predicate untouched. Append only derived folded vertices; sourceBox remains original region. Text/leader reuse genuine original handles. Complete authored/target roster and final centre/conditional leader equality are checked from actual columns before and after the genuine title shift; unfinished/spoofed/stale contexts refuse whole. Preserve global nodes-before-notes order and leader/body/text child order, source paints, wrapper target/side, diagnostic versus public IDs and relationship ARIA. Note-owned leaders have a distinct recorded row, never graph-edge membership; emitted connector facts explicitly retain sourceKind and actual note owner/target. The whole authentic note program joins existing source-envelope policy, still UNVERIFIED, with sourceFrame/failure semantics and paired source/Parsed gates unchanged. Existing legacy positioned recorder note refusal and default public renderer/fallback remain explicit.

PASS completed commands: constructor custody+note suites26tests354assertions; full writer/State-note/pseudostate/custody/placement/certification owning batch213tests26,946assertions; initial completed direct note focus4tests167assertions; seven-file lint/diff green. Fractional styled fixture initially lacked the existing pageBackdrop argument: preserved state-note-direct-controls.log, corrected test rendering context only. After callback repair, actual writer/title/State-note batch154tests20,179assertions; repaired note focus5tests183assertions; two-file lint/diff green. Parent's optional-anchor test typing finding is repaired by an explicit finalized-anchor presence guard, no runtime cast/policy change. Logs state-note-{reader-final,shared-first,direct-first,direct-controls,direct-final,owning,title-repair-owning,callback-getter-red,callback-getter-green}.log. No lane canonical compiler.

Demonstrated custody finding retained: on clean aad, genuine title measurement callback replacing note.source.target accessor executes2 getters, replacing public state.notes executes3, despite eventual rejection/rollback. External state-note-callback-getter-probe.{ts,json,log} and exact owning regression RED remain. APPROVED minimal repair reauthenticates readRouteNoteInputs immediately AFTER genuine band measurement/validation and BEFORE owner/geometry publication; preserves band-error precedence and title arithmetic, no observer/registry/new association. Fresh repaired probes on clean7cd show BOTH callbacks0 getter calls, rejected, geometry/private-row rollback true, retry true. Repaired probe JSON SHA256 `e26edccd855f4c6a694765ca3ca57ae78d2a0eca2c42520bc23ed1a69d1ae831`; runner SHA256 `3246e89cf95367c790e186510e2d5661eb3355edbf986c2275c524fd5354d3eb`.

PASS independent clean frozen proof on EXACT7cd078704563b14e666377c5e8c882368749ff18 and9dd3e47360a3a96c0c10aabb943b342bb650a5bb, unchanged before/after:9sources72cases, ALL72 raw fold/text/conditional-leader/paint observations, original source handle/block/roster joins, unrounded extrema, decisions, backend SVG and actual public-default final SVG EXACT,0 differences/refusals. Covers every pinned official State note example plus actual node/composite/nested-concurrent/across-flow/multiple-stack/protected multiline/custom/title and explicit fractional/blocked cases, crossed with2options, default/custom execution and directextract/prefix11 inputs followed by independent origin and actual stage19. Actual frozen original renderer/bounds/finisher consume EXPECTED-ONLY current numeric projection with genuine frozen metadata/blocks; nothing from old layout enters candidate. Extrema use verbatim frozen source block142099:143167 (source b92bf95e…, slice62e16877… retained in report), not a copied algorithm. Input capture alone disables position cache; no runtime observer/cache/speed evidence.

Final report `/workspace/basalt-artifacts/writer/state-note-writer-repaired-frozen-report.json` SHA256 `6898472c1f1452e8fb11f0fdeafe3b4ae94f2163d47c262cd760b9c4640b05a9`; runner SHA256 `615e66be9a17d56ad694667403f04dc3c3c438f227e7fcccbd1614f94d3f139f`. Prior aad72 report and initial repaired report retained. Scope correction explicit: fixture named actual-orphan-source merely names an otherwise undeclared target; ACTUAL parser materializes that target (all8 rows1authored/1placed/1leader). It is not an orphan-omission control. No fixture filtered/relabelled as a different pass; genuine missing-target/no-row behavior is tested separately through constructor/placement source-derived inputs. All previous viewport472/classic/group difference/refusal ledgers remain unchanged.

Limits: same-current-geometry writer qualification, not joined sequential1–19/routingG1, earlier request/measurement pairing proof, final glyph/marker/filter/computed-style/whole security certification, strict/alternate backend, paired-note/connected admission, default family cutover, cache/warm-cache, timing/G7 or performance claim. Parent independently runs canonical/public656 on combined repaired source; pending here. Worktree otherwise clean, no CPU jobs active. Next approved task is READ-ONLY semantic/partial-border numeric cohort proposal, no implementation before review.
