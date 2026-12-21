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
- 2026-12-21T12:15:04Z — Pushed code `0821f8ee7`: exact post-snap kernel-grid
  observer and schema 2 capture, with cache-hit/miss/disabled and singleton
  bypass kinds. Shared native graph/label/source-port/edge factories preserve
  JSON input ordering and hosting rules. Passed canonical core and repo tsc,
  targeted lint, unchanged elkjs differential/grid/cache and native scope tests:
  12 tests / 1,782 assertions at canonical 60-second timeout. Earlier 5-second
  differential invocation timed out under compiler load; no assertion mismatch,
  unchanged test passed at canonical timeout. Bare repo check initially could
  not fetch lane-local Trident under network sandbox; explicit existing f080
  `TRIDENT_ROOT` check passed. Port-label active-cell trial hit existing solver
  unsupported contract; no algorithm/fallback added. Clean detached reference
  `/workspace/basalt-lanes/place-reference` at this code SHA is capturing the
  full real corpus to `/workspace/basalt-evidence/place-kernel-reference`.
  Next: freeze evidence, then shared target-based authored producer and direct
  native dense topology/slab consumer. G1–G8 not run; no family cutover.
- 2026-12-21T12:20Z — Reference frozen at clean `0821f8ee7`:
  `/workspace/basalt-evidence/place-kernel-reference`, 656/656 diagrams, no
  refusals, 439 placement / 6,170 pass checkpoints. Actual placements include
  301 cache misses, 52 hits and 86 singleton bypasses, 1,298 ports and 2,459
  labels. Pushed naming-only code `86f1d5f4c` separately: directElkLayout,
  directElkSolver, DirectElkSolver, no alias forms. Owning tests 5/28 assertions
  and lint passed. Producer extraction remains unstaged; no direct-family
  cutover or G1–G8 claim. Next: exact target-based producer parity, then dense
  direct kernel/slab consumption.
