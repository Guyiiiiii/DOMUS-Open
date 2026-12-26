import {randomUUID,createHash} from 'node:crypto'
import {problem} from './files.mjs'

const minute=60000
const recipes={
 storage:{title:'存储容量提醒',event:'共享卷剩余空间不足',action:'通知我，恢复后再提醒一次',page:20},
 service:{title:'服务中断与恢复',event:'同一服务连续三次异常',action:'通知我，恢复后再提醒一次',page:11},
 download:{title:'下载完成后入库',event:'已观察到的任务从下载中变为完成',action:'请求刷新 Emby 并通知我',page:7},
 month:{title:'每月用电摘要',event:'新月份开始且上月有读数',action:'生成上月用电摘要并通知我',page:22}
}
const group=(time)=>new Date(time+28800000).toISOString().slice(0,7)
const quiet=(r,time)=>{
 const h=new Date(time+28800000).getUTCHours()
 return r.start<r.end?h>=r.start&&h<r.end:r.start>r.end&&(h>=r.start||h<r.end)
}
const owner=(f,d,id)=>{if(f.user(d,id).role!=='owner')problem(403,'只有所有者能配置全家规则')}
const checkConfig=b=>{
 const n=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max
 if(!Object.hasOwn(recipes,b.kind)||!n(b.threshold,1,90)||!n(b.start,0,23)||!n(b.end,0,23)||!n(b.cooldown,1,1440))problem(400,'请核对模板、提醒阈值、免打扰时段与冷却时间')
 return {threshold:b.threshold,start:b.start,end:b.end,cooldown:b.cooldown}
}
function addLog(f,d,r,state,message,now){
 const event={id:randomUUID(),kind:r.kind,state,time:now,owner:r.owner,message,page:recipes[r.kind].page}
 d.ruleHistory=[event,...d.ruleHistory||[]].slice(0,120)
 f.log(d,r.owner,'rule.'+r.kind+'.'+state)
 return event
}
function notify(f,d,r,message,now){
 const event=addLog(f,d,r,'sent',message,now)
 d.messages=[event,...d.messages||[]].slice(0,100)
 r.lastSent=now;r.last=message
}
function condition(r,values){
 if(r.kind==='storage') {
  if(values.free==null)return '尚无可用的卷容量样本'
  return '卷剩余 '+values.free.toFixed(1)+'%，'+(values.free<r.threshold?'会提醒':'本次不提醒')
 }
 if(r.kind==='service')return '检查 '+values.services.length+' 个服务，连续三次异常才提醒'
 if(r.kind==='download')return '只对启用后从未完成变为完成的任务请求刷新'
 return '每月按北京时间汇总上个自然月有覆盖的用电读数'
}
const token=x=>createHash('sha256').update(x.client+'|'+x.hash).digest('hex').slice(0,32)
export function rules({f,dashboard,providers,energy,now=Date.now}){
 const mp=providers.get('moviepilot'),emby=providers.get('emby')
 let ticking=false
 async function snapshot(){
  if(mp?.c?.authorize)await mp.c.authorize().catch(()=>{})
  const s=dashboard.read(),data=await energy.read()
  const meter=data.devices.filter(x=>x.scope==='home')
  const sampled=!!s.net?.t&&now()-s.net.t<=90000
  return {free:sampled?s.free:null,services:sampled?s.services||[]:[],at:s.net?.t,monthly:data.manual?.previousMonth?.kwh??(meter.length===1?meter[0].previousMonth:null),
   ready:{storage:sampled&&s.free!=null,service:sampled&&!!s.services?.length,month:!!(data.manual?.count||meter.length===1),
    download:!!(mp?.c?.configured?.('mp')&&mp.c.configured('emby'))}}
 }
 async function read(id){
  const d=await f.db();owner(f,d,id)
  const values=await snapshot()
  return {items:Object.entries(recipes).map(([kind,v])=>{
   const r=d.rules?.[kind]
   return {kind,...v,configured:!!r,ready:values.ready[kind],enabled:r?.enabled||false,revision:r?.revision||0,threshold:r?.threshold??10,
    cooldown:r?.cooldown??30,start:r?.start??22,end:r?.end??8,next:r?.enabled?r.next:null,last:r?.last,checked:r?.checked,failed:!!r?.failed}
  }),history:(d.ruleHistory||[]).filter(x=>x.owner===id).slice(0,30)}
 }
 async function change(id,b){
  owner(f,await f.db(),id)
  const at=now()
  if(b?.action==='test'){
   const config=checkConfig(b)
   return {message:'仅试运行 · '+condition({...config,kind:b.kind},await snapshot())+'。没有执行动作。'}
  }
  const values=await snapshot()
  return f.write(d=>{
   owner(f,d,id)
   if(b?.action==='allOff'){
    for(const r of Object.values(d.rules||{})){r.enabled=false;r.revision++;r.deferred=null}
    f.log(d,id,'rules.pause')
    return {message:'全部家庭规则已停用'}
   }
   if(b?.action==='undo'){
    const msg=d.messages?.find(x=>x.id===b.id&&x.owner===id)
    if(!msg)problem(409,'这条消息已经撤销')
    d.messages=d.messages.filter(x=>x.id!==b.id)
    const h=d.ruleHistory?.find(x=>x.id===b.id)
    if(h)h.state='undone'
    f.log(d,id,'rule.undo')
    return {message:'已从消息中心撤销通知。之前已提交的媒体刷新仍会完成。'}
   }
   if(!b||!Object.hasOwn(recipes,b.kind))problem(400,'未知模板')
   d.rules??={}
   let r=d.rules[b.kind]
   if((r?.revision||0)!==b.revision)problem(409,'其他设备已修改规则，请刷新')
   if(b.action==='save'){
    const cfg=checkConfig(b)
    r=d.rules[b.kind]={kind:b.kind,owner:id,enabled:false,revision:0,...r,...cfg}
   }else if(!r)problem(409,'请先保存规则')
   else if(b.action==='toggle'&&typeof b.enabled==='boolean'){
    if(b.enabled&&!values.ready[b.kind])problem(409,'尚无需要的真实数据或服务授权')
    if(b.enabled&&b.kind==='download'&&!b.confirm)problem(409,'请先确认授权媒体库刷新')
    r.enabled=b.enabled;r.state={};delete r.inFlight;r.deferred=null;r.failed=false;r.failures=0;r.next=at
   }else if(b.action==='retry'&&r.enabled&&r.failed){r.next=at;r.failed=false;r.failures=0}
   else problem(400,'此操作不适用于当前状态')
   r.revision++
   addLog(f,d,r,'edit',b.action==='save'?'保存配置':b.action==='retry'?'安排重新检查':b.enabled?'启用':'停用',at)
   return {message:b.action==='save'?r.enabled?'配置已更新':'规则已保存，当前关闭':'规则状态已更新'}
  })
 }
 async function run(kind,values,at){
  const raw=(await f.db()).rules?.[kind]
  if(!raw?.enabled||raw.next>at||raw.failed)return
  let loaded,failed=false,refresh=false
  if(kind==='download'){
   try{
    await mp.c.authorize()
    const q=await mp.downloads(0)
    if(q.failed)throw Error()
    loaded=q.tasks.filter(x=>x.hash&&Number.isFinite(x.progress))
   }catch{failed=true}
  }
  await f.write(d=>{
   const r=d.rules?.[kind]
   if(!r?.enabled||raw.revision!==r.revision||r.next>at)return
   owner(f,d,r.owner)
   r.checked=at;r.next=at+minute
   if(r.inFlight){
    r.failed=true;r.last='上次刷新结果未知。请核查媒体库后重试检查，避免重复提交。'
    delete r.inFlight;addLog(f,d,r,'failed',r.last,at);return
   }
   if(failed||!values.ready[kind]){
    r.failures=(r.failures||0)+1;r.next=at+minute*Math.min(10,2**r.failures)
    r.last='依赖不可用，已尝试 '+r.failures+' 次'
    if(r.failures>=3){r.failed=true;addLog(f,d,r,'failed',r.last,at)}
    return
   }
   r.failures=0
   const state=r.state??={}
   let event=''
   if(kind==='storage'){
    const bad=values.free<r.threshold
    if(bad!==!!state.low)event=bad?'共享卷剩余 '+values.free.toFixed(1)+'%，低于 '+r.threshold+'%':'共享卷可用空间已恢复'
    state.low=bad
   }
   if(kind==='service'&&values.at!==state.at){
    state.at=values.at;state.names??=[]
    const events=[]
    for(const svc of values.services){
     if(typeof svc.ok!=='boolean')continue
     let x=state.names.find(x=>x.name===svc.name)
     if(!x){x={name:svc.name,count:0};state.names.push(x)}
     x.count=svc.ok?0:x.count+1
     if(x.count>=3&&!x.bad){events.push(svc.name+' 连续三次异常');x.bad=true}
     if(x.bad&&svc.ok){events.push(svc.name+' 已恢复');x.bad=false}
    }
    event=events.join('，')
   }
   if(kind==='month'&&state.period!==group(at)&&values.monthly!=null){
    state.period=group(at)
    event='上月已覆盖用电 '+values.monthly.toFixed(3)+' kWh，详见家庭用电'
   }
   if(kind==='download'){
    const old=new Map(state.items||[]),next=[]
    for(const x of loaded){
     const k=token(x),done=x.progress>=100
     if(done&&old.get(k)===false)event='下载完成'
     next.push([k,done])
    }
    state.items=next.slice(-500)
   }
   if(event)r.deferred=event
   if(r.deferred&&!quiet(r,at)&&(!r.lastSent||at-r.lastSent>=r.cooldown*minute)){
    const message=r.deferred;r.deferred=null
    if(kind==='download'){r.inFlight=randomUUID();refresh=true}
    else notify(f,d,r,message,at)
   }else r.last=r.deferred?'免打扰或冷却中，稍后合并提醒':condition(r,values)
  })
  if(refresh){
   const d=await f.db(),r=d.rules[kind]
   owner(f,d,r.owner)
   if(!r.enabled||r.revision!==raw.revision||!r.inFlight)return
   let ok=false
   try{await emby.c.json('emby','Library/Refresh',{},0,{method:'POST'});emby.c.clear();ok=true}catch{}
   await f.write(data=>{
    const x=data.rules[kind]
    if(x.inFlight!==r.inFlight)return
    delete x.inFlight
    if(!x.enabled)return
    if(ok)notify(f,data,x,'已检测到下载完成，并向 Emby 提交刷新请求。入库情况请在影音页核对。',at)
    else{x.failed=true;x.last='媒体刷新未确认，请先核实服务状态。';addLog(f,data,x,'failed',x.last,at)}
   })
  }
 }
 async function tick(){
  if(ticking)return
  ticking=true
  try{
   const at=now(),list=Object.values((await f.db()).rules||{}).filter(x=>x.enabled&&!x.failed&&x.next<=at)
   if(!list.length)return
   const values=await snapshot()
   for(const rule of list)if(Object.hasOwn(recipes,rule.kind))await run(rule.kind,values,at)
  }finally{ticking=false}
 }
 return {read,change,tick}
}
