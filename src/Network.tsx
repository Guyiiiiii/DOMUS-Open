import * as React from 'react'
import {Check,RefreshCw,Search,Radio,ArrowRightLeft,ShieldCheck} from 'lucide-react'
import {api,demo,postJSON} from './client'
import {useDomusNodeDelay,type NodeGroup,type NodeSample} from './NodeDelay'
import './node-delay.css'

type Group=Omit<NodeGroup,'nodes'>&{current:string;nodes:(NodeSample&{allowed:boolean})[];undo?:string}
type Policy={available:boolean;message?:string;version?:string;groups?:Group[];verify?:boolean}
const formatTime=(t:number)=>new Date(t).toLocaleTimeString('zh-CN')
function Picker({group,verify,refresh}:{group:Group;verify:boolean;refresh:()=>Promise<void>}){
 const [query,search]=React.useState(''),[target,choose]=React.useState(''),[message,notice]=React.useState(''),[busy,lock]=React.useState(false)
 const dialog=React.useRef<HTMLDialogElement>(null)
 const visible=group.nodes.filter(n=>n.name.toLowerCase().includes(query.trim().toLowerCase()))
 const view=useDomusNodeDelay({React,api,formatTime},group,visible,query,busy)
 const change=(name:string)=>{choose(name);notice('');dialog.current?.showModal()}
 async function apply(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault()
  if(busy||demo||!target)return
  const form=e.currentTarget,current=new FormData(form).get('current')||undefined
  form.reset();dialog.current?.close();lock(true)
  try{
   const r=await postJSON('router',{action:'policy',confirm:true,group:group.name,expected:group.current,revision:group.revision,node:target,current})
   notice(r.message);await refresh()
  }catch(error){notice((error as Error).message)}finally{lock(false)}
 }
 return <div className="nodePicker">
  <div className="nodeNow"><div><small>当前节点</small><h2>{group.current||'尚未选择'}</h2></div>
   <span className="explain"><ShieldCheck/>测速时保持当前选择</span>
  </div>
  <div className="nodeFind"><strong>可选节点 <small>{visible.length}</small></strong>{view.control}
   <label className="find"><Search/><input type="search" aria-label="查找节点" placeholder="查找节点" value={query} onChange={e=>search(e.target.value)}/></label>
  </div>
  {view.status}
  {message&&<p role="status">{message}</p>}
  <div className="nodeList" aria-label="组内节点">
   {visible.map(n=><div key={n.name} className="nodeLine">
    <span className="nodeName">{n.name}</span>{view.cell(n)}
    {n.name===group.current?<span className="chosen"><Check/>当前</span>:
     <button className="swap" disabled={demo||busy||view.running||!n.allowed} aria-label={'切换到 '+n.name}
      title={demo?'演示模式不切换节点':!n.allowed?'此节点未获切换授权':'确认后切换'} onClick={()=>change(n.name)}>切换</button>}
   </div>)}
   {!visible.length&&<p className="empty">没有符合条件的节点</p>}
  </div>
  <dialog ref={dialog} className="pop" aria-label="确认切换">
   <form onSubmit={apply}>
    <h2><ArrowRightLeft/> 确认切换节点</h2>
    <p>从 {group.current} 切换到 <strong>{target}</strong>，已有连接可能中断。</p>
    {verify&&<label>当前密码<input type="password" name="current" autoComplete="current-password" required/></label>}
    <div className="actions"><button type="button" onClick={()=>dialog.current?.close()}>取消</button><button className="solid">确认切换</button></div>
   </form>
  </dialog>
 </div>
}
export function Network(){
 const [policy,set]=React.useState<Policy>(),[name,select]=React.useState(''),[busy,wait]=React.useState(false),[error,fail]=React.useState('')
 const generation=React.useRef(0)
 async function load(){
  const id=++generation.current
  wait(true);fail('')
  try{
   const r=await (await api('router')).json()
   if(id===generation.current)set(r.policy)
  }catch(e){if(id===generation.current)fail((e as Error).message)}
  finally{if(id===generation.current)wait(false)}
 }
 React.useEffect(()=>{void load();return()=>{generation.current++}},[])
 const group=policy?.groups?.find(x=>x.name===name)??policy?.groups?.[0]
 return <div className="hub"><section className="clashPanel">
  <div className="split"><h2>OpenClash</h2><button onClick={load} disabled={busy} aria-label="刷新控制器"><RefreshCw/>刷新</button></div>
  {error&&<p role="alert">{error}</p>}
  {policy?.available?<><div className="split connection">
   <span><i className="dot"/>{demo?'模拟控制器':'控制器已连接'}{!demo&&policy.version?' · '+policy.version:''}</span>
   {group&&<label>策略组<select value={group.name} onChange={e=>select(e.target.value)}>{policy.groups?.map(g=><option key={g.name}>{g.name}</option>)}</select></label>}
  </div>
  {group?<Picker key={JSON.stringify([group.name,group.revision])} group={group} verify={!!policy.verify} refresh={load}/>:<p>当前没有可用策略组。</p>}</>:
   !error&&<div className="empty"><Radio/><h3>{busy?'正在读取策略组…':'等待连接控制器'}</h3><p>{policy?.message||''}</p>
    {!busy&&<p>在服务端配置控制器地址、密钥及可操作的节点列表后刷新。</p>}</div>}
 </section></div>
}
