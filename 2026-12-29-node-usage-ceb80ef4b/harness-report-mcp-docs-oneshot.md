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

## MCP server over stdio (agent client)

The client starts each server, initializes it, warms it with 30 calls outside the timed set, then for each step calls the server's verify tool and then its SVG render tool, timing each call from request write to response line (transport and JSON included). 3 rounds, fresh servers each round, arms interleaved per step. Mermaid 13, Pele and BM ship no MCP server; ZM ships one (`zombie-mermaid mcp`: `validate_mermaid`, `render_mermaid_svg`). AM tools: `verify` (parse, layout and checks) and `render_svg`; ZM's `validate_mermaid` only parses, so the step rows compare unequal work.

**Render call, all MCP servers** — common subset: 454 sequences, 3960 steps. AM head A: 5776/5776 admitted; AM head B: 5776/5776 admitted; AM Main: 5775/5776 admitted; AM prev: 5775/5776 admitted; ZM: 3961/5776 admitted.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 454 | 3.71 [3.52, 3.99] ms | 2.19 [2.03, 2.40] s | reference | reference | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.01] |
| AM head B | node | 454 | 3.67 [3.49, 3.96] ms | 2.18 [2.02, 2.40] s | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.01] | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.01] |
| AM Main | node | 454 | 11.3 [10.6, 12.1] ms | 7.21 [6.28, 8.48] s | 3.04 [2.90, 3.16] | 3.29 [2.88, 3.80] | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.01] |
| AM prev | node | 454 | 3.77 [3.59, 4.05] ms | 2.22 [2.06, 2.44] s | 1.02 [1.00, 1.03] | 1.02 [1.00, 1.03] | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.01] |
| ZM | node | 454 | 4.00 [3.74, 4.38] ms | 2.83 [2.50, 3.26] s | 1.08 [0.98, 1.19] | 1.29 [1.13, 1.48] | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.01] |

**Agent step = verify call + render call, all MCP servers** — common subset: 454 sequences, 3960 steps. AM head A: 5776/5776 admitted; AM head B: 5776/5776 admitted; AM Main: 5775/5776 admitted; AM prev: 5775/5776 admitted; ZM: 3961/5776 admitted.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 454 | 18.8 [17.9, 20.3] ms | 11.4 [10.2, 12.9] s | reference | reference | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM head B | node | 454 | 18.9 [17.9, 20.3] ms | 11.4 [10.3, 13.0] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM Main | node | 454 | 26.3 [24.9, 28.2] ms | 16.5 [14.4, 19.4] s | 1.40 [1.38, 1.41] | 1.45 [1.40, 1.52] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| AM prev | node | 454 | 18.9 [17.9, 20.3] ms | 11.4 [10.3, 13.0] s | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |
| ZM | node | 454 | 5.02 [4.75, 5.44] ms | 3.21 [2.87, 3.68] s | 0.27 [0.25, 0.28] | 0.28 [0.26, 0.31] | 1.00 [0.99, 1.01] | 1.00 [0.99, 1.02] |

**Render call, AM head vs Main** — common subset: 644 sequences, 5775 steps. AM head A: 5776/5776 admitted; AM head B: 5776/5776 admitted; AM Main: 5775/5776 admitted; AM prev: 5775/5776 admitted.

| arm | runtime | items | per-item geomean [95%] | summed [95%] | geomean ratio vs AM head A [95%] | summed ratio vs head A [95%] | A/A geomean (head B/A) [95%] | A/A summed [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 644 | 3.73 [3.58, 3.96] ms | 3.08 [2.90, 3.34] s | reference | reference | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.00] |
| AM head B | node | 644 | 3.68 [3.55, 3.92] ms | 3.06 [2.88, 3.31] s | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.00] |
| AM Main | node | 644 | 10.7 [10.2, 11.4] ms | 9.40 [8.44, 10.8] s | 2.87 [2.76, 2.97] | 3.05 [2.74, 3.37] | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.00] |
| AM prev | node | 644 | 3.78 [3.63, 4.02] ms | 3.12 [2.94, 3.37] s | 1.01 [1.00, 1.03] | 1.01 [1.00, 1.02] | 0.99 [0.98, 1.00] | 0.99 [0.98, 1.00] |

