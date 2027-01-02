# Agent mutation policy: structured vs source-level

This note records why the agent surface exposes structured mutation only for modeled syntax, while preserving unmodeled syntax as opaque/source-level bodies even inside otherwise supported families.

## Goal

The agent-native goal is not "make every diagram editable somehow." The goal is:

1. preserve source-provided meaning;
2. never silently drop syntax we do not model;
3. expose typed mutation only when the parser, IR, serializer, and verifier can preserve that meaning;
4. make unsupported structured edits explicit instead of pretending they are safe.

So the rule is:

> Structured mutation is allowed only for modeled syntax. Unknown or lossy syntax must stay source-level/opaque and round-trip through preserved source.

This policy applies to **editing existing diagrams**. For a brand-new diagram, direct Mermaid source authoring is the primary path: write source, parse it, verify it, then render or return it. Mutation is a preservation tool, not a required creation ritual.

## What "mutation exposure" means

A family has mutation exposure when public agent surfaces advertise typed structural edits for it, such as:

- library narrowers like `asFlowchart(d)` and `mutate(flow, op)`;
- CLI support through `am mutate --op ...`;
- MCP / Code Mode methods in the SDK declaration;
- `am capabilities` entries with `editPolicy: "structured-when-narrowed"`, `hasMutate: true`, and `mutationOps`;
- docs/examples telling agents which ops to call.

When a particular body does not narrow, agents are not told it can be safely edited through typed ops. The diagram may still parse, render, verify, describe, and serialize; that body just does not get structured mutation.

## State concurrency edits

`add_state`, `add_transition`, `move_state`, and `add_floating_note` accept a
zero-based `region` with a composite `parent`. An index equal to the parent's current scope count appends a parallel
region, serialized with `--`. A composite without separators has one scope, so
`{ kind: 'add_state', id: 'still', parent: 'on', region: 1 }` creates its second
region. Existing content stays in region 0; further appends use 2, 3, and so on.
Omitting `region` continues to select region 0. Skipped, negative, and fractional
indexes are invalid. Transition selectors and paint edits select existing regions only.

`add_region { parent, index? }` inserts an empty region, appending by default.
Existing regions, their direction overrides, and scoped floating notes keep their
ownership as indexes shift. `remove_region { parent, index }` removes an empty
region; move or remove its states, transitions and floating notes first. When
only one region remains, it becomes an ordinary composite scope, retaining its
effective direction. The sole scope of a composite cannot be removed. Removing
region 0 is refused if it would expose a conflicting direction override while
multiple regions remain: Mermaid cannot retain that override separately from
the composite direction before the first separator.

## State declaration schedules

Declaration positions are offsets in their owning transition sequence, not
global state positions. State edits first materialize the serializer's schedule
for legacy/synthesized bodies that omit these offsets. Removing transitions,
partitioning them into a composite, or hoisting them out must rebase declarations
in every affected scope. This keeps later edits and serialize/reparse from
changing declaration order or state ownership.

## Current split

Structured mutation is exposed for every built-in renderable family when its modeled subset narrows. `am capabilities --json` lists each family's narrower and `mutationOps`, and `describeOps(family)` gives the exact op fields; this page does not keep a second roster.

Class diagrams can retain direction and inert callback/link statements while
remaining typed. Member and owned identity edits patch their source ranges and
reparse the complete model; unmodeled dependent references refuse an unsafe
rename or removal. A retained source must still match the supplied typed body.

Timeline edits address section, period and event occurrences, so repeated labels
remain distinct. Header comments and neighboring source survive these edits.
Continuations retain their period owner; a reorder that cannot preserve
that ownership is refused.

TreeView IDs are positional row addresses. After a structural edit, use the
returned diagram's IDs: its canonical writer and reader may reassign positions
while preserving the complete authored hierarchy, labels and metadata.

Some families are segment-preserving rather than all-or-nothing: sequence keeps `alt`/`opt`/`loop`/`par`/`critical`/`break`/`rect` as typed fragments (with their own read-back and mutation ops, and their `create`/`destroy` lines, notes, activation lines and nested fragments, which every fragment op reaches through an optional `fragmentPath` of `{ fragmentIndex, branchIndex }` steps, and which `move_fragment` moves between branches and the top level with `toFragmentPath`) and top-level `create`/`destroy`, notes and `activate`/`deactivate` lines as typed statements (edited, with message `+`/`-` marks, by `add_activation`, `remove_activation` and `set_message_activation`) while box/autonumber/title and comments ride along verbatim (at top level, or inside a fragment branch beside its typed statements; a kept branch line never holds a message or note), and its top-level message indices stay separate from fragment-message indices (facts state each message's op address as `message#N op [fragmentPath P] [fragmentIndex F branchIndex B] index K`, and each activation line's address and each activation span by the messages around it); a typed edit that would leave a `create`/`destroy` apart from its message, or a deactivation of a participant that is not active, is refused rather than written or balanced by dropping authored lines; gantt keeps calendar directives and click/comment lines as verbatim segments; ER keeps ordered typed and opaque-block segments; Class and Timeline keep the authored family source beside the typed body and apply each typed edit to that source, refusing an edit an unmodelled statement may depend on. Only input that cannot be segmented (e.g. an unbalanced `end`) falls back to a whole-body opaque body.

