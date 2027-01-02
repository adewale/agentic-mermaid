import { WARNING_SEVERITY, type WarningCode, type WarningSeverity } from '../agent/types.ts'
import { PNG_DEFAULT_SCALE } from '../output-policy-versions.ts'
import { CLI_RENDER_FORMATS, cliRenderFormatHelpLines, DEFAULT_CLI_RENDER_FORMAT } from '../render-output-metadata.ts'
import { FAMILY_NARROWING_NOTE } from '../shared/agent-workflow.ts'

export const GLOBAL_USAGE = `Usage: am <command> [options] [file|-]

Commands:
  render <file|->        Render through a registered output adapter
  verify <file|->        Verify; emits structured JSON warnings
  parse <file|->         Parse; emits ValidDiagram JSON
  serialize              Read ValidDiagram JSON from stdin; emit canonical source
  mutate <file|-> --op '<JSON>'  Apply MutationOp(s); verify + emit source
  preview <file|->       Write standalone HTML preview; optionally --open
  format <file|->        Idempotent reformat
  describe <file|->      Prose summary or AX-tree JSON
  capabilities           Emit JSON describing families + warning codes + mutation ops
  batch                  One process for many diagrams (CI, hooks, scripts, agent loops):
                         JSONL ops on stdin, one JSON envelope per line
  render-markdown <file> Render fenced mermaid blocks in Markdown (SVG or --ascii)
  styles                 List registered styles (looks + themes); see also render --style
  llms-txt               Emit the agent discovery digest
  init-agent             Write a repo-local agent drop-in (AGENTS section, skill, MCP config)

Flags:
  --json                 Structured JSON output
  --ascii                For render-markdown: ASCII instead of SVG
  --op <JSON>            For mutate: one MutationOp
  --ops <JSON|file>      For mutate: JSON array of MutationOps
  --canonical            For mutate: re-serialize the whole diagram instead of keeping
                         untouched authored lines (the default)
  --output <FILE>, -o    Write render/preview output to FILE instead of stdout; an
                         existing FILE is replaced whole (owner, group and mode kept; extended
                         attributes and ACLs not), or left as it was if the write fails
  --open                 For preview: open generated HTML in browser
  --force                For init-agent: refresh generated skill/MCP files
  --style <NAMES|file>   Style stack — comma-separated names and/or .json spec files
  --options <JSON|file>  Shared advanced render options across output adapters
  --seed <N>             Re-roll ink wobble of styled looks (never layout)
  --font-dirs <DIRS>     For render png: extra font directories, comma-separated (CJK coverage)
  --no-system-fonts      For render png: bundled/--font-dirs faces only (host-independent bytes)
  --system-fonts         For render png: load every OS font, so diagrams can name installed families
  --suppress <CODES>     For verify: comma-separated WarningCodes to suppress
  --label-cap <N>        For verify: LABEL_OVERFLOW char cap (default 40)
  --certificates         For render: compute the paint certificate and include it in the receipt
                         (with --format layout, also route/family certificates)
  --gantt-today <DATE>   For render: draw the gantt today marker at DATE (rendering never reads the wall clock)
  --target-width <CELLS> Hard terminal-cell bound for ASCII/Unicode output
  --timeout <SECONDS>    For render, verify, mutate, describe, preview, render-markdown: stop the
                         command after SECONDS and exit 124 (default 120; 0 = no limit; not with --watch)
  --agent-instructions   Print the canonical agent-use guide
  --version, -v          Print the package version (with --json: {"ok":true,"version":...})
  --help                 Show this message (or per-command help: am <cmd> --help)

Exit codes:
  0  ok
  2  arg / parse error (bad flag, missing file, malformed JSON), a render the input refuses,
     or an output file that cannot be written (OUTPUT_WRITE_FAILED: the path and system reason)
  3  verify reported errors (severity 'error')
  4  internal failure: an INTERNAL_ERROR render, or verify errors that are all INTERNAL_ERROR
  124 the command exceeded its --timeout deadline and was stopped (RENDER_TIMEOUT)
`

/** Warning codes of one severity, comma-separated and wrapped for help text. */
function codesWithSeverity(severity: WarningSeverity): string {
  const codes = (Object.keys(WARNING_SEVERITY) as WarningCode[]).filter(code => WARNING_SEVERITY[code] === severity)
  const lines: string[] = []
  for (const code of codes) {
    const last = lines.at(-1)
    if (last !== undefined && last.length + code.length + 2 <= 100) lines[lines.length - 1] = `${last}, ${code}`
    else lines.push(code)
  }
  return lines.join(',\n')
}