**Timed steps per arm** (admitted steps × 3 rounds; a step missing from a round is listed with why; a failing verdict is a timed verify call):

| arm | steps | not admitted (why) | admitted | timed in every round | untimed step-rounds (why) | timed failing verdicts (step-rounds) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | 5776 | 0 (—) | 5776 | 5776 | 0 (—) | 54 |
| AM head B | 5776 | 0 (—) | 5776 | 5776 | 0 (—) | 54 |
| AM Main | 5776 | 1 (1 render: {"ok":false,"error":{"code":"INTERNAL_ERROR","message":"ER_ROUTE_BLOCKED) | 5775 | 5775 | 0 (—) | 54 |
| AM prev | 5776 | 1 (1 render: {"ok":false,"error":{"code":"INTERNAL_ERROR","message":"ER_ROUTE_BLOCKED) | 5775 | 5775 | 0 (—) | 54 |
| ZM | 5776 | 1815 (270 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "block"; 180 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "usecas; 171 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "wardle; 126 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "railro; 108 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "swimla; 83 render: Failed to render diagram to SVG: Line 4: Invalid mermaid header: "zenuml; 81 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "agentf; 76 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "treeVi; 63 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "venn-b; 63 render: Failed to render diagram to SVG: Line 2: Invalid mermaid header: "swimla; 60 render: Failed to render diagram to SVG: Line 4: Invalid mermaid header: "eventm; 48 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "zenuml; 48 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "eventm; 40 render: Failed to render diagram to SVG: Architecture diagram, line 3: unrecogni; 36 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "treema; 36 render: Failed to render diagram to SVG: Line 2: Invalid mermaid header: "agentf; 27 render: Failed to render diagram to SVG: Line 6: Invalid mermaid header: "treema; 27 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "cynefi; 25 render: Failed to render diagram to SVG: Line 2: Missing direction in header "fl; 24 render: Failed to render diagram to SVG: Architecture diagram, line 2: unrecogni; 18 render: Failed to render diagram to SVG: Line 6: Invalid mermaid header: "treeVi; 18 render: Failed to render diagram to SVG: Line 7: Invalid mermaid header: "agentf; 18 render: Failed to render diagram to SVG: Line 7: Invalid mermaid header: "usecas; 10 render: Failed to render diagram to SVG: Line 5: Invalid mermaid header: "eventm; 9 render: Failed to render diagram to SVG: Line 6: Invalid mermaid header: "swimla; 9 render: Failed to render diagram to SVG: Line 5: Malformed xychart-beta "line" d; 9 render: Failed to render diagram to SVG: Line 5: Invalid mermaid header: "treema; 9 render: Failed to render diagram to SVG: Line 6: Invalid mermaid header: "venn-b; 9 render: Failed to render diagram to SVG: Line 1: Invalid mermaid header: "ishika; 9 render: Failed to render diagram to SVG: Line 13: Invalid mermaid header: "treeV; 9 render: Failed to render diagram to SVG: Line 12: Invalid mermaid header: "treeV; 9 render: Failed to render diagram to SVG: Line 5: Invalid mermaid header: "agentf; 9 render: Failed to render diagram to SVG: Line 5: Invalid mermaid header: "usecas; 9 render: Failed to render diagram to SVG: Line 16: Invalid mermaid header: "useca; 9 render: Failed to render diagram to SVG: Line 2: Invalid mermaid header: "block-; 9 render: Failed to render diagram to SVG: Line 3: Invalid mermaid header: "init: ; 9 render: Failed to render diagram to SVG: Line 7: Invalid mermaid header: "swimla; 8 render: Failed to render diagram to SVG: Line 2: Invalid mermaid header: "eventm; 4 render: Failed to render diagram to SVG: Architecture diagram, line 7: unrecogni; 3 render: Failed to render diagram to SVG: Line 9: Invalid ER relationship cardina; 3 call failed (server restarted): zm MCP server exited; 2 render: Failed to render diagram to SVG: Line 7: Invalid ER relationship cardina; 2 render: Failed to render diagram to SVG: Line 8: Invalid ER relationship cardina; 2 render: Failed to render diagram to SVG: Line 10: Invalid ER relationship cardin; 2 render: Failed to render diagram to SVG: Line 10: Unexpected "style "test_req" f; 2 render: Failed to render diagram to SVG: Line 15: Unexpected "style "agent_req1"; 2 render: Failed to render diagram to SVG: Line 15: Unexpected "style "checkout_re; 2 render: Failed to render diagram to SVG: Line 39: Unexpected "style "test_req6" ; 2 render: Failed to render diagram to SVG: Line 11: Unexpected "style "agent_req1"; 2 render: Failed to render diagram to SVG: Line 9: Unexpected "style "test_req" fi; 2 render: Failed to render diagram to SVG: Line 10: Unexpected "style "agent_req1"; 2 render: Failed to render diagram to SVG: Line 11: Unexpected "style "test_req" f; 1 render: Failed to render diagram to SVG: Line 11: Invalid ER relationship cardin; 1 render: Failed to render diagram to SVG: C4 diagram, line 5: unrecognized statem) | 3961 | 3961 | 0 (—) | 0 |

## Docs build (fresh process renders every real diagram once)

Each process imports the package and renders all 656 real diagrams once, in corpus order, as a static-site build does; 5 processes per arm, arms in a seeded shuffled order per repetition. Wall is spawn to exit (process start, import, every render, exit); CPU is the process's user + system time; peak RSS is the process maximum. Whole-run figures include each project's failed inputs (unequal work); the equal-work columns sum the in-process render times over the 294 diagrams every arm renders.

| arm | runtime | processes | admitted/inputs | wall s (median) | CPU s | peak RSS MB | wall ratio vs head A [95%] | A/A wall | equal-work render s | equal-work ratio [95%] | A/A equal-work |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A | node | 5 | 656/656 | 5.97 | 10.4 | 382 | reference | 1.01 [0.93, 1.06] | 2.56 | reference | 1.02 [0.95, 1.07] |
| AM head A (Bun) | bun | 5 | 656/656 | 6.31 | 13.3 | 442 | 1.06 [0.97, 1.14] | 1.01 [0.93, 1.06] | 2.88 | 1.13 [1.05, 1.21] | 1.02 [0.95, 1.07] |
| AM head B | node | 5 | 656/656 | 6.05 | 10.4 | 379 | 1.01 [0.93, 1.06] | 1.01 [0.93, 1.06] | 2.60 | 1.02 [0.95, 1.07] | 1.02 [0.95, 1.07] |
| AM head B (Bun) | bun | 5 | 656/656 | 5.99 | 13.1 | 442 | 1.00 [0.92, 1.05] | 1.01 [0.93, 1.06] | 2.80 | 1.09 [1.02, 1.15] | 1.02 [0.95, 1.07] |
| AM Main | node | 5 | 656/656 | 8.06 | 13.7 | 422 | 1.35 [1.22, 1.42] | 1.01 [0.93, 1.06] | 3.50 | 1.37 [1.25, 1.48] | 1.02 [0.95, 1.07] |
| AM prev | node | 5 | 656/656 | 5.96 | 10.3 | 378 | 1.00 [0.91, 1.06] | 1.01 [0.93, 1.06] | 2.53 | 0.99 [0.93, 1.04] | 1.02 [0.95, 1.07] |
| Mermaid 13 | node | 5 | 655/656 | 2.19 | 3.44 | 296 | 0.37 [0.34, 0.39] | 1.01 [0.93, 1.06] | 0.44 | 0.17 [0.16, 0.18] | 1.02 [0.95, 1.07] |
| Pele | node | 5 | 638/656 | 0.55 | 0.91 | 114 | 0.09 [0.08, 0.10] | 1.01 [0.93, 1.06] | 0.19 | 0.07 [0.07, 0.08] | 1.02 [0.95, 1.07] |
| BM | node | 5 | 295/656 | 1.84 | 3.41 | 188 | 0.31 [0.28, 0.32] | 1.01 [0.93, 1.06] | 1.69 | 0.66 [0.61, 0.69] | 1.02 [0.95, 1.07] |
| ZM | node | 5 | 460/656 | 2.51 | 4.48 | 214 | 0.42 [0.38, 0.49] | 1.01 [0.93, 1.06] | 1.64 | 0.64 [0.60, 0.72] | 1.02 [0.95, 1.07] |

**Per family, equal-work** (summed in-process render ms per process, median over processes; diagrams every arm renders)

| family | diagrams | AM head A | AM head A (Bun) | AM head B | AM head B (Bun) | AM Main | AM prev | Mermaid 13 | Pele | BM | ZM |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 0/16 | — | — | — | — | — | — | — | — | — | — |
| architecture | 0/16 | — | — | — | — | — | — | — | — | — | — |
| block | 0/31 | — | — | — | — | — | — | — | — | — | — |
| c4 | 0/14 | — | — | — | — | — | — | — | — | — | — |
| class | 33/39 | 159 ms | 198 ms | 165 ms | 179 ms | 213 ms | 161 ms | 37.8 ms | 10.4 ms | 102 ms | 116 ms |
| cynefin | 0/3 | — | — | — | — | — | — | — | — | — | — |
| er | 22/26 | 102 ms | 109 ms | 108 ms | 109 ms | 138 ms | 103 ms | 32.5 ms | 9.07 ms | 63.3 ms | 67.7 ms |
| eventmodeling | 0/14 | — | — | — | — | — | — | — | — | — | — |
| fixture | 4/5 | 57.8 ms | 50.5 ms | 54.5 ms | 52.2 ms | 83.6 ms | 56.1 ms | 5.73 ms | 3.92 ms | 38.0 ms | 33.5 ms |
| flowchart | 160/175 | 1530 ms | 1753 ms | 1574 ms | 1674 ms | 2133 ms | 1531 ms | 215 ms | 123 ms | 1157 ms | 1041 ms |
| gantt | 0/11 | — | — | — | — | — | — | — | — | — | — |
| gitgraph | 0/37 | — | — | — | — | — | — | — | — | — | — |
| ishikawa | 0/1 | — | — | — | — | — | — | — | — | — | — |
| journey | 0/1 | — | — | — | — | — | — | — | — | — | — |
| kanban | 0/3 | — | — | — | — | — | — | — | — | — | — |
| mindmap | 0/15 | — | — | — | — | — | — | — | — | — | — |
| packet | 0/4 | — | — | — | — | — | — | — | — | — | — |
| pie | 0/2 | — | — | — | — | — | — | — | — | — | — |
| quadrant | 0/3 | — | — | — | — | — | — | — | — | — | — |
| radar | 0/3 | — | — | — | — | — | — | — | — | — | — |
| railroad | 0/14 | — | — | — | — | — | — | — | — | — | — |
| requirement | 0/9 | — | — | — | — | — | — | — | — | — | — |
| sankey | 0/8 | — | — | — | — | — | — | — | — | — | — |
| sequence | 37/38 | 166 ms | 201 ms | 181 ms | 201 ms | 212 ms | 168 ms | 61.4 ms | 13.4 ms | 6.59 ms | 19.2 ms |
| state | 35/37 | 495 ms | 538 ms | 482 ms | 536 ms | 682 ms | 458 ms | 67.4 ms | 30.6 ms | 299 ms | 350 ms |
| swimlane | 0/21 | — | — | — | — | — | — | — | — | — | — |
| timeline | 0/14 | — | — | — | — | — | — | — | — | — | — |
| treemap | 0/8 | — | — | — | — | — | — | — | — | — | — |
| treeview | 0/13 | — | — | — | — | — | — | — | — | — | — |
| usecase | 0/24 | — | — | — | — | — | — | — | — | — | — |
| venn | 0/8 | — | — | — | — | — | — | — | — | — | — |
| wardley | 0/19 | — | — | — | — | — | — | — | — | — | — |
| xychart | 3/8 | 21.8 ms | 19.7 ms | 23.9 ms | 18.9 ms | 31.8 ms | 23.0 ms | 20.8 ms | 2.69 ms | 4.12 ms | 4.38 ms |
| zenuml | 0/16 | — | — | — | — | — | — | — | — | — | — |

**Per family, pairwise** (each arm against AM head A on the diagrams both render: summed render-time ratio, diagrams in brackets; A/A is head B against head A on the diagrams head A renders)

| family | head A ms (diagrams) | AM head A (Bun) | AM head B | AM head B (Bun) | AM Main | AM prev | Mermaid 13 | Pele | BM | ZM | A/A |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| agentflow | 128 (16) | 1.30× (16) | 0.97× (16) | 1.21× (16) | 1.37× (16) | 0.98× (16) | 0.44× (16) | 0.12× (16) | — (0/16) | — (0/16) | 0.97× |
| architecture | 269 (16) | 1.14× (16) | 1.06× (16) | 1.04× (16) | 1.18× (16) | 1.00× (16) | 0.20× (16) | 0.04× (16) | — (0/16) | 0.05× (16) | 1.06× |
| block | 67.6 (31) | 1.03× (31) | 0.95× (31) | 1.04× (31) | 1.50× (31) | 1.02× (31) | 0.60× (31) | 0.12× (31) | — (0/31) | — (0/31) | 0.95× |
| c4 | 724 (14) | 0.82× (14) | 1.05× (14) | 0.75× (14) | 1.11× (14) | 1.03× (14) | 0.21× (13) | 0.02× (13) | — (0/14) | 0.29× (13) | 1.05× |
| class | 239 (39) | 1.19× (39) | 1.06× (39) | 1.07× (39) | 1.27× (39) | 1.02× (39) | 0.32× (39) | 0.07× (39) | 0.64× (33) | 0.65× (39) | 1.06× |
| cynefin | 9.69 (3) | 0.89× (3) | 1.04× (3) | 0.80× (3) | 1.39× (3) | 1.01× (3) | 1.68× (3) | 0.29× (3) | — (0/3) | — (0/3) | 1.04× |
| er | 140 (26) | 1.07× (26) | 1.08× (26) | 1.06× (26) | 1.34× (26) | 1.01× (26) | 0.41× (26) | 0.09× (26) | 0.62× (22) | 0.63× (26) | 1.08× |
| eventmodeling | 48.4 (14) | 0.91× (14) | 1.05× (14) | 0.86× (14) | 1.43× (14) | 1.07× (14) | 0.71× (14) | 0.11× (14) | — (0/14) | — (0/14) | 1.05× |
| fixture | 64.5 (5) | 0.93× (5) | 0.96× (5) | 0.92× (5) | 1.47× (5) | 0.98× (5) | 0.12× (5) | 0.08× (5) | 0.66× (4) | 0.59× (5) | 0.96× |
| flowchart | 1960 (175) | 1.10× (175) | 1.01× (175) | 1.06× (175) | 1.35× (175) | 0.99× (175) | 0.16× (175) | 0.08× (175) | 0.76× (160) | 0.70× (169) | 1.01× |
| gantt | 40.8 (11) | 0.94× (11) | 1.14× (11) | 0.97× (11) | 1.60× (11) | 1.00× (11) | 0.93× (11) | 0.22× (11) | — (0/11) | 0.30× (11) | 1.14× |
| gitgraph | 224 (37) | 1.06× (37) | 1.01× (37) | 1.08× (37) | 1.48× (37) | 1.01× (37) | 0.29× (37) | 0.06× (37) | — (0/37) | 0.10× (37) | 1.01× |
| ishikawa | 11.0 (1) | 0.54× (1) | 1.17× (1) | 0.50× (1) | 0.82× (1) | 1.15× (1) | 1.00× (1) | 0.11× (1) | — (0/1) | — (0/1) | 1.17× |
| journey | 15.4 (1) | 0.94× (1) | 1.08× (1) | 0.94× (1) | 1.29× (1) | 1.02× (1) | 0.99× (1) | 0.08× (1) | — (0/1) | 0.17× (1) | 1.08× |
| kanban | 15.4 (3) | 0.94× (3) | 1.35× (3) | 0.86× (3) | 1.09× (3) | 1.36× (3) | 1.14× (3) | 0.12× (3) | — (0/3) | 0.33× (3) | 1.35× |
| mindmap | 44.5 (15) | 1.08× (15) | 1.17× (15) | 1.00× (15) | 1.37× (15) | 1.09× (15) | 0.69× (15) | 0.08× (15) | — (0/15) | 0.44× (15) | 1.17× |
| packet | 14.7 (4) | 0.90× (4) | 0.98× (4) | 0.85× (4) | 1.25× (4) | 1.02× (4) | 0.97× (4) | 0.15× (4) | — (0/4) | 0.18× (4) | 0.98× |
| pie | 16.7 (2) | 1.91× (2) | 1.00× (2) | 1.95× (2) | 1.09× (2) | 0.81× (2) | 0.91× (2) | 0.15× (2) | — (0/2) | 0.18× (2) | 1.00× |
| quadrant | 18.5 (3) | 0.92× (3) | 1.00× (3) | 0.84× (3) | 1.19× (3) | 0.97× (3) | 1.08× (3) | 0.16× (3) | — (0/3) | 0.19× (3) | 1.00× |
| radar | 20.1 (3) | 0.92× (3) | 1.06× (3) | 0.98× (3) | 1.15× (3) | 1.02× (3) | 0.81× (3) | 0.14× (3) | — (0/3) | 0.18× (3) | 1.06× |
| railroad | 39.3 (14) | 0.91× (14) | 0.99× (14) | 0.87× (14) | 1.76× (14) | 0.99× (14) | 1.02× (14) | 0.19× (14) | — (0/14) | — (0/14) | 0.99× |
| requirement | 41.3 (9) | 1.08× (9) | 0.99× (9) | 1.02× (9) | 1.43× (9) | 1.05× (9) | 0.80× (9) | 0.18× (9) | — (0/9) | 0.86× (9) | 0.99× |
| sankey | 47.9 (8) | 1.30× (8) | 1.09× (8) | 1.00× (8) | 1.43× (8) | 1.07× (8) | 0.49× (8) | 0.18× (8) | — (0/8) | 0.23× (8) | 1.09× |
| sequence | 174 (38) | 1.22× (38) | 1.10× (38) | 1.22× (38) | 1.27× (38) | 1.02× (38) | 0.36× (38) | 0.08× (38) | 0.04× (37) | 0.12× (38) | 1.10× |
| state | 533 (37) | 1.10× (37) | 0.98× (37) | 1.09× (37) | 1.37× (37) | 0.94× (37) | 0.17× (37) | 0.07× (37) | 0.60× (35) | 0.69× (37) | 0.98× |
| swimlane | 216 (21) | 1.07× (21) | 1.06× (21) | 1.06× (21) | 1.98× (21) | 1.04× (21) | 1.69× (21) | 0.13× (20) | — (0/21) | — (0/21) | 1.06× |
| timeline | 50.7 (14) | 1.57× (14) | 1.08× (14) | 1.24× (14) | 1.66× (14) | 1.05× (14) | 0.57× (14) | 0.09× (14) | — (0/14) | 0.25× (14) | 1.08× |
| treemap | 30.5 (8) | 0.92× (8) | 1.00× (8) | 0.89× (8) | 1.15× (8) | 1.04× (8) | 0.89× (8) | 0.14× (8) | — (0/8) | — (0/8) | 1.00× |
| treeview | 28.8 (13) | 0.88× (13) | 0.93× (13) | 0.80× (13) | 1.25× (13) | 0.88× (13) | 0.90× (13) | 0.17× (13) | — (0/13) | — (0/13) | 0.93× |
| usecase | 183 (24) | 1.27× (24) | 1.05× (24) | 1.13× (24) | 1.40× (24) | 0.91× (24) | 0.40× (24) | 0.12× (24) | — (0/24) | — (0/24) | 1.05× |
| venn | 31.7 (8) | 0.78× (8) | 0.77× (8) | 0.68× (8) | 0.89× (8) | 1.06× (8) | 1.68× (8) | 0.33× (8) | — (0/8) | — (0/8) | 0.77× |
| wardley | 62.1 (19) | 1.03× (19) | 1.04× (19) | 0.94× (19) | 1.63× (19) | 1.09× (19) | 0.63× (19) | 0.12× (19) | — (0/19) | — (0/19) | 1.04× |
| xychart | 50.5 (8) | 0.90× (8) | 1.09× (8) | 0.84× (8) | 1.44× (8) | 1.05× (8) | 0.63× (8) | 0.08× (8) | 0.17× (4) | 0.14× (7) | 1.09× |
| zenuml | 61.4 (16) | 1.22× (16) | 1.04× (16) | 0.81× (16) | 1.54× (16) | 0.99× (16) | 1.08× (16) | — (0/16) | — (0/16) | — (0/16) | 1.04× |

## One-shot (fresh process: start, import, first render, exit)

Diagram: `official/flowchart:flowchart.md#84` (60 bytes). 30 runs per command after one untimed run, commands interleaved in a seeded shuffled order per run. Wall is spawn to exit; library rows also report the in-process import and first-render times. CLIs are invoked as their installed bin files under Node (`npx` resolution excluded). Pele and BM ship no CLI. mmdc drives headless Chrome (/usr/bin/google-chrome), which is what Mermaid CLI users get; it renders with the Mermaid its own package depends on.

**Library: import + first render**

| command | runtime | runs | wall ms median [95%] | import ms | first render ms | ratio vs AM head A library [95%] | A/A [95%] |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AM head A library | node | 30 | 338 [332, 343] | 171 | 115 | — | 1.00 [0.98, 1.03] |
| AM head A (Bun) library | bun | 30 | 294 [293, 298] | 159 | 111 | 0.87 [0.86, 0.89] | 1.00 [0.98, 1.03] |
| AM head B library | node | 30 | 339 [334, 343] | 173 | 114 | 1.00 [0.98, 1.03] | 1.00 [0.98, 1.03] |
| AM head B (Bun) library | bun | 30 | 295 [295, 297] | 159 | 111 | 0.87 [0.86, 0.89] | 1.00 [0.98, 1.03] |
| AM Main library | node | 30 | 403 [394, 414] | 219 | 140 | 1.19 [1.16, 1.23] | 1.00 [0.98, 1.03] |
| AM prev library | node | 30 | 338 [333, 341] | 172 | 114 | 1.00 [0.98, 1.02] | 1.00 [0.98, 1.03] |
| Mermaid 13 library | node | 30 | 192 [190, 194] | 74.6 | 69.2 | 0.57 [0.56, 0.58] | 1.00 [0.98, 1.03] |
| Pele library | node | 30 | 79.2 [78.4, 80.7] | 29.0 | 11.8 | 0.23 [0.23, 0.24] | 1.00 [0.98, 1.03] |
| BM library | node | 30 | 271 [265, 273] | 79.1 | 148 | 0.80 [0.78, 0.82] | 1.00 [0.98, 1.03] |
| ZM library | node | 30 | 295 [291, 301] | 108 | 145 | 0.87 [0.86, 0.89] | 1.00 [0.98, 1.03] |

**CLI: as typed**

| command | runtime | runs | wall ms median [95%] | ratio vs AM head A CLI [95%] | A/A [95%] |
| --- | ---: | ---: | ---: | ---: | ---: |
| AM head A CLI | node | 30 | 295 [289, 299] | — | 1.02 [1.00, 1.04] |
| AM head B CLI | node | 30 | 300 [296, 303] | 1.02 [0.99, 1.04] | 1.02 [1.00, 1.04] |
| AM Main CLI | node | 30 | 362 [360, 367] | 1.23 [1.21, 1.26] | 1.02 [1.00, 1.04] |
| AM prev CLI | node | 30 | 301 [296, 304] | 1.02 [1.00, 1.04] | 1.02 [1.00, 1.04] |
| Mermaid 13 CLI | node | 30 | 192 [190, 197] | 0.65 [0.64, 0.67] | 1.02 [1.00, 1.04] |
| ZM CLI | node | 30 | 442 [440, 444] | 1.50 [1.48, 1.53] | 1.02 [1.00, 1.04] |
| Mermaid CLI mmdc 12.2.0 (mermaid 12.4.1) | node + headless Chrome | 30 | 1366 [1347, 1375] | 4.64 [4.53, 4.72] | 1.02 [1.00, 1.04] |

