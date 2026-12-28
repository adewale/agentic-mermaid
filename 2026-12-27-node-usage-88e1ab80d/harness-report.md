# Real-usage performance

Revision 605ac41f7; AM head 88e1ab80d (88e1ab80d), AM Main 78dc57487; 4 × Intel(R) Xeon(R) Processor @ 2.10GHz; Bun 1.4.5, Node v24.19.0. Full run.

| arm | package | runtime | entry |
| --- | ---: | ---: | ---: |
| AM head A | agentic-mermaid 0.6.0@88e1ab80d | node | npm/am-head-a-88e1ab80de1b/node_modules/agentic-mermaid/dist/agent.js |
| AM head A (Bun) | agentic-mermaid 0.6.0@88e1ab80d | bun | npm/am-head-a-88e1ab80de1b/node_modules/agentic-mermaid/dist/agent.js |
| AM head B | agentic-mermaid 0.6.0@88e1ab80d | node | npm/am-head-b-88e1ab80de1b/node_modules/agentic-mermaid/dist/agent.js |
| AM head B (Bun) | agentic-mermaid 0.6.0@88e1ab80d | bun | npm/am-head-b-88e1ab80de1b/node_modules/agentic-mermaid/dist/agent.js |
| AM Main | agentic-mermaid 0.6.0@78dc57487 | node | npm/am-main-78dc5748747a/node_modules/agentic-mermaid/dist/agent.js |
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
| AM head A | node | 291 | 5.89 [5.44, 6.54] ms | 2.67 [2.21, 3.34] s | reference | reference | 0.99 [0.97, 1.00] | 0.99 [0.96, 1.01] |
| AM head B | node | 291 | 5.83 [5.38, 6.45] ms | 2.65 [2.17, 3.30] s | 0.99 [0.98, 1.00] | 0.99 [0.96, 1.01] | 0.99 [0.97, 1.00] | 0.99 [0.96, 1.01] |
| AM Main | node | 291 | 8.33 [7.76, 9.15] ms | 3.53 [2.97, 4.36] s | 1.41 [1.39, 1.44] | 1.32 [1.27, 1.37] | 0.99 [0.97, 1.00] | 0.99 [0.96, 1.01] |
| Mermaid 13 | node | 291 | 1.33 [1.28, 1.40] ms | 0.43 [0.40, 0.47] s | 0.23 [0.21, 0.24] | 0.16 [0.14, 0.18] | 0.99 [0.97, 1.00] | 0.99 [0.96, 1.01] |
| Pele | node | 291 | 0.52 [0.49, 0.57] ms | 0.20 [0.17, 0.23] s | 0.09 [0.09, 0.09] | 0.07 [0.07, 0.08] | 0.99 [0.97, 1.00] | 0.99 [0.96, 1.01] |
| BM | node | 291 | 2.99 [2.59, 3.50] ms | 1.59 [1.37, 1.91] s | 0.51 [0.45, 0.57] | 0.60 [0.54, 0.65] | 0.99 [0.97, 1.00] | 0.99 [0.96, 1.01] |
| ZM | node | 291 | 3.70 [3.32, 4.19] ms | 1.69 [1.46, 2.02] s | 0.63 [0.58, 0.67] | 0.63 [0.57, 0.70] | 0.99 [0.97, 1.00] | 0.99 [0.96, 1.01] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | AM Main | Mermaid 13 | Pele | BM | ZM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0 | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — (0/144 admitted) | — |
| architecture | 0 | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — (76/144 admitted) | — |
| block | 0 | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (279/279 admitted) | — (0/279 admitted) | — (0/279 admitted) | — |
| c4 | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (125/126 admitted) | — (125/126 admitted) | — (0/126 admitted) | — (125/126 admitted) | — |
| class | 33 | 4.54 ms | 4.56 ms (×1.01 [0.96, 1.03]) | 6.14 ms (×1.35 [1.28, 1.38]) | 1.21 ms (×0.27 [0.25, 0.28]) | 0.46 ms (×0.10 [0.09, 0.11]) | 2.97 ms (×0.66 [0.59, 0.70]) | 3.52 ms (×0.78 [0.73, 0.80]) | 1.01 [0.96, 1.03] |
| cynefin | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (0/27 admitted) | — |
| er | 22 | 5.02 ms | 4.52 ms (×0.90 [0.87, 1.00]) | 6.29 ms (×1.25 [1.17, 1.36]) | 1.20 ms (×0.24 [0.21, 0.27]) | 0.48 ms (×0.10 [0.09, 0.11]) | 2.78 ms (×0.55 [0.40, 0.68]) | 3.33 ms (×0.66 [0.54, 0.78]) | 0.90 [0.86, 1.00] |
| eventmodeling | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — (0/126 admitted) | — |
| flowchart | 161 | 6.58 ms | 6.56 ms (×1.00 [0.98, 1.01]) | 9.47 ms (×1.44 [1.41, 1.48]) | 1.42 ms (×0.22 [0.20, 0.23]) | 0.57 ms (×0.09 [0.08, 0.09]) | 5.00 ms (×0.76 [0.72, 0.80]) | 5.19 ms (×0.79 [0.75, 0.83]) | 1.00 [0.98, 1.01] |
| gantt | 0 | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (99/99 admitted) | — (0/99 admitted) | — (99/99 admitted) | — |
| gitgraph | 0 | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (333/333 admitted) | — (0/333 admitted) | — (333/333 admitted) | — |
| ishikawa | 0 | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (0/9 admitted) | — (0/9 admitted) | — |
| journey | 0 | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (9/9 admitted) | — (0/9 admitted) | — (9/9 admitted) | — |
| kanban | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (27/27 admitted) | — |
| mindmap | 0 | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (135/135 admitted) | — (0/135 admitted) | — (135/135 admitted) | — |
| packet | 0 | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (36/36 admitted) | — (0/36 admitted) | — (36/36 admitted) | — |
| pie | 0 | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (18/18 admitted) | — (0/18 admitted) | — (18/18 admitted) | — |
| quadrant | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (27/27 admitted) | — |
| radar | 0 | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — (27/27 admitted) | — |
| railroad | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — (0/126 admitted) | — |
| requirement | 0 | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (81/81 admitted) | — (0/81 admitted) | — (65/81 admitted) | — |
| sankey | 0 | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — (72/72 admitted) | — |
| sequence | 37 | 3.36 ms | 3.39 ms (×1.01 [0.97, 1.03]) | 5.19 ms (×1.54 [1.49, 1.59]) | 1.01 ms (×0.30 [0.29, 0.32]) | 0.32 ms (×0.10 [0.09, 0.10]) | 0.19 ms (×0.06 [0.05, 0.06]) | 0.58 ms (×0.17 [0.17, 0.18]) | 1.01 [0.97, 1.03] |
| state | 35 | 9.31 ms | 9.22 ms (×0.99 [0.94, 1.01]) | 12.6 ms (×1.35 [1.28, 1.39]) | 1.55 ms (×0.17 [0.14, 0.19]) | 0.71 ms (×0.08 [0.07, 0.08]) | 6.35 ms (×0.68 [0.62, 0.74]) | 7.18 ms (×0.77 [0.68, 0.84]) | 0.99 [0.94, 1.02] |
| swimlane | 0 | — (189/189 admitted) | — (189/189 admitted) | — (189/189 admitted) | — (189/189 admitted) | — (180/189 admitted) | — (0/189 admitted) | — (0/189 admitted) | — |
| timeline | 0 | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — (126/126 admitted) | — |
| treemap | 0 | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — (0/72 admitted) | — |
| treeview | 0 | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (112/112 admitted) | — (0/112 admitted) | — (0/112 admitted) | — |
| usecase | 0 | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (216/216 admitted) | — (0/216 admitted) | — (0/216 admitted) | — |
| venn | 0 | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — (0/72 admitted) | — |
| wardley | 0 | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (171/171 admitted) | — (0/171 admitted) | — (0/171 admitted) | — |
| xychart | 3 | 4.26 ms | 4.15 ms (×0.97 [0.88, 1.07]) | 5.89 ms (×1.38 [1.23, 1.67]) | 1.56 ms (×0.37 [0.29, 0.52]) | 0.39 ms (×0.09 [0.07, 0.12]) | 0.60 ms (×0.14 [0.12, 0.18]) | 0.55 ms (×0.13 [0.11, 0.16]) | 0.97 [0.88, 1.07] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — (0/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 291 sequences, 2570 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 291 | 3.77 [3.33, 4.22] ms | 2.17 [1.69, 2.81] s | reference | reference | 0.98 [0.95, 1.01] | 0.99 [0.96, 1.01] |
| AM head B | node | 291 | 3.69 [3.29, 4.16] ms | 2.15 [1.66, 2.76] s | 0.98 [0.95, 1.02] | 0.99 [0.96, 1.01] | 0.98 [0.95, 1.01] | 0.99 [0.96, 1.01] |
| AM Main | node | 291 | 6.13 [5.56, 6.80] ms | 2.98 [2.42, 3.80] s | 1.63 [1.58, 1.70] | 1.38 [1.31, 1.45] | 0.98 [0.95, 1.01] | 0.99 [0.96, 1.01] |
| Mermaid 13 | node | 291 | 0.28 [0.14, 0.24] ms | 0.13 [0.11, 0.17] s | 0.07 [0.04, 0.06] | 0.06 [0.05, 0.07] | 0.98 [0.95, 1.01] | 0.99 [0.96, 1.01] |
| Pele | node | 291 | 0.01 [0.00, 0.01] ms | 0.05 [0.04, 0.08] s | 0.00 [0.00, 0.00] | 0.02 [0.02, 0.03] | 0.98 [0.95, 1.01] | 0.99 [0.96, 1.01] |
| BM | node | 291 | 0.65 [0.40, 1.03] ms | 1.15 [0.93, 1.45] s | 0.17 [0.11, 0.26] | 0.53 [0.48, 0.59] | 0.98 [0.95, 1.01] | 0.99 [0.96, 1.01] |
| ZM | node | 291 | 1.43 [0.87, 1.70] ms | 1.22 [0.99, 1.53] s | 0.38 [0.24, 0.43] | 0.56 [0.50, 0.63] | 0.98 [0.95, 1.01] | 0.99 [0.96, 1.01] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; AM Main 5776 admitted, 0 drift; Mermaid 13 5761 admitted, 0 drift; Pele 5621 admitted, 0 drift; BM 2599 admitted, 0 drift; ZM 3961 admitted, 0 drift.

### Pairwise subsets (each peer with both AM head twins)

### Mermaid 13 vs AM head

Common-success subset of Mermaid 13 and the AM head twins only.

**All families, wall** — common-success subset: 644 sequences, 5761 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 5.14 [4.90, 5.52] ms | 5.22 [4.50, 6.21] s | reference | reference | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] |
| AM head B | node | 644 | 5.09 [4.84, 5.46] ms | 5.22 [4.46, 6.25] s | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] |
| Mermaid 13 | node | 644 | 1.35 [1.30, 1.43] ms | 1.32 [1.04, 1.72] s | 0.26 [0.25, 0.27] | 0.25 [0.20, 0.33] | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | Mermaid 13 | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 8.15 ms | 8.45 ms (×1.04 [0.97, 1.10]) | 1.89 ms (×0.23 [0.20, 0.26]) | 1.04 [0.97, 1.10] |
| architecture | 16 | 15.2 ms | 15.6 ms (×1.03 [0.96, 1.09]) | 1.71 ms (×0.11 [0.09, 0.13]) | 1.03 [0.96, 1.09] |
| block | 31 | 2.48 ms | 2.33 ms (×0.94 [0.89, 1.00]) | 0.76 ms (×0.31 [0.29, 0.34]) | 0.94 [0.90, 1.00] |
| c4 | 14 | 17.1 ms | 17.3 ms (×1.01 [0.94, 1.07]) | 3.38 ms (×0.20 [0.16, 0.23]) | 1.01 [0.94, 1.07] |
| class | 39 | 4.81 ms | 4.85 ms (×1.01 [0.97, 1.03]) | 1.25 ms (×0.26 [0.24, 0.27]) | 1.01 [0.97, 1.03] |
| cynefin | 3 | 2.00 ms | 2.03 ms (×1.02 [0.85, 1.20]) | 1.02 ms (×0.51 [0.42, 0.63]) | 1.02 [0.85, 1.18] |
| er | 26 | 5.38 ms | 4.91 ms (×0.91 [0.87, 0.99]) | 1.27 ms (×0.24 [0.22, 0.26]) | 0.91 [0.87, 0.99] |
| eventmodeling | 14 | 3.31 ms | 3.33 ms (×1.01 [0.95, 1.08]) | 1.00 ms (×0.30 [0.27, 0.34]) | 1.01 [0.95, 1.07] |
| flowchart | 168 | 6.76 ms | 6.74 ms (×1.00 [0.98, 1.01]) | 1.44 ms (×0.21 [0.20, 0.23]) | 1.00 [0.98, 1.01] |
| gantt | 11 | 2.42 ms | 2.29 ms (×0.95 [0.88, 1.01]) | 1.12 ms (×0.46 [0.38, 0.54]) | 0.95 [0.88, 1.01] |
| gitgraph | 37 | 6.22 ms | 6.03 ms (×0.97 [0.94, 1.03]) | 1.11 ms (×0.18 [0.17, 0.19]) | 0.97 [0.94, 1.03] |
| ishikawa | 1 | 3.31 ms | 3.34 ms (×1.01) | 1.23 ms (×0.37) | 1.01 |
| journey | 1 | 6.58 ms | 6.10 ms (×0.93) | 1.47 ms (×0.22) | 0.93 |
| kanban | 3 | 2.81 ms | 2.88 ms (×1.03 [0.93, 1.13]) | 1.12 ms (×0.40 [0.27, 0.61]) | 1.03 [0.94, 1.13] |
| mindmap | 15 | 2.25 ms | 2.19 ms (×0.97 [0.92, 1.03]) | 0.72 ms (×0.32 [0.29, 0.36]) | 0.97 [0.92, 1.03] |
| packet | 4 | 2.37 ms | 2.39 ms (×1.01 [0.86, 1.21]) | 0.80 ms (×0.34 [0.28, 0.40]) | 1.01 [0.87, 1.22] |
| pie | 2 | 3.28 ms | 3.20 ms (×0.97 [0.69, 1.05]) | 1.07 ms (×0.33 [0.23, 0.38]) | 0.97 [0.69, 1.05] |
| quadrant | 3 | 3.46 ms | 3.29 ms (×0.95 [0.88, 1.07]) | 1.30 ms (×0.38 [0.33, 0.45]) | 0.95 [0.88, 1.07] |
| radar | 3 | 3.68 ms | 3.60 ms (×0.98 [0.95, 1.10]) | 1.15 ms (×0.31 [0.27, 0.38]) | 0.98 [0.95, 1.09] |
| railroad | 14 | 2.39 ms | 2.50 ms (×1.05 [0.95, 1.09]) | 0.90 ms (×0.37 [0.34, 0.42]) | 1.05 [0.95, 1.09] |
| requirement | 9 | 3.53 ms | 3.35 ms (×0.95 [0.89, 1.03]) | 1.39 ms (×0.39 [0.34, 0.45]) | 0.95 [0.89, 1.04] |
| sankey | 8 | 3.37 ms | 3.28 ms (×0.97 [0.90, 1.07]) | 0.91 ms (×0.27 [0.24, 0.29]) | 0.97 [0.90, 1.06] |
| sequence | 38 | 3.42 ms | 3.45 ms (×1.01 [0.97, 1.03]) | 1.02 ms (×0.30 [0.28, 0.31]) | 1.01 [0.97, 1.03] |
| state | 37 | 9.45 ms | 9.36 ms (×0.99 [0.94, 1.02]) | 1.58 ms (×0.17 [0.14, 0.19]) | 0.99 [0.94, 1.01] |
| swimlane | 21 | 8.44 ms | 8.27 ms (×0.98 [0.92, 1.06]) | 8.31 ms (×0.99 [0.78, 1.20]) | 0.98 [0.92, 1.05] |
| timeline | 14 | 3.98 ms | 3.78 ms (×0.95 [0.87, 1.02]) | 1.01 ms (×0.25 [0.23, 0.29]) | 0.95 [0.87, 1.02] |
| treemap | 8 | 2.93 ms | 2.94 ms (×1.00 [0.89, 1.11]) | 0.99 ms (×0.34 [0.28, 0.40]) | 1.00 [0.88, 1.10] |
| treeview | 13 | 1.82 ms | 1.87 ms (×1.03 [0.93, 1.08]) | 0.69 ms (×0.38 [0.33, 0.42]) | 1.03 [0.94, 1.08] |
| usecase | 24 | 8.45 ms | 8.71 ms (×1.03 [0.98, 1.07]) | 1.81 ms (×0.21 [0.19, 0.24]) | 1.03 [0.99, 1.06] |
| venn | 8 | 2.07 ms | 2.02 ms (×0.98 [0.85, 1.11]) | 1.90 ms (×0.92 [0.77, 1.11]) | 0.98 [0.85, 1.10] |
| wardley | 19 | 3.02 ms | 3.00 ms (×0.99 [0.95, 1.05]) | 0.96 ms (×0.32 [0.29, 0.36]) | 0.99 [0.94, 1.05] |
| xychart | 8 | 4.59 ms | 4.53 ms (×0.99 [0.90, 1.05]) | 1.46 ms (×0.32 [0.27, 0.38]) | 0.99 [0.91, 1.05] |
| zenuml | 16 | 3.93 ms | 3.82 ms (×0.97 [0.91, 1.02]) | 1.58 ms (×0.40 [0.35, 0.49]) | 0.97 [0.90, 1.02] |

