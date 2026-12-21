# Basalt writer lane

Branch `basalt/writer`; worktree `/workspace/basalt-lanes/writer`.
Base `47421838b`; shared slab identity-table helper root `346d94c07` cherry-picked
as `9439cbb38`. Owns `src/basalt/svg/` and `src/__tests__/basalt-writer.test.ts`.
Plan contract and commit protocol: `docs/project/basalt-backend-plan.md` §§3, 8.3.

2026-12-21T11:26Z | `d278911674b4092cb94c0bb88917df0fb9812748` pushed | PASS 4 focused tests/808 assertions, final core typecheck, focused lint, diff check | FAIL none | G1–G8 not run | Next: independent root review; pause all CPU work for the browser baseline window. Integrate this code-only commit after the root helper, excluding lane STATUS commits.

Actual `lowerPacketDrawing` feeds a recording DrawingFactory. Supported rects,
prepared text and packet owner groups are retained as typed tokens, then group
ownership is resolved before flattening. Unsupported primitives/presentation
are refused. Candidate SVG is emitted directly from slab primitives and closed
typed payloads. Separate tests use existing Scene leaf writers as byte oracles
over real official packet sources with default and styled options.

Text uses the actual retained immutable PixelTextBlocks: wrapping cannot be
reconstructed from their lost maxWidth. The dense readonly roster is a view of
these genuine existing preparations, not a new measurement engine. Ownership
brands do not establish request execution/profile provenance.

Rectangle observations retain exact post-format coordinates, dimensions,
radii, numeric stroke width and paint strings in a detached observation. Text
observations retain only root anchors/typography: descendant glyph positions,
advances and complete paint certification are explicitly unverified.

The wrong-table same-index case (slab owner A index 0, supplied table B index 0)
failed its regression without the new association guard and passed with it.
Slab ownership is checked before snapshotting the list.

Remaining: document shell, CSS and font resources, color resolution,
accessibility injection, resource namespaces, complete text observations and
whole-document/family qualification. No renderer routing changed; no family
cutover or speed improvement is claimed.

Commands: prepend `/workspace/basalt-tools/node_modules/@oven/bun-linux-x64/bin`
to PATH; `bun test src/__tests__/basalt-writer.test.ts`; `bun run typecheck:core`;
`node_modules/.bin/biome lint src/basalt/svg src/__tests__/basalt-writer.test.ts`.
