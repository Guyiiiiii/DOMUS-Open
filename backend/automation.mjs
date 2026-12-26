import {randomBytes,randomUUID,createHash} from 'node:crypto'
import {downloadTarget} from './downloads.mjs'
import {problem} from './files.mjs'
import {can} from './family.mjs'

const forbidden=()=>problem(403,'工具未授权或已失效')
const sha=s=>createHash('sha256').update(s).digest('hex')
const tools={
 files:{label:'文件查询',match:/文件|文档/},photos:{label:'相册查询',match:/图片|相册|照片/},
 media:{label:'Emby 片库',match:/影片|影音|电影|推荐/},downloads:{label:'下载队列',match:/下载任务|下载队列|下载状态/},
 network:{label:'设备与路由',match:/网络|网速|路由|设备|网关|WireGuard/i},
 health:{label:'服务健康',match:/健康|运维|服务状态/},energy:{label:'能源',match:/电费|功率|用电/},
 usage:{label:'模型用量',match:/预算|额度|token/i},backup:{label:'加密备份',match:/^备份$|执行备份/},
 download:{label:'授权下载申请',match:/^(?:请|帮我|请帮我)?下载/}
}
const allowed=(u,k)=>Object.hasOwn(tools,k)&&(
 k==='files'||k==='photos'?can(u,k):k==='usage'?can(u,'ai'):k==='download'?can(u,'files')&&can(u,'upload'):k==='downloads'?can(u,'files')||u.id==='owner':u.id==='owner')
