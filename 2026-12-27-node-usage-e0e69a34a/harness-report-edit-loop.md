# Real-usage performance

Revision 605ac41f7; AM head e0e69a34a (e0e69a34a), AM Main 78dc57487; 4 × Intel(R) Xeon(R) Processor @ 2.10GHz; Bun 1.4.5, Node v24.19.0. Full run.

| arm | package | runtime | entry |
| --- | ---: | ---: | ---: |
| AM head A | agentic-mermaid 0.6.0@e0e69a34a | node | npm/am-head-a-e0e69a34ad2f/node_modules/agentic-mermaid/dist/agent.js |
| AM head A (Bun) | agentic-mermaid 0.6.0@e0e69a34a | bun | npm/am-head-a-e0e69a34ad2f/node_modules/agentic-mermaid/dist/agent.js |
| AM head B | agentic-mermaid 0.6.0@e0e69a34a | node | npm/am-head-b-e0e69a34ad2f/node_modules/agentic-mermaid/dist/agent.js |
| AM head B (Bun) | agentic-mermaid 0.6.0@e0e69a34a | bun | npm/am-head-b-e0e69a34ad2f/node_modules/agentic-mermaid/dist/agent.js |
| AM Main | agentic-mermaid 0.6.0@78dc57487 | node | npm/am-main-78dc5748747a/node_modules/agentic-mermaid/dist/agent.js |
| AM agent-step | agentic-mermaid 0.6.0@76dc45064 | node | npm/am-fix-76dc45064987/node_modules/agentic-mermaid/dist/agent.js |
| AM 88e1ab80d | agentic-mermaid 0.6.0@88e1ab80d | node | npm/am-prev-88e1ab80de1b/node_modules/agentic-mermaid/dist/agent.js |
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
| AM Main | 5679 | 0 | — | 5633/5679 equal to head A |
| AM agent-step | 5679 | 0 | — | 5679/5679 equal to head A |
| AM 88e1ab80d | 5679 | 0 | — | 5679/5679 equal to head A |
| Mermaid 13 | 5664 | 15 | 4 Error at line 10, column 26; 4 Error at line 7, column 22; 3 Error at line 10, column 23; 3 Error at line 7, column 19; 1 Error at line 5, column 9 |  |
| Pele | 5524 | 155 | 140 No diagram type detected for the given text.; 7 Parse error on line 10; 7 Parse error on line 7; 1 Parse error on line 13 |  |
| BM | 2532 | 3147 | 3147 Invalid mermaid header |  |
| ZM | 3876 | 1803 | 1233 Line 1; 143 Line 4; 141 Line 2; 63 Line 6; 47 Line 7; 46 Line 5; 38 Architecture diagram, line 3; 24 Architecture diagram, line 2; 9 Line 13; 9 Line 12; 9 Line 16; 9 Line 3; 6 Line 10; 5 Line 9; 5 Line 11; 4 Line 15; 4 Architecture diagram, line 7; 3 Invalid array length; 2 Line 8; 2 Line 39; 1 C4 diagram, line 5 |  |

## Agent edit loop (warm persistent process)

Each arm is a persistent process that rendered SVG for every step of every edit sequence (the first step included), after 30 warm-up renders of sources outside the timed set; 3 rounds, a fresh process per round, arms interleaved per step in a seeded shuffled order. Clocks are inside the process, around the public call only.

### Node, public SVG call: all projects

AM head A and B are the same package installed twice.

