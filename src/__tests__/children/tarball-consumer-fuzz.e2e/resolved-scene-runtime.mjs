// @ts-check
// Copied into the consumer directory, so the bare specifier resolves to the
// installed package.
import { renderResolvedScene, renderMermaidSVG } from 'agentic-mermaid';
const source='flowchart LR\n A -->|uses ELK| B', options={style:'hand-drawn'};
const scene=renderResolvedScene(source, options);
console.log(JSON.stringify({version:scene.version, document:typeof document,
  families:['stateDiagram', 'stateDiagram-v2', 'flowchart LR'].map(header => renderResolvedScene(header+'\nA --> B',options).family),
  parts:scene.parts.length>0, equal:scene.svg===renderMermaidSVG(source,options),
  stable:JSON.stringify(scene)===JSON.stringify(renderResolvedScene(source,options)),
  jsonSafe:JSON.stringify(scene)===JSON.stringify(JSON.parse(JSON.stringify(scene)))}));
