# Basalt performance programme: engineering log

Decision 76. Target: approach Pele's first-render CPU on the 217 real Flowchart and State
diagrams (sha256 of ordered `[id, source]` pairs `314a9b28ca961551e8c2357cd2554d92fa96911673be7421bd803750f234fa03`)
without losing correctness, quality, determinism or security. Baseline (owner, 3f369b4dc, Bun
1.4.4, thread CPU, five randomized first-render traversals in fresh processes): Basalt 9,296 ms
total, 19.68 ms geomean; Pele 1.13.0 746 ms, 1.70 ms (12.5× / 11.6×). Geometry is 73% of the gap.

Harness baseline (Agent H, `d48279711`, same method, all arms in one process): Basalt 2,414 ms
total / 5.63 ms geomean; Pele 213 / 0.745 (11.3× / 7.6×). With Pele in its own process the gap
is 15.4× / 11.8×; report both. 100 diagrams skip the layered solver (65 single-node, 35 chains).
Validity: compare Basalt builds in one process (separate processes read identical builds 9%
apart); resample processes as well as diagrams; claims use 20 processes, geomean, by group
(resolution then about −1.4/+2.0% geomean).

One row per experiment. Ratios are new ÷ control of the same revision unless stated.

| # | Hypothesis | Baseline | Change | Ceiling | Result | Quality | Decision | Next step |
|---|---|---|---|---|---|---|---|---|
| 1 | PNG chunk CRC-32 is computed bit by bit over every byte twice | `e989854f7`, 651 real PNGs, 27,651 ms | 256-entry table (`basalt/png-crc` `ae4c0e5d9`) | ≈12% of PNG | PNG 0.879 (24,312 ms) | PNG bytes identical (sha256 `790add52000e6651`) | Keep; merge with the next batch | — (PNG only; no effect on SVG) |
| 2 | Editor exports post receipts whose lazy certificate structured cloning computes, drawing each diagram again | `558011ce9`, 80 real F+S PNG exports through the real worker, 4,182 ms wall | Worker posts receipts without the certificate unless `certify: true`, as the CLI and MCP do (`basalt/editor-receipt` `32e04530e`) | One extra drawing per export | 0.93 wall including rasterization | Output unchanged; new worker test red without the fix | Keep; merge with the next batch | QUALITY-4: measurement scripts that read unasked receipts (Agent H list) |
| 3 | Corrective route passes are removable one by one (Agent A audit) | `d48279711`, 2,170 paired renders | None (audit) | All route stages 1.85×; perfect gates 1.12×; up-front candidate 1.15×; caption intervals 1.09×; bundling 1.04× | 64–93% of each corrective pass's rewrites repair another post-ELK pass; 10.9% of CPU in stages that change nothing; six invariants enforced by 3–7 passes each | — | Reject piecemeal removal; the gain needs plan-then-write geometry | Per-gap planner prototype (Agent B) |
| 4 | Plan tables (End, slot, per-gap Track, caption Seat, title bands) can carry every routing decision before geometry is written (round trip, owner's request) | `d48279711`, 217 real F+S | Extractor and regenerator in `src/basalt/graph/plan/` (`basalt/plan-tables` `75cc2a5e1`), not on the render path | Writing geometry from decided tables | 141/217 byte-identical (71/147 with edges); 88.7% of coordinates derived; regenerating costs 2.6 ms against 565 ms of route stages | Residual-backed regeneration 217/217; 70% of residuals come from ELK's own routes, mostly captioned and long edges | Keep the representation; reserve caption seats before tracks and take dummy lanes and gap extents from ELK | Per-gap planner prototype with later stages as detectors (`basalt/gap-planner`) |
| 5 | Serial node-shape regex attempts cost parse time (BM-6) | `d48279711` (lab commit `5284dac3e` had already cut 21,184 attempts to 3,259) | Patterns grouped by literal opener (`basalt/shape-dispatch` `aa077284d`) | Shape regex work under 0.2% of render | 3,259 → 300 attempts; whole render 0.998–1.002 (no measurable change) | Parsed graphs identical on 656 real diagrams, 6,577 statements and 100,000 generated precedence cases; SVG digest unchanged | Keep (free, identical); not a speed lever | BM-5 ceiling 1.005×; PELE-7 about 1.5%; `@{}` and frontmatter YAML about 2% overall and 16–22% of small diagrams come first |
| 6 | Method: identical code in one process shares first-render work | Agent E, paired designs | — | — | Two byte-identical arms in one process are each about 5% cheaper; a base + control + trial design reads a null change as a ~5% regression | — | Use twin arms on both sides, or one arm per process; Agent H to confirm on its harness | — |
| 7 | A cheap structural forecast of the winning hierarchy lets the selector skip the losing candidate (BM-2, PELE-2) | `d48279711`; 8 two-candidate diagrams, losers 43% of their CPU | Forecast-led candidate order behind two off-by-default switches (`basalt/candidate-predict` `cc966efe4`) | ≈1.01× with the selection unchanged (only 4 of 8 can skip; the comparison reads both drawings in the other 4); ≈1.15× only if the comparison is dropped | 217 geomean 0.996 vs control 1.000; 0.60 on the 3 skipped diagrams | Real output unchanged under both switches; generated: 3 of 300 change (first switch), 38 change, 35 worse (second) | Keep both off; stop pursuing prediction | Make each candidate cheaper (routing is 62% of the losers' cost): per-gap planner |
