# Basalt collector bridge lane

Branch `basalt/bridge`, worktree `/workspace/basalt-lanes/bridge`, base
`47421838b`. Owns the checkout-only extraction in `eval/trident/prepare.ts`,
`eval/basalt/trident.ts`, `eval/basalt/trident-config.json`, the explanatory
Trident README paragraph, and the existing launcher boundary tests.

- 2026-12-21T11:21Z — Pushed code checkpoint `92b013179` to `origin/basalt/bridge`.
  Basalt pins reviewed Trident `180b0f0bda6b6057704a990e13dc353882e7befc` independently
  of the product diagnostics' legacy library pin `f080278e31e4202ca89d524e4ee9e4cf3cbff038`.
  Root approved the plan adjustment after tracing 30 removed helper modules and
  roughly 129 canonical type errors from a global library advance. Newer Trident
  deliberately deleted the old campaign/resource engines; existing ownership
  branches supplied no replacement. This change neither restores those engines
  nor migrates unrelated product campaigns.
  Passed: canonical `bun run typecheck:repo` with old product pin; non-measuring
  `bun run bench --list --profile full`; seven existing/new launcher boundary
  tests (29 assertions); targeted Biome lint. Exact final collector
  `--prepare-only` and `davebench:node --help` succeeded; CI permits static setup
  and help while refusing collection before acquisition. Product library link
  remained on the old pin after actual Basalt preparation/help.
  Evidence: `/workspace/basalt-evidence/bridge-typecheck-repo.log`,
  `/workspace/basalt-evidence/bridge-product-list.log`.
  No measurement or G1–G8 claim. Next: root integration and plan/progress wording.
  Use `BASALT_TRIDENT_ROOT` for the Basalt collector; `TRIDENT_ROOT` remains the
  product diagnostics' library. Basalt checkout preparation registers no links.
