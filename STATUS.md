# Basalt measured-text lane

Branch `basalt/text`, worktree `/workspace/basalt-lanes/text`. Owns
`src/basalt/core/text.ts` and `src/__tests__/basalt-text.test.ts`. Base
`cc7d128d7`. The plan's §3 contract and §8.3 commit/push protocol apply.

- 2026-12-21T10:57Z — Pushed `b4b9825c4` to `origin/basalt/text`.
  Implemented request-local pixel/cell measured-text tables with existing
  preparers as authority, exact execution isolation, immutable display capture,
  complete option keys, and a live read-only entry roster. Five boundary tests
  pass (161 assertions); lint and core typecheck pass. Differential against
  actual prepared blocks from clean oracle captures: 6,551 blocks across all
  656 real diagrams and all 33 families; 13,102 exact pixel/cell comparisons,
  no mismatches. Evidence `/workspace/basalt-evidence/text-real-labels.json`;
  runner `/workspace/basalt-evidence/validate-text.ts`.
  G1–G8 against a family cutover: not run. No timing claim. Current unsupported
  extension gap: undeclared live nested display fragments do not gain ownership
  via shallow freeze; this new internal table fails closed. No ordinary real
  prepared label hit that boundary. Existing public preparers remain unchanged.
  Next: root referee review/integration. Reuse only within one admitted request;
  construct pixel table with its explicit TextMeasurementExecution, including
  undefined for default metrics. Never key host executions by id/version alone.
