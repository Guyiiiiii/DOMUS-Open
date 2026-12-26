import {randomUUID} from 'node:crypto'
import {secrets} from './control.mjs'
import {probeJSON,targetAddress,powerSamples,powerSensors} from './probe.mjs'
import {validId} from './media-client.mjs'
import {problem} from './files.mjs'

const services={
 emby:['Emby','浏览片库、续播和字幕','DOMUS_OPEN_EMBY_URL'],
 mp:['MoviePilot','任务、队列和入库结果','DOMUS_OPEN_MOVIEPILOT_URL'],
 ha:['Home Assistant','读取指定实体的实时功率','DOMUS_OPEN_HA_URL 与 DOMUS_OPEN_HA_SENSORS']
}
const names={local:'Ollama 本机',openai:'OpenAI 官方 API',compatible:'兼容接口',gemini:'Gemini',claude:'Claude'}
const configError=()=>problem(400,'配置格式不支持。请仅用专用模板，不能导入登录记录、会话或 Cookie')
const known=id=>Object.hasOwn(names,id)||Object.hasOwn(services,id)
export function connectionFields(x){
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!['id','address','key','model','user','member'].includes(k))||
  Object.values(x).some(v=>typeof v!=='string'||/[\r\n\t]/.test(v))||!known(x.id))configError()
 const {id,key='',address='',model='',user='',member=''}=x
 if(key.length>4096||/[\s;{}"]/.test(key)||/^(?:cookie|session|access_token|Bearer |eyJ[\w-]+\.)/i.test(key)||address.length>512||model.length>128||
  id!=='emby'&&(user||member)||id==='local'&&key||user&&!validId(user)||member&&(!validId(member)||member==='owner'))configError()
 return {id,key,address,model,user,member}
}
const memberOK=policy=>policy?.IsAdministrator===false&&policy.IsDisabled===false&&policy.EnableAllFolders===false&&
 Array.isArray(policy.EnabledFolders)&&policy.EnabledFolders.length>0
