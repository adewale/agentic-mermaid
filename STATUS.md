# Basalt place lane

Branch `basalt/place`, worktree `/workspace/basalt-lanes/place`, verified base
`2dd0614e8`. Owns `src/basalt/graph/place/`, placement tests, approved shared
kernel/provider files, ELK placement observation and `eval/basalt` oracle adapters.
Core contracts/writer/Scene remain outside this lane. Follow plan §3 and §8.3.

- 2026-12-21T12:00Z — Pushed `e23e55858` native-kernel source-boundary checkpoint.
  Shared node defaults, hierarchy/port/model-order initializer, existing native
  solver, and numeric emission sink now serve JSON and native frontends without
  changing the JSON facade's observable results. Native sink receives all source
  ports even without JSON payload or external key; JSON retains its legacy skip.
  Source/Node-CJS/browser-lazy providers expose native entry without eager import.
  Passed: unchanged elkjs differential/grid/cache plus native/no-JSON,
  anonymous-port and deferred-provider regressions: 10 tests, 1,767 assertions;
  canonical core typecheck; targeted lint. No family selects native placement.
  Evidence `/workspace/basalt-evidence/place-checkpoint-tests.log`,
  `/workspace/basalt-evidence/place-checkpoint-typecheck.log`.
  G1–G8 not run. Next: direct dense topology/slab builder, exact absolute-grid
  numeric sink, actual kernel-grid observation including cache/bypass, and schema
  enforcement so old captures cannot silently omit ports/labels.
