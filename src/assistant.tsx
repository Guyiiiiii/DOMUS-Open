import {useState,useEffect} from 'react'
import {api} from './files'
import './assistant.css'

type Item={title:string,kind:string,folder?:boolean}
type Stats={provider:string,used:number,limit:number}
type Turn={q:string,answer:string,kind?:string,results?:Item[],warnings?:string[],model?:string,cached?:boolean}
export function useAssistant(){
 const [turns,set]=useState<Turn[]>([]),[busy,wait]=useState(false),[stats,update]=useState<Stats>()
 useEffect(()=>{api('assistant').then(r=>r.json()).then(update).catch(()=>{})},[])
 return {turns,set,busy,wait,stats,update}
}
type Props={session:ReturnType<typeof useAssistant>,open:(i:number)=>void,search?:boolean,onQuery?:(q:string)=>void}
export function Assistant({session,open,search,onQuery}:Props){
 const [q,input]=useState(''),[category,choose]=useState('')
 const {turns,set,busy,wait,stats,update}=session
 async function submit(value:string,model=false){
  const text=value.trim()
  if(!text||busy)return
  const provider=stats?.provider
  if(model&&provider!=='local'&&!confirm('允许本次将以下文字发送至 '+provider+' 并产生费用？不附带历史和查询结果。\n\n'+text))return
  wait(true)
  try{
   const body={mode:model?'model':search?'search':'chat',q:text,category,previous:turns[0]?.kind,
    history:turns.slice(0,2).reverse().flatMap(t=>[t.q.slice(0,180),t.answer.slice(0,180)]),consent:model?provider:undefined}
   const data=await (await api('assistant',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json()
   if(data.stats)update(data.stats)
   set([{...data,q:text},...turns.slice(0,9)])
   input('')
  }catch(e){set([{q:text,answer:(e as Error).message},...turns.slice(0,9)])}
  finally{wait(false)}
 }
 return <div className="helper">
 <div className="choices"><strong>{search?'跨库查询':'本地助手'}</strong><small>只读 · {stats?.provider?stats.provider+' '+stats.used+'/'+stats.limit+' tokens':'无需模型'}</small>
 {!search&&<button onClick={()=>open(18)}>完整页面</button>}
 {!!turns.length&&<button disabled={busy} onClick={()=>set([])}>清空</button>}</div>
 <form onSubmit={e=>{e.preventDefault();submit(q)}}>
 <input autoFocus maxLength={400} value={q} disabled={busy} onChange={e=>{input(e.target.value);onQuery?.(e.target.value)}} placeholder={search?'文件名、片名、设备或下载任务':'试试「查找旅行照片」'}/>
 <div className="choices"><select aria-label="资源分类" value={category} onChange={e=>choose(e.target.value)}><option value="">自动分类</option>{['文件','照片','影音','下载','设备'].map(x=><option key={x}>{x}</option>)}</select>
 {!search&&stats?.provider&&<button type="button" disabled={busy} onClick={()=>submit(q,true)}>询问 {stats.provider}</button>}
 <button className="submit" disabled={busy}>{busy?'查询中…':search?'搜索':'发送'}</button></div></form>
 {!search&&<div className="choices">{['在线设备','网络故障分析','推荐电影','下载任务'].map(x=><button key={x} disabled={busy} onClick={()=>submit(x)}>{x}</button>)}</div>}
 {turns.map((t,i)=><div className="turn" key={i}><strong>{t.q}</strong><div>{t.answer}</div>
 {t.model&&<small>{t.model} {t.cached?'· 缓存':''}</small>}
 {t.warnings?.map(w=><small key={w}>{w}</small>)}
 {t.results?.map((x,j)=>['文件','照片'].includes(x.kind)&&!x.folder?
 <a key={j} href={'/api/nas/download?path='+encodeURIComponent(x.title)}>{x.kind} · {x.title} ↓</a>:
 <button key={j} onClick={()=>open(({设备:2,下载:7,影音:8} as Record<string,number>)[x.kind]||3)}>{x.kind} · {x.title} ↗</button>)}</div>)}
 </div>
}
