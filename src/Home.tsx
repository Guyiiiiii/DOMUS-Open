import {useEffect,useState} from 'react'
import {ArrowDownLeft,ArrowUpRight,Folder,Images,Network,HardDrive,Radio,CheckCircle2,ChevronRight,TriangleAlert} from 'lucide-react'
import {api,demo} from './client'
import {Landscape} from './Art'

type Sample={d?:number;u?:number}
type Overview={
 devices:{title:string}[]
 network?:{wan?:boolean;down?:number;up?:number;free?:number;history:Sample[];services?:{name:string;ok:boolean}[];alerts?:{label:string}[]}
}
const speed=(bytes?:number)=>typeof bytes==='number'&&Number.isFinite(bytes)?(bytes*8/1e6).toFixed(1):'—'
function Plot({samples}:{samples:Sample[]}){
 const data=samples.filter(x=>Number.isFinite(x.d)&&Number.isFinite(x.u))
 const max=Math.max(1,...data.flatMap(x=>[x.d!,x.u!]))*1.15
 if(data.length<2)return <div className="noSignal"><Radio/><p>连接路由采集源后显示趋势</p></div>
 const path=(key:'d'|'u')=>{
  const pts=data.map((p,i)=>[i*660/(data.length-1),146-142*p[key]!/max])
  return pts.reduce((d,[x,y],i)=>i===0?'M0 '+y:d+' C'+((x+pts[i-1][0])/2)+' '+pts[i-1][1]+' '+((x+pts[i-1][0])/2)+' '+y+' '+x+' '+y,'')
 }
 return <svg className="homeChart" viewBox="0 0 660 154" preserveAspectRatio="none" role="img" aria-label="近期下载和上传速率趋势">
  <defs><linearGradient id="jade" x2="0" y2="1"><stop stopColor="var(--accent)" stopOpacity=".26"/><stop offset="1" stopColor="var(--accent)" stopOpacity="0"/></linearGradient></defs>
  {[16,59,102,145].map(y=><path key={y} d={'M0 '+y+'H660'} stroke="var(--line)" strokeDasharray="5 4"/>)}
  <path d={path('d')+' V154H0Z'} fill="url(#jade)"/>
  {(['d','u'] as const).map(k=><path key={k} d={path(k)} fill="none" stroke={k==='d'?'var(--accent)':'var(--amber)'} strokeWidth="2.7" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>)}
 </svg>
}
export function Home({go}:{go:(name:string)=>void}){
 const [data,set]=useState<Overview>(),[warning,fail]=useState('')
 useEffect(()=>{
  const controller=new AbortController()
  async function read(){
   try{
    const v=await (await api('overview',{signal:controller.signal})).json()
    if(!controller.signal.aborted){set(v);fail('')}
   }catch(e){if(!controller.signal.aborted)fail((e as Error).message)}
  }
  void read()
  const timer=demo?undefined:setInterval(read,30000)
  return ()=>{controller.abort();clearInterval(timer)}
 },[])
 if(!data)return <section aria-live="polite">{warning||'正在读取概览…'}</section>
 const n=data.network,services=n?.services||[],alerts=n?.alerts||[],free=n?.free
 const used=typeof free==='number'?Math.max(0,Math.min(100,Math.round(100-free))):null
 return <div className="overview">
  {warning&&<p role="alert">{warning}</p>}
  <section className="greeting">
   <Landscape index={7} wide/>
   <div className="mist"/>
   <div className="intro">
    <span className="eyebrow"><i className="dot"/>{demo?'离线演示':'本地空间'}</span>
    <h2>{alerts.length?'有 '+alerts.length+' 条提醒待查看':services.length&&services.every(x=>x.ok)?'一切运行正常':'欢迎回来'}</h2>
    <div className="heroFacts"><span>{data.devices?.length??0} 台设备</span><span>{services.filter(x=>x.ok).length} 项服务在线</span></div>
    <button onClick={()=>go('network')}>查看网络 <ArrowUpRight/></button>
   </div>
  </section>
  <div className="homeGrid">
   <section className="plotCard">
    <div className="split"><h2>网络流量</h2><small>{demo?'模拟趋势':'最近采样'}</small></div>
    <div className="rates"><div><span><ArrowDownLeft/>下载</span><strong>{speed(n?.down)}</strong> Mbps</div><div><span><ArrowUpRight/>上传</span><strong>{speed(n?.up)}</strong> Mbps</div></div>
    <Plot samples={n?.history||[]}/>
   </section>
   <section className="diskCard">
    <div className="split"><h2>本地存储</h2><HardDrive/></div>
    <div className="ring"><svg viewBox="0 0 140 140" aria-hidden="true">
     <circle cx="70" cy="70" r="59" fill="none" stroke="var(--soft)" strokeWidth="11"/>
     {used!=null&&<circle cx="70" cy="70" r="59" fill="none" stroke="var(--accent)" strokeWidth="11" strokeLinecap="round" pathLength="100" strokeDasharray={used+' 100'} transform="rotate(-90 70 70)"/>}
    </svg><div><b>{used==null?'—':used+'%'}</b><small>已使用</small></div></div>
    <button className="textBtn" onClick={()=>go('files')}>打开文件 <ChevronRight/></button>
   </section>
  </div>
  <div className="tiles">
   <button onClick={()=>go('files')}><Folder/><span><strong>文件空间</strong><small>目录与预览</small></span><ArrowUpRight/></button>
   <button onClick={()=>go('photos')}><Images/><span><strong>相册</strong><small>整理与收藏</small></span><ArrowUpRight/></button>
   <button onClick={()=>go('network')}><Network/><span><strong>节点测速</strong><small>检查连接延迟</small></span><ArrowUpRight/></button>
  </div>
  {services.length>0&&<section className="serviceList"><h2>服务状态</h2>{services.map((s,i)=><div className="split" key={i}><span>{s.name}</span><span>{s.ok?<CheckCircle2/>:<TriangleAlert/>}{s.ok?'正常':'待检查'}</span></div>)}</section>}
 </div>
}