**All families, wall** — common-success subset: 291 sequences, 2570 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 291 | 7.19 [6.60, 7.95] ms | 3.37 [2.71, 4.24] s | reference | reference | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| AM head B | node | 291 | 7.19 [6.56, 7.91] ms | 3.38 [2.68, 4.17] s | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| AM Main | node | 291 | 10.4 [9.61, 11.4] ms | 4.58 [3.76, 5.60] s | 1.45 [1.42, 1.48] | 1.36 [1.31, 1.40] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| AM agent-step | node | 291 | 7.29 [6.65, 8.02] ms | 3.40 [2.72, 4.21] s | 1.01 [0.99, 1.02] | 1.01 [0.97, 1.03] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| AM 88e1ab80d | node | 291 | 7.30 [6.69, 8.04] ms | 3.39 [2.73, 4.22] s | 1.01 [1.00, 1.03] | 1.01 [0.97, 1.04] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| Mermaid 13 | node | 291 | 1.68 [1.59, 1.78] ms | 0.56 [0.51, 0.63] s | 0.23 [0.22, 0.24] | 0.17 [0.15, 0.19] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| Pele | node | 291 | 0.64 [0.60, 0.70] ms | 0.26 [0.22, 0.31] s | 0.09 [0.09, 0.09] | 0.08 [0.07, 0.08] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| BM | node | 291 | 3.76 [3.21, 4.40] ms | 2.11 [1.75, 2.54] s | 0.52 [0.46, 0.58] | 0.63 [0.57, 0.68] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| ZM | node | 291 | 4.74 [4.21, 5.35] ms | 2.28 [1.92, 2.73] s | 0.66 [0.61, 0.71] | 0.68 [0.60, 0.75] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | AM Main | AM agent-step | AM 88e1ab80d | Mermaid 13 | Pele | BM | ZM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0 | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — (0/144 admitted) | — |
| architecture | 0 | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — (76/144 admitted) | — |
| block | 0 | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (0/279 admitted) | — (0/279 admitted) | — |
| c4 | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (125/126 admitted) | — (125/126 admitted) | — (0/126 admitted) | — (125/126 admitted) | — |
| class | 33 | 5.66 ms | 5.83 ms (×1.03 [0.98, 1.05]) | 7.96 ms (×1.41 [1.33, 1.44]) | 5.77 ms (×1.02 [0.97, 1.05]) | 5.91 ms (×1.04 [0.99, 1.08]) | 1.44 ms (×0.25 [0.23, 0.27]) | 0.54 ms (×0.10 [0.09, 0.10]) | 3.69 ms (×0.65 [0.58, 0.70]) | 4.84 ms (×0.86 [0.79, 0.91]) | 1.03 [0.98, 1.06] |
| cynefin | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (0/27 admitted) | — |
| er | 22 | 6.00 ms | 5.91 ms (×0.98 [0.95, 1.04]) | 8.17 ms (×1.36 [1.31, 1.55]) | 6.05 ms (×1.01 [0.96, 1.07]) | 6.56 ms (×1.09 [1.04, 1.18]) | 1.66 ms (×0.28 [0.25, 0.31]) | 0.61 ms (×0.10 [0.10, 0.11]) | 3.55 ms (×0.59 [0.43, 0.74]) | 4.64 ms (×0.77 [0.62, 0.93]) | 0.98 [0.95, 1.04] |
| eventmodeling | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — (0/126 admitted) | — |
| flowchart | 161 | 7.79 ms | 7.79 ms (×1.00 [0.98, 1.02]) | 11.5 ms (×1.48 [1.43, 1.51]) | 7.86 ms (×1.01 [0.99, 1.03]) | 7.86 ms (×1.01 [0.99, 1.02]) | 1.76 ms (×0.23 [0.21, 0.24]) | 0.70 ms (×0.09 [0.08, 0.09]) | 6.28 ms (×0.81 [0.76, 0.85]) | 6.52 ms (×0.84 [0.79, 0.88]) | 1.00 [0.98, 1.02] |
| gantt | 0 | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (0/99 admitted) | — (99/99 admitted) | — |
| gitgraph | 0 | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (0/333 admitted) | — (333/333 admitted) | — |
| ishikawa | 0 | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (0/9 admitted) | — (0/9 admitted) | — |
| journey | 0 | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (0/9 admitted) | — (9/9 admitted) | — |
| kanban | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (27/27 admitted) | — |
| mindmap | 0 | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (0/135 admitted) | — (135/135 admitted) | — |
| packet | 0 | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (0/36 admitted) | — (36/36 admitted) | — |
| pie | 0 | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (0/18 admitted) | — (18/18 admitted) | — |
| quadrant | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (27/27 admitted) | — |
| radar | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (27/27 admitted) | — |
| railroad | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — (0/126 admitted) | — |
| requirement | 0 | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (0/81 admitted) | — (65/81 admitted) | — |
| sankey | 0 | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — (72/72 admitted) | — |
| sequence | 37 | 4.38 ms | 4.37 ms (×1.00 [0.95, 1.03]) | 6.69 ms (×1.53 [1.44, 1.61]) | 4.50 ms (×1.03 [0.98, 1.06]) | 4.39 ms (×1.00 [0.96, 1.05]) | 1.22 ms (×0.28 [0.27, 0.29]) | 0.38 ms (×0.09 [0.08, 0.09]) | 0.22 ms (×0.05 [0.05, 0.05]) | 0.69 ms (×0.16 [0.15, 0.17]) | 1.00 [0.95, 1.03] |
| state | 35 | 12.2 ms | 12.0 ms (×0.99 [0.94, 1.02]) | 16.8 ms (×1.38 [1.29, 1.45]) | 12.5 ms (×1.03 [0.94, 1.04]) | 12.0 ms (×0.99 [0.94, 1.03]) | 2.19 ms (×0.18 [0.16, 0.20]) | 0.98 ms (×0.08 [0.07, 0.09]) | 8.54 ms (×0.70 [0.63, 0.77]) | 9.90 ms (×0.81 [0.72, 0.92]) | 0.99 [0.94, 1.02] |
| swimlane | 0 | — (189/189 admitted) | — (189/189 admitted) | — (189/189 admitted) | — (189/189 admitted) | — (189/189 admitted) | — (189/189 admitted) | — (180/189 admitted) | — (0/189 admitted) | — (0/189 admitted) | — |
| timeline | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — (126/126 admitted) | — |
| treemap | 0 | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — (0/72 admitted) | — |
| treeview | 0 | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (0/112 admitted) | — (0/112 admitted) | — |
| usecase | 0 | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (0/216 admitted) | — (0/216 admitted) | — |
| venn | 0 | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — (0/72 admitted) | — |
| wardley | 0 | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (0/171 admitted) | — (0/171 admitted) | — |
| xychart | 3 | 5.20 ms | 4.96 ms (×0.95 [0.83, 1.12]) | 7.27 ms (×1.40 [1.12, 1.74]) | 4.79 ms (×0.92 [0.85, 1.11]) | 4.98 ms (×0.96 [0.83, 1.17]) | 1.85 ms (×0.35 [0.26, 0.54]) | 0.43 ms (×0.08 [0.07, 0.10]) | 0.63 ms (×0.12 [0.10, 0.21]) | 0.66 ms (×0.13 [0.10, 0.16]) | 0.95 [0.84, 1.11] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (131/131 admitted) | — (131/131 admitted) | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — (0/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 291 sequences, 2570 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 291 | 5.03 [4.33, 5.58] ms | 2.81 [2.17, 3.64] s | reference | reference | 1.00 [0.98, 1.10] | 1.00 [0.96, 1.03] |
| AM head B | node | 291 | 5.05 [4.49, 5.64] ms | 2.82 [2.15, 3.60] s | 1.00 [0.98, 1.10] | 1.00 [0.96, 1.03] | 1.00 [0.98, 1.10] | 1.00 [0.96, 1.03] |
| AM Main | node | 291 | 8.18 [7.43, 9.07] ms | 3.98 [3.18, 4.96] s | 1.63 [1.59, 1.80] | 1.41 [1.35, 1.48] | 1.00 [0.98, 1.10] | 1.00 [0.96, 1.03] |
| AM agent-step | node | 291 | 5.04 [4.51, 5.64] ms | 2.84 [2.18, 3.62] s | 1.00 [0.98, 1.10] | 1.01 [0.97, 1.04] | 1.00 [0.98, 1.10] | 1.00 [0.96, 1.03] |
| AM 88e1ab80d | node | 291 | 5.14 [4.58, 5.72] ms | 2.83 [2.19, 3.63] s | 1.02 [0.99, 1.12] | 1.01 [0.97, 1.04] | 1.00 [0.98, 1.10] | 1.00 [0.96, 1.03] |
| Mermaid 13 | node | 291 | 0.44 [0.28, 0.44] ms | 0.22 [0.18, 0.28] s | 0.09 [0.06, 0.09] | 0.08 [0.07, 0.09] | 1.00 [0.98, 1.10] | 1.00 [0.96, 1.03] |
| Pele | node | 291 | 0.02 [0.01, 0.02] ms | 0.09 [0.06, 0.13] s | 0.00 [0.00, 0.00] | 0.03 [0.03, 0.04] | 1.00 [0.98, 1.10] | 1.00 [0.96, 1.03] |
| BM | node | 291 | 0.94 [0.59, 1.50] ms | 1.62 [1.28, 2.01] s | 0.19 [0.12, 0.29] | 0.58 [0.52, 0.63] | 1.00 [0.98, 1.10] | 1.00 [0.96, 1.03] |
| ZM | node | 291 | 2.34 [1.61, 2.77] ms | 1.79 [1.43, 2.21] s | 0.47 [0.34, 0.54] | 0.64 [0.55, 0.72] | 1.00 [0.98, 1.10] | 1.00 [0.96, 1.03] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; AM Main 5776 admitted, 0 drift; AM agent-step 5776 admitted, 0 drift; AM 88e1ab80d 5776 admitted, 0 drift; Mermaid 13 5761 admitted, 0 drift; Pele 5621 admitted, 0 drift; BM 2599 admitted, 0 drift; ZM 3961 admitted, 0 drift.

### Pairwise subsets (each peer with both AM head twins)

### Mermaid 13 vs AM head

Common-success subset of Mermaid 13 and the AM head twins only.

**All families, wall** — common-success subset: 644 sequences, 5761 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 6.42 [6.07, 6.84] ms | 6.61 [5.59, 7.90] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] |
| AM head B | node | 644 | 6.43 [6.07, 6.84] ms | 6.63 [5.57, 7.79] s | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] |
| Mermaid 13 | node | 644 | 1.74 [1.66, 1.83] ms | 1.72 [1.35, 2.21] s | 0.27 [0.26, 0.28] | 0.26 [0.20, 0.34] | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | Mermaid 13 | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 10.4 ms | 10.3 ms (×0.99 [0.95, 1.08]) | 2.40 ms (×0.23 [0.20, 0.27]) | 0.99 [0.95, 1.07] |
| architecture | 16 | 18.8 ms | 18.9 ms (×1.01 [0.95, 1.08]) | 2.14 ms (×0.11 [0.10, 0.14]) | 1.01 [0.95, 1.09] |
| block | 31 | 3.15 ms | 3.24 ms (×1.03 [0.95, 1.08]) | 1.05 ms (×0.33 [0.30, 0.36]) | 1.03 [0.95, 1.08] |
| c4 | 14 | 21.6 ms | 21.6 ms (×1.00 [0.90, 1.08]) | 4.26 ms (×0.20 [0.16, 0.24]) | 1.00 [0.90, 1.08] |
| class | 39 | 6.07 ms | 6.21 ms (×1.02 [0.98, 1.05]) | 1.50 ms (×0.25 [0.23, 0.26]) | 1.02 [0.97, 1.05] |
| cynefin | 3 | 2.66 ms | 2.82 ms (×1.06 [0.96, 1.12]) | 1.52 ms (×0.57 [0.44, 0.68]) | 1.06 [0.96, 1.12] |
| er | 26 | 6.50 ms | 6.46 ms (×0.99 [0.96, 1.04]) | 1.73 ms (×0.27 [0.25, 0.29]) | 0.99 [0.96, 1.04] |
| eventmodeling | 14 | 4.02 ms | 4.33 ms (×1.08 [0.99, 1.15]) | 1.30 ms (×0.32 [0.29, 0.36]) | 1.08 [0.99, 1.15] |
| flowchart | 168 | 8.00 ms | 8.02 ms (×1.00 [0.98, 1.02]) | 1.79 ms (×0.22 [0.21, 0.24]) | 1.00 [0.98, 1.02] |
| gantt | 11 | 3.04 ms | 3.07 ms (×1.01 [0.93, 1.06]) | 1.53 ms (×0.50 [0.43, 0.59]) | 1.01 [0.93, 1.06] |
| gitgraph | 37 | 7.76 ms | 7.92 ms (×1.02 [0.98, 1.09]) | 1.43 ms (×0.18 [0.18, 0.20]) | 1.02 [0.98, 1.09] |
| ishikawa | 1 | 4.67 ms | 4.25 ms (×0.91) | 1.73 ms (×0.37) | 0.91 |
| journey | 1 | 8.38 ms | 8.29 ms (×0.99) | 2.08 ms (×0.25) | 0.99 |
| kanban | 3 | 3.58 ms | 3.53 ms (×0.99 [0.90, 1.08]) | 1.38 ms (×0.39 [0.24, 0.56]) | 0.99 [0.90, 1.08] |
| mindmap | 15 | 2.80 ms | 2.73 ms (×0.97 [0.88, 1.09]) | 1.02 ms (×0.36 [0.31, 0.41]) | 0.97 [0.89, 1.08] |
| packet | 4 | 3.16 ms | 3.02 ms (×0.96 [0.88, 1.12]) | 1.09 ms (×0.34 [0.30, 0.44]) | 0.96 [0.87, 1.11] |
| pie | 2 | 3.98 ms | 4.25 ms (×1.07 [0.90, 1.21]) | 1.38 ms (×0.35 [0.25, 0.46]) | 1.07 [0.90, 1.21] |
| quadrant | 3 | 4.06 ms | 4.14 ms (×1.02 [0.93, 1.23]) | 1.75 ms (×0.43 [0.32, 0.55]) | 1.02 [0.93, 1.21] |
| radar | 3 | 4.40 ms | 4.46 ms (×1.01 [0.90, 1.14]) | 1.49 ms (×0.34 [0.27, 0.41]) | 1.01 [0.90, 1.14] |
| railroad | 14 | 3.28 ms | 3.16 ms (×0.97 [0.92, 1.06]) | 1.23 ms (×0.37 [0.35, 0.42]) | 0.97 [0.92, 1.07] |
| requirement | 9 | 4.53 ms | 4.22 ms (×0.93 [0.82, 1.04]) | 1.80 ms (×0.40 [0.34, 0.46]) | 0.93 [0.82, 1.03] |
| sankey | 8 | 4.11 ms | 4.19 ms (×1.02 [0.92, 1.04]) | 1.18 ms (×0.29 [0.26, 0.31]) | 1.02 [0.92, 1.04] |
| sequence | 38 | 4.43 ms | 4.44 ms (×1.00 [0.96, 1.03]) | 1.23 ms (×0.28 [0.26, 0.29]) | 1.00 [0.96, 1.03] |
| state | 37 | 12.4 ms | 12.2 ms (×0.99 [0.94, 1.03]) | 2.23 ms (×0.18 [0.16, 0.20]) | 0.99 [0.94, 1.02] |
| swimlane | 21 | 11.1 ms | 11.0 ms (×0.99 [0.88, 1.05]) | 10.4 ms (×0.93 [0.71, 1.15]) | 0.99 [0.88, 1.05] |
| timeline | 14 | 4.77 ms | 4.67 ms (×0.98 [0.89, 1.05]) | 1.31 ms (×0.28 [0.24, 0.30]) | 0.98 [0.89, 1.04] |
| treemap | 8 | 3.94 ms | 3.91 ms (×0.99 [0.89, 1.11]) | 1.30 ms (×0.33 [0.29, 0.40]) | 0.99 [0.89, 1.10] |
| treeview | 13 | 2.45 ms | 2.43 ms (×0.99 [0.94, 1.05]) | 0.95 ms (×0.39 [0.35, 0.43]) | 0.99 [0.94, 1.05] |
| usecase | 24 | 10.5 ms | 10.7 ms (×1.01 [0.97, 1.08]) | 2.43 ms (×0.23 [0.20, 0.27]) | 1.01 [0.97, 1.08] |
| venn | 8 | 2.83 ms | 2.84 ms (×1.01 [0.90, 1.06]) | 2.61 ms (×0.92 [0.77, 1.12]) | 1.01 [0.90, 1.07] |
| wardley | 19 | 4.02 ms | 3.98 ms (×0.99 [0.95, 1.05]) | 1.29 ms (×0.32 [0.29, 0.36]) | 0.99 [0.95, 1.05] |
| xychart | 8 | 5.59 ms | 5.42 ms (×0.97 [0.87, 1.11]) | 1.78 ms (×0.32 [0.27, 0.39]) | 0.97 [0.87, 1.10] |
| zenuml | 16 | 4.75 ms | 4.79 ms (×1.01 [0.94, 1.08]) | 1.93 ms (×0.41 [0.36, 0.48]) | 1.01 [0.94, 1.08] |

