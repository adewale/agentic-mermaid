// Build heap/dist/agent.js separately with the internal purge exported.
// node --expose-gc heap.mjs edits.jsonl answers.json WIDTH results.json
import { readFileSync, writeFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
const [edits,oracle,sizeText,path] = process.argv.slice(2)
const width=Number(sizeText)
const documents=new Map(readFileSync(edits,'utf8').trim().split('\n').map(l=>{const d=JSON.parse(l);return [d.id,d.steps]}))
const ids=Object.keys(JSON.parse(readFileSync(oracle))).filter(id=>documents.has(id))
const rows=[]
process.env.AGENTIC_MERMAID_EXPERIMENTS='text-spans,output-cache'
process.env.AGENTIC_MERMAID_VERIFY_EVIDENCE='lazy'
process.env.AGENTIC_MERMAID_PENDING_BYTES='268435456'
delete process.env.AGENTIC_MERMAID_PENDING_PRESSURE
const api=await import('./heap/dist/agent.js')
let bytes=0,groups=0,evictions=0
globalThis[Symbol.for('agentic-mermaid.performance-observer.v1')]=event=>{
  if(event.kind!=='proof-budget')return
  bytes=event.bytes
  groups=event.groups
  if(event.outcome==='evict'||event.outcome==='oversize')evictions++
}
async function measure(){
  await setImmediate()
  global.gc()
  global.gc()
  const {heapUsed,arrayBuffers,external,rss}=process.memoryUsage()
  return {heapUsed,arrayBuffers,external,rss}
}
function draw(source){
  const verdict=api.verifyMermaid(source)
  const svg=api.renderMermaidSVGWithReceipt(source,{certify:false})
  const layout=api.layoutMermaidWithReceipt(source,{certify:false})
  return {verdict,svg,layout,json:JSON.stringify(layout.layout)}
}
async function measureBatch(batch){
  globalThis.live=batch.map(([id,i])=>draw(documents.get(id)[i]))
  const count=groups, charge=bytes
  const before=await measure()
  api.purgePendingProofs()
  if(bytes || groups)throw Error('residual groups')
  const after=await measure()
  api.purgePendingProofs()
  const control=await measure()
  rows.push({batch,charge,count,before,after,control,evictions})
  globalThis.live=null
}
for(let i=0;i<16;i++)draw('flowchart LR\n Warm'+i+' --> End'+i)
api.purgePendingProofs()
await measure()
if (process.env.SELECTION) {
  const samples=JSON.parse(readFileSync(process.env.SELECTION,'utf8'))[width]
  for (const sample of samples) {
    await measureBatch(sample.batch)
    const row=rows.at(-1)
    row.label=sample.label
    row.traceEstimate=sample.cost
  }
  writeFileSync(path,JSON.stringify({node:process.version,width,rows}))
} else for(let j=0;j<ids.length;j+=width){
  const block=ids.slice(j,j+width)
  for(let i=0;i<Math.max(...block.map(id=>documents.get(id).length));i++){
    await measureBatch(block.filter(id=>i<documents.get(id).length).map(id=>[id,i]))
  }
  writeFileSync(path,JSON.stringify({node:process.version,width,rows}))
  console.log(new Date().toISOString(),path,j+block.length,'documents',rows.length,'samples')
}