Opaque/source-level bodies:

- any known-family diagram that falls back to an opaque body because it contains unmodeled syntax (e.g. architecture `{group}` boundary modifiers, malformed pie entries, out-of-range quadrant coordinates, or un-segmentable sequence/gantt syntax).

For source-level bodies, the safe loop is:

1. preserve `body.source`;
2. if an edit is explicitly requested, edit the Mermaid text intentionally;
3. re-parse;
4. verify;
5. only then return or serialize.

Ordinary `am mutate` returns `UNSUPPORTED_FAMILY` for those bodies. Explicit
source-preserving mutation (below) supports four bounded operations on opaque
inputs:

- Class `add_member`: append an ordinary attribute or method declaration.
- Class `remove_member`: remove an unambiguous member that owns one complete
  physical line, without comments or directives. The index follows authored
  member order, including annotations; selecting an annotation is refused.
- Flowchart `set_label`: append a label override for an existing parsed node.
- Flowchart `rename_node`: replace owned lexical node identities in declarations,
  endpoints and group membership. Class assignments, styles, click/href
  dependencies and colliding group identities are refused.

These edits retain bytes outside the owned edit ranges and compare the complete
read-back by our parser with the requested change before committing. Unsupported or
ambiguous ownership, dependency changes and semantic mismatches reject the edit
atomically. A repeated label with no semantic change retains the exact source,
including its final newline spelling.

Rename does not rewrite dependent directives. A changing rename refuses sources
with any `class`, `style`, `click` or `href` statement, even when it names another
node. An explicit ID-equal label such as `A[A]` also refuses the change because
the lexical edit would retain a label that ordinary rename changes. These
refusals keep the edit within the scanner's proven ownership.

Appending preserves the complete previous source as a prefix: each changing
Flowchart label adds an override, and each Class member addition adds a reopened
class block. Repeated edits therefore grow the document; this mode does not
compact earlier declarations. Member removal and node rename instead replace
only their owned ranges. Each changing edit still reparses the complete public
diagram and rebuilds its source spans.

```ts
const edited = mutatePreservingSource(diagram, {
  kind: 'set_label', target: 'A', label: 'Reviewed',
})
if (edited.ok) {
  const verification = verifyMermaid(edited.value.diagram)
  if (!verification.ok) throw new Error('verify failed')
  // Inspect warnings and save exact source; do not canonicalize it.
  await save(edited.value.source)
}
```

The result is `{ source, diagram }`. Its exact `source` is the save artifact;
the ordinary serializer may normalize the final newline. The diagram remains
opaque and retains its portability warning. This API does not make invalid
Mermaid syntax portable, admit every member/label payload, or expose opaque
bodies through structural narrowers.

## Source-preserving edits of structured bodies

Ordinary structured mutation re-serializes the whole diagram canonically.
Source-preserving mode instead returns the authored source with only the
edited statements changed. It accepts every operation of every structured
family:

1. The operations run as an ordinary structured edit; an operation that fails
   there fails here with the same error and index.
