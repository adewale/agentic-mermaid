# Basalt oracle lane

Owns `eval/basalt/`, the internal synchronous hook in `src/layout/pass.ts`, and
its existing boundary test. Branch `basalt/oracle`, worktree
`/workspace/basalt-lanes/oracle`. Base `9dd3e4736`. No family has cut over.

Contract: copy actual current geometry after each enabled graph pass and at
family completion; compare exact values and identities without rounding;
retain refusals and missing coverage as not-run/failed. See
`docs/project/basalt-backend-plan.md` §3 and §8.3 for ownership/push protocol.
Run commands from `eval/basalt/README.md`; prepend
`/workspace/basalt-tools/node_modules/@oven/bun-linux-x64/bin` to PATH here.

- 2026-12-21T10:45Z — First implementation checkpoint pending push: captures all
  656 real diagrams with 6,170 pass snapshots, zero capture errors; 652 diagrams
  spanning all 33 families have off-grid public geometry. Evidence:
  `/workspace/basalt-evidence/oracle-real/manifest.json` (exploratory dirty-source
  run before provenance field added). `bun test src/__tests__/layout-pass.test.ts`:
  232 passed, 0 failed; Biome lint passed. G1–G8 not run against Basalt. Next:
  clean-source capture/repeatability, deliberate mismatch and refusal probes,
  validate typed-edit dry run; then referee review. No timing claims.
- 2026-12-21T10:46Z — Pushed `a9b882417` to `origin/basalt/oracle`.
  Passed: 232 layout-pass tests, Biome lint, full repository TypeScript check,
  typed-label edit dry run. Failed: none in those checks. G1–G8 against Basalt:
  not run. Next: clean-source capture and provenance hardening.
- 2026-12-21T10:48Z — Pushed `cc4bb89c4` to `origin/basalt/oracle`.
  Untracked source now marks captures dirty; external/untracked adapters cannot
  qualify revision-bound comparison. Gate claims remain not run. Next:
  clean-source repeatability and deliberate mismatch/refusal probes.
- 2026-12-21T10:49Z — Exact clean-source repeatability at pushed `cc4bb89c4`:
  two independent captures each cover 656/656 real diagrams, 6,170 pass snapshots;
  comparison has 656 matches, zero failures and zero not-run. This validates
  capture repeatability, not Basalt G1. Evidence directories:
  `/workspace/basalt-evidence/oracle-clean-a`, `oracle-clean-b`;
  report `/workspace/basalt-evidence/oracle-repeatability.json`.
  Direct negative probes on the real first flowchart capture detect a 1/128-px
  pass-coordinate change at its exact path; equal refusals remain not-run and
  exit 1; external/untracked adapters remain unqualified and exit 1. Report:
  `/workspace/basalt-evidence/oracle-negative-probes.json`.
  Passed: full repository TypeScript check, 232 layout-pass tests, lint, real
  typed-label edit dry run. G1–G8 against a Basalt candidate remain not run.
  Next: root referee reviews/integrates; future slab adapter must emit the
  exact native semantic checkpoint shape. Quiet-machine timing deferred to bench.
