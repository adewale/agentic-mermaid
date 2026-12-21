# Basalt progress

Owner-facing scope and status: [PERF-2](../../TODO.md). Contract, gates and lane
protocol: [the plan](basalt-backend-plan.md), §§3, 6 and 8. This file records
integration decisions and evidence; it is not a second backlog.

## Resume here

- Integration: `basalt-backend` in `/workspace/agentic-mermaid`.
- Worktrees: `/workspace/basalt-lanes/<lane>`. Each lane has `STATUS.md` with
  its last pushed commit, verification, limitations and next action.
- Active AM lanes: `basalt/slab`, `basalt/text`; Trident: `basalt/baseline`.
  Completed foundation branches: `basalt/contracts`, `basalt/oracle`.
- Initial source oracle: AM `9dd3e47360a3a96c0c10aabb943b342bb650a5bb`.
  Trident baseline work starts at `079b7c8`; no campaign is qualified yet.
- This computer's Bun 1.4.4:
  `/workspace/basalt-tools/node_modules/@oven/bun-linux-x64/bin/bun`.
  Prepend that directory to `PATH` for repository commands.

Read the lane status, inspect `git status`, and check remote heads before
resuming. Preserve edits. Only the orchestrator integrates; lane commits remain
on their own branches. Do not merge a lane's root `STATUS.md` over another's.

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

## Integration record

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