2. The difference between the canonical text before and after the edit is
   replayed on the authored lines. Each canonical statement is traced to the
   authored line that produced it (by the family source map's identities, by
   identical spelling, or by that line's own parsed reading). A changed value is
   spliced into the line that spells it, keeping its quoting; a line whose
   every statement goes away is deleted; a new statement is written in
   canonical spelling beside its neighbour, indented like its authored
   siblings; a reordered statement keeps its authored line. Comments, blank
   lines, directives, frontmatter, `:::class` shorthand and every other line
   are copied byte for byte.
3. The candidate is published only when the shared parser reads it back as the
   same diagram as the canonical edit: the same facts and the same canonical
   statements. Statement order the facts do not carry (declaration order, for
   example) may follow the authored order. It must also leave no statement
   before the entity it applies to that the authored source did not have
   there: Mermaid 12.2.0 applies a flowchart `class` or `click`, and a Class
   `style`, `cssClass`, link or `classDef`, only to an entity (or style class
   membership) that exists where the statement stands, though our reader
   applies it anyway (the family's `existingTargets`, which `verify` also
   reports).
4. When no local change passes, the canonical source is returned with
   `preservation: { method: 'canonical', reason }`; otherwise the result
   carries `preservation: { method: 'local' }`. A diagram that was not parsed
   from source has no authored lines and is always written canonically.

New statements are written in the same portable spelling as canonical
serialization and reference existing elements by their identities. A
statement whose authored line also carries other statements (a node declared
inline on an edge) is edited inside that line where the changed text is found
once; otherwise the line is rewritten as its remaining statements. A
statement written over several physical lines (a quoted label continued on
the next line) is traced, edited and removed as one authored statement. A
statement the parser merges from several declarations (a label given again,
a class named by each `Class : member` line, an entity block opened twice) is
traced to every line it is read from: a change is spliced into each line that
spells it (for a value the parser takes from one declaration, that line), a
removal takes every line that declares nothing else, and a new member of a
block written as separate lines is spelled like its authored siblings, or,
where their form cannot carry it (a colon or `;` in Class `Name : member`
text, which Mermaid 12.2.0 rejects), written in the block reopened around it
(`class Name {` … `}`). A
statement kept in its authored spacing (a fragment message written
`A ->> B: ping`) is edited through its canonical reading, so only the changed
text changes. A canonical difference too long for the line table is compared
by the shortest edit script, within the same budget.

When no candidate reads back, a last pass reads the authored block structure:
a block member is traced to the line inside its authored block that declares
it (a subgraph member first mentioned by an edge outside the subgraph and
declared by another edge inside it), and a new statement placed beside a line
inside a block its canonical statement is not in goes after that block's
closer. The statements a rewritten line keeps, and those written beside it,
are written in canonical order (`A:::hot & B --> C` less `A --> C` becomes
`B --> C`, `A[A]`, `class A hot`). A namespace opener the parser does not
accept empty is read as a block, and a block written on one line
(`class Shape <<interface>>`) whose body the edit changes is rewritten there
as the edited block. A declaration whose label the writer would move onto a
new statement that now mentions it first keeps its line, and the new statement
names it bare (`n0[Zero]` stays and the edge is written `n0 --> n1`).

A kept line stays after the first mention it was written after. When the
closest candidate still misreads a name and the edit removed every earlier
line naming it, the statement on the first kept line naming it moves verbatim,
with every line it is read from, to just after the next line naming it (past
that line's authored block, within the same block). Removing `[*] --> S`
before `note right of S` would otherwise leave the note to declare `S` where
it stands, which our reader and Mermaid 12.2.0 both read differently from the
canonical edit; the note instead follows `S --> T`, or the composite whose
body now names `S` first. The kept lines between that apply to the name only
where it exists move with it, in order: removing `A --> B` before
`class B hot` and `click B "…"` moves both past `B --> C`, and removing
`A <|-- B` moves `style B …` and `cssClass "B" hot` past `B --> C`. A line
read as nothing alone (a flowchart `click B` with no `B` before it) is traced
by its reading after the earlier lines that share a word with it.

A new statement written beside its canonical neighbour can stand before what
it needs, where Mermaid 12.2.0 ignores it: `class D hot` beside a classDef
written above `D`, or a new Class classDef before the `cssClass "B" hot` that
gives `B` its style class. When no other candidate reads back, a placement
pass writes it at the earliest place after what it needs, within the block
it was placed in and indented like the line it now follows: after the next
line naming the entity (past that line's authored block), and for a classDef
after the next line that gives the class its style class. A kept Class
classDef that a new `cssClass` leaves before the class it styles stays when
the `cssClass` can be written after the class and before it; otherwise the
classDef moves verbatim to just after the `cssClass`. No such move passes a
statement sharing a word with the one moved, whose order ours may read where
the read-back compares statements as a multiset (two `cssClass` lines giving
one class its style classes). Each round reads the closest candidates'
premature statements (the family's `existingTargets`) and places them; it
runs only after every other pass failed, at most four rounds.

Mermaid 12.2.0 also draws a Class class's paint in statement order, the last
`style` or classDef setting a property winning, where ours draws the class's
own `style` over its style classes, and a style class given later over one
given earlier, whatever the order. The family's `existingTargets` reports such
a statement too (`follows`: the later statement Mermaid draws over it), and
every candidate, however it kept, moved, rewrote or placed its lines, may
leave one only exactly as authored (the same statement, on the same class,
before the same statement). The placement pass writes the new one of the two
on the other side of the kept one: a new or edited `style B` after the kept
classDef of `B`'s style class, a new or edited classDef just before the kept
`style B`; that move may pass the kept line. When both are kept (a new
`cssClass` giving `B` the style class of a classDef below a kept `style B`),
the edit falls back, naming the two lines by keyword and target, never their
paint.

Typical fallbacks: a move that would reorder kept statements (a note on `S`
that would have to follow `S --> T` past a note that declares `T` there; the
receipt names the facts the closest candidate reads otherwise), a classDef
that would have to pass another classDef or a `style` to follow the new
`cssClass` it needs (the receipt names the classDef and the class whose
style-class assignment it would precede), an
edit that empties a family below its grammar floor, a canonical difference
beyond the diff budget, and edits to wrappers the canonical writer does not
own. The receipt names the reason (the statement that could not be traced or
placed, or how the closest local candidate reads differently from the edit);
the source is then the ordinary canonical result.

The same mode, for structured and opaque bodies, is available through the
workflow surfaces:

- Library batches: `applyOps({ source, ops, mode: 'source-preserving' })`.
- CLI: `am mutate diagram.mmd --op '<JSON>'` and `am batch` mutation lines edit
  source-preserving by default; `--canonical` and `preserveSource: false`
  select the whole-diagram rewrite.
- Declarative MCP `mutate`: source-preserving by default for `source` and
  `ops` (`mode: 'source-preserving'` names it).
- Code Mode: `mermaid.mutatePreservingSource(diagram, op)` returns the same
  `{ source, diagram }` result as the library. Returning that successful result
  or its diagram produces a verified envelope with the exact edited source.
- Editor adapter: programmatic `applyOps(source, ops, 'source-preserving')`
  queues the edit in the persistent worker; it does not add an editor control.

Batch success includes `mode: 'source-preserving'`, verification diagnostics
and, for a structured body, the `preservation` receipt. A structured batch is
projected as one edit, then op by op when that does not read back. A failed
batch emits no edited source, even when earlier operations succeeded. Builders
have no original source and do not accept this mode. On opaque bodies these
entrypoints do not remove the portability warning or promise portable Mermaid
export.

`am mutate` and MCP `mutate` default to source-preserving edits. The library
(`mutate`, `applyOps`) and JSONL batch requests keep structured mode as their
default. To re-serialize the whole diagram canonically, as `am format` and
`serializeMermaid` write it, pass `am mutate --canonical` or MCP
`mode: 'structured'`.

## Why not every syntax construct?

Because "structured mutation" is a much stronger promise than parsing enough to render.

To expose one safe mutation op for a family, we need all of this:

- a parser that fully understands the syntax subset it accepts;
- an IR that stores all semantic details needed for edits;
- stable identifiers for edited elements;
- a serializer that can re-emit equivalent Mermaid without dropping constructs;
- verification that can inspect labels/emptiness/structure for both structured and opaque paths;
- tests proving parse → serialize → parse stays stable;
- CLI/MCP/docs/capability declarations that match the implementation.

Many Mermaid families are not one grammar. They are a mix of family syntax, directives, frontmatter, comments, accessibility blocks, style/config overlays, renderer conveniences, aliases, and syntax that Mermaid accepts but normalizes internally. Some constructs are also semantically important but hard to preserve if the IR does not model them exactly.

A partial structured parser is dangerous: it can make unsupported syntax disappear. For example, if we parse only the pieces we know and serialize from that partial IR, we can drop source-provided meaning. That is worse than refusing typed mutation, because the agent would produce a plausible-looking but semantically changed diagram.

External AST libraries do not automatically solve this. A render-oriented AST may canonicalize, normalize, omit comments/directives, or fail to preserve byte/source fidelity. We specifically need an **editing AST**, not just a render AST.

## What we have achieved

We have achieved the safety goal for the current surface:

- opaque fallback bodies round-trip through preserved source instead of lossy structured IR;
- public capabilities match the implementation: every built-in renderable family reports `structured-when-narrowed`, with source-level editing reserved for opaque fallback bodies;
- Code Mode, CLI, docs, MCP SDK declarations, and tests agree on the same public surface;
- the registry, live editor examples, eval manifest, generated `llms.txt`, and generated `am init-agent` snippets are now checked together so new family support cannot silently skip an agent-facing surface.

That is a success for semantic preservation, even though it is less convenient than pretending every Mermaid construct has a typed edit op.

## How an opaque path graduates

An opaque fallback path can become structurally mutable only when a scoped implementation satisfies the same bar:

1. define the syntax subset to model;
2. reject/fall back to opaque for everything outside that subset;
3. add typed body types and mutation ops;
4. serialize without semantic loss;
5. prove round-trip stability with tests and corpus examples;
6. update CLI/MCP/capabilities/docs together.

Until then, opaque/source-level editing is the honest behavior for that body.


## Comments and transaction boundaries

Flowchart and State body comments are retained in metadata beside semantic
statement identities. Serialization re-emits safe standalone `%%` comments;
inline placement may normalize. If an edit removes an anchor, its comment is
retained at the end rather than discarded. Leading wrapper bytes retain their
existing verbatim contract. Other families keep their existing segmented/opaque
policies and report any known loss.

Declarative edits, CLI batches, and builders apply checked operations to private
intermediate bodies, then serialize and reparse once at commit. A failed operation
returns its index and emits no edited source; the original diagram stays untouched.
Single public `mutate` calls retain parser-closure checks at each call boundary.
