// Isolated, deliberately disruptive experiment. Run in its own Bun process.
// The published entry never imports this file. Supply an independent Pele
// source tree, without installing Pele into the renderer or copying its code.
import { mock } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { dlopen, ptr } from 'bun:ffi'

const [peer, experiment, reference, output, count='3', distribution] = process.argv.slice(2)
const arms=['standard','peer','short','both']
if (experiment!=='matrix' || !output || !distribution) {
  throw Error('Usage: bun eval/basalt/kernel-trial.mjs PELE_ROOT matrix BASE.json OUT.json REPEATS PELE_DIST')
}
process.env.AGENTIC_MERMAID_EXPERIMENTS = 'text-spans'
const kernel = await import(resolve(peer, 'src/layout/compound.ts'))
const {routePath} = await import(resolve(peer, 'src/svg/edges.ts'))
const direct = await import('../../src/basalt/graph/place/direct.ts')
const {placeGraph, placementSink} = direct
const {fitSizeToLayoutGrid: fit} = await import('../../src/shared/layout-grid.ts')
const directions = {RIGHT:'LR',LEFT:'RL',UP:'BT',DOWN:'TB'}
const shifted = (x,y,ox,oy) => ({x:x-ox,y:y-oy})

// Incoming route axis triples are distinct from Basalt's actual vertices.
// Resolve elbows here. Basalt still clips to its own shapes and markers.
function stepPoints(route, ox, oy) {
  const {tokens} = routePath(route, 'step', 0, 0)
  const points = []
  for (let i=0; i<tokens.length;) {
    const op=tokens[i++], length=tokens[i++]
    if (op!==77 && op!==76 && op!==81) throw Error('Non-step geometry')
    const p=shifted(tokens[i],tokens[i+1],ox,oy)
    i+=length
    const a=points.at(-2), b=points.at(-1)
    if (b && b.x===p.x && b.y===p.y) continue
    if (a && ((p.x===b.x && b.x===a.x && (p.y-b.y)*(b.y-a.y)>=0)
      || (p.y===b.y && b.y===a.y && (p.x-b.x)*(b.x-a.x)>=0))) points.pop()
    points.push(p)
  }
  const end=shifted(route.at(-3), route.at(-2),ox,oy), p=points.at(-1)
  if (p && Math.hypot(p.x-end.x,p.y-end.y)>.01) points.push(end)
  return points
}

