# Real-usage performance

Revision ceb80ef4b; AM head ceb80ef4b (ceb80ef4b63fdfa5fa2998f0f210f3e13d21936c), AM Main 78dc57487; 4 × Intel(R) Xeon(R) Processor @ 2.10GHz; Bun 1.4.5, Node v24.19.0. Full run.

| arm | package | runtime | entry |
| --- | ---: | ---: | ---: |
| AM head A | agentic-mermaid 0.6.0@ceb80ef4b | node | npm/am-head-a-ceb80ef4b63f/node_modules/agentic-mermaid/dist/agent.js |
| AM head A (Bun) | agentic-mermaid 0.6.0@ceb80ef4b | bun | npm/am-head-a-ceb80ef4b63f/node_modules/agentic-mermaid/dist/agent.js |
| AM head B | agentic-mermaid 0.6.0@ceb80ef4b | node | npm/am-head-b-ceb80ef4b63f/node_modules/agentic-mermaid/dist/agent.js |
| AM head B (Bun) | agentic-mermaid 0.6.0@ceb80ef4b | bun | npm/am-head-b-ceb80ef4b63f/node_modules/agentic-mermaid/dist/agent.js |
| AM Main | agentic-mermaid 0.6.0@78dc57487 | node | npm/am-main-78dc5748747a/node_modules/agentic-mermaid/dist/agent.js |
| AM prev | agentic-mermaid 0.6.0@a9146058d | node | npm/am-a9146058d-a9146058d506/node_modules/agentic-mermaid/dist/agent.js |
| Mermaid 13 | mermaid 13.0.0 | node | npm/mermaid@13.0.0/node_modules/mermaid/dist/index.js |
| Pele | pele 1.13.0 | node | npm/pele@1.13.0/node_modules/pele/dist/pele.js |
| BM | beautiful-mermaid 1.1.3 | node | npm/beautiful-mermaid@1.1.3/node_modules/beautiful-mermaid/dist/index.js |
| ZM | zombie-mermaid 5.17.0 | node | npm/zombie-mermaid@5.17.0/node_modules/zombie-mermaid/dist/index.js |

## Correctness gate

Every arm rendered each distinct source once, untimed, in its own process (5679 sources: 644 edit sequences and 656 corpus diagrams). An output counts only if it is well-formed XML with an svg root and no error placeholder; Agentic Mermaid's timed outputs must also hash equal to its gate render. Failures are counted here and never timed.

| arm | admitted | failed | main reasons | AM output identity |
| --- | ---: | ---: | ---: | ---: |
| AM head A | 5679 | 0 | — |  |
| AM head A (Bun) | 5679 | 0 | — | 5666/5679 equal to head A |
| AM head B | 5679 | 0 | — | 5679/5679 equal to head A |
| AM head B (Bun) | 5679 | 0 | — | 5666/5679 equal to head A |
| AM Main | 5678 | 1 | 1 ER_ROUTE_BLOCKED | 3688/5679 equal to head A |
| AM prev | 5678 | 1 | 1 ER_ROUTE_BLOCKED | 3716/5679 equal to head A |
| Mermaid 13 | 5678 | 1 | 1 Error at line 5, column 9 |  |
| Pele | 5538 | 141 | 140 No diagram type detected for the given text.; 1 Parse error on line 13 |  |
| BM | 2532 | 3147 | 3147 Invalid mermaid header |  |
| ZM | 3876 | 1803 | 1233 Line 1; 143 Line 4; 141 Line 2; 63 Line 6; 47 Line 7; 46 Line 5; 38 Architecture diagram, line 3; 24 Architecture diagram, line 2; 9 Line 13; 9 Line 12; 9 Line 16; 9 Line 3; 6 Line 10; 5 Line 9; 5 Line 11; 4 Line 15; 4 Architecture diagram, line 7; 3 Invalid array length; 2 Line 8; 2 Line 39; 1 C4 diagram, line 5 |  |

## Agent edit loop (warm persistent process)

Each arm is a persistent process that rendered SVG for every step of every edit sequence (the first step included), after 30 warm-up renders of sources outside the timed set; 3 rounds, a fresh process per round, arms interleaved per step in a seeded shuffled order. Clocks are inside the process, around the public call only.

### Node, public SVG call: all projects

AM head A and B are the same package installed twice.