**All families, thread CPU** — common-success subset: 644 sequences, 5761 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 4.16 [3.82, 4.47] ms | 5.40 [4.40, 6.65] s | reference | reference | 1.01 [0.96, 1.03] | 1.01 [0.96, 1.02] |
| AM head B | node | 644 | 4.18 [3.79, 4.49] ms | 5.43 [4.38, 6.55] s | 1.01 [0.96, 1.03] | 1.01 [0.96, 1.02] | 1.01 [0.96, 1.03] | 1.01 [0.96, 1.02] |
| Mermaid 13 | node | 644 | 0.47 [0.32, 0.45] ms | 0.96 [0.60, 1.43] s | 0.11 [0.08, 0.11] | 0.18 [0.12, 0.27] | 1.01 [0.96, 1.03] | 1.01 [0.96, 1.02] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; Mermaid 13 5761 admitted, 0 drift.

### Pele vs AM head

Common-success subset of Pele and the AM head twins only.

**All families, wall** — common-success subset: 627 sequences, 5621 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 627 | 6.44 [6.10, 6.88] ms | 6.46 [5.47, 7.85] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] |
| AM head B | node | 627 | 6.45 [6.08, 6.89] ms | 6.49 [5.43, 7.78] s | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] |
| Pele | node | 627 | 0.57 [0.55, 0.60] ms | 0.46 [0.42, 0.52] s | 0.09 [0.09, 0.09] | 0.07 [0.06, 0.08] | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | Pele | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 10.4 ms | 10.3 ms (×0.99 [0.95, 1.08]) | 0.94 ms (×0.09 [0.08, 0.10]) | 0.99 [0.95, 1.07] |
| architecture | 16 | 18.8 ms | 18.9 ms (×1.01 [0.95, 1.08]) | 0.52 ms (×0.03 [0.02, 0.03]) | 1.01 [0.95, 1.09] |
| block | 31 | 3.15 ms | 3.24 ms (×1.03 [0.95, 1.08]) | 0.36 ms (×0.12 [0.11, 0.12]) | 1.03 [0.95, 1.08] |
| c4 | 14 | 21.6 ms | 21.6 ms (×1.00 [0.90, 1.08]) | 0.80 ms (×0.04 [0.03, 0.05]) | 1.00 [0.90, 1.08] |
| class | 39 | 6.07 ms | 6.21 ms (×1.02 [0.98, 1.05]) | 0.57 ms (×0.09 [0.09, 0.10]) | 1.02 [0.97, 1.05] |
| cynefin | 3 | 2.66 ms | 2.82 ms (×1.06 [0.96, 1.12]) | 0.47 ms (×0.18 [0.16, 0.19]) | 1.06 [0.96, 1.12] |
| er | 26 | 6.50 ms | 6.46 ms (×0.99 [0.96, 1.04]) | 0.64 ms (×0.10 [0.09, 0.11]) | 0.99 [0.96, 1.04] |
| eventmodeling | 14 | 4.02 ms | 4.33 ms (×1.08 [0.99, 1.15]) | 0.36 ms (×0.09 [0.08, 0.10]) | 1.08 [0.99, 1.15] |
| flowchart | 168 | 8.00 ms | 8.02 ms (×1.00 [0.98, 1.02]) | 0.71 ms (×0.09 [0.08, 0.09]) | 1.00 [0.98, 1.02] |
| gantt | 11 | 3.04 ms | 3.07 ms (×1.01 [0.93, 1.06]) | 0.49 ms (×0.16 [0.14, 0.19]) | 1.01 [0.93, 1.06] |
| gitgraph | 37 | 7.76 ms | 7.92 ms (×1.02 [0.98, 1.09]) | 0.50 ms (×0.06 [0.06, 0.07]) | 1.02 [0.98, 1.09] |
| ishikawa | 1 | 4.67 ms | 4.25 ms (×0.91) | 0.37 ms (×0.08) | 0.91 |
| journey | 1 | 8.38 ms | 8.29 ms (×0.99) | 0.36 ms (×0.04) | 0.99 |
| kanban | 3 | 3.58 ms | 3.53 ms (×0.99 [0.90, 1.08]) | 0.32 ms (×0.09 [0.07, 0.11]) | 0.99 [0.90, 1.08] |
| mindmap | 15 | 2.80 ms | 2.73 ms (×0.97 [0.88, 1.09]) | 0.26 ms (×0.09 [0.08, 0.11]) | 0.97 [0.89, 1.08] |
| packet | 4 | 3.16 ms | 3.02 ms (×0.96 [0.88, 1.12]) | 0.31 ms (×0.10 [0.08, 0.12]) | 0.96 [0.87, 1.11] |
| pie | 2 | 3.98 ms | 4.25 ms (×1.07 [0.90, 1.21]) | 0.39 ms (×0.10 [0.09, 0.11]) | 1.07 [0.90, 1.21] |
| quadrant | 3 | 4.06 ms | 4.14 ms (×1.02 [0.93, 1.23]) | 0.42 ms (×0.10 [0.08, 0.14]) | 1.02 [0.93, 1.21] |
| radar | 3 | 4.40 ms | 4.46 ms (×1.01 [0.90, 1.14]) | 0.46 ms (×0.10 [0.09, 0.12]) | 1.01 [0.90, 1.14] |
| railroad | 14 | 3.28 ms | 3.16 ms (×0.97 [0.92, 1.06]) | 0.44 ms (×0.14 [0.13, 0.15]) | 0.97 [0.92, 1.07] |
| requirement | 9 | 4.53 ms | 4.22 ms (×0.93 [0.82, 1.04]) | 0.63 ms (×0.14 [0.12, 0.16]) | 0.93 [0.82, 1.03] |
| sankey | 8 | 4.11 ms | 4.19 ms (×1.02 [0.92, 1.04]) | 0.47 ms (×0.11 [0.10, 0.14]) | 1.02 [0.92, 1.04] |
| sequence | 38 | 4.43 ms | 4.44 ms (×1.00 [0.96, 1.03]) | 0.38 ms (×0.09 [0.08, 0.09]) | 1.00 [0.96, 1.03] |
| state | 37 | 12.4 ms | 12.2 ms (×0.99 [0.94, 1.03]) | 0.99 ms (×0.08 [0.07, 0.09]) | 0.99 [0.94, 1.02] |
| swimlane | 20 | 10.1 ms | 10.1 ms (×0.99 [0.89, 1.06]) | 1.00 ms (×0.10 [0.08, 0.11]) | 0.99 [0.89, 1.06] |
| timeline | 14 | 4.77 ms | 4.67 ms (×0.98 [0.89, 1.05]) | 0.35 ms (×0.07 [0.06, 0.08]) | 0.98 [0.89, 1.04] |
| treemap | 8 | 3.94 ms | 3.91 ms (×0.99 [0.89, 1.11]) | 0.43 ms (×0.11 [0.10, 0.12]) | 0.99 [0.89, 1.10] |
| treeview | 13 | 2.45 ms | 2.43 ms (×0.99 [0.94, 1.05]) | 0.30 ms (×0.12 [0.11, 0.13]) | 0.99 [0.94, 1.05] |
| usecase | 24 | 10.5 ms | 10.7 ms (×1.01 [0.97, 1.08]) | 0.88 ms (×0.08 [0.07, 0.10]) | 1.01 [0.97, 1.08] |
| venn | 8 | 2.83 ms | 2.84 ms (×1.01 [0.90, 1.06]) | 0.71 ms (×0.25 [0.19, 0.33]) | 1.01 [0.90, 1.07] |
| wardley | 19 | 4.02 ms | 3.98 ms (×0.99 [0.95, 1.05]) | 0.41 ms (×0.10 [0.09, 0.11]) | 0.99 [0.95, 1.05] |
| xychart | 8 | 5.59 ms | 5.42 ms (×0.97 [0.87, 1.11]) | 0.42 ms (×0.08 [0.07, 0.09]) | 0.97 [0.87, 1.10] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 627 sequences, 5621 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 627 | 4.18 [3.83, 4.52] ms | 5.29 [4.32, 6.63] s | reference | reference | 1.00 [0.96, 1.03] | 1.01 [0.97, 1.02] |
| AM head B | node | 627 | 4.20 [3.81, 4.53] ms | 5.32 [4.29, 6.58] s | 1.00 [0.96, 1.03] | 1.01 [0.97, 1.02] | 1.00 [0.96, 1.03] | 1.01 [0.97, 1.02] |
| Pele | node | 627 | 0.02 [0.01, 0.02] ms | 0.14 [0.11, 0.18] s | 0.00 [0.00, 0.00] | 0.03 [0.02, 0.03] | 1.00 [0.96, 1.03] | 1.01 [0.97, 1.02] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; Pele 5621 admitted, 0 drift.

