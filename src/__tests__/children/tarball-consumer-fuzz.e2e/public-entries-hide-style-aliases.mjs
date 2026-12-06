// @ts-check
// Copied into the consumer directory, so the bare specifiers resolve to the
// installed package.
const entries = await Promise.all(['agentic-mermaid', 'agentic-mermaid/agent', 'agentic-mermaid/agent/core'].map(name => import(name)));
console.log(JSON.stringify(entries.map(entry => Object.hasOwn(entry, 'TUFTE_STYLE_ALIAS'))));
