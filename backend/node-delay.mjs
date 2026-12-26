import {createHash} from 'node:crypto'

// Probing is independent of policy selection. No destination, port, timeout or
// controller credentials are accepted from a browser or a relay packet.
export const batchSize=4
const target='https://www.gstatic.com/generate_204'
const timeout=4500
export const title=x=>typeof x==='string'&&x.isWellFormed()&&x.trim().length>0&&x.length<=120&&!/[/\\\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|https?:|token=|secret=|key=/i.test(x)&&x!=='.'&&x!=='..'
export const choiceName=x=>title(x)&&!/^(DIRECT|REJECT(?:-DROP)?|PASS|GLOBAL|COMPATIBLE|MATCH|BLOCK|DROP|DEFAULT)$/i.test(x.trim())
export const revision=group=>createHash('sha256').update(JSON.stringify([group.type,group.now,group.all])).digest('hex').slice(0,24)
export const latency=n=>Number.isInteger(n)&&n>0&&n<65535?n:null
const notice=/(?:到期时间|到期日期|套餐到期|订阅到期|剩余流量|流量剩余|下次重置|距离重置|流量重置|官网地址|有效期[至：:]|过期时间|traffic\s+remaining|expire[sd]?\s*[:：])/i
export const candidate=name=>choiceName(name)&&!notice.test(name)
export function isLeaf(name,proxy){
 return candidate(name)&&proxy&&typeof proxy==='object'&&!proxy.all&&proxy.leaf!==false&&
  (proxy.leaf===true||typeof proxy.type==='string'&&!!proxy.type)&&
  !/^(?:direct|reject(?:-drop)?|pass|compatible|selector|urltest|fallback|loadbalance|relay|dns)$/i.test(proxy.type)
}
export function validBatch({group,nodes,revision:rev}={}){
 return choiceName(group)&&typeof rev==='string'&&/^[a-f0-9]{24}$/.test(rev)&&
  Array.isArray(nodes)&&nodes.length>0&&nodes.length<=batchSize&&new Set(nodes).size===nodes.length&&nodes.every(candidate)
}

// Check the membership again at the service that can reach the controller.
export function matchesSnapshot(proxies,request,relay=false){
 if(!proxies||!validBatch(request)||!Object.hasOwn(proxies,request.group))return false
 const group=proxies[request.group]
 return group?.type==='Selector'&&Array.isArray(group.all)&&revision(group)===request.revision&&
  request.nodes.every(name=>group.all.includes(name)&&Object.hasOwn(proxies,name)&&
   (!relay||proxies[name]?.leaf===true)&&isLeaf(name,proxies[name]))
}

export function normalizeResults(rows,count){
 if(!Array.isArray(rows)||rows.length!==count)throw Error('Incomplete latency response')
 return rows.map(row=>{
  if(row?.status==='ok'&&latency(row.delay))return {status:'ok',delay:row.delay}
  if(row?.status==='timeout'||row?.status==='failed')return {status:row.status,delay:null}
  throw Error('Invalid latency response')
 })
}

export function controllerOrigin(value){
 const url=new URL(value)
 if(url.pathname!=='/'||url.hash||url.search||url.username||url.password||
  !(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw Error('Invalid controller origin')
 return url
}

export function createDelayProbe(env=process.env,transport=fetch){
 const secret=env.DOMUS_OPEN_MIHOMO_SECRET
 if(!secret||!env.DOMUS_OPEN_MIHOMO_URL)return
 let origin
 try{origin=controllerOrigin(env.DOMUS_OPEN_MIHOMO_URL)}catch{return}
 async function measure(name,signal){
  const url=new URL('proxies/'+encodeURIComponent(name)+'/delay',origin)
  url.search=new URLSearchParams({url:target,timeout:String(timeout),expected:'204'}).toString()
  const timer=AbortSignal.timeout(timeout+1200)
  try{
   const response=await transport(url,{method:'GET',redirect:'error',cache:'no-store',
    headers:{Authorization:'Bearer '+secret},signal:signal?AbortSignal.any([timer,signal]):timer})
   if(!response.ok){
    await response.body?.cancel()
    if([401,403].includes(response.status))return {status:'denied'}
    return {status:[408,504].includes(response.status)?'timeout':'failed'}
   }
   const data=await response.json()
   if(data?.delay===0||data?.delay===65535)return {status:'timeout'}
   const delay=latency(data?.delay)
   return delay?{status:'ok',delay}:{status:'failed'}
  }catch(error){
   return {status:timer.aborted||error?.name==='TimeoutError'?'timeout':'failed'}
  }
 }
 return async function probe(query,signal){
  if(!validBatch(query)||query.nodes.some(n=>n.includes(secret))||query.group.includes(secret))throw Error('Invalid latency query')
  const rows=await Promise.all(query.nodes.map(name=>measure(name,signal)))
  if(rows.some(row=>row.status==='denied'))throw Error('Controller denied latency tests')
  return normalizeResults(rows,query.nodes.length)
 }
}