### BM vs AM head

Common-success subset of BM and the AM head twins only.

**All families, wall** — common-success subset: 292 sequences, 2599 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 292 | 7.20 [6.65, 7.90] ms | 3.38 [2.72, 4.18] s | reference | reference | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| AM head B | node | 292 | 7.20 [6.62, 7.84] ms | 3.38 [2.70, 4.13] s | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| BM | node | 292 | 3.77 [3.26, 4.36] ms | 2.11 [1.76, 2.49] s | 0.52 [0.46, 0.58] | 0.62 [0.57, 0.68] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | BM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0 | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — |
| architecture | 0 | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — |
| block | 0 | — (279/279 admitted) | — (279/279 admitted) | — (0/279 admitted) | — |
| c4 | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| class | 33 | 5.69 ms | 5.87 ms (×1.03 [0.98, 1.05]) | 3.70 ms (×0.65 [0.58, 0.71]) | 1.03 [0.97, 1.05] |
| cynefin | 0 | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — |
| er | 22 | 6.17 ms | 6.08 ms (×0.99 [0.95, 1.04]) | 4.03 ms (×0.65 [0.58, 0.74]) | 0.99 [0.95, 1.04] |
| eventmodeling | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| flowchart | 161 | 7.79 ms | 7.79 ms (×1.00 [0.98, 1.02]) | 6.28 ms (×0.81 [0.76, 0.86]) | 1.00 [0.98, 1.02] |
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
| sequence | 37 | 4.38 ms | 4.37 ms (×1.00 [0.95, 1.03]) | 0.22 ms (×0.05 [0.05, 0.05]) | 1.00 [0.95, 1.03] |
| state | 35 | 12.2 ms | 12.0 ms (×0.99 [0.94, 1.02]) | 8.54 ms (×0.70 [0.63, 0.77]) | 0.99 [0.93, 1.02] |
| swimlane | 0 | — (189/189 admitted) | — (189/189 admitted) | — (0/189 admitted) | — |
| timeline | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| treemap | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| treeview | 0 | — (112/112 admitted) | — (112/112 admitted) | — (0/112 admitted) | — |
| usecase | 0 | — (216/216 admitted) | — (216/216 admitted) | — (0/216 admitted) | — |
| venn | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| wardley | 0 | — (171/171 admitted) | — (171/171 admitted) | — (0/171 admitted) | — |
| xychart | 4 | 5.07 ms | 4.98 ms (×0.98 [0.85, 1.11]) | 0.60 ms (×0.12 [0.10, 0.18]) | 0.98 [0.86, 1.11] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 292 sequences, 2599 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 292 | 5.03 [4.52, 5.57] ms | 2.82 [2.17, 3.58] s | reference | reference | 1.00 [0.98, 1.03] | 1.00 [0.96, 1.03] |
| AM head B | node | 292 | 5.06 [4.55, 5.59] ms | 2.83 [2.17, 3.55] s | 1.00 [0.98, 1.03] | 1.00 [0.96, 1.02] | 1.00 [0.98, 1.03] | 1.00 [0.96, 1.03] |
| BM | node | 292 | 1.02 [0.64, 1.54] ms | 1.62 [1.29, 1.96] s | 0.20 [0.13, 0.30] | 0.58 [0.52, 0.63] | 1.00 [0.98, 1.03] | 1.00 [0.96, 1.03] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; BM 2599 admitted, 0 drift.

### ZM vs AM head

Common-success subset of ZM and the AM head twins only.

