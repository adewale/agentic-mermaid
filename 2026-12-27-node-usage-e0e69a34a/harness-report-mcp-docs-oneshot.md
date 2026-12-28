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

## MCP server over stdio (agent client)

The client starts each server, initializes it, warms it with 30 calls outside the timed set, then for each step calls the server's verify tool and then its SVG render tool, timing each call from request write to response line (transport and JSON included). 3 rounds, fresh servers each round, arms interleaved per step. Mermaid 13, Pele and BM ship no MCP server; ZM ships one (`zombie-mermaid mcp`: `validate_mermaid`, `render_mermaid_svg`). AM tools: `verify` (parse, layout and checks) and `render_svg`; ZM's `validate_mermaid` only parses, so the step rows compare unequal work.

**Render call, all MCP servers** — common subset: 453 sequences, 3945 steps. AM head A: 5776/5776 admitted; AM head B: 5776/5776 admitted; AM Main: 5776/5776 admitted; AM agent-step: 5776/5776 admitted; AM 88e1ab80d: 5776/5776 admitted; ZM: 3961/5776 admitted.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 453 | 10.9 [10.2, 11.7] ms | 6.92 [6.07, 8.03] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.01] |
| AM head B | node | 453 | 10.9 [10.2, 11.7] ms | 6.94 [6.06, 7.99] s | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.01] |
| AM Main | node | 453 | 13.0 [12.3, 13.8] ms | 7.91 [6.99, 9.05] s | 1.19 [1.18, 1.21] | 1.14 [1.12, 1.17] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.01] |
| AM agent-step | node | 453 | 4.20 [3.99, 4.49] ms | 2.46 [2.27, 2.70] s | 0.39 [0.37, 0.40] | 0.36 [0.31, 0.40] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.01] |
| AM 88e1ab80d | node | 453 | 10.8 [10.1, 11.5] ms | 6.84 [5.98, 7.91] s | 0.99 [0.98, 1.00] | 0.99 [0.97, 1.00] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.01] |
| ZM | node | 453 | 4.82 [4.50, 5.22] ms | 3.28 [2.92, 3.74] s | 0.44 [0.41, 0.48] | 0.47 [0.43, 0.52] | 1.00 [0.99, 1.01] | 1.00 [0.98, 1.01] |

**Agent step = verify call + render call, all MCP servers** — common subset: 453 sequences, 3945 steps. AM head A: 5776/5776 admitted; AM head B: 5776/5776 admitted; AM Main: 5776/5776 admitted; AM agent-step: 5776/5776 admitted; AM 88e1ab80d: 5776/5776 admitted; ZM: 3961/5776 admitted.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 453 | 27.6 [26.0, 29.5] ms | 16.8 [14.9, 19.2] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM head B | node | 453 | 27.6 [26.0, 29.4] ms | 16.9 [14.9, 19.2] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM Main | node | 453 | 30.8 [29.0, 32.6] ms | 18.4 [16.4, 20.9] s | 1.11 [1.10, 1.12] | 1.10 [1.08, 1.11] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM agent-step | node | 453 | 22.3 [21.1, 23.7] ms | 13.0 [11.8, 14.4] s | 0.81 [0.80, 0.82] | 0.77 [0.75, 0.80] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM 88e1ab80d | node | 453 | 27.4 [25.8, 29.1] ms | 16.7 [14.8, 19.1] s | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| ZM | node | 453 | 6.04 [5.71, 6.50] ms | 3.73 [3.35, 4.22] s | 0.22 [0.21, 0.23] | 0.22 [0.21, 0.24] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |

**Render call, AM head vs Main** — common subset: 643 sequences, 5758 steps. AM head A: 5776/5776 admitted; AM head B: 5776/5776 admitted; AM Main: 5776/5776 admitted; AM agent-step: 5776/5776 admitted; AM 88e1ab80d: 5776/5776 admitted.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 643 | 10.2 [9.68, 10.8] ms | 8.91 [8.02, 10.1] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM head B | node | 643 | 10.2 [9.70, 10.8] ms | 8.94 [8.01, 10.1] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM Main | node | 643 | 12.4 [11.8, 13.0] ms | 10.4 [9.43, 11.7] s | 1.21 [1.20, 1.23] | 1.17 [1.14, 1.19] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM agent-step | node | 643 | 4.22 [4.04, 4.46] ms | 3.46 [3.25, 3.72] s | 0.41 [0.40, 0.43] | 0.39 [0.35, 0.43] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |
| AM 88e1ab80d | node | 643 | 10.1 [9.57, 10.7] ms | 8.81 [7.93, 9.97] s | 0.99 [0.98, 1.00] | 0.99 [0.97, 1.00] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.01] |

