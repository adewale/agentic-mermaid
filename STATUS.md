# Basalt slab lane

Branch `basalt/slab`, worktree `/workspace/basalt-lanes/slab`, base `c0a6c6c91`.
Owns `src/basalt/core/{slab,index,ids}.ts` and `src/__tests__/basalt-slab.test.ts`.
Read plan §§3, 8.3 and repository rules. No family cutover or performance claim.

2026-12-21T10:53Z | `7a0236e9b` pushed | PASS 5 runtime tests (2713 assertions), core typecheck, focused lint, diff check | FAIL none | G1–G8 not run | Next: uniform-grid index compared with independent brute force through edits and rollback; replace per-intern identity roster copy with stable readonly live roster after root review.

Storage uses private Float64 columns, runtime read-only proxies, detached
snapshots, exact raw-pixel or safe-integer grid/cell coordinates, authoritative
six-field Rectangle input, and nested LIFO row journals. Rollback increments
revision, invalidates appended references, and preserves outer rollback through
inner commits. Identity metadata is copied and frozen per entry.

Commands: prepend `/workspace/basalt-tools/node_modules/@oven/bun-linux-x64/bin`
to PATH; `bun test src/__tests__/basalt-slab.test.ts`; `bun run typecheck:core`;
`node_modules/.bin/biome lint src/basalt/core src/__tests__/basalt-slab.test.ts`.

2026-12-21T10:56Z | `1865dd053` pushed | PASS 9 runtime tests (10801 assertions), core typecheck, focused lint, diff check, bundled Node storage/index/rollback smoke | FAIL none | G1–G8 not run | Next: independent root review and integration of code-only `7a0236e9b` then `1865dd053`; actual family adapters and quiet-machine measurements still required.

Spatial index stores each primitive once by its minimum-corner bucket, expands
queries by maximum bucket span, filters against exact bounds, and returns
stable box/point/path row order. It rebuilds when revision changes, including
rollback and point changes affecting path bounds. Storage is linear; query
bucket visitation is bounded by primitive count, independent of coordinate
magnitude. Rebuild-on-sync is provisional, not an incremental-performance claim.
Identity entries now use a stable live read-only roster, avoiding per-intern
whole-roster copies. Metadata custody remains per-entry immutable.

Code commits contain no STATUS changes; do not cherry-pick STATUS-only commits.