**All families, wall** — common-success subset: 454 sequences, 3961 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 454 | 7.11 [6.64, 7.66] ms | 5.38 [4.37, 6.96] s | reference | reference | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| AM head B | node | 454 | 7.10 [6.62, 7.63] ms | 5.40 [4.35, 6.80] s | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |
| ZM | node | 454 | 2.95 [2.65, 3.29] ms | 2.77 [2.33, 3.30] s | 0.41 [0.38, 0.45] | 0.52 [0.45, 0.58] | 1.00 [0.98, 1.01] | 1.00 [0.96, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | ZM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0 | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — |
| architecture | 16 | 19.9 ms | 19.7 ms (×0.99 [0.93, 1.09]) | 1.00 ms (×0.05 [0.04, 0.06]) | 0.99 [0.93, 1.10] |
| block | 0 | — (279/279 admitted) | — (279/279 admitted) | — (0/279 admitted) | — |
| c4 | 14 | 21.6 ms | 21.6 ms (×1.00 [0.90, 1.08]) | 3.38 ms (×0.16 [0.13, 0.19]) | 1.00 [0.90, 1.08] |
| class | 39 | 6.12 ms | 6.29 ms (×1.03 [0.98, 1.05]) | 5.04 ms (×0.82 [0.76, 0.87]) | 1.03 [0.98, 1.05] |
| cynefin | 0 | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — |
| er | 26 | 6.36 ms | 6.30 ms (×0.99 [0.96, 1.04]) | 4.94 ms (×0.78 [0.65, 0.91]) | 0.99 [0.96, 1.04] |
| eventmodeling | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| flowchart | 167 | 7.98 ms | 7.98 ms (×1.00 [0.98, 1.02]) | 6.64 ms (×0.83 [0.78, 0.87]) | 1.00 [0.98, 1.02] |
| gantt | 11 | 3.04 ms | 3.07 ms (×1.01 [0.93, 1.06]) | 0.73 ms (×0.24 [0.19, 0.30]) | 1.01 [0.93, 1.06] |
| gitgraph | 37 | 7.76 ms | 7.92 ms (×1.02 [0.98, 1.09]) | 0.85 ms (×0.11 [0.10, 0.12]) | 1.02 [0.98, 1.09] |
| ishikawa | 0 | — (9/9 admitted) | — (9/9 admitted) | — (0/9 admitted) | — |
| journey | 1 | 8.38 ms | 8.29 ms (×0.99) | 0.84 ms (×0.10) | 0.99 |
| kanban | 3 | 3.58 ms | 3.53 ms (×0.99 [0.90, 1.08]) | 0.99 ms (×0.28 [0.23, 0.32]) | 0.99 [0.90, 1.08] |
| mindmap | 15 | 2.80 ms | 2.73 ms (×0.97 [0.88, 1.09]) | 0.68 ms (×0.24 [0.20, 0.30]) | 0.97 [0.89, 1.08] |
| packet | 4 | 3.16 ms | 3.02 ms (×0.96 [0.88, 1.12]) | 0.51 ms (×0.16 [0.14, 0.20]) | 0.96 [0.87, 1.11] |
| pie | 2 | 3.98 ms | 4.25 ms (×1.07 [0.90, 1.21]) | 0.75 ms (×0.19 [0.15, 0.22]) | 1.07 [0.90, 1.21] |
| quadrant | 3 | 4.06 ms | 4.14 ms (×1.02 [0.93, 1.23]) | 0.66 ms (×0.16 [0.14, 0.19]) | 1.02 [0.93, 1.21] |
| radar | 3 | 4.40 ms | 4.46 ms (×1.01 [0.90, 1.14]) | 0.69 ms (×0.16 [0.14, 0.19]) | 1.01 [0.90, 1.14] |
| railroad | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| requirement | 9 | 4.58 ms | 4.22 ms (×0.92 [0.82, 1.03]) | 4.37 ms (×0.95 [0.84, 1.08]) | 0.92 [0.82, 1.03] |
| sankey | 8 | 4.11 ms | 4.19 ms (×1.02 [0.92, 1.04]) | 0.79 ms (×0.19 [0.17, 0.21]) | 1.02 [0.92, 1.04] |
| sequence | 38 | 4.43 ms | 4.44 ms (×1.00 [0.96, 1.03]) | 0.70 ms (×0.16 [0.15, 0.16]) | 1.00 [0.96, 1.03] |
| state | 37 | 12.4 ms | 12.2 ms (×0.99 [0.94, 1.03]) | 9.90 ms (×0.80 [0.71, 0.90]) | 0.99 [0.94, 1.02] |
| swimlane | 0 | — (189/189 admitted) | — (189/189 admitted) | — (0/189 admitted) | — |
| timeline | 14 | 4.77 ms | 4.67 ms (×0.98 [0.89, 1.05]) | 0.68 ms (×0.14 [0.12, 0.15]) | 0.98 [0.89, 1.04] |
| treemap | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| treeview | 0 | — (112/112 admitted) | — (112/112 admitted) | — (0/112 admitted) | — |
| usecase | 0 | — (216/216 admitted) | — (216/216 admitted) | — (0/216 admitted) | — |
| venn | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| wardley | 0 | — (171/171 admitted) | — (171/171 admitted) | — (0/171 admitted) | — |
| xychart | 7 | 5.73 ms | 5.47 ms (×0.95 [0.85, 1.12]) | 0.66 ms (×0.11 [0.10, 0.13]) | 0.95 [0.86, 1.12] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 454 sequences, 3961 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 454 | 4.85 [4.31, 5.25] ms | 4.50 [3.52, 6.05] s | reference | reference | 1.00 [0.97, 1.06] | 1.01 [0.96, 1.02] |
| AM head B | node | 454 | 4.84 [4.39, 5.27] ms | 4.53 [3.51, 5.90] s | 1.00 [0.97, 1.07] | 1.01 [0.96, 1.02] | 1.00 [0.97, 1.06] | 1.01 [0.96, 1.02] |
| ZM | node | 454 | 1.02 [0.54, 1.01] ms | 2.13 [1.69, 2.62] s | 0.21 [0.12, 0.20] | 0.47 [0.40, 0.54] | 1.00 [0.97, 1.06] | 1.01 [0.96, 1.02] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; ZM 3961 admitted, 0 drift.

### AM Main vs AM head

Agentic Mermaid only: head twins and Main.

**All families, wall** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 6.42 [6.06, 6.84] ms | 6.61 [5.57, 8.02] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.96, 1.02] |
| AM head B | node | 644 | 6.43 [6.05, 6.84] ms | 6.63 [5.56, 7.93] s | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.96, 1.02] |
| AM Main | node | 644 | 9.20 [8.67, 9.72] ms | 8.77 [7.60, 10.2] s | 1.43 [1.41, 1.45] | 1.33 [1.25, 1.38] | 1.00 [0.99, 1.01] | 1.00 [0.96, 1.02] |
| AM agent-step | node | 644 | 6.45 [6.07, 6.87] ms | 6.63 [5.59, 7.97] s | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.96, 1.02] |
| AM 88e1ab80d | node | 644 | 6.46 [6.09, 6.88] ms | 6.59 [5.59, 7.94] s | 1.01 [0.99, 1.02] | 1.00 [0.97, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.96, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | AM Main | AM agent-step | AM 88e1ab80d | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 10.4 ms | 10.3 ms (×0.99 [0.95, 1.07]) | 14.1 ms (×1.36 [1.28, 1.44]) | 10.6 ms (×1.01 [0.97, 1.10]) | 10.5 ms (×1.01 [0.97, 1.08]) | 0.99 [0.95, 1.08] |
| architecture | 16 | 18.8 ms | 18.9 ms (×1.01 [0.95, 1.08]) | 22.1 ms (×1.18 [1.10, 1.26]) | 18.8 ms (×1.00 [0.94, 1.06]) | 18.4 ms (×0.98 [0.94, 1.07]) | 1.01 [0.94, 1.08] |
| block | 31 | 3.15 ms | 3.24 ms (×1.03 [0.95, 1.08]) | 5.07 ms (×1.61 [1.46, 1.70]) | 3.14 ms (×1.00 [0.92, 1.05]) | 3.16 ms (×1.00 [0.94, 1.07]) | 1.03 [0.95, 1.07] |
| c4 | 14 | 21.8 ms | 21.5 ms (×0.98 [0.89, 1.07]) | 26.9 ms (×1.23 [1.11, 1.40]) | 20.9 ms (×0.96 [0.91, 1.07]) | 21.1 ms (×0.97 [0.89, 1.06]) | 0.98 [0.89, 1.07] |
| class | 39 | 6.12 ms | 6.29 ms (×1.03 [0.98, 1.05]) | 8.42 ms (×1.37 [1.30, 1.41]) | 6.20 ms (×1.01 [0.97, 1.04]) | 6.33 ms (×1.03 [0.99, 1.06]) | 1.03 [0.98, 1.05] |
| cynefin | 3 | 2.66 ms | 2.82 ms (×1.06 [0.96, 1.12]) | 4.32 ms (×1.62 [1.37, 1.85]) | 2.82 ms (×1.06 [0.94, 1.16]) | 2.88 ms (×1.08 [0.98, 1.14]) | 1.06 [0.96, 1.12] |
| er | 26 | 6.50 ms | 6.46 ms (×0.99 [0.96, 1.04]) | 8.74 ms (×1.34 [1.29, 1.50]) | 6.61 ms (×1.02 [0.97, 1.09]) | 7.11 ms (×1.09 [1.04, 1.15]) | 0.99 [0.96, 1.04] |
| eventmodeling | 14 | 4.02 ms | 4.33 ms (×1.08 [0.99, 1.15]) | 6.27 ms (×1.56 [1.40, 1.62]) | 4.22 ms (×1.05 [0.98, 1.12]) | 4.12 ms (×1.03 [0.96, 1.09]) | 1.08 [0.99, 1.15] |
| flowchart | 168 | 8.00 ms | 8.02 ms (×1.00 [0.98, 1.02]) | 11.7 ms (×1.47 [1.43, 1.50]) | 8.08 ms (×1.01 [0.99, 1.03]) | 8.08 ms (×1.01 [0.99, 1.02]) | 1.00 [0.98, 1.02] |
| gantt | 11 | 3.04 ms | 3.07 ms (×1.01 [0.93, 1.06]) | 4.36 ms (×1.43 [1.29, 1.56]) | 3.07 ms (×1.01 [0.95, 1.05]) | 3.13 ms (×1.03 [0.97, 1.13]) | 1.01 [0.93, 1.06] |
| gitgraph | 37 | 7.76 ms | 7.92 ms (×1.02 [0.98, 1.09]) | 10.1 ms (×1.30 [1.26, 1.40]) | 7.70 ms (×0.99 [0.95, 1.05]) | 7.80 ms (×1.01 [0.96, 1.06]) | 1.02 [0.98, 1.09] |
| ishikawa | 1 | 4.67 ms | 4.25 ms (×0.91) | 7.53 ms (×1.61) | 4.49 ms (×0.96) | 4.51 ms (×0.97) | 0.91 |
| journey | 1 | 8.38 ms | 8.29 ms (×0.99) | 12.0 ms (×1.43) | 8.02 ms (×0.96) | 9.02 ms (×1.08) | 0.99 |
| kanban | 3 | 3.58 ms | 3.53 ms (×0.99 [0.90, 1.07]) | 4.59 ms (×1.28 [1.09, 1.44]) | 3.55 ms (×0.99 [0.88, 1.06]) | 3.61 ms (×1.01 [0.94, 1.09]) | 0.99 [0.90, 1.07] |
| mindmap | 15 | 2.80 ms | 2.73 ms (×0.97 [0.88, 1.09]) | 4.25 ms (×1.52 [1.32, 1.72]) | 2.76 ms (×0.99 [0.89, 1.09]) | 2.78 ms (×0.99 [0.91, 1.12]) | 0.97 [0.89, 1.08] |
| packet | 4 | 3.16 ms | 3.02 ms (×0.96 [0.87, 1.12]) | 4.40 ms (×1.39 [1.18, 1.79]) | 3.15 ms (×1.00 [0.90, 1.11]) | 3.00 ms (×0.95 [0.88, 1.06]) | 0.96 [0.88, 1.11] |
| pie | 2 | 3.98 ms | 4.25 ms (×1.07 [0.90, 1.21]) | 5.57 ms (×1.40 [1.13, 1.97]) | 4.15 ms (×1.04 [0.89, 1.16]) | 4.20 ms (×1.06 [0.84, 1.16]) | 1.07 [0.90, 1.21] |
| quadrant | 3 | 4.06 ms | 4.14 ms (×1.02 [0.93, 1.22]) | 5.68 ms (×1.40 [1.31, 1.58]) | 4.31 ms (×1.06 [0.98, 1.20]) | 4.22 ms (×1.04 [0.95, 1.14]) | 1.02 [0.92, 1.22] |
| radar | 3 | 4.40 ms | 4.46 ms (×1.01 [0.90, 1.14]) | 6.32 ms (×1.44 [1.26, 1.57]) | 4.52 ms (×1.03 [0.90, 1.22]) | 4.30 ms (×0.98 [0.89, 1.07]) | 1.01 [0.90, 1.14] |
| railroad | 14 | 3.28 ms | 3.16 ms (×0.97 [0.92, 1.06]) | 5.01 ms (×1.53 [1.46, 1.66]) | 3.20 ms (×0.98 [0.94, 1.07]) | 3.43 ms (×1.05 [0.99, 1.13]) | 0.97 [0.92, 1.07] |
| requirement | 9 | 4.53 ms | 4.22 ms (×0.93 [0.82, 1.04]) | 6.19 ms (×1.37 [1.18, 1.52]) | 4.26 ms (×0.94 [0.86, 1.10]) | 4.39 ms (×0.97 [0.87, 1.08]) | 0.93 [0.82, 1.04] |
| sankey | 8 | 4.11 ms | 4.19 ms (×1.02 [0.92, 1.04]) | 6.10 ms (×1.48 [1.32, 1.61]) | 4.20 ms (×1.02 [0.94, 1.12]) | 4.14 ms (×1.01 [0.92, 1.09]) | 1.02 [0.92, 1.04] |
| sequence | 38 | 4.43 ms | 4.44 ms (×1.00 [0.96, 1.03]) | 6.75 ms (×1.52 [1.44, 1.60]) | 4.57 ms (×1.03 [0.98, 1.06]) | 4.44 ms (×1.00 [0.96, 1.05]) | 1.00 [0.96, 1.03] |
| state | 37 | 12.4 ms | 12.2 ms (×0.99 [0.94, 1.02]) | 16.9 ms (×1.37 [1.29, 1.43]) | 12.6 ms (×1.02 [0.94, 1.04]) | 12.2 ms (×0.99 [0.94, 1.03]) | 0.99 [0.94, 1.02] |
| swimlane | 21 | 11.1 ms | 11.0 ms (×0.99 [0.88, 1.05]) | 17.5 ms (×1.58 [1.40, 1.72]) | 10.8 ms (×0.97 [0.87, 1.02]) | 10.3 ms (×0.93 [0.85, 1.01]) | 0.99 [0.88, 1.05] |
| timeline | 14 | 4.77 ms | 4.67 ms (×0.98 [0.89, 1.05]) | 6.80 ms (×1.43 [1.23, 1.51]) | 4.91 ms (×1.03 [0.92, 1.09]) | 4.61 ms (×0.97 [0.88, 1.06]) | 0.98 [0.89, 1.05] |
| treemap | 8 | 3.94 ms | 3.91 ms (×0.99 [0.89, 1.10]) | 5.51 ms (×1.40 [1.26, 1.51]) | 3.86 ms (×0.98 [0.89, 1.07]) | 3.92 ms (×1.00 [0.89, 1.11]) | 0.99 [0.90, 1.10] |
| treeview | 13 | 2.45 ms | 2.43 ms (×0.99 [0.94, 1.06]) | 3.63 ms (×1.48 [1.35, 1.57]) | 2.40 ms (×0.98 [0.93, 1.05]) | 2.55 ms (×1.04 [0.99, 1.09]) | 0.99 [0.93, 1.05] |
| usecase | 24 | 10.5 ms | 10.7 ms (×1.01 [0.97, 1.08]) | 14.9 ms (×1.41 [1.34, 1.51]) | 10.7 ms (×1.01 [0.98, 1.10]) | 10.9 ms (×1.03 [0.99, 1.09]) | 1.01 [0.97, 1.08] |
| venn | 8 | 2.83 ms | 2.84 ms (×1.01 [0.90, 1.06]) | 3.78 ms (×1.34 [1.17, 1.44]) | 2.83 ms (×1.00 [0.91, 1.06]) | 2.77 ms (×0.98 [0.89, 1.04]) | 1.01 [0.90, 1.07] |
| wardley | 19 | 4.02 ms | 3.98 ms (×0.99 [0.95, 1.05]) | 6.02 ms (×1.50 [1.44, 1.62]) | 3.93 ms (×0.98 [0.94, 1.04]) | 3.94 ms (×0.98 [0.94, 1.06]) | 0.99 [0.95, 1.05] |
| xychart | 8 | 5.59 ms | 5.42 ms (×0.97 [0.86, 1.11]) | 7.35 ms (×1.32 [1.16, 1.51]) | 5.53 ms (×0.99 [0.91, 1.16]) | 5.36 ms (×0.96 [0.87, 1.10]) | 0.97 [0.86, 1.10] |
| zenuml | 16 | 4.75 ms | 4.79 ms (×1.01 [0.94, 1.08]) | 7.08 ms (×1.49 [1.36, 1.61]) | 4.74 ms (×1.00 [0.92, 1.06]) | 4.64 ms (×0.98 [0.91, 1.05]) | 1.01 [0.94, 1.08] |

**All families, thread CPU** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 4.16 [3.80, 4.46] ms | 5.40 [4.37, 6.78] s | reference | reference | 1.00 [0.96, 1.03] | 1.01 [0.96, 1.02] |
| AM head B | node | 644 | 4.18 [3.78, 4.48] ms | 5.43 [4.38, 6.70] s | 1.00 [0.96, 1.03] | 1.01 [0.96, 1.02] | 1.00 [0.96, 1.03] | 1.01 [0.96, 1.02] |
| AM Main | node | 644 | 6.87 [6.37, 7.32] ms | 7.49 [6.34, 8.90] s | 1.65 [1.62, 1.70] | 1.39 [1.29, 1.46] | 1.00 [0.96, 1.03] | 1.01 [0.96, 1.02] |
| AM agent-step | node | 644 | 4.14 [3.76, 4.46] ms | 5.43 [4.40, 6.73] s | 0.99 [0.96, 1.02] | 1.00 [0.97, 1.03] | 1.00 [0.96, 1.03] | 1.01 [0.96, 1.02] |
| AM 88e1ab80d | node | 644 | 4.19 [3.78, 4.50] ms | 5.40 [4.40, 6.69] s | 1.01 [0.97, 1.03] | 1.00 [0.97, 1.02] | 1.00 [0.96, 1.03] | 1.01 [0.96, 1.02] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; AM Main 5776 admitted, 0 drift; AM agent-step 5776 admitted, 0 drift; AM 88e1ab80d 5776 admitted, 0 drift.

### AM head under Bun (own boundary)

The Bun twins carry their own A/A; Node head rows are listed for reference with ratios against Bun head A.

**All families, wall** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A (Bun) | bun | 644 | 7.39 [7.03, 7.87] ms | 6.89 [6.12, 8.05] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.02] |
| AM head B (Bun) | bun | 644 | 7.43 [7.04, 7.88] ms | 6.91 [6.14, 8.07] s | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.02] |
| AM head A | node | 644 | 6.42 [6.07, 6.85] ms | 6.61 [5.63, 8.13] s | 0.87 [0.85, 0.88] | 0.96 [0.91, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.02] |
| AM head B | node | 644 | 6.43 [6.07, 6.85] ms | 6.63 [5.61, 8.01] s | 0.87 [0.85, 0.88] | 0.96 [0.90, 1.00] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A (Bun) | AM head B (Bun) | AM head A | AM head B | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 13.9 ms | 14.7 ms (×1.06 [0.94, 1.12]) | 10.4 ms (×0.75 [0.66, 0.80]) | 10.3 ms (×0.74 [0.66, 0.82]) | 1.06 [0.95, 1.12] |
| architecture | 16 | 21.6 ms | 21.7 ms (×1.00 [0.92, 1.06]) | 18.8 ms (×0.87 [0.77, 0.96]) | 18.9 ms (×0.88 [0.77, 0.98]) | 1.00 [0.91, 1.06] |
| block | 31 | 3.82 ms | 3.84 ms (×1.01 [0.95, 1.08]) | 3.15 ms (×0.83 [0.79, 0.90]) | 3.24 ms (×0.85 [0.80, 0.91]) | 1.01 [0.94, 1.08] |
| c4 | 14 | 23.8 ms | 23.4 ms (×0.98 [0.91, 1.07]) | 21.8 ms (×0.92 [0.80, 1.05]) | 21.5 ms (×0.90 [0.78, 1.01]) | 0.98 [0.91, 1.07] |
| class | 39 | 6.94 ms | 7.05 ms (×1.02 [0.98, 1.06]) | 6.12 ms (×0.88 [0.85, 0.92]) | 6.29 ms (×0.91 [0.86, 0.93]) | 1.02 [0.98, 1.06] |
| cynefin | 3 | 3.23 ms | 3.16 ms (×0.98 [0.82, 1.20]) | 2.66 ms (×0.82 [0.71, 0.95]) | 2.82 ms (×0.87 [0.75, 0.97]) | 0.98 [0.82, 1.20] |
| er | 26 | 7.64 ms | 7.69 ms (×1.01 [0.95, 1.07]) | 6.50 ms (×0.85 [0.79, 0.89]) | 6.46 ms (×0.85 [0.79, 0.89]) | 1.01 [0.95, 1.07] |
| eventmodeling | 14 | 5.31 ms | 5.19 ms (×0.98 [0.90, 1.11]) | 4.02 ms (×0.76 [0.70, 0.82]) | 4.33 ms (×0.81 [0.73, 0.89]) | 0.98 [0.90, 1.11] |
| flowchart | 168 | 9.25 ms | 9.32 ms (×1.01 [0.97, 1.02]) | 8.00 ms (×0.87 [0.83, 0.89]) | 8.02 ms (×0.87 [0.83, 0.89]) | 1.01 [0.97, 1.02] |
| gantt | 11 | 3.60 ms | 3.64 ms (×1.01 [0.92, 1.14]) | 3.04 ms (×0.85 [0.76, 0.95]) | 3.07 ms (×0.85 [0.75, 0.94]) | 1.01 [0.91, 1.15] |
| gitgraph | 37 | 8.34 ms | 8.21 ms (×0.98 [0.93, 1.02]) | 7.76 ms (×0.93 [0.87, 0.98]) | 7.92 ms (×0.95 [0.89, 1.01]) | 0.98 [0.93, 1.02] |
| ishikawa | 1 | 4.49 ms | 4.83 ms (×1.08) | 4.67 ms (×1.04) | 4.25 ms (×0.95) | 1.08 |
| journey | 1 | 8.90 ms | 8.71 ms (×0.98) | 8.38 ms (×0.94) | 8.29 ms (×0.93) | 0.98 |
| kanban | 3 | 3.97 ms | 4.11 ms (×1.04 [0.82, 1.20]) | 3.58 ms (×0.90 [0.76, 1.09]) | 3.53 ms (×0.89 [0.73, 1.05]) | 1.04 [0.82, 1.20] |
| mindmap | 15 | 3.32 ms | 3.27 ms (×0.99 [0.89, 1.16]) | 2.80 ms (×0.85 [0.75, 0.97]) | 2.73 ms (×0.82 [0.74, 0.93]) | 0.99 [0.89, 1.16] |
| packet | 4 | 3.38 ms | 3.42 ms (×1.01 [0.81, 1.19]) | 3.16 ms (×0.94 [0.78, 1.09]) | 3.02 ms (×0.89 [0.74, 1.11]) | 1.01 [0.81, 1.18] |
| pie | 2 | 4.83 ms | 4.56 ms (×0.94 [0.83, 1.17]) | 3.98 ms (×0.82 [0.69, 1.04]) | 4.25 ms (×0.88 [0.67, 1.15]) | 0.94 [0.83, 1.17] |
| quadrant | 3 | 4.56 ms | 4.92 ms (×1.08 [0.84, 1.26]) | 4.06 ms (×0.89 [0.70, 0.98]) | 4.14 ms (×0.91 [0.70, 1.11]) | 1.08 [0.84, 1.27] |
| radar | 3 | 5.18 ms | 5.27 ms (×1.02 [0.83, 1.15]) | 4.40 ms (×0.85 [0.74, 0.96]) | 4.46 ms (×0.86 [0.76, 0.97]) | 1.02 [0.84, 1.15] |
| railroad | 14 | 3.77 ms | 3.63 ms (×0.96 [0.86, 1.04]) | 3.28 ms (×0.87 [0.80, 0.94]) | 3.16 ms (×0.84 [0.78, 0.93]) | 0.96 [0.85, 1.05] |
| requirement | 9 | 4.83 ms | 4.75 ms (×0.98 [0.90, 1.09]) | 4.53 ms (×0.94 [0.83, 1.06]) | 4.22 ms (×0.87 [0.79, 0.94]) | 0.98 [0.90, 1.09] |
| sankey | 8 | 4.82 ms | 5.04 ms (×1.05 [0.94, 1.10]) | 4.11 ms (×0.85 [0.81, 0.93]) | 4.19 ms (×0.87 [0.80, 0.90]) | 1.05 [0.94, 1.10] |
| sequence | 38 | 5.05 ms | 4.94 ms (×0.98 [0.93, 1.02]) | 4.43 ms (×0.88 [0.84, 0.93]) | 4.44 ms (×0.88 [0.83, 0.92]) | 0.98 [0.93, 1.02] |
| state | 37 | 13.9 ms | 14.2 ms (×1.02 [0.98, 1.08]) | 12.4 ms (×0.89 [0.84, 0.95]) | 12.2 ms (×0.88 [0.82, 0.93]) | 1.02 [0.98, 1.08] |
| swimlane | 21 | 11.0 ms | 11.2 ms (×1.02 [0.94, 1.06]) | 11.1 ms (×1.01 [0.93, 1.10]) | 11.0 ms (×1.00 [0.89, 1.08]) | 1.02 [0.94, 1.06] |
| timeline | 14 | 5.26 ms | 5.19 ms (×0.99 [0.90, 1.08]) | 4.77 ms (×0.91 [0.83, 1.01]) | 4.67 ms (×0.89 [0.82, 0.96]) | 0.99 [0.90, 1.09] |
| treemap | 8 | 4.67 ms | 4.69 ms (×1.00 [0.92, 1.13]) | 3.94 ms (×0.84 [0.76, 0.96]) | 3.91 ms (×0.84 [0.76, 0.93]) | 1.00 [0.92, 1.13] |
| treeview | 13 | 3.01 ms | 2.86 ms (×0.95 [0.88, 1.10]) | 2.45 ms (×0.81 [0.76, 0.92]) | 2.43 ms (×0.81 [0.75, 0.91]) | 0.95 [0.88, 1.10] |
| usecase | 24 | 12.6 ms | 13.1 ms (×1.04 [0.97, 1.10]) | 10.5 ms (×0.84 [0.77, 0.87]) | 10.7 ms (×0.85 [0.78, 0.89]) | 1.04 [0.96, 1.10] |
| venn | 8 | 3.07 ms | 3.27 ms (×1.07 [0.95, 1.18]) | 2.83 ms (×0.92 [0.84, 1.04]) | 2.84 ms (×0.92 [0.84, 1.01]) | 1.07 [0.95, 1.18] |
| wardley | 19 | 4.63 ms | 4.68 ms (×1.01 [0.90, 1.07]) | 4.02 ms (×0.87 [0.77, 0.91]) | 3.98 ms (×0.86 [0.77, 0.91]) | 1.01 [0.90, 1.07] |
| xychart | 8 | 6.55 ms | 6.31 ms (×0.96 [0.87, 1.15]) | 5.59 ms (×0.85 [0.78, 1.00]) | 5.42 ms (×0.83 [0.75, 0.99]) | 0.96 [0.87, 1.14] |
| zenuml | 16 | 5.59 ms | 5.70 ms (×1.02 [0.91, 1.13]) | 4.75 ms (×0.85 [0.76, 0.93]) | 4.79 ms (×0.86 [0.77, 0.93]) | 1.02 [0.92, 1.12] |

