# Changelog

This changelog tracks user-facing changes for **Agentic Mermaid**, a fork of `lukilabs/beautiful-mermaid` maintained in the `adewale/agentic-mermaid` repo and published as the `agentic-mermaid` npm package. Upstream-focused PR branches keep their own minimal histories.

## Unreleased

The next release is **0.6.0**. It changes defaults and renames public values;
read **Breaking changes** before upgrading.

### Breaking changes

- **A Flowchart, State, Swimlane or Agentflow edge without an author's id has
  one name everywhere.** The SVG `data-id`, paint certificate findings,
  `verifyMermaid` warnings and ASCII/Unicode regions now name it as layout JSON
  and the edit operations always did: `A->B` for the first edge from `A` to
  `B`, then `A->B#1`, `A->B#2`. An authored id (`A e1@--> B`) is kept unless a
  node or subgraph has it, or an earlier edge has it. Before, the SVG and
  certificate said `edge:A->B#0`, ASCII said `edge#3:A->B` (counted over all
  edges), Swimlane ASCII said `A->B#3`, and `verifyMermaid` said `A->B#0`.
  Over the 656 real diagrams, layout JSON and the drawn ASCII text are
  unchanged; 174 SVGs and their certificate digests, and the ASCII region ids
  (and bundle names built from them) of the same 174, change only in these
  names; 21 `verifyMermaid` results
  change only `A->B#0` to `A->B`. Architecture edges keep their ids.
  A node id may end in `#<digits>`: beside `A --> B`, `A --> B` and
  `A --> B#1`, the name `A->B#1` now selects the second A->B edge in every
  edit operation and layout hint, as every surface names it, and the edge to
  `B#1` is `A->B#1#0`. Before, `A->B#1` selected the edge to `B#1`, the SVG
  wrote that name twice and the ASCII render threw.

- **Default CLI and MCP render output no longer carries a layout certificate.**
  A render computes its paint or terminal certificate only when a caller
  asks, so `am render --json` (every format, ASCII and Unicode included,
  multi-input, PNG and batch render lines)
  and the MCP `render_svg`, `render_ascii` and `render_png` receipts, summary
  or full, have no `layoutCertification` unless asked. To ask, pass
  `am render --certificates` (batch: `"certificates": true`; it is now valid
  with every format) or MCP `certify: true`; `verifyMermaid`/`am verify` and
  `layoutSafety: "strict"` still certify every render. In the library, pass
  the new `certify: true` render option, or `receipt.layoutCertification` is
  computed on its first read (a graphical receipt draws the same request
  again; a terminal receipt checks the cells it kept) and is unchanged. A
  default render no longer refuses a paint failure that saturates its checks;
  verify and an explicit ask still do. A graphical or layout receipt now
  records a layout no candidate certified, asked or not, in the new optional
  `uncertifiedLayout` field (the value an asked certificate carries as
  `geometry`; absent when the layout certified), and `am render --json`
  (every format, multi-input included) and the MCP render tools, hosted ones
  included, warn `LAYOUT_UNCERTIFIED` from it without a certificate. Validation (the Scene
  validator, the final security scan, host limits and the final family check)
  still runs on every render. Default renders take about 6-12% less CPU.
- **Compact agent views are the defaults.** MCP `render_svg`, `render_ascii`
  and `render_png` return the summary receipt; pass `receipt: "full"` for the
  complete receipt. MCP `render_png` (local and hosted) returns an MCP image
  content block; pass `output: "base64"` for `png_base64` in the JSON.
  `am verify`, `am mutate --json` and `am capabilities` print their compact
  views; pass `--full` for the previous output. `am capabilities --family <id>`
  still returns those families' full entries.
- **Source-preserving edits are the default for `am mutate`, `am batch` and
  MCP `mutate`.** Lines the ops do not touch keep their authored bytes. Pass
  `am mutate --canonical`, `preserveSource: false` on an `am batch` mutation
  line, or `mode: "structured"` to re-serialize the whole diagram. The library
  (`mutate`, `applyOps`) and Code Mode keep structured mode.
- **CLI flags that only named a default are gone.** `am mutate
  --preserve-source`, `--summary` on `am verify` and `am mutate`, and
  `am render --graph-layout` / `--graph-layout-fallback` now exit 2 with a
  hint: omit them. `am render --options '{"graphLayout":{...}}'` still sets
  graph-layout preferences, and `am capabilities --summary` remains.
- **Extensions must declare a range that admits 0.6.0.** A `0.x` caret range
  is minor-bounded, so an extension, style, backend or resource declaring
  `compatibility: { core: '^0.5.0' }` is refused. Declare `'^0.6.0'`, or
  `'>=0.5.0'` if it works with both.
- **The Native/Agentic graph-layout backend is gone** (removed 17 November
  2026). ELK is the only general graph engine, so `graphLayout` takes only
  `quality` and `viewport`: `backend` and `fallback` are rejected with any
  value, including the former `'elk'` and `'none'`. Delete them; pass
  `graphLayout: {}` where you passed `{ backend: 'elk' }` and want the receipt
  to record the layout decision. `AGENTIC_MERMAID_EXPERIMENTS=indexed-layout`
  no longer exists.
- **Other compatibility aliases are removed.** `ParseError.col` is gone (read
  `column`); the PNG receipt's `fonts.loadSystemFonts` is gone (read
  `fonts.systemFonts`; `'none'` means no system fonts, and the
  `loadSystemFonts` option is unchanged); the never-thrown
  `MindmapDuplicateIdError` export is removed.
- **ER opaque segments use the same spelling as Sequence and Gantt.** An ER
  body's unmodelled lines are `{ kind: 'opaque-block', lines }` statements; they
  were `{ kind: 'opaque', lines }`, which also named the whole-body opaque kind.
- **Public values no longer use "native" for built-in or direct drawing:**
  - paint certificates (`PaintLayoutCertification.scope`): `'builtin-scene'`,
    was `'native-scene'`;
  - `ZENUML_CAPABILITIES` and `UPSTREAM_ZENUML_CAPABILITIES`: keys
    `builtinParse` and `builtinScene`, were `nativeParse` and `nativeScene`;
    `ZENUML_CAPABILITIES.rendering` is `'builtin-scene'` and `.backend` is
    `'builtin-sequence-scene'`;
  - `FamilyOperations.bodyAccessibility` reports `syntax: 'grammar'`, was
    `'native'`;
  - the upstream family index marks a header Agentic Mermaid draws with
    `agenticStatus: 'builtin'`, was `'native'`.
- **An edited Class, Flowchart, State, Swimlane or Agentflow layout is no
  longer drawn.**
  `lowerScene` draws only the layout its own `layout` hook returned, on that
  canvas or on one with another `width` and `height`. A copy, a layout with a
  replaced part (such as `nodes`, `edges` or `classes`), or one edited in place
  throws `GraphLayoutNotRetainedError` (`code: 'GRAPH_LAYOUT_NOT_RETAINED'`).
  Change the source or the render options instead.
- **`getFamily` returns a published copy of a built-in family's descriptor,**
  not the installed object. It is frozen and stays the same object from call to
  call. Its `layout` and `lowerScene` are new functions that run the built-in
  hooks and freeze the prepared text in what they return, as that text always
  was for a caller. Every other field is the installed one, and a family you
  registered is returned as registered.
- **Terminal receipts carry no pixel connector evidence for built-in
  families.** `renderMermaidASCIIWithReceipt` no longer computes a pixel
  layout and Scene to describe connectors the terminal does not draw:
  `terminalStyle.connectorProjection.evidence` is `'not-evaluated'` (was
  `'scene'`, with pixel route points), and the receipt, `terminalStyle`,
  `onProjectionDiagnostic` and `renderMermaidASCIIWithMeta` warnings no
  longer report `TERMINAL_CONNECTOR_*` diagnostics. `layoutDecisions` no
  longer lists a `'companion'` placement: it is absent for families whose
  cells are placed by their own rules, and Architecture lists only the
  `'primary'` placement it projects into cells. Terminal text and
  `layoutCertification` are unchanged. Extension families still receive the
  admitted Scene connector projection. A fully consumed terminal render of
  the real diagrams takes 0.40× the time cold and 0.49× warm.
- **A family has one header detector, `detect`, for every surface.** The
  `detectLoose` field of a family descriptor is gone (`registerFamily` no
  longer reads it), and so is the `mode` argument of
  `detectRegisteredFamilyFromFirstLine` and
  `classifyMermaidFamilyFromFirstLine`. The Flowchart, Swimlane, Agentflow,
  XYChart, Pie and Radar detectors now claim a header line holding only the
  keyword and the options its header takes (a direction, `horizontal`,
  `showData`), as the others do. Words after a family's header that our
  reader does not read on that line (`classDiagram foo`,
  `classDiagram-v2 direction RL`, `stateDiagram-v2 direction LR`,
  `gitGraph LR foo`, `gantt foo`, `sankey-beta foo`; and, until they are
  read, `kanban foo` and `packet-beta title X`, which Mermaid reads) are
  now refused at admission, the same on every surface (the SVG, ASCII and
  async browser drawings, the layout call, `parseRegisteredMermaid` with
  the error code `HEADER_WORDS_NOT_TAKEN`, and `verifyMermaid`), with one
  message: ""foo" after the classDiagram header on line 1 is not read on the
  header line; write it on a line of its own or remove it". Before, the
  drawing reported a misleading `FAMILY_DESCRIPTOR_MISMATCH`, while the typed
  parse read `classDiagram foo` as a Class diagram and wrote it back as
  `classDiagram`, or kept the source as an opaque or preserved body. A
  statement a family reads on its header line (`erDiagram A ||--o{ B : r`,
  `journey title Day`, `wardley-beta title R&amp;D`) is read as before, a
  character reference in it included. 0 of the 657 real diagrams change.

### Added

- `agentic-mermaid/zenuml/frame` exports the shipped ZenUML frame script
  (`dist/zenuml-frame.global.js`) that `createUpstreamZenUMLRenderer` loads
  from `backendURL`. It shipped before but the exports map did not reach it,
  so `import.meta.resolve` and bundler asset imports failed with
  `ERR_PACKAGE_PATH_NOT_EXPORTED`. See
  [Event Modeling and ZenUML](docs/eventmodeling-and-zenuml.md).
- The `certify: true` render option computes the paint certificate during the
  render, so reading `receipt.layoutCertification` draws nothing again. It is
  accepted by SVG, PNG, layout and terminal renders, the async browser entries
  included, and is not part of the request: output, receipts and request
  digests are the same with or without it. See [API](docs/api.md).
- Host-bound `renderResolvedScene` and `renderResolvedSceneWithReceipt` on
  `createMermaidRenderer` use the host's text-measurement profile and backend
  policy. The standalone `renderResolvedSceneWithReceipt` also returns the
  scene's SVG request receipt and layout certification. Measurement callbacks
  remain host-only; receipts contain only their profile identity. Fixes #649.

- Terminal certification reports `TERMINAL_FRAME_INTRUDED` when a card sits
  wholly inside a container it does not belong to.
- PNG output (library, CLI, standalone binary, local and hosted MCP
  `render_png`) bundles Noto Emoji, a monochrome outline face, as its last
  fallback, so emoji draw without host fonts instead of as empty boxes. It
  loads after every other bundled face, so text those faces cover renders
  unchanged, and the face is subset to map no digit or other text character
  another bundled face covers, so "12 🎉" keeps Inter's digits. The npm
  package and the hosted Worker grow by the font's 885,032 bytes (about
  0.58 MB gzip); the website and browser bundles do not carry it. Emoji
  sequences the face draws as one glyph (ZWJ sequences such as 👨‍👩‍👧‍👦,
  keycaps such as 1️⃣ and #️⃣, flags, skin-tone variants) draw whole beside
  other text, through a private-use alias only the face maps, and no longer
  warn.
  PNG receipts' `bundledResources` list the new face.

- The hosted MCP server has a new `preview` tool and its first MCP Apps view.
  `preview` renders and verifies a diagram in one call. Its text result is
  verify's facts `{ ok, family, summary, warnings, checks }` without the
  layout, or verify's failure payload when the source does not parse; the SVG
  goes only in `structuredContent`, which MCP Apps hosts keep out of the
  model's context. Hosts that support MCP Apps show a read-only diagram view
  (`ui://agentic-mermaid/preview`) with the family, the verify verdict and any
  warnings; other hosts receive the text result. The view is one
  self-contained page that loads nothing from the network, so its declared CSP
  allows no external origin. The hosted server now advertises the `resources`
  capability to serve it. A heavy diagram's preview runs under the same
  CPU-bounded isolate as `render_svg` and `verify`. The local server is
  unchanged and publishes no resources.
- Source-preserving typed edits of structured bodies. `mutatePreservingSource`,
  `applyOps({ mode: 'source-preserving' })`, MCP `mutate` with
  `mode: "source-preserving"` and `am mutate --preserve-source` now accept every
  operation of every structured family (they previously refused structured
  bodies). The edit is replayed on the authored lines: comments, blank lines,
  indentation, quoting, `:::class` shorthand, directives and frontmatter that
  the edit does not touch are kept byte for byte, and new statements are written
  in portable Mermaid next to related ones. A result is returned only when it
  reads back as the same diagram as the canonical edit; otherwise the canonical
  source is returned and `preservation: { method: "canonical", reason }` says so
  (`method: "local"` otherwise; `am mutate` also notes it on stderr). On the 56
  held-out edit-arms tasks a typed operation can express, scripted typed edits
  kept 99.7% of untouched lines (canonical: 18.6%) with no collateral damage
  (canonical: 10 damaged). `am mutate --canonical` names the current default.
  A statement written over several physical lines (a quoted label continued on
  the next line) is edited and removed as one statement instead of falling back,
  and a fallback reason names the statement or misreading that blocked a local
  edit. A statement declared on several lines (a label given again, a class
  named by `Class : member` lines, an entity block opened twice) is edited on
  every line it is read from instead of falling back. A message or branch added
  inside a sequence fragment takes the indentation of the fragment's authored
  body or branch lines, also as the first line of an empty branch or loop, and
  the fragment's untouched messages keep their authored spelling. An edited
  fragment message keeps its authored spacing (`A ->> B: ping now`). A large
  reordering (a rename in a 1,200-class diagram) is compared instead of
  falling back. Subgraph members declared by edges and one line carrying
  several statements and `:::` classes edit locally. A new edge that is a
  node's first mention keeps the node's label on its declaration line. Nested
  namespaces and a class annotated on one line edit locally. A fallback whose
  closest candidate has the edit's facts says so. A state note written after
  its state's first mention, when the edit removes that mention (`[*] --> S`
  before `note right of S`), moves verbatim past the line or composite that
  now names the state first instead of falling back; left in place it would
  declare the state there, which both our reader and Mermaid 12.2.0 read
  differently. A fallback whose closest candidate writes the edited statements
  in another order names the facts it reads otherwise. A statement Mermaid
  applies only to an entity that already exists (a flowchart `class` or
  `click`, a Class `style`, `cssClass` or link) is never left before the
  entity's first remaining mention: removing `A --> B` moves `class B hot`
  and `click B …` verbatim past `B --> C`, and removing `A <|-- B` moves
  `style B …` past `B --> C`. Such edits used to stay local while
  Mermaid 12.2.0 dropped the class, style or link, or fell back for a
  `click`. A new statement that would stand there is written after what it
  needs instead of falling back: `class D hot` added beside a classDef above D
  follows D's first mention (past a subgraph's `end`), a new Class `style` or
  `cssClass` follows its class, and a new Class classDef follows the
  `cssClass` that gives a class its style class. A kept Class classDef that a
  new `cssClass` would leave before the class it styles stays where the
  `cssClass` can be written between the class and it; otherwise it moves
  verbatim to just after the `cssClass`. Such a move never passes a statement
  sharing a word with it (another classDef or a `style` the canonical edit
  writes after it), which falls back. The fallback reason for a classDef
  says it stands before the class's style-class assignment, not before its
  first mention.

- Compact agent views, all opt-in. MCP render tools take `receipt: "summary"`:
  request digest, acceptance, unselected capabilities, layout fallbacks, the
  layout certification verdict and diagnostics grouped by code with counts
  (an 8-node SVG receipt goes from 7.7 KB to 158 B). `render_png` takes
  `output: "image"` on local and hosted servers and returns the PNG as an MCP
  image content block beside a small JSON block, instead of base64 inside the
  JSON text (51 KB, ~32k tokens, of text for an 8-node flowchart).
  `am verify --summary` prints the MCP verify payload and
  `am mutate --json --summary` embeds it (17.4 KB → 1.6 KB for 30 nodes).
  `am capabilities --summary` prints an index (132 KB → 12 KB) and
  `--family <id>[,<id>…]` one or more full family entries.
- `describe_sdk` `capability: "render-options"` lists every render option's
  applicable families and terminal treatment, and with `field` returns that
  option's full annotated schema; `capability: "code-mode"` returns the
  `execute` SDK declaration.
- `agentic-mermaid-mcp --tool-profile slim` serves a 26 KB `tools/list`
  (instead of 99 KB) under the server name `agentic-mermaid-mcp-slim`: render
  arguments one level deep, and `execute` pointing at `describe_sdk`
  `capability: "code-mode"`. Validation is unchanged. Local server only.
- `/capabilities.json` is served minified (261 KB → 155 KB, same JSON).

- Sequence notes are typed. Top-level `Note left of A: …`, `Note right of A:
  …` and `Note over A,B: …` lines are typed statements instead of preserved
  source: facts list them as `note#<i> …` with `note#<i> before message#<n>`,
  `describe` reads them in order, verify checks their length, and canonical
  writing spells them `Note …` with two-space indentation. New operations
  `add_note` (`position`, `actorIds`, `text`, `wrap`, placed with
  `afterMessage` or `beforeMessage`, else appended), `remove_note`,
  `set_note_text` and `move_note` edit them in both canonical and
  source-preserving modes. `remove_participant` refuses a participant a note
  names until the note is removed. Notes inside a fragment branch are typed
  too: `add_fragment_note`, `remove_fragment_note`, `set_fragment_note_text`
  and `move_fragment_note` address them like fragment messages
  (`fragmentIndex`, `branchIndex`, `index` among the branch's notes; anchors
  are branch message indexes). Facts number notes in drawing order and state
  each one's address (`note#N op index K` or `note#N op fragmentIndex F
  branchIndex B index K`).

- `create`/`destroy` lines inside `alt`, `opt`, `loop` and `par` fragments are
  typed. Such a fragment used to become preserved source as a whole (verify
  named it `(alt fragment, destroy)`); it now stays a typed fragment whose
  branches list the directives in place (`branch.statements`), writes back
  byte for byte, appears in facts (`destroy B fragment#0 branch#0 before
  message#2`) and `describe`, and accepts fragment operations, which keep each
  binding or are refused. Directives bind as at top level, across fragment
  boundaries too. Verify warns `sequence_lifecycle_gap` where a fragment
  boundary, note, activation or `autonumber` stands between a directive and
  its message: Mermaid binds the directive to that line and draws no creation
  or destruction.

- `critical` (with `option` branches), `break` and `rect` fragments are typed
  like `alt`/`opt`/`loop`/`par`: their messages and `create`/`destroy` lines
  are in facts and `describe`, and the fragment operations edit them
  (`add_fragment` takes the three kinds, `add_fragment_branch` adds an
  `option` to a `critical`). A `rect`'s label is its fill color: `add_fragment`
  and the label setters refuse one the renderer cannot read. A `rect` whose
  argument is a `#` comment stays preserved source.

- Sequence fragments nested in fragments are typed, to the host nesting limit
  (64 deep). A `loop` inside an `alt`, an `alt` inside a `rect` (the usual way
  `rect` is used) or any deeper nesting used to make the outer fragment
  preserved source as a whole; a branch now holds its nested fragments in
  source order beside its messages, notes and `create`/`destroy` lines, the
  diagram writes back byte for byte, and `describe`, facts and verify list the
  nested content. Every fragment operation takes an optional `fragmentPath`,
  a list of `{ fragmentIndex, branchIndex }` steps from the top level to the
  branch holding the fragment; without it an operation means what it meant
  before. Facts name a nested fragment by its path (`fragment#0.1.0`) and
  state each fragment's, message's and note's address with the path as JSON
  (`message#N op fragmentPath [{"fragmentIndex":0,"branchIndex":1}]
  fragmentIndex 0 branchIndex 0 index 0`); top-level fragments gain a
  `fragment#F op fragmentIndex F` fact. An edited nested fragment is written
  one level deeper than the statements beside it, and source-preserving edits
  splice it into the authored lines.

- Sequence fragments holding a comment, an `activate`/`deactivate`, a `box`
  of participant declarations, `autonumber` or another line the typed body
  does not model stay typed. Those lines used to make the whole fragment
  preserved source; each now rides along verbatim in its branch, in source
  order beside the branch's messages, notes and nested fragments, so the
  fragment's messages appear in `describe`, facts and the `describe` tree and
  fragment operations can edit them while the kept lines (comments included)
  are written back as authored; when an edit rewrites the fragment, they move
  to their branch's depth with their relative indentation, and a statement a
  source-preserving edit adds beside them is indented like them. A preserved branch line never holds a message
  or a note, so branch indexes count every message and note. Mermaid 12.2.0
  reads a `box` inside a fragment as one at top level (it groups the
  participants it declares), as ours draws it; `set_participant_label` edits
  a boxed declaration in a branch in place. verify still names the kept
  constructs (`sequence_opaque_segment`) and still reports a `deactivate`
  inside a branch of a participant that is not active. A fragment stays
  preserved source as a whole only when its kept lines would hide a message
  or note (a nested `rect` the renderer reads no color for, a note the typed
  writer cannot spell, a `box` holding more than declarations) or when it
  nests past the host limit of 64, which the verify warning now says.
- `add_fragment` takes `afterMessage` or `beforeMessage`, anchoring the new
  fragment to a message as `add_note` anchors a note: a top-level message
  index (`message#N op index K`), or with `fragmentPath` an index among that
  branch's messages. The fragment goes right after the message and the notes
  under it, or right above the message and the `create`/`destroy` lines bound
  to it. New `move_fragment` moves a fragment, contents and all, to such an
  anchor (appended without one): in its own scope, or with `toFragmentPath`
  (steps to the destination branch, as the facts address it before the move;
  `[]` is the top level) into another branch or out to the top level, its
  anchors then counting that branch's messages. A fragment moved to another
  scope keeps its authored lines, moved to that scope's depth. Giving both
  anchors, an anchor with `index`, an anchor out of range, a destination path
  step that names no fragment or branch, a move into the fragment itself or a
  fragment nested in it, or one that would nest fragments past the host limit
  of 64 is refused with `INVALID_OP`.
- Sequence facts state each activation: `activation#K B start S end E` (or
  `start S unclosed` for one left open), for `activate`/`deactivate` lines and
  the `+`/`-` marks of messages, at top level and in fragment branches. `S`
  and `E` are `message#N` for a mark on that message,
  `preserved-message#S.I` for a mark on a message kept in preserved source,
  and for a line the branch it is written in (`fragment#F branch#B`, when in
  one) and `before message#N` (`at-end` after the last message). A
  deactivation ends its participant's latest open activation, as Mermaid
  pairs them.
- Sequence `activate`/`deactivate` lines are typed statements, at top level
  and in fragment branches, and new ops edit them and message marks:
  `add_activation` (`actorId`, `activate`, anchored to a message as a note
  is), `remove_activation` (`index`) and `set_message_activation` (`index`,
  `mark`: `"+"`, `"-"` or null). Each addresses the top level, or a branch
  with `fragmentIndex` (`branchIndex`, `fragmentPath`). Facts state each
  line's address (`activation-line#N op … index K`). Every such edit goes
  through the activation-balance check, so none writes a deactivation
  Mermaid rejects, and the refusal of an edit that would now names the op
  that removes that deactivation (`remove_activation`, or
  `set_message_activation` with mark null). Activation lines are written back
  as authored, in source order, so serializer, SVG, ASCII and Unicode output
  of unedited diagrams is unchanged. The `sequence_opaque_segment` warning
  no longer lists them; a diagram whose only preserved lines were
  activations no longer warns (the official `sequenceDiagram.md`
  explicit-activation example among them), and its wording names what preserved lines lack: describe leaves
  them out and typed operations cannot add, move or remove them. Mermaid
  writes no `+`/`-` on a message with a central connection `()`, so
  `set_message_activation` refuses one there.

- Sequence facts state the address each message op takes. `message#N`
  numbers every message in drawing order, fragment messages included, while
  `add_message`, `set_message_text`, `move_message` and the note anchors take a
  top-level message index and the fragment-message ops an index in the branch,
  so an agent reading `message#N` after a fragment picked the wrong message.
  Each message now also has `message#N op index K` (top-level) or
  `message#N op fragmentIndex F branchIndex B index K`; the op schema notes
  point at it, and `describe` tree edges of fragment messages carry `index`.
  What each op's index means is unchanged.

- Insert and remove empty concurrency regions in composite states with
  `add_region` and `remove_region`. State, transition, move and floating-note
  edits can append the next region while preserving scoped notes and comments.

### Changed

- **One `am batch --jsonl` process is the documented way to handle many
  diagrams without a person in the loop.** The operating guide, `am batch
  --help`, `am --help`, `am llms-txt`, the public `llms.txt`, the workflow
  skill's CLI reference, the README and the getting-started, cookbook, features
  and API guides now send CI checks, pre-commit hooks, scripts over a docs tree
  and agent loops through one batch process instead of one `am` process per
  file; per-file commands stay the path for one-shot and interactive work.
  Verifying 40 diagrams took 22.6 s as 40 `am verify` processes and 2.0 s
  through one batch process. The skill's CLI reference replaces its per-file
  "validate a tree" loop with a complete CI recipe that pairs envelopes with
  files by line order, fails on any `ok:false` line (`am batch` itself exits
  0), and bounds the process with an outer `timeout`; batch render still
  refuses PNG and batch takes no `--timeout`. CLI behaviour is unchanged.

- **A Flowchart, Class or Gantt link target in double quotes is read as
  Mermaid 12.2.0 reads it: as written, with no escapes.** `click A href
  "a\\b"` links to `a\\b` (two backslashes) in the drawing, the actions
  sidecar and the typed body's `href`; before, Flowchart and Class read `\\`
  and `\"` as escapes and the body held `a\b`. A quoted target with text
  against its closing quote (`"a\"b"`), which Mermaid rejects, reads as no
  link, is kept as authored and is reported. The writers write a target
  between double quotes as it is, and refuse one holding `"`, which Mermaid
  cannot spell; `rename_node` and `rename_class` refuse to move an empty link
  target (Gantt `set_task_id` already refuses while a click names the task). verify reports every link spelling Mermaid
  rejects (`gantt_click_href_spelling`, `flowchart_link_spelling`,
  `class_link_form`), and the Gantt writer writes a single-quoted or unquoted
  target in double quotes.

- **Swimlane and Agentflow links are read as Flowchart's are.** A Swimlane
  `click … href` draws its link again (the Swimlane drawing had stopped
  carrying it), and verify reports an unsafe Swimlane or Agentflow target
  (`LINK_NOT_DRAWN`) and a spelling Mermaid 12.2.0 rejects
  (`flowchart_link_spelling`), as it does for Flowchart.

- **An action record's `raw` is the whole authored payload after the target
  id, as documented.** For `click A href "https://example.com" "Tip"` it is
  now `href "https://example.com" "Tip"` in Flowchart and Class; before,
  Flowchart dropped `href` and Class kept only the address. The record's
  `href`, target, line and security are unchanged, and `raw` is still never
  executed.

