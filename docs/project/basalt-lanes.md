# Basalt: rules for lane agents and reviewers

Read this before working on a Basalt lane or review, on any machine. The plan
is [basalt-backend-plan.md](basalt-backend-plan.md) (§4.5, §6 and the owner
decisions in §10 bind), current state is in
[basalt-progress.md](basalt-progress.md) "Resume here", review findings are in
[basalt-review.md](basalt-review.md), and project rules are in `CLAUDE.md`.

## Lanes

- **Branches.** `basalt-backend` is the integration branch; only the
  integrator pushes it. A lane commits only on its own `basalt/<name>`
  branch, never force-pushes, and merges nothing into it except
  `origin/basalt-backend` or the candidate branch its brief names.
- **Files.** A lane edits only what its brief assigns and none of the files
  the brief lists as another lane's. If the fix belongs in one of those,
  it writes the patch to a scratch file, stops on that part and reports it
  with evidence.
- **Commits.** One coherent change per commit, with the contract and the
  measured evidence in the message. A commit that answers a review finding
  fills that finding's `Response:` line in the same commit. No model names
  in the repository. No pull requests, issues or GitHub comments.
- **Output.** Public SVG stays byte-identical unless the brief says the
  change alters output: `bun eval/basalt/ci/digest.ts <checkout>` prints
  the corpus digest over 1,312 renders with `errors 0`, which must equal
  `FROZEN` in `eval/basalt/ci/lane-check.sh`, its one recorded value. A change
  meant to alter output updates `FROZEN` in the same commit and names the real
  diagrams that changed, with before and after renders (decision 93(7)).
  Basalt's receipts are never more favourable than the current pipeline's,
  and work counts (`checks.operations`) are never compared across
  pipelines (decisions 15 and 28).
- **Readers and writers (decision 93).** A change to how a family's source is
  read or written runs `bun eval/basalt/ci/reader-diff.ts --base <origin/basalt-backend
  checkout> --candidate <lane checkout>` before pushing and reports each invariant
  class with its count (content lost, round trip broken, Mermaid rejection without
  a warning, refused where Mermaid accepts). A non-empty class is fixed, or shown
  present on the base. Such a change is reviewed on the lane head before it merges.
