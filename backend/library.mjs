import {randomUUID,createHash} from 'node:crypto'
import {mkdir,open,lstat,stat,realpath,statfs,unlink} from 'node:fs/promises'
import {join,relative,dirname} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {NasFiles,previewType,problem} from './files.mjs'
import {requireRight,can} from './family.mjs'
import {inspectPhoto} from './photos.mjs'
import {distance,editLabels,mergeAnalysis,needsIndex,photoFields,photoQuery} from './photo-index.mjs'

const chunk=4*1024**2
const deny=()=>problem(403,'无权访问该资源')
const invalid=()=>problem(400,'参数无效')
const filename=n=>{
 if(typeof n!=='string'||!n.trim()||/^(con|prn|aux|nul|com[0-9]|lpt[0-9]) *(?:\.|$)/i.test(n)||n.length>180||/[\\/:*?"<>|\x00-\x1f]/.test(n)||/[. ]$/.test(n)||/^\.domus-open-transfer-/i.test(n))invalid()
 return n
}
export function accessible(s,u,action='view'){
 if(!can(u,s.kind))return false
 if(action==='upload'&&!can(u,'upload'))return false
 if(s.owner===u.id)return true
 const grant=s.grants.find(g=>g.id===u.id)||(['admin','member','owner'].includes(u.role)&&s.grants.find(g=>g.id==='@family'))||s.grants.find(g=>g.id==='*')
 return !!grant?.permissions.includes('view')&&grant.permissions.includes(action)
}
function space(d,u,id,action){
 const s=d.spaces.find(x=>x.id===id)
 if(!s||!accessible(s,u,action))deny()
 return s
}
function item(d,s,id,deleted=false){
 const x=d.items.find(x=>x.space===s.id&&x.id===id&&!!x.deleted===deleted)
 if(!x)deny()
 return x
}
const usage=(d,id)=>[...d.items,...d.uploads].reduce((n,x)=>n+(x.owner===id?x.size:0),0)
function quota(d,u,n){if(usage(d,u.id)+n>u.quota)problem(413,'空间不足，回收站与未完成上传也占用额度')}
function unique(d,s,parent,name,skip,keep=false){
 const fold=n=>n.normalize('NFC').toLowerCase()
 const names=new Set()
 for(const list of [d.items,d.uploads])for(const x of list){
  if(x.space===s.id&&!x.deleted&&x.id!==skip&&x.parent===parent)names.add(fold(x.name))
 }
 if(!names.has(fold(name)))return name
 if(!keep)problem(409,'同一目录已有同名项目或传输，请保留两份或更名')
 const dot=name.lastIndexOf('.'),ext=dot>0?name.slice(dot):'',stem=name.slice(0,name.length-ext.length)
 for(let i=2;i<=names.size+2;i++){
  const suffix=' ('+i+')'+ext
  if(suffix.length>=180)problem(409,'文件扩展名过长，请缩短名称')
  const candidate=stem.slice(0,180-suffix.length).replace(/[\uD800-\uDBFF]$/,'')+suffix
  if(!names.has(fold(candidate)))return filename(candidate)
 }
 problem(409,'重名项目过多')
}
function checkVersion(row,version){
 if(version!==undefined&&version!==(row.version??0))problem(409,'其他人已更新此项目，请刷新后重试')
}
function touch(row){row.version=(row.version??0)+1;row.modified=new Date().toISOString()}
function tree(d,s){
 const dirs=d.items.filter(x=>x.space===s.id&&!x.deleted&&x.folder)
 const names=new Map(dirs.map(x=>[x.id,x]))
 return dirs.map(x=>{
  const parts=[x.name],path=[{id:x.id,name:x.name}]
  for(let y=names.get(x.parent);y&&parts.length<=48;y=names.get(y.parent)){
   parts.unshift(y.name);path.unshift({id:y.id,name:y.name})
  }
  return {id:x.id,parent:x.parent,name:parts.join('/'),path,folder:true}
 }).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}))
}
function folder(d,s,parent){
 if(parent&&!item(d,s,parent).folder)invalid()
 if(!parent&&parent!=='')invalid()
 let depth=0
 for(let p=parent;p;p=item(d,s,p).parent)if(++depth>=48)problem(400,'目录层级过深')
}
const base=(u,kind,name)=>({id:randomUUID(),owner:u.id,kind,name,grants:[]})
async function hash(file){
 const h=createHash('sha256')
 const handle=await open(file,'r')
 for await(const bytes of handle.createReadStream())h.update(bytes)
 return h.digest('hex')
}
export function library(f){
 const nas=new NasFiles(f.storage),locks=new Set()
 async function root(){
  await mkdir(f.storage,{recursive:true,mode:0o700})
  if(relative(f.storage,await realpath(f.storage)))deny()
  return nas.resolve('')
 }
 const path=async blob=>nas.resolve(blob,'file')
 async function capacity(d){
  const info=await statfs(f.storage).catch(e=>{if(e.code==='ENOENT')return statfs(dirname(f.storage));throw e})
  const bytes=info.bsize*info.bavail
  const pending=d.uploads.reduce((sum,x)=>sum+Math.max(0,x.size-x.offset),0)
  return {available:Math.max(0,bytes-pending),total:info.blocks*info.bsize}
 }
 const queued=new Set()
 let worker=Promise.resolve()
 function finishLater(x){
  if(queued.has(x.id))return
  queued.add(x.id)
  worker=worker.then(async()=>{
   const file=await path(x.blob)
   if((await stat(file)).size!==x.size)deny()
   const digest=await hash(file)
   await f.write(d=>{
    const u=f.user(d,x.owner),s=space(d,u,x.space,'upload')
    if(!d.uploads.some(a=>a.id===x.id&&a.processing))deny()
    quota(d,u,0);unique(d,s,x.parent,x.name,x.id)
    d.uploads=d.uploads.filter(a=>a.id!==x.id)
    const {stamp,original,offset,processing,failed,...row}=x
    d.items.push({...row,hash:digest})
    f.log(d,u.id,'verified',s.id)
   })
  }).catch(()=>f.write(d=>{
   const job=d.uploads.find(a=>a.id===x.id)
   if(job){job.failed=true;f.log(d,x.owner,'verification_failed',x.space)}
  })).catch(()=>{}).finally(()=>queued.delete(x.id))
 }
 const indexing=new Map()
 const signature=x=>createHash('sha256').update(JSON.stringify([x.space,x.id,x.blob,x.hash])).digest('hex')
 const incomplete=x=>needsIndex(x)&&x.indexIssue!=='format'&&x.indexIssue!=='size'
 function eligible(d,u,x){
  return x.owner===u.id&&!x.deleted&&!x.folder&&x.hash&&x.blob&&x.size<=48*1024**2&&
   d.spaces.some(s=>s.id===x.space&&s.kind==='photos'&&s.owner===u.id&&!s.grants.length&&accessible(s,u,'edit'))
 }
 const failures=new Map()
 function issue(e){
  return e.killed?'timeout':e.stderr==='Oversize'?'size':e.stderr==='Unsupported image'?'format':'unavailable'
 }
 async function verifySource(row){
  const original=await path(row.blob)
  if((await stat(original)).size!==row.size||await hash(original)!==row.hash){
   failures.set(row.id,'changed')
   throw Error('Original changed')
  }
  return original
 }
 // An approved deployment batch is committed by one family write. Any stale
 // grant, changed original or incomplete model leaves all old previews live.
 async function rebuild(uid,rows,pinned=false){
  const prepared=[]
  const valid=(data,actor,row)=>{
   const x=data.items.find(item=>item.id===row.id)
   return x&&eligible(data,actor,x)&&signature(x)===signature(row)&&
    (!pinned||x.version===row.version&&incomplete(x))?x:null
  }
  try{
   for(const row of rows){
    const d=await f.db(),current=valid(d,f.user(d,uid),row)
    if(!current)return false
    const original=await verifySource(current)
    const thumb=randomUUID(),grid=randomUUID()
    const meta=await inspectPhoto(original,join(f.storage,thumb),join(f.storage,grid))
    prepared.push({row,thumb,grid:meta.gridReady?grid:null,meta})
    delete meta.gridReady
    if(!meta.vision||!meta.analysisVersion||meta.ocrError&&(pinned||current.vision))throw Error('Incomplete photo analysis')
   }
   for(const {row} of prepared)await verifySource(row)
   const used=await f.write(data=>{
    const actor=f.user(data,uid)
    const targets=prepared.map(({row})=>valid(data,actor,row))
    if(targets.some(x=>!x))return null
    return prepared.map(({thumb,grid,meta},i)=>{
     const x=targets[i]
     // A shared copy may still reference the earlier thumbnail.
     const replace=!x.thumb||x.analysisVersion!==meta.analysisVersion
     if(replace&&x.thumb)x.priorThumb=x.thumb
     if(replace){
      x.thumb=thumb
      if(grid)x.grid=grid
      else delete x.grid
     }
     mergeAnalysis(x,meta)
     delete x.pendingPhoto
     x.version=(x.version??0)+1
     f.log(data,uid,'photo.index',x.id)
     return replace
    })
   })
   if(!used)return false
   prepared.forEach((entry,i)=>{entry.adopted=used[i]})
   return true
  }finally{
   for(const {thumb,grid,adopted} of prepared)if(!adopted)
    for(const id of grid?[thumb,grid]:[thumb])await unlink(join(f.storage,id)).catch(e=>{if(e.code!=='ENOENT')throw e})
  }
 }
 async function indexPhotos(uid,{space:spaceId,pins,id,version,atomic=false}={}){
  const d=await f.db(),u=f.user(d,uid)
  if(pins){
   if(uid!=='owner'||!Array.isArray(pins)||!pins.length||pins.length>50||pins.some(p=>typeof p!=='string'||!/^[a-f0-9]{64}$/.test(p))||id!==undefined)deny()
  }else{
   const s=space(d,u,spaceId,'edit')
   if(s.kind!=='photos'||s.owner!==uid||s.grants.length)deny()
   if(id!==undefined){
    const x=item(d,s,id)
    if(!eligible(d,u,x))deny()
    if(!Number.isSafeInteger(version))invalid()
    checkVersion(x,version)
   }
  }
  const todo=d.items.filter(x=>(pins?(x.indexError||x.vision)&&pins.includes(signature(x)):x.space===spaceId)&&
   (id===undefined?incomplete(x):x.id===id)&&eligible(d,u,x)&&!indexing.has(x.id)).slice(0,50)
  if(atomic){
   if(!pins||!todo.length||todo.length!==pins.length||new Set(pins).size!==pins.length)return {count:0,complete:Promise.resolve(0)}
   const complete=worker.then(()=>rebuild(uid,todo,true)).then(ok=>ok?todo.length:0).catch(()=>{
    console.warn('Private album batch was not committed')
    return 0
   }).finally(()=>{for(const x of todo)indexing.delete(x.id)})
   for(const x of todo){
    failures.delete(x.id)
    indexing.set(x.id,complete)
   }
   worker=complete.then(()=>undefined)
   return {count:todo.length,complete}
  }
  return enqueuePhotos(uid,todo)
 }
 function enqueuePhotos(uid,todo){
  const jobs=todo.map(row=>{
   failures.delete(row.id)
   const job=worker.then(()=>rebuild(uid,[row])).catch(err=>{
    if(!failures.has(row.id))failures.set(row.id,issue(err))
    console.warn('Photo index unavailable',err?.code==='ENOENT'?'source unavailable':'format, verification or runtime failure')
    return false
   }).then(async ok=>{
    if(!ok&&row.pendingPhoto&&failures.has(row.id)){
     await f.write(d=>{
      const x=d.items.find(y=>y.id===row.id),u=f.user(d,uid)
      if(!x?.pendingPhoto||!eligible(d,u,x)||signature(x)!==signature(row))return
      delete x.pendingPhoto
      x.indexError=true;x.indexIssue=failures.get(row.id)
      x.version=(x.version??0)+1
     }).catch(()=>console.warn('Photo failure status unavailable'))
    }
    if(failures.size>500)failures.delete(failures.keys().next().value)
    return ok
   }).finally(()=>indexing.delete(row.id))
   indexing.set(row.id,job)
   worker=job.then(()=>undefined)
   return job
  })
  return {count:jobs.length,complete:Promise.all(jobs).then(results=>results.filter(Boolean).length)}
 }
 async function list(id,p){
  let d=await f.db(),u=f.user(d,id)
  if(!d.spaces.some(s=>s.owner===id)&&can(u,'upload')&&(can(u,'files')||can(u,'photos'))){
   await f.write(data=>{
    if(data.spaces.some(s=>s.owner===id))return
    for(const [kind,name] of [['photos','私人相册'],['files','我的文件'],['files','影音下载']]){
     if(can(u,kind))data.spaces.push(base(u,kind,name))
    }
   })
   d=await f.db();u=f.user(d,id)
  }
  for(const x of d.uploads)if(x.owner===id&&x.processing&&!x.failed)finishLater(x)
  const spaces=d.spaces.filter(s=>accessible(s,u)).map(s=>({...s,version:s.version??0,shared:s.grants.length>0,publicFamily:s.grants.some(g=>['*','@family'].includes(g.id)),grants:s.owner===id?s.grants:[],allowed:['view','upload','edit','delete'].filter(a=>accessible(s,u,a))}))
  if(p.get('audio')==='1'){
   const ids=new Set(spaces.filter(s=>s.kind==='files').map(s=>s.id))
   return {audio:d.items.filter(x=>ids.has(x.space)&&!x.folder&&!x.deleted&&/\.(mp3|m4a|flac|wav|ogg)$/i.test(x.name)).slice(-100).map(({name,space,id})=>({name,space,id}))}
  }
  const queue=(d.downloads||[]).filter(a=>a.user===id&&spaces.some(s=>s.id===a.space)).flatMap(a=>{
   const x=d.items.find(i=>i.space===a.space&&i.id===a.id&&!i.deleted)
   return x?[{space:x.space,id:x.id,name:x.name}]:[]
  })
  const result={spaces,queue,used:usage(d,id),volume:id==='owner'?await capacity(d).catch(()=>null):null,items:[],uploads:[],tree:[]}
  if(!p.get('space'))return result
  const s=space(d,u,p.get('space')),trash=p.get('trash')==='1'
  const focus=p.get('item')
  const hit=focus&&!trash?d.items.find(x=>x.id===focus&&x.space===s.id&&!x.deleted):null
  const parent=hit?(hit.folder?hit.id:hit.parent):p.get('parent')||''
  result.focus=hit?.id;result.parent=parent
  if(trash&&!accessible(s,u,'delete'))deny()
  folder(d,s,parent)
  result.tree=tree(d,s)
  if(p.get('tree')==='1')return {items:result.tree}
  const q=(p.get('q')||'').toLowerCase().replace(/今年/g,String(new Date().getFullYear())).replace(/去年/g,String(new Date().getFullYear()-1)).replace(/^(请)?(帮我)?(找出|查找|找一下|搜索|找)/,'').replace(/的?(照片|图片|文件)$/,'').trim()
  const rows=d.items.filter(x=>x.space===s.id&&!!x.deleted===trash)
  const photos=s.kind==='photos'
  const match=photos&&p.get('q')?.trim()?photoQuery(p.get('q'),id):null
  const similar=p.get('similar'),scores=new Map()
  if(similar){
   if(!photos||trash||s.owner!==id||s.grants.length)deny()
   const ref=item(d,s,similar)
   if(!eligible(d,u,ref)||!ref.visualKey)deny()
   for(const x of rows)if(x.owner===id){
    const score=distance(ref,x)
    if(Number.isFinite(score))scores.set(x.id,score)
   }
   result.relatedTo=ref.name
  }
  if(photos&&!trash){
   const entries=rows.filter(x=>!x.folder)
   // A service restart may interrupt a new upload. Only resume explicitly
   // queued personal photos. Legacy records require manual selection or pins.
   const pending=entries.filter(x=>x.pendingPhoto&&!failures.has(x.id)&&!indexing.has(x.id)&&eligible(d,u,x))
   if(pending.length)enqueuePhotos(id,pending.slice(0,50))
   const tags=new Map()
   for(const x of entries)for(const tag of x.tags||[]){
    if(typeof tag!=='string'||!tag||tag.length>40||/^(?:JPEG|PNG|GIF|WEBP|BMP|HEIF|HEIC)$/.test(tag))continue
    tags.set(tag,(tags.get(tag)||0)+1)
   }
   const rank=tag=>/^(?:亮调|暗调|黑白|暖色|冷色|横图|竖图|方图)$/.test(tag)?2:/[\u4e00-\u9fa5]/.test(tag)?0:1
   result.photoIndex={total:entries.length,done:entries.filter(x=>x.vision).length,
    current:entries.filter(x=>!needsIndex(x)).length,
    readable:entries.filter(x=>x.owner===id&&x.ocr?.trim()).length,
    detected:entries.filter(x=>x.objects?.length).length,
    errors:entries.filter(x=>x.owner===id&&(x.indexError||x.ocrError||failures.has(x.id))).length,
    running:entries.filter(x=>indexing.has(x.id)).length,
    missing:entries.filter(x=>incomplete(x)&&eligible(d,u,x)&&!indexing.has(x.id)).length,
    tags:[...tags].sort(([a,n],[b,m])=>rank(a)-rank(b)||m-n).slice(0,10).map(([name])=>name)}
  }
  const counts=new Map()
  for(const x of rows)if(x.hash)counts.set(x.hash,(counts.get(x.hash)||0)+1)
  const recent=new Map((u.recent||[]).filter(x=>x.space===s.id).map(x=>[x.id,x.at]))
  const scope=p.get('scope')||''
  result.items=rows.filter(x=>{
   if(similar&&!scores.has(x.id))return false
   if(photos&&!trash&&scope==='有文字'&&(x.owner!==id||!x.ocr?.trim()))return false
   if(photos&&!trash&&scope==='有物体'&&!x.objects?.length)return false
   if(photos&&!trash&&scope==='待识别'&&(x.owner!==id||!needsIndex(x)&&!failures.has(x.id)))return false
   if(!trash&&scope==='最近'&&!recent.has(x.id))return false
   if(!trash&&scope==='收藏'&&!x.favorites?.includes(id))return false
   if(!trash&&scope==='重复'&&!(counts.get(x.hash)>1))return false
   if(match)return match(x)
   if(!q)return trash||['最近','收藏','重复'].includes(scope)||x.parent===parent
   return q.split(/\s+/).every(w=>[x.name,x.place,x.taken||x.date,x.ocr,...(x.tags||[])].join(' ').toLowerCase().includes(w))
  })
   .map(item=>{
    const {blob,hash,thumb,grid,...x}=item
    const row=photos?photoFields(x,id):x
    if(photos&&!trash&&eligible(d,u,item)){
     row.canIndex=true
     row.similar=!!x.visualKey
     row.indexing=indexing.has(x.id)
     row.retryIssue=failures.get(x.id)
    }
    return {...row,version:x.version??0,opened:recent.get(x.id),thumb:!!thumb,duplicate:counts.get(hash)>1,favorite:!!x.favorites?.includes(id),favorites:undefined}
   })
   .sort((a,b)=>(similar?scores.get(a.id)-scores.get(b.id):0)||Number(b.folder)-Number(a.folder)||String(b.taken||b.date).localeCompare(String(a.taken||a.date)))
  result.uploads=d.uploads.filter(x=>x.owner===id&&x.space===s.id).map(({id,name,parent,size,offset,processing,failed})=>({id,name,parent,size,offset,processing,failed}))
  return result
 }
 async function edit(id,b){
  if(b?.action==='reindex'){
   const {count}=await indexPhotos(id,{space:b.space,id:b.id,version:b.version})
   return {ok:true,message:count?'正在本地识别 '+count+' 张照片，原图会保留。':'没有待补建的索引。'}
  }
  if(b?.action==='cancel'){
   const key=b.id
   if(locks.has(key)||queued.has(key))problem(409,'正在提交分片或校验，请稍后再取消')
   locks.add(key)
   try{
    const blob=await f.write(d=>{
     const u=f.user(d,id),s=space(d,u,b.space)
     const x=d.uploads.find(a=>a.id===key&&a.owner===id&&a.space===s.id)
     if(!x||d.items.some(r=>r.blob===x.blob)||!/^[-a-f0-9]{36}$/.test(x.blob))deny()
     d.uploads=d.uploads.filter(a=>a.id!==key)
     f.log(d,id,'cancel_upload',s.id)
     return x.blob
    })
    try{await unlink(await path(blob))}catch(e){
     if(e.code!=='ENOENT')return {ok:true,message:'传输已取消，临时分片仍需管理员核查'}
    }
    return {ok:true}
   }finally{locks.delete(key)}
  }
  return f.write(async d=>{
   const u=f.user(d,id),action=b?.action
   if(action==='create'){
    if(!['photos','files'].includes(b.kind))invalid()
    requireRight(u,b.kind);requireRight(u,'upload')
    const s=base(u,b.kind,filename(b.name))
    d.spaces.push(s);f.log(d,id,'create',s.id)
    return {id:s.id}
   }
   const s=space(d,u,b?.space)
   if(action==='grant'){
    if(s.owner!==id)deny()
    requireRight(u,'share')
    checkVersion(s,b.revision)
    if(!['*','@family'].includes(b.to)&&!d.users.some(x=>x.id===b.to&&!x.disabled&&x.id!==id))invalid()
    if(!Array.isArray(b.permissions)||b.permissions.some(x=>!['view','upload','edit','delete'].includes(x)))invalid()
    s.grants=s.grants.filter(x=>x.id!==b.to)
    if(b.permissions.length)s.grants.push({id:b.to,permissions:b.permissions})
    touch(s)
    f.log(d,id,action,s.id)
    return {ok:true}
   }
   if(action==='begin'||action==='mkdir'){
    space(d,u,s.id,'upload')
    const original=filename(b.name),parent=b.parent??''
    folder(d,s,parent)
    if(action==='begin'){
     if(!Number.isSafeInteger(b.size)||b.size<0||typeof b.stamp!=='string'||b.stamp.length>128)invalid()
     const pending=d.uploads.find(a=>a.space===s.id&&a.parent===parent&&a.owner===id&&(a.original??a.name)===original&&a.size===b.size&&a.stamp===b.stamp)
     if(pending?.processing)problem(409,'此文件已在后台任务中')
     if(pending)return {id:pending.id,name:pending.name,offset:pending.offset,chunk}
    }
    const name=unique(d,s,parent,original,null,b.keepBoth===true)
    const x={id:randomUUID(),owner:id,space:s.id,name,parent,date:new Date().toISOString(),size:0,folder:action==='mkdir'}
    if(x.folder){
     if(s.kind!=='files')invalid()
     d.items.push(x)
    }else{
     if(s.kind==='photos'&&!previewType(name)?.startsWith('image/'))problem(415,'请选择照片')
     quota(d,u,b.size)
     const disk=await capacity(d).catch(()=>null)
     if(!disk)problem(503,'无法核对存储空间，请检查挂载后重试')
     if(b.size>disk.available)problem(507,'当前卷剩余空间不足，已为其他传输预留容量')
     Object.assign(x,{size:b.size,original,stamp:b.stamp,offset:0,blob:randomUUID()})
     d.uploads.push(x)
    }
    f.log(d,id,action,s.id)
    return {id:x.id,name:x.name,offset:0,chunk}
   }
   if(action==='retry'){
    const job=d.uploads.find(a=>a.id===b.id&&a.space===s.id&&a.owner===id&&a.processing)
    if(!job||!job.failed||!accessible(s,u,'upload'))deny()
    job.failed=false
    return {ok:true}
   }
   if(action==='familyPhotos'){
    requireRight(u,'share')
    const dest=space(d,u,b.dest,'upload')
    if(s.owner!==id||s.kind!=='photos'||dest.kind!=='photos'||s.id===dest.id||!dest.grants.some(g=>g.id==='@family'&&g.permissions.includes('view'))||dest.grants.some(g=>g.id!=='@family'&&g.permissions.includes('view')))deny()
    checkVersion(dest,b.destVersion)
    if(!Array.isArray(b.ids)||!b.ids.length||b.ids.length>30||!Number.isSafeInteger(b.destVersion))invalid()
    const added=[]
    for(const key of new Set(b.ids)){
     const x=item(d,s,key)
     if(x.folder||x.owner!==id||!x.hash||!Number.isSafeInteger(b.versions?.[key]))deny()
     checkVersion(x,b.versions[key])
     if(d.items.some(y=>y.space===dest.id&&!y.deleted&&y.hash===x.hash))continue
     quota(d,u,x.size)
     const name=unique(d,dest,'',x.name,null,true)
     const row={id:randomUUID(),owner:id,space:dest.id,name,parent:'',date:new Date().toISOString(),size:x.size,
      folder:false,blob:x.blob,thumb:x.thumb,grid:x.grid,hash:x.hash,version:0}
     d.items.push(row);added.push(row.id)
    }
    f.log(d,id,'assistant.share',dest.id)
    return {added,undo:accessible(dest,u,'delete')}
   }
   if(action==='queue'){
    const x=item(d,s,b.id)
    if(x.folder)invalid()
    d.downloads??=[]
    d.downloads=d.downloads.filter(a=>a.user!==id||a.id!==x.id)
    if(b.include===true)d.downloads.unshift({user:id,space:s.id,id:x.id})
    f.log(d,id,'queue',s.id)
    return {ok:true}
   }
   if(action==='favorite'){
    const x=item(d,s,b.id)
    x.favorites=x.favorites?.includes(id)?x.favorites.filter(a=>a!==id):[...(x.favorites||[]),id]
    return {ok:true}
   }
   if(action==='edit'){
    space(d,u,s.id,'edit')
    const x=item(d,s,b.id)
    checkVersion(x,b.version)
    if(b.name!==undefined){
     const name=filename(b.name)
     if(!x.folder&&name.split('.').at(-1)!==x.name.split('.').at(-1))invalid()
     x.name=unique(d,s,x.parent,name,x.id,b.keepBoth===true)
    }
    if(b.taken!==undefined){
     if(typeof b.taken!=='string'||!/^\d{4}-\d\d-\d\d$/.test(b.taken)||!Number.isFinite(Date.parse(b.taken))||new Date(b.taken).toISOString().slice(0,10)!==b.taken)invalid()
     if(x.taken?.slice(0,10)!==b.taken)x.taken=b.taken
    }
    touch(x)
    if(typeof b.place==='string')x.place=b.place.slice(0,100)
    if(b.tags!==undefined){
     if(s.kind==='photos')editLabels(x,b.tags)
     else if(Array.isArray(b.tags))x.tags=b.tags.filter(x=>typeof x==='string').slice(0,32).map(t=>t.slice(0,50))
    }
    if(b.ocr!==undefined){
     if(s.kind!=='photos'||x.folder||x.owner!==id||!Number.isSafeInteger(b.version))deny()
     if(typeof b.ocr!=='string'||b.ocr.length>2000||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(b.ocr))invalid()
     x.ocr=b.ocr.trim();x.ocrEdited=true;delete x.ocrPartial;delete x.ocrBoxes
    }
    f.log(d,id,action,s.id);return {ok:true}
   }
   if(!['trash','restore','copy','move'].includes(action)||!Array.isArray(b.ids)||!b.ids.length||b.ids.length>200)invalid()
   const transfer=['copy','move'].includes(action)
   if(action!=='copy')space(d,u,s.id,action==='move'?'edit':'delete')
   const dest=transfer?space(d,u,b.dest,'upload'):s
   if(transfer&&s.kind!==dest.kind)invalid()
   if(transfer&&dest.id!==s.id&&(s.owner!==id||action==='move'&&!accessible(s,u,'delete')))deny()
   for(const key of new Set(b.ids)){
    const x=item(d,s,key,action==='restore')
    checkVersion(x,b.versions?.[key])
    if(x.folder&&(d.items.some(y=>y.parent===key)||d.uploads.some(y=>y.parent===key)))problem(409,'请先处理目录内的项目')
    if(action==='trash'){x.deleted=Date.now();touch(x);continue}
    const parent=transfer?b.parent??'':x.parent
    if(parent===key)invalid()
    folder(d,dest,parent)
    const name=unique(d,dest,parent,x.name,action==='move'?key:null,b.keepBoth===true)
    if(action==='copy'){
     quota(d,u,x.size)
     const original=s.kind==='photos'&&x.owner!==id?photoFields(x,id):x
     d.items.push({...original,id:randomUUID(),name,owner:id,space:dest.id,parent,favorites:[],version:0,modified:new Date().toISOString()})
    }else{
     x.name=name;touch(x)
     if(action==='restore')delete x.deleted
     if(action==='move'){x.parent=parent;x.space=dest.id}
    }
   }
   f.log(d,id,action,s.id)
   return {ok:true}
  })
 }
 async function upload(id,p,req){
  const key=p.get('id'),offset=Number(p.get('offset'))
  const read=d=>{
   const u=f.user(d,id),x=d.uploads.find(x=>x.id===key&&x.owner===id)
   if(!x)deny()
   const s=space(d,u,x.space,'upload')
   if(x.processing||x.offset!==offset)problem(409,'分片位置已改变，请重新选择原文件')
   quota(d,u,0)
   return {x,s}
  }
  if(locks.has(key))problem(409,'上传正在进行')
  locks.add(key)
  try{
   const {x,s}=read(await f.db()),n=Number(req.headers['content-length'])
   if(!Number.isSafeInteger(n)||n!==Math.min(chunk,x.size-offset))invalid()
   const bytes=[]
   let size=0
   for await(const b of req){size+=b.length;if(size>n)invalid();bytes.push(b)}
   if(size!==n||!req.complete)invalid()
   const file=join(await root(),x.blob)
   const existing=await lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e})
   if(existing){await path(x.blob);if(existing.size<offset||existing.size>offset+n)deny()}
   else if(offset)deny()
   const h=await open(file,existing?'r+':'wx',0o600)
   try{
    const data=Buffer.concat(bytes)
    let i=0
    while(i<n)i+=(await h.write(data,i,n-i,offset+i)).bytesWritten
    await h.sync()
   }finally{await h.close()}
   const end=offset+n,meta={}
   if(end===x.size&&x.size>=4*chunk&&s.kind==='files'){
    const job=await f.write(d=>{
     const {x}=read(d)
     x.offset=end;x.processing=true
     return x
    })
    finishLater(job)
    return {offset:end,done:false,processing:true}
   }
   if(end===x.size){
    meta.hash=await hash(await path(x.blob))
    if(s.kind==='photos'&&p.get('defer')==='1'&&x.size<=48*1024**2&&s.owner===id&&!s.grants.length){
     meta.pendingPhoto=true
    }else if(s.kind==='photos'){
     const thumb=randomUUID(),grid=randomUUID()
     try{
      const analysis=await inspectPhoto(file,join(f.storage,thumb),join(f.storage,grid))
      if(analysis.gridReady)meta.grid=grid
      delete analysis.gridReady
      mergeAnalysis(meta,analysis);meta.thumb=thumb
     }catch(e){meta.indexError=true;meta.indexIssue=issue(e)}
    }
   }
   let queuedPhoto
   const result=await f.write(d=>{
    const {x,s}=read(d)
    x.offset=end
    if(end===x.size){
     unique(d,s,x.parent,x.name,key)
     d.uploads=d.uploads.filter(y=>y.id!==key)
     delete x.stamp;delete x.offset;delete x.original
     const row={...x,...meta}
     if(row.pendingPhoto){
      if(!eligible(d,f.user(d,id),row))problem(409,'相册权限已变更，请重新上传最后一段')
      queuedPhoto=row
     }
     d.items.push(row)
     f.log(d,id,'upload',s.id)
    }
    return {offset:end,done:end===x.size,...(queuedPhoto?{indexing:true}:{})}
   })
   if(queuedPhoto&&!indexing.has(queuedPhoto.id))enqueuePhotos(id,[queuedPhoto])
   return result
  }finally{locks.delete(key)}
 }
 async function send(id,p,req,res){
  const d=await f.db(),u=f.user(d,id),s=space(d,u,p.get('space')),x=item(d,s,p.get('id'))
  if(x.folder)invalid()
  const mode=p.get('mode'),thumb=mode==='tile'?(x.grid||x.thumb):mode==='thumb'&&x.thumb
  const mime=thumb?'image/jpeg':previewType(x.name)||({mp4:'video/mp4',webm:'video/webm',mp3:'audio/mpeg',m4a:'audio/mp4',ogg:'audio/ogg',flac:'audio/flac',wav:'audio/wav',pdf:'application/pdf'})[x.name.split('.').at(-1).toLowerCase()]
  const inline=mode==='preview'||mode==='thumb'||mode==='tile'
  if((mode==='thumb'||mode==='tile')&&!mime?.startsWith('image/'))problem(415,'没有可用的图像缩略图')
  if(inline&&typeof mime!=='string')problem(415,'不支持预览')
  const location=await path(thumb||x.blob)
  const size=(await stat(location)).size
  let start=0,end=size-1
  const range=req.headers.range
  if(range){
   const m=/^bytes=(\d*)-(\d*)$/.exec(range)
   if(!m||(!m[1]&&!m[2]))problem(416,'范围无效')
   start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]))
   if(m[1]&&m[2])end=Math.min(end,Number(m[2]))
   if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end){
    res.setHeader('Content-Range','bytes */'+size)
    problem(416,'范围无效')
   }
  }
  if(!inline||mime?.startsWith('video/')&&start===0)await f.write(data=>{
   f.remember(data,id,inline?'观看':'下载',x.name);f.log(data,id,inline?'play':'download',s.id)
  })
  const handle=await open(location,'r')
  try{
   const info=await handle.stat()
   if(info.nlink!==1||!info.isFile()||info.size!==size)deny()
   res.writeHead(range?206:200,{'Content-Type':inline?mime:'application/octet-stream','Accept-Ranges':'bytes',
    'Content-Disposition':(inline?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(x.name),
    'Content-Length':end-start+1,...(range?{'Content-Range':'bytes '+start+'-'+end+'/'+size}:{}),'Content-Security-Policy':"default-src 'none'; sandbox"})
   if(size)await pipeline(handle.createReadStream({start,end,autoClose:false}),res)
   else res.end()
  }finally{await handle.close()}
 }
 return {list,edit,upload,send,indexPhotos}
}
