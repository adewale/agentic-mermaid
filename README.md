# Basalt performance watch

Results-only branch: no source code. Published every two hours by the owner's
monitoring session. Not a Trident measurement: one 4-vCPU cloud container,
Bun 1.4.4, AM's ELK and position caches off (`AGENTIC_MERMAID_ELK_CACHE=0`,
`AGENTIC_MERMAID_EXPERIMENTS=text-spans`), each renderer in its own process.
Absolute times drift with the machine, so read the ratios: every renderer is
timed in the same run against pre-Basalt AM (`renderMermaidSVG` at `9dd3e47`).

## How to read it

- **Paired** is the number to decide on: `bun eval/basalt/probe/cold.mjs paired cold corpus`
  at that head. Since 26 December (decision 87) it times the head's public render against the pinned reference 5ba757a3d in one process, interleaved per
  diagram, each path twice, so each comparison carries its own self-against-self control
  and is not subject to the drift between processes that moves the other columns by about
  10%. Since 23 December (decision 27) the gate is per-thread CPU time, with rounds sized
  to about 100 ms per arm: head ÷ reference with its 95% interval, the A/A control, the
  diagrams slower than the A/A band, and the self-against-self ratios beyond that band
  (`selfFlags`; one run counts about 5% by the band's definition). G7(a) needs the
  interval wholly below 1.00 and no diagram slower than the band in two runs, with no
  self-against-self ratio beyond it in both. Wall time is shown beside it and is not the
  gate; entries before then are wall time only.
- **Basalt ÷ base** is the older headline: the Basalt cold path
  (`writeCertifiedColdRouteGraphSvg(source, {}, {})`) over pre-Basalt AM, geometric
  mean over the real Flow/State diagrams. Lower is better; below 1.00 is faster
  than today. G7 needs it below 1.00.
- **A/A** is a second pre-Basalt run in the same check. Its distance from 1.00
  (at least 5%) is the noise band: treat a change smaller than that as no change.
- **Head ÷ base** is the public render on `basalt-backend`. Above 1.00 means the
  shared refactoring has slowed what users get today.
- **Quick** is `bun eval/basalt/probe/cold.mjs check quick` run at that head
  (27 inputs, about 80 s). Run the same command on a candidate before
  integrating and compare its `timeRatio` with the latest Quick value; it also
  reports identical outputs and peak RSS / heap after GC for both paths.
  Its noise is larger than first stated: on identical source (`2269af4cf` vs
  `a2cc43207`, which changed only docs and eval scripts) it read 4.73, 4.60 and
  4.22. Treat a Quick change under about 10% as noise; run before and after
  back to back on the same machine, and repeat once if the result is close.
- **Peak RSS** is the renderer process's maximum resident memory while rendering
  the corpus (includes module load). **Heap after GC** is the JS heap after a full
  collection at the end: growth there across checks suggests retention.

Fetch: `git fetch origin basalt-perf-watch && git show FETCH_HEAD:README.md`
(or `FETCH_HEAD:latest.json`, `FETCH_HEAD:history.jsonl`).

## Latest: 2026-12-28T18:20:44Z at `da033b5f9`

Paired, G7(a) gate in per-thread CPU time: head ÷ reference 5ba757a3d **0.644** (95% 0.634–0.655; A/A 1.002), 1/217 diagrams slower than the A/A band of 1.035 (worst mermaid-6337.mmd 1.14×); self-against-self beyond the band: 26 (reference 6, head 22). Two-run count: needs a second check at this head. Wall time, not the gate: 0.645 (95% 0.634–0.655; A/A 1.003), 1/217 slower than its A/A band of 1.03. Run took 106 s.
One-shot, fresh process, head against pre-Basalt (median ms, 15 runs): node 283 against 341; cli 227 against 287; cli-wall 266 against 329; bun 377 against 410.
Repeat renders (G7(b), caches on, `cold.mjs paired warm corpus`): Paired in wall time (before the CPU-time gate): head ÷ reference 5ba757a3d 0.992 (95% 0.983–1.001; A/A 1.004), 5/217 slower than its A/A band of 1.15 (worst official/flowchart:flowchart.md#17 1.24×).

G8 lazy browser gate passes (passes at `9dd3e47` and `main`). Against `9dd3e47`, the median family grew -4879 B gzip; flowchart 67216 B, state 71275 B; initial 7899 B.

Basalt ÷ base 0.65 (noise band ±6%), head ÷ base 0.63, Mermaid 13 ÷ base 0.090, Pele ÷ base 0.034. Basalt output byte-identical to head on 216/216 diagrams.

## History (newest first)

| When (UTC) | Head | Paired CPU (slower, self) | Paired wall (slower) | Basalt ÷ base | A/A | Head ÷ base | M13 ÷ base | Pele ÷ base | Identical | Quick | flowchart-50 Basalt ms | Peak RSS MB base / head / Basalt | Heap after GC MB base / Basalt |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-28 18:20 | `da033b5f9` | 0.644 (1, 26) | 0.645 (1) | 0.65 | 1.06 | 0.63 | 0.090 | 0.034 | 216/216 | 0.68 | 101 | 364 / 343 / 339 | 63 / 61 |
| 2026-12-28 16:21 | `a9146058d` | 0.642 (0, 9) | 0.642 (0) | 0.66 | 1.06 | 0.62 | 0.086 | 0.032 | 216/216 | 0.63 | 113 | 359 / 348 / 339 | 63 / 61 |
| 2026-12-28 14:23 | `d1fb69511` | 0.648 (0, 23) | 0.655 (1) | 0.61 | 1.20 | 0.68 | 0.052 | 0.019 | 216/216 | 0.63 | 162 | 359 / 333 / 335 | 61 / 60 |
| 2026-12-28 12:21 | `319437204` | 0.657 (0, 15) | 0.656 (1) | 0.61 | 0.98 | 0.62 | 0.071 | 0.028 | 216/216 | 0.85 | 150 | 362 / 341 / 342 | 63 / 61 |
| 2026-12-28 10:21 | `23fc9c4c2` | 0.641 (0, 7) | 0.643 (1) | 0.56 | 0.98 | 0.58 | 0.074 | 0.028 | 216/216 | 0.59 | 111 | 359 / 344 / 340 | 63 / 61 |
| 2026-12-28 08:27 | `b594f4d3a` | 0.646 (0, 30) | 0.646 (0) | 0.57 | 0.84 | 0.61 | 0.073 | 0.027 | 216/216 | 0.67 | 197 | 348 / 340 / 342 | 63 / 61 |
| 2026-12-28 06:21 | `c3eb55fe4` | 0.639 (0, 16) | 0.638 (0) | 0.64 | 1.07 | 0.65 | 0.081 | 0.028 | 216/216 | 0.66 | 120 | 358 / 342 / 343 | 63 / 61 |
| 2026-12-28 04:20 | `ace07f7b9` | 0.641 (0, 15) | 0.641 (0) | 0.65 | 1.03 | 0.65 | 0.080 | 0.031 | 216/216 | 0.65 | 104 | 357 / 337 / 339 | 63 / 61 |
| 2026-12-28 02:20 | `7a2c5b718` | 0.639 (0, 18) | 0.638 (0) | 0.61 | 0.98 | 0.63 | 0.075 | 0.030 | 216/216 | 0.65 | 107 | 358 / 336 / 343 | 63 / 61 |
| 2026-12-28 00:20 | `412db1818` | 0.640 (0, 17) | 0.640 (0) | 0.62 | 0.98 | 0.65 | 0.073 | 0.029 | 216/216 | 0.68 | 99 | 355 / 339 / 340 | 63 / 61 |
| 2026-12-27 22:20 | `304e1bafd` | 0.641 (0, 14) | 0.641 (0) | 0.66 | 0.98 | 0.64 | 0.076 | 0.030 | 216/216 | 0.65 | 96 | 355 / 334 / 341 | 63 / 61 |
| 2026-12-27 20:20 | `b8e1d64b2` | 0.635 (0, 30) | 0.635 (0) | 0.65 | 0.99 | 0.61 | 0.082 | 0.029 | 216/216 | 0.72 | 98 | 356 / 329 / 337 | 63 / 61 |
| 2026-12-27 18:20 | `a38bd7d31` | 0.650 (1, 16) | 0.649 (1) | 0.59 | 0.95 | 0.58 | 0.072 | 0.031 | 216/216 | 0.67 | 110 | 355 / 335 / 334 | 63 / 61 |
| 2026-12-27 16:20 | `190cbcebb` | 0.644 (0, 23) | 0.644 (0) | 0.64 | 1.03 | 0.62 | 0.078 | 0.031 | 216/216 | 0.65 | 105 | 360 / 336 / 333 | 63 / 61 |
| 2026-12-27 14:22 | `bb9d52de4` | 0.635 (0, 11) | 0.634 (0) | 0.52 | 0.84 | 0.57 | 0.073 | 0.030 | 216/216 | 0.58 | 231 | 357 / 339 / 337 | 62 / 61 |
| 2026-12-27 12:20 | `da5fd1cd1` | 0.642 (0, 17) | 0.642 (0) | 0.63 | 0.98 | 0.63 | 0.072 | 0.032 | 216/216 | 0.63 | 130 | 362 / 340 / 337 | 63 / 61 |
| 2026-12-27 10:20 | `48ce067e1` | 0.641 (0, 18) | 0.640 (0) | 0.63 | 0.98 | 0.63 | 0.069 | 0.031 | 216/216 | 0.65 | 110 | 353 / 335 / 338 | 63 / 61 |
| 2026-12-27 08:21 | `875a3cd9a` | 0.639 (0, 16) | 0.639 (0) | 0.60 | 0.98 | 0.61 | 0.076 | 0.029 | 216/216 | 0.63 | 120 | 354 / 337 / 345 | 63 / 62 |
| 2026-12-27 06:25 | `36d9ca217` | 0.642 (0, 34) | 0.641 (0) | 0.67 | 1.04 | 0.71 | 0.080 | 0.034 | 216/216 | 0.69 | 101 | 356 / 341 / 341 | 63 / 62 |
| 2026-12-27 04:20 | `3ab4f7d22` | 0.648 (0, 6) | 0.647 (0) | 0.63 | 1.02 | 0.63 | 0.080 | 0.030 | 216/216 | 0.62 | 106 | 356 / 341 / 338 | 63 / 62 |
| 2026-12-27 02:21 | `c06d12aa9` | 0.640 (0, 22) | 0.639 (0) | 0.64 | 0.99 | 0.58 | 0.071 | 0.031 | 216/216 | 0.65 | 174 | 354 / 336 / 340 | 63 / 62 |
| 2026-12-27 00:31 | `63b6fbd6f` | 0.622 (0, 6) | 0.622 (0) | 0.61 | 0.92 | 0.59 | 0.058 | 0.025 | 216/216 | 0.60 | 388 | 343 / 339 / 339 | 61 / 60 |
| 2026-12-26 22:26 | `8e91793b3` | 0.615 (0, 10) | 0.616 (0) | 0.68 | 1.06 | 0.61 | 0.064 | 0.032 | 216/216 | 0.70 | 153 | 350 / 341 / 341 | 62 / 62 |
| 2026-12-26 20:22 | `f27bfcc52` | 0.622 (0, 18) | 0.622 (0) | 0.62 | 0.94 | 0.55 | 0.061 | 0.034 | 216/216 | 0.69 | 188 | 353 / 334 / 335 | 62 / 62 |
| 2026-12-26 16:23 | `029a6b66c` | — | — | 0.47 | 0.92 | 0.65 | 0.042 | 0.023 | 216/216 | — | 490 | 341 / 334 / 333 | 61 / 60 |
| 2026-12-26 12:20 | `6d0a59d10` | 0.607 (0, 7) | 0.607 (0) | 0.58 | 1.08 | 0.58 | 0.069 | 0.034 | 216/216 | 0.68 | 146 | 359 / 342 / 338 | 63 / 62 |
| 2026-12-26 08:19 | `439521def` | 0.632 (0, 14) | 0.632 (0) | 0.64 | 1.12 | 0.66 | 0.078 | 0.030 | 216/216 | 0.61 | 111 | 352 / 337 / 342 | 63 / 62 |
| 2026-12-26 06:40 | `674dc50ab` | 0.634 (0, 25) | 0.633 (0) | 0.60 | 1.03 | 0.60 | 0.073 | 0.028 | 216/216 | 0.64 | 113 | 358 / 342 / 343 | 63 / 62 |
| 2026-12-25 20:19 | `ff1e59cad` | 0.645 (0, 11) | 0.645 (0) | 0.64 | 0.97 | 0.63 | 0.069 | 0.031 | 216/216 | 0.69 | 110 | 356 / 342 / 341 | 63 / 62 |
| 2026-12-25 18:19 | `da600fbee` | 0.676 (0, 15) | 0.676 (0) | 0.72 | 0.98 | 0.71 | 0.073 | 0.034 | 216/216 | 0.69 | 110 | 356 / 351 / 354 | 63 / 65 |
| 2026-12-25 14:19 | `cb517b993` | 0.673 (0, 22) | 0.673 (0) | 0.73 | 1.02 | 0.74 | 0.073 | 0.032 | 216/216 | 0.66 | 112 | 356 / 355 / 351 | 63 / 64 |
| 2026-12-25 12:19 | `43afeac3b` | 0.673 (0, 11) | 0.673 (0) | 0.71 | 1.02 | 0.73 | 0.073 | 0.032 | 216/216 | 0.69 | 111 | 356 / 353 / 353 | 63 / 65 |
| 2026-12-25 10:19 | `963c8c26a` | 0.693 (0, 17) | 0.692 (0) | 0.74 | 1.02 | 0.73 | 0.070 | 0.032 | 216/216 | 0.72 | 118 | 353 / 353 / 358 | 63 / 65 |
| 2026-12-25 08:19 | `18c655944` | 0.689 (0, 15) | 0.689 (0) | 0.74 | 1.00 | 0.75 | 0.074 | 0.035 | 216/216 | 0.79 | 113 | 359 / 357 / 360 | 63 / 65 |
| 2026-12-25 04:19 | `0274bf3b2` | 0.786 (0, 10) | 0.787 (0) | 0.85 | 0.99 | 0.81 | 0.073 | 0.036 | 216/216 | 0.86 | 124 | 360 / 384 / 389 | 63 / 67 |
| 2026-12-25 02:19 | `46ad86596` | 0.812 (0, 5) | 0.812 (0) | 0.90 | 1.06 | 0.90 | 0.085 | 0.032 | 216/216 | 0.76 | 125 | 359 / 377 / 380 | 63 / 67 |
| 2026-12-25 00:19 | `2555c1625` | 0.814 (0, 11) | 0.813 (0) | 0.90 | 1.10 | 0.93 | 0.080 | 0.032 | 216/216 | 0.83 | 139 | 358 / 379 / 374 | 63 / 67 |
| 2026-12-24 22:20 | `557d8f8ef` | 0.811 (1, 11) | 0.810 (1) | 0.89 | 1.04 | 0.85 | 0.081 | 0.033 | 216/216 | 0.85 | 172 | 362 / 377 / 385 | 63 / 67 |
| 2026-12-24 20:19 | `e88699f94` | 0.948 (8, 8) | 0.948 (8) | 0.99 | 1.01 | 0.98 | 0.070 | 0.029 | 216/216 | 0.93 | 136 | 357 / 402 / 391 | 63 / 70 |
| 2026-12-24 18:19 | `7a1625bb1` | 0.946 (4, 13) | 0.946 (5) | 0.99 | 1.06 | 0.96 | 0.077 | 0.031 | 216/216 | 0.96 | 139 | 361 / 403 / 403 | 63 / 70 |
| 2026-12-24 16:19 | `227461d8a` | 0.944 (3, 14) | 0.943 (3) | — | 0.98 | 0.88 | 0.071 | 0.029 | —/216 | 1.06 | — | 347 / 387 / — | 63 / — |
| 2026-12-24 14:20 | `dcc77687c` | 0.966 (16, 11) | 0.965 (10) | 0.88 | 1.07 | 1.03 | 0.070 | 0.035 | 216/216 | 0.90 | 187 | 360 / 395 / 367 | 63 / 66 |
| 2026-12-24 12:20 | `2bdbc7225` | 0.953 (8, 8) | 0.953 (9) | 0.88 | 1.00 | 0.98 | 0.071 | 0.027 | 216/216 | 0.91 | 179 | 357 / 374 / 371 | 63 / 66 |
| 2026-12-24 10:19 | `f69393555` | 0.958 (5, 10) | 0.958 (6) | 0.85 | 0.97 | 0.98 | 0.065 | 0.026 | 216/216 | 0.99 | 177 | 358 / 384 / 370 | 63 / 66 |
| 2026-12-24 04:19 | `ce68a7287` | 0.953 (2, 7) | 0.953 (3) | 0.85 | 0.96 | 0.91 | 0.075 | 0.028 | 216/216 | 0.93 | 177 | 359 / 383 / 368 | 62 / 66 |
| 2026-12-24 02:19 | `2dd4f2987` | 0.954 (5, 12) | 0.954 (5) | 0.90 | 0.99 | 0.93 | 0.077 | 0.033 | 216/216 | 0.91 | 173 | 359 / 383 / 368 | 63 / 65 |
| 2026-12-24 00:19 | `900e1c3c5` | 0.959 (7, 7) | 0.959 (7) | 0.91 | 1.00 | 0.94 | 0.071 | 0.030 | 216/216 | 0.97 | 167 | 359 / 371 / 373 | 62 / 66 |
| 2026-12-23 22:25 | `06b7d16e4` | 0.962 (11, 9) | 0.955 (2) | 0.55 | 0.89 | 0.75 | 0.053 | 0.015 | 216/216 | 1.07 | 386 | 341 / 369 / 378 | 61 / 66 |
| 2026-12-23 20:23 | `4b8292fd8` | 1.026 (56, 10) | 1.027 (8) | 1.06 | 0.97 | 0.90 | 0.051 | 0.016 | 216/216 | 0.95 | 330 | 355 / 355 / 354 | 61 / 66 |
| 2026-12-23 18:23 | `e941ca46e` | 1.011 (10, 9) | 1.001 (1) | 0.89 | 0.94 | 0.96 | 0.051 | 0.020 | 216/216 | 0.94 | 379 | 358 / 390 / 359 | 61 / 66 |
| 2026-12-23 16:23 | `875038e4b` | — | 1.019 (6) | 0.69 | 0.89 | 1.04 | 0.039 | 0.013 | 216/216 | 1.11 | 367 | 349 / 386 / 357 | 61 / 66 |
| 2026-12-23 14:32 | `fe93619a4` | — | 1.012 (6) | 0.59 | 0.67 | 0.95 | 0.021 | 0.009 | 216/216 | 1.12 | 1263 | 338 / 371 / 353 | 60 / 64 |
| 2026-12-23 12:27 | `5dd6c9b25` | — | 0.981 (6) | 0.72 | 1.17 | 1.19 | 0.030 | 0.010 | 216/216 | 0.83 | 780 | 349 / 375 / 354 | 61 / 66 |
| 2026-12-23 10:26 | `f70207ee0` | — | 0.969 (5) | 0.55 | 0.93 | 0.93 | 0.023 | 0.009 | 216/216 | 0.91 | 782 | 350 / 384 / 362 | 60 / 66 |
| 2026-12-23 08:20 | `b5521e57a` | — | 1.059 (18) | 0.89 | 1.11 | 1.14 | 0.069 | 0.029 | 216/216 | 1.06 | 228 | 363 / 386 / 363 | 62 / 66 |
| 2026-12-23 06:18 | `65d000254` | — | 1.071 (20) | 0.98 | 1.05 | 1.20 | 0.073 | 0.034 | 216/216 | 0.99 | 179 | 359 / 380 / 373 | 62 / 68 |
| 2026-12-23 04:21 | `a11e3399a` | — | 1.087 (3) | 0.77 | 0.47 | 1.15 | 0.033 | 0.011 | 216/216 | 1.32 | 652 | 351 / 370 / 363 | 61 / 66 |
| 2026-12-23 02:57 | `57f50007c` | — | 1.069 (2) | 0.82 | 1.68 | 1.02 | 0.041 | 0.020 | 216/216 | 0.69 | 573 | 338 / 373 / 361 | 61 / 66 |
| 2026-12-23 00:34 | `e854e616e` | — | 1.269 (10) | 1.39 | 1.25 | 1.23 | 0.031 | 0.006 | 216/216 | 1.08 | 1425 | 347 / 356 / 364 | 61 / 62 |
| 2026-12-22 22:18 | `78441ff2b` | — | 1.181 (117) | 0.98 | 0.92 | 1.04 | 0.076 | 0.029 | 216/216 | 1.00 | 304 | 359 / 375 / 369 | 63 / 69 |
| 2026-12-22 20:18 | `ee747ec19` | — | 1.056 (33) | 1.18 | 1.13 | 1.21 | 0.078 | 0.030 | 216/216 | 0.96 | 318 | 355 / 388 / 382 | 63 / 69 |
| 2026-12-22 18:17 | `9c0a4b533` | — | — | 1.05 | 0.97 | 1.12 | 0.080 | 0.031 | 216/216 | 1.05 | 369 | 349 / 377 / 382 | 62 / 69 |
| 2026-12-22 16:17 | `4b108d5ce` | — | — | 1.26 | 1.16 | 1.20 | 0.107 | 0.055 | 216/216 | 1.00 | 361 | 358 / 377 / 398 | 63 / 69 |
| 2026-12-22 14:19 | `2cefe8cac` | — | — | 1.25 | 0.98 | 1.18 | 0.075 | 0.030 | 216/216 | 1.68 | 1638 | 338 / 371 / 607 | 62 / 67 |
| 2026-12-22 12:24 | `a45f996fd` | — | — | 3.27 | 0.97 | 1.09 | 0.074 | 0.034 | 216/216 | 3.41 | 5395 | 356 / 389 / 472 | 63 / 67 |
| 2026-12-22 10:27 | `a2cc43207` | — | — | 4.24 | 0.96 | 1.30 | 0.066 | 0.027 | 216/216 | 4.22 | 8677 | 361 / 378 / 400 | 63 / 67 |
| 2026-12-22 08:25 | `f61736bd7` | — | — | 4.73 | — | 1.18 | 0.069 | 0.038 | 216/216 | — | 8056 | — / — / — | — / — |
| 2026-12-22 06:26 | `20c2d1c1f` | — | — | 4.07 | — | 1.07 | 0.066 | 0.024 | 216/216 | — | 8909 | — / — / — | — / — |
| 2026-12-22 04:27 | `a04dbb636` | — | — | 3.83 | — | 1.15 | 0.084 | 0.025 | 216/216 | — | 9144 | — / — / — | — / — |
| 2026-12-22 03:40 | `304b7c308` | — | — | 3.81 | — | 1.05 | 0.070 | 0.030 | 216/216 | — | 6542 | — / — / — | — / — |

Paired runs start at 20:15 UTC on 22 December; CPU-time paired runs on 23 December (decision 27).
Entries before 10:15 UTC on 22 December have no memory, A/A or Quick columns.
The first entry compared output by byte length only; later entries compare hashes.