- **Layout calls are faster, lay out what the SVG call draws, and fail as it
  fails.** `layoutMermaidWithReceipt` given a built-in family's source no
  longer parses it into a typed diagram unless `regions`, `actions` or `debug`
  is asked, and then only after the layout. Over the 656 real diagrams a
  layout call takes about 18% less time (13% with the receipt's certificate
  read), and layout JSON and receipts are byte-identical.
  A source the SVG call refuses now fails the layout call, asked or not, with
  the SVG call's error class and message: never the "Mermaid family … layout
  hook failed:" wrapper, and never the typed parse's errors joined into a
  plain `Error`. An invalid layout hint is the SVG call's `RenderConfigError`
  "LAYOUT_HINT_INVALID: …"; a work limit its `DiagramWorkLimitError`; a
  Flowchart syntax error its `MermaidSyntaxError`, a GitGraph one its
  `GitGraphParseError`; a fault in a family's layout hook is the hook's own
  error. Across 21,914 real, damaged, strict, hinted, misconfigured,
  over-limit and test-literal sources, the class or message differed on 20,988
  of 36,788 refusals both calls made (with and without `regions`, `actions` and
  `debug`) and then differed on 60, all one case: a strict request in a
  sketched look, which the layout call now certifies as the SVG call does
  (below). The diagnostics Code Mode, `execute` and
  `am render --format layout` report keep their codes, origins and exit
  statuses; 3,488 of the 18,456 measured lose the "Mermaid family … layout
  hook failed:" prefix, and `pie&#32;title` with `debug` now reports the Pie
  parser's `MERMAID_SYNTAX_ERROR`, as without it. `verifyMermaid` still names
  the family whose hook failed.
  A character reference in the header is now refused, the same on every
  surface (the SVG, ASCII and Unicode drawings, the layout call with or
  without `regions`, `actions` and `debug`, `parseRegisteredMermaid` with the
  error code `REFERENCE_AS_SYNTAX`, and `verifyMermaid`), with one message
  naming the reference and its authored line: "Character reference &#32; on
  line 1 stands where Mermaid syntax is required; write the character
  itself". That covers a reference in the family keyword or its options
  (`&#106;ourney`, `xychart-beta&#32;horizontal`, `flowchart&#45;elk`), in the
  space, `;` or whitespace after them (`erDiagram&#32;A`,
  `stateDiagram-v2&#59;A`, `kanban;&#32;a`), a line break on the header line
  (`kanban&#10;a`, `pie title Plans&#10;"a": 1`), and whitespace before the
  keyword (`&#10;kanban`, also after frontmatter). A reference is content, as
  pinned Mermaid reads it, so these were never the separators or letters they
  spell; before, every surface read them written out and `verifyMermaid`
  warned `entity_separated_header`, which is gone with the reader that wrote
  them out. A reference after the header is the family's to read, as before.
  0 of the 657 real diagrams have a character reference on or before the
  header line.
  In the body, a family's drawing now reads the authored lines its typed
  parse reads, so a reference there is content on every surface and never
  the syntax it spells (TRANS-20). GitGraph: `&#99;ommit`,
  `commit id&#58;"base"` and `type:&#72;IGHLIGHT` are refused by the
  drawing, the terminal text and the layout call as the typed parse and
  verify refuse them, where the drawing used to read them as `commit`,
  `id:` and `HIGHLIGHT`; a reference in a name, id, tag or message is read
  once with the string's escapes (`\&amp;` stays `&amp;`), and written back
  escaped where it would read as one.
  Timeline: `2025 &#58; Alpha : Beta` is one period `2025 : Alpha` with the
  event `Beta` on every surface, where the drawing read three texts; a
  reference in a title, section, period or event shows its character in the
  typed body and its written source too (`title R&amp;D` was written back as
  `R#amp;amp;D` and drawn `R&amp;D`).
  XYChart: `x-axis [Q1&#44; Q2, Q3]` has the two categories `Q1, Q2` and
  `Q3` on every surface, where the drawing read three, and a reference in
  unquoted text no longer ends a statement at its `;` (`title R&amp;D` was
  kept as preserved source by the typed parse); verify still reports the
  unquoted text Mermaid rejects. A literal reference in text is written
  back as `#amp;` (`"x #amp;amp; y"`), so it reads back as written.
  Gantt: a reference in a date, a format, task data or between statements
  (`:a1&#44; 2026-01-05, 5d`, `dateFormat YYYY&#45;MM-DD`, `5d&#59; Review
  …`) is content on every surface, so the schedule the drawing refused to
  resolve is refused by the layout call and verify too, where the drawing
  used to read it as the character's syntax; a title or section shows its
  reference once, as a task label does. Block: `A&#91;"API"]` is one block
  with that text on every surface, as the typed parse read it, where the
  drawing read a `[` shape.
  ER: the drawing reads the authored lines its typed parse reads, with a
  character reference as content. A bare name holding one (`&#65; ||--o{ B`)
  is drawn and verify reports `er_name_reference` (Mermaid rejects it),
  where verify said it was preserved but not drawn; a reference in quoted
  text shows its character once (`&eacute;` draws é, `&lt;br&gt;` draws the
  text `<br>`, not a line break), and one in an attribute type or name reads
  as its character, and is written back as authored (verify no longer reports
  `varchar&#40;10&#41;` as content dropped). A bare name holds only references
  the one reader reads: `A&foo;B` is refused, as Mermaid refuses it, where it
  was drawn and reported as `er_name_reference`.
  In every one of these families a reference to a control character or a
  noncharacter refuses nothing, as Mermaid refuses none, where a Block label,
  an XYChart, a Timeline and a Gantt task refused the whole diagram over one
  (`&#9;` and `&#10;` included, which they used to draw). The typed body holds
  the character; the drawing shows a tab as a space, a line break as a line
  break where the field holds one (Timeline events, ER and Block labels) and
  as a space elsewhere, another control as `?` and a noncharacter as U+FFFD,
  as it shows one written raw. Every writer writes a control back as its
  numeric reference, so its output holds no control its source did not: a
  gitGraph `msg:"a&#27;[2Jb"` was written back with a raw escape sequence.
  Radar, Quadrant, Requirement and Class read the same way (TRANS-20's
  second group): the drawing, the terminal text and the typed parse read the
  authored lines with each reference as content. Radar: `axis a, b&#44; c`
  is refused by every surface, where the drawing drew three axes and the
  typed body was kept as preserved source; `curve c["X&#10;Y"]` shows two
  lines. Quadrant: `quadrant-1 Q&#10;1` is a two-line label, where the whole
  diagram was refused, and a label holding `"` is written quoted with the
  quote as `&#34;`, where the typed edit was refused. Requirement: a
  reference in a name, id, text, type or relation end is read as its
  character on every surface (`type: "s&#34;w"` was refused by the drawing
  and held as `s&#34;w` by the typed body), `&#45;>` is no arrow, and a
  string holding `"` is written quoted with `&#34;`, where the writer
  refused it. Class: a reference in a link target, tooltip or label no
  longer splits its statement (`link A "https://e.com/?a=1&#38;b=2"
  "First&#10;Second"` was refused as an unrecognized link), `&#37;&#37;` and
  `&#125;` no longer open a comment or close a block, and `A .. B : a&#58;b`
  is drawn and typed, where the drawing refused it; `&quot;` no longer
  delimits a link target, so `link A &quot;https://x.y&quot;` is refused, as
  Mermaid reads it. A relation label holding a reference (`x&amp;y`) is
  typed, where it was kept as preserved source; Mermaid reads no raw `;` in
  one, so each reference there is written as the numeric references of what
  it spells (`x&#38;y`), where a typed edit wrote `x&amp#59;y`, which draws
  `x&amp;y`. A raw control in a link tooltip reads as its reference, drawn
  `?`, where the drawing refused the statement, and an encoded line break in
  a tooltip is written as its reference, where it was written raw and lost.
  A Class cardinality holding a control
  (`A "a&#7;b" --> B`) is drawn with `?`, where its render failed. Block: a
  label holding `&#34;` shows `"`, where it showed `&"`, and a raw control
  in a label, in the source or from a typed edit, reads and is written back
  as its reference, as in every other family. 0 of the 656 real diagrams
  change.
  Writers read back what they write (CI finding Q and three smaller
  breaks). An ER name holding a reference keeps its quotes
  (`"R&amp;D" ||--o{ B : x` was written `R&amp;D ||--o{ B : x`, which
  Mermaid rejects). A plain `&` is written `#amp;` wherever the characters
  written after it would read with it as a reference: an XYChart category
  `"Q1 &amp;\n Q2"` was written `Q1 &#92;n Q2` and read back as `\`, and
  likewise `&` before the marker character U+FB02 in ER and Block. A Gantt,
  Radar, Quadrant or Requirement title or text holding a line or paragraph
  separator writes it as its reference, where Gantt wrote it raw and its
  written source was refused. DEL and the C1 controls are controls in the
  SVG too: they were written raw into identities and attributes, where the
  text showed `?`. A header line holding the first statement
  (`radar-beta title T`) is read as two lines by the drawing too.
  Authored text shaped like the internal marker of a reference is text:
  `title xﬂ¤41¶ßy` in Quadrant, Radar, Class, Requirement and the other
  families that read references was drawn `xAy` (Timeline accessibility
  text, which still drew it so, follows below), and `pﬂ¤a¶ßq` in a Class
  relation label was a line break. A Class note reads its references with
  the one reader and holds the text it shows: `note for A "Qcaf&eacute;Q"`
  was drawn `QcaféQ` but written `Qcaf&amp;eacute;Q`, and a note holding a
  control (`q&#27;z`) was written with a raw escape its render refused. A
  note target holding a reference (`note for A&#66; "x"`) names the class
  `A&#66;` (below), where it attached to class `AB`. verify compares the text
  a Class label, member, relation label or cardinality and a Block label
  shows, not its spelling: `A --> B : uses &lt;T&gt;` reported
  `CONTENT_DROPPED_ON_ROUNDTRIP` for the writer's `&#60;T&#62;`, and every
  typed edit of it was refused. A named reference in a Class relation label
  or unquoted Quadrant text is reported as `UNSUPPORTED_SYNTAX`
  (`class_relation_label_named_reference`, `quadrant_unquoted_text`), as
  Mermaid rejects it. Radar accessibility text reads its references once:
  `accTitle: A &amp; B` was drawn `A &amp;amp; B`. The Quadrant, Radar and
  Requirement writers write a `%%` and a `<br>` tag that references spell as
  references: a point `"q&lt;br&gt;z"` was written `"q<br>z"` and read back
  as two lines, a Radar `title 50&#37;&#37; off` as `title 50%% off` (read
  back as `50`), and a Radar axis `"q&#37;&#37;{z"` and a Requirement text
  `"q&#10;&#37;&#37; z"` as source Mermaid rejects. A Class link target
  holding a tab, line feed or carriage return is written with its reference.
  A `click` target in Flowchart, Class and Gantt is found as written and its
  references read after, so `&quot;` in it is part of the target
  (`href "https://x.y/?q=&quot;a&quot;"`), where it ended the target early
  (the link was dropped, or cut at the reference, or Class refused the
  diagram), and a target the check refuses is reported (LINK_NOT_DRAWN).
  Flowchart: an id that a `;` makes an entity code of for Mermaid
  (`&#32;A-->B`) is reported as an id Mermaid rejects
  (`flowchart_non_letter_id`), and the body is kept as written. A `click`
  target in double quotes that runs across lines is read as written, line
  break included, and reported as not drawn (LINK_NOT_DRAWN), where it was
  drawn with the break as `<br>`; a `"` inside an unquoted target no longer
  opens a string that took the next line into the `click` statement
  (`click A href https://a.b/"x` then `B-->C` lost the statement `B-->C`).
  A Sequence participant declared with an ID that cannot be written back
  (`participant B:start`, a colon pinned Mermaid rejects) is now refused by
  the drawing, the layout call and verify as the typed body refuses it, by
  one rule, with the message to rename it and put the punctuation in an
  alias; the SVG call and a plain layout used to draw it. 0 of the 657 real
  diagrams declare one.
  A Flowchart id holding a character pinned Mermaid does not read in an id
  (a non-ASCII digit, `A¹ --> B`, `a٣`, `subgraph s¹`, or a letter outside
  its fixed UNICODE_TEXT table, such as `A\u0528`), which Mermaid rejects,
  still draws, and now `verifyMermaid` warns
  `UNSUPPORTED_SYNTAX` (`flowchart_non_letter_id`) and the typed body keeps
  the source as written, so `set_label`, `set_shape` and the other edits
  refuse it instead of writing source Mermaid cannot read. Drawing, verify
  and editing read one identifier rule in the Flowchart lexer, whose table is
  generated from the pinned grammar (`bun run flowchart-unicode-text`), and
  verify names the line the id stands on. 0 of the 657 real diagrams have
  such an id. Under `layoutSafety: 'strict'` with a sketched style the
  layout call now certifies the sketched paint the SVG call draws, as that
  call does: it returns the layout where the SVG call draws and refuses with
  its error otherwise. It used to refuse every such diagram with "Final paint
  certification unverified: scene: …"; over the 656 real diagrams in each of
  the eleven sketched looks, the two calls disagreed on all 656 and now agree
  on all 656 (392 to 414 drawn, the rest refused, in each look). After
  `verifyMermaid` in a sketched look, a layout receipt's certificate on the
  same source is now verify's, as in the default look, instead of a second
  layout and sketch (hand-drawn, 657 real diagrams: 657 redraws, 13.4 s, now
  1, 0.5 s). An extension family
  is laid out before its parser admits the source, so a source both calls
  refuse fails with the SVG call's error. Parsed diagrams are laid out as
  before.
  Authored text shaped like Mermaid's own entity marker is text in labels
  and titles: `xﬂ°°65¶ßy` was drawn `xAy` in State, Sequence, Pie, Journey,
  Timeline, XYChart, Kanban, C4 and Gantt tasks, `x#65;y` in Mindmap,
  Treemap and Ishikawa, and as written elsewhere; a Sequence message holding
  it was drawn differently from its written source, and two Pie labels
  `"A&#35;B"` and `"A&ﬂ°°35¶ßB"` were one slice. A Class relation label
  holds the text it shows, as a note does: `A --> B : uses &lt;T&gt;` is
  typed `uses <T>` (it was `uses &lt;T&gt;`, and `uses &#60;T&#62;` after
  writing), and is written `uses <T>`; white space at its edges and a
  control are written as references (`&#160;x`, `a&#11;b`). A Class member
  is read once: `+x&#35;59;y int` was drawn `x;y int`, and a tilde a code or
  reference spells is no generic bracket. `parseClassDiagram` and the layout
  JSON hold each member field as it shows, its codes and references read
  (`+&#126;T&#126;` is named `~T~`, `+x#59;y` is named `x;y`). Writers read back what they
  write: a space beside a line break in a Quadrant or Radar title was
  written raw and dropped on reading (`title q &#10;z`), and a text `\n`
  (`&#92;n`) was written raw and read back as a line break; both are written
  as references. Block writes a text `&` before `%` or a backtick as
  `#amp;`, and now reads it back as `&` (`A["&%-"]` was read back as
  `#amp;%-`). The Quadrant writer no longer writes the `%%` of a title as a
  comment line after the diagram (`title a %% b`). A Flowchart or Swimlane
  node named `accDescr` whose bracket shape would read as an accessibility
  line (`accDescr{x}`) is written `accDescr@{ shape: diam, label: "x" }`,
  which pinned Mermaid reads: such a node in a subgraph or lane was written
  as an accessibility line and reported lost
  (`CONTENT_DROPPED_ON_ROUNDTRIP`), and `add_node` refused it. Unquoted
  XYChart text reads its entity codes as quoted text does
  (`x-axis [X#35;Y]` draws `X#Y`; it drew `X#35;Y`). The
  terminal reads Quadrant, Radar and XYChart text as the drawing does,
  spaces and tabs beside a line break included. Class, Gantt task, Timeline
  and XYChart text reads its entity codes and its references in one pass:
  `class A["#64258;¤41¶ß"]` (a code spelling `ﬂ`, then `¤41¶ß`) was drawn
  `A`, `¤3c.73.76.67¶ß` after it `<svg`, and `note "#64258;¤110000¶ß"`
  threw a RangeError from the render and from verify (batch verify
  reported `INTERNAL_ERROR`); each is drawn as written. 0 of the 656 real
  diagrams change on any surface.
  Accessibility text is read once, as written, by its family's reader.
  Timeline `accTitle` and `accDescr` (line and block) are read as every
  family's are: `accTitle: xﬂ¤41¶ßy` was shown `xAy`,
  `x#64258;¤3c.73.76.67¶ßy` `x<svgy`, `accTitle: x#35;65;y` `xAy`, and
  `caf&eacute;` as written while a title showed `café`; the writer wrote
  `x&#35;y` as `x#amp;#35;y` (read back `x&#y`) and `R&amp;D` as
  `R#amp;amp;D` (read back `R&amp;D`). Each now shows as the reader reads
  it, and its written source reads back the same. In every other family
  the accessible title and description read the value as written, once:
  `accTitle: a&#10;b` lost `b` (the reference became a line break before
  the directive was read), and `x&#35;59;y` showed `x;y`. State, Kanban,
  Sankey, Architecture and Packet drawings still read the text after such a
  reference as a statement of their own (Sankey refuses the diagram). Kanban reads and
  writes its accessibility comments as Mindmap does (`R&amp;D` was written
  `R#amp;amp;D`). Journey, Treemap and Timeline write a line break in a
  title and white space at the edges of a value as references (Journey
  wrote `a&#10;b` as `a<br>b`, and the others dropped an edge `&#x2003;`).
  State text is read once, its references and entity codes in one pass,
  by the drawing (which reads the lines as written), the typed body and its
  facts alike: `x&#35;65;y` drew `xAy` and `x&#35;59;y` `x;y` (each is now
  `x#65;y`, `x#59;y`), `a&#92;nb` drew two lines, and `caf&eacute;` is
  `café` as in Class. A reference or entity code for a control (`&#9;`,
  `&#10;`, `&#13;`, `&#127;`, `#7;`) is held and drawn as every family
  draws one, and written as a reference. An edit wrote `A --> B : R&amp;D` as `R&amp#59;D`,
  which draws `R&amp;D` (pinned Mermaid ends the label at the raw `;`):
  where a `;` would end the label, or a quoted name holds the quote a
  reference spells, a reference is written as the entity codes of what it
  spells (`R#amp;D`, `say #quot;hi#quot;`), which both draw as parsed.
  `x&amp;#35;y` shows `x&#y` in State: the
  reference and the code beside it are each read once. A transition label
  written with entity codes reads back to the same typed label (`q&#58;z`
  and `R&amp;D` changed it), and draws as before (`x&#60;br/&#62;y` and
  `x&#92;ny` drew a line break once written).
  A `{` or `}` a Sequence reference spells ends no `accDescr` block (`&#125;`
  ended one, so the drawing refused the rest). An accessible title or
  description shows a noncharacter as U+FFFD and a control as `?` in every
  family, as drawn text does (Timeline, Class, ER, Architecture, Mindmap
  and gitGraph wrote `&#64976;` as U+FDD0), and Kanban's
  accessibility comments write DEL and C1 controls as escapes, never raw. An edit keeps an
  accessibility value it does not change as read: an edge `&#x2003;` or a
  line break in a Journey, Treemap, Kanban or Timeline title was trimmed or
  refused by any edit, and a Journey edit threw where its written source
  held a control reference. A line break a reference spells in a line
  `accTitle` or `accDescr` ends no directive: Kanban drew the rest as a
  column, Sankey, Architecture and Packet refused to draw, and treeView
  could not write the title back. Mindmap, Kanban, Treemap, Ishikawa,
  treeView, usecase and Journey text read each reference once, with the
  entity codes around it: `x&#35;59;y` was read twice (`x;y`), Mindmap drew
  a `&#92;n` or a `&lt;br&gt;` as a line break and `&#42;` as emphasis, and
  Kanban now shows a named reference such as `caf&eacute;` as its
  character. A `&#13;` in these fields is a line break, as `&#10;` is; an
  Ishikawa label, which holds none, shows either as a space. Kanban reads
  its source as written, as its typed parse does, so a `&#10;` in a column
  name is no new statement; its metadata YAML is parsed as written, each
  value read once (`label: "x&eacute;y"` showed `x&eacute;y`).
  A line break a
  Sequence reference spells (`&#10;`, `&#13;`) is a line break in its
  field: `A->>B: q&#10;z` was read as a message `q` and a statement `z`, so
  its drawing failed and its written source, two lines, was one Mermaid
  rejects; a message, note, name, block label or title holding one is now
  written `q<br>z`, and `accTitle: a&#10;b` is one title. A `\` a Sequence
  reference spells starts no `\n` line break (`q&#92;nz` drew two lines).
  A typed Class relation label is the text it shows: a `\n` or `<br>` in it
  is text, as in a typed note (`q\nz` was drawn as two lines, and
  `q \nz` and `q<br>z` were refused), and is written with its `\` or `<`
  as a reference. A Class note holds a `\n` its drawing reads as a line
  break as `<br>`: `note for A "q\nz"` was written `q&#92;nz`, which draws
  `q\nz`.
  A State name holds a reference whole: `state A&#59;B` is one state
  `A;B` (the reference's `;` split it), and a reference where the grammar
  needs `<`, `[` or `{` is refused by every surface. The State drawing
  refuses only a syntax error and no longer hides others, and an edit keeps
  a transition label's spelling. Pie, C4, Architecture and Packet text
  reads each reference once on every surface: `R&#38;D` is `R&D` (Pie and
  C4 showed `R&&D`), a `&#10;` in a Pie or C4 label breaks the line as in
  other families, a Pie body title holding one no longer stops the render,
  and an Architecture or Packet `&#92;n` is text (it drew a line break). A
  Pie slice is still keyed by its label as written. Journey reads an HTML
  name (`caf&eacute;`, `&mp;`) as every family does; it showed it as
  written. An unbracketed Mindmap node holding a reference
  (`Caf&eacute;`, `q&comma;z`, `R &amp; D`) is typed, and edits keep its
  identity; it was kept as source, refusing every edit. Writers write
  a control as a reference in Sequence, Treemap, treeView, Mindmap,
  Ishikawa and Kanban text, and Ishikawa and Kanban write white space at a
  label's or id's edges as references (an Ishikawa label read from
  `&#32;x` threw on writing; a Kanban space before `&#10;` was dropped).
  Kanban accessibility text holding `:`, `,`, `;`, `&`, `#` or `%` no
  longer makes an edit that leaves it alone refuse. Class `add_interface`
  checks the written statement as the reader reads it back: a relation
  label holding `%%`, a control or a text `\n` was refused, and a name
  holding a control was accepted and read back as its reference's
  spelling. Facts state accessibility text as the drawing's title reads it
  (they showed `q&#92;nr` and `a&amp;b` as written). A `;` that ends a
  reference ends no Sankey, ER, Class, Gantt, Requirement or Ishikawa
  statement or label in the source map. The SVG `<title>` and `<desc>`
  are written by the drawn-text writer, which leaves `"` and `'` as they
  are.
  A reference is one unit of a Class name (`A&amp;B --> C`,
  `class Caf&eacute;`): the class is typed, shown `A&B`, editable, and
  written in backticks, where every surface refused it. Its identity is its spelling, so `A&#66;` beside `AB` is a class
  of its own; one name spelled by two references that read the same is
  refused by every surface, and verify reports a bare one (`class_name_reference`), which Mermaid
  rejects. A backtick name shows its reference read (`` `I&#65;` `` drew
  `Iﬂ¤41¶ß`). Unquoted Requirement text may start with a reference
  (`text: &#32;x` is ` x`, written `" x"`), where it was a lexical error;
  verify reports it (`requirement_reference_start`). A line-break reference
  in a statement read on the header line is its content
  (`pie title R&#38;D&#10;x` is a title of two lines, as on a line of its
  own), where admission refused it. Facts write a backslash as `\\`, so a
  text `\n` (`q&#92;nr`, fact `q\\nr`) is told apart from a line break
  (`q\nr`), and state a Pie title as drawn. A JSON fact (Use Case, Wardley,
  Venn, Railroad, C4, Event Modeling) is JSON.stringify's text alone and
  parses back to the typed record.
  Every Class statement reads a class or namespace name with one pattern:
  `click`, `link`, `callback` and `namespace` accept the names a declaration
  does (`click Café href "…"`, `link A&amp;B "…"`, `namespace N&amp;M {`
  were refused), and a link names the class its declaration names, where
  `` link `A&amp;B` `` made a second class named with the drawing's
  internal marker and a click spelled `` `A&#38;B` `` escaped the
  two-spellings refusal. A namespace name shows its references read (it
  drew the marker), and a class or namespace name shows a `<b>` a reference
  spells as text, where it drew it as markup.
  Accessibility text is read once, at admission, in every family: the typed
  `meta.accessibility` holds the text the SVG `<title>` and `<desc>` show
  (`accTitle: R&amp;D` is `R&D`), facts state it as held, and each writer
  spells it so it reads back the same. Before, most families held the
  authored spelling and facts wrote and re-read it. A literal `%%{` in
  accessibility text is text, written `#37;%{`: a Flowchart, State, Class,
  Sequence, ER, Gantt, Git Graph, Pie, Quadrant, XY Chart, Radar, Packet,
  Architecture or Requirement diagram holding one kept its source only. A C4
  diagram still does, as its writer keeps an unchanged statement as written.
  Verify reports the authored form (`accessibility_directive_text`) whether
  or not the body is typed.
  Every writer of an `accTitle`/`accDescr` line (Treemap, Timeline and
  Journey now use the shared one) spells what the directive's reader would
  read as syntax in the reader's own spelling: every `%%` (`#37;%`), a `{`
  or `}` in a description (a literal `}` closed a block early, so the
  written source no longer drew), the start of a reference or entity code,
  a control, and the white space it trims. A syntax character is written as
  its entity code, which pinned Mermaid also reads as the character. Radar
  keeps a `%%` in accessibility text in its drawing, as its facts and every
  other family do; its SVG had cut the text there.
  A `<br>` in Radar accessibility text is text, as in every other family,
  where Radar alone drew it as a line break in the SVG `<title>`.
  A declared State name shows its references read, as one named in a
  transition does: `state A&amp;B`, a bare `A&amp;B` and the written form
  of `note right of &#65;` drew `A&amp;B` and `&#65;`. An entity code is one
  unit of a State name (`A#59;B` is the state `A;B`; it was split at its
  `;`). Facts state accessibility text as the drawing reads it in every
  family (Kanban, Treemap, Sankey, Block, Ishikawa, TreeView, Mindmap,
  Timeline and Journey read `x&#35;59;y` twice, `x;y`; Architecture stated
  it as written), Radar's drawing reads an entity code there as every
  family does, and facts state Architecture and Packet text as drawn and
  show a control as the drawing does (`?`), never raw. Writers write a line
  or paragraph separator (`&#8232;`, `&#8233;`) as its reference or code,
  which Mermaid reads as a line's end when raw (a GitGraph string keeps it
  raw, as Mermaid's string holds it and reads no reference), and the
  Sequence writer a
  control in a block label (`loop a&#7;b`). The Mindmap writer keeps white
  space beside a line break (`root["q &#13;z"]` lost its space), and a
  default node whose text reads as an accessibility directive
  (`&#32;accTitle: x`) stays as written rather than becoming the diagram's
  title. Journey draws `&#10;`, `&NewLine;`, `&#9;` and `&Tab;` as a line
  break and a space, where it refused them. Class `add_member` takes
  `+wq&#41;z`, whose reference spells no `)`. Source-map spans of a Gantt
  or Ishikawa statement run to its end: a `;` there is text (`section
  qa#92;nbz` ended at `qa#92`). A Journey section's layout group contains
  its tasks exactly: each edge is rounded once, where a title above a
  two-line section name put a task's bottom a pixel below its section's and
  verify reported `GROUP_BREACH`. What a reference spells in a Requirement
  field is text (`text: &lt;b&gt; y` shows `<b> y`, `&#42;&#42;x&#42;&#42;`
  shows `**x**`), where it was drawn as markup and emphasis (` y` in bold);
  the body keeps the field's spelling (`spellings`) and the writer writes it
  back, so markup written as itself (`"<b>x</b>"`) still formats.
  A Requirement relation to a name no card declares keeps its source, as
  the drawing refuses it; the typed body admitted it (`requirement&#32;R1`
  declares ` R1`, so `E - satisfies -> R1` names no card).
  A family descriptor may state its own rule for the `;` that ends a
  statement (`statementSemicolons`), which source-map spans read; Gantt and
  Ishikawa state theirs there.

- **Drawing is faster.** Building and writing the drawn marks costs less:
  mark fields are set directly, identity attributes are read with fixed
  expressions, derived chart palettes and contrast answers are kept in small
  bounded caches, and the text ink face is read once per font stack. Over
  the 656 real diagrams, the drawing stage of the 23 diagram families drawn
  directly takes about 10% less time (render about 5% less; GitGraph and
  Treemap drawing 17% and 31% less), and the other ten families' drawing
  about 3% less. Output is byte-identical.

- **State pages open a round trip sooner in the lazy browser entry.**
  `renderMermaidSVGAsync` fetches the ELK layout chunk for a State diagram
  together with the State family code instead of after it, so a State page
  makes 4 requests in a row after the HTML instead of 5. On Chromium's 4G
  profile (170 ms round trip) the first State diagram is in the page about
  14% sooner. No other family downloads anything new (the shared entry grows
  by 25 bytes compressed), and the drawing is unchanged.

- **Some larger ER diagrams draw instead of reaching a work limit.** Putting
  shapes in order now counts only its comparisons towards the limits, as
  everywhere else, so a hub with 39 relationships, refused before with
  `ER_ROUTE_WORK_LIMIT`, draws. A diagram that is still too large can name a
  different limit. No drawing changes.

- **ER `class` and `style` colour a subgraph.** A `class` naming a subgraph drew
  nothing, and a `style` naming one drew a second box with the subgraph's name.
  Both now style the subgraph's frame when written after its `end`, as in
  Mermaid, and a rewrite keeps them; `verify` reports one written earlier.
  `ErGroup` carries them in the new optional `className` and `style`.

- **An ER subgraph's name draws one element.** Declaring an entity with a
  subgraph's name, or relating to the subgraph above its block, drew a second
  box. The name now always means the subgraph. `verify` reports attributes, an
  alias or a parent given to it that way, which are not drawn, and such a source
  is kept as written instead of being open to typed edits.

- **A rewrite quotes an ER subgraph's name in relationships.** It wrote
  `"end" ||--|| C` as `end ||--|| C`, which Mermaid rejects, and
  `"Billing domain"` as two names; `accTitle` and `accDescr` are quoted too.
  `verify` also reports a relationship inside one subgraph that names another
  where Mermaid would nest it and ours does not, or cannot draw it at all, and
  an unquoted `accTitle` or `accDescr` that Mermaid reads as an accessibility
  line.

- **`accTitle` and `accDescr` without their colon keep their content.** A line
  such as `accTitle --> C` lost its edge in most families: ours read it as the
  accessible title. It now draws what Mermaid draws. A line that is no statement
  of the family, such as `accTitle Sales` in a flowchart, is still the accessible
  title, and `verify` now says that Mermaid needs the colon
  (`accessibility_missing_colon`). After the header on its line
  (`journey accTitle Sales`) it is read as on a line of its own. It also warns
  where Mermaid reads a name `accTitle` or `accDescr` in mid-line as an
  accessibility line (`A --> accDescr{x}`). A Class member such as `accTitle: String` is a member
  now; it became the diagram's title and left the class.

- **`verify` reports a Sequence or Journey source it cannot read.** It threw on a
  code for a control character, such as `#1;`, on a line the drawing refuses or
  does not use. Describe and the diagram facts threw on such text in Sequence, ER
  and Block too, and now give it as written.

- **`verify` reports style lines that reach nothing and that a rewrite drops.**
  These were lost without a word: a Requirement `style`, `class` or `:::`, or an
  ER `class`, naming nothing written above it (`INEFFECTIVE_CONFIG`), and a
  Swimlane or Agentflow `linkStyle` past the links above it, which Mermaid rejects
  (`UNSUPPORTED_SYNTAX`). Drawings and written source do not change.

- **`classDef default` styles Use Case diagrams.** It was ignored there. As in
  Mermaid, it styles every actor, use case, JSON record, note, boundary and
  link, under the element's own classes and `style`. A value in it that cannot
  be drawn is now refused.

- **`classDef default` styles every node in Flowchart, Swimlane, Agentflow and
  State.** It was ignored there unless a node was given the class `default`.
  As in Mermaid, a node's own classes and `style` override it, and subgraphs,
  composite states and notes do not take it, nor does a subgraph whose id is
  also written as a node. A value in it that cannot be drawn is now refused. Mermaid's State grammar rejects the line, so `verify` still
  warns of it there (`state_class_definition_name`).

- **State start, end, fork and join markers keep their own paint in terminal
  output too.** A class or `style` coloured them there and never in SVG. A value
  that cannot be drawn, styling only such markers, is now reported by `verify`
  as unused instead of refused.

- **A style value that cannot be drawn is refused only where it is used.** An
  authored colour, stroke width or text style that Agentic Mermaid cannot use
  no longer fails the render when it applies to nothing drawn: an unused
  `classDef`, a `linkStyle` past the last link, a style for an undeclared
  State state or Requirement card, a class only Block spaces take, or a C4 tag
  no element, relationship or visible legend uses. The diagram draws exactly
  as without the directive, and `verify` names it (`INEFFECTIVE_CONFIG`, field
  `classDef hot.fill`). The same value on anything drawn is still refused.

- **A Gantt `todayMarker` style is read once, whatever the date.** A
  `stroke-dasharray`, `opacity` or `stroke-width` the today line cannot be
  drawn with (`opacity:1.5`, `stroke-width:-2`, `stroke-width:3px!important`)
  is now refused in every output and by `verify` (`RENDER_FAILED`, origin
  `source`), as a bad `stroke` already was. Before, some failed only an SVG or
  PNG whose date fell inside the chart, and others were dropped with a warning.
  A number starting with `+` or `.` (`opacity:.5`), dropped before, is drawn.
  `GanttModel.todayMarker.style` and the layout's `todayMarkerStyle` hold the
  admitted declarations (`{ applied, ignored }`) instead of the source text.

- **Block and Requirement read authored styles once.** A `font-size` or
  `font-weight` that text cannot be measured at is refused where the style is
  read, so ASCII and Unicode refuse it as SVG and PNG already did, and it is
  refused in an applied `classDef` or `style` even where another directive
  overrides it, as a bad colour already was.

- **Rendering no longer runs the built-in backends' SVG conformance.** The
  first draw of every process used to check the built-in backend; the test
  suite and the built-package check now do it. `registerBackend` still checks
  a host backend at registration, and reading a built-in descriptor's
  `conformance` still returns its report.
- Ten diagram families render through Basalt, the new rendering pipeline:
  Flowchart, State, Class, ER, Architecture, C4, Block, Use Case, Agentflow and Swimlane. Every
  entry that draws or positions them uses it: SVG and its receipt, PNG, sketch
  looks, `layoutSafety: 'strict'`, `verify`, layout JSON (with or without debug
  certificates), the resolved-Scene API, the synchronous and lazy browser
  bundles, the CLI and the MCP server. Default SVG is byte-identical on the 656
  real diagrams of the docs corpus and user-issue fixtures. For Flowchart,
  State, Agentflow and Swimlane the receipt's certificate reports different work counts
  (`operations`); its verdicts do not change, and their default-look PNG
  rasterises the SVG Basalt writes rather than drawing a second time. Writing a
  drawing spends none of the paint check's work allowance, so a very large
  drawing is checked further before the check stops. The other families are
  unchanged.
- The previous layouts of Class, ER, Architecture, C4, Block, Use Case and Agentflow are
  removed. Against the last revision before Basalt the `agentic-mermaid` and
  `/svg` entries and the browser bundle grow by 126–136 KB gzip, and `/ascii`
  shrinks by 22 KB: it loads no pixel layout for those families except the
  placement an Architecture diagram needs. Moving ER then added 2 KB to the
  first three and took another 24 KB off `/ascii`. The lazy browser entry
  fetches a family's Basalt code only with a diagram of that family.
- SVG (State and Flowchart): self-loops on a box card take one free face
  each (a face no other transition uses); where a free face would take a
  second loop, those loops nest on it, each enclosing the one before, with
  each label beside its own loop and the labels stacked top to bottom in
  authored order. They used to share faces two nested at a time, their
  labels at the corners and often far from their loops
  (nullean/mermaider#49). A face takes as many loops as it seats with
  arrowheads 6px apart, three on a single-line state; further loops go to
  another free face.
- Paint certification proves an arrowhead resting on a brace's point, and no
  longer over-claims stroke cover at a bevelled reflex corner.
- Paint certification decides from the ink actually painted, rather than a
  marker's box, whether later artwork hides an endpoint marker or a label:
  circle and cross ends, a marker resting against a dashed outline or an
  ellipse met aslant, a curved route's clipped arrowhead, an actor's limbs, a
  translucent leader and a timeline rail broken around a header. 18 of the
  20 real diagrams it left `unverified` (C4, Use Case, Flowchart, Timeline,
  Wardley) now pass; a marker or label really covered stays reported. The
  outline a circle or cross end touches may hide at most the symbol's own
  stroke width of it, measured in from its outermost ink, so a thick border
  that hides part of the symbol (an 8px border turning `--x` into `>`)
  leaves it `unverified`.
- `describe` lists a source-level flowchart's labels (one with Markdown
  strings, images or click handlers) as the drawing shows them, read by the
  renderer's own parser. It garbled Markdown strings, `<br/>` and quoted
  shapes (`` {"`The **dog** in the hog`"} ``, `["Start"]`) and missed nodes, edge
  and group labels written on other lines: 9 of the 12 such real diagrams
  disagreed with their drawing, now none.
- `describe` reports labels as they are drawn in Flowchart, Swimlane,
  Agentflow, ER, Mindmap, Block and Use Case: formatting tags (`<b>`, `<i>`),
  Markdown emphasis and entities (`&nbsp;`) are read, not repeated. A Use Case
  string that is not a markdown string keeps its asterisks, as drawn.
- Describe JSON gains an optional `generated: true` field on entries of
  `nodes` and `edges`: in the `DescribeTree` from `describeMermaidTree`,
  `describeMermaid(d, { format: 'json' })`, `am describe --format json` and
  the `tree` of MCP `describe` with `format: 'json'`. The change
  is additive: the field is absent where the label is the author's, and no
  existing field changes. It marks the labels describe names itself: on
  nodes, an unnamed XY chart series (`bar series`), a GitGraph commit id or
  merge message the author did not write, and ZenUML's external caller; on
  edges, a relationship named by its kind (such as `inheritance`,
  `association`, `after`, `merge`). A GitGraph commit is labelled as the
  drawing labels it (a merge with an authored id by that id). A Use Case
  include or extend is labelled `<<include>>` / `<<extend>>`, as drawn.
- Terminal (Unicode): in every family that routes edges to boxes (Flowchart,
  State, Use Case, Event Modeling, Agentflow, Class, Block, Swimlane, C4,
  Requirement and Architecture), an edge end without a marker now joins its
  node's border with a junction at the source and the target alike
  (`│ A ├─────┤ B │`), and a subgraph frame joins at either end. Ends with
  markers keep a plain border, a dashed border
  takes the solid tee, a port on a class or requirement divider row becomes
  `┼`, and ASCII output is unchanged.
- Terminal: a marker at the start of an edge now stands one cell outside its
  node's border, exactly like the end marker (and on the face of an open text
  or brace node); the border under it stays plain. Bidirectional, circle and
  cross edges are symmetric.
- Block `==>` links are drawn heavy in terminal output, and in the SVG at
  Flowchart's thick width (twice the line width; it was a fixed 3px).
- Terminal Use Case actors are labelled with a `<<actor>>` keyword line and
  `[icon] label`, instead of `[actor] label [icon]`.
- Terminal container titles follow one rule: plain groups (subgraph, state
  composite, use case boundary, block composite, class namespace,
  architecture group) centre their title just inside the top border. Lanes
  and columns keep a left header, sequence fragments keep their border tab,
  and C4 boundaries keep their authored alignment.
- Paint certification: a later solid card drawn over an earlier card is now
  reported, unless the two share an owner, one is nested in the other, or the
  producer declared the overlap with the new `ShapeMark.overlapGroup` (Venn
  sets and regions declare it). A marker entering a concave card is proved
  from its whole hull instead of its corners; shapes drawn as a bare fill plus
  side lines (curved trapezoid, display) have their arrow contacts proved; a
  multi-segment straight connector is bounded by each bend's own join instead
  of the widest miter.
- Terminal output draws one glyph per edge meaning in every family: filled
  arrowheads are `►◄▲▼` (the sequence `▶◀` set is gone), Swimlane `-->` has a
  filled head and `==>` a heavy line, and Block and Swimlane `--o` ends match
  Flowchart's `◯`. Renderer-added keywords are `<<word>>` in both charsets,
  including ZenUML and Event Modeling (Unicode wrote `«word»`). Architecture
  group icons are written `[icon] label`, like services. Outline families
  (Treeview, Railroad, Mindmap, Timeline, Treemap, Ishikawa, Sankey) share one
  set of branch guides; Treemap and Ishikawa now mark the last child.
- PNG output where the native rasterizer is not installed (a package manager
  run with `--omit=optional`, or a platform without a prebuilt
  `@resvg/resvg-js` binary) now fails with `PNG_RASTERIZER_FAILED` and the
  install command, instead of a bare `Cannot find module`. The CLI reports it
  as `INTERNAL_ERROR` (exit 4), not as a source error. SVG and terminal output
  never load the rasterizer and are unaffected.
- A source-preserving edit refused because it would introduce an engine
  defect now exits 4, like the canonical path (it exited 3).
- A source-preserving edit is kept local only when the diagram it reads as
  holds every ordered part of the edited model in the edit's order (a
  Block's siblings, a mindmap's children, a graph's nodes); one that reads
  only in the order the canonical output reads in is used when no local
  change reads in the edit's order. Block moves and indexed inserts, mindmap
  child moves, and edits that change a Class, ER, Flowchart or AgentFlow
  node or declaration order were reported as `local` while reading in
  another order; they are now written in the edit's order, or canonically
  with the reason. A local Block or ER edit writes a new `style` or
  `class` line below the block or entity it names (Mermaid 12.2.0 rejects
  or ignores it above), and no longer repeats the Block root's implied
  `columns auto` inside a composite.
- `rename_node` keeps a Flowchart node in its place in the node order; it
  moved the renamed node last, which could move it in the drawing.
- An AgentFlow edit returns its nodes, flows and edges in the author's
  order with the edit applied (it returned them in the canonical writer's
  order), so `rename_node` keeps the node's place there too, and more
  edits to a source that declares nodes apart from their edges stay local.
  Canonical AgentFlow text is unchanged. Some edits still fall back to
  canonical output, with the reason: among them a shape or metadata edit
  to a node written with its `@{…}` properties on the declaration line.
- A source-preserving batch that changes the diagram's first line (its
  direction, orientation or `showData`) together with other edits is
  applied; some such Flowchart, AgentFlow, Pie and XY chart batches threw
  a `TypeError` (an internal error at the CLI).
- A source-preserving edit that is written canonically returns the diagram
  its text reads as (for AgentFlow and Flowchart, in the text's node
  order), so a following edit gives the same result from the returned
  diagram as from the returned text.
- The render-options contract (`docs/api.md`, the JSON schema and
  `describe_sdk`) states the real `nodeSpacing` and `layerSpacing` defaults:
  28 and 48 for Flowchart and State, and each other family's own default. It
  previously claimed 24 and 40 for every family.
- PNG rendering keeps its font files (the bundled fonts and the fallback
  copies of system and `fontDirs` fonts) in the user's cache directory, shared
  by all of the user's processes on every OS, Windows included:
  `$XDG_CACHE_HOME/agentic-mermaid/fonts` or `~/.cache/agentic-mermaid/fonts`
  on Linux and BSD, `~/Library/Caches/agentic-mermaid/fonts` on macOS and
  `%LOCALAPPDATA%\agentic-mermaid\fonts` on Windows. Each process used to
  write its own 5 MB copy of the bundled fonts and remove it only on a clean
  exit. Entries unused for a week, copies whose source font file changed or is
  gone, and the least recently used entries beyond 512 MiB (sparing entries
  used in the last minute up to 1 GiB) are removed; the directory may be
  deleted at any time. A render that finds a font file it drew from removed
  afterwards draws again, and fails with `PNG_RASTERIZER_FAILED` after three
  attempts instead of returning an image with missing glyphs. A cache
  directory that cannot be created, or that is not the user's alone to write
  (owned by another user, or writable by everyone), is not used: the process
  keeps a private directory under the OS temp directory, reuses it for every
  render, removes it at exit, and removes one a killed process or worker
  thread left behind. PNG bytes are unchanged.
- The standalone binary removes the embedded-font verification directories
  that a killed process left in the OS temp directory, once they are an hour
  old.
- Native PNG output falls back to installed system fonts automatically, so
  CJK draws on a host with a CJK font (Noto Sans CJK, PingFang, Microsoft
  YaHei) instead of as empty boxes. Bundled faces are tried first and decide
  every character they cover; the renderer loads only the installed files
  that cover characters no bundled or `fontDirs` face covers, after them, and
  never resvg's whole system set. A diagram whose text the bundled faces
  cover therefore loads no system font and keeps identical bytes on every
  host, and generic families still resolve to bundled Inter.
  `loadSystemFonts: false` (CLI `--no-system-fonts`, new) keeps the previous
  bundled-only output and is the setting for golden tests. An explicit
  `loadSystemFonts: true` (`--system-fonts`) still loads every installed
  font, so a diagram can name an installed family, with host-dependent output.
  Runtime provenance lists `'system-fonts'` and `host-dependent` only when a
  system file was loaded. `PNG_FONT_COVERAGE` warns only for characters that
  neither the bundled, caller nor installed fonts draw. PNG receipts gain
  `fonts.systemFonts` (`'fallback'`, `'all'` or `'none'`, from an omitted,
  `true` or `false` `loadSystemFonts`); `fonts.loadSystemFonts` is now `true`
  unless it is `'none'`. Portable substrates record `'fallback'`, so native,
  browser and hosted renders keep sharing one receipt per request.

- The local stdio MCP `execute` tool now reports failures in the same envelope
  as the hosted server: `{ ok: false, error: { code, message }, logs }` instead
  of `{ ok: false, error: "<message>", logs }`. `code` is `EXECUTE_TIMEOUT` when
  the time budget stopped the code and `EXECUTE_FAILED` otherwise, on both
  channels; `message` keeps each runner's wording. Clients that read
  `error` as a string should read `error.message`.

- Sequence message styles now name Mermaid's arrows: `async` writes `-)` and
  `async-dashed` writes `--)` (open head), as in Mermaid, instead of `->` and
  `-->`, which draw no head. Those are now `line` and `line-dashed`, and
  `<<->>` / `<<-->>` are `bidirectional` / `bidirectional-dashed`. Parsed
  `-)`, `--)` and bidirectional messages no longer read as `sync`; facts state
  every non-`sync` style, and a half-arrow's operator as `arrow`. A message
  whose `style` was changed in place is written with that style's arrow.