// Consume only the measured, still unplaced topology. Split hierarchy links,
// self-loops and unsupported records go through the original solver and pay
// for the attempt. No pre-rendered geometry or results are supplied.
function substitute(t,owners) {
  if (t.root!==0 || !t.edges.length || t.edges.some(e=>e.input.hierarchySegment)) return
  const opts=t.nodes[0].input.layoutOptions, dir=directions[opts['elk.direction']]
  const flat=[], parents=[], nodeLabels=[[]], nodePorts=[[]], labels=[], ports=[], edgeLabels=[], hosts=[]
  for (let h=1;h<t.nodes.length;h++) {
    const row=t.nodes[h], n=row.input
    if (row.owner.kind==='empty-body' || n.ports?.some(p=>p.labels?.length)) return
    const entry=kernel.cnode(fit(n.width??0),fit(n.height??0))
    entry.seq=h-1
    entry.span=Math.max(0,(dir==='LR'||dir==='RL'?entry.h:entry.w)-12)
    if (row.children) {
      if (!row.children.length) return
      entry.isGroup=true
      entry.dir=directions[n.layoutOptions?.['elk.direction']]
      entry.minW=Math.max(0,...(n.labels??[]).map(l=>(l.width??0)+28))
      const pad=n.layoutOptions?.['elk.padding']??''
      const side=k=>Number(pad.match(new RegExp(k+'=([.0-9]+)'))?.[1]??20)
      entry.padX=side('left')
      entry.padTop=side('top')
      entry.padBottom=side('bottom')
      entry.span=Infinity
    }
    flat.push(entry)
  }
  const visit=h=>{
    const row=t.nodes[h]
    for(const e of row.edges??[])hosts[e]=h
    for(const c of row.children??[]) {
      parents[c]=h
      flat[c-1].parent=h-1
      nodePorts[c]=(t.nodes[c].input.ports??[]).map(p=>ports.push({id:p.id,node:c,labels:[]})-1)
      nodeLabels[c]=(t.nodes[c].input.labels??[]).map(l=>labels.push({id:l.id,text:l.text,node:c,frame:c,port:false})-1)
      visit(c)
    }
  }
  visit(0)
  const nodeOf=k=>k<t.nodes.length?k:t.ports[k-t.nodes.length].node
  const links=[]
  for(const [i,e] of t.edges.entries()){
    const src=nodeOf(t.sources[i][0])-1,dst=nodeOf(t.targets[i][0])-1
    if(src===dst || src<0 || dst<0 || e.input.labels?.length>1 || flat[src].isGroup || flat[dst].isGroup) return
    const l=e.input.labels?.[0]
    edgeLabels[i]=l?[labels.push({id:l.id,text:l.text,edge:i,frame:hosts[i],port:false})-1]:[]
    links.push({src,dst,minlen:1,labelW:fit(l?.width??0),labelH:fit(l?.height??0),labelX:0,labelY:0,route:[]})
  }
  kernel.inheritCrossedDirections(flat,links.map(e=>[e.src,e.dst]))
  const size=kernel.compoundLayout(flat,links,dir,{nodeSep:28,edgeSep:16,rankSep:48,portSep:20,tracks:true,headRoom:8})
  if (links.some(e=>e.route.length<6)) return
  const boxes=[{x:0,y:0,width:size.width+80,height:size.height+80},...flat.map(c=>({x:c.x-c.w/2+40,y:c.y-c.h/2+40,width:c.w,height:c.h}))]
  const sink=placementSink(t,owners,{parents,nodePorts,nodeLabels,labels,ports,edgeLabels})
  sink.shape('graph',0,0,boxes[0])
  const ends=[]
  for (const [i,l] of links.entries()) {
    ends[t.sources[i][0]-t.nodes.length]=[l.route[0]+40,l.route[1]+40]
    ends[t.targets[i][0]-t.nodes.length]=[l.route.at(-3)+40,l.route.at(-2)+40]
  }
  const emit=h=>{
    for(const c of t.nodes[h].children??[]) {
      const b=boxes[c],parent=boxes[h]
      sink.shape('node',c,h,{...b,x:b.x-parent.x,y:b.y-parent.y})
      for(const k of nodePorts[c]){
        const [x,y]=ends[k]??[b.x,b.y]
        sink.shape('port',k,h,{x:x-b.x,y:y-b.y,width:0,height:0})
      }
      for (const [j,k] of nodeLabels[c].entries()) {
        const l=t.nodes[c].input.labels[j]
        sink.shape('label',k,c,{x:0,y:0,width:fit(l.width??0),height:fit(l.height??0)})
      }
      emit(c)
    }
  }
  emit(0)
  for (const [i,e] of links.entries()) {
    const h=hosts[i], b=boxes[h], ox=b.x-40,oy=b.y-40
    const points=stepPoints(e.route,ox,oy)
    if (points.length<2) return
    sink.edge(i,h,h,{startPoint:points[0],endPoint:points.at(-1),bendPoints:()=>points.slice(1,-1),junctionPoints:()=>undefined,incomingShape:t.sources[i][0],outgoingShape:t.targets[i][0]})
    if(edgeLabels[i].length) sink.shape('label',edgeLabels[i][0],h,{x:e.labelX-ox-e.labelW/2,y:e.labelY-oy-e.labelH/2,width:e.labelW,height:e.labelH})
  }
  return sink.finish()
}

let activity, mode
const original={...direct}
mock.module('../../src/basalt/graph/place/direct.ts',()=>({...original,placeGraph(t,o,...rest) {
  if(mode!=='peer' && mode!=='both')return placeGraph(t,o,...rest)
  const placed=substitute(t,o)
  if(placed){activity.replaced++;return placed}
  activity.general++
  return placeGraph(t,o,...rest)
}}))
const route={...await import('../../src/basalt/graph/route/index.ts')}
const {keepingRoutes}=await import('../../src/basalt/graph/route/pipeline.ts')
mock.module('../../src/basalt/graph/route/index.ts',()=>({...route,runRouteGraphStages(s,tracks) {
  if(mode!=='short' && mode!=='both')return route.runRouteGraphStages(s,tracks)
  activity.short++
  if(s.features.edges) keepingRoutes(s,()=>route.clipRouteShapes(s),undefined)
  const parallel=keepingRoutes(s,()=>route.routeParallelLanes(s,tracks),{ran:true,tracksSeated:false})
  if(s.features.edges) keepingRoutes(s,()=>route.runRouteFinishingStage(s),undefined)
  route.translateRouteOrigin(s,s.setup.layoutPadding,s.setup.style)
  const notes=route.runRouteStateNoteStage(s)
  return {tracksSeated:parallel.tracksSeated,titleBandRepairs:0,notes}
}}))

