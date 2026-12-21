# Basalt current-route storage

Owner: root shared-core work. Branch `basalt/core-routes`, source checkpoint `c3dc8343f`, integrated on `basalt-backend` without this lane log.

2026-12-21T14:09:33+00:00 — source pushed. Atomic exclusive owner-bound replacePathPoints keeps path rows and unrelated references stable; points.active distinguishes retired slots; spatial queries omit retired points; full batch validation and nested rollback cover numbers, ranges and activity.

Checks: 13 slab/property tests / 13,396 assertions; focused Biome/diff; canonical core TypeScript passed. Repository phase initially failed dependency acquisition in this fresh worktree; rerun with supported TRIDENT_ROOT=/workspace/agentic-mermaid/bench-report/.trident/f080278e31e4202ca89d524e4ee9e4cf3cbff038 passed. Evidence /workspace/basalt-evidence/path-replacement-{core-tests,typecheck,repo-typecheck}.log. Route consumer independent read-only review found no concrete issue. Actual stage3 consumer then passed its former fixed-size failure, frozen2-to4 geometry, maintained24/2-to26/1 counts, stable references, index membership and outer rollback. Root combined f9e3f2429 typechecks/tests and672 direct checkpoints passed.

Limits: retired capacity retained; exclusive-span validation scans paths; spatial index rebuilds by revision. No G7 or full-family gate claim. Next: route lane owns real stage4 adoption. Do not modify core from that lane; propose an actual consumer gap to root if found. No active core checks or source edits.
