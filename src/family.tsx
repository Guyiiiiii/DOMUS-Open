import {Hub} from './centers'
import type {ReactNode} from 'react'
import {Library} from './library'
import {useState,useEffect} from 'react'
import {api} from './files'
import './family.css'

export type Person={id:string,name:string,display?:string,avatar?:string,role:string,quota:number,budget:number,used:number,disabled:boolean,rights?:string[]}
export type Family={me:Person,users:Person[],members:Person[],permissions:string[],audit:{time:number,id:string,action:string,subject:string}[],history:{time:number,type:string,text:string}[]}
export async function post(route:string,body:object){
 return (await api(route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json()
}
const roles:Record<string,string>={owner:'所有者',member:'成员',guest:'访客',admin:'管理员',custom:'自定义'}
const rights:Record<string,string>={files:'文件',photos:'相册',upload:'上传',share:'共享',ai:'本地 AI'}
export function FamilyCenter({standalone=false,initial,legacy}:{standalone?:boolean,initial?:string,legacy?:ReactNode}){
 const [data,set]=useState<Family>(),[msg,note]=useState(''),[target,pick]=useState(''),[tab,select]=useState(initial||'我的账号')
 const load=async()=>set(await (await api('family')).json())
 useEffect(()=>{load().catch(e=>note(e.message))},[])
 async function submit(body:object,route='family'){
  note('处理中…')
  try{const r=await post(route,body);if(r.reauth){location.reload();return}await load();note(r.answer||'已保存');pick('')}
  catch(e){note((e as Error).message)}
 }
 if(!data)return <section>{msg||'读取账号…'}</section>
 const {me,users,permissions,audit,history}=data
 const admin=users.length>0,t=users.find(x=>x.id===target)
 const name=(id:string)=>users.find(x=>x.id===id)?.name||id
 return <div className={standalone?'app household solo '+(localStorage.theme==='dark'?'dark':''):'household'}>
 <div className="hhBar"><strong>{me.avatar||'⌂'} {me.display||me.name} · {roles[me.role]}</strong>
 {(initial?[initial,'原有资源']:['我的账号',...permissions.filter(p=>p==='photos'||p==='files').map(p=>rights[p]),...(admin?['账号管理','审计']:[]),'个人记录',...(standalone?['自动化',...(permissions.includes('ai')?['我的用量']:[])]:[])]).map(x=><button key={x} aria-pressed={tab===x} onClick={()=>{select(x);note('');load().catch(e=>note(e.message))}}>{x}</button>)}
 <button onClick={async()=>{await api('logout',{method:'POST'});location.reload()}}>退出登录</button></div>
 {msg&&<p role="status">{msg}</p>}
 {tab==='原有资源'&&legacy}
 {tab==='自动化'&&<Hub page="automation"/>}
 {tab==='我的用量'&&<Hub page="models"/>}
 {tab==='文件'&&<Library key="files" family={data} kind="files"/>}
 {tab==='相册'&&<Library key="photos" family={data} kind="photos"/>}
 {tab==='我的账号'&&<section><h2>个人设置</h2>
 <form onSubmit={e=>{e.preventDefault();submit({...Object.fromEntries(new FormData(e.currentTarget)),action:'profile'})}}>
 <label>头像字符<input name="avatar" maxLength={8} defaultValue={me.avatar}/></label>
 <label>昵称<input name="display" maxLength={32} defaultValue={me.display}/></label><button>保存</button></form>
 {me.id!=='owner'&&<details><summary>修改自己的密码</summary><form onSubmit={e=>{
  e.preventDefault()
  submit({...Object.fromEntries(new FormData(e.currentTarget)),action:'password'})
  e.currentTarget.reset()
 }}><input type="password" autoComplete="current-password" name="current" required placeholder="当前密码"/>
 <input type="password" autoComplete="new-password" name="password" required minLength={12} maxLength={128} placeholder="新密码，至少 12 位"/><button>修改并退出所有会话</button></form></details>}
 <p>空间额度 {me.quota/1048576} MiB · 个人 AI {me.used} / {me.budget} tokens</p>
 {permissions.includes('ai')&&<form onSubmit={e=>{e.preventDefault();submit({q:new FormData(e.currentTarget).get('q')},'family/chat')}}><input name="q" maxLength={400} placeholder="询问本地模型" required/><button>发送</button></form>}</section>}
 {tab==='账号管理'&&<section><h2>家庭账号</h2><div className="hhBar"><button onClick={()=>pick('')}>新建账号</button>{users.map(x=><button disabled={x.id==='owner'||x.id===me.id||me.role!=='owner'&&x.role==='admin'} key={x.id} onClick={()=>pick(x.id)}>{x.name} · {x.disabled?'停用':roles[x.role]}</button>)}</div>
 <form key={target} onSubmit={e=>{
  e.preventDefault()
  const f=new FormData(e.currentTarget)
  submit({action:t?'manage':'create',id:t?.id,name:f.get('name'),password:f.get('password'),role:f.get('role'),quota:Number(f.get('quota'))*1048576,budget:Number(f.get('budget')),rights:f.getAll('right'),disabled:f.has('disabled')})
  if(!t)e.currentTarget.reset()
 }}>
 {t?<strong>{t.name}</strong>:<><input required name="name" autoComplete="off" pattern="[a-z0-9_\-]{2,32}" placeholder="账号 · 小写字母或数字"/><input required name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} placeholder="初始密码 · 至少 12 位"/></>}
 <label>角色<select name="role" defaultValue={t?.role||'member'}>{['member','guest','custom',...(me.role==='owner'?['admin']:[])].map(r=><option key={r} value={r}>{roles[r]}</option>)}</select></label>
 <label>空间 MiB<input required type="number" min="0" name="quota" defaultValue={(t?.quota??1073741824)/1048576}/></label>
 <label>AI 总额度<input required type="number" min="0" name="budget" defaultValue={t?.budget??0}/></label>
 <fieldset><legend>自定义角色权限</legend>{Object.entries(rights).map(([id,n])=><label key={id}><input type="checkbox" name="right" value={id} defaultChecked={t?.rights?.includes(id)}/>{n}</label>)}</fieldset>
 {t&&<label><input type="checkbox" name="disabled" defaultChecked={t.disabled}/>停用</label>}<button>{t?'保存调整':'创建账号'}</button></form></section>}
 {tab==='审计'&&<section>{audit.map((x,i)=><p key={i}>{new Date(x.time).toLocaleString()} · {name(x.id)} · {x.action} {name(x.subject)}</p>)}</section>}
 {tab==='个人记录'&&<section>{!history.length&&'暂无记录'}{history.map((x,i)=><p key={i}>{new Date(x.time).toLocaleString()} · {x.type} · {x.text}</p>)}</section>}
 </div>
}
