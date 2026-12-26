import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ChevronRight,Download,File,FileText,Folder,FolderOpen,House,Image,LockKeyhole,RefreshCw,Search,Upload,X} from 'lucide-react'
import './files.css'

import {api,demo} from './client'
export {api} from './client'
type Item={name:string;folder:boolean;size:number;modified:number;preview?:string}
type Listing={items:Item[];limited:boolean;skipped:number}
function size(n:number){
 const i=Math.min(4,Math.floor(Math.log(Math.max(1,n))/Math.log(1024)))
 return (n/1024**i).toLocaleString('zh-CN',{maximumFractionDigits:1})+' '+['B','KB','MB','GB','TB'][i]
}
function uri(action:string,path:string){return 'nas/'+action+'?'+new URLSearchParams({path})}
const join=(a:string,b:string)=>a?a+'/'+b:b
function Preview({item,path,close}:{item:Item;path:string;close:()=>void}){
 const [content,set]=useState(''),[error,fail]=useState('')
 const dialog=useRef<HTMLDialogElement>(null)
 useEffect(()=>{
  const ctrl=new AbortController()
  dialog.current?.showModal()
  if(item.preview==='text')api(uri('preview',path),{signal:ctrl.signal}).then(r=>r.text()).then(set).catch(e=>fail(e.message))
  return ()=>ctrl.abort()
 },[path,item])
 return <dialog ref={dialog} aria-label="文件预览" onClose={close} className="filePreview">
 <header><strong>{item.name}</strong><button aria-label="关闭预览" onClick={close}><X/></button></header>
 {error?<p role="alert">{error}</p>:item.preview==='image'?<img alt={item.name} src={'/api/'+uri('preview',path)} onError={()=>fail('无法显示图片，请下载查看')}/>:<pre>{content}</pre>}
 {!demo&&<a download href={'/api/'+uri('download',path)}><Download/>下载原文件</a>}
 </dialog>
}
export function FileCenter(){
 const [path,go]=useState(''),[query,search]=useState(''),[rev,refresh]=useState(0)
 const [result,set]=useState<Listing>(),[err,fail]=useState(''),[note,notify]=useState('')
 const [preview,show]=useState<Item>(),[sending,send]=useState(''),[drag,over]=useState(false)
 const picker=useRef<HTMLInputElement>(null)
 useEffect(()=>{
  let active=true
  const ctrl=new AbortController()
  const timer=setTimeout(async()=>{
   try{
    const r=await api(uri('files',path)+'&q='+encodeURIComponent(query),{signal:ctrl.signal})
    const data=await r.json()
    if(active)set(data)
   }catch(e){if(active)fail((e as Error).message)}
  },query?200:0)
  return ()=>{active=false;clearTimeout(timer);ctrl.abort()}
 },[path,query,rev])
 function clear(){set(undefined);fail('');notify('')}
 function visit(p:string){if(sending)return;clear();go(p);search('');refresh(x=>x+1)}
 async function upload(files:FileList|null){
  if(demo){fail('演示不会读取或保存本地文件');return}
  if(!files?.length||sending)return
  const batch=Array.from(files)
  fail('');notify('')
  let completed=0
  try{
   for(const file of batch){
    send(file.name)
    if(file.size>1024**3)throw Error('单个文件不能超过 1 GiB')
    await api(uri('files',join(path,file.name)),{method:'PUT',body:file,headers:{'Content-Type':'application/octet-stream'}})
    completed++
   }
  }catch(e){fail(batch[completed].name+' · '+(e as Error).message)}
  finally{
   send('');if(completed){notify('已上传 '+completed+' 个文件');search('');refresh(x=>x+1)}
  }
 }
 const parts=path?path.split('/'):[]
 const entries=result?.items||[]
 return <div className="files">
 <section className="fileTop"><div><small>FILES</small><h2>{parts.at(-1)||'我的文件'}</h2>
 <p>{demo?'示例目录 · 可打开文件夹、搜索和预览文字':'仅访问授权目录 · 上传不会覆盖已有文件'}</p></div>
 <input hidden ref={picker} type="file" multiple onChange={e=>{void upload(e.target.files);e.target.value=''}}/>
 <button className="solid" disabled={demo||!!sending} onClick={()=>picker.current?.click()}><Upload/>上传文件</button></section>
 <section className={'library'+(drag?' dragging':'')} onDragOver={e=>{e.preventDefault();over(true)}} onDragLeave={()=>over(false)} onDrop={e=>{e.preventDefault();over(false);void upload(e.dataTransfer.files)}}>
 <div className="tools"><div className="crumbs">
 {path&&<button aria-label="上一级" onClick={()=>visit(parts.slice(0,-1).join('/'))}><ArrowLeft/></button>}
 <button onClick={()=>visit('')}><FolderOpen/>文件中心</button>
 {parts.map((n,i)=><button key={i} onClick={()=>visit(parts.slice(0,i+1).join('/'))}><ChevronRight/>{n}</button>)}</div>
 <label className="fileField"><Search/><input value={query} type="search" aria-label="搜索当前目录" placeholder="搜索当前目录" onChange={e=>{clear();search(e.target.value)}}/></label>
 <button aria-label="刷新目录" onClick={()=>{clear();refresh(x=>x+1)}}><RefreshCw/></button></div>
 {err&&<p role="alert">{err}</p>}
 <div role="status">{sending?'正在上传 '+sending:note}</div>
 {entries.length>0?<><div className="fileLine headings"><span>名称</span><span>修改时间</span><span>大小</span><span/></div>
 {entries.map(f=>{
  const Icon=f.folder?Folder:f.preview==='image'?Image:f.preview==='text'?FileText:File
  const target=join(path,f.name)
  return <div key={f.name} className="fileLine">
  <button className="fileName" title={f.name} disabled={!!sending&&f.folder} onClick={()=>f.folder?visit(target):f.preview&&f.size<=16777216?show(f):fail('此文件不支持预览，请使用右侧下载按钮')}>
   <em className={f.folder?'folder':''}><Icon/></em><span>{f.name}</span></button>
  <small>{new Date(f.modified).toLocaleDateString('zh-CN')}</small><small>{f.folder?'—':size(f.size)}</small>
  {f.folder?<button aria-label={'打开 '+f.name} onClick={()=>visit(target)}><ChevronRight/></button>:demo?<span/>:<a download className="fileDownload" title="下载" aria-label={'下载 '+f.name} href={'/api/'+uri('download',target)}><Download/></a>}</div>
 })}</>:!err&&<div className="fileEmpty"><FolderOpen/>{!result?'正在读取…':query?'当前目录没有匹配项':'目录为空，可拖入文件上传'}</div>}
 {result&&<small className="fileSummary">{result.limited?'仅显示前 1000 项，请缩小搜索范围':entries.length+' 项'}{result.skipped?' · 已跳过 '+result.skipped+' 项':''} · 单文件上限 1 GiB</small>}
 </section>
 {preview&&<Preview item={preview} path={join(path,preview.name)} close={()=>show(undefined)}/>}
 </div>
}