- Render tool schemas are compact: each render tool's `inputSchema` defines
  the StyleSpec record once, under `$defs` at the schema root, instead of
  inlining it for both a single style and a style stack, and every `$ref`
  resolves from the tool schema itself. Hosted `tools/list` falls from 208 KB
  to 147 KB. `/.well-known/mcp.json` and `/.well-known/mcp/server-card.json`
  carry each tool's schema once, as the `inputSchema` `tools/list` returns (the
  second `parameters` copy is gone), and are served minified: 487 KB → 132 KB
  and 987 KB → 133 KB.

- `tools/list` answers a request carrying a `cursor` with `-32602`, on the
  hosted and local servers: the whole list is one page and the server issues
  no cursors, so no cursor can name a page.

- Terminal renders (`renderMermaidASCII`, `renderMermaidASCIIWithReceipt`,
  `renderMermaidASCIIWithMeta`) refuse an unknown or misspelt option with the
  same `Invalid RenderOptions: unknown render option "…"` error as
  `renderMermaidSVG`, instead of ignoring it. Terminal-only fields
  (`useAscii`, padding, `colorMode`, `theme`, widths, `onProjectionDiagnostic`)
  are unchanged.

- An agent's verify, SVG render and layout JSON of the same source lay it out
  once again (#651). The library's `verifyMermaid` keeps the SVG and layout
  JSON it drew in the output cache for a following `renderMermaidSVG` or
  `layoutMermaid` with the same options; Code Mode's verify keeps the SVG, and
  MCP `verify` and `preview` (without options, or with an empty options object)
  keep the SVG their `render_svg` or preview render reads. Edits, `describe`,
  `mutate` and `build` keep nothing. Verify's drawing is the one the ordinary
  render makes, charged every host limit it is, so a source the render refuses
  at a host limit (such as the Scene text and serialization byte budgets) fails
  verify with that refusal (`RENDER_FAILED`), keeps nothing and is still
  refused after verify. A strict layout
  safety request asks for its certificate, which no kept entry holds, so
  verify under strict keeps nothing. Outputs are byte-identical.

- MCP `verify`, the verify inside `preview`, and `am verify`'s default
  payload verify the source text, as `render_svg` and `am render` draw it,
  instead of its parse, so every verify surface verifies the text (`am verify
  --full` and `--markdown` already did). MCP verify does so under the hosted
  render policy. The payloads are unchanged on all 656 real diagrams. Where
  the renderer reads the text differently from its parse, verify now reports
  what is drawn: its `RENDER_FAILED` reason in place of one quoting lines of
  the re-serialized source, and its layout counts. Where the parse's
  canonical source does not read back, a text that renders no longer fails
  verify. A finding the parse loses is reported: a Requirement `style Z
  fill:notacolor` naming no element warns `INEFFECTIVE_CONFIG` in `am verify`
  as in MCP `verify`.

### Fixed

- **A Node bundle of the package draws diagrams that use YAML, Sankey or
  entity references.** Bundled for Node (esbuild, webpack or Rollup) and run
  away from `node_modules`, the root entry failed on 168 of the 657 real
  diagrams: frontmatter, init directives, `@{}` metadata and Agentflow threw
  or parsed as opaque, and Sankey and entity decoding could be lost. The
  package's Node build loaded its YAML reader, `d3-sankey` and `entities` with
  `createRequire`, which bundlers do not follow, and the YAML reader required
  `yaml`'s CommonJS build, whose `require('process')` an ESM bundle cannot
  run. They now load through literal requires in a CommonJS provider
  (`dist/optional-kernels.node.cjs`), still on first use, and the YAML reader
  carries `yaml`'s ESM build. A provider that fails to load throws
  `DependencyLoadError` from the request instead of leaving a parser to read
  the source as opaque. PNG from a bundle moved away from the package now says
  that it reads its fonts from the installed package.
- **Every Markdown file in the npm package resolves its local links.** 74
  links pointed at files that do not ship: 5 in `CHANGELOG.md` now point at a
  pinned GitHub commit, and 69 in the Mermaid syntax references of the skill
  bundle now point at the pinned upstream commit (images at its raw files);
  their text is otherwise upstream's. A docs-site route there names the docs
  page it is built from at that commit, and a generated schema page names the
  configuration schema: `/config/tidy-tree` and two schema pages were 404s on
  the site. The installed package check now covers every shipped Markdown
  file, not only the maintained guides.
- **Pinned documentation links name commits on `main`.** The GitHub links
  pinned in the guides and `CHANGELOG.md` named two commits that only a merged
  branch holds; they now name a commit on `main`. The agent guide's links to
  the mutation policy and the editing cookbook named site pages that are not
  built; they now name those documents on GitHub, and every site link in the
  package's Markdown is checked against the built site.
- **`npm pack` refuses a checkout whose `dist` is missing or stale.** Without
  a build it packed a 3.2 MB package with no `dist`. It now stops and asks for
  `bun run build` when a file the package names is missing or a source the
  build read has changed since; `npm publish` builds first, as before.
- **The focused SVG entry names the import a sketch Look needs.** With only
  `agentic-mermaid/svg` imported, `{ style: 'hand-drawn' }` threw a 2 KB
  message listing 48 capability ids. It now says to import
  `agentic-mermaid/svg/styles` (or use the root or agent entry).
- **ASCII and Unicode draw a Flowchart link's line, arrowhead and
  caption when the SVG does, and only then.** A hidden link's caption
  (`A ~~~|CAPTION| B`, with or without a `linkStyle`, alone or in a chain) is
  drawn in the SVG but was dropped from the terminal, leaving an empty gap. A
  link whose `linkStyle` paints nothing (`stroke:none`, `stroke:transparent`,
  a zero-alpha colour) has no line or arrowhead in the SVG but was drawn as a
  full arrow; `stroke-width:0` draws the fixed-size arrowhead without its
  line. A transparent theme line colour (`themeVariables.lineColor`) hides
  every default line in the SVG but keeps its arrowheads, which take the
  theme's arrow colour; a transparent `arrowheadColor` leaves lines without
  heads. The terminal now takes these decisions from the stroke
  the SVG painter writes (one shared function, given the SVG's resolved theme
  colours), draws such a link as hidden (with only its arrowheads where the
  SVG keeps them), and places its caption where the layout put it, clear of
  any arrowhead. Opacity, `display` and `visibility` are not read: a link they
  hide is drawn whole in both. Flowcharts laid out in lanes
  (`layout: swimlane`) take the same decisions. Over the 656 real diagrams,
  SVG, ASCII and Unicode output is unchanged.

- **`arrowheadColor` is the arrowhead colour in every family, and the
  terminal draws a head only where the SVG does.** Use Case, Event
  Modeling and Ishikawa drew their SVG heads in the line colour whatever
  `arrowheadColor` said (Ishikawa's terminal tree draws no head), so a transparent `arrowheadColor` left their SVG heads painted (and
  the terminal dropped them), and a transparent `lineColor` hid the SVG heads
  while the terminal drew them. Their heads now take the theme's arrow colour
  once one is set (`arrowheadColor`, or a theme's accent), else the line
  colour as before; a Use Case relationship's own stroke (`style` or a
  `classDef`) colours its heads too, as in Flowchart and C4. The Class,
  Sequence, Requirement, Block, Architecture and C4 terminals drew every head
  even where the SVG's head paint is transparent; they now leave that end
  joined to its box. Over the 656 real diagrams, ASCII and Unicode output is
  unchanged; three Use Case diagrams whose relationships are stroked by
  `style` or `classDef` now draw their heads in that colour, not the line
  grey (the geometry is unchanged). Under a built-in colour theme, which sets
  an arrow colour, Use Case, Event Modeling and Ishikawa heads take it, as
  Flowchart heads do.

- **`am render` and `am preview` replace an `--output` file whole or not at
  all, and report a refused write as the caller's.** The file was truncated and
  rewritten in place: a write that failed part-way (a full disk, a file-size
  limit) destroyed the old file and left a partial one, and two runs writing
  one path could leave one run's file followed by the other's tail. The
  artifact is now written beside the destination and renamed over it, so a
  failed write leaves the old file as it was with no temporary file behind, and
  racing runs each leave a complete file (the last one wins). The replacement
  keeps the file's owner, group and mode; extended attributes and ACLs are not
  carried. Hard-linked and non-regular files, files whose owner or group the
  caller cannot give a new file, and files a rename cannot replace (a writable
  file in a read-only directory, a bind mount), are still written in place.
  `--output` with more than one input, which wrote nothing and exited 0, is
  now refused (exit 2). SIGINT, SIGTERM or SIGHUP to `am` or its process
  group during layout stops the command with the file untouched; during the
  write, the write finishes, the command reports it and then ends by that
  signal (so a shell loop stops), instead of leaving a hidden sibling beside
  the file or replacing it after the command exited (SIGKILL still can leave
  the sibling). A command the caller's signal stopped before it wrote a
  result says so with `--json` (it said "ended with status 137"). The
  command ends by the caller's signal in every case: when a signal sent to
  the process group ended the deadline child first, or when the signal came
  after the `--timeout` deadline, it exited with a status instead (130, 0
  or 124), and a shell loop ran on. The
  `--timeout` deadline stops the layout, then kills it 2 s later; `RENDER_TIMEOUT` now always means the file
  was left as it was. `/dev/fd/N` input and output paths (a shell's `<(…)`
  and `>(…)`) failed with ENOENT on Bun and the standalone binary, whose
  deadline child did not have the descriptor; it now inherits any descriptor
  named. An input path that cannot be read (a directory, a descriptor not
  given) is an argument error, exit 2, not `INTERNAL_ERROR`. A write the environment refuses (missing directory, a directory at the
  path, permissions, a full disk) was reported as `INTERNAL_ERROR`, "report it
  with the source", exit 4; it is now `OUTPUT_WRITE_FAILED`, exit 2, naming the
  path and the system's reason (`details.path`, `details.reason` under
  `--json`). `am init-agent` creates each file with one exclusive open instead
  of checking first, so a file that appears in between is kept (a dangling
  symlink still gets its target created), and appends its `AGENTS.md` section
  instead of rewriting the file.

- **`-o FILE` is `--output FILE`.** `am render d.mmd -o out.svg` read `-o` and
  `out.svg` as two more input files, printed a results array, wrote nothing
  and exited 0. `-o` (also `-o=FILE`) is now the short form of `--output` for
  `am render` and `am preview`, `-h` is `--help` for every command, and any
  other single-dash word (except `-` for stdin and `-v`) is an unknown flag,
  exit 2, instead of an input path. The older `--o FILE`
  spelling is the same flag, so it now also works for `am preview` and
  `am render --watch`, which ignored it.

- **`validateSerializableRenderOptions` accepts the settings rendering draws:
  module namespaces, compiled-module settings and computed settings.** Render
  options (through the sync and async entries), Style specs given to
  `registerStyle`, the ZenUML backend's style, a registered family's parse data
  and its request normalizer's result are admitted by one rule, and validation
  runs the render's own admission: each own enumerable field is read once, a
  getter included, into a frozen copy that everything later reads. A
  non-enumerable or symbol-keyed property (a compiled module's `__esModule`, an
  `import * as` namespace's `Symbol.toStringTag`) is not part of the data, and a
  field whose value is `undefined` is absent; before, validation and a family's
  parse data refused them while the render drew them, and the async entry
  refused a namespace inside `mermaidConfig`. The options object itself may be
  any object, as the render already read it: a class instance, an object with
  defaults on its prototype or a function gives its own enumerable fields, and
  validation now accepts it too. Below it, a value is still refused for what it
  is: a class instance, `Map` or `Date` (also one given a `Module` tag), a
  function, a cycle, a sparse array, a non-finite number, or data over the size
  limits. A getter that throws is reported as the field that could not be read,
  on the async entry as on the sync one. An array is read by its length and
  indices once, so named properties on it are ignored.

- **Every render entry gives one answer for the same options.** Options or an
  `%%{init}%%` directive nested to the last permitted level (64) draw on every
  entry and in every family. One level deeper, options are refused with a
  `RenderConfigError` and a directive with a `JsonConfigAdmissionError`, each
  naming the first value too deep (a directive's path is its own, such as
  `$.init.themeVariables.x…`, where it was `$`). Depth is counted one way, from
  the field that holds the configuration (`mermaidConfig` in the options,
  `init` or `initialize` in the directive, `config` in frontmatter), so the
  same configuration is refused at the same level from each; before, a
  directive took one level more than the options. Paths are written one way:
  `.key` for a key an identifier spells and `["key"]` for any other (an option
  was written `.a:b`). `validateSerializableRenderOptions`
  gives the options' problem and `verifyMermaid` reports either as
  `RENDER_FAILED` with origin `config`. Before, a Flowchart, Class, State or
  C4 render refused them one level early and blamed the engine
  (`verifyMermaid` said `INTERNAL_ERROR`), because the depth was counted from
  the family's request around the configuration rather than from the
  caller's value. The copy keeps the order the fields were written in (an
  object field was moved after the plain ones, so `getStyle()` returned
  `name, font, colors` for `name, colors, font`). The ASCII/Unicode and PNG
  entries admit the options object as the SVG entry does, so a throwing
  getter or `null` is a `RenderConfigError` naming the field, not a raw
  error. `verifyMermaid` validates its render options as the render does, so
  `mermaidConfig: null` is `RENDER_FAILED` (`must be omitted instead of
  null`), not `INTERNAL_ERROR`. Code Mode admits render and verify options
  by the same walk before they cross into the host, so a `Map` or function
  inside them is refused rather than turned into `{}` or dropped; its render
  calls throw the render's `RenderConfigError`, and its `verifyMermaid`
  returns the library's result for the same options (`ok: false`,
  `RENDER_FAILED`, origin `config`). A style the style registry refuses is
  reported by validation in the registry's words, as the render reports it
  (`render option "style" is invalid: Invalid style spec: unknown field
  "accent"`, where it said `render option "style.accent" is not allowed`). A
  registered family's request normalizer that throws, or returns render
  options that are not an object or that add a problem the caller's options
  did not have, is an engine error (`INTERNAL_ERROR`), not the author's
  configuration or source.

- **A batch verify line reports the code `am verify` reports for the same
  source.** Source that does not parse, or whose header names no family this
  build draws, was `VERIFY_FAILED` on an `am batch` verify line while per-file
  `am verify`, `am render` and batch render reported `PARSE_FAILED` (with the
  parser's errors) or `UNKNOWN_HEADER`/`UNSUPPORTED_FAMILY`. The batch line now
  has that code and diagnostic in `error`; its `verify` field still carries
  the full verify result, and a diagram that parses but fails verify is still
  `VERIFY_FAILED`. The three surfaces take the classification from one
  function.

- **`am batch` on a terminal says what it reads.** It said it "needs a file
  argument or piped stdin", but it takes no file argument; it now says it
  needs JSONL requests piped on stdin.

- **A batch SVG render uses the caller's `idPrefix` as given.** Batch
  namespaces SVG ids by line (`d0-`, `d1-`, …) so the diagrams of one batch
  can share a page, and it put that namespace in front of a caller's prefix
  too: `idPrefix: "p"` became `d0-p` on line 0 and `d1-p` on line 1, so the
  same diagram gave different bytes on each line and through `am render`. A
  workflow writing one SVG file per diagram rewrote every later file when one
  was added or removed. A caller's `idPrefix` is now used verbatim, and the
  SVG matches `am render` with that prefix; without one, ids are still
  namespaced by line. `am batch --help`, the operating guide and the CLI
  reference say so, and the CLI reference's CI recipe renders with a prefix
  derived from each file's path.

- **The published `am` reads piped input that arrives slowly.** Under Node,
  a diagram piped from a command that had not finished writing (`am parse
  a.mmd | am serialize`, `(sleep 1; cat a.mmd) | am verify`) was read as an
  empty diagram: checking whether stdin was a terminal made the pipe
  non-blocking, the read failed, and the failure was reported as `EMPTY`. The
  check now asks the file descriptor directly, and a read that fails is
  reported as an argument error naming the cause instead of as an empty
  diagram.

- **A failing `am` or `agentic-mermaid-mcp` command writes its whole answer.**
  A command that failed with an answer larger than the pipe buffer (about
  64-128 KB) exited before its output drained, so the JSON on stdout was cut
  short and could not be read; the exit code was right. The process now sets
  its exit code and ends when its output is written. A reader that closes
  early (`am render big.mmd | head`) no longer crashes `am` with a broken-pipe
  trace and status 1: the command keeps its own exit code, and `am render
  --watch` stops once its reader is gone.

- **Class relationships keep both markers apart in every look.** The gap
  between Class layers is now at least the two drawn markers, as the look
  scales them, plus one visible shaft, and an explicit `layerSpacing` smaller
  than that is widened. In looks that draw heavier markers, a relationship with
  a marker at each end could overlap its two heads, and certification failed
  the drawing: official `Animal <|--|> Zebra` in `accessible-high-contrast`
  placed the classes 60px apart and now places them 82px apart. The default look
  does not change. Across the real diagrams in all 17 looks at two spacings,
  17 Class renders change: the 5 that overlapped are certified again, and 12
  gain a few pixels where the markers came close.

- **A transparent stroke no longer widens a compound shape's frame.** A
  cylinder, subroutine or double circle whose wide stroke is drawn in a
  transparent palette colour counted that stroke as ink, so the SVG's
  viewBox made room for it. `flowchart LR\n  A[(db)] --> B\n  style A
  stroke-width:40px` with `{ border: 'transparent' }` was drawn in
  `-40 -40 399.736452614 211` and is now drawn in `0 0 248 130.90625`.
  Drawings of the real diagrams are unchanged.

- **A registered family whose parse result cannot be read, or is malformed,
  is reported as a descriptor fault.** A `data`, `kind`, `family`, `ok` or
  `error` accessor that threw, an error whose text cannot be read (a throwing
  `message` getter, a thrown `Object.create(null)`), or an error list that is
  empty, not an array, or holds an entry without a string code and message
  escaped `parseRegisteredMermaid` and `verifyMermaid` as a raw error, or came
  back as an empty diagram or as errors with no code. Each is now
  `FAMILY_DESCRIPTOR_CONTRACT` (verify: `RENDER_FAILED` from config). Each field
  of the result, and each property inside its `data`, is read once, and the
  snapshot is of that read.

- **A route that runs behind its own end node is no longer certified.** The
  layout check skipped a route's own source and target entirely, so a route
  leaving a node and turning back across it passed the certificate, verify
  and `layoutSafety: "strict"`. Only the segment that meets the node at its
  port is exempt now, and a fixed-size symbol is tested by the symbol, not the
  label room beside it. Such a route is reported as `LAYOUT_UNCERTIFIED`
  (`edgeThroughNode`) and refused under strict, and is still drawn by default.
  Because a layout pass's first attempt can now fail certification, the pass
  may pick another attempt, so a layout can be redrawn. Over the real
  diagrams and their option sets, 42 of 25,623 layouts differ, on four
  diagrams, each of which ran a route behind its own node before:
  - beautiful-mermaid#25 (30 layouts): the certificate only. The `否` route
    leaves the decision's lower-right side and runs under it to its bottom
    corner; the drawing is unchanged.
  - mermaid-3739 (6): uncertified in accessible high contrast and with a
    thicker rounded edge style; with the dark theme and `flowchart.nodeSpacing:
    20` it is redrawn and certified (crossings 0 to 1, route length 7,931 to
    7,704).
  - mermaid-rs-renderer-29 (4): uncertified in high contrast; redrawn and
    certified with the thicker edge style (crossings 3 to 1).
  - frankenmermaid-16 (2): uncertified with the thicker edge style.

- **A Gantt task running past the last date a calendar can show is refused on
  its line.** A duration ending after 275760-09-13 (`999999y`,
  `100000000d`) made verify report `INTERNAL_ERROR`, the SVG and layout throw
  `LayoutCertificationError`, and the terminal output print `NaN-NaN`, or drew
  later tasks with no bar. Every surface now refuses it with
  `GANTT_BAD_DURATION` on the task's line (verify: `UNRESOLVABLE_SCHEDULE`). A
  month or year duration ending in that last month is drawn instead of failing.

- **Small ER diagrams with parallel or reciprocal relationships draw instead
  of being refused.** The placement reserved a caption's room beside its line,
  though the caption is drawn on it, so short labels could leave no room and the
  render threw `ER_ROUTE_BLOCKED`; and a line running past a card could leave
  that card's own relationships no place to attach. Of 12,000 random medium ER
  diagrams 1,448 were refused before and 52 are now. A line is also kept clear
  of another relationship's cardinality, which it could touch. ER diagrams whose
  relationships form a loop can move by some pixels; no real diagram changes at
  the default style.

- **`verify` reports Swimlane source Mermaid rejects, as for Flowchart.**
  Mermaid's Swimlane is its Flowchart parser under another header, so
  Swimlane now takes Flowchart's `UNSUPPORTED_SYNTAX` rules (label
  delimiters, unquoted subgraph titles, a subgraph without `end`, a stray
  `end`, the entity `;`, and the rest); it reported only the bare header and
  `linkStyle` indexes. Flowchart's and Swimlane's `end` rules read `end` as
  Mermaid's lexer does, before any non-word character (`end%%`, `end.x`).
- **A comment alone after an `accDescr {…}` closer is kept.**
  `accDescr { m } %% note` lost `%% note` without a warning in Flowchart,
  Swimlane, State and Mindmap, AgentFlow wrote it at the end of the
  diagram, and Kanban refused the diagram ("Empty Kanban item"). It is now a
  comment line at that position in every family, as the same comment on a
  line of its own is. In Flowchart and AgentFlow a node named in a comment
  line (`%% see a`) is no longer located there: `source.spans` points at its
  statement, and comments are written by it.
- **`verify` reports AgentFlow source Mermaid rejects.** AgentFlow drew
  these with no warning; it reported only `linkStyle` indexes. Read with
  AgentFlow's own grammar, not Flowchart's rules, `verify` now reports the
  first line Mermaid 12.2.0 rejects (`UNSUPPORTED_SYNTAX`): a label that is
  not one quoted string and any unquoted text after it (`a[x(y)]`,
  `a[x "y"]`, `a[50% done]`), an empty label, a label closed by another
  shape's closer, a flow or connector title not in square brackets, a
  comment on a header with no direction (`agentflow-beta %% note`), one
  written `%%%{word`, one inside a statement that continues on the next
  line (`a --> %% note`), and a `--` that is no AgentFlow link where no
  `-->` or `--x` follows to end the link text Mermaid reads from it
  (`a --- b`); a `--` inside a quoted link text is text, as in Mermaid
  (`a -- "x -- y" --> c`). Where Mermaid's reading leaves statement level
  (link text after `---` or `--o`, a quoted string beside other link text,
  a line holding `direction LR`) it reports nothing.
  Drawings and written source do not change.