**All families, thread CPU** — common-success subset: 644 sequences, 5761 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 2.98 [2.57, 3.16] ms | 4.13 [3.40, 5.07] s | reference | reference | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] |
| AM head B | node | 644 | 2.89 [2.57, 3.12] ms | 4.11 [3.35, 5.11] s | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] |
| Mermaid 13 | node | 644 | 0.26 [0.14, 0.22] ms | 0.67 [0.40, 1.06] s | 0.09 [0.05, 0.08] | 0.16 [0.10, 0.26] | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; Mermaid 13 5761 admitted, 0 drift.

### Pele vs AM head

Common-success subset of Pele and the AM head twins only.

**All families, wall** — common-success subset: 627 sequences, 5621 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 627 | 5.16 [4.90, 5.55] ms | 5.09 [4.38, 6.18] s | reference | reference | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] |
| AM head B | node | 627 | 5.11 [4.85, 5.49] ms | 5.09 [4.34, 6.20] s | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] |
| Pele | node | 627 | 0.47 [0.45, 0.49] ms | 0.36 [0.34, 0.40] s | 0.09 [0.09, 0.09] | 0.07 [0.06, 0.08] | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | Pele | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 8.15 ms | 8.45 ms (×1.04 [0.97, 1.10]) | 0.74 ms (×0.09 [0.08, 0.10]) | 1.04 [0.97, 1.10] |
| architecture | 16 | 15.2 ms | 15.6 ms (×1.03 [0.96, 1.09]) | 0.44 ms (×0.03 [0.02, 0.03]) | 1.03 [0.96, 1.09] |
| block | 31 | 2.48 ms | 2.33 ms (×0.94 [0.89, 1.00]) | 0.29 ms (×0.12 [0.11, 0.13]) | 0.94 [0.90, 1.00] |
| c4 | 14 | 17.1 ms | 17.3 ms (×1.01 [0.94, 1.07]) | 0.67 ms (×0.04 [0.03, 0.05]) | 1.01 [0.94, 1.07] |
| class | 39 | 4.81 ms | 4.85 ms (×1.01 [0.97, 1.03]) | 0.48 ms (×0.10 [0.09, 0.11]) | 1.01 [0.97, 1.03] |
| cynefin | 3 | 2.00 ms | 2.03 ms (×1.02 [0.85, 1.20]) | 0.39 ms (×0.20 [0.16, 0.23]) | 1.02 [0.85, 1.18] |
| er | 26 | 5.38 ms | 4.91 ms (×0.91 [0.87, 0.99]) | 0.51 ms (×0.09 [0.09, 0.10]) | 0.91 [0.87, 0.99] |
| eventmodeling | 14 | 3.31 ms | 3.33 ms (×1.01 [0.95, 1.08]) | 0.30 ms (×0.09 [0.08, 0.10]) | 1.01 [0.95, 1.07] |
| flowchart | 168 | 6.76 ms | 6.74 ms (×1.00 [0.98, 1.01]) | 0.58 ms (×0.09 [0.08, 0.09]) | 1.00 [0.98, 1.01] |
| gantt | 11 | 2.42 ms | 2.29 ms (×0.95 [0.88, 1.01]) | 0.40 ms (×0.16 [0.14, 0.19]) | 0.95 [0.88, 1.01] |
| gitgraph | 37 | 6.22 ms | 6.03 ms (×0.97 [0.94, 1.03]) | 0.42 ms (×0.07 [0.06, 0.07]) | 0.97 [0.94, 1.03] |
| ishikawa | 1 | 3.31 ms | 3.34 ms (×1.01) | 0.29 ms (×0.09) | 1.01 |
| journey | 1 | 6.58 ms | 6.10 ms (×0.93) | 0.31 ms (×0.05) | 0.93 |
| kanban | 3 | 2.81 ms | 2.88 ms (×1.03 [0.93, 1.13]) | 0.28 ms (×0.10 [0.08, 0.12]) | 1.03 [0.94, 1.13] |
| mindmap | 15 | 2.25 ms | 2.19 ms (×0.97 [0.92, 1.03]) | 0.22 ms (×0.10 [0.08, 0.11]) | 0.97 [0.92, 1.03] |
| packet | 4 | 2.37 ms | 2.39 ms (×1.01 [0.86, 1.21]) | 0.27 ms (×0.11 [0.10, 0.13]) | 1.01 [0.87, 1.22] |
| pie | 2 | 3.28 ms | 3.20 ms (×0.97 [0.69, 1.05]) | 0.33 ms (×0.10 [0.08, 0.11]) | 0.97 [0.69, 1.05] |
| quadrant | 3 | 3.46 ms | 3.29 ms (×0.95 [0.88, 1.07]) | 0.36 ms (×0.10 [0.09, 0.15]) | 0.95 [0.88, 1.07] |
| radar | 3 | 3.68 ms | 3.60 ms (×0.98 [0.95, 1.10]) | 0.40 ms (×0.11 [0.10, 0.12]) | 0.98 [0.95, 1.09] |
| railroad | 14 | 2.39 ms | 2.50 ms (×1.05 [0.95, 1.09]) | 0.35 ms (×0.15 [0.13, 0.16]) | 1.05 [0.95, 1.09] |
| requirement | 9 | 3.53 ms | 3.35 ms (×0.95 [0.89, 1.03]) | 0.50 ms (×0.14 [0.13, 0.15]) | 0.95 [0.89, 1.04] |
| sankey | 8 | 3.37 ms | 3.28 ms (×0.97 [0.90, 1.07]) | 0.41 ms (×0.12 [0.10, 0.15]) | 0.97 [0.90, 1.06] |
| sequence | 38 | 3.42 ms | 3.45 ms (×1.01 [0.97, 1.03]) | 0.32 ms (×0.09 [0.09, 0.10]) | 1.01 [0.97, 1.03] |
| state | 37 | 9.45 ms | 9.36 ms (×0.99 [0.94, 1.02]) | 0.72 ms (×0.08 [0.07, 0.08]) | 0.99 [0.94, 1.01] |
| swimlane | 20 | 7.65 ms | 7.50 ms (×0.98 [0.91, 1.06]) | 0.77 ms (×0.10 [0.09, 0.12]) | 0.98 [0.92, 1.06] |
| timeline | 14 | 3.98 ms | 3.78 ms (×0.95 [0.87, 1.02]) | 0.30 ms (×0.07 [0.07, 0.08]) | 0.95 [0.87, 1.02] |
| treemap | 8 | 2.93 ms | 2.94 ms (×1.00 [0.89, 1.11]) | 0.36 ms (×0.12 [0.11, 0.14]) | 1.00 [0.88, 1.10] |
| treeview | 13 | 1.82 ms | 1.87 ms (×1.03 [0.93, 1.08]) | 0.24 ms (×0.13 [0.12, 0.14]) | 1.03 [0.94, 1.08] |
| usecase | 24 | 8.45 ms | 8.71 ms (×1.03 [0.98, 1.07]) | 0.68 ms (×0.08 [0.07, 0.09]) | 1.03 [0.99, 1.06] |
| venn | 8 | 2.07 ms | 2.02 ms (×0.98 [0.85, 1.11]) | 0.55 ms (×0.26 [0.20, 0.33]) | 0.98 [0.85, 1.10] |
| wardley | 19 | 3.02 ms | 3.00 ms (×0.99 [0.95, 1.05]) | 0.33 ms (×0.11 [0.10, 0.12]) | 0.99 [0.94, 1.05] |
| xychart | 8 | 4.59 ms | 4.53 ms (×0.99 [0.90, 1.05]) | 0.39 ms (×0.09 [0.07, 0.10]) | 0.99 [0.91, 1.05] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 627 sequences, 5621 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 627 | 2.99 [2.56, 3.18] ms | 4.03 [3.29, 5.08] s | reference | reference | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] |
| AM head B | node | 627 | 2.91 [2.57, 3.15] ms | 4.02 [3.26, 5.08] s | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] |
| Pele | node | 627 | 0.01 [0.00, 0.01] ms | 0.09 [0.07, 0.12] s | 0.00 [0.00, 0.00] | 0.02 [0.02, 0.03] | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; Pele 5621 admitted, 0 drift.

