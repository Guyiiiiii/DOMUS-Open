// Reads only the already-authenticated relay. No per-browser router commands.
const maxAge=55000
const valid=(x,now)=>!x?.sampleError&&Number.isSafeInteger(x?.net?.t)&&x.net.t>0&&x.net.t<=now+5000&&now-x.net.t<maxAge
const count=n=>Number.isSafeInteger(n)&&n>=0?n:undefined
const speed=n=>Number.isFinite(n)&&n>=0?n:undefined
export function clashSnapshot(sample,now=Date.now()){
 if(!valid(sample,now))return {}
 const {clash,controller:c}=sample.router||{}
 const process=['running','stopped','absent'].includes(clash)?clash:undefined
 const controller=process==='running'&&typeof c?.version==='string'&&/^(?:v?\d+\.\d+[a-zA-Z0-9.+_-]{0,50}|alpha-g[0-9a-f]{6,40})$/.test(c.version)?{
  version:c.version,mode:['rule','global','direct'].includes(c.mode)?c.mode:undefined,
  connections:count(c.connections),memory:count(c.memory),groups:count(c.groups)
 }:undefined
 return {time:sample.net.t,process,controller}
}
export function trafficMeter(read,snapshot,now=Date.now){
 let latest,running,until=0,interrupted=false
 const history=[]
 function accept(x){
  if(!valid(x,now())||latest&&x.net.t<latest.time)return false
  if(latest&&x.net.t===latest.time)return true
  const {t:time,wan,down,upload}=x.net
  latest={time,wan:typeof wan==='boolean'?wan:undefined,
   down:wan===false?undefined:speed(down),up:wan===false?undefined:speed(upload)}
  history.push({t:time,d:latest.down,u:latest.up})
  if(history.length>60)history.shift()
  return true
 }
 async function refresh(){
  const fallback=snapshot()
  accept(fallback)
  if(!read){interrupted=!valid(fallback,now());return}
  try{interrupted=!accept(await read())}catch{interrupted=true}
 }
 return async()=>{
  if(now()>=until&&!running){
   running=refresh().finally(()=>{until=now()+800;running=null})
  }
  if(running)await running
  const serverTime=now(),age=serverTime-latest?.time,stale=!latest||age>=maxAge||age< -5000
  return {serverTime,stale,interrupted,time:latest?.time,...(stale?{}:latest),history:[...history]}
 }
}
