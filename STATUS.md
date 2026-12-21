# Basalt contracts lane

Branch `basalt/contracts`; worktree `/workspace/basalt-lanes/contracts`.
Owns `src/basalt/core/` interfaces and glossary rows. Contract and execution
protocol: `docs/project/basalt-backend-plan.md` §§3, 8.3. No runtime code,
package exports, render switch or family cutover is implemented here.

2026-12-21T10:44Z | `0e9062778` pushed | PASS core typecheck, Biome lint (2321 files), diff check | FAIL none | G1–G8 not run | Next: independent review and integration; then slab lane implements storage/write log/index against these interfaces.

Representation decision: existing official pie label/legend coordinates are
off-grid (orchestrator's example `official/pie:pie.md#0`, legend y `140.78`).
Use Float64 coordinate columns tagged `layout-grid`, `raw-pixel`, or `cell`;
require safe integers only in grid/cell units, never silently round raw pixels.
Text metrics retain existing prepared pixel/cell blocks. Evidence binds to one
slab identity and revision. The writer owns its closed typed operation union;
this checkpoint defines its envelope, not a complete paint vocabulary.

Verification: prepend `/workspace/basalt-tools/node_modules/@oven/bun-linux-x64/bin`
to PATH; `bun run typecheck:core`; `bun run lint:biome`; `git diff --check`.
The worktree's untracked `node_modules` symlink is local and must not be staged.