**All families, wall** — common-success subset: 291 sequences, 2576 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 291 | 6.15 [5.68, 6.79] ms | 2.73 [2.25, 3.39] s | reference | reference | 1.00 [0.99, 1.01] | 1.01 [0.98, 1.04] |
| AM head B | node | 291 | 6.14 [5.67, 6.79] ms | 2.77 [2.27, 3.44] s | 1.00 [0.99, 1.01] | 1.01 [0.99, 1.04] | 1.00 [0.99, 1.01] | 1.01 [0.98, 1.04] |
| AM Main | node | 291 | 8.70 [8.14, 9.59] ms | 3.68 [3.10, 4.49] s | 1.41 [1.40, 1.45] | 1.35 [1.31, 1.40] | 1.00 [0.99, 1.01] | 1.01 [0.98, 1.04] |
| AM prev | node | 291 | 6.24 [5.73, 6.86] ms | 2.80 [2.29, 3.43] s | 1.01 [0.99, 1.02] | 1.03 [0.99, 1.05] | 1.00 [0.99, 1.01] | 1.01 [0.98, 1.04] |
| Mermaid 13 | node | 291 | 1.38 [1.34, 1.46] ms | 0.44 [0.42, 0.48] s | 0.23 [0.21, 0.24] | 0.16 [0.14, 0.19] | 1.00 [0.99, 1.01] | 1.01 [0.98, 1.04] |
| Pele | node | 291 | 0.55 [0.51, 0.59] ms | 0.20 [0.18, 0.24] s | 0.09 [0.09, 0.09] | 0.07 [0.07, 0.08] | 1.00 [0.99, 1.01] | 1.01 [0.98, 1.04] |
| BM | node | 291 | 3.14 [2.72, 3.67] ms | 1.62 [1.40, 1.93] s | 0.51 [0.46, 0.57] | 0.60 [0.54, 0.66] | 1.00 [0.99, 1.01] | 1.01 [0.98, 1.04] |
| ZM | node | 291 | 3.86 [3.50, 4.40] ms | 1.76 [1.53, 2.13] s | 0.63 [0.59, 0.68] | 0.64 [0.59, 0.72] | 1.00 [0.99, 1.01] | 1.01 [0.98, 1.04] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | AM Main | AM prev | Mermaid 13 | Pele | BM | ZM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0 | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — (0/144 admitted) | — |
| architecture | 0 | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — (76/144 admitted) | — |
| block | 0 | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (0/279 admitted) | — (0/279 admitted) | — |
| c4 | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (125/126 admitted) | — (125/126 admitted) | — (0/126 admitted) | — (125/126 admitted) | — |
| class | 33 | 4.85 ms | 4.75 ms (×0.98 [0.92, 1.00]) | 6.45 ms (×1.33 [1.26, 1.37]) | 5.23 ms (×1.08 [0.98, 1.09]) | 1.28 ms (×0.26 [0.24, 0.28]) | 0.49 ms (×0.10 [0.09, 0.11]) | 3.17 ms (×0.65 [0.59, 0.71]) | 3.67 ms (×0.76 [0.71, 0.80]) | 0.98 [0.93, 1.00] |
| cynefin | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (0/27 admitted) | — |
| er | 22 | 5.36 ms | 5.51 ms (×1.03 [0.95, 1.07]) | 6.69 ms (×1.25 [1.19, 1.35]) | 5.42 ms (×1.01 [0.97, 1.08]) | 1.27 ms (×0.24 [0.22, 0.26]) | 0.53 ms (×0.10 [0.09, 0.11]) | 2.97 ms (×0.55 [0.41, 0.69]) | 3.60 ms (×0.67 [0.55, 0.80]) | 1.03 [0.95, 1.07] |
| eventmodeling | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — (0/126 admitted) | — |
| flowchart | 161 | 6.74 ms | 6.76 ms (×1.00 [0.99, 1.03]) | 9.89 ms (×1.47 [1.44, 1.51]) | 6.82 ms (×1.01 [0.99, 1.03]) | 1.46 ms (×0.22 [0.20, 0.24]) | 0.59 ms (×0.09 [0.08, 0.09]) | 5.19 ms (×0.77 [0.72, 0.82]) | 5.41 ms (×0.80 [0.77, 0.85]) | 1.00 [0.99, 1.03] |
| gantt | 0 | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (0/99 admitted) | — (99/99 admitted) | — |
| gitgraph | 0 | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (0/333 admitted) | — (333/333 admitted) | — |
| ishikawa | 0 | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (0/9 admitted) | — (0/9 admitted) | — |
| journey | 0 | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (0/9 admitted) | — (9/9 admitted) | — |
| kanban | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (27/27 admitted) | — |
| mindmap | 0 | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (0/135 admitted) | — (135/135 admitted) | — |
| packet | 0 | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (0/36 admitted) | — (36/36 admitted) | — |
| pie | 0 | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (0/18 admitted) | — (18/18 admitted) | — |
| quadrant | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (27/27 admitted) | — |
| radar | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (27/27 admitted) | — |
| railroad | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — (0/126 admitted) | — |
| requirement | 0 | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (0/81 admitted) | — (65/81 admitted) | — |
| sankey | 0 | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — (72/72 admitted) | — |
| sequence | 37 | 3.57 ms | 3.55 ms (×0.99 [0.96, 1.04]) | 5.38 ms (×1.51 [1.46, 1.59]) | 3.54 ms (×0.99 [0.95, 1.03]) | 1.07 ms (×0.30 [0.29, 0.32]) | 0.34 ms (×0.09 [0.09, 0.10]) | 0.20 ms (×0.06 [0.05, 0.06]) | 0.60 ms (×0.17 [0.16, 0.18]) | 0.99 [0.96, 1.04] |
| state | 35 | 10.1 ms | 9.93 ms (×0.98 [0.96, 1.06]) | 12.9 ms (×1.28 [1.26, 1.38]) | 10.1 ms (×1.00 [0.95, 1.04]) | 1.58 ms (×0.16 [0.14, 0.18]) | 0.76 ms (×0.08 [0.07, 0.08]) | 6.76 ms (×0.67 [0.62, 0.74]) | 7.48 ms (×0.74 [0.68, 0.84]) | 0.98 [0.95, 1.06] |
| swimlane | 0 | — (189/189 admitted) | — (189/189 admitted) | — (189/189 admitted) | — (189/189 admitted) | — (189/189 admitted) | — (180/189 admitted) | — (0/189 admitted) | — (0/189 admitted) | — |
| timeline | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — (126/126 admitted) | — |
| treemap | 0 | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — (0/72 admitted) | — |
| treeview | 0 | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (0/112 admitted) | — (0/112 admitted) | — |
| usecase | 0 | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (0/216 admitted) | — (0/216 admitted) | — |
| venn | 0 | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — (0/72 admitted) | — |
| wardley | 0 | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (0/171 admitted) | — (0/171 admitted) | — |
| xychart | 3 | 4.26 ms | 4.27 ms (×1.00 [0.91, 1.04]) | 5.89 ms (×1.38 [1.27, 1.60]) | 4.19 ms (×0.98 [0.92, 1.07]) | 1.58 ms (×0.37 [0.28, 0.54]) | 0.40 ms (×0.09 [0.08, 0.13]) | 0.60 ms (×0.14 [0.11, 0.18]) | 0.54 ms (×0.13 [0.10, 0.17]) | 1.00 [0.91, 1.04] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (131/131 admitted) | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — (0/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 291 sequences, 2576 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 291 | 4.03 [3.62, 4.56] ms | 2.22 [1.74, 2.86] s | reference | reference | 1.00 [0.97, 1.02] | 1.02 [0.98, 1.04] |
| AM head B | node | 291 | 4.02 [3.59, 4.53] ms | 2.26 [1.76, 2.90] s | 1.00 [0.96, 1.02] | 1.02 [0.98, 1.04] | 1.00 [0.97, 1.02] | 1.02 [0.98, 1.04] |
| AM Main | node | 291 | 6.60 [6.02, 7.32] ms | 3.15 [2.57, 3.94] s | 1.64 [1.58, 1.69] | 1.42 [1.36, 1.49] | 1.00 [0.97, 1.02] | 1.02 [0.98, 1.04] |
| AM prev | node | 291 | 4.06 [3.60, 4.53] ms | 2.27 [1.77, 2.90] s | 1.01 [0.96, 1.03] | 1.03 [0.98, 1.06] | 1.00 [0.97, 1.02] | 1.02 [0.98, 1.04] |
| Mermaid 13 | node | 291 | 0.33 [0.18, 0.30] ms | 0.14 [0.12, 0.17] s | 0.08 [0.04, 0.07] | 0.06 [0.06, 0.07] | 1.00 [0.97, 1.02] | 1.02 [0.98, 1.04] |
| Pele | node | 291 | 0.01 [0.00, 0.01] ms | 0.06 [0.04, 0.08] s | 0.00 [0.00, 0.00] | 0.03 [0.02, 0.03] | 1.00 [0.97, 1.02] | 1.02 [0.98, 1.04] |
| BM | node | 291 | 0.60 [0.38, 1.05] ms | 1.17 [0.96, 1.46] s | 0.15 [0.10, 0.24] | 0.53 [0.48, 0.59] | 1.00 [0.97, 1.02] | 1.02 [0.98, 1.04] |
| ZM | node | 291 | 1.53 [0.94, 1.85] ms | 1.29 [1.07, 1.63] s | 0.38 [0.24, 0.44] | 0.58 [0.52, 0.67] | 1.00 [0.97, 1.02] | 1.02 [0.98, 1.04] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; AM Main 5775 admitted, 0 drift; AM prev 5775 admitted, 0 drift; Mermaid 13 5775 admitted, 0 drift; Pele 5635 admitted, 0 drift; BM 2599 admitted, 0 drift; ZM 3961 admitted, 0 drift.

### Pairwise subsets (each peer with both AM head twins)

### Mermaid 13 vs AM head

Common-success subset of Mermaid 13 and the AM head twins only.

**All families, wall** — common-success subset: 644 sequences, 5775 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 5.35 [5.09, 5.71] ms | 5.31 [4.57, 6.27] s | reference | reference | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] |
| AM head B | node | 644 | 5.41 [5.15, 5.79] ms | 5.40 [4.64, 6.42] s | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] |
| Mermaid 13 | node | 644 | 1.41 [1.36, 1.49] ms | 1.35 [1.07, 1.73] s | 0.26 [0.25, 0.28] | 0.25 [0.20, 0.33] | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | Mermaid 13 | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 8.28 ms | 8.87 ms (×1.07 [0.98, 1.12]) | 1.96 ms (×0.24 [0.20, 0.27]) | 1.07 [0.98, 1.12] |
| architecture | 16 | 15.5 ms | 16.0 ms (×1.03 [0.97, 1.09]) | 1.75 ms (×0.11 [0.10, 0.14]) | 1.03 [0.96, 1.09] |
| block | 31 | 2.60 ms | 2.68 ms (×1.03 [0.96, 1.05]) | 0.86 ms (×0.33 [0.31, 0.35]) | 1.03 [0.96, 1.05] |
| c4 | 14 | 16.9 ms | 17.4 ms (×1.03 [0.96, 1.10]) | 3.29 ms (×0.20 [0.16, 0.23]) | 1.03 [0.96, 1.10] |
| class | 39 | 5.17 ms | 5.08 ms (×0.98 [0.94, 1.00]) | 1.33 ms (×0.26 [0.24, 0.27]) | 0.98 [0.94, 1.01] |
| cynefin | 3 | 2.31 ms | 2.27 ms (×0.98 [0.95, 1.10]) | 1.15 ms (×0.50 [0.44, 0.62]) | 0.98 [0.95, 1.09] |
| er | 26 | 5.76 ms | 5.92 ms (×1.03 [0.96, 1.06]) | 1.34 ms (×0.23 [0.22, 0.26]) | 1.03 [0.96, 1.07] |
| eventmodeling | 14 | 3.49 ms | 3.50 ms (×1.00 [0.94, 1.05]) | 1.10 ms (×0.32 [0.28, 0.34]) | 1.00 [0.95, 1.06] |
| flowchart | 168 | 6.91 ms | 6.93 ms (×1.00 [0.99, 1.03]) | 1.49 ms (×0.22 [0.20, 0.23]) | 1.00 [0.99, 1.03] |
| gantt | 11 | 2.61 ms | 2.59 ms (×0.99 [0.95, 1.04]) | 1.23 ms (×0.47 [0.41, 0.54]) | 0.99 [0.95, 1.04] |
| gitgraph | 37 | 6.26 ms | 6.48 ms (×1.04 [1.01, 1.10]) | 1.16 ms (×0.19 [0.18, 0.20]) | 1.04 [1.01, 1.09] |
| ishikawa | 1 | 3.33 ms | 3.53 ms (×1.06) | 1.31 ms (×0.39) | 1.06 |
| journey | 1 | 7.60 ms | 7.74 ms (×1.02) | 1.24 ms (×0.16) | 1.02 |
| kanban | 3 | 3.21 ms | 3.18 ms (×0.99 [0.85, 1.12]) | 1.21 ms (×0.38 [0.26, 0.52]) | 0.99 [0.86, 1.12] |
| mindmap | 15 | 2.25 ms | 2.34 ms (×1.04 [0.99, 1.08]) | 0.79 ms (×0.35 [0.32, 0.39]) | 1.04 [0.99, 1.09] |
| packet | 4 | 2.61 ms | 2.69 ms (×1.03 [0.85, 1.15]) | 0.87 ms (×0.33 [0.27, 0.39]) | 1.03 [0.85, 1.16] |
| pie | 2 | 3.38 ms | 3.53 ms (×1.04 [0.82, 1.28]) | 0.98 ms (×0.29 [0.24, 0.42]) | 1.04 [0.82, 1.26] |
| quadrant | 3 | 3.56 ms | 3.74 ms (×1.05 [0.92, 1.19]) | 1.32 ms (×0.37 [0.32, 0.48]) | 1.05 [0.93, 1.19] |
| radar | 3 | 3.77 ms | 3.75 ms (×0.99 [0.91, 1.07]) | 1.27 ms (×0.34 [0.28, 0.40]) | 0.99 [0.91, 1.07] |
| railroad | 14 | 2.74 ms | 2.87 ms (×1.05 [1.00, 1.16]) | 1.02 ms (×0.37 [0.36, 0.41]) | 1.05 [1.00, 1.16] |
| requirement | 9 | 3.72 ms | 3.76 ms (×1.01 [0.95, 1.07]) | 1.44 ms (×0.39 [0.35, 0.44]) | 1.01 [0.96, 1.08] |
| sankey | 8 | 3.24 ms | 3.33 ms (×1.03 [0.96, 1.08]) | 0.87 ms (×0.27 [0.25, 0.29]) | 1.03 [0.96, 1.08] |
| sequence | 38 | 3.62 ms | 3.60 ms (×1.00 [0.96, 1.04]) | 1.08 ms (×0.30 [0.29, 0.31]) | 1.00 [0.96, 1.04] |
| state | 37 | 10.3 ms | 10.0 ms (×0.98 [0.95, 1.05]) | 1.61 ms (×0.16 [0.14, 0.18]) | 0.98 [0.95, 1.05] |
| swimlane | 21 | 8.54 ms | 8.54 ms (×1.00 [0.97, 1.07]) | 8.28 ms (×0.97 [0.78, 1.22]) | 1.00 [0.96, 1.06] |
| timeline | 14 | 3.62 ms | 3.78 ms (×1.04 [0.99, 1.11]) | 0.98 ms (×0.27 [0.26, 0.30]) | 1.04 [0.99, 1.11] |
| treemap | 8 | 3.21 ms | 3.17 ms (×0.99 [0.94, 1.03]) | 1.07 ms (×0.33 [0.28, 0.39]) | 0.99 [0.94, 1.03] |
| treeview | 13 | 2.06 ms | 2.10 ms (×1.02 [0.97, 1.07]) | 0.78 ms (×0.38 [0.34, 0.42]) | 1.02 [0.97, 1.07] |
| usecase | 24 | 9.36 ms | 9.08 ms (×0.97 [0.94, 1.03]) | 1.87 ms (×0.20 [0.18, 0.23]) | 0.97 [0.93, 1.03] |
| venn | 8 | 2.37 ms | 2.43 ms (×1.03 [0.98, 1.13]) | 2.14 ms (×0.90 [0.80, 1.05]) | 1.03 [0.98, 1.13] |
| wardley | 19 | 3.22 ms | 3.19 ms (×0.99 [0.96, 1.05]) | 1.02 ms (×0.32 [0.29, 0.36]) | 0.99 [0.96, 1.06] |
| xychart | 8 | 4.59 ms | 4.79 ms (×1.05 [0.94, 1.13]) | 1.50 ms (×0.33 [0.27, 0.38]) | 1.05 [0.94, 1.12] |
| zenuml | 16 | 3.61 ms | 3.77 ms (×1.05 [0.99, 1.08]) | 1.55 ms (×0.43 [0.38, 0.51]) | 1.05 [0.99, 1.08] |

