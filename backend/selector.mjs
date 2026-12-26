import {hkdfSync,randomUUID} from 'node:crypto'
import {lstat,readFile,rename,writeFile,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {encode,decode} from './relay.mjs'
import {createDelayProbe,validBatch,matchesSnapshot,normalizeResults,title} from './node-delay.mjs'

// One DOMUS instance and its single existing collector share this exchange.
// Separate keys prevent samples, requests and replies being used interchangeably.
function mailbox(dir,secret,kind){
 if(!Buffer.isBuffer(secret)||secret.length!==32)throw Error('Invalid relay key')
 const key=Buffer.from(hkdfSync('sha256',secret,'domus-open.1','oc.'+kind,32))
 const path=join(dir,'oc-'+kind+'.enc'),limit=kind==='answer'?1048576:4096
 let stamp
 async function send(packet){
  const bytes=encode({...packet,net:{t:Date.now()}},key)
  if(bytes.length>limit)throw Error('Invalid packet size')
  const tmp=path+'.'+randomUUID()
  await writeFile(tmp,bytes,{flag:'wx',mode:0o600})
  try{await rename(tmp,path)}catch(e){await unlink(tmp).catch(()=>{});throw e}
 }
 async function receive(){
  const info=await lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(!info||!info.isFile()||info.size>limit||info.nlink!==1)return
  const next=[info.ino,info.mtimeMs,info.size].join('-')
  if(stamp===next)return
  stamp=next
  // A new reader may see the last authenticated reply before the worker
  // answers. Discard expired data without replaying the outbound command.
  let packet
  try{packet=decode(await readFile(path),key)}
  catch(e){if(e.message==='Stale sample')return;throw e}
  if(typeof packet.id!=='string'||!/^[a-f0-9-]{36}$/.test(packet.id)||Math.abs(packet.net.t-Date.now())>8500)return
  return packet
 }
 return {send,receive}
}
function command(x){
 if(x?.op==='list')return {op:'list'}
 if(x?.op!=='select'||![x.group,x.node,x.expected].every(s=>typeof s==='string'&&s.length>0&&s.length<=120&&!/[\x00-\x1f\x7f]/.test(s)))throw Error('Invalid request')
 return {op:'select',group:x.group,node:x.node,expected:x.expected}
}
function probe(x){
 if(x?.op!=='speed'||!['ping','downSmall','down','upSmall','up'].includes(x.step))throw Error('Invalid speed step')
 return {op:'speed',step:x.step}
}
function latencyQuery(x){
 if(x?.op!=='delay'||Object.keys(x).length!==4||!validBatch(x))throw Error('Invalid latency query')
 return {op:'delay',group:x.group,revision:x.revision,nodes:x.nodes}
}
function channel(dir,key,prefix,validate,timeout,interval){
 const requests=mailbox(dir,key,prefix+'request'),answers=mailbox(dir,key,prefix+'answer')
 let last=Promise.resolve()
 function ask(data){
  const work=last.then(async()=>{
   const id=randomUUID(),end=Date.now()+timeout
   await requests.send({id,query:validate(data)})
   do{
    await wait(interval)
    const reply=await answers.receive()
    if(reply?.id!==id)continue
    if(reply.ok!==true)throw Error('Controller unavailable')
    return reply.value
   }while(Date.now()<end)
   throw Error('Relay timed out')
  })
  last=work.catch(()=>{})
  return work
 }
 return ask
}
export function selectorClient(dir,key,{timeout=9000,interval=70}={}){
 const ask=channel(dir,key,'',command,timeout,interval)
 const test=channel(dir,key,'speed-',probe,timeout+6000,interval)
 const delay=channel(dir,key,'delay-',latencyQuery,timeout+4500,interval)
 let pending
 return {
  speed(step){return test({op:'speed',step})},
  delay(query){return delay({...query,op:'delay'})},
  read(){
   if(!pending)pending=ask({op:'list'}).finally(()=>{pending=undefined})
   return pending
  },
  select({group,node,expected}){
   return ask({op:'select',group,node,expected})
  }
 }
}
function listen(dir,key,prefix,validate,handle,interval){
 const requests=mailbox(dir,key,prefix+'request'),answers=mailbox(dir,key,prefix+'answer')
 const started=Date.now(),seen=new Map()
 let working=false,stopped=false,timer
 async function poll(){
  if(working||stopped)return
  working=true
  try{
   const msg=await requests.receive()
   const now=Date.now()
   for(const [id,t] of seen)if(t<now-20000)seen.delete(id)
   if(!msg||msg.net.t<started||msg.net.t>now+1000||now-msg.net.t>2500||seen.has(msg.id))return
   seen.set(msg.id,now)
   let reply
   try{reply={ok:true,value:await handle(validate(msg.query))}}
   catch{reply={ok:false}}
   await answers.send({id:msg.id,...reply})
  }catch{ /* Never execute a bad packet or log controller input. */ }
  finally{working=false}
 }
 timer=setInterval(poll,interval)
 timer.unref()
 return ()=>{stopped=true;clearInterval(timer)}
}

export function selectorWorker(dir,key,handle,{interval=230,delay=createDelayProbe()}={}){
 // The existing SSH adapter only invokes one fixed policy command. Require a
 // versioned capability in its authenticated list before sending a new action.
 // Explicit null keeps the action off even if the router supports it.
 const direct=typeof delay==='function'
 const enabled=packet=>direct||delay===undefined&&packet?.nodeDelay==='single-v1'
 const controller=listen(dir,key,'',command,async query=>{
  const reply=await handle(query)
  return query.op==='list'?{...reply,nodeDelay:enabled(reply)}:reply
 },interval)
 const speed=listen(dir,key,'speed-',probe,handle,interval)
 const latency=direct||delay===undefined?listen(dir,key,'delay-',latencyQuery,async query=>{
  const packet=await handle({op:'list'})
  if(!enabled(packet)||!matchesSnapshot(packet?.proxies,query,true))throw Error('Unavailable or outdated group')
  if(direct)return normalizeResults(await delay(query),query.nodes.length)
  const {group,nodes}=query
  const expected=packet.proxies[group].now
  if(!title(expected))throw Error('Invalid current selection')
  // Keep one leaf per request within the existing SSH timeout. Only return
  // the normalized row for the requested node, never raw controller output.
  const rows=await Promise.all(nodes.map(async node=>{
   try{
    const reply=await handle({op:'delay',group,node,expected})
    if(reply?.op!=='delay'||reply.node!==node)return {status:'failed'}
    return normalizeResults([reply],1)[0]
   }catch{return {status:'failed'}}
  }))
  return normalizeResults(rows,nodes.length)
 },interval):null
 return ()=>{controller();speed();latency?.()}
}
