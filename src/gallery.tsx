import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ChevronLeft,ChevronRight,Download,Folder,Heart,Images,Plus,RefreshCw,Search,Upload,X} from 'lucide-react'
import {api,demo} from './client'
import {scenes} from './scenes'
import './gallery.css'

type Album={id:string;name:string;count:number}
type Photo={name:string;path:string;size:number;modified:number;tags:string[]}
type Result={photos:Photo[];albums:Album[];folders:{name:string;path:string}[];skipped:number}
const url=(action:string,path:string)=>'nas/'+action+'?'+new URLSearchParams({path})
const edit=async(body:object)=>(await api('albums',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json()
const label=(time:number)=>new Date(time).toLocaleDateString('zh-CN',{year:'numeric',month:'short',day:'numeric'})
function Picture({photo}:{photo:Photo}){
 const [failed,fail]=useState(false)
 if(demo)return <img className="scenery" decoding="async" src={scenes[Number(photo.path)-1]} alt={photo.name}/>
 return failed||photo.size>16777216?<span className="imageFallback"><Images/>{failed?'预览失败':'超过预览上限'}</span>:
 <img loading="lazy" decoding="async" alt={photo.name} src={'/api/'+url('preview',photo.path)+'&v='+photo.modified} onError={()=>fail(true)}/>
}

export function Gallery(){
 const [folder,go]=useState(''),[album,select]=useState(''),[query,search]=useState('')
 const [rev,reload]=useState(0),[result,set]=useState<Result>(),[busy,work]=useState(''),[note,notify]=useState(''),[err,fail]=useState('')
 const [current,focus]=useState(''),[limit,more]=useState(60),[drag,over]=useState(false)
 const picker=useRef<HTMLInputElement>(null),create=useRef<HTMLDialogElement>(null),viewer=useRef<HTMLDialogElement>(null)
 const albums=result?.albums??[],photos=(result?.photos??[]).filter(p=>p.name.toLowerCase().includes(query.trim().toLowerCase()))
 const index=photos.findIndex(p=>p.path===current),photo=photos[index]
 const albumName=albums.find(a=>a.id===album)?.name
 const parent=folder.split('/').slice(0,-1).join('/')
 const move=(delta:number)=>focus(photos[(index+photos.length+delta)%photos.length].path)
 useEffect(()=>{
  const controller=new AbortController()
  api('albums?'+new URLSearchParams({path:folder,album}),{signal:controller.signal}).then(r=>r.json()).then(d=>{
   if(!controller.signal.aborted)set(d)
  }).catch(e=>{if(!controller.signal.aborted)fail(e.message)})
  return ()=>controller.abort()
 },[folder,album,rev])
 useEffect(()=>{
  if(photo)viewer.current?.showModal()
  else viewer.current?.close()
 },[!!photo])
 function visit(path:string,id=''){
  if(busy)return
  go(path);select(id);search('');fail('');notify('');focus('');more(60);set(undefined);reload(n=>n+1)
 }
 async function upload(files:FileList|null){
  if(demo){fail('演示不会读取或保存本地照片');return}
  if(!files?.length||busy||!result)return
  const batch=Array.from(files),errors:string[]=[]
  let count=0
  fail('');notify('')
  for(const [i,file] of batch.entries()){
   work('上传中 '+(i+1)+' / '+batch.length)
   try{
    if(!/\.(jpe?g|png|gif|webp)$/i.test(file.name)||file.size>16777216)throw Error('请使用 16 MiB 以内的 JPG、PNG、GIF 或 WebP')
    const image=await createImageBitmap(file).catch(()=>{throw Error('图片无法解码')})
    image.close()
    const path=folder?folder+'/'+file.name:file.name
    await api(url('files',path),{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:file})
    count++
    if(album)await edit({action:'tag',path,id:album,include:true}).catch(()=>{throw Error('原图已保存，加入相册失败')})
   }catch(e){errors.push(file.name+' · '+(e as Error).message)}
  }
  search('');work('');notify(count?'已保存 '+count+' 张照片':'')
  fail(errors.slice(0,3).join(' / ')+(errors.length>3?' 等 '+errors.length+' 项':''))
  reload(n=>n+1)
 }
 async function tag(p:Photo,id:string){
  if(busy)return
  const include=!p.tags.includes(id)
  work('保存中…');fail('');notify('')
  try{
   await edit({action:'tag',id,path:p.path,include})
   set(prev=>prev&&({...prev,albums:prev.albums.map(a=>a.id===id?{...a,count:a.count+(include?1:-1)}:a),
    photos:prev.photos.filter(x=>x.path!==p.path||include||album!==id).map(x=>x.path!==p.path?x:{...x,tags:include?[...x.tags,id]:x.tags.filter(t=>t!==id)})}))
   if(!include&&album===id)focus('')
  }catch(e){fail((e as Error).message)}finally{work('')}
 }
 const favorite=(p:Photo)=><button className="favorite" aria-label={p.tags.includes('favorites')?'取消收藏':'收藏照片'} aria-pressed={p.tags.includes('favorites')} disabled={!!busy} onClick={()=>tag(p,'favorites')}><Heart/></button>
 return <div className={'gallery'+(drag?' drag':'')} onDragOver={e=>{e.preventDefault();over(true)}} onDragLeave={()=>over(false)} onDrop={e=>{e.preventDefault();over(false);void upload(e.dataTransfer.files)}}>
 <section className="albumHero">
  <div><small>PHOTOS</small><h2>{albumName||folder.split('/').at(-1)||'照片库'}</h2>
  <p>{demo?'虚构风景相册':'上传至 '+(folder||'授权目录')}　·　{result?result.photos.length+' 张图片':'正在读取'}</p></div>
  <div className="albumActions"><button disabled={!!busy||!result} onClick={()=>{fail('');create.current?.showModal()}}><Plus/>新建相册</button>
   <input hidden type="file" ref={picker} multiple accept="image/jpeg,image/png,image/gif,image/webp" onChange={e=>{void upload(e.target.files);e.target.value=''}}/>
   <button className="solid" disabled={demo||!!busy||!result} onClick={()=>picker.current?.click()}><Upload/>上传照片</button></div>
 </section>
 <div className="albumBar">
 <div className="tags"><button aria-pressed={!album} onClick={()=>visit(folder)}><Images/>照片库</button>
 {albums.map(a=><button key={a.id} aria-pressed={a.id===album} onClick={()=>visit(folder,a.id)}>{a.id==='favorites'&&<Heart/>}{a.name}<small>{a.count}</small></button>)}</div>
 <label className="fileField"><Search/><input type="search" aria-label="搜索照片" placeholder="搜索照片" value={query} onChange={e=>{search(e.target.value);more(60)}}/></label>
 <button aria-label="刷新照片" onClick={()=>visit(folder,album)}><RefreshCw/></button>
 </div>
 {!album&&(folder||!!result?.folders.length)&&<div className="folders">
 {folder&&<button onClick={()=>visit(parent)}><ArrowLeft/>上一级</button>}
 {result?.folders.map(f=><button key={f.path} onClick={()=>visit(f.path)}><Folder/>{f.name}</button>)}</div>}
 <div role="status">{busy||note}</div>
 {err&&<p role="alert">{err}</p>}
 {!!result?.skipped&&<small>已跳过 {result.skipped} 个不可用项目</small>}
 {result&&!photos.length?<section className="albumEmpty"><em><Images/></em><h2>{query?'没有匹配的照片':album?'这本相册还没有照片':'当前目录还没有照片'}</h2>
 <p>{query?'试试其他文件名':album?'上传照片，或在照片库中打开照片后选择相册。':'拖入照片或点击上传照片，原图将保存至当前文件目录。'}</p>
 <small>JPG、PNG、WebP、GIF · 每张最多 16 MiB</small></section>:
 <div className="masonry">{photos.slice(0,limit).map(p=><article className="snap" key={p.path}>
 <button className="photoOpen" aria-label={'查看 '+p.name} onClick={()=>{fail('');focus(p.path)}}><Picture photo={p}/><span className="caption">{p.name}<small>{label(p.modified)}</small></span></button>{favorite(p)}</article>)}</div>}
 {photos.length>limit&&<button className="loadPhotos" onClick={()=>more(n=>n+60)}>显示更多照片</button>}
 <dialog className="albumCreate" ref={create} aria-label="新建相册" onClose={()=>fail('')}>
 <form onSubmit={async e=>{
  e.preventDefault()
  const form=e.currentTarget
  const name=new FormData(form).get('name')
  try{const a=await edit({action:'create',name});form.reset();create.current?.close();visit(folder,a.id)}
  catch(e){fail((e as Error).message)}
 }}>
 <header><h2>新建相册</h2><button type="button" aria-label="关闭" onClick={()=>create.current?.close()}><X/></button></header>
 <p>仅保存分类，不移动或复制 NAS 原图。</p>
 <label className="fileField"><input name="name" required maxLength={32} aria-label="相册名称" placeholder="例如，周末旅行"/></label>
 {err&&<p role="alert">{err}</p>}<button className="solid">创建</button></form></dialog>
 <dialog className="albumViewer" ref={viewer} aria-label="查看照片" onClose={()=>focus('')} onKeyDown={e=>{if(photo&&['ArrowLeft','ArrowRight'].includes(e.key))move(e.key==='ArrowLeft'?-1:1)}}>
 {photo&&<><header><strong>{photo.name}</strong><small>{index+1} / {photos.length}</small>{favorite(photo)}
 {!demo&&<a download aria-label="下载原图" href={'/api/'+url('download',photo.path)}><Download/></a>}
 <button aria-label="关闭照片" onClick={()=>focus('')}><X/></button></header>
 <div className="lightbox"><button disabled={photos.length<2} aria-label="上一张" onClick={()=>move(-1)}><ChevronLeft/></button>
 <Picture key={photo.path} photo={photo}/><button aria-label="下一张" disabled={photos.length<2} onClick={()=>move(1)}><ChevronRight/></button></div>
 <small>{demo?'生成的风景图 · 点击两侧箭头可翻页':label(photo.modified)+'　·　'+(photo.size/1048576).toFixed(2)+' MiB　·　'+photo.path}</small>
 <div className="tags"><span>归入相册</span>{albums.slice(1).map(a=><button key={a.id} disabled={!!busy} aria-pressed={photo.tags.includes(a.id)} onClick={()=>tag(photo,a.id)}>{a.name}</button>)}
 {!albums.slice(1).length&&<small>请先在照片库新建相册</small>}</div>
 {err&&<p role="alert">{err}</p>}</>}
 </dialog></div>
}
