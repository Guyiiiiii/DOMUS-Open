import {statfs,realpath,lstat} from 'node:fs/promises'
import {isAbsolute,resolve,join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {problem} from './files.mjs'
const fold=x=>String(x||'').normalize('NFC').toLowerCase().trim()
const identity=(client,hash)=>createHash('sha256').update(JSON.stringify([client,hash])).digest('hex')
function targets(env){
 try{
  const x=JSON.parse(env.DOMUS_OPEN_MEDIA_TARGETS||'{}')
  if(x&&typeof x==='object'&&!Array.isArray(x))return x
 }catch{}
 problem(409,'下载目录映射格式有误，请在服务器核对')
}
const share=process.env.DOMUS_OPEN_DOWNLOAD_SOURCE
async function mappedNasSpace(source,user,downloadMount,m,type){
 if(!downloadMount||user.id!=='owner'||source.owner!=='owner'||source.name!=='影音下载'||source.shared)return
 if(!share||!/^\/[\w\u4e00-\u9fff /-]+$/.test(share)||share.includes('//')||share.endsWith('/'))problem(409,'请核对服务器下载目录映射')
 const paths=await m.directories()
 // Older versions have no /download/paths. Only use the explicitly verified shared mount.
 if(paths===null)return {mount:downloadMount,savePath:share}
 const candidates=paths.filter(x=>(!x.storage||x.storage==='local')&&typeof x.download_path==='string'&&
  (!type||!['电影','电视剧'].includes(x.media_type)||x.media_type===type))
 for(const item of candidates){
  const path=item.download_path.replace(/\/+$/,'')
  if(path!==share&&!path.startsWith(share+'/'))continue
  if(!/^\/[\w\u4e00-\u9fff /-]+$/.test(path)||path.includes('//'))continue
  return {mount:join(downloadMount,path.slice(share.length)),savePath:path}
 }
 problem(409,'MoviePilot 没有与已核验 NAS 共享目录一致的下载位置，请检查下载目录设置')
}
export async function downloadTarget(f,spaces,u,space,size=0,env=process.env,provider,allowVolume=false){
 const data=await spaces.list(u.id,new URLSearchParams())
 const source=data.spaces.find(x=>x.id===space&&x.kind==='files'&&x.allowed.includes('upload'))
 if(!source)problem(403,'请选择有上传权限的空间')
 const explicit=targets(env)[space]
 const m=explicit||await provider?.(source,u)
 const independent=!explicit&&m&&u.id==='owner'&&source.owner===u.id&&!source.shared&&source.name==='影音下载'
 if(!m||!isAbsolute(m.mount||'')||!/^\/[\w\u4e00-\u9fff /-]+$/.test(m.savePath)||m.savePath.trim()==='/'||m.savePath.includes('//'))problem(409,'该空间尚未绑定独立下载器目录')
 let disk
 try{
  const mount=await realpath(m.mount)
  if(resolve(mount)!==resolve(m.mount)||!(await lstat(mount)).isDirectory())problem(403,'下载目录不可用')
  disk=await statfs(mount)
 }catch(e){if(e.status)throw e;problem(409,'下载目录暂不可访问，请检查挂载和权限')}
 const pending=((await f.db()).imports||[]).filter(x=>x.space===space&&x.pending&&x.time>Date.now()-86400000)
 if(!Number.isSafeInteger(size)||size<0||pending.some(x=>!Number.isSafeInteger(x.size)||x.size<0))problem(409,'无法核实资源大小')
 const reserved=pending.reduce((n,x)=>n+x.size,0)
 const storage=disk.bavail*disk.bsize
 if(!Number.isSafeInteger(storage)||storage<0||!Number.isSafeInteger(reserved))problem(503,'无法核实下载卷剩余空间')
 const free=Math.max(0,storage-reserved)
 // Previously accepted jobs have no device attribution. Reserve space for
 // those on the actual volume without assigning them to the wrong browser.
 const volume=independent&&allowVolume===true
 const limit=volume?null:u.quota
 const charged=independent?pending.reduce((n,x)=>n+(x.allowance==='standard'?x.size:0),0):data.used+reserved
 if(!volume&&(!Number.isSafeInteger(limit)||limit<0||!Number.isSafeInteger(charged)))problem(503,'无法核实可用额度')
 const remaining=limit===null?null:Math.max(0,limit-charged)
 if(size>free)problem(413,'NAS 下载卷空间不足，已扣除排队任务预留量')
 if(remaining!==null&&size>remaining)problem(413,independent?'超过本设备的剩余下载额度，请核对保存位置和待处理任务':'超过个人空间剩余额度，请核对保存位置')
 return {space,label:source.name,path:m.savePath,allowance:independent?(volume?'volume':'standard'):'personal',
  disk:free,reserved,limit,remaining,available:Math.min(free,remaining??free)}
}
const nameMatch=(item,row)=>fold(item.title)===fold(row.title||row.name)&&(!row.year||!item.year||String(item.year)===String(row.year))&&
 (row.type==='电视剧'?item.type==='Series':!['Series','Episode'].includes(item.type))
const jobFor=(r,live)=>live.tasks.find(x=>r.hash&&x.hash===r.hash)||live.tasks.find(x=>x.title&&identity(r.name,x.title)===r.fingerprint)
export function taskStatus(x){
 if(/error|fail|异常|失败|错误|missing/i.test(x.state))return '下载出错，请检查下载器'
 if(x.progress===100)return '下载完成，等待整理'
 if(/pause|stop|暂停|停止/i.test(x.state))return '已暂停，可恢复'
 if(/check|校验/i.test(x.state))return '正在校验'
 if(/queue|排队/i.test(x.state))return '排队中'
 if(/meta|元数据/i.test(x.state))return '正在获取元数据'
 if(/stall|等待连接|无速度/i.test(x.state))return '暂无传输'
 if(x.speedBps===0)return x.idleSeconds>=30?'暂无传输':'等待传输'
 if(x.speedBps==null)return x.progress==null?'进度未知':'速度未上报'
 return '下载中'
}
export function downloads({members:f,spaces,m,e,env=process.env,downloadMount,volumeOnly,now=Date.now}){
 let submitting=false
 // Only count a continuous sequence of zero-rate observations from this
 // downloader. A missed poll or progress change breaks the sequence.
 let observations=new Map()
 function observe(tasks,time){
  const next=new Map()
  const rows=tasks.map(x=>{
   if(x.speedBps!==0||!x.client||!x.hash||taskStatus(x)!=='等待传输')return x
   const key=identity(x.client,x.hash),prev=observations.get(key)
   const continued=prev&&time>=prev.at&&time-prev.at<=9000&&prev.progress===x.progress&&prev.size===x.size
   const since=continued?prev.since:time
   if(next.size<512)next.set(key,{since,at:time,progress:x.progress,size:x.size})
   return {...x,idleSeconds:Math.floor((time-since)/1000)}
  })
  observations=next
  return rows
 }
 async function destinations(uid,req){
  const user=f.user(await f.db(),uid)
  const data=await spaces.list(user.id,new URLSearchParams())
  const mapped=targets(env)
  const visible=data.spaces.filter(x=>x.kind==='files'&&x.allowed.includes('upload')&&(Object.hasOwn(mapped,x.id)||
   downloadMount&&user.id==='owner'&&x.owner===user.id&&x.name==='影音下载'&&!x.shared))
  return Promise.all(visible.map(async x=>{
   try{
    const target=await downloadTarget(f,spaces,user,x.id,0,env,(source,u)=>mappedNasSpace(source,u,downloadMount,m),volumeOnly?.(req,user))
    const {available,disk,reserved,remaining,limit,allowance}=target
    return {id:x.id,name:x.name,available,disk,reserved,remaining,limit,allowance}
   }catch(err){
    if(!err.status)throw err
    return {id:x.id,name:x.name,reason:err.message}
   }
  }))
 }
 async function sources(item){
  if(item.type==='Series'){
   const episodes=await e.list('episodes','',item.id,1)
   return episodes.map(x=>identity(item.id,x.id))
  }
  return ((await e.detail(item.id)).sources||[]).map(x=>identity(item.id,x.id))
 }
 async function enqueue(uid,b,req){
  if(uid!=='owner')problem(403,'仅所有者可以使用站点下载')
  if(b.action&&b.action!=='download')problem(400,'下载操作无效')
  if(submitting)problem(409,'另一项申请正在提交，请核对队列')
  if(b.authorized!==true)problem(400,'请确认有权获取此内容')
  submitting=true
  try{
   const row=m.choice(b.choice)
   if(!row.size)problem(409,'此版本没有可核实的大小，请选择其他版本')
   const d=await f.db(),user=f.user(d,uid)
   const dest=await downloadTarget(f,spaces,user,b.space,row.size,env,(source,u)=>mappedNasSpace(source,u,downloadMount,m,row.type),volumeOnly?.(req,user))
   const [library,live]=await Promise.all([e.list('search',row.title,'',1),m.downloads(0)])
   const matches=library.filter(x=>nameMatch(x,row))
   if(matches.length&&b.anotherVersion!==true)problem(409,'媒体库已有同名作品，请确认需要再下载一个版本')
   if(live.clients?.length===0)problem(409,'MoviePilot 没有启用的下载器，请先检查连接')
   if(live.failed)problem(409,'部分下载器暂不可用，无法查重')
   const fingerprint=identity(row.title,row.release)
   if(live.tasks.some(x=>fold(x.title)===fold(row.release))||(d.imports||[]).some(x=>x.fingerprint===fingerprint&&x.pending&&x.time>Date.now()-86400000))problem(409,'已有相同任务，未重复提交')
   const previous=(await Promise.all(matches.map(sources))).flat()
   const record={id:randomUUID(),fingerprint,uid,time:Date.now(),name:row.title,type:row.type,year:row.year,size:row.size,space:dest.space,allowance:dest.allowance,pending:true,...(previous.length?{previous}:{})}
   await f.write(data=>{
    f.user(data,uid)
    data.imports=[record,...data.imports||[]].slice(0,200)
    f.log(data,uid,'media.submit',record.id)
   })
   try{
    const result=await m.change({action:'download',authorized:true,choice:b.choice},dest.path)
    await f.write(data=>{
     const target=data.imports.find(x=>x.id===record.id)
     if(target)target.hash=result.downloadId
     f.log(data,uid,'media.accepted',record.id)
    })
    return {ok:true,receipt:record.id,message:'MoviePilot 已接受，正在等待下载器报告进度。'}
   }catch(e){
    const rejected=[400,401,403,404,409,413,429].includes(e.status)
    await f.write(data=>{
     const item=data.imports.find(x=>x.id===record.id)
     if(!item)return
     if(rejected){item.rejected=true;item.pending=false}
     else item.uncertain=true
    })
    if(!rejected)problem(502,'暂时无法确认是否提交成功，请先查看下载队列，避免重复下载')
    throw e
   }
  }finally{submitting=false}
 }
 async function queue(uid){
  const d=await f.db(),user=f.user(d,uid)
  const hidden=user.hiddenDownloads||[]
  const snapshot=await m.downloads(1250).catch(err=>{observations.clear();throw err})
  const updatedAt=now()
  const live={...snapshot,updatedAt,tasks:observe(snapshot.tasks,updatedAt)}
  const receipts=(d.imports||[]).filter(r=>r.uid===uid).slice(0,16).map(r=>{
   const {id,name,time,ready,pending,rejected,uncertain}=r
   const job=jobFor(r,live)
   const status=ready?'已入库':rejected?'未接受，可重新选择版本':job?taskStatus(job):uncertain?'提交结果待核对':
    live.failed?'下载器暂不可用，稍后重新核对':Date.now()-time<45000?'已提交，等下载器报告进度':'队列中未找到，请核对整理记录'
   return {id,name,time,ready,pending,rejected,uncertain,status,taskIndex:!ready&&!rejected&&job?live.tasks.indexOf(job):undefined,progress:!ready&&!rejected?job?.progress:undefined}
  })
  return {...live,tasks:live.tasks.map(x=>({...x,status:taskStatus(x),hidden:hidden.includes(identity(x.client,x.hash))})),receipts}
 }
 async function hide(uid,b){
  if(typeof b.hide!=='boolean'||!(await m.downloads()).tasks.some(x=>x.hash===b.hash&&x.client===b.client))problem(409,'任务已变化，请刷新')
  return f.write(d=>{
   const u=f.user(d,uid),key=identity(b.client,b.hash)
   const next=(u.hiddenDownloads||[]).filter(x=>x!==key)
   if(b.hide)next.unshift(key)
   u.hiddenDownloads=next.slice(0,200)
   return {ok:true,message:b.hide?'已从个人列表隐藏。下载任务与文件保留。':'已恢复显示'}
  })
 }
 async function review(uid,b){
  const r=(await f.db()).imports?.find(x=>x.uid===uid&&x.id===b.id)
  if(!r)problem(404,'任务记录不可用')
  if(r.rejected)problem(409,'该任务未获接受，请重新选择版本')
  const [results,live]=await Promise.all([e.list('search',r.name,'',1),m.downloads(0)])
  const same=results.filter(x=>nameMatch(x,r))
  const job=jobFor(r,live)
  let ready,message
  if((!job||job.progress===100)&&same.length===1&&(await sources(same[0])).some(id=>!r.previous?.includes(id))){
   ready=same[0].id;message='媒体库已有可播放版本'
  }else{
   const history=job&&job.progress<100?[]:await m.transfers()
   const entry=history.find(x=>fold(x.title)===fold(r.name))
   message=job&&job.progress!==100?taskStatus(job)+(job.progress==null?'':' · '+job.progress.toFixed(1)+'%'):entry?.ok?'已整理，待媒体库识别':entry?'整理失败，请查看整理记录':job?.progress===100?'下载完成，等待整理':'暂未核实入库，请检查下载器与整理记录'
  }
  await f.write(d=>{
   const x=d.imports.find(x=>x.uid===uid&&x.id===b.id)
   if(x){x.ready=ready;x.pending=!ready;x.checked=Date.now()}
  })
  return {message,ready}
 }
 return {destinations,enqueue,queue,hide,review}
}