## Docs build (fresh process renders every real diagram once)

Each process imports the package and renders all 656 real diagrams once, in corpus order, as a static-site build does; 5 processes per arm, arms in a seeded shuffled order per repetition. Wall is spawn to exit (process start, import, every render, exit); CPU is the process's user + system time; peak RSS is the process maximum. Whole-run figures include each project's failed inputs (unequal work); the equal-work columns sum the in-process render times over the 294 diagrams every arm renders.

| arm | runtime | processes | admitted/inputs | wall s (median) | CPU s | peak RSS MB | wall ratio vs head A [95%] | A/A wall | equal-work render s | equal-work ratio [95%] | A/A equal-work |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 5 | 656/656 | 6.04 | 10.3 | 380 | reference | 0.98 [0.92, 1.08] | 2.58 | reference | 0.98 [0.92, 1.10] |
| AM head A (Bun) | bun | 5 | 656/656 | 5.72 | 12.4 | 438 | 0.95 [0.89, 1.05] | 0.98 [0.92, 1.08] | 2.70 | 1.05 [1.01, 1.17] | 0.98 [0.92, 1.10] |
| AM head B | node | 5 | 656/656 | 5.90 | 10.2 | 378 | 0.98 [0.92, 1.08] | 0.98 [0.92, 1.08] | 2.51 | 0.98 [0.92, 1.10] | 0.98 [0.92, 1.10] |
| AM head B (Bun) | bun | 5 | 656/656 | 5.72 | 12.4 | 437 | 0.95 [0.89, 1.04] | 0.98 [0.92, 1.08] | 2.64 | 1.03 [0.99, 1.15] | 0.98 [0.92, 1.10] |
| AM Main | node | 5 | 656/656 | 7.49 | 13.0 | 426 | 1.24 [1.17, 1.35] | 0.98 [0.92, 1.08] | 3.24 | 1.26 [1.23, 1.40] | 0.98 [0.92, 1.10] |
| AM agent-step | node | 5 | 656/656 | 6.00 | 10.3 | 375 | 0.99 [0.92, 1.08] | 0.98 [0.92, 1.08] | 2.48 | 0.96 [0.94, 1.09] | 0.98 [0.92, 1.10] |
| AM 88e1ab80d | node | 5 | 656/656 | 5.93 | 10.3 | 357 | 0.98 [0.92, 1.07] | 0.98 [0.92, 1.08] | 2.52 | 0.98 [0.94, 1.09] | 0.98 [0.92, 1.10] |
| Mermaid 13 | node | 5 | 655/656 | 2.10 | 3.38 | 300 | 0.35 [0.33, 0.38] | 0.98 [0.92, 1.08] | 0.42 | 0.16 [0.15, 0.18] | 0.98 [0.92, 1.10] |
| Pele | node | 5 | 638/656 | 0.54 | 0.91 | 115 | 0.09 [0.08, 0.10] | 0.98 [0.92, 1.08] | 0.18 | 0.07 [0.07, 0.08] | 0.98 [0.92, 1.10] |
| BM | node | 5 | 295/656 | 1.83 | 3.40 | 188 | 0.30 [0.27, 0.34] | 0.98 [0.92, 1.08] | 1.67 | 0.65 [0.59, 0.73] | 0.98 [0.92, 1.10] |
| ZM | node | 5 | 460/656 | 2.44 | 4.46 | 213 | 0.40 [0.38, 0.45] | 0.98 [0.92, 1.08] | 1.60 | 0.62 [0.60, 0.70] | 0.98 [0.92, 1.10] |

**Per family, equal-work** (summed in-process render ms per process, median over processes; diagrams every arm renders)

