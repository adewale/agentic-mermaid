// Node 24+, from a directory with independent tsup builds.
// node interleaved-receipts.mjs EDITS ANSWER_HASHES WIDTH OUTPUT base=BASE last=LAST 8=NEW 1c=NEW 4s=NEW
// A numeric arm is an extra MiB limit for pending proofs. Suffix c certifies
// under pressure. Suffix s skips admission if space is insufficient.
// TRACE=1 is for an independent, untimed replay only.
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [edits, oracle, widthText, out, ...builds] = process.argv.slice(2)
const width = Number(widthText)
if (!Number.isInteger(width) || width < 1 || !out) throw Error('expected EDITS ANSWER_HASHES WIDTH OUTPUT builds')
const trace = process.env.TRACE === '1'
const policy = process.env.SCHEDULE ?? 'sliding'
if (!['sliding','burst','unread','verify-first'].includes(policy)) throw Error('unknown schedule')
const hash = data => createHash('sha256').update(data).digest('hex')
const ms = clock => (clock.user + clock.system)/1000

if (process.send) {
  const api = await import(pathToFileURL(resolve(edits,'dist/agent.js')).href)
  const settings = { certify: false }
  let stats, work
  if (trace) globalThis[Symbol.for('agentic-mermaid.performance-observer.v1')] = event => {
    if (!work) return
    if (event.kind === 'work') {
      if (event.owner === 'request-layout') work.layouts+=event.units
      if (event.owner === 'paint-certification') work.checks+=event.units
      if (event.owner === 'certificate-rerender') work.rerenders+=event.units
    }
    if (event.kind === 'proof-budget') {
      const {bytes,groups,groupBytes,outcome,limitBytes} = event
      if (bytes < 0 || bytes > limitBytes || groups < 0) stats.violations++
      stats.peak = Math.max(stats.peak, bytes)
      stats.groups = Math.max(stats.groups, groups)
      stats.finalBytes = bytes
      stats[outcome]=(stats[outcome]??0)+1
      if (outcome==='store' || outcome==='oversize' || outcome==='skip') work.charge=groupBytes
    }
  }
  function phase(row,action) {
    if (trace) {
      work=row
      action()
      work=undefined
      return
    }
    const t = process.threadCpuUsage(), c = process.cpuUsage(), now = performance.now()
    action()
    row.wall+=performance.now()-now
    row.process+=ms(process.cpuUsage(c))
    row.thread+=ms(process.threadCpuUsage(t))
  }
  function draw(block) {
    const rows=[], pending=[]
    stats={peak:0,groups:0,violations:0}
    function finish() {
      const job=pending.shift()
      const {row,verdict,source}=job
      let receipts
      phase(row,()=>{
        if (policy==='verify-first') produce(job,source)
        if (policy!=='unread') receipts=JSON.stringify([job.svg.receipt,job.layout.receipt])
      })
      row.ok=verdict.ok
      row.hash=hash(JSON.stringify([verdict,job.svg.svg,job.json,receipts,undefined]))
    }
    function produce(job,source) {
      job.svg=api.renderMermaidSVGWithReceipt(source,settings)
      job.layout=api.layoutMermaidWithReceipt(source,settings)
      job.json=JSON.stringify(job.layout.layout)
    }
    const rounds=Math.max(...block.map(d=>d.steps.length))
    for (let i=0;i<rounds;i++) {
      const active=block.filter(d=>i<d.steps.length)
      for (const {id,steps} of active) {
        // Never admit the next edit of an unfinished document.
        while (pending.some(job=>job.row.id===id)) finish()
        const row=trace ? {id,i,layouts:0,checks:0,rerenders:0,charge:0} : {id,i,process:0,thread:0,wall:0}
        const job={row,source:steps[i]}
        phase(row,()=>{
          job.verdict=api.verifyMermaid(job.source)
          if (policy!=='verify-first') produce(job,job.source)
        })
        if (trace) row.readyChecks=row.checks
        pending.push(job)
        rows.push(row)
        if (policy==='unread' || (policy!=='burst' && pending.length>=width)) finish()
      }
      if (policy==='burst') while(pending.length) finish()
    }
    while (pending.length) finish()
    return { rows, ...(trace?{stats}:{}),peakKiB:process.resourceUsage().maxRSS }
  }
  process.on('message',block=>{
    if (!block) return process.disconnect()
    process.send(draw(block))
  })
  process.send('ready')
} else {
  const raw=readFileSync(edits,'utf8'), expected=JSON.parse(readFileSync(oracle,'utf8'))
  const docs=new Map(raw.trim().split('\n').map(line=>{const d=JSON.parse(line);return [d.id,d]}))
  const order=Object.keys(expected).filter(id=>docs.has(id))
  if (docs.size!==order.length || !builds.length) throw Error('missing documents or builds')
  const names=builds.map(build=>build.split('=')[0])
  if (new Set(names).size!==builds.length) throw Error('duplicate name')
  const meta={node:process.version,width,trace,policy,arms:names,parallelism:availableParallelism(),inputHash:hash(raw),oracleHash:hash(readFileSync(oracle)),documents:docs.size}
  const workers=new Map(), blocks=[]
  let state=123456789, differences=0, steps=0, violations=0
  function shuffle(values) {
    const a=[...values]
    for (let i=a.length-1;i>0;i--) {
      state=(Math.imul(state,1664525)+1013904223)>>>0
      const j=Math.floor((state/2**32)*(i+1))
      const v=a[j];a[j]=a[i];a[i]=v
    }
    return a
  }
  async function call(worker,data) {
    const reply=once(worker,'message')
    worker.send(data)
    return (await reply)[0]
  }
  try {
    for (const build of builds) {
      const [name,path]=build.split('=')
      const env={...process.env, AGENTIC_MERMAID_EXPERIMENTS:'text-spans,output-cache',AGENTIC_MERMAID_VERIFY_EVIDENCE:name==='base'?'0':'lazy'}
      for (const key of ['NODE_OPTIONS','BUN_OPTIONS','AGENTIC_MERMAID_SCENE_ASSERTIONS','AGENTIC_MERMAID_PENDING_BYTES','AGENTIC_MERMAID_PENDING_PRESSURE']) delete env[key]
      if (!['last','base'].includes(name)) {
        const amount=Number(name.replace(/[cs]$/,''))
        if (!Number.isFinite(amount)||amount<0) throw Error('invalid MiB limit')
        env.AGENTIC_MERMAID_PENDING_BYTES=String(Math.floor(amount*2**20))
        if (name.endsWith('c')) env.AGENTIC_MERMAID_PENDING_PRESSURE='certify'
        if (name.endsWith('s')) env.AGENTIC_MERMAID_PENDING_PRESSURE='skip'
      }
      const worker=fork(process.argv[1],[path,'-',widthText,'-'],{env})
      worker.on('exit',(code,signal)=>{if (code||signal) throw Error(name+' exited '+(signal??code))})
      workers.set(name,worker)
      await once(worker,'message')
      await call(worker,Array.from({length:16},(_,i)=>({id:String(i),steps:[i%2?'flowchart TD\n Warm'+i+'[Warm up] --> |Check| End'+i:'stateDiagram-v2\n [*] --> Warming'+i]})))
    }
    for (let n=0;n<order.length;n+=width) {
      const ids=order.slice(n,n+width), data=ids.map(id=>docs.get(id))
      const arms=shuffle(names), results={}
      for (const name of arms) {
        const answer=await call(workers.get(name),data)
        results[name]=answer
        for (const {id,i,hash} of answer.rows) if (hash!==expected[id][i]) differences++
        violations+=answer.stats?.violations??0
      }
      steps+=results[arms[0]].rows.length
      blocks.push({ids,arms,results})
      if (n+width>=order.length || blocks.length%Math.max(1,Math.floor(64/width))===0) {
        writeFileSync(out,JSON.stringify({meta,steps,differences,violations,blocks}))
        console.log(new Date().toISOString(),out,steps,'steps',differences,'different',violations,'violations')
      }
    }
  } finally {
    for (const worker of workers.values()) if (worker.connected) worker.send(null)
  }
  if (differences || violations) process.exitCode=1
}
