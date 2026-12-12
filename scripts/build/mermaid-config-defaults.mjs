// @ts-check
// Plain Node: print the reference Mermaid's initialized default config as a
// module source. argv: the reference install's package.json.
import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
// Modules load from the reference install, not this repository.
const reference=createRequire(String(process.argv[2]));
/** @type {{ JSDOM: new (html: string) => { window: Window & typeof globalThis } }} */
const {JSDOM}=reference('jsdom');const dom=new JSDOM('<html><body></body></html>');
for(const key of /** @type {const} */ (['window','document','navigator','HTMLElement','SVGElement','Element','Node','Option']))Object.defineProperty(globalThis,key,{configurable:true,value:dom.window[key]});
/** @type {{ default: { mermaidAPI: { defaultConfig: Record<string, unknown> } } }} */
const {default:mermaid}=await import(pathToFileURL(reference.resolve('mermaid')).href);
const cfg=mermaid.mermaidAPI.defaultConfig;
/** @param {unknown} value @returns {string} */
function literal(value){
 if(value===undefined)return 'undefined';
 if(typeof value==='function')return '('+value.toString()+')';
 if(Array.isArray(value))return '['+value.map(literal).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.entries(value).map(([key,entry])=>JSON.stringify(key)+':'+literal(entry)).join(',')+'}';
 return JSON.stringify(value);
}
/** @param {Record<string, unknown>} obj @returns {string[]} */
const keyify=obj=>Object.keys(obj).flatMap(key=>Array.isArray(obj[key])?[]:typeof obj[key]==='object'&&obj[key]!==null?[key,...keyify(/** @type {Record<string, unknown>} */ (obj[key]))]:[key]);
process.stdout.write('const config='+literal(cfg)+';export default config;export const configKeys=new Set('+JSON.stringify([...new Set(keyify(cfg))])+');');