**All families, thread CPU** — common-success subset: 644 sequences, 5775 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 3.18 [2.85, 3.40] ms | 4.20 [3.45, 5.13] s | reference | reference | 1.01 [0.98, 1.08] | 1.02 [1.00, 1.05] |
| AM head B | node | 644 | 3.22 [2.93, 3.47] ms | 4.29 [3.53, 5.26] s | 1.01 [0.98, 1.08] | 1.02 [1.00, 1.04] | 1.01 [0.98, 1.08] | 1.02 [1.00, 1.05] |
| Mermaid 13 | node | 644 | 0.31 [0.18, 0.26] ms | 0.70 [0.42, 1.07] s | 0.10 [0.06, 0.08] | 0.17 [0.11, 0.26] | 1.01 [0.98, 1.08] | 1.02 [1.00, 1.05] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; Mermaid 13 5775 admitted, 0 drift.

### Pele vs AM head

Common-success subset of Pele and the AM head twins only.

**All families, wall** — common-success subset: 627 sequences, 5635 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 627 | 5.39 [5.11, 5.76] ms | 5.19 [4.46, 6.24] s | reference | reference | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] |
| AM head B | node | 627 | 5.44 [5.17, 5.85] ms | 5.28 [4.55, 6.37] s | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] |
| Pele | node | 627 | 0.49 [0.47, 0.52] ms | 0.38 [0.35, 0.42] s | 0.09 [0.09, 0.09] | 0.07 [0.06, 0.08] | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | Pele | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 8.28 ms | 8.87 ms (×1.07 [0.98, 1.12]) | 0.78 ms (×0.09 [0.08, 0.11]) | 1.07 [0.98, 1.12] |
| architecture | 16 | 15.5 ms | 16.0 ms (×1.03 [0.97, 1.09]) | 0.46 ms (×0.03 [0.03, 0.03]) | 1.03 [0.96, 1.09] |
| block | 31 | 2.60 ms | 2.68 ms (×1.03 [0.96, 1.05]) | 0.32 ms (×0.12 [0.11, 0.13]) | 1.03 [0.96, 1.05] |
| c4 | 14 | 16.9 ms | 17.4 ms (×1.03 [0.96, 1.10]) | 0.67 ms (×0.04 [0.03, 0.05]) | 1.03 [0.96, 1.10] |
| class | 39 | 5.17 ms | 5.08 ms (×0.98 [0.94, 1.00]) | 0.51 ms (×0.10 [0.09, 0.10]) | 0.98 [0.94, 1.01] |
| cynefin | 3 | 2.31 ms | 2.27 ms (×0.98 [0.95, 1.10]) | 0.41 ms (×0.18 [0.16, 0.20]) | 0.98 [0.95, 1.09] |
| er | 26 | 5.76 ms | 5.92 ms (×1.03 [0.96, 1.06]) | 0.55 ms (×0.10 [0.09, 0.10]) | 1.03 [0.96, 1.07] |
| eventmodeling | 14 | 3.49 ms | 3.50 ms (×1.00 [0.94, 1.05]) | 0.32 ms (×0.09 [0.08, 0.10]) | 1.00 [0.95, 1.06] |
| flowchart | 168 | 6.91 ms | 6.93 ms (×1.00 [0.99, 1.03]) | 0.60 ms (×0.09 [0.08, 0.09]) | 1.00 [0.99, 1.03] |
| gantt | 11 | 2.61 ms | 2.59 ms (×0.99 [0.95, 1.04]) | 0.45 ms (×0.17 [0.15, 0.20]) | 0.99 [0.95, 1.04] |
| gitgraph | 37 | 6.26 ms | 6.48 ms (×1.04 [1.01, 1.10]) | 0.44 ms (×0.07 [0.07, 0.07]) | 1.04 [1.01, 1.09] |
| ishikawa | 1 | 3.33 ms | 3.53 ms (×1.06) | 0.30 ms (×0.09) | 1.06 |
| journey | 1 | 7.60 ms | 7.74 ms (×1.02) | 0.32 ms (×0.04) | 1.02 |
| kanban | 3 | 3.21 ms | 3.18 ms (×0.99 [0.85, 1.12]) | 0.31 ms (×0.10 [0.08, 0.11]) | 0.99 [0.86, 1.12] |
| mindmap | 15 | 2.25 ms | 2.34 ms (×1.04 [0.99, 1.08]) | 0.23 ms (×0.10 [0.09, 0.12]) | 1.04 [0.99, 1.09] |
| packet | 4 | 2.61 ms | 2.69 ms (×1.03 [0.85, 1.15]) | 0.28 ms (×0.11 [0.09, 0.14]) | 1.03 [0.85, 1.16] |
| pie | 2 | 3.38 ms | 3.53 ms (×1.04 [0.82, 1.28]) | 0.35 ms (×0.10 [0.08, 0.12]) | 1.04 [0.82, 1.26] |
| quadrant | 3 | 3.56 ms | 3.74 ms (×1.05 [0.92, 1.19]) | 0.38 ms (×0.11 [0.09, 0.14]) | 1.05 [0.93, 1.19] |
| radar | 3 | 3.77 ms | 3.75 ms (×0.99 [0.91, 1.07]) | 0.43 ms (×0.11 [0.10, 0.14]) | 0.99 [0.91, 1.07] |
| railroad | 14 | 2.74 ms | 2.87 ms (×1.05 [1.00, 1.16]) | 0.38 ms (×0.14 [0.13, 0.15]) | 1.05 [1.00, 1.16] |
| requirement | 9 | 3.72 ms | 3.76 ms (×1.01 [0.95, 1.07]) | 0.51 ms (×0.14 [0.12, 0.16]) | 1.01 [0.96, 1.08] |
| sankey | 8 | 3.24 ms | 3.33 ms (×1.03 [0.96, 1.08]) | 0.38 ms (×0.12 [0.10, 0.15]) | 1.03 [0.96, 1.08] |
| sequence | 38 | 3.62 ms | 3.60 ms (×1.00 [0.96, 1.04]) | 0.34 ms (×0.09 [0.09, 0.10]) | 1.00 [0.96, 1.04] |
| state | 37 | 10.3 ms | 10.0 ms (×0.98 [0.95, 1.05]) | 0.77 ms (×0.08 [0.07, 0.08]) | 0.98 [0.95, 1.05] |
| swimlane | 20 | 7.78 ms | 7.75 ms (×1.00 [0.96, 1.06]) | 0.83 ms (×0.11 [0.09, 0.12]) | 1.00 [0.96, 1.06] |
| timeline | 14 | 3.62 ms | 3.78 ms (×1.04 [0.99, 1.11]) | 0.30 ms (×0.08 [0.08, 0.09]) | 1.04 [0.99, 1.11] |
| treemap | 8 | 3.21 ms | 3.17 ms (×0.99 [0.94, 1.03]) | 0.38 ms (×0.12 [0.11, 0.13]) | 0.99 [0.94, 1.03] |
| treeview | 13 | 2.06 ms | 2.10 ms (×1.02 [0.97, 1.07]) | 0.27 ms (×0.13 [0.12, 0.14]) | 1.02 [0.97, 1.07] |
| usecase | 24 | 9.36 ms | 9.08 ms (×0.97 [0.94, 1.03]) | 0.71 ms (×0.08 [0.07, 0.09]) | 0.97 [0.93, 1.03] |
| venn | 8 | 2.37 ms | 2.43 ms (×1.03 [0.98, 1.13]) | 0.62 ms (×0.26 [0.22, 0.33]) | 1.03 [0.98, 1.13] |
| wardley | 19 | 3.22 ms | 3.19 ms (×0.99 [0.96, 1.05]) | 0.35 ms (×0.11 [0.10, 0.12]) | 0.99 [0.96, 1.06] |
| xychart | 8 | 4.59 ms | 4.79 ms (×1.05 [0.94, 1.13]) | 0.39 ms (×0.09 [0.07, 0.10]) | 1.05 [0.94, 1.12] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 627 sequences, 5635 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 627 | 3.21 [2.87, 3.45] ms | 4.11 [3.38, 5.13] s | reference | reference | 1.01 [0.97, 1.08] | 1.02 [1.00, 1.04] |
| AM head B | node | 627 | 3.25 [2.94, 3.53] ms | 4.20 [3.46, 5.26] s | 1.01 [0.98, 1.08] | 1.02 [1.00, 1.05] | 1.01 [0.97, 1.08] | 1.02 [1.00, 1.04] |
| Pele | node | 627 | 0.01 [0.00, 0.01] ms | 0.09 [0.07, 0.12] s | 0.00 [0.00, 0.00] | 0.02 [0.02, 0.03] | 1.01 [0.97, 1.08] | 1.02 [1.00, 1.04] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; Pele 5635 admitted, 0 drift.