**All families, thread CPU** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A (Bun) | bun | 644 | 5.05 [4.66, 5.43] ms | 5.65 [4.87, 6.76] s | reference | reference | 1.01 [0.96, 1.03] | 1.00 [0.98, 1.02] |
| AM head B (Bun) | bun | 644 | 5.09 [4.62, 5.42] ms | 5.65 [4.89, 6.79] s | 1.01 [0.96, 1.03] | 1.00 [0.98, 1.03] | 1.01 [0.96, 1.03] | 1.00 [0.98, 1.02] |
| AM head A | node | 644 | 4.16 [3.80, 4.49] ms | 5.40 [4.44, 6.88] s | 0.82 [0.80, 0.84] | 0.96 [0.90, 1.02] | 1.01 [0.96, 1.03] | 1.00 [0.98, 1.02] |
| AM head B | node | 644 | 4.18 [3.77, 4.49] ms | 5.43 [4.42, 6.77] s | 0.83 [0.79, 0.85] | 0.96 [0.89, 1.01] | 1.01 [0.96, 1.03] | 1.00 [0.98, 1.02] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A (Bun) 5776 admitted, 0 drift; AM head B (Bun) 5776 admitted, 0 drift; AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift.

### AM only: the agent's real step (verify + SVG + layout JSON)

