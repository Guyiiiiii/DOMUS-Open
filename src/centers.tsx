import {useEffect,useState} from 'react'
import {api} from './files'
import './centers.css'

type Section='automation'|'energy'|'router'|'models'|'pt'
type Log={time:number,action:string}
type Task={id:string,tool:string,state:string,steps:string[],message?:string,at:number,options?:{i:number,title:string,size:number,seeds:number}[]}
type Meter={id:string,name:string,watts:number|null,time:number,trend:number[],day:number,month:number,year:number,total:number,cost:number|null,alarm:boolean}
type Profile={id:string,model?:string,advanced?:string,rate?:number,limit:number,ready:boolean,keySet:boolean}
type Report={
 tools:{id:string,label:string}[],tasks:Task[],destinations:{id:string,name:string}[],destination?:string,
 hooks:{id:string,scopes:string[],expires:number,revoked?:boolean}[],secure:boolean,
 net?:{t:number,wan?:boolean,dev?:string,address?:string,address6?:string,dns?:string[],down?:number,upload?:number,cpu?:number,mem?:number},
 router?:{clash?:string,interfaces:{name:string,rx:number,tx:number}[],warnings:string[]},versions:string[],ssh:boolean,
 peers?:{iface:string,ip:string,hand:number,rx:number,tx:number}[],devices:(Meter&{dhcp?:boolean,ip:string,state:string})[],
 labels?:Record<string,{alias:string}>,events?:{t:number,label:string,bad:boolean}[],changes:Log[],
 alerts:{name:string,watts:number,alarm:boolean,time:number}[],price?:number,threshold?:number,configured:boolean,
 last?:{at:number,online:boolean},remind?:boolean,logs:(Log&{at:number,user:string,model:string,tokens:number,error:boolean,hit:boolean,ms:number,estimated:boolean})[],
 compare:{name:string,calls:number,tokens:number,errors:number,avg:number|null}[],dayLimit:number,monthLimit:number,provider:string,profiles?:Profile[],hits:number,calls:number,tokens:number,errors:number,estimated:number,unknown:number,actual:number,reported:number,today:number,month:number
}
const date=(v?:number)=>v?new Date(v).toLocaleString('zh-CN',{hour12:false}):'未记录'
const display=(v?:number|null,suffix='')=>v==null?'—':Number(v.toFixed(3))+suffix
const mb=(v?:number)=>v==null?'—':display(v/1048576,' MiB')
const columns=(data:Record<string,string|number>)=><div className="opsStats">{Object.entries(data).map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>
const titles={router:'软路由管理',automation:'自动化与 Webhook',energy:'家庭能源中心',models:'AI 模型与 Token',pt:'高级设置 · 站点连接'}
const actions:Record<string,string>={queued:'排队中',running:'执行中',confirm:'等待确认',submitting:'提交中',done:'已完成',failed:'失败',cancelled:'已取消'}
export function Hub({page,open,toggle}:{page:Section,open?:(id:number)=>void,toggle?:()=>void}){
 const [r,set]=useState<Report>(),[msg,note]=useState(''),[busy,lock]=useState(false),[provider,pick]=useState(''),[token,secret]=useState('')
 async function load(){
  try{const data=await (await api(page)).json();set(data)}catch(e){note((e as Error).message)}
 }
 const running=r?.tasks?.some(t=>['queued','running','submitting'].includes(t.state))
 useEffect(()=>{load()},[page])
 useEffect(()=>{
  if(!running&&page!=='energy'&&page!=='router')return
  const t=setInterval(load,running?2000:30000)
  return()=>clearInterval(t)
 },[page,running])
 async function act(body:object,path:string=page){
  if(busy)return
  lock(true);note('')
  try{
   const data=await (await api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json()
   if(data.token)secret(data.token)
   note(data.message||'操作已记录');await load()
  }catch(e){note((e as Error).message)}finally{lock(false)}
 }
 if(!r)return <section>{msg||'读取中…'}</section>
 const profile=r.profiles?.find(x=>x.id===(provider||r.provider))||r.profiles?.[0]
 const n=r.net
 return <div className="ops hub"><section>
 <header><h2>{titles[page]}</h2><button disabled={busy} onClick={load}>刷新</button></header>
 {msg&&<p role="status">{msg}</p>}
 {page==='router'&&<>
 {columns({'WAN':n?.wan==null?'未采集':n.wan?'在线':'离线','下行':n?.down==null?'—':display(n.down*8/1e6,' Mbps'),'上行':n?.upload==null?'—':display(n.upload*8/1e6,' Mbps'),'CPU':display(n?.cpu,'%'),'内存':display(n?.mem,'%'),'OpenClash':({running:'运行中',stopped:'未检出进程',absent:'未安装'} as Record<string,string>)[r.router?.clash||'']||'未采集'})}
 <p>{n?.dev||'WAN'} · {date(n?.t)}　IPv4 {n?.address||'—'}　IPv6 {n?.address6||'—'}</p>
 <p>DNS · {n?.dns?.join('、')||'未采集'}</p>
 {r.router?.interfaces.map(x=><div className="opsLine" key={x.name}><b>{x.name}</b><span>↓ {mb(x.rx)}　↑ {mb(x.tx)}</span></div>)}
 <h3>WireGuard</h3>{!r.peers?.length&&<small>没有可用握手数据</small>}
 {r.peers?.map((x,i)=><div className="opsLine" key={i}><b>{x.iface} · {x.ip}</b><span>{date(x.hand)} · ↓ {mb(x.rx)} ↑ {mb(x.tx)}</span></div>)}
 <details><summary>DHCP 和邻居 · {r.devices?.length??0}</summary>
 {r.devices?.map((x,i)=><div className="opsLine" key={i}><b>{x.name||x.ip}</b><span>{x.dhcp?'租约':'邻居'} · {x.ip} · {x.state||'待确认'}</span></div>)}</details>
 <button onClick={()=>open?.(2)}>设备别名与分组</button>
 <h3>系统日志摘要</h3><p>{r.router?'最近 60 行告警分类 · '+(r.router.warnings.join('、')||'无匹配'):'等待新版只读采集'}</p>
 {r.events?.map((x,i)=><small key={i}>{date(x.t)} · {x.bad?'异常':'恢复'} · {x.label}</small>)}
 <h3>配置保护</h3><p>只读归档 /etc/config。当前仅开放预览，所有写操作需另行授权。</p>
 <details><summary>变更影响与回滚预览</summary>
 <p>DNS 或接口修改可能导致断网。先记录现有解析和地址，保持本地有线连接，失败时复原旧参数。</p>
 <p>防火墙、WireGuard 或 OpenClash 变更可能断开远程管理。先校验配置备份，保留本地 LuCI 入口。失败时从本地还原原规则和对端配置。</p>
 <p>配置恢复可能覆盖现有网络与密钥。先核对机型与固件版本，再单独备份当前状态。失败时使用变更前版本回退。此页不执行写入或重启。</p></details>
 <div className="hubRow"><button disabled={!r.ssh||busy} onClick={()=>act({action:'backup'})}>加密备份</button></div>
 {!r.ssh&&<small>未配置可复用的 SSH 身份</small>}
 {r.versions.map(v=><div className="opsLine" key={v}>{date(+v.slice(7,20))}<button onClick={()=>act({action:'verify',name:v})}>校验</button></div>)}
 </>}
 {page==='automation'&&<>
 <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);act({action:'run',tool:f.get('tool'),q:f.get('q'),space:f.get('space')})}}>
 <select name="tool" aria-label="工具"><option value="">自动识别</option>{r.tools.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select>
 <input name="q" maxLength={140} placeholder="查找旅行照片" aria-label="指令"/>
 <select name="space" aria-label="下载目标"><option value="">个人默认下载目标</option>{r.destinations.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>
 <button disabled={busy} className="opsPrimary">执行任务</button></form>
 <details><summary>个人下载目录</summary>{r.destinations.map(s=><div className="opsLine" key={s.id}><span>{s.name}<small>{s.id}</small></span><button disabled={s.id===r.destination} onClick={()=>act({action:'default',space:s.id})}>{s.id===r.destination?'已设默认':'设为默认'}</button></div>)}<small>下载需要独立的服务端目录映射和合法来源。未配置时不会提交。</small></details>
 {r.tasks.map(t=><article className="job" key={t.id}><strong>{r.tools.find(x=>x.id===t.tool)?.label} · {actions[t.state]}</strong>
 <small>{date(t.at)}　{t.steps.join(' → ')}</small><p>{t.message}</p><div className="hubRow">
 {['queued','running','confirm'].includes(t.state)&&<button disabled={busy} onClick={()=>act({action:'cancel',id:t.id})}>取消后续步骤</button>}
 {t.state==='confirm'&&t.tool==='backup'&&<button disabled={busy} onClick={()=>confirm('确认生成本机备份？')&&act({action:'confirm',id:t.id,confirm:true})}>确认备份</button>}
 {t.state==='confirm'&&t.options?.map(x=><button disabled={busy} key={x.i} onClick={()=>confirm('确认有合法授权，提交此资源？\n'+x.title+' · '+mb(x.size)+'\n'+t.message)&&act({action:'confirm',id:t.id,index:x.i,confirm:true,authorized:true})}>{x.title} · {mb(x.size)} · {x.seeds} 做种</button>)}
 {t.tool==='download'&&t.state==='done'&&t.message?.includes('下载')&&<button onClick={()=>act({action:'track',id:t.id})}>跟踪下载</button>}</div></article>)}
 <h3>iPhone 与 Siri</h3>
 <p>{r.secure?'HTTPS 已启用 · '+location.origin+'/api/webhook':'当前实例未启用 HTTPS，Webhook 已拒绝明文调用。'}</p>
 <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);act({action:'issue',days:Number(f.get('days')),scopes:f.getAll('scope')},'tokens')}}>
 {r.tools.filter(x=>x.id!=='backup').map(x=><label key={x.id}><input name="scope" type="checkbox" value={x.id}/>{x.label}</label>)}
 <label>有效天数<input type="number" name="days" defaultValue={7} min={1} max={90}/></label><button disabled={busy}>创建令牌</button></form>
 {token&&<div className="job">仅显示一次，请安全保存<code>{token}</code><button onClick={()=>secret('')}>隐藏</button></div>}
 {r.hooks.map(h=><div className="opsLine" key={h.id}><div>{h.id.slice(0,8)} · {h.scopes.join('、')}<small>{date(h.expires)} 到期</small></div><button disabled={h.revoked||busy} onClick={()=>{secret('');act({action:'revoke',id:h.id},'tokens')}}>{h.revoked?'已撤销':'撤销'}</button></div>)}
 <details><summary>任务与调用记录</summary>{r.logs.map((x,i)=><small key={i}>{date(x.time)} · {x.action}</small>)}</details>
 </>}
 {page==='pt'&&<>
 <div className="hubRow"><button onClick={toggle}>切换主题</button><button onClick={()=>open?.(20)}>运维与备份</button></div>
 <p>{r.last?date(r.last.at)+' · '+(r.last.online?'MoviePilot 站点检测成功':'未确认有效，请人工检查'):'尚未手动检查'}</p>
 {r.remind&&<p className="opsBad">建议检查账号状态和授权。每 7 天提醒与站点活跃规则无关。</p>}
 <p>仅检测现有 MoviePilot 连接，不能证明浏览器登录或保留账号。不模拟登录，不自动续期。</p>
 <div className="hubRow"><button disabled={busy} onClick={()=>confirm('通过 MoviePilot 手动检查一次现有站点授权？')&&act({confirm:true})}>手动检查</button>

 </div>
 {r.logs.map((x,i)=><small key={i}>{date(x.time)} · {x.action}</small>)}</>}
 {page==='energy'&&<>
 {!r.devices.length&&<p>{r.configured?'尚未收到有效样本':'未接入功率计。NAS、软路由和服务器实时功率未知。'}</p>}
 <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);act({action:'settings',price:Number(f.get('price')),threshold:Number(f.get('threshold'))})}}>
 <label>电价（元/kWh）<input required type="number" min={0} step="any" name="price" defaultValue={r.price}/></label>
 <label>单机提醒（W，0 关闭）<input type="number" min={0} step="any" name="threshold" defaultValue={r.threshold??0}/></label>
 <button disabled={busy}>保存</button>{r.configured&&<button type="button" onClick={()=>act({action:'sample'})}>读取一次</button>}</form>
 <p>按当月用电排行 · 功率来自仪表，电量按相邻样本估算，间隔超过两分钟不计。</p>
 {r.devices.map((x,i)=><article key={x.id} className="job"><strong>{i+1} · {x.name}　{display(x.watts,' W')} {x.alarm?'⚠ 超阈值':''}</strong><small>{date(x.time)} · 最近 {x.trend.length} 个样本</small>
 <svg viewBox="0 0 300 42" className="spark" aria-label="功率趋势"><polyline fill="none" stroke="currentColor" strokeWidth="2" points={x.trend.map((v,i)=>i*298/Math.max(1,x.trend.length-1)+','+(40-38*v/Math.max(1,...x.trend))).join(' ')}/></svg>
 {columns({'今日 kWh':display(x.day),'本月 kWh':display(x.month),'今年 kWh':display(x.year),'累计 kWh':display(x.total),'本月预计电费':display(x.cost,' 元')})}</article>)}
 {r.alerts.slice(0,15).map((x,i)=><small key={i}>{date(x.time)} · {x.name} · {x.alarm?'超阈值':'恢复'} {x.watts} W</small>)}</>}
 {page==='models'&&<>
 {columns({'Token 合计':r.tokens,'今日':r.today,'本月':r.month,'调用次数':r.calls,'错误':r.errors,'缓存命中率':r.hits+r.calls?display(100*r.hits/(r.hits+r.calls),'%'):'—','已报告费用 USD':r.reported?r.actual.toFixed(5):'不可获取','估算费用 USD':r.unknown?'部分缺价':r.estimated.toFixed(5)})}
 {profile&&<><p>当前供应商 · {r.provider}。密钥仅保存在服务端。预算以北京时间计算。</p>
 <select aria-label="模型供应商" value={profile.id} onChange={e=>pick(e.target.value)}>{r.profiles?.map(x=><option value={x.id} key={x.id}>{x.id} · {x.ready?'已配置':'未就绪'}</option>)}</select>
 <p>在服务连接中先检测模型，再选择并保存。</p>
 <button onClick={()=>open?.(24)}>管理模型连接</button>
 <button onClick={()=>open?.(21)}>设置成员额度</button></>}
 <h3>模型对比</h3>{r.compare.map(x=><div className="opsLine" key={x.name}><strong>{x.name}</strong><span>{x.calls} 次 · {x.tokens} tokens · 平均 {display(x.avg,' ms')} · {x.errors} 个错误</span></div>)}
 <h3>最近调用</h3>{r.logs.map((x,i)=><div className="opsLine" key={i}><div>{x.model} · {x.user.slice(0,8)}<small>{date(x.at)} · {x.ms} ms</small></div>{x.error?'失败':x.hit?'缓存':x.estimated?'估算':'已报告'} · {x.tokens} tokens</div>)}</>}
 </section></div>
}