### BM vs AM head

Common-success subset of BM and the AM head twins only.

**All families, wall** — common-success subset: 292 sequences, 2599 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 292 | 6.16 [5.71, 6.74] ms | 2.73 [2.26, 3.34] s | reference | reference | 1.00 [0.99, 1.01] | 1.01 [0.98, 1.04] |
| AM head B | node | 292 | 6.14 [5.72, 6.74] ms | 2.77 [2.28, 3.39] s | 1.00 [0.99, 1.02] | 1.01 [0.98, 1.04] | 1.00 [0.99, 1.01] | 1.01 [0.98, 1.04] |
| BM | node | 292 | 3.15 [2.76, 3.64] ms | 1.63 [1.41, 1.91] s | 0.51 [0.46, 0.57] | 0.59 [0.54, 0.65] | 1.00 [0.99, 1.01] | 1.01 [0.98, 1.04] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | BM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0 | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — |
| architecture | 0 | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — |
| block | 0 | — (279/279 admitted) | — (279/279 admitted) | — (0/279 admitted) | — |
| c4 | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| class | 33 | 4.85 ms | 4.75 ms (×0.98 [0.93, 1.00]) | 3.17 ms (×0.65 [0.59, 0.71]) | 0.98 [0.92, 1.00] |
| cynefin | 0 | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — |
| er | 22 | 5.50 ms | 5.68 ms (×1.03 [0.96, 1.07]) | 3.38 ms (×0.61 [0.56, 0.69]) | 1.03 [0.96, 1.07] |
| eventmodeling | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| flowchart | 161 | 6.75 ms | 6.75 ms (×1.00 [0.99, 1.03]) | 5.19 ms (×0.77 [0.73, 0.82]) | 1.00 [0.99, 1.03] |
| gantt | 0 | — (99/99 admitted) | — (99/99 admitted) | — (0/99 admitted) | — |
| gitgraph | 0 | — (333/333 admitted) | — (333/333 admitted) | — (0/333 admitted) | — |
| ishikawa | 0 | — (9/9 admitted) | — (9/9 admitted) | — (0/9 admitted) | — |
| journey | 0 | — (9/9 admitted) | — (9/9 admitted) | — (0/9 admitted) | — |
| kanban | 0 | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — |
| mindmap | 0 | — (135/135 admitted) | — (135/135 admitted) | — (0/135 admitted) | — |
| packet | 0 | — (36/36 admitted) | — (36/36 admitted) | — (0/36 admitted) | — |
| pie | 0 | — (18/18 admitted) | — (18/18 admitted) | — (0/18 admitted) | — |
| quadrant | 0 | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — |
| radar | 0 | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — |
| railroad | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| requirement | 0 | — (81/81 admitted) | — (81/81 admitted) | — (0/81 admitted) | — |
| sankey | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| sequence | 37 | 3.57 ms | 3.55 ms (×0.99 [0.96, 1.04]) | 0.20 ms (×0.06 [0.05, 0.06]) | 0.99 [0.96, 1.04] |
| state | 35 | 10.1 ms | 9.93 ms (×0.98 [0.96, 1.06]) | 6.76 ms (×0.67 [0.62, 0.75]) | 0.98 [0.95, 1.06] |
| swimlane | 0 | — (189/189 admitted) | — (189/189 admitted) | — (0/189 admitted) | — |
| timeline | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| treemap | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| treeview | 0 | — (112/112 admitted) | — (112/112 admitted) | — (0/112 admitted) | — |
| usecase | 0 | — (216/216 admitted) | — (216/216 admitted) | — (0/216 admitted) | — |
| venn | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| wardley | 0 | — (171/171 admitted) | — (171/171 admitted) | — (0/171 admitted) | — |
| xychart | 4 | 4.15 ms | 4.25 ms (×1.02 [0.94, 1.07]) | 0.55 ms (×0.13 [0.11, 0.16]) | 1.02 [0.94, 1.06] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 292 sequences, 2599 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 292 | 4.04 [3.66, 4.51] ms | 2.22 [1.75, 2.81] s | reference | reference | 1.00 [0.96, 1.02] | 1.02 [0.98, 1.04] |
| AM head B | node | 292 | 4.03 [3.63, 4.48] ms | 2.26 [1.77, 2.85] s | 1.00 [0.96, 1.02] | 1.02 [0.98, 1.04] | 1.00 [0.96, 1.02] | 1.02 [0.98, 1.04] |
| BM | node | 292 | 0.62 [0.40, 1.02] ms | 1.17 [0.97, 1.43] s | 0.15 [0.10, 0.24] | 0.53 [0.48, 0.59] | 1.00 [0.96, 1.02] | 1.02 [0.98, 1.04] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; BM 2599 admitted, 0 drift.

### ZM vs AM head

Common-success subset of ZM and the AM head twins only.