Agentic Mermaid only; peers have no verify or layout API. Same sequences; each arm its own process.

**All families, wall** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A verify+SVG+layout | node | 644 | 21.2 [20.0, 22.6] ms | 21.4 [18.2, 25.2] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.03] |
| AM head B verify+SVG+layout | node | 644 | 21.2 [20.0, 22.5] ms | 21.4 [18.2, 25.1] s | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.03] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.03] |
| AM Main verify+SVG+layout | node | 644 | 20.9 [19.9, 22.0] ms | 17.7 [16.0, 19.4] s | 0.98 [0.96, 1.00] | 0.82 [0.76, 0.89] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.03] |
| AM agent-step verify+SVG+layout | node | 644 | 13.7 [13.0, 14.6] ms | 12.3 [11.0, 13.8] s | 0.65 [0.64, 0.66] | 0.57 [0.54, 0.61] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.03] |
| AM 88e1ab80d verify+SVG+layout | node | 644 | 21.4 [20.2, 22.9] ms | 21.4 [18.4, 25.1] s | 1.01 [1.00, 1.02] | 1.00 [0.98, 1.03] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.03] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A verify+SVG+layout | AM head B verify+SVG+layout | AM Main verify+SVG+layout | AM agent-step verify+SVG+layout | AM 88e1ab80d verify+SVG+layout | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 36.9 ms | 38.1 ms (×1.03 [0.93, 1.14]) | 30.2 ms (×0.82 [0.74, 0.88]) | 21.9 ms (×0.59 [0.53, 0.65]) | 37.2 ms (×1.01 [0.92, 1.08]) | 1.03 [0.94, 1.14] |
| architecture | 16 | 53.6 ms | 53.1 ms (×0.99 [0.92, 1.07]) | 37.7 ms (×0.70 [0.64, 0.78]) | 26.7 ms (×0.50 [0.46, 0.55]) | 54.5 ms (×1.02 [0.94, 1.12]) | 0.99 [0.92, 1.07] |
| block | 31 | 9.35 ms | 9.29 ms (×0.99 [0.95, 1.09]) | 11.9 ms (×1.27 [1.19, 1.38]) | 6.62 ms (×0.71 [0.67, 0.78]) | 9.70 ms (×1.04 [0.98, 1.12]) | 0.99 [0.95, 1.09] |
| c4 | 14 | 63.8 ms | 64.3 ms (×1.01 [0.94, 1.09]) | 50.5 ms (×0.79 [0.68, 0.90]) | 34.1 ms (×0.53 [0.49, 0.60]) | 62.9 ms (×0.99 [0.92, 1.08]) | 1.01 [0.94, 1.09] |
| class | 39 | 18.3 ms | 18.1 ms (×0.99 [0.96, 1.03]) | 18.2 ms (×1.00 [0.96, 1.05]) | 12.2 ms (×0.66 [0.64, 0.70]) | 18.4 ms (×1.01 [0.97, 1.05]) | 0.99 [0.96, 1.03] |
| cynefin | 3 | 8.98 ms | 8.22 ms (×0.92 [0.81, 1.15]) | 10.8 ms (×1.20 [1.10, 1.42]) | 6.10 ms (×0.68 [0.63, 0.81]) | 9.41 ms (×1.05 [0.96, 1.22]) | 0.92 [0.81, 1.14] |
| er | 26 | 20.9 ms | 20.6 ms (×0.99 [0.95, 1.05]) | 21.4 ms (×1.03 [0.98, 1.10]) | 13.5 ms (×0.65 [0.61, 0.69]) | 20.2 ms (×0.97 [0.94, 1.05]) | 0.99 [0.95, 1.05] |
| eventmodeling | 14 | 17.9 ms | 17.4 ms (×0.97 [0.92, 1.05]) | 19.7 ms (×1.10 [1.02, 1.17]) | 13.6 ms (×0.76 [0.71, 0.83]) | 18.3 ms (×1.02 [0.95, 1.09]) | 0.97 [0.91, 1.06] |
| flowchart | 168 | 26.4 ms | 26.6 ms (×1.01 [0.99, 1.03]) | 22.5 ms (×0.85 [0.82, 0.87]) | 15.4 ms (×0.58 [0.57, 0.60]) | 26.3 ms (×0.99 [0.98, 1.02]) | 1.01 [0.99, 1.03] |
| gantt | 11 | 10.9 ms | 11.0 ms (×1.01 [0.93, 1.08]) | 11.7 ms (×1.07 [0.96, 1.21]) | 8.82 ms (×0.81 [0.72, 0.92]) | 10.9 ms (×1.00 [0.93, 1.10]) | 1.01 [0.94, 1.08] |
| gitgraph | 37 | 28.8 ms | 29.1 ms (×1.01 [0.96, 1.04]) | 30.1 ms (×1.05 [1.02, 1.10]) | 20.8 ms (×0.72 [0.68, 0.76]) | 29.0 ms (×1.01 [0.98, 1.06]) | 1.01 [0.96, 1.04] |
| ishikawa | 1 | 14.0 ms | 15.8 ms (×1.12) | 18.9 ms (×1.34) | 11.1 ms (×0.79) | 14.0 ms (×1.00) | 1.12 |
| journey | 1 | 20.6 ms | 22.0 ms (×1.07) | 24.9 ms (×1.21) | 13.5 ms (×0.66) | 18.8 ms (×0.91) | 1.07 |
| kanban | 3 | 10.4 ms | 10.8 ms (×1.04 [0.90, 1.11]) | 13.0 ms (×1.25 [1.02, 1.41]) | 9.41 ms (×0.91 [0.79, 0.98]) | 11.4 ms (×1.10 [0.96, 1.29]) | 1.04 [0.89, 1.10] |
| mindmap | 15 | 8.53 ms | 8.61 ms (×1.01 [0.84, 1.09]) | 10.2 ms (×1.19 [0.97, 1.27]) | 6.90 ms (×0.81 [0.64, 0.87]) | 9.46 ms (×1.11 [0.91, 1.23]) | 1.01 [0.83, 1.08] |
| packet | 4 | 15.2 ms | 15.0 ms (×0.98 [0.90, 1.07]) | 18.1 ms (×1.19 [1.06, 1.35]) | 12.4 ms (×0.81 [0.70, 0.90]) | 15.1 ms (×0.99 [0.90, 1.14]) | 0.98 [0.90, 1.07] |
| pie | 2 | 13.9 ms | 13.6 ms (×0.98 [0.81, 1.12]) | 15.7 ms (×1.13 [0.92, 1.28]) | 11.5 ms (×0.82 [0.62, 1.02]) | 14.6 ms (×1.05 [0.79, 1.21]) | 0.98 [0.81, 1.13] |
| quadrant | 3 | 15.3 ms | 15.5 ms (×1.01 [0.92, 1.12]) | 16.7 ms (×1.09 [0.98, 1.24]) | 13.0 ms (×0.85 [0.72, 1.02]) | 15.8 ms (×1.03 [0.88, 1.21]) | 1.01 [0.93, 1.12] |
| radar | 3 | 19.4 ms | 19.2 ms (×0.99 [0.86, 1.09]) | 21.8 ms (×1.12 [0.95, 1.29]) | 15.1 ms (×0.78 [0.68, 0.85]) | 19.0 ms (×0.98 [0.88, 1.10]) | 0.99 [0.87, 1.09] |
| railroad | 14 | 9.89 ms | 9.77 ms (×0.99 [0.92, 1.10]) | 12.7 ms (×1.28 [1.17, 1.35]) | 6.75 ms (×0.68 [0.63, 0.73]) | 10.6 ms (×1.07 [0.98, 1.14]) | 0.99 [0.92, 1.09] |
| requirement | 9 | 13.8 ms | 13.7 ms (×1.00 [0.95, 1.08]) | 14.6 ms (×1.06 [1.01, 1.19]) | 10.1 ms (×0.74 [0.68, 0.82]) | 13.9 ms (×1.01 [0.94, 1.07]) | 1.00 [0.95, 1.08] |
| sankey | 8 | 15.4 ms | 16.4 ms (×1.07 [0.95, 1.17]) | 18.5 ms (×1.20 [1.09, 1.35]) | 11.8 ms (×0.77 [0.69, 0.86]) | 15.7 ms (×1.02 [0.95, 1.15]) | 1.07 [0.95, 1.16] |
| sequence | 38 | 13.2 ms | 13.2 ms (×1.00 [0.97, 1.04]) | 15.9 ms (×1.20 [1.16, 1.26]) | 9.00 ms (×0.68 [0.65, 0.71]) | 13.2 ms (×1.00 [0.96, 1.03]) | 1.00 [0.97, 1.04] |
| state | 37 | 38.8 ms | 38.9 ms (×1.00 [0.96, 1.07]) | 31.9 ms (×0.82 [0.77, 0.88]) | 22.1 ms (×0.57 [0.55, 0.61]) | 39.3 ms (×1.01 [0.97, 1.07]) | 1.00 [0.96, 1.07] |
| swimlane | 21 | 35.8 ms | 35.3 ms (×0.99 [0.94, 1.06]) | 35.0 ms (×0.98 [0.89, 1.06]) | 20.7 ms (×0.58 [0.54, 0.61]) | 35.8 ms (×1.00 [0.94, 1.05]) | 0.99 [0.95, 1.06] |
| timeline | 14 | 18.3 ms | 17.4 ms (×0.95 [0.85, 1.03]) | 19.9 ms (×1.09 [0.96, 1.16]) | 13.8 ms (×0.76 [0.64, 0.82]) | 18.9 ms (×1.03 [0.92, 1.14]) | 0.95 [0.85, 1.03] |
| treemap | 8 | 16.9 ms | 16.9 ms (×1.00 [0.90, 1.09]) | 19.2 ms (×1.14 [1.03, 1.24]) | 13.1 ms (×0.78 [0.67, 0.86]) | 17.4 ms (×1.03 [0.92, 1.12]) | 1.00 [0.90, 1.09] |
| treeview | 13 | 9.22 ms | 9.12 ms (×0.99 [0.92, 1.06]) | 10.7 ms (×1.17 [1.09, 1.28]) | 6.88 ms (×0.75 [0.69, 0.83]) | 9.68 ms (×1.05 [1.00, 1.14]) | 0.99 [0.92, 1.06] |
| usecase | 24 | 33.6 ms | 32.2 ms (×0.96 [0.90, 1.04]) | 27.2 ms (×0.81 [0.75, 0.88]) | 18.7 ms (×0.55 [0.51, 0.60]) | 32.6 ms (×0.97 [0.91, 1.03]) | 0.96 [0.90, 1.05] |
| venn | 8 | 9.20 ms | 8.86 ms (×0.96 [0.89, 1.03]) | 9.92 ms (×1.08 [0.99, 1.18]) | 6.51 ms (×0.71 [0.66, 0.77]) | 9.19 ms (×1.00 [0.93, 1.10]) | 0.96 [0.89, 1.03] |
| wardley | 19 | 13.0 ms | 12.6 ms (×0.97 [0.93, 1.04]) | 15.4 ms (×1.18 [1.13, 1.27]) | 8.75 ms (×0.67 [0.64, 0.72]) | 12.9 ms (×0.99 [0.95, 1.07]) | 0.97 [0.93, 1.03] |
| xychart | 8 | 21.3 ms | 20.2 ms (×0.95 [0.89, 1.13]) | 24.3 ms (×1.14 [1.01, 1.29]) | 15.1 ms (×0.71 [0.65, 0.85]) | 21.5 ms (×1.01 [0.92, 1.15]) | 0.95 [0.89, 1.13] |
| zenuml | 16 | 19.2 ms | 19.0 ms (×0.99 [0.93, 1.07]) | 22.8 ms (×1.19 [1.08, 1.28]) | 15.7 ms (×0.82 [0.74, 0.86]) | 20.2 ms (×1.05 [0.96, 1.13]) | 0.99 [0.92, 1.07] |

