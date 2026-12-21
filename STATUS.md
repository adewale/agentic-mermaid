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