| family | diagrams | AM head A | AM head A (Bun) | AM head B | AM head B (Bun) | AM Main | AM agent-step | AM 88e1ab80d | Mermaid 13 | Pele | BM | ZM |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0/16 | — | — | — | — | — | — | — | — | — | — | — |
| architecture | 0/16 | — | — | — | — | — | — | — | — | — | — | — |
| block | 0/31 | — | — | — | — | — | — | — | — | — | — | — |
| c4 | 0/14 | — | — | — | — | — | — | — | — | — | — | — |
| class | 33/39 | 169 ms | 187 ms | 154 ms | 177 ms | 180 ms | 156 ms | 149 ms | 31.4 ms | 10.4 ms | 108 ms | 117 ms |
| cynefin | 0/3 | — | — | — | — | — | — | — | — | — | — | — |
| er | 22/26 | 103 ms | 109 ms | 103 ms | 115 ms | 127 ms | 102 ms | 104 ms | 28.7 ms | 9.36 ms | 65.3 ms | 68.6 ms |
| eventmodeling | 0/14 | — | — | — | — | — | — | — | — | — | — | — |
| fixture | 4/5 | 52.1 ms | 47.1 ms | 57.8 ms | 45.0 ms | 75.2 ms | 58.1 ms | 59.1 ms | 5.84 ms | 3.50 ms | 40.5 ms | 30.9 ms |
| flowchart | 160/175 | 1549 ms | 1633 ms | 1552 ms | 1560 ms | 2067 ms | 1508 ms | 1551 ms | 211 ms | 114 ms | 1142 ms | 1031 ms |
| gantt | 0/11 | — | — | — | — | — | — | — | — | — | — | — |
| gitgraph | 0/37 | — | — | — | — | — | — | — | — | — | — | — |
| ishikawa | 0/1 | — | — | — | — | — | — | — | — | — | — | — |
| journey | 0/1 | — | — | — | — | — | — | — | — | — | — | — |
| kanban | 0/3 | — | — | — | — | — | — | — | — | — | — | — |
| mindmap | 0/15 | — | — | — | — | — | — | — | — | — | — | — |
| packet | 0/4 | — | — | — | — | — | — | — | — | — | — | — |
| pie | 0/2 | — | — | — | — | — | — | — | — | — | — | — |
| quadrant | 0/3 | — | — | — | — | — | — | — | — | — | — | — |
| radar | 0/3 | — | — | — | — | — | — | — | — | — | — | — |
| railroad | 0/14 | — | — | — | — | — | — | — | — | — | — | — |
| requirement | 0/9 | — | — | — | — | — | — | — | — | — | — | — |
| sankey | 0/8 | — | — | — | — | — | — | — | — | — | — | — |
| sequence | 37/38 | 171 ms | 192 ms | 174 ms | 181 ms | 171 ms | 169 ms | 168 ms | 59.5 ms | 13.5 ms | 6.61 ms | 19.6 ms |
| state | 35/37 | 481 ms | 491 ms | 463 ms | 511 ms | 597 ms | 486 ms | 463 ms | 60.1 ms | 29.6 ms | 300 ms | 338 ms |
| swimlane | 0/21 | — | — | — | — | — | — | — | — | — | — | — |
| timeline | 0/14 | — | — | — | — | — | — | — | — | — | — | — |
| treemap | 0/8 | — | — | — | — | — | — | — | — | — | — | — |
| treeview | 0/13 | — | — | — | — | — | — | — | — | — | — | — |
| usecase | 0/24 | — | — | — | — | — | — | — | — | — | — | — |
| venn | 0/8 | — | — | — | — | — | — | — | — | — | — | — |
| wardley | 0/19 | — | — | — | — | — | — | — | — | — | — | — |
| xychart | 3/8 | 23.4 ms | 18.8 ms | 23.6 ms | 19.1 ms | 29.8 ms | 23.5 ms | 27.8 ms | 20.3 ms | 2.60 ms | 4.08 ms | 3.50 ms |
| zenuml | 0/16 | — | — | — | — | — | — | — | — | — | — | — |

**Per family, pairwise** (each arm against AM head A on the diagrams both render: summed render-time ratio, diagrams in brackets; A/A is head B against head A on the diagrams head A renders)