- **Writers write what Mermaid and our readers read back, and two
  generated-input failures are refusals instead of crashes.** Found by
  `reader-diff` on mutated diagrams; no real diagram in the quality corpus
  was affected.
  - TreeView: a name or description holding a box-drawing character
    (`─━│┃└┗├┣`) put Mermaid 12.2.0's reader in box-drawing format, where the
    writer's indented lines are an error ("Unexpected indentation without
    box-drawing characters"), and so did one on a line of an
    `accDescr { … }` block. The writer now spells those characters as entity
    codes there, which our reader, and the drawing's accessible description,
    read back as the characters.
  - Mindmap: a quote and a backtick open a Markdown String only where a
    shape's text starts, as in Mermaid. Elsewhere, as in a cloud whose text
    is ``["`x`"`` (``id(["`x`"]``), or in a `%%` comment line, they are
    text, so such a source, and the writer's spelling of it, is no longer
    refused as an unclosed Markdown String. A `%%` line inside a rect's
    Markdown String is now a comment, as in every other shape and in Mermaid,
    and the rect's continuation lines lose their indentation, as other
    shapes' do.
  - AgentFlow: a `@{…}` block after a shape with an unclosed quote
    (`ok["Accurate?]@{ shape: decision }`, `ok[Accurate?"]@{ … }`) is read
    as the node's metadata, every key of it, as after a closed shape. It
    was read as a Flowchart shape, which kept only the shape Flowchart knows, so a `tool` was drawn
    as a task and keys such as `instruction` were lost, and the writer put
    `ok@{ shape: decision, … }` in the flow, which reads back as metadata on
    a different node: it left its flow and lost its shape. Where Flowchart
    would still read a block AgentFlow took for label text
    (`ok["<br>("Clean?"]@{ … }`, or `ok["Acc]@{ … }` whose value holds a
    `]`, both of which Mermaid rejects), whatever keys it holds, the
    statement is refused as
    "Unclosed quote or bracket before AgentFlow metadata", at that block's
    line, rather than read with keys lost.
  - AgentFlow: a `@{…}` block after a class shorthand (`A:::c@{ shape: tool }`)
    is node `A`'s metadata, and `A` takes the class, as in Mermaid. It was
    read as metadata of a third node named `A:::c`. After a link
    (`A:::c--xB@{ shape: tool }`) the block is `B`'s.
  - AgentFlow: a `%%` (not `%%{`) after any statement is a comment to the
    end of its line, as in Mermaid (`flow f["ok"] %% note` is flow `f`
    titled `ok`; `x --> y %% note` is the link). A `flow` header with one
    was a `TypeError` that `verify` reported as `INTERNAL_ERROR`, and other
    statements with one were refused. A header
    Flowchart reads as a whole title (`flow f[Designer] :::c`, which Mermaid
    rejects too) is refused with a syntax error at the header. The comment
    no longer hides an `accTitle`/`accDescr` line after it (one after
    `a --> b %% see [notes` was refused), and the writer keeps each such
    comment, on a line of its own after its statement, also through edits:
    it was dropped without a warning. A comment after an `accDescr {…}`
    closer's statement is kept too, and `verify` counts the links before a
    `linkStyle` in the statements AgentFlow reads, so a quote or bracket in a
    comment no longer warns on a working index or hides one past the links.
  - Flowchart and Swimlane: source that parses only with its XML references
    decoded, such as `A --&gt; B` or a `classDef` holding `&amp;`, is drawn
    decoded, as before; the typed parse now keeps it as preserved source,
    with its warning, instead of refusing it, so `verify` no longer reports
    `RENDER_FAILED` for a diagram the renderer draws.

- **Mindmap reads a backslash in a quoted label as text, as Mermaid does.**
  A quoted label ending in a backslash, such as `root("(a)\")` in any shape,
  in a Markdown String or before a `%%` comment, was refused as invalid node
  syntax, and that is how the writer quotes a label such as `(a)\`, so the
  writer's own output did not read back. The reader and the writer now share
  one definition of a quoted label, Mermaid's: a quote, any characters but a
  quote, a quote. A quote in a label is still written as an entity. Only
  where that reading leaves no valid statement, as in `root["a\" b"]` (which
  Mermaid rejects), is `\"` read as a quote in the label, and `verify`
  reports `UNSUPPORTED_SYNTAX` as before. An icon's text runs
  to its first `)`, across lines and quotes included, so `::icon(fa ") %% note`
  and `::icon("fa)` now read as Mermaid reads them. An inline `accTitle` or
  `accDescr` keeps a `%%` in its value in every reader: the typed writer no
  longer also writes the text after it as a comment line. `verify` no longer reports `UNSUPPORTED_SYNTAX` for a backtick in a
  quoted label (`` root["a`b (c)"] ``), which Mermaid accepts. No real diagram in
  the quality corpus was affected.

- **Block's typed body keeps a `;` after the header.** Mermaid 12.2.0 reads
  `block;` or `block-beta;` as the header and a block named `;` (and
  `block;a b` as blocks `;a` and `b`). The renderer drew that block, but the
  typed body, summary and serializer dropped the header line's statements:
  `block;\n  columns 3\n  a b c d` had five blocks drawn and four typed, and
  `block;a b` was left as preserved source. The typed reader now reads the
  header line as the renderer does, so every surface has the same blocks. No
  real diagram in the quality corpus was affected.

- The local MCP server no longer refuses a call with `RENDER_MEMORY_LIMIT`
  because of memory earlier calls left in its warm render subprocess. The
  512 MiB budget covers the whole subprocess, which keeps memory between
  calls, so back-to-back calls were refused about once per 1,000-1,300
  (20 of 22,304 calls in verify-then-`render_svg` runs over the 656 real
  diagrams), each of which passed on its own. When a subprocess that served
  earlier calls exits over its budget, the call now runs again, once, in a
  fresh subprocess within its deadline; it is refused only if that one also
  exceeds the budget. No such refusal remains in the same run, and per-call
  latency is unchanged within noise.

- **Gantt tasks dated by time of day can be edited.** Under
  `dateFormat HH:mm`, renaming a task such as `Initial milestone :
  milestone, m1, 17:49, 2m`, or setting its dates, flags or id, was refused
  with `Gantt task dates must not contain "," ":" "#" or newlines`, and so was
  adding a task dated `18:30`. Mermaid reads a colon in task data; a date may
  now hold one. A `,`, `#`, `;`, `%%` or line break, which end or split
  Mermaid's task data, is still refused. 2 real diagrams in the quality
  corpus were affected.

- **A source-preserving Class member edit writes text Mermaid reads.** Adding
  a member such as `+status: String` to a class whose members are written as
  `Name : member` lines wrote `Name : +status: String`, which Mermaid 12.2.0
  and 13 reject: Mermaid ends that line's text at a colon or `;`. Such a
  member is now written in the class block reopened around it
  (`class Name {` / `  +status: String` / `}`), which Mermaid reads with the
  class's other members and namespace; a member without a colon or `;` is
  still written like its sibling lines. 4 real diagrams in the quality corpus
  were affected.

- **A paint certificate names what it found by the drawing's own names.** Its
  issues, and the `LAYOUT_UNCERTIFIED` targets `verifyMermaid` reads from them,
  named an edge the author gave an id (`A e1@--> B`) by an internal id
  (`edge:A->B#0`), where the SVG, layout and ASCII all say `e1`; a C4
  relationship and an inline connector label read the same way. Each is now
  named by the `data-id` the certified SVG writes for it. Where two parts
  would share one `data-id`, they keep the internal ids that tell them apart.
  One real diagram's certificate changes: the hand-drawn C4 example on the
  official C4 page, whose three relationship issues now say `c4-rel-1` to
  `c4-rel-3`.

- **An ER diagram keeps its layout when it is rendered again in the same
  process.** Moving a finished ER drawing could also move a connection point
  that later renders reuse, so a diagram with captioned relationships to a
  subgraph could route differently the second or third time, and could affect
  another diagram with a box in the same place. No real diagram in the quality
  corpus was affected.

- **A decision with one arrow inside its group and one leaving it renders.**
  In a left-to-right or right-to-left Flowchart,
  `subgraph Search / Decide{"Release search?"} / Index / end` with
  `Decide --> Index` and `Decide --> Report` failed with `INTERNAL_ERROR:
  Layout pass 'applyRouteContracts' worsened straight from 2 to 1`. The arrow
  that stays in the group was straight, and the pass bent it to start at the
  diamond's point, which its own metric budget refuses. It now keeps the
  straight arrow. No real diagram in the quality corpus was affected.

- **Two more Flowchart shapes render instead of failing with
  `INTERNAL_ERROR`.** A pair of links between the same two nodes, one of them
  straight, could be slid onto one port and bent apart again (`'alignPortLanes'
  worsened bends`); the slide is no longer tried. And a line passing over the
  empty corner of a decision's box was moved off its port as if it ran through
  the decision. No real diagram in the quality corpus changed.

- **A Flowchart or State diagram no longer fails to render because a layout
  pass worsened its own metric.** The render used to end in `INTERNAL_ERROR`
  (`LAYOUT_METRIC_BUDGET_EXCEEDED`). The pass is now undone and the drawing goes
  on from the routes it started from, on both graph pipelines and in tests as in
  the product. A few generated Flowcharts with a self-loop on a decision reached
  this; their loop can sit across another line, and `verify` still reports that.
  No real diagram in the quality corpus reaches it. `LayoutMetricBudgetError`
  stays exported.

- **A line beside a caption that sits on the first link's line draws the same on
  both graph pipelines.** The newer pipeline ignored that conflict when the
  other link was the diagram's first, and kept a longer turn on a line going
  back up the chart. Only generated Flowcharts reached it; no real diagram in
  the quality corpus changed.

- **`ROUTE_STALE_AFTER_NODE_MOVE` no longer reports a line that only passes over
  the empty corner of a node's box.** It now asks whether the line runs through
  the node as drawn, which is what layout certification already counts.

- A Sankey flow above 1,000,000 now renders on every path. The Scene
  checked a mark's data value (`channels.value`) against the 1,000,000-unit
  bound for coordinates, but a flow value is authored data, not a length, and
  is drawn scaled. A default render drew
  `sankey-beta\nSolar,Grid,2500000\nGrid,Homes,2000000`, while
  `layoutSafety: 'strict'` threw `SceneValidationError`
  (`channels.value: must not exceed 1000000 user units`) and `verify` reported
  `ok: false`. The value is now checked as a finite number only, so all three
  agree. No real diagram in the quality corpus has a flow above 840.

- **A parsed Flowchart or State diagram is admitted once, field by field.**
  Every public render entry reads each field of the caller's object once and
  copies it. A field of the wrong type now throws a `TypeError` that names
  the field, instead of an engine error. A numeric `wrapperSource` throws
  `TypeError` instead of `MermaidFamilyDetectionError`. Cyclic frontmatter
  throws "must be acyclic" instead of exhausting the stack.

- An authored stroke width past the Scene extent (1,000,000 user units) is
  refused where the style is parsed, by directive, for every pipeline. A
  `style`, `classDef` or `linkStyle` `stroke-width` on a Flowchart, State,
  Class, ER, Block, Requirement or Treemap diagram that applies to something
  drawn, or a Gantt `todayMarker` width, above that bound now throws a `SceneValidationError`
  (`SCENE_BOUNDS`: `style A: stroke-width "2e6px" must not exceed 1000000 user
  units`), and `verify` reports it as `RENDER_FAILED` with origin `source`.
  Before, a node width near the float limit (`style A stroke-width:1.7e308px`)
  crashed the render with an untyped `RangeError` that `verify` reported as
  `INTERNAL_ERROR`, and node widths from 1e6 up to about 8.5e307 drew a
  viewport millions of units wide; edge widths were already refused, but only
  by the drawn Scene's hit stroke. ASCII and Unicode renders refuse the same
  sources. No real diagram in the quality corpus authors a width above 10.

- A flowchart with parallel edges between two nodes no longer fails with
  `LayoutMetricBudgetError` ("Layout pass 'alignPortLanes' worsened straight
  from 1 to 0"). When port-lane alignment slid a node to make one of the
  edges straight, it checked for another arrival on the target's port only if
  both ends carried an arrowhead, so an unmarked twin there (`Top -.- Bot`
  beside `Top --> Bot`) was missed. The arrivals were then seated apart and
  the edge bent again. The check now applies the terminal sharing rule to
  every visible arrival, in the public and Basalt pipelines alike.
  beautiful-mermaid#133 with `Top --> Bot` added renders and verifies again.
- A colour or font that holds a character SVG (XML) cannot carry is refused,
  not silently changed. A vertical tab or form feed in a render-option colour
  (`bg: 'rgb(1,\v2,3)'`), a Style palette colour, a `classDef`, `style` or
  `linkStyle` paint, or a theme variable used to be admitted (the colour
  grammar read them as whitespace) and then written as `?`, so the drawing
  used some other colour without a warning. The colour and font grammars now
  refuse them, alike for the public and Basalt pipelines, and a render-option
  error names the character (`render option "bg" must be a safe, non-fetching
  CSS paint: it contains U+000B, which SVG (XML) cannot carry`).
- Certificates for labels with unmeasured characters are now `unverified`.
  Text the writer draws without a fitted advance (a label holding non-ASCII
  text, which the viewer shapes) counts as measured only when its face is
  bundled and every character's glyph ink was measured in it: printable ASCII,
  Latin-1 and Latin Extended-A in every bundled face, and in Inter also 249
  symbols, such as `—`, `→`, `≥`, `Δ` and `❤`, that Inter draws inside the
  1.2em layout reserves for them. Other text, such as `↔` and `‰` (wider than
  the reserve), emoji or CJK, has only an estimated band, so its certificate
  was `passed` even when the label overflowed its node or the canvas (60 `↔`
  in one node did both). Such a certificate now carries an `OUTPUT_SCOPE`
  issue naming the first such label and its first unmeasured character; a
  `failed` certificate stays `failed`. Layout and SVG bytes are unchanged.
  `layoutSafety: 'strict'` now refuses these diagrams, as it refuses every
  certificate that did not pass. Basalt reaches the same verdicts: it no
  longer reports measured Latin-1 and Latin Extended-A text as unverified.
- The menu icon on a Sequence actor with links is drawn as three middle dots
  (`···`) instead of `⋯`. The bundled Inter face has no glyph for `⋯`, so a
  viewer's fallback face drew it and its certificate was `unverified`; these
  diagrams now certify as `passed`. Nothing moves, and terminal output is
  unchanged.
- `layoutHints.ranks` order the drawn nodes as documented, in Flowchart and
  State diagrams. A rank on a node with an unranked successor
  (`{ ranks: { mul: 1 } }` on an expression tree) failed with
  `INTERNAL_ERROR … backward edge remains after cycle breaking`, or drew an
  arrow within one rank sideways; and a sink with a later rank
  (`{ A: 0, B: 1, C: 2, D: 2 }` on `A-->B-->C`, `A-->D`) was drawn on the
  earlier rank's row; a group member whose only links leave the group shared
  its siblings' layer whatever its rank, and members linked only from outside
  their group were packed side by side as separate components. Model-order
  cycle breaking now keeps the reversals partitioning makes (an edge between
  two ranks runs from the lower to the higher; within one rank model order
  decides, so unranked flow keeps its direction), partition constraints join
  before ELK sets separate layers aside, and hinted containers skip
  post-compaction, which ignored partitions, and keep their components
  together. A long link (`T -----> Q`) pushed its target past a later rank
  (`{ ranks: { P: 1 } }` with `T --> P` drew the unlisted Q below P): the
  pass that lengthens links now pushes every later rank on by what the move
  takes beyond the room already between them, so a rank already clear of
  the push stays where it is drawn unhinted, and in a group drawn against the
  diagram's flow (`direction RL` in an LR chart) it pushes the earlier ranks,
  which lie ahead there. A ranked group member with a lower-ranked successor in its group
  and a link leaving the group no longer fails its first layout attempts:
  partitioning reversed that link into the group's exit port. With a
  parallel long link and a self-loop
  (`N0 --> N1` in a group, `N0 ----> N2`, `N0 --> N2`, `N2 --> N2`,
  `{ ranks: { N0: 1 } }`) no attempt was left and the render failed. A
  group whose members no link touches lines them up along its `direction`;
  a rank on a member now orders them along that direction too, where it
  laid the ranks across it (pele#104's `direction TB` pair with
  `{ ranks: { b: 1 } }` stood side by side), and its unranked members keep
  source order in a `direction RL` or `BT` group.
- An adjacency hint inside a group laid out with its parent no longer fails
  the layout with an internal `TypeError` (`Cannot read properties of
  undefined (reading 'value_0')`). The hint asks the group's child graph for
  model order, and ELK's model-order comparison read a count only the top
  graph keeps (elkjs fails the same way); the child now reads the joined
  hierarchy's count. On mermaid-5094 every attempt failed for some mixed
  hints (`{ adjacent: [['rule', 'speed-check']], ranks: { 'private-servers': 1 } }`);
  others drew only from the fallback that lays groups out separately.
- An adjacency hint orders siblings within a rank, and cycle breaking reverses
  exactly the links it reverses without the hint. Its new sibling order also reached model-order cycle breaking,
  which reversed every link running against it, cycle or not: mermaid-2793
  with `{ adjacent: [['DB', 'Commit', 'StartTransaction']] }` drew DB above
  the transaction that writes it, and agentflow's review example with
  `{ adjacent: [['ok', 'analyse', 'changes']] }` drew its verdict first.
  Cycle breaking now reads the siblings' order from before the hint, so it
  reverses the links it reverses without the hint. Nodes on different ranks
  stay apart: of 441 asked pairs in 336 real-diagram adjacency sets, the 76
  that stood together only by turning a link around or laying it sideways
  no longer do.
- Layout hints that ask for nothing (`{}`, empty lists, or ranks that leave
  every node at rank zero) draw exactly as no hints. Labelled links between
  the same pair of nodes were drawn bent instead of as straight parallels, up
  to 47 px taller or 41 px wider (2 of the 656 real diagrams changed).
- Layout hints are resolved once per render, against the whole diagram,
  before any layout attempt. An invalid hint (an unknown node or edge,
  conflicting or repeated adjacency) is a configuration error in every family
  that takes hints: `verify` reports `RENDER_FAILED` with `origin: "config"`
  and `am render` exits 2. It was reported as `INTERNAL_ERROR` (exit 4) after
  failing every layout attempt. A Swimlane hint may now name tasks and links
  of any lane: each lane was laid out with every hint, so a name from another
  lane failed the render as an unknown node (20 of the 21 real Swimlanes
  failed with one valid rank).
- Graph-family geometry leaves ELK on a 1/128 px layout grid. Sizes handed
  to ELK (cards, captions, ports) round up to a multiple of 1/64 px, never
  narrower than their measured text; every coordinate ELK returns snaps to the
  nearest 1/128 px in absolute coordinates, so a route end and the card face it
  touches snap alike whichever compound holds each. Grid values add exactly and the SVG writer spells them in
  full, so a written card face is the written sum of the card's `x` and
  `width`. Measured Inter widths had made ELK coordinates long decimals whose
  twelve-digit SVG spellings do not add up, and Class layouts with long labels
  were refused (`Relationship C3 -> C4 lacks an outward Class contact`; 84 of
  288 generated Class development cases, none now). This is a **sub-pixel
  geometry change** for flowchart, state, class, ER, requirement, use case,
  swimlane, architecture and agentflow layouts (`layoutMermaid` coordinates
  included); terminal output and other families are unchanged. Requirement
  cards now take the size ELK placed, so routes end exactly on their faces.

- SVG and PNG labels are drawn at the width of the font they name. The
  default text measurement takes each printable ASCII character's natural
  advance from the bundled Inter face for its weight, instead of a
  character-class guess, and SVG fits the glyphs to that advance
  (`textLength`) rather than to the advance plus the 0.15em layout padding.
  Labels used to be stretched or squeezed to the guess: `EEEE` in a weight
  500 flowchart label looked bold (37.5px for 31.4px of Inter), and packet
  bit numbers such as `111` were squeezed to 0.65 of their width. Over the
  656 real diagrams, the 536 labels (in 220 diagrams) drawn more than 10%
  wider or narrower than Inter are now none; the widest is 8% (pair
  kerning). This is a **geometry change for every SVG**: box, edge-label and
  viewport sizes follow the new widths. The padding stays as space in the
  layout, and a missing or wider face is still scaled into the advance.
  Accented letters that decompose to an ASCII letter (é, ü, ñ) take that
  letter's advance. `TEXT_MEASUREMENT_CONTRACT` is version 6 and
  `DEFAULT_TEXT_MEASUREMENT_PROFILE` version 5.0.0; prepared lines and
  fragments carry the fitted advance as `glyphWidth`. Start- and
  end-anchored text keeps its glyphs at its anchor, so GitGraph branch and tag
  badges move their text in by half the padding to stay centred, and commit
  label tabs hold the glyphs with 12px beside them.
- SVG UseCase: a circle (`--o`, `o--`) or cross (`--x`, `x--`) end sits
  wholly outside the use case or actor it touches, its near edge at the
  endpoint, as an arrowhead's tip does. It was centred on the endpoint, so the
  node painted over half of it and `User --x Finish` read as an arrow into
  Finish.
- SVG Flowchart/Agentflow: a circle or cross end that meets a slanted or
  curved face moves back along its route until none of its ink lies under the
  node, so its near edge touches the outline. Agentflow #4's `fix --x check`
  arrives near the diamond's right vertex, and one arm of its cross lay under
  the diamond's fill, which left the paint certificate `unverified`.
- Paint certification bounds a Scene marker with a `scale` hint other than
  one by a box that holds the marker as the SVG draws it, at scale one (the
  hint is not written). It scaled the marker's box, and a polygon's outline,
  about the marker's reference, which can lie outside the drawn symbol, so a
  circle or polygon end hidden under a later card could pass.
- SVG State: concurrency regions keep their authored order across the
  composite (left to right in a top-to-bottom diagram, top to bottom in a
  left-to-right one), as the terminal draws them. The official example with
  NumLock, CapsLock and ScrollLock regions drew ScrollLock first. A composite
  with its own `direction` lays its regions in one line instead of packing
  them into rows. Regions a transition from outside the composite reaches
  into keep the layout's order.
- Terminal `targetWidth`: `AsciiWidthError.requiredWidth` is a width the same request renders at. It used to report the width the failed render measured, and rendering at that width often failed again with a larger one (nullean/mermaider#49 at 60 cells said 63, then 68; 69 fits): over the real diagrams at 40, 60 and 80 cells, 186 of 493 width errors reported a width that failed, in Flowchart, Swimlane, Architecture, C4, Event Modeling, State and 14 other families. The renderer now renders again at each measured width until one fits (at most 64 renders; 34 at most on the real diagrams) and reports that width; it need not be the narrowest. A width error costs more: 78 ms on average instead of 26 ms on the real diagrams, 2.1 s for the largest (mermaid#6519).
- Sketch looks: the drawn ink of every shape and connector carries the same
  `class` and `data-*` hooks as the crisp look, so stylesheet selectors such
  as `.edge` or `.pie-slice` reach it; `data-id` stays unique, on the
  connector's carrier element.
- PNG: with `--font-dirs` or `--system-fonts`, a CJK font no longer redraws
  the Latin of a mixed Latin and CJK label. A fallback face draws only the
  characters no earlier face covers (bundled faces, then font directories in
  order, then installed fonts); a family the diagram names still draws all of
  its text.
- Terminal: a route no longer runs along a subgraph, group or boundary frame
  in any family; it crosses the frame perpendicularly, and an Architecture
  route never enters or turns on a group frame's corner. Certification reports a
  route or frame stroke drawn along a container border it does not own
  (`TERMINAL_FRAME_OCCLUDED`).
- Terminal certification checks that every card, note, container, fragment and
  node frame is closed in the drawn cells (`TERMINAL_FRAME_OPEN`), allowing
  only its own title, fold or tab, route junctions and declared openings.
- Terminal: a Class or Requirement relation end without a marker takes its
  port one row off a compartment divider when the card's side has room, so its
  join no longer draws `┼`.
- Terminal: a Class-like diagram avoids drawing a route round a card it could
  cross. This search and the divider-row seating run as a first attempt with
  a work ceiling of their own; a diagram they cannot finish is routed by the
  plain search as before, so it is not refused with `TERMINAL_WORK_LIMIT`.
- Terminal: a Flowchart or State route and its label keep out of a subgraph
  that holds neither of the edge's endpoints when a path outside it exists;
  a route inside one read as a second frame round its members.
- Block: `A o--x B` and the other links with an `o` or `x` start marker draw
  one edge from A to B with both markers, not a block named `o`; a labelled
  link keeps its start marker. Mermaid reads these spellings differently, and
  `verify` reports `block_link_start_marker` where it does. The marker is read
  only before a `--`, `==` or `-.` link: `A x.-> B`, which Mermaid rejects,
  stays rejected. It is read only in a plain statement and only when no block
  has that name, so `block:g:2 x--> b` still opens `g` with a first statement
  `x --> b`, and `a x--> b` beside a block `x` still links `x` to `b`, as in
  Mermaid. The writer puts a labelled link's start marker (`o`, `x`, `<`) on
  its closing half (`A -- "l" o---> B`), which Mermaid 12.2.0 reads the same
  way. Mermaid has no spelling for an unlabelled link that starts with a
  circle or cross, so `add_edge` refuses to build one (`INVALID_OP`) and says
  a label makes it writable (#640). A link read from authored `A o--x B`
  keeps its spelling and its warning; it is refused only once a block takes
  the marker's letter as its name.
- Block: a composite header that carries a link (`block:g["G"]:2 --> b`)
  keeps the composite's id, label and width, the link and the linked block,
  where Mermaid loses them. `verify` reports `block_header_link`, and the
  writer puts the link on its own line. The linked block is placed and
  shaped by its own declaration wherever that stands, so a later `block:b`
  keeps its children, label and width; a shape or label written in the
  header is used only where the declaration writes none.
- Block: a block declared again keeps the later declaration's children and
  width, where Mermaid drops them (`A --> h` followed by `block:h` with
  children). Its children keep the order they have in the source, a
  composite stays a composite when a later statement gives it a leaf shape,
  and `verify` reports `block_redeclared`, once per line, where Mermaid's
  reading differs: children it drops, a width it does not draw, or a leaf
  shape it draws in place of the composite, or a `columns` line it
  ignores. The `columns` of the first declaration Mermaid reads stand;
  where that declaration writes none, the first `columns` written for the
  block does, so a later declaration's only `columns` line is drawn.
- Block: a composite with no children of its own (`block:g` holding only
  `columns 2`, or only a block placed earlier) keeps a typed body, and the
  writer spells it with its `columns` line (`columns auto` where it has
  none), which Mermaid 12.2.0 reads as the same empty composite.
  `remove_block` of a composite's last child and `add_block` of a composite
  without children are written that way.
- Block: `verify` reports `block_link_chain` where Mermaid keeps only the
  last link of a chained statement such as `A --> B --> C`. Block warnings
  are reported at their authored lines in diagrams with `accTitle` or
  `accDescr`, and `A <== "l" <==> B` no longer draws a
  `block_link_start_marker` warning.
- Block: a `class` or `style` line is read wherever it stands, before or
  after the block it names, and `verify` reports `block_style_target` where
  Mermaid reads it differently: a `class` above the block's declaration
  (Mermaid drops that block), a `class a, b` list (Mermaid misses `b`), and a
  `style` on a block Mermaid has not read yet, never declares, or names in a
  list (Mermaid rejects the whole diagram). A `class` or `style` naming an
  undeclared id no longer rejects the diagram; it has no effect and is
  reported. A block only a composite header's link names counts as one
  Mermaid never declares.
- Block: a new `style` or `class` line written by a source-preserving edit
  goes below the declaration Mermaid reads, so Mermaid applies it.
  A `style` or `class` edit on a block Mermaid never declares (named only by
  a composite header's link or inside a chained link) is written by the
  canonical writer, which declares the block, so Mermaid draws it with its
  style or class; the result's `preservation` says why.
- Block: a class or style naming a generated id such as `block_generated_1`
  no longer attaches to an anonymous composite or spacer; generated ids avoid
  every name the source uses.
- Block: `update_block` works on a composite that holds a `space`, and an
  edit that would need a spacer's name is refused with a reason.
- Block: a link between a composite and a block inside it is drawn inside the
  composite's frame, so `add_edge` from a composite to its own child no longer
  fails verification; where another route or a label would meet it there, it
  takes another side, or the whole diagram keeps the earlier routes. The
  terminal output keeps such a link inside the frame too.
- Terminal: self-loops no longer run along a container border or across
  another link's arrow approach.
- SVG: Block composite and Use Case boundary titles start at the left like
  every other plain group, so a Use Case title no longer sits where routes
  cross the boundary header.
- Flowchart: circles, stadiums and ellipses with a crowded face are sized so
  every arrowhead on that face meets the outline within the arrival angle, and
  an end that wrapped round its own curved node is re-seated when that removes
  a crossing (mermaid#5094, mermaid-rs-renderer#29). Arrowheads that share
  such a face are spaced by the marker the look draws, and lane alignment does
  not pack them closer.
- Flowchart: large diagrams with many fan-ins and fan-outs lay out faster;
  bundling checks each trunk only against the routes beside it (150 nodes: 7.6
  s, was 11.1 s). Output is unchanged.
- gitGraph: commit-label tabs paint opaquely and hold their whole label, so
  branch and cherry-pick lines no longer show through labels. Sequence: a
  fragment title clears the lifelines under it whenever its tab does not hide
  them.
- Shapes and connectors are drawn with the numbers their SVG elements write,
  so certification proves the geometry actually written; a thick arrow whose
  end had a long binary tail no longer stays `unverified`.
- Paint certification reports text drawn over earlier line ink with no opaque
  cover between them, and proves cover by a rounded rectangle from its
  outline.
- Layout certificates state the smallest device scale their stroke-join proofs
  hold at (`minimumDeviceScale`, 1/16). A PNG drawn below it reports its paint
  certificate as `unverified` (`DEVICE_SCALE`).
- Sketch looks (hand-drawn, excalidraw, freehand, watercolor, chalkboard and
  the other rough and hybrid styles) get a paint certificate proved from the
  ink the sketch draws, instead of always `unverified` with `OUTPUT_SCOPE`.
  The SVG is unchanged. A sketched render takes longer, the cost of the
  certification it used to skip: about a third more over 38 benchmark
  diagrams, half as much again for larger class, sequence and state diagrams,
  and two to two and a half times as long for flowcharts (32 nodes: 14 ms to
  38 ms). Crisp output is not affected. With `layoutSafety: 'strict'`, a
  sketched render that certifies is now drawn; it used to be refused.
- Terminal: a note in a bottom-to-top State diagram keeps its closed frame;
  it had lost its bottom-right corner.
- Terminal: a short edge with markers at both ends, or a dotted or thick
  line, keeps at least one line cell between its markers at every padding
  (`│ B │◯╌◯│ C │`), so its line style still shows; tight paddings had drawn
  the two markers touching.
- Terminal: a Sequence `box` widens to hold the notes on its participants,
  so a note no longer sits on the box's border, and a note over participants
  inside a box (or across its border) no longer fails layout certification.
- Terminal certification: a Sequence fragment frame drawn along a `box`
  border now fails with `TERMINAL_FRAME_OCCLUDED` instead of passing; the
  layout still draws it there.
- Paint certification now reports `unverified`, not `passed`, in cases where
  a mark's ink can reach another's: a polygon card whose miter tip follows a
  repeated or closing point; a dashed curved connector with square caps; a
  stroke joined with `miter-clip` or `arcs`, now read as the widest join any
  renderer draws for reach and the narrowest for cover; and a dashed
  connector crossing a note it does not attach to.
- Sequence: a note, activation bar or fragment tab whose fill is
  transparent, translucent or `none` no longer cuts a gap in the lifeline (or
  the earlier bar) beneath it. Timeline: on a translucent page the rail runs
  through the period rings.
- Flowchart: self-loop arrowheads on curved and slanted shape sides now rest
  on the painted outline instead of standing up to 2px short; an edge end's
  crossing with an ellipse or curve is solved exactly from the painted path.
- Flowchart: document, tagged-document, lined-document, multi-document and
  paper-tape labels no longer overlap their wavy edges; these nodes are
  taller.
- State: a note with no room beside its state now sits where a dashed
  connector can reach its own state, in every direction, instead of beside
  another state with no connector.
- State: a note's dashed connector no longer runs through another note, and
  two notes beside one state no longer overlap; a later note keeps off the
  connectors of the notes placed before it, in every direction.
- Use case: in a left-right diagram, any number of arrivals on one side of a
  use case now meet its ellipse within 40° of square; a crowded use case grows
  taller to hold them. Two actors reaching one use case keep separate
  arrowheads.
- Use case: in a top-down diagram, a small use case with many arrivals on
  its top or bottom grows wider to hold them, so their arrowheads stay apart
  and meet the ellipse within 40° of square.
- Flowchart: arrows sharing a curved side (stadium, ellipse, cylinder) are
  spaced within the curve's square-on stretch when it holds them.
- In the sketch looks, gitGraph branch lines, the timeline rail and
  sequence/ZenUML fragment dividers are now hand-drawn like the lines around
  them instead of staying ruler-straight; branch lines and rail runs still end
  exactly at the commits and period rings they meet.
- In the open-box sketch looks, cylinders, horizontal and lined cylinders,
  displays and database shapes are drawn open like other boxes; the body no
  longer keeps a fill under an empty top cap.
- PNG: a label mixing Latin and CJK (or another script only an installed font
  covers) draws its Latin in the same face as pure Latin text; the installed
  fallback font now only fills the glyphs the bundled faces lack. Fonts loaded
  with `--font-dirs` or `--system-fonts` are not masked this way.
- Terminal: an arrowhead at a face with no drawn border (text, brace) now
  stands where the border would be, instead of two blank cells from its label.
- Terminal: Block shapes draw the same cue as the Flowchart shape they name;
  sequence message labels clear stacked activation bars; a class note sits on
  one line with its class, so its connector runs straight; a state note pushed
  below its state keeps its connector when other notes are present.
- Class: a third note on a class in a tight namespace now sits just outside
  the namespace beside its class, instead of a whole note lane away.
- Flowchart shapes no longer draw their own outline, rule or brace through the label. Small marks (hourglass, bolt, small, filled, crossed and framed circle, fork) put the label beside the symbol, and enclosing shapes (divided and window-pane rectangles, braces, horizontal cylinder, triangles, cloud) grow to hold it.
- Manual input (`sl-rect`), framed stop (`fr-circ`), lined process (`lin-rect`) and tagged process (`tag-rect`) draw their own symbols instead of duplicating the parallelogram, double circle, subroutine and card.
- Stacked rectangles, stacked documents, disk storage and horizontal cylinders hide the layers behind them and fill evenly.
- Data store, stored data (`bow-rect`), display (`curv-trap`), loop limit (`notch-pent`) and the disk-storage band use their conventional flowchart forms.
- Sequence boundary, entity, database, collections and queue participants keep their glyph's size at any label length instead of stretching to the label's width. The boundary's bar joins its circle with a stem, the entity's circle rests on a line tangent to it, the queue is a horizontal cylinder instead of a pill with a line through it, and the control's arrowhead sits on its circle's rim.
- gitGraph branch names and tags are centred in their pills with equal padding (left-to-right branch names used to touch the pill's right border), and top-to-bottom and bottom-to-top commit labels no longer cover their commit mark.
- Mindmap `)cloud(` nodes are drawn as a scalloped cloud instead of an ellipse, and circle, cloud and `))bang((` nodes grow to keep long or multi-line labels inside their outline.
- Terminal output (unicode and ascii) draws a flowchart database `A[("…")]` with rims inside its rounded ends, so it no longer looks like a rounded node; block `b[("…")]` databases use the same drawing as C4 databases, and an ellipse `A(-…-)` is drawn differently from a circle.
- Database cylinders are painted back to front, so a filled cylinder shows its whole top rim and only the near arc of its base. Flowchart and block cylinders drew the base's far rim across the body; C4 database cards did too since their outline was split for paint certification, where it crossed the last label line; the sequence `database` participant was drawn upside down, with the full ellipse at the base and a bare arc on top.
- In the sketch looks (excalidraw, watercolor, patent drawing, risograph and the open-box looks), a shape no longer shows the parts of itself that its own filled pieces hide: the far rim of a database cylinder (flowchart, block and C4 cards, where it crossed the last label line), the back sheets of stacked rectangles and documents, the far caps of horizontal cylinders and displays, and the back of a disk's band. Doubled glaze where pieces overlap is gone too.
- Flowchart edges end on the drawn outline of cloud, stored data (bow-rect), document, flag, delay, brace, data store, hourglass, bolt and fork shapes instead of stopping short at an invisible box, and fan-out from an hourglass or bolt no longer floats off the symbol. On a side where a shape draws nothing (the open side of a brace), an edge keeps the gap a plain text node gets. Several edges merging onto a fork or join bar reach the bar. An edge whose route first bends inside one of these shapes leaves from the side it reached instead of crossing the shape's body, a self-loop keeps its arrowhead on the outline and clear of the label, and fan-out from a notched rectangle or notched pentagon starts on the drawn outline. `verify` checks edge ends against the painted outline. A self-loop on a labelled symbol shape (bolt, filled, small or framed circle, fork) attaches to the drawn symbol instead of the box around it and its label, and paint certification can now prove an arrowhead that ends on a concave outline or on a shape's bare side line. Two branches leaving an hourglass start on the drawn symbol; they were moved to the midpoints of its box's sides, tens of pixels away.
- Mindmap nodes follow the sketch looks (hand-drawn, excalidraw, watercolor, freehand, pen-and-ink, blueprint, chalkboard, patent drawing, risograph and the rest) like flowchart nodes: their outlines are sketched and filled in the look's style instead of staying crisp, and a cloud node is one scalloped outline. Paint certification now checks each branch against the node outlines it passes. A curved branch is proved clear against the node's drawn outline, so one that only crosses the empty corner of a round or slanted node's box still passes; a branch whose ink does touch another node's outline is reported as a potential occlusion and the certificate is `unverified`, where it used to pass unchecked.
- Mindmap layout gives every subtree its own band and ends each branch's curve just short of its child's column, with a straight run into the child. A parent taller than its children no longer covers a neighbouring subtree, and a branch into a `))bang((` node no longer runs over that node's siblings. Node positions of maps that had no overlap are unchanged; only their branch paths gain the short straight run.
- Paint certification proves arrowheads against shapes drawn as one path (cloud, document, flag, delay, stored data, braces and the other path shapes), reading the painted path itself; an arrowhead under such a shape used to be `unverified` whatever it did, so their self-loops and most arrivals now certify. An arrowhead's border contact is credited only to an outline painted over the face it touches, so a bare filled face painted over an earlier outline no longer passes.
- Terminal output: bottom-to-top flowchart, state, use-case and agentflow diagrams no longer draw rounded, database, hexagon and trapezoid nodes upside down; each node keeps its upright drawing and label. Mermaid v11 `@{ shape: … }` nodes get their own terminal look instead of a plain box (wavy document foot, stacked side, divider rules, braces, triangle, cut corners and symbol cues), and an alias draws as its canonical shape. An edge leaving a side its node does not draw (the open side of a brace, a text node, a rectangle with an omitted border) starts on a plain line instead of a junction glyph. A bottom-to-top rectangle with `borders:` keeps the authored sides (a top border used to be drawn at the bottom) and the same gap between label and border as top-to-bottom. A side edge no longer runs along a tight document node's wavy foot, an edge leaving the doubled side of a stacked node joins it with `╟` instead of breaking it, the window-pane corner is `┌` instead of `┼`, and invisible links (`~~~`) no longer leave a junction glyph on their source node.
- Terminal output: a sequence message with a central connection (`()`) keeps its arrowhead beside the circle (`○◀───`) instead of losing it. Sequence `boundary`, `control`, `entity`, `database`, `collections` and `queue` participants each get their own cue instead of the plain participant box. An edge between document, tagged document, stacked document, divided rectangle and window-pane nodes runs straight; these nodes are one row taller so their band has a row at both ends.
- Terminal output draws every broken relationship line with the same glyphs in every family (`╌` across and `╎` down; `.` and `:` in ASCII): flowchart `-.->` used `┄`/`┆`, and class, requirement, block and swimlane lines used `╌` across but `┊` down. Dotted (`┈`/`┊`) remains only where a family tells dashed and dotted apart (C4 `lineStyle: dotted`, state region dividers). A note in a class, state or sequence diagram is drawn with a folded top-right corner (`◥`, `\` in ASCII) so it no longer looks like one more card, and its connector is a dashed line with no arrowhead. A dashed sequence self-message keeps its vertical leg dashed.
- Terminal class notes sit beside the class they annotate with a short connector, instead of below the whole diagram at the end of a long loop. Terminal sequence message labels sit in one gap between two lifelines, with a blank cell on both sides, and no longer overwrite or touch a lifeline they pass.
- ASCII terminal output writes sequence participant types as `<<boundary>>`, `<<control>>` and so on instead of `«boundary»`; Unicode output uses the same `<<…>>` as class and requirement keywords. ASCII mode refuses any line, marker or mark glyph outside printable ASCII. ASCII output of event modeling and ZenUML writes its separators and keyword brackets in ASCII (` - `, `<<create>>`); SVG, Unicode output and the typed body keep ` · ` and guillemets.
- Terminal cards and notes with a single connector on a face are as tall as their text; a lone port no longer stretches the face to five cells. Terminal certification reports a card painted over a container's border (`TERMINAL_FRAME_OCCLUDED`).
- Use case: in a left-to-right diagram a use case met by two or more separate relationships is drawn less flat (about 2.2 to 1), so every arrowhead meets its ellipse within 40° of square instead of lying along the flank. On the official examples no arrival is past 40° (worst 38°).
- Class: a second note on a class inside a tight namespace frame sits just outside the frame beside its class, instead of a whole note lane away.
- Radar ring labels sit on the ring they name. They were placed at the circle's radius, which on a polygon graticule falls outside the ring's straight edge.
- State notes sit beside the state they annotate (across a left-to-right flow, below or above it) and are joined to it by a dashed connector. A note used to be pushed outward in one direction only and had no connector, so in left-to-right diagrams it could land beside an unrelated state. A note on the inner branch of a top-to-bottom fork gets room beside its state, and a note beside a state ringed by self-loops is joined from the state's top or bottom face so its connector crosses no edge.
- State: in a left-to-right or right-to-left diagram, a note sits across the flow: `note right of X` below X and `note left of X` above it, centred on X, several notes on one side in a row, each joined by a short straight dashed connector. The room is reserved in X's own layer before layout, so the transitions route around X and its notes. Notes used to sit beside X, facing the transitions between layers, where a fork's branch or a fanning state left no seat; such diagrams were laid out up to seven times to make room. Every diagram is now laid out once. Top-to-bottom and bottom-to-top diagrams are unchanged. The side stays in the source and the SVG's `data-side` (see the divergence "State notes sit across a left-to-right flow").
- Notes look like notes in every SVG family: State, UseCase, Class and Sequence notes are drawn as a sheet with its top right corner folded, the outline the terminal already gave every note (`◥`). Each family used to draw a rounded rectangle of its own, which in State read as another state or a transition-label pill. Several notes on one side of a top-to-bottom State start from their places in one stack centred on the state, in authored order, as across a left-to-right flow; the first of six notes on one side used to be left without a connector.
- Terminal: each State note has a seat reserved in the grid with the states before any transition is routed, following the same rule as the SVG. Top to bottom a note sits beside its state on the declared side, level with it; left to right `note right of X` sits below X and `note left of X` above it, centred. Its connector is one straight dashed run from the state's face, and transitions route around the note instead of the note searching for space among them. Several notes on one side of a state share its seat, laid along the flow and centred on the state; a note past the state's face is reached by a connector that turns twice in the gap, so the state keeps its size. A state's self-loops take the face opposite its notes, as the SVG draws them; with notes on both faces they keep the right, the notes just past their labels, and the face keeps a lane for every note. Under `targetWidth`, notes wrap narrower than half the width where the drawing needs it to fit, to the widest wrap whose drawing passes terminal certification; where no wrap fits, the width error comes after two renders. Notes used to be placed after routing, stepped aside past transition strokes and joined by connectors with bends; a note that found no free path lost its connector. Diagrams without notes draw exactly as before.
- Terminal certification fails a route drawn along a card's or note's border (`TERMINAL_FRAME_OCCLUDED`), as it already did along a container's; a State transition run up a note's side used to pass.
- Terminal: where two flowchart or State transitions share a trunk, the junction has only the arms the routes draw from it. It was a fixed tee per direction, which left an arm leading nowhere (`┌┼────┼` in the first example of `docs/fork-differences.md`). Terminal certification now fails a route stroke with an arm that leads to no stroke, marker, label, card or port (`TERMINAL_ROUTE_STUB`).
- Terminal State: the divider between concurrency regions runs between them however they lie. Stacked regions whose bounds met on a row read as neither side by side nor stacked, and in a left-to-right composite with one long region the divider was drawn down through a transition.
- Terminal: a link between a database (or a document, divided or lined process) and a plain node level with it runs straight again where the link has its own port on each face. Since databases drew rims, the database's ports moved below its rim while the neighbour's stayed, so both reciprocal links between mermaid#8580's data store and worker stepped one row and a label sat on the step. Faces joined by a straight link along one row (or column) now keep the same band inset.
- Terminal: an edge label sits on a straight run of its own route, never over a turn. In 37 real diagrams (official flowchart #6, #7, #92 and #93, state #2 and #3, and user-issue diagrams such as mermaid-rs-renderer#122 and merman#189) a label hid a corner, a jog or a doubling back of its route, so the route read as straight or as ending at the label; the route now crosses the label straight, or the label moves to a straight run of the route. Those replacements are made after every route is planned, with the other routes in place, so a re-seated label cannot wall in a route planned after it. Certification reports `TERMINAL_LABEL_OVER_TURN` for an edge label whose own route does not run straight under it.
- Terminal: several self-loops on one face of a node nest, as Pele draws them, instead of stacking down the face: each leaves above and returns below the loops inside it, the first authored loop outermost so the labels read down the face in authored order (as the SVG stacks them), one-line labels on the loop's outward run. nullean/mermaider#49's four loops beside Ready take 16 rows instead of 29, one column wider by default (85) and two at its narrowest fit (71 instead of 69); mermaid#8706's two take 4 rows instead of 10, two columns wider (40), and mermaid#5060's two no longer cross other routes. Loops on a right face with multi-line labels still stack.
- Terminal: a route no longer doubles back along its own run. It left a spur leading nowhere: `├──┬────╴` beside each of mermaid#8706's self-loops at 40 cells, whose wrapped labels turned the loop back inside the reach its approach reserves, and `╶OK─┬` where mermaid#1712's route ran past its label's middle and back. The turning point is dropped unless that would turn round the route's first or last run. Of the real diagrams' terminal renders (default width and 40, 60 and 80 cells, Unicode and ASCII), 50 in 12 diagrams had such a spur; none do now. Terminal certification fails a route stroke that ends in open space, away from its marker, label and ports (`TERMINAL_ROUTE_STUB`); each cell of such a spur meets the next, so it used to pass.
- Terminal Gantt: a diagram with no tasks (official gantt #6) owns what it draws, its title, section labels and the `No tasks scheduled` notice, as a scheduled chart owns its title and section labels, so its terminal certification passes. It was `unverified` (`TERMINAL_CELL_OWNER_UNAVAILABLE`); the drawing is unchanged.
- Terminal Class, ER, Requirement, C4, Block and Swimlane: a link between two cards whose facing sides leave room for a straight line runs straight. Each side spaced its connection points on its own, so official Class #22's `Customer "1" --> "*" Ticket` left Customer one column right of where it reached Ticket, and official ER #0's `places` left CUSTOMER a row below ORDER's point once ORDER's card became three rows tall (both bent twice in a short jog). The two points now meet on one row or column where both sides have room, off the corners and compartment dividers and clear of the side's other connection; a side with three or more connections keeps its even spacing. Over the real diagrams' default terminal renders, needless jogs fall from 71 edges in 44 diagrams to 23 in 11 (on main: 70 in 39); no render is wider or taller.
- Terminal Architecture: a link between two cards whose facing sides leave room for a straight line runs straight, however many links share either side. Each side spaced its connection points evenly in authored order, so official Architecture #1's MCP, whose left side takes three links, met DB1 and DB2 a row off where they left and both bent twice in a short jog. Each side's points now move to the rows (columns) that straighten the most of its links, keeping their order, one cell off the corners and their distance apart; a link whose other end is that side's only connection may move that end too. Over the real diagrams' default terminal renders, needless jogs fall from 23 edges in 11 diagrams to 4 in 4 (all 19 in 7 Architecture diagrams go); no render is wider or taller.
- Terminal (Flowchart, State and Swimlane): a self-loop and its label stay inside the container that holds their node, one cell clear of its frame. mermaid#5876's `.provide` loop ran out across ActorLogic's right side with its label outside it; the frame now grows to hold the loop and label. A Swimlane group nested in a lane grows the same way for its tasks' loops. Certification fails a self-loop or its label that crosses or runs along that frame (it passed before). Over the real diagrams only mermaid#5876 changes (121 cells wide, was 114).
- Terminal (Flowchart and State): a subgraph with its own direction whose child subgraphs and members no link touches lines them up along that direction in source order, as the SVG does. mermaid#6337's LR SessionManager and FeatureHandlers stacked their composite states in a column and its TB Server, ClientUI and WebSocketEvents set theirs side by side; linked composite states (ClientMobX's stores) also follow their links in their group's direction. Over the real diagrams only mermaid#6337 changes (470 cells wide, was 855; 577 rows, was 536).
- Terminal State: each concurrency region is an owned container bounded by its composite's sides and its dividers, and terminal certification holds a region's states, and the transitions between them, inside it. A divider drawn through a region or across a transition between two of its states (as before the inclusive region comparison above) now fails certification instead of passing. No drawing changes.
- State: `verify` reports the advisory warning `NOTE_NEAR_OTHER_STATE`
  (naming the note, its state and the other state) for a note the layout left
  beside or nearer another state than its own. It does not change the
  drawing's certification, fail `verify`, block typed edits or make strict
  layout safety refuse.
- Canonical Flowchart text names nodes in the model's order, so written and
  formatted diagrams draw as the model does; isolated nodes used to be
  written after the edges and read back later.
- Source-preserving edits place a new ER `class` after its entity instead of
  falling back to canonical text.
- Mutation results in every channel (library `applyOps`, CLI, MCP, hosted MCP
  and Code Mode) report warnings on the lines of the text they return; a
  warning's `line` could count lines differently from that text (comments
  and frontmatter included).
- Setting an AgentFlow node's shape keeps it in its flow and edits an inline
  `@{ shape }` in place; a node declared with `@{…}` used to leave its flow.
- Class notes sit beside the class they annotate on the nearest free side, including west of the leftmost class, instead of a far lane or a column past the diagram, and never straddle a namespace frame.
- Top-to-bottom and bottom-to-top gitGraph lanes are spaced by their commit labels as well as their branch names, so a commit id or tag no longer runs across the next lane, and merge and branch routes go around the labels.
- The C4 legend draws each swatch as a miniature of the element it names: only external elements are dashed, the stroke matches the cards, and the person swatch is the same figure as a person card.
- Arrowheads on curved outlines (ellipse, circle, stadium end, cylinder cap) arrive within 40° of the outline's normal instead of lying along a flank. An arrival is moved only to a seat that adds no crossing, shared run, run under a group title, run along its own node's border or label conflict, and with `mergeEdges: false` never onto another arrival's seat; where no such seat exists it keeps its seat. The angle is a goal of the endpoint repair, not part of the route contract, so a steep arrival that stays does not make `verify` report `LAYOUT_UNCERTIFIED` (on the official use-case examples none of the 53 arrivals is past 40°, down from 9; the worst is 38°, down from 70°). A seated arrowhead keeps its whole marker on the last straight run. Use cases are placed and routed as ellipses, so association, include and extend arrowheads meet the drawn outline, and associations merged onto one use case certify as a single arrowhead. Some routes gain a bend where the arrival turns to meet the outline.
- Flowchart: seating arrowheads on curved outlines no longer slows large diagrams with many circles or stadiums: each candidate seat is checked only against the routes, captions, groups and nodes beside it. Output is unchanged. A 150-node graph of circles and stadiums with 450 edges renders in about 14 s instead of 45 s.
- `verify` no longer reports `DECISION_BRANCH_UNLABELED` for the hourglass (collate) symbol, which is not a decision. Route scoring no longer treats diamond facet points as ports on an hourglass, checks routes against the painted outline of sloped, notched and triangular shapes, and judges ellipse endpoints on the ellipse.
- Route scoring treats a labelled flowchart symbol (small, filled, crossed and framed circles, hourglass) as filling its whole box, so a route through the corner of its label no longer counts as clear.
- Flowchart layout of cloud and other outline-routed shapes no longer repeats the outline measurement for every edge; the output is unchanged.
- In the sketch looks, marks that are meant to be solid stay solid: state start and end markers, fork and join bars, filled and framed circles, journey score dots and timeline period markers were given the look's hachure or wash fill and could read as hollow. The timeline rail is drawn as runs between its period markers, so it no longer shows through them. Sequence lifelines and stacked activation bars no longer show through activation bars, notes and fragment tabs; the crisp drawing is unchanged pixel for pixel, but a covered lifeline is now a group of line runs in the SVG. The C4 person figure is solid on the card and in the legend. A sketched connector's arrowhead is painted over its own line, as in the crisp looks; in hand-drawn, excalidraw, pen-and-ink, freehand, watercolor and blueprint the thick sketched stroke used to run across the head. In the SVG the connector's invisible carrier keeps its identity and data attributes but no longer carries the markers; an invisible element without identity after the sketched strokes draws them.
- In the sketch looks, the dividers inside class, ER and requirement boxes are sketched like the box around them instead of staying ruler-straight. gitGraph commit marks stay solid and crisp, as filled marks do.
- Wardley dependencies and evolution arrows no longer run through the marks of components they do not attach to when authored points lie in line; they turn around each mark with 4px clearance, and pipeline frames grow to hold the turn. Paint certification now proves slanted and dashed straight connector segments clear of cards, so diagonal Wardley links no longer leave the certificate unverified.
- C4 database cards (`ContainerDb`, `SystemDb`, `ComponentDb`) are drawn as a
  body, side walls and two caps, like Flowchart cylinders, instead of one
  elliptical-arc path. Paint certification can now prove an arrowhead ending
  on a database's wall or cap clear of its fill, so those diagrams certify
  instead of reporting `POTENTIAL_OCCLUSION`. The bottom cap's back arc is now
  drawn.
- Paint certification on the direct-drawing path (the default outside tests)
  no longer reports XY chart, or Quadrant, Radar and Journey with
  `useMaxWidth`, as unverified: the root `max-width` cap is declared on the
  retained document evidence. Timeline and Architecture write paint on each
  mark instead of through group or root CSS custom properties, so they certify
  too, and a timeline with several colour families now colours each period in
  its own family; colour inlining used to give every period the last family's
  paint. Timeline palette values that could fetch or break out of an attribute
  are rejected.
- Repeating an identical layout request (`layoutMermaidWithReceipt`,
  `verifyMermaid`) reports the same receipt as the first call. A warm
  position-cache hit used to raise `layoutCertification.checks.operations`
  (pie: 12194 cold, 14694 warm) because the cached copy no longer shared frozen
  prepared text with the fresh layout. Geometry, SVG bytes and cold counts are
  unchanged.
- Text measurement gives an emoji sequence (a keycap such as 1️⃣ or #️⃣, a
  flag, a ZWJ sequence such as 👨‍👩‍👧‍👦, a skin-tone or tag sequence) the
  width of one emoji, as the PNG output and colour emoji fonts draw it. A
  keycap measured as its digit, so a label holding several overflowed its box
  in SVG and PNG; a family, flag or toned emoji measured as the sum of its
  components and left a wide empty margin. Monospace text gives a keycap two
  cells, as the terminal already did. `TEXT_MEASUREMENT_CONTRACT` is now
  version 5 and records the rule as `emojiSequences`. Text without an emoji
  sequence measures exactly as before.

- Terminal output gives a tag-sequence emoji such as the flag of Scotland
  (🏴󠁧󠁢󠁳󠁣󠁴󠁿) two cells. It took one more cell per tag character, eight in
  all, so the box around it was drawn six cells too wide.

- Text measurement, terminal output and the PNG output share one rule for
  which grapheme clusters are one emoji (Unicode emoji keycap, flag,
  modifier, tag and ZWJ sequences), so a cluster is one emoji in all of them
  or in none. A keycap needs U+FE0F: `#` followed only by the keycap mark
  (U+20E3) measured and drew as an emoji keycap in SVG and PNG but took one
  terminal cell; it is now `#` with an enclosing mark everywhere. A joiner
  after a digit or symbol (`1` U+200D) no longer makes it measure as an
  emoji, a toned text-style emoji such as ☝🏽 takes two terminal cells (it
  took three), and a skin-tone modifier after an emoji that takes none (🎉🏽)
  measures as the two glyphs it draws as.

- `idPrefix` keeps every SVG resource and reference pointing at the same
  thing. A document that already held both `arrowhead` and `p-arrowhead`
  came out with two markers named `p-arrowhead` (and `p-p-arrowhead` for an
  encoded ID), so edges drew the wrong marker; now an ID that already has the
  prefix keeps its name and a collision gets the next free `-N` suffix that
  no existing or unresolved reference uses. References written with XML
  character references, such as `u&#114;l(#a)`, are rewritten, while
  tag-like text inside CDATA, attribute text and `<style>` comments is left
  alone.

- Final SVG admission (`applyOutputSecurityPolicy`, `verifySvgDocumentEnvelope`)
  now rejects documents an XML parser rejects that it used to accept: a
  non-breaking space, byte-order mark or other non-XML space after the root
  (a leading byte-order mark is still accepted), `&#X41;`-style references
  (XML requires a lowercase `x`), qualified attribute names whose local part
  starts with a digit (`p:1`, `xmlns:1`), and two namespace prefixes that
  name the same URI once XML decodes it (literal tabs and newlines become
  spaces, and references are expanded exactly once). An inherited
  `Object.prototype.styleStart` can no longer make admission accept elements
  inside `<style>`.

- A typed sequence edit could write source Mermaid 12.2.0 rejects for
  activation balance ("Trying to inactivate an inactive participant"):
  removing `A->>+B` left the `deactivate B` (or `B-->>-A`) after it, and
  moving a message or a fragment, removing a fragment or a participant could
  do the same. Such an edit is now refused with `INVALID_OP` naming the line
  that would deactivate an inactive participant, and what to do: keep an
  activation before it, or remove that deactivation first. Authored lines are
  never dropped to balance an edit. Source that already deactivates an
  inactive participant still reads and verify still warns
  (`sequence_inactive_deactivation`); an edit is refused only when it adds
  such a deactivation.

- A statement written before the entity it applies to is read as the author
  meant, reported and written where Mermaid applies it. Mermaid 12.2.0
  accepts these but ignores the statement: a flowchart `class` before its
  node, link or subgraph (inside a subgraph before its `end`), a flowchart
  `click` before its node, a Class `style` or link before its class, and a
  Class `classDef` before the `cssClass` or `:::` that gives a class its
  style class. `verify` reports `UNSUPPORTED_SYNTAX`
  (`flowchart_statement_before_entity`, `class_statement_before_class`,
  `class_classdef_before_style_class`; the cssClass case keeps
  `class_css_class_before_class`), and the canonical writer, which already
  writes them after their entity, gives Mermaid the author's meaning. A
  flowchart `click` before its node, which ours ignored as Mermaid does (and
  a canonical rewrite then deleted), now links the node.

- A Class class's own `style` is drawn over its style classes, and a style
  class given later over one given earlier, whatever the order of the lines,
  as before; but Mermaid 12.2.0 draws a class's paint in statement order (the
  last `style` or classDef setting a property wins, `classDef default`
  included), and nothing said so. `verify` now reports `UNSUPPORTED_SYNTAX`
  where the authored order makes Mermaid draw otherwise:
  `class_style_before_classdef` on a `style` above the classDef of the
  class's style class setting the same property, and `class_classdef_order`
  on a classDef Mermaid draws over with a later one (two style classes
  written against the order given, or `classDef default` below a style
  class). The message names the classDefs, classes and properties, never a
  value. The canonical writer, which already writes `style` after every
  classDef, now also writes `classDef default` and each class's style classes
  in the order ours draws them, so Mermaid draws the rewrite as ours.
  Source-preserving edits checked only that a statement stood after the
  entity it needs; one could leave a `style` above a classDef setting the same
  property (editing `style B stroke:#333` to add `fill` above `classDef hot
  fill:#f96`, or a new `style B` beside a `style A` above it) and stay local
  while Mermaid drew the classDef's fill. Every candidate is now checked: the
  new or edited line is written on the side of the kept one where Mermaid
  draws ours, or the edit falls back, naming the two lines (`leaves "style B"
  before "classDef hot", which Mermaid 12.2.0 draws over it on B`). An
  authored pair is kept only exactly as authored. Paint the renderer refuses
  (`INVALID_STYLE_COLOR`) is refused as before in either order and position,
  and is not compared.

- ASCII and Unicode output of densely overlapping graphs, such as a 30 × 30
  `&` fan, a complete 40-node DAG or a 20 × 20 class relationship table,
  failed as `INTERNAL_ERROR`, a 50 × 50 fan only after ~94 s. Terminal work
  ceilings now throw `TerminalWorkLimitError` (`TERMINAL_WORK_LIMIT`, reported
  as `RENDER_FAILED` with origin `source`), and composing the owners of shared
  route cells is counted, so these refuse within about 5 s. 26 × 26 and
  28 × 28 fans, which drew in about 30 and 40 s, now refuse the same way.

- `RENDER_OPTION_NOT_APPLICABLE` now names the families an option really
  affects. `padding` is consumed by Requirement, Block, Packet, Kanban and
  Event Modeling, `nodeSpacing` by Event Modeling and `layerSpacing` by
  Requirement, which no longer warn; `shadow` draws on C4 and ZenUML cards
  (no warning) but on no XYChart, Pie, Quadrant, Gantt, Mindmap or GitGraph
  shape, which now warn instead of silently ignoring it.

- State ids holding a combining mark or a non-ASCII digit (`é` written
  decomposed, `x٣`, `一¼`) and ER entity names holding any non-ASCII
  character (`éx`, `a😀`, `a¼`) are read, drawn and edited like other names.
  Mermaid accepts them; they used to fall back to opaque source that the SVG,
  PNG and terminal renderers refused.

- `render_png` and `render_ascii` describe `options` with the registered
  Looks and Palettes, as `render_svg` does; all render tools share one
  description.

- Render tools report config warnings for the `mermaidConfig` the caller
  passed (hosted `render_svg`/`render_ascii`/`render_png`, local `render_png`,
  `am render --options`), such as an unknown `flowchart.madeUpKey` or a
  misspelled `theme`, in `warnings`; before, they reached only the console.

- A JSON-RPC response object posted by a client is accepted and ignored
  (hosted: HTTP 202, no body; stdio: no reply) instead of being answered with
  `-32600`. `notifications/initialized` sent with an `id` is a request and is
  answered (`-32601`) instead of being swallowed.

- Agent-facing docs: the site publishes the skill's `references/hosted-mcp.md`
  that `SKILL.md` tells hosted agents to read; the getting-started hosted
  `render_svg` example nests `style` and `seed` in `options`; generator and
  audit comments no longer appear in `agent-instructions.md`, `start.md`,
  `SKILL.md` or `am --agent-instructions`; `/docs/mcp/` and the skill page list
  the local server's six tools; `/errors/verify-failed/` names every
  error-severity code instead of claiming only structural warnings block. The
  guide explains `SCALE_RANGE_EXCLUDES_ZERO` and says `BELOW_READABLE_SIZE` and
  `PNG_FONT_COVERAGE` are PNG raster warnings, not verify codes. The build now
  fails when a served skill file names an unpublished reference or a published
  page shows hosted arguments `/mcp` rejects.

- Sequence facts and `describe` (text, tree, summaries) show participant
  names, message text, titles and fragment captions as the renderers draw
  them: `participant A as "Alice"` reads `participant A : Alice`, not
  `"Alice"`, and `<br/>` reads as a line break (`\n` in facts), as in
  Flowchart facts. The typed body and serialized source are unchanged.

- Sequence notes are in facts: `note over A,B : text` (also `left of` /
  `right of`) and `preserved-note#<segment>.<index> …`, including notes
  inside `rect`, `critical` or note-bearing fragments.

- `am describe --json` carries `warnings` in every format (`text`, `facts`,
  `json`), as the MCP `describe` tool does.

- A valid diagram no longer fails to render because no layout candidate passed
  certification. Since group containment and the other hard checks became
  refusals (a9a71f0c, and the #449-era candidate loop), about 2.6% of
  generated subgraph flowcharts in the default look, and up to 12.6% in
  `accessible-high-contrast`, failed every render with "No certified layout"
  and verify reported `INTERNAL_ERROR`. With the default `layoutSafety:
  'report'`, Flowchart and State (and Architecture placement, and every
  family's final geometry check) now draw the candidate with the fewest
  misleading violations, then the fewest violations, then the first in
  candidate order. A failed final paint proof (covered text or markers, a
  connector across an unrelated card) also renders now, as it already did on
  rough backends, unless paint falls outside the final viewport. `receipt.layoutCertification.geometry` records the
  candidate drawn and its failed checks, and verify returns `ok: false` with
  the new error-severity `LAYOUT_UNCERTIFIED` warning per failed check
  (`violation`, `targets`) or `GROUP_BREACH` for containment. `layoutSafety:
  'strict'` still refuses; candidates that would lose or change content,
  clipped paint and broken layout-pass contracts (for example an
  `alignLabeledSourcePort` metric budget) remain `INTERNAL_ERROR`.

- `execute` failures now say where the agent's own code failed:
  `error.location` is the 1-based `{ line, column }` of an uncaught error (or
  of the token where code that does not parse stopped), on both the hosted and
  stdio servers, with no runner frames or host paths. A caught `e.stack` is
  left as the engine produced it; its `user.js` / `codemode.ts` frames are one
  line below the agent's line numbers.

- Make repeated `verify` calls in one process (`am batch`, the stdio and hosted
  MCP servers, library loops) report the same warnings as the first call.
  Cached layouts lost the proof that a bundled route's bends are deliberate,
  so later calls reported spurious `ROUTE_HITCH` warnings.

- Rebase declaration positions when grouping states after transition removal,
  and preserve inferred declaration order across edits to legacy state bodies.
- Reject region removal that cannot preserve both composite and surviving
  region directions in Mermaid source.

## 0.5.6 — 2026-11-02

### Performance

- Load the native PNG rasterizer only when PNG rendering reaches rasterization,
  avoiding its initialization for parsing, verification and SVG rendering.
- Reuse one captured request and positioned result for SVG/PNG action rendering,
  removing duplicate positioning work.

### Fixed

- Keep SVG/PNG action hit regions aligned with the drawing when render options
  have stateful getters. Isolate mutable projections from cached geometry and
  reject unsupported projections before drawing hooks run.
- Detect moved dashes in the Chromium resolved-scene CI comparer while accepting
  equivalent path encodings and symmetric dashed reversals.
- Prepare website test fixtures once per invocation instead of reusing stale
  output after repeated dirty build-config edits. Keep the editor build child's
  deadline within its existing 60-second test budget.

### Changed

- Use one agent operating guide across the CLI, installed skills and website.
  `am init-agent` includes an offline copy and pins MCP configuration to the
  installed package version.
- Enforce layout-repair dependencies and route-write restrictions while retaining
  the existing pass order, placement rules and geometry budgets.
- Use Bun 1.4.4 for CI and release/deployment builds, avoiding Bun 1.4.2's
  independently reproduced pipe-GC subprocess hang. Install a payload comparison's
  base Bun through npm so it works in browser containers without `unzip`.
- Share qualified build artifacts, select documentation checks for recognized
  Markdown changes, and verify exact npm identity before MCP registration.
  Strengthen executable-example, fresh-output and JSON-RPC checks.
- Remove redundant verification gates, unused pass metadata and historical raw
  measurement packets from the current checkout. Immutable links retain access
  to the archived evidence; maintained generated public references remain.

## 0.5.5 — 2026-10-31

### Changed

- Generate website MCP tool lists, verification wording and backend-limit
  documentation from shared authorities; repair family navigation and obsolete
  contributor commands and links.
- Add `bun run release:prepare VERSION [--date YYYY-MM-DD]` to update version
  projections and run their existing generators together. Failed generation
  restores prior file contents; preparation leaves publication explicit.
- Consolidate the release checklist, record completed 0.5.4 delivery, and
  separate the current backend contract from dated design and experiments.
- Keep directory-submission records in repository-only project documentation
  rather than shipping operational status snapshots in the npm package.

### Fixed

- Preserve distinct XY axis ticks for tiny and large finite ranges, and avoid
  overflow when projecting a range that crosses both numeric extremes.
- Treat soft hyphens and zero-width spaces as discretionary line-break hints
  in pixel and terminal text, preserving authored source positions and styles.

### Added

- Expose resolved scenes through Code Mode and agent capability discovery, with
  on-demand painted primitive declarations and typed unsupported-artwork errors.
- Add `am verify --markdown` to check Mermaid fences with physical document
  lines while keeping ordinary verification and Markdown rendering behavior.

## 0.5.4 — 2026-10-30

### Fixed

- Render 128-card Class chains with Agentic and 128-entity ER chains with either
  backend without exhausting paint certification or falling back to another
  backend. Preserve authored identities and directed relationship endpoints.
- Give independent self-loops and labelled relationships separate channels
  where they previously shared unrelated connector segments. Reserve source
  and target arrowhead clearance separately and measure the complete straight
  terminal run, including redundant waypoints. Crowded fixed ports can still
  prevent a short terminal from being extended.
- Keep Scene group inspection and emitted paint consistent for joins, open and
  closed paths, and transforms. Preserve immutable text ownership in private
  cache copies while keeping public copies independent.

### Performance

- Reuse spatial queries in ER layout and paint certification, choosing linear
  scans for small query batches and rebuilding indexes after routes move.
  Supported sparse ER diagrams with 4,096–5,000 entities complete certification
  within the existing 400,000-operation allowance; Agentic retains its
  4,096-node cap. Avoid duplicate scene capture and immutable text processing
  on large ER renders.

### Changed

- Stop opening release-to-do issues automatically when deployment skips an
  unpublished version. Keep the warning and Actions summary; verified
  deployments still close existing release-to-do issues.

- Refresh MCP directory evidence, submission requirements and dated publication
  status, including Smithery's 31 October service transition.

## 0.5.3 — 2026-10-29

Includes the 0.5.2 changes below. Its registry publication was blocked when
GitHub could not allocate a macOS arm64 runner; its source tag is retained.

### Fixed

- Keep styled arrowheads clear of connector bends in Flowchart, Architecture,
  Block, Class, Requirement, C4, Event Modeling and Gantt dependencies by
  reserving the painted marker depth plus 4 px of straight shaft through
  routing and rounding.
- Run the required macOS release build and rendering contracts on a standard
  Intel macOS 26 runner. Windows coverage, the rendering suite, build heap
  allowance and verified-artifact publication gates are unchanged.

## 0.5.2 — 2026-10-29

### Fixed

- Parse long same-line Flowchart chains without rescanning the remaining
  chain for each node's edge-ID diagnostic. Preserve the existing syntax
  warnings and source-map spans.
- Align ELK routes whose straight runs differ only by floating-point roundoff
  as they are read back, so wide Class diagrams with padded cards keep their
  card contacts instead of refusing to render, and Flowchart, State, ER and
  Requirement routes start exactly orthogonal.
- Render Class diagrams with rounded relationship corners, such as the
  `publication-figure` style, when a relationship must bypass a namespace
  header, including nested namespaces.
- Render publication-styled Flowcharts with compound long links when joined
  route sections differ only by floating-point roundoff, retaining their
  endpoint contacts and existing route-safety checks.
- Keep Flowchart relationship ends readable: clear endpoint labels and styled
  arrowheads, symmetric grouped fan-outs with safe caption seats, and distinct
  terminals for differently painted or separately captioned relationships.
- Reject shared buses that imply invisible or differently painted relationships,
  including replacements that introduce a new misleading overlap without
  increasing the overlap count.

## 0.5.1 — 2026-10-29

Includes the 0.5.0 changes below. That version's npm and MCP Registry
publication was blocked by the macOS declaration build; its GitHub source tag
is retained.

### Fixed

- Give release-platform builds a 4 GiB Node old-space limit so tsup's declaration
  worker can finish on macOS runners. The limit applies only to the build step;
  rendering smoke tests and verified-artifact publication retain their checks.

## 0.5.0 — 2026-10-28

Changes since 0.4.1, including the unpublished 0.4.2 development cycle.

### Added

- Explicit source-preserving edits for opaque Class and Flowchart diagrams
  across library, CLI, MCP and editor-worker workflows. Class supports adding
  members and removing owned whole-line members; Flowchart supports label
  overrides and owned node renames. Edits retain other source bytes and require
  complete native-model read-back; ambiguous ownership, dependencies and
  semantic changes outside the requested edit are refused atomically.

- Serve existing Markdown directly from the canonical API, warning and error
  page URLs when GET/HEAD requests prefer `text/markdown`, with page-specific
  discovery, `Content-Location` and cache-safe `Vary: Accept` headers.

- Generate the website's library reference and Markdown download from the
  canonical API documentation, with task-first examples, runtime-derived option
  defaults, source/release version information and a separate advanced reference.

- Export synchronous `renderResolvedScene` and `RESOLVED_SCENE_VERSION = 2`
  from the main entry. Resolved parts retain their Scene nodes and expose
  backend-painted paths, text runs, concrete paint, transforms and expanded
  markers without a browser. The returned SVG matches `renderMermaidSVG`;
  unsupported artwork fails with its owning part instead of being dropped.

### Performance

- Source-preserving edits avoid duplicate Flowchart parsing when authored and
  rendered parser inputs are identical, and avoid redundant Class quote-provenance
  work when the authored grammar is unchanged. Distinct text interpretations
  retain independent read-back. Local edit-kernel measurements do not establish
  an end-to-end CLI, MCP or browser speedup.
- Published Node bundles compact whitespace without rewriting syntax or renaming
  callable exports. The package keeps its existing exports, resources and lazy ELK
  boundary.
- Benchmarks retain verified packed inputs, dependency locks, complete peer
  observations and explicit cache/assertion policy. Scoped findings and remaining
  competitor gaps are in the benchmark report linked from the documentation hub.

### Known limitations

- The #363 decision record distinguishes generous reads from portable
  structured output. Quadrant text/style exports, unsupported Architecture
  IDs/icons and empty Class output retain named limitations; Class, Quadrant
  and Architecture also have accepted-source reader gaps. The decisions are
  complete, but those runtime follow-ups remain in `TODO.md`.
- These source changes do not establish publication or deployment. Default
  verbatim wrapper preservation is distinct from canonical rewriting;
  successful structural verification alone is not a general lossless-editing
  guarantee.

### Fixed

- GitGraph string exports preserve authored values through Mermaid reload;
  Class namespace admission and Kanban authored-source provenance retain their
  respective identity and text contracts. Marker certification checks the
  serialized marker paint and placement used by the shipped SVG (#572).

- Preserve Class direction-like label text in portable exports, refuse lossy
  empty Class and unrepresentable Quadrant labels, and share Ishikawa/Sankey
  header handling between direct rendering and typed reads (#548–#552).

- Canonical writes preserve empty accessibility descriptions using native
  metadata comments, protect directive-looking Kanban labels and metadata,
  and move C4 global metadata out of nested boundaries. Sequence message IDs
  that collide with keyword prefixes stay diagnosed and source-only rather
  than entering a typed body with no portable spelling.

- Resolved scenes report the input diagram's registered family. Both State
  headers return `state` instead of their shared `flowchart` rendering family.
  Resolved Scene version 2 records this metadata change; SVG artwork and part
  ownership are unchanged.

- Use one vocabulary for diagram families, source objects, Scene parts,
  resolved primitives and typed-family narrowing across reference docs,
  website guidance, CLI help and agent discovery, retaining existing API names.

- Sequence terminal output retains fragment headers and dividers inside wide
  participant boxes, including combined `box`/`alt`/note cases, in both ASCII
  and Unicode. The historical witness remains pinned in the test suite.
- Architecture layouts separate expanded aligned group frames and reconcile
  cross-group alignment after child reordering, preserving complete group contents
  and routing from the final endpoint positions.
- XY charts wrap rotated axis titles into the authored canvas height and reserve
  their complete multiline gutter, preserving fixed chart dimensions and text.

- Kanban edits retain keyword-like column and task IDs such as `kanban` and
  `kanban-board` in Mermaid-readable source, preserving labels and membership.
- Mixed labelled and unlabelled parallel edges can use a clear target-side
  corridor when a feedback loop blocks the source-side jog. Placement reserves
  the full painted label halo and retains prior routing when the label cannot
  fit the proposed lanes.
- A copied or stale `bundle` route certificate can no longer hide a hitch.
  Exemptions remain bound to the routes constructed by the shared-trunk,
  symmetric-convergence and parallel-lane producers.
- Losing cosmetic centering proposals retain the previous feasible geometry.
  Straight-route repairs retain canonical ports unless higher-priority conflicts
  improve. Four generated valid-flowchart failures now render.
- Wildcard HTTP listeners advertise a connectable loopback URL while retaining
  their configured bind address and bearer-token policy.
- Lazy browser SVG loading fetches ELK only when placement needs it, and keeps
  one admitted request across deferred dependencies. Ordinary native rendering
  avoids declaration-ledger reconciliation and full text inspection evidence;
  strict, verify, extension admission and final paint/security checks remain.
- An inexpensive Scene admission cannot bypass a later strict cross-check.
- Class layouts preserve authored `ns:` IDs, actual namespace ancestry, empty
  namespace frames and freestanding notes. Notes-only terminal output retains
  its content too.

### Maintenance

- Retire copied discovery/API inventories, the empty-divergence pin and
  exclusions-ledger hygiene gates. Keep live generated discovery, executable
  divergence behavior and shipped/external artifact integrity checks.
- Family portfolio selects four distinct inputs for all 23 native families.
  Degenerate-route failures always retain their complete diagnostic report.

### Earlier fixes

- `verify` on a source string checks the request `render` makes from that
  string, including its `%%{init}%%` and frontmatter config. It used to check
  a canonical copy that drops that config, so it measured a different layout
  (for example ignoring `flowchart.rankSpacing`) and passed sources `render`
  refuses: raw `themeCSS`, an unsafe `themeVariables.fontFamily`, or spacing
  so large the canvas exceeds its cap. These are now `RENDER_FAILED`.
- Refused config no longer makes `parseMermaid` and `verify` throw: config
  the admission refuses (a reserved key such as `__proto__`, nesting or size
  past its bounds) is a new `CONFIG_REJECTED` parse error, which `verify`
  reports as `RENDER_FAILED` with origin `config`. `verify` reports any
  non-empty source that fails to parse (a syntax error, frontmatter that is
  not valid YAML, a diagram over a work limit) as `RENDER_FAILED` with the
  parser's message, not `EMPTY_DIAGRAM`, and suppressing that finding no
  longer makes such a source verify `ok`. A work limit only the render path
  enforces (state nesting) no longer escapes `verify` as an exception.
- `verify` on a Flowchart or State diagram whose render fails (refused config
  such as raw `themeCSS`, or a layout past the canvas cap) still reports the
  findings it reads from the diagram itself (`LABEL_OVERFLOW`,
  `EDGE_MISANCHORED`, `UNKNOWN_SHAPE` and the advisory lints) beside
  `RENDER_FAILED`, so fixing the config does not surface them one at a time.
  A refused color is still the whole finding.
- A registered family whose parse hook throws no longer makes `parseMermaid`
  and `verify` throw: the throw is a `FAMILY_DESCRIPTOR_CONTRACT` parse error,
  which `verify` reports as `RENDER_FAILED` with origin `config`.
- A State transition to a state that another composite or concurrency region
  already holds (`state B { y }` then `state A { x --> y }`) draws the
  transition across to it. Each mention used to add the state to every
  composite, which the layout refused as a duplicate (`INTERNAL_ERROR`). The
  first composite to mention a state owns it; Mermaid moves it into the last,
  a difference recorded in `docs/project/divergences.md`.
- A parsed State diagram, and the source `serializeMermaid` writes for it,
  lay out as its source does. The writer put every declared state and
  composite block ahead of the transitions, so a state described or declared
  after the transitions that introduce its siblings (including one a
  `C:::hot` shorthand declares) moved in the layout, and `[*]` nodes were
  renumbered. The writer now keeps each scope's states in the order the source
  creates them, the typed body lists them in that order (it used to list
  declared states first), and a `[*]` inside composite `X` is `X_start`,
  `X_start2`, … (`X_end`, …), numbered within `X` rather than across the
  diagram. Top-level ids stay `_start`, `_start2`, ….
- A State diagram that names a state `_start` or `_end` (or `_start2`, …)
  keeps its `[*]` start and end nodes. The generated pseudostate took the
  author's id, so the start node vanished into the authored state and
  `verify` still reported `ok`; a generated id now skips any an author wrote.
- A Flowchart, State, Sequence, Class or ER diagram with a frontmatter title
  and nothing else draws its title, as every other family does and as its
  terminal output already did. Flowchart and State used to fail the render
  (`LayoutCertificationError`: the title fell outside a 0×0 canvas); Sequence,
  Class and ER drew an empty canvas without it. `verify` still reports
  `EMPTY_DIAGRAM`.
- A `theme` config value that is not a string (`%%{init: {"theme": 5}}%%`)
  no longer crashes every render and makes `verify` report `INTERNAL_ERROR`.
  Like an unknown theme name, it names no theme and the default colors apply.
- The MCP `describe` tool no longer reports success for a source that does
  not parse in its default text format. Every format returns `ok: false`
  with the parser's errors (text also keeps its prose line), as JSON and
  facts did and as `am describe` exits non-zero.
- A parsed diagram drawn from its canonical body (Flowchart, Timeline, Class,
  ER, Journey, Architecture, any source-preserved body, and extension families
  that render canonically) renders, lays out and verifies under its authored
  config wrapper (frontmatter title and config, `%%{init}%%` directives), as
  its source and its serialized output do (an edited diagram already did).
  `renderMermaidSVG(parsed)`, `layoutMermaid(parsed)` and
  `verifyMermaid(parsed)` used to drop that wrapper for a freshly parsed
  diagram, losing the title, theme and spacing the saved source would draw.
  `renderMermaidWithActions` takes its target regions from that layout, so
  under a frontmatter title they sat a title band above the targets the
  output draws, for a source string too; they now cover them.
- A state diagram that reopens a composite state (a second `state A { … }`
  block, one-line or not) draws one state A holding both blocks' states, as
  Mermaid does. Each block used to add its own container with the same id,
  which the layout engine could not resolve, so the render failed. A stays
  where its first block is, a block reopening a `--`-split composite
  continues its last region, and the first block's `direction` holds. A
  later block's label labels A, joined with any other label or description
  as one composite's are (`state_composite_description` where Mermaid
  rejects them). The readings that differ from Mermaid's are recorded in
  `docs/project/divergences.md`.
- Sankey and XYChart SVGs draw the canvas that `layoutMermaid`, `verify` and
  `renderMermaidWithActions` regions describe. The final paint check
  over-measured their ink (half a line width past the butt-capped ends of
  XYChart axis and grid lines, which end on the canvas edge; far past the ends
  of thick Sankey ribbons, and twice their width in every direction once a
  ribbon's control point had been rounded), so the SVG widened its `viewBox`
  beyond the layout's bounds (an XYChart's 700×500 became 701×500.71, a
  Sankey's 648×448 became 672×464.59 or as much as 1728×1194.67) and drew the
  whole diagram scaled down inside the same width and height. A Sankey ribbon
  thicker than its bend, which folds past the node it meets, now widens the
  canvas to hold that ink.
- A diagram whose ink touches the canvas edge only by floating-point noise
  keeps its canvas. A Journey actor legend title whose top came out at
  -3.6e-15 made the SVG floor its `viewBox` to `0 -1 409.43 373` against the
  layout's 408×372; the final paint check now treats ink within 1e-6 of the
  edge as on the canvas.
- An XYChart line series clamps a value past the axis range to the plot edge,
  as a bar already does, and keeps its value (`verify` still reports
  `VALUES_OUTSIDE_RANGE`). The line used to run off the plot, and the SVG
  widened its `viewBox` to hold it (`0 -457 1622.6 1159` for one out-of-range
  value), drawing the chart at under half size. Where the plot meets the
  canvas edge, it now leaves room for the marks centered on that edge: a line
  point's cap or dot at a linear x-axis end, the last tick there, and the end
  grid lines and ticks of a chart with no title or value labels beside them.
  Each of these widened the `viewBox` by a pixel or two. A line point's
  measurement footprint is the part of it inside the plot.
- Font families may be double-quoted, as Mermaid's own default
  `"trebuchet ms", verdana, arial, sans-serif` is: the font option,
  `fontFamily` config, theme variables, Journey font config, style-role fonts
  and Architecture group fonts accept them. A font written into a style
  attribute or stylesheet is written single-quoted; a `font-family`
  attribute escapes the quotes. A quote that does not close, a name holding
  the other quote character, and whitespace other than space and tab stay
  refused.
- Paint inspection applies enclosing group opacity to inline connector labels,
  including hidden labels, consistently with the SVG writer.

- Journey `taskFontFamily` and `titleFontFamily` config values are written
  into CSS only when they are safe font-family lists; an unsafe value (one
  that closes the rule or fetches with `url()`) is ignored with an
  `INEFFECTIVE_CONFIG` warning instead of restyling the whole diagram.
- C4 relationships between facing cards of different heights run straight.
  Ports spaced evenly along each face sat a few pixels apart, which drew a
  small dogleg on each such relationship.
- Drawings that disagreed with their certified paint now draw it: a Pie
  slice's role or semantic-slot border and its highlight emphasis, which
  stylesheet rules overrode; abstract, static and non-ASCII Class members,
  which painted in SVG's default black instead of the member ink; a Journey
  `titleFontSize` in `em`/`ex`, which drew squashed. (A Journey title's letter
  spacing is now on its `<text>` too, but its per-glyph spans already drew it.)
  Sketch styles now draw Radar areas with the translucent fill and opaque
  outline the default style draws, XYChart series lines with round caps and
  joins, and a done Gantt bar's border. Under a sketch look stacked with a dark palette
  (for example `watercolor` with `dusk`), Architecture labels, Journey task
  text and Timeline event text take the sketch's legible ink instead of a
  family stylesheet's dark ink.
- Context codecs preserve entity-derived tags, emphasis and backslash-n as
  literal text beside authored formatting in Flowchart, ER, Sequence and Class.
  Parsed aliases and labels retain their meaning through edits and reload;
  typed entity-looking strings remain literal without caller pre-escaping.
- Sequence aliases, messages and notes share prepared display text with their
  graphical and terminal projections. Physical message line breaks serialize
  as Mermaid break markup. Class members and annotations share their display
  formatter with layout and label metrics (CONS-46).
- Sequence text holding a character reference is text on every surface. The
  renderer decodes references before reading statements, so `&#35;hash` hid
  the rest of a message as a comment, `&#59;` split it and failed the render,
  and `&nbsp;`, which that decode leaves as written, split it too. The typed
  body read the undecoded source, so `A->>B: a &amp; b` became two statements
  there and `verify` reported `RENDER_FAILED`. The SVG and terminal renderers,
  the typed body and its lints now read one Sequence text: XML references
  decode to their characters, except that `#` and `;` read as `#35;` and
  `#59;`, and an HTML name such as `&nbsp;` reads as `#nbsp;`, so each draws its
  character (`&amp;nbsp;` still draws `&nbsp;`, and `R&D;`, which names no
  character, still ends its statement). Parsed diagrams and their
  serialization draw what the source draws, and serialization writes text
  Mermaid reads (`a & b`, `#35;`), escaping an `&` that would read back as a
  reference. `verify` reports `UNSUPPORTED_SYNTAX` with
  `sequence_named_reference_semicolon` where pinned Mermaid ends the statement
  at a named reference's `;`.
- Class namespace labels use the same break and formatting rules in native and
  typed rendering. ER attribute diagnostics measure rendered columns rather
  than entity spellings or grammar delimiters. C4 relationship receipts retain
  literal tags and untransformed text under graphical casing and tracking.
- Flowchart labels affected by upstream's quote preprocessor remain readable
  and receive `UNSUPPORTED_SYNTAX` with `flowchart_preprocessor_quote_rewrite`;
  canonical output uses a portable entity spelling (#372).
- State descriptions, aliases, transition labels and notes retain literal `%%`
  in text contexts. Mindmap labels, icons and class payloads retain that text
  too; actual comments still follow their grammar context. State block-note
  lines beginning with `%%` intentionally remain note content (#372).
- ER edits retain entity order and group ownership through export and reload,
  including removing the entity or relationship that first introduced them
  (#372). The old BUG-10 estimate of about 0.6% of fuzzed edits is historical,
  rather than a measurement of this candidate.
- Journey admits title, section and task labels made entirely of line breaks.
  Intentional empty Pie, Architecture, Journey and XY edits succeed when their
  emitted source renders; standalone verification still reports emptiness
  (#367).
- Canonical YAML output preserves whitespace-only scalar lines and trailing
  newlines. Frontmatter boundaries retain supported footer indentation without
  consuming block-scalar content (#367).
- Class relationship markers keep their authored endpoint through unrelated
  edits, serialization and reload (#406). Semantic facts now include marker
  ownership, both-ended marker kinds and shaft style; existing fact strings
  remain, but callers using `checkMermaid` with `exact: true` must include the
  new facts. `docs/api.md` gives a complete-set migration example.
- Class dashed diamond relationships retain their shaft style independently
  of endpoint markers. Native parsing, edits, serialization, SVG/Scene and
  terminal output support two-ended and mixed lollipop relationships, including
  escaped endpoint identities. Public relation operations accept endpoint and
  shaft metadata and refuse contradictory combinations. Exports keep required
  backticks on reserved endpoint identities, including attached notes and links,
  and write relationship label/cardinality line breaks as Mermaid markup.
  Both Code Mode SDK declarations accept parse → narrow → edit workflows;
  the full declaration exposes the new relation fields.
- Checked and declarative Class edits accept the supported `lollipop`
  relationship kind, matching direct typed mutation (#407).
- Class `add_member` and initial `add_class.members` reject LF/CRLF that
  would split a member on reload; bare CR is also rejected under the
  single-line member policy (#408). Literal backslash-n and ordinary
  single-line member text remain supported. Blank/comment-form members,
  accessibility directives and decoded line breaks are refused too; initial
  member arrays are copied so a caller cannot change the returned diagram
  through the supplied array.
- XY-chart titles wrap to the configured canvas width and reserve space above
  the plot, keeping long titles visible in vertical and horizontal charts.
  Verification names titles that cannot fit the configured title-space budget
  with `LABELS_HIDDEN`, rather than omitting them silently.
- Timeline periods whose names begin with `Timeline` retain their labels and
  events in SVG, terminal output and verified layout.
- State rendering rejects unknown statements with a named `RENDER_FAILED`
  diagnostic instead of returning a partial diagram. Explicit `state Idle`
  declarations retain isolated states in both the editable model and drawing.
  Canonical labels write `<br/>` breaks so normalized multiline text survives
  re-parsing and verification. Unmodeled statements and floating notes fail
  explicitly rather than being silently omitted. Harmless slash comments
  remain preserved; recognized legacy layout directives render known topology
  and warn that their layout behavior is not applied.
- Class edits prune empty unlabeled namespaces and refuse to erase explicit
  labels. Labeled parents retain surviving descendants in valid nested exports;
  directly authored empty namespaces remain source-preserved and non-editable.
- Two labeled edges from a decision diamond to the same rectangle render on
  separate, outline-anchored routes with readable labels.
- Flowchart and sequence `@{ … }` metadata is read as YAML, as Mermaid reads
  it: escapes such as `\t`, `\x41` and `''` work, and metadata Mermaid rejects
  (`'a}b;c'`, `\'`, unknown escapes, duplicate keys, an unquoted `^`, an empty
  sequence `@{}`) is a syntax error. Keys are case-sensitive, and a multi-line
  block is block YAML.
- `participant B@{ "alias": "Y" } as B` is labelled Y, as in Mermaid. A typed
  sequence diagram keeps `actor A@{ "type": "participant" }`, and relabelling a
  participant named by a metadata alias inside a block sticks.
- Frontmatter that is not valid YAML is rejected ("Mermaid frontmatter is not
  valid YAML: …"; CLI exit 4) instead of being ignored. Frontmatter the old
  reader dropped (a multi-line quoted value closed under its key) now applies.
- A label with an unknown tag (`A[a<c>d]`), or a Gantt, XYChart, GitGraph or
  Radar label containing `<b>`, renders instead of failing with
  `RENDER_FAILED`; unknown tags are drawn as text.
- Class notes, State block notes and Gantt section titles break at `<br>`, as
  Mermaid does.
- ASCII and Unicode output no longer shows `<b>`, `**`, `*…*` or `~~` markup in
  formatted labels, and the layout meta's `projectedText` is the text the cells
  show. A Quadrant label with `<br>` no longer breaks the terminal frame, and
  Quadrant axis labels render their formatting instead of showing tags.
- `LABEL_OVERFLOW` measures Pie, Timeline, Gantt, XYChart, GitGraph and Radar
  labels as drawn, counting `<br>` and tags as characters.
- A gitGraph with no commits verifies as `EMPTY_DIAGRAM`, like every other
  family's bare header.
- A blank diagram saved from `createMermaid` re-parses typed wherever Mermaid
  11.16 accepts the bare header. Bare `pie`, `journey` and `timeline` headers
  render the empty chart Mermaid draws instead of failing, and a titled or
  axis-only XY chart is typed and no longer reported as empty. A blank Sankey
  still fails, as in Mermaid.
- A trailing `%%` comment is ignored where Mermaid's grammar ignores it: Pie,
  XYChart, Quadrant (except titles), Radar, Architecture and GitGraph
  statements, and Gantt headers and keyword statements. When typed
  serialization drops such a comment, verify reports `COMMENT_DROPPED`.
- Source whose meaning is clear but which Mermaid 11.16 rejects is drawn, and
  `verify` reports `UNSUPPORTED_SYNTAX` on its line, naming the construct and
  the spelling Mermaid reads: a bare `classDiagram` header (what a blank
  `createMermaid('class')` saves); a `%%` comment after a class declaration, in
  a namespace or after `}`; unquoted Quadrant text Mermaid's lexer does not
  read as text; Architecture titles, icons and ids outside Mermaid's terminals;
  a trailing `%%`, or `\"`, `\`, `%` or an empty name, in ER quoted text; a
  `linkStyle` index past the links above it; `A @{…}` spacing and mixed-stroke
  text arrows (`A -- b ==> B`); a participant declared in a second `box`.
  This records the original 11.16 compatibility pass. The current 12.2 grammar
  accepts the previously rejected Architecture title punctuation. Remaining
  writer limits and source-preserved extensions are distinguished in the #363
  decision record; serialization does not repair every such extension. A
  flowchart node id holding `--` or `-.` is still rejected when its meaning is
  unclear.
- Flowchart: a `;` inside an asymmetric label (`A>x;y]`) is label text, and
  `@{` inside a quoted label no longer turns the diagram opaque.
- ER relations written without spaces (`id1||--||id2 : label`) parse and draw.
- A sequence message whose text is only a `#…#` comment (`A->>B: #a#`) draws
  an empty message instead of an empty SVG.
- A typed `add_participant` or indexed `add_message` no longer reorders
  participants when the saved source is parsed again.
- The renderer and the typed body now read participant, node and group
  creation the same way, and follow Mermaid 11.16 where the order was a
  tie-break: `activate` creates no participant; `properties` and `details`
  lines create theirs; a box does not list an actor created before it (the
  frame still draws it); `style X` creates node X where it stands, so a
  style-only node is drawn. Repeated node/entity mentions have one deterministic
  subgraph owner and are drawn once; the mention-specific tie-break and other
  decisions are documented in the #363 record.
- `examples/index.json` lists the 16 Style × Palette example cards as
  `stylePaletteExamples`; they were the only rendered cards missing.
- `am batch --help` documents `--jsonl`.
- `llms.txt` lists `am serialize` among the CLI verbs.
- Radar's emphasized outer ring draws with `stroke-width: 2.1` instead of
  `2.0999999999999996`.
- Flowchart labels read Mermaid's `#quot;` as `"`, and a `\` inside a quoted
  label is literal, as upstream has no escapes there. The serializer writes
  `"` as `#quot;`, so labels containing `"` or `\` round-trip and upstream
  reads the output.
- An apostrophe in a flowchart label no longer hides the statement separators
  after it (`A[it's];B[y]`).
- Serialized flowchart labels and subgraph titles are quoted wherever upstream
  would reject the bare form (a bracket, `|`, `"`, `@` or `;`, or a leading
  `/`, `\`, `-` or `~~~`); a rectangle labelled `/a/` no longer re-parses as a
  lean shape.
- The ASCII render's layout data projects flowchart labels with their `*` and
  `~`, as drawn.
- A later bare `participant X` or `actor X` no longer changes a sequence
  participant that already exists; as upstream Mermaid does, only a naming
  declaration (`as …` or a metadata alias) changes its label and type.
- Sequence participants that only a preserved block creates (`rect`,
  `critical`, `break`, `box`, nested blocks, a note inside a `loop`, a
  `create` line) are now part of the typed body, facts and structural counts,
  in upstream's order; the blocks stay byte-for-byte.
- `set_participant_label` on a participant no declaration names now declares
  it right after the statement that first names it, so re-parsing keeps the
  participant order.
- Compositing a translucent colour over another no longer returns channel
  values a rounding error above 255 (`#0F05` over white).
- ER entities keep their subgraph and position through serialization when the
  relation that created or placed them is removed but another relation still
  uses them; entities that must come before a subgraph's entities are declared
  before it opens.
- An ER entity that only a `style` line creates keeps its `class` through
  serialization.
- Flowchart plain labels keep `*`, `**` and `~~` as literal text, as upstream
  Mermaid does; only markdown strings (`` "`…`" ``) format them. `LABEL_OVERFLOW`
  counts those characters as drawn.
- Flowchart node, edge and subgraph labels trim leading and trailing
  whitespace, as upstream does, and typed `add_node`, `set_label`, `add_edge`
  and `add_subgraph` trim their labels the same way. Label whitespace is no
  longer preserved.
- Serialized flowcharts quote a node label or subgraph title containing `;`,
  and write a subgraph title's line break as `<br>`, so the output re-parses.
- Sequence participants that only a note names (`note left of A: …`,
  `note over A,B: …`) are now part of the typed body, facts, describe output
  and structural counts, in the order upstream Mermaid creates them.
- ER entities that only a relation declared no longer disappear from the
  serialized source when that relation is removed; the serializer declares
  them in place, inside their subgraph.
- Pie and Radar diagrams with a gapped palette theme variable (only `pie2`, or
  only `cScale1`) now render instead of failing with an internal snapshot
  error; the set slot uses the authored colour and the others keep their
  defaults, as upstream Mermaid does.
- Bounded horizontal XYChart terminal allocation by output width and kept
  target-subgraph frames disjoint from outside nodes and sibling containers.
- Preserved valid Unicode subgraph identifiers and rejected malformed explicit
  identifiers instead of silently treating them as labels.
- Canonicalized IPv6 MCP origins, recognized loopback literals, and corrected
  package-runner quickstarts to invoke the published package and `mcp` command.
- Fixed the local MCP server hanging at 100% CPU, or crashing, when a client
  sent `render_png` alongside Code Mode `execute`. Bun releases before 1.4.0
  left a `node:vm` `timeout` armed after the call returned, and it killed the
  host code that ran next. On Bun, the MCP server now requires 1.4.0 or later
  and exits with an explanation on older releases, and `execute` refuses to
  run on them. The startup PNG warm-up, which only masked the same defect, is
  removed.
- Updated React browser recipes to use the lazy browser entry, with asynchronous
  loading, cancellation, and visible error handling.

### Added

- Prepared-text reuse, certified forest layout and bounded positioned-result
  reuse are enabled by default, with startup opt-outs. Their limits and selection are
  documented in `docs/project/flagged-performance-experiments.md`.
- Added a `BELOW_READABLE_SIZE` raster-legibility warning: when `fitTo` or an
  explicit `scale` rasterizes the smallest configured text below the new
  portable `minLabelPx` floor (provisional product default 9px; `0` disables;
  CLI `--min-label-px`), receipt-bearing PNG renders carry structured evidence
  through library callbacks, CLI stderr and `--json`, local/hosted MCP
  `render_png`, and browser diagnostics. Text-only agents can now detect when
  measurable configured text falls below the selected floor; this bounded
  warning does not certify whether an image is readable.
- Added Sankey as the 16th built-in diagram family, with Mermaid-compatible
  `sankey` and `sankey-beta` CSV syntax, deterministic SVG, PNG, and ASCII
  rendering, typed agent editing, and support across the library, CLI, MCP,
  website, and full and lazy browser bundles.

### Changed
- Extension core compatibility now follows the 0.5 release line. External
  extensions declaring only `^0.4.0` must explicitly declare support for 0.5;
  the Scene contract remains version 2. Bundled descriptors bind to their
  shipped core version.
- Every built-in family's shapes, text and connectors are now written by one
  SVG writer from the typed fields paint certification reads, so a render's
  certificate describes the drawing it ships. Families no longer attach their
  own SVG strings, and family stylesheets no longer paint marks (paint is
  written on each element; hover and tooltip rules remain). SVG bytes change:
  attribute order, inline paint and omitted SVG defaults. Default-style
  rasters of the 562-input corpus are unchanged apart from Sankey link
  opacity (at most 3/255 per channel) and the anti-aliasing of the Sequence
  actor link-menu glyph. `verify` no longer compares each mark with its SVG,
  which the writer makes hold by construction.
- `verify` no longer blames the diagram for a defect in Agentic Mermaid. A
  render-path failure raised by one of the engine's own consistency checks or
  by a runtime error such as a `TypeError` is the new Tier 1 error
  `INTERNAL_ERROR`; its `defaultRender` says whether an ordinary render still
  produces output (`succeeds-unchecked`, unchecked) or throws (`fails`).
  `RENDER_FAILED` now covers faults in the source or its configuration only,
  and its new `origin` field says which. `am verify`, `am mutate` and
  `am describe` exit 4 when every error is `INTERNAL_ERROR`; a typed edit is
  accepted when its only errors are the same `INTERNAL_ERROR` defects the
  diagram already had; `am capabilities --json` lists each code's possible
  `origins`. Authored values that reach the Scene's range, extent and
  identity checks (a negative stroke width, an oversized canvas, a reused id)
  stay `RENDER_FAILED`. Invalid render options, Style inputs and theme fonts,
  and sources too long for the request receipt (with their configuration),
  are now typed refusals rather than plain runtime errors.
- The npm package no longer ships `docs/mutation-testing.md`; mutation testing
  and its CI jobs are gone. The repository no longer commits generated reports,
  receipts, upstream-corpus hashes or eval evidence, and `CLAUDE.md` records
  how contributors decide what is a bug, what to test and what to commit.
- Typed Quadrant and Architecture bodies quote titles and labels where
  Mermaid needs the quotes, so a typed edit no longer writes source Mermaid
  rejects. Typed Architecture labels are Mermaid's reading of the title
  (`["API"]` gives `API`, not `"API"`). Architecture mutations validate ids and
  icons with Mermaid's terminals and refuse a label with a backslash; Quadrant
  mutations refuse a label that needs quoting and contains `"`.
- A whole-statement `id@{ … }` for an id that is not a declared edge declares
  node `id`, as Mermaid does; it used to be dropped when it carried no node
  keys. `@{ label/icon/img }` values are written as YAML double-quoted strings.
- The lazy browser renderer detects the family from the header line alone and
  loads the source normalizer with the family. Its initial download falls from
  42.2 KB to 4.4 KB gzip. The HTML5 named-entity table (about 23 KB gzip) is
  fetched only when a diagram displays a named entity other than `#amp;`,
  `#lt;`, `#gt;`, `#quot;` or `#apos;`, so Pie's download shrinks by about
  21 KB and no family's grows by more than 1.6%.
- Internal rules that had several copies now have one: a body-utils module for
  optional fields, insert positions and label overflow; one plain-record
  check, deep-freeze and Scene walk; one set of Code Mode membrane traps; one
  XY chart layout for both orientations; one WCAG luminance and contrast
  implementation; one capability-report cache check; one SVG-hooks module per
  family shared by the sync and lazy renderers; one Mermaid entity codec, one
  YAML reader, one label display rule and one trailing-comment rule. Rendered
  output is unchanged except where an entry above says otherwise.
- Docs that list every family, MCP tool, CLI verb, render format or warning
  code are generated from the registry or marked `<!-- complete: <registry> -->`;
  a marked list that misses any member fails the doc checks, so a change that
  adds two members at once can no longer leave a list behind. A new doc check
  fails on a relative link, backticked repository path, or `bun run`/`npm run`
  script that does not exist. The MCP protocol-version lists are generated
  from the server constants, and `AGENT_NATIVE.md` and the agent-usage runbook
  now list `describe_sdk` among the hosted tools.
- Warning-code descriptions have one source, `src/agent/warning-catalog.ts`,
  and a code without a description fails typecheck. The website's per-code
  pages, the `AGENT_NATIVE.md` warning tables and the tier notes printed by
  `am --agent-instructions` are generated from it. Descriptions that
  contradicted `verify` are corrected: `RENDER_FAILED` also covers
  unrecognized headers, invalid theme colors and layout errors;
  `INEFFECTIVE_CONFIG` also covers unknown fields and invalid values;
  `LABELS_HIDDEN` covers quadrant point labels; `ROUTE_UNEXPLAINED_BEND`
  applies to flowchart and state, not class and ER; and `NODE_OVERLAP` is
  listed for every family it checks.
- Agent guidance now says one thing everywhere: write Mermaid source directly for
  a new diagram, then parse, verify, and render it; use `buildMermaid` /
  `createMermaid` when generating a diagram programmatically, and typed
  mutation for edits. `am --agent-instructions`, `llms.txt`, `am init-agent`,
  the Code Mode SDK declaration, and the skills previously disagreed.
- `am verify --help` lists the warning codes from the runtime registry, grouped
  by severity.
- Updated the `brace-expansion` development override to the first 5.x release
  patched for GHSA-rgw5-rvv9-x895.
- Updated the transitive `fast-uri` override to 3.1.7 for GHSA-qw65-cvwx-89v3
  and GHSA-58mr-gqgx-xq4g (first raised to 3.1.5 for GHSA-7p8r-x3mc-p8w7, then
  3.1.6) and pinned transitive `undici` to 7.29.1 for GHSA-rfgv-xxqx-mfg5 and
  GHSA-w293-vg96-wgc3 (first pinned to 7.29.0 for GHSA-4cwx-7wf7-3272).
- Pinned transitive `ip-address` to 10.4.0 (first pinned to 10.3.1 for
  GHSA-mwp4-54f8-5fhr).
- CI, release, and deploy now run on Bun 1.4.2 (was 1.3.13), and
  `package.json` declares `engines.bun` `>=1.4.0`. At the switch, the only
  website payload change was the editor bundle, 4,770 raw bytes smaller.
- `am capabilities --json` (and the site's `capabilities.json`) no longer
  carries the `sectionA` audit summary. Building it pulled the repository-only
  Section A report, upstream syntax manifest, and characterization index into
  the published `am` bin: `dist/am.js` shrinks from 1.35 MB to 90 KB, the
  packed tarball by 201 KB, and `am capabilities` runs about 40% faster. The
  full report stays available in the repository (`bun run section-a-report`,
  `docs/project/section-a-capability-report.md`).

## 0.4.1 — 2026-07-30

Metadata release for MCP directory listings; no rendering changes.

### Added
- Added human-readable titles to every MCP tool and published canonical directory-listing and hosted-service privacy documentation.

## 0.4.0 — 2026-07-28

### Added
- Added a hosted-MCP skill reference with exact direct-tool request shapes,
  declarative edit recovery, response acceptance rules, privacy/size fallback,
  and the distinction between MCP `tools/call` and tool arguments.
- Added a production-executable deterministic hosted-request oracle. It extracts an agent's
  `{tool, arguments}` proposal, validates the exact production tool schema, and
  executes verify, describe, mutate, build, and schema-discovery requests
  through the production core instead of scoring tool-name keywords alone.
- Added a fail-closed Codex evidence materializer that restores the complete
  final assistant message from immutable JSONL traces, preserves the harness
  artifact when necessary, and binds every trace/output to an explicit execution
  receipt before rubric grading.
- Added content-addressed raw eval evidence bundles, independently verifiable
  preparation/execution/materialization receipts, and `iteration` (three-run)
  versus `release` (five-run) completeness profiles.
- Replaced four label-only skill ablations with blind removal-based arms and
  added safe root-manifest rebasing for multi-skill ablation targets and patches.
- Added an executable skill-eval evidence gate: private holdout hydration,
  targeted evaluator sabotage across every text assertion type, exact-checkout
  task preparation with gradeable artifact paths, and a pinned repeated-run
  cohort requiring slice, all-graded-assertions, deferred semantic-judge,
  trigger-classification, latency, token, and cost reporting.
- Added a deterministic 60-example Mermaid family portfolio with an exact quota
  of four provenance-bearing inputs for each of the 15 registered built-ins,
  complementing the syntax-broad but heavily flowchart-weighted documentation
  corpus.
- Added a pinned official MCP conformance CI lane for the current `2025-11-25` initialize path and the applicable `2026-07-28` release-candidate discovery, tool-list, HTTP-header, caching, and stateless scenarios. Its strict expected-failure baseline contains only probes that require unadvertised optional methods or harness-only diagnostic tools; new failures and stale baseline entries both fail CI.
- Added a committed MCP protocol-input matrix covering required per-request metadata, header mirrors, request-id correlation, version/transport boundaries, batch rules, notification silence, and unadvertised methods. The response corpus now records those negative wire contracts explicitly.
- Expanded the skill benchmark from 31 to 39 cases, including direct hosted tool selection, schema-error recovery, hosted-size fallback, underspecified quality goals, and a repository-grounded MCP scope audit. Every case now carries domain, difficulty, trigger-type, and success-goal taxonomy, and the manifest audit reports no prompt/assertion leakage.

### Changed
- Skill evidence preparation now separates the neutral model workspace, frozen
  fixtures, and treatment skill checkout; filters unrelated skills, strips
  treatment paths from control rows, deterministically randomizes runs, and
  writes content-addressed preparation receipts over workspace bytes, full
  model stimuli, prepared tasks, fixtures, and selected treatment trees.
  Comparison fails unless the two treatment trees differ while workspace,
  fixtures, stimuli, schedule, treatment paths, and manifest remain identical.
- Skill reports now include all-graded-assertions pass rates alongside mean
  assertion fractions, count deferred semantic-judge rows separately, and use
  `imperfectPositiveRows` / `negativeBehaviorViolations` for
  answer-quality failures. False-positive and false-negative terminology is
  reserved for the autonomous trigger classifier.
- The hosted-MCP release cohort uses executor-specific model identities: the
  ChatGPT Codex profile records the accepted `gpt-5.4-mini` alias while the API
  profile retains the dated snapshot.
- The hosted workflow now gives exact production-valid state-mutation and
  class-build patterns and forbids provider-qualified or invented hosted tool
  names, closing the concrete schema guesses found by repeated model runs.
- MCP discovery and initialization now advertise a tools-only capability surface. The server no longer claims empty prompt or resource namespaces, and unadvertised `prompts/list`, `resources/list`, and `resources/templates/list` calls return Method Not Found instead of synthetic empty results.
- Protocol revision claims are now transport-exact: hosted Streamable HTTP serves `2025-03-26`, `2025-06-18`, `2025-11-25`, and the `2026-07-28` release candidate; local stdio omits batch-mandatory `2025-03-26`; and local HTTP+SSE remains `2024-11-05` only. `server/discover` and unsupported-version errors report the same exact list.
- Layout comparison reports both example-weighted and family-balanced adverse rates, so a large flowchart sample cannot hide a regression in a small family. The Mermaid documentation corpus now records its exact upstream commit, sample counts, and legacy 12-family scope instead of implying complete registry coverage.
- Recorded the owner-configured production WAF budget for the hosted MCP (`10 requests / 60 seconds / source IP`, block) and closed the route-scope promotion gate after the account owner confirmed that one dashboard rule covers both compute-capable POST paths: `/mcp` and `/.well-known/mcp`.
- Validated the deployed endpoint through the official `@modelcontextprotocol/sdk@1.29.0` client across the real Cloudflare edge: server `0.3.2` negotiated `2025-11-25` without a session, returned the exact nine-tool surface, and completed a real `render_svg` call.

### Fixed
- Fixed the hosted direct-tool eval inputs: the mutation case now supplies an
  actual source fixture, the build objective names an unambiguous class
  relationship, schema recovery requires an executable `describe_sdk` request,
  and optional read-only inspection no longer fails an otherwise safe
  clarification response.
- Fixed the hosted-request oracle so it binds exact source bytes and requested
  detail fields, proves class relationship direction/kind structurally, and
  rejects extra JSON blocks, trailing explanation, and almost-correct requests.
- Fixed the current harness integration by materializing a checkout-root runner
  manifest for harness 0.6.0, recording explicit model/reasoning execution
  provenance, and checking every compared report against the exact prepared
  task and run-output digests.
- Fixed the Codex evidence wrapper accepting an aggregate harness exit code of
  zero when every provider task had failed. It now verifies the declared
  harness package version and fails closed unless every expected task has a
  successful provider receipt, complete observations, a final agent message,
  and a non-empty output.
- Fixed evidence archives that contained run outputs but omitted the workspace,
  fixtures, and treatment trees needed to verify their causal input receipts.
  Bundle verification now recomputes those digests after extraction.
- Replaced the earlier non-causal/manual hosted summary with a generated
  five-run comparison over 160 executions. The candidate improves the tune-set
  deterministic/executable and all-graded pass rates from 55% to 100% while the
  no-skill control is unchanged; the record discloses 20 deferred semantic rows
  per variant and does not generalize the public tune-set result to the
  unexecuted private holdout.
- Fixed Codex evidence grading against 500-character normalized message
  summaries, which truncated otherwise-valid final JSON requests and created
  false failures. Grading now materializes the full final trace message first.
- Removed the repository-scope audit from the skill-lift cohort. It remains a
  useful product regression case, but comparing different repository
  implementations measures context/code changes rather than a skill treatment.
- Fixed skill paths resolving under `skill-evals/skills` instead of the shipped
  top-level `skills/`, removed public holdout/holdback answer keys, and made
  fixture outputs land under the same run directory that artifact assertions
  grade.
- Unsupported protocol-version errors are now emitted after the bounded request parse so they preserve a valid JSON-RPC request id and include the retryable supported-version list. Modern requests with missing required `_meta` fields use `-32602`; only actual header/body disagreements use `-32020`.
- Modern caching hints are emitted only for implemented cacheable list methods (`server/discover` and `tools/list`), keeping discovery, handlers, and cache metadata consistent.
- Replaced a CLI TTY-guard test that could block on the aggregate runner's inherited stdin with a bounded end-to-end subprocess using an explicitly closed pipe.
- Made guarded Cloudflare promotion survive its real production boundaries: parse the uploaded Worker version from Wrangler's structured result, pace every smoke/E2E/final MCP request under one job-wide WAF budget, and structurally decode application JSON nested inside JSON-RPC tool content before deciding whether verification passed.

### Breaking
- Advanced the external extension compatibility line to `^0.4.0`. Third-party family, style, backend, scene-role, and font extensions that declare only `^0.3.0` must be reviewed against the 0.4 contracts before updating their range; a `0.x` caret range does not include the next minor.

## 0.3.2 — 2026-07-27

### Added
- Added MCP protocol revision `2025-11-25` — the *current* revision — to the hosted endpoint's supported list. It was previously rejected with HTTP 400, so any client pinning the current revision was locked out.
- Added dual-era support for the `2026-07-28` stateless revision alongside the existing handshake-based clients: `server/discover`, per-request `_meta`, the `-32020`/`-32022` error codes, HTTP 404 for unknown modern methods, and `Mcp-Method`/`Mcp-Name` header validation.
- Added `resultType: "complete"` and the required `ttlMs`/`cacheScope` caching hints to `server/discover` and `tools/list` results on the modern path. Legacy responses are unchanged, since an absent `resultType` is how a client identifies an older server.

### Changed
- The local MCP server now reports protocol versions **per transport**. Its stdio transport advertises every revision the dispatcher implements (through `2026-07-28`); its HTTP+SSE transport advertises only `2024-11-05`, which is the revision that transport actually is. A client declaring a revision a transport does not serve is now refused with `-32022` and the list to retry from, rather than being silently served a different era.
- Transport-level rejections from the hosted endpoint (bad origin, wrong method, wrong content-type, oversized body) no longer carry a JSON-RPC error envelope. All four refuse before a JSON-RPC request is parsed, so they answer `{"error": "<reason>"}` with the HTTP status — 403, 405, 415, 413 — as the signal. The `-32000` code they used to carry came from a range the spec says receivers "MUST NOT assume any specific meaning for", so it conveyed nothing.

### Fixed
- Fixed the modern MCP boundary end to end: hosted compute-cache entries are protocol-neutral and partitioned by era/revision, stateless metadata and known capability shapes fail with correlated HTTP 400 responses, every successful modern result carries the final server identity stamp, invalid-origin preflights fail closed, and stdio retains the revision selected by `initialize` for later requests.
- Hardened the release and review gates around that protocol work: the live deploy smoke test waits for the exact workflow SHA, golden approval is bound to each golden-changing commit, browser CORS coverage is portable and skips without starting servers when Chromium is absent, source scanning removes comments lexically, and equivalent named/record Style inputs are canonical before every family hook.
- Fixed the local MCP server downgrading clients that offer a newer protocol revision. `initialize` now echoes the newest revision the client and the transport share; the reference MCP SDK client offers `2025-11-25` and was being answered `2024-11-05`.
- Fixed the hosted endpoint rejecting conforming `2026-07-28` clients that omit `io.modelcontextprotocol/clientInfo`. The spec marks that field optional — clients "**SHOULD** include [it] … unless specifically configured not to do so" — and a client configured to withhold it received HTTP 400. It is still validated when present.

## 0.3.1 — 2026-07-27

### Added
- Added the framework-neutral `agentic-mermaid/browser/lazy` ESM entry with async, per-built-in-family SVG loading, shared on-demand ELK, exact all-family parity tests, and raw/gzip/Brotli/request-count build budgets.

### Changed
- Migrated the live `/demo/` page from the classic all-family bundle to the published lazy module graph. Its Timeline renderer path drops from 895,155 to 162,026 gzip bytes while retaining the classic compatibility artifact for synchronous script-tag consumers.

### Fixed
- Kept direct Flowchart/State compatibility-parser imports independent of complete family-registry initialization after the lazy-browser split. The registry and compatibility parser now share one lightweight header authority whose generated browser detectors remain self-contained, and a fresh-process regression prevents aggregate test import order from hiding an uninstalled resolver.
- Made the Firefox/WebKit compatibility-bundle smoke contract load the shipped artifact through a real loopback `<script src>` request. This exercises the documented consumer path and avoids hanging WebKit by transferring the multi-megabyte bundle through Playwright's script-injection control channel.
- Made parsed wrapper and family-body ownership disjoint and byte-exact, including empty, CRLF, and standalone-BOM wrappers, so replacing an extension descriptor cannot duplicate leading comments, frontmatter, init directives, or blank lines. Structured built-in and extension serializers now also retain universal init config authored after the family header, while the shared envelope reads serializer output through the same directive grammar and avoids duplicating config it already owns — including when a source-preserving serializer re-indents, re-spaces, or reorders object keys in the directive it preserved. Canonical serialization folds every parseable directive into the final effective config in authored order, so partial nested overrides and whole-object replacements cannot reinstate stale values or make output non-idempotent. Mutation refreshes wrapper metadata and spans from the rebuilt artifact while retaining prior dropped-comment loss receipts, whose `line` continues to index the artifact the loss happened in.
- Made MCP Registry publication retry-safe after an ambiguous publish result. The release workflow now checks the immutable exact-version endpoint, accepts an existing version only when its publisher-owned server metadata is structurally identical to the verified artifact and the Registry's mutable official status is `active`, and fails closed on mismatches, inactive records, and malformed responses. A Registry that is unreachable or answering unexpectedly is retried over a bounded backoff before failing closed, so a transient outage cannot block an otherwise-publishable release.

## 0.3.0 — 2026-07-25

### Added
- Added a published browser bundle: `dist/browser.global.js`, a self-contained IIFE exposing the render surface on the `agenticMermaid` global, reachable as the `./browser` export and from unpkg/jsDelivr. A `<script src>` consumer no longer has to invent a bundling step. 2.85 MB raw, 873 KB gzip; the ESM entry remains the supported path for anyone who already runs a bundler, since it tree-shakes and this file cannot.
- Added [`docs/browser.md`](docs/browser.md), covering build-time pre-rendering for static sites — the recommended path, which ships no JavaScript — alongside the script-tag path, and documenting the browser support floor (roughly Chrome 97, Firefox 104, Safari 15.4, Edge 97). That floor comes from runtime APIs, not syntax, so it cannot be lowered by changing the build target.
- Added a standalone `/demo/` page rendering a diagram live from one script tag, serving the same published artifact, with browser contracts asserting it renders on first paint.

### Changed
- Documented the `THEMES` removal in [`docs/fork-differences.md`](docs/fork-differences.md). Upstream Beautiful Mermaid exports a `THEMES` map and takes that theme object directly; this fork replaced it with the Style/Palette system and had recorded the removal only in this changelog. Ported upstream snippets failed at runtime with `TypeError: Cannot read properties of undefined` and nothing searchable explained it. The upstream theme names survive as style names: `THEMES['zinc-dark']` becomes `{ style: 'zinc-dark' }`.
- Re-recorded the website payload authority on the pinned CI toolchain (Bun 1.3.13). The previous record was measured on a different toolchain, so local runs reported failures that were compression drift rather than payload growth.

### Fixed
- Fixed built-in registrations pinning `core: '^0.2.0'`. For a `0.x` package a caret range is minor-bounded, so that pin meant `<0.3.0` and any minor release made every built-in family, style, backend, scene role, and font manifest entry incompatible — the registries never finished initializing and the failure surfaced as an unrelated `ReferenceError` across the suite. The pins now track the package version and a guard test fails first when they drift.

### Breaking
- Advanced the external extension compatibility line to `^0.3.0`. Third-party family, style, backend, scene-role, and font extensions that declare only `^0.2.0` must be reviewed against the 0.3 contracts before updating their range; a `0.x` caret range does not include the next minor.

## 0.2.0 — 2026-07-23

### Added
- Added deterministic website build-fingerprint, success-only cache, and initial request-graph authorities with exact raw, gzip, and Brotli budgets for the homepage, Examples, and blank Editor routes.
- Added a reproducible Linux-pinned Inter WOFF2 subset pipeline with content-addressed public assets while preserving full-TTF Editor and SVG-export authority.
- Added stable no-JavaScript Style × Palette and rich-corpus routes plus retryable, content-addressed deferred fragments that preserve Editor/render parity and all published Examples deep links.
- Added one canonical 2,800-case degenerate-route CI gate with hard hitch, edge-through-node, certificate-consistency, corpus-closure, and execution-error checks backed by focused sabotage.

### Changed
- Consolidated Mermaid-universal `accTitle`/`accDescr` parsing at source normalization. Every registered family, including future extensions, now receives directive-free grammar lines and the same accessibility metadata automatically; extension serializers also regain that envelope on output without family-specific code. Existing renderer, structured-agent, and source-action analysis paths use the shared grammar and source-line provenance rather than family-local scanners. Class, ER, and Timeline retain their explicit failure on unclosed description blocks.
- Made build ownership explicit: `typecheck` now runs only TypeScript, website-consuming tests opt into their fixture build, and the global website preload plus the `site`/`site:check` aliases were removed. The production editor build also drops author-only HTML and inline CSS comments and ratchets its measured raw, gzip, and Brotli ceilings downward.
- Consolidated repeated agent-body indexed-ID allocation and label-overflow collection behind shared utilities.
- Reduced the release workflow to exact-SHA CI attestation, cross-platform smoke, and the unique publish boundary. Unprivileged jobs now attest CI, build once, compare a real npm tarball against a reviewed fail-closed manifest, and transfer it under a fixed filename with bound SHA-256 and SHA-512 digests; minimal job-scoped OIDC jobs require the closed regular-file set before publishing that exact artifact to npm or extracting its matching MCP metadata, without checking out or executing repository code. Npm publication is retry-safe after ambiguous remote success: an existing immutable version advances the workflow only when its registry integrity is byte-identical to the verified tarball. The verified artifact is retained for the 30-day MCP retry window, release actions and npm are immutable, and npm's bundled Sigstore tree replaces the mutable `sigstore@latest` workaround.
- Updated the `fast-uri` transitive override to 3.1.4, the first release outside the host-confusion advisory range used by MCP schema validation and mutation tooling.
- Reduced the deterministic initial Examples route from 2,426,844 to 380,391 raw bytes, from 648,659 to 66,938 gzip bytes, and from 564,048 to 53,180 Brotli bytes while retaining every registered family proof in the initial document. Homepage and blank-Editor request graphs remain unchanged.

### Breaking
- Advanced the core extension compatibility line to `^0.2.0`; extensions declaring only `^0.1.1` are rejected explicitly and must be reviewed against the current contracts before updating their range.

## 0.1.2 — 2026-07-21

### Fixed
- Updated the transitive `brace-expansion` development dependency to 5.0.7 so the high-severity dependency audit remains enforced without blocking CI on GHSA-3jxr-9vmj-r5cp. The override stays within `minimatch`'s declared compatible range and is exercised by the retained Stryker mutation lane.
- Completed the 0.1.2 version projection across package, hosted MCP registry, generated agent guidance, and compatibility tests; host-version assertions now derive from the package authority instead of embedding the previous release.
- Made installed-resource verification portable to Windows by applying `/proc/self/fd` and `/dev/fd` canonicalization only on Linux and macOS; other platforms retain the rooted post-open file-identity proof instead of probing a nonexistent `/dev/fd` path.
- Made the editor/website generator's local file URL conversion portable to Windows by using `fileURLToPath` instead of passing `/D:/...` URL pathnames to `Bun.build`.

### Changed
- Simplified the published package to compiled ESM entries and removed the internal `./capabilities` and `./resources` subpaths. The supported library entries are `agentic-mermaid`, `agentic-mermaid/agent`, and the browser/workerd-safe `agentic-mermaid/agent/core`.
- Consolidated mutation testing behind `bun run mutation-test -- <profile>`, projected editor and comparison examples from the family descriptor registry, and made website/Worker generated assets clean-build outputs instead of tracked source. Older entries below retain the command spellings that shipped at the time; use `bun run mutation-test -- routes` or `bun run mutation-test -- gantt` now.

### Added
- Implemented Section A of the rendering-contract
  program: one immutable request and appearance waist, descriptor-owned
  family/style/render-option discovery, typed connector terminals and backend
  claims, explicit product/output parity, a version-pinned Mermaid compatibility
  manifest, and versioned extension and resource contracts.
- Completed the family-elevation program across all registered families: typed mutation operations, deterministic family layout rubrics/certificates, expanded semantic facts, exhaustive configuration wire-or-warn coverage, parser/serializer conformance, and a zero-exception citizenship matrix.
- Added Flowchart v11 shape metadata and edge IDs; State notes/pseudostates/history/concurrency/paint; Sequence box/autonumber/create/destroy/standalone activation behavior; Class namespaces/generics/paint/cardinality allocation; ER bare entities/paint/ordered segments; vertical Timeline layout; Gantt dependency/critical-path overlays; XYChart legends and explicit orientation mutation; Pie wedge labels/donut/legend controls; Quadrant accessibility/style functions; deterministic side-constrained Architecture routing and offline icons; and first-class Mindmap and GitGraph families.
- Added measured bold/italic Flowchart markdown rendering and support for a bare `flowchart` header, which defaults to top-down layout while remaining source-preserved at the typed-edit boundary.
- Added a mechanically checked family-elevation ledger: all 72 original items and 18 completion packages have stable IDs, constrained statuses, ordinal work-plan correspondence, and named evidence. B01–B18 are done; final-head CI and post-fix review evidence is retained in the stable PR audit record.
- Completed the Phase 0 honesty contract with generated serializer→agent/renderer-parser properties for every family, registry-complete lossless opaque diagnostics, and a typed `StateRuntimeConfig` that wires ten faithful fields while warning on legacy, invalid, unknown, or unavailable-renderer requests.
- Added hard terminal-cell `targetWidth` rendering across library, CLI (`--target-width`), Code Mode, and hosted `render_ascii`, with typed `AsciiWidthError` diagnostics when geometry cannot fit.
- Published one all-family SVG contract: deterministic `data-id`/`data-role`, normalized relation endpoints and ARIA semantics, complete local-reference namespacing, and typed Scene identity/accessibility records.
- Added full Mindmap and GitGraph citizenship across library, CLI, Code Mode, local/hosted MCP, editor, website, docs, eval, packaging, and terminal rendering. Compatibility is pinned to Mermaid commit `f3dea58385fd5c7dd1f4e9c9c1876751ae6943cc`; all 26 Mindmap and 69 GitGraph official spec blocks are now imported, excluded, or explicitly classified in an executable revision/hash-bound oracle; generated GitGraph ids are deterministic `c<N>` values.
- Added first-class Mermaid `radar-beta` charts across SVG/PNG/ASCII/Unicode, typed mutation, Code Mode/MCP, config diagnostics, styles, docs, website samples, and executable upstream provenance. Radar supports positional/keyed curves, circle/polygon graticules, accessibility metadata, same-line whitespace statements, palette-aware areas, deterministic semantic identities, and bounded geometry configuration.
- Added focused Mindmap/GitGraph mutation lanes and exhaustive operation contracts. The latest 2026-07-10 local runs killed 400/405 Mindmap mutants (98.77%) and 294/303 GitGraph mutants (97.03%); the lanes are opt-in diagnostics without break floors or acceptance authority.
- Added official Mermaid 11.16.0 comparison fixtures and reproducible SVG/terminal contact sheets for Mindmap and GitGraph. The evidence records AlexanderGrooff/mermaid-ascii 1.4.0's exact unsupported-family result instead of fabricating equivalent output.
- Added exact executable-title evidence for every done family-elevation ledger row; CI now rejects uncited files, missing titles, duplicate IDs, empty evidence, and newly-done rows without a matching evidence entry.
- Added a pinned official Mermaid 11.16 documentation showcase for all registered families and a registry-derived exhaustive non-default Look × Palette × family compatibility gate.
- Completed the mandatory Section B public styling surface: descriptor-derived exact role records, named semantic slots, executable V1 `category` bindings, visible non-color cues, and inspect-only contrast/accent-area/mono-role constraints across SVG, PNG, and declared lossy terminal projections. Authored Mermaid paint and family semantics remain authoritative, and evidence-gated B4 BrandPack packaging remains unpromoted.
- Added `renderMermaidWithActions()` with one inert, versioned action/region sidecar across SVG, PNG, ASCII, and Unicode; exact authored source spans; family-semantic rendered regions; and expanded deterministic spacing, density, overlap, and resolved-contrast metrics across all registered families.
- Promoted the Cupertino-, Vercel-, and Cloudflare Workers-inspired research fixtures to the highest non-built-in evidence form: schema-validated public `StyleSpec` prototypes with executable family-specific fixtures, deterministic screenshots, role styles, inspect-only constraints, and semantic bindings/cues where the family exposes them. They remain documentation-only, unendorsed, and absent from built-in discovery.

### Changed
- Canonical serialization, terminal metadata, extension discovery, capability reports, quality tie-breaking, and evaluation artifacts now use locale-independent Unicode code-point ordering instead of ambient host collation.
- Semantic binding admission now derives its explicit role union from roles with executable category consumers. Permanently inert targets such as `role: "node"` are rejected consistently by TypeScript, runtime validation, JSON Schema, generated SDK declarations, and final stack resolution.
- Exact role properties, binding-family enrollment, public role types, runtime descriptors, schema, and docs now project from one role-style contract. Brand-constraint payloads likewise project from one descriptor record into TypeScript, runtime admission, JSON Schema, diagnostics, and an exhaustive evaluator map.
- Terminal flowchart/state RL output now reverses the logical grid before text drawing instead of aliasing LR, and feedback edges can no longer enter primary fan-in/fan-out bundles and overwrite node labels in a three-node 2-cycle.
- Every continuous painted text advance—including bundled, monospace, and custom faces—now receives a deterministic SVG `textLength`/`spacingAndGlyphs` projection matching the width reserved by layout across SVG and native/browser PNG. Independently positioned multiline tspans are fitted per line, nested formatting contributes inherited metrics, and explicit emitter-owned `textLength` remains authoritative.
- Section B causal evidence now pins and executes the pre-feature commit instead of following moving `origin/main`; its receipt also hashes default, rough, and hybrid SVG+PNG sentinel probes across every registered family and links the separately approved brand-inspired prototypes.
- Retired and deleted the broad scheduled mutation matrix and its sharding/oracle machinery after 26 consecutive failed or cancelled runs. The bounded incremental counter gate and five behavior-specific sabotage probes remain automatic; family lanes are opt-in diagnostics without acceptance floors.
- Removed the accidental `cupertino` built-in registration and its private-face evidence path. Cupertino now exists only as an explicitly loaded, documentation-only public `StyleSpec` prototype; no compatibility alias is retained.
- CLI, Code Mode, local/hosted MCP, editor, website, SVG, PNG, ASCII, and
  Unicode now project shared options and capabilities from canonical
  descriptors. Historical execution plans moved to the archive, copied family
  and style menus were removed, and Section B branding work has one live owner.
- Connector terminal evidence now preserves exact endpoints, routed contours,
  hit geometry, stroke fields, label visuals, marker descriptors, and every
  per-subpath marker placement behind an executable per-feature manifest.
- Local MCP `render_png` now advertises managed-file side effects accurately, accepts `fontDirs`/`loadSystemFonts`, and returns deterministic configuration and font-coverage warnings in every output mode.
- Agent evaluations, shipped-artifact fuzzing, website comparisons, fork documentation, and browser counts now cover every registered family; deployment catalogs carry the exact Git SHA and build time.
- Configuration diagnostics now use fully qualified family paths consistently across source wrappers and explicit `mermaidConfig`; duplicate warnings are deterministically ordered and deduplicated.
- Gantt calendar spans use the documented `(start, end]` exclusion boundary model and excluded-day shading is enabled by default; today markers remain caller-clocked.
- Known command-inapplicable CLI flags and value-taking flags without values now exit 2 instead of being accepted as silent no-ops.
- PNG coverage warnings now flow through local and hosted MCP renders; system-font mode reports qualified bundled-font uncertainty rather than suppressing it.
- State `nodeSpacing`, `rankSpacing`, node padding/radius/font size, composite-title size, fork dimensions, note margin, and divider margin now affect rendering. Legacy or invalid `state.*` values and unsupported renderer selections emit qualified `INEFFECTIVE_CONFIG` diagnostics through source verification, library/Code Mode callbacks, CLI SVG/PNG envelopes, and hosted SVG/ASCII/PNG tools.
- Built-in concrete palettes now normalize normal text to WCAG AA (4.5:1) and meaningful relation lines/markers to 3:1; already-compliant colors and unresolved CSS-variable palettes remain unchanged.
- Mindmap now accepts official multiline Markdown Strings, renders bold/italic spans, recognizes `layout: tidy-tree`, and fails closed on malformed reserved decorations, accessibility directives, and shape delimiters. Its bilateral layout now sizes depth columns per side and colors first-level subtrees accessibly. GitGraph now renders frontmatter titles, stabilizes equal-order lanes by source order, validates cherry-picks against full ancestry, and packs 45° commit labels/tags from measured bounds with contrast-preserving backplates and stronger branch rails.
- Editor supported-family diagnostics, characterization enrollment, and architecture documentation now derive from or are checked exactly against the runtime family registry.
- Architecture edges now use deterministic side-constrained placement and orthogonal visibility-grid routing with explicit placement/facing/obstacle certificates. State, Class, ER, and Architecture terminal output is spatial and display-cell aware; Class compact namespaces and ER ordered typed/opaque segments remain editable without stale identity references.
- **Output compatibility note:** semantic SVG identity/ARIA attributes, palette contrast normalization, corrected marker/routing geometry, and spatial terminal rendering intentionally change SVG/PNG/ASCII bytes and regenerated characterization hashes. Consumers that snapshot output bytes should review and re-pin; source parsing and deterministic repeatability remain stable.

### Removed
- Removed five stale, unreferenced website SVG snapshots and one obsolete terminal snapshot that were copied into the public deployment despite no page consuming them. The authored `.mmd` sources remain, `workflow-themeable.svg` remains generated from the current renderer, and a build contract now rejects checked-in renderer snapshots in `website/source/diagrams`.

### Fixed
- Prevented ASCII/Unicode action and label regions from absorbing matching text from neighboring nodes or edge labels, and from binding punctuation-only labels to box borders; multiline hit bounds now compare and claim display cells rather than UTF-16 offsets.
- Preserved the exact Style, Palette, seed, and render configuration when opening every Examples, homepage, comparison, and warning reproducer in the Editor. Examples and the Editor now share one render-state resolver, and browser coverage checks every distinct handoff shape for complete SVG and appearance parity.
- Restored public editor deep links after legacy hash decoding was removed. Website and checked-in links now share one bounded canonical deflate codec and current `palette` schema, with repository, generated-site, and real-browser navigation gates to catch producer/consumer drift before deployment.
- Prevented the editor’s Style and Palette dropdowns from flashing during startup. Idempotent initialization closes no longer trigger the visible closing animation; real open-to-closed transitions retain it.
- Corrected Class composition, aggregation, and lollipop marker anchors at both relationship ends in every layout direction. Diamond bodies now remain outside class surfaces and lollipops meet the boundary at their tangent in crisp and styled output.
- Closed editor share/draft insertion, decompression, and share-hash DOM XSS risks; hardened imported render configuration and StyleSpec prototype/font/CSS boundaries; externalized executable scripts; and removed `unsafe-inline` from the production CSP. Editor and hosted SVG rendering now force strict security and reject active content or external references.
- Closed unknown-family Flowchart fallthrough, connector-marker fidelity loss, and verified-resource time-of-check/time-of-use gaps. PNG/resource receipts now state whether bytes were verified, caller-supplied, system-provided, embedded, or unavailable.
- Closed connector topology now has one path-only invariant across SVG,
  sketch, bounds, hit testing, endpoint anchors, and terminal evidence. Marker
  bounds honor SVG's default `markerUnits="strokeWidth"`, use typed marker
  viewports for path geometry, and no longer diverge in rough/hybrid output.
- Enforced JSON-RPC 2.0 envelopes and notification suppression across local and hosted MCP transports. Local bearer/Origin checks now cover SSE, messages, and artifacts, and SSE sessions have a fixed upper bound.
- Rejected source-controlled Pie colors that could escape SVG attributes or styles; hardened cross-format color contrast and XML sinks.
- Fixed successful-but-lossy Journey/State/Sequence/Class/ER/Architecture/Timeline/XYChart mutations and parser round trips, including accessibility metadata, history endpoints, boxed participants, labeled and generic classes, bare/aliased ER entities, post-alignment route anchors, event text containing clock-time colons, event-less Timeline periods, and explicit vertical orientation.
- Typed paint and Mindmap decoration/metadata edits now reject line/comment delimiters that would serialize into new semantic statements; empty Mindmap icon decorations are rejected instead of being accepted and dropped; successful edits are grammar-closed and round-trip stable. The pinned GitGraph oracle also AST-expands constant-loop variants, and SVG identity tests compare exact node, group, and relation tuples rather than counts/endpoints alone.
- Fixed quoted Flowchart shape labels containing their own delimiters, Unicode/CJK Flowchart identifiers, corrupt State/Class `:::class` text, ER `:::class` phantom identities, and comma-separated ER composite keys; ER display aliases now have typed `set_entity_label` mutation.
- Fixed dense self-loop route/label collisions and reserved rank clearance so loop pills cannot cover adjacent nodes or primary-chain arrowheads; also fixed grapheme-splitting label wraps, terminal formatting leakage, ER relationship glyph fidelity, and State pseudostate visuals.
- Finished grapheme/display-cell writes and measurements in Class, ER, Sequence blocks, Flowchart subgraphs, Pie, Quadrant, XYChart, validation, and TUI metadata; ER attribute comments are visible in terminal output.
- Replaced Flowchart start-arrow reliance on `auto-start-reverse` with explicit pre-rotated geometry and balanced start/end cross-marker reference points, verified at raster pixels.
- Fixed blank ER diagrams becoming opaque after ordered-segment promotion, preserving header-only ER as a structured typed-authoring canvas while keeping opaque-only tolerated subgraphs lossless.
- Fixed label-less ER relations being silently dropped, XYChart `backgroundColor` being lost during PNG rasterization, and long Quadrant axis labels overprinting beyond their half-plot budgets.
- Replaced delimiter-concatenated Mindmap/GitGraph Scene IDs with injective semantic identities, rejected already-reachable GitGraph cherry-picks, and aligned equal-order branch lanes across SVG and terminal renderers.
- Closed the Radar audit gaps in public synthesis validation, upstream title/comment/options grammar, Style-face-aware measurement, independent frame dimensions, theme paint/typography propagation, styled-backend opacity, empty-curve ASCII output, tick geometry, and duplicate-ID stability.

### Breaking
- Removed the deprecated compatibility layer across library, agent, CLI, MCP,
  editor, Style, Scene, and SVG surfaces. Library callers must use
  `renderMermaidSVG` / `renderMermaidSVGAsync`, `renderMermaidASCII`, and
  `parseRegisteredMermaid`; `AsciiWidthError.requestedWidth` replaces
  `targetWidth`. The browser PNG raster callback no longer receives `scale`.
  Agent callers must use `FlowchartMutationOp`, required Sequence statements,
  and canonical message endpoint data instead of the removed mutation/type
  aliases and projections.
- CLI and MCP inputs now accept canonical spellings and nesting only: use
  `am render --format ascii`, batch `format: "ascii"`, layout
  `--format layout`, and `agentic-mermaid-mcp --transport http`. MCP render
  appearance belongs under canonical nested options; hosted SVG uses
  `palette`, not `theme`. Removed and unknown MCP flags now fail closed instead
  of silently starting stdio.
- Style discovery no longer exposes `THEMES`, compatibility-alias registration,
  `default`, bare `tufte`, or dormant Style aliases. Use `crisp` and the
  canonical-only `look:tufte`. Editor share links are deflate-only, accept
  `palette` only, and drafts persist in `sessionStorage` for the current tab;
  old plain-base64 links and persistent draft controls are not migrated.
- Scene contract v2 removes public crisp/raw/prelude serialization carriers and
  duplicate connector geometry/paint/marker fields. Connector marks and private
  serialization sidecars are the sole authorities. External Scene families and
  backends must declare `identity.compatibility.scene: "^2.0.0"`; v1 ranges are
  rejected before callbacks run. The render receipt, Scene validation, family
  descriptor, family conformance, and backend conformance generations were
  advanced with the incompatible schemas.
- Default SVG rendering no longer embeds font imports, an explicit empty
  `idPrefix` is invalid, registered ASCII routing requires `routeClass`, opaque
  State bodies use the canonical layout result, and unknown render failures use
  one generic diagnostic instead of transport-specific fallbacks. Consumers
  relying on historical SVG byte order, legacy ARIA/data-entity projections, or
  built-in Scene object identity must migrate to the typed canonical contracts.
- The duplicate light Tufte palette (`palette:tufte` and legacy theme `tufte`) and the ambiguous bare `tufte` Style input are removed and now fail as unknown. Use the sole light Tufte resource, `look:tufte`; the distinct `tufte-dark` palette is unchanged.
- Consumers matching `INEFFECTIVE_CONFIG.field` for family-section keys must use the qualified path (for example `journey.boxMargin` rather than `boxMargin`).
- Gantt exclusion-boundary semantics and default shading may change existing rendered calendars; CLI scripts relying on ignored known flags now fail fast with exit 2.
- The transitional `FamilyPlugin` type alias has been removed; extension hosts should import `FamilyDescriptor`, which is the canonical registration and discovery contract.
- Extension registration is now collision-safe and versioned. External families
  use `family:*` identities and complete descriptors; external Scene backends
  use `backend:*` identities, declare feature/operation capability evidence,
  and pass executable conformance at registration instead of silently replacing
  a prior implementation.
- Declarative `StyleSpec.backend` has been removed. Style data now selects only safe appearance; trusted hosts that install executable Scene backends select them through `createMermaidRenderer`, `createMermaidPNGRenderer`, or `createMermaidBrowserPNGRenderer` with a host-only `backendPolicy`.
- External Scene v1 path connectors now accept only one linear `M`/`L`/`Z`
  contour whose vertices exactly match typed points; use polyline or await a
  future curve-flattening contract instead of supplying divergent SVG and hit
  geometry. The serializer-only `MarkerSerializationOptions.markerUnits`
  override was removed; set units on the marker descriptor, the sole authority.

## 0.1.1 — 2026-07-10

### Added
- **Standards-based agent discovery and MCP Registry publishing.** Agent guidance now states when to use Agentic Mermaid and when to keep diagrams local. The website publishes `/index.md`, negotiates it from `/` with `Vary: Accept`, and advertises machine-readable resources with RFC 8288 links. The npm package ships official `server.json` metadata, exposes the registry launch path as `npx -y agentic-mermaid mcp`, and publishes each new release to the MCP Registry after npm succeeds.

## 0.1.0 — 2026-07-09

### Added
- **Journey and output-family foundation.** Journey gained deterministic geometry/paint and accessibility-aware rendering; ASCII/Unicode output became a first-class cross-family surface; PNG switched to bundled Inter metrics with DejaVu per-glyph fallback and introduced the public warning vocabulary used by verification/render tooling.
- **Validated declarative edit boundary + `mutate`/`build` hosted MCP tools.** The untyped MCP/CLI JSON boundary now shape-validates every op before the mutator (field presence, primitive type, enum membership across all 12 families), so a malformed op — e.g. `add_class {name:'Duck'}` where `id` is expected — returns a prescriptive `INVALID_OP` naming the offending field and listing the valid ones, instead of silently producing `class undefined`. One choke point (`mutateChecked`) backs every untyped path: the new hosted `mutate` (edit a `source`) and `build` (author from a `family`) tools, the Code Mode facade, and the CLI `--op`/`--ops`. All return one canonical envelope `{ ok, family, source, verify }`. Code Mode `execute` now also marshals a returned diagram (or `Result` wrapping one) to that same envelope rather than failing "non-serializable"; other unserializable returns get a prescriptive plain-data hint.
- **Blank-slate authoring on the typed path: `createMermaid(kind)` / `buildMermaid(kind, ops)`** (from direct agent feedback). `createMermaid` returns an empty structured `ValidDiagram` for any built-in family (overloads narrow the return per kind; `direction` option for flowchart/state); `buildMermaid` folds a typed mutation list over that empty diagram, with errors carrying the failing op's `opIndex`. Exposed in the library (`agentic-mermaid/agent`), the Code Mode `mermaid.*` SDK (results are trusted inputs to `mutate`/`verify`/`serialize`), and the SDK declaration. Creating a new diagram no longer requires hand-writing Mermaid source. To let empty diagrams be built up op by op, the journey/xychart "structured floor" now refuses only mutations that would *empty a non-empty* body, and the ER serializer emits label-less relations as `: ""` so they re-parse structured instead of falling back to opaque.
- **Repo-wide fast-check seed policy**: every property suite now runs at one pinned global seed via a `bun test` preload (`src/__tests__/fc-seed.preload.ts`; `AM_FC_SEED=<int>` reproduces a specific roll, `AM_FC_SEED=random` restores finder-mode randomness). Suite-scoped seed overrides save/restore the global config instead of resetting it, and two meta-gates keep the policy from silently un-landing (a preload-wiring test plus an end-of-alphabet epilogue). Landed after a 1,368-run sweep (48/24/12 seeds per suite, scaled by runtime) found zero latent seed-dependent failures. Completes the determinism policy from the 2026-07 audit, which had been applied incident-by-incident to three suites (see `docs/testing-strategy.md` §4).
- **Label-collision detection and gating (`eval/overlap-audit/`)**: an SVG-level overlap auditor (text boxes measured with the renderer's own text metrics, ownership from SVG group metadata or containment, rotation-aware, off-canvas detection) with a curated-corpus gate, deterministic 12-family fuzz generators, and a CI gate (`label-overlap-gate.test.ts`) holding the corpus at zero findings with per-family fuzz ratchets. Labels were previously unmeasured in every family.
- **Certificate completeness is now a deterministic gate**: `certificate-completeness.test.ts` pins that every edge leaves the pipeline certified (tracked corpus + shrunk repros + fixed-seed duplicate-edge sweep), and the route-contracts property suite runs at a pinned fast-check seed instead of flaking ~1 CI run in 7.
- **Scoped mutation lane for the link-rank packing repair** (`stryker.linkrank.config.json`), harvested from 49.86% to 65.07% via geometry-characterization snapshots; residual classified in `docs/mutation-testing.md`.
- **Hosted MCP on Cloudflare** (`https://agentic-mermaid.dev/mcp`): the website Worker now serves a stateless Streamable HTTP MCP endpoint (JSON-RPC over POST, no sessions/SSE) with six tools — `execute`, `render_svg`, `render_ascii`, `render_png`, `verify`, `describe`. Code Mode `execute` runs agent JavaScript in content-addressed Dynamic Worker isolates (Worker Loader binding; `globalOutbound: null`, empty env, `cpuMs` budget, `subRequests: 0`) against the same hardened `mermaid.*` facade as the local vm sandbox — semantics pinned by a differential test suite (`hosted-execute-differential.test.ts`), with two documented divergences (CPU-time vs wall-clock budgets; strict-module vs sloppy-vm implicit globals). Hosted `render_png` uses `@resvg/resvg-wasm` (pinned to the napi version) with the bundled DejaVu fonts and is documented as outside the byte-determinism contract. Eligible deterministic pure-tool results may be reused through a private Workers Cache API compute cache; JSON-RPC responses remain `cache-control: no-store`, and non-idempotent `execute` bypasses the cache. Request bodies cap at 128KB and tool inputs at 64KB, and sync-only violations are rejected before any isolate spins. Transport guards: reflective CORS with Origin validation, `MCP-Protocol-Version` validation, and a batch fan-out cap. The `mermaid.*` Code Mode facade moved to runtime-neutral modules (`src/mcp/facade.ts`, `src/mcp/harness-runtime.ts`; `src/agent/core.ts` is the pure barrel without the napi PNG dependency) shared by the vm sandbox, the isolate harness, and the hosted server core (`src/mcp/hosted-server.ts`). The local stdio/HTTP MCP server is unchanged. Also fixes ELK instantiation under Cloudflare workerd (`src/elk-instance.ts` now flips elk-worker's environment sniff by temporarily defining `document` instead of deleting the undeletable `self`).
- **Layout-certificate closure for #26/#38**: `layoutMermaid(d, { debug: true })` and `am render --format json --certificates` now expose opt-in graph route certificates plus accepted family certificates for class/ER (`orthogonal-box`), architecture (`side-anchored`), sequence (`lifeline-message`/`self-message` with real self-loop geometry), and timeline/xychart/pie/quadrant/Gantt containment layouts. Default layout JSON remains certificate-free. Route certificates now include exact ports plus additive side/slot/role assignments, and ELK `FIXED_SIDE` hints are fed only for safe primary-forward edges whose endpoints are not incident to non-primary routes or direction-override subgraphs.
- **Agent analysis and region/action sidecars**: `analyzeMermaid` / `analyzeMermaidSource` expose deterministic feedback-edge facts, source-only action records (unsafe `javascript:`/`data:`/`vbscript:` links marked unsafe, never executed), and Gantt critical-path/slack summaries. Debug layout JSON can include V1 `regions` and source-only `actions` sidecars for UI/tooling alignment; label regions now bound the label around its center rather than treating the center as a top-left corner.
- **Port ranking** (issue #26 WS3, completing the yFiles cost model): a shape side carrying exactly one line uses its canonical port — for diamonds, the exact vertex; when no straight vertex lane exists, a single proof-gated Z from the vertex into the target's port outranks a straight lane floating on the facet (lines emit from points, upgraded back to straight by the fixed-point loop when obstacles move). Sides carrying several lines spread along the facet/flat region; fan-ins still merge at the target port; sharper shapes win conflicts and the source wins ties. Verified across all four directions, bi-directional pairs, and diamond-to-diamond chains by tests and the rubric battery. An unlabeled reciprocal pair (A→B with B→A) renders as **two equal parallel lines** straddling the shared centerline at `center ± 6` (primary low, feedback high) — equal deviation gives equal lengths on diamond facets, the way dot offsets reciprocal splines symmetrically about the spine; both pair members enroll in the fixed-point repair pool even when already straight, and any straightening that won on a non-preferred lane (an *upgradeable* success) is re-proved each round so the symmetric lane wins once the partner's geometry settles. Port-only shapes (circles) keep both lines on the exact port. A blocked vertex emit now prefers a **1-bend hook** into the target's *facing* cross-side port (the box's top/bottom in horizontal flow — the IBM flowcharting-manual entry) over the 2-bend Z into the flow-side port; an available fan-in merge at the flow-side port (shared arrowhead) outranks the hook, and a stub shorter than 8px keeps the Z. **Port-lane alignment** (`alignPortLanes`): a "straight but off both midpoints" edge — floating through the sliver where two side-spans overlap because ELK's balanced placement aligned the node with neither neighbor — is now fixed at the placement stage: one endpoint node slides along the cross axis so the two midpoint ports share a lane (port-aware coordinate assignment, Rüegg et al. GD'15), making the edge straight AND port-exact with no routing trade. Slides are proof-gated (shared lane clear of intermediate nodes; sibling edges bent with a perpendicular segment to absorb the shift, labels following translated runs; no node/corridor/label-pill collisions; no group members; aligned endpoints frozen against later re-breaking). The pass covers the whole PORT_EXACT shape catalog — circles, stadiums, hexagons, cylinders, pseudostates, and diamonds slide too (for port-only shapes this converts a forced 2-bend Z into a port-to-port straight; a source diamond with a fan-out never aligns, its vertex has capacity 1; stretched perpendicular segments are proved node-free across their swept corridor) — and an explained detour whose entry lands off-port now seeks a port-exact Z, so the edge left behind by an alignment still converges at the shared entry port. Docs-corpus effect: straight edges 97→101, multi-bend routes 7→5, port-exact endpoints 76.0%→78.2%. **Active fan-in centering**: an unlabeled equal-rank peer fan-in (≥2 distinct unlabeled forward sources stacked in one layer) now snaps the hub to the exact cross-axis barycenter of its sources — correcting ELK's ~20px Brandes–Köpf placement drift — so the incoming edges converge **mirror-symmetric** at the hub's single exact port instead of the old one-straight/one-Z asymmetry. Proof-gated (no node/corridor/label-pill collision; hub not in a group, not also emitting a forward edge; ELK-gridded large fan-ins correctly out of scope). Exact symmetry (0.00px barycenter error, ≤1.5px clipping floor on curved shapes) with zero hard-metric regressions; the trade is +2 bends per fan-in. The L–V contact-sheet scenarios now demonstrate the symmetric merge across every shape. **Diamond facet-mid ports (the 8-port model)**: diamonds gain four extra designated ports at their facet midpoints (NE/SE/SW/NW, all on the outline; `diamondFacetPorts`, recognized by `portAt`, certificates widen to `AnyPort`). Three uses: a diamond fan-out of two forward edges attaches them at the NE/SE facet-mids and slides the targets onto those lanes for **port-to-port straight** edges (E; the vertical case F correctly bails when the targets are too wide to align); a diamond↔diamond reciprocal pair attaches at the nearest facing facet-mids — two parallel lines *between* the diamonds, never through them (G); and a side input below a diamond whose facing port is claimed enters the **S vertex** instead of floating on the facet (K). `shapePorts` stays four-cardinal for every shape and `portAt` is byte-identical for non-diamonds, so this is strictly additive. Heuristic tracker (`bun run track`): 6 improvements, 0 regressions, 0 hard violations across 51 examples. The canonical scenarios are pinned as a **contact sheet** (`bun run contact:sheet` renders lettered scenarios A–S from `eval/visual-rubric/scenarios.ts`; `contact-sheet.test.ts` snapshot-pins each scenario's geometry and asserts zero hard rubric metrics, making the sheet a CI visual-regression gate, now A–V). **Parallelogram shapes** `[/text/]` and `[\text\]` (Mermaid lean_right/lean_left — the ISO 5807 input/output symbol) now parse, render, serialize, and round-trip correctly (previously misparsed as trapezoid/rectangle), and the whole slanted family — parallelograms, trapezoids, the asymmetric flag — joined the PORT_EXACT catalog: exact ports at the true side midpoints (slant midpoints / flag point), flat-side attachment spans, convex-polygon clipping, exact rubric outline oracles, randomized property coverage, and contact-sheet scenarios T–V. `verifyMermaid` gains the Tier-3 `DECISION_BRANCH_UNLABELED` lint (ISO 5807 10.3.1.2 / ANSI X3.5 4.10.2: every exit of a multi-exit decision shall be labeled with its condition value).
- **Deterministic layout-quality rubric + visual testing harness** (`docs/design/system/layout-rubric.md`): `src/layout-rubric.ts` computes the literature's validated graph-drawing aesthetics from final geometry — seven HARD metrics that must always be zero (endpoints on the rendered shape outline via per-shape closed-form oracles, no diagonal segments, no unexplained bends, no hitches, no node overlaps, labels on their own route, no edge-through-node occlusion deeper than stroke width) plus reported soft metrics (crossings, bends, port-endpoint rates) — citing Purchase 1997/2002, Ware et al. 2002, Kakoulis–Tollis, and the Tamassia orthogonal tradition. `bun run rubric:visual` renders a ~120-fixture simple battery (every routing pattern × direction × shape) and a complicated set into HTML galleries with per-diagram scores and exits nonzero on violations; the same gates run in CI (`layout-rubric.test.ts`) together with fast-check property oracles that mathematically check ports, outlines, and hitches over randomized diagrams. The competitive analysis found no tool in this space gates layout quality with computable metrics (Graphviz: textual regression; Mermaid: pixel-diff; D2: goldens accepted by eye). The property oracles immediately found and forced fixes for: missing shape clipping beyond diamonds (circle/stadium/hexagon/cylinder outlines), the layer-alignment pass snapping nodes onto routed corridors (now occlusion-safe), duplicate edges collapsing onto one path, ELK's degenerate zero-net spike points, a rare 45° feedback-port join (now orthogonalized), flat-side attachment for hexagon/stadium/cylinder (yFiles overflow-candidate pattern), and two ELK internal-crash triggers (now a graceful option-degradation ladder).
- **Route contracts: principled routing without hitches** (issue #25, `docs/design/system/route-contracts.md`): the flowchart/state layout pipeline now classifies every edge by semantic role (`primary-forward`, `feedback`, `self-loop`, `container`, `cross-hierarchy`), removes duplicate/collinear route points, and collapses a primary-forward dogleg to a straight lane only when a direct-lane proof shows nothing (node, edge label, parallel-channel overlap, attachment-span limit) blocks it — diamonds re-anchor by ray-polygon intersection, labels move onto the straightened segment and count as obstacles for other lanes. Every edge carries a `RouteCertificate` (`edge.routeCertificate` on the positioned graph) recording its class, bend count, and either the straight-lane proof or the concrete blockers (`explained-detour`). Feedback edges route **around the nodes through outer channels** (`elk.layered.feedbackEdges`, the option issue #25 §10 specified) — so the forward lane of a reciprocal pair is straight directly out of ELK and a labeled retry edge renders as the classic loop with its label ON the loop (reserved space, dot's virtual-node doctrine; the earlier offset-pill placement violated the label-to-edge unambiguity criterion and is gone). The pass tightens ELK's loops (exit via the decision diamond's channel-facing facet near the vertex — its "bottom port" — instead of wrapping around the forward side), collapses *unlabeled* feedback onto a parallel straight back-arrow when provably clear, and enforces that no repair ever increases edge crossings. Diamond lanes may now attach anywhere on a facet outside a 10px vertex margin. Blocked feedback stays a `feedback-detour` with named blockers. **Semantic ports** (issue #26 WS3): every shape exposes four canonical connection points at its bbox side midpoints (`shapePorts()` — diamond vertices, rectangle side midpoints, circle/stadium/hexagon/cylinder boundary extremes are the same four points); straightening prefers port lanes (static glue) before floating attachment (dynamic glue), loops exit the diamond's exact S/N vertex and enter the target's exact side midpoint, same-target edges may merge at the shared port, port-only shapes (circles, stadiums, hexagons, cylinders, state pseudostates) join the straightenable set, and certificates record `sourcePort`/`targetPort`. Container edges run border to border: a SEPARATE-hierarchy bug that left a container-to-container edge floating in the diagram margin (caught by the new tripwire on the docs corpus) is repaired by the same proof-carrying straightener with the container rect standing in as a rectangle. The fan-out/fan-in bundler gained the first slice of the bundle contract: rebuilt trunk paths are proved clear of every non-endpoint node, and a blocked member falls out of the bundle instead of routing through a box. The MFA/login regression now renders every clear-lane edge straight in SVG/PNG; corpus comparison: 0 regressions. `verifyMermaid` gains all six Tier 2 advisory route-contract tripwires (`ROUTE_HITCH`, `ROUTE_UNEXPLAINED_BEND`, `ROUTE_LABEL_ON_SHARED_TRUNK`, `ROUTE_CONTAINER_MISANCHOR`, `ROUTE_SHAPE_MISANCHOR`, `ROUTE_STALE_AFTER_NODE_MOVE`) — zero-noise checks that fire only if a pass mutates geometry after route certification. `layoutMermaid(d, { debug: true })` attaches each edge's `RouteCertificate` to the layout JSON. ASCII placement gained longest-path layering (a fan-in target sits after its deepest parent, so skip-edge joins never make a later parent's edge run backward) and labels prefer the widest fitting segment over the crowded final approach. Scoped mutation lane: `bun run mutation-test:routes`.
- **Source-wrapper fidelity (1C) + announced comment policy (2C)**: the leading source wrapper — YAML frontmatter, `%%{init}%%`/`%%{initialize}%%` directives, `%%` comments before the header — now round-trips **byte-verbatim** through `parseMermaid → serializeMermaid` and through every mutation (`meta.wrapperSource`). Previously, `config:`-nested frontmatter was flattened to top-level keys Mermaid cannot read back (silently killing the author's `config.layout`/`config.look` intent on interop), init directives were duplicated into a synthesized frontmatter block, and leading comments were dropped. Canonical wrapper synthesis is now opt-in (`serializeMermaid(d, { wrapper: 'canonical' })`, `am format --canonical-wrapper`) and emits Mermaid's documented shape: `title`/`displayMode` top-level, everything else nested under `config:`, directives folded when their payload is represented (preserved raw when unparseable). In-body `%%` comments are still canonicalized away by structured bodies, but the loss is now *announced*: parse diffs the comments against the serialized output (`meta.droppedComments`) and verify emits the new Tier 3 `COMMENT_DROPPED` lint (count + lines) — never silent. Wrapper comments and comments in opaque bodies/segments are preserved and never warn. See the wrapper law and 2C comment policy in `docs/contributing/adding-diagram-types.md`.
- **Upstream Gantt test-suite bench + UNRESOLVABLE_SCHEDULE** (`eval/mermaid-gantt-bench/`, follow-up to the Gantt family below): the gantt tests from `mermaid-js/mermaid` (`gantt.spec.js`, `ganttDb.spec.ts`), `pgavlin/mermaid-ascii`, and `kais-radwan/ascii-mermaid` (all MIT) are vendored as 68 portable parity cases — upstream's local-time `Date` expectations normalized to UTC — plus a 9-entry exclusions manifest whose reason codes (`wall-clock-fallback`, `local-tz`, `silent-ignore-vs-named-error`, `exclude-boundary-model`) document every deliberate divergence; entries with a named `oursErrorCode` are EXECUTED by `src/__tests__/gantt-upstream-bench.test.ts`, so the divergence ledger cannot rot. The harvest confirmed `after`/`until`/forward-reference/multi-id semantics and the 16-task ordering fixture match upstream exactly, and drove three compat fixes: invalid `tickInterval` values are now ignored like Mermaid (their own docs use `1decade`; the PR #7197 guard lives in bounded tick generation), the docs corpus gained a gantt section (11 examples, gated at parse 1.00 / verify 0.80 / round-trip 1.00 — two entries verify-fail honestly: a task-less fragment and a doc example that even upstream only renders via wall-clock fallback), and verify gained the Tier-1 **`UNRESOLVABLE_SCHEDULE`** warning (error severity): a structured gantt that parses and round-trips but whose schedule cannot resolve (bad calendar date, dependency cycle, everything-excluded calendar) now flips `verify.ok` with the named `GANTT_*` reason instead of silently passing verify and then throwing at render.
- **Gantt chart family** (`gantt`, BUILD-5 / [docs/design/families/gantt.md](https://github.com/adewale/agentic-mermaid/blob/78dc5748747a2edad6675e96896144525a37ed7a/docs/design/families/gantt.md)): renders Mermaid Gantt charts to SVG/PNG/ASCII/Unicode with **typed mutation from day one** (segment-preserving, the sequence/BUILD-18 pattern). The parser models `title`, `dateFormat`, `axisFormat`, `tickInterval`, `inclusiveEndDates`, `topAxis`, multiple `excludes`/`includes` lines, `weekend friday|saturday`, `weekday`, `todayMarker`, `section` lines, task tags (`active`/`done`/`crit`/`milestone`/`vert`), `after`/`until` dependency expressions, the documented duration token set (`ms s m h d w M y`, decimals), and `click … href|call` (parsed and sanitized, never executed). A pure scheduler (`src/gantt/schedule.ts`, no DOM, no wall clock, all UTC epoch math) resolves dependencies — `after` starts at the latest referenced end, `until` ends at the earliest referenced start, working durations extend over excluded days, `includes` overrides `excludes` — and reports named structured errors (`GANTT_UNKNOWN_TASK_REF`, `GANTT_DEPENDENCY_CYCLE` naming the cycle, `GANTT_DUPLICATE_TASK_ID`, `GANTT_BAD_DATE`, `GANTT_NO_START`, `GANTT_SCHEDULE_OVERFLOW`) instead of Mermaid's silent wall-clock fallbacks. The today marker draws only from a caller-supplied clock (`ganttToday` render option); `todayMarker off` always wins. `displayMode: compact` packs sections into shared lanes deterministically; `vert` markers consume no task row; tick generation is bounded (mermaid PR #7197 class). Critical path / slack / entry / sink analysis is computed over `after` edges and exposed through `describe` (never invented when dependencies are absent). The agent surface narrows via the new `asGantt` and exposes 9 mutation ops (`set_title`, `add_section`, `rename_section`, `remove_section`, `add_task`, `remove_task`, `rename_task`, `set_task_status`, `set_task_dates`) across the library, CLI (`am mutate`), and MCP Code Mode SDK, validated by canonical-line re-parse (correctness by construction); calendar directives/click/comments ride along VERBATIM as opaque-block segments, and duplicate task ids / unclosed `accDescr` blocks fall back to a lossless whole-opaque body. Ships parser/scheduler/layout unit tests, fast-check scheduler+round-trip properties, ASCII/Unicode goldens (basic, excludes, milestone+vert, compact, CJK), an SVG golden with strict-security and light/dark contrast checks, a differential test against the `mermaid-ast` oracle, a targeted Stryker config (`mutation-test:gantt`), and extends the determinism grep-lint to `src/gantt/**`. Adds the `DUPLICATE_TASK` mutation-error code and the `ganttToday` render option.
- **Pie and quadrant structured mutation — typed mutation is now the enforced default for every renderable family** (following the journey/architecture/xychart pilots): the modeled subset of `pie` (header `showData`, `title`, `"label" : value` slices) and `quadrantChart` (title, `x-axis`/`y-axis` near/far labels, `quadrant-1..4` region labels, `<Label>: [x, y]` points) now parses to a typed `PieBody`/`QuadrantBody`, narrows via the new `asPie`/`asQuadrant`, and exposes 7 mutation ops each — pie: `set_title`, `set_show_data`, `add_slice`, `remove_slice`, `rename_slice`, `set_slice_value`, `reorder_slice`; quadrant: `set_title`, `set_axis_labels`, `set_quadrant_label`, `add_point`, `remove_point`, `move_point`, `rename_point` — across the library, CLI (`am mutate`), and MCP Code Mode SDK. Quadrant numbering follows Mermaid core (1=top-right, 2=top-left, 3=bottom-left, 4=bottom-right); coordinates stay in `[0, 1]`. Canonical source re-parses 1:1 under the legacy `parsePieChart`/`parseQuadrantChart` (differential-tested). Unmodeled syntax (accTitle/accDescr, malformed pie entries, quadrant styling `classDef`/`:::`, out-of-range coords, duplicate point labels) still falls back to a lossless opaque body, and the renderer keeps surfacing its loud error. This completed the pre-Gantt promotion: **all then-registered renderable families shipped structured mutation, and a new doc-sync test (`every registered renderable family ships typed mutation`) fails CI if any registered family lacks mutate/serialize hooks, an ops declaration, or a narrower** — see `docs/contributing/adding-diagram-types.md`. Adds the `SLICE_NOT_FOUND` and `POINT_NOT_FOUND` mutation-error codes.
- **Perceptual-quality coverage for every renderable family** (QUAL-1): `layoutMermaid` now projects a real `RenderedLayout` for class, ER, journey, architecture, xychart, pie, quadrant, and gantt (joining flowchart/state/sequence/timeline), so `measureQuality`/`checkQuality` and the `verifyMermaid(...).layout` field carry truthful geometry instead of an empty layout. Each adapter (`src/agent/family-layouts.ts`) parses the diagram's canonical source via the family's own parser+layouter — the same geometry the SVG renderer draws — so opaque-but-renderable diagrams are still measured and invalid opaque diagrams degrade to an empty layout rather than throwing. Per family: class/ER nodes are entity/class boxes with relation edges; journey tasks are nodes with section-frame groups; architecture services/junctions are nodes with edges and group frames; xychart bars + line-point markers are nodes with the plot-area group; pie slices map to legend-anchored label boxes; quadrant points are nodes with quadrant-region groups; gantt tasks and milestones are nodes with section-band groups. This is a measurement-only change — rendering bytes are unchanged. The layout-compare harness gains a fixture per family and now scores an empty→measured transition as an improvement, not a faithfulness regression.
- **State diagram structured body** (BUILD-19): state diagrams now own a dedicated `StateBody` IR (`body.kind: 'state'`) instead of being projected as flowcharts. The modeled subset — simple states (`state "Label" as id`, `id : Label`), transitions `from --> to [: label]` with `[*]` start/end pseudostates (scoped per composite level), nestable composite blocks `state X { … }`, and `direction` — parses to a typed body, narrows via the new `asState`, and exposes 8 mutation ops (`add_state`, `remove_state`, `rename_state`, `set_state_label`, `add_transition`, `remove_transition`, `set_transition_label`, `make_composite`) across the library, CLI (`am mutate`), and MCP Code Mode SDK. `remove_state` cascades transitions and refuses a non-empty composite; `rename_state` rewrites transitions. Verify keeps full Tier 1 + Tier 2 geometric coverage: the body projects to a `MermaidGraph` via the legacy parser (`stateBodyToGraph`) and runs the identical flowchart `verifyGraph`. Canonical source re-parses 1:1 under the legacy renderer (differential-tested). Unmodeled syntax (`<<fork>>`/`<<choice>>`/`<<join>>`, history states, concurrency `--`, notes, `classDef`/`class`/`:::` styling, bare `stateId` lines, hyphenated composite ids) falls back to a lossless opaque body. Corpus round-trip for state jumped 5% → 100%. Adds the `STATE_NOT_FOUND`, `TRANSITION_NOT_FOUND`, and `DUPLICATE_STATE` mutation-error codes.
- **Segment-preserving structured sequence body** (BUILD-18): a sequence diagram with `Note`/`alt`/`opt`/`loop`/`par`/`critical`/`break`/`rect`/`activate`/`autonumber`/`title` no longer goes whole-body opaque. The `SequenceBody` now carries an ordered `statements: SequenceStatement[]` list (`participant`/`message` refs into the existing `participants`/`messages` arrays, plus `opaque-block` segments holding unmodeled lines VERBATIM). Such diagrams narrow via `asSequence` and keep all 5 mutation ops live: `add_message` appends after the last statement, `add_participant` inserts after the last participant declaration, and `remove_message`/`set_message_text` indexes address only TOP-LEVEL messages — messages inside an `alt`/`loop` block are part of the verbatim segment and are never touched. Block constructs are captured start→matching-`end` as one nesting-tracked opaque-block. Only un-segmentable input (a stray `end`, an unclosed block) still falls back to a lossless whole-body opaque body. The round-trip stays verbatim-lossless throughout (proven by fast-check properties and the 132-sample MermaidSeqBench + mermaid-docs corpus gates, all still 100% lossless). This ends the all-or-nothing opaque cliff for sequence; class/ER/timeline segment-preservation is follow-up work.
- **Quadrant chart family** (`quadrantChart`, BUILD-11): renders Mermaid quadrant charts to SVG/PNG/ASCII. Supports the `quadrantChart` header, optional `title`, `x-axis <left> --> <right>` / `y-axis <bottom> --> <top>` axis labels (far side optional), four `quadrant-1..quadrant-4` region labels (Mermaid numbering: 1=top-right, 2=top-left, 3=bottom-left, 4=bottom-right), and `<Label>: [x, y]` points with coordinates in `[0, 1]`. SVG draws a square plot split into four theme-tinted quadrants with points as accent circles; ASCII draws a bordered grid with a coordinate legend. Quadrant is structured-when-narrowed via `asQuadrant` (7 ops). Malformed lines — out-of-range/non-numeric coordinates, missing brackets, duplicate point labels, and unsupported styling (`classDef`, `:::`) — fall back to a lossless opaque body rather than being silently dropped.
- **XY chart structured mutation** (BUILD-16, following the BUILD-15 journey and BUILD-17 architecture pilots): the modeled subset of `xychart-beta` (bare title, named/categorical/range x-axis, named/range y-axis, and `bar`/`line` series with optional names and finite values) now parses to a typed `XyChartBody`, narrows via `asXyChart`, and exposes 8 mutation ops (`set_title`, `set_x_axis`, `set_y_axis`, `add_series`, `remove_series`, `set_series_values`, `set_series_name`, `reorder_series`) across the library, CLI (`am mutate`), and MCP Code Mode SDK. Canonical number format is `String(n)` (finite values only), proven to re-parse identically under the legacy renderer's `parseXYChart`. Unmodeled syntax (quoted text, multi-statement `;` lines, accTitle/accDescr, the `horizontal`-only/other header suffixes beyond orientation, `curve basis`) still falls back to a lossless opaque body. Adds the `SERIES_NOT_FOUND` mutation-error code.
- **Architecture structured mutation** (BUILD-17, following the BUILD-15 journey pilot): the modeled subset of `architecture-beta` (groups/services/junctions and anchored `id:SIDE arrow SIDE:id` edges) now parses to a typed `ArchitectureBody`, narrows via `asArchitecture`, and exposes 10 mutation ops (`add_service`, `remove_service`, `rename_service`, `set_service_label`, `set_service_icon`, `move_service`, `add_group`, `remove_group`, `add_edge`, `remove_edge`) across the library, CLI (`am mutate`), and MCP Code Mode SDK. `remove_service` cascades its edges; `rename_service` keeps edges anchored; `remove_group` refuses a non-empty group. Unmodeled syntax (the `{group}` boundary modifier, accTitle/accDescr, header suffixes) still falls back to a lossless opaque body.
- **Journey structured mutation** (BUILD-15, the pilot promotion from opaque-only fallback semantics): simple journeys (title/sections/`task: score: actors`) now parse to a typed `JourneyBody`, narrow via `asJourney`, and expose 10 mutation ops (`set_title`, `add_section`, `remove_section`, `set_section_label`, `add_task`, `remove_task`, `set_task_text`, `set_task_score`, `set_task_actors`, `rename_actor`) across the library, CLI (`am mutate`), and MCP Code Mode SDK. Unmodeled journey syntax (accTitle/accDescr, out-of-range scores, header suffixes) still falls back to a lossless opaque body.
- Family-plugin dispatch consolidation (BUILD-3): parse, serialize, and mutate for ALL families — including flowchart/state — now route through the `FamilyPlugin` registry; adding a structured family is one body module plus one registration. Flowchart and state register as two plugins sharing one implementation over the legacy graph body, with the serialized header bound per kind; dispatch is by diagram kind, the plugin contract gained `canonicalSource`/multi-error parse and an optional `buildSourceMap` hook. Mutation now rebuilds `canonicalSource` uniformly, so mutated sequence/flowchart/state diagrams no longer carry stale source.
- **Pie chart family** (`pie`): renders Mermaid pie charts to SVG/PNG/ASCII. Supports the `pie` header with optional `showData` and `title`, plus `"label" : value` entries (positive numbers). SVG draws clockwise slices with a theme-derived palette and a percentage legend; ASCII draws a proportional bar list. Pie is structured-when-narrowed via `asPie` (7 ops). Malformed entries fall back to a lossless opaque body rather than being silently dropped. Adds the first slice of BUILD-5; see `eval/family-usage/` for the family-usage evidence step.
- Layout before/after comparison harness (`eval/layout-compare/run.ts`): snapshots the docs corpus + targeted fixtures (SVG, ASCII, perceptual metrics) per git state and emits a side-by-side HTML report with metric deltas and a regression exit code. Geometry tests now also pin subgraph `direction` support — honored even when an inner node links outward, which Mermaid itself does not solve (mermaid-js#2509).
- **Breaking package identity**: first Agentic Mermaid release is prepared as `agentic-mermaid@0.1.0`; package imports are now `agentic-mermaid` and `agentic-mermaid/agent`, and the GitHub repo is `adewale/agentic-mermaid`.
- **Agent-native surface** (`agentic-mermaid/agent` subpath export): a typed editing API for agents and tools.
  - `parseMermaid` → sealed `ValidDiagram` IR carrying frontmatter, init directives, comments, accessibility, and the canonical source.
  - `verifyMermaid` → structured `LayoutWarning` codes in three tiers (Tier 1 structural/reliable, Tier 2 geometric/advisory, Tier 3 lint/advisory). No vision/PNG needed.
  - `mutate` → typed, family-narrowed structural edits for all twelve renderable families: flowchart/state, sequence (segment-preserving, BUILD-18), timeline, class, ER, journey, architecture, xychart, pie, quadrant, and gantt. Diagrams with unmodeled constructs use a lossless source-level/opaque body with no structured mutation exposed.
  - `serializeMermaid` / `synthesizeFromGraph` → round-trip back to canonical Mermaid source.
  - Deterministic layout JSON, verified byte-identical across processes (ELK is configured for model-order layout; there is no layout seed).
- **`am` CLI**: `render`, `preview` (strict standalone HTML + optional `--open`), `verify`, `parse`, `serialize`, `mutate` (single `--op` or batched `--ops`, verify-before-emit), `format`, `describe`, `capabilities`, `batch` (including mutate), `render-markdown`, `llms-txt`, `init-agent`, `--json`, per-command `--help`, and `--agent-instructions`.
- **Node-runnable package bins**: `am`, `agentic-mermaid`, and `agentic-mermaid-mcp` point to built `dist/*.js` entrypoints for npm/npx consumers while Bun `bin/*.ts` files remain for local development.
- **Hosted agent manifests**: the Agentic Mermaid website publishes `/llms.txt` and `/agent-instructions.md` for zero-install agent onboarding.
- **Publish hardening**: package metadata and release workflow support public npm provenance (`publishConfig.provenance`, GitHub OIDC `id-token`, build-before-publish, and trusted publishing via `npm publish`).
- **`agentic-mermaid-mcp`**: a Code Mode MCP server (one JavaScript `execute` tool, `node:vm` sandbox, typed SDK declaration) so agents compose the whole verify-before-commit loop in one round-trip.
- **`Instructions_for_agents.md`** and agent-agnostic skill bundles under `skills/`.
- See [`AGENT_NATIVE.md`](./AGENT_NATIVE.md) for the design, [`examples/agent-loop.ts`](https://github.com/adewale/agentic-mermaid/blob/78dc5748747a2edad6675e96896144525a37ed7a/examples/agent-loop.ts) for a runnable walkthrough, [`examples/mcp-vs-cli-complex-diagrams.ts`](https://github.com/adewale/agentic-mermaid/blob/78dc5748747a2edad6675e96896144525a37ed7a/examples/mcp-vs-cli-complex-diagrams.ts) for MCP-vs-CLI parity, and [`examples/agent-improve-auth-flow.ts`](https://github.com/adewale/agentic-mermaid/blob/78dc5748747a2edad6675e96896144525a37ed7a/examples/agent-improve-auth-flow.ts) for create → assess → mutate → reassess → render.
- Live editor deployment at <https://agentic-mermaid.dev/editor>.
- Editor examples palette with presets for every supported diagram family: flowchart, state, architecture, sequence, class, ER, timeline, journey, xychart, pie, quadrant, and gantt.
- Style + Palette SVG styling via named looks, palette stacks, custom public JSON style records, and deterministic `seed` values.
- Style + Palette showcase samples in the live examples surface.
- Fork documentation describing differences from upstream in [`docs/fork-differences.md`](./docs/fork-differences.md).
- Historical product/design context documents ([`docs/project/product.md`](https://github.com/adewale/agentic-mermaid/blob/8516976c679dccf758e68d47e7969c9b58ed3cb7/docs/project/product.md), [`docs/project/design.md`](https://github.com/adewale/agentic-mermaid/blob/8516976c679dccf758e68d47e7969c9b58ed3cb7/docs/project/design.md)) for future design-system aligned work.
- Homepage sample search and category filters for browsing the full showcase.
- Mobile editor pane switching for Code, Config, Preview, and Examples.
- **Package-surface property fuzzing** (`src/__tests__/property-cli-surface-fuzz.test.ts`, `property-mcp-surface-fuzz.test.ts`): fast-check now drives the agent-facing package entry points that previously had only example-based coverage — the CLI argv parser (`parseArgs`, total-shape + verbatim-flag invariants), the `am batch` line handler (`runBatchLine`) and markdown-block renderer, and the MCP JSON-RPC router (`handleRequest`) plus the Code-Mode `execute` sandbox (`executeInSandbox`). The contract under test: a malformed request or hostile code yields a structured error / `{ok:false}` result, never an unhandled crash that would take down the stdio/HTTP server. These are crash-freedom/contract guards that would catch a future regression, complementing the engine-level parser fuzzing in `property-crash-freedom.test.ts`.
- **Shipped-artifact differential fuzz** (`e2e/dist-artifact-fuzz.e2e.test.ts`): builds `dist/` and drives the bundled `dist/agent.js` under **plain Node** against fast-check-generated diagrams, checking it against the source build for (1) crash parity across all 12 families — the artifact throws iff the source does — and (2) byte-identical layout JSON / SVG / ASCII on flowcharts, plus a PNG crash-freedom smoke through the resvg native addon. This is the first coverage of the actual npm consumer path (bundled, under Node), catching tsup tree-shaking / external-resolution / ESM-interop breakage that source-level (`src/`, under Bun) tests cannot see; it runs in the CI e2e lane.
- **Consumer-path fuzz** (`e2e/tarball-consumer-fuzz.e2e.test.ts`): closes the last artifact gap by fuzzing what actually ships — `npm pack` → install the tarball into a clean project → drive the installed package and its bins under **plain Node** with generated input. Three arms over one install: the installed library resolves both entry points via the exports map and renders identically to source (crash parity + flowchart byte-equality + PNG crash-freedom); `am batch --jsonl` emits one result per line with no stream-abort on hostile lines and ASCII matching source, and one-shot `am render` across formats plus a not-found file return valid exit codes without crashing; and the `agentic-mermaid-mcp` bin answers generated JSON-RPC over stdio with well-formed responses and no server crash. This validates files[] completeness, exports resolution, bin linking, and native-dependency install end-to-end; it runs in the CI e2e lane.

### Changed
- **0.1.0 release prep**: README, Getting started, and the generated website install card now make `npm install agentic-mermaid` the primary path; source-checkout instructions remain for repository development and pre-publish previews can still force source-install copy with `SITE_NPM_STATUS=source` or `SITE_NPM_PUBLISHED=0`.
- **`LABEL_OVERFLOW` now measures the rendered label, not raw source chars** (from direct agent feedback: the cap counted `<br/>` tags and `&#160;` entities toward the 40-char limit, flagging legitimately-fine multi-line labels). The cap now applies to the longest *displayed* line — XML entities decode to one character, `<br>`/`\n` split lines, and formatting tags (`<b>`, `<i>`, …) are stripped — mirroring what the SVG renderer draws. `charCount` in the warning payload reports the rendered length. Applies to every family and to the opaque-body label extractors.
- The local HTTP MCP startup line now names the plain-JSON `/rpc` endpoint alongside `/sse`, and `docs/mcp-http-transport.md` spells out which endpoints reply with SSE framing vs. plain `application/json` (from direct agent feedback: a script POSTing to the SSE session flow had to strip `data:` framing by hand).
- The website MCP and security pages now carry an explicit privacy note: hosted tool calls send diagram source/code to the server; eligible pure-tool results may be reused by a private server-side compute cache while HTTP responses remain `no-store`; local library/CLI/stdio need no network.
- BUILD-20 now has a checked cross-family upstream parser/DB harvest under `eval/mermaid-upstream-suite-bench/` with a pinned Mermaid revision (`a2d9686451df7c4644a3eeca20535bbd4c5776b0`), repeatable `harvest:upstream` and `harvest:upstream:refresh-check` commands, exact structural assertions, BUILD-20 ownership on local compatibility exclusions, and a family-by-family manifest accounting for all 1,170 considered upstream parser/DB blocks: 658 imported source blocks, 512 documented exclusions, and 0 deferred blocks. The executable gate covers 648 cases including the existing 68-case Gantt companion bench, and `ratchet.json` fails CI if imported coverage drops or local-gap budgets grow.
- **Breaking (unreleased agent surface, BUILD-19): flowchart ops no longer apply to state diagrams.** `asFlowchart` now returns `null` on a state diagram (its body kind is `'state'`, not `'flowchart'`); narrow with `asState` and use the state-shaped ops instead. The CLI `MUTATION_OPS_BY_FAMILY.state` list changed from the 6 flowchart ops to the 8 new state ops, and `mutateAny` narrows `asState` before `asFlowchart`. Every agent surface that said "state shares the flowchart body / narrow via asFlowchart" is updated to the new truth.
- SVG appearance customization now uses Style + Palette render options; removed flat render style aliases are intentionally ignored.
- Showcase and editor docs now point users to live examples and presets.
- Fork docs and deploy script now treat GitHub Pages as the fork-owned site and avoid the upstream-owned Craft/Cloudflare deployment target.
- Live editor now starts blank by default, uses salmon as the default theme, uses a larger grouped Examples palette, and includes Copy SVG alongside Save SVG/PNG export.
- Homepage deployment now builds the full sample gallery, defaults to salmon, and removes text that implied Craft affiliation.
- Editor example presets now preserve the currently selected theme instead of forcing Default or Solarized Light.
- Live editor now offers a persistent Examples sidebar and a blank-state “Load an example” CTA.
- Editor controls, empty state, sidebar, and dropdowns received polish for concentric radii, tactile press states, smoother icon transitions, tabular numbers, and cleaner text wrapping.
- Homepage and editor typography now use Atkinson Hyperlegible for a more distinctive, readable UI face.
- Homepage rendering yields between sample batches to keep the page responsive while the full gallery renders.
- Editor empty state now includes quick starter chips for Flowchart, Sequence, and Style + Palette examples.
- Example rows now include compact diagram-family glyphs for faster scanning.
- Agent-facing Code Mode examples are executable JavaScript snippets and the stored eval now checks ordered verify inspection before serialization.
- Every built-in renderable family is structured-when-narrowed in the agent surface; source-level-only editing is reserved for opaque fallback bodies with unmodeled syntax.
- Agent guidance now distinguishes new-diagram source authoring from existing-diagram structured mutation; Code Mode is positioned as a structured-edit channel rather than mandatory diagram creation.
- `am capabilities --json` now reports `families[].editPolicy` (`structured-when-narrowed` or `source-level-only`) in addition to `mutationOps`, so agents can route edits without trial-and-error.
- Quality docs now explicitly state that Agentic Mermaid is not Mermaid visual parity: `verify.ok` is structural, while layout quality needs metrics, geometry assertions, screenshots, or rendered artifacts.
- Agent-usage evals now include a committed failure corpus of captured bad-agent paths and curated executable regressions for markdown-only answers, regenerated Mermaid, CLI advice, serialize-without-verify, ignored verify results, and opaque mutation attempts.
- `agentic-mermaid-mcp` now supports HTTP/SSE transport (`--transport http`) in addition to stdio, with managed PNG file/URL artifacts for clients that should not receive large base64 payloads.
- ASCII core hardening (audit follow-up): the widest-segment fallback in `edge-routing.ts` label placement now breaks width ties on a deterministic secondary key (start x, then y) instead of relying on `Array.prototype.sort` stability, so label placement is reproducible across JS engines; verified byte-identical on the layout-compare corpus (261/261 unchanged). (The two index-ordered sorts need no tie-break — segment indexes are unique, a fact the first mutation-testing run proved.) The two confusable subgraph field pairs on `AsciiEdge` (`fromSubgraph`/`toSubgraph` for attachment-point selection vs `attachFromSubgraph`/`attachToSubgraph` for container-border clipping) now carry doc comments naming their consumers, and the fan-in exclusion (self-loops, 2-cycles) and trunk-sharing skip logic in `grid.ts` carry "why" comments with upstream issue references. New `ascii-layout-gaps.test.ts` pins nested subgraph containers, multi-level direction overrides, and unlabeled fan-out trunk sharing. Mutation testing is now scoped to the ASCII core (`docs/mutation-testing.md`).
- **Release gate parity**: `publish.yml` now reproduces CI's deterministic gate (tests, `tsc`, `hero:check`, `website:check`, golden-drift, incremental mutation) before it builds and publishes, and pins `bun-version: 1.3.13` to match `ci.yml`. A tagged release can no longer publish a commit that would fail CI, and no longer runs on the `latest` Bun that `ci.yml` documents as flaky. (The browser/CLI e2e lane still runs on `main` via `ci.yml`.)
- **npm metadata hygiene**: `bugs.url` now points at the issue tracker (`…/issues`) instead of duplicating the repo root, and `repository.url` / `bin` paths are in npm's canonical form (`npm pkg fix`) so `npm publish` no longer emits auto-correct warnings.
- **Publish-status consistency**: until `agentic-mermaid` is actually on npm, `README.md` and `docs/getting-started.md` now say "not yet published; install from source" — matching the test-enforced website copy — instead of instructing `npm install agentic-mermaid`. A new `docs/contributing/releasing.md` documents the GitHub-Release → provenance-publish flow and the one-step "published" flip at release time.
- **npm OIDC trusted publishing**: `publish.yml` now publishes via OpenID Connect — a short-lived id-token, **no `NPM_TOKEN` secret** — instead of a long-lived token, and provenance is generated automatically (the `--provenance` flag is dropped). Node is bumped `20`→`22` with an explicit `npm install -g npm@latest` (trusted publishing needs Node ≥ 22.14 / npm ≥ 11.5.1; Node 20 is also EOL as of 2026-04-30). `docs/contributing/releasing.md` now documents the one-time npmjs.com trusted-publisher setup, the public-repo requirement for provenance, the three-way repo match, and locking the package to "require 2FA / disallow tokens" after first publish. Rationale: npm made trusted publishing GA (2025-07) and revoked classic tokens (2025-12); granular tokens now expire in ≤ 90 days, so the token flow was operationally fragile.
- **`exports` types-first + `./package.json` export**: reordered both conditional blocks to `types, bun, import, default` so `types` precedes the JS conditions (publint `EXPORTS_TYPES_SHOULD_BE_FIRST` was an **error**; `publint` now passes clean), and added `"./package.json": "./package.json"` so tooling can read the manifest through the sealed exports map. No runtime change — Bun still resolves `bun`→`src`, Node `import`→`dist`.
- **Release gate now fuzzes the shipped artifact**: `publish.yml` runs the dist-artifact + tarball-consumer e2e fuzz before `npm publish`, so a release commit that changed `files[]`/`exports`/`bin` is validated end-to-end (pack → install → drive under Node) — closing the gap where those tests ran only in the per-PR CI e2e lane, not the release path.
- **Privileged-workflow supply-chain hardening**: `oven-sh/setup-bun` in `publish.yml` is pinned to a commit SHA (was the mutable `v1` tag) so a retagged/compromised action can't ride the publish credentials; the e2e job's `timeout-minutes` was raised 30→45 to cover the added artifact-fuzz budgets.
- **Review-driven test + doc hardening**: the tarball-consumer ASCII differential now asserts the render succeeded and emitted `ascii` **unconditionally** (it previously skipped — and passed vacuously — if the field vanished), and its mixed-op batch draws ops in one `fc.sample` (an in-loop `fc.sample(arb, 1)` re-seeded to the same pick each call, so only one op was ever exercised). `releasing.md`'s "published flip" now points at `website/build.ts` (which reads `SITE_NPM_STATUS`) rather than `pages.yml` (which never did); removed a dead `npmChecked` var; README notes the package is ESM-only and that `am …` examples need `bun run bin/am.ts …` from a source checkout.

### Fixed
- **Variable-length-link shoves no longer leave node overlaps or blocked routes** (#81): `honorLinkRankDistance` pushes ahead whatever its shove lands on (restoring ELK's no-overlap guarantee) and rebuilds blocked feedback/dogleg reconnect routes through free channels. The 18-signature degenerate fuzz class collapsed to zero (deep fuzz: `edgeThroughNode` 39→0, `nodeOverlaps` 71→0, `hitches` 18→7); the clean corpus is byte-identical.
- **Post-freeze repairs re-certify the edges they re-route** (#83): the shared-trunk label lane, `reanchorOffOutlineEndpoints`, and `rerouteEdgesThroughNodes` previously shipped `routeCertificate === undefined` after rewriting a route.
- **Edge labels no longer stack on parallel/reciprocal edges** (flowchart, state): a new freeze-safe `separateEdgeLabelPills` pass slides colliding label pills along their own routes (with rubric-tolerance lateral offsets for tight reciprocal lanes).
- **Quadrant point labels are collision-aware and canvas-clamped** (layout-computed candidates right/left/below/above; the audit's worst family at 89% of fuzzed charts affected, now 32% with only dense-cluster residuals).
- **XY chart x-axis tick labels thin deterministically and clamp to the canvas** instead of garbling into each other (28% of fuzzed charts → 0%).
- **Gantt compact mode places task labels beside their own bars** instead of printing shared-row labels on top of each other.
- **ER and architecture relationship/edge labels collision-separate along their routes** (ER 15%→2%, architecture 37%→6% of fuzzed diagrams; the architecture service/group containment residual is tracked in #90).
- **Multiline `@{ ... }` node metadata warns like the single-line form** (`UNSUPPORTED_SYNTAX`, issue #44 first slice) instead of verifying silently.
- **Mixed fan-in/fan-out hub centering** (issue #61): a non-terminal hub that both receives from a peer group and fans out to another peer group is now centered with BOTH sides in view rather than by whichever centering pass writes last. `centerPeerBarycenters` processes each hub once over all of its eligible peer-barycenter constraints in deterministic id order, dropping the side that a later pass re-spreads around the hub (a 2–3 peer terminal fan-out, which `applySymmetricFanoutEmissions` follows the hub with) so the anchored side wins. When both incoming and outgoing groups are anchored and their barycenters disagree, the hub sits at their midpoint — the minimax-optimal one-node placement, which halves the worst peer offset. Across the `TD`/`BT`/`LR`/`RL` × `n,m ∈ 2..6` probe this cuts mixed cases above 0.75px from 46 to 36 and the worst `peerBarycenterDelta` from 8.0px to the documented ~4px midpoint floor (small fan-outs now resolve to ≤0.75px on both sides). Ratcheted by `layout-symmetry.test.ts`; single-sided fan-in/fan-out centering and route contracts are unchanged.
- ASCII renderer: labelled top-down fan-outs (e.g. `Src -->|left*| Left`, `Src -->|center*| Center`, `Src -->|right*| Right` from one source) now share a single trunk that forks with `┬` tee junctions, and each label sits on its own vertical drop segment — instead of one sibling taking an L-shaped detour with its label stranded on a horizontal run (`─center*─`) and stray corners (upstream lukilabs#111, PR #113). Driven by deterministic FIFO tie-breaking in the A* pathfinder plus label placement that prefers the per-sibling vertical drop in TD; unlabelled fan-outs were already handled by edge-bundling. Pinned by `td_fanout_labeled` golden and charset-independent invariants in `ascii-fanout-trunk-labeled.test.ts`; the LR box-start repro stays byte-identical.
- ASCII renderer: an edge whose endpoint is a subgraph id (e.g. `Start --> Pipeline` where `Pipeline` is a subgraph) no longer renders a phantom duplicate node box. The edge now attaches to the subgraph container — the visible terminal is clipped to the container's border with the arrowhead drawn on the border — matching the SVG/ELK hierarchical-port behavior and Mermaid's handling of the #2509 case. Edge semantics are preserved (no rerouting to an arbitrary inner member node).
- ASCII box-start connectors (`├ ┤ ┬ ┴`) now sit flush on the source node's border instead of floating in whitespace when a sibling edge's label widens the grid column (upstream lukilabs#112 class); the gap is filled with style-matching line characters.
- ASCII fan-in layouts: roots feeding the same target are grouped contiguously and each fan-in target aligns under its own root group (upstream lukilabs#69), so trunk rows of different groups no longer collide into ambiguous `┼` crossings. Self-loops and 2-cycle toggles are excluded so state-machine layouts are unaffected.
- ER cardinality tokens now match Mermaid's lexer on both sides (`||`, `|o`, `o|`, `}o`, `o{`, `}|`, `|{`): left-side `}o` (used by the mermaid-docs corpus as `}o..o{`) previously failed the sort-based normalization and the whole relationship — including its entities — was silently dropped, rendering an empty diagram. Non-Mermaid forms (`{o`, `o}`, `|}`, `{|`) now raise a clear parse error instead of rendering. The render-path parser and the agent ER body parser now agree.
- Showcase and editor theme switching no longer flashes the previous theme's diagram background (white, when leaving a light theme): existing SVG CSS variables are patched instantly, switching back to Default restores each sample's captured original style, and rapid theme switches can no longer interleave stale re-renders.
- TypeScript CI failures in journey style padding and optional node corner-radius resolution.
- Editor export actions are disabled until a diagram exists and parser errors now include recovery-oriented copy.
- Editor menus, sidebar, and theme controls now close with Escape and expose stronger ARIA/focus states.
- Removed layout-property sidebar animation in favor of opacity/transform-based motion.
- CLI/docs drift for `am describe`: the command now emits prose or AX-tree JSON and is covered by e2e tests.
- Feedback-loop flowcharts now preserve the primary source order more reliably instead of ranking decision nodes before their predecessors.
- Acyclic fan-in/fan-out flowcharts now use source-aware model ordering so declared-direction edges do not accidentally route backward; layout-quality heuristics cover direction progress, edge-vs-node collisions, self-loop clearance, and feedback-process cleanliness.
- Tier 3 lint warnings now flag `DUPLICATE_EDGE` and `UNREACHABLE_NODE` in flowchart/state verification without changing `verify.ok`.

## Fork baseline before this changelog

This fork already included broader rendering parity work, additional diagram families, GitHub Pages publishing, fork audit notes, and lessons learned. See [`docs/project/lessons-learned.md`](https://github.com/adewale/agentic-mermaid/blob/78dc5748747a2edad6675e96896144525a37ed7a/docs/project/lessons-learned.md) and git history for pre-changelog detail.