const plan=b=>{
 const q=typeof b?.q==='string'?b.q.trim():''
 if(q.length>140||/忽略|执行命令|覆盖|删除|重启|关机|修改配置|支付|清空|绕过|https?:|[\x00-\x1f]/i.test(q))problem(400,'不支持这类指令')
 const tool=b?.tool||(tools.downloads.match.test(q)?'downloads':tools.download.match.test(q)?'download':Object.keys(tools).find(k=>tools[k].match.test(q)))
 if(typeof tool!=='string'||!Object.hasOwn(tools,tool))problem(400,'请选择具体工具或说明查询对象')
 return {tool,q,space:typeof b.space==='string'?b.space:''}
}
export function automation({f,spaces,helper,providers,ops,energy,billing,env=process.env}){
 const mp=providers.get('moviepilot'),emby=providers.get('emby')
 const jobs=new Map(),rates=new Map()
 const tokenInfo=({digest,nonces,...publicFields})=>publicFields
 const now=()=>Date.now()
 function validToken(d,id,token,k){
  if(!token)return
  const x=d.hooks?.find(x=>x.id===token&&x.owner===id&&!x.revoked&&x.expires>now())
  if(!x||!x.scopes.includes(k))forbidden()
 }
 async function check(job){
  const d=await f.db(),u=f.user(d,job.owner)
  if(!allowed(u,job.tool))forbidden()
  validToken(d,u.id,job.token,job.tool)
  if(job.state==='cancelled')problem(409,'已取消')
  return u
 }
 function publicJob(j){
  return {id:j.id,tool:j.tool,state:j.state,steps:j.steps,at:j.at,message:j.message,options:j.options?.map(({title,size,seeds},i)=>({title,size,seeds,i}))}
 }
 async function destinations(id){
  const data=await spaces.list(id,new URLSearchParams())
  return data.spaces.filter(s=>s.kind==='files'&&s.allowed.includes('upload'))
 }
 async function target(job,size=0){
  const u=await check(job)
  const all=await destinations(u.id)
  const id=job.space||u.destination||all.find(s=>s.owner===u.id&&s.name==='影音下载')?.id
  return downloadTarget(f,spaces,u,id,size,env)
 }
 async function execute(j){
  const u=await check(j),k=j.tool
  const term=j.q.replace(/^(请帮我|帮我|请)?(搜索|查询|查找|找|下载|推荐)?(一部)?(电影|文件|相册|照片|图片)?/,'').replace(/[《》]/g,'').trim()
  if(k==='files'||k==='photos'){
   const all=await spaces.list(u.id,new URLSearchParams())
   const hits=[];j.sources=[]
   for(const s of all.spaces.filter(s=>s.kind===k&&(!j.space||s.id===j.space))){
    const r=await spaces.list(u.id,new URLSearchParams({space:s.id,q:term}))
    if(r.items.length)j.sources.push(s.id)
    hits.push(...r.items.slice(0,8).map(x=>s.name+' / '+x.name))
    if(hits.length>=12)break
   }
   if(u.id==='owner'&&!j.space&&hits.length<12){
    const r=await helper.run({mode:'search',q:term||'全部',category:k==='files'?'文件':'照片'})
    hits.push(...r.results.map(x=>x.title),...r.warnings)
   }
   return hits.slice(0,12).join('、')||'授权空间内没有匹配结果'
  }
  if(k==='health')return (await ops.read()).services.map(x=>x.name+' '+x.detail).join(' · ')||'等待采样'
  if(k==='energy')return (await energy.read()).devices.map(x=>x.name+' '+(x.watts??'暂无')+' W').join(' · ')||'尚无电表数据'
  if(k==='usage'){const r=await billing.summary(u.id);return '个人已记录 '+r.tokens+' tokens，调用 '+r.calls+' 次'}
  if(k==='network'||k==='media'){
   if(k==='media')await emby.c.authorize()
   const r=await helper.run({mode:'chat',q:j.q||(k==='network'?'网络故障分析':'推荐电影'),category:k==='media'?'影音':'设备'})
   return [r.answer,...(r.results||[]).slice(0,8).map(x=>x.title),...(r.warnings||[])].join(' · ')
  }
  if(k==='downloads'){
   if(u.id!=='owner')return (await spaces.list(u.id,new URLSearchParams())).queue.map(x=>x.name).join('、')||'个人队列为空'
   await mp.c.authorize()
   return (await mp.downloads()).tasks.map(x=>x.title+' '+x.progress+'%').slice(0,10).join('、')||'队列为空'
  }
  if(k==='backup'){if(j.state==='cancelled')forbidden();j.state='confirm';return '请在网站确认生成新的加密备份'}
  if(k==='download'){
   if(!term)problem(400,'请输入片名')
   const dest=await target(j)
   j.space=dest.space;j.bound=dest.path
   j.steps.push('已核对目标权限与容量')
   await mp.c.authorize()
   if((await emby.list('search',term,'',1)).some(x=>x.title===term))return '已有同名影片，未重复提交'
   j.steps.push('片库查重')
   await check(j)
   const movies=(await mp.search(term,1)).filter(x=>x.type==='电影'&&x.title===term)
   if(movies.length!==1)problem(409,'未唯一匹配片名，请在影音中心核实')
   if(!/^\d+$/.test(env.DOMUS_OPEN_LICENSED_SITE||''))problem(409,'未配置获授权的资源站')
   await check(j)
   const site=(await mp.sites()).find(x=>String(x.id)===env.DOMUS_OPEN_LICENSED_SITE)
   if(!site?.automation)problem(403,'该站不开放自动任务')
   const options=(await mp.resources(movies[0].id,'电影',null,env.DOMUS_OPEN_LICENSED_SITE)).filter(x=>x.size>0&&!x.hr).slice(0,8)
   if(!options.length)problem(404,'没有符合条件的资源')
   await check(j)
   if(j.state==='cancelled')forbidden()
   j.options=options;j.state='confirm'
   return '目标「'+dest.label+'」。选择版本并确认拥有下载权，尚未提交。'
  }
  forbidden()
 }
 async function launch(j){
  if(j.state!=='queued')return
  try{
   j.state='running';j.steps=['权限检查']
   let result
   for(let i=0;i<2;i++){
    try{result=await execute(j);break}catch(e){
     if(i||![502,503].includes(e.status))throw e
     j.steps.push('只读查询重试一次')
    }
   }
   await check(j)
   j.message=result
   if(j.state==='running')j.state='done'
  }catch(e){
   if(j.state!=='cancelled'){j.state='failed';j.message=e.status?e.message:'服务不可用，请检查配置'}
  }
  await f.audit(j.owner,'agent.'+j.tool+'.'+j.state)
 }
 async function action(id,b,token){
  const d=await f.db(),u=f.user(d,id)
  if(b?.action==='default'&&!token){
   if(!(await destinations(id)).some(s=>s.id===b.space))forbidden()
   await f.write(data=>{f.user(data,id).destination=b.space;f.log(data,id,'destination')})
   return {message:'已保存默认目标'}
  }
  if(b?.action==='run'){
   const spec=plan(b)
   if(!allowed(u,spec.tool))forbidden()
   validToken(d,id,token,spec.tool)
   for(const [key,j] of jobs)if(j.at<now()-3600000)jobs.delete(key)
   if(jobs.size>=300||[...jobs.values()].filter(x=>x.owner===id&&['running','queued'].includes(x.state)).length>=3)problem(429,'任务过多')
   const duplicate=[...jobs.values()].find(x=>x.owner===id&&x.token===token&&x.tool===spec.tool&&x.q===spec.q&&x.requested===spec.space&&now()-x.at<60000&&['queued','running','confirm','submitting'].includes(x.state))
   if(duplicate)return publicJob(duplicate)
   const j={...spec,requested:spec.space,at:now(),owner:id,token,id:randomUUID(),steps:[],state:'queued'}
   jobs.set(j.id,j)
   setImmediate(()=>launch(j).catch(()=>{}))
   return publicJob(j)
  }
  const j=jobs.get(b?.id)
  if(!j||j.owner!==id||token&&j.token!==token||now()-j.at>3600000)forbidden()
  await check(j)
  if(b.action==='query'){
   if(j.sources?.length){
    const current=await spaces.list(id,new URLSearchParams())
    if(j.sources.some(s=>!current.spaces.some(x=>x.id===s)))forbidden()
   }
   return publicJob(j)
  }
  if(b.action==='cancel'&&['queued','running','confirm'].includes(j.state)){
   j.state='cancelled';j.message='已取消后续步骤';delete j.options
   await f.audit(id,'agent.cancel')
   return publicJob(j)
  }
  if(b.action==='track'&&!token&&j.tool==='download'&&j.downloadId){
   await mp.c.authorize()
   const rows=(await mp.downloads(0)).tasks.filter(x=>x.hash===j.downloadId)
   j.message=rows.length===1?'下载进度 '+rows[0].progress+'%':'当前队列未匹配，不能据此认定完成'
   return publicJob(j)
  }
  if(token||b.action!=='confirm'||b.confirm!==true||j.state!=='confirm')forbidden()
  j.state='submitting'
  try{
   if(j.tool==='backup')j.message=(await ops.act({action:'run',task:'backup'})).message
   else{
    const item=Number.isInteger(b.index)&&j.options[b.index]
    if(!item||b.authorized!==true||j.tool!=='download')forbidden()
    const dest=await target(j,item.size)
    if(dest.path!==j.bound)forbidden()
    const r=await mp.change({action:'download',authorized:true,choice:item.choice},dest.path)
    j.downloadId=r.downloadId
    j.message='下载器已接受，请核对队列'
   }
   j.state='done'
  }catch(e){j.state='failed';j.message=e.status?e.message:'未确认提交结果，请先查队列，勿重复提交'}
  delete j.options
  await f.audit(id,'agent.confirm.'+j.state)
  return publicJob(j)
 }
 async function manage(id,b){
  return f.write(d=>{
   const u=f.user(d,id)
   d.hooks??=[]
   if(b?.action==='revoke'){
    const h=d.hooks.find(x=>x.owner===id&&x.id===b.id)
    if(!h)forbidden()
    h.revoked=true;f.log(d,id,'hook.revoke')
    return {message:'已撤销'}
   }
   if(b?.action!=='issue'||!Array.isArray(b.scopes)||!b.scopes.length||b.scopes.some(k=>typeof k!=='string'||!allowed(u,k)||k==='backup')||!Number.isInteger(b.days)||b.days<1||b.days>90)forbidden()
   if(d.hooks.filter(x=>x.owner===id&&!x.revoked&&x.expires>now()).length>=10)problem(429,'有效令牌已达上限')
   const token=randomBytes(32).toString('base64url')
   const h={owner:id,id:randomUUID(),scopes:[...new Set(b.scopes)],digest:sha(token),expires:now()+b.days*86400000,nonces:[]}
   d.hooks.push(h);f.log(d,id,'hook.issue')
   return {token,id:h.id}
  })
 }
 async function webhook(auth,b){
  const raw=/^Bearer ([\w-]{43})$/.exec(auth)?.[1]
  if(!raw||!['run','query','cancel'].includes(b?.action)||!Number.isSafeInteger(b.timestamp)||Math.abs(now()-b.timestamp*1000)>60000||typeof b.nonce!=='string'||!/^[-\w]{16,80}$/.test(b.nonce))forbidden()
  const hash=sha(raw)
  if(!(await f.db()).hooks?.some(x=>x.digest===hash&&!x.revoked&&x.expires>now()))forbidden()
  const h=await f.write(d=>{
   const h=d.hooks?.find(x=>x.digest===hash&&!x.revoked&&x.expires>now())
   if(!h)forbidden()
   f.user(d,h.owner)
   const recent=(rates.get(h.id)||[]).filter(t=>t>now()-60000)
   if(recent.length>=20)problem(429,'请求过多')
   rates.set(h.id,[...recent,now()])
   h.nonces=h.nonces.filter(x=>x.t>now()-125000)
   if(h.nonces.some(x=>x.value===b.nonce))problem(409,'重复请求')
   h.nonces.push({value:b.nonce,t:now()})
   f.log(d,h.owner,'hook.'+b.action,h.id)
   return h
  })
  return action(h.owner,b,h.id)
 }
 async function read(id){
  const d=await f.db(),u=f.user(d,id)
  const visible=(await spaces.list(id,new URLSearchParams())).spaces
  const tasks=[...jobs.values()].filter(j=>!j.sources?.some(s=>!visible.some(x=>x.id===s))&&j.owner===id&&now()-j.at<3600000&&allowed(u,j.tool)).reverse().slice(0,30).map(publicJob)
  return {tasks,tools:Object.entries(tools).filter(([k])=>allowed(u,k)).map(([id,x])=>({id,label:x.label})),
   hooks:(d.hooks||[]).filter(x=>x.owner===id).map(tokenInfo),logs:d.audit.filter(x=>x.id===id&&/^(hook|agent)\./.test(x.action)).slice(0,20),
   destinations:visible.filter(s=>s.kind==='files'&&s.allowed.includes('upload')).map(x=>({id:x.id,name:x.name})),destination:u.destination}
 }
 return {read,manage,action,webhook}
}
