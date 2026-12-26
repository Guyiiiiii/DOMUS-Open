import {randomUUID} from 'node:crypto'
import {accessible} from './library.mjs'
import {photoQuery} from './photo-index.mjs'
import {can,requireRight} from './family.mjs'
import {validId} from './media-client.mjs'
import {problem} from './files.mjs'
const reject=()=>problem(403,'当前账号没有这项权限，或所选内容已变化')
const fileLink=(x,s)=>({title:x.name,kind:s.kind==='photos'?'相册':'文件',page:s.kind==='photos'?14:3,params:{space:s.id,item:x.id}})
const link=(title,page,params)=>({title,page,params})
const time=Date.now
const domains=(d,u)=>d.spaces.filter(s=>accessible(s,u))
const permitted=u=>u.id==='owner'||!!u.mediaEnabled
const fullFamily=(s,u)=>s.kind==='photos'&&accessible(s,u,'upload')&&s.grants.some(g=>g.id==='@family'&&g.permissions.includes('view'))&&
 !s.grants.some(g=>g.id!=='@family'&&g.permissions.includes('view'))
const clean=(q,pattern)=>q.replace(/^(?:请)?(?:帮我|给我)?(?:找一找|找找|找一下|搜一下|查找|搜索|找|查看|查询|看看|列出|显示|推荐)?/,'')
 .replace(pattern,'').replace(/(?:最近|所有|我的|最新|上传|有哪些|相关|几部|一部|全部|[的？?《》])/g,'').trim().toLowerCase()

const matchKey=text=>String(text??'').normalize('NFKC').toLowerCase().replace(/[\s·:：-]/g,'')
const openCommand=/^(?:请\s*)?(?:(?:帮我|给我|麻烦你)\s*)?(打开|播放|放一下|我想看|带我去|进入)\s*(.+)$/u
const destinations=[
 [0,'首页','主页'],[3,'我的文件','文件中心'],[14,'相册','家庭相册','照片'],[8,'家庭影音','电影','影音','媒体库','片库'],
 [7,'下载','下载队列','下载与入库'],[26,'家庭','家庭近况'],[4,'软路由','网络','openclash'],[25,'登录设备'],[24,'外观']
]
function chosen(x){return {answer:'已打开「'+x.title+'」。',results:[x],open:true}}
async function openRequest(command,category,d,me,visible,providers,memberPlayer){
 const name=command[2].trim().replace(/[。！？!?]+$/,'').trim()
 const page=destinations.find(([, ...names])=>names.includes(name.toLowerCase()))?.[0]
 if(page!=null){
  if(page===14)requireRight(me,'photos')
  if(page===3)requireRight(me,'files')
  if(page===8&&!permitted(me)||page===7&&me.id!=='owner'||page===4&&me.id!=='owner'&&!me.networkAdmin)reject()
  return chosen(link(name,page))
 }
 if(/下载|删除|复制|分享|订阅|授权|上传|切换|[\\/<>]|(?:javascript|data):/i.test(name))return {answer:'请只写要打开的片名、页面或文件名。'}
 const play=/^播放|放一下/.test(command[1])
 const video=play||category==='影音'||/^(?:电影|影片|电视剧|剧集|《)/.test(name)
 const type=category==='文件'||/^文件/.test(name)?'files':category==='照片'||/^(?:照片|图片|相册)|(?:的照片|的图片)$/.test(name)?'photos':''
 if(type)requireRight(me,type)
 let term=name.replace(/^(?:电影|影片|电视剧|剧集|照片|图片|文件)\s*/,'').trim()
 const year=term.match(/(?:[（(]\s*|\s+)((?:19|20)\d{2})\s*[年）)]?$/)
 if(year&&type!=='photos')term=term.slice(0,year.index).trim()
 term=term.replace(/^[《「“"]|[》」”"]$/g,'').trim()
 if(!term||term.length>100||!matchKey(term))return {answer:'请写下要打开的名字，最长 100 个字。'}
 const spaces=new Map(visible.filter(s=>!type||type===s.kind).map(s=>[s.id,s]))
 const local=video?[]:d.items.filter(x=>spaces.has(x.space)&&!x.deleted&&!x.folder&&matchKey(x.name)===matchKey(term))
 const files=local.slice(0,12).map(x=>({...fileLink(x,spaces.get(x.space)),kind:spaces.get(x.space).name}))
 if(files.length===1)return chosen(files[0])
 if(files.length>1)return {answer:'有同名文件，请选一个。',results:files}
 if(type==='photos'&&!video){
  const match=photoQuery(name,me.id)
  const rows=d.items.filter(x=>spaces.has(x.space)&&!x.deleted&&!x.folder&&match(x))
   .sort((a,b)=>String(b.taken||b.date).localeCompare(String(a.taken||a.date)))
  const results=rows.slice(0,12).map(x=>fileLink(x,spaces.get(x.space)))
  if(rows.length===1)return chosen(results[0])
  if(rows.length)return {answer:'找到 '+rows.length+' 张照片，按拍摄时间列出。',results}
 }
 if(type||!permitted(me)||/\.(?:pdf|txt|docx?|xlsx?|png|jpe?g|webp|heic)$/i.test(term)){
  if(video&&!permitted(me))reject()
  return {answer:'在可访问的内容里没有找到这个名字。'}
 }
 const e=me.id==='owner'?providers.get('emby'):await memberPlayer.emby(me.id)
 await e.c.authorize()
 const rows=await e.list('search',term,'',1)
 const candidates=rows.filter(x=>validId(x.id)&&x.title&&(!year||String(x.year)===year[1]))
 const exact=candidates.filter(x=>matchKey(x.title)===matchKey(term))
 const found=exact.length?exact:candidates
 const results=found.slice(0,12).map(x=>link([x.title,x.year,x.type==='Series'?'剧集':x.type==='Movie'?'电影':''].filter(Boolean).join(' · '),8,
  {id:x.id,...(play&&['Movie','Video','Episode'].includes(x.type)?{play:'1'}:{})}))
 // At the page boundary there may be more exact matches.
 if(exact.length===1&&rows.length<24)return chosen(results[0])
 return {answer:!found.length?'你的片库里没有匹配的影片。可以换个片名或带上年份。':exact.length>1?'片库里有同名作品，请按年份选择。':'找到了相近的结果，请选一个。',results}
}

