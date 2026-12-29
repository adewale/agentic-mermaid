# Real-usage performance

Revision 0427c2a98; AM head ceb80ef4b (ceb80ef4b63fdfa5fa2998f0f210f3e13d21936c), AM Main 78dc57487; 4 × Intel(R) Xeon(R) Processor @ 2.10GHz; Bun 1.4.5, Node v24.19.0. Full run.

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

## Agentic Mermaid lanes (warm persistent process)

Each lane times one more call an agent or program makes, in a persistent Node process per arm and lane, after 30 warm-up calls on sources outside the timed set (each with a comment of its own); 3 rounds, fresh processes each round, arms interleaved per step in a seeded shuffled order. The clock is inside the process around the call alone. A step is timed when the call returns an SVG equal to the arm's gate render; any other step-round is counted with its reason. The library lanes use every edit sequence; preview and Code Mode every 3rd sequence (215 sequences, 1924 steps). Peers have no such calls.

### Library step, receipts not serialized

`verifyMermaid`, `renderMermaidSVGWithReceipt` and `layoutMermaidWithReceipt` with the layout serialized to JSON; the receipts are computed and not read.

**All families, wall** — common-success subset: 644 sequences, 5775 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A step | node | 644 | 9.90 [9.40, 10.5] ms | 8.89 [8.03, 10.1] s | reference | reference | 1.00 [0.99, 1.01] | 0.99 [0.98, 1.01] |
| AM head B step | node | 644 | 9.88 [9.39, 10.5] ms | 8.83 [8.00, 10.0] s | 1.00 [0.99, 1.01] | 0.99 [0.98, 1.01] | 1.00 [0.99, 1.01] | 0.99 [0.98, 1.01] |
| AM Main step | node | 644 | 15.6 [15.0, 16.5] ms | 13.2 [12.0, 14.7] s | 1.58 [1.56, 1.60] | 1.48 [1.44, 1.51] | 1.00 [0.99, 1.01] | 0.99 [0.98, 1.01] |
| AM prev step | node | 644 | 9.91 [9.42, 10.5] ms | 8.86 [8.01, 10.1] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 0.99 [0.98, 1.01] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A step | AM head B step | AM Main step | AM prev step | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 16.1 ms | 16.2 ms (×1.01 [0.97, 1.04]) | 22.1 ms (×1.37 [1.30, 1.43]) | 16.3 ms (×1.01 [0.96, 1.05]) | 1.01 [0.97, 1.05] |
| architecture | 16 | 18.6 ms | 18.9 ms (×1.02 [0.96, 1.05]) | 26.8 ms (×1.44 [1.36, 1.50]) | 18.7 ms (×1.01 [0.95, 1.03]) | 1.02 [0.96, 1.05] |
| block | 31 | 4.31 ms | 4.39 ms (×1.02 [0.96, 1.06]) | 7.81 ms (×1.81 [1.72, 1.87]) | 4.30 ms (×1.00 [0.95, 1.06]) | 1.02 [0.97, 1.06] |
| c4 | 14 | 24.4 ms | 23.8 ms (×0.98 [0.96, 1.04]) | 36.3 ms (×1.49 [1.39, 1.58]) | 24.0 ms (×0.99 [0.97, 1.06]) | 0.98 [0.95, 1.04] |
| class | 39 | 8.44 ms | 8.73 ms (×1.03 [1.00, 1.06]) | 14.2 ms (×1.68 [1.61, 1.76]) | 8.58 ms (×1.02 [0.98, 1.04]) | 1.03 [1.00, 1.05] |
| cynefin | 3 | 4.13 ms | 4.29 ms (×1.04 [0.86, 1.15]) | 8.27 ms (×2.00 [1.65, 2.17]) | 4.19 ms (×1.02 [0.84, 1.12]) | 1.04 [0.85, 1.14] |
| er | 26 | 9.30 ms | 9.13 ms (×0.98 [0.95, 1.01]) | 16.0 ms (×1.72 [1.64, 1.79]) | 9.28 ms (×1.00 [0.97, 1.03]) | 0.98 [0.95, 1.01] |
| eventmodeling | 14 | 10.9 ms | 10.5 ms (×0.96 [0.92, 1.04]) | 15.3 ms (×1.40 [1.33, 1.46]) | 10.8 ms (×0.99 [0.95, 1.04]) | 0.96 [0.92, 1.03] |
| flowchart | 168 | 11.9 ms | 11.8 ms (×0.99 [0.98, 1.01]) | 17.1 ms (×1.44 [1.42, 1.47]) | 11.9 ms (×1.00 [0.99, 1.02]) | 0.99 [0.98, 1.01] |
| gantt | 11 | 5.61 ms | 5.60 ms (×1.00 [0.96, 1.04]) | 8.67 ms (×1.55 [1.36, 1.75]) | 5.74 ms (×1.02 [0.98, 1.08]) | 1.00 [0.96, 1.04] |
| gitgraph | 37 | 14.8 ms | 15.1 ms (×1.02 [0.98, 1.03]) | 24.2 ms (×1.63 [1.53, 1.72]) | 14.8 ms (×1.00 [0.97, 1.02]) | 1.02 [0.98, 1.03] |
| ishikawa | 1 | 6.95 ms | 7.11 ms (×1.02) | 15.1 ms (×2.18) | 7.55 ms (×1.09) | 1.02 |
| journey | 1 | 8.90 ms | 8.76 ms (×0.98) | 18.7 ms (×2.10) | 8.85 ms (×0.99) | 0.98 |
| kanban | 3 | 6.64 ms | 6.42 ms (×0.97 [0.89, 1.05]) | 9.77 ms (×1.47 [1.30, 1.72]) | 6.50 ms (×0.98 [0.90, 1.10]) | 0.97 [0.89, 1.05] |
| mindmap | 15 | 4.35 ms | 4.22 ms (×0.97 [0.94, 1.03]) | 7.29 ms (×1.68 [1.55, 1.84]) | 4.27 ms (×0.98 [0.94, 1.03]) | 0.97 [0.94, 1.03] |
| packet | 4 | 9.21 ms | 9.12 ms (×0.99 [0.92, 1.10]) | 12.3 ms (×1.34 [1.12, 1.65]) | 9.08 ms (×0.99 [0.91, 1.08]) | 0.99 [0.92, 1.09] |
| pie | 2 | 7.82 ms | 7.48 ms (×0.96 [0.91, 1.02]) | 11.6 ms (×1.49 [1.23, 1.79]) | 7.59 ms (×0.97 [0.91, 1.05]) | 0.96 [0.91, 1.02] |
| quadrant | 3 | 8.96 ms | 9.02 ms (×1.01 [0.93, 1.07]) | 12.8 ms (×1.43 [1.22, 1.64]) | 9.11 ms (×1.02 [0.92, 1.07]) | 1.01 [0.93, 1.07] |
| radar | 3 | 11.4 ms | 11.5 ms (×1.00 [0.95, 1.05]) | 17.0 ms (×1.49 [1.24, 1.93]) | 12.0 ms (×1.05 [0.97, 1.10]) | 1.00 [0.94, 1.04] |
| railroad | 14 | 4.46 ms | 4.54 ms (×1.02 [0.96, 1.08]) | 9.37 ms (×2.10 [2.01, 2.26]) | 4.54 ms (×1.02 [0.95, 1.06]) | 1.02 [0.96, 1.08] |
| requirement | 9 | 7.25 ms | 7.25 ms (×1.00 [0.96, 1.05]) | 11.6 ms (×1.60 [1.48, 1.72]) | 7.55 ms (×1.04 [1.00, 1.08]) | 1.00 [0.96, 1.04] |
| sankey | 8 | 7.55 ms | 7.87 ms (×1.04 [0.92, 1.10]) | 13.1 ms (×1.74 [1.43, 2.05]) | 7.86 ms (×1.04 [0.92, 1.13]) | 1.04 [0.93, 1.10] |
| sequence | 38 | 6.46 ms | 6.43 ms (×1.00 [0.96, 1.02]) | 12.6 ms (×1.95 [1.88, 2.02]) | 6.58 ms (×1.02 [0.98, 1.04]) | 1.00 [0.96, 1.02] |
| state | 37 | 16.1 ms | 15.7 ms (×0.98 [0.96, 1.04]) | 22.2 ms (×1.38 [1.35, 1.46]) | 15.7 ms (×0.98 [0.95, 1.01]) | 0.98 [0.96, 1.03] |
| swimlane | 21 | 17.3 ms | 16.8 ms (×0.97 [0.92, 1.03]) | 28.5 ms (×1.65 [1.52, 1.74]) | 16.7 ms (×0.97 [0.91, 1.02]) | 0.97 [0.93, 1.04] |
| timeline | 14 | 9.19 ms | 9.22 ms (×1.00 [0.96, 1.03]) | 15.3 ms (×1.66 [1.48, 1.85]) | 9.31 ms (×1.01 [0.97, 1.04]) | 1.00 [0.96, 1.03] |
| treemap | 8 | 9.92 ms | 9.91 ms (×1.00 [0.94, 1.05]) | 14.4 ms (×1.45 [1.29, 1.59]) | 9.81 ms (×0.99 [0.94, 1.04]) | 1.00 [0.94, 1.05] |
| treeview | 13 | 4.70 ms | 4.68 ms (×1.00 [0.95, 1.06]) | 8.07 ms (×1.72 [1.51, 1.96]) | 4.82 ms (×1.03 [0.97, 1.06]) | 1.00 [0.96, 1.07] |
| usecase | 24 | 12.4 ms | 12.8 ms (×1.03 [0.99, 1.05]) | 19.2 ms (×1.54 [1.47, 1.61]) | 12.5 ms (×1.01 [0.98, 1.04]) | 1.03 [0.99, 1.05] |
| venn | 8 | 4.38 ms | 4.42 ms (×1.01 [0.95, 1.09]) | 6.79 ms (×1.55 [1.38, 1.73]) | 4.56 ms (×1.04 [0.97, 1.11]) | 1.01 [0.96, 1.09] |
| wardley | 19 | 5.97 ms | 5.87 ms (×0.98 [0.95, 1.04]) | 11.1 ms (×1.85 [1.79, 1.96]) | 6.01 ms (×1.01 [0.96, 1.06]) | 0.98 [0.95, 1.04] |
| xychart | 8 | 11.1 ms | 11.2 ms (×1.00 [0.94, 1.06]) | 17.8 ms (×1.60 [1.44, 1.82]) | 11.1 ms (×1.00 [0.93, 1.05]) | 1.00 [0.94, 1.06] |
| zenuml | 16 | 11.2 ms | 11.3 ms (×1.00 [0.96, 1.03]) | 17.2 ms (×1.53 [1.42, 1.59]) | 11.2 ms (×0.99 [0.95, 1.02]) | 1.00 [0.96, 1.03] |

