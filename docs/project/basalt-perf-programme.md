# Basalt performance programme: engineering log

Decision 76. Target: approach Pele's first-render CPU on the 217 real Flowchart and State
diagrams (sha256 of ordered `[id, source]` pairs `314a9b28ca961551e8c2357cd2554d92fa96911673be7421bd803750f234fa03`)
without losing correctness, quality, determinism or security. Baseline (owner, 3f369b4dc, Bun
1.4.4, thread CPU, five randomized first-render traversals in fresh processes): Basalt 9,296 ms
total, 19.68 ms geomean; Pele 1.13.0 746 ms, 1.70 ms (12.5× / 11.6×). Geometry is 73% of the gap.

One row per experiment. Ratios are new ÷ control of the same revision unless stated.

| # | Hypothesis | Baseline | Change | Ceiling | Result | Quality | Decision | Next step |
|---|---|---|---|---|---|---|---|---|
| 1 | PNG chunk CRC-32 is computed bit by bit over every byte twice | `e989854f7`, 651 real PNGs, 27,651 ms | 256-entry table (`basalt/png-crc` `ae4c0e5d9`) | ≈12% of PNG | PNG 0.879 (24,312 ms) | PNG bytes identical (sha256 `790add52000e6651`) | Keep; merge with the next batch | — (PNG only; no effect on SVG) |