**All families, wall** — common-success subset: 454 sequences, 3961 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 454 | 5.96 [5.60, 6.43] ms | 4.29 [3.55, 5.42] s | reference | reference | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.05] |
| AM head B | node | 454 | 6.01 [5.67, 6.50] ms | 4.38 [3.62, 5.58] s | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.05] | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.05] |
| ZM | node | 454 | 2.40 [2.19, 2.71] ms | 2.13 [1.85, 2.57] s | 0.40 [0.37, 0.44] | 0.50 [0.45, 0.56] | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.05] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | ZM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0 | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — |
| architecture | 16 | 15.6 ms | 16.7 ms (×1.07 [0.99, 1.14]) | 0.86 ms (×0.05 [0.05, 0.07]) | 1.07 [0.98, 1.13] |
| block | 0 | — (279/279 admitted) | — (279/279 admitted) | — (0/279 admitted) | — |
| c4 | 14 | 16.9 ms | 17.4 ms (×1.03 [0.96, 1.10]) | 2.56 ms (×0.15 [0.13, 0.19]) | 1.03 [0.96, 1.10] |
| class | 39 | 5.17 ms | 5.08 ms (×0.98 [0.94, 1.00]) | 3.86 ms (×0.75 [0.71, 0.79]) | 0.98 [0.94, 1.01] |
| cynefin | 0 | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — |
| er | 26 | 5.64 ms | 5.78 ms (×1.02 [0.96, 1.06]) | 3.81 ms (×0.68 [0.57, 0.79]) | 1.02 [0.96, 1.07] |
| eventmodeling | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| flowchart | 167 | 6.89 ms | 6.91 ms (×1.00 [0.99, 1.03]) | 5.50 ms (×0.80 [0.77, 0.85]) | 1.00 [0.99, 1.03] |
| gantt | 11 | 2.61 ms | 2.59 ms (×0.99 [0.95, 1.04]) | 0.64 ms (×0.24 [0.19, 0.31]) | 0.99 [0.95, 1.04] |
| gitgraph | 37 | 6.26 ms | 6.48 ms (×1.04 [1.01, 1.10]) | 0.71 ms (×0.11 [0.11, 0.12]) | 1.04 [1.01, 1.09] |
| ishikawa | 0 | — (9/9 admitted) | — (9/9 admitted) | — (0/9 admitted) | — |
| journey | 1 | 7.60 ms | 7.74 ms (×1.02) | 0.79 ms (×0.10) | 1.02 |
| kanban | 3 | 3.21 ms | 3.18 ms (×0.99 [0.85, 1.12]) | 0.83 ms (×0.26 [0.21, 0.29]) | 0.99 [0.86, 1.12] |
| mindmap | 15 | 2.25 ms | 2.34 ms (×1.04 [0.99, 1.08]) | 0.54 ms (×0.24 [0.21, 0.28]) | 1.04 [0.99, 1.09] |
| packet | 4 | 2.61 ms | 2.69 ms (×1.03 [0.85, 1.15]) | 0.43 ms (×0.16 [0.13, 0.20]) | 1.03 [0.85, 1.16] |
| pie | 2 | 3.38 ms | 3.53 ms (×1.04 [0.82, 1.28]) | 0.68 ms (×0.20 [0.16, 0.26]) | 1.04 [0.82, 1.26] |
| quadrant | 3 | 3.56 ms | 3.74 ms (×1.05 [0.92, 1.19]) | 0.56 ms (×0.16 [0.14, 0.19]) | 1.05 [0.93, 1.19] |
| radar | 3 | 3.77 ms | 3.75 ms (×0.99 [0.91, 1.07]) | 0.60 ms (×0.16 [0.14, 0.18]) | 0.99 [0.91, 1.07] |
| railroad | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| requirement | 9 | 3.76 ms | 3.86 ms (×1.03 [0.95, 1.09]) | 3.46 ms (×0.92 [0.86, 1.02]) | 1.03 [0.95, 1.09] |
| sankey | 8 | 3.24 ms | 3.33 ms (×1.03 [0.96, 1.08]) | 0.62 ms (×0.19 [0.18, 0.21]) | 1.03 [0.96, 1.08] |
| sequence | 38 | 3.62 ms | 3.60 ms (×1.00 [0.96, 1.04]) | 0.61 ms (×0.17 [0.16, 0.18]) | 1.00 [0.96, 1.04] |
| state | 37 | 10.3 ms | 10.0 ms (×0.98 [0.95, 1.05]) | 7.47 ms (×0.73 [0.66, 0.82]) | 0.98 [0.95, 1.05] |
| swimlane | 0 | — (189/189 admitted) | — (189/189 admitted) | — (0/189 admitted) | — |
| timeline | 14 | 3.62 ms | 3.78 ms (×1.04 [0.99, 1.11]) | 0.55 ms (×0.15 [0.14, 0.17]) | 1.04 [0.99, 1.11] |
| treemap | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| treeview | 0 | — (112/112 admitted) | — (112/112 admitted) | — (0/112 admitted) | — |
| usecase | 0 | — (216/216 admitted) | — (216/216 admitted) | — (0/216 admitted) | — |
| venn | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| wardley | 0 | — (171/171 admitted) | — (171/171 admitted) | — (0/171 admitted) | — |
| xychart | 7 | 4.70 ms | 4.89 ms (×1.04 [0.92, 1.14]) | 0.55 ms (×0.12 [0.10, 0.14]) | 1.04 [0.93, 1.13] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 454 sequences, 3961 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 454 | 3.75 [3.36, 4.11] ms | 3.49 [2.75, 4.60] s | reference | reference | 1.02 [0.99, 1.08] | 1.02 [1.00, 1.05] |
| AM head B | node | 454 | 3.83 [3.46, 4.19] ms | 3.58 [2.81, 4.74] s | 1.02 [0.99, 1.08] | 1.02 [1.00, 1.05] | 1.02 [0.99, 1.08] | 1.02 [1.00, 1.05] |
| ZM | node | 454 | 0.62 [0.30, 0.61] ms | 1.53 [1.25, 1.94] s | 0.16 [0.08, 0.16] | 0.44 [0.39, 0.51] | 1.02 [0.99, 1.08] | 1.02 [1.00, 1.05] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; ZM 3961 admitted, 0 drift.

### AM Main vs AM head

Agentic Mermaid only: head twins and Main.

**All families, wall** — common-success subset: 644 sequences, 5775 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 5.35 [5.06, 5.71] ms | 5.31 [4.57, 6.36] s | reference | reference | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] |
| AM head B | node | 644 | 5.41 [5.12, 5.77] ms | 5.40 [4.65, 6.52] s | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] |
| AM Main | node | 644 | 7.47 [7.14, 8.00] ms | 7.02 [6.20, 8.23] s | 1.40 [1.39, 1.43] | 1.32 [1.28, 1.37] | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] |
| AM prev | node | 644 | 5.44 [5.11, 5.77] ms | 5.44 [4.64, 6.54] s | 1.02 [1.00, 1.02] | 1.03 [1.00, 1.04] | 1.01 [1.00, 1.02] | 1.02 [1.00, 1.04] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | AM Main | AM prev | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 8.28 ms | 8.87 ms (×1.07 [0.98, 1.12]) | 11.0 ms (×1.33 [1.22, 1.39]) | 8.94 ms (×1.08 [0.98, 1.11]) | 1.07 [0.99, 1.12] |
| architecture | 16 | 15.5 ms | 16.0 ms (×1.03 [0.97, 1.09]) | 17.9 ms (×1.16 [1.07, 1.23]) | 16.0 ms (×1.03 [0.96, 1.10]) | 1.03 [0.96, 1.09] |
| block | 31 | 2.60 ms | 2.68 ms (×1.03 [0.97, 1.05]) | 3.98 ms (×1.53 [1.43, 1.62]) | 2.63 ms (×1.01 [0.94, 1.02]) | 1.03 [0.96, 1.05] |
| c4 | 14 | 16.8 ms | 17.3 ms (×1.03 [0.96, 1.10]) | 19.7 ms (×1.17 [1.10, 1.28]) | 17.1 ms (×1.02 [0.93, 1.08]) | 1.03 [0.96, 1.10] |
| class | 39 | 5.17 ms | 5.08 ms (×0.98 [0.94, 1.01]) | 6.79 ms (×1.31 [1.25, 1.36]) | 5.53 ms (×1.07 [0.99, 1.09]) | 0.98 [0.93, 1.00] |
| cynefin | 3 | 2.31 ms | 2.27 ms (×0.98 [0.95, 1.10]) | 3.40 ms (×1.48 [1.33, 1.65]) | 2.31 ms (×1.00 [0.94, 1.07]) | 0.98 [0.95, 1.10] |
| er | 26 | 5.75 ms | 5.92 ms (×1.03 [0.96, 1.06]) | 7.12 ms (×1.24 [1.19, 1.33]) | 5.81 ms (×1.01 [0.97, 1.08]) | 1.03 [0.96, 1.06] |
| eventmodeling | 14 | 3.49 ms | 3.50 ms (×1.00 [0.95, 1.06]) | 4.89 ms (×1.40 [1.31, 1.51]) | 3.53 ms (×1.01 [0.94, 1.06]) | 1.00 [0.94, 1.06] |
| flowchart | 168 | 6.91 ms | 6.93 ms (×1.00 [0.99, 1.03]) | 10.1 ms (×1.46 [1.43, 1.50]) | 6.98 ms (×1.01 [0.99, 1.03]) | 1.00 [0.99, 1.03] |
| gantt | 11 | 2.61 ms | 2.59 ms (×0.99 [0.95, 1.04]) | 3.60 ms (×1.38 [1.30, 1.46]) | 2.69 ms (×1.03 [0.98, 1.07]) | 0.99 [0.95, 1.04] |
| gitgraph | 37 | 6.26 ms | 6.48 ms (×1.04 [1.01, 1.10]) | 8.24 ms (×1.32 [1.28, 1.38]) | 6.54 ms (×1.05 [1.01, 1.10]) | 1.04 [1.01, 1.09] |
| ishikawa | 1 | 3.33 ms | 3.53 ms (×1.06) | 5.73 ms (×1.72) | 3.65 ms (×1.10) | 1.06 |
| journey | 1 | 7.60 ms | 7.74 ms (×1.02) | 9.44 ms (×1.24) | 7.54 ms (×0.99) | 1.02 |
| kanban | 3 | 3.21 ms | 3.18 ms (×0.99 [0.85, 1.13]) | 4.19 ms (×1.31 [1.06, 1.49]) | 3.19 ms (×0.99 [0.82, 1.12]) | 0.99 [0.86, 1.12] |
| mindmap | 15 | 2.25 ms | 2.34 ms (×1.04 [0.99, 1.08]) | 3.23 ms (×1.43 [1.34, 1.61]) | 2.31 ms (×1.03 [0.98, 1.07]) | 1.04 [0.99, 1.09] |
| packet | 4 | 2.61 ms | 2.69 ms (×1.03 [0.84, 1.15]) | 3.66 ms (×1.40 [1.13, 1.94]) | 2.55 ms (×0.98 [0.80, 1.08]) | 1.03 [0.84, 1.16] |
| pie | 2 | 3.38 ms | 3.53 ms (×1.04 [0.87, 1.28]) | 4.50 ms (×1.33 [1.09, 1.70]) | 3.52 ms (×1.04 [0.84, 1.23]) | 1.04 [0.86, 1.28] |
| quadrant | 3 | 3.56 ms | 3.74 ms (×1.05 [0.93, 1.19]) | 4.51 ms (×1.27 [1.18, 1.47]) | 3.64 ms (×1.02 [0.90, 1.15]) | 1.05 [0.93, 1.19] |
| radar | 3 | 3.77 ms | 3.75 ms (×0.99 [0.91, 1.07]) | 5.13 ms (×1.36 [1.25, 1.63]) | 3.80 ms (×1.01 [0.89, 1.09]) | 0.99 [0.91, 1.07] |
| railroad | 14 | 2.74 ms | 2.87 ms (×1.05 [1.00, 1.16]) | 4.14 ms (×1.51 [1.48, 1.61]) | 2.83 ms (×1.03 [1.01, 1.15]) | 1.05 [1.00, 1.16] |
| requirement | 9 | 3.72 ms | 3.76 ms (×1.01 [0.95, 1.08]) | 4.88 ms (×1.31 [1.22, 1.44]) | 3.71 ms (×1.00 [0.95, 1.07]) | 1.01 [0.96, 1.08] |
| sankey | 8 | 3.24 ms | 3.33 ms (×1.03 [0.96, 1.08]) | 4.63 ms (×1.43 [1.32, 1.59]) | 3.26 ms (×1.01 [0.96, 1.08]) | 1.03 [0.96, 1.08] |
| sequence | 38 | 3.62 ms | 3.60 ms (×1.00 [0.96, 1.04]) | 5.46 ms (×1.51 [1.45, 1.58]) | 3.60 ms (×0.99 [0.95, 1.03]) | 1.00 [0.96, 1.04] |
| state | 37 | 10.3 ms | 10.0 ms (×0.98 [0.95, 1.05]) | 13.1 ms (×1.27 [1.25, 1.37]) | 10.3 ms (×1.00 [0.95, 1.04]) | 0.98 [0.95, 1.05] |
| swimlane | 21 | 8.54 ms | 8.54 ms (×1.00 [0.96, 1.06]) | 15.4 ms (×1.80 [1.66, 1.98]) | 8.77 ms (×1.03 [0.98, 1.08]) | 1.00 [0.96, 1.06] |
| timeline | 14 | 3.62 ms | 3.78 ms (×1.04 [1.00, 1.11]) | 4.88 ms (×1.35 [1.30, 1.47]) | 3.84 ms (×1.06 [1.02, 1.14]) | 1.04 [0.99, 1.11] |
| treemap | 8 | 3.21 ms | 3.17 ms (×0.99 [0.94, 1.03]) | 4.24 ms (×1.32 [1.24, 1.44]) | 3.18 ms (×0.99 [0.92, 1.02]) | 0.99 [0.94, 1.03] |
| treeview | 13 | 2.06 ms | 2.10 ms (×1.02 [0.97, 1.07]) | 2.94 ms (×1.43 [1.34, 1.52]) | 2.06 ms (×1.00 [0.96, 1.06]) | 1.02 [0.97, 1.07] |
| usecase | 24 | 9.36 ms | 9.08 ms (×0.97 [0.93, 1.03]) | 12.4 ms (×1.33 [1.25, 1.42]) | 8.96 ms (×0.96 [0.92, 1.00]) | 0.97 [0.94, 1.03] |
| venn | 8 | 2.37 ms | 2.43 ms (×1.03 [0.98, 1.13]) | 3.11 ms (×1.31 [1.24, 1.46]) | 2.37 ms (×1.00 [0.95, 1.06]) | 1.03 [0.98, 1.13] |
| wardley | 19 | 3.22 ms | 3.19 ms (×0.99 [0.96, 1.06]) | 4.72 ms (×1.47 [1.40, 1.54]) | 3.17 ms (×0.98 [0.94, 1.03]) | 0.99 [0.96, 1.06] |
| xychart | 8 | 4.59 ms | 4.79 ms (×1.05 [0.94, 1.14]) | 6.11 ms (×1.33 [1.21, 1.45]) | 4.61 ms (×1.00 [0.92, 1.04]) | 1.05 [0.94, 1.12] |
| zenuml | 16 | 3.61 ms | 3.77 ms (×1.05 [0.99, 1.07]) | 5.16 ms (×1.43 [1.39, 1.57]) | 3.74 ms (×1.04 [0.99, 1.08]) | 1.05 [0.99, 1.07] |