### BM vs AM head

Common-success subset of BM and the AM head twins only.

**All families, wall** — common-success subset: 292 sequences, 2599 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 292 | 5.90 [5.48, 6.49] ms | 2.68 [2.21, 3.31] s | reference | reference | 0.99 [0.97, 1.00] | 0.99 [0.96, 1.01] |
| AM head B | node | 292 | 5.84 [5.42, 6.41] ms | 2.66 [2.18, 3.27] s | 0.99 [0.97, 1.00] | 0.99 [0.97, 1.01] | 0.99 [0.97, 1.00] | 0.99 [0.96, 1.01] |
| BM | node | 292 | 3.01 [2.63, 3.48] ms | 1.59 [1.37, 1.88] s | 0.51 [0.46, 0.56] | 0.59 [0.54, 0.65] | 0.99 [0.97, 1.00] | 0.99 [0.96, 1.01] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | BM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0 | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — |
| architecture | 0 | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — |
| block | 0 | — (279/279 admitted) | — (279/279 admitted) | — (0/279 admitted) | — |
| c4 | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| class | 33 | 4.57 ms | 4.58 ms (×1.00 [0.96, 1.03]) | 3.00 ms (×0.66 [0.59, 0.70]) | 1.00 [0.96, 1.03] |
| cynefin | 0 | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — |
| er | 22 | 5.16 ms | 4.65 ms (×0.90 [0.86, 1.00]) | 3.16 ms (×0.61 [0.54, 0.68]) | 0.90 [0.86, 1.00] |
| eventmodeling | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| flowchart | 161 | 6.58 ms | 6.55 ms (×1.00 [0.98, 1.01]) | 5.00 ms (×0.76 [0.72, 0.81]) | 1.00 [0.98, 1.01] |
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
| sequence | 37 | 3.36 ms | 3.39 ms (×1.01 [0.97, 1.03]) | 0.19 ms (×0.06 [0.05, 0.06]) | 1.01 [0.97, 1.03] |
| state | 35 | 9.31 ms | 9.22 ms (×0.99 [0.94, 1.02]) | 6.35 ms (×0.68 [0.62, 0.74]) | 0.99 [0.94, 1.01] |
| swimlane | 0 | — (189/189 admitted) | — (189/189 admitted) | — (0/189 admitted) | — |
| timeline | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| treemap | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| treeview | 0 | — (112/112 admitted) | — (112/112 admitted) | — (0/112 admitted) | — |
| usecase | 0 | — (216/216 admitted) | — (216/216 admitted) | — (0/216 admitted) | — |
| venn | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| wardley | 0 | — (171/171 admitted) | — (171/171 admitted) | — (0/171 admitted) | — |
| xychart | 4 | 4.14 ms | 4.11 ms (×0.99 [0.89, 1.09]) | 0.56 ms (×0.14 [0.12, 0.16]) | 0.99 [0.89, 1.08] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 292 sequences, 2599 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 292 | 3.78 [3.37, 4.21] ms | 2.17 [1.70, 2.77] s | reference | reference | 0.98 [0.95, 1.02] | 0.99 [0.96, 1.01] |
| AM head B | node | 292 | 3.71 [3.34, 4.15] ms | 2.15 [1.67, 2.73] s | 0.98 [0.95, 1.02] | 0.99 [0.96, 1.01] | 0.98 [0.95, 1.02] | 0.99 [0.96, 1.01] |
| BM | node | 292 | 0.65 [0.42, 1.02] ms | 1.15 [0.93, 1.42] s | 0.17 [0.11, 0.25] | 0.53 [0.48, 0.59] | 0.98 [0.95, 1.02] | 0.99 [0.96, 1.01] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; BM 2599 admitted, 0 drift.

### ZM vs AM head

Common-success subset of ZM and the AM head twins only.

