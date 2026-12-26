import {dirname,join} from 'node:path'
import {readFile} from 'node:fs/promises'
import {configFile} from './auth.mjs'
import {problem} from './files.mjs'
import {vault,optional,atomic} from './backup.mjs'
import {candidate,digest} from './release.mjs'

const intervals={health:30,backup:86400,clean:3600,index:1800}
export function operations({account,dashboard,helper,providers,env=process.env,now=Date.now}){
 const dir=account?.albumDir||dirname(configFile),target=env.DOMUS_OPEN_BACKUP_DIR
 const store=vault(dir,target),pin=env.DOMUS_OPEN_RELEASE_SHA256
 const file=join(dir,'operations.json'),journal=join(dir,'maintenance.json')
 let logWrite=Promise.resolve()
 const logFile=join(dir,'operations-log.json')
 let active=null,state={enabled:{},last:{}},changes=[],logs=[],probe,ready,busy=false
 const running=new Set(),errors=new Set(),due={}
 function record(task,message,error=false){
  logs.unshift({t:now(),task,message,error})
  logs.length=Math.min(200,logs.length)
  if(task!=='health'||error||message.includes('恢复')){
   logWrite=logWrite.then(()=>atomic(logFile,JSON.stringify(logs))).then(()=>errors.delete('log')).catch(()=>errors.add('log'))
  }
 }
 async function load(){
  try{
   const old=await optional(logFile)
   if(old)logs=JSON.parse(old).slice(0,200)
  }catch{logs=[]}
  const saved=await optional(file)
  if(saved){
   try{
    const config=JSON.parse(saved)
    if(!config.enabled||!config.last)throw Error()
    state=config
   }catch{
    errors.add('config')
    record('system','调度配置损坏，仅执行健康检查',true)
    state.enabled={backup:false,index:false,clean:false}
   }
  }
  if(!account?.root&&state.enabled.index==null)state.enabled.index=false
  const history=await optional(journal)
  if(history){
   try{changes=JSON.parse(history);if(!Array.isArray(changes))throw Error()}
   catch{changes=[];errors.add('journal');record('system','版本记录损坏，禁止切换',true)}
  }
  if(changes[0]?.pin&&changes[0].pin===pin){
   try{active=await candidate(dir,pin)}catch{record('update','发布包校验失败，使用内置版',true)}
  }
 }
 const init=()=>ready??=load()
 let pending=Promise.resolve()
 function persist(){
  if(errors.has('config'))problem(503,'请先修复调度配置')
  pending=pending.catch(()=>{}).then(()=>atomic(file,JSON.stringify(state)))
  return pending
 }
 async function execute(task){
  if(task==='health'){
   if(!probe)throw Error('probe')
   await probe()
   await dashboard.sample()
   const bad=dashboard.read().services?.filter(x=>!x.ok)||[]
   if(bad.length)throw Error('health')
  }else if(task==='backup'){
   const r=await store.save()
   return '已校验 '+r.count+' 项，新增 '+r.added+' 项'
  }else if(task==='clean'){
   helper.clear()
   providers.get('emby').c.clear()
  }else if(task==='index')await helper.refresh()
  return '完成'
 }
 async function run(task){
  if(typeof task!=='string'||!Object.hasOwn(intervals,task)||running.has(task)||busy&&task==='backup')problem(409,'任务不可用或正在运行')
  running.add(task)
  try{
   const result=await execute(task)
   state.last[task]=now()
   due[task]=now()+intervals[task]*1000
   if(task!=='health')await persist()
   record(task,errors.has(task)?'已恢复 · '+result:result)
   errors.delete(task)
   return result
  }catch{
   const retry=!errors.has(task)&&state.enabled[task]!==false
   errors.add(task)
   due[task]=now()+(retry?15000:intervals[task]*1000)
   record(task,retry?'失败，15 秒后重试一次':state.enabled[task]===false?'执行失败，调度已暂停':'仍异常，等待常规周期',true)
   problem(503,'任务失败，请查看运维日志及服务状态')
  }finally{running.delete(task)}
 }
 async function tick(){
  if(!account)return
  await init()
  const jobs=[]
  for(const [task,seconds] of Object.entries(intervals)){
   if(state.enabled[task]===false||running.has(task)||task==='backup'&&busy)continue
   const next=due[task]??(task==='health'?0:(state.last[task]||0)+seconds*1000)
   if(now()>=next)jobs.push(run(task))
  }
  await Promise.allSettled(jobs)
 }
 function start(check){
  probe=check
  const poll=()=>tick().catch(()=>{if(!errors.has('system'))record('system','无法加载调度配置',true);errors.add('system')})
  poll()
  const timer=setInterval(poll,5000)
  return ()=>clearInterval(timer)
 }
 async function read(){
  await init()
  const snap=dashboard.read()
  const versions=await store.versions().catch(()=>null)
  const release=await candidate(dir,pin).catch(()=>false)
  const builtin=await readFile('dist/index.html').then(x=>digest(x).slice(0,10)).catch(()=>'未知')
  return {services:snap.services||[],events:snap.events||[],free:snap.free,cpu:snap.net?.cpu,mem:snap.net?.mem,
   rss:Math.round(process.memoryUsage().rss/1048576),uptime:Math.floor(process.uptime()),node:process.version,
   target:target?'指定挂载目录':'应用数据目录',versions,logs,changes:changes.map(({t,action,version,backup})=>({t,action,version,backup})),
   version:active?.version||'内置 '+builtin,available:release===false?'校验失败':release?.version,installed:!!active,
   tasks:Object.entries(intervals).map(([id,seconds])=>({id,seconds,last:state.last[id],enabled:state.enabled[id]!==false,
    running:running.has(id),failed:errors.has(id),next:due[id]??(state.last[id]||0)+seconds*1000}))}
 }
 async function act(b){
  await init()
  const task=b?.task
  if(b?.action==='run')return {message:await run(task)}
  if(b?.action==='toggle'&&['clean','backup','index'].includes(task)&&typeof b.enabled==='boolean'){
   const previous=state.enabled[task]
   state.enabled[task]=b.enabled
   try{await persist()}catch(e){state.enabled[task]=previous;throw e}
   record(task,b.enabled?'已启用':'已暂停')
   return {message:'调度已保存'}
  }
  if(!['verify','restoreTest','update','rollback'].includes(b?.action))problem(400,'不支持此操作')
  if(busy||running.has('backup'))problem(409,'备份维护进行中')
  busy=true
  try{
   let message
   if(['verify','restoreTest'].includes(b.action)){
    const count=await store.verify(b.id,b.action==='restoreTest')
    message=(b.action==='verify'?'完整性校验':'隔离恢复测试')+'通过，共 '+count+' 项'
   }else{
    if(errors.has('journal'))problem(503,'请先修复版本记录')
    const update=b.action==='update'
    if(b.confirm!==true||update===!!active||update&&!pin)problem(403,'需要确认有效的版本切换')
    const next=update?await candidate(dir,pin):null
    const version=next?.version||'内置版'
    if(b.version!==version)problem(409,'版本已变化，请刷新')
    const {id}=await store.save()
    const history=[{t:now(),action:b.action,version,backup:id,pin:update?pin:null},...changes]
    await atomic(journal,JSON.stringify(history))
    changes=history
    active=next
    message='已切换至 '+version+'，请刷新页面'
   }
   record(b.action,message)
   return {message}
  }catch(e){
   record(b.action,'操作失败，检查版本、密钥与存储',true)
   if(e.status)throw e
   problem(503,'校验或存储失败，未覆盖原始数据')
  }finally{busy=false}
 }
 async function action(b){
  try{return await act(b)}finally{await logWrite}
 }
 return {read,act:action,start,tick,count:()=>errors.size,asset:path=>active?.files[path]}
}
