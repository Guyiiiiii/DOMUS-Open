import {randomUUID} from 'node:crypto'
import {problem} from './files.mjs'

// The request names and sizes are pinned independently in the router script.
// Never accept a URL, transfer size or shell option from a browser.
const sizes={ping:1,downSmall:1048576,down:16777216,upSmall:524288,up:4194304}
const round=n=>Math.round(n*100)/100
const blank=()=>({state:'idle',running:false,latency:null,jitter:null,down:null,up:null,bytes:0})
export function speedMeter(bridge,allowed,now=Date.now){
 const available=typeof bridge?.speed==='function'
 let state=blank(),initiator,next=0
 function read(uid){
  return {...state,available,retryMs:Math.max(0,next-now()),canStop:state.running&&uid===initiator&&state.state!=='stopping'}
 }
 async function run(uid){
  const result=state
  const stopped=()=>result.state==='stopping'
  async function measure(phase){
   const access=await allowed(uid)
   if(stopped()||!access)throw Error('Stopped')
   const data=await bridge.speed(phase)
   if(stopped())throw Error('Stopped')
   if(!data||data.phase!==phase||data.bytes!==sizes[phase]||!Number.isFinite(data.ms)||data.ms<=0||data.ms>11000)throw Error('Incomplete sample')
   result.bytes+=data.bytes
   return data.ms
  }
  async function rate(direction){
   result.state=direction
   const small=direction+'Small'
   const pilot=await measure(small)
   // Keep the short sample on slow paths so a larger transfer won't time out.
   // On faster paths report the aggregate of both equal-size transfers.
   if(pilot*sizes[direction]/sizes[small]>7300)return round(sizes[small]*8/pilot/1000)
   const ms=await measure(direction)+await measure(direction)
   return round(2*sizes[direction]*8/ms/1000)
  }
  try{
   const latency=[await measure('ping'),await measure('ping'),await measure('ping')]
   result.jitter=round((Math.abs(latency[1]-latency[0])+Math.abs(latency[2]-latency[1]))/2)
   result.latency=round(latency.sort((a,b)=>a-b)[1])
   result.down=await rate('down')
   result.up=await rate('up')
   result.state='done'
  }catch{
   result.state=stopped()?'cancelled':'failed'
  }finally{
   result.running=false
   result.finished=now()
   next=Math.max(next,result.finished+3000)
  }
 }
 function act(uid,b){
  if(!available)problem(503,'软路由尚未接入测速')
  if(b?.action==='stop'&&Object.keys(b).length===2&&typeof b.id==='string'){
   if(!state.running||state.id!==b.id)problem(409,'这次测速已经结束')
   if(uid!==initiator)problem(403,'只能停止自己发起的测速')
   state.state='stopping'
   return read(uid)
  }
  if(b?.action!=='start'||b.confirm!==true||Object.keys(b).length!==2)problem(400,'请确认开始宽带测速')
  if(state.running)problem(409,'家里已有测速正在进行')
  if(now()<next)problem(429,'请稍后再测')
  initiator=uid
  state={...blank(),state:'ping',started:now(),id:randomUUID(),running:true}
  next=state.started+60000
  void run(uid)
  return read(uid)
 }
 return {act,read}
}