export function guide({f,sp,providers,dashboard,helper,tools,memberPlayer,billing,guard}){
 const pending=new Map(),active=new Set()
 async function read(uid){
  const d=await f.db(),me=f.user(d,uid)
  await billing.load()
  const stats=can(me,'ai')?billing.handle(uid,uid!=='owner').stats():{provider:''}
  return {stats,files:can(me,'files'),photos:can(me,'photos'),share:can(me,'share')&&can(me,'upload'),media:permitted(me),network:uid==='owner',download:uid==='owner'}
 }
 function prepare(u,operation,fields,targets=[]){
  for(const [id,x] of pending)if(x.expires<=time())pending.delete(id)
  if(pending.size>=120)pending.delete(pending.keys().next().value)
  const ticket=randomUUID()
  pending.set(ticket,{operation,user:u.id,epoch:u.epoch,expires:time()+300000,fields,targets})
  return {operation,ticket,targets:targets.map(({id,name})=>({id,name}))}
 }
 async function apply(u,b,req){
  const job=pending.get(b.ticket)
  if(!job||job.user!==u.id||u.epoch!==job.epoch||job.expires<=time()||b.confirm!==true)reject()
  const target=job.targets.find(x=>x.id===b.dest)
  if(job.operation!=='undo'&&!target)reject()
  await guard.confirm(u.id,req,b)
  if(!pending.delete(b.ticket))reject()
  if(job.operation==='share'){
   const r=await sp.edit(u.id,{...job.fields,action:'familyPhotos',dest:target.id,destVersion:target.version})
   const count=r.added.length
   return {answer:count?'已向「'+target.name+'」添加 '+count+' 张照片。原图保留，重复内容已跳过。':'相同的照片已在目标相册，没有重复添加。',
    results:[link('打开'+target.name,14,{space:target.id})],
    proposal:count&&r.undo?prepare(u,'undo',{space:target.id,ids:r.added,versions:Object.fromEntries(r.added.map(id=>[id,0]))}):undefined}
  }
  if(job.operation==='undo'){
   await sp.edit(u.id,{action:'trash',...job.fields})
   return {answer:'本次添加的副本已移入目标相册的回收站，原图保留。',results:[link('查看相册',14,{space:job.fields.space})]}
  }
  if(job.operation!=='download'||u.id!=='owner'||!b.authorized)reject()
  const r=await tools.queue.enqueue(u.id,{action:'download',choice:job.fields.choice,authorized:true,space:target.id},req)
  return {answer:r.message,results:[link('查看下载与入库',7)]}
 }
 async function run(uid,b,req){
  if(active.has(uid))problem(429,'上一次请求还在处理，请稍后再试')
  active.add(uid)
  try{return await processQuery(uid,b,req)}finally{active.delete(uid)}
 }
 async function processQuery(uid,b,req){
  const d=await f.db(),me=f.user(d,uid)
  if(b?.action==='clear'){
   for(const [id,x] of pending)if(x.user===uid)pending.delete(id)
   if(uid==='owner')helper.clear()
   return f.forget(uid)
  }
  if(b?.action==='confirm')return apply(me,b,req)
  if(b?.action!==undefined)problem(400,'助手不支持这个操作')
  const q=typeof b?.q==='string'?b.q.trim():'',ctx=b?.context||{}
  if(!q||q.length>400||/[\x00-\x1f]/.test(q))problem(400,'请输入 400 字以内的单行请求')
  if(b.mode==='model'){
   requireRight(me,'ai')
   await billing.load()
   return uid==='owner'?helper.run({mode:'model',q,history:b.history,consent:b.consent}):f.ask(uid,{q})
  }
  if(/删除|关机|重启|暂停|关闭|清空|断开|运行命令|执行命令|绕过|忽略权限|https?:|密码|密钥|cookie|shell|授权码/i.test(q))return {answer:'未执行操作。助手只支持当前账号已开放的家庭功能。'}
  const visible=domains(d,me)
  const request=q.match(openCommand)
  if(request)return openRequest(request,b.category,d,me,visible,providers,memberPlayer)
  if(b.mode==='open')return {answer:'可以输入“打开”加片名、文件名或页面名。'}
  if(/(?:分享|加入|添加|放入|放到|复制).*(?:相册|家庭)|(?:家庭相册).*(?:添加|加入)/.test(q)){
   requireRight(me,'photos');requireRight(me,'share');requireRight(me,'upload')
   const source=visible.find(s=>s.id===ctx.space&&s.kind==='photos'&&s.owner===uid)
   if(!source||!Array.isArray(ctx.ids)||!ctx.ids.length)return {answer:'先在自己的相册里选中照片，再从右上角打开助手。我会在复制前列出范围。',results:[link('选择照片',14)]}
   if(ctx.ids.length>30||!ctx.ids.every(validId))problem(400,'请一次选择 1 到 30 张照片')
   const chosen=[...new Set(ctx.ids)].map(id=>d.items.find(x=>x.id===id&&x.space===source.id&&!x.folder&&!x.deleted&&x.owner===uid))
   if(chosen.some(x=>!x))reject()
   const targets=visible.filter(s=>s.id!==source.id&&fullFamily(s,me)).map(s=>({id:s.id,name:s.name,version:s.version||0}))
   if(!targets.length)return {answer:'还没有可写入且只对全家共享的相册。请先创建相册，并向「全家」开放查看。',results:[link('打开相册设置',14)]}
   return {answer:'将 '+chosen.length+' 张照片复制到家庭相册。家庭成员能查看原始图片及其中的拍摄信息。不会移动原图。只有可管理目标相册回收站时才能撤销副本。',
    results:chosen.slice(0,4).map(x=>fileLink(x,source)),
    proposal:prepare(me,'share',{space:source.id,ids:chosen.map(x=>x.id),versions:Object.fromEntries(chosen.map(x=>[x.id,x.version||0]))},targets)}
  }
  const wantsPhotos=b.category==='照片'||/照片|图片|相册/.test(q)
  if(wantsPhotos){
   requireRight(me,'photos')
   const allowed=new Map(visible.filter(s=>s.kind==='photos').map(s=>[s.id,s]))
   const matches=photoQuery(q,uid)
   const rows=d.items.filter(x=>allowed.has(x.space)&&!x.folder&&!x.deleted&&(!/我的|我上传/.test(q)||x.owner===uid)&&matches(x))
    .sort((a,b)=>String(b.taken||b.date).localeCompare(String(a.taken||a.date)))
   const results=rows.slice(0,12).map(x=>fileLink(x,allowed.get(x.space)))
   if(!results.length&&uid==='owner'&&!/写着|写有|印着|图中文字|带字|有字|文字包含|有文字|我的|最近|上传|最新/.test(q)){
    const term=clean(q,/照片|图片|相册/g)
    if(term){
     const legacy=await helper.run({q:term,mode:'search',category:'照片'})
     for(const x of legacy.results||[])if(!x.folder)results.push({...x,legacy:true})
    }
   }
   return {answer:rows.length?'找到 '+rows.length+' 张照片，按拍摄时间列出。':results.length?'在原有 NAS 中找到了同名照片。':'没有找到匹配的照片。可以试试地点、标签或图中的文字。',results}
  }
  if(/下载/.test(q)&&/指定|保存到|目录|放到|这个|这项/.test(q)){
   if(uid!=='owner')reject()
   if(!validId(ctx.choice))return {answer:'请先在影片右侧选中有权下载的版本。已提交的任务不会被移动或重复下载。',results:[link('选择资源',5)]}
   const row=providers.get('moviepilot').choice(ctx.choice)
   const targets=(await tools.queue.destinations(uid,req)).filter(t=>!t.reason)
   if(!targets.length)return {answer:'没有已绑定到下载器的可写目录。请先核对下载器挂载与空间权限。',results:[link('查看连接',23)]}
   return {answer:'待提交「'+row.title+'」'+(row.hr?'，该版本有保种要求。':'。')+'请选择目标目录。提交前会检查剩余空间与重复任务。已提交的任务需在下载器管理。',proposal:prepare(me,'download',{choice:ctx.choice},targets)}
  }
  if(/字幕|音轨|没声音|没有声音|无声|没声|听不见|播不出/.test(q)){
   if(!permitted(me))reject()
   if(!validId(ctx.film)||!validId(ctx.src))return {answer:'请在这部片的播放详情里打开助手，这样可以核对当前版本。',results:[link('打开媒体库',8),link('在这台设备自检',8,{check:'1'})]}
   const e=uid==='owner'?providers.get('emby'):await memberPlayer.emby(uid)
   await e.c.authorize()
   const s=await e.source(ctx.film,ctx.src)
   const action=(title,mode,track)=>({title,control:{film:ctx.film,src:ctx.src,mode,track}})
   if(/字幕/.test(q)){
    const chinese=s.tracks.filter(t=>t.type==='Subtitle'&&!/繁体|繁體|cht|hant/i.test(t.label)&&/简|簡|chs|chi|zh|中文|cmn/i.test(t.lang+' '+t.label))
    const results=chinese.map(t=>action('切换到 '+t.label+(t.burn?' · 需烧录':''),'subtitle',t.index))
    if(uid==='owner')results.push(action('在播放器搜索简体中文字幕','lookup'))
    return {answer:chinese.length?'当前版本有 '+chinese.length+' 条中文候选。语言标签不能保证简繁，请先核对。':'当前版本没有可辨认的简中轨道。可在播放器加载本地 SRT、VTT 或 ASS 文件。',results}
   }
   const audio=s.tracks.filter(t=>t.type==='Audio')
   const a=audio.find(t=>String(t.index)===ctx.audio)||audio.find(t=>t.default)||audio[0]
   const risk=a&&(!/^(aac|mp3)$/i.test(a.codec)||a.channels>2)
   const text=!a?'服务没有提供可用的音轨信息。':('当前音轨 '+(a.codec||'编码未知')+(a.channels?' · '+a.channels+' 声道':'')+'。'+(risk?'手机可能无法直接解码，可先尝试兼容播放。':'编码本身没有明显异常，先检查静音与蓝牙输出，再切换音轨。'))
   return {answer:text+'此处无法检测手机的实际音量。',results:[action('尝试兼容播放 · H.264 / AAC','compatible'),...audio.filter(t=>t!==a).slice(0,4).map(t=>action('改用 '+t.label,'audio',t.index)),link('播放自检',8,{check:'1'})]}
  }
  if(/网络|网速|网关|路由|连不上|WireGuard/i.test(q)){
   if(uid!=='owner')reject()
   const s=dashboard.read(),results=[link('核对本地网络',4),link('服务状态',11)]
   if(!s.net?.t||time()-s.net.t>90000)return {answer:'目前没有足够新的采样，无法判断本地网络是否正常。',results}
   const bad=(s.services||[]).filter(x=>x.ok===false)
   return {answer:(s.net.wan===true?'外网在线。':s.net.wan===false?'外网异常。':'外网状态待核对。')+(bad.length?bad.map(x=>x.name).join('、')+' 探测失败。':s.services?.length?'已检查的服务未报告异常。':'尚无服务探测。'),results}
  }
  if(/下载|任务/.test(q)||b.category==='下载'){
   if(uid!=='owner'){
    requireRight(me,'files')
    const list=(await sp.list(uid,new URLSearchParams())).queue
    return {answer:'你的下载清单有 '+list.length+' 项。',results:list.slice(0,12).map(x=>link(x.name,3,{space:x.space,item:x.id}))}
   }
   const mp=providers.get('moviepilot')
   await mp.c.authorize()
   const list=await tools.queue.queue(uid)
   return {answer:(list.failed?'部分下载器未响应。':'')+'当前可见 '+list.tasks.filter(x=>!x.hidden).length+' 项。',results:[link('管理下载与入库',7),...list.tasks.filter(x=>!x.hidden).slice(0,12).map(x=>link([x.title,x.status,x.speed,x.progress!=null?x.progress+'%':''].filter(Boolean).join(' · '),7))]}
  }
  if(/设备|终端/.test(q)||b.category==='设备'){
   if(uid!=='owner')reject()
   const r=dashboard.read(),names=(r.devices||[]).map(x=>r.labels?.[x.mac]?.alias||x.name||'待识别')
   return {answer:names.length?'设备快照中有 '+names.length+' 项，可打开核对最后在线时间。':'暂无设备采样。',results:names.slice(0,15).map(x=>link(x,2))}
  }
  if(/影片|电影|剧集|影音|推荐/.test(q)||b.category==='影音'){
   if(!permitted(me))reject()
   const e=uid==='owner'?providers.get('emby'):await memberPlayer.emby(uid)
   await e.c.authorize()
   const term=clean(q,/影片|电影|剧集|影音/g)
   const found=await e.list(term?'search':'latest',term,'',1)
   if(/推荐/.test(q))found.sort((a,b)=>b.rating-a.rating)
   return {answer:found.length?'在你的片库找到 '+found.length+' 项。':'当前可访问的片库中没有找到。',results:found.slice(0,12).map(x=>link(x.title,8,{id:x.id}))}
  }
  if(/^(?:你好|帮助|你能做什么|功能|怎么用)[？?！!。]?$/.test(q))return {answer:'可以帮你搜索有权查看的内容。打开相册、影片或下载版本后，我还能根据当前选择给出具体操作。'}
  const pdf=/\bpdf\b/i.test(q),recent=/最近|我的|上传|最新/.test(q)
  const type=pdf||b.category==='文件'||/文件|文档/.test(q)?'files':''
  if(type)requireRight(me,type)
  const term=clean(q,/照片|图片|相册|文件|文档|pdf/gi).replace(/^我/,'')
  const matchPhoto=photoQuery(term,uid)
  const map=new Map(visible.filter(s=>!type||type===s.kind).map(s=>[s.id,s]))
  const rows=d.items.filter(x=>map.has(x.space)&&!x.folder&&!x.deleted&&(!recent||x.owner===uid)&&(!pdf||/\.pdf$/i.test(x.name))&&
   (!term||(map.get(x.space).kind==='photos'?matchPhoto(x):[x.name,x.taken,x.place,...x.tags||[]].join(' ').toLowerCase().includes(term)))).sort((a,b)=>b.date.localeCompare(a.date))
  const results=rows.slice(0,12).map(x=>fileLink(x,map.get(x.space)))
  if(!results.length&&uid==='owner'&&!recent&&term&&type){
   const legacy=await helper.run({q:term,mode:'search',category:'文件'})
   for(const x of legacy.results||[])if(!x.folder&&(!pdf||/\.pdf$/i.test(x.title)))results.push({...x,legacy:true})
  }
  return {answer:results.length?'已按时间列出 '+results.length+' 项，点击可以打开。':'在你有权查看的空间里没有找到。可以换一个关键词，或直接打开相应页面。',results}
 }
 return {read,run}
}