**All families, thread CPU** — common-success subset: 644 sequences, 5775 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A step | node | 644 | 7.47 [6.86, 8.00] ms | 7.72 [6.84, 8.89] s | reference | reference | 1.01 [0.99, 1.05] | 0.99 [0.98, 1.01] |
| AM head B step | node | 644 | 7.53 [7.00, 8.06] ms | 7.67 [6.83, 8.84] s | 1.01 [0.99, 1.05] | 0.99 [0.98, 1.01] | 1.01 [0.99, 1.05] | 0.99 [0.98, 1.01] |
| AM Main step | node | 644 | 13.4 [12.7, 14.2] ms | 12.0 [10.9, 13.5] s | 1.80 [1.76, 1.88] | 1.55 [1.50, 1.60] | 1.01 [0.99, 1.05] | 0.99 [0.98, 1.01] |
| AM prev step | node | 644 | 7.50 [6.98, 8.06] ms | 7.69 [6.83, 8.89] s | 1.00 [0.99, 1.05] | 1.00 [0.99, 1.01] | 1.01 [0.99, 1.05] | 0.99 [0.98, 1.01] |

Timed steps per arm (a scheduled step is one the arm's gate admitted; an untimed step-round failed, or for AM hashed differently from the gate render): AM head A step 5776/5776 timed in every round, 0 untimed step-rounds (—); AM head B step 5776/5776 timed in every round, 0 untimed step-rounds (—); AM Main step 5775/5775 timed in every round, 0 untimed step-rounds (—); AM prev step 5775/5775 timed in every round, 0 untimed step-rounds (—).

### Library step, both receipts serialized

The step above, and both receipts (render and layout) serialized to JSON, as a program reading them does.

**All families, wall** — common-success subset: 644 sequences, 5775 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A step+receipts | node | 644 | 16.8 [15.9, 17.9] ms | 16.2 [14.2, 19.1] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM head B step+receipts | node | 644 | 16.8 [15.9, 17.9] ms | 16.2 [14.2, 19.3] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM Main step+receipts | node | 644 | 15.9 [15.2, 16.8] ms | 13.3 [12.2, 14.7] s | 0.95 [0.93, 0.96] | 0.82 [0.77, 0.87] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM prev step+receipts | node | 644 | 16.8 [16.0, 17.9] ms | 16.2 [14.2, 19.1] s | 1.00 [1.00, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A step+receipts | AM head B step+receipts | AM Main step+receipts | AM prev step+receipts | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 16 | 28.3 ms | 27.9 ms (×0.99 [0.96, 1.03]) | 22.0 ms (×0.78 [0.75, 0.83]) | 28.1 ms (×0.99 [0.98, 1.03]) | 0.99 [0.97, 1.03] |
| architecture | 16 | 39.9 ms | 40.4 ms (×1.01 [0.98, 1.06]) | 27.6 ms (×0.69 [0.66, 0.73]) | 40.6 ms (×1.02 [0.99, 1.05]) | 1.01 [0.98, 1.05] |
| block | 31 | 7.43 ms | 7.31 ms (×0.98 [0.97, 1.01]) | 8.09 ms (×1.09 [1.07, 1.13]) | 7.30 ms (×0.98 [0.97, 1.01]) | 0.98 [0.97, 1.02] |
| c4 | 14 | 47.8 ms | 46.9 ms (×0.98 [0.94, 1.03]) | 37.7 ms (×0.79 [0.69, 0.88]) | 47.6 ms (×1.00 [0.95, 1.04]) | 0.98 [0.94, 1.03] |
| class | 39 | 14.9 ms | 15.0 ms (×1.00 [0.99, 1.02]) | 14.6 ms (×0.98 [0.95, 1.01]) | 14.9 ms (×1.00 [0.98, 1.02]) | 1.00 [0.99, 1.02] |
| cynefin | 3 | 6.91 ms | 6.72 ms (×0.97 [0.90, 1.06]) | 8.22 ms (×1.19 [1.11, 1.42]) | 6.82 ms (×0.99 [0.93, 1.12]) | 0.97 [0.90, 1.06] |
| er | 26 | 17.1 ms | 17.2 ms (×1.01 [0.98, 1.06]) | 16.5 ms (×0.97 [0.93, 1.01]) | 17.3 ms (×1.01 [0.98, 1.05]) | 1.01 [0.98, 1.06] |
| eventmodeling | 14 | 15.2 ms | 15.0 ms (×0.99 [0.92, 1.07]) | 15.3 ms (×1.00 [0.93, 1.08]) | 15.0 ms (×0.99 [0.91, 1.07]) | 0.99 [0.92, 1.06] |
| flowchart | 168 | 20.6 ms | 20.7 ms (×1.01 [1.00, 1.02]) | 17.2 ms (×0.84 [0.82, 0.86]) | 20.7 ms (×1.00 [0.99, 1.02]) | 1.01 [1.00, 1.02] |
| gantt | 11 | 8.67 ms | 8.76 ms (×1.01 [0.92, 1.06]) | 8.97 ms (×1.03 [0.91, 1.15]) | 8.73 ms (×1.01 [0.92, 1.06]) | 1.01 [0.92, 1.06] |
| gitgraph | 37 | 24.1 ms | 24.1 ms (×1.00 [0.98, 1.03]) | 24.4 ms (×1.01 [0.99, 1.03]) | 24.4 ms (×1.01 [0.99, 1.03]) | 1.00 [0.98, 1.03] |
| ishikawa | 1 | 12.5 ms | 12.7 ms (×1.02) | 13.7 ms (×1.10) | 12.2 ms (×0.98) | 1.02 |
| journey | 1 | 17.0 ms | 16.7 ms (×0.98) | 19.8 ms (×1.16) | 17.1 ms (×1.00) | 0.98 |
| kanban | 3 | 8.82 ms | 9.04 ms (×1.02 [0.98, 1.10]) | 9.70 ms (×1.10 [1.03, 1.18]) | 8.85 ms (×1.00 [0.96, 1.06]) | 1.02 [0.98, 1.10] |
| mindmap | 15 | 6.99 ms | 6.86 ms (×0.98 [0.93, 1.02]) | 7.52 ms (×1.08 [1.02, 1.14]) | 6.82 ms (×0.97 [0.93, 1.05]) | 0.98 [0.93, 1.01] |
| packet | 4 | 11.8 ms | 11.7 ms (×1.00 [0.94, 1.09]) | 12.6 ms (×1.07 [1.02, 1.15]) | 11.6 ms (×0.98 [0.94, 1.03]) | 1.00 [0.94, 1.09] |
| pie | 2 | 11.5 ms | 11.2 ms (×0.98 [0.90, 1.05]) | 12.1 ms (×1.06 [0.96, 1.17]) | 11.0 ms (×0.96 [0.90, 1.05]) | 0.98 [0.90, 1.05] |
| quadrant | 3 | 12.4 ms | 12.7 ms (×1.02 [0.92, 1.10]) | 12.7 ms (×1.02 [0.94, 1.11]) | 12.7 ms (×1.02 [0.93, 1.12]) | 1.02 [0.92, 1.10] |
| radar | 3 | 17.0 ms | 16.6 ms (×0.98 [0.93, 1.03]) | 17.9 ms (×1.05 [0.97, 1.15]) | 16.7 ms (×0.99 [0.91, 1.06]) | 0.98 [0.93, 1.03] |
| railroad | 14 | 7.90 ms | 7.78 ms (×0.99 [0.95, 1.02]) | 9.50 ms (×1.20 [1.16, 1.26]) | 7.96 ms (×1.01 [0.96, 1.06]) | 0.99 [0.94, 1.02] |
| requirement | 9 | 11.2 ms | 11.2 ms (×0.99 [0.96, 1.04]) | 11.8 ms (×1.05 [1.00, 1.10]) | 11.4 ms (×1.02 [0.97, 1.06]) | 0.99 [0.96, 1.04] |
| sankey | 8 | 11.8 ms | 11.6 ms (×0.98 [0.90, 1.07]) | 13.2 ms (×1.11 [1.01, 1.20]) | 11.7 ms (×0.99 [0.90, 1.06]) | 0.98 [0.89, 1.06] |
| sequence | 38 | 10.7 ms | 10.6 ms (×0.99 [0.97, 1.01]) | 12.7 ms (×1.18 [1.16, 1.21]) | 10.8 ms (×1.00 [0.98, 1.03]) | 0.99 [0.97, 1.01] |
| state | 37 | 29.4 ms | 29.5 ms (×1.00 [0.98, 1.04]) | 22.8 ms (×0.78 [0.75, 0.81]) | 29.7 ms (×1.01 [0.98, 1.03]) | 1.00 [0.98, 1.04] |
| swimlane | 21 | 28.7 ms | 29.6 ms (×1.03 [1.00, 1.06]) | 26.9 ms (×0.94 [0.88, 1.00]) | 28.8 ms (×1.00 [0.98, 1.03]) | 1.03 [1.00, 1.05] |
| timeline | 14 | 14.7 ms | 14.6 ms (×1.00 [0.95, 1.07]) | 16.2 ms (×1.11 [1.03, 1.15]) | 14.5 ms (×0.99 [0.94, 1.07]) | 1.00 [0.94, 1.07] |
| treemap | 8 | 13.6 ms | 13.5 ms (×0.99 [0.92, 1.05]) | 14.2 ms (×1.04 [0.98, 1.12]) | 13.6 ms (×1.00 [0.93, 1.06]) | 0.99 [0.92, 1.06] |
| treeview | 13 | 7.29 ms | 7.17 ms (×0.98 [0.94, 1.03]) | 8.41 ms (×1.15 [1.10, 1.25]) | 7.37 ms (×1.01 [0.97, 1.07]) | 0.98 [0.94, 1.03] |
| usecase | 24 | 23.8 ms | 23.4 ms (×0.98 [0.97, 1.01]) | 19.7 ms (×0.83 [0.80, 0.86]) | 23.8 ms (×1.00 [0.98, 1.02]) | 0.98 [0.97, 1.01] |
| venn | 8 | 6.96 ms | 6.99 ms (×1.00 [0.95, 1.07]) | 7.28 ms (×1.05 [0.97, 1.10]) | 6.91 ms (×0.99 [0.96, 1.04]) | 1.00 [0.95, 1.07] |
| wardley | 19 | 10.2 ms | 10.2 ms (×1.01 [0.94, 1.03]) | 11.4 ms (×1.12 [1.06, 1.18]) | 10.1 ms (×1.00 [0.94, 1.04]) | 1.01 [0.94, 1.03] |
| xychart | 8 | 17.1 ms | 16.8 ms (×0.99 [0.95, 1.02]) | 17.7 ms (×1.04 [1.00, 1.10]) | 16.7 ms (×0.98 [0.95, 1.02]) | 0.99 [0.95, 1.02] |
| zenuml | 16 | 15.3 ms | 15.4 ms (×1.00 [0.93, 1.07]) | 17.5 ms (×1.14 [1.04, 1.21]) | 15.5 ms (×1.01 [0.93, 1.06]) | 1.00 [0.93, 1.07] |

**All families, thread CPU** — common-success subset: 644 sequences, 5775 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A step+receipts | node | 644 | 14.4 [13.5, 15.5] ms | 15.0 [13.0, 17.9] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM head B step+receipts | node | 644 | 14.4 [13.5, 15.5] ms | 15.0 [13.0, 18.0] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM Main step+receipts | node | 644 | 13.7 [13.0, 14.5] ms | 12.1 [11.0, 13.5] s | 0.95 [0.93, 0.97] | 0.80 [0.75, 0.85] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM prev step+receipts | node | 644 | 14.4 [13.6, 15.5] ms | 15.0 [13.0, 17.9] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |

Timed steps per arm (a scheduled step is one the arm's gate admitted; an untimed step-round failed, or for AM hashed differently from the gate render): AM head A step+receipts 5776/5776 timed in every round, 0 untimed step-rounds (—); AM head B step+receipts 5776/5776 timed in every round, 0 untimed step-rounds (—); AM Main step+receipts 5775/5775 timed in every round, 0 untimed step-rounds (—); AM prev step+receipts 5775/5775 timed in every round, 0 untimed step-rounds (—).

### Preview tool

The `preview` source tool (`runSourceTool`) the MCP server and the CLI call: verdict, checks and SVG.

**All families, wall** — common-success subset: 214 sequences, 1910 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A preview | node | 214 | 11.3 [10.2, 12.4] ms | 3.46 [2.94, 4.07] s | reference | reference | 1.00 [0.99, 1.02] | 1.01 [0.99, 1.03] |
| AM head B preview | node | 214 | 11.3 [10.2, 12.5] ms | 3.49 [2.96, 4.12] s | 1.00 [0.99, 1.02] | 1.01 [0.99, 1.03] | 1.00 [0.99, 1.02] | 1.01 [0.99, 1.03] |
| AM Main preview | node | 214 | 17.4 [15.9, 19.3] ms | 5.58 [4.61, 6.75] s | 1.55 [1.52, 1.59] | 1.61 [1.55, 1.69] | 1.00 [0.99, 1.02] | 1.01 [0.99, 1.03] |
| AM prev preview | node | 214 | 11.3 [10.3, 12.6] ms | 3.49 [2.96, 4.14] s | 1.01 [1.00, 1.02] | 1.01 [0.99, 1.04] | 1.00 [0.99, 1.02] | 1.01 [0.99, 1.03] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A preview | AM head B preview | AM Main preview | AM prev preview | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 6 | 16.6 ms | 16.8 ms (×1.02 [0.93, 1.08]) | 22.5 ms (×1.36 [1.23, 1.47]) | 16.3 ms (×0.98 [0.91, 1.04]) | 1.02 [0.93, 1.08] |
| architecture | 7 | 24.4 ms | 24.3 ms (×1.00 [0.88, 1.15]) | 41.0 ms (×1.68 [1.43, 1.87]) | 23.9 ms (×0.98 [0.89, 1.15]) | 1.00 [0.88, 1.15] |
| block | 10 | 4.65 ms | 4.67 ms (×1.01 [0.95, 1.06]) | 8.03 ms (×1.73 [1.66, 1.83]) | 4.80 ms (×1.03 [0.98, 1.08]) | 1.01 [0.95, 1.05] |
| c4 | 3 | 26.6 ms | 27.2 ms (×1.02 [0.91, 1.16]) | 47.3 ms (×1.78 [1.61, 1.99]) | 27.2 ms (×1.02 [0.91, 1.19]) | 1.02 [0.91, 1.16] |
| class | 14 | 10.1 ms | 10.3 ms (×1.02 [0.98, 1.06]) | 16.0 ms (×1.58 [1.49, 1.70]) | 10.4 ms (×1.03 [0.98, 1.09]) | 1.02 [0.98, 1.07] |
| cynefin | 1 | 5.71 ms | 5.93 ms (×1.04) | 9.29 ms (×1.63) | 6.14 ms (×1.08) | 1.04 |
| er | 8 | 9.55 ms | 9.96 ms (×1.04 [0.96, 1.11]) | 15.2 ms (×1.60 [1.47, 1.70]) | 9.80 ms (×1.03 [0.95, 1.09]) | 1.04 [0.96, 1.11] |
| eventmodeling | 4 | 10.8 ms | 11.0 ms (×1.01 [0.94, 1.06]) | 14.2 ms (×1.30 [1.26, 1.36]) | 10.9 ms (×1.00 [0.95, 1.04]) | 1.01 [0.94, 1.06] |
| flowchart | 58 | 15.4 ms | 15.4 ms (×1.00 [0.97, 1.03]) | 23.6 ms (×1.53 [1.48, 1.61]) | 15.4 ms (×1.00 [0.97, 1.04]) | 1.00 [0.97, 1.03] |
| gantt | 3 | 5.09 ms | 5.00 ms (×0.98 [0.89, 1.17]) | 7.38 ms (×1.45 [1.34, 1.77]) | 5.08 ms (×1.00 [0.91, 1.15]) | 0.98 [0.88, 1.15] |
| gitgraph | 13 | 17.6 ms | 17.6 ms (×1.00 [0.95, 1.06]) | 25.0 ms (×1.43 [1.35, 1.57]) | 17.4 ms (×0.99 [0.94, 1.05]) | 1.00 [0.95, 1.06] |
| ishikawa | 1 | 7.49 ms | 7.33 ms (×0.98) | 11.4 ms (×1.52) | 7.14 ms (×0.95) | 0.98 |
| journey | 1 | 10.0 ms | 9.80 ms (×0.98) | 17.4 ms (×1.73) | 10.7 ms (×1.06) | 0.98 |
| kanban | 1 | 4.85 ms | 4.60 ms (×0.95) | 7.27 ms (×1.50) | 5.37 ms (×1.11) | 0.95 |
| mindmap | 5 | 6.01 ms | 5.91 ms (×0.98 [0.90, 1.09]) | 8.91 ms (×1.48 [1.32, 1.66]) | 5.99 ms (×1.00 [0.92, 1.10]) | 0.98 [0.90, 1.09] |
| packet | 1 | 13.2 ms | 12.0 ms (×0.91) | 14.4 ms (×1.09) | 13.3 ms (×1.01) | 0.91 |
| pie | 1 | 4.14 ms | 3.83 ms (×0.92) | 6.45 ms (×1.56) | 4.22 ms (×1.02) | 0.92 |
| quadrant | 1 | 16.0 ms | 17.1 ms (×1.07) | 18.1 ms (×1.13) | 15.9 ms (×0.99) | 1.07 |
| radar | 1 | 6.65 ms | 6.90 ms (×1.04) | 10.5 ms (×1.58) | 6.75 ms (×1.01) | 1.04 |
| railroad | 5 | 3.85 ms | 3.87 ms (×1.01 [0.94, 1.05]) | 6.68 ms (×1.74 [1.63, 1.84]) | 3.87 ms (×1.00 [0.95, 1.06]) | 1.01 [0.94, 1.05] |
| requirement | 3 | 9.49 ms | 10.2 ms (×1.08 [0.91, 1.24]) | 14.1 ms (×1.48 [1.29, 1.63]) | 10.1 ms (×1.06 [0.94, 1.22]) | 1.08 [0.91, 1.23] |
| sankey | 3 | 11.9 ms | 11.8 ms (×0.99 [0.92, 1.04]) | 18.1 ms (×1.52 [1.29, 1.76]) | 11.9 ms (×1.00 [0.94, 1.07]) | 0.99 [0.92, 1.04] |
| sequence | 12 | 6.57 ms | 6.75 ms (×1.03 [0.96, 1.08]) | 11.2 ms (×1.71 [1.60, 1.82]) | 6.76 ms (×1.03 [0.98, 1.10]) | 1.03 [0.96, 1.08] |
| state | 10 | 14.9 ms | 14.9 ms (×1.00 [0.95, 1.07]) | 23.6 ms (×1.58 [1.47, 1.67]) | 15.3 ms (×1.03 [0.96, 1.08]) | 1.00 [0.95, 1.07] |
| swimlane | 6 | 20.4 ms | 21.3 ms (×1.04 [0.94, 1.10]) | 34.9 ms (×1.71 [1.55, 1.91]) | 20.7 ms (×1.02 [0.95, 1.11]) | 1.04 [0.94, 1.11] |
| timeline | 5 | 9.13 ms | 8.80 ms (×0.96 [0.84, 1.11]) | 13.1 ms (×1.43 [1.28, 1.81]) | 8.78 ms (×0.96 [0.86, 1.15]) | 0.96 [0.84, 1.11] |
| treemap | 3 | 12.2 ms | 12.1 ms (×0.99 [0.94, 1.10]) | 16.3 ms (×1.34 [1.12, 1.62]) | 12.3 ms (×1.01 [0.94, 1.07]) | 0.99 [0.94, 1.10] |
| treeview | 4 | 2.93 ms | 2.88 ms (×0.98 [0.92, 1.07]) | 4.77 ms (×1.63 [1.52, 1.75]) | 2.94 ms (×1.00 [0.92, 1.08]) | 0.98 [0.92, 1.07] |
| usecase | 8 | 15.8 ms | 15.6 ms (×0.99 [0.93, 1.06]) | 27.1 ms (×1.72 [1.51, 1.92]) | 15.9 ms (×1.00 [0.94, 1.06]) | 0.99 [0.94, 1.06] |
| venn | 2 | 3.24 ms | 3.25 ms (×1.00 [0.84, 1.11]) | 5.14 ms (×1.59 [1.30, 1.65]) | 3.19 ms (×0.98 [0.84, 1.10]) | 1.00 [0.84, 1.11] |
| wardley | 6 | 6.24 ms | 6.15 ms (×0.98 [0.93, 1.08]) | 9.46 ms (×1.52 [1.45, 1.62]) | 6.06 ms (×0.97 [0.93, 1.05]) | 0.98 [0.93, 1.08] |
| xychart | 3 | 14.7 ms | 15.0 ms (×1.03 [0.93, 1.11]) | 20.6 ms (×1.40 [1.27, 1.50]) | 15.0 ms (×1.02 [0.93, 1.09]) | 1.03 [0.93, 1.11] |
| zenuml | 5 | 12.5 ms | 12.4 ms (×0.99 [0.89, 1.07]) | 17.5 ms (×1.40 [1.21, 1.48]) | 12.7 ms (×1.02 [0.91, 1.11]) | 0.99 [0.88, 1.07] |

**All families, thread CPU** — common-success subset: 214 sequences, 1910 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A preview | node | 214 | 8.71 [7.62, 9.82] ms | 3.06 [2.54, 3.67] s | reference | reference | 1.01 [0.98, 1.04] | 1.01 [0.99, 1.03] |
| AM head B preview | node | 214 | 8.82 [7.70, 9.94] ms | 3.08 [2.56, 3.70] s | 1.01 [0.98, 1.04] | 1.01 [0.99, 1.03] | 1.01 [0.98, 1.04] | 1.01 [0.99, 1.03] |
| AM Main preview | node | 214 | 15.0 [13.4, 16.8] ms | 5.16 [4.20, 6.32] s | 1.73 [1.68, 1.80] | 1.69 [1.63, 1.76] | 1.01 [0.98, 1.04] | 1.01 [0.99, 1.03] |
| AM prev preview | node | 214 | 8.82 [7.79, 10.0] ms | 3.08 [2.56, 3.72] s | 1.01 [0.99, 1.05] | 1.01 [0.99, 1.04] | 1.01 [0.98, 1.04] | 1.01 [0.99, 1.03] |

Timed steps per arm (a scheduled step is one the arm's gate admitted; an untimed step-round failed, or for AM hashed differently from the gate render): AM head A preview 1911/1924 timed in every round, 39 untimed step-rounds (39 SVG differs from the gate render); AM head B preview 1911/1924 timed in every round, 39 untimed step-rounds (39 SVG differs from the gate render); AM Main preview 1910/1924 timed in every round, 42 untimed step-rounds (42 SVG differs from the gate render); AM prev preview 1911/1924 timed in every round, 39 untimed step-rounds (39 SVG differs from the gate render).

### Code Mode local, plain render

A Code Mode program (verify, SVG, layout) run by `executeInSandbox`, as the local MCP server runs it; each call includes the sandbox start.

**All families, wall** — common-success subset: 215 sequences, 1924 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A Code Mode local | node | 215 | 19.8 [18.3, 21.7] ms | 5.74 [4.88, 6.86] s | reference | reference | 1.01 [0.99, 1.02] | 1.01 [1.00, 1.03] |
| AM head B Code Mode local | node | 215 | 19.9 [18.3, 21.7] ms | 5.83 [4.91, 7.00] s | 1.01 [0.99, 1.02] | 1.01 [1.00, 1.03] | 1.01 [0.99, 1.02] | 1.01 [1.00, 1.03] |
| AM Main Code Mode local | node | 215 | 22.2 [20.8, 24.3] ms | 6.00 [5.30, 7.05] s | 1.12 [1.11, 1.15] | 1.05 [1.02, 1.10] | 1.01 [0.99, 1.02] | 1.01 [1.00, 1.03] |
| AM prev Code Mode local | node | 215 | 19.7 [18.2, 21.6] ms | 5.75 [4.88, 6.89] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] | 1.01 [0.99, 1.02] | 1.01 [1.00, 1.03] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A Code Mode local | AM head B Code Mode local | AM Main Code Mode local | AM prev Code Mode local | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 6 | 27.0 ms | 27.6 ms (×1.02 [0.99, 1.08]) | 26.8 ms (×0.99 [0.93, 1.09]) | 26.9 ms (×0.99 [0.95, 1.04]) | 1.02 [0.98, 1.07] |
| architecture | 7 | 41.8 ms | 43.3 ms (×1.04 [0.94, 1.09]) | 36.6 ms (×0.88 [0.81, 0.98]) | 43.0 ms (×1.03 [0.94, 1.07]) | 1.04 [0.93, 1.09] |
| block | 10 | 10.2 ms | 10.2 ms (×1.00 [0.96, 1.05]) | 12.2 ms (×1.20 [1.17, 1.34]) | 9.96 ms (×0.98 [0.94, 1.03]) | 1.00 [0.96, 1.05] |
| c4 | 3 | 43.6 ms | 45.3 ms (×1.04 [0.93, 1.10]) | 44.9 ms (×1.03 [0.91, 1.26]) | 44.1 ms (×1.01 [0.94, 1.12]) | 1.04 [0.92, 1.11] |
| class | 14 | 17.4 ms | 17.2 ms (×0.99 [0.96, 1.03]) | 20.4 ms (×1.17 [1.13, 1.22]) | 17.6 ms (×1.01 [0.99, 1.05]) | 0.99 [0.96, 1.03] |
| cynefin | 1 | 11.4 ms | 11.8 ms (×1.03) | 15.5 ms (×1.36) | 11.4 ms (×1.00) | 1.03 |
| er | 8 | 16.9 ms | 17.2 ms (×1.02 [0.96, 1.06]) | 20.4 ms (×1.21 [1.12, 1.27]) | 17.3 ms (×1.02 [0.97, 1.08]) | 1.02 [0.96, 1.06] |
| eventmodeling | 4 | 16.2 ms | 16.3 ms (×1.00 [0.93, 1.05]) | 18.6 ms (×1.14 [1.06, 1.22]) | 16.1 ms (×0.99 [0.92, 1.04]) | 1.00 [0.93, 1.05] |
| flowchart | 58 | 26.1 ms | 26.4 ms (×1.01 [0.98, 1.03]) | 26.5 ms (×1.02 [0.99, 1.06]) | 26.2 ms (×1.00 [0.97, 1.02]) | 1.01 [0.98, 1.03] |
| gantt | 3 | 9.89 ms | 9.63 ms (×0.97 [0.91, 1.08]) | 11.6 ms (×1.17 [0.97, 1.31]) | 9.53 ms (×0.96 [0.89, 1.07]) | 0.97 [0.91, 1.07] |
| gitgraph | 13 | 27.0 ms | 26.1 ms (×0.97 [0.94, 1.02]) | 32.3 ms (×1.20 [1.16, 1.27]) | 26.5 ms (×0.98 [0.95, 1.03]) | 0.97 [0.95, 1.02] |
| ishikawa | 1 | 15.1 ms | 15.3 ms (×1.01) | 18.2 ms (×1.21) | 14.4 ms (×0.96) | 1.01 |
| journey | 1 | 17.0 ms | 16.0 ms (×0.94) | 23.7 ms (×1.40) | 17.0 ms (×1.00) | 0.94 |
| kanban | 1 | 9.48 ms | 10.2 ms (×1.07) | 10.7 ms (×1.13) | 9.17 ms (×0.97) | 1.07 |
| mindmap | 5 | 11.9 ms | 11.9 ms (×1.00 [0.91, 1.06]) | 14.3 ms (×1.20 [1.08, 1.27]) | 11.6 ms (×0.97 [0.89, 1.03]) | 1.00 [0.91, 1.06] |
| packet | 1 | 17.2 ms | 18.0 ms (×1.04) | 19.0 ms (×1.10) | 17.0 ms (×0.99) | 1.04 |
| pie | 1 | 8.65 ms | 8.09 ms (×0.94) | 10.9 ms (×1.26) | 8.25 ms (×0.95) | 0.94 |
| quadrant | 1 | 22.2 ms | 22.2 ms (×1.00) | 23.8 ms (×1.07) | 22.0 ms (×0.99) | 1.00 |
| radar | 1 | 12.9 ms | 14.1 ms (×1.09) | 16.7 ms (×1.29) | 13.1 ms (×1.02) | 1.09 |
| railroad | 5 | 9.01 ms | 9.17 ms (×1.02 [0.96, 1.11]) | 12.7 ms (×1.41 [1.32, 1.48]) | 9.16 ms (×1.02 [0.95, 1.12]) | 1.02 [0.96, 1.11] |
| requirement | 3 | 17.3 ms | 16.8 ms (×0.97 [0.88, 1.06]) | 21.1 ms (×1.22 [1.08, 1.29]) | 17.3 ms (×1.00 [0.90, 1.08]) | 0.97 [0.88, 1.06] |
| sankey | 3 | 21.3 ms | 21.4 ms (×1.01 [0.92, 1.16]) | 25.7 ms (×1.21 [1.15, 1.40]) | 20.0 ms (×0.94 [0.86, 1.10]) | 1.01 [0.92, 1.16] |
| sequence | 13 | 12.3 ms | 12.4 ms (×1.01 [0.96, 1.04]) | 16.6 ms (×1.35 [1.27, 1.40]) | 12.5 ms (×1.02 [0.97, 1.05]) | 1.01 [0.96, 1.05] |
| state | 10 | 25.2 ms | 25.5 ms (×1.01 [0.98, 1.05]) | 24.8 ms (×0.98 [0.93, 1.06]) | 25.5 ms (×1.01 [0.98, 1.07]) | 1.01 [0.98, 1.05] |
| swimlane | 6 | 32.8 ms | 34.1 ms (×1.04 [0.96, 1.07]) | 37.1 ms (×1.13 [0.99, 1.25]) | 33.1 ms (×1.01 [0.94, 1.04]) | 1.04 [0.96, 1.07] |
| timeline | 5 | 15.6 ms | 15.1 ms (×0.97 [0.92, 1.04]) | 19.0 ms (×1.22 [1.13, 1.35]) | 14.9 ms (×0.95 [0.92, 1.02]) | 0.97 [0.92, 1.04] |
| treemap | 3 | 19.6 ms | 18.5 ms (×0.95 [0.87, 1.07]) | 20.8 ms (×1.06 [0.98, 1.42]) | 19.0 ms (×0.97 [0.87, 1.06]) | 0.95 [0.87, 1.08] |
| treeview | 4 | 7.34 ms | 7.35 ms (×1.00 [0.96, 1.09]) | 9.63 ms (×1.31 [1.24, 1.39]) | 7.55 ms (×1.03 [0.96, 1.11]) | 1.00 [0.96, 1.09] |
| usecase | 8 | 27.6 ms | 28.6 ms (×1.03 [1.00, 1.09]) | 28.7 ms (×1.04 [0.99, 1.17]) | 27.6 ms (×1.00 [0.96, 1.03]) | 1.03 [1.00, 1.09] |
| venn | 2 | 10.1 ms | 9.18 ms (×0.90 [0.75, 1.23]) | 9.60 ms (×0.95 [0.90, 1.51]) | 8.58 ms (×0.85 [0.76, 1.14]) | 0.90 [0.75, 1.25] |
| wardley | 6 | 12.9 ms | 13.3 ms (×1.04 [0.90, 1.12]) | 16.1 ms (×1.25 [1.15, 1.53]) | 12.7 ms (×0.99 [0.89, 1.09]) | 1.04 [0.90, 1.13] |
| xychart | 3 | 23.6 ms | 23.5 ms (×1.00 [0.93, 1.06]) | 27.2 ms (×1.15 [1.08, 1.30]) | 23.6 ms (×1.00 [0.94, 1.05]) | 1.00 [0.93, 1.05] |
| zenuml | 5 | 18.4 ms | 17.7 ms (×0.96 [0.89, 1.01]) | 22.8 ms (×1.24 [1.11, 1.35]) | 17.6 ms (×0.96 [0.88, 0.99]) | 0.96 [0.89, 1.01] |

**All families, thread CPU** — common-success subset: 215 sequences, 1924 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A Code Mode local | node | 215 | 19.3 [17.8, 21.1] ms | 5.63 [4.78, 6.74] s | reference | reference | 1.00 [0.99, 1.01] | 1.01 [1.00, 1.03] |
| AM head B Code Mode local | node | 215 | 19.4 [17.8, 21.2] ms | 5.71 [4.80, 6.87] s | 1.00 [0.99, 1.01] | 1.01 [1.00, 1.03] | 1.00 [0.99, 1.01] | 1.01 [1.00, 1.03] |
| AM Main Code Mode local | node | 215 | 21.7 [20.4, 23.8] ms | 5.90 [5.20, 6.92] s | 1.12 [1.11, 1.16] | 1.05 [1.02, 1.10] | 1.00 [0.99, 1.01] | 1.01 [1.00, 1.03] |
| AM prev Code Mode local | node | 215 | 19.3 [17.8, 21.1] ms | 5.64 [4.78, 6.76] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.01] | 1.01 [1.00, 1.03] |

Timed steps per arm (a scheduled step is one the arm's gate admitted; an untimed step-round failed, or for AM hashed differently from the gate render): AM head A Code Mode local 1924/1924 timed in every round, 0 untimed step-rounds (—); AM head B Code Mode local 1924/1924 timed in every round, 0 untimed step-rounds (—); AM Main Code Mode local 1924/1924 timed in every round, 0 untimed step-rounds (—); AM prev Code Mode local 1924/1924 timed in every round, 0 untimed step-rounds (—).

### Code Mode local, receipt calls

As above with `renderMermaidSVGWithReceipt` and both receipts returned; each call includes the sandbox start.

**All families, wall** — common-success subset: 215 sequences, 1924 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A Code Mode local+receipts | node | 215 | 24.9 [23.0, 27.4] ms | 7.42 [6.22, 9.00] s | reference | reference | 1.01 [1.00, 1.03] | 1.02 [1.00, 1.04] |
| AM head B Code Mode local+receipts | node | 215 | 25.3 [23.4, 27.9] ms | 7.53 [6.35, 9.20] s | 1.01 [1.00, 1.03] | 1.02 [1.00, 1.04] | 1.01 [1.00, 1.03] | 1.02 [1.00, 1.04] |
| AM Main Code Mode local+receipts | node | 215 | 23.5 [22.1, 25.6] ms | 6.27 [5.54, 7.30] s | 0.94 [0.92, 0.97] | 0.85 [0.80, 0.90] | 1.01 [1.00, 1.03] | 1.02 [1.00, 1.04] |
| AM prev Code Mode local+receipts | node | 215 | 25.3 [23.3, 27.9] ms | 7.61 [6.37, 9.31] s | 1.02 [1.00, 1.03] | 1.03 [1.00, 1.05] | 1.01 [1.00, 1.03] | 1.02 [1.00, 1.04] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A Code Mode local+receipts | AM head B Code Mode local+receipts | AM Main Code Mode local+receipts | AM prev Code Mode local+receipts | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 6 | 33.2 ms | 35.5 ms (×1.07 [0.97, 1.14]) | 28.8 ms (×0.87 [0.74, 0.94]) | 34.7 ms (×1.05 [0.96, 1.12]) | 1.07 [0.97, 1.15] |
| architecture | 7 | 56.5 ms | 58.6 ms (×1.04 [0.95, 1.09]) | 39.0 ms (×0.69 [0.63, 0.77]) | 58.9 ms (×1.04 [0.95, 1.11]) | 1.04 [0.94, 1.09] |
| block | 10 | 13.6 ms | 13.0 ms (×0.96 [0.91, 1.03]) | 13.2 ms (×0.97 [0.96, 1.09]) | 12.5 ms (×0.92 [0.91, 1.02]) | 0.96 [0.91, 1.03] |
| c4 | 3 | 57.5 ms | 58.1 ms (×1.01 [0.94, 1.16]) | 47.1 ms (×0.82 [0.64, 1.01]) | 57.9 ms (×1.01 [0.95, 1.05]) | 1.01 [0.95, 1.15] |
| class | 14 | 22.2 ms | 22.6 ms (×1.02 [0.95, 1.06]) | 21.6 ms (×0.97 [0.90, 1.04]) | 22.7 ms (×1.02 [0.95, 1.07]) | 1.02 [0.95, 1.06] |
| cynefin | 1 | 13.6 ms | 14.5 ms (×1.07) | 17.3 ms (×1.27) | 15.2 ms (×1.11) | 1.07 |
| er | 8 | 21.6 ms | 22.2 ms (×1.02 [0.99, 1.08]) | 20.8 ms (×0.96 [0.92, 1.00]) | 22.6 ms (×1.05 [0.99, 1.09]) | 1.02 [0.98, 1.08] |
| eventmodeling | 4 | 20.3 ms | 21.4 ms (×1.05 [1.00, 1.09]) | 21.5 ms (×1.06 [0.97, 1.15]) | 21.0 ms (×1.04 [1.00, 1.11]) | 1.05 [0.99, 1.09] |
| flowchart | 58 | 33.0 ms | 33.1 ms (×1.00 [0.98, 1.03]) | 27.7 ms (×0.84 [0.81, 0.87]) | 33.5 ms (×1.01 [0.99, 1.04]) | 1.00 [0.98, 1.03] |
| gantt | 3 | 12.0 ms | 12.6 ms (×1.04 [0.89, 1.15]) | 12.1 ms (×1.01 [0.89, 1.15]) | 12.0 ms (×1.00 [0.90, 1.10]) | 1.04 [0.89, 1.16] |
| gitgraph | 13 | 32.6 ms | 33.3 ms (×1.02 [0.97, 1.05]) | 32.7 ms (×1.00 [0.95, 1.04]) | 33.6 ms (×1.03 [0.98, 1.10]) | 1.02 [0.97, 1.05] |
| ishikawa | 1 | 17.9 ms | 19.2 ms (×1.07) | 20.2 ms (×1.13) | 19.2 ms (×1.08) | 1.07 |
| journey | 1 | 22.3 ms | 22.3 ms (×1.00) | 24.2 ms (×1.08) | 22.4 ms (×1.00) | 1.00 |
| kanban | 1 | 12.0 ms | 12.6 ms (×1.05) | 11.8 ms (×0.98) | 11.1 ms (×0.92) | 1.05 |
| mindmap | 5 | 15.1 ms | 14.2 ms (×0.94 [0.90, 1.07]) | 15.4 ms (×1.02 [0.95, 1.11]) | 14.2 ms (×0.94 [0.89, 1.02]) | 0.94 [0.91, 1.06] |
| packet | 1 | 19.5 ms | 19.7 ms (×1.01) | 20.1 ms (×1.03) | 18.2 ms (×0.93) | 1.01 |
| pie | 1 | 11.3 ms | 10.8 ms (×0.96) | 11.8 ms (×1.05) | 10.8 ms (×0.96) | 0.96 |
| quadrant | 1 | 23.9 ms | 23.9 ms (×1.00) | 24.8 ms (×1.04) | 24.6 ms (×1.03) | 1.00 |
| radar | 1 | 16.0 ms | 17.3 ms (×1.08) | 18.6 ms (×1.16) | 16.7 ms (×1.04) | 1.08 |
| railroad | 5 | 11.9 ms | 12.3 ms (×1.03 [1.01, 1.23]) | 14.8 ms (×1.24 [1.19, 1.37]) | 12.6 ms (×1.06 [1.02, 1.15]) | 1.03 [1.00, 1.24] |
| requirement | 3 | 23.1 ms | 22.6 ms (×0.97 [0.89, 1.07]) | 22.3 ms (×0.97 [0.91, 1.04]) | 22.8 ms (×0.98 [0.91, 1.07]) | 0.97 [0.89, 1.07] |
| sankey | 3 | 25.3 ms | 24.3 ms (×0.96 [0.91, 1.04]) | 26.5 ms (×1.05 [0.96, 1.16]) | 23.9 ms (×0.95 [0.88, 1.03]) | 0.96 [0.91, 1.04] |
| sequence | 13 | 15.9 ms | 15.8 ms (×0.99 [0.94, 1.07]) | 17.8 ms (×1.12 [1.05, 1.20]) | 16.0 ms (×1.01 [0.94, 1.07]) | 0.99 [0.94, 1.07] |
| state | 10 | 32.2 ms | 33.6 ms (×1.04 [1.00, 1.07]) | 26.0 ms (×0.81 [0.76, 0.86]) | 34.9 ms (×1.08 [1.01, 1.16]) | 1.04 [1.00, 1.07] |
| swimlane | 6 | 41.1 ms | 41.7 ms (×1.01 [0.96, 1.06]) | 37.7 ms (×0.92 [0.79, 1.08]) | 42.6 ms (×1.04 [0.95, 1.07]) | 1.01 [0.96, 1.07] |
| timeline | 5 | 19.4 ms | 18.2 ms (×0.94 [0.90, 1.06]) | 19.9 ms (×1.03 [0.96, 1.10]) | 17.9 ms (×0.92 [0.89, 0.99]) | 0.94 [0.91, 1.06] |
| treemap | 3 | 21.6 ms | 22.7 ms (×1.05 [1.02, 1.14]) | 22.6 ms (×1.05 [1.00, 1.20]) | 22.9 ms (×1.06 [0.98, 1.14]) | 1.05 [1.02, 1.14] |
| treeview | 4 | 9.64 ms | 11.1 ms (×1.15 [1.04, 1.23]) | 11.7 ms (×1.21 [1.10, 1.27]) | 9.97 ms (×1.03 [0.96, 1.09]) | 1.15 [1.04, 1.23] |
| usecase | 8 | 35.1 ms | 37.3 ms (×1.06 [1.02, 1.11]) | 30.5 ms (×0.87 [0.80, 1.02]) | 37.0 ms (×1.06 [1.00, 1.09]) | 1.06 [1.02, 1.11] |
| venn | 2 | 9.25 ms | 10.2 ms (×1.10 [1.00, 1.26]) | 11.1 ms (×1.20 [1.05, 1.35]) | 10.0 ms (×1.09 [0.99, 1.13]) | 1.10 [0.99, 1.26] |
| wardley | 6 | 15.1 ms | 16.3 ms (×1.08 [1.02, 1.18]) | 17.9 ms (×1.19 [1.13, 1.25]) | 16.0 ms (×1.06 [1.02, 1.10]) | 1.08 [1.02, 1.18] |
| xychart | 3 | 27.6 ms | 27.0 ms (×0.98 [0.91, 1.07]) | 27.3 ms (×0.99 [0.91, 1.09]) | 26.9 ms (×0.97 [0.89, 1.05]) | 0.98 [0.91, 1.06] |
| zenuml | 5 | 22.3 ms | 21.0 ms (×0.94 [0.91, 1.02]) | 23.4 ms (×1.05 [1.02, 1.12]) | 21.6 ms (×0.97 [0.95, 1.04]) | 0.94 [0.92, 1.02] |

**All families, thread CPU** — common-success subset: 215 sequences, 1924 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A Code Mode local+receipts | node | 215 | 24.3 [22.4, 26.8] ms | 7.28 [6.11, 8.85] s | reference | reference | 1.02 [1.01, 1.03] | 1.02 [1.00, 1.04] |
| AM head B Code Mode local+receipts | node | 215 | 24.7 [22.9, 27.3] ms | 7.41 [6.25, 9.06] s | 1.02 [1.01, 1.03] | 1.02 [1.00, 1.04] | 1.02 [1.01, 1.03] | 1.02 [1.00, 1.04] |
| AM Main Code Mode local+receipts | node | 215 | 23.0 [21.6, 25.0] ms | 6.15 [5.43, 7.17] s | 0.94 [0.92, 0.97] | 0.85 [0.80, 0.90] | 1.02 [1.01, 1.03] | 1.02 [1.00, 1.04] |
| AM prev Code Mode local+receipts | node | 215 | 24.8 [22.8, 27.3] ms | 7.49 [6.25, 9.16] s | 1.02 [1.00, 1.03] | 1.03 [1.00, 1.05] | 1.02 [1.01, 1.03] | 1.02 [1.00, 1.04] |

Timed steps per arm (a scheduled step is one the arm's gate admitted; an untimed step-round failed, or for AM hashed differently from the gate render): AM head A Code Mode local+receipts 1924/1924 timed in every round, 0 untimed step-rounds (—); AM head B Code Mode local+receipts 1924/1924 timed in every round, 0 untimed step-rounds (—); AM Main Code Mode local+receipts 1924/1924 timed in every round, 0 untimed step-rounds (—); AM prev Code Mode local+receipts 1924/1924 timed in every round, 0 untimed step-rounds (—).

### Code Mode hosted, plain render

The same program through the hosted entry's runner (`runUserCode`), run in Node, not in a Worker isolate: no isolate start or transport is timed.

**All families, wall** — common-success subset: 214 sequences, 1910 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A Code Mode hosted | node | 214 | 19.2 [17.4, 21.5] ms | 6.27 [5.09, 7.79] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM head B Code Mode hosted | node | 214 | 19.1 [17.4, 21.5] ms | 6.26 [5.08, 7.79] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM Main Code Mode hosted | node | 214 | 20.4 [18.7, 22.7] ms | 6.17 [5.16, 7.46] s | 1.06 [1.05, 1.09] | 0.98 [0.95, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM prev Code Mode hosted | node | 214 | 19.2 [17.5, 21.5] ms | 6.29 [5.10, 7.82] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A Code Mode hosted | AM head B Code Mode hosted | AM Main Code Mode hosted | AM prev Code Mode hosted | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 6 | 26.7 ms | 27.2 ms (×1.02 [0.97, 1.06]) | 24.9 ms (×0.93 [0.89, 0.97]) | 26.9 ms (×1.01 [0.96, 1.03]) | 1.02 [0.98, 1.06] |
| architecture | 7 | 49.2 ms | 48.5 ms (×0.98 [0.95, 1.03]) | 41.5 ms (×0.84 [0.81, 0.90]) | 48.5 ms (×0.98 [0.95, 1.03]) | 0.98 [0.95, 1.03] |
| block | 10 | 8.62 ms | 8.39 ms (×0.97 [0.93, 1.06]) | 10.1 ms (×1.17 [1.11, 1.27]) | 8.60 ms (×1.00 [0.95, 1.09]) | 0.97 [0.93, 1.07] |
| c4 | 3 | 50.3 ms | 51.8 ms (×1.03 [0.96, 1.09]) | 49.7 ms (×0.99 [0.94, 1.12]) | 50.9 ms (×1.01 [0.94, 1.06]) | 1.03 [0.96, 1.10] |
| class | 14 | 16.4 ms | 16.4 ms (×1.00 [0.97, 1.05]) | 18.0 ms (×1.10 [1.03, 1.16]) | 16.3 ms (×1.00 [0.96, 1.03]) | 1.00 [0.97, 1.04] |
| cynefin | 1 | 9.35 ms | 9.48 ms (×1.01) | 11.7 ms (×1.25) | 9.20 ms (×0.98) | 1.01 |
| er | 8 | 17.2 ms | 16.9 ms (×0.98 [0.94, 1.04]) | 18.3 ms (×1.07 [1.00, 1.13]) | 17.4 ms (×1.01 [0.96, 1.07]) | 0.98 [0.94, 1.04] |
| eventmodeling | 4 | 15.3 ms | 15.5 ms (×1.01 [0.96, 1.08]) | 16.5 ms (×1.08 [1.02, 1.12]) | 15.4 ms (×1.01 [0.96, 1.06]) | 1.01 [0.96, 1.08] |
| flowchart | 58 | 26.7 ms | 26.7 ms (×1.00 [0.98, 1.02]) | 26.3 ms (×0.98 [0.96, 1.02]) | 26.6 ms (×0.99 [0.97, 1.02]) | 1.00 [0.98, 1.02] |
| gantt | 3 | 8.14 ms | 9.08 ms (×1.12 [0.88, 1.22]) | 9.27 ms (×1.14 [1.00, 1.35]) | 8.38 ms (×1.03 [0.85, 1.23]) | 1.12 [0.89, 1.22] |
| gitgraph | 13 | 28.8 ms | 28.7 ms (×1.00 [0.94, 1.03]) | 31.3 ms (×1.09 [1.02, 1.13]) | 29.0 ms (×1.01 [0.95, 1.04]) | 1.00 [0.94, 1.03] |
| ishikawa | 1 | 12.7 ms | 12.4 ms (×0.98) | 15.3 ms (×1.20) | 12.6 ms (×0.99) | 0.98 |
| journey | 1 | 17.6 ms | 17.1 ms (×0.97) | 21.6 ms (×1.23) | 18.6 ms (×1.06) | 0.97 |
| kanban | 1 | 6.80 ms | 6.71 ms (×0.99) | 8.04 ms (×1.18) | 6.87 ms (×1.01) | 0.99 |
| mindmap | 5 | 10.1 ms | 10.2 ms (×1.01 [0.92, 1.08]) | 11.8 ms (×1.17 [1.04, 1.24]) | 10.3 ms (×1.02 [0.91, 1.07]) | 1.01 [0.91, 1.08] |
| packet | 1 | 15.9 ms | 15.3 ms (×0.96) | 16.5 ms (×1.04) | 15.1 ms (×0.95) | 0.96 |
| pie | 1 | 8.64 ms | 8.62 ms (×1.00) | 9.55 ms (×1.10) | 8.65 ms (×1.00) | 1.00 |
| quadrant | 1 | 20.9 ms | 21.3 ms (×1.02) | 22.2 ms (×1.07) | 22.1 ms (×1.06) | 1.02 |
| radar | 1 | 11.8 ms | 11.4 ms (×0.97) | 13.9 ms (×1.18) | 11.8 ms (×1.00) | 0.97 |
| railroad | 5 | 7.08 ms | 7.22 ms (×1.02 [0.97, 1.05]) | 9.06 ms (×1.28 [1.23, 1.39]) | 6.93 ms (×0.98 [0.95, 1.03]) | 1.02 [0.97, 1.05] |
| requirement | 3 | 18.5 ms | 18.9 ms (×1.02 [0.95, 1.13]) | 19.4 ms (×1.05 [0.98, 1.19]) | 19.0 ms (×1.02 [0.94, 1.13]) | 1.02 [0.95, 1.12] |
| sankey | 3 | 18.2 ms | 18.4 ms (×1.01 [0.99, 1.05]) | 21.2 ms (×1.17 [1.11, 1.27]) | 19.0 ms (×1.05 [1.00, 1.11]) | 1.01 [0.99, 1.05] |
| sequence | 12 | 11.6 ms | 11.3 ms (×0.97 [0.92, 1.01]) | 14.2 ms (×1.22 [1.17, 1.27]) | 11.8 ms (×1.01 [0.95, 1.03]) | 0.97 [0.93, 1.00] |
| state | 10 | 26.7 ms | 26.4 ms (×0.99 [0.96, 1.05]) | 24.6 ms (×0.92 [0.88, 0.97]) | 26.4 ms (×0.99 [0.96, 1.04]) | 0.99 [0.96, 1.05] |
| swimlane | 6 | 36.7 ms | 36.6 ms (×0.99 [0.94, 1.06]) | 39.5 ms (×1.07 [0.94, 1.23]) | 36.8 ms (×1.00 [0.95, 1.08]) | 0.99 [0.93, 1.06] |
| timeline | 5 | 13.8 ms | 13.9 ms (×1.00 [0.96, 1.11]) | 15.9 ms (×1.15 [1.04, 1.34]) | 14.3 ms (×1.03 [0.97, 1.08]) | 1.00 [0.96, 1.11] |
| treemap | 3 | 16.5 ms | 16.5 ms (×1.00 [0.96, 1.04]) | 18.1 ms (×1.10 [1.05, 1.14]) | 16.9 ms (×1.02 [0.98, 1.05]) | 1.00 [0.96, 1.03] |
| treeview | 4 | 5.15 ms | 5.13 ms (×1.00 [0.96, 1.04]) | 6.54 ms (×1.27 [1.20, 1.36]) | 5.16 ms (×1.00 [0.98, 1.04]) | 1.00 [0.96, 1.05] |
| usecase | 8 | 28.4 ms | 28.2 ms (×0.99 [0.96, 1.04]) | 29.0 ms (×1.02 [0.98, 1.09]) | 27.9 ms (×0.98 [0.95, 1.02]) | 0.99 [0.96, 1.04] |
| venn | 2 | 5.67 ms | 5.65 ms (×1.00 [0.89, 1.17]) | 6.50 ms (×1.15 [1.07, 1.34]) | 5.53 ms (×0.98 [0.89, 1.11]) | 1.00 [0.89, 1.18] |
| wardley | 6 | 10.5 ms | 10.4 ms (×0.99 [0.95, 1.02]) | 12.3 ms (×1.18 [1.12, 1.22]) | 10.4 ms (×0.99 [0.95, 1.04]) | 0.99 [0.94, 1.02] |
| xychart | 3 | 21.7 ms | 22.1 ms (×1.02 [0.95, 1.06]) | 23.7 ms (×1.09 [1.03, 1.12]) | 22.7 ms (×1.05 [0.97, 1.07]) | 1.02 [0.96, 1.06] |
| zenuml | 5 | 16.6 ms | 16.8 ms (×1.01 [0.92, 1.04]) | 19.9 ms (×1.20 [1.10, 1.29]) | 16.9 ms (×1.02 [0.95, 1.06]) | 1.01 [0.92, 1.04] |

**All families, thread CPU** — common-success subset: 214 sequences, 1910 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A Code Mode hosted | node | 214 | 16.8 [15.0, 19.0] ms | 5.86 [4.69, 7.35] s | reference | reference | 0.99 [0.98, 1.01] | 1.00 [0.99, 1.01] |
| AM head B Code Mode hosted | node | 214 | 16.7 [15.0, 18.8] ms | 5.85 [4.68, 7.36] s | 0.99 [0.98, 1.01] | 1.00 [0.99, 1.01] | 0.99 [0.98, 1.01] | 1.00 [0.99, 1.01] |
| AM Main Code Mode hosted | node | 214 | 18.0 [16.5, 20.3] ms | 5.74 [4.75, 7.02] s | 1.07 [1.06, 1.11] | 0.98 [0.95, 1.02] | 0.99 [0.98, 1.01] | 1.00 [0.99, 1.01] |
| AM prev Code Mode hosted | node | 214 | 16.7 [15.0, 18.9] ms | 5.87 [4.68, 7.38] s | 0.99 [0.98, 1.01] | 1.00 [0.99, 1.02] | 0.99 [0.98, 1.01] | 1.00 [0.99, 1.01] |

Timed steps per arm (a scheduled step is one the arm's gate admitted; an untimed step-round failed, or for AM hashed differently from the gate render): AM head A Code Mode hosted 1911/1924 timed in every round, 39 untimed step-rounds (39 SVG differs from the gate render); AM head B Code Mode hosted 1911/1924 timed in every round, 39 untimed step-rounds (39 SVG differs from the gate render); AM Main Code Mode hosted 1910/1924 timed in every round, 42 untimed step-rounds (42 SVG differs from the gate render); AM prev Code Mode hosted 1911/1924 timed in every round, 39 untimed step-rounds (39 SVG differs from the gate render).

### Code Mode hosted, receipt calls

As above with the receipt calls; the hosted entry run in Node, not in a Worker isolate.

**All families, wall** — common-success subset: 214 sequences, 1910 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A Code Mode hosted+receipts | node | 214 | 19.8 [18.0, 22.1] ms | 6.36 [5.18, 7.86] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM head B Code Mode hosted+receipts | node | 214 | 19.8 [18.0, 22.2] ms | 6.37 [5.19, 7.87] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM Main Code Mode hosted+receipts | node | 214 | 20.6 [18.9, 22.7] ms | 6.14 [5.16, 7.39] s | 1.04 [1.02, 1.06] | 0.97 [0.94, 1.00] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM prev Code Mode hosted+receipts | node | 214 | 19.7 [18.1, 22.2] ms | 6.34 [5.18, 7.88] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |

**Per family, wall** (common-success subset of the arms above; geomean ms per step, ratio vs AM head A, A/A beside it)

| family | sequences | AM head A Code Mode hosted+receipts | AM head B Code Mode hosted+receipts | AM Main Code Mode hosted+receipts | AM prev Code Mode hosted+receipts | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 6 | 27.2 ms | 28.3 ms (×1.04 [1.00, 1.06]) | 25.6 ms (×0.94 [0.88, 1.00]) | 27.2 ms (×1.00 [0.97, 1.04]) | 1.04 [1.00, 1.06] |
| architecture | 7 | 49.3 ms | 49.5 ms (×1.00 [0.95, 1.06]) | 41.7 ms (×0.85 [0.80, 0.88]) | 48.8 ms (×0.99 [0.94, 1.03]) | 1.00 [0.95, 1.06] |
| block | 10 | 9.27 ms | 8.96 ms (×0.97 [0.93, 1.01]) | 10.5 ms (×1.13 [1.10, 1.19]) | 9.11 ms (×0.98 [0.95, 1.03]) | 0.97 [0.93, 1.01] |
| c4 | 3 | 51.9 ms | 50.2 ms (×0.97 [0.92, 1.09]) | 51.0 ms (×0.98 [0.89, 1.13]) | 51.2 ms (×0.99 [0.93, 1.08]) | 0.97 [0.91, 1.08] |
| class | 14 | 16.7 ms | 16.8 ms (×1.00 [0.96, 1.02]) | 17.8 ms (×1.06 [1.00, 1.10]) | 16.9 ms (×1.01 [0.97, 1.03]) | 1.00 [0.97, 1.02] |
| cynefin | 1 | 10.4 ms | 10.3 ms (×0.99) | 12.3 ms (×1.19) | 10.1 ms (×0.97) | 0.99 |
| er | 8 | 17.9 ms | 17.7 ms (×0.99 [0.96, 1.04]) | 18.6 ms (×1.04 [0.99, 1.08]) | 18.2 ms (×1.02 [0.98, 1.08]) | 0.99 [0.97, 1.05] |
| eventmodeling | 4 | 16.2 ms | 16.1 ms (×1.00 [0.97, 1.03]) | 16.8 ms (×1.04 [1.01, 1.10]) | 16.2 ms (×1.00 [0.98, 1.02]) | 1.00 [0.97, 1.03] |
| flowchart | 58 | 27.3 ms | 27.2 ms (×1.00 [0.98, 1.02]) | 26.6 ms (×0.98 [0.95, 1.01]) | 27.3 ms (×1.00 [0.99, 1.03]) | 1.00 [0.98, 1.02] |
| gantt | 3 | 8.26 ms | 8.36 ms (×1.01 [0.94, 1.10]) | 8.85 ms (×1.07 [0.94, 1.20]) | 8.37 ms (×1.01 [0.95, 1.12]) | 1.01 [0.94, 1.10] |
| gitgraph | 13 | 27.8 ms | 28.0 ms (×1.01 [0.97, 1.04]) | 30.2 ms (×1.08 [1.04, 1.11]) | 27.6 ms (×0.99 [0.96, 1.01]) | 1.01 [0.97, 1.04] |
| ishikawa | 1 | 13.9 ms | 14.2 ms (×1.02) | 16.2 ms (×1.16) | 13.9 ms (×1.00) | 1.02 |
| journey | 1 | 17.9 ms | 18.3 ms (×1.02) | 21.4 ms (×1.19) | 18.0 ms (×1.00) | 1.02 |
| kanban | 1 | 7.35 ms | 7.45 ms (×1.01) | 8.42 ms (×1.15) | 7.82 ms (×1.07) | 1.01 |
| mindmap | 5 | 10.8 ms | 10.7 ms (×0.99 [0.95, 1.03]) | 12.0 ms (×1.11 [1.05, 1.18]) | 10.6 ms (×0.98 [0.95, 1.03]) | 0.99 [0.95, 1.03] |
| packet | 1 | 15.9 ms | 15.8 ms (×0.99) | 16.6 ms (×1.04) | 15.7 ms (×0.99) | 0.99 |
| pie | 1 | 7.39 ms | 7.22 ms (×0.98) | 8.64 ms (×1.17) | 7.25 ms (×0.98) | 0.98 |
| quadrant | 1 | 19.5 ms | 20.3 ms (×1.04) | 20.6 ms (×1.05) | 20.3 ms (×1.04) | 1.04 |
| radar | 1 | 12.3 ms | 12.5 ms (×1.02) | 14.2 ms (×1.16) | 12.3 ms (×1.00) | 1.02 |
| railroad | 5 | 7.72 ms | 7.96 ms (×1.03 [0.90, 1.09]) | 9.39 ms (×1.22 [1.05, 1.29]) | 7.64 ms (×0.99 [0.88, 1.41]) | 1.03 [0.90, 1.09] |
| requirement | 3 | 18.1 ms | 18.1 ms (×1.00 [0.94, 1.05]) | 18.5 ms (×1.02 [0.98, 1.12]) | 18.1 ms (×1.00 [0.95, 1.08]) | 1.00 [0.95, 1.05] |
| sankey | 3 | 20.0 ms | 19.8 ms (×0.99 [0.88, 1.04]) | 21.9 ms (×1.09 [0.98, 1.19]) | 20.1 ms (×1.00 [0.87, 1.04]) | 0.99 [0.87, 1.04] |
| sequence | 12 | 11.7 ms | 11.7 ms (×1.00 [0.98, 1.03]) | 13.8 ms (×1.18 [1.15, 1.21]) | 11.8 ms (×1.01 [0.98, 1.03]) | 1.00 [0.98, 1.03] |
| state | 10 | 27.7 ms | 28.0 ms (×1.01 [0.98, 1.06]) | 25.4 ms (×0.92 [0.87, 0.97]) | 27.2 ms (×0.98 [0.96, 1.04]) | 1.01 [0.98, 1.06] |
| swimlane | 6 | 36.9 ms | 36.7 ms (×0.99 [0.93, 1.04]) | 38.8 ms (×1.05 [0.95, 1.15]) | 36.5 ms (×0.99 [0.95, 1.04]) | 0.99 [0.93, 1.03] |
| timeline | 5 | 14.8 ms | 15.0 ms (×1.02 [0.95, 1.07]) | 16.2 ms (×1.10 [1.00, 1.23]) | 15.0 ms (×1.02 [0.96, 1.11]) | 1.02 [0.95, 1.07] |
| treemap | 3 | 17.4 ms | 17.3 ms (×0.99 [0.95, 1.07]) | 18.3 ms (×1.05 [1.00, 1.13]) | 17.1 ms (×0.98 [0.93, 1.03]) | 0.99 [0.95, 1.07] |
| treeview | 4 | 5.98 ms | 5.98 ms (×1.00 [0.92, 1.15]) | 7.16 ms (×1.20 [1.09, 1.34]) | 6.01 ms (×1.01 [0.92, 1.09]) | 1.00 [0.92, 1.14] |
| usecase | 8 | 28.7 ms | 29.0 ms (×1.01 [0.99, 1.04]) | 28.9 ms (×1.01 [0.95, 1.08]) | 28.7 ms (×1.00 [0.97, 1.03]) | 1.01 [0.99, 1.04] |
| venn | 2 | 6.08 ms | 6.15 ms (×1.01 [0.99, 1.10]) | 6.74 ms (×1.11 [1.06, 1.26]) | 6.04 ms (×0.99 [0.95, 1.09]) | 1.01 [0.99, 1.10] |
| wardley | 6 | 11.9 ms | 11.4 ms (×0.96 [0.92, 1.06]) | 13.1 ms (×1.10 [1.06, 1.20]) | 11.2 ms (×0.94 [0.90, 1.03]) | 0.96 [0.92, 1.06] |
| xychart | 3 | 23.7 ms | 23.3 ms (×0.99 [0.95, 1.01]) | 24.8 ms (×1.05 [1.02, 1.09]) | 23.4 ms (×0.99 [0.97, 1.03]) | 0.99 [0.96, 1.01] |
| zenuml | 5 | 17.9 ms | 18.0 ms (×1.01 [0.98, 1.04]) | 20.2 ms (×1.13 [1.07, 1.17]) | 18.0 ms (×1.00 [0.97, 1.04]) | 1.01 [0.98, 1.04] |

**All families, thread CPU** — common-success subset: 214 sequences, 1910 steps. Item = one sequence's mean ms per step.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A Code Mode hosted+receipts | node | 214 | 17.4 [15.6, 19.6] ms | 5.95 [4.77, 7.42] s | reference | reference | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.02] |
| AM head B Code Mode hosted+receipts | node | 214 | 17.4 [15.7, 19.6] ms | 5.96 [4.79, 7.43] s | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.02] |
| AM Main Code Mode hosted+receipts | node | 214 | 18.2 [16.6, 20.3] ms | 5.72 [4.74, 6.94] s | 1.05 [1.03, 1.07] | 0.96 [0.93, 0.99] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.02] |
| AM prev Code Mode hosted+receipts | node | 214 | 17.3 [15.6, 19.6] ms | 5.93 [4.78, 7.46] s | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.02] |

Timed steps per arm (a scheduled step is one the arm's gate admitted; an untimed step-round failed, or for AM hashed differently from the gate render): AM head A Code Mode hosted+receipts 1911/1924 timed in every round, 39 untimed step-rounds (39 SVG differs from the gate render); AM head B Code Mode hosted+receipts 1911/1924 timed in every round, 39 untimed step-rounds (39 SVG differs from the gate render); AM Main Code Mode hosted+receipts 1910/1924 timed in every round, 42 untimed step-rounds (42 SVG differs from the gate render); AM prev Code Mode hosted+receipts 1911/1924 timed in every round, 39 untimed step-rounds (39 SVG differs from the gate render).

