import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {problem} from './files.mjs'

const bases={mp:process.env.DOMUS_OPEN_MOVIEPILOT_BASE,emby:process.env.DOMUS_OPEN_EMBY_BASE}
export const validId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v)
export function id(v){if(!validId(v))problem(400,'无效的媒体编号');return v}
export function number(v){
 if(!/^\d{1,9}$/.test(String(v)))problem(400,'编号无效')
 return Number(v)
}
export function items(v){return Array.isArray(v)?v:Array.isArray(v?.Items)?v.Items:[]}
export const text=v=>typeof v==='string'?v.slice(0,4000):typeof v==='number'?String(v):''
export class MediaClient{
 #tokens={}
 #overlay={}
 #ready
 bind(load){this.#ready=load}
 overlay(table){
  if(JSON.stringify(table)!==JSON.stringify(this.#overlay)){this.#overlay=table;this.clear()}
 }
 #credentials(service){return this.#overlay[service]??this.#tokens[service]}
 sameEmbyIdentity(user,token){const p=this.#credentials('emby');return !!p&&(p.user===user||p.token===token)}
 #cache=new Map()
 #pending=new Map()
 #calls=[]
 #version=0
 constructor(transport=fetch,tokens){this.transport=transport;this.fixed=!!tokens;if(tokens)this.#tokens=tokens}
 async authorize(){
  if(this.#ready)this.overlay(await this.#ready())
 }
 clear(){this.#version++;this.#cache.clear();this.#pending.clear()}
 base(service){return this.#credentials(service)?.base||bases[service]}
 configured(service){return !!this.#credentials(service)?.token}
 user(){return this.#credentials('emby')?.user? id(this.#credentials('emby').user):problem(403,'请先授权 Emby')}
 async request(service,path,params={},options={}){
  if(this.#ready)await this.authorize()
  const auth=this.#credentials(service)
  if(!auth?.token)problem(403,'请在连接设置中授权影音服务')
  const base=this.base(service)
  if(!base)problem(503,'请在服务端配置媒体服务地址')
  const url=new URL(path,base)
  if(!url.href.startsWith(base))problem(400,'无效服务地址')
  for(const [k,v] of Object.entries(params))if(v!==undefined&&v!==null&&v!=='')url.searchParams.set(k,String(v))
  const headers=service==='mp'?(auth.kind==='key'?{'X-API-KEY':auth.token}:{Authorization:'Bearer '+auth.token}):
   {'X-Emby-Token':auth.token,'X-Emby-Authorization':'Emby Client="DOMUS", Device="DOMUS", DeviceId="domus-open-local", Version="1.0"'}
  if(options.body)headers['Content-Type']='application/json'
  if(options.range)headers.Range=options.range
  let response
  try{
   response=await this.transport(url,{method:options.method||'GET',headers,redirect:'manual',body:options.body?JSON.stringify(options.body):undefined,signal:options.signal??AbortSignal.timeout(path.startsWith('search/media/')?90000:15000)})
  }catch{problem(502,'服务连接失败或超时')}
  if(!response.ok){
   await response.body?.cancel()
   if([401,403].includes(response.status))problem(403,'授权过期或权限不足，请重新授权')
   if(service==='mp'&&path==='download/'&&options.method==='POST'&&[400,404,409,422,429].includes(response.status))problem(409,'MoviePilot 拒绝了任务（HTTP '+response.status+'），请核对下载器与保存目录')
   if(service==='mp'&&path==='download/paths'&&response.status===404)problem(404,'当前版本不提供下载路径列表')
   if(response.status===416)problem(416,'播放位置超出范围')
   problem(502,'服务请求失败（HTTP '+response.status+'）')
  }
  return response
 }
 async json(service,path,params={},ttl=30000,options={}){
  const key=JSON.stringify([service,path,params])
  const cached=this.#cache.get(key)
  if(ttl&&cached?.until>Date.now())return cached.data
  if(ttl&&this.#pending.has(key))return this.#pending.get(key)
  this.#calls=this.#calls.filter(t=>Date.now()-t<10000)
  if(this.#calls.length>=60)problem(429,'操作较频繁，请稍后再试')
  this.#calls.push(Date.now())
  const revision=this.#version
  const task=this.request(service,path,params,options).then(async r=>{
   if(r.status===204)return null
   const raw=await r.text()
   if(!raw&&options.method==='POST')return null
   let data
   try{data=JSON.parse(raw)}catch{problem(502,'上游未返回有效数据')}
   if(service==='mp'&&path.startsWith('search/media/')&&data?.success===false&&/未搜索到任何资源|未找到匹配资源/.test(data.message))data={success:true,data:[]}
   if(data?.success===false)problem(409,path==='download/'?'MoviePilot 未接受该版本，请核对站点授权、下载器与保存位置后重新搜索。':'服务未接受操作，请检查权限和任务状态')
   if(ttl&&revision===this.#version){
    if(this.#cache.size>=100)this.#cache.delete(this.#cache.keys().next().value)
    this.#cache.set(key,{until:Date.now()+ttl,data})
   }
   return data
  })
  if(ttl)this.#pending.set(key,task)
  try{return await task}finally{if(this.#pending.get(key)===task)this.#pending.delete(key)}
 }
 async pipe(req,res,service,path,params,kind){
  const ctl=new AbortController()
  const timer=setTimeout(()=>ctl.abort(),20000)
  res.once('close',()=>ctl.abort())
  const range=['video','segment'].includes(kind)?req.headers.range:undefined
  if(range&&!/^bytes=(?:\d+-\d*|-\d+)$/.test(range))problem(416,'仅支持单段读取')
  try{
   const r=service==='poster'?await this.transport(path,{redirect:'error',signal:ctl.signal}):await this.request(service,path,params,{signal:ctl.signal,range})
   if(!r.ok)problem(502,'图片暂不可用')
   clearTimeout(timer)
   const mime=r.headers.get('content-type')?.split(';')[0]||''
   if(kind==='image'&&!/^image\/(jpeg|png|webp|gif|avif)$/.test(mime))problem(415,'无可用海报')
   if(kind==='video'&&!/^video\/|^application\/octet-stream$/.test(mime))problem(415,'当前格式无法播放')
   if(kind==='segment'&&!/^(video\/(mp2t|mp4|iso.segment)|application\/octet-stream|audio\/(aac|mp4))$/i.test(mime))problem(415,'媒体分段类型异常')
   const headers={'Content-Type':kind==='subtitle'?'text/vtt; charset=utf-8':mime}
   for(const h of ['content-length','content-range','accept-ranges'])if(r.headers.has(h)&&!r.headers.has('content-encoding'))headers[h]=r.headers.get(h)
   headers['Cache-Control']='private, no-store'
   if(!r.body)problem(502,'服务未返回内容')
   res.writeHead(r.status,headers)
   await pipeline(Readable.fromWeb(r.body),res)
  }finally{clearTimeout(timer);ctl.abort()}
 }
}