const lib=await import('../../src/index.ts'),agent=await import('../../src/agent/index.ts')
const {realDiagrams}=await import('../quality/real-diagrams.ts')
const {paintedTextApi}=await import('../shared/painted-text.ts')
const {score}=await import('../quality/score.ts')
const paint=await paintedTextApi(process.cwd())
const sha=s=>createHash('sha256').update(s).digest('hex')
const corpus=new Map((await realDiagrams()).map(d=>[d.id,d.source]))
const base=JSON.parse(readFileSync(reference,'utf8'))
const panels=Object.fromEntries([...arms,'pele'].map(a=>[a,base.map(b=>({id:b.id,times:[]}))]))
const pele=await import(resolve(distribution))
let seed=936759
function shuffle(all){
  const values=[...all]
  for(let k=values.length-1;k>0;k--){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    const u=Math.floor((seed/2**32)*(k+1))
    const x=values[k]
    values[k]=values[u]
    values[u]=x
  }
  return values
}
if(base.length!==217 || !(Number(count)>0))throw Error('Need the full quality capture and a positive number of traversals')
const {symbols}=dlopen('libc.so.6',{clock_gettime:{args:['i32','ptr'],returns:'i32'}})
const spec=new BigInt64Array(2),address=ptr(spec)
function cpu(){symbols.clock_gettime(3,address);return Number(spec[0])*1e3+Number(spec[1])/1e6}
// All modes use the same source imports in a single process. The full
// public-package comparison remains separate from this diagnostic.
for(let pass=0;pass<=Number(count);pass++) {
  for(const [i,b] of shuffle(base.entries())) {
    const src=corpus.get(b.id)
    if (sha(src)!==b.source) throw Error('Panel mismatch')
    for (mode of shuffle([...arms,'pele'])) {
      const row=panels[mode][i]
      activity={replaced:0,general:0,short:0}
      try {
        const t=cpu(),svg=mode==='pele'?pele.render(src).svg:lib.renderMermaidSVG(src)
        row.times.push(cpu()-t)
        row.activity=activity
        if(pass===0) row.svg=sha(svg)
        else if(row.svg!==sha(svg)) row.unstable=true
      }catch(e){row.error=String(e).slice(0,240)}
    }
  }
  if(panels.standard.some((r,i)=>r.svg!==base[i].svg))throw Error('Invalid control')
  if(!panels.peer.some(r=>r.activity?.replaced) || !panels.short.every(r=>r.activity?.short))throw Error('Intervention did not run')
  console.error('Measured',pass)
}
for (mode of arms) {
  const rows=panels[mode]
  for (const [i,b] of base.entries()) {
    const src=corpus.get(b.id),r=rows[i]
    activity={replaced:0,general:0,short:0}
    try {
      const result=lib.renderMermaidSVGWithReceipt(src)
      r.certification=result.receipt.layoutCertification?.status
      r.receipt=sha(JSON.stringify(result.receipt))
      const layout=agent.layoutMermaidWithReceipt(src)
      r.layout=sha(JSON.stringify(layout))
      const {svg,painting}=paint(src)
      r.samePainted=sha(svg)===r.svg
      r.quality=score(layout.layout,{svg,painting,source:src})
      r.worse=Object.keys(b.quality).filter(k=>k!=='area' && r.quality[k]>b.quality[k])
      r.better=Object.keys(b.quality).filter(k=>k!=='area' && r.quality[k]<b.quality[k])
      try{lib.renderMermaidSVGWithReceipt(src,{layoutSafety:'strict'});r.strict='returned'}catch(e){r.strict=e.name}
    } catch(e) {r.checkError=String(e).slice(0,240)}
  }
  console.error(mode,'changed',rows.filter((r,i)=>r.svg!==base[i].svg).length,'quality losses',rows.filter(r=>r.worse?.length).length)
}
if(panels.standard.some((r,i)=>r.receipt!==base[i].receipt || r.layout!==base[i].layout || r.strict!==(base[i].strict.error??'returned') || JSON.stringify(r.quality)!==JSON.stringify(base[i].quality)))throw Error('Control differs from the reference')
writeFileSync(output, JSON.stringify(panels))
