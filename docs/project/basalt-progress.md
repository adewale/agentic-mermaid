# Basalt progress

Owner-facing scope and status: [PERF-2](../../TODO.md). Contract, gates and lane
protocol: [the plan](basalt-backend-plan.md), §§3, 6 and 8. This file records
integration decisions and evidence; it is not a second backlog.

## Resume here

Updated 2 January 2027, about 16:10 UTC, by the integrator (owner's
session). Decisions 1-120 (plan §10) set the rules; the performance programme
(decisions 76, 86) logs every experiment, kept or not, in
`basalt-perf-programme.md`. CI, timing and lanes run as separate cloud sessions.
Draft PR #654 (`basalt-backend` into main) is open; it leaves draft only after
the remaining lanes merge and the gates are measured again on the final head.

- **Merged 1 January 2027, after the four-branch candidate (`108142252`; suite
  22,076 pass, 0 fail):**
  - Swimlane links drawn again (CI finding L, a regression from link admission);
    verify reads Swimlane and Agentflow links.
  - Review round 97 (R97-1..5, fixed in `3f2ed1a6c`): LINK_NOT_DRAWN names the
    authored line; the link spelling check is one rule in each family's reader of
    what Mermaid rejects; Agentflow's links are read with its own statement reader;
    a drawing row's link is a required key.
  - CI finding N (a crash, introduced by `ef18c3f86`): an unquoted Flowchart or
    Swimlane target holding `"` threw in parse, verify, ASCII and the serializer.
    It now reads no link and the line is kept as written (`a46977e09`); the reader
    and the keep-as-written rule share one link grammar.
  - Complete suite on `a46977e09`: 22,114 pass, 0 fail after rerunning 13 files
    that a load timeout in `png-fonts.test.ts` had broken by leaving `TMPDIR` on a
    deleted directory. Digest `ef13a3d4f6884726` unchanged. CI machine 2: the
    comparison over 31,963 sources, the Swimlane/Agentflow link check and the
    security scan pass; link warnings now name the right line in 15,048 of 15,048
    known positions (2,880 were wrong).
- **Merged 1 January 2027, about 07:45 UTC (`basalt/admitted-values`; suite
  22,129 pass, 0 fail; digest unchanged):**
  - Gantt dates admitted within the Date range: every surface agrees on 2,163
    swept sources (243 disagreed); 4 near the range end that were refused now draw.
  - An extension parse result is read once and checked: its error list and the
    text of any error it throws can no longer crash parse or verify (CI finding O,
    review R100-1); its data is copied in one budgeted walk (R100-3).
  - A route behind its own end node is uncertified (CI finding I); Basalt's
    routing allowance uses the same rule (R100-2). A layout can be redrawn when a
    first attempt fails: 4 real diagrams change under some options (CHANGELOG).
- **Merged 1 January 2027, about 08:05 UTC (`basalt/settle-once` and
  `basalt/paint-promotion` together; suite 22,150 pass, 0 fail; digest unchanged over
  real input):**
  - Decision 113(4): the CLI deadline supervisor, the MCP source executor and the
    preview worker each settle a request exactly once, under one shared scheduler
    property; `--output` is written in place and terminal colour survives the
    supervisor (review round 98).
  - Basalt's writer resolves colours through the Scene's shared functions, so a
    render after verify returns the same public SVG as a cold one (owner's
    correctness document P0-1; review round 99; TRANS-21 records the Scene
    adapter's unresolved paint). A compound shape's transparent wide stroke no
    longer widens its viewBox (constructed input only; CHANGELOG, R101-1).
- **Merged 1 January 2027, about 09:30 UTC (`basalt/codemode-reuse`; suite
  22,152 pass, 0 fail; digest unchanged):**
  - Decision 113(6): local Code Mode's verify keeps its layout, and a layout
    request takes it only when it holds the certificate asked for with a complete
    proof; hosted, strict, debug and incomplete-proof requests never reuse it. On
    1,924 real Code Mode steps placements and paint checks halve (3,849 to 1,926),
    library calls take about 0.75 of the time, and all five outputs are identical.
    Review round 103's two design findings fixed before merge.
- **Merged 1 January 2027, about 10:20 UTC (`basalt/round-101`; suite 22,153
  pass, 0 fail; digest unchanged):** review round 101's fixes (one JSON admission
  rule with the copy outside the browser core, paint resolved on one path in
  Basalt's writer, the transparent-stroke viewBox change in the CHANGELOG), and
  the output cache shares an uncertified receipt frozen once instead of copying it
  on every hit (beautiful-mermaid#25 repeat renders about 1.07x faster).
- **Merged 1 January 2027, about 11:05 UTC (`basalt/reference-reading`; suite
  22,247 pass, 0 fail; digest unchanged):** TRANS-20's first group. gitGraph,
  Timeline, XYChart, Gantt, Block and ER read a character reference as content
  through one reader; no control-character reference refuses a diagram; writers
  write remaining controls back as `&#N;`; click targets are bounded in the
  authored text before decoding (CI findings J, K, M1, M1b; review round 102's
  five findings fixed before merge). Left: a `&#10;` in a Class link target, and
  Block's typed body holds labels as written.
- **Merged 1 January 2027, about 12:00 UTC (`basalt/finding-p`; suite 22,255
  pass, 0 fail; digest unchanged):** CI finding P: verify reads the render's own
  admitted copy of the options, so a `mermaidConfig` the render draws is never
  refused by verify.
- **Merged 1 January 2027, about 13:20 UTC (`basalt/lazy-entities`; suite 22,255
  pass, 0 fail; digest unchanged):** the lazy browser bundle binds the XML entity
  table it reads. Since the character-reference merge it threw
  `XML_NAMED_ENTITIES is not defined` at the first decoded entity
  (check:browser-lazy and E2E browser-site failed); readers import the table from
  `character-references.ts`, its owner.
- **Merged 1 January 2027, about 15:00 UTC (`basalt/round-106`; suite 22,256
  pass, 0 fail; digest unchanged):** review round 106's fixes: the uncertified
  receipt is frozen where it is made and shared by reference (no brand), and
  render options are admitted once, their copy typed as admitted (walks over the
  config per render 5 to 2). Which admission rule applies waits for the owner.
- **Merged 1 January 2027, about 16:30 UTC (`basalt/ci-hygiene`,
  `basalt/class-marker-gap`; review round 107; suite 22,261 pass, 0 fail;
  digest unchanged):** the browser admission table matches the reference-as-syntax
  refusal; the payload job measures main without the head's structural rules;
  a colonless `accTitle`/`accDescr` on the header line reads as on its own line;
  `ws` 8.23.4 clears the dependency audit; the Class layer gap holds both ends'
  markers (official `Animal <|--|> Zebra` certifies in every look). Pre-push
  fails only G1a (beautiful-mermaid#25, the route fix) and the corpus audit,
  which needs more memory than this machine allows.
- **Merged 1 January 2027, about 18:30 UTC (`basalt/reference-reading-2`;
  review round 105; suite 22,406 pass, 0 fail; digest unchanged):** TRANS-20's
  second group. Class, Radar, Quadrant and Requirement read character references
  through the one reader, one function owns the marker alphabet, each Class field
  is shown once, and every writer writes back as a reference a character that
  would read as syntax (`%%`, a `<br>` tag, a line break where the field cannot
  hold one). CI machine 2 on the branch: 0 sources Mermaid accepts whose written
  form it rejects (3 before), 0 raw controls in SVG (130 before); the 657 real
  diagrams identical in SVG, ASCII, typed body, written source and verify; link
  safety, call orders, layouts and Code Mode unchanged. Small generated-input
  gaps left for a follow-up are listed at the end of round 105.
- **Merged 2 January 2027, about 16:10 UTC (`basalt/package-delivery`; review
  round 117 and CI findings PD-1, PD-2; suite 22,631 pass, 0 fail; digest
  unchanged; initial lazy gzip 8,106 B):** a Node bundle of any entry (esbuild,
  webpack, Rollup; moved away from `node_modules`) draws the 657 real diagrams
  as the installed package does (168 failed); a dependency that fails to load
  throws `DependencyLoadError` instead of a silent fallback; pinned links name
  main at a commit where every file exists, and site links name built pages;
  `prepack` refuses a missing or stale build. CI machine 2: 78 bundles match on
  2,070 outputs; provider removal gives the same output or the error; 590 links.
  Open (low): outside the library the error is reported as RENDER_FAILED from
  the source; the ELK solver is not a covered provider; the guard misses some
  shipped-verbatim sources and missing chunks.
- **Merged 2 January 2027, about 13:45 UTC (`basalt/cli-output-ascii`; review
  rounds 113-114 and CI findings CO5-1, CO5-2, CO6-1..3; suite 22,615 pass, 0
  fail; digest changes only usecase.md#14/#17/#22 arrowhead paint):** `am render
  --output` writes atomically and a signal always ends the command by that
  signal, whichever order the supervisor sees it (CI machine 2: Ctrl-C during
  layout 180/180 binary, 60/60 Bun and Node; 1,080 of 1,080 INT/TERM/HUP die by
  the signal; a caller's signal after the deadline decides the exit); ASCII
  hides hidden links; `arrowheadColor` colours heads by one rule in every family,
  Ishikawa included, and SVG and terminal agree in 2,518 of 2,518 comparable
  cases. Open: with a transparent `lineColor`, eight terminals (Class, ER,
  Sequence, Requirement, Block, Architecture, C4, ZenUML) still draw the line.
- **Merged 2 January 2027, about 08:00 UTC (`basalt/one-admission-3`; suite
  22,572 tests: 95 failed under load average about 10, all in CLI and
  process-spawning files, and those 17 files pass on rerun (390 of 390); digest
  unchanged):** options, `%%{init}%%`/`%%{initialize}%%` and frontmatter count
  depth from where the configuration sits and write paths with one formatter;
  a directive is refused at the same level as options. CI machine 2: 417,516
  ladder calls and 24,000 deep generated configs, 0 wrong; 657 real diagrams
  identical.
- **Merged 2 January 2027, about 07:05 UTC (`basalt/one-admission-2`; fix of
  decision 116's merge after CI machine 2's check; suite 22,575 tests, 0 fail;
  digest unchanged; initial lazy gzip 8,044 B):** options and init directives
  nested to the last permitted level draw on every entry (a family normalizer no
  longer charges the caller for levels it adds, C4 included); every admitted copy
  keeps the caller's field order; ASCII, PNG and Code Mode admit options through
  the render's walk (Code Mode no longer JSON-clones them, and its verify returns
  the library's result); a family's bad normalizer result is INTERNAL_ERROR/engine;
  validate words a style refusal as the render does; verify refuses a null
  mermaidConfig as the render does. CI machine 2: 540 values x 10 surfaces, depth
  ladder 29 families x 13 entries, call orders, late reads (77,748) and caller
  mutation (16,590) all clean; 657 real diagrams identical.
- **Merged 2 January 2027, about 03:00 UTC (`basalt/one-admission`; decision
  116; review round 112; suite 22,570 tests, 0 fail on rerun (a first run
  under memory pressure reported 96 failures that did not reproduce); digest
  unchanged; initial lazy gzip +1.8 KB):** one admission walk for callers'
  settings and extension results, on every surface; validate equals what the
  render reads. Decisions 117 and 118 recorded; lanes assigned.
- **Merged 2 January 2027, about 00:50 UTC (`basalt/cli-exit-drain`; review
  round 111; suite 22,569 tests, 0 fail; digest unchanged; CI machine 2:
  watch, 495 early-close, 498 stdin and 339 large-answer runs on Node, Bun and
  the binary pass):** a failing `am` or `agentic-mermaid-mcp` command writes
  its whole answer; the published Node `am` reads a slow pipe; a reader that
  closes early ends the output, not the command, and `--watch` stops.
- **Merged 1 January 2027, about 22:45 UTC (`basalt/reference-reading-3`;
  review rounds 108 and 109; suite 22,474 pass, 0 fail; digest unchanged;
  CI machine 2: the 657 real diagrams identical on every surface, 5,130
  marker sources throw nowhere):** entity codes and references read in one
  pass in Class, Gantt, Timeline and XYChart; marker-shaped text is text;
  writers read back what they write. Open: Timeline accessibility text and
  State transition labels (`basalt/reference-reading-4`).
- **Merged 1 January 2027, about 20:30 UTC (`basalt/batch-default`; decision
  115; review round 108; suite 22,411 pass, 0 fail; digest unchanged):** one
  `am batch --jsonl` process is the documented default for automated workflows,
  with a CI recipe CI machine 2 ran verbatim on 362 files; batch verify reports
  the codes `am verify` reports; every verify parses once; a caller's batch
  `idPrefix` is kept.
- **Open lanes:**
  - `basalt/route-own-end` (decision 114: beautiful-mermaid#25's E->H route):
    fixing review round 104; merge waits for the owner's decision on candidate
    selection (mermaid#4458 in ops-schematic, mermaid-rs-renderer#29 at
    layerSpacing 20).
  - `basalt/reference-reading-2` (TRANS-20's second group: Class, Radar,
    Quadrant, Requirement, and Block's typed-body writer).

- **State at `basalt-backend` (decisions up to 97).**
  - On Basalt by default: Flowchart, State, Class, Architecture, C4, Block,
    Use Case, Agentflow, Swimlane and ER. The other 23 families stay held
    (decisions 74, 86, 97): none would be faster on Basalt; Requirement, the
    only one laid out by ELK, could save at most about 4% of a render.
  - Merged on 27 December, after batch 11: lazy Flowchart/State import Basalt
    statically (4G page open level with Main); two cross-render caches deleted
    (decision 87(7)); style values admitted once at read, and an unusable value
    nothing drawn uses draws with an `INEFFECTIVE_CONFIG` warning (decisions
    87(3-4), 89(5)); bounded PNG font caches; Mindmap reader and writer share
    one quoted-label definition (decision 91); Block's typed reader reads the
    header line as the renderer does; G8 ceilings on sequential download
    levels; State fetches ELK early (4G page open 0.856 of base); the MCP
    render child reruns a call once after an over-budget exit (decision 92).
  - Later on 27 December: review rounds 43 and 44 fixed (Mindmap icon join, one
    accessibility reader, one early-ELK set; groups never take `classDef default`,
    State markers take no authored paint); decision 92(4), (8), (11) and (12):
    ER ink ordering charges only comparisons, derived colours on the palette record,
    `classDef default` styles every node in Flowchart, Swimlane, Agentflow and State,
    one checker for today-marker values.
- **Merged 29 December, 04:00-15:00 UTC:** R70-1 (an ER line's gap is measured along its
  rounded corner, not the corner's box; official ER #18 at lineWidth 2 / bendRadius 8 is
  restored). Lazy certification (decision 98(1), `basalt/lazy-cert`, review round 72):
  a render that did not ask for certification keeps its geometry, so reading the
  receipt's certificate later certifies it instead of drawing again; what may be kept
  is judged before keeping, from the elements kept (drawn or not; R72-1), every character of
  the request's source and configuration (R73-1, R73-2) and the SVG bytes,
  against 1 MiB, else the read draws again (0 of 656 real diagrams in the default look, 4 hand-drawn; the weights are fitted jointly to measured
  kept heap over 1,828 cases, R74-1, so the bound is a fitted estimate (decision 101), tightest at 0.87-0.90
  of it on generated long-text probes). Certificates equal
  an up-front ask on every real diagram, also when the caller edits the returned
  layout or options first (R72-5: the late read certifies from rows it keeps itself);
  render plus both receipts 0.744 of the
  previous head (geomean), plain render level. Then `basalt/drawing-wins` (decision 99;
  R72-3, R72-4 fixed; decision 100 keeps its contrast cache across renders): byte-identical;
  the lane's twin timing put held-family drawing at 0.898 and whole renders at 0.951 of the
  base (a shared-machine review run could not resolve the whole-render gain). CI machine 2: `6db8658ff` against `424f7d0b0` clean, 457,168 answers
  a side; drawing-wins colour-order check clean. Perf check 14:21 on `def210ae0`: paired
  0.646 [0.635, 0.657], 0 beyond the band, G8 passes, heap after GC 60.7 MB.
- **Merged 30 December, 06:15-09:30 UTC:** layout hints (`acc8eb686`, round 87, CI machine 2's findings D
  and A2): an adjacency hint inside a joined group no longer crashes, ranks keep their order in a reversed
  group and follow a lined-up group's own direction (12,000 nested ranked graphs: 0 out of order, 5 before;
  the 16 real diagrams whose hinted drawing changed are each accounted for as intended). The layout
  certificate refuses a node across or inside a group that does not hold it (`d7a495f2f`, round 88, finding
  G; 0 real drawings change; 290 of 290 generated overlaps uncertified). A header separator or keyword spelled
  with a character reference, also before the keyword, reads as written out on every surface (`2aab836dd`,
  round 89, findings E and F; 0 of 84 prefixed variants disagree, 60 before). An adjacency hint no longer turns
  a link against the flow: cycle breaking reads the authored order (`82057b1c1`, round 90; 223 turned links over
  the real hint sets to 0; 76 asked pairs that sat together only by turning a link no longer do). Decision 108
  (`rs-renderer#152` joins the real corpus; the strict sketched layout checks the sketch) is on
  `basalt/decision-108`. Open: `basalt/staged-cert-exact` (text records bound; binding connector records after
  review), #636 (merge awaits the owner), the PR into main (awaits the owner), the two recorded gaps (await the
  owner). Later: decision 108 merged (round 91): under strict safety a sketched layout certifies the sketch as
  the SVG call does (strict layout and SVG agree on 657 of 657 in every sketched look, 0 before), verify's
  layout entry keeps its certificate in every look (a late read after verify redraws 1 of 657 hand-drawn, 657
  before), and `rs-renderer#152` is real diagram 657. Startup gzip grew 7,973 to 8,594 B since 04:22: +377 B the
  staged-writer dispatch (decision 106(3)), +243 B the header splitter that reads a reference-spelled keyword
  (round 89); both run on every render. Known, not fixed: two arrowheads landing 3-5 px apart on one node face
  (strict refuses the paint) occur only under self-contradictory adjacency hints; 0 of 656 unhinted real
  diagrams in the default and hand-drawn looks. Decision 110 (11:41): a character reference is content, never syntax, with one
  admitted reading for every surface, on `basalt/reference-content`; it supersedes finding H's header fix.
  Merged at 13:10: #636 (decisions 105 and 109, rounds 83 and 92): a turned subgraph's routes meet its
  parent's flow faces beside their members. Over the 657 real diagrams 4 SVGs change, all better, 0 worse, 0
  certification changes (`quality:impact`, integrator's run): `mermaid-rs-renderer-152` crossings 8 to 1, bends
  32 to 28, no shared run; frankenmermaid-14 sprawl cleared, crossings 31 to 23, bends 79 to 115; official
  flowchart #100 bends 7 to 2; mermaid-6066 bends 6 to 2. The frozen digest moves to `ef13a3d4f6884726` over
  1,312 renders (official flowchart #100, frankenmermaid-14 and mermaid-6066). Known, not fixed:
  frankenmermaid-14's `siblingRowSplit` (Q's children HC and OTHER), already drawn at the base and hidden there
  by a 32 px overlap; its cause is a feedback edge making R a second parent of OTHER, and fixing it means
  redesigning the rs-renderer#29 guard (three variants measured, each worse on rs-renderer#29); generated
  `cyc:RL/TB` and `cyc:RL/BT` go from 1 to 2 crossings and a `rowMixed:BT/BT` route leaves its group and
  returns (0 real). Unit suite red since the entity-header merge (`2aab836dd`, round 89; found by CI machine 2's
  full run on `cda90f964`, 21,869 pass, 2 fail): `terminal-output-contract.test.ts` "model reuse respects
  admitted entity decoding" (a reference-spelled header separator changes whether a label's tags are read)
  and `timeline-direction-diagnosis.test.ts` "entity-encoded family whitespace" (`timeline&#32;TB` written
  back decoded). The integrator merged on focused runs that did not include these files; the arrow-record lane
  reported both as failing at its base and the integrator did not act on it. Both belong to decision 110 and
  are settled on `basalt/reference-content`; every merge from here runs the complete unit suite first. Decision 111's property survey (prototypes in the
  integrator's scratch): the gap is not generators but that no property compares the drawing of the authored
  source with what the typed parse understood of it. Four laws over existing generators would have found
  findings E, F and H and every decision 110 and 111 position at once: surface agreement per family
  (`layout(serialize(parse(s)))` equals `layout(s)` in content, one verdict on every surface; fails today in 16
  of 33 families once a character is spelled as a reference, and on `timeline` `é : &amp;`, which loses
  content); protected-token transparency (fails in 14 families); writer-reader closure over number
  spellings (finds Quadrant's `1e-7` on its first run); single link admission (finds C4 decoding
  `java&#115;cript:` to a garbled target classified safe). The Flowchart lexer already passes an exhaustive
  check over 19 character classes up to length 4. The reference tokenizer is written as an explicit state
  machine checked exhaustively up to length 6. These properties are the acceptance gates of
  `basalt/reference-content` and `basalt/link-admission`; about 60 s added to the suite.
- **Merged 30 December, 03:50-06:15 UTC:** option B (`88e89617d`, round 82): a plain layout call parses
  only to diagnose a failure. Certificates frozen where made and shared by the output cache (`c16204ce2`,
  round 80). Decision 106(5) (`5dcc75d69`, round 84): the layout call fails with the SVG call's own error
  (differences 20,988 to 60 of 36,788 refusals, the rest strict with a sketch look); an entity-spelled
  header separator is read as the request reads it, linearly (a 61 KB header parse 30 s to 48 ms).
  Decision 106(3) (`359728bcc`, round 85): after verify, a staged writer's SVG receipt is served from
  verify's certificate without its emission charge (2,178 of 2,178 workload reads, about 24 CPU s a pass,
  6,980 reads byte-identical to uncached). Layout hints (`7158a8b6f`, round 86, CI machine 2's findings):
  empty or all-zero hints draw as none; ranks stay ordered past long links (0 out-of-order over 748 real
  sets); a valid rank never fails the layout. Decisions 106 and 107 (options A and C dropped). Open: #636
  (`basalt/subgraph-sprawl` 4c2a293df, round 83 fixed; merge awaits the owner), CI machine 2 on the new
  head, the PR into main (awaits the owner).
- **Merged 30 December, 02:00-03:50 UTC:** R78-1/R78-3 (a Class marker cover is a verdict; strict refuses it
  through the paint refusal, origin source). Decision 104(1)-(2) (`f3c0510e4`, review round 80): verify
  reports a failed drawable paint certificate on every built-in backend (0 of 7,216 real sketch-look
  verifies flip); one Class cover warns once; cache entries verify writes carry its certificate, guarded
  separately for SVG (not where a staged writer may draw) and layout (default backend only): the
  verify-first workflow solves 910 layouts instead of 1,966 in the default look, 0.72 [0.70, 0.74] of its
  time. Decision 104(4) (`c8aca14d4`, rounds 79 and 81): PR #646 ported: rank hints are honoured
  (MODEL_ORDER with partitions, partition constraints before separate layers, no component packing in a
  ranked group), hint names resolved once per request against the whole graph (Swimlane included), typos
  are configuration errors; over 748 real hint sets 0 errors (14 on the first port), 2 out-of-order pairs
  (authored long edges), 21 of 21 real Swimlanes draw. Open: option B (round 82 fixes), R80-1/R80-2
  (certificate by reference), #636 (decision 105).
- **Merged 30 December, about 02:00 UTC:** decision 101's last refit of the keep rule
  (`src/shared/late-certificate.ts`): drawn rows that are not elements (class members, ER attributes,
  requirement fields) are charged as source lines past the element count; 1.375 KiB an element,
  0.75 KiB a row, 156 bytes a character, 3.75 bytes an SVG byte, over 16 KiB. It covers 35 swept
  shapes at the largest size it keeps by 5% or more (none over 1 MiB); the 345-member hand-drawn
  class CI machine 2 measured at 1,196 KiB now draws again. 0 of 656 real diagrams draw again in the
  default look, the same 4 hand-drawn. A hand-drawn pie slice of 5,000 characters keeps 1.07 MiB
  (already over at the base): recorded, not fitted. R78-2 fixed with it (the test-only bound refuses
  a call while an asynchronous one is pending). Lanes: decision 104(1)-(2) verify, R78-1/R78-3
  Class marker verdict, PR #646 port (`basalt/layout-hints`, in pre-merge review round 79).
- **Measured, not built (decisions 102 and 103, 656 real diagrams, shared 4-vCPU container):**
  - Verify first: 3 layouts per diagram on head against 1 on Main (1,966 against 656); lazy
    certification removes none of them, because the two receipt reads after verify's cache hits
    lay out again; verify's certificate equals the read one on 1,056 of the 1,310 repeats.
  - Staged-writer replay: no layout is solved twice within one request or one verify on
    Flowchart, State, Swimlane or Agentflow; every repeat is between public calls. Not built.
  - Option A: SVG-only renders of the five families pay 1.034 [1.025, 1.043] (storing the entry,
    not projecting it); SVG then layout with both receipts read saves 10%, the layout being
    solved again on the receipt read. Not built.
  - Option B: the layout call 0.82-0.88 of head's time, but 1,241 broken sources change their
    error; parsing only after a failure leaves 6 differences. Not built.
- **Shared marker check (decision 103(3)):** the paint proof compares a connector's own start and
  end markers; a Class marker cover under report safety is drawn and recorded uncertified instead of
  refused. Real certificates changed: `classDiagram.md#14` and `mermaid-6024` under
  `accessible-high-contrast` (both real overlaps); drawings unchanged. Open: R77-2.
- **Class marker-ink certification (TRANS-11, closed):** a Class certificate is unverified, never
  passed, when the marker-ink check did not finish or did not run (markers not admitted under a
  sketch backend with notes, or a paint backend it does not read); rounded routes are checked like
  square ones. The reported false pass (`classDiagram.md#14`, line width 2.6, bend radius 8) and 20
  generated sketch false passes are unverified; real Class certificates under the default and
  sketch looks are unchanged; under `accessible-high-contrast` #14 itself is now unverified (5 of
  39, base 4). Drawings unchanged.
- **Merged 29 December, 01:00-03:50 UTC:** review round 69 fixed. Source-map columns
  blank an authored line from the directive spans parse already has, so a source with
  an accessibility directive parses in its pre-fix time (R69-2); ER lines keep a
  stroke's gap from another relationship's cardinality and the proof checks the same
  gap (R69-1: 0 real diagrams change at default style, official ER #18 moves 3 px at
  lineWidth 2 / bendRadius 8). Decision 97(2)'s answer on lazy certification is
  withdrawn: reading a receipt's certificate draws the diagram again, and the
  real-usage run (`basalt-timing-results` `44324fb`) puts the library step with both
  receipts at 0.95 of Main (summed 0.82); every lane without receipts is faster than
  Main (library 1.58, preview 1.55, local Code Mode 1.12). Perf check 02:15 on
  `5858019d7`: paired 0.639 [0.629, 0.649], 0 beyond the band, G8 passes. CI machine
  2: correctness pass `abcce41a7` against `a9146058d`, 457,168 answers a side, every
  difference classed; the pass on `5858019d7` is running.
- **Merged at about 16:00:** `basalt/scene-written-connector` (rounds 91 and 93): verify's connector and State
  note-leader records and the Basalt writer's certify records are one function's output, and a connector's
  envelope always reads the stroke it is written with (R93-2); R93-1 recorded (generated widths over 12
  significant digits in sketched looks, about 1e-11, G1b). Digest `ef13a3d4f6884726` unchanged; the complete unit
  suite on the merge: 21,877 pass, 2 fail (the two above). Implicit state machines (owner's request, two
  read-only investigators): no reachable invariant break in the render pipeline; one real race, the CLI deadline
  supervisor, which can write a success and a timeout envelope for one `--json --timeout` call (1 in 25 runs at a
  deadline equal to the render time; awaits the owner); hygiene: a late certificate read cannot retry after its
  first read throws, a late read inside verify inherits its refuse ask, the slab journal does not check that
  checkpoints close in order (await the owner). Round 94 on `basalt/link-admission`: four findings, the lane is
  fixing them. `basalt/reference-content` (`eaa848ec3`): decision 110 items 2 and 5 at the header and decision 111
  items 1 and 2 done, its complete suite green; properties (A) and (B) still fail on 12 families each because the
  render path decodes body references before grammars, the rest of decision 110(5), which is a follow-up branch
  after this one and `basalt/link-admission` merge.
- **Gates.** G1: digest `ef13a3d4f6884726` over 1,312 renders since #636 (`ea5180c20df5db26` from edge names,
  decision 94; `6025a75ffcc61603` before). Perf check 22:21 on `08308d1bc`: paired
  0.643 [0.633, 0.654] of public, 0 of 217 beyond the A/A band; G8 passes
  (Flowchart +69.8 KB, State +73.9 KB gzip over `9dd3e47`, median family -2.2 KB);
  heap after GC 60.8 MB against 63.1 MB. G5 passes on the integrator's reading of decision 37 (not a new owner
  acceptance): Trident `dbf2015f0` on `abcce41a7` against Main `78dc57487`, two
  collections each, results on `basalt-timing-results` `c0fe53a`. Completions
  1,334/1,342 and Drawing Correctness SVG 125/127, terminal 126/127, identical to
  Main and `7f4f9afa2` input by input; Fidelity officially blocked for every build
  (archive not on Trident's reviewed list), re-totalled by decision 37's method
  3,027/137/594/1,086 against Main's 3,024/137/597/1,086 (3 tests unsupported →
  passed, none worse). Trident's PNG correctness lane does not apply to projects
  with SVG output; PNG evidence is completions only. G6 passes (integrator, 28
  December, `ceb80ef4b`): `quality:impact` against Main and against `9dd3e47`: 177
  of 656 real SVGs differ in geometry, 0 better and 0 worse on every finding,
  terminal unchanged, 7 certifications passed → unverified (`OUTPUT_SCOPE`: text
  whose ink was never measured is no longer certified, `42f9696a3`, a correctness
  fix); `track` identical to `9dd3e47` on all 112 examples (its committed
  baseline is stale, R14-4).
- **Trident, 26-27 December** (timing machine, Trident `dbf2015f0`, candidate
  `7f4f9afa2` against Main `78dc57487`): first draws head ÷ Main 0.72 Node SVG, 0.70 Chromium SVG, 0.87
  PNG; head ÷ Mermaid 13 2.59 Node SVG; Pele 7.5-10× faster on SVG. Drawing
  Correctness SVG 125/127 (Main 125). Results stay on the timing machine.
- **Real-usage benchmarks, Node** (timing machine, 27 December; A = backend `e0e69a34a`,
  B = `basalt/agent-step` `76dc45064`, Main `78dc57487`, OLD `88e1ab80d`; 644 edit
  sequences, 5,776 steps; Main ÷ arm, above 1 means the arm is faster): SVG edit loop A
  1.43 [1.41, 1.45], B 1.43; agent step without receipts A 0.98, B 1.52 [1.50, 1.54] (no
  family slower than Main); agent step reading both receipts A 0.72, B 0.91 [0.90, 0.93]
  (B loses most on Architecture 0.67, State 0.76, C4 and Agentflow 0.77, Flowchart 0.80);
  MCP verify then `render_svg` A 1.13, B 1.38; preview A 1.13, B 1.45; Code Mode local
  plain A 0.94, B 1.09, with receipts 0.90 both; Code Mode hosted 0.99-1.02 both; docs
  build 1.24 (A 6.04 s, Main 7.49 s); one-shot library 1.18, CLI 1.24. Against OLD every
  lane is 0.99-1.01 except one-shot library 0.94 [0.90, 0.97] (A about 20 ms slower; not
  reproduced under Bun from source: import and first render equal in twin arms, 25 runs).
  Peers on the SVG edit loop, peer time ÷ A: Mermaid 13 0.27, Pele 0.09, BM 0.52, ZM 0.41.
  All AM arms draw 5,679 of 5,679 sources; the harness still leaves 18 MCP steps untimed.
  Browser results below.
- **Real-usage benchmarks, browser** (same arms; Chromium 159, 64 diagrams, 644 preview
  sequences; Main ÷ arm): page open local A 1.23 [1.20, 1.27] (medians 128-134 ms against
  Main 159-174), 4G 1.03 [1.02, 1.04]; agent-step B equal to A. The 4G State and Flowchart
  losses OLD had are gone (OLD ÷ A 1.19-1.28 on those pages); State on 4G is level with
  Main at A (0.98-1.01), which predates State's early ELK fetch; Swimlane 4G 1.18. Live
  preview median 3.71 ms (Main 4.89), Main ÷ A 1.32 [1.23, 1.50]. Heap after preview
  about 46 MB (OLD 48-49, Main 46-47). Peer page open ÷ A, small diagrams, local and 4G:
  Mermaid 13 lazy 0.67 and 0.89, Pele 0.43-0.47 and 0.47-0.75, BM 1.61 and 0.68, ZM 1.74
  and 0.84; edit latency Mermaid 0.26, Pele 0.14. Every AM arm drew 64 of 64.
  Page open rerun on `ca949cefb` (State's early ELK fetch; twinned, 2,048 opens): Main ÷
  head local 1.23 [1.20, 1.27], 4G 1.04 [1.03, 1.05]; State 4G small 1.17 [1.15, 1.17]
  (1,362 against Main 1,595 ms), large 1.16 [1.13, 1.20]; Flowchart 4G small 1.19, large
  0.98 [0.98, 1.03] (no lead over Main there); same requests and bytes as `e0e69a34a`, so
  the State gain is the earlier ELK fetch. No family clearly slower than `e0e69a34a`.
- **In progress.**
  - Merged 28 December, earlier: `basalt/kit-cutover` `ad008e98a` and `fa8c51ace` (ER
    subgraph ids quoted everywhere; nesting reported against Mermaid's parents; Use Case
    `classDef default`; unapplied style lines reported; ER subgraph styles draw on the frame;
    FROZEN `a9c006d1974af67d`); `basalt/invariant-breaks` `d97383997` (reader-diff invariant
    breaks fixed at their readers and writers); `basalt/agent-step` `56376c43f` (see the
    integration record); decision 94(6) (`BasaltInvariantError`, `verify` reports
    `INTERNAL_ERROR`).
  - Merged 28 December, later: decision 95(6) (`verify` warns an unquoted ER name
    `accTitle`/`accDescr`); decision 95(4) for Swimlane (Mermaid 12.2.0 rejections warned
    with `UNSUPPORTED_SYNTAX`, and Flowchart's `end` rule, unwarned rejections 177 to 13 on
    generated input, 0 real diagrams change); `basalt/agentflow-r52` through `2e7e8ff78`
    (R57 and R59: the comment after an `accDescr {…}` closer is kept by construction, the
    reader parameter is required, `statementEnds` is computed from `statementGroups`).
    0 real diagrams change.
  - Review rounds 56 to 62 run today. Open: R58-3 (small ER diagrams refused at default,
    present before Basalt; ER lane next), round 62 (`basalt/kit-cutover`
    accTitle revision, running).
  - Merged 28 December, 15:00: decision 95(2), `verify` draws once (`basalt/verify-once`
    `ada3aa10e`, rounds 61 and its fixes): verify's one drawing is the ordinary drawing;
    where the ordinary drawing refuses, verify reports it and keeps nothing (also under strict
    and the Scene-assertions switch); verify's certificate is the ordinary drawing's
    (`checks.operations` and viewport spelling differ from before). Verify alone 0.87 to 0.89
    of its base, level with keeping off (lane, loaded machine); the timing machine's twinned
    confirmation and CI machine 2's call-order sets on `09c5102a9` follow (decision 93: timings
    follow the merge).
  - Merged 29 December, about 00:45: `basalt/terminal-width` `92d9c666a` (CI machine 2, a fix to
    engine-errors-2): a terminal width search stops at any error but "too narrow" and reports the
    width it measured, so the shared cell budget running out no longer widens the stated width
    (mermaid-6337 at boxBorderPadding 12: 918-919 → 855); 3 of 7,872 real answers change.
    Real-usage run on `ceb80ef4b` (timing machine, `basalt-timing-results` `346a3d2`): head ÷
    Main 1.40× SVG per edit, 1.58× agent step, 1.39× MCP verify + render, 1.35× docs build,
    level with `a9146058d`; MCP verify alone 1.02×.
  - Merged 28 December, about 23:50: `basalt/closer-suffix` `cd97cfb14` (R68-2, R68-3): statement
    columns after an `accDescr {…}` closer are read on the text with the directive blanked, in
    every family (one shared helper; TreeView and Requirement one line each); R67-4's column
    channel deleted (19 lines added, 25 removed). And `basalt/kit-cutover` `fa2f456c2` (R68-1):
    ER port seats ask for the room the placement keeps beside a card; medium random ER refusals
    1,448 → 9, small 797 → 4; 0 of 656 real diagrams change. Digest unchanged.
  - Merged 28 December, about 23:10-23:40: the real-usage harnesses: `basalt/usage` `e818b939c`
    (receipts, preview and Code Mode lanes) and `basalt/usage-browser` `949996611` (browser page
    open and live preview on the current tree, sharing preparation and statistics with the Node
    harness). Every step timed or listed with its reason; eval only.
  - Merged 28 December, about 23:00: `basalt/kit-cutover` `df033b252` (round 68): ER reserves a
    caption's room on its line, as Flowchart does (R58-3: refusals over 30,000 small random ER
    diagrams 727 → 5; 0 of 656 real diagrams change); ER attribute types and names draw a
    control character as `?`, so default render and verify agree at every ER text position.
    R68-1 (a few medium diagrams newly refused) was fixed at 23:50. Full suite on the lane:
    21,628 pass. Digest unchanged.
  - Merged 28 December, about 22:15: `basalt/usage` `977915312`: the real-usage harness times
    every MCP step (18 empty-diagram verify verdicts were dropped) and reports untimed steps
    with reasons; eval only.
  - Merged 28 December, about 21:45: `basalt/request-scope` `82daae2c1` (rounds 66 and 67): request scope
    owns its reset. Every module-level request scope registers itself on a globalThis list (no
    import edge; the first browser download stays at 6 requests, about +70 B gzip), and Code
    Mode's `execute` restores every scope on exit, including scopes whose module loads during the
    call (the Node package's lazily required kernels). After a timed-out `execute` inside verify,
    later renders draw as before (integrator reran the reviewers' probe). Full suite on the lane
    head: 21,561 pass. Digest unchanged.
  - Merged 28 December, about 21:40: `basalt/family-rejections` `4860e2482` (rounds 65 and 67 and their
    fixes): AgentFlow verify reports source Mermaid 12.2.0 rejects (95(4)) through a port of its
    jison `text` lexer, with no verdict where Mermaid's lexer leaves statement level (link text,
    strings, whole-line `direction`); 0 false warnings over the real AgentFlow diagrams, 2,678
    accepted generated sources and the reviewers' probes; linear (80k characters in 63 ms). A
    comment alone after an `accDescr {...}` closer is a comment line in every family (Kanban no
    longer refuses it), and a statement after the closer keeps its own column. Digest unchanged;
    0 of 656 real diagrams changed; lane check 111 test files pass.
  - Merged 28 December, 21:10: `basalt/kit-cutover` `4a68e0fb9` (rounds 62, 64, 66 and their
    fixes): ER declarations and relationships naming a subgraph are the subgraph (95(3)); verify
    reports unquoted ER `accTitle`/`accDescr` names (95(6)); one `statements` descriptor hook
    answers where each family's statements are for the colon-writing rule, and a refusing reader
    leaves the line to the family's parse (R66-2); Class reads once per request (Class parse 0.88
    of before over 38 real diagrams); verify, describe and the typed body never throw on refused
    text; ER attribute comments draw a control character as `?`. Timing level (1.0002
    [0.9970, 1.0034]); gzip about +2.9 KB on index and ascii, +2.5 KB on svg; digest unchanged.
    Follow-up on the lane: ER attribute names and types under the same `?` rule.
  - Merged 28 December, 19:35: `basalt/layer-reuse` `04e693985` with `basalt/edge-names`
    `aada19786` (round 53 and its fixes; pushed by the construct lane on the owner's yes in its
    session): every surface names a graph edge by one public name computed once per graph, and
    the cross-candidate LayerReuse is deleted (decision 88). `FROZEN` is `ea5180c20df5db26`
    (edge `data-id` spellings only, as round 53 reviewed). Lane check on the merge: digest,
    heap (Basalt keeps 1.5 KB a render less than public) and 232 test files (10,725) pass.
  - Merged 28 December, 18:40: `basalt/engine-errors-2` `b098da40e` (rounds 56, 58, 60, 63 and
    their fixes): one terminal budget of 2,000,000 placed cells per render, charged for every
    document a render draws and scoped per render (the MCP sandbox resets request-scoped state
    around each call); box interiors placed once under their node by one helper Flowchart and
    Swimlane share; the R58-1 attribution rule is one `authoredExtent` descriptor hook; XYChart
    config read in one place. Real terminal output, receipts and ownership identical over 656
    diagrams at nine option sets, except `mermaid-6337` at padding 12, which now draws; the
    stress fixture and subgraph shapes at large paddings are refused cleanly under a 3 GB limit
    (release tree-300 places 1.87M). Terminal timing level within about 1% (timing machine).
  - Next for the readers lane: the AgentFlow part of decision 95(4).
  - Construct lane: `edge-names` and `layer-reuse` done (digest `ea5180c20df5db26`); pushes
    need the owner's yes in that lane's session.
  - Perf check 14:23 on `d1fb69511`: G7(a) 0.648 [0.637, 0.659], 0 of 217 beyond the band;
    G8 passes (Flowchart +66.7 KB, State +70.7 KB gzip over `9dd3e47`, median family
    -5.0 KB); heap after GC 59.5 MB against 61.4 MB. Receipts step 1.12 [1.08, 1.18] of Main
    on `1fd0f9af2` (CI machine 2), the gap decision 95(2) addresses.
- **Known, not fixed** (no real diagram affected unless said). Style lines for
  undeclared targets are dropped on parse and write-back without a warning by
  Requirement (`style`, `class`), ER (`class`), Swimlane and Agentflow (`linkStyle`
  past the last link); 0 of 656 real diagrams lose one. Block header
  line: `block columns 3` refused with `FAMILY_DESCRIPTOR_MISMATCH` though
  Mermaid draws it, `block;` alone a false `EMPTY_DIAGRAM`, a `%%` comment after
  the header garbled by the writer. Requirement `style Z` with `Z` undeclared
  is dropped on parse and write-back. `mermaid-ascii-56` caption geometry in
  LR/RL strict high-contrast (real input, `test.failing`, geometry: owner). ER
  packing can set two cards edge to edge (1 of 1,500 generated). Code Mode with
  receipts about 5% slower than Main. Open transitions TRANS-13, TRANS-17
  (TODO.md).
- **Where things are.**
  - Review findings: `docs/project/basalt-review.md`.
  - Engineering log, including negative results: `docs/project/basalt-perf-programme.md`.
  - Packages: `docs/project/basalt-kit-plan.md`, waves 0–5.

## Delivery rules

- Commit and push every meaningful checkpoint, and at least hourly as §8.3
  requires. Log the actual commands and outcomes, including failed/not-run
  gates. Never infer a pass from a missing result.
- At each unit of work compare UTC time with the lane's last remote commit.
  After 50 minutes save and push before continuing; the orchestrator checks
  all active lanes hourly, messages at 75 minutes and replaces at 120 minutes.
- Land coherent changes after independent executable verification and review
  of the producer/consumer boundary. WIP snapshots stay on lane branches.
- Keep no more than three writers active in foundations; use the plan's
  higher limit only for independent family ports.
- Every task must deliver behavior, an oracle measurement, or a decision
  needed by the next implementation. No status-only agents, copied inventories,
  tests of tests, repeated full suites, or new approval/reporting layers.
- Keep generated evidence outside Git. Run focused correctness checks during
  development; collect publishable timings only with other workers stopped.
- No family cutover before G1–G8 on its exact revision. Stop and report an
  unmet correctness gate or a family that does not improve speed (§9).

## Initial baseline collection

**Last collection completed at 15:07 UTC; quiet window released at 15:08.**
The fresh functional Fidelity panel and all 19 raw/audit archive members are
[retained in Trident](https://github.com/adewale/trident/blob/f45fba3/results/basalt/fidelity-am06-reviewed.md).
Scored original AM: 3,024 passed, 137 failed, 597 unsupported, 1,086 blocked;
control: 4,844 passed. All 352 jsdom environments per target were observed;
the same 20 import-gap/empty-suite files remain blocked. Original history is
unchanged. This is partial semantic coverage, not full B0/G5 qualification.
Preserve immutable `view-qualified` at `dbf2015` and collection directory
`/workspace/basalt-tools/collections/fidelity-am06-reviewed-dbf2015`.
No collector is active; development checks may run. Basalt's launcher now pins
that reviewed collector in a separate cache; product diagnostics retain `f080278e`.


## Integration record

### 2026-12-28 — An agent's verify, SVG and layout JSON lay the source out once (decisions 92(1), 92(9))

- Merge of `basalt/agent-step` `56376c43f`.
  - `verify` keeps its SVG and layout JSON in the output cache inside a keeping scope
    each surface opens for the outputs its later calls read (library: both; MCP: the
    SVG; Code Mode: what its receipt calls read), so the next SVG or layout JSON of the
    same request is a hit. It keeps nothing an ordinary request would refuse
    (`validateOrdinaryPositionedDrawing` before keeping) and nothing for strict layout
    safety, whose requests ask for a certificate no kept entry holds.
  - MCP verify, preview's verify and `am verify` verify the source text under the
    hosted policy (decision 92(9)), so the verify surfaces agree.
  - C4 and XYChart build one container record per label, so cold and cached layouts
    have the same structure.
  - Review: R40-1, R40-2, R42-1, R42-2, R45-2, R45-3, R46-2, R46-3 fixed; R49-3 open.
  - Correctness (decision 93(3)), CI machine 2 on `84c60bcdc` (the final head with
    `7a2c5b718`): unit suite 21,270 pass, 0 fail; byte limits answer as the base in
    every verify-first order; digest `6025a75ffcc61603`; default and strict sets 0
    differ; MCP, Code Mode and library steps on 656 real diagrams 0 of 32,800 differ;
    232,224 strict and certify answers in 16 orders, 0 differ; the R46-2 case over
    3,000 generated and 3,280 damaged sources, 0 cached answers differ. Timings,
    heap and payload against Main follow; a timing failure reverts this merge.

### 2026-12-27 — Mindmap and Block readers agree with their writers; download depth is gated; State opens sooner; no false MCP memory refusals (decisions 91, 92(3), 92(5), 92(6), 92(10))

- Merge of `basalt/readers` `d0d7ff0db`.
  - Decision 91: Mermaid 12.2.0 reads a quoted Mindmap label as a quote, any characters but a
    quote, a quote; a backslash is text. Our reader took `\"` as an escape, so `root("(a)\")`,
    the writer's own spelling of the label `(a)\`, was refused. The frame scanner, comment
    stripper and writer now share one definition of a quoted label, so the writer's output reads
    back by construction. Where that reading leaves no valid statement (`root["a\" b"]`, which
    Mermaid rejects), `\"` is read as a quote and `verify` reports `UNSUPPORTED_SYNTAX`, as
    before. Also fixed in the class: an icon's text runs to its first `)`, and no false
    `UNSUPPORTED_SYNTAX` for a backtick in a quoted label.
  - Decision 92(10): the typed Block reader reads the header line through the renderer's
    reader, so `block;` gives a block named `;` on every surface, as in Mermaid.
  - 0 of 656 real diagrams change (SVG and typed parse; ASCII, serializer and verify for the 46
    Mindmap and Block ones). Found, not fixed (pre-existing, to the owner): `block;` alone gets a
    false `EMPTY_DIAGRAM`; the Block writer garbles a `%%` comment after the header;
    `block columns 3` on the header line is refused with `FAMILY_DESCRIPTOR_MISMATCH`.
- Merge of `basalt/browser-load` `49aac34f4`.
  - Decision 92(5): `check:browser-lazy` counts each family's sequential download levels from
    the build's metafile (`scripts/build/download-levels.ts`) and ceilings them at today's
    values (5 for the nine ELK families, 4 for the rest; YAML frontmatter adds at most 1). The
    count agrees with Chromium's CDP timings on all 64 real page-open diagrams. Making State's
    Basalt import dynamic again fails it (`state levels: 7 > 5`).
  - Decision 92(6): State's lazy loader starts ELK beside the family module; State drops from 5
    levels to 4 (ceiling 4). 4G page open, real State diagrams, 21 shuffled rounds: early ÷ base
    0.856 [0.847, 0.864], twin 0.863, A/A 0.996, Main ÷ base 1.000; about 275 ms sooner.
    `index.js` +25 B gzip; no other family's download changes.
- Merge of `basalt/mcp-child` `b69c2c20b` (decision 92(3)): a reused MCP render child that exits
  over its 512 MiB budget reruns the call once on a fresh child within its deadline; a fresh
  child over budget is still refused. Back-to-back verify then `render_svg` over the real
  diagrams: 20 false refusals in 22,304 calls before, 0 after; latency within noise (0.965,
  A/A 0.946-0.977).
- Integrator, on the combined merge: repo and core typecheck, digest `941988ad53012461`, focused
  tests (readers 610, levels/lazy/MCP 102) pass, `check:browser-lazy` passes (7,882 B initial
  gzip).
- CI machine 2, full check of `2063c456f` against `da5fd1cd1`: pass, no blocker. Units 21,239;
  ci-local 30 of 31 (the Firefox/WebKit rows, not installed); digest unchanged; 0 differences
  over 656 real diagrams in forms and looks (11,152 rows), option shapes (36,056),
  strict/security (16,506), hostile input (18,000), real CLI (2,624) and the first-render panel;
  G7(a) 0.616 and 0.613 against `5ba757a3d`, 0 slower than the band; G7(b) 1.001 and 1.004;
  first-render panel 0.996 [0.982, 1.008]; heap level. Back-to-back MCP verify then
  `render_svg`, 22,304 calls: 27 `RENDER_MEMORY_LIMIT` refusals at `da5fd1cd1`, 0 here (Main 7 in
  6,560); the other 22,277 answers identical; mean 14.48 against 14.22 ms. 24 concurrent calls,
  an abort and an over-budget source behave as before. Entry 7,882 B gzip (+27); State 28
  requests (+1, about +0.87 KB). Not run: Firefox/WebKit, the Inter subset check (Docker).

### 2026-12-27 — A style value nothing drawn uses draws with a warning; style values are admitted once at read (decisions 87 items 3-4, 89 item 5)

- Merge of `basalt/kit-cutover` `d587e3220`.
  - `267279f50` (89(5)): an unusable style value that nothing drawn uses draws as if absent, and
    `verify` warns `INEFFECTIVE_CONFIG`; a value something drawn uses is still refused, per
    directive. `aa57daef6` (R41-1, R41-2): a C4 tag applies when the legend is visible or any
    carrier of its kind lists it; `verify` warns exactly where each family refuses the value
    once used, from that family's own check, so it no longer warns for values that draw once
    used nor misses Block/Requirement `font-weight:bolder`.
  - `454ebc70b` (87(3)): the Gantt today-marker's style is admitted once at read and kept as a
    record every output reads; an undrawable value is refused in every output for every date.
    `d587e3220` (R41-3) says which values are refused and which are still dropped.
  - `8fa08a77f` (87(4)): Block and Requirement readers admit each directive once and hand layout
    the merged style records; a bad font-size or font-weight on something drawn is now refused
    in ASCII too. No real diagram affected.
  - `2e558aaa1` (87(7)): the PNG font caches are bounded (coverage 4,096 files / 16 MB; prepared
    entries 256 / 1 MB); heap after 60 folders of 40 large CJK fonts 79.3 MB, was 258.4 MB.
- Not done, for the owner: deleting the normalized-source store (exact repeats 3.29x slower,
  9.67x with their own configuration); full versus small palette record (palette lookups are
  0.08% of default render time).
- Lane, on the merged head: units 21,231 pass; digest `941988ad53012461`; heap -1.0 KB a render;
  `check:browser-lazy` and `check:browser-sync` pass (svg 911,949 of 992,793 B gzip, the least
  room at 8.1%). Item 1 adds about 2.5 KB raw, 0.8 KB gzip per sync entry, real code (shared
  style check and family readers); first render 0.9985 [0.9961, 1.0009] with twin builds in
  balanced order. Review round 41 found three minor items, all fixed here. Integrator: repo
  and core typecheck, digest unchanged, 434 focused tests on the merge.

### 2026-12-27 — Two process-wide caches that paid nothing are gone (decision 87, item 7)

- Merge of `basalt/cache-design` `951175028` (from the cache design, decision
  83, whose rules decision 87 adopted). The outline profile table kept up to
  4,096 routing profiles across renders; a later request almost never draws
  the same node at the same place, and within a render the per-node table
  already answers 97.6% of lookups; it retained about 1.8 MB after 2,400
  renders. The number spelling tables kept spellings across renders; numbers
  are now spelled directly. The runtime render contract's inlined list for
  `svg-number.ts` drops the two deleted names (the lazy build refused the leaf
  without it).
- CI machine 2, against `875a3cd9a`: units 21,209 pass; ci-local 30 of 31 (the
  usual Firefox/WebKit row); paint certification 4,031 passed, 0 failed;
  terminal 2,366, 0 failed; G1a passes; digest `941988ad53012461`; 0 rows differ
  in forms, shapes, strict, hostile input, real CLI and 16 looks; old and new
  number spelling agree on 800,010 values and attributes; G7(a) 0.616, 0
  slower than the gate; G7(b) 0.982-1.000; first-render panel 0.993
  [0.984, 1.003]; heap passes; gzip Flowchart -254 B, State -256 B, shared
  core -107 B. Integrator: repo typecheck, digest unchanged on the merge.

### 2026-12-27 — Flowchart and State pages open level with Main on a slow connection

- Found by the browser real-usage benchmark (`basalt/usage-browser`
  `5a6c2ec87`, timing machine, Chromium 4G profile: 170 ms round trip,
  9/1.5 Mbit/s): Flowchart and State pages opened 120-370 ms slower than Main
  `78dc57487` while every other family, and every page on a local connection,
  opened faster. Cause (integration machine, CDP request timings and
  initiators): the lazy family modules fetched Basalt through a dynamic
  `import()` only after the family module and render core had loaded, and its
  15 static chunks only after that, two sequential round trips Main does not
  make (7 levels after the HTML against Main's 5). Bytes did not explain it:
  59 KB more is about 54 ms on that link.
- Merge of `basalt/lazy-depth` `60913dcd3`: `browser-lazy/families/flowchart.ts`
  and `state.ts` import `renderStagedGraph` statically;
  `browser-lazy/native-graphical.ts` and `basalt/flowchart-state-layout.lazy.ts`
  deleted with their readers in the build scripts and render core. The
  lazy-native lifecycle test now fails the first load of Basalt's module and
  checks the render rejects, nothing is admitted or written, and the next
  request loads it again (red on the old code and on a loader that keeps a
  failed result).
- Integration machine, against `36d9ca217`: time to first SVG on 4G, median
  of 7: State 1,950 to 1,576 ms (Main 1,551) and 2,041 to 1,699 (Main 1,697);
  Flowchart 1,678 to 1,299 (Main 1,530) and 2,215 to 1,845 (Main 1,850). No
  family of the 33 gets deeper against the base or Main. Units 21,209 pass;
  ci-local 30 of 31 (the usual Firefox/WebKit row); packed build lazy = sync
  over 656 diagrams in 4 option sets; a failed chunk download in Chromium
  recovers on the next render, as before; `check:browser-lazy` passes with
  unchanged budgets. Requests: Flowchart, State, Agentflow and Swimlane 5
  fewer; brotli -2.5 KB for each of those four; Event Modeling, Sequence,
  Packet, ZenUML, Class and Requirement +1.0 to +1.6 KB brotli from chunk
  regrouping (about 1 ms at 9 Mbit/s). The synchronous entries shrink: index
  -2.8 KB, svg -3.1 KB, ascii -1.2 KB gzip. Integrator: repo typecheck,
  digest `941988ad53012461`.
- `check:browser-lazy` budgets bytes and requests, not sequential depth, so
  it passed this regression (32 requests against a ceiling of 43); whether to
  add a depth ceiling is with the owner.

### 2026-12-27 — Batch 11: ER work budgets, the internal switch removed, one staging predicate (decision 89); add_member reopens at the first rejected line (R39-1)

- Merge of `basalt/kit-cutover` `f60e9ac7c`. ER charges only work its layout
  does, and sorts in ER, Class and shared layout code cost the same on every
  render (`chargeComparisons` counts its own merge instead of `Array.sort`
  comparator calls, which change once the engine compiles the sort); the
  changed ER work-limit outcomes are accepted (decision 89, item 1). The
  internal graph-kit switch, its `current` selection and the basalt unit mode
  are removed, keeping one test that the staged SVG writer and the Scene
  drawing agree (item 4); the unit preload refuses `AM_TEST_BACKEND`. Fixes
  R37-1, R37-2, R38-1, R38-3, R39-2, R39-3. R38-2 (two counted merge sorts
  side by side) stays open pending a work-count sweep.
- Merge of `basalt/edit-reopen` `ebbe7c816` (R39-1): a source-preserving
  `add_member` stops at the first member line Mermaid's single-line rule
  rejects and reopens the class block there, instead of trying a sibling of
  another kind and falling back to a canonical rewrite (Mermaid's own
  annotation example `official/class:classDiagram.md#24`). Its test fails
  without the fix.
- CI machine 2, no blocker on `1864a6f1c`, `c318788fc` and `9c055a665`:
  units 21,206-21,207 pass; ci-local 30 of 31 (the usual Firefox/WebKit row);
  656 real diagrams in 16 forms and 16 looks, shape, port, strict, CLI,
  admission and 64,314 hostile inputs: 0 differ; ER 4,440 sizes: only
  `gen460` changes its refusal code (label limit to route limit); work counts
  equal with a different sort algorithm (0 of 6,513 rows); staging
  eligibility old against new, 144,320 rows with scene assertions off and on:
  0 differ; lazy entry equals sync over 4,592 renders; G1a and G1b pass (the
  reference capture still drawn by the old pipeline, 289 of 289); G7(a)
  0.644-0.656, G7(b) 0.991-0.998; heap passes; payload requests equal for all
  33 families, whole-closure gzip -108 to -236 B. Integrator: repo and core
  typecheck, digest `941988ad53012461`.
- Correction to the previous entry: the +1 KB gzip on index, ascii and svg
  is module order inside a shared chunk, not new code (integration machine:
  same module sets, raw size +2 to +10 B, Brotli +366 B; the rejected-syntax
  table is in none of those entries). Left as is.

### 2026-12-27 — Typed edits: Class members Mermaid can read; Gantt dates with a colon (decision 90)

- Merge of `basalt/edit-fixes` `aeed27214`, found by the real-usage benchmark's
  edit generator. A source-preserving `add_member` copied a neighbouring
  `Name : member` line, writing `BankAccount : +status: String`, which Mermaid
  12.2.0 and 13 reject; it now writes the class block when Mermaid's single-line
  rule (no `:` or `;` in the text) rejects the line. The rejected-syntax rules
  moved to `src/agent/upstream-rejected-syntax.ts`, shared with `verify`. Gantt
  task dates may contain `:` (Mermaid reads task data as `:[^#\n;]+`); `,`,
  `#`, `;`, `%%` and line breaks are still refused.
- Integration machine, against `c06d12aa9`: typecheck, lint; units 21,215 pass;
  ci-local 31 of 32 (the usual Firefox/WebKit rows); packed build; digest
  unchanged; 80 agent, MCP and edit test files 2,691 pass; verify output
  identical over the 656 real diagrams in three spellings each and over 5,132
  edited sources; SVG, receipts, layout and verify identical in 16 looks.
  Edit generator outputs rejected by Mermaid 12.2.0, among originals Mermaid
  accepts: 14 to 0 (the remaining 8 are in a Swimlane fixture whose own header
  Mermaid rejects). Generated Class adds rejected 564 to 0 of 714; Gantt dates
  in three formats 0 rejected. Gzip index +1,036 B, within budget (the editor
  now imports the whole rule table). Integrator: repo typecheck, digest
  `941988ad53012461`. Not run: Firefox, WebKit, test:mermaid-modern, Node 24.

### 2026-12-27 — Batch 10: review rounds 34 and 36, heap fit, receipts on demand, G7 against the reference

- Merges of `basalt/construct` `cb3bb807a` and `basalt/g7-reference`
  `35d941bb3`. Fixes R34-1..R34-5 and R36-1/R36-2 (see the review log);
  decision 82's heap fit from render 900 over 1,500 renders; request receipts
  built only where a receipt bound could be crossed (G7(b) back to the
  reference's level); G7 timed against the pinned reference (decision 87);
  `eval/basalt/reference.test.ts` in the unit suite.
- Integration machine, combined tree (`cb3bb807a` + `35d941bb3` +
  `8e91793b3`; the backend since differs by docs only): units 21,212 pass in
  default, basalt and current modes; digest unchanged in all three; G1a/G1b
  pass; ci-local 31 of 32 (the usual Firefox/WebKit rows); 4,500 generated ER
  sources on 6 surfaces, 800 State concurrency sources, R31-1's boundary and
  1,150 receipt-limit inputs 0 differ; gzip index -905 B, browser -1,084 B.
  On the batch's code: G7(a) 0.608 [0.598, 0.619], 0 of 217 slower; G7(b)
  1.000-1.027 in both load orders (the base itself 1.114-1.137); heap gate
  passes; 656 real diagrams byte-equal in SVG, receipts, PNG and themed.
- Integrator, merged tree: repo and core typecheck, lint, digest
  `941988ad53012461`. Not run: Firefox, WebKit, test:mermaid-modern, Node
  24, macOS, Windows.

### 2026-12-26 — ER on Basalt (decision 77)

- Merge of `basalt/kit-cutover` `e2fc67d4d`. ER renders on Basalt by
  default; its old layout and drawing are deleted. A subgraph related to
  itself, which crashed, now draws. ER's frames, arches and detours load in
  the browser only when a diagram needs them. Review findings fixed on the
  branch: R31-2, R32-2, R35-1, R35-2, R35-3; R35-4 is listed as TRANS-20.
  Batch 9 was merged into the branch with ER's three re-checks of authored
  style dropped (admission now happens once in `admitErModel`; removing that
  one call makes the hostile-style sweep report 144 groups of differences).
  Checks on CI machine 2 (Agent H), this head against `fc7433eef` (the base
  differs only by the review log): digest unchanged in three modes; 656 real
  diagrams × 17 forms × 3 modes, 16 looks, shape, generated, hostile, CLI and
  strict/describe sets: 0 rows differ; ER set, 4,440 sources: only the 900
  self-related subgraphs differ (they now draw); ER style admission, 18,900
  sources × 8 surfaces: 0 differences, messages included, no script, handler
  or external reference in any SVG; packed browser build 0 of 660 differ.
  Units 21,195/0 in three modes; core and repository typecheck pass; the lane
  ran its own full suite (21,195/0) and lane-check. Speed, thread CPU, two
  copies per arm, outputs identical: 26 ER first 0.971 [0.927, 1.036], repeat
  0.989 [0.976, 1.002] against `fc7433eef` (indistinguishable; no speedup is
  claimed against the base; against the first cutover `e9dafdef8` repeat
  renders were 0.945); against `8a4fa68c4` no change (round 35 costs
  nothing); 217 Flowchart/State first 1.002 [0.990, 1.014], repeat 1.002
  [0.997, 1.006]. Heap 2,400 × 3 per tree pass (-0.2 to 0.0 KB a render;
  ER's own 0.15 against 0.27 KB). Payload, 33 families: 19 fewer requests,
  -40.2 KB gzip, -28.0 KB brotli; ER 25 → 24 requests, -18.4 KB; Block -0.6
  KB (decision 77's +4.1 KB is gone). C4 grows 0.9 KB and the detours chunk
  carries about 12.7 KB of graph-route code ER does not use, both from chunk
  grouping after the old layout file was deleted; Requirement now shrinks.
  Contract change: direct placement (`placeGraph`) reads an undefined
  dimension as 0 (R35-3). A diagram that needs detours places three times on
  a lazy first render. In the default unit mode ER now runs on Basalt, so the
  `basalt` mode adds no coverage; it is removed in the ER lane's next batch
  (decision 87). Not run: Firefox, WebKit, the Inter subset (Docker),
  test:mermaid-modern, Node 24, macOS, Windows.

### 2026-12-26 — Strict and sketch-look Flowchart SVG names a taken made id `(part)`

- Strict (`layoutSafety: 'strict'`) and hand-drawn Flowchart SVG now writes
  `…(part)` for a part whose made id an author took (`node-shape:A --> A`,
  `A node-shape:A@--> B`, a node `group-rect:S` in subgraph `S`), as the default
  SVG already did; the old painter wrote the same `data-id` twice. A fix of a
  base defect (R34-4), on hostile ids only; covered by the `(part)` rows in
  `builtin-family-layout-backends.test.ts` (red at `6d0a59d10`).

### 2026-12-26 — Batch 9: style values admitted once (decision 81) and the route stage observer (decision 86)

- Merges of `basalt/style-admission` `2882a2a2f` and `basalt/route-observer`
  `e29ec151d`. A Venn bare style value is read as its source text span, so
  `stroke-width:3px` (and `12px`, `1e3`, `1e3px`) draws like its quoted form;
  `stroke-width:1e7` on a Venn text node, formerly drawn as width 1, is
  refused like its quoted form (decision 87). Authored paint is admitted once
  where each family reads its styles; the re-checks in the colour resolver,
  ER and Class are removed. A bad Venn paint or width now reaches
  `layoutMermaid` as a layout-hook failure, as in other families, and verify's
  reason gains that prefix. The route stage observer reports a stage as run
  only when it ran and kept its writes (bundling: 154 → 104 reports on the
  217). One CI pass on the integration machine, review round 35 (no
  correctness finding). Output: digest unchanged in three modes; G1a passes;
  G1b 818 renders, 0 differ; 656 real diagrams byte-equal across 16 looks,
  receipts, strict, verify, layout JSON, late and certified receipts, PNG and
  34,768 themed SVGs; 4,200 generated sources; about 284,000 non-Venn style
  results unchanged. Units 21,205/0 in three modes; ci-local fails only the
  Firefox/WebKit rows. Speed: no measurable change (first render 0.996-1.002,
  repeat 0.998-1.004, every interval includes 1): the re-check removal is
  simplicity, not speed. Heap flat. Index -55 B gzip. Not run: Firefox,
  WebKit, test:mermaid-modern, Node 24, macOS, Windows, the editor worker,
  host-registered families or themes.

### 2026-12-26 — Batch 8: review round 33's fixes

- Merge of `basalt/r33-fixes` `6b2878e26` (R33-1, R33-2; design, identical
  output). G's narrower final check was withdrawn (decision 85) and is not in
  this batch. One CI pass on the integration machine. Output: digest unchanged
  in three modes; G1a passes; G1b 818 renders, 0 differ; 656 real diagrams
  base-identical across 16 looks, receipts, strict, verify, layout JSON
  (25,584 rows), late and certified receipts (7,872), PNG (3,936); 34,768
  themed SVGs; 4,200 generated sources; 8,000 post-selection faults identical
  to base. Units 21,245/0 in three modes; ci-local fails only the Firefox/WebKit
  rows. Speed: no measurable change on the 217 or the 439 (first render
  0.999-1.002, repeat 0.998-1.001). Heap flat. Index gzip -69 B.

### 2026-12-26 — Decisions 71 and 78: Basalt serves every Flowchart/State consumer; the old painter and layout are deleted

- Merge of `basalt/construct` `c6eeb4926`. Basalt now serves every Flowchart and
  State consumer (layout JSON, receipts, strict, verify, ASCII/Unicode, editor,
  browser); the old graph painter and the old Flowchart/State layout
  orchestration (`layout-engine.ts`, `passes/index.ts`, the original Swimlane
  path, about 80 functions only they reached, the per-stage parity tools) are
  deleted (non-test src +542/-4,074). G1a, G1b and the heap gate take their
  baseline from a one-commit clone of `5ba757a3d` fetched in the job, outside
  the repository; a failed fetch fails the gate. The route-contract budget
  arithmetic is exported with a table test. Also R31-1 (output options inside
  the receipt's budget) and the browser plain-chain check. Flowchart and State
  hooks now refuse an edited layout (decisions 61, 71; CHANGELOG entry due with
  R34-2). One CI pass by Agent H and review round 34 (no blocker; R34-1..R34-5
  are fixed in the follow-up batch). Output: digest unchanged in three modes;
  656 real diagrams in three modes byte-equal on every surface (SVG, receipts,
  certify, strict, verify, layout JSON, ASCII/Unicode, PNG), 16 looks (20,992
  rows), 1,702 generated sources, 2,624 CLI calls; G1a passes; G1b against the
  reference 0 of 289 differ; 822 records identical. Units 21,191/0 in three
  modes; ci-local 31 steps pass, only the four Firefox/WebKit rows fail. CI
  jobs from a cold clone: reference built in 2 s, no second install, quality
  job 417 s against 405 s. Speed unchanged (first render 1.002 and 1.008,
  receipt 1.003, twins; the lane's 0.987/0.981 did not reproduce). Heap flat at
  2,400 renders. Payload, gzip against backend: Flowchart -23.6 KB, State
  -23.5 KB, Architecture -17.8 KB, Agentflow -17.5 KB, Swimlane -16.7 KB, Use
  Case -16.0 KB, ER -4.3 KB, C4 -1.7 KB; Requirement +1.4 KB; seven families
  +0.36-0.38 KB, twelve +0.13-0.16 KB, Class +0.04 KB, all within budget; nine
  families make one more request. 123 test titles removed and 62 added; the
  inline-style injection tests are a table through the public renderer
  (384 hostile sources identical and clean). Not run: font-subset check
  (Docker), Mermaid reference suites, tarball consumers, macOS, Windows,
  Firefox, WebKit.

### 2026-12-26 — Batch 7: per-render style work and on-demand certificate records

- Merge of `basalt/batch-7` `fa473318b` (identical-output programme work):
  the default theme's root style and stylesheet are written once from module
  constants on first use, with a constant colour-phase key and a scoping
  template, and checked once (Agent I); Scene drawings build certificate
  records only when a certificate is read (Agent G). A Venn admission change
  was taken out (it refused valid Mermaid that drew before; see the 3px fix
  separately). One CI run on the integration machine and review round 33
  (R33-1, R33-2: design, no output effect). Output: digest unchanged in
  three modes, G1a/G1b 0 differences, 656 diagrams × 53 theme and look
  settings byte-equal (34,768 SVGs, shuffled order too), certified and late
  receipts equal, PNG equal, Venn matrix equal. Units 21,245/0 in three
  modes. Speed: Flowchart/State first render 0.984 [0.963, 1.012] here,
  0.987 / 0.984 in Agent I's twin panels; the other 439 real diagrams
  0.972 [0.970, 0.975]. Heap flat over 2,400 renders. Payload: index +769 B
  gzip (style work +447, deferred records +322).

### 2026-12-26 — Batch 6: PNG chunk CRC table and the editor's PNG receipts

- Merge of `basalt/batch-6` `cfae917c5` (decision 76 programme, identical-output
  work). The PNG chunk CRC-32 uses a 256-entry table; the editor worker posts
  PNG receipts without the certificate the caller did not ask for (posting
  copied the receipt, which read the lazy certificate and redrew the diagram).
  Text receipts keep their terminal certificate (the editor's text contract).
  One CI run on the integration machine plus Agent H in Chromium; review
  round 32 (no correctness finding; R32-1 below). Output: SVG digest
  unchanged in three modes, G1a/G1b 0 differences; PNG bytes identical on
  651 real diagrams in two styles, every chunk CRC equal to zlib's. Editor in
  Chromium: PNG redraws 51 → 0, exported bytes equal, editor e2e 55/0,
  browser 22/0. Units 21,243/0 in three modes. PNG render 0.893
  [0.890, 0.897] of base (twins, repeat renders); SVG first render 1.004
  (no change, as expected). Heap flat over 2,400 renders. Payload +66 B gzip
  at most.

### 2026-12-26 — The direct-render port and Swimlane placement (decision 73)

- Merge of `basalt/construct` `d48279711` (decision 73): the direct-render port
  with the round-30 fixes, and Swimlane placement (decisions 65 and 67). One CI
  run on two machines and review rounds 30-31. Output: corpus digest unchanged
  in all modes, G1a/G1b 0 differences, 16 looks with receipts, 64,314 hostile
  values, 9,500 + 6,808 generated inputs, 0 differences. Units 21,241/0 in
  three modes; ci-local fails only the four Firefox/WebKit rows. Speed against
  `290d0115a`: first render 0.957, repeat 0.806, with receipt 0.967 (eight
  orders, but two base copies beside one candidate copy, a design that reads
  the lone copy about 5% slow, so these understate the gain); Agent H's twin
  harness 0.937 [0.920, 0.954] on the 217 is the unbiased figure. Payload:
  Flowchart and State +1.7 kB gzip (accepted by decision 73), request counts
  unchanged; 100 of 217 Flowchart/State diagrams and all 21 Swimlanes no longer
  load the layered solver. Heap: the 600-render gate figure rises 1.4 kB a
  render (2.6 → 3.6-4.0, limit 5); no growth over 2,400 renders. Swimlane: no
  real drawing changes; 2 of 2,943 generated drawings score worse (placement on
  generated input only, so no code under the real-input rule).

### 2026-12-24 to 2026-12-25 — Cutovers, the one-pass writer, construct

Each merge had one CI run and one review round on its exact candidate; the
merge commit carries the evidence. In order on `basalt-backend`:

- `d5ff94967` Flowchart and State on Basalt by default (layer 1 of decision
  41), with admission of authored style values and the final SVG scan
  (decisions 46, 47). `227461d8a` batch 4, the fix for #651 and decision 39
  (layer 2). `7e01d6c5b` review rounds 17-18 fixes and the faster final
  scan. `557d8f8ef` batch 5 (round-15 fixes, backend self-test out of draw
  time, route savings, the general rollback of a pass that worsens its
  metric).
- `fde013648` Class, Block, Architecture, C4, Agentflow, Use Case and
  Swimlane on Basalt, old paths deleted (decisions 46, 49, 53); ER was meant
  to follow with the certification opt-in batch and did not (assigned 25
  December, 22:05).
- `0274bf3b2` batch 6, `e9be4cde2` batch 7 (the one-pass SVG writer; the
  recording writer deleted), `3de653408` batch 8, `43afeac3b` the writer's
  own accounting and outer checks (decisions 55, 56, 59).
- `da600fbee` caption seating in one place, route repair kept (decisions 57,
  62). `92416044c` construct: Basalt's own work units, direct drawing,
  opt-in certification, `uncertifiedLayout` (decisions 45, 52, 56, 61, 63;
  review rounds 26 and 28). `0676869ea` kit-cutover: Swimlane, Agentflow and
  Class drawn from their own rows, edited layouts refused (review round 27);
  its message wrongly says the old renderer was deleted: `renderer.ts` still
  serves Flowchart and State (TRANS-19, decision 71). `ff1e59cad` the
  receipt-text memo (repeat render with receipt read 0.528 [0.520, 0.533]).
- Evidence at `ff1e59cad`: digest `941988ad53012461`, G1b 0 of 818, 0 of 656
  real diagrams changed in 16 looks, units 21,239/0 in three modes, 21,438
  hostile values per pipeline with 0 differences; G7(a) 0.645
  [0.636, 0.655]; peak RSS 342 MB and heap after GC 61.7 MB (base 356 and
  62.8); G8 passes, Flowchart +90.9 KB and State +94.9 KB gzip over
  `9dd3e47`. Review round 29 (everything above since rounds 27-28): no
  findings.
- Decided and not merged: decision 64 withdrawn (68), `basalt/scan-skip`
  unmerged; the two builder timing commits on `basalt/canonical-memo` and
  `basalt/route-reuse` (UTF-8 bound, marker view) not merged: neither showed
  a gain over 12 processes in all load orders.

### 2026-12-24 — Batch 3 merged after CI and review round 12

Batch 3 joins `output-cache` (one bounded output cache; the position, ELK
and inspection caches deleted; review round 10's four fixes), `slow-6337`
(routing shapes as live views; the spatial index holds boxes and paths
only) and `r11` (the marker cache holds plain data).
- **CI, on its own machine, against `ff200e300`:** 17 steps match the
  base. The layout gate passes over 1,099 inputs with 0 broken and 0
  regressed. The default unit suite has no failure left once the deleted
  position-cache tests are gone. Three switch-on tests still fail as on
  the base (`custom-font-geometry`, `layout-optimization`,
  `paint-certification` ER sibling); the cutover candidate and the
  `small-fixes` lane fix them.
- **One real failure, fixed here:** `check:browser-lazy` charged the ELK
  kernel to Timeline, Gantt, C4, Treemap and Block, because the chunk
  holding the solver seam now also holds helpers they load. Real Chromium
  loads fetch no kernel for them, and their downloads shrank by about 12
  KB. The report now charges a dynamic chunk to a family only when a
  module the family imports names it. No budget changed.
- **Review round 12:** no runtime failure in 25,584 comparisons; four
  findings, all with fixes on batch 4's lanes.
- **Timing machine:** G7(a) 0.946 and 0.947 with no diagram slower in both
  runs; G7(b) 1.000; with a fresh `idPrefix` per render, heap after 400
  renders is 52.7 MB against 55.7 MB on the previous head at shipped
  defaults.
- **Size:** non-test `src` is +812 / −2,798 lines; with tests, `src` is
  +1,446 / −6,380.

### 2026-12-23 — Batch 2 merged after local CI

Batch 2 joins `colours`, `fixed-cost`, `packaging` and `outliers` on top of
batch 1. Local CI ran on it against batch 1 (`cafc94583`).
- **Same as batch 1:** every step's status. The layout gate passes against
  `0d00b30f4`. `package` still fails on the 24-file publish manifest.
- **New failure, fixed here:** `src/scene/svg-writer.ts` gained a
  TypeScript parameter property in the colours lane. Node's type stripping
  rejects that, so the Node child processes in `er-multi-class-fidelity`
  and `position-cache-ownership` exited 1 (three tests). The field is now
  declared and assigned in the constructor; the three tests pass in both
  modes.
- **Load-only failures:** `styled-output` and `property-readability` timed
  out under load and pass with their files alone.
- **G1:** the digest `5c26de4c5e29c74a` over 1,312 renders holds.
- **G7(a), CPU time, two runs on the candidate:** 0.971 [0.961–0.981] and
  0.973 [0.963–0.984]; a second pair read 0.973 and 0.975. After the
  re-timing of decision 31, two diagrams stay beyond the band of 1.06:
  `mermaid-4813` (1.101) and `mermaid-6131` (1.086). The `alloc` lane is on
  them.

### 2026-12-23 — Batch 1 merged after local CI

Batch 1 joins `envelope`, `w510`, `frontend` (with the render-style memo
reverted), `terminal`, `route-counters`, `gates` and the decision 18 note.
Local CI ran on it and on its base `e50a927aa`, both on this 4-vCPU
container.
- **Same as the base:** every step's status. The layout gate passes over
  1,099 inputs, with 0 broken and 0 regressed. `package` fails on both: the
  publish manifest lists 24 files, the build makes 79.
- **New failure, fixed here:** four switch-on tests in
  `browser-lazy.test.ts` compared a built-in descriptor's receipt with a
  spread copy's. Since c309a4cb8 the copy is charged for a copy the
  built-in no longer makes (11,418 against 11,013 operations). They now
  compare without work counts, under decision 28.
- **Load-only failures:** `agent-source-preserving-edit`, `layout-worst-case`,
  `property-readability`, `timeline-layout` and `layout-equivalence` timed
  out under load and pass when their files run alone.
- **Still failing, as on the base:** the 3 `position-cache-ownership` tests
  (deleted by `output-cache`), and the switch-on `custom-font-geometry`,
  `layout-optimization`, `paint-certification` ER sibling and
  `parsed-model-handoff` tests.
- **Not covered locally:** the semantic job, other platforms, font subsets,
  the browser lanes, the tarball and published-version checks, and the
  layout gate's slowdown limit.

### 2026-12-22 — Strict/frame/legacy/site checkpoint qualified

Exact clean `a751c9bd0` passes core, pinned repository and complete Node/browser/
ZenUML build; no generated tracked changes. Logs: `strict-frame-site-joined-*`
under Basalt evidence. The canonical lazy gate still fails the same 66 ceilings
across 23 families; no budget is waived. Both public styles preserve 656/656 SVGs.
All 1,302 ordinary calls in Bun/Node/Chromium preserve complete report-mode fields,
events and revisions against 1d, with zero refusals or binding/viewBox failures.
Against frozen9dd, 1,236 paint receipts are exact and 66 retain only conservative
scope limits; no status is more favorable. Original9dd has no diagnostics/events
in its manifest, so those are compared to 1d and across runtimes. Initial sandbox
failures and exact elevated passes remain. Evidence:
`/workspace/basalt-artifacts/g4-r2-a751c9bd0/COMPLETE.md`.

`a751c9bd0` joins lexical-only classic helper delivery: module/compress/mangle
disabled for theme/copy-feedback and shader assets, default ESM compressor
unchanged. Final combined site gate passes: demo 19 requests / 786,257 raw bytes,
5,743 bytes below its unchanged ceiling. Home/examples/editor-empty also pass.
Existing demo/copy E2E5/22, mobile/theme navigation1/19, minifier/global-this/arity/
GLSL contract3/24 and three exact default-module comparisons pass. Matching full
Chromium and headless shell are only in the task's /tmp cache; no launcher,
assertion, security, dependency or measurement changes. Evidence:
`/workspace/basalt-evidence/website-classic-payload-fa37.*` and sibling UI logs.

Quiet single-input profile at a751 uses the same three Flow50 renders as 1d,
same maintained endpoint (finishing excluded), no other runners and stable
source guards. All three hashes/lengths match. Route-caller cloneObject self is
0.164% / 4.830 sampled ms versus 1.873% / 53.280. Shape constructor own plus
clone/copy is 0.758% / 22.346 ms versus 4.767% / 135.608: the change is not merely
reclassification. The under-0.5% target is observed in this capture only; no
end-to-end/G7 claim follows. Index remains 10.601% aggregate; visitLine self is
3.998%, blockers 3.753%, outlineKey 3.024%. Evidence:
`/workspace/basalt-artifacts/profile-shape-fields/analysis/summary.json`.

Public staging is not yet wired. Calling the current native helper directly
would re-resolve the request and bypass the original finished-drawing tier.
The next prerequisite captures backend and final byte spellings in one existing
emission pass, then permits factoring actual cache-owner operations and existing
geometry/layoutCost receipt composition. No fake FamilyLayoutResult, second
serialization/geometry/checker, public option or default cutover is authorized.
G7 and full family qualification remain open; A2/A3 have not started.

### 2026-12-22 — Full CI exposed two bounded regressions

[CI at 9c](https://github.com/adewale/agentic-mermaid/actions/runs/51127235856) completes.
Artifact build/package verification, quickstarts, Node22/current tarball consumers,
browser/site/dist E2E, semantic conformance, CLI/binary, MCP and both platform
isolation jobs pass. Unit shards 1/2 pass; shard 3 has 6,606 passed / 53 skipped / one failed at
route-contracts.test.ts3918. Quality fails only the existing 66 lazy ceilings;
audit/lint/compilation pass. Website demo fails raw 792,393 > 792,000. No full-suite
pass is claimed. Snapshot: /workspace/basalt-evidence/ci-r2-9c-checkpoint.json.

fa37abd9e restores the original9dd borrowed legacy check, lost in dc69d58f4,
at its original pay(8) point through a private positioned adapter. Native
settlement remains guard-free; fixed C4 rescue is unchanged. The original test
stays untouched and now passes; route contracts 564/6,160 and C4 quality 150/1,501
pass. C4 xmiksay396 bytes and four native geometry/receipt/work controls are exact.
Evidence: /workspace/basalt-evidence/legacy-borrowed-label-guard/.

R2-2 target remains unmet at1d: route cloneObject self 1.277% pooled / 1.873% flow50;
core/index 8.056% pooled, outline/profile 8.325% flow50. All 18 paired hashes match.
Analysis: /workspace/basalt-artifacts/profile-round-two/analysis/. 723b91911 reads
only four frame fields plus unchanged metadata; all six real slab box columns
and their opposite-edge rounding remain intact. Owning 62 tests and four complete
geometry/SVG/receipt/work/event comparisons pass; no after-profile claim yet.

The source-selected strict accounting repair e917eac1d restores original 400k
predicate billing without the report prefix; genuine capture/context still runs
and remains separately recorded. All 24 raw controls have equal operation counts;
20 complete records are exact and 4 retain only prior conservative scope/refusal
differences. Original 2,000/2,600-node false refusals are repaired exactly at
100,822/126,862 operations; report fees and genuine caps/budget failures remain unchanged.
Evidence: /workspace/basalt-artifacts/strict-paint-work/handoff.json.

2aabd6471 minifies module initializer delivery: the isolated demo passes at 791,980
raw with 19 requests and existing demo E2E/minifier controls. The combined strict
source adds 86 bytes and fails at 792,066, so that intermediate pass is not final.
The site lane is applying lexical-only minification to owned theme/shader assets
(module/compress/mangle disabled), preserving globals/this/control flow, and
checking the combined source. No budgets, measured graph fields or checks change.
Canonical joined checks and fresh profile are pending; no cutover.

### 2026-12-22 — Combined R2 source qualified; performance still open

At exact clean `1d8cd3309`, core retry and pinned repository checks pass, followed
by the complete `bun run build` (Node ESM/DTS, browser IIFE/lazy and ZenUML).
Initial core failure is a single optional saved-array assertion; `1d8cd3309`
reverses assertion sides without changing runtime logic. Red/green logs remain:
`/workspace/basalt-evidence/round-two-joined-{core,core-retry,repo,build}.log`.
Public default and registered look:tufte each preserve all 656 original SVGs.
Ordinary 217×2 in Bun 1.4.4, Node 24 and Chromium completes 1,302 calls with zero
refusals, unexpected field/event/revision differences or local-binding failures.
Per runtime, 412 paint receipts exactly match original9dd and differ from cdd
only by proven conditional scope removal; 22 retain conservative scope. No status
is more favorable than original9dd. Source guards remain stable. Initial Node
spawn and Chromium socket EPERM failures are retained; exact elevated runs pass.
Evidence: `/workspace/basalt-artifacts/g4-r2-1d8cd3309/`.

Route projection `2ad2cdee5` builds edge data at actual row writes and shares
current/proposed node-shape reads. Staged copy programmes remain unchanged.
Claim absence/undefined, in-place junction mutation, original data pointers and
LIFO undo are covered. Independent contracts review finds no concrete regression.
Thirty-five focused tests pass, plus 13-file lint and canonical joined checks.
The initial missing-node-ID regression is retained and repaired before source
integration. The R2-2 CPU target still awaits the new profile analysis.

Canonical browser gate still fails 66 byte ceilings in the same 23 other families;
none is waived. Current public startup gzip is 7,541 bytes; budgeted Flowchart /
State are 482,867 / 479,830, within their existing ceilings. These are current
public request graphs, not Basalt cutover payload qualification. Raw failed gate
and separate measurements: `round-two-joined-browser-gate.log` and
`round-two-browser-measurement.json` under Basalt evidence.

Quiet 17:39–17:43: ten serial captures (27 inputs, forward/reverse order), with
all other workers stopped, preserve all 270 hashes and clean source guards.
The full endpoint consumes final paint/security/digest. Current / before06cc
ratios are 0.794 / 1.037; current / current-public 0.994 / 0.930; current /
original9dd-public 1.127 / 1.216. Public A/A is 1.190, current-full 1.114,
before-full 0.853. This is noisy cold diagnostic evidence, not a speed win or G7.
Current full peak RSS is 327.5–329 MB versus before 341.4–342.6; post-GC heap
61.5–61.6 versus 61.6–61.9 MB. Original-public heap is 52.9 MB. Seven maintained
endpoint CPU profiles (finishing excluded) are collected separately for hotspot
analysis. Evidence: `/workspace/basalt-artifacts/profile-round-two/`.
No family cutover; A1–A3 remain unfinished.

### 2026-12-22 — Maintained declaration repair and final recorder cleanup

`44f147b30` pins a narrow Bun patch for tsup 8.5.1: cached compiler options retain
the resolved tsconfig directory, so same-project entrypoints share a TypeScript
programme. Actual seven-entry baseline fails OOM; the fixed API and ordinary
CLI ESM/DTS builds pass with the original heap, compiler options, resolve and
plugins. All seven entry declarations are emitted; all 13 declaration artifacts
are byte-identical between API and CLI builds. Five programmes / 6,172 loaded
instances become one / 1,342 paths. A real two-tsconfig/four-entry build preserves
distinct exactOptional rules; an intentional type error still fails TS2322.
Deleting/reinstalling tsup with the frozen lock reapplies the exact patch.
Evidence: `/workspace/basalt-evidence/dts-programs/` and corrected seven-entry logs
in `dts-oom-7d739/`. Superseded 15-entry CLI probes remain labelled as such.
No limits, entrypoints or checks are omitted. Node 24.24 CI/full browser build
verification is pending; the maintained patch is version-specific.

Main's frozen-lock/script-disabled install first fails on sandbox EROFS temporary
storage. The original log is retained; unchanged elevated replay installs the
one patched package and its exact lines are verified, with no tracked changes.

`7f64ccc00` catches only explicit PhaseALimitError (still RangeError, same messages).
Unexpected TypeError/RangeError propagates by identity after original payments.
The retained red regression passes after the change; eight owning controls /
1,149 assertions cover depth, atomic exhaustion, caps and a known failure.
`68f26d9d7` removes remaining own-icon/label-declaration comparisons and an
unreachable companion helper. Required closed programme/presence/resource gates
and finite/CSS/XML emission safety remain. Final 14-case complete proof remains
exact against clean360, including geometry/revisions/indices, SVG, all receipts,
work and refusals. Fifty-six ordinary/depth/payment-boundary comparisons preserve
every atomic payment/exhaustion outcome. The recorder lane is stopped. Combined
canonical checks and broad replay follow the remaining R2 projection source.

### 2026-12-22 — R2 direct recorder and cold Swimlane joins

`151a23db1` joins R2-4: the cold Swimlane path calls the existing normalized
projection/final-family policy without encoding discarded graph/cache roots.
Cache-fill/hit encoding retains its original record order and dynamic fields.
Thirteen focused tests / 350 assertions and lint pass. Seven programmes across
21 cold/fill/warm calls are raw-JSON exact for SVG, full layout/paint receipts,
creation/emission work, events, measurement queries and retained programme.
Evidence: `/workspace/basalt-artifacts/swimlane-cold-assessment/`.

`4889c87fd` joins R2-1: actual slab indices replace sourcePointRefs and recipe
self-checks. Original curve return sites report source endpoint indices; derived
endpoints/controls still append in the same order. No routing math is copied.
Recorder refusal sites fall from 150 to 93, with closed-programme/resource gates
retained. Owning writer/certify tests pass 86 / 28,585, plus explicit repeated
source/zero-radius/curved endpoint controls. Fourteen clean old/new cases exactly
preserve raw geometry columns/revisions, connector indices/commands, SVG, complete
receipts/work and refusals, including 63/64 caps and 28,005-point pressure.
Evidence: `/workspace/basalt-evidence/recorder-direct-bindings-comparison.*`.
Joined canonical checks and combined broad replay are pending after the remaining
R2 units; no new timing result or cutover is claimed.

The corrected seven-entry DTS probe also fails with the CI worker OOM. It finds
five retained TS programmes with 6,172 source-file instances / 1,342 distinct
paths: a cached config read loses the resolved tsconfig directory. A disposable
three-line fix preserves that directory; the unchanged seven-entry configuration
then emits every declaration with one programme and default heap. Evidence:
`actual-seven-{counts,fixed}.log` and programme groups under the DTS diagnosis.
This is a successful diagnostic fix, not yet the maintained CLI build proof;
the lane is packaging an isolated reproducible dependency patch.

### 2026-12-22 — Joined checks pass; round 2 accepted

`ed3b74440` removes three key-to-itself reference WeakMaps. The lane's 35 tests /
3,090 assertions and six clean controls preserve geometry, revisions, aliases,
SVG, work, complete receipts and refusals. Independent oracle review finds no
concrete regression in actual slots, staged values, private-copy publication or
rollback. Evidence: `direct-route-references-comparison.*`. Joined core first
finds two optional-anchor assertion typing errors; `a01c0533f` reverses assertion
sides without changing identity checks. Core retry and pinned repository checks
pass; red and green `joined-paint-recorder-*` logs remain.

`0c6d86722` deletes the dead nominal publication build projection and its three
obsolete tests. The runtime classes were already removed under decision 8;
type-only imports never enter the hook. Remaining ten projection tests / 272
assertions pass on exact elevated replay, lint/diff pass, and the joined repo
check includes build-config consumers. The audited frozen-lock main install
with scripts disabled succeeds (33 packages, no tracked changes).

DTS is still red in CI. Correction: local `tsup --dts-only` replaces the configured
declaration object, dropping its seven-entry map and `resolve: ['elkjs']`. The
local OOM runs therefore probe 15 JavaScript entries and do not reproduce CI's
exact declaration configuration. This includes the unsuccessful interface-move
experiment, saved outside Git and reverted. Earlier descriptions of those runs
as exact seven-entry reproductions were wrong. Logs remain, reclassified. The
next probe uses the supported build API with the entire configured declaration
object preserved and only `only: true` added. No limit or declaration omission.

Owner round 2 is merged at `360daf6d7`. It reports no correctness findings in
its reviewed range and four actionable design findings. Recorder self-checks,
exception narrowing and discarded cold Swimlane encoding have bounded owners;
shared route projections follow. The prepared broader paint replay waits for
the combined source. No G7 improvement, full G8 or cutover is inferred.

### 2026-12-22 — Conditional paint and dependency repair joined

`320c8fdb4` upgrades dev-only jsdom 26.1.0 to 27.0.1, resolving parse5 8.1.1
without an override. An isolated install with scripts disabled changes only that
dependency closure. Maintained high audit changes from one high finding to none.
All 71 existing DOM tests are covered by the initial run plus scoped unchanged
retry; five initial sandbox EPERM cases and one timeout under declaration-build
contention are retained. Node 24 HTML/SVG smoke and lint pass. Runtime >=22 is
unchanged. Early Node 22 CommonJS require(ESM) compatibility is unverified;
owning execution uses Bun 1.4.4. Main dependencies have not been reinstalled while
the compiler lane uses them. Evidence: `jsdom-audit-*` / `jsdom-owning-tests*`.

`a5c18694c` joins conditional finished-paint binding: final/common context,
no shadow/import, no scalar gaps, fitted visible text, directly named bundled ink
face and no italic runs. Binding completeness is independent of the checker
verdict. Only complete + the original controller's passed verdict removes the
development scope downgrade. Original failures, unknowns, budgets, caps and
refusals retain their behavior. No geometry or fees change. Lane checks pass
102 tests / 29,606 assertions; four-file joined lint passes. All 13 joined raw
public comparisons equal the lane's full records, with stable source stamps.
Six complete report-mode controls exactly match original9dd receipts; strict
ASCII retains the pre-existing work difference (original 210, native 19,427),
which remains open rather than normalized. The 39-case lane comparison preserves
24 failed/unknown records exactly; 15 clear cases change only the blanket scope,
status and resulting strict refusal. Raw evidence and domain limits:
`/workspace/basalt-artifacts/written-marker-inputs/conditional-handoff.json` and
`/workspace/basalt-evidence/joined-completeness-{public,comparison}.json`.
Canonical joined typechecks remain pending; no full G3/G4 or cutover claim.

### 2026-12-22 — Recorder retired; full CI blockers retained

Joined code `b84a1648d` / `b8bd11fbb` retires positioned-only recording and the
unused node-subtree module. Genuine route producers now supply writer tests;
the original drawing is used only on the expected side. The existing inert-href
predicate runs at wrapper emission. Joined checks: 86 tests / 28,585 assertions,
four-file lint and diff check pass. Eleven genuine route cases exactly preserve
SVG, creation/emission work, complete paint receipts and refusals against clean
`cdd`; source guards remain stable. Evidence:
`/workspace/basalt-evidence/joined-recorder-{tests,retirement-comparison}.log` and
the complete comparison JSON. Lane core/repository checks passed; joined checks
are pending behind the declaration diagnosis. Plain initial Swimlane edge
`631827564` independently preserves all fields in 24 cold/fill/warm comparisons.

[Full CI at `7d739f34d`](https://github.com/adewale/agentic-mermaid/actions/runs/51111259435)
failed: the seven-entry declaration worker exhausted its default heap after
ESM success; dependency audit found GHSA-wp8c-jm64-5g84 in jsdom's parse5 7.3;
browser payloads still exceed 66 ceilings across 23 families. No budgets or
heap limits were raised. A local CLI-override probe also fails with the same
worker error; it is not an exact CI reproduction (see correction above). Lanes own the declaration
boundary diagnosis and an isolated parent-dependency upgrade. No full-suite pass
is claimed: unit/E2E/installed quickstarts were skipped after artifact failure.

CI core/repository checks, lint, native CLI, MCP, cross-platform renderer isolation
and independent semantic conformance pass. The corpus audit reports 4,448 diagrams,
zero hard defects/render errors, 72 soft findings, and paint 4,106 passed / 342
unverified / zero failed. These are public-pipeline results, not Basalt cutover
qualification. The current browser metafile emits no Basalt modules; the existing
non-Flow/State size blockers remain open. G7 remains unmet; A1–A3 remain unfinished.

### 2026-12-22 — Emitted marker/stroke and narrow lane shapes qualified

At clean `cdddc1ac8`, both public 656 style comparisons and all ordinary 217×2×3
runtime calls preserve complete receipts, events and private revisions against
qualified `975`. All 1,302 receipt viewports match serialized roots. Canonical core
then pinned repository checks pass; joined focused checks pass 91/9,156. Evidence:
`/workspace/basalt-artifacts/g4-cdddc1ac8/` and
`/workspace/basalt-evidence/markers-lane-shape-{core,repo}.log`.

Full paint reads now use emitted marker definitions, endpoints/controls and
stroke color/width/dash. Existing contour math remains; exact coincident emitted
programmes use SVG's positive-x direction. The isolated covered-collapse defect
stays specifically MARKER_OCCLUDED/failed. All 39 complete old/new source receipt
comparisons match, including creation/work ledgers, prefixes, variants, partial
budgets and 63/64 caps. Raw evidence/red failures remain under
`/workspace/basalt-artifacts/written-marker-inputs/`. No whole-paint promotion.
Lane shape reads copy only eight consumed fields, with fresh live-frame snapshots,
resolved styles, signed zero and rollback preserved. No later timing claim.

Coordinator correction: root's post-profile send_message did not restart the
completed recorder agent. It stayed safely paused at its pushed WIP; root used
followup_task to restart it at 16:30 and merge the current qualified source. The
remaining positioned-input/test migration is active; it was not falsely marked
complete during the pause. A shared plain initial Swimlane edge record is saved
on its lane, awaiting joined qualification.

### 2026-12-22 — Marker semantics and a rejected performance hypothesis

The first actual-tangent prototype correctly detected a serialized collapsed
curve but lost a sole `MARKER_OCCLUDED` failure under an unrelated opaque cover,
returning unverified. That version was stopped and remains isolated. Raw complete
before/after receipts: `/workspace/basalt-artifacts/written-marker-inputs/`.

SVG defines positive-x direction when the entire path has zero length and still
draws markers on zero-length segments. Official source: [Path directionality](https://github.com/w3c/svgwg/blob/main/master/paths.bs#L945),
blob `6a9107ccf5f0b7243fa271faa815afd7b76adc18`; exact excerpts are retained in
`/workspace/basalt-evidence/svg-degenerate-marker-spec.json`. Independent Chromium
and resvg pixel checks agree: auto equals explicit0, differs from90, and paints
84 pixels for fully coincident line, quadratic and cubic programmes. Initial
sandbox EPERM and unchanged elevated replay remain in `degenerate-marker-interop*`.
The revised WIP uses that rule only when every emitted endpoint/control exactly
coincides; its isolated covered case again reports the specific failure. Whole
receipt/cap qualification is pending; no weak failure or raw-tangent fallback lands.

The suspected label-only marker-index rebuild was not observed. Flowchart50 had
85 wrapper resets but39 actual lazy builds; Mermaid3856 had11/9. Every noninitial
build followed an effective route write; label/irrelevant-only builds were zero.
No cache/invalidation change was made. Instrumentation was removed byte-for-byte;
evidence is in `/workspace/basalt-artifacts/marker-rebuild-diagnosis/`. Next work
narrows copied shape metadata while keeping fresh snapshots of live coordinates.

### 2026-12-22 — Query/reference cleanup and emitted viewport qualified

At clean `97f85bf71`, the metadata and index followups preserve all public SVGs
in two styles and ordinary 217×2×3-runtime fields/events/revisions. Actual arrays
now replace post-freeze projection-reference maps. Ordinary metadata readers
borrow presentation; caption readers retain their prepared-block programme.
Lane query maps are gone after auditing their writes; actual copy/proposal
snapshots remain. Index cell duplicates are eliminated before bounds testing.
Two temporary-instrumentation cases reduce bounds tests 20.8%/11.7% with the
same hits; instrumentation is removed. This is work evidence, not a speed claim.

`975b7e8db` makes the existing full paint checker consume the emitted viewport,
including nonzero origin, without another repair. Legacy callers keep defaults.
A regression reproduces the former clipped-root auto-repair false pass; another
checks an already expanded origin. Independent source review finds no concrete
issue. Eleven genuine lane/icon comparisons keep SVG, route, optimization and
all non-viewport receipt fields exact; eight retain raw old/new rounded width
or height corrections in `written-viewport-receipt-differences.json` under
`/workspace/basalt-evidence/`. No slab/layout or SVG geometry changes.

At clean `975b7e8db`, both public 656 comparisons pass. Ordinary 217×2×3 gives 1,302 successful
calls with full receipts/events/revisions exact `97`/`178`. This ordinary cohort has
zero viewport deltas; all 1,302 receipts exactly match the serialized viewBox.
Full raw fields were retained. Evidence: `/workspace/basalt-artifacts/g4-975b7e8db/`
and `g4-97f85bf71/`. The existing OUTPUT_SCOPE downgrade remains.
Core then pinned repository checks pass at test-only followup `e7de05b05`:
`/workspace/basalt-evidence/metadata-index-viewport-{core,repo}-2.log`.
Initial test-tuple typing failure is retained. Owning viewport/certification
checks pass 25/7,924 plus 2 controller regressions; source lint passes.

Basalt non-test lines: 11157; freeze/descriptor/prototype/Reflect/Proxy/
structuredClone counts: 0/0/1/0/0/0, report only. See
`/workspace/basalt-evidence/metadata-index-viewport-counts.json`. No later speed,
complete-paint, G8 or cutover claim. Actual marker binding and final positioned
writer-input retirement remain active; index dependency diagnosis is read-only.

### 2026-12-22 — Quiet measurement at `06cc981cc`

All lane jobs stopped from 15:31–15:37 UTC. Fourteen quick captures cover the
same 27 inputs in forward/reverse order. All 378 hash records match; no render
fails. Four checkout stamps stay clean/fixed through twelve CPU captures.
Evidence: `/workspace/basalt-artifacts/profile-point-index/summary.json` and
sibling raw commands, captures and profiles.

The maintained endpoint excludes final paint/security/digest consumption.
Current/501 is 0.669/0.733; current/index195 is 0.671/0.687. Index195/501 is
0.997/1.067, within noise: no isolated index speed benefit is established.
Current/public is 1.119/0.952. Separately calling `finishWrittenGraphSvg` gives
0.810/0.645× fully consumed501, but 1.309/0.990× current public. Public A/A is
1.289; maintained candidate A/A is 1.097. No family or G7 win follows.
Mermaid3856 remains 1.91–2.87× public; 5060 remains 1.71–2.30×.

Sampled peak RSS: maintained501 845–864 MB, index195 1,051–1,273 MB, current
330–337 MB. Post-GC heaps: 55.8–57.1 / 56.0–57.6 / 58.4–58.5 MB respectively.
Fully consumed current peaks at 341–347 MB with 61.7–62.1 MB post-GC heap.
Peaks fell substantially; retained heap is slightly higher. No GC policy changed.

Profiles cover flowchart50 and five real slow cases at501/current; hashes agree.
Analysis selects actual outer render-observer samples; anonymous point projection
requires a real pathPoints ancestor. Flowchart50 point/path projection self falls
42.45%→0.47%. Current core/index is 11.83% and contract-lanes 7.21%; percentages
have a smaller total denominator, so these alone do not show regressions.
Routing is 75.81% of sampled CPU. Next units address actual index work and route
metadata copies without changing math/receipts. No cutover, peer ratio, warm-cache
G7 or payload qualification is inferred.

### 2026-12-22 — Actual point values, recipe charges and transforms qualified

Clean `178d0a567` passes public 656/656 in default and registered `look:tufte`
styles. Ordinary 217×2 in Bun, Node and Chromium preserves every SVG, route,
optimization, consumed paint, diagnostic, event and private revision against
qualified `19573724f`; the existing scope downgrade remains the sole paint
difference against9dd. Evidence: `/workspace/basalt-artifacts/g4-178d0a567/`.
Core then pinned repository checks pass at `f387cf0ff`, whose only differences
from that replay revision are test fixes and genuine-slab certification seeds.
Logs: `/workspace/basalt-evidence/points-index-recipes-transform-{core,repo}-3.log`.
Earlier core failures (empty guard remnants and optional expected marker ref)
and stopped `g4-9f3a110cd` replay are retained and never counted as passes.

Route reads now borrow actual point/path values; writes/copies and the one undo
log preserve aliases. Two real final-cache programmes and reorder/drop/nested
rollback checks pass. Reader mutability was narrowed without read-time copies.
The separate drawing-only warm projection still allocates; no universal
zero-allocation claim. Recipe-only checks/copies are removed and historical
budget work is explicit Phase A charges at original payment points. Real
resource and writer safety checks remain. Positioned-input retirement is open.

Rotation pivots and enclosing icon matrices now use emitted numeric operands.
Independent DOM regressions, 11 exact consumed-output comparisons and a separate
source review pass. Inline icon attribute declarations on an edge statement
were found to parse as opaque in both source/oracle; genuine media tests now
use standalone declarations and assert emitted artwork. No parser was changed.

Joined focused checks: 110 tests / 48,539 assertions; migrated graph-certify:
15 / 6,897. Basalt non-test lines: 11176; freeze/descriptor/prototype/Reflect/
Proxy/structuredClone counts: 0/0/1/0/0/0, report only. Counts:
`/workspace/basalt-evidence/points-index-recipes-transform-counts.json`.
No new timing, complete-paint, payload or cutover claim.

### 2026-12-22 — SDK, shell and index functionally qualified

At clean `19573724f`, core then pinned repository typechecks pass. Default and
registered `style: 'look:tufte'` public comparisons each match all 656 original9dd
SVGs. Ordinary 217 inputs twice in Bun, Node and Chromium give 1,302 calls with
no failures or runtime/repetition differences. SVG, route, optimization, paint,
diagnostics, events and private revisions match prior `5ac92ca8a`. Against9dd,
the existing explicit paint-scope downgrade is the only paint difference; every
other field is exact. Evidence: `/workspace/basalt-artifacts/g4-19573724f/` and
`/workspace/basalt-evidence/sdk-document-index-{core,repo}.log`. Initial sandbox
Node/Chromium failures and unchanged elevated replays are retained.

Source literal report (not a gate): 11014 non-test Basalt lines; freeze,
descriptor/prototype/Reflect/Proxy/structuredClone counts: 0/0/1/0/0/0.
Details: `/workspace/basalt-evidence/joined-sdk-shell-index-counts.json`.
No later speed, payload, whole-paint or cutover claim. Point-store, recipe and
actual emitted-transform work remains separate until combined qualification.

### 2026-12-22 — SDK, shared document and incremental index join (WIP)

`5772a9e9c`–`6b49f5bd2` join configured Flow Swimlane with the actual cold
producer, shared final writer and mutable cache programme. Eight lane comparisons
preserve frozen-source SVG, optimization and cache behavior. Joined core then
pinned repository checks pass with shared shell `bcc51fb35`.

`49fbdac98` joins incremental kind/role buckets through actual writes and the
existing undo log. Focused slab, route, graph-certify and SDK checks pass:
94 tests, 52,164 assertions. Log:
`/workspace/basalt-evidence/sdk-index-joined-focused.log`. Full replay and quiet
profiling remain pending; no speed or cutover claim. Misplaced review response
text was repaired so each finding names its actual change and remaining checks.

### 2026-12-22 — Decision 11 charge and owned text/Swimlane checkpoint

At `5ac92ca8a`, the C4 metadata walk is a named Phase A charge, computed once
and spent at the original two points. Bulk and unit payments exhaust alike;
both genuine fixture charges are 30,590. All 656 public SVGs match original9dd
in default and registered `look:tufte` styles. Rejected option spellings remain
negative evidence, not qualification. TODO records the charge's required
owner-reviewed deletion at C4 cutover.

Text and compound-child paint now use emitted operands through shared bounds
math. Eighteen comparison cases preserve full receipts and bytes, including
fractional lanes and 63/64-issue caps. Unfitted shaping remains an explicit read
limitation under the existing scope downgrade. The cold Swimlane producer and
shared final writer are joined; SDK/cache dispatch is still open. Index bounds
now skip spare capacity without removing the floating-point fallback.

Canonical core then repository checks pass. Ordinary 217×2 in Bun, Node and
Chromium matches `7122` for every SVG, route, optimization, consumed paint,
diagnostic, revision and event. Only the previously recorded security event
is absent relative to `501`. Evidence: `g4-c4-joined/summary.json` and
`c4-compatibility-charge/{public-default,public-look-tufte,charge-proof}.json`
under `/workspace/basalt-artifacts/`; `written-paint-final-comparison.json`
under `/workspace/basalt-evidence/`. No speed or cutover claim.

### 2026-12-22 — Constructive writer security and source aliases qualified

At `7122af6df`, the final SVG security walk is gone. The same policy decision
consumes checks from actual escaping, prepared text, resolved CSS and emitted
font imports. Fixed typed templates own structure; finite formatting remains
at the writer. Original arbitrary-SVG inspection is unchanged. Publication
versions and remaining candidate/paint source rechecks are also gone; actual
vertex identity, undo, paint predicates and budgets remain.

Owning suites and independent reviews pass. Combined typechecking caught a
shared `map(escapeAttr)` call interpreting the array index as an observer.
The existing sequence-note test demonstrated the failure; a one-line explicit
mapping repairs it. Sequence/multiline tests and canonical core then repository
typechecks pass. Initial failures remain in `writer-escaper-sequence-red.log`
and `owned-writer-combined-core.log` under `/workspace/basalt-evidence/`.

Public SVG is 656/656 exact. Ordinary 217×2×3-runtime SVG, route, optimization,
consumed paint, diagnostics and revisions are exact. Full event differences
are retained: precisely one final-security inspection is deleted per render,
with no other change. New event sequences match across runtimes; natural warm
cache transitions remain. Evidence: `/workspace/basalt-artifacts/g4-owned-7122/`
and `public-owned-7122.json`.

Basalt has 10,508 non-test lines. Literal freeze/descriptor/prototype/Reflect/
Proxy/structuredClone counts are 0/0/1/0/0/0; the prototype check is admission.
See `owned-writer-counts-7122.json`. Complete paint, speed and payload gates are
still open; no cutover or new speed claim.

### 2026-12-22 — Remaining consumer rechecks removed; allocation diagnosis

Local `c63859110` removes viewport revision/source-binding rechecks and consumes
actual writer tape order directly. Paint predicates and budgets are unchanged.
It also replaces point projection's callback with a counted loop and one
path-map lookup. Independent producer/consumer review found no semantic
regression; owning tests and lint pass. This checkpoint is saved on the WIP
remote branch, with combined typechecks/replay and any further speed claim
still pending. The normal branch remains qualified source `5019874fb` plus its
log at `7e045cefb`.

A bounded diagnostic repeated the same 27 cases and four renders per case at
clean `6edd` and `501`, adding memory samples outside timings. `501` has higher
transient peaks, especially on Pele-100, Mermaid-3856 and xmiksay-397. After the
same final GC, both heaps are about 56 MB; RSS is 241 MB at `501` and 370 MB at
`6edd`. Persistent retention and a specific allocation cause are not
established. The extra observations are not speed evidence. Raw samples,
source stamps and limits are in
`/workspace/basalt-artifacts/memory-owned/summary.json`. No default GC or
runtime flag was added.

### 2026-12-22 — Owned stages qualified

At `5019874fb`, admission, slab, route, cache, writer and certification consumers
use owned data. The shared final-cache reader also trusts its typed programme.
Caller checks live at admission; row/reference shape lives in producer types;
algorithm rollback uses one slab log; escaping and finite numbers live at the
writer; each cache owns its insertion copy. Nominal registries, freezes,
descriptor walks, stability closures and duplicate journals no longer defend
those internal properties. Remaining producer rechecks and final rescanning
are open.

Basalt literal counts, report only: 12,450 → 10,503 non-test lines;
freeze/descriptor/prototype/Reflect/Proxy/structuredClone
795/34/19/21/6/6 → 0/0/1/0/0/0. The one prototype check is at admission.
Property-home detail is in `owned-data-current-counts.json`,
`plain-route-property-homes.md` and `plain-final-reader-property-homes.md` under
`/workspace/basalt-evidence/`.

Canonical `bun run typecheck:core`, then pinned `typecheck:repo`, pass.
Owning focused tests and targeted lint pass. The public 656-input SVG replay
is exact. Ordinary 217×2 on Bun 1.4.4, Node 24.19 and Chromium 154 is exact
for SVG, route, optimization, consumed paint, diagnostics, cache events and
private revisions against `6edd`/`e999`. Original `9dd` retains only the known
explicit paint-scope downgrade. Evidence: `g4-owned-501/summary.json` and
`public-owned-501.json` under `/workspace/basalt-artifacts/`.

Two real regressions were repaired, without exceptions: removing C4's original
rescue walk changed its work budget and a frame by 6px; the legacy walk now
retains its original payment order. Sharing undo logs made metadata-only
rollback increment geometry revision; the slab now bumps it only after actual
geometry writes. Red evidence and repairs remain in `owned-c4-*` and
`owned-metadata-revision-*`; all corpus bytes and revisions recover exactly.

### 2026-12-22 — Guard deletion reduces time; RSS and G7 remain open

Quiet measurements, 13:14:49–13:19:52 UTC on Xeon 8573C/Bun 1.4.4, used
maintained `cold.mjs` raw `public quick` / `basalt quick` children and its
`compare` command, then reversed their order. `501`/`6edd` time is 0.330/0.404;
`501`/current-public is 1.442/1.386; `501`/original-public is 1.542/1.669.
A/A ratios span 0.893–1.136. The Basalt gain is clear; the public change is
within noise. Peak RSS increased from 416–421 to 679–705 MB; heap after GC is
55.8–56.1 MB. All 27 inputs in all ten captures have identical output digests
and no errors. Raw data, commands, source stamps and noise are in
`profile-owned/summary.json`. This internal probe excludes final paint,
security and digest consumption. It does not qualify G7. No family cutover.

### 2026-12-22 — Owner-directed deletion, joined checks pending

Decisions 8–9 replace guard compilation. Core, canonical admission, plain route
and SVG source checkpoints are integrated. Ownership now comes from admission
and stage types; actual undo uses one slab log. Writer data uses live geometry,
and its single number formatter refuses non-finite values.

Literal occurrence report, not a test: c566 had freeze/descriptor/prototype/
Reflect/Proxy/structuredClone counts 795/34/19/21/6/6 in 12,450 Basalt lines.
The unqualified working copy has 0/0/4/1/0/6 in 10,626 lines. Remaining prototype
and clone handling is the placement-cache codec. Final SVG rescanning and other
family serialized admission remain open. Exact counts and property homes are
in owned-data-current-counts.json and plain-route-property-homes.md under
/workspace/basalt-evidence/.

Owning checks pass at lane checkpoints. Combined diagnostics found migrations
and real route leftovers. After repairing the first smoke failure, simple Flow
and State SVG match frozen original. Failed evidence is retained. Full corpus,
G3/G4 and speed are not yet qualified; no family cutover.

### 2026-12-22 — Initial constructor qualified; profile attribution corrected

- Integrated `bc2ef93c3` as `1889f400f`: actual initial presentation creation,
  freeze, segment join, reroute count, endpoint refusal, prepared text and append
  now live in the model constructor in their original order. Unknown input
  checks remain live after private copy/certificate edits. Integrated
  `42ca3799c` as `e9998c5e2`: nine stateless callbacks are shared; context
  closures, getters, write adapters and geometry algorithms are unchanged.
  Callback audit found no exposure to authored array methods.
- Constructor owning suites: 143 tests / 4977 assertions, enrollment/inert
  backend guards 2/14, normal Node import, lint/diff/core passed. Callback
  owning suites: 651/48019, lint/diff passed. Root independently ran the new
  mutation guards 2/27 and candidate/viewport 25/129, reviewed the changes,
  then ran canonical core and pinned repo typechecks serially on combined
  `e999`; both passed. No full suite was run locally.
- Clean `e999` public SVG matched all 656 frozen-original inputs. Affected
  ordinary direct replay ran once per 217 inputs in Bun: SVG, route,
  optimization, consumed paint, security and natural cache events match the
  first `6edd` calls exactly. Ten local identity checks pass for every input.
  Original SVG/route/ledger match `9dd`; only the known `OUTPUT_SCOPE` paint
  downgrade differs, with all other fields exact. Evidence:
  `g1-e999/{summary.json,comparison.log}` and
  `payload/public-dispatchcombined656.json`. This does not promote the earlier
  full G4 result to the new revision.
- Quiet back-to-back and reverse-order repetitions, 11:28–11:35 UTC, preserve
  raw children from maintained `cold.mjs` modes and use its comparator. The
  workload is the same as `check quick`; raw data is retained without duplicate
  captures. Basalt after/before: 0.838 then 1.012. Public after/before: 0.933
  then 1.178. The first apparent gain is **not confirmed**. Candidate/public:
  3.080 and 3.133; candidate/frozen: 3.696 and 5.399. Every 27-input capture
  has identical output and zero failures.
- A/A: before Basalt 0.942, after Basalt 1.138, before public 0.886, after
  public 1.119, frozen public 0.779. Sampled peak RSS: before Basalt
  437.1/685.5 MB, after 675.1/766.0 MB. Heap after GC stays 56.5–57.0 MB.
  High RSS repeats but also affects unchanged source, so neither a precise
  code regression nor memory improvement is established. G6/G7 remain open.
- All six profiles repeated three times on candidate/public/frozen, with 54
  matching digests. Root corrected an analysis error: the initial script called
  every anonymous `model.ts` callback a "stability closure". Most of that time
  is actually the `pathPoints` point/reference projection callback. Corrected
  reports use its actual ancestor; other anonymous callbacks stay unclassified.
  Initial analysis is retained in `*.initial.*`, raw profiles unchanged, and
  corrections marked in all three profile folders. Earlier commentary
  attributing roughly half of CPU to custody checks was too broad.

| Input | Route CPU % | Descriptor % | Resolver % | Point functions % | Slab/proxy % | ELK wall % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| generated flowchart-50 | 90.78 | 10.96 | 13.61 | 14.25 | 23.25 | 1.66 |
| mermaid-3856 | 93.40 | 12.13 | 17.84 | 12.89 | 23.10 | 1.06 |
| xmiksay-mermaid-397 | 92.54 | 9.34 | 15.36 | 21.48 | 21.20 | 1.81 |
| pele-100 | 86.76 | 3.52 | 4.69 | 52.41 | 7.71 | 2.95 |
| mermaid-4813 | 80.39 | 9.94 | 10.52 | 10.79 | 18.62 | 2.94 |
| frankenmermaid-14 | 82.00 | 11.49 | 14.00 | 8.32 | 19.29 | 4.36 |

Point functions sums `point` self and its actual projection callback; slab/proxy
sums disjoint trap self samples. Route is an ancestor attribution, ELK observed
inclusive wall time. Evidence/provenance: `profile-e999/` under Basalt artifacts.
Rejected the source-path lookup hoist: altered `Array.from` or inherited
iterators can mutate route versions between callbacks. No fallback, intrinsic
registry or alias-policy change was added. Next is a constructor-owned fresh
point read from live Float64 columns, preserving public columns, raw values,
journals and reference tagging; no coordinate cache or backing buffer escapes.

### 2026-12-22 — Combined performance cuts measured; G7 remains open

- Integrated private presentation compilation `4d89047e1` as `6eddcdcbf`.
  Only actual model-created frozen literals use compiled facts; unknown
  `addEdge` presentations, raw source, nested styles and inherited/missing
  fields retain their live checks. Existing guard/journal state carries the
  facts; rollback, generation and occurrence checks remain active.
- Root ran `bun test --timeout 30000` on custody/post-freeze/final/note/route/
  layout/candidate/viewport suites: 181 passed, 7812 assertions. Focused lint,
  diff check and canonical core then pinned repository typechecks passed.
  Initial lint used two incorrect paths; the corrected invocation checked
  all three changed files. Logs: `presentation-integration-*` under
  `/workspace/basalt-artifacts/profile-f182/`.
- Clean `6eddcdcbf` matched frozen `9dd` public SVG on all 656 inputs, zero
  differences/refusals. G4 ran 217 ordinary inputs twice in Bun 1.4.4, native
  Node 24.19 and headless Chromium 154: 1302 calls, zero runtime/repetition/
  trace differences. Stable results/cache events match `929` and `8d`;
  original SVG/route/ledger match `9dd`. The development `OUTPUT_SCOPE` paint
  downgrade remains explicit; all other paint fields match. Evidence:
  `g4-6edd/{summary.json,comparison.log}` and
  `payload/public-cost-combined-public 656.json` under Basalt artifacts.
- All workers stopped for quiet captures, 10:58–11:09 UTC. Preserved `f182`
  separately; its driver changes only four import locations in maintained
  `cold.mjs`. Back-to-back `check quick` ratios fell from 4.699 to 3.611
  against each revision's public renderer. Raw 27-input Basalt after/before
  is 0.794 (about 21% less time); all outputs match and every capture has zero
  failures. Public after/before is 0.942, within observed noise.
- Two candidate/frozen-original ratios are 4.867 and 4.632; candidate/current
  public is 3.863 in the first raw capture. Public/frozen: 1.260 and 1.130.
  A/A: Basalt 0.916, public 0.864, frozen 0.963. These local diagnostics show
  a remaining large slowdown, not release qualification or a precise small
  public improvement. Sampled post-case peak RSS: Basalt 421.1–457.0 MB,
  public 303.6–304.4 MB. Heap after GC: 56.3–57.0 versus 58.6–58.7 MB.
- Repeated all six profiles, three renders on candidate/public/frozen: all
  54 digests match. Raw captures, exact provenance, profiles and analysis are
  `/workspace/basalt-artifacts/profile-6edd/`; generated reports stay outside
  Git. Table attribution uses the same actual observer call tree and separate
  CPU/wall denominators as before.

| Input | Route-pipeline CPU % | Descriptor CPU % | Resolver CPU % | Point callback CPU % | ELK wall % |
| --- | ---: | ---: | ---: | ---: | ---: |
| generated flowchart-50 | 93.41 | 23.67 | 16.17 | 9.44 | 0.87 |
| mermaid-3856 | 95.14 | 22.19 | 21.83 | 8.40 | 0.64 |
| xmiksay-mermaid-397 | 92.49 | 12.67 | 13.64 | 17.56 | 1.73 |
| pele-100 | 89.02 | 5.19 | 5.95 | 20.07 | 2.32 |
| mermaid-4813 | 81.66 | 16.95 | 12.79 | 8.31 | 3.08 |
| frankenmermaid-14 | 88.66 | 24.07 | 17.02 | 5.29 | 3.34 |

The point callback column corrects the original broad "model closure" category;
remaining anonymous callbacks are 0.47–1.23%, not classified as stability checks.

The initial presentation factory still publishes through the unknown-input path,
and model verification repeats its original baseline checks. Next: move that
actual literal birth into its owning constructor and compile only immutable
facts, keeping arbitrary caller inputs fully checked. Public-path investigation
continues before another edit; feature work and family cutover remain paused.
At 11:03 UTC remote heads confirmed main `6edd`, custody `4d89047e1`, public
`5d76050ed` and both paused feature checkpoints. The owner's watch was consulted:
latest 10:27 at `a2cc43207` reports 4.24× frozen original, A/A 0.96, public
1.30× and 216/216 matching outputs.

### 2026-12-22 — First performance cuts, functional checks complete

- `09eea8d45` compiles the admitted own-field path: each read still checks its
  live own data descriptor/value, prototype and exact-key constraints. Initially
  inherited/missing fields retain the full resolver. Independent review found
  no admitted-input trap-order or safety change; 152 custody/final/note/route/
  layout tests and 7640 assertions pass.
- Integrated `5d76050ed` as `d49df6217`: only the two readonly blocker queries
  reuse live adapters by context. No geometry/index/eligibility is cached and
  write-extended adapters stay fresh. Cache audit, 564/6160 route-contract checks,
  15/64 focused controls and all 656 frozen SVG comparisons pass at clean `5d`.
- Combined candidate/viewport 25/129, lint and serial core/repo pass. Logs:
  `own-field-check-*`, `blocker-adapter-integration-*` and
  `own-blocker-combined-candidate.log` under `profile-f182`; oracle evidence is
  `public-cost-*` under payload artifacts. No after timing or speed claim yet.
  Constructor-born presentation compilation and the affected corpus/runtime
  replay remain active; feature implementation remains paused.

### 2026-12-22 — Owner performance priority and quiet before profiles

- Remote advanced during the checked integration push. Fetched and preserved
  owner commits `f0fb6274f`/`a2cc43207` in merge `f18269428`; only plan/probe
  files changed, renderer source remains the qualified `929` source. Owner
  decision §10.7 now takes priority before more checking code lands.
- All lane jobs stopped and WIP was pushed before quiet captures. Bun 1.4.4,
  ELK and position caches disabled; artifacts are in
  `/workspace/basalt-artifacts/profile-f182/`. The first 27-input quick check
  reports Basalt/current-public 4.071× with 27 identical outputs, zero failures.
  Two retained raw repetitions give 3.873×/3.565× against current public and
  5.843×/4.676× against frozen `9dd` public. G7 remains unmet.
- A/A geometric-mean ratios: Basalt 0.995, current public 1.081, frozen public
  1.243. Public-path noise prevents a precise small-regression or cause claim.
  Sampled post-case peak RSS: Basalt 410.5–557.4 MB, current public
  304.9–307.2 MB; heap after GC 55.4–56.3 MB versus 58.4–58.6 MB.
  These are local diagnostic captures, not a Trident release qualification.
- Profiled each requested input three times on Basalt, current public and
  frozen public: all 54 output digests match per input/nonce across paths.
  Raw profiles, run records, summaries and comparator remain outside Git.
  Bun inlined the named external marker; summaries use the actual outer
  `withRenderStageObserver` call tree to exclude imports, hashing and GC.

| Input | Route-pipeline CPU % | Descriptor lookup CPU % | Field resolver CPU % | Observed ELK wall % |
| --- | ---: | ---: | ---: | ---: |
| generated flowchart-50 | 91.97 | 26.14 | 16.82 | 1.21 |
| mermaid-3856 | 93.89 | 27.21 | 21.92 | 0.82 |
| xmiksay-mermaid-397 | 92.66 | 21.04 | 18.29 | 1.77 |
| pele-100 | 87.60 | 6.99 | 7.01 | 2.04 |
| mermaid-4813 | 79.08 | 23.57 | 14.63 | 2.82 |
| frankenmermaid-14 | 85.55 | 25.19 | 21.33 | 3.84 |

The pipeline column attributes samples by the actual pipeline ancestor,
including custody checks; it is not kernel self time. ELK is the existing
inclusive stage observation, with a different denominator from sampled CPU.
`retainDataFields` re-resolves all captured descriptors/prototype chains on
each verification; `readLayout`, note and final verification nest these walks.
The public profiles show under 0.3% descriptor self time and 65–81% inclusive
layout time, so its slowdown needs a separate source investigation. The next
change must amortize genuine immutable/input checks while retaining mutable,
prototype, accessor, journal, generation and ABA refusals. No guard is waived.

### 2026-12-22 — Lane paint and combined runtime comparison qualified

- Integrated `8675`/`05c` as `fbc3b4669`/`92933e7e3`: closed lane literals
  feed actual path reads; rotated text uses the original matrix and outline
  kernels. Real written d values bind signatures. The original shadow support
  option comes from the authenticated common header, preserving checker work.
- Untouched `9dd` comparison at clean `05c`: 21/21 inspection/evidence/work/
  refusal/final SVG/digest matches with the explicit development paint downgrade;
  504 bounded lexer queries match. Includes five generated pressure controls,
  with 900 lanes reaching 400000 operations and 1000 exhausting source prefix
  at 399999. Passed caption/self-loop controls are not failed-ledger evidence:
  genuine existing 63/64-issue and known-failure controls separately pass 3/18.
  Archived `f617` helper programmes match 20 observer/byte/Get controls; their
  import-locator rewriting is distinct from the untouched `9dd` full proof.
- Root 15/937, lint 9 and serial core/repo pass. Clean combined `929` public
  SVG matches all 656 diagrams, zero refusals/differences. Reused three-runtime
  direct comparison matches all 1302 renders, including stable receipts and
  event traces against `8d`; ten local binding checks pass per render. Paint
  still differs from original only by explicit OUTPUT_SCOPE/status/limitation.
  Evidence: `lane-paint-shadow-repaired-*`, `lane-literal-observer-*`,
  `lane-paint-integration-*`, `public-svg-lane-paint-and-placement-*` and
  `/workspace/basalt-artifacts/g4-929/`. Default internal entry only, no whole
  G4, public package or timing claim. All source revisions stayed clean/stable.
- Complete paint/P remains closed. Actual precompact byte admission is in
  development; raw/color/namespace and per-group/aggregate serialization guards
  remain open. Cold Swimlane constructor/drawing-only join is active. Last
  measured G8 is still the failed `8d` report, not a pass on this new revision.

### 2026-12-22 — Genuine per-lane placement and translation prerequisites

- Integrated `663`/`f37`/`3c07`/`95ff` as `06cd25fe9`/`35c07f232`/
  `6023db431`/`551fed8c7`. Ordinary construction and assessment now have
  shared leaves; the original single production map retains canonical request
  association. Lane placement inherits source execution scopes, runs the real
  19 stages and original placement selector, then discards temporary routes.
- Review found missing post-selection text retention; the original kernel and
  style call now run, including known-icon/custom-profile query order and group
  header recomputation. Frozen `f37` matches 15 source-created lane comparisons.
  Original origin/title translation loops are shared without new arithmetic.
  Route publication carries actual selected subjects: `3c07`'s two extra
  endpoint Gets reproduce red, repaired `95ff` observes zero at publication.
- Clean `95ff` matches frozen `9dd` in 34 source comparisons and all four
  cache weights. Owning 153 plus exact elevated stdin retry pass. Root 31/194,
  lint 11 and serial core/repo pass; `swimlane-placement-integration-*`,
  `swimlane-placement-frozen.*` and `swimlane-primitives-source-frozen.*`
  retain evidence. These are prerequisites: whole cold Swimlane construction,
  drawing-only enrollment and its guard remain unfinished. No cutover claim.

### 2026-12-22 — Direct candidate repeated across three runtimes

- Clean `8d444061d`: 217 real ordinary Flow/State inputs, twice each in
  Bun 1.4.4, native Node 24.19.0 and headless Chromium 154. All 1302 renders
  match frozen `9dd` SVG, route receipts and optimization evidence; zero
  refusals or cross-runtime/repeat differences in consumed paint/security.
  Ten local ownership/finishing checks pass for every render. Fresh symbols
  and instances are checked locally, never equated across processes.
- Original public paint differs in status/issues/limitations: the development
  adapter explicitly retains OUTPUT_SCOPE/unverified. Other paint fields,
  including work/coverage/digest, match. No paint-parity or whole G4 claim.
  Default entry only; this does not qualify the full public Node source entry
  or a published package. Initial rough-backend over-enrollment and sandbox
  failures remain with exact retries. Evidence: `basalt-artifacts/g4-8d/`.
- Both source revisions remain clean/unchanged. Future producer/writer changes
  require affected replay on their combined revision. No timings were collected.

### 2026-12-22 — Source constructors and repaired final gate qualified together

- Integrated07ca/6c3/f017/183 as5677e140b/3a443f51a/c434237c5/4051c81fd.
  Final completion binds actual consumed option values, authentic raw-header
  admission, original paint/refusal, selected nonrewriting security gate and
  original digest to one genuine output/request. Existing output authority
  keeps a once-only completion and reauthenticates repeats. No caller descriptor
  recipe, copied proof, new registry or passed paint status enters this path.
- Preserve actual failures: proxy recipe falsely authorized foreign namespace;
  development issue displaced real64th issue and changed63-issue refusal;
  missing raw-header admission accepted8 old public refusals. All are repaired
  at their owners. Failed issue lists/counts remain exact; nonfailed paint is
  still unverified. Header max1e6 is admitted and actual just-above is refused;
  the initial claimed formatter rounding was disproved and retained separately.
- Clean183/9dd final manifest:298/298 full receipt/evidence/work comparisons,
  278/278 admitted final bytes/security diagnostics/digests and14 matching old
  public refusals. Includes main235/knownfailure64/pressure8, true63/64issue
  ledgers and actual raw-header boundaries. Manifest SHA
  74ab2eaecf269eb468ae4b02ca0d3d3b0a2e7b5e9ff6a6ccb93bf892afe6adf4.
- Integrated934 asd41826fba: coalesced text clusters receive custody only at
  actual source allocations. Existing owner slot distinguishes array birth from
  sealed immutable data; unknown Proxy/method/species/from/split paths remain
  untouched/unqualified. Fresh9/9 viewport126 checks and5/5 text/alias checks
  across8 constructor outputs match9dd; only intended cluster freezing differs.
  The real soft-hyphen239px/one-alternative case now works without guard waiver.
- Integrated988 as746638ec7: shared whole Swimlane controller retains old
  compatibility output, fresh access factory per retry and exact lane-roster
  declaration point. No direct storage/capability/guard is introduced. Frozen
 34/34 source fields/receipts/cache/aliases/mutability/weights/Get traces exact.
  Core found two remaining Group.x/y reads; runtime5be4ce175 uses the existing
  frame reader at those original sites. Default adapter remains identity.
- Root union:413 tests passed plus one upstream stdin EPERM; exact elevated
  retry1/5 passes (414 cases across9 files). Source descriptor2/19 recheck passes.
  Public SVG656/656 exact atd418, lint22 plus frame fix, final core then pinned
  repo pass. Earlier readonly comparison typing is erased5c3a2fba0; all initial
  failures stay in source-controller-custody-final-gate-integration-*.
- No whole paint/P retention or cutover: lane/-90 full read and intermediate
  raw/transformed byte admission remain open. Cold Swimlane constructor is
  active. Standard ESM+DTS build at `ffb5fad89` passed; unchanged canonical G8
  report failed 67 byte ceilings across 24 families. Startup 19381/7543/6685
  and Flow/State pass their raw/gzip/Brotli ceilings; shared core is
  568611/183873/153441 bytes. Artifacts: current-ffb-* in
  /workspace/basalt-artifacts/payload. Integrated header-only dependency split
  `0e9`/`d382` as `e01f5f7f3`/`c262dae14`: shared download shrinks
  2141/768/394 raw/gzip/Brotli bytes; the unchanged gate still fails 67/24.
  Flow gains 195/43/232 bytes of chunk overhead and remains within ceilings.
  Frozen source/cache 30/30 and four weights match; owning 281 plus exact
  elevated IPC retry pass. Root header 20/20, lint and serial core/repo pass.
  `header-leaf-*` retains evidence.
- Integrated unchanged label/default owner split `f47` plus private-sink repair
  `8d` as `1e15656c3`/`8c3935351`. Final standard build passes; unchanged
  runtime/structural checks reach byte gates, which still fail 66 ceilings
  across 23 families. Shared raw/gzip/Brotli is 557087/179862/150307 bytes,
  down 11524/4011/3134 from `ffb`; Flow/State remain within ceilings with two
  additional demand requests. Existing public bindings retain identity; no
  mutable projection sink is exported. Frozen source/cache 30/30 and four
  weights, owning 31/933, root request 7/59, lint and serial core/repo pass.
  `label-private-*` and `label-defaults-integration-*` retain evidence.
  Remaining universal codec/constructor dependencies are live, so payload
  architecture pauses; oracle next checks actual direct-candidate determinism
  across runtimes. No ceiling changes, timing or performance claim.
- Remote watchdog 10:07:54 verified main and both paused feature-lane heads
  within 22 minutes; next due 11:05. Oracle has no active renderer/compiler.

### 2026-12-22 — Actual conditional viewport outcomes retained

- Integrated841019fdb ase55f83377. Source viewport consumes authentic emitted
  components, existing paid work observations and original occurrence context;
  conditional/nonpainting occurrences follow the original decision. Emission
  work is retained once inside the existing component authority, reauthenticated
  before reuse. Numeric envelope arithmetic and lane-path/-90 helpers are unchanged.
- Original128px stroke/28,005-point exhaustion exposed four admitted final-byte
  mismatches: source fixed viewport versus direct expansion. Clean c627/9dd
  now matches all four for bytes/extrema/policy/full receipts/work; four original
  rounded-path refusals remain separately confirmed at backend AND public gates.
  The generic runner still exits1 for its old huge-only refusal classifier;
  an explicit structured domain assertion exits0. No refusal is relabeled a pass.
- Primary235:227 admitted full receipts/evidence/prefix exact plus8 old refusals;
  source216 raw joins/208 admitted output and64 known-failure cases remain exact.
  Full-native SHA0c197dbdb30e781770d125236852a946aa83179a5846eb162fd76c4aa46e4689.
  Root118 tests/23,880 assertions across writer/Swimlane/viewport/cache pass,
  lint4 and serial core then pinned repo pass; conditional-viewport-integration-*
  retains results. No new public selection or performance qualification.
- Final security/digest checkpoint07ca is HELD despite curated208/64 matches.
  Independent final-options-proxy-review demonstrates false request association:
  caller options return actual- for the retained snapshot, foreign- for writing,
  and completion accepts the foreign IDs. Repair must capture actual consumed
  values at original Get sites, preserving low-level behavior and rejecting
  unstable recipes. No new gate/status promotion is adopted from07ca.
- Soft-hyphen constructor repair is also held for actual allocation provenance.
  coalesced-proxy-origin-review proves a privately immutable normal-prototype
  Proxy can return the native filter yet dispatch foreign species to a borrowed
  mutable array. Array birth alone cannot grant immutable custody. Existing
  owner-slot provenance repair is active; unknown overrides remain unqualified.

### 2026-12-22 — Warm Swimlane and original cold viewport search integrated

- Integrated843/b3/35 as2c9a4155a/f36d24d63/458868790. Original closed lane
  paths and raw-pivot -90 headers now write genuine warm Swimlane fields.
  Root review rejected coordinate-equality frame reuse: all actual declared
  derived operands now remain separate, including naturally coincident bodies/
  outlines. Same closed literal driver feeds the existing bounds controller;
  original wide-stroke envelopes and rotated prepared-text bounds are retained.
- Clean35b/9dd:130 warm comparisons exact, including12 repaired wide-stroke
  cases; source constructor/copy30/30 and four logical weights exact. Two direct
  custom-profile cache-bypass refusals remain separate. Original b3 proof58
  and12 failed wide-stroke cases are retained. No cold Swimlane or paint claim.
- Integratedac9/6c/819 as7eaffa95f/3cd30abd4/af0c5f3fa. Original viewport
  wrapping/search uses actual direct candidates, titles before fit comparison,
  fresh per-trial marker execution and root-live handles. Only the winner
  prepares/draws/publishes; ended marker eligibility is never renewed. State
  keeps ordinary no-search behavior. The non-viewport cache branch is unchanged.
- Root found raw callback search escaped its budget:787.40625-wide raw result
  versus473.796875 closed result for the same accepted172px wrap.6c owns the
  whole search budget while inheriting existing callers; independent main
  replay now agrees. Old ac9 report stays unchanged. Clean6c/9dd8-input/112-check
  proof compares raw dimensions/full route receipts, cold/closed/warm SVG,
  cost/uncertified metadata, selected backend decisions and logical work.
  Warm hits do no parser/stage/producer work. Source controller14/14 retained.
- Root runtimeaf0:143 tests/24,323 assertions across7 suites plus cache20/1,054
  pass; public SVG656/656 exact and lint16 pass. Initial core found duplicate
  Rectangle type import, lost rotated-field narrowing and optional expected
  decision-array type. Erased3c48afff4 fixes these; final core then pinned repo
  pass. Evidence warm-lane-cold-viewport-integration-*, public-svg-warm-lane-*,
  viewport-raw-budget-{review,repaired-review,integration} retains failures.
- Cold Swimlane is still guarded and its source controller port is active.
  Soft-hyphen preparation also reveals an existing ordinary-producer refusal:
  newly coalesced cluster arrays lack immutable custody. A constructor repair
  must preserve unknown method/species behavior; the actual Proxy-origin
  counterexample is retained. No guard waiver or passed-family claim.
- Conditional viewport repair841 is qualified on its lane, not integrated here:
  source235/227 admitted plus8 old refusals and64 known-failure controls match;
  four exhausted-capture pressure outputs now match, four old rounded-path
  refusals remain separate. Final security/digest binding and new lane paint
  readers remain incomplete. G8 remains blocked over23 other families;
  no A1 cutover, A2/A3, performance or public selection claim.

### 2026-12-22 — Genuine deferred title operation and winning-only writer

- Integrated22b31e550 as2b010b73d. The existing title owner performs the real
  title operation and retains its actual state/request/source/revision in a
  private class. Callers cannot supply a title, verifier or receipt. Projected
  preparation reads only that operation; the ordinary three-argument writer
  retains its untitled guard. No ownership map or eligibility renewal is added.
- Only consumption prepares/predeclares drawing, runs actual conformance and
  invokes the shared original record/final writer body. Forged/Proxy operations,
  wrong requests, changed geometry and enclosing rollback refuse; title failure
  preserves earlier canvas/routes. Root105 tests/22,705 assertions across four
  owning suites, lint5 and serial core then pinned repo pass. Evidence is
  deferred-title-integration-*. No public rendering/cutover or timing claim.
- Cold direct viewport remains guarded pending the actual search/producer join.
  Each source trial has its own real marker execution; handle lifetime across
  search must not renew eligibility after that execution ends. Rejected trials
  do not prepare, draw or publish SVG/cache. State keeps its ordinary no-search
  behavior. Whole lane path/rotated-text binding and final paint binding remain
  active on the other lanes.

### 2026-12-22 — Full painted-read consumer integrated with explicit final gap

- Integratede732/d4 as3a1629291/48efeebee. Authentic written occurrences now
  feed the original full paint checker through scalar/command reads, original
  paid emission work and existing inspection authority. Original extrema,
  stroke, marker, endpoint, coverage, group reduction and label projection
  controllers stay shared. No Scene/Geometry hydration, d parser, sampled
  coordinate mirror, new allowance or passed receipt is introduced.
- Fresh clean f87(code d4)/9dd:235 cases,227/227 admitted exact for primitive
  inspection, evidence/order/matrices, all six rectangle fields and receipt
  fields/issues/failed statuses;8 original huge refusals remain separate.
 19 genuine setRoute pressure controls reach28,005 points and the original
 400,000-operation exhaustion. Only the explicit written-graph security/digest
  issue and deferred original passed-to-unverified status are excluded. Full
  report SHA34158ff99864d3546130ded83179a46cac81824c916b9e386805d71e203e7ca7;
  prefix227/227 and original216 raw joins/208 admitted output results also pass.
  Failed48 compound signatures+2 exhausted owners and initial frozen-interface
  harness error remain retained under /workspace/basalt-artifacts/writer/.
- Supplemental clean f6f/9dd64/64 full reads/evidence/receipt and output cases
  exact: genuine hidden markers stay FAILED MARKER_OCCLUDED, partial markers
  stay UNVERIFIED POTENTIAL_OCCLUSION, covered captions stay FAILED
  TEXT_OCCLUDED and unrelated-card crossings stay FAILED. Compounds, nested
  media/groups and authored edge-ID collision controls also match. The explicit
  final gap/status exclusion remains; report SHA
  a8a63fe95fe4def50ada14508df1934b7c5454e6cb4193eb383fd20dd73ccd47.
- Root48efe:793 tests/28,133 assertions across9 affected suites and public
  SVG656/656 exact; lint14 passes. Initial core fails only because the pressure
  fixture union inferred optional points; erased7df8c9d90 adds as const to the
  fixture array. Final core then revision-pinned repo pass. Integration logs
  full-paint-read-integration-* and public-svg-full-paint-read-* preserve both
  failed and corrected checks. Type-only import conflict retained ConnectorMark
  alongside the previously repaired original connector-program imports.
- complete:false, unknown-orientation marker signature and final-security/
  digest qualification remain explicit. Actual final binding is next; no whole
  G3, public selection or passed-paint promotion. Viewport winner continuation
 22b and source lane driver843 are saved on their lanes, not integrated here.
- GitHub watchdog07:07 verified all four then-active branch heads; all were
  newer than16 minutes. Next check is due by08:07. A1 cutover/A2/A3 remain open.

### 2026-12-22 — Original viewport search shared; full paint evidence held

- Integratedddf18649a as115544704: the original viewport search loop now reads
  actual placed values through a small adapter. Source dimensions, label/block
  reads, graph cloning, wrapping/hyphen guards, optional work, non-regression,
  decisions and selected optimization sequence keep their original owners.
  Root9 tests/36 assertions, lint1 and serial core then pinned repo pass.
  Clean ddf/9dd source SVG and full receipts match14/14 on seven cold/warm
  scenarios. Cold direct viewport remains refused until its actual candidate
  and winning-write continuation are connected; rejected trials must not draw.
- Exact combined browser source3b98129af (reader bridge plus mutable/leaf
  prerequisites) standard ESM+DTS and emitted runtime contracts pass. Forbidden
  inputs remain0; initial gzip7,544, Flowchart480,335 and State477,307 fit their
  existing ceilings. Overall canonical check still fails66 byte ceilings over
 23 other families. Shared core grows2,305 gzip bytes from earlier7ca; no
  improvement is inferred from removing import cycles. Evidence stays under
  /workspace/basalt-artifacts/payload/svg-leaf-combined-*; svg-leaf is retained.
- Full paint consumer e732 stays on writer. Clean235 native cases compare227
  admitted rows plus8 old huge refusals. Checks, coverage, viewport, attempts,
  repairs, non-scope issues and failed statuses match, but full evidence FAILS:
 48 compound JSON signatures and2 exhausted-shell diagnostic owners differ.
  Expected passed status is deliberately not promoted while final security/
  digest OUTPUT_SCOPE remains. Failed report is preserved; d4ec28a73 repairs
  original field order/child-paint presence and actual failed-capture ownership.
  Owning full writer81/22,543 passes with separate actual runtime reversions
  red for each failure class. Fresh full-evidence comparison is pending, so
  neither e732 nor its repair is adopted yet. No full paint or cutover claim.

### 2026-12-22 — Mutable Swimlane cache fields and lazy SVG reader

- Integrated074/8a as6f7208cbc/6365d2622. The actual Swimlane final constructor
  retains original header report/strict checks, field order and mutability.
  Flat retention reads the actual private clone through the original custody
  proof; public copies gain neither constructor ownership nor shared freezing.
-074 introduced eager backend enrollment through new cache/certification
  imports. Exact detached parent20c enrollment passes,074 fails duplicate
  default enrollment, and8a passes. The repair moves the unchanged custody/
  intrinsic closure and final header read/controller to shared leaf modules;
  original cache/certification exports retain their bindings. No registration
  suppression, injected constructor callback or new authority registry.
- Clean repaired8a/9dd:30/30 full-field/public behavior comparisons exact,
  including aliases, raw Float64 fields, nonfinished/unfrozen state and public
  mutation isolation. All four actual logical cache weights remain exact.
  Root6365:157 tests/1,668 assertions across ownership, final/mutable cache and
  certification suites pass; public SVG656/656 exact, lint5 and serial core
  then revision-pinned repo pass. Earlier integration204pass/2fail is retained:
  enrollment was repaired; the original sandbox stdin failure passed its exact
  elevated replay1/5. Logs swimlane-{mutable,leaf}-integration-* retain outcomes.
- Integrated7ca as02f3ed409: existing lazy SVG build bridge selects the original
  private publication class/issuer/reader unchanged, rejecting unknown captures
  and future constructor imports. Source/Node/default production stays closed.
  Root owning13/281 and lint2 pass; initial esbuild service-stop failures and
  exact elevated owning replay remain in svg-leaf-integration-*.
- Exact clean7ca standard ESM+DTS build and emitted runtime contracts pass.
  Forbidden SVG inputs fall106 to0; Flowchart gzip480,044 and State477,022
  fit their existing ceilings; initial7,549 fits8,000. Canonical overall check
  still fails66 byte ceilings over23 other families. Original failed4708 and
  new svg-leaf-* artifacts remain separate, with no reference rebuild or timing
  claim. Combined mutable/leaf source build/report follows; no whole G8 pass.
- Warm Swimlane writing still requires original lane-group/-90 header emission;
  cold viewport and cold Swimlane remain unsupported. Full paint consumer e732
  is pushed on its lane with complete:false; its frozen/full-receipt pressure
  comparison is pending. No public selection, family cutover, A2 or A3.

### 2026-12-22 — Note/source prefix accounting repaired; payload gate remains failed

- Integrated4708b4654/68c6140e6/a636027bb. Original marker validation,
  literal/attribute/point-map/child-flatMap serialization and original resource/
  reference/verification work are shared by default and typed emission. Actual
  header/occurrences continue their authenticated original allowance. Group
  header bands retain one real path operation/field program consumed by flatten;
  unattempted capture remains absent, not a fabricated successful fact.
- The failed68c State-note/title ledger was a real namespace bug, NOT text/
  immutable block accounting. Its seed DOES have a leader: noteLeader index0
  incorrectly read graph operations[0], reusing its capture and arrow refs while
  missing the genuine note connector250+fragment1 charge. Both independent
  source reads confirmed it. Repair discriminates the actual roster before
  lookup and captures the real leader through original normalization/terminal
  programmes; no82 discount or relabeling. Failed216/200-of208/+82 evidence and
  original/transformed full-module hashes stay preserved.
- Clean repaired source e62ed(codea636)/9dd:216 raw joins exact,208/208 admitted
  backend/final/extrema/policy and actual native allowance/header/exhaustion/
  uncertainty exact,0 missing fields/differences;8 original huge whole-source
  domain refusals remain separate. Projection3109/pathreads11712 and original
  full53 plus real-companion24 controls exact. Native report SHA
  c80446dd2b4abe03dfb3e01119bee11dc9d8b173eb9129ac34ddcdcdc1c29416.
- Root runtime1286e009e:743 focused tests/28,264 assertions across9 suites,
  public default SVG656/656 exact and lint12 pass. Initial core6 diagnostics
  were two missing source-program TYPE imports plus four resulting contextual
  anys, corrected by erased9e61032e4. Final core then revision-pinned repo pass;
  logs owned-prefix-note-integration-* and public-svg-owned-prefix-note-* retain
  both failure and corrected gates. Full native inspection/receipt adapter is
  still incomplete; source creation complete:false is unchanged.
-4708 isolates the unchanged paid metadata walker from shared/plain-data,
  preserving its old export and the existing build bridge's strict two-function
  leaf contract. Actual20c browser-lazy build failed at that added declaration;
  fixed4708 standard ESM+DTS build passes. Canonical payload check STILL FAILS:
  106 forbidden SVG capability inputs. Actual emitted Flowchart gzip1,172,302
  exceeds783,000 and State1,172,325 exceeds782,000; all33 families exceed their
  byte ceilings (99 diagnostic failures), initial7,610 remains below8,000.
  Cause is retained agent/family registration/terminal effects via candidate
  imports, not the source818-module count alone. No baseline rebuild or timing
  inference. Evidence /workspace/basalt-artifacts/payload/4708-* is retained.
- Current-entry SVG leaf bridge repair is authorized only for unchanged actual
  nominal class/read declarations, with unknown value capture/export failure
  guards; source/Node/default constructor stays closed. No stubs, assertion or
  ceiling weakening; future Basalt selection needs its own fresh G8 proof.
  The later integration record above adopts repaired mutable constructor/copy
 074/8a and reader bridge7ca; lane-header writing remains unsupported.
  No cutover/A2/A3.

### 2026-12-22 — Closed upper-cache lifecycle and source Node interoperability

- Integrated code-only181c5a931/452fed7ab/2d58136a3. The original closed
  source/options/resolution entry selects and checks the actual production,
  captures final fields/real family report before drawing and publishes only
  through its private live constructor capability. Caller programs, receipts,
  generic writer/prepare callbacks and proof-reader enrollment cannot publish.
  The rejected runtime-injection factory is absent. Cache retains flat immutable
  data/decisions, never producing closures/state; genuine witnesses and original
  field order/presence are preserved.
- One existing source key/quota/LRU/probation manager serves source-filled and
  numeric-filled requests, fresh numeric drawing reads and reverse legacy reads.
  Actual same-key observer reentry uses the original unobserved second lookup,
  with no extra parser/routes in ordinary mode. Source debug Scene assertions
  remain a distinct observation. Count/probation140-fill/8-revisit records match
  source/current/mixed; comment-only keys were DISTINCT (originalText retained).
- Clean source598/frozen9dd:108 mixed ordinary S cases and separate first-direct
  profile6 cases match bytes, receipts/cost/optimization, current role decisions,
  cache events and profile queries including actual conformance/title work.
  Clean2d adds12 exact viewport-warm cases. The identical cold viewport/Swimlane
  guard is deferred until actual producer use; cold unsupported still refuses
  before text/parser. Genuine legacy Swimlane snapshots without flat programs
  stay unsupported, with no brand/freeze/fallback workaround.
- Integrated226f6cfb6:36 actual import-closure source files use erasable syntax
  and explicit module/JSON imports. Error field ordering/descriptors/references/
  messages and exported token ordinals/reverse keys/prototypes/extensibility
  match original snapshots. Only two local widening annotations were needed.
  Normal Node import and unchanged7Node/5Bun controls12/12 pass;695 owning tests/
  21,792 assertions pass. Earlier pipe EPERM and concurrent20s deadline remain,
  followed by exact serialized execution/sandbox-only escalated replays.
  No loader or test semantics were changed. This is source compatibility, not
  a lightweight import graph: the probe observed818 modules; G8 is not run.
- Root initial joined41d:99 affected tests pass/7Node fail, public default SVG
  656/656 exact, lint44 pass. Core found only two Arrow includes inference errors.
  Actual current lower-cache ElkScalarToken introduced one additional parameter
  property absent from the probe base. b6a95ee4a makes its single field explicit
  and adds erased numeric-array assertions. Normal Node import, all7 exact
  failed controls (14 assertions), lower-cache replay and lint2 now pass.
  Canonical core then revision-pinned repo typechecks pass. Initial failed logs
  stay under upper-cache-interop-integration-*; corrected replay/final-core logs
  are separate. No claim that the initial106-test run was wholly green.
- Genuine P drawing retention still requires full actual paint certification;
  copied source receipts are forbidden. Cold viewport, Swimlane and full P/G8/
  public cutover remain open. Full source cache evidence is upper-next-mixed-s,
  upper-next-first-profile-s, upper-next-viewport-s and upper-count-lru-*.
- Writer resource/prefix checkpoint68c6140e6 is NOT integrated: source216 joins/
  208 backend/final cases and native200/208 are retained, but8 State-note/title
  contexts actually overpay82 operations. The failed native ledger is being
  traced; no constant correction or relabeling. Note-leader accounting and full
  native checker also remain unfinished; creation stays complete:false.
- No family cutover, speed claim, A2 or A3 promotion.

### 2026-12-22 — Closed cache authority retained; integration lane renewed

- Independent review of the UNQUALIFIED extraction reproduced a genuine bug:
  its exported runtime callbacks could publish a title-less entry for a titled
  request, and the next real request reused it. Evidence cache-runtime-injection-
  wip-review.{ts,json,log} is retained. The callback factory was rejected and
  removed; the original closed constructor/private publication issuer is kept.
  No affected cache code has been integrated into basalt-backend.
- Original certify5f05699bc is archived intact after aborting a ten-conflict
  historical merge. New active worktree basalt-lanes/certify-next / branch
  basalt/certify-next starts from verified05383 with code-only254/a685 applied
  cleanly, retaining current lower/media/paint source programs. This is still an
  UNQUALIFIED lane until complete source/cache proof and import fixes pass.
- Actual nested same-key miss reentry now matches source: original second
  unobserved lookup reuses the observer's fill with no outer parse/route work
  in ordinary mode. Unit Scene assertions legitimately reparse source drawing;
  those observations stay separate. Source/current/mixed140-key count/probation
  probe matches140 fill and8 revisit records. Earlier130 comment keys were
  DISTINCT, not normalized together; their all-hit result reflected original
 128+probation capacity, not eviction proof. Full cache/drawing remains open.
- Isolated upper-interop-probe preserves the original closed owner and records
  concrete normal-Node import failures. Its initially bounded10-file syntax unit
  remains explicitly WIP. AST analysis bounded another26 parameter-property
  constructors in14 runtime-closure files; the exact mechanical24-file source
  compatibility unit is authorized, without loader or test changes. Error
  references, own-key order, descriptors and messages are checked; source JSON
  import attributes and explicit specifiers preserve original data. It is not a
  lightweight module graph:818 local modules, startup/payload G8 unqualified.
- Actual passed paint remains required for the original drawing tier. Source
  receipts cannot be copied to bypass incomplete numeric paint. Contracts owns
  original resource/prefix binding; no family or performance gate is promoted.

### 2026-12-22 — Actual connector creation work and lightweight source helpers

- Integrated 76097de00/e8dcd6f47/6fe9ec9f7. Existing connector normalization,
  original field evaluation, terminal construction and sampling now feed the
  actual pending connector operation. Default unknown-field validation and
  repeated geometry reads retain their original order. Required legacy arrays
  materialize once; typed capture streams original forward/reverse subdivision
  and the same one-contour controller without a retained sample mirror.
- Review held the first batch: its local contour loop, geometry slot literals
  and deferred3 payment duplicated original rules. Follow-up consumes original
  contour and path/polyline field programs and one shared deferred charge.
  Actual eager path fields and original deferred line/polyline slot behavior
  remain distinct. No candidate d parse or Geometry facade was introduced.
- Clean6fe actual NATIVE connector boundary23/23 matches frozen owned leaf plus
  fragment under the ACTUAL observed prefix, including normalized/terminal
  fields and399,999/400,000 exhaustion on real19,995–28,005-point routes. The
  external observer only inserted entry/exit observations into the whole
  recorder module; original/transformed hashes are retained. A harness attempt
  used nonexistent state.points; its failure remains alongside the corrected
  actual pathPoints run. Native connector report SHA98e1f188238e7018405f574def5ac1c794dad9b3374e65101f4e8ccb78e61060.
- Separate source/output evidence:192 raw joins,184 backend/final/extrema/policy
  exact and8 independent original huge refusals;2409 reverse/source sample
  comparisons;53 original full checker cases plus24 corrected real-companion
  cases exact. Earlier missing-companion controls correctly refused on both
  sides and remain recorded. These do not establish a complete native receipt.
- Integrated pure cuts7225e3866/46769cd3a: original final-family receipt/error
  policy, bends/straight contributions, route classification and paid metadata
  walker retain original adapter exports behind light imports. Original error
  constructor references/descriptors/key order/messages remain; explicit fields
  replace unsupported parameter-property syntax. Actual Node24 strip-only leaf/
  consumer imports and24/116 plus22/628 focused behavior assertions pass.
- Root clean runtimeabafee1d4:1,066 tests/32,896 assertions across19 affected
  suites, lint25/diff and public default SVG656/656 exact pass. Canonical core
  and revision-pinned repo passed in order. First f39 core found2 annotation errors, corrected
  by erased cf5bc85b5;786/28,438 runtime assertions had already passed. Only the
  two conformance imports/new connector imports conflicted, resolved by exact
  union; whole source tail/media guards preserved. Logs connector-source-helpers-
  integration-* supersede connector-terminal-capture-integration-* compiler log.
- Cache lane25473d6fd is explicitly UNQUALIFIED and is NOT integrated:72 passes/
  7 actual Node import failures remain recorded. New heavy manager-to-candidate
  dependency must move with its actual selection/capture authority, rather than
  add a proof-reader registration mode. Its WIP and focused18/1,031 are pushed;
  constructor dependency refactoring is active. The pure cuts above are safe
  prerequisites, not a claim that the cache lifecycle is complete.
- Resource/prefix/full paint adapter and complete upper-cache lifecycle remain
  A1 blockers. Numeric creation still complete:false. No cutover, timing claim,
  A2 or A3 promotion.

### 2026-12-22 — Explicit source body/media composition

- Integrated e48c8dc53/bf3a8e3fa: original numeric and semantic-path body
  authorities compose with known glyphs, fallback text and image placeholders.
  Media retains captured frame/label placement; required body/path factory sinks
  use existing original numeric/path programmes, without stripped metadata,
  copied geometry or another parser. Original classic predicate property-read
  order was restored after an actual unused-border accessor RED.
- Original diamond/cloud/document media cases were genuinely supported. Their
  obsolete refusal fixtures are now exact positive whole-output checks, including
  mixed, nested and numeric-peer documents. Real unfinished State-note, source
  accessor, metadata-replacement, stale and paired-rectangle controls remain;
  no new unsupported public input was invented to preserve a negative test.
- Clean bf3 frozen9dd comparisons: explicit3/3 cases with4 path reads/72 query-
  work checks, mixed38/38 with36 paths/648 checks, known36/36 with48 paths/1152
  checks, all exact. A bounded partial-border suffix probe found the original
  parser ignores that metadata suffix and both SVGs already match; no code or
  speculative variants followed. Source paint status remains separate from
  still-incomplete numeric creation work/full paint certification.
- Root e9405b3c9:113 tests/25,320 assertions across7 owning suites, lint6/diff
  and public SVG656/656 exact pass; canonical core then pinned repo passed.
  Logs explicit-media-body-integration-* and public-svg-explicit-media-body-*;
  initial migration81/22,043 and frozen red/final reports remain outside Git.
- Earlier clean161168b54 whole real direct-cold regression completed217/217
  exact SVG with zero refusals, differences, classification/original failures
  or missing cases. All656 canonically classified;439 other-family inputs were
  outside scope. Artifact closed-svg-corpus-media-1611/results.json retains
  inputs, original/candidate SVG and receipts. This protects the direct cold
  path after media/witness/backend changes, not whole warm caches or G1–G8.
- Cache publication and full paint accounting remain active A1 work. No public
  cutover, speed claim or A2/A3 promotion.

### 2026-12-22 — Actual backend conformance at the closed drawing boundary

- Fixed the previously recorded first-public custom-profile gap with af7445f6d.
  The final same-slab writer reads the actual selected backend's original
  conformance report after actual title/check and before drawing. Cached drawing
  uses the same boundary. The original report owns execution, once-only reuse
  and failures; no callback replay, synthetic counts or new registry. Record-only
  low-level capture remains outside the final drawing check.
- Clean frozen9dd comparison first retained a real RED: the closed path omitted
  the post-title `depends on` measurement. Fixed cold/repeat/comment requests have
  exact full query order, title and SVG. A separate throwing-measurement run at
  e139b4f1c also matches the source's actual retry/fallback behavior; no callback
  was subtracted. closed-profile-conformance-{red,green,throw-green}.{json,log}
  retain all evidence outside Git.
- Root focused closed-SVG/final-cache/conformance22 tests/1,131 assertions pass;
  final isolated callback/failure3 tests/7 assertions pass, including actual failed
  report refusal in ordinary/strict modes with one original report execution.
  Lint3/diff and canonical core then pinned repo typechecks pass. Source default
  rendering was untouched; no broad suite or timing collection was repeated.
- Baseline lane adopted the same code for its ongoing cache integration. This
  qualifies the bounded closed drawing boundary, not whole public warm-cache
  lifecycle, complete paint receipts, G1–G8 or any cutover.

### 2026-12-22 — Original final field programs and known/mixed media

- Integrated code-only c137afa88/bf3d5fc39/f6e9f9f9f: actual final projection
  field program, ordered residency walk, current private route-witness transfer,
  original backend decision and actual edge labelPosition own-presence. Source
  projection/weight proofs and contracted400-absent/1-present controls pass.
  Complete numeric cold fill/default upper-cache lookup remains open.
- Integrated 9b237fe9c/224ad7bd1/58b9761fb: original resource/data work controller
  and shared image child/wrapper fields. Actual three pending image operations
  supply geometry, roster and source fees once. Frozen source image96 and full
  source29 comparisons are exact; no complete numeric paint claim is made.
- Integrated c628e84f1/82280b74c/462c43898/258d6af32/8c685d945: known glyphs
  bind actual static artwork to their real group; mixed icon/image keeps the
  original truthy-icon priority and captured declaration-order frame. A genuine
  h50 repeating-scale difference required existing final numeric formatting
  before the CSS scope hash; raw pose and backend transform stay raw. Another
  frozen RED required preserving ignored raw image control characters, with
  getter-free custody; selected images keep their existing carriage check.
- Final clean8c mixed proof:38/38 cases,36 paths,648 query/work checks exact;
  prior known-artwork regression36/36 cases,48 paths,1152 checks exact versus
  unchanged9dd. Source statuses are retained. Explicit semantic body plus media
  remains a supported-program gap; full paint remains complete:false.
- Root resolved only the renderer import union when image224 met glyphc628;
  an accidentally launched check on that failed cherry-pick is INVALID and its
  original logs remain. Fresh checks supersede it. Old book/mixed refusal
  fixtures moved to owning positive coverage; explicit cloud/diamond refusals
  remain. Unframed bound-glyph children explicitly refuse; their real group
  consumes them. No expected geometry or source parser was substituted.
- Clean runtime3b85468da:738 focused tests/28,024 assertions across11 suites,
  lint19/diff, canonical core then revision-pinned repo typechecks and public
  source SVG656/656 exact pass. Logs media-final-cache-integration-* and
  public-svg-media-final-cache-integration-* are outside Git; earlier failing
  known-glyph-final-fields-integration-* logs are preserved.
- No public cutover, full paint receipt, whole upper-cache qualification or
  performance claim. A1 gates remain open; A2/A3 have not started.

### 2026-12-22 — Authenticated final drawing restoration and static glyph programs

- Integrated `8ebc60aa9`/`c655af49d`: existing cache/directOwners live request
  operation authorizes fresh drawing-only model columns/owners/rows, immutable
  preparations, paths/title/notes and actual construction witnesses. General
  routing/layout/final readers refuse. Operation expires, but the constructed
  cap/output owns its subsequent lifetime; original observer replacement remains
  usable. Actual fan retains4 witnesses and unregistered array eligibility.
- Shared node/group/edge admission preserves all cold preflight checks. Genuine
  checked-final writer predeclares then journals/records/writes without another
  title/parse/route. Nested660/fan83/collision/titledState15 SVG exact; callback-
  external constructed reads and pre/post revision association pass. Public
  numeric lookup/cold fill/residency/mixed lifecycle remain incomplete.
- Integrated `a9e602187`/`baa9d432c`: actual pending path/three-sheet operations
  consume the same original geometry schemas used for normalized source fees;
  no disposable geometry or guessed children. Source176/10752/29 proof suites
  exact with prior8 huge refusals retained; nativecomplete remains false.
- Integrated static glyph `dd0ecc13e`/`32a860b8a`/`659f44b57`/`b92f57027`.
  Offline generator commits source literal/command events; registries perform no
  runtime path parse. Actual resolver aliases/bytes/envelopes/work30/30 exact,
  including original book SVG and PASSED measured7. Original artwork whole group/
  child field program is shared. Native known-artwork enrollment is not in this
  batch; existing unknown-icon fallback remains supported.
- Root206 tests/25,090 assertions plus exact sandbox-EPERM metadata retry1/10 pass;
  separate glyph2/970 pass, lint16, generator check, public 656 exact and core/
  pinned repo pass. Initial generator call omitted positional root; corrected
  `. --check` passed. Six annotation errors corrected by erased e7fbe861c only.
  Runtime1991aa4cd; logs final-constructor-glyph-* and public-svg-final-constructor-glyph-*.
- No full native paint receipt, complete numeric warm lifecycle, family cutover
  or speed claim. Fresh next source checkpoints remain isolated on lane branches.

### 2026-12-22 — Shared graph projection and authenticated closed path reads

- Integrated `03b1ccc18`/`11e43e7df` (root runtimefb5b5d33e; erased typing
  fixd996448b4). Original graph projection now drives both old materialization
  and a scalar/handle field sink. Selector precedence, media label placement,
  toFinite order, groups/header/member fallback and debug behavior stay shared.
  The original emptyRenderedLayout helper was restored after a caught rewrite
  omission; initial failed and repaired logs retained by the lane.
- Genuine WrittenGraphDocument paths bind original emitted operands to the full
  checker path interface/controller. The actual d string is signature/cost only;
  no candidate d parse, retained command/point model or Geometry facade.
  Source authenticity is checked before/after traversal, including stale rollback.
- Final independent proof invokes ACTUAL old and current ring controllers:
  10,752 segment/ring/refinement/work comparisons exact. Fresh176 rows preserve
  176 raw joins/168 admitted full matches and8 original huge refusals;29 complete
  original source receipts/work exact. Earlier mirrored ring diagnostic retained
  separately and not used as final proof. Reports under basalt-artifacts/writer:
  full-paint-owned-path-reads-report.json and associated frozen/full reports.
- Root716 tests/25,063 assertions across8 suites, lint6, canonical core/pinned
  repo checks and public SVG656/656 exact pass. Core initially found readonly
  polyline mismatch; d996 changes only3 non-mutating helper parameter annotations,
  no arithmetic or copy. Logs projection-owned-path-integration-* and
  public-svg-projection-owned-path-integration-* under basalt-evidence.
- Complete native paint accounting remains false. Actual warm drawing consumer/
  entry, normalized path/image fields, connector/resource charges and known glyph
  binding remain in active lanes; no public selection/cutover/performance claim.

### 2026-12-22 — Request-only admission, drawing custody and source final policy

- Integrated `f04940393`/`5274c31d4`/`6c065a6f0`/`472b691eb` and
  `059ab1bdb` (root runtimecb12ae3c3; erased typing fixdd735c48b).
  Request admission now has a live request-only continuation before parser/text/
  marker production; existing producer sampling remains unchanged. Upper-cache
  consumers share the original discriminator and eligibility policy.
- Existing private model reader entry issues actual drawing columns/rows and
  ORIGINAL constructor journal closures; replaced public journal methods cannot
  redirect recording. General layout/lane/final reader requirements remain
  independent. Actual official fan reconstruction preserves4 construction
  witnesses with genuinely unregistered finished arrays. No final-only numeric
  cache constructor or upper hit is claimed by these prerequisites.
- Complete original normalized family hard fold and final report/strict/prior-
  receipt/error policy are shared separately from candidate certification.
  Actual fan projection control retains uncertified report and strict refusal;
  off-canvas refuses report too. No predicate, tolerance or geometry change.
- Twelve semantic-node paths and top headers share original literal/operand
  events; numeric branches build no spare d string. Clean frozen176 rows:
  176 raw joins,168 originally admitted backend/final/extrema/policy exact;
  8 huge original refusals retained. Full source receipts29/29 exact and prior
  group/image/header96 controls exact. Native accounting remains incomplete.
- Root150 tests/24,259 assertions across8 suites, lint13, core/pinned repository
  checks and public SVG656/656 exact pass. Initial core containment helper still
  required the old branded DTO type; dd735 changes only its numeric annotations,
  with existing finite checks/arithmetic untouched. Evidence final-source-capability-literals-integration-*
  and public-svg-final-source-capability-literals-integration-*.
- Cloud restart03:25: source branches and evidence preserved, all3 writers resumed
  from clean checkpoints; no compiler session survived. Next actual final-only
  warm consumer, complete native accounting and static known-glyph source program.
  No public cutover, full paint or speed claim.

### 2026-12-22 — Shared lower ELK cache on the direct placement path

- Integrated source `a0b94d0b2`/`4efacbed1`/`032c116d7`/`a73c70b3f`/
  `ad81d1245`/`df2a5796a`/`c7b1151a8` (root runtime8818c0891).
  One original64-entry/8MiB owner and recency policy holds a flat result field
  program for legacy and direct callers. Direct hits bind fresh current owners/
  slab; only the old adapter materializes JSON. Nominal nonfinite results store
  before finite slab admission; thrown failures do not store. Lazy provider/
  reuse maps remain untouched on hits; logical producer and all route work remain.
- Initial proxy/string key violated the plan and produced a genuine boxed/plain
  false hit. Replaced with shared ordered scalar tokens and exact streamed
  equality after a noncryptographic bucket fingerprint; no direct proxy tree or
  joined graph key. Native post-replacer scalar semantics preserve unboxing,
  authored conversion errors and BigInt/cycle failure lifetimes. Original REDs
  and independent repaired probes remain, including flat-cache-* reviews and
  boxed-conversion-lifetime/bigint-key-lifetime review pairs.
- Duplicate authored port IDs exposed a hit selecting the wrong local port.
  Current dense endpoint frontier is now the actual kernel authority; cold/warm/
  legacy crossing preserves the last-authored handle and compatibility spelling.
- Raw extra JS metadata exposed invalid clone-success cache publication. The
  unpublished direct builder now admits its maintained declared field/record
  program; unmodelled extensions refuse before lookup. Known scalar fitting/
  inputNumber/readOptions semantics remain delegated unchanged. This is not
  arbitrary-JS clone support or tighter Mermaid admission. Legacy keeps original
  native clone admission/opaque atoms. Disabled caching takes its ORIGINAL branch
  before this cache-only guard; native metadata and bypass events remain unchanged.
- Clean finalc7/frozen082:152 exact kernel field/order/residency+cold/warm cases
  plus65 genuine singleton bypasses across217 real Flow/State;0failed/unsupported.
  Six focused sequences match lower preparation/events/kernel/work, each19 stages.
  Extra first-public custom-profile 'depends on' measurement is backend.report
  conformance AFTER ELK, not constructor/bootstrap work; full public callback parity
  is unclaimed and remains a downstream obligation. All earlier harness mistakes
  and corrected traces are retained as lower-cache-profile-* and lower-cache-frozen-*.
- Root43 tests/3,369 assertions across6 suites, including existing elkjs differential,
  lint8, canonical core/pinned repo and public SVG656/656 exact pass. Core initially
  found2 annotation errors; erasedfixb505e5843 only. Logs lower-cache-integration-*
  and public-svg-lower-cache-integration-* under basalt-evidence.
- Kernel warmth is complete within this source cohort, not whole positioned/SVG
  cache behavior, full family qualification, public selection or performance.

### 2026-12-22 — Source final cache representation and group accounting

- Integrated `cb28ff73d` (rootbd5b3c4bf): original Flow/State cache entries
  keep one flat final field/alias program under the same key, residency,
  probation and drawing-dependency owner. Only the old adapter materializes
  compatibility graphs. Entry-local weak references preserve live frozen graph/
  projection identity; they provide no custody and retain no graph/request.
  Existing source estimate is captured once. Unmodelled old source data keeps
  the original source cache path; no invented representation miss.
- Source identity controls initially failed2 cases, repaired with the narrow
  weak memo. Clean cb28/frozen9dd30/30 exact across6 actual inputs×cold/warm/
  layout/projection/warm-again: public bytes/full receipts/keys/cache/fallback/
  stages/roles. Evidence upper-cache-source-frozen-qualified.*. Independent
  source eligibility probe confirms finished arrays unregistered cold+warm;
  officialFlow83 keeps4 real construction witnesses and passed0hard receipts.
  It does not itself qualify fresh flat reconstruction.
- Integrated `823a2accd` (root78738522f): original group shell and roster
  reservations/reads shared with actual owned operation references. No discarded
  group strings or parallel Scene. Frozen29 full source receipts exact, including
  opacity and2047/2048 roster controls stopping at400000/unverified; native96
  rows preserve88 raw/80 full matches and prior8 huge/8 negative dispositions.
  Existing out-of-cohort opacity/occlusion limitation retained without PhaseB fix.
- Root729 tests/24,246 assertions across8 affected suites, lint8, default public
  SVG656/656 exact and canonical core/pinned repository checks pass. Initial
  core found missing GraphGroupFieldProgram import; erasedfix03e7e8fd5 only.
  Logs source-final-cache-group-integration-* and public-svg-source-final-cache-group-*.
- Still source prerequisites: no numeric upper hit or final-only constructor,
  no full native paint accounting/cutover/speed claim. Lower-cache portability
  is being bounded to the actual internal source field program, with arbitrary
  extra JS metadata rejected rather than publishing malformed cache values;
  published Mermaid admission remains unchanged.

### 2026-12-22 — Compiled source header and normalized capture fields

- Integrated `1858f2abc`/`01cc994f6` (runtime `8654da028`): actual first
  common-header call compiles required root/style operands once for both output
  modes and the original early capture charges. Existing numeric bodies/
  compounds, prepared node/group/note/edge/title/icon text, definitions and
  close now visit the original normalized mark schemas and retained-fragment
  charges. Actual geometry operands are read in place; no spare Scene/Geometry.
- Clean1858/frozen9dd26 complete source receipts/keys/aliases/backend/work exact;
  96 native writer rows preserve88 raw joins and80 backend/final/extrema/
  policy/logical occurrences, with8 huge raw-only and8 negatives unchanged.
  Fresh01cc96-row proof also exact. These protect unchanged output; they do
  NOT establish complete native accounting. Complete remains false; group
  shell/parts, path scalar strings, connector/resource and lexer charges remain.
- Root83 tests/21,301 assertions across writer/icon suites, lint5, canonical
  core/pinned repository checks pass. The requested nonexistent theme.test.ts
  path matched no suite; no theme-test pass is claimed. Source-only exported
  theme traversal is covered by header/native frozen comparisons. Evidence
  normalized-source-capture-integration-*; full-paint-header-creation-{full-,}frozen-report.json
  under basalt-artifacts/writer. No repeated public corpus run for fee metadata.
- Lower-cache code remains on its lane until final source/profile/error
  qualification; introduced boxed-key/coercion/BigInt protocol failures were
  retained and repaired there. Upper final-cache bridge is in source support
  work; no new cache/public/paint/cutover or speed claim from this batch.

### 2026-12-22 — Complete corpus cold SVG and genuine icon fallback

- Integrated `531de1b24`/`0d42dd794`, repaired `057feee51`: the actual
  resolver-null icon program preserves body→genuine fallback text→media-aware
  main label, baseline0/data-icon, original frame/circle-derived provenance,
  owner/order and primary-label-only containment obligation. Known artwork and
  mixed media still refuse; no remeasurement or invented contour proof.
- Independent review found genuine astral/bidi token inputs accepted by9dd but
  refused by new raw/display equality checks. Original UTF16 token and prepared
  display differ after existing sanitization. Both admission checks now bind
  the actual raw prepared.source; output uses its genuine sanitized display.
  Same3-input replay passes exact SVG, source metadata and frame provenance;
  original failing artifacts retained as icon-fallback-review.* and repaired pair.
- Final immutable057f corpus:656 classified,217 actual Flow/State accepted and
  EXACT frozen9dd public SVG,439 other families skipped; zero refusals,
  differences or classification/original errors. Eight frozen whole-program
  cases also match output/layout/cost/ledger/full logical source occurrences;
  includes title/style/custom profile/circle/rounded/empty label/Unicode/bidi.
  Evidence closed-svg-corpus-icon-057f/results.json and icon-fallback-frozen-repaired.*.
- Also integrated `5e6de4da8` (root33c48b69a): authentic scalar root and old
  lexer share the original root/style controller, reservations and uncertainty
  order. Frozen26 complete receipts and29 actual header budget/style/font/cap
  cases exact (one same unsafe-font refusal included). Full paint stays partial.
- Root initial combined694 tests:690 passed,4 old negative fixtures still assumed
  fa:user unsupported. They now use known book artwork, retaining all refusal/
  rollback assertions; repaired7/130 pass and complete icon6/92 pass. No source
  algorithm was changed for these fixtures. Initial core unknown/contextual
  types fixed by erased annotations a357a67a0. Final lint/core/pinned repo pass;
  default public SVG656/656 exact at9728 runtime (later changes candidate-only).
  Logs icon-root-controller-integration-* and icon-fallback-raw-display-repair-*.
- Cold corpus SVG equality does not close whole paint/security, warm caches,
  determinism/peers/quality/speed/payload or public cutover. Next lower-cache
  qualification, complete paint source accounting, upper final snapshot cache.

### 2026-12-22 — Original logical paint occurrence authority

- Integrated `2826cf729`/`28c86345b` (runtime `a88293a67`): the existing
  record/output authority retains source leaf keys/order/owners/ancestors and
  exact event spans. A compound mark remains one source occurrence; the inert
  image uses its actual three source shape identities. Nonpainting prelude,
  definitions and close retain their positions; backdrop remains excluded.
- Clean frozen96-row proof:88 raw/column/body/owner/block joins exact;
  80 originally admitted backend/final/extrema/policy AND complete logical
  occurrence observations exact, including deep groups, public-ID collisions,
  repeated captions, compounds/title/State notes/concurrency and backdrops.
  Eight huge rows remain raw-only with both old backends refusing; eight
  negative rows all refuse. Report full-paint-occurrences-nested-frozen-report.json
  SHA256 `92f54dd743771a923591dc9803ee660bbca04b54bd1b80e5a8e2cd09f5440f22`.
- Root688 tests/23,815 assertions, lint5, core/pinned repository checks pass;
  public SVG656/656 exact. Core initially found a test producer type mismatch,
  repaired only by existing boundary cast (`043855855`). Initial bunx was absent;
  `bun x biome check` also reported formatting; no fixes applied. The prescribed
  lint command passed. Logs: paint-occurrence-integration-* and public-svg-paint-occurrence-*.
- Independent finishing review at556380e37:13 explicit checks pass for title-time
  nested success/throws, captured options, parent/child ledgers, same-output
  association, getter-free rejection, rollback/reentry/retry. Actual closed
  private strict-after-title invalid-geometry branch was inspected, not injected.
  Evidence svg-finishing-review.{ts,json,log}; initial reused-child warm diagnostic
  retained, final cold variants distinct. No remaining finding in this scope.
- Paint accounting is still explicitly partial/complete=false. Full paint,
  warm caches, public selection and G1–G8/cutover remain open.

### 2026-12-22 — Closed cold SVG finishing and partial paint source accounting

- Integrated `a8f77d8e8`/`632845088` (root `fa83ee1ac`/`e159f454e`): the
  genuine closed cold request selects untitled geometry, prepares the existing
  writer journal, applies the actual title once, rechecks after-title custody and
  writes the original branded document from the same slab. Layout evidence is
  captured after the title check and before append; final output evidence stays
  separate. Existing standalone/layout-only behavior and stale-read refusal remain.
- A nested custom measurer exposed shared optional budgets in the first join:
  two child balanced renders spent the parent's budget and changed selection.
  Reused the original positioning request-isolation scope for the actual closed
  request, preserving shared internal/layout-only semantics. The repaired clean
  source matches frozen9dd on10 complete public-output/layout/ledger cases,
  including nested children, title/style/State notes and balanced search.
- Actual closed candidate corpus at `e159f454e`: all656 inputs classified;
  217 Flow/State executed,439 other families skipped.216 accepted with exact
  original public SVG bytes, genuine document/slab/revision association; zero
  admitted differences or original failures. One candidate-only refusal remains:
  official flowchart.md#68, unknown `fa:user` icon fallback. It is not a pass.
  Evidence: `closed-svg-corpus-e159/results.json` and per-case retained files.
- Integrated `10f822afe` (root `cc27e1084`): shared initial header and
  plain/rounded/diamond source field programs, actual owned-data charge/read
  primitives, and immutable PARTIAL source-work attachment to existing output
  authority. No spare Scene/Geometry or guessed accounting. Frozen26 receipts/
  constructor budget cases exact; existing64-row image/writer matrix unchanged.
  Full occurrence partitions, other source charges and full paint adapter remain
  incomplete; complete=false and candidate paint remains unverified.
- Combined root705 tests/23,716 assertions, lint10, core/pinned repository
  typechecks pass; default public SVG656/656 exact, zero failed/not-run.
  Initial core test-table inference failure was repaired by explicit option types
  only (`7588ac1db`). Initial repository preparation refused a mistyped local
  Trident path; the corrected check read the pin from config and passed without
  changing the product pin. Logs: finishing-source-fields-integration-*,
  finishing-source-fields-repo-recheck.log and public-svg-finishing-source-fields-*.
- No public family selection, warm cache, complete paint qualification, cutover
  or speed claim. Next: actual unknown-icon fallback, complete paint accounting
  and the complete lower ELK-cache boundary.

### 2026-12-22 — Same-slab authored publication and raw root authority

- Integrated `01cf30ddc`/`3836e6da8`/`5f1446ef2`/`b0f3888d1` and owning
  `bd2e1de4f` (final runtime `588cb3ef9`, with erased typing fix `9e4325592`).
  Actual contracted placement,19 stages and canvas precede a constructor-owned
  parameterless authored publication on the SAME slab. Original owners, kept
  paths/anchors/source references and canvas remain; joined routes/claims and
  construction are reindexed from the real source controller. Removed internal
  ranges retire; source/lane/final custody is recaptured at a new generation.
  No second store, reroute/resizing, shadow graph or core/index bank.
- Publication failure after real appended joins restores old graph/rosters/
  geometry/source refs; checkpoint crossing/reentry refuse. The diagnostic scope
  observes only actual stage/disabled/expansion boundaries and restores on nested/
  reentrant/throw/async cases; inactive by default, no duplicate runner.
- Independent review confirmed two introduced custody gaps before completion.
  Saved old sourceReferences resolved authored path41/owner43 instead of old
  path0/owner444; mutation closures already refused. Generation-bound callbacks
  repair that crossing; unchanged replay preserves kept arrays/vertices/anchors/
  port refs/claims/canvas and rollback. Source expansion also creates a fresh
  UNREGISTERED edge array, whereas initial numeric publication retained owned
  eligibility. Existing live source-roster slot now holds the actual fresh roster,
  not a forced false flag. Journal/nested copies restore the right roster.
  Independent actual frozen marker-scope proof: source41ownedtrue→401false;
  repaired numeric lane/final/storage match. Nested copy/cache failures restore
  false; full source/numeric certification and score match on the bounded case.
  No wrong receipt was observed before repair on that input. Original artifacts
  remain; late post-seal owner failure control was not independently replayed.
- Cleanb0 final authority9/9 exact vs actual082: full cert/preference/attempt/
  score/cost/membership/canvas/geometry and eligibility. Separate per-pass proof
 9/9,145 executed checkpoints+26 disabled/no-write+9 actual expansion boundaries
  exact. Seven enrolled stress cases plus kept caption/collision/construction
  controls; zero affected cases in217 real Flow/State corpus inputs remains a
  coverage limit. Authored5041 edges refuse before contraction/callback work.
- Also integrated root/output accounting `778e85604` (root `488669c5e`): shared
  actual svgOpenTag literal/attribute driver retains raw pre-finishing operands
  and source character count without a spare raw header. Existing output
  authority binds original record/root; copies/foreign/stale/restoring-rollback
  cannot substitute source. Frozen root6 cases exact (4accepted/2same refusals),
  plus prior64-row writer matrix exact with its original raw-only/refusal counts.
  Full logical partition/accounting/paint receipt remains incomplete.
- Initial root153/3887 tests+lint7/public 656 pass; core found contextual callback
  types, repaired by erased Object.freeze<RouteProducerAccess> only. Header
  root467/24022 tests+lint3/core/repo/public 656 pass. Final combined239 tests/
  24,975 assertions, lint11, canonical core/pinned repository checks and
  public SVG656/656 all pass at runtime `588cb3ef9`.
  Evidence: junction-{publication,eligibility}-* review pairs,
  junction-{numeric-roster,final-authority}-clean.json, root-accounting-* and
  final-junction-root-integration-* under basalt-evidence; writer reports under
  basalt-artifacts/writer. No warm/viewport/public selection/paint/G1–G8 cutover
  or speed claim.

### 2026-12-22 — Full connector predicate source reads

- Integrated `ef0ff7ab1` (runtime `55abb5346`): full connector predicates use
  explicit scalar/point/command reads and original join/marker-placement
  controllers. The public polygon-marker helper remains a compatibility adapter;
  raw/written endpoint comparisons and all work calls are unchanged. Point
  rosters are borrowed once per relevant pass, not allocated repeatedly.
- Clean ef0/frozen9dd complete receipts, constructor/byte/alias observations26/26
  exact,0differences. Report SHA256
  `d234884b24e3c5c27002e135022920e9f319535850092b676ae24c6961072e7c`.
  Source604 tests/2,265 assertions and lint pass.
- Root613 tests/2,345 assertions, lint2, canonical core/pinned repository checks
  and public SVG656/656 pass,0failed/not-run. Logs: connector-read-integration-*
  and public-svg-connector-read-integration-* under basalt-evidence.
- Logical source occurrences, normalized raw-header/resource/command accounting
  and authenticated written-slab binding remain unfinished. No passed candidate
  paint receipt, public selection, cutover or speed claim.

### 2026-12-22 — Cold balanced optional continuation

- Integrated `8a613daf6` (runtime `3e95bb2d8`): actual shared optional order
  continuation runs after mandatory selection and before title inside the same
  request scope. It uses genuine production/reuse/full certification, unchanged
  nine-slot raw fold and retained first store. Supplied plans cannot install
  continuation. No new model, budget, geometry copy or outer transaction.
- Clean frozen numeric8/8 full selected output/blocks/claims/membership/title/
  receipt and same paid ledger match actual9dd; expected values never initialize
  candidates. Realfranken14/pele3/2131, accepted crossing/title, adjacency and
  parallel exclusion, genuine prior-work exhaustion are distinct controls.
- Root130 tests/644 assertions, lint3 and public SVG656/656 pass. Initial core
  found test-only optional title/block/coordinate comparison types; `ed31b01ff`
  uses the common expected domain and actual box reader, retaining comparisons.
  Scoped9/56 tests and lint pass after repair. At final runtime `ed31b01ff`,
  canonical core and pinned repository typechecks both pass; production code
  is unchanged from the656/656 public comparison at `3e95bb2d8`.
  Evidence uses balanced-direct-{frozen-comparison,integration,final-*} under
  basalt-evidence, with the actual independent runner in basalt-tools.
- Cold balanced behavior is integrated, not publicly selected. Warm/viewport/
  contraction, remaining media, full written paint, genuine writer request/title
  finishing and G1–G8 remain open. No family cutover or speed claim.

### 2026-12-22 — Full shape predicate reads over source handles

- Integrated source `5d64b0fe0` (runtime `f4d57e4de`): full checker world-shape
  predicates query original reference-backed scalar/point/path reads. Original
  outline equality, child paint/order/contact, written decimal checks, bounds
  kernels and every work charge are retained in the existing occurrence authority.
  No Geometry coordinate shadow, caller partition or new registry.
- Clean48dc(source5d64) and frozen9dd remain unchanged across26/26 exact full
  receipts, constructor facts, backend bytes and aliases. Report SHA256
  `d61dde386468b4906798b5d5674cfedf39426581817338bcdb615c164992c138`.
  Initial overbroad ring-array edit failures are retained; original algorithm-local
  arrays restored before source604/2,265 tests and lint passed.
- Root613 tests/2,345 assertions, two-file lint, canonical core/pinned repository
  checks and public SVG656/656 pass with zero failures/not-run. Logs use
  shape-read-integration-* and public-svg-shape-read-integration-*.
- Connector reads, actual logical occurrences, complete capture/command accounting
  and the written-slab full paint adapter remain incomplete; no status promotion.
- Cloud restart00:40 interrupted all code agents. Root initially sent messages,
  which did not restart turns; actual agent-state inspection at00:55 identified
  this and followup_task resumed all three. No code/evidence lost or interrupted
  result called passed. After any restart inspect agent states explicitly.

### 2026-12-22 — Existing balanced and contraction source lifecycles

- Integrated source-only `dc4d87c15`/`aaf8ccc29` (runtime `26f5c2b2c`).
  Existing balanced eligibility/exclusions, optional budget, fallback-selected
  recertification, raw nonregression vector/read order, retained receipt and
  selection event now use required handle callbacks with genuine legacy adapters.
  Cold numeric balanced continuation remains a separate in-progress binding.
- Balanced source proof8/8 is exact against actual9dd full outputs and paid
  ledger, with clean unchanged before/after sources. Accepted, attempted-but-
  unselected and skipped controls remain distinct. Source113/548 tests pass.
- Existing cost/contraction option projection and ordered expansion/join/claim/
  construction reindex use one controller. Source frozen082 proof7/7 exactly
  matches contracted kernel/pass checkpoints and expanded final/public views.
  Four directional/grouped21, stacked19, fan20 and fan23 are enrolled owning
  cases; canonical scan finds zero contraction cases among217 Flow/State real
  corpus inputs. This is preservation of an existing branch, not a new rule.
  Direct same-slab publication/generation binding is not yet integrated.
- Root135 tests/7,804 assertions across six affected files, lint5 and canonical
  core/pinned repository typechecks pass; public SVG656/656 exact,0failed/not-run.
  Logs use balanced-junction-source-integration-*; independent reports are
  balanced-source-frozen-comparison.* and junction-shared-frozen-comparison.*.
  No cache/viewport/public gate, paint, speed or family cutover claim.

### 2026-12-22 — Shared normalized mark fields for source accounting

- Integrated `ea78b15f8` (runtime `7fa68ce0f`): existing shape/text/connector/
  group/document constructors execute the same ordered normalized field programs
  available to owned accounting. Only default collectors materialize Scene
  records. Defaults, optional presence, spread overwrite/symbol order, property
  descriptors, accessibility, geometry/marker aliases and deferred terminals
  retain original behavior. Visiting a program does not certify paint.
- Clean frozen9dd proof26/26 full receipts and actual constructor key/descriptor/
  alias/backend observations are exact, including near-budget and actual closed
  path cases. Report SHA256
  `8829f935011b3699a12680de37bd29a48476cdfd85d8556704a386783ca47cae`.
  The initial summary-printer failure is retained separately; source did not
  change for its corrected exit0 report. Source613 tests/2,253 assertions pass.
- Root590 tests/2,228 assertions across paint, compound and SVG-security pass;
  one-file lint, canonical core/pinned repository typechecks pass. Public source
  SVG656/656 exact,0failed/not-run. Logs use `mark-schema-integration-*` and
  `public-svg-mark-schema-integration-*` under basalt-evidence.
- This is source preservation, not a completed written-slab accounting/paint
  adapter. No timing claim: the default field sink dispatch/property-definition
  cost still needs measurement with the final genuine consumer. Existing paint
  status and paired/public gates are unchanged.

### 2026-12-22 — Cold production/controller and full paint source seams

- Integrated cold producer `4e3de8a74` (root `9189da7ff`), actual strategy
  policy `44ef61d65` (root `ffc9b3b08`), supplied controller `70ab15172`
  (root `67ce2b3e3`) and cold-default caller `a7dbe8e75` (root `a008a3979`).
  Canonical request, genuine text/marker scopes, fresh actual placement/store,
  stages 1–19 and its own final canvas feed authenticated handles. The full
  maintained correspondence/base/header/rubric/preference/controller retains
  the actual selected store and membership declaration, then performs the
  original title projection and recheck. Scoped reads reject stale geometry.
  Recipe order, deferred option reads, cost truncation, last-unmoved and reuse
  are shared with source policy. This is ordinary cold, uncontracted Flow/State;
  optional balanced search is refused explicitly. No public selection change.
- Source primitive admission is shared AFTER dimension fitting, including
  absent/present-undefined and existing legacy member/valueOf effects. The
  initial NaN-input test was incorrectly treated as nonfinite output; corrected
  source admission is zero with no degradation. Actual existing self-loop
  output failures exercise two original placement degradations. Real5094 route
  failure causes no kernel retry. Work count/order and fatal exceptions retain
  their source policy. Failed setups/controls are preserved, not passed rows.
- Independent source proofs: cold producer6/6 exact at repaired765 versus082;
  source kernel/pass/final/public-view656/656 exact. Supplied controller8/8
  matches actual9dd one-recipe geometry, claims, blocks, membership, complete
  receipts and title. Repaired default caller10/10 exact, including franken14
  and pele3. Pre-guard default10 evidence remains explicitly separate.
- Independent review found a new canonical-source lifetime defect: after one
  genuine production, a returning group.nodeIds getter was invoked13 times
  before second-production refusal. No invalid handle was published; reading
  the existing handle already refused at0. Repair `765deb1c9` (root `fca61839b`)
  uses the existing model descriptor guards before exposing use(), and before
  produce/read. First and later mutation controls now execute0 getters.
  Independent replay at clean `9696d9c59` preserves earlier geometry/rows and
  handle after restoration; ordinary next production owns a fresh slab.
  Original failing and repaired review artifacts remain separate.
- Integrated source-only full paint seams `121dbe23a`/`a60368547` (root
  `e537ead45`/`9696d9c59`): original capture/predicate allowance and scalar label
  visits, numeric path state and ring/arc/refinement controller remain one
  implementation with the existing default lexer and every work charge.
  First source proof21/21 full receipts exact; next26/26 exact against actual
  9dd includes full compound child paints, asymmetric closed paths and below/
  at/above original traversal/token thresholds. Source owning613/2,253 and lint
  pass. Initial missed exhausted reference and invalid Paint.strokeWidth
  harness failures are retained and corrected. No written-slab full paint
  adapter or status promotion yet; logical compound order and complete normalized
  source-field/emission accounting are prerequisites, not optional estimates.
- Root initial cold56/2,100 tests, then combined890/6,876 tests and public 656
  comparisons pass. Core found only new test-domain/narrowing mismatches;
  test-only `d5a2dbeb2`/`7dd1b628e` preserve observation and pointer checks.
  Default caller controls20/160 and lint pass. Final repaired root `9696d9c59`:
  898 tests /6,942 assertions across nine files, lint14, canonical core then
  pinned repository typechecks all pass; public SVG656/656 exact,0failed/not-run.
  Evidence prefixes: cold-producer-*, numeric-candidate-*, cold-candidate-*,
  candidate-paint-seam-*, repaired-candidate-path-* under basalt-evidence;
  source paint receipts are retained under basalt-artifacts/writer.
- Remaining: balanced search, junction contraction/expansion, warm caches,
  remaining icon programs, complete written-slab paint and final output/security
  attachment, end-to-end public admission and G1–G8. Paired constructor remains
  plain/rounded unconnected. No family cutover, full baseline or speed claim.

### 2026-12-22 — Authenticated final source facts and inert image placeholders

- Integrated type-only prerequisite `741347fa2` and final reader `0b308d2eb`
  (root `c63aad985`/`a8c8ad2f1`). The existing read entry gains a separate final
  seal/error, retaining consumed authored Map/tree references and order,
  declarations/labels/content/membership, genuine optional prepared blocks and
  actual inherited transform/header fields. Geometry, anchors, claims and notes
  use live readers. No geometry copy, new registry, membership rewrite or full
  receipt. Final-only refusal leaves established partial/lane checks available.
  Owning/affected:109 tests /1,733 assertions, including seven new controls.
- Independent clean0b frozen-source facts match four real cases: nested
  mermaid660, compound State2, notes State15, and explicit three-transform
  mermaid660. Original labels, prepared runs/dimensions, authored relations,
  declarations, notes and transforms match. Expected old values are never
  candidate input. Bounded review at clean `b32e08239` finds no defect in
  authored methods/fields, descriptor refusal isolation, Map order, restoration
  and point-copy rollback; getters execute zero times on refusal. The suspected
  branded-fragment substitution is already rejected by the lane paint-metadata
  prerequisite. Proxy/global prototype mutation and candidate receipt are outside
  this review. Initial test-setup failures remain in the workspace evidence.
- Integrated whole image-placeholder program `3f842f295` (root `b32e08239`):
  original body, derived frame/sun/fixed five-point landscape, media-aware main
  label and raw inert URL/dimension metadata preserve actual ancestry/order and
  node ownership. Icon diagnostics gain no invented DOM identity. Rect/rounded
  bodies retain explicit full-frame provenance; circle and placeholder pieces
  stay derived even when values coincide. Getter/source-frame changes refuse
  atomically. No asset fetch or paired-admission widening; icons, mixed and
  differently declared media remain refused.
  Clean frozen matrix has64 rows:56 raw/body/paint/block/owner joins exact;
  48 old-admitted backend/public/extrema/decisions exact. Eight huge rows are
  raw-only with both old-boundary refusals; eight negative-frame controls are
  refused by candidate and both old boundaries, with no old-only acceptance.
  Report SHA256 `ca06853836f313f660f3f2ce30ae8994a4a22570e1fb5e1274d6df881095a9e5`.
  Three additional first-public/default-cache/no-override fresh-process cases
  match all raw and final observations; these are functional, not warm-cache
  or performance evidence. Source-focused security9/80 and image2/175 pass;
  writer/v11 run126 pass plus one sandbox pipe failure, whose exact scoped
  escalated retry passes1/144. The original formatting assertion failure is
  retained; fixture now follows the existing long-tail numeric formatting rule.
- Combined root `b32e08239`: 244 tests pass and the one sandbox pipe failure
  passes its exact escalated retry (1 test / 144 assertions); Biome passes all
  12 changed TypeScript files; public SVG is 656/656 exact. Initial core
  typecheck identifies the optional prepared-block header fallback still needs
  the full style for graphTextBlock. Repair `a38991da3` (root `451aa7aad`)
  restores that full-style fallback and delegates its unchanged prepared geometry
  to graphGroupHeaderFromBlock with actual block and two consumed fields. No
  cast or final-style widening. Prepared/default/top/right-side controls and
  existing candidate/certification cases pass (104 tests / 547 assertions),
  with two-file lint. At final runtime head `451aa7aad`, canonical core and
  pinned repository typechecks pass; final public SVG is again 656/656 exact,
  with zero failures/not-run. Evidence under `/workspace/basalt-evidence`
  uses `final-reader-*`, `final-inputs-image-integration-*` and public SVG parity;
  writer artifacts remain in `/workspace/basalt-artifacts/writer`.
- Next: genuine cold candidate production and whole numeric candidate controller.
  Original primitive numeric admission must be preserved separately from
  nonfinite output retries. Warm caches, junction contraction, full paint/G1–G8
  qualification and family cutover remain open.

### 2026-12-21 — Full route sequence, source candidate lifecycle and semantic paths

- Integrated route runner `7e34fa7fc` (root `d79f7b367`): actual stages 2–19
  follow direct extraction, with the original required stage 17 straight/bend
  allowance and constructor-authenticated optional notes. Clean frozen source
  comparison matches 3,598 checkpoints across 216 diagrams and 223 each
  parallel/duplicate/note execution outcomes, with zero failures. The original
  warm 105 cache hit remains not-run. Separate cold 105 matches 16/16 executed checkpoints and all three
  execution outcomes (zero failures/not-run); source 656/656 matches kernel,
  passes, final geometry and public views.
  Final candidate, canvas/title join and direct warm cache remain unqualified.
- Integrated source certification lifecycle `df14ad251` (root `3ed17c5fa`):
  actual correspondence, base/header checks, full soft/final rubric, strategy
  selection, drawable fallback and retained receipt use required handle reads.
  Legacy entry points remain genuine source adapters. The 262 focused tests
  pass (4,439 assertions). Frozen9dd comparison has 141 exact semantic rows,
  including full assessments, records, scores, callbacks and receipts; 140 are
  strict matches. One franken14 trace changes Get order with identical 1,395
  visits/counts. A clean pre-unit `0c1f3dba7` comparison is strict-exact for all
  1,395 visits/order and behavior: this difference predates this unit. Both
  original and pre-unit evidence remain, with no unrelated repair.
  Numeric final facts/full receipt are still being implemented separately;
  bounded partial G3 and paint status stay unchanged.
- Integrated closed paths `53413a634`/`d2047a3c0` (root `c3e09cc5e`/
  `fd4d28a59`): all 12 maintained programs retain fixed operands, original
  templates, same-slab vertex/control refs, labels/identity and source boxes.
  Three document sheets keep their order; multi-M programs stay one path;
  move-only text retains its identity. Viewport uses the original point/control
  envelope and full corrected A ellipse, then the original compound paint loop.
  Clean frozen proof: 19 sources / 152 raw rows exact; 144 backend/public final/
  extrema/decision rows exact. Eight huge rows have both old-boundary refusals
  and are raw-only. Report SHA256
  `37e4b4f997db9d5c77a1501356ebb46bd748b6a2c89e9f3b77ad30cac0f809d2`.
  Prior 344-row cohort rerun at the same clean revision preserves its 336 raw,
  328 full matches and exact refusal categories with zero differences.
- Independent three-case path review at clean `d2047a3c0` finds no defect in
  delay/brace/tag/line/document-stack/text interactions. A tall narrow delay
  exercises the expanded full ellipse, so an endpoint-only bound would fail;
  raw operands, child paint/order, source joins, bytes and viewport all match.
  This is bounded review, with viewport ink still unverified.
- Combined root `d79f7b367`: 1,042 tests / 29,681 assertions across nine
  affected files pass with the canonical 30s timeout; Biome passes all 19 changed
  TypeScript files; default public SVG is 656/656 exact, zero failures/not-run.
  Initial core typecheck found one test-only non-null assertion narrowing
  unknown to `{}` while the independent source snapshot permits null. Root
  `809dd6fd9` removes that assertion, retaining equality and occurrence checks;
  scoped joined-runner control passes (1 test / 22 assertions), as does Biome.
  Canonical `typecheck:core` then pinned `typecheck:repo` both pass at
  runtime head `809dd6fd9`. Evidence prefixes under
  `/workspace/basalt-evidence`: `route-all19-*`, `candidate-source-*`,
  `semantic-path-interaction-review.*`, `route-candidate-path-integration-*`.
  Writer frozen reports remain in `/workspace/basalt-artifacts/writer`.
  No paired-admission widening, family cutover, timing or G1–G8 completion claim.

### 2026-12-21 — Actual arrival controllers and numeric semantic cohort

- Integrated private point-copy `9d564cbb7`, genuine arrival settlement
  `ceefa7ce2`, whole source 12/13 join `136bf9bd9`, and proposal-terminal
  type/metadata repair `6fb5174d4`. Constructor-captured execution uses the
  actual unregistered source roster, enumerable metadata and fresh points;
  raw 14 settlement stays inside that lifetime. Nested/throw cleanup restores
  source eligibility and exact references, preserving earlier caller edits.
  Required 12/13 budgets retain the original order, tolerances and nonproposal
  measurements; no copied source algorithm is used as the expected result.
- Clean frozen `136bf9bd9` evidence: 216 diagrams/2,702 stage 1–14 checkpoints and
  223 each parallel/duplicate decisions match, zero failures; original warm 105
  cache hit remains not-run. Separate cold 105 is 12/12 checkpoints plus both
  disabled-execution decisions; 656 source/kernel/pass/final/public views match.
  Clean `6fb5174d4` requalification repeats 2,702/216 + 223 + 223
  with zero failures and the same warm 105 not-run. Combined root checks follow;
  this is not a complete 19-stage G1 claim.
- Integrated closed numeric semantic/partial-border writer `d2cf5c340` and
  invalid-cap rollback/retry control `b703369c1`. Existing real canonical
  shapes, 22 semantic numeric programs and rectangle border subsets retain
  actual shape authority, source/derived provenance, label centers, paints,
  identities and existing viewport accumulation. No serialized path admission.
  Final frozen matrix: 43 sources / 344 rows; 336 raw candidate rows exact,
  328 backend/public/extrema/decision rows exact. Eight huge controls have
  matching old-boundary refusals; eight negative-cap controls are candidate
  refusals with both old boundaries also refusing. These are not execution
  passes. Final report SHA256
  `36fe0c452c7258b0c6ec54b5d98d48476b584415f8028e7b71f985f4c9984812`.
- Initial root `3c53d29a2`: 242 tests/28,898 assertions and 656 public SVG sources pass;
  lint passes. Core typecheck found one optional prepared-block test assertion;
  presence guard `1e30c0a04` and typed identity-membership assertion
  `e7ae0c82c` repair only that test boundary.
  Initial logs remain. Combined root `1e30c0a04`: 242 focused tests passed;
  one corpus test exceeded Bun's default 5s timeout twice; the same scoped test passed with
  the repository's canonical 30s timeout (1 test/362 assertions). All 19 changed
  TypeScript files pass Biome; 656/656 default public SVG sources match with
  zero failures/not-run. Initial combined core typecheck also exposed seven
  opaque proposal-subject calls through numeric-only convenience signatures. Owner repair uses the
  existing Member readers (`fd85dd64a`, root `a0f62efa1`); no subject casts
  or widened numeric wrappers. The same underlying functions serve both APIs.
  Final source controls: 5 tests/97 assertions; semantic writer controls:
  4 tests/222 assertions; final two-file Biome passes.
  Canonical `bun run typecheck:core` then pinned `typecheck:repo` both pass
  at runtime head `a0f62efa1`.
  Logs: `/workspace/basalt-evidence/arrival-semantic-*`,
  `arrival-final-source-controls.log`, and `semantic-final-test-controls.log`.
- Independent lifetime review at clean `1e30c0a04` matches actual frozen `0821f8ee7`
  source 12/13/raw 14 on official 97 and mermaid-6337 (five private trials); nested
  and throwing callbacks retain exact caller/geometry/claim references and
  restore unowned eligibility. These states contain no constructed bundles,
  and injected throws occur after raw 14: those dynamic cases remain unclaimed.
- Next work is one full 15–19 runner join, the actual final-candidate lifecycle
  with full rubric and authenticated final facts, and closed semantic path
  programs. Paired constructor remains plain/rounded unconnected, paint remains
  unverified; no family cutover, timing or G1–G8 completion claim.

### 2026-12-21 — State-note drawing and complete numeric label-finishing tail

- Integrated note consumer `aad10ec0d`/callback repair `7cd078704`, whole source
  finishing `32b27a890`/forwarding repair `4d244b2d8`, protected recipes
  `f736afed9`/live-type fix `bb94f4564`, and numeric tail `a2a98f62c` with
  `ad898efe8`/`64e66c2c2`/`b974eafe0`; final root `d28390695`.
- Attached State notes retain original owner/frame/text-anchor/leader/block and
  node-or-group relation. Only the existing five fold vertices are derived;
  note-owned leaders stay separate from graph-edge membership while preserving
  actual emitted identities/order/ARIA. Complete authenticated notes participate
  in the existing viewport policy. The repaired frozen9dd matrix is72/72 exact
  in raw joins/paint/extrema/decisions/backend/finals. Its parser-materialized
  undeclared-target fixture is not an orphan-omission proof; true missing-target
  behavior remains separately covered by constructor/placement tests.
- A genuine title measurement callback exposed a custody defect: replacing a
  note target/public roster with an accessor executed2/3 getters before eventual
  rejection. Reauthentication now occurs after valid band measurement and before
  title owner/geometry publication. Repaired probes execute0 getters, reject,
  restore exact rows/geometry and retry successfully; original probes remain.
  Evidence: `/workspace/basalt-artifacts/writer/state-note-*` (final72 report
  `6898472c1f1452e8fb11f0fdeafe3b4ae94f2163d47c262cd760b9c4640b05a9`).
- Caption/closing factories supply actual fixed/final BASE, final-claim live
  straightening/port allocation and exact private query copies. Paid root
  metadata validates real opaque anchor/vertex aliases, preserving its four-unit
  distinction without invoking a replaced public helper. Actual spread testing
  exposed enumerable Symbol getters omitted by complete edge capture; the same
  descriptor/key policy now includes them, with0 getter calls and partial reader
  continuation. These are constructor facts, not independent geometry proof.
- Complete numeric16 performs shared-trunk private channels and settlement;
  numeric17 performs closing, port reissue, excursions and clipped seats. Actual
  source limits/order/cache identities/fresh dotted envelopes and fresh-array
  rejection restoration remain. Publication uses captured writers; caller-owned
  journals retain source throw semantics. Closing's genuine4→2 hitch repair
  works with replaced public setters and restores exact refs on caller rollback.
- Source forwarding review found a missed foreign-owner anchor argument that
  bypassed one channel rejection, plus a generic-owner halo lookup. Actual9dd
  and the repair reject the seeded real2131 x30 case; the prior extraction
  published peer3. The x120 positive control publishes3/4 in both. Nullable slot
  typing and live/probe handle typing preserve source domains, not new policy.
  Evidence: `tail-channel-owner-{original,before,repaired}.json`.
- Frozen source-tail proof retains ALL25 phase outputs/claims/ref flags equal,
 24/25 strict rows. The deliberate getter trace differs from9dd (3281 versus
 1072 calls), but clean pre-unit6dbc and this unit match exactly1072; this is an
  inherited limit, not relabelled as a pass or repaired outside scope. Numeric
  final proof retains310 matching rows and one pre-tail5094 rank-refusal/error;
  its process exits1/partial qualification. A separate real public-path retry
  supplies two matching active/escaped attempt1 rows, retaining attempt0. No
  synthetic fallback or private-bundle proof transport is used. Reports:
  `finishing-tail-source-forwarding-frozen-comparison.*`,
  `finishing-tail-preunit-trace.*`, `numeric-finishing-tail-final-frozen-comparison.*`
  and `numeric-tail-5094-public-family-frozen-comparison.*` in the evidence directory.
- Root `8404829fc` broad check passes841 tests (38,754 assertions/ten files),
  lint and public 656 bytes. The excursion paint adapter then directly instantiates
  the existing helper over its genuine live-plus-envelope domain. Final
  `d28390695` passes163 affected tests (25,761 assertions/five files), focused
  lint/diff and both canonical checks. Earlier static failures, including the
  domain mismatch, remain in `notes-finishing-source-*`, `notes-tail-factories-*`
  and `notes-complete-tail-*`; final checks are `notes-tail-final-*`.
- Actual12/13 sequencing, complete pipeline/family certification, semantic/path/
  media coverage, performance gates and all cutovers remain unfinished. Paired
  request admission is still plain/rounded/unconnected; paint stays unverified.

### 2026-12-21 — actual contract-stage admission and live note custody

- Integrated `d93b3f440` as `649f87a9e`: all seven actual14 readings and the
  unchanged shared straight/bends/portRate allowance. Hard counts violation
  records, including actual audit/hitch probes, with no new execution limit or
  indistinct-occurrence substitution. Final claims, private constructed-bundle
  evidence and nested-loop exclusions determine bends; source pair-crossing
  and opposing-run kernels retain their arithmetic. Required rejection keeps
  producer writes until the original caller-owned rollback.
- Clean frozen082 comparison matches 216 diagrams/223 actual controller
  checkpoints after genuine10/11, zero failures; original105 cache-hit and
  5094 pre-prefix refusal remain distinct. All seven before/after readings,
  produced geometry/claims and gate outcomes match. Default-source comparison
  is qualified656/656. Evidence: `route-contract-gate-frozen.json` and
  `route-contract-gate-producer-comparison.json` in the evidence directory.
  These exclude actual12/13 settlement and whole sequential qualification.
- Independent review at final `a3abdd9d0` matches17 frozen082 comparisons:
  endpoint faults, raw4bends+1hitch=2records, invisible obligations, bare/genuine
  bundles, reserved tracks, and a real diamond budget rejection. Sixteen admit;
  one rejects straight1→0 with allowance0. Both source/direct retain writes;
  measurement preserves source tuples and caller rollback restores exact
  rows/references/columns. Nested-loop and malformed-input failure precedence
  were not executable-covered by that review. `route-contract-review.*`
  retains the17 cases and separate initial15-case evidence.
- Note-reader `5a8a681c1` is integrated as `b0e158fc5`. The existing layout
  reader registry now also serves original constructor-owned authored notes
  and live rows. Source descriptor capture never invokes authored getters;
  unknown note facts leave partial/lane readers usable. Public substitutions
  and foreign rows reject; normal journal replacements and missing-target
  identities remain distinct. This is a note-writer prerequisite, not complete
  note drawing or earlier measurement-execution attestation.
- Root passes549 affected tests (20,335 assertions/nine files), eleven-file
  lint/diff, public 656 bytes and both canonical checks at `a3abdd9d0`.
  The two final metric controls also pass (44 assertions). Initial core caught
  two test type domains plus an overly required line-width type: the helper
  already uses its existing missing-width fallback, so the signature now
  matches it without adding a guard/default. Repo was initially not run;
  both final checks pass. Logs: `contract-gate-note-reader-*`,
  `contract-gate-final-scoped.log` and `public-svg-contract-gate-note-reader-parity.*`
  under `/workspace/basalt-evidence`.
- Private12/13 copy ownership, final label finishing16/17, whole State-note
  drawing, complete family certification and G1–G8/cutover remain open.

### 2026-12-21 — complete post-freeze binder and current-cohort viewport parity

- Integrated facts `9194a09a7`/`e78a8fd92`, numeric15 `326363ca1` and viewport
  `f78564d8d`/`36b5185f7`; production checkpoint `7cc56c74e`. Genuine merge
  policy, actual extraction-phase group membership/side-header presence and
  original undefined-claim publication come from existing private closures.
  Review reproduced a new consumed-array custody gap: inherited flatMap or
  constructor accessors were admitted. The exact consumed descriptors are now
  admitted/retained with zero getter calls; partial readers remain usable.
- Numeric15 runs the complete obstacle/header→marker→inward sequence using
  actual source kernels, source-reference tags, terminal sharing, captions,
  recertification and captured writes. It preserves accepted writes on source
  callback failure; its caller owns the original candidate/trial journal.
  Frozen9dd proof is 304/304 exact across genuine current-prefix1–9 inputs,
  active/escaped/custom/group/handle0 controls, with all attempts/errors retained
  and exact work/reference/rollback checks. This is component parity: joined
  sequential14→15 remains unqualified. Evidence:
  `/workspace/basalt-evidence/numeric-post-freeze-frozen-comparison.json`.
- Source viewport policy now consumes the entire admitted classic/group graph
  program, including connectors, raw source markers, companion labels and
  title. Existing corrected-arc/ribbon/stroke/marker scalars and top-band
  operands are shared unchanged. Whole compound summary paint remains separate
  from child paints. Four unrounded extrema are diagnostic policy facts,
  bound to the source tuple; they are not glyph/marker/filter ink certification.
- Frozen9dd viewport matrices retain 472 rows: 464 admitted raw extrema,
  decisions, backend/final bytes and joins match, plus eight previously retained
  huge-coordinate controls refused by the actual original authorities.
  All 88 group finals now match, closing the eight former wrapped-header
  differences without erasing their old ledger. Expected extrema execute the
  exact original private source block, with source offsets/hash retained;
  final bytes come from the independent public finisher. Reports:
  `/workspace/basalt-artifacts/writer/cohort-viewport-{classic,groups,connectors,boundaries}-report.json`.
  Actual certainty checks also retain definite text/marker defects and source
  frame uncertainty; unsupported whole programs stay fixed/unknown.
- Root broad check: 760 passed/one fanout fixture cache failure in eight files;
  public 656 and thirteen-file lint/diff passed. The fixture now explicitly warms
  public rendering then obtains fresh input through the genuine low-level
  layout entry (red→green, no production cache change). A separate new writer
  test passed a raw profile where a genuine measurement execution was required;
  that test setup is corrected. At final `c9e8922f9`, both canonical checks and
  130 affected route/writer tests (20,697 assertions) pass; both scoped controls
  also pass. Source geometry is unchanged by the test repair. Original failure
  logs remain under `postfreeze-viewport-*`, `fanout-fixture-cache-{red,green}`
  and `viewport-genuine-custom-context` in the evidence directory.
- Cold105 standalone producer supplemental is 1/1 exact, separate from the
  original in-order cache-hit not-run (`route-whole-producer-cold105.json`).
  Enclosing14 admission, complete label finishing/route sequence, State notes,
  full certification/performance gates and every family cutover remain open.

### 2026-12-21 — ordinary groups and complete route-controller source boundaries

- Group `d403212aa` is integrated as `307e184c6`; explicit generic typing
  `a2230ac46` preserves its runtime. The whole existing group program consumes
  original frame/header/block/child handles, including inherited backdrop,
  authored separate perimeters/dividers, nested wrappers and State's nonpainting
  concurrency regions/separators. Semantic parents stay separate from globally
  painted nodes; role-keyed node/group joins retain node-only marker backoff.
  No recursive positioned-group model or parent repair is introduced.
- Frozen9dd group proof: 88/88 raw geometry/header/text/paint/source joins and
  backend bytes match. Independently attempted final outputs are 80 exact and
  eight different, zero refusals. The eight protected wrapped-header cases
  need the old viewport expansion and remain fixed/unverified here. Their
  difference is retained, not counted as final parity. Report:
  `/workspace/basalt-artifacts/writer/groups-writer-frozen-report.json`
  (`5905da22591e40130aa6c4fbba4162ce4858491dbb095f29da38bf18b7c939ff`).
  Paired admission and viewport policy remain narrower.
- Whole central14 producer `0e281b0f9` is integrated as `f5599f6a8`. The
  actual authored/fixed-point/late-loop/final-claim controller, endpoint CSR
  and container scalar arithmetic are shared with the default source. One
  genuine lane context supplies numeric straightening, feedback, loops,
  captions, ports and actual claims. Late rejected repairs restore actual
  journalled rows/references; retained pre-normalization geometry is only the
  source-required recovery evidence. Frozen default-source comparison is
  qualified 656/656 against `0821f8ee7` at exact `0e281b0f9`. The first valid
  corrected standalone producer comparison matches 216 diagrams/223 actual
  controller checkpoints, zero failures, plus one original cache-hit not-run.
  Both full source captures match retained082. The first valid report
  incorrectly compared a raw two-entry candidate ledger with one reached
  producer entry for5094. Both sources reject attempt0 at rank6 and reach
  the producer on attempt1. The corrected join uses actual attempt IDs and
  retains the exact pre-prefix refusal separately. Earlier215/1/1 and
  invalid-undefined snapshot reports remain. Evidence: `route-whole-producer-frozen.json`, `route-whole-5094-diagnostic.json` and
  `route-whole-producer-attempt-join-mismatch.json` in the evidence directory.
  This is standalone producer parity, separate from joined14 qualification.
  Preserve-options testing caught two metadata-forwarding mistakes (12 versus
  12.375px hook), corrected without changing source arithmetic. The initial
  evaluation snapshot failure on undefined labels remains a harness diagnostic.
- Source15 `fdd666e8d` is integrated as `17d74969f`: ALL obstacle/header
  rerouting precedes actual marker and inward repairs. Required handle access
  preserves source-local header bands, fallback order, delayed endpoint Gets,
  trial/reference restoration and exact work charges. Frozen9dd comparison
  matches nine cases, including an accessor-observed real row's ordered
  read/write/work trace, on eight genuine preceding14 contexts. Title reseats
  retain the observed zero titleBandRepairs distinction. Literal private rows
  in both source namespaces have no constructed-bundle proof; actual inward
  skip uses original membership. Existing genuine bundle recertification proof
  remains separate. Evidence: `post-freeze-source-frozen-comparison.*`.
- Root `17d74969f` passes 762 affected tests (34,321 assertions/nine files),
  fifteen-file lint/diff and all 656 public SVG bytes. Initial static checks
  found group inference plus two type-domain errors; `a2230ac46`/`85f14e8d1`
  change annotations only. Both canonical checks pass at `85f14e8d1`. Initial
  group run had 213 pass/one sandbox helper EPERM; the identical scoped
  membership test passes with required permissions (one test/301 assertions).
  Original failures and both retry outcomes remain. Root logs:
  `/workspace/basalt-evidence/group-writer-*`, `groups-contracts-obstacles-*`,
  `public-svg-group-writer-parity.*` and
  `public-svg-groups-contracts-obstacles-parity.*`.
- Enclosing hard metric, actual12/13/14 sequence, numeric15, remaining routes,
  the eight final group viewport differences and full G1–G8 remain unfinished.

### 2026-12-21 — genuine numeric self-loop lifecycle and producer publication

- Integrated producer access `45acd4d4c`, loop binder `12b917eda` and required
  private-write repair `32a248588` as root `134b3a1fc`. The existing private
  lane-reader registry retains original route/label/claim, bundle-preservation,
  source-copy and journal closures. Readonly lane facts expose no mutable
  witness. Access requires the actual complete seal; replacement methods and
  authored accessors cannot supply it.
- One numeric loop factory retains genuine rank/nest/reservation state for one
  source14 invocation. Actual shape/text/marker/conflict kernels consume the
  same current slab and source-reference decisions; outer trial rollback
  discards the factory. Handles0, group-frame fallback, owned-but-unstable and
  escaped/custom scopes retain their separate source decisions. No certificate
  is created by this component.
- Final clean frozen9dd comparison matches 26/26 complete per-call decisions,
  nested routes/anchors, reference replacements, reservations and blockers on
  all nine enrolled loop sources plus custom/symbol/group/blocked controls.
  `/workspace/basalt-evidence/numeric-self-loop-private-writer-frozen-comparison.json`
  retains exact candidate `4bc0cc911b4e464da8142a324d24dc5044da576d` and clean
  original9dd provenance. The earlier public-write checkpoint is preserved
  as non-shippable evidence; the replacement-method regression is red there,
  green with private writes and zero replacement invocations.
- Root `134b3a1fc` passes 704 affected tests (14,442 assertions/five files)
  and five-file lint/diff. Initial core failed two test-only indexed-reference
  types; repo was not run. Root `0ce6bc571` adds explicit side-domain typing
  and existing-reference assertions without changing runtime behavior. Both
  canonical checks pass at that exact head. Logs:
  `/workspace/basalt-evidence/numeric-self-loop-{typecheck,typecheck-fixed,tests,lint}.log`.
  The invented disconnected blocked-test seed failed placement before routing;
  its diagnostic remains, and only that seed changed to a connected invariant
  control. No placement or routing policy changed.
- Independent classic tiny-State-end review at `7d8c93924` found no defect:
  exact frozen primitive/paint/body/bytes, foreign-owner refusal and stale
  rollback recording were checked. Evidence: `classic-tiny-end-review.*` in
  `/workspace/basalt-evidence`; two harness-only expectation failures remain.
  Full central14/arrival settlement, stage15/remaining routing, complete
  certification, performance qualification and family cutovers remain open.

### 2026-12-21 — classic numeric node drawing on the shared slab

- Integrated `f7bf5d54b` as `62977d5cb`: actual classic Flow outlines and State
  start/end, fork/join, choice and history use the existing source outline,
  label and wrapper programs with original frame/identity/block handles.
  Compound child paints/order and original-body versus derived geometry remain
  distinct even when cylinder operands coincide in Float64. No positioned
  graph/Scene hydration or SVG geometry reconstruction is introduced.
- Independent frozen9dd proof matches all 192 raw primitive/body/block joins;
  backend and independently rendered final SVG match all 184 admitted cases.
  Eight intentional huge-cylinder controls exceed the old renderer's admission
  limits and remain raw-only, with its actual backend/final refusals retained.
  Report: `/workspace/basalt-artifacts/writer/classic-writer-frozen-report.json`
  (`e943b710e4da08bc37e562b00053809a672c0124f9db5e2d219ae251f7519def`).
  Initial fixture/eligibility test failures and oracle refusal reports remain.
- Root passes both canonical typechecks, 253 affected tests (26,574 assertions
  across seven actual owning files), seven-file lint/diff and all 656 public
  SVG bytes, zero failures/not-run. Evidence:
  `/workspace/basalt-evidence/classic-cohort-*` and
  `public-svg-classic-cohort-parity.*` at exact root `62977d5cb`.
- Semantic/media/partial-frame nodes, groups and notes remain outside this
  writer cohort. Paired constructor and viewport admission remain narrower;
  this does not establish full G1, ink/certification, cache/speed or cutover.

### 2026-12-21 — complete source loop lifecycle and authenticated paint facts

- Integrated source `358902ad8`, facts `2a3d5c100` and guarded repeated-read
  typing `2762969b7`. The entire loop router/nest planner/clearance lifecycle
  shares required genuine callbacks. Ranks, reservations, earlier labels,
  per-edge shaft-cache construction and exact copy/tie/fallback order remain;
  pure shapePaintBounds replaces the two old synthetic shape-record calls.
- Actual frozen9dd router comparison matches 23 lifecycle cases: all nine
  enrolled loop sources in genuine owned/unowned scopes, active custom5876,
  hourglass/symbol and blocked controls. Full per-call routes/anchors/sides,
  replacements/reservations and ten blocked marker findings match. This is
  the router boundary, not enclosing14 normalization/claims/budget.
- The complete view now supplies genuine optional node blocks, group stroke
  styles, consumed paint defaults and constructor-private metadata stability.
  Maintained metadata-only projections preserve aliases without coordinates;
  getter-free inherited fill/stroke/width guards do not weaken partial reads.
  Ownership and metadata stability remain separate source short-circuits.
  The all217/225-attempt availability probe is diagnostic, not G1 evidence.
- Root `85966c5d9` passes 736 affected tests (10,758 assertions), owning lint
  and all 656 public SVG bytes. Final `15817cdb0` passes both canonical checks;
  its three type annotations retain original guarded repeated Get order. The
  initial static failures remain logged. Evidence:
  `/workspace/basalt-evidence/self-loop-source-facts-*`,
  `public-svg-self-loop-source-facts-parity.*`, `self-loop-frozen-comparison.*`
  and `route-loop-facts-all-development.json`.
  Numeric loop binding, central14/enclosing allowance, full arrival/remaining
  routing, broader output qualification and family cutovers remain unfinished.

### 2026-12-21 — nearer-side feedback with live clearance handles

- Integrated `1a66ef4a6`: the actual feedback shortener uses genuine producer
  lane/label/marker/contact authorities and journalled path/anchor publication.
  Source-ordered obstacle rosters hold only node/group handles; findings read
  current scalar columns, preserving original grouping and handle0. The legacy
  clearance-box snapshot API remains unchanged. No obstacle geometry mirror,
  new predicate or execution limit is introduced.
- Original/direct post9 component controls on four real issue diagrams match
  decisions/routes/anchors, with actual admitted repairs and reference/journal
  restoration. Clean frozen producer comparison is 656/656 exact against
  `0821f8ee7`, zero failures/not-run. Root `d5d4f579b` passes both canonical
  checks, 671 affected tests (7,385 assertions), seven-file lint/diff and all
  656 public SVG bytes.
- Evidence: `/workspace/basalt-evidence/near-feedback-*`,
  `public-svg-near-feedback-parity.*` and
  `route-feedback-shortener-producer-comparison.json`. This is a real source14
  component, not its full controller, self-loop integration, enclosing hard
  allowance or arrival settlement. Those and final G1–G8 remain open.

### 2026-12-21 — source-compatible viewport finishing for unconnected graphs

- Integrated consumer `67dfc2467`, corrected boundary `86cec94b1` and separate
  uncertainty compatibility `c94ae3db7`. Authentic empty/flat unconnected
  plain/rounded/classic-diamond documents and genuine titles now use the
  existing source envelope policy. Actual direct-emission header/shape operands
  are formatted first; stroke paint and prepared text placement/metrics stay
  raw. Shared noise/floor/ceil/aspect arithmetic is unchanged. No Scene/graph
  hydration, SVG parsing, source translation or new paint heuristic is used.
- Expansion changes only the actual viewBox before hash/namespace/compaction,
  with the original viewBox-after-style ordering. Backend/body/canvas/backdrop,
  owners/blocks/columns and revision remain unchanged. Branded sourceFrame
  retains the original formatted header separately from the actual expanded
  root, preserving existing canvas uncertainty and known noncanvas faults.
  Common-template shadow follows old primitive-envelope behavior; shadow/filter
  ink and whole paint certification remain unverified. Connected/unsupported
  contexts retain fixed/unrepaired output. No caller policy can be substituted.
- Corrected clean frozen proof is 108/108 backend/final, 48/48 actual policy
  decisions and original84 final outputs exact, including the prior18
  differences. Report SHA256
  `7129d363a94e0a980e306fbe22e74304a1dda7f6222535ca7a3403ff36db2ae6`.
  Genuine paired proof is 36/36 backend/final/joins, including 12 zero-padding
  cases, default/custom measurement and source/Parsed input without overrides;
  report `0d0228471318d00117404856dbcba17f52b764f30bd2dcd9be620b7962e2d3b4`.
  Natural 128px rectangle/32px diamond, fractional style, title and transparent
  controls cover actual source expansion. Independent 128px/raw-noise probes
  match frozen decisions/bytes and reject stale/substituted records.
- Root `f7dbcb208` passes both canonical checks, 778 affected tests (30,575
  assertions), seven-file lint/diff and all 656 public SVG bytes. Earlier18
  differences and four failed108 rows remain retained. Unit Scene mode's
  fractional header result is separately verified against frozen Scene mode;
  the normal direct path uses its own unchanged operand boundary, without
  environment toggles or pretending the two are byte-identical.
- Evidence: `/workspace/basalt-evidence/viewport-policy-*`,
  `public-svg-viewport-policy-parity.*`, `viewport-review-86cec.*`;
  `/workspace/basalt-artifacts/writer/viewport-writer-corrected-frozen-*`,
  `viewport-constructor-frozen-*`, earlier failure reports and mode controls.
  Source14/full12–17, connected/broader finishing and primitives, full G3,
  caches/speed, G1–G8 qualification and public cutovers remain open.

### 2026-12-21 — shared existing viewport/text envelope authorities

- Integrated source-only `c817e3664`: default producers/certifier now share the
  original extrema/noise/outward/aspect scalar, text-layout offsets, prepared
  text occupied-band arithmetic and shape/text nonpainting predicates. Actual
  inputs and default ordering remain unchanged; no new finishing policy or
  ink evidence is introduced.
- Root `0949d906b` passes both canonical checks, 741 affected tests (3,842
  assertions), six-file lint/diff and all 656 original public SVG bytes.
  Evidence: `/workspace/basalt-evidence/viewport-source-helpers-*` and
  `public-svg-viewport-source-helpers-parity.*`.
- The separate consumer is not integrated/qualified. Its initial all-raw trace
  was disproved by four of 108 frozen final comparisons. Actual default direct
  emission formats header and shape operands first, while stroke paint and
  prepared text metrics/anchors stay raw; the shared scalar itself is unchanged.
  Failed report SHA256 `971b09948f65e05ea7f6f89acc28f73b810e0cfd92f5a4492ede8ee01fe4ece6`
  is retained. The consumer correction, actual final byte proof, authentic
  sourceFrame compatibility and independent boundary review remain required.

### 2026-12-21 — numeric outer feedback, diamond backend and occurrence checks

- Integrated `e44df00db`: the genuine producer-class/side-use recipe binds the
  actual outer-feedback controller to live routes and journalled path/anchor
  writes. Twelve four-rotation clear/node/crossing controls match source and
  preserve actual ranges/references/claim presence through rollback. The complete
  node reader now retains inherited stroke-width, with red→green/accessor-zero
  controls; partial readers remain unchanged. No final14 claim is issued here.
- Integrated classic diamond `9cc79aec4`: original six-field bodies, owners
  and prepared blocks remain; only four source-ordered shape vertices and a
  closed polygon paint span are appended, with separate source-box association.
  Actual centre/half-size arithmetic is shared without reassociation. State
  choices and paired-constructor diamonds remain refused; bbox ink is not claimed.
- Diamond frozen proof has 84 exact backend/raw-vertex/role/ref/block results.
  Final output is 66 exact and **18 different** because original finishing
  expands the viewport; all are retained, not counted as passes. Report SHA256
  `0e00df65752bc3333b48ab9ce21fcab29898409aaa9d206e79d204cebdd665dd`,
  runner `66f67b71c4e629183b96f366816bc38e36253ded618e03afb3e88f999c105637`.
  Existing viewport policy is being ported separately; this is not full G1.
- Integrated `9dc3f28ab`/strict-identity tests `f27b1005b`: the unchanged pair
  predicate and real terminal sharing can now bill actual visits and retain
  only completed faults through private cancellation. Fresh planners are
  discarded on abort. Real2131 strict-half-pixel twins, real6337 forbidden
  sharing and real82 allowed fan-in agree with actual frozen source: 149/149
  eight-metric/pair-record cases. Source14 hard-only allowance still omits this
  separate G3 obligation; hitches and whole passed receipts remain unavailable.
- Root `018fcd474` passes both canonical typechecks, 877 affected tests (29,989
  assertions), affected-file lint/diff, all 656 public SVG bytes and 2,033
  stage1–11 checkpoints plus 223 stage10/11 outcomes. The original cache-hit
  row remains not run. Evidence: `/workspace/basalt-evidence/feedback-diamond-occurrence-*`, `public-svg-feedback-diamond-occurrence-parity.*`,
  `route-feedback-diamond-occurrence.*`, `indistinct-frozen-comparison.*` and
  `/workspace/basalt-artifacts/writer/diamond-writer-frozen-*`.
  Source14 controller/self-loops/shortener and full12–17 sequencing, viewport
  repair, broader primitives, whole certification and G1–G8 remain open.

### 2026-12-21 — actual outer-feedback source controller

- Integrated `7e47f4bbe`: the existing outer-feedback controller now accepts
  real shape/route handles with required hop-copy, crossing, marker, label and
  publication authorities. The legacy adapter stays lazy and preserves its
  exact source spread boundaries, conservative paint envelope and arithmetic.
  Node-box typing narrows only to fields already consumed by the source loop.
- Clean frozen producer preservation is 656/656 against `0821f8ee7`, including
  all downstream geometry and final/public views, with zero failures/not-run.
  Root `5057ede87` passes both canonical checks, 592 route/feedback tests
  (6,582 assertions), owning lint/diff and all 656 original public SVG bytes.
- Evidence: `/workspace/basalt-evidence/outer-feedback-source-*`,
  `public-svg-outer-feedback-source-parity.*` and
  `route-outer-feedback-producer-comparison.json`. This source-only checkpoint
  does not enroll numeric feedback or complete14. Review identified an absent/
  inherited node stroke-width fact needed by the future numeric paint guard;
  route owns a complete-reader-only correction, preserving partial reads.

### 2026-12-21 — bounded raw-bend mismatches with guarded unknown claims

- Integrated `7502ca57d` and targeted repair `1a308d1b6`. The numeric checker
  adds the unchanged raw straight-claim mismatch to its six existing metrics.
  Actual raw point count and getter-free invariant/prototype visits are charged;
  invisible/collinear routes keep source rules. A four-bend defect is one
  violation record. Claims remain metadata, not construction authority.
- Review reproduced an outer certificate accessor preventing return of a known
  node-overlap fault. The narrow optional-read repair revalidates authentic
  inputs, the SAME private occurrence/label getter and unchanged geometry before
  marking only unreadable claim data unknown. Getter execution stays zero;
  stale source and geometry substitution still refuse. Known failures survive.
- Clean actual frozen auditor comparison matches all 139 cases (136 genuine
  direct inputs plus three claim/geometry variants), seven partial metric counts
  and exact raw violation records. Earlier source/probe evidence is retained.
  Root `68cf28e88` passes both canonical typechecks, 204 affected tests (5,004
  assertions), owning lint/diff. Evidence: `/workspace/basalt-evidence/raw-claim-*`,
  `raw-bend-frozen-comparison.*` and `raw-outer-claim-frozen-comparison.*`.
- Custody admission/final validation is mandatory outside the geometry-search
  allowance. Hitches and complete source14 violation-record totals remain
  unavailable: the existing genuine probe cannot be charged internally yet.
  The checker never returns a whole passed receipt. Audit-only hooks are
  deferred; source14 retains its original execution policy and excludes
  indistinct occurrences from its hard-only allowance.

### 2026-12-21 — paired unconnected rounded requests and producer classes

- Integrated `a63a7000c`: only the private constructor's existing node gate
  changes to the qualified ordinary plain/rounded pair. Original admission,
  hooks/parser, measurement, effective layout options and geometry/writer path
  remain. Connections, groups, notes, media, semantic shapes, strict/alternate/
  degraded layouts are still refused; public family selection is unchanged.
- Clean constructor proof matches actual frozen `9dd3e4736` in 384 backend,
  final and original-column/owner/block joins, including 128 zero/sub8 cases.
  Eight real State/Flowchart sources, six options, default/custom metrics,
  source/ParsedDiagram and two requests are covered without cache experiments,
  observation hooks or a legacy whole-layout candidate. Repeats prove
  functional independence, not a direct warm cache. Report SHA256
  `5cddbc0434646935b293f2a8d4a9f9e1dd872bfd813c04f68a6ddc0591de4f69`;
  runner `3fdeb712a762d6b6e27f50de64a8c1937139155fd52450f67ec96b5ae341d7b5`.
- Integrated `148ccad87`: the existing private seal retains actual authored
  edge/subgroup roster order and endpoints/id/nodeIds/children before calling
  unchanged classifyRoutes on the actual source graph. Its frozen result is
  producer metadata; BASE stays class-free and audit uses current final claims.
  Index/iterator accessors refuse without execution. No graph facade or new
  producer execution limit is introduced.
- Root `a4a62381d` passes both canonical typechecks, 703 affected tests (27,044
  assertions), five-file lint/diff. Evidence:
  `/workspace/basalt-evidence/rounded-constructor-classes-*` and
  `/workspace/basalt-artifacts/writer/rounded-constructor-frozen-*`.
  Real14, connected construction, broader primitives, bounded hitch coverage,
  full certification, cache/speed and family cutovers remain open.

### 2026-12-21 — genuine lane recipes and whole inward source repair

- Integrated `8558bc3c6` and owning claim guards `e8f811304`. Fresh BASE and
  final-audit recipes use authentic sealed metadata, live slab geometry and
  private construction. Their distinct label policies remain distinct. A
  write-free straightening subject owns only temporary proposal points; peer
  path reads live for one probe and are discarded before edits. Claim accessors
  are refused without invocation. No full stage14 producer is supplied here.
- Clean factory source preservation matches all 656 frozen `0821f8ee7`
  producer captures, including placement, downstream passes, final geometry
  and public view. Actual clear/blocked hitches, caption-policy distinction,
  bundle, diamond and nested-State controls preserve rows/references. This is
  source/factory evidence, not completed connected routing or full certification.
- Integrated `6b1bdb1a1`, the complete source inward-approach controller and
  exclusive local trial/title-band closure. Original trial-copy timing, cache
  identity, candidate/tie/payment order and points→recertification→caption
  publication remain. Four actual frozen comparisons include BOTH real3739
  attempts at 285 work each and two zero-work controls; routes/claims/anchors,
  counters and the entire charge sequence match.
- Root production `9e9ee3b97` passes 663 affected tests (7,290 assertions),
  six-file lint/diff, all 656 public SVG bytes and 2,033 stage1–11 checkpoints
  plus 223 stage10/11 outcomes. The original cache-hit row remains not run.
  Final `38f6729c6` passes both canonical checks after explicit genuine-claim
  presence guards in two tests; initial static failures are retained.
- Evidence: `/workspace/basalt-evidence/lanes-inward-*`,
  `public-svg-lanes-inward-parity.*`, `route-lanes-inward.*`,
  `route-contract-lanes-producer-comparison.json` and
  `inward-approach-frozen-comparison.*`. Numeric inward binding/full15 still
  requires genuine source14, its preceding obstacle component and remaining
  semantic/terminal/work facts. The bounded checker cannot charge inside the
  existing unbounded hitch probe; that coverage remains unknown until genuine
  audit-only work hooks exist. Source14's execution policy is unchanged.

### 2026-12-21 — rounded writer pair and genuine recertification

- Integrated rounded pair `9b4da0f3f` and test-index narrowing `a7e283691`.
  Ordinary rounded State/Flowchart nodes reuse their original slab body,
  prepared block and semantic owner. The actual source radius selector retains
  absent6 for rounded, absent0 for plain, explicit0, fractional radii and authored
  override/clamp semantics. State's actual filtered outline metadata is used.
  Existing plain APIs and the paired constructor's admission remain unchanged.
- Clean final writer `a7e283691` matches actual frozen `9dd3e4736` in all 84
  backend/final bytes, source-column/owner/block joins and block equivalences.
  Current input capture explicitly disables the existing positioned cache to
  obtain genuine producer inputs; the writer has no override. This is writer
  evidence on the same current geometry, not cache or full routing qualification.
  Report SHA256 `852cb7ec11d4d1aaa779b584912c9b81be55d325a278303263b94241baf15bd5`;
  runner `a77c37c454f2fe64b4e268d0064552e93b4a0be89b584795292c89e1737441fb`.
- Integrated `f9cbecb94`: actual rerouted-edge recertification reads the saved
  claim in place, recomputes current bends/ports, retains assignment/blocker
  references and optional loop side, and uses real private bundle construction.
  Absent claims publish own undefined; bare bundle/straight claims downgrade
  exactly as source. Eight frozen actual-function comparisons match full
  certificates, reference-preservation flags, field presence and read traces.
  This supplies source publication authority; numeric enrollment is still open.
- Root production `d8145a210` passes 626 affected tests (25,084 assertions),
  124 shape/prepared-family tests (702 assertions), seven-file lint and all 656
  public SVG bytes. Final `72a300aff` passes both canonical typechecks; its
  test-only guard narrows a known captured body index. The initial static error
  is retained. A workspace reconnect preserved files/logs but lost the old
  compiler handle; fresh serial checks record both explicit zero exits.
- Evidence: `/workspace/basalt-artifacts/writer/rounded-writer-frozen-*`;
  `/workspace/basalt-evidence/rounded-recertification-*`,
  `public-svg-rounded-recertification-parity.*` and
  `route-recertification-frozen-comparison.*`. Rounded/connected constructor
  expansion, real14 and full12–17 sequencing, broader primitives, whole
  certification, cache/speed, family gates and public selection remain open.

### 2026-12-21 — marker-terminal source authority preserved

- Integrated `d74ab929a` with exact return-type corrections `9fff9f4c4` and
  `1f433f101`. The shared source15 component preserves authored skips/order,
  the `1e-7` lead threshold, lazy BASE lane authority, approach/crossing/marker/
  per-segment checks and `includeLabels=false`. A caption that cannot move
  retains its anchor while the route repair still publishes and recertifies.
- The actual unmodified mermaid3430 route repairs its end lead from 10 to
  12.375 and retains genuine feedback port assignments. Clean actual-function
  comparison against frozen `9dd3e4736` matches all seven real/seeded source
  cases, including full claim/port output. The initial unavailable frozen
  observation-hook attempt is retained; the successful comparison invokes the
  actual old/new functions on the same genuine pre15 producer context.
- Root `1600224fb` passes both canonical typechecks, 575 affected tests (6,638
  assertions), owning lint/diff and all 656 original public SVG bytes. The
  initial paint callback static mismatch is retained; the actual return is
  rectangle-or-undefined, and endpoint approach authority returns a count.
- Evidence: `/workspace/basalt-evidence/marker-terminal-source-*`,
  `public-svg-marker-terminal-source-parity.*` and
  `marker-terminal-frozen-comparison.*`. This is source-only: no numeric entry
  or complete stage15 is claimed. Genuine BASE factory/recertification and the
  surrounding obstacle/inward-approach components remain required.

### 2026-12-21 — connected same-slab writer and sealed lane facts

- Integrated drawing source `50f27de35`, binding `fcf883b35`, exact marker-ID
  types `bc951bdfb`, endpoint custody `20e487de2`, observation correction
  `3ca82623a` and literal animation admission `f5067e68b`. The low-level writer
  now accepts flat ordinary rectangles with existing connectors, resources and
  prepared captions. Semantic edge owners remain distinct from final occurrence
  diagnostics and printed IDs. Original paths, anchors and blocks are retained;
  only derived curve/paint/fallback operands are appended to the same slab.
  The selected typed drawing builds no discarded Scene metadata, path strings
  or samples. The paired request constructor still refuses connected requests.
- Actual frozen `9dd3e4736` rendering of the SAME current geometry matches all
  84 backend/final bytes, original-column/path/owner/block joins and genuine
  block equivalences: seven real sources, three options, default/custom metrics
  and actual extraction/stage11 states with real reserved tracks and parallel
  decisions. The expected-only projection never enters the candidate. This
  is bounded writer evidence, not qualification of connected routing.
- Independent review reproduced replaced `state.box` methods changing marker
  resources without changing owned geometry. The repair reads the six actual
  source columns, including unnormalised corners. The repeated original
  circle/cross probe now ignores that method, preserves original rows and emits
  identical resources/bytes. Wrong-anchor point overrides still refuse and
  roll back. The original failure and initial non-iterable test observation
  error remain in the evidence; final connected checks are five/367 assertions.
  Earlier lane commit test counts were premature; completed logs are authoritative.
- Integrated `a210e5e0e`: the actual extraction publication seals complete lane
  metadata and handles after genuine group recursion/freeze and edge extraction.
  Original style/class aliases, exact cross-style enumeration/inherited presence,
  genuine group title blocks and child/root rosters are retained. Geometry,
  claims, source references and construction remain live through private bindings.
  Replaced public helper methods confer no lane authority. Missing complete facts
  leave the existing partial reader usable; there is no new geometric proof bit.
- Root `7ea394ce8` passes core typechecking, 907 affected tests (29,739 assertions),
  85 marker/contact tests (3,124 assertions), 18-file lint/diff, all 656 original
  public SVG bytes and 2,033 stage1–11 checkpoints plus 223 stage10/11 outcomes.
  The original in-order cache-hit row remains not run. Both canonical typechecks
  pass. Earlier marker-ID/animation static failures are retained, followed
  by actual narrow declaration fixes without casts or dummy geometry.
- Final writer proof source `f5067e68b`; report SHA256
  `ab7532f966400a3d854a92948c7448745e861126e237661ba32856cacf2c1637`,
  runner `d90a58c8cc6e59c99eb00adaf5802bb465fc998b40c25091629c14d25c77af37`.
  Evidence: `/workspace/basalt-artifacts/writer/connected-writer-frozen-*`;
  `/workspace/basalt-evidence/connected-reader-*`,
  `public-svg-connected-reader-parity.*`, `route-connected-reader.*` and
  `writer-helper-override-review-repaired.*`. Earlier proof/failure reports are
  preserved. Real stage14, complete stage12–17 sequencing, nonrectangle/group/
  note drawing, full certification, viewport/glyph proof, cache/speed, family
  gates and public cutovers remain open.

### 2026-12-21 — route-contract prerequisites and arrival review

- Integrated source port/straightener `04708ea8c`, actual claim setter/getter
  `5c161bafa`/`bd9150759`, source arrival controllers `8a011cbf5` and hard
  bend/hitch predicates `569213e61`. The legacy adapters retain actual context,
  constructed-route state, port reissue, mutation order and private settlement
  callbacks. No positioned candidate is constructed by the direct helpers.
- The claim setter retains the actual producer object and journalled row
  replacement; the live reader guards the original occurrence and descriptor
  without executing a `routeCertificate` property accessor. Neither confers geometric proof.
  Full lane facts and the actual stage14 producer remain in the route lane.
- Hard-check source preservation matches actual frozen `9dd3e4736` in 221
  cases: 217 genuine graph inputs plus four seeded source variants. Raw bends
  differ from rendered bends and hitch distance. The source routing budget uses
  violation-record count, not summed metric magnitudes; its hard-only reading
  omits indistinct occurrences. The existing six predicates do not replace it.
- Root `b6f0bf43e` passes 821 affected tests (11,223 assertions), all 656 public
  SVG bytes and 2,033 stage1–11 checkpoints with 223 stage10/11 outcomes.
  The original in-order cache-hit row remains not run. Canonical checks initially
  failed at shape/readonly type seams; type-only `ad7e1e793`/`75c78625f` retain
  the unchanged arithmetic and short-path array identity. Both canonical checks
  and nine-file lint pass at `2d6c22201`.
- Independent arrival review found an introduced trial/publication mismatch:
  source13 evaluated a spread copy that omitted a hidden/inherited first-run
  anchor, but published the original anchor. These are deliberate mutations
  of real mermaid6337 state, not occurrences in the unmodified corpus. The
  repair `d03205cb9` restores the actual spread boundary and one copied record
  for trial and publication. Adjacent `13ceae01c` restores the legacy label
  checker to its existing source authority; its generic numeric checker is
  unchanged. The old adapter reported zero conflicts in a deliberate live-read
  control where original/fixed report one. Clean frozen comparison matches all
  four full source13 states and accessor traces; actual old source is red for
  hidden/inherited/accessor variants. Source12's 25 earlier controls at `2d6c`
  match frozen source, including earlier acceptance surviving later failure.
  These are source-preserving repairs, with no new fallback or routing rule.
- Evidence: `/workspace/basalt-evidence/routing-prerequisites-*`,
  `public-svg-routing-prerequisites-parity.*`, `route-routing-prerequisites.*`,
  `hard-source-frozen-comparison.*` and `arrival-review-*`. Stage12/13 direct
  execution still requires real stage14; complete hard certification,
  remaining routing, connected construction and G1–G8 remain open.

### 2026-12-21 — paired direct rectangle requests verified end to end

- Integrated source setup `e4e353ca7`/`807b3b590`, constructor `7f4d4ff91` and
  ownership regression `529fa18d6`. The internal source-or-ParsedDiagram entry
  owns actual admission, original enrolled hooks/backend, the single existing
  parser, active measurement, effective layout options and direct placement
  through existing applicable preparation, origin/canvas/title and final writing.
  It invokes no observation hook, legacy whole layout or positioned adapter.
- Default execution and the constructor share the original parser/setup,
  reserved paint-margin context, pre-sizing text, conversion/routing scalars and
  singleton predicate. The authored request/receipt metadata is not rewritten.
  Sub8 inputs now use the actual effective8 authority. Same-name copied hooks
  do not acquire original family enrollment; the captured request cannot be
  exchanged for another state or measurement execution through this entry.
- Clean source-bound frozen `9dd3e4736` proof matches all 480 backend bytes,
  final bytes and original-column/owner/emitted-block joins: ten genuine sources,
  six option/appearance combinations, default/custom metrics, source/parsed
  inputs and two requests. All 160 padding0/sub8 cases match. No cache experiment
  override is used; repeated results establish functional independence, not a
  direct warm-cache implementation. Earlier failed/refused evidence is retained.
- Root `2095e1b53` passes both canonical typechecks, 213 affected tests (20,086
  assertions), nine-file lint/diff, all 656 original public SVG bytes and all
  2,033 stage1–11 checkpoints with 223 stage10/11 outcomes. The original in-order
  cache-hit row remains not run. A fresh process importing only the new module
  also renders successfully. Source parser/callback/legacy-observer tripwire
  tests protect the actual construction boundary.
- Evidence: `/workspace/basalt-artifacts/writer/direct-constructor-frozen-*`;
  report SHA256 `c7ea1389a4a097ecedf07ecb68f38d545009c8ed0699135aaa788aec1e6036d1`.
  Root `/workspace/basalt-evidence/paired-constructor-*`,
  `public-svg-paired-constructor-parity.*` and `route-paired-constructor.*`.
  Connected/nonrectangle/group/note/media, strict/alternate/degraded layouts,
  complete certification, viewport repair, caching/speed and public selection
  remain unsupported or unverified. The older low-level tuple API still does
  not attest prior measurement pairing; the new private constructor owns it.

### 2026-12-21 — duplicate bands and bounded caption placement verified

- Integrated duplicate-lane source `cdc86cf74` and binding `bceab06e2`.
  Stage11 preserves directed-pair/span visibility, labelled inner rescue,
  forward/back target buckets, bounded marker offsets, actual construction and
  certificate presence. Local overlap counts roll back with real slab trials;
  each pair reads its paths once per stable measurement, then discards them.
  Real source10 track discharge controls skips, not a caller proof flag.
- Integrated caption controllers/cache authority `cecdca820`/`f5165c068`,
  source-reference tokens `7a064b536`, adapter clarity `69846c315` and bounded
  placement `96d3fafcf`. Tokens distinguish actual arrays, vertices and anchors
  without coordinates. Equal-valued copies retain the original shaft-versus-
  label-cache distinctions. The first unavailable private-channel call returns
  dependency-needed and rolls back the entire unit, including earlier seats.
  This is independent caption placement on current inputs, not complete stage16.
- Root `e85eddc9e` passes 976 affected tests (33,493 assertions), all 656 original
  public SVG bytes, 2,033 stage1–11 checkpoints and 223 execution/skip outcomes
  for each of stages10/11. The in-order positioned-cache-hit row remains not run.
  Actual frozen `9dd3e4736` label functions match all 224 successful prefix1–9
  callbacks across 217 sources; mermaid5094's first rank abort remains recorded
  alongside its later actual admitted callback. No fallback is reconstructed.
- Independent review matches total unowned paint-constructor work/admission on
  all 224 callbacks. It also exposed a future-channel cache gap: a fresh equal-
  coordinate alternative array incorrectly avoided the original 48-unit charge.
  Local weak live-read tags/raw alternative identity repair `d8784f663` fixes it.
  Current channel rollback had prevented that branch from completing; its real
  geometry/certificate authority remains unfinished.
- Initial canonical core found an optional-clearance return declaration and a
  generic handle passed to a stroke helper. `8ebfa4747` uses actual metadata and
  the correct optional type; root `5b4b4901a` passes both canonical typechecks.
  Regression `45d71b327` distinguishes the incorrect20.15px scalar from20.65px;
  root `1fd4a4709` passes core typecheck, nine owning tests (439 assertions),
  ten-file lint/diff and cold105's nine checkpoints plus both no-write outcomes.
  Earlier reports retain their actual revisions. Generic clipped-descriptor
  identity and full stage17 remain explicitly unqualified.
- Evidence under `/workspace/basalt-evidence/`: `duplicates-captions-*`,
  `route-duplicates-captions{,-cold105}.{json,log}`,
  `public-svg-duplicates-captions-parity.*`, `caption-prefix9-root-frozen-comparison.*`,
  `caption-review-{unowned-totals,alternative-array}.*` and
  `caption-{alternative,canonical}-repair-*`. Eight sequential route stages,
  complete certification, direct warm caching and all G1–G8 cutovers remain open.

### 2026-12-21 — first complete documents borrow the actual route slab

- Integrated rectangle source kernel `3bd018d86` and direct document `4774605d5`.
  Empty or flat unconnected ordinary rectangles now produce complete backend
  and final documents from authentic route storage. Body operations retain the
  original box handles and column objects; node label anchors are appended in
  that slab. The private constructor creates the title from its captured actual
  request and retains it privately, rather than accepting a caller recipe.
- Review restored the original unspecified-radius-to-zero fallback. It also
  caught a full source-column copy in the old leaf recorder: the direct path now
  borrows actual readonly columns and identity roster, with revision/association
  checks before and after emission. Mutations, value-restoring rollback and
  owner-table growth invalidate a record. Legacy packet/positioned capture keeps
  its snapshot behavior. Unsupported rosters, diagnostic collisions and repeated
  publication do not append geometry or rename semantic owners; failures roll
  back title and paint together. Formatted output observations remain separate.
- Root runtime `2187e91b2` passes 133 affected tests (24,132 assertions), all 656
  original public SVG bytes, and the existing legacy graph writer's 185 backend/
  final cases with 32 explicit refusals. Initial canonical core found readonly
  metadata and generic inference declarations; type-only repair `81ae3e0c4`
  fixes them. Input-capture test correction `c46303bb7` uses actual public
  positioning. Root `dde98d26f` passes both canonical typechecks, 36 writer tests
  (17,381 assertions), nine-file lint and diff checks.
- Guarded frozen `9dd3e4736` comparison matches 56 backend/final byte pairs and
  original-column joins. Its existing position-cache experiment override is
  explicit: this is forced-cold writer evidence. Six additional fresh-process
  controls use default cache settings and match empty/titled/singleton backend
  and final output. The initial 56-case failure report is retained: twelve cases
  had captured unreserved padding instead of the public producer's effective
  padding. Corrected evidence retains fourteen sub8 cases as refused/unverified
  without writes, alongside supported fractional-padding cases.
- Evidence: `/workspace/basalt-artifacts/writer/native-{frozen,default-cache}-report.json`
  and retained proof scripts/logs; root `/workspace/basalt-evidence/direct-writer-*`,
  `public-svg-direct-writer-parity.*` and `graph-document-direct-writer-corpus.*`.
  Rounded/other shapes, connections, groups, notes, media, viewport repair, prior
  measurement pairing, direct warm-cache behavior and family cutover remain open.

### 2026-12-21 — parallel lanes and reserved-track discharge verified

- Integrated source controllers `74c0d6a6e` and direct binding `b92c8a389`.
  Stage10 uses the actual placement producer's reserved-track plan and retains
  its real discharge outcome for later passes. Reserved seats replace routes
  and anchors; general parallel lanes additionally clear certificate presence
  and retain actual construction. Original attempt order, marker/label/shaft
  admission and symmetry/crossing budgets are preserved without a new hard guard.
  The engine delegates its unchanged enablement selector to the shared authority.
- Root `fd806d440` passes 353 affected tests (3,223 assertions), both canonical
  typechecks, all 2,023 observed stage1–10 checkpoints and all 656 original public
  SVG bytes. Scope includes real admitted reservations and diamond/general
  publication paths, certificate/construction distinctions and journal rollback.
- Coverage follow-up `5c6b27a08` closes a disabled-pass blind spot: the harness
  records unconditional post10 geometry and compares each actual attempt's
  execution outcome to the frozen source pass presence. Disabled attempts must
  equal source stage9 geometry and leave the slab revision unchanged. Root
  `2205d6064` matches all 2,023 checkpoints and 223 execution/skip outcomes on 216
  diagrams; the original in-order cache-hit row remains not run. Supplemental
  cold input105 matches nine checkpoints and its disabled/no-write outcome.
  Its 29 owning tests (358 assertions), six-file lint/diff checks and both
  canonical typechecks pass. The follow-up changes no production runtime.
- Evidence under `/workspace/basalt-evidence/`: `parallel-stage10-*`,
  `route-parallel-stage10.{json,log}`, `public-svg-parallel-stage10-parity.*`,
  `parallel-skips-*`, `route-parallel-skips.{json,log}` and
  `route-parallel-skips-cold105.{json,log}`. Earlier reports retain their actual
  source revisions. Sequential duplicate lanes and later routing, the joined
  writer/certification, direct warm-cache behavior and G1–G8 cutover remain open.

### 2026-12-21 — live label geometry inspected without copied proof data

- Integrated `364d03dd8` as `8ea8c8337`. The authenticated layout reader retains
  the genuine constructor-owned immutable text block, source label and stroke
  facts, and a live anchor getter. Its existing private occurrence token rejects
  stale getters after rollback and index reuse; current anchor owner, role and
  activity are checked. Label/certificate row replacements and ordinary nested
  rollback keep the original read capability valid.
- The numeric checker now inspects the exact original label-off-route predicate
  across all styles, including self-loop pill contact and the ordinary beside
  halo rule. Missing genuine preparation/anchor/style and incomplete scans are
  counted as unverified labels. There is no candidate fallback measurement or
  text-ink claim. Known defects remain failed if later work exhausts its budget.
- Independent frozen `9dd3e4736` assessment matches all six inspected metric
  counts and exact label violation records in 139 comparisons across 136
  official inputs and three recorded defects/near-route controls. Candidate
  checking reads only authentic state/slab facts; the legacy projection is
  expected-assessor input only. The same root revision passes 95 owning tests
  (1,777 assertions), four-file lint/diff checks, both canonical typechecks and
  all 2,012 stage1–9 checkpoints on 216 diagrams. The in-order cache-hit row
  remains explicitly not run. Lane affected checks separately passed 247 tests.
- Evidence under `/workspace/basalt-evidence/`: `live-label-frozen-comparison.*`,
  `live-label-integration-tests.log`, `live-label-lint.log`,
  `live-label-typecheck.log` and `route-live-label.{json,log}`. There is still no
  passed whole-layout receipt: certificate-dependent bends/hitches, distinct
  occurrences, complete correspondence, paint and terminal obligations remain
  open. No public renderer selection or performance claim changes.

### 2026-12-21 — ninth route stage and exact label prerequisite verified

- Integrated fanout `ee6b25db8` and alias accounting `a6b6f8c11`. Actual grouped
  caption seating, marker/header/shaft paint arithmetic and source metadata
  construction are shared with the default producer. Coordinate-free path
  versions and weak scratch origins retain own-caption/live-vertex reference
  decisions through journals. Equal coordinates do not establish an alias.
  Source stage4 conditional publication and the distinct stage5 private-copy
  and outer-restoration boundaries preserve their original decisions.
- The original whole-paint admission and numeric admission agree on a labelled
  invisible peer whose caption borrows a route vertex: the genuine alias costs
  exactly four fewer units than an independent same-coordinate copy, and both
  implementations change admission at the same budget. Retained/dropped/reordered
  vertices, discarded reads, path-index reuse and actual unchanged foreign
  components during packing are covered. No new refusal or layout policy is added.
- Root runtime `1d9828268` matches all 2,012 stage1–9 checkpoints on 216 corpus
  diagrams, with the original positioned-cache-hit row still not run. Separate
  cold input105 matches all nine checkpoints. All 656 original public SVG bytes
  match. Focused checks passed 542 tests; one existing randomized crossing test
  timed out at five seconds under concurrent checks, then passed alone in three
  seconds with its deadline unchanged. Both records are retained.
- Integrated label prerequisite `2dbbf1b24`, retaining the original fallback
  preparation at its legacy caller. An incomplete budgeted nearest/beside scan
  is unknown. Independent frozen `9dd3e4736` assessment of actual direct inputs
  agrees on label metrics and violation records in all 139 comparisons (136
  official inputs and three seeded offsets). This prerequisite does not yet
  admit labels in the numeric checker. Root `18ff67c3e` passes 21 owning tests
  (805 assertions), 11-file lint and all 656 public SVG bytes.
- Initial core typecheck exposed omitted occurrence fields in a narrow paint
  type and one test's optional array index. Type-only/test repair `aac28cf59`
  changes no runtime behavior. Integration `813b7cf1d` passes both canonical
  typechecks, final lint and diff checks; earlier evidence retains its real SHA.
- Evidence under `/workspace/basalt-evidence/`: `fanout-alias-*`,
  `route-fanout-alias-integration.{json,log}`, `route-cold-105-prefix9.{json,log}`,
  `public-svg-fanout-alias-parity.{json,log}`,
  `label-route-frozen-comparison-prerequisite.{json,log}`,
  `label-prerequisite-owning-tests.log`, `public-svg-label-prerequisite-parity.*`
  and `fanout-label-prerequisite-typecheck-fixed.log`. Ten sequential route
  stages, the joined writer/certification and G1–G8 cutover remain open.

### 2026-12-21 — genuine title projection verified

- Integrated title controller `f32bae70f` and custody clarification `653ca411a`.
  The default adapter delegates its original title-only/band projection without
  changing subsequent strict/report findings. The owned consumer updates the
  existing final canvas and appends its title anchor in the same slab, retaining
  the genuine prepared block. Notes move by their frames before their final
  centres and conditional leaders are recomputed by the existing drawing loop.
- The actual supplied request determines title measurement, including explicit
  default execution under an ambient host profile. Matching source/style does
  not prove that this request produced earlier route geometry; the future joined
  constructor must retain that pairing. This recipe is not a layout certificate.
- Guarded clean-source comparison at `f32bae70f` executes the exact frozen
  `9dd3e4736` private title block with its actual helpers: 44/44 exact across
  22 default and 22 custom cases, including true empty graphs, widening,
  multiline titles, fractional notes and 44 outer rollbacks. Evidence is
  `/workspace/basalt-artifacts/origin/title-frozen-proof*`; full sequential
  routing, findings/certification and viewport repair are outside that proof.
- Root runtime `ab209e612` passes 161 focused tests (2,902 assertions), five-file
  lint and all 656 original public SVG bytes. Canonical core initially found a
  test-only missing width/height context; `cef8feba1` repairs that fixture.
  Integration `0d7d0aa91` passes both canonical typechecks, the eight owning
  tests (68 assertions), lint and diff checks. Production runtime is unchanged
  by that test repair or the custody comment; earlier reports retain their SHA.
- Evidence under `/workspace/basalt-evidence/`: `title-integration-tests.log`,
  `public-svg-title-parity.{json,log}`, initial `title-typecheck.log`, corrected
  `title-typecheck-fixed.log`, `title-test-fixture-fixed.log` and
  `title-lint-final.log`. No family cutover or speed claim is made.

### 2026-12-21 — supplemental cold check covers the cache-hit input

- The original in-order reference for `official/flowchart:flowchart.md#105`
  remains unchanged: its positioned-cache hit executes no placement or pass
  hooks. A separate capture at clean frozen `0821f8ee7` runs this input alone,
  producing one real placement and 17 pass snapshots. Its final geometry and
  rendered view exactly equal the retained warm-cache result, with the same
  source identity and options.
- The existing direct-route harness at clean integration `1c171eeb4` matches
  all eight implemented checkpoints against that supplemental cold capture:
  one diagram, zero failures and zero not-run checkpoints. No cache was disabled
  and no legacy result was copied into the candidate. The original corpus
  report retains its cache-hit not-run row; this is separate evidence.
- Evidence: `/workspace/basalt-evidence/place-kernel-cold-105/`,
  `route-cold-105-prefix8.{json,log}` and
  `route-cold-105-reference-binding.{json,log}`. Direct warm-cache pipeline
  equivalence and the remaining route stages are still unverified.

### 2026-12-21 — final canvas authority and diagonal checks verified

- Integrated canvas `23f27db75`: the original immutable snapped root seeds
  final layout sizing, followed by actual nodes, recursive groups, every live
  edge point (including invisible edges), prepared pills/anchor floors and
  notes in the original arithmetic order. One additional root-owner region in
  the same slab is the final canvas; the original seed stays unchanged. The
  one-shot phase participates in rollback and adds no edit cache or model state.
- The guarded frozen oracle executes the exact private `9dd3e4736` epilogue
  block verbatim with actual frozen helpers, not a hand-copied algorithm or the
  full layout entry. All 44 comparisons match across 18 real current inputs,
  variants and eight owning supports at clean canvas `23f27db75`. Whole source
  and slice identities are recorded in
  `/workspace/basalt-artifacts/origin/canvas-frozen-proof*`. This qualifies that
  block's behavior; sequential finalization still requires joined stages 1–19.
- Integrated checker `ab23ca410`: the exact existing strict 0.01-on-both-axes
  diagonal predicate is shared with the old rubric. Every actual consecutive
  segment is checked across all styles, with source occurrence IDs and original
  segment detail. Existing endpoints remain intact in both enrolled defect
  seeds; all 136 official inputs agree on five inspected metrics. Certificate-
  dependent bends/hitches, full labels and distinct occurrences stay unverified.
- Root canvas runtime `5c635b591` passes 113 tests (792 assertions), four-file
  lint/diff checks, all 1,789 stage 1–8 checkpoints with original ownership/
  budgets and all 656 original public SVG bytes. Combined root `52cc9abf3`
  passes canonical core/repository typechecks, 289 tests (5,319 assertions) and
  seven-file lint/diff checks. Earlier runtime reports retain their actual SHA.
- Evidence under `/workspace/basalt-evidence/`: `canvas-integration-tests.log`,
  `route-canvas.json`, `public-svg-canvas-parity.json` and
  `canvas-diagonal-{typecheck,tests}.log`. Canvas is layout sizing, not title
  projection, ink containment, viewport repair or a paint certificate.
- Next: authenticated title context and same-slab title projection; remaining
  source route-proof obligations; and route nine's alias decision metadata.
  The latter must preserve actual borrowed-anchor and source-copy behavior,
  including conditional stage-four publication and stage-five copies, before
  the scoped stage-nine corpus match can qualify a complete implementation.
  No family cutover, speed claim or whole G1–G8 completion follows.

### 2026-12-21 — independent note placement and foreign-node crossings verified

- Integrated notes `ef3c91c88` and omitted-leader regression `cb76b119c`.
  The existing seat search now has one numeric authority for obstacle/order,
  four-pixel steps, header room, reversed-attempt scoring and authored output
  order. Genuine note IDs are predeclared; target references are explicit and
  do not invent containment. One request-owned region frame per note is reused
  through nested journals. Final centres and conditionally drawn leaders are
  computed after the winning frame and note-only origin shift.
- The note shift preserves its own `-min + layoutPadding` policy; it does not
  borrow stage eighteen's paint-margin rule. Current route/construction writes
  use their owning seams. Note frames and leaders are separate from graph-edge
  metrics and the bounded node/edge layout-check read view. Review restored the
  default no-note pre-allocation return in root `a9a4197ac`.
- Outside-Git guarded original `9dd3e4736` execution compares the actual private
  note pass and actual conditional-leader helper against clean `cb76b119c`:
  36/36 exact over nine sources, untouched/fractional inputs and padding 0/21.5,
  including 68 drawn leaders and four actual omissions. Retained helper/report/log:
  `/workspace/basalt-artifacts/origin/notes-frozen-proof*`. This isolates the
  note function on genuine current prefix inputs; sequential stage nineteen
  still waits for stages 9–18.
- Integrated checker `19ee12f44`: foreign-node crossings reuse the existing
  route/shape helpers, all edge styles, actual endpoint ID exclusions, authored
  occurrence warnings and first hit per edge/node. Index candidates stay in
  node roster order; the six-field fallback and each candidate/segment remain
  budgeted. Enrolled Flowchart and State seeds preserve endpoints while the old
  audit reports the same crossings; all 136 official inputs match four inspected
  metrics. Whole-layout status remains failed/unverified.
- Combined clean root `a9a4197ac` passes canonical core/repository typechecks,
  278 affected tests (5,219 assertions), all 1,789 stage 1–8 checkpoints with
  original ownership/budgets, and all 656 original public SVG bytes. The cached
  canonical-equivalent row remains explicitly not-run. Evidence under
  `/workspace/basalt-evidence/`: `notes-crossing-{typecheck,tests}.log`,
  `route-notes-crossing.json` and `public-svg-notes-crossing-parity.json`.
- Next: exact final-canvas epilogue on actual slab rows, before title/output
  integration. The writer still has legacy positioned inputs and 32 graph
  refusals; note geometry alone does not enroll note SVGs. Route nine's grouped
  paint has a separate unresolved degenerate route/anchor alias-accounting
  premise. Observed alias-free corpus data does not close that work-policy gap.
  No full stage-nine, sequential stage-eighteen/nineteen, family gate, cutover
  or speed claim is made.

### 2026-12-21 — authenticated layout checks and fan-out prerequisites verified

- Integrated route `c1115a7c8`, custody `34549d279` and numeric checker
  `eb8ad07c8`. A constructor-owned read boundary exposes the original live
  geometry/index and captured identity, shape and occurrence fields without
  writable geometry methods. Actual row replacement and append/rollback retain
  that custody. The separate layout checker reports definite body overlaps,
  off-outline endpoints and endpoint approaches; it never issues a whole passed
  layout, paint or terminal certificate.
- Independent review reproduced inherited-accessor and same-count style-key
  substitution gaps. Repair `636f238f9` resolves data descriptors through the
  prototype chain without invoking getters, captures hidden/inherited radii,
  and verifies actual key sets/defining owners. No caller prototype is frozen.
  Review also reproduced a six-field box whose old overlap arithmetic differed
  from its indexed opposite edge: `4b15702bc` falls back to authored-order pairs
  when those arithmetic representations differ, retaining all fields/tolerance.
- The broader rubric run exposed a Basalt port-scoring regression. Actual clean
  original `9dd3e4736` passed the existing getter test while current code failed.
  Repair `bc59d9eaa` restores source→first→target→last sampling before measuring
  either end, including both original route getter reads. Initial red results
  remain in `port-scoring-{current-regression,original-reference}.log`.
- Integrated `3d2ddc2a0` and `ee163b1d3`: the real lane search/proof and fan-out
  controller use numeric handles while the default path retains its source
  policies, private factories, field-write order and label behavior. Each clean
  prerequisite matches all 656 frozen producer cases. Full direct stage nine
  remains incomplete: grouped-label paint and its original plain-data work
  admission are still being ported; staged peers cannot inherit owned eligibility.
- Runtime root `ff894224c` passes 437 affected tests (6,070 assertions), all
  1,789 stage 1–8 checkpoints with source ownership/budgets, and all 656 original
  public SVG bytes. Independent constructor/source-derived confirmations reject
  inherited getters without calling them, reject changed inherited/style data,
  and detect both opposite-edge overlap orders without changing geometry.
- Initial core checks caught guard/test type errors. Isolated fixes
  `a89462671`, `b18bb178a` and type-only access fix `1b6a46276` preserve runtime
  behavior and full comparisons. Combined root `c6b00f1ba` passes canonical
  core/repository checks; runtime reports retain their actual `ff894224c` source.
  Evidence: `layout-custody-*`, `layout-fanout-prerequisites-*`,
  `route-layout-fanout-prerequisites.json`,
  `public-svg-layout-fanout-prerequisites-parity.json` and
  `layout-custody-independent-confirmation.json` in `/workspace/basalt-evidence/`.
- GitHub watchdog at 16:26 UTC found all active remotes fresh. Independent note
  placement and foreign-node crossing checks are next; the shared model and
  layout-engine files retain explicit single-owner handoffs. Eight sequential
  stages, partial checkers and independent later stages do not qualify a family
  cutover, performance claim or G1–G8 completion.

### 2026-12-21 — clipping, independent origin and label containment verified

- Integrated route `ea1f038f4`: the existing duplicate-filter/trim/source-clip/
  target-clip sequence is shared without changing geometry or construction
  renewal order. Lazy endpoint-approach contributions and actual attachment
  readings enforce the source conditional budgets and required-pass failure
  behavior. Root `5b5af0daa` passes 324 affected tests (2,019 assertions), six-file
  lint/diff checks and all 1,789 stage 1–8 checkpoints, including frozen original
  budgets and post-clip ownership, across 216 executions. The previously
  classified positioned-cache-hit case remains explicitly not-run.
- Integrated origin `e678a8b6f` and `94b3ad3f3`: current body/contact/reserved
  frame, live route and label rows translate through the existing journals and
  write seams. Body opposite edges preserve moved-corner-plus-size arithmetic;
  auxiliary rectangles preserve their six authoritative fields. Actual bundle
  proof, invalidation, Float64 cancellation, contribution and rollback controls
  pass; translation never renews a proof. Root's origin/routing suite passes
  26 tests (316 assertions). This is an independent stage-eighteen unit, not
  sequential G1 before stages 9–17 exist.
- Review rejected the initial hand-copied frozen translation test. Repository
  tests now use the actual current scalar compatibility entry plus explicit
  invariants. The separate guarded helper calls actual clean original `9dd3e4736`:
  all 36 comparisons across 18 real current inputs/negative-minimum variants
  match at clean origin `94b3ad3f3`. Helper/report/log are under
  `/workspace/basalt-artifacts/origin/`; no old output populates the candidate.
- Integrated certifier `e0ec4f21c`: exact primary/frame child tokens bind the
  whole-node semantic allocation obligation to a genuine written rectangle.
  Transparent frames can bind; unsupported paths/compounds stay unbound without
  new writer refusals. The existing 0.5px predicate checks declared and emitted
  allocations. Formatting ambiguity and whole-canvas repair uncertainty remain
  unverified. Root reproduced two long-decimal inputs with byte-identical SVG
  but opposite old raw outcomes; neither is promoted to a new definite fault.
- Combined clean root `d2802961f` passes canonical core/repository typechecks,
  49 writer/paint tests (25,121 assertions), eight-file lint/diff checks, all 656
  frozen-original public SVG comparisons and exact backend/public output for
  185/217 graph inputs (32 explicit refusals, zero repairs/failures). Independent
  actual-writer confirmation fails the narrowed-frame defect, keeps viewport-only
  escape unknown, and keeps both formatting-boundary cases unknown.
- Evidence: `clip-integration-tests.log`, `route-clip-integration.json`,
  `origin-integration-tests.log`, `clip-origin-label-*.log`,
  `public-svg-clip-origin-label-parity.json`, `graph-document-label-corpus.json`
  and `graph-label-confirmation-d280/observations.json` in
  `/workspace/basalt-evidence/`. Earlier route/frozen reports retain their tested
  revisions. Eleven sequential stages and all whole-family gates/cutovers remain
  open; no timings are inferred from these functional checks.
- Next behavior: route nine's real fan-out/predictor closure, independent state
  note placement, and seeded overlap/detached-endpoint layout checks. Changes to
  the shared route model are serialized: certificate field presence, then a
  minimal constructor-owned read boundary, then note roster/journals. Other
  lane files remain disjoint; no additional agent or reporting layer is added.

### 2026-12-21 — decorated rectangles and seventh route stage verified

- Integrated writer `d4226b43a`: only the actual divided/lined/window-pane
  rectangle producers admit their existing rules, exact child order, stroke-only
  paint and first-child public hooks. Partial borders and unrelated compounds
  remain refused. Root `b88591633` passes 33 writer/certifier tests (23,304
  assertions), two-file lint/diff checks, and exact backend/public writer output
  for 185/217 graph inputs; 32 refusals remain explicit, with no repairs/failures.
- Integrated route `58b43e3f5` and `7eacf7d4a`. Fan/bus construction retains the
  source paint, marker, contact and false-reading predicates. Trial edits use
  real journalled slab ranges and restore before publication. Stable tokens,
  actual bundle membership and construction validity govern pre-certificate
  bend contributions; interior edits invalidate exemptions, and rollback restores
  proof/counters. Straight counts stay independent.
- Root `5e75d3beb` passes canonical core/repository typechecks, 90 affected
  routing tests (735 assertions), all 1,566 stage 1–7 checkpoints across 216
  diagrams, and all 656 original public SVG comparisons. One no-kernel diagram
  remains not-run. The expanded oracle independently re-executes clean frozen
  `0821f8ee7`, first checks it against retained geometry, then observes actual
  producer bundle membership/records and live bend/straight readings. Missing
  ownership evidence fails rather than borrowing a deserialized declaration.
- Evidence: `decorated-integration-tests.log`, `graph-document-decorated-corpus.json`,
  `decorated-bundle-{typecheck,tests}.log`, `route-decorated-bundle.json` and
  `public-svg-decorated-bundle-parity.json` under `/workspace/basalt-evidence/`.
  The initial construction prerequisite commit body says 718 assertions; its
  actual lane result was 717, corrected in the lane log. No whole-family gate,
  public cutover or timing claim is made.
- Stage eight clipping is next on route. The independent origin lane owns only
  stage eighteen's current offset/translation behavior and must wait for stages
  1–17 before claiming sequential parity. Certification is adding a token-bound
  primary-label/frame obligation after reproducing the old containment failure;
  unrelated text, fixed canvas escape and unsupported frames remain distinct.

**Cached routing boundary, independently classified at 16:06 UTC.** The not-run
case is `official/flowchart:flowchart.md#105`, whose canonical model matches
earlier example #81. Actual frozen `0821f8ee7` execution of #81→#105 observes
17 passes/one placement on the miss, then zero passes/placements and a
`positioned-layout` hit. Isolated #105 observes 17 passes/one placement on a
miss. Both final geometry and semantic views exactly match the retained #105
capture. These are separate observations in `route-cache-boundary-{inorder,isolated}.json`
under `/workspace/basalt-evidence/`; no retained capture or production cache was
changed. Earlier "no-kernel" shorthand describes the observed bypass, not an
unsupported diagram. Direct cold/warm equivalence remains required before G1;
filtered oracle runs must preserve or explicitly qualify their cache context.

### 2026-12-21 — hidden arrows and numeric Document output verified

- Integrated certifier `e81170896` and writer `d866658a9`. The graph checker
  reads genuine final marker definitions, bindings, route operands and paint
  order. A nonempty supported arrow fully covered by later opaque artwork now
  fails `MARKER_OCCLUDED`; unknown placements/repaints remain unverified. The
  existing marker math is reused unchanged. This remains a partial checker.
- Document's source-owned M/H/V/Q/Q/Z recipe is selected before creating its
  old string/Scene/sampled ink. Five vertices and two distinct controls retain
  exact owners and Float64 coordinates; no polyline or ink envelope is invented.
- Runtime `a862d05a9` passes 209 affected tests (25,578 assertions), all 656
  frozen-original public SVG comparisons, and 182/217 graph writer backend/
  public comparisons with 35 explicit refusals and zero repairs/mismatches.
  An independent actual Start→Stop endpoint seed agrees with the old checker:
  ordinary output is old-passed/new-unverified; covered output fails both.
- Initial canonical checking found three strict-type errors (readonly marker
  points, a narrowed owner captured in a closure, and optional test coordinates).
  Fixes `2b44e7dd3` and `44612505b` detach only private marker operands, capture
  the validated owner and explicitly reject missing test coordinates. Root
  `bb0a9903c` passes canonical core/repository typechecks, four affected targets
  (179 assertions), and all 1,343 six-stage/source-metric checkpoints across
  216 diagrams plus one no-kernel not-run. Earlier reports retain their actual
  `a862d05a9` runtime revision rather than being relabelled.
- Evidence in `/workspace/basalt-evidence/`: `document-marker-*.log`,
  `document-shared-integration-tests.log`, `route-document-marker.json`,
  `public-svg-document-marker-parity.json`, `graph-document-document-corpus.json`
  and `marker-independent-a862/observations.json`. Eleven changed code/test files
  pass targeted lint; diff checks pass. No whole-family gate/cutover or timing
  claim follows. Decorated rectangles are queued; the writer lane next takes
  the independently implementable origin stage to shorten routing's critical path.

### 2026-12-21 — cylinder and sixth route stage verified

- Integrated writer `55080a20a` and route `6021131b9b`: the vertical database
  cylinder preserves its five actual child paints and exact rail arithmetic;
  rank distance preserves the source contacts, group regrowth, retirement and
  rollback behavior. Other cylinder variants remain explicit refusals.
- Clean root `341af0ca1` passes canonical core/repository typechecks and 299
  affected tests (37,758 assertions). All 1,343 stage 1–6/source-metric
  checkpoints match across 216 diagrams, with one no-kernel not-run. All 656
  public SVG outputs match the frozen original byte for byte.
- The closed graph writer matches backend/public bytes for 181/217 real graph
  inputs; 36 requests are explicitly refused, with zero repairs or mismatches.
  Evidence: `cylinder-rank-*.log`, `route-cylinder-rank.json`,
  `public-svg-cylinder-rank-parity.json` and `graph-document-cylinder-corpus.json`
  in `/workspace/basalt-evidence/`. These are functional checks, not timing or
  complete family qualification. Thirteen route stages and G1–G8 remain open.
- Next integration units are emitted-fact marker occlusion and the official
  Document recipe. Bundle routing is progressing on its lane; current public
  renderer selection remains unchanged.

### 2026-12-21 — subroutines, emitted markers and fifth route stage verified

- Integrated writer `16d32ade0` and `6c2ecc7a9`: the actual subroutine
  rectangle/rail compound retains child paint/order and first-only DOM hooks.
  The marker serializer records actual formatted local geometry, paint, units,
  viewport/presentation absence and definition-reference bindings. These facts
  are not marker ink certificates. Root's subroutine checks pass both canonical
  projects, 36 tests (11,452 assertions) and 172/217 admitted backend/public
  comparisons; 45 refusals remain explicit.
- Integrated route `30a1d586d`: peer centering uses the same proposal order,
  original origins/callback boundary, journalled sparse edits and soft budgets.
  Exact rollback restores hard-rubric inputs; no fabricated hard measurement
  or new hard admission rule is introduced. The real `pele-110` accepted case
  preserves the source policy even when its intermediate hard reading rises.
- Root runtime `458ce71a0` passes 292 affected tests (25,461 assertions), all
  1,120 stage 1–5/source-metric snapshots across 216 diagrams, one no-kernel
  not-run, and all 656 reference public SVG bytes. The new writer still matches
  172 backend/public real diagrams with 45 refusals. Initial core checking found
  two evaluation-only typing errors; `4957f8353` fixes the stage-specific metric
  type and predecessor guard without inventing values. Root `01c34baf3` passes
  canonical core/repository checking; retained runtime reports still cite
  `458ce71a0`, and only the evaluation runner differs.
- Evidence: `subroutine-integration-*.log`,
  `marker-facts-centering-*.log`, `route-marker-facts-centering.json`,
  `public-svg-marker-facts-centering-parity.json` and
  `graph-document-marker-corpus.json` in `/workspace/basalt-evidence/`.
  The 15:30 UTC GitHub watchdog found every active lane fresh. Stage six,
  remaining path/shape coverage and hidden-marker proof are next; fourteen
  route stages and whole-family G1–G8/cutovers remain unfinished.

### 2026-12-21 — numeric shapes, hidden text and caption repair verified

- Integrated writer `e3e9a9f7c`, `3d6b0d818` and `f6cefabb5`: exact Float64
  ellipse centers/radii have validated, journalled, detached read-only storage.
  Shape vertices retain their ordered polygon spans and cannot be replaced as
  route points. Circle/ellipse/polygon leaves and bounded two-circle terminals
  preserve actual child paint/order and first-only DOM hooks. Status/solid-fill
  source hints remain distinct from emitted facts. Arbitrary compounds, paths,
  artwork and media remain outside the closed subset.
- Integrated graph text checker from `8ffa02d9a` and `b8ee4d65a`, excluding
  lane status files. Genuine final output order, default text preparation and
  a later opaque rectangular interior can establish `TEXT_OCCLUDED`, using
  the current predicate. Partial covers, other profiles/fonts/resources and
  unsupported ink remain unknown. The check never passes a whole graph.
- Integrated route `b65e256ce`: the actual labelled off-outline repair now
  uses shared caption seating, including the original fallback/search order.
  Missing anchors append through the slab and journal their metadata; nested
  rollback restores absence without a label-removal shortcut. Stage five and
  the remaining route pipeline are still unfinished.
- Root's clean `657c78634` passes canonical core/repository checking and
  353 affected tests (26,299 assertions), all 896 stage 1–4/source-metric
  snapshots across 216 diagrams with one no-kernel not-run, and all 656 public
  legacy SVG comparisons. The new document writer independently matches
  backend/public bytes on 170 of 217 real Flowchart/State inputs; 47 explicit
  refusals remain unverified. Evidence: `numeric-text-caption-*.log`,
  `route-numeric-text-caption.json`, `public-svg-numeric-text-caption-parity.json`
  and `graph-document-numeric-corpus.json` in `/workspace/basalt-evidence/`.
- Fresh original-AM Fidelity is published at Trident `f45fba3`, separately
  from historical peers, with all raw records and failed startup/audit attempts.
  Basalt's collector now pins the exact tested `dbf2015` in its own installed
  cache. Seven launcher tests (29 assertions), clean cache preparation and the
  unchanged product diagnostics link to `f080278e` verify that boundary.
  No family cutover, complete G1–G8 or speed claim is made.

### 2026-12-21 — full graph subset and fourth route stage verified

- Integrated writer `1f256c7fd`, `fc9398663` and `4cd0873dc`: one actual
  graph producer invocation records opaque handles in flat request-owned
  registries, then retains one source slab/roster and an ordered paint tape.
  Nested group surfaces, rectangular nodes, connectors, labels, definitions and
  titles have backend/final construction. Actual emitted order, linked ancestor
  chains, typed surface operands and final root/CSS/font context are bound to
  the genuine output. Standalone connector options and explicit-node recording
  retain their contracts. Viewport repair, unsupported shapes and complete
  certification/security qualification remain unfinished.
- Integrated route `bedd347d7`: current port-lane proposals operate on slab
  handles with source work limits, paint admission and live execution authority.
  The real Flowchart #92 routes shrink 4→2 points with exact source metrics and
  rollback. A zero/subpixel body retains the old spanning-segment rejection
  without generating an invalid index query. The labelled off-outline repair
  branch remains explicitly incomplete; fifteen route stages remain unported.
- Root's runtime `a10a595dc` passes 905 focused tests (22,233 assertions), all
  896 stages 1–4/source-metric snapshots across 216 diagrams, one explicit
  no-kernel not-run, and all 656 public legacy SVG byte comparisons. Initial
  canonical core checking found two test-only optional-string assertion errors.
  Writer `c5e9b0d05` fixes their typing without changing equality; root
  `4e32133ca` passes canonical core/repository checks. Only that test file
  differs from `a10a595dc`; the retained comparison reports are not relabelled.
- Root independently exercised the new document writer over all 217 parsed
  Flowchart/State real diagrams at `4e32133ca`: 100 backend/public-byte matches,
  117 explicit refusals, zero mismatches. Refused inputs are outside this closed
  subset, not passes. Evidence: `graph-document-all-corpus.json`,
  `route-ports-doc-integration.json`, `public-svg-ports-doc-parity.json` and
  `ports-doc-integration-*.log` in `/workspace/basalt-evidence/`.
- Next concrete consumers are numeric ellipse/polygon/two-circle terminals,
  the source caption-seat branch and stage five, and graph hidden-text proof.
  No family has cut over, and G1–G8/performance remain unqualified.

### 2026-12-21 — exact baseline archive review completed with explicit gaps

- Trident `dbf2015f0523686928b0a1823314511774083748` admits only the
  original AM 0.6.0 source/archive tuple, after consumed-field review and
  independent production replay. Native click links and Architecture icon text
  are now read; Event Modeling reference/raw-inline encodings and Agentflow
  edge presentation remain adapter gaps. No source parser or SDK API was added.
- Forty schema/version tests (265 assertions) and the canonical Trident
  typecheck pass. Root's clean `478f88d` probes independently retain the native
  values, distinguish missing mappings from unsupported capabilities, and
  preserve the named-icon and absent-value controls. Evidence and the exact
  admission decision are [retained in Trident](https://github.com/adewale/trident/blob/dbf2015f0523686928b0a1823314511774083748/docs/evidence/basalt-am06-view-review-2026-12-21/admission/README.md).
- The original blocked Fidelity results remain unchanged. Changed getters and
  enumeration require a fresh full 352-file control/original-AM collection;
  subset splicing and offline promotion are not justified. The clean collector
  is frozen at `/workspace/basalt-lanes/view-qualified`; input preflight passes.
  Collection is prepared, not launched, pending a quiet window after current
  implementation checks. This is partial view admission, not B0/G5 or speed
  qualification.
- GitHub watchdog at 14:32 UTC found no stale lanes. Writer `1f256c7fd` saves
  the full-document WIP before its 50-minute limit; its known typing and
  emitted-fact gaps remain explicit, and it is not integrated.

### 2026-12-21 — visual edges and variable-length peer routing verified

- Integrated writer `6e6ad26a6`: actual companion-label groups preserve their
  diagnostic identity without inventing DOM identity. Connector tokens bind
  labels to the exact local operation. Typed path/marker selection now uses
  numeric commands and derivative contours before serialization or flattening;
  the legacy consumer retains its full projection. At `375427e2f`, combined
  typechecks, 25 writer/certify tests and all 656 public SVG byte comparisons pass.
- Integrated core `c3dc8343f`: owner-bound, exclusive path replacement preserves
  path handles and unrelated primitive references. Retired route slots are
  explicit in `points.active` and excluded from spatial queries. Full input
  validation precedes mutation; nested journal rollback restores activity,
  ranges and numbers. Thirteen property/slab tests and core/repository checks
  pass; the fresh worktree's initial dependency-setup failure was resolved by
  the supported existing frozen Trident cache. Retired capacity remains
  allocated and the index still rebuilds; no allocator or G7 claim.
- Integrated route `de909267d`: shared peer sizing writes actual slab geometry
  under the journal. The real `beautiful-mermaid-64` route grows 2→4 points,
  with source bends 24→26 and straight routes 2→1, without stale spatial hits.
  The former fixed-size guard is red; the real consumer with the API is green.
- Root's clean `f9e3f2429` passes canonical core/repository checks, 250 focused
  route/pass/slab tests (14,732 assertions), all 672 snapshots across stages 1–3
  and source metric boundaries, and exact public SVG bytes for all 656 diagrams.
  One no-kernel input stays not-run; the remaining 16 route stages and whole
  family G1–G8 remain unfinished. Evidence: `route-peers-integration.json`,
  `peer-sizing-integration-*.log` and `public-svg-peer-sizing-parity.json`.
- Root independently reproduced Trident's bounded native-href repair on the
  exact archive: safe URL and unwritten value are read, while target/tooltip
  gaps and refused carriers remain distinct. The archive registry and original
  blocked Fidelity results have not been changed or promoted.

### 2026-12-21 — second route stage independently verified

- Integrated route `966be5ecb`: one handle-based alignment controller preserves
  the current clustering, proposal order, shape/contact guards and endpoint
  arithmetic. The direct adapter writes slab bodies/contacts and queries the
  index; pre-contract bend/straight counters retain the existing exclusions.
- Root's clean combined `167c3c2e3` matches 448 stage-one/two checkpoints and
  source metric boundaries across 216 diagrams, with one no-kernel not-run.
  Core/repository typechecks, 236 route/pass tests and focused lint pass. Lane
  clean source-preservation comparison and root public-SVG comparison each
  match all 656 diagrams, zero differences/refusals. Evidence is retained as
  `route-align-integration.json`, `public-svg-layer-alignment-parity.json` and
  `layer-alignment-integration-*.log` in `/workspace/basalt-evidence/`.
- Remaining 17 stages and whole-family G1 are unfinished. Real next consumers
  change route cardinality: `beautiful-mermaid-64` edge 9 grows 2→4 points in
  stage three; `official/flowchart#92` shrinks routes 4→2 in stage four. Core
  replacement must preserve path ownership, active spatial queries and rollback.
- Hourly GitHub watchdog at 13:43 UTC found all active lanes fresh; no stale
  writer escalation. Trident `f078b0ce` retains exact-archive model-review evidence
  and a proven false click-link absence claim. Root independently confirmed the
  SDK's native `href`; registry admission and Fidelity scores remain unchanged.

### 2026-12-21 — typed connectors, markers and declared containment

- Integrated writer `e4733e4fc` and `116d9b6f9`: the actual final graph edge
  order supplies typed connector commands, current public identities and marker
  resources. The writer emits exact straight/rounded/cubic connector leaves,
  marker variants and namespaced references from owned numeric data. Controls
  remain distinct from on-curve endpoints; no SVG path parsing supplies them.
  Companion visual labels remain an explicit unsupported request. Existing
  source projection still computes unused `d`/sample data on the typed route;
  removing that intermediate is a remaining architecture task, not a speed claim.
- Integrated certify `050176605`: the packet producer associates its actual
  field-label child with the current document allocation obligation. Actual
  formatted viewport/text numbers drive the existing half-pixel containment
  predicate. A supported allocation outside that frame fails
  `LABEL_CONTAINMENT`; glyph-envelope-only overflow remains unverified. This
  deliberately preserves the canvas rule rather than inventing field padding.
- Root's combined `4d37b5626` passes core/repository typechecks, focused lint and
  56 writer/certify/Scene tests (4,506 assertions). Public SVG bytes still match
  the frozen original on all 656 real diagrams, zero differences or refusals.
  Evidence: `connectors-containment-typecheck.log`,
  `connectors-containment-integration-tests.log` and
  `public-svg-connector-containment-parity.json` in `/workspace/basalt-evidence/`.
- Graph documents, unsupported node shapes, group surfaces and complete paint,
  marker/glyph, security and viewport qualification remain unfinished. No family
  has cut over; G1–G8 and speed remain unqualified.
- Baseline follow-up uses Trident's existing exact-model/version-review workflow.
  Its unreviewed-view guard runs after retained native tests and API audits, so
  a verified archive review may allow offline reclassification. Original blocked
  evidence stays intact; no score or registry admission is granted before review.

### 2026-12-21 — first route stage, graph nodes and hidden-text proof

- Integrated route `a3070580a`: direct placement feeds raw-pixel route storage,
  explicit hierarchy joins, authored state-region ordering and group-corner
  contacts. The same math serves the legacy producer. Current point-count
  preserving proposals edit slab rows and roll back in place; unsupported
  variable-length replacement fails explicitly rather than leaving stale rows.
- Root's clean combined `a9f22f560` independently matches 224 first-stage
  checkpoints across 216 flowchart/state diagrams; one no-kernel input remains
  not-run. Clean lane source-preservation comparison matches all 656 diagrams.
  Remaining 18 route stages and full family G1 are not complete.
- Integrated writer `913d7c640` and test typing repair `6f8f4c992`: the actual
  graph node subproducer emits typed rectangular/rounded node groups and
  retained text. Sixteen real flowchart/state fixtures and bounded styles,
  metadata and wrapping match public node bytes. This is a subtree, not a
  complete graph writer. Curve controls have a distinct slab point role for
  the next concrete connector consumer, without pretending they are vertices.
- Integrated certify `2b066cc36`: genuine default preparation provenance and
  actual formatted text attributes support a full opaque-cover proof. A
  supported single-line ASCII label fully hidden by later rectangular ink
  now fails `TEXT_OCCLUDED`; custom profiles, shaping, other fonts/resources
  and partial covers remain conservative. Generic retention transfer cannot
  grant default measurement provenance. No whole drawing can pass this slice.
- Independent combined validation at `a9f22f560`: core/repository typechecks,
  focused lint, 121 direct/route/text/writer tests and 111 affected node/Scene
  tests passed. The first compiler run found a test's incomplete `Paint`
  descriptor; the isolated repair and final canonical run passed.
- Public source SVG bytes match frozen original `9dd3e4736` for all 656 real
  diagrams, zero failures/refusals. Reports remain in `/workspace/basalt-evidence/`
  (`route-first-integration.json`, `public-svg-route-node-text-parity.json`,
  `routes-nodes-text-typecheck-final.log`). This preserves the selected default
  renderer; it is not end-to-end Basalt or a performance result.
- Next active behavior: route stage two, typed connector/marker emission and
  emitted label containment. No family cutover or G1–G8 completion claimed.

### 2026-12-21 — first emitted-paint consumer integrated

- Integrated certify `7ba966b36`: packet rectangle painted bounds in a separate
  raw-pixel slab, indexed broad-phase queries and the existing exact card
  overlap/ownership predicate. The checker reads authentic emitted numbers,
  order and context; it never substitutes the recorder's source coordinates.
- Root's combined writer/certify tests passed (14 tests, 2,288 assertions).
  Four real packet diagrams under two styles agree with independent SVG
  readback and current card checks; rounded numbers, thick-stroke contacts,
  ownership exemptions, fixed viewport overflow and bounded-work refusals are
  exercised. Focused lint/diff and combined canonical core/repository
  typechecks passed on `a38c32316`.
- Whole-drawing certification remains unverified. Rectangle-envelope overlap
  and fixed unrepaired canvas overflow retain the current unverified meaning;
  text anchors do not prove glyph ink. No G3, strict rendering, cutover or
  performance claim. Next certificate work targets emitted occupied text and
  actual hidden-text/containment conclusions.

### 2026-12-21 — emitted packet facts and retained Fidelity outcome

- Integrated writer `4c5c4473a`: exact immutable output authentication, bound
  source/written geometry identities and revisions, actual emitted public
  identities, enclosing groups, order and root/CSS/resource context. Source
  diagnostic names, declared owners and palettes stay distinct from emitted
  observations. Missing own attributes do not prove computed visibility.
- Root's independent writer tests passed (9 tests, 2,008 assertions), with
  XML readback and counterfeit/context regressions; focused lint/diff passed.
  Lane canonical core typecheck passed. Combined canonical checks follow the
  queued certification checkpoint. Whole paint/glyph/security and viewport
  certification remain unverified; no public selection or cutover.
- Fidelity completed at 12:50:33 UTC. Root verified final execution identity,
  control receipt, prepared artifact bytes, all six observed environment
  populations and unchanged raw-file archive/readback. Retained evidence is
  pushed to Trident `eb25f7f`, with the prior checkout incident preserved.
- **Baseline coverage gap:** the exact original-AM 0.6.0 archive has no reviewed
  Fidelity view. All 4,844 scored callbacks remain Trident-blocked; this is
  unassessed parser coverage, not a zero correctness score. Mermaid 13 also
  retains binding/view gaps. Baseline Fidelity and G5 remain unqualified;
  cold/payload/heap/edit measurements and full B0 remain incomplete. No speed
  collection was repeated and no runtime fix was made to improve the baseline.

### 2026-12-21 — dense authored placement integrated

- Integrated `2d54515a6`: one target-based producer keeps the legacy tree path
  and supplies dense topology directly to the unchanged deferred kernel. The
  direct consumer retains slab geometry and explicit source/contact/container
  references, without retaining kernel or positioned objects.
- Clean lane comparison preserved all 656 existing diagrams, 439 kernel
  observations and 6,170 pass observations. Root independently reran direct
  comparison on integrated `33fbfb746`: 224 exact placements across 216 real
  flowchart/state diagrams, zero differences; one further diagram has no
  placement checkpoint and remains explicitly not-run for the kernel stage.
  All 217 legacy downstream comparisons matched; they are not slab routing.
- Root's focused placement, grid, differential and cache checks passed (14
  tests). Lane's canonical core/repository typechecks, 128 affected tests and
  lint passed. Evidence: `place-direct-integration.json` and
  `place-producer-comparison.json` under `/workspace/basalt-evidence/`.
- Remaining before cutover: public identity admission, downstream slab routing,
  other family producers, port-label retention and artifact/runtime validation.
  No family cutover or G1–G8 completion is claimed. The former placement writer
  now owns the route lane; writer/certify continue on emitted packet facts.

### 2026-12-21 — foundation work started

- Owner requested implementation with sub-agents, frequent commits and pushes.
- Assigned three disjoint writers: core interfaces, geometry oracle, and
  Trident baseline prerequisites. Oracle also owns the minimal observation
  hook in `src/layout/pass.ts`; it must preserve normal rendering behavior.
- Installed Bun 1.4.4 in the workspace because this session had no Bun on PATH.
- Public rendering and all 33 families still use the current pipeline.
  G1–G8: not run for Basalt. No performance improvement claimed.
- Next: verify and integrate foundation checkpoints, then staff core store,
  measured text and SVG writer against those contracts.

### 2026-12-21 — preserve existing fractional geometry

- Source review: `src/shared/layout-grid.ts` assigns grid ownership to the ELK
  boundary. Direct layout of the real `official/pie:pie.md#0` via
  `parsePieChart` and `layoutPieChart` found 11 off-grid legend/label coordinates,
  including y=140.78 and textY=149.23. This is a representation assumption in
  the proposal, not a new layout defect.
- Corrected §4.1: tagged raw pixels retain exact current values; grid/cell
  units remain integral. No rounding or visual change is authorized. Core
  interfaces and oracle must preserve the distinction.
- Preflight: `bun run typecheck:core` passed on `42809d796` with existing
  dependencies. This does not verify any lane's unintegrated changes.

### 2026-12-21 — core interfaces integrated

- Reviewed and integrated contracts lane `0e9062778316a75750b6d93e1bc90daf5f8687f6`:
  exact geometry units, identity/text tables, revision-bound evidence and
  writer operation envelope. These are internal interfaces, not runtime ports.
- Independent verification at the lane head: `bun run typecheck:core`,
  `biome lint src/basalt/core`, and `git diff --check` passed. Review required
  slab identity plus revision on evidence, retaining distinct certification
  domains and current prepared-text types.
- Follow-up before store implementation: preserve producer-owned right/bottom
  rectangle edges as well as size; deriving them again loses exact raw-pixel
  contacts (`src/shared/rectangle.ts`).
- Trident lane pushed `9b62b22`: separate Mermaid 13 acquisition and terminal
  binding, focused version/terminal tests, typecheck and lint passed. Its
  other baseline requirements and the quiet campaign remain unfinished.
- Oracle exploratory capture: 656 real diagrams, zero capture errors,
  6,170 intermediate snapshots; 652 diagrams across all 33 families contain
  off-grid public geometry. This dirty-source diagnostic is not G1 evidence.

### 2026-12-21 — oracle integrated and independently verified

- Integrated oracle code from `a9b882417` and `cc4bb89c4`, excluding lane
  `STATUS.md`. Internal synchronous pass observation restores on throw,
  rejects async scopes and excludes callback-triggered reentrant layout.
- Independent combined-source verification: 232 layout-pass tests, core and
  repository TypeScript checks, focused Biome lint and diff checks passed.
- A clean capture at integration `cc7d128d7` matched the oracle lane's clean
  `cc4bb89c4` capture on all 656 real diagrams and 6,170 pass snapshots, with
  zero differences, refusals or missing inputs. This verifies integration and
  harness repeatability; it is **not Basalt G1** (both use today's pipeline).
- Negative probes: a 1/128 px change fails with its exact pass/coordinate;
  equal refusals remain not-run; external adapters cannot qualify. Capture
  also rejected a checkout changing during collection, without publishing its
  manifest. Dirty and untracked source cannot qualify a comparison.
- Evidence remains outside Git in `/workspace/basalt-evidence/`; commands are
  in `eval/basalt/README.md`. Typed-edit dry-run succeeded; timings remain
  uncollected while writers share the machine.
- Active implementation: typed-array store/identity/index and measured-text
  table. Trident pushed `440364b` (equal-work input timings) and `0abbfda`
  (separate persistent Node SVG collector); A/A and quiet qualification remain.
- No family has cut over. G1–G8 against Basalt remain not run.

### 2026-12-21 — storage, spatial queries and measured text integrated

- Integrated lane code `7a0236e9b`, `1865dd053`, `b4b9825c4`; lane status
  commits remain on their own branches. Private Float64 storage preserves
  exact rectangle edges, read-only live views, detached snapshots, atomic
  validation and nested write-log rollback. Identity interning rejects
  conflicting ownership instead of overwriting it.
- Uniform-grid queries match an independent brute-force model through edits
  and rollback, with bounded bucket traversal regardless of coordinate size.
  **Remaining limit:** it rebuilds on revision; it is not an incremental
  index and has no G7 evidence. Numeric view proxies also require measurement
  at a real consumer before any speed claim.
- Measured text retains the existing pixel/cell preparations in a request
  execution. Review removed a per-intern identity roster copy and a stale
  text roster trap; corrected nonfinite typography keys to prevent cache
  reuse bypassing the preparer's validation.
- Independent combined verification: `bun test` on `basalt-slab.test.ts`,
  `basalt-text.test.ts` and existing `prepared-text.test.ts` passed (106 tests);
  `bun run typecheck:core`, focused Biome lint and diff checks passed.
  Read-only producer/consumer review of text found no remaining declared-input
  defect. Bundled Node store/index smoke passed in the lane.
- Differential text evidence: 6,551 actual preparations from 656 real diagrams
  across all 33 families matched existing preparers in 13,102 pixel/cell
  comparisons. Undeclared live nested display extensions are refused at this
  new ownership boundary; ordinary corpus labels all qualify. Existing
  preparers and public rendering remain unchanged.
- Trident pushed all four prerequisites at `8572409`. Review found its A/A
  comparison needed actual worker runtime equality as well as controller
  runtime; repair precedes freezing the campaign. Original AM `9dd3e4736`
  has a detached reference checkout for build/pack. No quiet timings collected.
- Next: finish baseline review/preparation, pause all writers for collection,
  then implement the writer at its concrete paint producer boundary.

### 2026-12-21 — Node baseline retained; collector pin isolated

- Trident published the partial Node collection in `basalt/baseline` at
  `b08b516`: [retained evidence](https://github.com/adewale/trident/tree/basalt/baseline/results/basalt).
  Original renderer source is `9dd3e4736`; no Basalt runtime path is selected.
- Quiet A0/A1 collections ran 18 project repeats without timeouts or blocked
  lanes. Raw corpus: 1,342 occurrences, 1,338 oracle-accepted. The five-peer
  common-success panel contains 509 inputs; supplementary AM/Mermaid 13
  comparison contains 1,334 inputs across 33 families. Keep these scopes
  distinct. Browser, terminal and correctness qualification remain unfinished.
- Review repaired actual worker-runtime matching, the family central
  estimator and its observed A/A envelope. Flowchart replica ratio 1.6315 has
  envelope 0.1369–6.0641. No overlapping peer execution was found; variability
  remains unexplained and does not support small speed-gain claims. Final
  reader repair `180b0f0` preserves legacy-v1 admission; raw timing calls did
  not change. Do not recollect merely to chase a preferable result.
- A trial global Trident pin advance failed the actual product command and
  repository typecheck because about 30 legacy helper modules were removed
  upstream. Restored the original product dependency; `bench --list --profile
  full` passes. Approved the isolated Basalt collector described in plan §5.1;
  its bridge lane is verifying both entry points without restoring old engines.
- Writer source uses actual packet `DrawingFactory` leaves. Root review
  found a cross-table owner join: index zero could name A in the slab's table
  but B in the writer's supplied table. Shared core `346d94c07` exposes an
  association check; the writer must reject that join before integration.
  Full document writing and text-ink certification are still unfinished.

### 2026-12-21 — isolated collector bridge integrated

- Integrated `92b013179` with collector pin
  `180b0f0bda6b6057704a990e13dc353882e7befc`.
  `prepareTridentCheckout` acquires a clean, locked checkout without product
  library registration; `eval/basalt/trident.ts` forwards directly to it.
- Independent verification: seven existing/extended launcher tests, canonical
  `bun run typecheck:repo`, focused Biome lint and diff checks passed. Actual
  collector preparation and CI-safe `davebench:node --help` passed; before/after
  link inspection confirmed the product library stayed at `f080278e`.
- Source/API incompatibility from the attempted global pin advance is resolved
  by isolation, not by restoring removed engines. No product benchmark command
  or peer comparison is silently redirected to another implementation.
- Next quiet collection: browser SVG/PNG and its AM replica, followed by the
  remaining terminal/correctness evidence. Writer pauses after its tested
  ownership fix so these timings do not overlap compilation or tests.

### 2026-12-21 — leaf writer integrated; browser baseline retained

- Integrated writer code `d278911674b4092cb94c0bb88917df0fb9812748`, using
  actual packet `DrawingFactory` output. Rectangle and prepared-text leaves
  match the existing independent Scene leaf writers byte for byte over real
  packet examples, including inherited group ownership and styled geometry.
- The recorder retains actual already-wrapped prepared blocks; it does not
  reconstruct missing wrap options or remeasure them. Typed operations reject
  arbitrary attributes and unsupported primitives. A slab/identity-table
  association check fixes the reproduced same-index A/B ownership error;
  that regression demonstrated red → green.
- Independent combined verification: 13 writer/store tests, canonical
  `bun run typecheck:core`, focused Biome lint and diff checks passed.
  Rectangle observations retain post-format emitted numeric values.
  **Limits:** no document/group shell, resource/style finishing, complete
  glyph observations, execution provenance proof, paint certification or
  public family cutover. Text observations explicitly remain incomplete.
- Browser baseline was collected with implementation/checks paused:
  A0 36 runs, 11:27:40–11:44:16 UTC; A1 six AM runs,
  11:44:34–11:46:54 UTC. Zero timeouts or blocked lanes. Completion counts
  matched per SVG/PNG repeat. A/A passed source/artifact/method/runtime checks
  but remained noisy (flowchart SVG point 0.417, observed envelope 0.182–8.0).
  No small-gain inference follows.
- Retained browser evidence is published in Trident `55c2e9100d2c25cdb69c1b1dc325de8c69b8b23c`;
  collector code stays pinned at `180b0f0`. The hourly checkpoint check used
  GitHub directly during collection: active lane heads were all recent and
  pushed; writer/bridge pauses were intentional. The timed machine stayed quiet.
- Next: quiet terminal A0/A1, then remaining correctness/fidelity evidence and
  the next concrete writer/placement implementation. No G1–G8 family gate
  is claimed by a leaf-only writer or a baseline collection.

### 2026-12-21 — timed baseline stages finished; next implementation lanes

- Terminal A0 completed 12 runs (11:50:09–11:51:26 UTC); original-AM A1
  completed three (11:51:38–11:52:20). Zero timeouts or blocked lanes. A/A
  passed actual child-runtime/artifact/input/method equality; flowchart point
  0.917 has observed envelope 0.605–1.351. The four-peer common set contains
  505 inputs; supplementary AM/Mermaid 13 set contains 1,334. Unsupported
  terminal APIs remain not applicable. Corrected the plan's terminal example.
- Trident retained terminal evidence in data-only `fa8c02284ad05427d302f6cc7007eee0a6df4ed0`.
  Collector code stays at `180b0f0`; all original measured revision identities
  remain explicit. Drawing/Fidelity and structure/layout qualification are
  still running against the frozen original package. Resource-related
  timeouts cannot qualify a result.
- Writers resumed after all timed stages. `basalt/writer` owns typed packet
  document/group recipes and the pre-finishing document writer; optional
  hooks in DrawingFactory/shared document/packet producers must preserve
  existing factories and avoid discarded string construction.
- New `basalt/place` starts from `2dd0614e8`. It owns the native ELK boundary,
  shared graph initialization/numeric emission, deferred solver provider,
  direct flowchart/state slab placement and the missing `kernel-grid` oracle
  checkpoint. Kernel float scratch is temporary; retained output is the slab.
  It must preserve current ordering, parent/port/edge scopes and exact snap/
  offset arithmetic. Other ELK families require their own builders.
- Core interfaces still suffice; graph topology belongs to the graph kit.
  Routing/certification, complete final writing, family ports and G1–G8
  cutovers remain unfinished. Existing public rendering stays selected.

### 2026-12-21 — complete backend writer and direct kernel entry integrated

- Integrated `220ed595` and `e23e55858`. Typed document/field recipes preserve
  current factories and avoid constructing discarded SVG/CSS/group strings.
  The packet writer produces complete pre-finishing backend bytes, including
  font/style/shadow resources, transparency/backdrop and field metadata.
- Existing kernel node defaults, hierarchy/model-order initialization, solve
  phases and numeric emission are shared between the JSON facade and the
  direct record API. Native-platform execution is not claimed by this API.
  Review fixed anonymous source ports disappearing when no JSON payload/key
  existed. Provider unit checks preserve the deferred Node/browser boundary;
  they do not establish payload budgets or published-package interop.
- Independent core typecheck and focused lint/diff checks passed. Writer and
  existing direct validation suites passed 44 tests initially; their remaining
  crisp child hit its fixed 20-second resource deadline, then passed alone in
  eight seconds with its original assertion/deadline unchanged. Ten direct
  kernel/elkjs/grid/cache tests passed under the canonical focused timeout.
- Clean capture `8e19b3bed` matched all 656 diagrams and 6,170 downstream
  checkpoints against the earlier clean integration capture: zero differences,
  refusals or missing inputs. This protects the current legacy path after shared
  changes; it is not direct-builder or family cutover G1.
- The place lane separately froze clean `0821f8ee7` before authored producer
  extraction: 439 kernel-grid events (301 misses, 52 hits, 86 singleton bypasses),
  including 1,298 ports and 2,459 labels. Direct slab parity remains future work.
- Advanced only the isolated collector pin to `001425d`: shared post-clock
  terminal return-carrier decoding fixes Drawing's previously unrun M13 lane.
  Reviewed setup and actual `drawing:correctness --help` passed; product library
  remained `f080278e`. Valid timing captures were not recollected.
- Drawing's repaired M13 terminal lane ran only its missing 127 cases. AM's
  original baseline remains SVG 125 correct / 1 unknown / 1 renderer failure,
  terminal 126 correct / 1 renderer failure. Observer unknowns are not wrong
  drawings. Full raw limits are published in Trident `7ed55e1` and layout
  observations in `5901e53`; most six-entry layout metrics are not applicable.
- Fidelity's checkout changed for 20 seconds, then was restored. Independent
  review found executed control/target/observer dependency bytes identical at
  both heads, so unaffected records are retained conditionally on final standard
  identity/audit checks. The run is not described as an immutable checkout.
  Original control: 7,346 passed, 18 skipped, zero failed; AM target still running.
- Next: schema-2/direct-model observation integration, authored placement target,
  typed final SVG finishing and emitted text facts. No family has cut over.

### 2026-12-21 — complete placement observation and final-format packet construction

- Integrated `0821f8ee7`, naming-only `86f1d5f4c`, and writer `aecb090bb`.
  The direct-record API uses `directElkSolver`/`directElkLayout` consistently;
  it does not create a new meaning for the glossary's reserved "native" term.
- Schema 2 records exact snapped kernel output before extraction, including
  cache hits/misses and the singleton bypass. Missing/old-schema checkpoints
  cannot silently qualify. Clean integration `e439431e5` matched all 656
  diagrams, 439 kernel snapshots and 6,170 downstream passes against the
  frozen unchanged-producer reference, without refusals or differences.
- The packet constructor writes palette-resolved colors, resource namespaces,
  accessibility, existing scope hash/scoped CSS and protected-region compaction
  from typed owned chunks. Current namespace stylesheet escaping is preserved.
  Actual emitted text root/line/fragment positions and fitted advances are
  observed; viewport/glyph containment, paint/security certification and public
  renderer selection remain unverified/unimplemented.
- Independent eight-test writer suite and 12 direct/grid/cache/observer tests
  passed; focused lint/diff checks and the full canonical `bun run typecheck`
  (core then repo) passed. Additional functional comparison against frozen
  pre-implementation source `9dd3e4736`: current default public SVG bytes were
  identical for all 656 real diagrams. Evidence is
  `/workspace/basalt-evidence/public-svg-legacy-parity.json`; no timings inferred.
- The place lane's dirty developmental comparison matches 217 real
  flowchart/state inputs and 224 direct kernel checkpoints. A clean checked
  checkpoint/replay is still required; no downstream legacy output is counted
  as a direct pipeline candidate.
- All timing, Drawing, structure and layout baseline evidence is retained on
  Trident. The remaining Fidelity job is owned by root from pushed handoff
  `1a0bbab`; raw control/AM/Zombie/Beautiful executions are complete and Pele
  is active. Native-runner test dispositions are not semantic Fidelity scores.
  Final identities/audit and incident annotation remain required before qualification.
- New certify lane starts at `76bfec610`. It owns a bounded rectangle
  painted-bounds/ownership slice, with actual emitted context and authenticated
  written-output binding supplied by the writer. Current-card overlap and a
  fixed unrepaired viewport retain the old unverified distinctions; no invented
  failure heuristic or whole paint pass is allowed from partial coverage.


## 2026-12-22 18:52 UTC — remove repeated index scalar work

Integrated lane `a5e8836eb` as `009bed75b`. `visitCells` now computes the
inner interval length and safe-integer facts once rather than for each line.
The numeric operands and comparison, map traversal, acceptance, ordering,
mutation and undo behavior are unchanged. Root reviewed the one-file diff.

Existing slab/property/brute-force/nested-undo tests: 14 passed, 44,605
assertions. Four real Flow/State cases exactly match the previous source's
raw geometry, SVG, full route/paint/optimization receipts, work, events,
revisions, and ordered index queries, including signed zero, NaN, unbounded,
extreme and subnormal bands. Lint and diff checks pass. Evidence:
`/workspace/basalt-evidence/index-line`. No timing or speed claim.

CI at `e92ddf941` (qualified a751 source plus docs):
https://github.com/adewale/agentic-mermaid/actions/runs/51139995429 .
Portable artifacts, payload, package quickstarts, CLI, MCP, Windows isolation
and tarball/dist checks have passed. Quality, unit shards, semantic and browser
jobs remain pending; no inference is made about their outcomes.

One-pass emitter `5972f7263` plus test-only `c8ca47b65` is saved on its lane,
not integrated. Its 24 genuine controls match original9dd backend and final
bytes and unchanged separate-final receipts/work/revisions. Independent
producer/consumer review and the granted core diagnostic remain pending.
A1 and G7 remain open; no public selection or cutover changes.


## 2026-12-22 19:02 UTC — joined emitter and existing-cache prerequisites

Current source `cdad15f29` joins shared finishing identity `076fc7482`,
selected geometry/layoutCost composition `a35977677`, one-pass backend/final
emission `e5649ab96` plus fixture controls `bed741773`/`6eb74a0fd`, and
existing cache owner bodies `cdad15f29`. Root reviewed producer/consumer diffs.
No public option/export, default selection, new cache registry or policy.

- Finishing identity: original field order/values reused; independent baseline
  review found no mismatch. Ownership suite 33/91, core and lint pass.
- Emitter: independent review found the initial media and curve rows were
  parser-opaque. Those named coverage claims are withdrawn. Positive emitted
  media kinds and cubic commands now qualify 27 genuine programmes: both
  backend/final strings exactly match original9dd, and current final paint
  receipts/work/revisions match unchanged separate emission. Failed initial
  positive assertions and old artifacts are retained under
  `/workspace/basalt-artifacts/backend-byte-capture/`. No second checker or
  paint/geometry list is constructed for backend bytes.
- Actual geometry/layoutCost values compose before paint refusal, security,
  digest and completion; one checker, no post-digest receipt patch.
- Cache owner refactor preserves existing request/snapshot/use/pending/weight
  and finished-identity rules. Lane ownership/final-cache tests 50/1185 and
  final callback/lifecycle 16/701 pass; no positioned hydration.
- Joined writer, multiline, certified-result and lane suites: 218/23,758 pass.
  Joined core/repo/build are pending; no timing/cutover claim. Textual Basalt
  freeze/descriptor/prototype/Reflect/Proxy/structuredClone counts remain
  0/0/1/0/0/0; the prototype check is admission.

CI e92: payload and semantic checks pass. Quality fails only the existing
66 lazy ceilings over 23 families. Unit shard1 reports nine lane-paint forced
direct-oracle assertions (6,943 passed); the actual native checker now follows
the original preload-selected Scene work model. Test-only `6609460bc` follows
that same original checker choice, retaining exact checks/coverage/issues/status
and separate direct primitive and viewport assertions. Owning 16/1,174 pass;
first red migration retained for its known fractional direct/Scene viewport
difference, without normalizing it. Oracle independently reviewed the fix.
Other unit shards pass; browser E2E is still pending at this checkpoint.
A1/G7 and earlier intermediate-byte admission gaps remain open.


## 2026-12-22 19:12 UTC — qualify joined cache/emitter source

Exact ec97 (source cdad15f29) passes core, pinned repo typecheck, full build
including seven Node declaration entries/browser/ZenUML, and actual owner test.
Repo's initial invocation missed nested Bun PATH (exit127 retained); documented
PATH replay passes. Logs: `/workspace/basalt-evidence/cache-emitter-layout-joined-*.log`.
Public default and look:tufte each match original9dd 656/656, zero errors/skips.
Raw scripts/reports: `/workspace/basalt-artifacts/cache-emitter-layout-joined/`.
Canonical lazy check still fails exactly66 ceilings/23 families; startup, Flow
and State fit. This is the default graph, not native staging qualification.

CI e92 is complete: browser E2E and all other non-quality/runtime-shard1 lanes
pass. Quality fails only the existing lazy ceilings; shard1's nine assertions
are repaired locally by6609460bc. Aggregate jobs reflect those failures.
Final snapshot: `/workspace/basalt-evidence/ci-e92-final.json`.

Next separate units: resolved request5cadffeba, lazy continuation affbf77b2,
internal staging and byte admission. Review preserves original small-string
byte fastpath, checked paint retention before refusal/security, and lazy digest.
A cached-backend/no-finished hit shares the existing pure finishing body; its
string/security walk remains a construction-only staging gap. Mid-request
producer replacement is explicitly refused in staging until its real shared
controller boundary is implemented. A1/G7 remain open; no cutover.


## 2026-12-22 19:14 UTC — incorporate owner decision12

Normal push encountered new upstream commits968d6df5c/c6095c19e. Fetched and
merged without conflict or rewriting history as6d61b533b. Production source
remains qualified cdad15f29; new files are paired benchmark/README and the plan.
Decision12 supersedes priority/timing interpretation: A1 first, G8 is a branch
regression, and paired same-process measurements replace separate-process speed
decisions. Resume now tracks each named blocker. Oracle has a bounded G8 code
removal unit; baseline owns public staging; contracts independently reviews the
lazy continuation. No wider family ports or unneeded campaigns are active.


## 2026-12-22 19:17 UTC — lazy request and byte prerequisites joined

Local source1b40f31da adds reviewed request factor be609b058 (lane5cad), lazy
continuation1b40f31da (laneaff), and precompact admission675f5523d/9fac6ce83
(lanes397/0e4). Contracts independently reviewed request/title/rollback/cache
ordering with no findings. First actual emission captures backend and final
bytes in one walk; warm consumer runs before restore/emission/checker.
Precompact scalar verdict executes after paint refusal and before final/security
admission. Small strings preserve the original length proof without UTF8 scans;
large strings count actual chunks, including surrogate boundaries. No retained
string sidecar, packet counting, new registry or public flag.

Joined owning tests43/4,809 and core pass. Logs:
`/workspace/basalt-evidence/request-lazy-bytes-joined-{focused,core}.log`. Earlier
phase admissions remain open; no public selection/cutover. Baseline owns staged
public/cache/finishing consumer; oracle and contracts own independent G8 cuts.
No timing campaign or wider family work is active.


## 2026-12-22 19:31 UTC — measured G8 cuts and canonical UTF8 leaf repair

Joined icon de628 as e78d6dc50, typed-recorder432 as90dccedd1, and Swimlane
constructor96a as8fad4e33e. Root reviewed all producer/consumer diffs; shared
math, ownership maps, field order, copy/alias rules and captured builtin identity
remain original. Lane checks: icons21/2536 +30 literal paths; typed recorder
39/1291 +3/1328 writer controls; Swimlane22/1278, lint/diff pass.

Icon-only emitted proof saves Flow15,362raw/3,124gzip/2,143Brotli and State
15,362/3,126/2,131; requests unchanged. Typed-recorder joined proof adds
313raw/90gzip/69Brotli reduction in common core versus icon-only. Both actual
reports still fail66ceilings/23families; no G8 pass. Artifacts:
`/workspace/basalt-artifacts/{icon-payload,g8-icons-read-joined}/`.

First combined browser build failed: runtime-render-contract requires utf8.ts
to remain its canonical single-function leaf. Root618d839a2 moved the unchanged
streaming counter to utf8-counter.ts, preserving that build contract without
relaxing checks. Focused5/614 and lint4 pass; repaired lazy ESM/DTS build passes.
The subsequent canonical lazy check reaches the unchanged budget failure.
Initial failed build/report logs are retained beside leaf-fixed logs under
`/workspace/basalt-evidence/g8-icons-read-joined-*`.

At exact618, public default SVG656/656 matches original9dd, zero errors/skips.
Core at8fad passes; repo/full build and actual Swimlane emitted delta pending.
Textual Basalt freeze count is now1 (the existing typed paint primitive freeze
moved with its writer factory), descriptor0/prototype1/Reflect0/Proxy0/clone0;
no new custody guard. Prototype remains admission.

Public-stage draft positively executes19 native cold route stages and0 on two
warm requests, with full SVG/receipts/host policy equal. Warm cache+render-stage
events and cold stage events match; cold removes three start-tag inspections
and one final-security inspection. This is ONE small case, not broad gates.
Stage scope is synchronous; async/lazy native selection remains open.


## 2026-12-22 20:54 UTC — staging, owner offers and decision13 integrated

Public staging at077 passed both public656 cohorts (default and look:tufte),
core/pinned repo and Node/browser/ZenUML build at the recorded predecessor
source; exact077 browser ESM/DTS also passed. Canonical emitted077 lazy gate
fails58 ceilings/23 families. Logs: `public-staging-joined-*`,
`public-staging-077-lazy-check.log`; artifacts `public-staging-joined-final/`.
Two initial cohort runs were rejected after root mutated HEAD while they ran;
raw source-guard failures are retained in `public-staging-joined/`. Clean exact
077 replays passed. No gate is inferred from the rejected runs.

The paired tool now calls actual staged public API in both arms, verifies native
selection once outside timing, and retains raw A/B/A samples. Quiet quick077:
warm27 exact/zero errors, ratio0.384 [95%0.283,0.518], A/A0.989
[0.959,1.023], band1.179,0 slower/22 faster; cold27 exact/zero errors,
ratio1.338 [1.214,1.464], A/A1.011 [0.923,1.105], band1.601,7 slower/0
faster. Artifact `paired-staged-public-077/`. This is not the full corpus/G7.
Upstream ee747ec19 decision13 is merged: cold/new-render speed must improve;
repeat renders must not regress. Old raw-helper timings are historical only.

Owner offered fixes joined:0376 keeps ten final-program columns plain readonly
arrays; b8 preserves one shape object until any of nine consumed values changes
(Object.is keeps signed zero); e131 derives icon commands once from the sole
trusted literal registry through the existing lexer. Generated command table
and generator are deleted. Independent memory/shape review found no defect;
owning26/1314, ownership34/93 and raw geometry5/110 pass. Icon owning58/3489,
30 command programmes and19 complete raw captures match. Core e131 passes.
Matched98-fixture heap proof was subsequently run (below); current bundle/build pending.

Cache-off assessment joined51df (lane9d863): all three selected miss branches
use the same final projection receipt without encoding an unused cache graph
root when boundedKey is absent. Cache-on paths unchanged. Owning30/1204 plus
seeded strict/report1/6 and lint pass.45 before/after captures exact, including
456 uncached and152 cached route snapshots, plus57 custom-measurement snapshots
and13 actual queries. Artifact `cache-off-final-assessment/summary.json`.

Async capture joinedce994 (lane7531): capture renderer/null before lazy awaits,
carry it in the private execution plan, retain actual Deferred identity and
request on retry, forbid a post-admission decline to legacy. No public option
or package export. Focused9/24, lint8 pass; existing sync7/8 initially passed,
cost control timed out under concurrent core compilation, exact unchanged30s
retry passed14.4s. Failure retained. Evidence `async-stage-selection/`.
Joined review/typechecks/build now pending. No native lazy G8 or cutover claim.


## 2026-12-22 20:56 UTC — joined cache/async checks and review repair

Joined537b56e20 passes40 focused tests/1363 assertions across async staging,
synchronous public staging, final caches and render-stage continuations, plus
core typecheck and targeted lint3. Exact raw logs:
`async-cacheoff-joined-{focused,core}.log`, `async-own-plan-lint-final.log`.
Independent cache-off review found no defect. Async review found that omitting
an optional plan field could invoke an inherited stagedGraphicalRenderer value.
537 fixes construction: the owned private plan always has an own field, with
undefined retaining sync ambient semantics, null retaining explicit off, and
captured operation retaining retry state. Existing isolated child was extended;
original optional source fails the actual inherited getter probe, fixed source
passes. Red log `async-own-plan-red.log`; no consumer guard added. Initial lint
invocation used missing bunx; a subsequent broader biome check included existing
format differences. Both logs retained; canonical targeted biome lint passes.
Repository typecheck/build remain pending; no new public/default cutover.

Quiet window starts after core completion. Other agents have no runtime jobs.
Contracts is measuring prepared077→b8 heap pair first; root will then measure
actual staged public paired quick at537 with source fixed. Source edits in
other lanes do not alter measurement roots. G8 raw/resolved import split is
being developed; byte-phase work is read-only proposal, not another campaign.


## 2026-12-22 20:58 UTC — quiet memory, paired speed and actual public profile

Matched cache-on98-fixture pair077→b8 has identical outputs/hashes, cache events,
flags/runtime/manifest and clean stable source stamps. Retained heapUsed falls
94,475,287→82,875,050 bytes (−11,600,237); imported-adjusted retained delta falls
85,898,303→74,297,326. RSS at retained sample rises317,153,280→328,560,640.
One sequential joined-change pair, not isolated attribution, peak-memory gate
or overall memory win. Artifact `retained-heap-077-b8/comparison.json`.

Quiet exactc6b5 (production537) actual public paired quick has27/27 exact SVGs
and zero errors in each mode. Cold ratio1.186 [95%1.112,1.263], A/A0.997
[0.956,1.043], band1.257,8 slower/0 faster. Repeat ratio0.390
[0.276,0.549], A/A0.981 [0.905,1.069], band1.514,0 slower/15 faster.
G7 is blocked: new renders are slower, and this is quick, not the full corpus.
Prior077 had ratio1.338, but independent runs do not isolate per-change gain.
Raw samples and clean before/after stamps: `paired-staged-public-c6b5/`.

The same quiet source's realpele100 x40 profile calls actual staged public SVG
through complete finishing (old helper profile excluded finishing). index.ts
is top source at11.093% sampled self: accept2.457%, visitLine2.296%, query1.536%;
runtime sort2.743%. Artifact `profile-public-c6b5/summary.json`, raw CPU profile
retained. This establishes a measured reason to revisit R3-2: contracts owns
per-kind ordered scan/removal of dead grid upkeep, preserving scope/undo/path
bounds/rounding. No performance claim before actual public paired evidence.
Quiet released20:57; no competing jobs during captures.

Baseline's raw/resolved import split is independently reviewed. One found
pre-admission cold-controller construction order change was corrected; no
further findings. Focused controls pending, no emitted graph claim yet. Oracle
owns construction-time missing phase budgets, first proving exact CSS context;
no approximation or final-string rescan approved. Only three A1 writers active.


## 2026-12-22 21:03 UTC — resolved staging import split joined

744a4eb0e joins lane f35d9887f;48219e964 supplies the already-imported genuine
Flow descriptor to the inherited-field test's direct internal request setup.
Actual public facade still performs its own family selection/enrollment.
Single resolved producer/candidate bodies now live apart from raw-admission
wrappers. Raw argument-count guards, enrolled backend prefix and cold-controller
construction-before-admission order remain. Independent review caught/fixed
that last order change. No relocated captured builtin initializers.

Lane raw16 controls pass; final focused23/159 and lint6 pass. Two initial child
setup failures were retained; those direct internal constructors now explicitly
supply the family previously bootstrapped incidentally by all-family admission.
Joined actual async/certified output14/493, lint1 and core pass. Pinned repo
check active; full build/emitted G8 pending. Static runtime closure862→400
and raw admission/render-input/all-family backedge removed; this is not an
emitted-payload pass. Evidence `resolved-staging-leaf/summary.json` and
`resolved-staging-joined-{focused,lint,core,repo}.log`.

Normal integration checkpoint is being pushed with all open gates explicit;
private staging remains default-off. Ordered-scan5955 is not joined yet:
14/44605 and independent review pass, full actual-public/query parity pending.
Missing byte-phase accounting still in the source-helper stage. No cutover.

## 2026-12-22 21:26 UTC — actual public corpus and qualified scan checkpoint

a600 (lane5955) removes60 grid/sort lines. Slab14/44605, lint3, independent
review and48 public comparisons pass:7,232 queries/760 route snapshots exact.
Scope/undo/path bounds/empty paths/rounding remain. No admitted nonempty inverted
query found. `ordered-geometry-scan/summary.json` records limits. Both typechecks
and FULL build pass; `ordered-scan-joined-{core,repo,build}.log`. Canonical lazy
FAIL59:58 across23 families plus initial8>7. Extra259-byte slot chunk proven.
`ordered-scan-a600-lazy-report.json` is informational, not a waiver.

Quiet quicka600 cold1.232 [1.162,1.305], A/A1.026 [.972,1.092], band1.437,
5 slower; repeat.402 [.298,.542], A/A1.011 [.962,1.076], band1.220,0 slower.
27 exact SVGs each, zero errors/clean stamps. G7 blocked; separate c6/a600 runs
do not isolate scan speed. Raw evidence `paired-staged-public-a600/`.

Actual public G1:656 default +656 look:tufte exact, each217 native writes
(180 Flow/37 State) +439 unported-original. Public217×2×Bun/Node/Chromium =1302
calls, zero errors, full public/route-observer records exact across runtimes.
Node uses matched ordinary esbuild CJS adapters; raw TS/roughjs failures and
exact EPERM elevated retries retained, no loader/source/assertion shim.
Vs9dd434 SVG/optimization/diagnostic records exact/runtime;412 exact paint/
receipts +22 conservative passed→unverified, no old-failure upgrades. Private
writer bindings remain separate component proof.232 event differences/runtime
retained, including11 old warm hits becoming misses, under diagnosis without
admission weakening/status promotion. `public-g4-a600/summary.json` has limits.

CI51169327911 at517: all runtime lanes pass; quality fails lazy59 and high
GHSA-mc5p-3gj7-h877 in transitive es-toolkit1.49.0. Logs `ci-517-quality.log`,
`ci-517-final-jobs.json`. Lane16bdb→a097 changes ONE lock entry to1.54.0 within
existing ^1.45.1; Mermaid stays12.2.0. High audit passes. Temp/network failures
retained; writable cache/network retry succeeded. Main installed modules were
unchanged during qualification. Fresh combined CI pending.

Byte lane: eight exact original phase counts and unchanged native full records;
pre-existing named/live palette and XML-control palette gaps remain blockers.
Lazy b658:11/26 controls/lint13 pass after first-fetch drift finding corrected;
canonical build found a genuine loader-map type gap, being repaired. Native
candidate graph and final byte proof/review pending. Neither lane joined yet.


## 2026-12-22 21:52 UTC — phase/cache/lazy integration

Local63e16 joins phase4861/44fac, cachebd9 (laneab515), and loadercedfd/10f00/7029/63e16. Phase6/44, public4/36 and joined lazy/async/byte16/48 pass; core passes precedingbd9, combined types/build pending. All11 conservative cases now miss/hit/hit;33 full records unchanged,22 genuine finished hits. Lazy canonical d2 ESM/DTS pass with startup7/no slot-only chunk; private Chromium13 controls pass with clean stamps. Family payload gate remains open. Final metadata analysis continues; no control reruns. Restart interrupted worker turns; files/results survived and turns resumed. Palette046 final review/push and approved no-owner raw-capture removal remain in lanes. No cutover.


## 2026-12-22 22:11 UTC — combined production build passes

Runtimecc9 plus test-only35c passes both typechecks and FULL build; initial palette test TS2769 retained, exact assertion repaired and4/50 passes. Joined palette/byte/lazy14/86 also pass. Core/repo/build logs final-staging-replay-*; clean source guard passes. Canonical lazy FAIL60 fields/23 families, startup7 passes; informational final-staging-lazy-report.json is no waiver. Earlier d2 private graph measured Flow/State within ceilings,13 Chromium cases/25 public calls pass; final combined private graph remains pending.

Ownerless52bd joins ascc9:63 public parity rows exact,49 creation/emission facts exact,42 backend captures/retention calls become0,112 unregistered queries unchanged; cache-on7 raw byte records/retention calls unchanged. Original raw byte refusal remains active. Independent review passes. Palette046/024 join asaba272/c216:12 SVGs/44 original phase counts exact, no numeric-observation regression. Frozencc9 default+tufte656 each pass; Bun434 full fields match a600 except11 intended warm hits now matching9dd. Node/Chromium final captures active.

Benchmark913 joins asad4:canonical metadata/wrapper detection restores missing6138; full217 and quick26 now. Timing arms/rounds/statistics unchanged; historical216/27 evidence keeps its old scope. Full new G7 not yet run. Existing cost-case warm-emission assertion is under adjacent review after fresh weighted admission; no receipt/cost checks weakened. Approved bounds native-only leaf move is in a separate lane; not joined. No cutover.


## 2026-12-22 22:27 UTC — full speed gate failed; stopped per plan §9

Quiet exact60aba full corrected217 corpus: cold ratio1.188 [1.158,1.219], A/A1.019 [.996,1.043], band1.469,25 slower/2 faster. Repeat.499 [.461,.535], A/A1.016 [.999,1.034], band1.321,0 slower/158 faster. All217 outputs exact each, zero errors, clean before/after stamps; no competing worker/runtime/build/compression jobs. Raw all-arm samples: paired-public-full-60aba/{cold,warm,before,after}.json. G7(a) fails; repeat improvement cannot substitute. Plan §9 explicitly says stop/report if a family is not faster. No profile or kind-scope optimization was pursued after this result. All workers are completed/stopped.

Leaf52d→60aba removes1,537raw common bytes, native-only leaf absent from every static family closure. Normal gate60/23→55/22, startup7. Exact moved bodies/shared math confirmed independently;46/9882 +16 raw cold/warm records exact. emitted-text-leaf/emitted-delta.json. Full public cc9 replay: default+tufte656 each,434 per runtime/1302 total,0errors/cross-runtime diffs; full component proof separately labeled. public-g4-cc9/summary.json records221 retained original event differences and22 conservative receipts/runtime, no upgrades. Eleven intended warm changes now equal9dd.

Fresh CI51184239033 at e13 COMPLETED RED. Actual Node/browser/DTS/ZenUML compilation succeeds; verify-publish-package rejects dist/public-staging-[hash].js and28 generic chunks where24 expected. Unit/browser dependents skipped, not passes. Quality fails only browser-lazy budgets; dependency audit fixed. CLI/MCP/platform/independent semantic jobs pass. Raw logs ci-e13-{158087231489,158087231520}.log; job record ci-e13-current-jobs.json. No inventory/budget waived or weakened. Final integrated leaf is later than this CI head, so no latest-head readiness claim.

All new runtime and benchmark units saved on lane branches and integrated; normal branch push carries this resumable stop record. No PR, release, deployment, public selection flag or cutover.
