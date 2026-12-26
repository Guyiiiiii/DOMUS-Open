import {inspectModel,modelName,targetAddress} from './probe.mjs'
import {models} from './models.mjs'
import {secrets} from './control.mjs'
import {problem} from './files.mjs'
import {randomUUID} from 'node:crypto'
const providers=['local','openai','gemini','claude','compatible']
const date=t=>new Date(t+28800000).toISOString().slice(0,10)
const num=x=>Number.isSafeInteger(x)&&x>=0
export function modelCenter(f,env=process.env,send=fetch){
 const secret=secrets(f.dir),engines=new Map()
 let config,loading
 const base=env.DOMUS_OPEN_AI_PROVIDER||'local'
 const builtin=()=>({provider:base,day:Number(env.DOMUS_OPEN_AI_DAILY)||0,month:Number(env.DOMUS_OPEN_AI_MONTHLY)||0,profiles:[]})
 async function load(){
  if(!loading)loading=secret.load('models.enc').then(b=>config=b?JSON.parse(b):builtin())
  return loading
 }
 function profile(id){
  return config.profiles.find(x=>x.id===id)||{id,model:id===base?(env.DOMUS_OPEN_AI_MODEL||(id==='local'?env.DOMUS_OPEN_LOCAL_MODEL:'')):id==='local'?env.DOMUS_OPEN_LOCAL_MODEL:'',key:id===base?env.DOMUS_OPEN_AI_KEY:'',advanced:id===base?env.DOMUS_OPEN_AI_ADVANCED:'',limit:Number(env.DOMUS_OPEN_AI_TOKENS)||0}
 }
 function engine(id,user){
  const key=id+'|'+user
  if(!engines.has(key)){
   const p=profile(id)
   const trusted=!p.base||p.base===targetAddress(id,env)
   const llm=models({DOMUS_OPEN_AI_PROVIDER:id,DOMUS_OPEN_AI_MODEL:p.model,DOMUS_OPEN_AI_ADVANCED:p.advanced,DOMUS_OPEN_AI_KEY:trusted?p.key:'',DOMUS_OPEN_AI_TOKENS:p.limit,DOMUS_OPEN_COMPATIBLE_URL:env.DOMUS_OPEN_COMPATIBLE_URL},send)
   engines.set(key,llm)
  }
  return engines.get(key)
 }
 async function summary(user){
  await load()
  const d=await f.db(),today=date(Date.now()),own=user==='owner'
  const rows=(d.usage||[]).filter(x=>own||x.user===user)
  const days=(d.usageDays||[]).filter(x=>own||x.user===user)
  const sum=(field,prefix='')=>days.filter(x=>x.date.startsWith(prefix)).reduce((n,x)=>n+x[field],0)
  const calls=sum('calls'),hits=sum('hits')
  return {tokens:sum('tokens'),calls,hits,errors:sum('errors'),today:sum('tokens',today),month:sum('tokens',today.slice(0,7)),estimated:sum('estimated'),unknown:sum('unknown'),actual:sum('actual'),reported:sum('reported'),logs:rows.slice(0,60),
   compare:[...new Set(days.map(x=>x.provider+' / '+x.model))].map(name=>{
    const matches=days.filter(x=>x.provider+' / '+x.model===name)
    const total=key=>matches.reduce((n,x)=>n+(x[key]||0),0)
    return {name,calls:total('calls'),tokens:total('tokens'),errors:total('errors'),avg:total('calls')?Math.round(total('ms')/total('calls')):null}
   }),
   ...(own?{dayLimit:config.day,monthLimit:config.month,provider:config.provider,profiles:providers.map(id=>{
    const {key,...safe}=profile(id)
    return {...safe,keySet:!!key,ready:!!engine(id,'owner').stats().provider}
   })}:{})}
 }
 async function metered(id,user,q,context,consent){
  await load()
  const m=engine(id,user),p=profile(id)
  if(!m.stats().provider||id!=='local'&&consent!==id)problem(403,'模型未配置或未授权')
  const cap=Buffer.byteLength(id==='local'?context.slice(-1400)+'\n'+q:q)+640
  const at=Date.now(),today=date(at),key=randomUUID(),settings=config
  await f.write(d=>{
   f.user(d,user)
   const sums=d.usageDays??=[],pending=d.modelPending??=[]
   for(const [prefix,limit] of [[today,config.day],[today.slice(0,7),config.month]]){
    const used=sums.filter(x=>x.date.startsWith(prefix)).reduce((n,x)=>n+x.tokens,0)+pending.filter(x=>x.date.startsWith(prefix)).reduce((n,x)=>n+x.cap,0)
    if(limit&&used+cap>limit)problem(429,'超过每日或每月预算')
   }
   pending.push({date:today,cap,key})
  })
  let result,error
  try{
   if(config!==settings)problem(409,'配置变化，请重新提交')
   result=await m.ask(q,context,consent)
   return result
  }catch(e){error=e;throw e}
  finally{
   const hit=!!result?.cached,charged=error?.status===502
   const tokens=hit?0:result?.tokens??(charged?cap:0)
   const cost=Number.isFinite(p.rate)?p.rate*tokens/1e6:null
   const actual=hit?null:result?.actualUSD??null
   const entry={at,user,provider:id,model:result?.model||p.model,tokens,hit,cost,actual,estimated:result?.estimated||charged,ms:Date.now()-at,error:!!error}
   await f.write(d=>{
    d.modelPending=d.modelPending.filter(x=>x.key!==key)
    const totals=d.usageDays
    let row=totals.find(x=>x.user===user&&x.date===today&&x.provider===id&&x.model===entry.model)
    if(!row){row={user,date:today,provider:id,model:entry.model,tokens:0,hits:0,calls:0,errors:0,estimated:0,unknown:0,actual:0,reported:0};totals.push(row)}
    if(!hit&&(!error||charged))row.ms=(row.ms||0)+entry.ms
    row.tokens+=tokens;row.calls+=Number(!hit&&(!error||charged));row.hits+=Number(hit);row.errors+=Number(!!error)
    row.estimated+=cost||0;row.unknown+=Number(cost===null&&tokens>0);row.actual+=actual||0;row.reported+=Number(actual!==null)
    d.usage=[entry,...(d.usage||[])].slice(0,500)
   })
  }
 }
 const handle=(user='owner',local=false)=>({
  stats:()=>config?engine(local?'local':config.provider,user).stats():{provider:'',limit:0,used:0},
  clear:()=>{for(const [key,e] of engines)if(key.endsWith('|'+user))e.clear()},
  ask:async(q,c,consent)=>{await load();return metered(local?'local':config.provider,user,q,c,consent)}
 })
 async function act(b){
  await load()
  if(!providers.includes(b?.id))problem(400,'供应商无效')
  if(b.action==='test'){
   const p=profile(b.id)
   if(b.id!=='local'&&b.consent!==b.id)problem(403,'需确认外部连接')
   const address=targetAddress(b.id,env)
   if(p.base&&p.base!==address)problem(403,'服务地址已变动，请重新设置密钥')
   const list=await inspectModel(send,b.id,address,p.key,b.manual)
   if(p.model&&!list.includes(p.model))problem(404,'模型不在可用列表，请重新选择')
   return {message:'已核对可用模型 '+list.length+' 个',models:list}
  }
  if(b.action==='remove'){
   const next={...config,provider:config.provider===b.id?'local':config.provider,
    profiles:[...config.profiles.filter(x=>x.id!==b.id),{id:b.id,key:'',model:'',advanced:'',limit:0,disabled:true}]}
   await secret.save('models.enc',Buffer.from(JSON.stringify(next)))
   config=next;engines.clear()
   await f.audit('owner','model.remove')
   return {message:'已移除此连接并清除本地密钥引用，历史用量保留'}
  }
  if(b.action!=='save'||![b.limit,b.day,b.month].every(num)||![b.model,b.advanced].every(x=>typeof x==='string'&&x.length<=128&&/^[a-zA-Z0-9._:/-]*$/.test(x))||b.rate!==null&&(!Number.isFinite(b.rate)||b.rate<0||b.rate>1e6)||typeof b.key!=='string'||b.key.length>4096||/[\r\n]/.test(b.key))problem(400,'配置无效')
  const baseURL=targetAddress(b.id,env)
  if(!baseURL||b.model&&!modelName(b.model)||b.advanced&&!modelName(b.advanced)||b.key&&[b.model,b.advanced].includes(b.key))problem(400,'服务地址或模型 ID 无效')
  if(!b.key&&profile(b.id).base&&profile(b.id).base!==baseURL&&!b.clear)problem(400,'地址变更后请重新设置密钥')
  const item={id:b.id,base:baseURL,checked:b.checked,model:b.model,advanced:b.advanced,limit:b.limit,rate:b.rate,key:b.clear?'':b.key||profile(b.id).key||''}
  const next={provider:b.id,day:b.day,month:b.month,profiles:[...config.profiles.filter(x=>x.id!==b.id),item]}
  await secret.save('models.enc',Buffer.from(JSON.stringify(next)))
  config=next;engines.clear()
  await f.audit('owner','model.settings')
  return {message:'配置已保存，请刷新助手'}
 }
 async function inspect(id,key,manual){
  await load()
  if(!providers.includes(id))problem(400,'提供方无效')
  const p=profile(id),baseURL=targetAddress(id,env)
  if(p.base&&p.base!==baseURL&&!key)problem(403,'服务地址变更，请重新提交密钥')
  const identifiers=await inspectModel(send,id,baseURL,key||p.key,manual)
  const keys=providers.map(name=>profile(name).key).filter(Boolean)
  const safe=identifiers.filter(name=>!keys.some(secret=>name.includes(secret)))
  if(!safe.length)problem(502,'未能确认模型名称，请检查服务设置')
  return safe
 }
 return {summary,handle,act,load,inspect}
}
