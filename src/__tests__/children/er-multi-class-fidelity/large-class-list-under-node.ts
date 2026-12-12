// Run by plain Node, whose call-argument ceiling is lower than Bun's.
import { parseErDiagram } from '../../../er/parser.ts'

const classes = 'hot,'.repeat(200000) + 'hot';
const chart = parseErDiagram(['erDiagram', 'A ||--o{ B : x', 'class A vip', 'class A ' + classes]);
if (chart.entities[0]?.className?.split(' ').length !== 200002) process.exit(1);
