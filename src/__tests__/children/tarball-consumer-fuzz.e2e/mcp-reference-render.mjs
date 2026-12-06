// @ts-check
// Copied into the consumer directory, so the bare specifier resolves to the
// installed package. env: AM_MCP_INPUTS, a JSON file of { source, options } inputs.
import { readFileSync } from 'node:fs';
import { renderMermaidSVG, renderMermaidASCII } from 'agentic-mermaid/agent';
/** @type {Array<{ source: string, options: import('agentic-mermaid').RenderOptions }>} */
const inputs = JSON.parse(readFileSync(String(process.env.AM_MCP_INPUTS), 'utf8'));
process.stdout.write(JSON.stringify(inputs.map(({ source, options }) => ({
  svg: renderMermaidSVG(source, options),
  ascii: renderMermaidASCII(source, { ...options, useAscii: true, colorMode: 'none' }),
}))));
