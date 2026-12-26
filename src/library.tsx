import {useEffect,useRef,useState} from 'react'
import type {Family} from './family'
import {api} from './files'

type Space={id:string,owner:string,kind:string,name:string,allowed:string[],grants:{id:string,permissions:string[]}[]}
type Row={id:string,name:string,folder:boolean,thumb?:boolean,place?:string,taken?:string,date:string,size:number,tags?:string[],ocr?:string,favorite?:boolean,duplicate?:boolean,indexError?:boolean,confidence?:number,vision?:boolean,ocrError?:boolean}
type Listing={queue:{space:string,id:string,name:string}[],spaces:Space[],items:Row[],used:number,uploads:{id:string,name:string,offset:number,size:number,processing?:boolean,failed?:boolean}[]}
const mb=(n:number)=>(n/1048576).toFixed(2)+' MiB'
const rights:Record<string,string>={view:'查看',upload:'上传',edit:'编辑',delete:'移入回收站及恢复'}
const post=async(body:object)=>(await api('spaces',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json()
function put(url:string,body:Blob,progress:(n:number)=>void){
 return new Promise<void>((resolve,reject)=>{
  const req=new XMLHttpRequest()
  req.open('PUT',url);req.setRequestHeader('X-Domus-Open','1')
  req.upload.onprogress=e=>progress(e.loaded)
  req.onerror=()=>reject(Error('网络中断，请重新选择原文件续传'))
  req.onload=()=>{
   if(req.status===401)window.dispatchEvent(new Event('expired'))
   if(req.status===200)resolve()
   else reject(Error(req.response?.error||'上传失败，请重新选择原文件'))
  }
  req.responseType='json'
  req.send(body)
 })
}
export function Library({family,kind}:{family:Family,kind:string}){
 const photos=kind==='photos'
 const [data,set]=useState<Listing>(),[space,choose]=useState(''),[path,go]=useState<Row[]>([]),[q,search]=useState(''),[trash,bin]=useState(false)
 const [ids,mark]=useState<string[]>([]),[rev,reload]=useState(0),[msg,note]=useState(''),[busy,lock]=useState(false),[only,filter]=useState('全部'),[dest,to]=useState(''),[parentTarget,targetFolder]=useState(''),[folders,options]=useState<Row[]>([])
 const [preview,show]=useState<Row>(),[grantTo,recipient]=useState('*'),[group,groupBy]=useState('日期')
 const scope=useRef(0)
 const parent=path.at(-1)?.id||''
 const spaces=data?.spaces.filter(s=>s.kind===kind)||[],s=spaces.find(x=>x.id===space)
 const can=(a:string)=>s?.allowed.includes(a)
 const working=data?.uploads.some(x=>x.processing&&!x.failed)
 useEffect(()=>{
  if(!working)return
  const t=setTimeout(()=>reload(x=>x+1),2000)
  return()=>clearTimeout(t)
 },[working,rev,data])
 const label=(id:string)=>family.members.find(x=>x.id===id)?.name||'已停用账号'
 const moveTo=(id:string)=>{choose(id);go([]);search('');mark([]);bin(false);show(undefined);filter('全部');set(undefined);note('');to('');recipient('*')}
 useEffect(()=>{
  const tag=++scope.current,ctl=new AbortController()
  const timer=setTimeout(async()=>{
   try{
    const r:Listing=await (await api('spaces?'+new URLSearchParams({space,parent,q,trash:trash?'1':'0'}),{signal:ctl.signal})).json()
    if(scope.current!==tag)return
    const first=r.spaces.find(x=>x.kind===kind)
    if(!space&&first){choose(first.id);return}
    set(r);mark([])
   }catch(e){if(!ctl.signal.aborted){set(undefined);note((e as Error).message)}}
  },q?250:0)
  return()=>{clearTimeout(timer);ctl.abort()}
 },[space,parent,q,trash,rev,kind])
 useEffect(()=>{
  options([]);targetFolder('')
  if(!dest||photos)return
  const c=new AbortController()
  api('spaces?tree=1&space='+dest,{signal:c.signal}).then(r=>r.json()).then(r=>options(r.items.filter((x:Row)=>x.folder))).catch(()=>{})
  return()=>c.abort()
 },[dest,rev,photos])
 async function change(action:string,fields:object={}){
  lock(true);note('')
  try{
   const r=await post({action,space,ids,parent,...fields})
   if(action==='create')moveTo(r.id)
   note('已保存');reload(x=>x+1)
  }catch(e){note((e as Error).message)}finally{lock(false)}
 }
 async function upload(files:File[]){
  lock(true)
  try{
   for(const [i,file] of files.entries()){
    let stamp=String(file.lastModified)
    if(globalThis.crypto?.subtle){
     const sample=await new Blob([file.slice(0,65536),file.slice(-65536)]).arrayBuffer()
     stamp+='-'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',sample))).map(n=>n.toString(16).padStart(2,'0')).join('')
    }
    const {id,offset,chunk}=await post({action:'begin',space,parent,name:file.name,size:file.size,stamp})
    let start=offset
    do{
     const end=Math.min(start+chunk,file.size)
     const part=file.slice(start,end)
     await put('/api/spaces/upload?'+new URLSearchParams({id,offset:String(start)}),part,n=>note((i+1)+'/'+files.length+' · '+file.name+' · '+Math.floor(100*(start+n)/Math.max(file.size,1))+'%'))
     start=end
    }while(start<file.size)
   }
   note('已传输 '+files.length+' 个文件，大文件校验后显示')
  }catch(e){note((e as Error).message)}finally{lock(false);reload(x=>x+1)}
 }
 const content=(x:Row,mode:string)=>'/api/spaces/content?'+new URLSearchParams({space,id:x.id,mode})
 const rows=(data?.items||[]).filter(x=>only==='全部'||(only==='收藏'?x.favorite:x.duplicate))
 const groups=new Map<string,Row[]>()
 for(const x of rows){
  const k=!photos?'内容':group==='日期'?(x.taken||x.date).slice(0,10):x.place||'未标注地点'
  if(!groups.has(k))groups.set(k,[])
  groups.get(k)!.push(x)
 }
 const grant=s?.grants.find(g=>g.id===grantTo)
 const mine=s?.owner===family.me.id
 return <section>
 <div className="hhBar"><strong>{photos?'智能相册':'文件空间'} · 已用 {mb(data?.used||0)} / {mb(family.me.quota)}</strong>
 <button disabled={busy} onClick={()=>{moveTo('');reload(x=>x+1)}}>刷新</button></div>
 <div className="hhBar">{spaces.map(x=><button disabled={busy} key={x.id} aria-pressed={space===x.id} onClick={()=>moveTo(x.id)}>{x.name} · {x.owner===family.me.id?'我的':label(x.owner)}{x.grants.some(g=>g.id==='*')?' · 家庭':''}</button>)}
 {family.permissions.includes('upload')&&<button disabled={busy} onClick={()=>{const name=prompt(photos?'新相册名称':'新文件空间名称');if(name)change('create',{kind,name})}}>＋ 新建{photos?'相册':'空间'}</button>}</div>
 {!!data?.queue.length&&<details><summary>我的下载队列 · {data.queue.length}</summary>
 {data.queue.map(x=><div className="hhBar" key={x.id}><a href={'/api/spaces/content?mode=download&space='+x.space+'&id='+x.id}>{x.name} ↓</a>
 <button disabled={busy} onClick={()=>change('queue',{space:x.space,id:x.id,include:false})}>移出队列</button></div>)}</details>}
 {msg&&<p role="status">{msg}</p>}
 {!s&&data&&!spaces.length&&<p>暂无可访问的空间。</p>}
 {s&&<>
 {mine&&family.permissions.includes('share')&&<details><summary>共享设置 · {s.grants.length} 项授权</summary>
 <p>授权范围包括此空间内现有和以后新增的内容。指定用户授权优先于家庭授权。</p>
 <select aria-label="共享对象" value={grantTo} onChange={e=>recipient(e.target.value)}><option value="*">所有家庭账号（含访客）</option>{family.members.filter(x=>x.id!==family.me.id).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>
 <form key={grantTo+rev+space} onSubmit={e=>{e.preventDefault();const permissions=['view',...new FormData(e.currentTarget).getAll('perm')];if(confirm('确认共享整个「'+s.name+'」给'+(grantTo==='*'?'所有账号（含访客）':label(grantTo))+'？'))change('grant',{to:grantTo,permissions})}}>
 <b>查看与下载</b>{Object.entries(rights).slice(1).map(([k,v])=><label key={k}><input type="checkbox" name="perm" value={k} defaultChecked={grant?.permissions.includes(k)}/>{v}</label>)}
 <button disabled={busy}>保存授权</button>{grant&&<button type="button" disabled={busy} onClick={()=>change('grant',{to:grantTo,permissions:[]})}>撤销此授权</button>}</form>
 {s.grants.map(g=><p key={g.id}>{g.id==='*'?'家庭公开':label(g.id)} · {g.permissions.map(p=>rights[p]).join('、')}</p>)}</details>}
 <div className="hhBar">
 <input type="search" value={q} placeholder={photos?'搜索地点、文字、场景或标签':'搜索整个空间'} onChange={e=>{search(e.target.value);mark([])}}/>
 {photos&&<><select aria-label="筛选" value={only} onChange={e=>{filter(e.target.value);mark([])}}>{['全部','收藏','重复'].map(x=><option key={x}>{x}</option>)}</select><select aria-label="分组" value={group} onChange={e=>groupBy(e.target.value)}><option>日期</option><option>地点</option></select></>}
 {can('delete')&&<button disabled={busy} onClick={()=>{bin(!trash);go([]);search('');filter('全部');mark([])}}>{trash?'返回空间':'回收站'}</button>}</div>
 {!trash&&<div className="hhBar">
 {!photos&&<><button onClick={()=>{go([]);search('')}}>根目录</button>{path.map((x,i)=><button key={x.id} onClick={()=>{go(path.slice(0,i+1));search('')}}>{x.name}</button>)}</>}
 {can('upload')&&<>
 {!photos&&<button disabled={busy} onClick={()=>{const name=prompt('目录名');if(name)change('mkdir',{name})}}>新建目录</button>}
 <label>上传 / 续传<input type="file" multiple accept={photos?'image/jpeg,image/png,image/webp,image/gif':undefined} disabled={busy} onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';if(files.length)upload(files)}}/></label></>}</div>}
 {data?.uploads.map(x=><p key={x.id}>{x.name} · {mb(x.offset)} / {mb(x.size)} · {x.failed?<button onClick={()=>change('retry',{id:x.id})}>校验失败，重试</button>:x.processing?'后台校验中':'重新选择同一文件续传'}</p>)}
 {rows.length>0&&<div className="hhBar">
 <button onClick={()=>mark(ids.length?[]:rows.slice(0,200).map(x=>x.id))}>{ids.length?'取消选择 '+ids.length:'选择前 200 项'}</button>
 {!!ids.length&&can('delete')&&<button disabled={busy} onClick={()=>{if(confirm((trash?'恢复':'移入回收站')+' '+ids.length+' 项？'))change(trash?'restore':'trash')}}>{trash?'恢复':'移入回收站'}</button>}
 {!!ids.length&&!trash&&<><select aria-label="目标空间" value={dest} onChange={e=>to(e.target.value)}><option value="">选择目标空间</option>{spaces.filter(x=>x.allowed.includes('upload')&&(mine||x.id===space)).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>
 {!photos&&dest&&<select aria-label="目标目录" value={parentTarget} onChange={e=>targetFolder(e.target.value)}><option value="">根目录</option>{folders.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>}
 {dest&&['copy',...(can('edit')?['move']:[])].map(action=><button key={action} disabled={busy} onClick={()=>{if(dest===space||confirm('目标空间的成员将能看到所选内容，确认继续？'))change(action,{dest,parent:parentTarget})}}>{action==='copy'?'复制':'移动'}</button>)}</>}
 </div>}
 {!rows.length&&<p>{trash?'回收站为空':'暂无匹配内容'}</p>}
 {Array.from(groups,([key,items])=><div key={key}><h3>{key}</h3><div className={photos?'photoShelf':''}>{items.map(x=><article className="hhItem" key={x.id}>
 {!trash&&photos&&<button className="hhCover" onClick={()=>show(x)}><img loading="lazy" alt={x.name} src={content(x,'thumb')}/></button>}
 <label><input type="checkbox" checked={ids.includes(x.id)} onChange={e=>mark(e.target.checked?[...ids,x.id]:ids.filter(i=>i!==x.id))}/>{x.name}</label>
 <small>{x.folder?'目录':mb(x.size)} {x.duplicate?' · 重复':''} {x.place} {x.tags?.join(' · ')}</small>
 {x.indexError&&<small>图像索引未生成</small>}
 {!trash&&<div className="hhBar">
 {x.folder?<button onClick={()=>{go([...path,x]);search('')}}>打开</button>:<>
 {!photos&&<button onClick={()=>show(x)}>预览</button>}
 <a href={content(x,'download')}>下载</a>
 {!photos&&<button onClick={()=>change('queue',{id:x.id,include:true})}>加入队列</button>}
 {photos&&<button aria-label="收藏" onClick={()=>change('favorite',{id:x.id})}>{x.favorite?'★':'☆'}</button>}</>}
 {can('edit')&&<button onClick={()=>{
  if(!photos){const name=prompt('修改名称',x.name);if(name)change('edit',{id:x.id,name});return}
  const place=prompt('地点',x.place||'')
  if(place===null)return
  const tags=prompt('标签，用逗号分隔',x.tags?.join(',')||'')
  if(tags!==null)change('edit',{id:x.id,place,tags:tags.split(/[,，]/).map(t=>t.trim()).filter(Boolean)})
 }}>编辑</button>}
 </div>}</article>)}</div></div>)}
 {preview&&<div role="dialog" aria-label="预览" className="hhOverlay"><section><button onClick={()=>show(undefined)}>关闭</button><p>{preview.name}</p>
 {/\.(mp4|webm|mp3)$/i.test(preview.name)?<video controls playsInline src={content(preview,'preview')}/>: /\.(jpg|jpeg|webp|gif|png)$/i.test(preview.name)?<img alt={preview.name} src={content(preview,'preview')}/>:<a href={content(preview,'preview')} target="_blank" rel="noreferrer">打开文本预览</a>}
 {photos&&<p>文字 · {preview.ocr||'未识别'}　场景与物体 · {preview.vision?((preview.tags?.slice(2).join('、')||'无高置信度标签')+(preview.confidence!=null?' · '+Math.round(preview.confidence*100)+'%':'')):'模型未启用或不可用'}</p>}</section></div>}
 </>}</section>
}