**All families, wall** — common-success subset: 454 sequences, 3961 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 454 | 5.78 [5.42, 6.25] ms | 4.24 [3.51, 5.43] s | reference | reference | 0.99 [0.97, 1.00] | 1.00 [0.97, 1.02] |
| AM head B | node | 454 | 5.70 [5.35, 6.17] ms | 4.25 [3.50, 5.48] s | 0.99 [0.97, 1.00] | 1.00 [0.97, 1.03] | 0.99 [0.97, 1.00] | 1.00 [0.97, 1.02] |
| ZM | node | 454 | 2.31 [2.09, 2.57] ms | 2.05 [1.76, 2.45] s | 0.40 [0.36, 0.43] | 0.48 [0.43, 0.54] | 0.99 [0.97, 1.00] | 1.00 [0.97, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | ZM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0 | — (144/144 admitted) | — (144/144 admitted) | — (0/144 admitted) | — |
| architecture | 16 | 15.9 ms | 16.5 ms (×1.04 [0.94, 1.11]) | 0.80 ms (×0.05 [0.04, 0.06]) | 1.04 [0.94, 1.11] |
| block | 0 | — (279/279 admitted) | — (279/279 admitted) | — (0/279 admitted) | — |
| c4 | 14 | 17.1 ms | 17.3 ms (×1.01 [0.94, 1.07]) | 2.58 ms (×0.15 [0.13, 0.19]) | 1.01 [0.94, 1.07] |
| class | 39 | 4.85 ms | 4.88 ms (×1.01 [0.97, 1.03]) | 3.70 ms (×0.76 [0.72, 0.79]) | 1.01 [0.97, 1.03] |
| cynefin | 0 | — (27/27 admitted) | — (27/27 admitted) | — (0/27 admitted) | — |
| er | 26 | 5.25 ms | 4.79 ms (×0.91 [0.87, 0.99]) | 3.55 ms (×0.68 [0.56, 0.77]) | 0.91 [0.87, 0.99] |
| eventmodeling | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| flowchart | 167 | 6.74 ms | 6.71 ms (×1.00 [0.98, 1.01]) | 5.29 ms (×0.78 [0.74, 0.83]) | 1.00 [0.98, 1.01] |
| gantt | 11 | 2.42 ms | 2.29 ms (×0.95 [0.88, 1.01]) | 0.57 ms (×0.24 [0.18, 0.30]) | 0.95 [0.88, 1.01] |
| gitgraph | 37 | 6.22 ms | 6.03 ms (×0.97 [0.94, 1.03]) | 0.67 ms (×0.11 [0.10, 0.11]) | 0.97 [0.94, 1.03] |
| ishikawa | 0 | — (9/9 admitted) | — (9/9 admitted) | — (0/9 admitted) | — |
| journey | 1 | 6.58 ms | 6.10 ms (×0.93) | 0.72 ms (×0.11) | 0.93 |
| kanban | 3 | 2.81 ms | 2.88 ms (×1.03 [0.93, 1.13]) | 0.76 ms (×0.27 [0.22, 0.35]) | 1.03 [0.94, 1.13] |
| mindmap | 15 | 2.25 ms | 2.19 ms (×0.97 [0.92, 1.03]) | 0.51 ms (×0.23 [0.20, 0.26]) | 0.97 [0.92, 1.03] |
| packet | 4 | 2.37 ms | 2.39 ms (×1.01 [0.86, 1.21]) | 0.40 ms (×0.17 [0.14, 0.21]) | 1.01 [0.87, 1.22] |
| pie | 2 | 3.28 ms | 3.20 ms (×0.97 [0.69, 1.05]) | 0.59 ms (×0.18 [0.13, 0.20]) | 0.97 [0.69, 1.05] |
| quadrant | 3 | 3.46 ms | 3.29 ms (×0.95 [0.88, 1.07]) | 0.55 ms (×0.16 [0.14, 0.20]) | 0.95 [0.88, 1.07] |
| radar | 3 | 3.68 ms | 3.60 ms (×0.98 [0.95, 1.10]) | 0.57 ms (×0.16 [0.14, 0.17]) | 0.98 [0.95, 1.09] |
| railroad | 0 | — (126/126 admitted) | — (126/126 admitted) | — (0/126 admitted) | — |
| requirement | 9 | 3.60 ms | 3.39 ms (×0.94 [0.89, 1.04]) | 3.35 ms (×0.93 [0.85, 1.00]) | 0.94 [0.89, 1.04] |
| sankey | 8 | 3.37 ms | 3.28 ms (×0.97 [0.90, 1.07]) | 0.61 ms (×0.18 [0.17, 0.21]) | 0.97 [0.90, 1.06] |
| sequence | 38 | 3.42 ms | 3.45 ms (×1.01 [0.97, 1.03]) | 0.59 ms (×0.17 [0.17, 0.18]) | 1.01 [0.97, 1.03] |
| state | 37 | 9.45 ms | 9.36 ms (×0.99 [0.94, 1.02]) | 7.15 ms (×0.76 [0.67, 0.83]) | 0.99 [0.94, 1.01] |
| swimlane | 0 | — (189/189 admitted) | — (189/189 admitted) | — (0/189 admitted) | — |
| timeline | 14 | 3.98 ms | 3.78 ms (×0.95 [0.87, 1.02]) | 0.56 ms (×0.14 [0.13, 0.16]) | 0.95 [0.87, 1.02] |
| treemap | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| treeview | 0 | — (112/112 admitted) | — (112/112 admitted) | — (0/112 admitted) | — |
| usecase | 0 | — (216/216 admitted) | — (216/216 admitted) | — (0/216 admitted) | — |
| venn | 0 | — (72/72 admitted) | — (72/72 admitted) | — (0/72 admitted) | — |
| wardley | 0 | — (171/171 admitted) | — (171/171 admitted) | — (0/171 admitted) | — |
| xychart | 7 | 4.71 ms | 4.61 ms (×0.98 [0.89, 1.05]) | 0.56 ms (×0.12 [0.10, 0.14]) | 0.98 [0.89, 1.05] |
| zenuml | 0 | — (131/131 admitted) | — (131/131 admitted) | — (0/131 admitted) | — |

**All families, thread CPU** — common-success subset: 454 sequences, 3961 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 454 | 3.59 [3.14, 3.90] ms | 3.46 [2.72, 4.63] s | reference | reference | 0.97 [0.91, 1.04] | 1.00 [0.97, 1.02] |
| AM head B | node | 454 | 3.48 [3.04, 3.82] ms | 3.45 [2.69, 4.65] s | 0.97 [0.91, 1.05] | 1.00 [0.97, 1.03] | 0.97 [0.91, 1.04] | 1.00 [0.97, 1.02] |
| ZM | node | 454 | 0.46 [0.25, 0.52] ms | 1.46 [1.17, 1.83] s | 0.13 [0.07, 0.15] | 0.42 [0.37, 0.48] | 0.97 [0.91, 1.04] | 1.00 [0.97, 1.02] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; ZM 3961 admitted, 0 drift.

### AM Main vs AM head

Agentic Mermaid only: head twins and Main.

**All families, wall** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 5.15 [4.88, 5.51] ms | 5.22 [4.48, 6.33] s | reference | reference | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] |
| AM head B | node | 644 | 5.09 [4.81, 5.45] ms | 5.22 [4.44, 6.32] s | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] |
| AM Main | node | 644 | 7.05 [6.73, 7.54] ms | 6.73 [5.91, 8.04] s | 1.37 [1.36, 1.39] | 1.29 [1.25, 1.33] | 0.99 [0.98, 1.00] | 1.00 [0.98, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A | AM head B | AM Main | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 8.15 ms | 8.45 ms (×1.04 [0.98, 1.10]) | 10.2 ms (×1.25 [1.20, 1.35]) | 1.04 [0.97, 1.10] |
| architecture | 16 | 15.2 ms | 15.6 ms (×1.03 [0.96, 1.09]) | 16.4 ms (×1.08 [1.01, 1.14]) | 1.03 [0.96, 1.09] |
| block | 31 | 2.48 ms | 2.33 ms (×0.94 [0.89, 1.00]) | 3.59 ms (×1.45 [1.38, 1.55]) | 0.94 [0.89, 1.00] |
| c4 | 14 | 17.1 ms | 17.3 ms (×1.01 [0.94, 1.07]) | 20.2 ms (×1.18 [1.12, 1.30]) | 1.01 [0.94, 1.07] |
| class | 39 | 4.85 ms | 4.88 ms (×1.01 [0.97, 1.03]) | 6.49 ms (×1.34 [1.27, 1.36]) | 1.01 [0.97, 1.03] |
| cynefin | 3 | 2.00 ms | 2.03 ms (×1.02 [0.85, 1.19]) | 3.10 ms (×1.55 [1.25, 1.83]) | 1.02 [0.85, 1.20] |
| er | 26 | 5.38 ms | 4.91 ms (×0.91 [0.87, 1.00]) | 6.75 ms (×1.26 [1.17, 1.34]) | 0.91 [0.87, 0.99] |
| eventmodeling | 14 | 3.31 ms | 3.33 ms (×1.01 [0.95, 1.07]) | 4.38 ms (×1.33 [1.25, 1.43]) | 1.01 [0.95, 1.08] |
| flowchart | 168 | 6.76 ms | 6.74 ms (×1.00 [0.98, 1.01]) | 9.64 ms (×1.43 [1.40, 1.47]) | 1.00 [0.98, 1.01] |
| gantt | 11 | 2.42 ms | 2.29 ms (×0.95 [0.88, 1.01]) | 3.19 ms (×1.32 [1.22, 1.42]) | 0.95 [0.88, 1.01] |
| gitgraph | 37 | 6.22 ms | 6.03 ms (×0.97 [0.94, 1.03]) | 7.80 ms (×1.25 [1.23, 1.32]) | 0.97 [0.94, 1.03] |
| ishikawa | 1 | 3.31 ms | 3.34 ms (×1.01) | 4.94 ms (×1.49) | 1.01 |
| journey | 1 | 6.58 ms | 6.10 ms (×0.93) | 8.93 ms (×1.36) | 0.93 |
| kanban | 3 | 2.81 ms | 2.88 ms (×1.03 [0.93, 1.13]) | 3.39 ms (×1.21 [1.03, 1.47]) | 1.03 [0.94, 1.13] |
| mindmap | 15 | 2.25 ms | 2.19 ms (×0.97 [0.92, 1.03]) | 3.07 ms (×1.37 [1.25, 1.48]) | 0.97 [0.92, 1.04] |
| packet | 4 | 2.37 ms | 2.39 ms (×1.01 [0.85, 1.22]) | 3.37 ms (×1.42 [1.15, 1.80]) | 1.01 [0.85, 1.21] |
| pie | 2 | 3.28 ms | 3.20 ms (×0.97 [0.69, 1.05]) | 4.22 ms (×1.28 [0.93, 1.40]) | 0.97 [0.75, 1.05] |
| quadrant | 3 | 3.46 ms | 3.29 ms (×0.95 [0.88, 1.06]) | 4.17 ms (×1.21 [1.10, 1.40]) | 0.95 [0.88, 1.06] |
| radar | 3 | 3.68 ms | 3.60 ms (×0.98 [0.95, 1.09]) | 4.82 ms (×1.31 [1.21, 1.51]) | 0.98 [0.95, 1.10] |
| railroad | 14 | 2.39 ms | 2.50 ms (×1.05 [0.95, 1.08]) | 3.68 ms (×1.54 [1.43, 1.63]) | 1.05 [0.95, 1.09] |
| requirement | 9 | 3.53 ms | 3.35 ms (×0.95 [0.89, 1.04]) | 4.65 ms (×1.31 [1.24, 1.43]) | 0.95 [0.88, 1.04] |
| sankey | 8 | 3.37 ms | 3.28 ms (×0.97 [0.90, 1.07]) | 4.70 ms (×1.40 [1.28, 1.59]) | 0.97 [0.90, 1.07] |
| sequence | 38 | 3.42 ms | 3.45 ms (×1.01 [0.97, 1.03]) | 5.25 ms (×1.54 [1.48, 1.59]) | 1.01 [0.97, 1.03] |
| state | 37 | 9.45 ms | 9.36 ms (×0.99 [0.94, 1.01]) | 12.6 ms (×1.34 [1.27, 1.38]) | 0.99 [0.94, 1.02] |
| swimlane | 21 | 8.44 ms | 8.27 ms (×0.98 [0.92, 1.06]) | 14.8 ms (×1.75 [1.57, 1.91]) | 0.98 [0.92, 1.05] |
| timeline | 14 | 3.98 ms | 3.78 ms (×0.95 [0.86, 1.02]) | 4.96 ms (×1.25 [1.17, 1.38]) | 0.95 [0.86, 1.02] |
| treemap | 8 | 2.93 ms | 2.94 ms (×1.00 [0.89, 1.10]) | 3.89 ms (×1.33 [1.18, 1.47]) | 1.00 [0.89, 1.10] |
| treeview | 13 | 1.82 ms | 1.87 ms (×1.03 [0.94, 1.08]) | 2.56 ms (×1.41 [1.26, 1.51]) | 1.03 [0.93, 1.08] |
| usecase | 24 | 8.45 ms | 8.71 ms (×1.03 [0.98, 1.07]) | 10.9 ms (×1.29 [1.22, 1.36]) | 1.03 [0.99, 1.06] |
| venn | 8 | 2.07 ms | 2.02 ms (×0.98 [0.85, 1.11]) | 2.61 ms (×1.26 [1.11, 1.46]) | 0.98 [0.85, 1.11] |
| wardley | 19 | 3.02 ms | 3.00 ms (×0.99 [0.94, 1.05]) | 4.29 ms (×1.42 [1.36, 1.54]) | 0.99 [0.94, 1.05] |
| xychart | 8 | 4.59 ms | 4.53 ms (×0.99 [0.90, 1.06]) | 6.25 ms (×1.36 [1.21, 1.52]) | 0.99 [0.90, 1.05] |
| zenuml | 16 | 3.93 ms | 3.82 ms (×0.97 [0.90, 1.02]) | 5.23 ms (×1.33 [1.25, 1.42]) | 0.97 [0.90, 1.02] |

**All families, thread CPU** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 2.98 [2.54, 3.17] ms | 4.13 [3.37, 5.20] s | reference | reference | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] |
| AM head B | node | 644 | 2.90 [2.56, 3.12] ms | 4.11 [3.33, 5.18] s | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] |
| AM Main | node | 644 | 4.73 [4.36, 5.10] ms | 5.54 [4.71, 6.81] s | 1.58 [1.57, 1.77] | 1.34 [1.29, 1.41] | 0.97 [0.93, 1.06] | 1.00 [0.97, 1.02] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift; AM Main 5776 admitted, 0 drift.