const ownerOnly=(f,d,id)=>{if(id!=='owner'||f.user(d,id).role!=='owner')problem(403,'连接设置仅限所有者')}
export function connections({f,billing,client,env=process.env,send=fetch,preview=false,now=Date.now}){
 const storage=secrets(f.dir),checks=new Map(),tickets=new Map()
 let data,loading,busy=false,revision=0
 const sensors=powerSensors(env)
 async function load(){
  if(!loading)loading=storage.load('services.enc').then(b=>{data=b?JSON.parse(b):{};return data})
  await loading
  return data
 }
 const base=id=>targetAddress(id,env)
 async function linked(){
  const saved=await load(),out={}
  for(const id of ['emby','mp'])if(saved[id])out[id]=saved[id].base===base(id)?saved[id]:{}
  return out
 }
 async function profiles(){
  const saved=await load()
  return Object.fromEntries(Object.entries(saved).filter(([k,x])=>k.startsWith('emby/')&&x.base===base('emby')).map(([k,x])=>[k.slice(5),x]))
 }
 async function sample(){
  const link=(await load()).ha
  if(!link)return null
  if(link.base!==base('ha'))problem(409,'服务地址已变更，请重新验证用电来源')
  return powerSamples(send,link,sensors,now)
 }
 async function read(uid){
  const d=await f.db()
  ownerOnly(f,d,uid)
  const saved=await load(),report=await billing.summary(uid)
  const members=d.users.filter(x=>x.id!=='owner'&&!x.disabled&&x.mediaEnabled).map(x=>({id:x.id,name:x.display||x.name}))
  const describe=(id,member='')=>{
   const tag=member?id+'/'+member:id
   const profile=report.profiles.find(x=>x.id===id)
   const available=!!base(id)&&(id!=='ha'||sensors.length>0&&!env.DOMUS_OPEN_POWER_FILE)
   const inherited=!member&&['mp','emby'].includes(id)&&client?.configured(id)&&!saved[tag]
   const conn=saved[tag]
   const reason=!base(id)?'请先在服务端配置 '+(services[id]?.[2]||'DOMUS_OPEN_COMPATIBLE_URL'):
    id==='ha'&&env.DOMUS_OPEN_POWER_FILE?'已有电表文件，本次保留原采样来源':id==='ha'&&!sensors.length?'请配置要读取的功率实体 DOMUS_OPEN_HA_SENSORS':
    conn&&conn.base!==base(id)?'地址已变更，请重新验证':preview?'本机预览已隔离外部连接':''
   return {id,member,title:names[id]||services[id][0],feature:services[id]?.[1]||(id==='local'?'仅本机处理对话':'逐次确认后，仅发送本次文字'),
    address:base(id),enabled:available&&!preview,reason,configured:!!(conn||inherited||profile?.ready),legacy:!!inherited,
    model:profile?.model,limit:profile?.limit,checked:conn?.checked||profile?.checked,stored:!!conn||!!profile?.keySet||!!profile?.ready,
    check:checks.get(tag)}
  }
  return {revision,preview,members,items:[...Object.keys(services),...Object.keys(names)].map(id=>describe(id)),
   assigned:Object.keys(saved).filter(x=>x.startsWith('emby/')).map(x=>describe('emby',x.slice(5)))}
 }
 async function inspect(b){
  const {id,key,address,model,member,user}=connectionFields(b.fields)
  const host=base(id),tag=member?id+'/'+member:id,saved=(await load())[tag]
  if(!host||!address||address!==host)problem(400,'地址与服务端授权列表不符，请核对协议、端口与 API 路径')
  if(preview)problem(403,'离线预览不发起连接检测')
  if(id!=='local'&&b.consent!==true)problem(403,'请先确认向指定服务发送检测请求')
  if(member&&!f.user(await f.db(),member).mediaEnabled)problem(403,'此成员尚未获准使用影音')
  const record={id,tag,member,base:host,checked:now(),revision}
  const family=Object.hasOwn(services,id)
  let options=[]
  try{
   if(!family){
    options=await billing.inspect(id,key,model)
    record.key=key
   }else{
    const token=key||(saved?.base===host?saved.token:'')
    if(!token)problem(400,'请填写该服务的专用 API 密钥')
    record.token=token
    if(id==='emby'){
     const headers={'X-Emby-Token':token}
     const account=user||(saved?.base===host?saved.user:'')
     if(!validId(account))problem(400,'需要 Emby 用户 ID')
     const info=await probeJSON(send,host+(member?'Users/Me':'Users/'+account),headers)
     if(info.Id!==account||info.Policy?.IsDisabled!==false||member&&!memberOK(info.Policy))problem(403,'无法确认该用户或片库范围。成员须使用独立、非管理员且限制片库的身份')
     const views=await probeJSON(send,host+'Users/'+account+'/Views',headers)
     if(!Array.isArray(views.Items))problem(502,'未获得可用的片库列表')
     record.user=account
    }else if(id==='mp'){
     const rows=await probeJSON(send,host+'download/clients',{'X-API-KEY':token})
     if(!Array.isArray(rows)||rows.some(x=>!x||typeof x.name!=='string'))problem(502,'未能读取有效的下载器列表，请检查接口版本')
     record.kind='key'
    }else{
     if(env.DOMUS_OPEN_POWER_FILE)problem(409,'已启用独立电表文件，不能叠加整屋功率')
     await powerSamples(send,record,sensors,now)
    }
   }
  }catch(e){
   checks.set(tag,{at:now(),ok:false,message:e.status?e.message:'检测失败，请核对连接'})
   throw e
  }
  const note=family?'已验证读取权限，未执行写入':'已验证 '+options.length+' 个模型，未发送推理请求'
  checks.set(tag,{at:now(),ok:true,message:note})
  for(const [k,v] of tickets)if(v.tag===tag||now()-v.checked>180000)tickets.delete(k)
  if(tickets.size>=16)tickets.delete(tickets.keys().next().value)
  const ticket=randomUUID()
  tickets.set(ticket,{...record,options})
  return {message:note,options,ticket,replacing:!!saved||!family&&(await billing.summary('owner')).profiles.some(p=>p.id===id&&p.ready)}
 }
 async function mutate(b){
  if(b?.action==='test')return inspect(b)
  if(!b||b.confirm!==true)problem(403,'请确认本次更改')
  await load()
  let result
  if(b.action==='remove'&&known(b.id)&&(!b.member||b.id==='emby'&&validId(b.member))){
   if(b.revision!==revision)problem(409,'连接已更新，请刷新')
   const tag=b.member?b.id+'/'+b.member:b.id
   if(Object.hasOwn(names,b.id))result=await billing.act({action:'remove',id:b.id})
   else{
    if(!data[tag])problem(409,'连接不存在，原有系统凭据请到原位置管理')
    const next={...data};delete next[tag]
    await storage.save('services.enc',Buffer.from(JSON.stringify(next)));data=next
    result={message:'该连接已解除。原有系统配置如存在，将继续使用。'}
   }
   checks.delete(tag)
  }else if(b.action==='save'){
   const r=tickets.get(b.ticket)
   if(!r||now()-r.checked>180000||r.revision!==revision||r.base!==base(r.id))problem(409,'连接已变更或验证已过期，请重新检测')
   if(r.member&&!f.user(await f.db(),r.member).mediaEnabled)problem(403,'影音权限已撤销')
   if(Object.hasOwn(names,r.id)){
    if(!r.options.includes(b.model)||b.advanced&&!r.options.includes(b.advanced))problem(400,'请选择已验证的模型')
    if(!Number.isSafeInteger(b.limit)||b.limit<1||b.limit>1000000000)problem(400,'请设置合理的使用上限')
    result=await billing.act({action:'save',id:r.id,key:r.key,model:b.model,advanced:b.advanced||'',limit:b.limit,day:b.day,month:b.month,rate:b.rate,checked:r.checked})
   }else{
    if(r.id==='emby'&&Object.entries(data).some(([k,v])=>k!==r.tag&&k.startsWith('emby')&&(v.user===r.user||v.token===r.token)))problem(409,'每位成员需要独立的 Emby 身份')
    const {base:address,token,user,kind,checked}=r
    const next={...data,[r.tag]:{base:address,token,user,kind,checked}}
    await storage.save('services.enc',Buffer.from(JSON.stringify(next)));data=next
    result={message:'已验证并保存。可以打开对应模块核对内容。'}
   }
  }else problem(400,'连接操作无效')
  revision++;tickets.clear()
  if(client)client.overlay(await linked())
  await f.audit('owner','connection.'+b.action)
  return result
 }
 async function act(uid,b){
  ownerOnly(f,await f.db(),uid)
  if(busy)problem(409,'另一次连接检测正在进行，请稍候')
  busy=true
  try{return await mutate(b)}finally{busy=false}
 }
 return {read,act,linked,profiles,sample,power:()=>!!data?.ha,canSample:!!base('ha')&&!!sensors.length}
}