**All families, thread CPU** — common-success subset: 644 sequences, 5775 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 3.18 [2.82, 3.40] ms | 4.20 [3.45, 5.23] s | reference | reference | 1.01 [0.98, 1.07] | 1.02 [1.00, 1.05] |
| AM head B | node | 644 | 3.22 [2.90, 3.46] ms | 4.29 [3.52, 5.36] s | 1.01 [0.97, 1.08] | 1.02 [1.00, 1.05] | 1.01 [0.98, 1.07] | 1.02 [1.00, 1.05] |
| AM Main | node | 644 | 5.28 [4.87, 5.64] ms | 5.87 [5.02, 7.02] s | 1.66 [1.62, 1.78] | 1.40 [1.33, 1.47] | 1.01 [0.98, 1.07] | 1.02 [1.00, 1.05] |
| AM prev | node | 644 | 3.15 [2.81, 3.42] ms | 4.31 [3.50, 5.39] s | 0.99 [0.94, 1.06] | 1.03 [1.00, 1.05] | 1.01 [0.98, 1.07] | 1.02 [1.00, 1.05] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; AM Main 5775 admitted, 0 drift; AM prev 5775 admitted, 0 drift.

### AM head under Bun (own boundary)

The Bun twins carry their own A/A; Node head rows are listed for reference with ratios against Bun head A.