### AM head under Bun (own boundary)

The Bun twins carry their own A/A; Node head rows are listed for reference with ratios against Bun head A.

**All families, wall** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A (Bun) | bun | 644 | 5.92 [5.62, 6.31] ms | 5.50 [4.89, 6.43] s | reference | reference | 0.99 [0.98, 1.01] | 0.99 [0.98, 1.01] |
| AM head B (Bun) | bun | 644 | 5.88 [5.58, 6.27] ms | 5.47 [4.86, 6.39] s | 0.99 [0.98, 1.01] | 0.99 [0.98, 1.01] | 0.99 [0.98, 1.01] | 0.99 [0.98, 1.01] |
| AM head A | node | 644 | 5.15 [4.89, 5.52] ms | 5.22 [4.51, 6.38] s | 0.87 [0.86, 0.88] | 0.95 [0.91, 1.00] | 0.99 [0.98, 1.01] | 0.99 [0.98, 1.01] |
| AM head B | node | 644 | 5.09 [4.83, 5.45] ms | 5.22 [4.48, 6.40] s | 0.86 [0.85, 0.87] | 0.95 [0.90, 1.00] | 0.99 [0.98, 1.01] | 0.99 [0.98, 1.01] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A (Bun) | AM head B (Bun) | AM head A | AM head B | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 10.7 ms | 10.8 ms (×1.01 [0.95, 1.05]) | 8.15 ms (×0.76 [0.70, 0.84]) | 8.45 ms (×0.79 [0.72, 0.86]) | 1.01 [0.95, 1.05] |
| architecture | 16 | 17.3 ms | 17.5 ms (×1.01 [0.95, 1.06]) | 15.2 ms (×0.88 [0.79, 0.99]) | 15.6 ms (×0.90 [0.81, 1.00]) | 1.01 [0.96, 1.06] |
| block | 31 | 2.76 ms | 2.76 ms (×1.00 [0.93, 1.06]) | 2.48 ms (×0.90 [0.82, 0.94]) | 2.33 ms (×0.85 [0.78, 0.89]) | 1.00 [0.93, 1.06] |
| c4 | 14 | 18.8 ms | 18.6 ms (×0.99 [0.95, 1.05]) | 17.1 ms (×0.91 [0.84, 1.01]) | 17.3 ms (×0.92 [0.83, 1.03]) | 0.99 [0.95, 1.06] |
| class | 39 | 5.98 ms | 5.65 ms (×0.94 [0.91, 0.98]) | 4.85 ms (×0.81 [0.79, 0.86]) | 4.88 ms (×0.82 [0.79, 0.85]) | 0.94 [0.91, 0.98] |
| cynefin | 3 | 2.23 ms | 2.26 ms (×1.01 [0.82, 1.16]) | 2.00 ms (×0.90 [0.69, 1.09]) | 2.03 ms (×0.91 [0.69, 1.10]) | 1.01 [0.83, 1.16] |
| er | 26 | 6.21 ms | 6.10 ms (×0.98 [0.95, 1.03]) | 5.38 ms (×0.87 [0.82, 0.94]) | 4.91 ms (×0.79 [0.77, 0.87]) | 0.98 [0.95, 1.04] |
| eventmodeling | 14 | 3.98 ms | 3.95 ms (×0.99 [0.87, 1.12]) | 3.31 ms (×0.83 [0.73, 0.91]) | 3.33 ms (×0.84 [0.75, 0.92]) | 0.99 [0.87, 1.12] |
| flowchart | 168 | 7.72 ms | 7.71 ms (×1.00 [0.97, 1.02]) | 6.76 ms (×0.88 [0.84, 0.90]) | 6.74 ms (×0.87 [0.84, 0.90]) | 1.00 [0.97, 1.02] |
| gantt | 11 | 2.78 ms | 2.59 ms (×0.93 [0.83, 1.21]) | 2.42 ms (×0.87 [0.77, 0.97]) | 2.29 ms (×0.82 [0.72, 0.92]) | 0.93 [0.83, 1.22] |
| gitgraph | 37 | 6.70 ms | 6.68 ms (×1.00 [0.95, 1.03]) | 6.22 ms (×0.93 [0.88, 0.96]) | 6.03 ms (×0.90 [0.86, 0.95]) | 1.00 [0.95, 1.03] |
| ishikawa | 1 | 3.41 ms | 3.51 ms (×1.03) | 3.31 ms (×0.97) | 3.34 ms (×0.98) | 1.03 |
| journey | 1 | 7.52 ms | 6.66 ms (×0.89) | 6.58 ms (×0.87) | 6.10 ms (×0.81) | 0.89 |
| kanban | 3 | 2.94 ms | 2.94 ms (×1.00 [0.91, 1.25]) | 2.81 ms (×0.96 [0.81, 1.16]) | 2.88 ms (×0.98 [0.84, 1.19]) | 1.00 [0.92, 1.24] |
| mindmap | 15 | 2.51 ms | 2.48 ms (×0.99 [0.88, 1.12]) | 2.25 ms (×0.89 [0.78, 0.96]) | 2.19 ms (×0.87 [0.76, 0.94]) | 0.99 [0.87, 1.12] |
| packet | 4 | 2.59 ms | 2.64 ms (×1.02 [0.83, 1.21]) | 2.37 ms (×0.92 [0.76, 1.14]) | 2.39 ms (×0.92 [0.79, 1.14]) | 1.02 [0.82, 1.20] |
| pie | 2 | 3.53 ms | 3.81 ms (×1.08 [0.86, 1.23]) | 3.28 ms (×0.93 [0.77, 1.14]) | 3.20 ms (×0.90 [0.71, 1.12]) | 1.08 [0.86, 1.23] |
| quadrant | 3 | 3.74 ms | 3.78 ms (×1.01 [0.87, 1.14]) | 3.46 ms (×0.92 [0.74, 1.06]) | 3.29 ms (×0.88 [0.73, 1.02]) | 1.01 [0.87, 1.14] |
| radar | 3 | 4.15 ms | 4.01 ms (×0.97 [0.83, 1.17]) | 3.68 ms (×0.89 [0.73, 0.95]) | 3.60 ms (×0.87 [0.75, 0.97]) | 0.97 [0.83, 1.18] |
| railroad | 14 | 2.58 ms | 2.67 ms (×1.03 [0.91, 1.12]) | 2.39 ms (×0.93 [0.85, 1.01]) | 2.50 ms (×0.97 [0.86, 1.02]) | 1.03 [0.91, 1.14] |
| requirement | 9 | 4.12 ms | 4.18 ms (×1.02 [0.90, 1.12]) | 3.53 ms (×0.86 [0.76, 0.93]) | 3.35 ms (×0.81 [0.73, 0.90]) | 1.02 [0.90, 1.13] |
| sankey | 8 | 4.03 ms | 3.91 ms (×0.97 [0.86, 1.12]) | 3.37 ms (×0.84 [0.76, 0.93]) | 3.28 ms (×0.81 [0.73, 0.91]) | 0.97 [0.86, 1.11] |
| sequence | 38 | 4.11 ms | 4.09 ms (×0.99 [0.96, 1.05]) | 3.42 ms (×0.83 [0.79, 0.88]) | 3.45 ms (×0.84 [0.80, 0.88]) | 0.99 [0.96, 1.05] |
| state | 37 | 10.6 ms | 10.4 ms (×0.98 [0.95, 1.04]) | 9.45 ms (×0.89 [0.86, 0.96]) | 9.36 ms (×0.88 [0.84, 0.94]) | 0.98 [0.95, 1.04] |
| swimlane | 21 | 9.13 ms | 9.02 ms (×0.99 [0.94, 1.06]) | 8.44 ms (×0.92 [0.88, 1.03]) | 8.27 ms (×0.91 [0.87, 1.02]) | 0.99 [0.94, 1.06] |
| timeline | 14 | 4.20 ms | 4.16 ms (×0.99 [0.91, 1.09]) | 3.98 ms (×0.95 [0.85, 1.04]) | 3.78 ms (×0.90 [0.81, 0.96]) | 0.99 [0.91, 1.09] |
| treemap | 8 | 3.49 ms | 3.49 ms (×1.00 [0.88, 1.11]) | 2.93 ms (×0.84 [0.76, 0.97]) | 2.94 ms (×0.84 [0.75, 0.96]) | 1.00 [0.88, 1.11] |
| treeview | 13 | 2.08 ms | 2.09 ms (×1.01 [0.90, 1.16]) | 1.82 ms (×0.88 [0.80, 0.97]) | 1.87 ms (×0.90 [0.81, 0.97]) | 1.01 [0.90, 1.15] |
| usecase | 24 | 10.8 ms | 10.7 ms (×0.99 [0.95, 1.05]) | 8.45 ms (×0.79 [0.77, 0.85]) | 8.71 ms (×0.81 [0.80, 0.87]) | 0.99 [0.95, 1.04] |
| venn | 8 | 2.46 ms | 2.28 ms (×0.93 [0.83, 1.16]) | 2.07 ms (×0.84 [0.77, 1.03]) | 2.02 ms (×0.82 [0.74, 1.01]) | 0.93 [0.82, 1.17] |
| wardley | 19 | 3.57 ms | 3.57 ms (×1.00 [0.94, 1.10]) | 3.02 ms (×0.85 [0.80, 0.91]) | 3.00 ms (×0.84 [0.79, 0.91]) | 1.00 [0.94, 1.10] |
| xychart | 8 | 5.36 ms | 5.32 ms (×0.99 [0.93, 1.14]) | 4.59 ms (×0.86 [0.80, 0.93]) | 4.53 ms (×0.85 [0.79, 0.90]) | 0.99 [0.93, 1.14] |
| zenuml | 16 | 4.54 ms | 4.86 ms (×1.07 [0.97, 1.12]) | 3.93 ms (×0.87 [0.80, 0.93]) | 3.82 ms (×0.84 [0.77, 0.89]) | 1.07 [0.97, 1.12] |