export const COMMAND_HELP: Record<string, string> = {
  render: `am render <file|-> [--format ${CLI_RENDER_FORMATS.join('|')}] [--output FILE] [--json]
Render a diagram. Default is ${DEFAULT_CLI_RENDER_FORMAT.toUpperCase()}.
${cliRenderFormatHelpLines()}
  --output <FILE>, -o <FILE> Write the artifact to FILE instead of stdout (one
                    input only). An existing FILE is replaced whole by a new
                    file with its owner, group and mode; extended attributes
                    and ACLs are not carried (where they matter, write to a new
                    path or to stdout). If the write fails FILE is left as it
                    was and the error is OUTPUT_WRITE_FAILED (exit 2)
  --certificates     Compute the paint certificate and include it in --json
                    receipts (default: none is computed); with --format layout,
                    also route/family certificates
  --style <S>       Style stack: comma-separated names and/or .json spec files,
                    merged left → right (e.g. --style hand-drawn,dracula or
                    --style ./brand.json). Applies to graphical and terminal
                    projection. See: am styles
  --options <JSON|file> Shared advanced RenderOptions object; convenience
                    flags override its fields
  --seed <N>        Re-roll ink wobble of styled looks; never moves layout
  --font-dirs <DIRS> PNG only: extra font directories (comma-separated) for
                    scripts the bundled Inter/DejaVu/Noto Emoji fonts don't
                    cover (CJK); uncovered characters warn on stderr. Fonts
                    rank bundled, then these directories in order, then
                    installed fonts: a fallback face draws only characters no
                    earlier face covers (Latin stays Inter beside CJK); a
                    family the diagram names draws all of its text
  --no-system-fonts PNG only: draw with bundled and --font-dirs faces only, so
                    the bytes never depend on the host's fonts. By default an
                    installed font draws only glyphs no bundled face covers
  --system-fonts    PNG only: load every installed font, so a diagram can name
                    an installed family (output depends on the host)
  --security strict Enforce the strict SVG output-security policy
  --gantt-today <DATE> Gantt only: draw the today marker at DATE (in the
                    diagram's dateFormat or ISO YYYY-MM-DD); rendering never
                    reads the wall clock, so without this the marker is absent
  --target-width <CELLS> ASCII/Unicode only: hard output bound in display cells;
                    impossible geometry fails with ASCII_TARGET_WIDTH_IMPOSSIBLE
  --scale <N>       PNG only: output scale multiplier (default ${PNG_DEFAULT_SCALE})
  --bg <COLOR>      PNG only: override the diagram background (white fallback)
  --fit-width <PX>  PNG only: fit output to this pixel width
  --fit-height <PX> PNG only: fit output to this pixel height (mutually exclusive with --fit-width)
  --min-label-px <PX> PNG only: warn below this effective text size
                    (provisional default 9; 0 disables)
  --watch           Re-render one input file on change (non-PNG only)
  --timeout <SECONDS> Stop after SECONDS and exit 124 with RENDER_TIMEOUT
                    (default 120; 0 = no limit); not with --watch
Multiple inputs emit a JSON results array for non-PNG formats.
With --json, success prints {"ok":true,...}: textual forms as
{"ok":true,"<format>":"...","receipt":{...},"warnings":[...]}, layout as the
layout JSON plus "ok". With --output FILE the file always holds the plain
artifact; --json then prints {"ok":true,"path","bytes","receipt","warnings"}.`,
  styles: `am styles [--json]
List every registered style. A style is a partial description of how diagrams
look; a colors-only style is a palette, a full look sets stroke/fill/typography
too. Stack them with render --style (e.g. --style hand-drawn,dracula) and
re-roll ink with --seed. Custom styles are JSON records (docs/style-authoring.md);
pass a .json file path anywhere a name is accepted.
With --json: [{ name, canonicalId, kind: look|palette, isDefault, backend, intent?, blurb }].`,
  verify: `am verify <file|-> [--markdown] [--full] [--suppress A,B] [--label-cap N] [--style NAMES|file]
Always emits JSON. By default it emits the MCP verify payload: {ok, family,
summary, warnings, checks, layout: {bounds, nodes, edges}} (parse failures:
{ok:false, errors, warnings, family?, example?}).
  --full            The full result instead: {ok, warnings[], checks, layout},
                    with the complete layout (~10x larger)
With --markdown: verify top-level Mermaid fences and emit {ok,file,blocks[]}
(already compact; --full does not apply).
Nested list/blockquote fences require host extraction; HTML examples are skipped.
Warnings use physical document lines; lineIsBlockStart marks a fallback when
no precise source line is available. Backtick and tilde fences are supported.
  --style <S>       Resolve the same named/file-backed Style used by render so
                    inspect-only Brand constraints evaluate the styled Scene.
Error codes flip ok=false:
${codesWithSeverity('error')}.
RENDER_FAILED: the strict render parser, layout, or theme colors reject the source
or its configuration; origin says which.
INTERNAL_ERROR: an Agentic Mermaid defect, not the source; defaultRender says
whether an ordinary render still produces output. Report it with the source.
BRAND_CONSTRAINT_ERROR: only when a Style constraint explicitly selects action=error.
Warning codes:
${codesWithSeverity('warning')}.
LABEL_OVERFLOW counts characters against --label-cap.
Brand constraints inspect without repainting or relayout; other Tier-3 lint is advisory.
Exit 0 if ok, 3 if verify reports severity='error', 4 if every such error is INTERNAL_ERROR.`,
  parse: `am parse <file|->
Emits ValidDiagram JSON (Maps serialized to objects). Exit 2 on parse error.
Pipe to 'am serialize' to round-trip.`,
  serialize: `am serialize  (reads ValidDiagram JSON on stdin)
Emits canonical Mermaid source. Accepts the JSON shape that 'am parse' emits;
rebuilds the diagram via synthesizeFromGraph without re-parsing source.`,
  mutate: `am mutate <file|-> (--op '<JSON>' | --ops '<JSON array|file.json>') [--canonical] [--json [--full]]
Applies one or more MutationOps, verifies the final diagram, then emits source.
With --json, emits {ok, family, source, verify, mode?, preservation?}.
By default the edit is written as a local change: every authored line the ops
do not touch (comments, blank lines, indentation, quoting, :::classes,
directives) is kept byte for byte and new statements are written in portable
Mermaid next to related ones. The result must read back as the same diagram as
the canonical edit; when no local change does, the canonical source is emitted,
a note goes to stderr and --json carries preservation:{method:"canonical",
reason} (method "local" otherwise). Opaque Class/Flowchart bodies accept only
their bounded source operations.
  --canonical       Re-serialize the whole diagram canonically instead, as
                    serializeMermaid writes it (no preservation field).
  --full            With --json --canonical, verify is verify's full result
                    instead of the compact MCP verify payload {ok, family,
                    summary, warnings, checks, layout: {bounds, nodes, edges}};
                    source-preserving edits always embed the compact
                    {ok, warnings, checks}
Registered families with mutationOps have typed mutation; discover the live roster,
narrowers, and op names with 'am capabilities --json'. On opaque-fallback diagrams
(unmodeled syntax) an op outside the bounded source operations returns a structured
error, INVALID_OP or UNSUPPORTED_FAMILY (UNSUPPORTED_FAMILY with --canonical) (exit 2). Verify failures
exit 3 (4 when every error is INTERNAL_ERROR) and omit source. An INTERNAL_ERROR the
source already had does not block the edit.
${FAMILY_NARROWING_NOTE}`,
  preview: `am preview <file|-> [--output preview.html] [--open] [--json] [--security strict]
Writes a standalone HTML preview containing strict-mode rendered SVG. Without
--output, emits HTML to stdout unless --open is set, in which case a temp HTML
file is written and opened. With --json, emits {ok,path,opened,bytes} for file output.`,
  format: `am format <file|-> [--canonical-wrapper]
Parse then re-serialize. Idempotent. The leading source wrapper (frontmatter,
%%{init}%% directives, comments before the header) is preserved byte-verbatim
by default; --canonical-wrapper instead synthesizes Mermaid's documented shape
(title/displayMode top-level, everything else under config:, directives folded).`,
  describe: `am describe <file|-> [--format text|json|facts] [--json]
Summarize a Mermaid diagram. Text format emits prose by default; --json wraps
it as {ok,text}. --format json emits the structured AX tree
{kind,nodes,edges,entryPoints,sinks}; with --json it wraps as {ok,tree}.
--format facts emits deterministic semantic fact lines; with --json it wraps as {ok,facts}.`,
  capabilities: `am capabilities [--summary | --full] [--family <id>[,<id>...]] [--json]
Emits JSON describing the SDK's capability surface (always JSON). By default
it emits the index (~12 KB):
  { view: "summary", sdkVersion, families: [{ id, editPolicy, narrower,
    headers, mutationOps }], warningCodes: [code], outputFormats, detail }
editPolicy is "structured-when-narrowed" or "source-level-only". Then run
--family for the families you will edit.
  --family <IDS>    The full entries of only these families (comma-separated
                    ids, in the order given), with each mutation op's exact
                    opFields, conformance, identity and example; an unknown id
                    exits 2 listing valid ids
  --summary         The index (the default without --family; with --family,
                    the index of only those families)
  --full            The full object (~130 KB):
  { sdkVersion, resolvedScene,
    families: [{ id, identity, conformance, hasMutate, hasExtractLabels, mutationOps,
                 opFields?, editPolicy, narrower?, headers?, example }],
    warningCodes: [{ code, tier, severity, origins }],
    outputFormats: ${JSON.stringify(CLI_RENDER_FORMATS)} }`,
  batch: `am batch [--jsonl]  (reads JSONL from stdin; --jsonl names that mode)
Each line: { op: "render"|"verify"|"parse"|"serialize"|"mutate", source: string,
options?: {}, mutation?: MutationOp, mutations?: MutationOp[],
preserveSource?: boolean }. A mutate line keeps untouched authored lines, as
am mutate does; preserveSource: false rewrites the whole diagram. Emits one JSON
envelope per nonblank line, in order, without waiting for EOF:
{ ok, op, data?, error? }. Malformed JSON or unknown ops surface as ok:false;
the batch continues and exits 0 even if lines errored. Input/output failures
exit nonzero. Slow output consumers apply backpressure.

Use one batch process, not one per-file command per diagram, whenever a
workflow handles more than one diagram without a person in the loop: CI
checks, pre-commit hooks, scripts over a docs tree, agent loops. Start-up
dominates per-file runs. Per-file commands remain the one-shot path.
Envelopes carry no request id: pair them with requests by line order.
Check ok on every envelope; a verify line with an error finding is ok:false
with error.code VERIFY_FAILED, and one whose source does not parse or names no
drawable family has the code am verify and am render report (PARSE_FAILED,
UNKNOWN_HEADER, UNSUPPORTED_FAMILY, FAMILY_DESCRIPTOR_MISMATCH). Limits: render refuses png, so render PNG
files one at a time with 'am render <file> --format png --output <file.png>';
and batch takes no --timeout, so bound the process from outside, as in
'timeout 600 am batch --jsonl < requests.jsonl'. Render SVG ids are
namespaced by line (d0-, d1-, ...) for embedding several diagrams in one page,
so a diagram's SVG depends on its line; a workflow writing one SVG file per
diagram passes its own options.idPrefix (used verbatim, for example derived
from the file path) or renders per file.`,
  'render-markdown': `am render-markdown <file.md> [--ascii]
Render fenced Mermaid blocks: CommonMark \`\`\` or ~~~ fences whose info string
starts with mermaid (any case), including fences in list items and block quotes.
Emits {ok,blocks:[{index,line,ok,format?,output?,error?}]}; line is the 1-based
line of the opening fence. Bad diagrams yield ok:false entries and do not abort
the rest of the Markdown file.`,
  'llms-txt': `am llms-txt
Emit the committed agent-discovery digest generated from current capabilities.`,
  'init-agent': `am init-agent [--dir <path>] [--force] [--json]
Write a repo-local, agent-agnostic drop-in so coding agents discover the
parse → narrow → mutate → verify → serialize contract automatically. Creates
without clobbering by default:
  - AGENTS.md marked section pointing agents at the workflow + hosted docs
  - skills/agentic-mermaid-diagram-workflow/SKILL.md generic skill bundle
  - .mcp.json sample agentic-mermaid MCP server config
--dir defaults to the current directory. --force overwrites skill/MCP files;
the AGENTS.md section is always appended only once, guarded by a marker.`,
}
