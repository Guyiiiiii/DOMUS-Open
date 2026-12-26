import {useEffect,useState} from 'react'
import {api} from './files'
import './operations.css'

const labels:Record<string,string>={backup:'增量备份',health:'健康检查',index:'更新索引',clean:'清理缓存',update:'更新',rollback:'回滚',verify:'完整性校验',restoreTest:'恢复测试'}
const baseTabs=['运行概览','备份管理','后台任务','运行日志','故障记录','系统维护']
const date=(t?:number)=>t?new Date(t).toLocaleString('zh-CN',{hour12:false}):'尚未执行'
type Report={
 services:{name:string,ok:boolean,detail:string,ms:number}[],events:{label:string,t:number,bad:boolean}[],
 cpu?:number,mem?:number,free?:number,rss:number,uptime:number,node:string,target:string,versions:string[]|null,
 tasks:{id:string,seconds:number,enabled:boolean,running:boolean,failed:boolean,last?:number,next:number}[],
 changes:{action:string,t:number,version:string,backup:string}[],logs:{message:string,task:string,t:number,error:boolean}[],
 version:string,available?:string,installed:boolean
}
export function Operations(){
 const [r,set]=useState<Report>(),[tab,select]=useState(0),[msg,note]=useState(''),[busy,lock]=useState(false),[q,filter]=useState(''),[errors,only]=useState(false)
 const tabs=baseTabs
 async function refresh(){
  try{set(await (await api('operations')).json())}catch{note('无法读取运维数据')}
 }
 useEffect(()=>{refresh();const timer=setInterval(refresh,30000);return()=>clearInterval(timer)},[])
 async function act(action:string,props:Record<string,unknown>={}){
  const change=['update','rollback'].includes(action)
  if(change&&!confirm('确认先备份并校验，再将前端'+labels[action]+'至 '+props.version+'？切换后需刷新页面。'))return
  lock(true);note('正在处理…')
  try{
   const res=await api('operations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...props,confirm:change})})
   note((await res.json()).message)
  }catch(e){note((e as Error).message)}
  finally{await refresh();lock(false)}
 }
 if(!r)return <section>{msg||'正在读取运行状态…'}</section>
 const failed=r.tasks.filter(x=>x.failed),logs=r.logs.filter(x=>(!errors||x.error)&&((labels[x.task]||x.task)+x.message).includes(q))
 return <div className="ops">
 <div className="opsTabs">{tabs.map((name,i)=><button key={name} aria-pressed={tab===i} onClick={()=>select(i)}>{name}</button>)}</div>
 <section aria-busy={busy}>
 <header><h2>{tabs[tab]||'进度暂不可用'}</h2><button onClick={refresh}>刷新</button></header>
 {msg&&<p role="status">{msg}</p>}
 {failed.length>0&&<p className="opsBad" role="alert">异常任务 · {failed.map(x=>labels[x.id]).join('、')}</p>}
 {tab===0&&<>
 <div className="opsStats">{[['应用内存',r.rss+' MB'],['运行时间',Math.floor(r.uptime/60)+' 分钟'],['路由 CPU',r.cpu==null?'—':r.cpu+'%'],['路由内存',r.mem==null?'—':r.mem+'%'],['共享可用',r.free==null?'—':r.free+'%'],['前端版本',r.version]].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>
 {!r.services.length&&<p>等待首次监控采样</p>}
 {r.services.map(s=><div className="opsLine" key={s.name}><b>{s.name}</b><span className={s.ok?'ok':'opsBad'}>{s.detail} · {s.ms??'—'} ms</span></div>)}
 </>}
 {tab===1&&<>
 <p>{r.target} · AES-256-GCM · 按文件去重</p>
 <small>仅保存配置、元数据及应用数据。请将 backup.key 单独离线保管。恢复测试只写临时目录。</small>
 <button className="opsPrimary" disabled={busy} onClick={()=>act('run',{task:'backup'})}>立即备份</button>
 {!r.versions?<p>目标不可用，请检查挂载与权限</p>:!r.versions.length?<p>尚无版本</p>:r.versions.map(id=><div className="opsLine" key={id}><span>{date(Number(id.slice(0,13)))} · {id.slice(-6)}</span>
 <button disabled={busy} onClick={()=>act('verify',{id})}>校验</button><button disabled={busy} onClick={()=>act('restoreTest',{id})}>恢复测试</button></div>)}
 </>}
 {tab===2&&r.tasks.map(t=><div className="opsLine" key={t.id}>
 <div><b>{labels[t.id]}</b> · {t.running?'执行中':!t.enabled?'已暂停':t.failed?'异常':'已启用'}<small>每 {t.seconds<60?t.seconds+' 秒':t.seconds/60+' 分钟'} · 上次成功 {date(t.last)}</small>
 {t.enabled&&<small>下次 {t.next<=Date.now()?'等待调度':date(t.next)}</small>}</div>
 <button disabled={busy||t.running} onClick={()=>act('run',{task:t.id})}>执行</button>
 {t.id!=='health'&&<button disabled={busy} onClick={()=>act('toggle',{task:t.id,enabled:!t.enabled})}>{t.enabled?'暂停':'启用'}</button>}</div>)}
 {tab===3&&<>
 <input placeholder="搜索任务或日志" value={q} onChange={e=>filter(e.target.value)}/><label><input type="checkbox" checked={errors} onChange={e=>only(e.target.checked)}/>仅错误</label>
 {!logs.length&&<p>暂无匹配记录</p>}
 {logs.map((l,i)=><div className="opsLine" key={i}><div>{labels[l.task]||l.task}<small>{date(l.t)}</small></div><span className={l.error?'opsBad':''}>{l.message}</span></div>)}</>}
 {tab===4&&<>
 {!r.events.length&&<p>暂无监控故障记录</p>}
 {r.events.map((e,i)=><div className="opsLine" key={i}><div>{e.label}<small>{date(e.t)}</small></div><b className={e.bad?'opsBad':'ok'}>{e.bad?'异常':'恢复'}</b></div>)}</>}
 {tab===5&&<>
 <p>DOMUS Open · {r.version}　Node {r.node}</p>
 <p>本地候选版本 · {r.available||'未配置'}</p>
 <small>仅切换已校验的前端资源。切换前自动备份，不重启服务。</small>
 {r.installed?<button disabled={busy} onClick={()=>act('rollback',{version:'内置版'})}>回滚至内置版</button>:r.available&&r.available!=='校验失败'&&<button disabled={busy} onClick={()=>act('update',{version:r.available})}>备份并更新</button>}
 {r.changes.map(c=><div className="opsLine" key={c.t}><div>{labels[c.action]} · {c.version}<small>{date(c.t)} · 备份 {c.backup.slice(-6)}</small></div></div>)}</>}
 </section></div>
}