**All families, thread CPU** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A (Bun) | bun | 644 | 3.56 [3.20, 3.87] ms | 4.31 [3.71, 5.23] s | reference | reference | 1.02 [0.94, 1.06] | 1.00 [0.98, 1.01] |
| AM head B (Bun) | bun | 644 | 3.62 [3.20, 3.87] ms | 4.30 [3.70, 5.21] s | 1.02 [0.95, 1.06] | 1.00 [0.98, 1.01] | 1.02 [0.94, 1.06] | 1.00 [0.98, 1.01] |
| AM head A | node | 644 | 2.98 [2.56, 3.17] ms | 4.13 [3.40, 5.25] s | 0.84 [0.75, 0.86] | 0.96 [0.90, 1.01] | 1.02 [0.94, 1.06] | 1.00 [0.98, 1.01] |
| AM head B | node | 644 | 2.90 [2.56, 3.12] ms | 4.11 [3.37, 5.28] s | 0.82 [0.76, 0.85] | 0.95 [0.89, 1.01] | 1.02 [0.94, 1.06] | 1.00 [0.98, 1.01] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A (Bun) 5776 admitted, 0 drift; AM head B (Bun) 5776 admitted, 0 drift; AM head A 5776 admitted, 0 drift; AM head B 5776 admitted, 0 drift.

### AM only: the agent's real step (verify + SVG + layout JSON)

Agentic Mermaid only; peers have no verify or layout API. Same sequences; each arm its own process.

**All families, wall** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A verify+SVG+layout | node | 644 | 16.4 [15.6, 17.6] ms | 15.9 [13.9, 18.8] s | reference | reference | 1.00 [0.99, 1.00] | 1.00 [0.98, 1.01] |
| AM head B verify+SVG+layout | node | 644 | 16.4 [15.6, 17.5] ms | 16.0 [13.8, 18.7] s | 1.00 [0.99, 1.00] | 1.00 [0.98, 1.01] | 1.00 [0.99, 1.00] | 1.00 [0.98, 1.01] |
| AM Main verify+SVG+layout | node | 644 | 16.1 [15.5, 17.0] ms | 13.6 [12.4, 15.0] s | 0.98 [0.96, 0.99] | 0.85 [0.79, 0.89] | 1.00 [0.99, 1.00] | 1.00 [0.98, 1.01] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A verify+SVG+layout | AM head B verify+SVG+layout | AM Main verify+SVG+layout | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 26.8 ms | 27.0 ms (×1.01 [0.96, 1.05]) | 22.2 ms (×0.83 [0.79, 0.87]) | 1.01 [0.96, 1.05] |
| architecture | 16 | 39.8 ms | 38.9 ms (×0.98 [0.94, 1.03]) | 28.4 ms (×0.71 [0.68, 0.76]) | 0.98 [0.94, 1.02] |
| block | 31 | 7.09 ms | 6.93 ms (×0.98 [0.95, 1.02]) | 8.05 ms (×1.13 [1.09, 1.18]) | 0.98 [0.95, 1.02] |
| c4 | 14 | 47.2 ms | 47.8 ms (×1.01 [0.96, 1.06]) | 38.2 ms (×0.81 [0.71, 0.90]) | 1.01 [0.96, 1.06] |
| class | 39 | 14.9 ms | 15.0 ms (×1.00 [0.98, 1.03]) | 15.0 ms (×1.01 [0.97, 1.04]) | 1.00 [0.98, 1.02] |
| cynefin | 3 | 6.51 ms | 6.71 ms (×1.03 [0.87, 1.15]) | 7.62 ms (×1.17 [0.99, 1.43]) | 1.03 [0.87, 1.16] |
| er | 26 | 16.2 ms | 16.1 ms (×1.00 [0.97, 1.03]) | 16.2 ms (×1.00 [0.97, 1.04]) | 1.00 [0.97, 1.03] |
| eventmodeling | 14 | 13.7 ms | 13.7 ms (×1.00 [0.94, 1.05]) | 14.6 ms (×1.07 [1.01, 1.12]) | 1.00 [0.94, 1.05] |
| flowchart | 168 | 20.4 ms | 20.3 ms (×1.00 [0.98, 1.01]) | 17.9 ms (×0.88 [0.85, 0.90]) | 1.00 [0.98, 1.01] |
| gantt | 11 | 8.55 ms | 8.47 ms (×0.99 [0.95, 1.06]) | 9.09 ms (×1.06 [0.97, 1.15]) | 0.99 [0.95, 1.07] |
| gitgraph | 37 | 23.5 ms | 23.4 ms (×1.00 [0.97, 1.03]) | 24.4 ms (×1.04 [1.00, 1.07]) | 1.00 [0.97, 1.03] |
| ishikawa | 1 | 11.7 ms | 11.0 ms (×0.95) | 13.8 ms (×1.18) | 0.95 |
| journey | 1 | 15.7 ms | 16.5 ms (×1.05) | 19.6 ms (×1.25) | 1.05 |
| kanban | 3 | 8.86 ms | 8.75 ms (×0.99 [0.90, 1.08]) | 10.1 ms (×1.13 [0.96, 1.31]) | 0.99 [0.89, 1.08] |
| mindmap | 15 | 6.74 ms | 6.85 ms (×1.02 [0.96, 1.05]) | 7.37 ms (×1.09 [1.05, 1.15]) | 1.02 [0.96, 1.05] |
| packet | 4 | 11.8 ms | 11.4 ms (×0.97 [0.90, 1.02]) | 12.7 ms (×1.08 [0.99, 1.15]) | 0.97 [0.90, 1.02] |
| pie | 2 | 10.9 ms | 11.2 ms (×1.03 [0.93, 1.11]) | 11.8 ms (×1.08 [0.98, 1.20]) | 1.03 [0.94, 1.11] |
| quadrant | 3 | 12.3 ms | 12.6 ms (×1.03 [0.96, 1.11]) | 13.0 ms (×1.05 [0.98, 1.11]) | 1.03 [0.96, 1.11] |
| radar | 3 | 15.3 ms | 15.7 ms (×1.03 [0.92, 1.09]) | 17.3 ms (×1.13 [0.99, 1.18]) | 1.03 [0.93, 1.09] |
| railroad | 14 | 7.35 ms | 7.45 ms (×1.01 [0.98, 1.07]) | 9.60 ms (×1.31 [1.25, 1.38]) | 1.01 [0.98, 1.07] |
| requirement | 9 | 11.8 ms | 11.3 ms (×0.96 [0.90, 1.02]) | 12.0 ms (×1.01 [0.97, 1.11]) | 0.96 [0.90, 1.02] |
| sankey | 8 | 12.2 ms | 12.4 ms (×1.02 [0.92, 1.07]) | 14.1 ms (×1.16 [1.05, 1.24]) | 1.02 [0.93, 1.07] |
| sequence | 38 | 10.8 ms | 10.7 ms (×0.99 [0.96, 1.02]) | 13.3 ms (×1.23 [1.19, 1.27]) | 0.99 [0.97, 1.02] |
| state | 37 | 29.3 ms | 28.9 ms (×0.99 [0.96, 1.01]) | 23.1 ms (×0.79 [0.76, 0.82]) | 0.99 [0.96, 1.01] |
| swimlane | 21 | 28.2 ms | 28.0 ms (×0.99 [0.93, 1.02]) | 28.3 ms (×1.00 [0.90, 1.07]) | 0.99 [0.93, 1.02] |
| timeline | 14 | 14.7 ms | 14.5 ms (×0.99 [0.94, 1.05]) | 15.9 ms (×1.09 [1.04, 1.17]) | 0.99 [0.94, 1.05] |
| treemap | 8 | 12.6 ms | 12.9 ms (×1.03 [0.90, 1.10]) | 14.0 ms (×1.11 [0.97, 1.22]) | 1.03 [0.90, 1.10] |
| treeview | 13 | 6.70 ms | 6.82 ms (×1.02 [0.95, 1.08]) | 8.01 ms (×1.20 [1.08, 1.27]) | 1.02 [0.94, 1.09] |
| usecase | 24 | 23.0 ms | 23.1 ms (×1.00 [0.97, 1.03]) | 19.9 ms (×0.86 [0.82, 0.89]) | 1.00 [0.97, 1.02] |
| venn | 8 | 6.98 ms | 6.61 ms (×0.95 [0.90, 1.13]) | 6.95 ms (×1.00 [0.94, 1.17]) | 0.95 [0.90, 1.14] |
| wardley | 19 | 9.52 ms | 9.53 ms (×1.00 [0.95, 1.06]) | 11.1 ms (×1.16 [1.10, 1.23]) | 1.00 [0.95, 1.06] |
| xychart | 8 | 17.9 ms | 17.3 ms (×0.97 [0.94, 1.05]) | 18.3 ms (×1.02 [0.98, 1.11]) | 0.97 [0.93, 1.05] |
| zenuml | 16 | 15.8 ms | 15.6 ms (×0.99 [0.94, 1.02]) | 17.7 ms (×1.12 [1.07, 1.15]) | 0.99 [0.94, 1.02] |

