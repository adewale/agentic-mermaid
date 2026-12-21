// Fixtures for the Basalt session probe (docs/project/basalt-backend-plan.md §2.2).
// `@@` is replaced with a fresh token on every call, so no result cache can answer.
// These are hand-built probe inputs, and `flowchart-50` is generated: robustness
// inputs, not real diagrams. They size a gap; they do not justify a layout rule.

const chain = n => {
  let source = 'flowchart TD\n'
  for (let i = 0; i < n; i++) source += `  n${i}[Step ${i} @@]\n`
  for (let i = 1; i < n; i++) source += `  n${Math.floor((i - 1) / 2)} -->|e${i}| n${i}\n`
  for (let i = 5; i < n; i += 7) source += `  n${i} --> n${(i * 3) % n}\n`
  return source
}

const flowchart7 = `flowchart LR\n  A[Start @@] --> B{Check}\n  B -->|yes| C[Build]\n  B -->|no| D[Fix]\n  D --> B\n  C --> E[(Store)]\n  E --> F([Ship])\n  F --> G[Done]\n`
const sequenceCore = `sequenceDiagram\n  participant A as Alice @@\n  participant B as Bob\n  participant C as Carol\n  A->>B: Hello Bob\n  B-->>A: Hi Alice\n  A->>C: Ping\n  Note over A,B: A note here\n  loop Every minute\n    C->>B: Heartbeat\n  end\n`
const classCore = `classDiagram\n  class Animal {\n    +String name @@\n    +int age\n    +eat() void\n  }\n  class Dog {\n    +bark() void\n  }\n  class Cat {\n    +meow() void\n  }\n`
const pie = `pie title Pets @@\n  "Dogs" : 386\n  "Cats" : 85\n  "Rats" : 15\n`

/** The nine fixtures of the cross-renderer table. */
export const fixtures = {
  'flowchart-7': flowchart7,
  'flowchart-50': chain(50),
  sequence: `${sequenceCore}  alt ok\n    B->>A: Fine\n  else bad\n    B->>A: Broken\n  end\n`,
  class: `${classCore}  class Owner {\n    +String name\n  }\n  Animal <|-- Dog\n  Animal <|-- Cat\n  Owner "1" --> "*" Animal : owns\n`,
  state: `stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running : start @@\n  Running --> Paused : pause\n  Paused --> Running : resume\n  Running --> Done : finish\n  Done --> [*]\n`,
  er: `erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE_ITEM : contains\n  CUSTOMER {\n    string name\n    string email\n  }\n  ORDER {\n    int id\n    date created\n  }\n  PRODUCT ||--o{ LINE_ITEM : "ordered in @@"\n`,
  pie,
  gantt: `gantt\n  title Plan @@\n  dateFormat YYYY-MM-DD\n  section A\n  Task one :a1, 2026-01-01, 30d\n  Task two :after a1, 20d\n  section B\n  Task three :2026-01-12, 12d\n  Task four :24d\n`,
  mindmap: `mindmap\n  root((Root @@))\n    Origins\n      Long history\n      Popularisation\n    Research\n      On effectiveness\n      On features\n    Tools\n      Pen and paper\n      Mermaid\n`,
}

/** The five fixtures of the stage table. Its sequence and class sources are the
 * shorter ones the recorded stage numbers were taken with. */
export const stageFixtures = {
  'flowchart-7': flowchart7,
  'flowchart-50': fixtures['flowchart-50'],
  sequence: sequenceCore,
  class: `${classCore}  Animal <|-- Dog\n  Animal <|-- Cat\n`,
  pie,
}