**All families, thread CPU** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A verify+SVG+layout | node | 644 | 18.7 [17.6, 20.0] ms | 20.0 [16.9, 23.7] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] |
| AM head B verify+SVG+layout | node | 644 | 18.7 [17.5, 20.0] ms | 20.0 [16.8, 23.6] s | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.03] | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] |
| AM Main verify+SVG+layout | node | 644 | 18.6 [17.6, 19.6] ms | 16.3 [14.7, 18.1] s | 0.99 [0.97, 1.01] | 0.81 [0.74, 0.88] | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] |
| AM agent-step verify+SVG+layout | node | 644 | 11.4 [10.7, 12.1] ms | 11.0 [9.74, 12.5] s | 0.61 [0.59, 0.62] | 0.55 [0.51, 0.58] | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] |
| AM 88e1ab80d verify+SVG+layout | node | 644 | 19.0 [17.8, 20.3] ms | 20.0 [17.0, 23.6] s | 1.01 [1.00, 1.03] | 1.00 [0.98, 1.03] | 1.00 [0.99, 1.01] | 1.00 [0.97, 1.02] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A verify+SVG+layout 5776 admitted, 0 drift; AM head B verify+SVG+layout 5776 admitted, 0 drift; AM Main verify+SVG+layout 5776 admitted, 0 drift; AM agent-step verify+SVG+layout 5776 admitted, 0 drift; AM 88e1ab80d verify+SVG+layout 5776 admitted, 0 drift.