**All families, thread CPU** — common-success subset: 644 sequences, 5776 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A verify+SVG+layout | node | 644 | 14.0 [13.2, 15.1] ms | 14.7 [12.7, 17.5] s | reference | reference | 0.99 [0.99, 1.01] | 1.00 [0.98, 1.01] |
| AM head B verify+SVG+layout | node | 644 | 14.0 [13.2, 15.0] ms | 14.8 [12.6, 17.5] s | 0.99 [0.99, 1.01] | 1.00 [0.98, 1.01] | 0.99 [0.99, 1.01] | 1.00 [0.98, 1.01] |
| AM Main verify+SVG+layout | node | 644 | 13.9 [13.2, 14.8] ms | 12.3 [11.2, 13.8] s | 0.99 [0.97, 1.01] | 0.84 [0.77, 0.89] | 0.99 [0.99, 1.01] | 1.00 [0.98, 1.01] |

Admitted steps per arm (gate) and timed-call drift (an admitted step whose timed call failed or, for AM, hashed differently): AM head A verify+SVG+layout 5776 admitted, 0 drift; AM head B verify+SVG+layout 5776 admitted, 0 drift; AM Main verify+SVG+layout 5776 admitted, 0 drift.

## MCP server over stdio (agent client)

The client starts each server, initializes it, warms it with 30 calls outside the timed set, then for each step calls the server's verify tool and then its SVG render tool, timing each call from request write to response line (transport and JSON included). 3 rounds, fresh servers each round, arms interleaved per step. Mermaid 13, Pele and BM ship no MCP server; ZM ships one (`zombie-mermaid mcp`: `validate_mermaid`, `render_mermaid_svg`). AM tools: `verify` (parse, layout and checks) and `render_svg`; ZM's `validate_mermaid` only parses, so the step rows compare unequal work.

**Render call, all MCP servers** — common subset: 453 sequences, 3945 steps. AM head A: 5776/5776 admitted; AM head B: 5776/5776 admitted; AM Main: 5776/5776 admitted; ZM: 3961/5776 admitted.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 453 | 9.58 [9.01, 10.3] ms | 6.29 [5.48, 7.37] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM head B | node | 453 | 9.60 [9.00, 10.3] ms | 6.31 [5.48, 7.39] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM Main | node | 453 | 11.6 [11.0, 12.4] ms | 7.30 [6.42, 8.45] s | 1.21 [1.19, 1.23] | 1.16 [1.14, 1.19] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| ZM | node | 453 | 4.14 [3.84, 4.50] ms | 2.92 [2.59, 3.34] s | 0.43 [0.40, 0.46] | 0.46 [0.43, 0.51] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |

**Agent step = verify call + render call, all MCP servers** — common subset: 453 sequences, 3945 steps. AM head A: 5776/5776 admitted; AM head B: 5776/5776 admitted; AM Main: 5776/5776 admitted; ZM: 3961/5776 admitted.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 453 | 24.1 [22.6, 25.8] ms | 15.2 [13.4, 17.5] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM head B | node | 453 | 24.1 [22.6, 25.7] ms | 15.2 [13.4, 17.5] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM Main | node | 453 | 27.1 [25.5, 29.0] ms | 16.8 [14.9, 19.3] s | 1.13 [1.11, 1.14] | 1.11 [1.09, 1.13] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| ZM | node | 453 | 5.17 [4.87, 5.58] ms | 3.31 [2.95, 3.76] s | 0.22 [0.20, 0.23] | 0.22 [0.20, 0.24] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |

**Render call, AM head vs Main** — common subset: 643 sequences, 5758 steps. AM head A: 5776/5776 admitted; AM head B: 5776/5776 admitted; AM Main: 5776/5776 admitted.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 643 | 9.02 [8.58, 9.60] ms | 8.13 [7.27, 9.30] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM head B | node | 643 | 9.02 [8.57, 9.59] ms | 8.11 [7.25, 9.28] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM Main | node | 643 | 11.1 [10.6, 11.7] ms | 9.58 [8.68, 10.8] s | 1.23 [1.21, 1.24] | 1.18 [1.16, 1.20] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |

## Docs build (fresh process renders every real diagram once)

Each process imports the package and renders all 656 real diagrams once, in corpus order, as a static-site build does; 5 processes per arm, arms in a seeded shuffled order per repetition. Wall is spawn to exit (process start, import, every render, exit); CPU is the process's user + system time; peak RSS is the process maximum. Whole-run figures include each project's failed inputs (unequal work); the equal-work columns sum the in-process render times over the 294 diagrams every arm renders.

| arm | runtime | processes | admitted/inputs | wall s (median) | CPU s | peak RSS MB | wall ratio vs head A [95%] | A/A wall | equal-work render s | equal-work ratio [95%] | A/A equal-work |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 5 | 656/656 | 5.87 | 10.4 | 361 | reference | 1.00 [0.94, 1.09] | 2.48 | reference | 1.00 [0.90, 1.10] |
| AM head A (Bun) | bun | 5 | 656/656 | 5.85 | 12.9 | 441 | 1.00 [0.92, 1.03] | 1.00 [0.94, 1.09] | 2.67 | 1.07 [1.00, 1.13] | 1.00 [0.90, 1.10] |
| AM head B | node | 5 | 656/656 | 5.84 | 10.3 | 361 | 1.00 [0.94, 1.09] | 1.00 [0.94, 1.09] | 2.48 | 1.00 [0.90, 1.10] | 1.00 [0.90, 1.10] |
| AM head B (Bun) | bun | 5 | 656/656 | 5.76 | 12.6 | 441 | 0.98 [0.93, 1.07] | 1.00 [0.94, 1.09] | 2.63 | 1.06 [0.99, 1.18] | 1.00 [0.90, 1.10] |
| AM Main | node | 5 | 656/656 | 7.80 | 13.5 | 420 | 1.33 [1.26, 1.40] | 1.00 [0.94, 1.09] | 3.38 | 1.36 [1.27, 1.45] | 1.00 [0.90, 1.10] |
| Mermaid 13 | node | 5 | 655/656 | 2.20 | 3.49 | 297 | 0.37 [0.35, 0.40] | 1.00 [0.94, 1.09] | 0.45 | 0.18 [0.17, 0.20] | 1.00 [0.90, 1.10] |
| Pele | node | 5 | 638/656 | 0.53 | 0.90 | 112 | 0.09 [0.08, 0.10] | 1.00 [0.94, 1.09] | 0.19 | 0.08 [0.07, 0.09] | 1.00 [0.90, 1.10] |
| BM | node | 5 | 295/656 | 1.83 | 3.35 | 191 | 0.31 [0.29, 0.33] | 1.00 [0.94, 1.09] | 1.66 | 0.67 [0.62, 0.72] | 1.00 [0.90, 1.10] |
| ZM | node | 5 | 460/656 | 2.51 | 4.57 | 210 | 0.43 [0.41, 0.45] | 1.00 [0.94, 1.09] | 1.65 | 0.66 [0.62, 0.68] | 1.00 [0.90, 1.10] |

**Per family, equal-work** (summed in-process render ms per process, median over processes; diagrams every arm renders)

| family | diagrams | AM head A | AM head A (Bun) | AM head B | AM head B (Bun) | AM Main | Mermaid 13 | Pele | BM | ZM |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0/16 | — | — | — | — | — | — | — | — | — |
| architecture | 0/16 | — | — | — | — | — | — | — | — | — |
| block | 0/31 | — | — | — | — | — | — | — | — | — |
| c4 | 0/14 | — | — | — | — | — | — | — | — | — |
| class | 33/39 | 153 ms | 183 ms | 155 ms | 185 ms | 201 ms | 37.3 ms | 11.0 ms | 104 ms | 118 ms |
| cynefin | 0/3 | — | — | — | — | — | — | — | — | — |
| er | 22/26 | 103 ms | 111 ms | 103 ms | 115 ms | 130 ms | 34.8 ms | 9.64 ms | 70.7 ms | 64.9 ms |
| eventmodeling | 0/14 | — | — | — | — | — | — | — | — | — |
| fixture | 4/5 | 63.8 ms | 48.5 ms | 54.8 ms | 50.9 ms | 78.2 ms | 5.78 ms | 4.07 ms | 37.5 ms | 30.3 ms |
| flowchart | 160/175 | 1545 ms | 1623 ms | 1500 ms | 1564 ms | 2142 ms | 218 ms | 114 ms | 1149 ms | 1054 ms |
| gantt | 0/11 | — | — | — | — | — | — | — | — | — |
| gitgraph | 0/37 | — | — | — | — | — | — | — | — | — |
| ishikawa | 0/1 | — | — | — | — | — | — | — | — | — |
| journey | 0/1 | — | — | — | — | — | — | — | — | — |
| kanban | 0/3 | — | — | — | — | — | — | — | — | — |
| mindmap | 0/15 | — | — | — | — | — | — | — | — | — |
| packet | 0/4 | — | — | — | — | — | — | — | — | — |
| pie | 0/2 | — | — | — | — | — | — | — | — | — |
| quadrant | 0/3 | — | — | — | — | — | — | — | — | — |
| radar | 0/3 | — | — | — | — | — | — | — | — | — |
| railroad | 0/14 | — | — | — | — | — | — | — | — | — |
| requirement | 0/9 | — | — | — | — | — | — | — | — | — |
| sankey | 0/8 | — | — | — | — | — | — | — | — | — |
| sequence | 37/38 | 176 ms | 192 ms | 167 ms | 200 ms | 214 ms | 62.7 ms | 13.9 ms | 7.08 ms | 19.2 ms |
| state | 35/37 | 458 ms | 512 ms | 446 ms | 519 ms | 645 ms | 68.2 ms | 35.5 ms | 300 ms | 346 ms |
| swimlane | 0/21 | — | — | — | — | — | — | — | — | — |
| timeline | 0/14 | — | — | — | — | — | — | — | — | — |
| treemap | 0/8 | — | — | — | — | — | — | — | — | — |
| treeview | 0/13 | — | — | — | — | — | — | — | — | — |
| usecase | 0/24 | — | — | — | — | — | — | — | — | — |
| venn | 0/8 | — | — | — | — | — | — | — | — | — |
| wardley | 0/19 | — | — | — | — | — | — | — | — | — |
| xychart | 3/8 | 23.5 ms | 19.4 ms | 23.5 ms | 20.2 ms | 30.6 ms | 20.4 ms | 2.53 ms | 3.94 ms | 3.74 ms |
| zenuml | 0/16 | — | — | — | — | — | — | — | — | — |

**Per family, pairwise** (each arm against AM head A on the diagrams both render: summed render-time ratio, diagrams in brackets; A/A is head B against head A on the diagrams head A renders)