**All families, wall** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A (Bun) | bun | 644 | 6.18 [5.88, 6.58] ms | 5.60 [5.02, 6.58] s | reference | reference | 1.01 [0.99, 1.01] | 1.00 [0.98, 1.01] |
| AM head B (Bun) | bun | 644 | 6.21 [5.91, 6.61] ms | 5.60 [5.01, 6.52] s | 1.01 [0.99, 1.01] | 1.00 [0.98, 1.01] | 1.01 [0.99, 1.01] | 1.00 [0.98, 1.01] |
| AM head A | node | 644 | 5.35 [5.07, 5.71] ms | 5.31 [4.58, 6.41] s | 0.87 [0.85, 0.88] | 0.95 [0.91, 0.99] | 1.01 [0.99, 1.01] | 1.00 [0.98, 1.01] |
| AM head B | node | 644 | 5.41 [5.13, 5.79] ms | 5.40 [4.66, 6.57] s | 0.88 [0.86, 0.89] | 0.97 [0.92, 1.01] | 1.01 [0.99, 1.01] | 1.00 [0.98, 1.01] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A (Bun) | AM head B (Bun) | AM head A | AM head B | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 11.4 ms | 11.2 ms (×0.99 [0.92, 1.04]) | 8.28 ms (×0.73 [0.68, 0.81]) | 8.87 ms (×0.78 [0.73, 0.85]) | 0.99 [0.93, 1.04] |
| architecture | 16 | 17.7 ms | 17.8 ms (×1.00 [0.97, 1.09]) | 15.5 ms (×0.87 [0.80, 0.98]) | 16.0 ms (×0.90 [0.82, 1.01]) | 1.00 [0.97, 1.09] |
| block | 31 | 3.08 ms | 3.11 ms (×1.01 [0.97, 1.06]) | 2.60 ms (×0.84 [0.81, 0.91]) | 2.68 ms (×0.87 [0.83, 0.91]) | 1.01 [0.97, 1.06] |
| c4 | 14 | 17.7 ms | 17.7 ms (×1.00 [0.93, 1.06]) | 16.8 ms (×0.95 [0.86, 1.04]) | 17.3 ms (×0.98 [0.88, 1.08]) | 1.00 [0.93, 1.06] |
| class | 39 | 5.98 ms | 6.22 ms (×1.04 [0.98, 1.06]) | 5.17 ms (×0.86 [0.82, 0.91]) | 5.08 ms (×0.85 [0.80, 0.87]) | 1.04 [0.98, 1.06] |
| cynefin | 3 | 2.72 ms | 2.62 ms (×0.96 [0.82, 1.13]) | 2.31 ms (×0.85 [0.70, 0.98]) | 2.27 ms (×0.83 [0.71, 1.00]) | 0.96 [0.82, 1.12] |
| er | 26 | 6.57 ms | 6.65 ms (×1.01 [0.95, 1.04]) | 5.76 ms (×0.88 [0.81, 0.91]) | 5.92 ms (×0.90 [0.82, 0.92]) | 1.01 [0.96, 1.04] |
| eventmodeling | 14 | 4.17 ms | 4.29 ms (×1.03 [0.95, 1.12]) | 3.49 ms (×0.84 [0.78, 0.90]) | 3.50 ms (×0.84 [0.79, 0.90]) | 1.03 [0.95, 1.11] |
| flowchart | 168 | 7.93 ms | 7.87 ms (×0.99 [0.97, 1.02]) | 6.91 ms (×0.87 [0.85, 0.90]) | 6.93 ms (×0.87 [0.85, 0.91]) | 0.99 [0.97, 1.02] |
| gantt | 11 | 2.94 ms | 3.26 ms (×1.11 [1.03, 1.34]) | 2.61 ms (×0.89 [0.83, 0.93]) | 2.59 ms (×0.88 [0.82, 0.92]) | 1.11 [1.03, 1.34] |
| gitgraph | 37 | 7.03 ms | 7.14 ms (×1.02 [0.95, 1.06]) | 6.26 ms (×0.89 [0.83, 0.91]) | 6.48 ms (×0.92 [0.87, 0.96]) | 1.02 [0.95, 1.06] |
| ishikawa | 1 | 3.92 ms | 4.28 ms (×1.09) | 3.33 ms (×0.85) | 3.53 ms (×0.90) | 1.09 |
| journey | 1 | 7.68 ms | 7.62 ms (×0.99) | 7.60 ms (×0.99) | 7.74 ms (×1.01) | 0.99 |
| kanban | 3 | 3.50 ms | 3.40 ms (×0.97 [0.84, 1.12]) | 3.21 ms (×0.92 [0.77, 1.14]) | 3.18 ms (×0.91 [0.81, 1.01]) | 0.97 [0.84, 1.12] |
| mindmap | 15 | 2.62 ms | 2.77 ms (×1.06 [0.95, 1.14]) | 2.25 ms (×0.86 [0.80, 0.91]) | 2.34 ms (×0.89 [0.83, 0.94]) | 1.06 [0.95, 1.14] |
| packet | 4 | 3.15 ms | 2.88 ms (×0.92 [0.80, 1.15]) | 2.61 ms (×0.83 [0.73, 1.03]) | 2.69 ms (×0.86 [0.77, 0.97]) | 0.92 [0.81, 1.13] |
| pie | 2 | 3.99 ms | 3.96 ms (×0.99 [0.83, 1.23]) | 3.38 ms (×0.85 [0.66, 1.07]) | 3.53 ms (×0.88 [0.71, 1.14]) | 0.99 [0.83, 1.21] |
| quadrant | 3 | 4.01 ms | 4.16 ms (×1.04 [0.89, 1.20]) | 3.56 ms (×0.89 [0.73, 1.02]) | 3.74 ms (×0.93 [0.78, 1.06]) | 1.04 [0.89, 1.19] |
| radar | 3 | 4.19 ms | 4.49 ms (×1.07 [0.88, 1.42]) | 3.77 ms (×0.90 [0.74, 1.03]) | 3.75 ms (×0.90 [0.75, 1.00]) | 1.07 [0.88, 1.41] |
| railroad | 14 | 2.95 ms | 2.85 ms (×0.97 [0.93, 1.09]) | 2.74 ms (×0.93 [0.86, 0.98]) | 2.87 ms (×0.97 [0.90, 1.09]) | 0.97 [0.93, 1.09] |
| requirement | 9 | 4.34 ms | 4.38 ms (×1.01 [0.92, 1.08]) | 3.72 ms (×0.86 [0.76, 0.91]) | 3.76 ms (×0.87 [0.77, 0.93]) | 1.01 [0.91, 1.08] |
| sankey | 8 | 3.92 ms | 3.94 ms (×1.01 [0.88, 1.07]) | 3.24 ms (×0.83 [0.72, 0.88]) | 3.33 ms (×0.85 [0.74, 0.89]) | 1.01 [0.88, 1.07] |
| sequence | 38 | 4.41 ms | 4.34 ms (×0.98 [0.94, 1.03]) | 3.62 ms (×0.82 [0.78, 0.86]) | 3.60 ms (×0.82 [0.79, 0.86]) | 0.98 [0.95, 1.03] |
| state | 37 | 11.0 ms | 10.9 ms (×0.99 [0.96, 1.03]) | 10.3 ms (×0.93 [0.88, 0.98]) | 10.0 ms (×0.91 [0.88, 0.99]) | 0.99 [0.96, 1.03] |
| swimlane | 21 | 9.40 ms | 9.32 ms (×0.99 [0.95, 1.04]) | 8.54 ms (×0.91 [0.85, 0.98]) | 8.54 ms (×0.91 [0.85, 0.99]) | 0.99 [0.95, 1.04] |
| timeline | 14 | 4.10 ms | 4.19 ms (×1.02 [0.97, 1.14]) | 3.62 ms (×0.88 [0.83, 0.96]) | 3.78 ms (×0.92 [0.87, 1.00]) | 1.02 [0.97, 1.14] |
| treemap | 8 | 3.62 ms | 3.86 ms (×1.07 [0.94, 1.15]) | 3.21 ms (×0.89 [0.82, 0.97]) | 3.17 ms (×0.87 [0.81, 0.93]) | 1.07 [0.94, 1.15] |
| treeview | 13 | 2.35 ms | 2.46 ms (×1.05 [0.93, 1.13]) | 2.06 ms (×0.88 [0.80, 0.92]) | 2.10 ms (×0.89 [0.81, 0.95]) | 1.05 [0.94, 1.13] |
| usecase | 24 | 11.0 ms | 10.9 ms (×0.99 [0.96, 1.05]) | 9.36 ms (×0.85 [0.82, 0.90]) | 9.08 ms (×0.82 [0.80, 0.89]) | 0.99 [0.96, 1.05] |
| venn | 8 | 2.58 ms | 2.72 ms (×1.05 [0.92, 1.13]) | 2.37 ms (×0.92 [0.81, 0.97]) | 2.43 ms (×0.94 [0.83, 1.03]) | 1.05 [0.92, 1.13] |
| wardley | 19 | 3.84 ms | 3.81 ms (×0.99 [0.94, 1.05]) | 3.22 ms (×0.84 [0.79, 0.88]) | 3.19 ms (×0.83 [0.80, 0.89]) | 0.99 [0.94, 1.05] |
| xychart | 8 | 5.67 ms | 5.30 ms (×0.93 [0.88, 1.03]) | 4.59 ms (×0.81 [0.77, 0.92]) | 4.79 ms (×0.85 [0.78, 0.95]) | 0.93 [0.88, 1.03] |
| zenuml | 16 | 4.56 ms | 4.67 ms (×1.02 [0.93, 1.07]) | 3.61 ms (×0.79 [0.72, 0.84]) | 3.77 ms (×0.83 [0.74, 0.86]) | 1.02 [0.92, 1.07] |

**All families, thread CPU** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A (Bun) | bun | 644 | 3.91 [3.55, 4.20] ms | 4.43 [3.83, 5.38] s | reference | reference | 1.02 [0.99, 1.06] | 1.00 [0.98, 1.01] |
| AM head B (Bun) | bun | 644 | 3.97 [3.65, 4.26] ms | 4.43 [3.84, 5.35] s | 1.02 [0.99, 1.06] | 1.00 [0.98, 1.01] | 1.02 [0.99, 1.06] | 1.00 [0.98, 1.01] |
| AM head A | node | 644 | 3.18 [2.84, 3.42] ms | 4.20 [3.47, 5.27] s | 0.81 [0.77, 0.84] | 0.95 [0.89, 0.99] | 1.02 [0.99, 1.06] | 1.00 [0.98, 1.01] |
| AM head B | node | 644 | 3.22 [2.91, 3.48] ms | 4.29 [3.54, 5.42] s | 0.82 [0.79, 0.86] | 0.97 [0.91, 1.02] | 1.02 [0.99, 1.06] | 1.00 [0.98, 1.01] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A (Bun) 5776 admitted, 0 drift; AM head B (Bun) 5776 admitted, 0 drift; AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift.

### AM only: the agent's real step (verify + SVG + layout JSON)

Agentic Mermaid only; peers have no verify or layout API. Same sequences; each arm its own process.