| family | head A ms (diagrams) | AM head A (Bun) | AM head B | AM head B (Bun) | AM Main | AM agent-step | AM 88e1ab80d | Mermaid 13 | Pele | BM | ZM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 124 (16) | 1.18× (16) | 1.16× (16) | 1.24× (16) | 1.36× (16) | 0.97× (16) | 0.99× (16) | 0.38× (16) | 0.13× (16) | — (0/16) | — (0/16) | 1.16× |
| architecture | 261 (16) | 1.00× (16) | 1.04× (16) | 1.02× (16) | 1.13× (16) | 1.06× (16) | 1.04× (16) | 0.20× (16) | 0.04× (16) | — (0/16) | 0.05× (16) | 1.04× |
| block | 64.0 (31) | 1.11× (31) | 1.11× (31) | 1.04× (31) | 1.57× (31) | 1.21× (31) | 1.14× (31) | 0.66× (31) | 0.12× (31) | — (0/31) | — (0/31) | 1.11× |
| c4 | 749 (14) | 0.72× (14) | 0.99× (14) | 0.68× (14) | 1.08× (14) | 0.91× (14) | 0.94× (14) | 0.19× (13) | 0.02× (13) | — (0/14) | 0.27× (13) | 0.99× |
| class | 245 (39) | 1.11× (39) | 0.93× (39) | 1.00× (39) | 1.05× (39) | 0.95× (39) | 0.93× (39) | 0.26× (39) | 0.07× (39) | 0.64× (33) | 0.64× (39) | 0.93× |
| cynefin | 8.42 (3) | 0.97× (3) | 1.08× (3) | 0.99× (3) | 1.56× (3) | 1.21× (3) | 1.12× (3) | 1.76× (3) | 0.33× (3) | — (0/3) | — (0/3) | 1.08× |
| er | 141 (26) | 1.05× (26) | 1.00× (26) | 1.14× (26) | 1.20× (26) | 0.98× (26) | 1.02× (26) | 0.36× (26) | 0.10× (26) | 0.64× (22) | 0.63× (26) | 1.00× |
| eventmodeling | 55.2 (14) | 0.77× (14) | 0.91× (14) | 0.65× (14) | 1.22× (14) | 0.91× (14) | 0.93× (14) | 0.60× (14) | 0.09× (14) | — (0/14) | — (0/14) | 0.91× |
| fixture | 59.6 (5) | 0.90× (5) | 1.07× (5) | 0.86× (5) | 1.42× (5) | 1.15× (5) | 1.11× (5) | 0.13× (5) | 0.07× (5) | 0.78× (4) | 0.58× (5) | 1.07× |
| flowchart | 1991 (175) | 1.00× (175) | 0.99× (175) | 0.99× (175) | 1.28× (175) | 0.97× (175) | 0.98× (175) | 0.16× (175) | 0.07× (175) | 0.74× (160) | 0.67× (169) | 0.99× |
| gantt | 40.5 (11) | 0.90× (11) | 1.00× (11) | 0.97× (11) | 1.34× (11) | 1.04× (11) | 1.00× (11) | 0.79× (11) | 0.20× (11) | — (0/11) | 0.27× (11) | 1.00× |
| gitgraph | 224 (37) | 0.96× (37) | 1.03× (37) | 1.05× (37) | 1.37× (37) | 1.04× (37) | 1.02× (37) | 0.27× (37) | 0.05× (37) | — (0/37) | 0.10× (37) | 1.03× |
| ishikawa | 12.5 (1) | 0.45× (1) | 0.65× (1) | 0.45× (1) | 0.70× (1) | 0.65× (1) | 0.52× (1) | 0.89× (1) | 0.09× (1) | — (0/1) | — (0/1) | 0.65× |
| journey | 16.4 (1) | 0.83× (1) | 0.95× (1) | 0.91× (1) | 1.07× (1) | 0.91× (1) | 1.14× (1) | 0.81× (1) | 0.07× (1) | — (0/1) | 0.16× (1) | 0.95× |
| kanban | 19.3 (3) | 0.69× (3) | 0.96× (3) | 0.72× (3) | 0.89× (3) | 0.80× (3) | 0.77× (3) | 0.88× (3) | 0.10× (3) | — (0/3) | 0.25× (3) | 0.96× |
| mindmap | 43.8 (15) | 1.05× (15) | 1.10× (15) | 1.05× (15) | 1.34× (15) | 0.88× (15) | 0.99× (15) | 0.71× (15) | 0.07× (15) | — (0/15) | 0.44× (15) | 1.10× |
| packet | 14.1 (4) | 0.87× (4) | 1.07× (4) | 0.87× (4) | 1.32× (4) | 1.06× (4) | 1.12× (4) | 1.00× (4) | 0.15× (4) | — (0/4) | 0.18× (4) | 1.07× |
| pie | 13.2 (2) | 2.39× (2) | 0.97× (2) | 1.95× (2) | 1.07× (2) | 1.00× (2) | 1.00× (2) | 0.98× (2) | 0.18× (2) | — (0/2) | 0.23× (2) | 0.97× |
| quadrant | 17.5 (3) | 0.74× (3) | 1.00× (3) | 1.64× (3) | 1.15× (3) | 1.02× (3) | 1.03× (3) | 0.98× (3) | 0.15× (3) | — (0/3) | 0.20× (3) | 1.00× |
| radar | 21.0 (3) | 0.80× (3) | 0.93× (3) | 0.70× (3) | 1.10× (3) | 0.94× (3) | 0.99× (3) | 0.76× (3) | 0.14× (3) | — (0/3) | 0.16× (3) | 0.93× |
| railroad | 40.8 (14) | 0.85× (14) | 1.12× (14) | 0.88× (14) | 1.54× (14) | 1.03× (14) | 0.95× (14) | 0.86× (14) | 0.19× (14) | — (0/14) | — (0/14) | 1.12× |
| requirement | 42.4 (9) | 0.83× (9) | 1.01× (9) | 0.96× (9) | 1.51× (9) | 0.95× (9) | 0.97× (9) | 0.67× (9) | 0.16× (9) | — (0/9) | 0.83× (9) | 1.01× |
| sankey | 50.6 (8) | 0.94× (8) | 1.04× (8) | 0.97× (8) | 1.27× (8) | 1.00× (8) | 1.05× (8) | 0.46× (8) | 0.17× (8) | — (0/8) | 0.19× (8) | 1.04× |
| sequence | 178 (38) | 1.14× (38) | 1.03× (38) | 1.08× (38) | 1.01× (38) | 1.00× (38) | 0.99× (38) | 0.35× (38) | 0.08× (38) | 0.04× (37) | 0.12× (38) | 1.03× |
| state | 517 (37) | 1.03× (37) | 0.97× (37) | 1.07× (37) | 1.23× (37) | 1.02× (37) | 0.97× (37) | 0.16× (37) | 0.07× (37) | 0.62× (35) | 0.70× (37) | 0.97× |
| swimlane | 220 (21) | 0.98× (21) | 1.07× (21) | 0.91× (21) | 1.74× (21) | 0.95× (21) | 1.04× (21) | 1.65× (21) | 0.13× (20) | — (0/21) | — (0/21) | 1.07× |
| timeline | 50.3 (14) | 1.33× (14) | 1.14× (14) | 1.32× (14) | 1.56× (14) | 1.05× (14) | 1.16× (14) | 0.54× (14) | 0.08× (14) | — (0/14) | 0.18× (14) | 1.14× |
| treemap | 27.4 (8) | 0.95× (8) | 1.11× (8) | 0.83× (8) | 1.11× (8) | 1.11× (8) | 1.28× (8) | 0.97× (8) | 0.15× (8) | — (0/8) | — (0/8) | 1.11× |
| treeview | 24.7 (13) | 1.00× (13) | 1.05× (13) | 1.02× (13) | 1.46× (13) | 1.11× (13) | 1.02× (13) | 1.04× (13) | 0.19× (13) | — (0/13) | — (0/13) | 1.05× |
| usecase | 182 (24) | 1.10× (24) | 1.01× (24) | 1.16× (24) | 1.26× (24) | 1.03× (24) | 0.93× (24) | 0.37× (24) | 0.12× (24) | — (0/24) | — (0/24) | 1.01× |
| venn | 23.3 (8) | 0.97× (8) | 1.28× (8) | 0.81× (8) | 1.05× (8) | 1.29× (8) | 1.35× (8) | 2.14× (8) | 0.48× (8) | — (0/8) | — (0/8) | 1.28× |
| wardley | 59.4 (19) | 1.02× (19) | 1.08× (19) | 1.02× (19) | 1.52× (19) | 1.22× (19) | 1.11× (19) | 0.63× (19) | 0.13× (19) | — (0/19) | — (0/19) | 1.08× |
| xychart | 54.2 (8) | 0.78× (8) | 0.98× (8) | 0.79× (8) | 1.28× (8) | 1.01× (8) | 1.06× (8) | 0.57× (8) | 0.08× (8) | 0.16× (4) | 0.12× (7) | 0.98× |
| zenuml | 60.7 (16) | 0.84× (16) | 1.09× (16) | 0.87× (16) | 1.41× (16) | 0.94× (16) | 0.93× (16) | 1.05× (16) | — (0/16) | — (0/16) | — (0/16) | 1.09× |