| family | head A ms (diagrams) | AM head A (Bun) | AM head B | AM head B (Bun) | AM Main | Mermaid 13 | Pele | BM | ZM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 125 (16) | 1.20× (16) | 0.98× (16) | 1.23× (16) | 1.38× (16) | 0.38× (16) | 0.13× (16) | — (0/16) | — (0/16) | 0.98× |
| architecture | 271 (16) | 1.00× (16) | 1.09× (16) | 1.04× (16) | 1.12× (16) | 0.22× (16) | 0.04× (16) | — (0/16) | 0.05× (16) | 1.09× |
| block | 73.5 (31) | 0.93× (31) | 0.99× (31) | 0.99× (31) | 1.37× (31) | 0.54× (31) | 0.10× (31) | — (0/31) | — (0/31) | 0.99× |
| c4 | 722 (14) | 0.74× (14) | 1.02× (14) | 0.72× (14) | 1.09× (14) | 0.21× (13) | 0.03× (13) | — (0/14) | 0.30× (13) | 1.02× |
| class | 234 (39) | 1.12× (39) | 1.00× (39) | 1.14× (39) | 1.25× (39) | 0.33× (39) | 0.08× (39) | 0.68× (33) | 0.67× (39) | 1.00× |
| cynefin | 10.1 (3) | 0.83× (3) | 0.92× (3) | 0.85× (3) | 1.35× (3) | 1.54× (3) | 0.28× (3) | — (0/3) | — (0/3) | 0.92× |
| er | 141 (26) | 1.08× (26) | 1.03× (26) | 1.12× (26) | 1.24× (26) | 0.41× (26) | 0.10× (26) | 0.69× (22) | 0.60× (26) | 1.03× |
| eventmodeling | 53.5 (14) | 0.75× (14) | 0.95× (14) | 0.77× (14) | 1.32× (14) | 0.63× (14) | 0.10× (14) | — (0/14) | — (0/14) | 0.95× |
| fixture | 71.0 (5) | 0.79× (5) | 0.86× (5) | 0.82× (5) | 1.24× (5) | 0.11× (5) | 0.07× (5) | 0.59× (4) | 0.48× (5) | 0.86× |
| flowchart | 1949 (175) | 1.04× (175) | 0.97× (175) | 1.01× (175) | 1.35× (175) | 0.16× (175) | 0.07× (175) | 0.74× (160) | 0.70× (169) | 0.97× |
| gantt | 43.1 (11) | 1.00× (11) | 0.98× (11) | 0.93× (11) | 1.38× (11) | 0.84× (11) | 0.21× (11) | — (0/11) | 0.27× (11) | 0.98× |
| gitgraph | 225 (37) | 1.06× (37) | 1.02× (37) | 1.06× (37) | 1.39× (37) | 0.30× (37) | 0.06× (37) | — (0/37) | 0.10× (37) | 1.02× |
| ishikawa | 6.67 (1) | 0.79× (1) | 0.97× (1) | 0.84× (1) | 1.34× (1) | 1.58× (1) | 0.18× (1) | — (0/1) | — (0/1) | 0.97× |
| journey | 15.3 (1) | 0.99× (1) | 0.99× (1) | 1.06× (1) | 1.20× (1) | 0.98× (1) | 0.08× (1) | — (0/1) | 0.17× (1) | 0.99× |
| kanban | 14.7 (3) | 0.91× (3) | 0.95× (3) | 0.95× (3) | 1.16× (3) | 1.17× (3) | 0.12× (3) | — (0/3) | 0.35× (3) | 0.95× |
| mindmap | 42.2 (15) | 1.07× (15) | 1.06× (15) | 1.05× (15) | 1.45× (15) | 0.75× (15) | 0.09× (15) | — (0/15) | 0.46× (15) | 1.06× |
| packet | 13.5 (4) | 0.87× (4) | 0.99× (4) | 0.92× (4) | 1.37× (4) | 1.04× (4) | 0.17× (4) | — (0/4) | 0.19× (4) | 0.99× |
| pie | 13.2 (2) | 1.43× (2) | 1.02× (2) | 1.37× (2) | 1.25× (2) | 1.12× (2) | 0.18× (2) | — (0/2) | 0.24× (2) | 1.02× |
| quadrant | 17.6 (3) | 0.91× (3) | 1.04× (3) | 1.84× (3) | 1.34× (3) | 1.16× (3) | 0.17× (3) | — (0/3) | 0.21× (3) | 1.04× |
| radar | 20.5 (3) | 0.83× (3) | 0.99× (3) | 0.85× (3) | 1.25× (3) | 0.80× (3) | 0.13× (3) | — (0/3) | 0.17× (3) | 0.99× |
| railroad | 39.9 (14) | 0.87× (14) | 0.99× (14) | 0.91× (14) | 1.66× (14) | 1.20× (14) | 0.19× (14) | — (0/14) | — (0/14) | 0.99× |
| requirement | 39.8 (9) | 1.12× (9) | 1.02× (9) | 1.04× (9) | 1.30× (9) | 0.82× (9) | 0.18× (9) | — (0/9) | 0.82× (9) | 1.02× |
| sankey | 52.1 (8) | 0.93× (8) | 0.98× (8) | 0.94× (8) | 1.24× (8) | 0.44× (8) | 0.17× (8) | — (0/8) | 0.20× (8) | 0.98× |
| sequence | 185 (38) | 1.09× (38) | 0.95× (38) | 1.14× (38) | 1.22× (38) | 0.35× (38) | 0.08× (38) | 0.04× (37) | 0.11× (38) | 0.95× |
| state | 497 (37) | 1.10× (37) | 0.98× (37) | 1.13× (37) | 1.39× (37) | 0.19× (37) | 0.08× (37) | 0.66× (35) | 0.74× (37) | 0.98× |
| swimlane | 247 (21) | 0.91× (21) | 0.88× (21) | 0.88× (21) | 1.70× (21) | 1.50× (21) | 0.12× (20) | — (0/21) | — (0/21) | 0.88× |
| timeline | 59.2 (14) | 1.08× (14) | 1.04× (14) | 1.04× (14) | 1.44× (14) | 0.47× (14) | 0.08× (14) | — (0/14) | 0.15× (14) | 1.04× |
| treemap | 32.6 (8) | 0.80× (8) | 0.94× (8) | 0.82× (8) | 1.10× (8) | 0.82× (8) | 0.12× (8) | — (0/8) | — (0/8) | 0.94× |
| treeview | 27.0 (13) | 0.90× (13) | 0.92× (13) | 0.94× (13) | 1.37× (13) | 1.35× (13) | 0.17× (13) | — (0/13) | — (0/13) | 0.92× |
| usecase | 174 (24) | 1.14× (24) | 0.99× (24) | 1.19× (24) | 1.31× (24) | 0.43× (24) | 0.12× (24) | — (0/24) | — (0/24) | 0.99× |
| venn | 29.7 (8) | 0.77× (8) | 1.06× (8) | 0.81× (8) | 0.98× (8) | 1.73× (8) | 0.36× (8) | — (0/8) | — (0/8) | 1.06× |
| wardley | 66.4 (19) | 0.92× (19) | 0.94× (19) | 0.99× (19) | 1.50× (19) | 0.57× (19) | 0.11× (19) | — (0/19) | — (0/19) | 0.94× |
| xychart | 54.2 (8) | 0.79× (8) | 0.98× (8) | 0.83× (8) | 1.28× (8) | 0.57× (8) | 0.08× (8) | 0.15× (4) | 0.12× (7) | 0.98× |
| zenuml | 57.0 (16) | 0.93× (16) | 1.03× (16) | 0.91× (16) | 1.68× (16) | 1.15× (16) | — (0/16) | — (0/16) | — (0/16) | 1.03× |

## One-shot (fresh process: start, import, first render, exit)

Diagram: `official/flowchart:flowchart.md#84` (60 bytes). 30 runs per command after one untimed run, commands interleaved in a seeded shuffled order per run. Wall is spawn to exit; library rows also report the in-process import and first-render times. CLIs are invoked as their installed bin files under Node (`npx` resolution excluded). Pele and BM ship no CLI. mmdc drives headless Chrome (/usr/bin/google-chrome), which is what Mermaid CLI users get; it renders with the Mermaid its own package depends on.

**Library: import + first render**

| command | runtime | runs | wall ms median [95%] | import ms | first render ms | ratio vs AM head A library [95%] | A/A [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A library | node | 30 | 335 [328, 346] | 173 | 113 | — | 0.96 [0.93, 1.00] |
| AM head A (Bun) library | bun | 30 | 309 [297, 316] | 164 | 112 | 0.92 [0.88, 0.95] | 0.96 [0.93, 1.00] |
| AM head B library | node | 30 | 322 [317, 330] | 171 | 110 | 0.96 [0.93, 0.99] | 0.96 [0.93, 1.00] |
| AM head B (Bun) library | bun | 30 | 313 [296, 324] | 162 | 115 | 0.93 [0.88, 0.98] | 0.96 [0.93, 1.00] |
| AM Main library | node | 30 | 409 [393, 417] | 224 | 139 | 1.22 [1.17, 1.25] | 0.96 [0.93, 1.00] |
| Mermaid 13 library | node | 30 | 201 [196, 209] | 79.6 | 71.3 | 0.60 [0.58, 0.63] | 0.96 [0.93, 1.00] |
| Pele library | node | 30 | 79.5 [77.8, 83.4] | 28.8 | 11.6 | 0.24 [0.23, 0.25] | 0.96 [0.93, 1.00] |
| BM library | node | 30 | 278 [267, 295] | 82.5 | 153 | 0.83 [0.79, 0.88] | 0.96 [0.93, 1.00] |
| ZM library | node | 30 | 307 [296, 316] | 109 | 149 | 0.92 [0.88, 0.95] | 0.96 [0.93, 1.00] |

**CLI: as typed**

| command | runtime | runs | wall ms median [95%] | ratio vs AM head A CLI [95%] | A/A [95%] |
| --- | ---: | ---: | ---: | ---: | ---: |
| AM head A CLI | node | 30 | 301 [290, 308] | — | 1.03 [0.98, 1.07] |
| AM head B CLI | node | 30 | 309 [298, 314] | 1.03 [0.98, 1.07] | 1.03 [0.98, 1.07] |
| AM Main CLI | node | 30 | 376 [369, 389] | 1.25 [1.21, 1.32] | 1.03 [0.98, 1.07] |
| Mermaid 13 CLI | node | 30 | 197 [195, 202] | 0.66 [0.64, 0.69] | 1.03 [0.98, 1.07] |
| ZM CLI | node | 30 | 460 [443, 476] | 1.53 [1.46, 1.61] | 1.03 [0.98, 1.07] |
| Mermaid CLI mmdc 12.2.0 (mermaid 12.4.1) | node + headless Chrome | 30 | 1469 [1445, 1512] | 4.88 [4.73, 5.12] | 1.03 [0.98, 1.07] |

