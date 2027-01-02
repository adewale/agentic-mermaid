// Independently authored Pie entity display expectations shared by source and browser consumers.
export const PIE_ENTITY_FIXTURES = [
  // A reference is read once, as content (owner decision 110); Mermaid's
  // pre-parser reads `&#35;` as `&` and the code `#35;` (docs/project/divergences.md).
  { sourceLabel: 'A&#35;B', display: 'A#B', xml: 'A#B' },
  { sourceLabel: 'A&#65;B', display: 'AAB', xml: 'AAB' },
  { sourceLabel: 'A&#128;B', display: 'A€B', xml: 'A€B' },
  { sourceLabel: 'A&#x23;B', display: 'A#B', xml: 'A#B' },
  { sourceLabel: 'A&#amp;B', display: 'A&&B', xml: 'A&amp;&amp;B' },
  { sourceLabel: 'A&amp;B', display: 'A&B', xml: 'A&amp;B' },
  { sourceLabel: 'A#copy;B', display: 'A©B', xml: 'A©B' },
  { sourceLabel: 'A#92;rB', display: 'A\\rB', xml: 'A\\rB' },
  { sourceLabel: 'A#92;#35;B', display: 'A\\#B', xml: 'A\\#B' },
  { sourceLabel: 'A#92;XB', display: 'A\\XB', xml: 'A\\XB' },
  { sourceLabel: 'A#nbsp;B', display: 'A\u00a0B', xml: 'A\u00a0B' },
  { sourceLabel: 'A#reg;B', display: 'A®B', xml: 'A®B' },
  { sourceLabel: 'A#euro;B', display: 'A€B', xml: 'A€B' },
  { sourceLabel: 'A#trade;B', display: 'A™B', xml: 'A™B' },
  { sourceLabel: 'A#frac12;B', display: 'A½B', xml: 'A½B' },
  { sourceLabel: 'A#NotEqualTilde;B', display: 'A≂̸B', xml: 'A≂̸B' },
  { sourceLabel: 'A#notit;B', display: 'A¬it;B', xml: 'A¬it;B' },
  { sourceLabel: 'A#REG;B', display: 'A®B', xml: 'A®B' },
  { sourceLabel: 'A#Euro;B', display: 'A&Euro;B', xml: 'A&amp;Euro;B' },
  { sourceLabel: 'A#unknown;B', display: 'A&unknown;B', xml: 'A&amp;unknown;B' },
  { sourceLabel: 'A#constructor;B', display: 'A&constructor;B', xml: 'A&amp;constructor;B' },
  { sourceLabel: 'A#__proto__;B', display: 'A&__proto__;B', xml: 'A&amp;__proto__;B' },
] as const