## One-shot (fresh process: start, import, first render, exit)

Diagram: `official/flowchart:flowchart.md#84` (60 bytes). 30 runs per command after one untimed run, commands interleaved in a seeded shuffled order per run. Wall is spawn to exit; library rows also report the in-process import and first-render times. CLIs are invoked as their installed bin files under Node (`npx` resolution excluded). Pele and BM ship no CLI. mmdc drives headless Chrome (/usr/bin/google-chrome), which is what Mermaid CLI users get; it renders with the Mermaid its own package depends on.

**Library: import + first render**

| command | runtime | runs | wall ms median [95%] | import ms | first render ms | ratio vs AM head A library [95%] | A/A [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A library | node | 30 | 328 [321, 336] | 169 | 109 | — | 1.01 [0.97, 1.04] |
| AM head A (Bun) library | bun | 30 | 291 [283, 301] | 157 | 107 | 0.89 [0.86, 0.92] | 1.01 [0.97, 1.04] |
| AM head B library | node | 30 | 331 [320, 338] | 166 | 113 | 1.01 [0.97, 1.04] | 1.01 [0.97, 1.04] |
| AM head B (Bun) library | bun | 30 | 291 [284, 296] | 156 | 108 | 0.89 [0.86, 0.91] | 1.01 [0.97, 1.04] |
| AM Main library | node | 30 | 386 [373, 395] | 213 | 136 | 1.18 [1.13, 1.22] | 1.01 [0.97, 1.04] |
| AM agent-step library | node | 30 | 334 [318, 337] | 168 | 113 | 1.02 [0.96, 1.04] | 1.01 [0.97, 1.04] |
| AM 88e1ab80d library | node | 30 | 308 [296, 314] | 166 | 105 | 0.94 [0.90, 0.97] | 1.01 [0.97, 1.04] |
| Mermaid 13 library | node | 30 | 188 [183, 194] | 73.7 | 69.2 | 0.57 [0.55, 0.59] | 1.01 [0.97, 1.04] |
| Pele library | node | 30 | 75.6 [74.3, 78.2] | 28.3 | 11.5 | 0.23 [0.22, 0.24] | 1.01 [0.97, 1.04] |
| BM library | node | 30 | 255 [250, 263] | 76.8 | 139 | 0.78 [0.76, 0.81] | 1.01 [0.97, 1.04] |
| ZM library | node | 30 | 285 [265, 293] | 103 | 141 | 0.87 [0.80, 0.90] | 1.01 [0.97, 1.04] |

**CLI: as typed**

| command | runtime | runs | wall ms median [95%] | ratio vs AM head A CLI [95%] | A/A [95%] |
| --- | ---: | ---: | ---: | ---: | ---: |
| AM head A CLI | node | 30 | 289 [283, 294] | — | 1.01 [0.98, 1.04] |
| AM head B CLI | node | 30 | 291 [283, 296] | 1.01 [0.98, 1.03] | 1.01 [0.98, 1.04] |
| AM Main CLI | node | 30 | 357 [340, 362] | 1.24 [1.18, 1.27] | 1.01 [0.98, 1.04] |
| AM agent-step CLI | node | 30 | 290 [281, 297] | 1.01 [0.97, 1.03] | 1.01 [0.98, 1.04] |
| AM 88e1ab80d CLI | node | 30 | 285 [268, 288] | 0.99 [0.93, 1.01] | 1.01 [0.98, 1.04] |
| Mermaid 13 CLI | node | 30 | 193 [189, 197] | 0.67 [0.65, 0.69] | 1.01 [0.98, 1.04] |
| ZM CLI | node | 30 | 429 [414, 437] | 1.49 [1.42, 1.53] | 1.01 [0.98, 1.04] |
| Mermaid CLI mmdc 12.2.0 (mermaid 12.4.1) | node + headless Chrome | 30 | 1351 [1315, 1393] | 4.68 [4.53, 4.84] | 1.01 [0.98, 1.04] |