**All families, wall** — common-success subset: 644 sequences, 5775 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A verify+SVG+layout | node | 644 | 10.7 [10.2, 11.3] ms | 9.34 [8.51, 10.6] s | reference | reference | 1.01 [1.00, 1.02] | 1.02 [0.99, 1.03] |
| AM head B verify+SVG+layout | node | 644 | 10.7 [10.3, 11.4] ms | 9.51 [8.62, 10.7] s | 1.01 [1.00, 1.02] | 1.02 [0.99, 1.03] | 1.01 [1.00, 1.02] | 1.02 [0.99, 1.03] |
| AM Main verify+SVG+layout | node | 644 | 16.9 [16.2, 17.8] ms | 13.9 [12.8, 15.5] s | 1.58 [1.56, 1.60] | 1.49 [1.44, 1.52] | 1.01 [1.00, 1.02] | 1.02 [0.99, 1.03] |
| AM prev verify+SVG+layout | node | 644 | 10.8 [10.3, 11.5] ms | 9.49 [8.62, 10.7] s | 1.01 [1.00, 1.02] | 1.02 [0.99, 1.03] | 1.01 [1.00, 1.02] | 1.02 [0.99, 1.03] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A verify+SVG+layout | AM head B verify+SVG+layout | AM Main verify+SVG+layout | AM prev verify+SVG+layout | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 17.2 ms | 17.3 ms (×1.01 [0.99, 1.07]) | 23.1 ms (×1.34 [1.30, 1.42]) | 17.5 ms (×1.02 [0.99, 1.06]) | 1.01 [0.99, 1.06] |
| architecture | 16 | 19.7 ms | 19.9 ms (×1.01 [0.97, 1.07]) | 28.4 ms (×1.44 [1.36, 1.54]) | 20.2 ms (×1.03 [0.97, 1.07]) | 1.01 [0.97, 1.07] |
| block | 31 | 4.90 ms | 4.94 ms (×1.01 [0.97, 1.03]) | 8.67 ms (×1.77 [1.69, 1.80]) | 4.94 ms (×1.01 [0.97, 1.03]) | 1.01 [0.96, 1.03] |
| c4 | 14 | 25.1 ms | 25.8 ms (×1.03 [0.97, 1.07]) | 37.9 ms (×1.51 [1.40, 1.69]) | 25.9 ms (×1.03 [0.98, 1.10]) | 1.03 [0.97, 1.07] |
| class | 39 | 9.49 ms | 9.52 ms (×1.00 [0.97, 1.03]) | 15.9 ms (×1.68 [1.59, 1.75]) | 9.44 ms (×0.99 [0.97, 1.03]) | 1.00 [0.97, 1.03] |
| cynefin | 3 | 4.30 ms | 4.33 ms (×1.01 [0.98, 1.10]) | 8.44 ms (×1.96 [1.83, 2.07]) | 4.41 ms (×1.02 [1.00, 1.07]) | 1.01 [0.98, 1.09] |
| er | 26 | 10.1 ms | 9.99 ms (×0.99 [0.98, 1.05]) | 17.1 ms (×1.70 [1.64, 1.81]) | 10.3 ms (×1.02 [1.00, 1.07]) | 0.99 [0.98, 1.05] |
| eventmodeling | 14 | 11.1 ms | 11.2 ms (×1.01 [0.96, 1.06]) | 15.7 ms (×1.41 [1.34, 1.47]) | 10.9 ms (×0.98 [0.94, 1.04]) | 1.01 [0.96, 1.06] |
| flowchart | 168 | 12.9 ms | 13.2 ms (×1.02 [1.00, 1.04]) | 18.6 ms (×1.44 [1.41, 1.47]) | 13.1 ms (×1.02 [1.00, 1.04]) | 1.02 [1.00, 1.04] |
| gantt | 11 | 6.56 ms | 6.44 ms (×0.98 [0.95, 1.03]) | 9.82 ms (×1.50 [1.33, 1.68]) | 6.58 ms (×1.00 [0.96, 1.03]) | 0.98 [0.95, 1.03] |
| gitgraph | 37 | 15.7 ms | 15.9 ms (×1.02 [0.98, 1.06]) | 25.7 ms (×1.64 [1.53, 1.73]) | 15.9 ms (×1.01 [0.96, 1.03]) | 1.02 [0.98, 1.06] |
| ishikawa | 1 | 7.60 ms | 7.51 ms (×0.99) | 15.0 ms (×1.98) | 7.40 ms (×0.97) | 0.99 |
| journey | 1 | 10.8 ms | 11.6 ms (×1.08) | 22.7 ms (×2.10) | 11.3 ms (×1.04) | 1.08 |
| kanban | 3 | 7.33 ms | 7.31 ms (×1.00 [0.91, 1.25]) | 10.7 ms (×1.46 [1.19, 1.75]) | 7.16 ms (×0.98 [0.88, 1.05]) | 1.00 [0.91, 1.26] |
| mindmap | 15 | 4.68 ms | 4.63 ms (×0.99 [0.96, 1.04]) | 7.68 ms (×1.64 [1.54, 1.74]) | 4.76 ms (×1.02 [0.98, 1.05]) | 0.99 [0.96, 1.04] |
| packet | 4 | 9.39 ms | 9.55 ms (×1.02 [0.93, 1.11]) | 13.1 ms (×1.40 [1.17, 1.60]) | 9.57 ms (×1.02 [0.93, 1.10]) | 1.02 [0.94, 1.11] |
| pie | 2 | 8.29 ms | 8.22 ms (×0.99 [0.95, 1.07]) | 12.8 ms (×1.54 [1.25, 1.94]) | 8.34 ms (×1.01 [0.95, 1.16]) | 0.99 [0.95, 1.08] |
| quadrant | 3 | 9.67 ms | 9.36 ms (×0.97 [0.90, 1.09]) | 14.5 ms (×1.50 [1.26, 1.77]) | 9.25 ms (×0.96 [0.91, 1.09]) | 0.97 [0.91, 1.09] |
| radar | 3 | 12.4 ms | 12.3 ms (×1.00 [0.94, 1.04]) | 18.6 ms (×1.50 [1.25, 1.93]) | 12.2 ms (×0.98 [0.92, 1.06]) | 1.00 [0.94, 1.05] |
| railroad | 14 | 4.93 ms | 4.90 ms (×0.99 [0.96, 1.06]) | 10.3 ms (×2.08 [1.96, 2.18]) | 5.11 ms (×1.04 [0.98, 1.08]) | 0.99 [0.95, 1.06] |
| requirement | 9 | 7.70 ms | 7.72 ms (×1.00 [0.96, 1.05]) | 12.7 ms (×1.65 [1.50, 1.79]) | 7.85 ms (×1.02 [0.98, 1.07]) | 1.00 [0.97, 1.05] |
| sankey | 8 | 8.19 ms | 8.26 ms (×1.01 [0.95, 1.05]) | 13.6 ms (×1.66 [1.44, 1.96]) | 8.23 ms (×1.01 [0.95, 1.05]) | 1.01 [0.95, 1.05] |
| sequence | 38 | 7.04 ms | 7.03 ms (×1.00 [0.97, 1.05]) | 13.7 ms (×1.95 [1.88, 2.07]) | 7.21 ms (×1.02 [0.99, 1.07]) | 1.00 [0.97, 1.05] |
| state | 37 | 17.1 ms | 17.5 ms (×1.02 [0.97, 1.05]) | 24.4 ms (×1.42 [1.35, 1.47]) | 17.4 ms (×1.02 [0.98, 1.06]) | 1.02 [0.97, 1.05] |
| swimlane | 21 | 17.5 ms | 17.5 ms (×1.00 [0.98, 1.07]) | 29.1 ms (×1.66 [1.59, 1.82]) | 17.2 ms (×0.98 [0.96, 1.05]) | 1.00 [0.97, 1.07] |
| timeline | 14 | 9.53 ms | 9.46 ms (×0.99 [0.96, 1.03]) | 15.9 ms (×1.67 [1.50, 1.89]) | 9.95 ms (×1.04 [1.00, 1.08]) | 0.99 [0.96, 1.03] |
| treemap | 8 | 10.0 ms | 10.2 ms (×1.01 [0.97, 1.05]) | 14.6 ms (×1.46 [1.30, 1.61]) | 10.0 ms (×1.00 [0.96, 1.02]) | 1.01 [0.97, 1.05] |
| treeview | 13 | 5.32 ms | 5.22 ms (×0.98 [0.94, 1.02]) | 9.13 ms (×1.72 [1.50, 1.98]) | 5.40 ms (×1.01 [0.97, 1.08]) | 0.98 [0.94, 1.02] |
| usecase | 24 | 13.8 ms | 13.6 ms (×0.99 [0.95, 1.02]) | 20.8 ms (×1.51 [1.44, 1.59]) | 13.6 ms (×0.99 [0.96, 1.03]) | 0.99 [0.95, 1.02] |
| venn | 8 | 5.09 ms | 5.07 ms (×1.00 [0.94, 1.04]) | 7.69 ms (×1.51 [1.36, 1.63]) | 5.08 ms (×1.00 [0.93, 1.04]) | 1.00 [0.94, 1.04] |
| wardley | 19 | 6.32 ms | 6.16 ms (×0.97 [0.94, 1.00]) | 11.7 ms (×1.85 [1.76, 1.92]) | 6.23 ms (×0.99 [0.95, 1.02]) | 0.97 [0.94, 1.01] |
| xychart | 8 | 11.6 ms | 11.3 ms (×0.98 [0.95, 1.04]) | 18.7 ms (×1.61 [1.48, 1.82]) | 11.3 ms (×0.98 [0.94, 1.02]) | 0.98 [0.94, 1.04] |
| zenuml | 16 | 11.5 ms | 11.4 ms (×0.99 [0.98, 1.03]) | 17.7 ms (×1.55 [1.47, 1.64]) | 11.5 ms (×1.01 [0.99, 1.04]) | 0.99 [0.98, 1.03] |

**All families, thread CPU** — common-success subset: 644 sequences, 5775 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A verify+SVG+layout | node | 644 | 8.34 [7.83, 8.96] ms | 8.15 [7.31, 9.40] s | reference | reference | 1.01 [1.00, 1.02] | 1.02 [0.99, 1.03] |
| AM head B verify+SVG+layout | node | 644 | 8.43 [7.92, 9.05] ms | 8.33 [7.44, 9.45] s | 1.01 [1.00, 1.02] | 1.02 [0.99, 1.03] | 1.01 [1.00, 1.02] | 1.02 [0.99, 1.03] |
| AM Main verify+SVG+layout | node | 644 | 14.7 [14.0, 15.6] ms | 12.7 [11.6, 14.2] s | 1.76 [1.73, 1.80] | 1.56 [1.50, 1.60] | 1.01 [1.00, 1.02] | 1.02 [0.99, 1.03] |
| AM prev verify+SVG+layout | node | 644 | 8.44 [7.95, 9.09] ms | 8.28 [7.41, 9.49] s | 1.01 [1.00, 1.03] | 1.02 [0.99, 1.03] | 1.01 [1.00, 1.02] | 1.02 [0.99, 1.03] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A verify+SVG+layout 5776 admitted, 0 drift; AM head B verify+SVG+layout 5776 admitted, 0 drift; AM Main verify+SVG+layout 5775 admitted, 0 drift; AM prev verify+SVG+layout 5775 admitted, 0 drift.