- **The reader differential.** `eval/basalt/ci/reader-diff.ts` mutates the real
  diagrams of `--family <id>` (default all; `--count` mutants each, default 200;
  `--seed`) with quotes, comments, delimiters, decorations, entities and wide
  characters, and compares the two checkouts and Mermaid 12.2.0 on every source.
  It needs the reference (`bun run reference:mermaid`, or `MERMAID_REFERENCE_DIR`)
  and exits 2 without it unless `--no-mermaid` is given, which leaves the Mermaid
  columns out. Each checkout needs `node_modules`. An unmutated real diagram the
  base draws and the candidate refuses fails the run with or without Mermaid. A
  class found on one checkout alone (crash, silent Mermaid rejection, fewer texts
  than Mermaid's labels, broken round trip) is split by class and reason into new
  in the candidate, also on the base, and fixed. It prints each class with its
  count, how many unmutated real diagrams it holds and its shortest examples
  (`--json` for the whole report), and exits 1 only when a new or
  base-against-candidate invariant class is non-empty. Run it with the changed
  family before pushing. A family with few real diagrams needs a few thousand
  mutants, and the seed matters: at `--count 3000`, seeds 1 and 2 found R43-1's
  dropped Mindmap nodes and seed 3 did not, so try more than one.
- **Instructions live in the repository (decision 93).** What binds a lane is in
  the plan, this file or the review log; a brief or message names the file and
  commit, and the lane's report quotes the commit it read.
- **No special cases.** A finding earns code only by occurring in real
  input (`CLAUDE.md`). No fallback, retry, budget or branch for one
  diagram, size or family.
- **Tests.** A test protects a behaviour and fails when the fix is
  reverted; show red then green. No `todo` or skip to get green.
- **Speed.** Time both arms in one process in per-thread CPU with a
  self-against-self control (`bun eval/basalt/probe/cold.mjs paired cold
  corpus`, and `paired-both` for the gate; decisions 27, 31, 32 and 34). A
  change is a gain only when its interval does not overlap the control's.
  Count work (calls, reads, writes, cache misses) on both pipelines before
  trusting a profile (decision 35). Never invent a number.
- **State the runtime mode.** These cloud environments set
  `BUN_OPTIONS=--smol` (Bun's small-heap mode, which collects far more
  often). Users do not run that way. Gate numbers, and any timing or heap
  figure in a report or a commit message, are taken with
  `env -u BUN_OPTIONS`; a figure taken in small-heap mode says so.
- **Count before you time (decision 42).** An accessor on a hot path
  returns a view or a stored value; it never builds an object, array or
  key per read. Before a family's first timing, report a count table per
  render on its real diagrams, Basalt against the current pipeline:
  objects and arrays built by accessors, text preparations and lookups,
  boxes and points written, slab appends, number formats. A count where
  Basalt is higher is removed or explained in one line.
- **Time before you push (decision 42).** A commit that touches a render
  path, a correctness fix included, carries its in-process comparison in
  the message: the change behind a temporary flag in one checkout, arms
  shuffled, per-thread CPU, a self-against-self control, the family's
  real diagrams. Two checkouts in one process differ by about 4% on their
  own, and two processes cannot resolve 3%.
- **Construct, do not re-check (decision 44).** When a lane meets a check
  that re-proves what an earlier stage guarantees, it reports it with the
  measured cost and what would make the guarantee structural. It removes
  the check only inside its own files and only with the guarantee made
  structural in the same commit; otherwise it reports and leaves it.
- **Close the class (decision 42).** When a finding is the second of its
  kind (an entry that draws without Basalt, a limit one surface enforces
  and another does not), fix it at the one owner and drive the test from
  the owner's own table, so a new member fails until it is handled. Do
  not copy the table into the test.
- **Before reporting.** Merge the current `origin/basalt-backend`, then
  run `eval/basalt/ci/lane-check.sh <checkout>` and quote its output, and
  run the full `bun run test`. The lane check selects tests by name and
  direct import only; through imports, a change to one module under `src`
  reaches most test files (477 to 641 of 712 for the modules tried on 25
  December), so the full suite is the transitive selection. A failure that
  also fails on the base is pre-existing: say so. Any other is the lane's
  to fix. A head is offered for merge only when the full suite passes on
  that exact head (decision 93(3)). The three `unified-benchmark-cli` tests need the pinned Mermaid
  oracle, which cloud sandboxes do not install; they fail there on every
  revision.
- **Open questions.** If the work depends on a question put to the owner,
  build the integrator's recommended answer on the branch and say which
  parts depend on it (decision 30).
- **Report.** What changed (branch, commits) or was found; evidence with
  intervals and controls; gates run and their results; what remains; and
  whether the integrator can take it as is. Say plainly if nothing was
  worth changing.

## Review rounds

A lane change to a reader or writer is reviewed on the lane head before it
merges (decision 93(1)). Two reviewers read the same revisions independently, then each tries to
disprove the other's findings. Reviewers are read-only: no commits, pushes
or edits. "No findings" is a valid result. At most five findings each,
ranked, with no style nits and no risk without a demonstrated or concretely
constructible failure.

- **Reviewer A, correctness and safety: try to break it.**
  - A removed guard whose protection is now nowhere: a caller object
    (getter, Proxy, mutation after the call, shared array) that changes
    cached or shared state, corrupts output or reaches the SVG unescaped.
  - Admission that does not copy what later stages trust.
  - Output that differs from the base, or between cold and warm renders,
    pipelines or orders. Vary options (decision 35): a non-bundled font, a
    fresh `idPrefix`, `compact`, `security: 'strict'`,
    `graphLayout.quality`, the looks, and text outside the measured
    characters.
  - Rollback paths that leave changed geometry after a rejected pass.
  - Deleted tests that protected a public contract with no replacement.
- **Reviewer B, design, size and speed: what a professional would object
  to.**
  - Defensive machinery that survived under another name, or moved
    without shrinking.
  - Duplication: two versions of a stage, adapters keeping two paths
    alive, tests that restate the implementation.
  - Structure a newcomer could not follow.
  - Hot paths that allocate per point or edge, or read far more often
    than they write.
  - Memory retained after a render, including with a fresh `idPrefix` per
    render.
  - Code that grew where the change should have deleted it.
  - Defence in depth where construction would do (decision 44): a check,
    walk, copy or freeze that re-proves what an earlier stage already
    guarantees. Name what guarantees it, what re-checks it, the measured
    cost, and what would make it structural so the check and its code can
    be deleted. A guard on input from outside (hosts, registered
    backends, custom measurers, untrusted source) is not a candidate.
- **Each finding gives:** title and severity (blocker, important, minor);
  where (file and line at the head); the claim in plain sentences; the
  evidence (input, command and actual output, and whether it was run);
  whether the change introduced it; a concrete, minimal suggested change;
  how to confirm the fix; and confidence.
- **The integrator** checks each surviving finding against the code, logs
  at most five per round in `basalt-review.md` with a blank `Response:`
  line, and reports dropped findings and reviewer-health flags to the
  owner. A finding that would change direction goes to the owner, not the
  log.
