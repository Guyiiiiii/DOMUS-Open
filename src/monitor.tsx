import {useEffect,useState} from 'react'
import {api} from './files'
import './monitor.css'

type Ping={loss:number|null,ms:number|null}
type Bytes={rx?:number,tx?:number}
type Net=Bytes&{t:number,dev?:string,wan?:boolean,up?:number,cpu?:number,mem?:number,v4:Ping,v6:Ping,down?:number,upload?:number,nas?:number}
type Device=Bytes&{mac:string,ip?:string,name?:string,state?:string,link?:string}
type Label={alias:string,group:string}
type Entry={t:number,label:string,bad:boolean}
type Report={net:Net,history:Net[],devices:Device[],labels:Record<string,Label>,peers:(Bytes&{iface:string,ip:string,hand:number})[],remotePing:Ping,tunnel:string,services:{name:string,detail:string,ms?:number,ok:boolean}[],free:number|null,events:Entry[],active:Entry[]}
const fmt=(v:number|null|undefined,u='')=>v==null?'—':v.toFixed(1)+u
function bytes(v?:number){
 if(v==null)return '—'
 const i=Math.min(4,Math.floor(Math.log2(Math.max(v,1))/10))
 return fmt(v/1024**i,[' B',' KiB',' MiB',' GiB',' TiB'][i])
}
const volume=(x:Bytes)=>'↓ '+bytes(x.rx)+'　↑ '+bytes(x.tx)
const ping=(p:Ping)=>p.loss==null?'未采集':fmt(p.ms,' ms')+' · 丢包 '+fmt(p.loss,'%')
function Card({d,label}:{d:Device,label?:Label}){
 const [msg,set]=useState('')
 return <form onSubmit={async e=>{
  e.preventDefault()
  const fields=new FormData(e.currentTarget)
  try{await api('monitor',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mac:d.mac,alias:fields.get('alias'),group:fields.get('group')})});set('已保存')}
  catch(e){set((e as Error).message)}
 }}>
 <b>{label?.alias||d.name||d.ip||d.mac}</b> · {d.state||'租约记录'}
 <small>{d.ip||'—'} · {d.mac} · {d.link||'连接方式未知'}</small>
 {d.rx!=null&&<small>无线关联期间 {volume(d)}</small>}
 <div><input aria-label="自定义名称" maxLength={32} placeholder="自定义名称" name="alias" defaultValue={label?.alias}/><input aria-label="分类" maxLength={32} name="group" placeholder="分类" defaultValue={label?.group}/><button>保存</button></div>{msg}
 </form>
}
export function Dashboard({page}:{page:number}){
 const [r,set]=useState<Report>(),[failed,fail]=useState(false),[span,range]=useState(120)
 useEffect(()=>{
  const load=()=>api('monitor',{signal:AbortSignal.timeout(6000)}).then(x=>x.json()).then(x=>{set(x);fail(false)}).catch(()=>fail(true))
  load()
  const timer=setInterval(load,15000)
  return ()=>clearInterval(timer)
 },[])
 if(!r?.net)return <section>{failed?'监控接口不可用':'等待首轮采集…'}</section>
 const n=r.net,h=r.history.slice(-span)
 const wan=h.some(x=>x.down!=null)
 const values=h.flatMap(x=>wan?[x.down||0,x.upload||0]:[x.nas||0])
 const max=Math.max(1,...values)
 const graph=(key:'down'|'upload'|'nas',color:string)=><path fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" d={h.map((x,i)=>x[key]==null?'':(h[i-1]?.[key]==null?'M':'L')+(i*600/Math.max(1,h.length-1))+','+(115-110*x[key]!/max)).join(' ')}/>
 const site=r.peers.find(p=>r.tunnel&&p.ip.split(',').includes(r.tunnel+'/32'))
 const blocks=[
 <section key="net"><header><h2>本地 · WAN</h2>{n.wan==null?'未接入':n.wan?'已连接':'已断开'}</header>
 <div className="mhGrid">{[['下行',bytes(n.down)+'/s'],['上行',bytes(n.upload)+'/s'],['CPU',fmt(n.cpu,'%')],['内存',fmt(n.mem,'%')],['运行时间',n.up==null?'—':fmt(n.up/3600,' 小时')],['共享卷可用',fmt(r.free,'%')]].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>
 <p>{n.dev||'WAN'} 接口累计　{volume(n)}</p>
 <p>IPv4　{ping(n.v4)}</p>IPv6　{ping(n.v6)}
 <header><h2>{wan?'下行 / 上行':'NAS 响应延迟'}</h2><select aria-label="趋势范围" value={span} onChange={e=>range(+e.target.value)}>{[30,120,2880].map((v,i)=><option key={v} value={v}>{['15 分钟','1 小时','24 小时'][i]}</option>)}</select></header>
 <small>{wan?'紫色下行 · 绿色上行':'HTTP'} · 峰值 {wan?bytes(Math.max(...values))+'/s':fmt(Math.max(...values),' ms')}</small>
 {values.some(Boolean)?<svg className="mhPlot" viewBox="0 0 600 120" preserveAspectRatio="none">{graph(wan?'down':'nas','var(--purple)')}{wan&&graph('upload','#22b79c')}</svg>:<p>暂无有效样本</p>}
 <small>{new Date(h[0].t).toLocaleTimeString()} — {new Date(n.t).toLocaleTimeString()} · {h.length} 次采样</small></section>,
 <section className="mhDevices" key="devices"><header><h2>设备 · {r.devices.length}</h2></header>
 <small>{n.up!=null?'路由器 邻居、租约及无线关联':'未接入 路由器 · 仅本机可见邻居'}，缓存记录无法确认在线。</small>
 <div className="mhCards">{r.devices.map(d=><Card key={d.mac} d={d} label={r.labels?.[d.mac]}/>)}</div></section>,
 <section key="services"><header><h2>服务健康</h2></header>
 {r.services.map(s=><div className="mhRow" key={s.name}><div>{s.name}<small>{s.detail} · {fmt(s.ms,' ms')}</small></div><b className={s.ok?'ok':'mhBad'}>{s.ok?'可用':'异常'}</b></div>)}
 <small>HTTP 仅验证入口，下载器通过队列接口检测。</small></section>,
 <section key="vpn"><header><h2>双家庭 · WireGuard</h2></header>
 {site?ping(r.remotePing):r.tunnel?'未检测到指定对端':'尚未指定远程对端'}
 {r.peers.map(p=><div className="mhRow" key={p.iface+p.ip}><div>{p===site?'远程':p.iface} · {p.ip}<small>握手 {p.hand?new Date(p.hand).toLocaleString():'未记录'}</small><small>{volume(p)}</small></div>{n.t-p.hand<180000?'近期握手':'在线未知'}</div>)}</section>,
 <section key="alerts"><header><h2>当前提醒 · {r.active.length}</h2></header>
 {r.active.map(e=><p key={e.label} className="mhBad">{e.label}</p>)}
 <h2>异常记录</h2>{!r.events.length&&<p>本次启动以来暂无记录</p>}
 {r.events.map((e,i)=><p key={i}>{e.bad?'异常':'恢复'} · {e.label}<small>{new Date(e.t).toLocaleString()}</small></p>)}</section>]
 const first=page===2?1:page===15?4:page===11?2:0
 return <div className="mhDash"><small>{failed||Date.now()-n.t>90000?'数据已过期 · ':''}上次采集 {new Date(n.t).toLocaleString()} · 30 秒采集一次</small>
 {blocks[first]}{[0,2,3,4,1].filter(i=>i!==first).map(i=>blocks[i])}</div>
}
