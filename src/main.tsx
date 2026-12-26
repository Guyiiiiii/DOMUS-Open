import {createRoot} from 'react-dom/client'
import {Component,useState,useEffect,type ReactNode} from 'react'
import {House,Folder,Images,Clapperboard,Activity,UsersRound,Settings,Menu,X,Moon,Sun,ArrowUpRight,ChevronRight,LogOut,Plug,Boxes,ChartNoAxesCombined,MessageSquareText,Zap,RefreshCw,Command,Info,ShieldCheck,Monitor,ChartSpline,PanelLeftClose,PanelLeftOpen,LayoutGrid} from 'lucide-react'
import {demo,api,bindSession,postJSON} from './client'
import {Mark,Landscape} from './Art'
import {Home} from './Home'
import {Network} from './Network'
import {FileCenter} from './files'
import {Gallery} from './gallery'
import {MediaCenter} from './media'
import {Dashboard} from './monitor'
import {FamilyCenter} from './family'
import {Hub} from './centers'
import {Assistant,useAssistant} from './assistant'
import {Operations} from './operations'
import {Connections} from './Connections'
import {Welcome} from './Welcome'
import './design.css'
import './welcome.css'

type Session={authenticated:boolean;owner:boolean;configured:boolean;subject?:string}
const menu=[
 {id:'home',name:'首页',label:'首页',icon:House,sample:true},
 {id:'files',name:'文件',icon:Folder,sample:true},
 {id:'media',name:'影音',icon:Clapperboard},
 {id:'photos',name:'相册',icon:Images,sample:true},
 {id:'network',name:'网络',icon:Activity,sample:true},
 {id:'family',name:'家庭',icon:UsersRound},
 {id:'assistant',name:'家庭助手',icon:MessageSquareText},
 {id:'settings',name:'设置',icon:Settings,sample:true}
]
const tools=[
 {id:'connections',name:'服务连接',detail:'影音、能源与模型服务的授权',icon:Plug},
 {id:'operations',name:'运维与备份',detail:'本机任务、备份与检查记录',icon:Boxes},
 {id:'energy',name:'能源',detail:'功率、电量与告警',icon:Zap},
 {id:'automation',name:'自动化',detail:'任务与 Webhook',icon:Command},
 {id:'models',name:'模型用量',detail:'模型统计、用量与费用',icon:ChartNoAxesCombined},
 {id:'pt',name:'站点状态',detail:'检查已配置的媒体服务',icon:ShieldCheck},
 {id:'about',name:'关于',detail:'DOMUS Open · MIT · guyi',icon:Info}
]
const overview={id:'overview',name:'家庭概览',icon:ChartSpline,sample:true}
const routes=[...menu,overview,...tools,{id:'devices',name:'网络',icon:Monitor},{id:'router',name:'网络',icon:Activity}]
const legacy:Record<number,string>={0:'home',1:'devices',2:'devices',3:'files',4:'network',5:'media',6:'pt',7:'media',8:'media',11:'devices',12:'automation',13:'settings',14:'photos',18:'assistant',20:'operations',21:'family',22:'energy',23:'models'}
const go=(name:string)=>{location.hash='/'+name}
const jump=(id:number)=>go(id===24?'connections':legacy[id]||'home')
function route(){
 const current=location.hash.slice(1).replace(/^\//,'')
 return (demo?[...menu.filter(x=>x.sample),overview]:routes).find(x=>x.id===current)||menu[0]
}
function Brand(){return <span className="wordmark"><Mark/> DOMUS <span>Open</span></span>}
function Login({ready}:{ready:(value:Session)=>void}){
 const [error,fail]=useState(''),[busy,wait]=useState(false),[initial,set]=useState(true)
 async function check(){
  const state=await (await api('session')).json()
  bindSession(state.subject);set(state.configured)
  if(state.authenticated)ready(state)
 }
 useEffect(()=>{void check().catch(()=>fail('无法连接服务，请核对启动状态。'))},[])
 async function submit(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault()
  const f=e.currentTarget,vals=new FormData(f)
  wait(true);fail('')
  try{await postJSON('login',{name:vals.get('name'),password:vals.get('password')});await check()}
  catch(error){fail((error as Error).message)}
  finally{wait(false);f.querySelector<HTMLInputElement>('input[type=password]')!.value=''}
 }
 return <div className="entry"><section><div className="welcome"><Landscape index={7}/></div>
  <form onSubmit={submit}>
   <Brand/><h1>{initial?'登录家庭空间':'首次使用'}</h1>
   {initial?<><label>账号<input name="name" autoComplete="username" placeholder="账号名称" required/></label>
    <label>密码<input name="password" autoComplete="current-password" type="password" required/></label>
    <button className="solid" disabled={busy}>{busy?'验证中…':'登录'}<ChevronRight/></button></>:<p>请在服务器终端执行 pnpm run init，完成后重新启动。</p>}
   {error&&<p role="alert">{error}</p>}
  </form></section></div>
}
function Talk(){
 const session=useAssistant()
 return <section><Assistant session={session} open={jump}/></section>
}
function SettingsPanel({dark,toggle}:{dark:boolean;toggle:()=>void}){
 return <div className="settings">
  <section className="split"><span><strong>外观</strong><small>{dark?'深色模式':'浅色模式'}</small></span><button onClick={toggle}>{dark?<Sun/>:<Moon/>}切换主题</button></section>
  {!demo&&<section className="toolList">{tools.map(x=><button key={x.id} onClick={()=>go(x.id)}><x.icon/><span><strong>{x.name}</strong><small>{x.detail}</small></span><ChevronRight/></button>)}</section>}
  {demo&&<About/>}
 </div>
}
function About(){return <section className="about"><Brand/><h2>一个可以自己托管的家庭空间</h2>
 <p>文件、照片和网络工具在同一个界面中使用。实际服务按需连接，凭据只在服务端保存。</p>
 {demo&&<p>当前是离线演示。文件、风景图、网络数据和延迟均为示例，刷新后会重置。上传、下载和节点切换已停用。</p>}
 <small>创作者 guyi　 ·　MIT License</small>
 </section>}
function Body({id,dark,toggle}:{id:string;dark:boolean;toggle:()=>void}){
 if(id==='home')return <Welcome/>
 if(id==='overview')return <Home go={go}/>
 if(id==='files')return <FileCenter/>
 if(id==='photos')return <Gallery/>
 if(id==='network')return <Network/>
 if(id==='settings')return <SettingsPanel dark={dark} toggle={toggle}/>
 if(demo)return <About/>
 if(id==='media')return <MediaCenter start={8}/>
 if(id==='family')return <FamilyCenter/>
 if(id==='assistant')return <Talk/>
 if(id==='devices')return <Dashboard page={1}/>
 if(id==='connections')return <Connections/>
 if(id==='operations')return <Operations/>
 if(id==='automation'||id==='router'||id==='pt'||id==='energy'||id==='models')return <Hub page={id} open={jump} toggle={toggle}/>
 return <About/>
}
class Boundary extends Component<{children:ReactNode},{failed:boolean}>{
 state={failed:false}
 static getDerivedStateFromError(){return {failed:true}}
 render(){return this.state.failed?<section role="alert"><h2>这个页面暂时无法显示</h2><p>请核对本机配置后重试。</p><button onClick={()=>this.setState({failed:false})}><RefreshCw/>重试</button></section>:this.props.children}
}
function Shell(){
 const [page,view]=useState(route),[drawer,show]=useState(false),[dark,theme]=useState(()=>!demo&&localStorage.getItem('domus-open.theme')==='dark')
 useEffect(()=>{
  function change(){view(route());show(false);window.scrollTo(0,0)}
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape')show(false)}
  window.addEventListener('hashchange',change);window.addEventListener('keydown',key)
  return()=>{window.removeEventListener('hashchange',change);window.removeEventListener('keydown',key)}
 },[])
 useEffect(()=>{document.documentElement.dataset.theme=dark?'dark':'light';if(!demo)localStorage.setItem('domus-open.theme',dark?'dark':'light')},[dark])
 const toggle=()=>theme(v=>!v)
 const [folded,fold]=useState(false)
 const cover=page.id==='home'
 const network=['network','devices','router'].includes(page.id)
 const active=page.id==='overview'?'home':network?'network':tools.some(x=>x.id===page.id)?'settings':page.id
 async function logout(){try{await postJSON('logout',{});location.reload()}catch(e){alert((e as Error).message)}}
 return <div className={'layout'+(cover?' frontPage':'')+(folded?' folded':'')}>
  {drawer&&<button type="button" aria-label="收起侧栏" className="scrim" onClick={()=>show(false)}/>}
  <aside className={'rail'+(drawer?' reveal':'')}><div className="brandLine"><Brand/><button className="mobileIcon" onClick={()=>show(false)} aria-label="关闭菜单"><X/></button></div>
   <nav aria-label="主要导航">{menu.filter(x=>!demo||x.sample).map(x=>
    <a key={x.id} href={'#/'+x.id} aria-current={active===x.id?'page':undefined} onClick={()=>show(false)}><x.icon/>{x.label||x.name}</a>)}</nav>
   <div className="railEnd"><span className="avatar">{demo?<Monitor/>:<ShieldCheck/>}</span><span><strong>{demo?'演示空间':'本地空间'}</strong><small>{demo?'虚构数据':'所有者'}</small></span>
    {!demo&&<button aria-label="退出登录" onClick={logout}><LogOut/></button>}</div>
  </aside>
  <main><div className="topline"><button className="mobileIcon" aria-label="展开菜单" aria-expanded={drawer} onClick={()=>show(true)}><Menu/></button>
   {cover?<span className="coverMini"><Mark/></span>:<span className="crumb">DOMUS <ChevronRight/> {page.name}</span>}<div className="actions">
    {demo&&<span className="demoLabel"><i className="dot"/>离线演示</span>}
    <a className="headLink" title="家庭概览" aria-label="家庭概览" href="#/overview"><ChartSpline/></a>
    <button aria-label={dark?'切换浅色模式':'切换深色模式'} title="切换主题" onClick={toggle}>{dark?<Sun/>:<Moon/>}</button>
    <a className="headLink" title="设置" aria-label="打开设置" href="#/settings"><Settings/></a>
    <button className="railFold" aria-label={folded?'展开侧栏':'收起侧栏'} onClick={()=>fold(v=>!v)}>{folded?<PanelLeftOpen/>:<PanelLeftClose/>}</button>
   </div>
  </div><div className="content">
   {!cover&&<div className="pageHead"><h1>{page.name}</h1>
    {network&&!demo&&<nav className="subnav">{[['network','软路由'],['devices','设备与监控'],['router','网关状态']].map(([id,label])=>
     <a key={id} href={'#/'+id} aria-current={page.id===id?'page':undefined}>{label}</a>)}</nav>}
    {tools.some(t=>t.id===page.id)&&<button onClick={()=>go('settings')}>返回设置<ArrowUpRight/></button>}
   </div>}
   <Boundary key={page.id}><Body id={page.id} dark={dark} toggle={toggle}/></Boundary>
  </div></main>
  {!drawer&&<nav className="quickDock" aria-label="移动导航">
   {menu.filter(x=>['home','files','photos','network'].includes(x.id)).map(x=>
    <a key={x.id} href={'#/'+x.id} aria-current={active===x.id?'page':undefined}><x.icon/>{x.label||x.name}</a>)}
   <button aria-label="更多页面" onClick={()=>show(true)}><LayoutGrid/>更多</button>
  </nav>}
 </div>
}
function App(){
 const [session,login]=useState<Session>()
 useEffect(()=>{const reset=()=>login(undefined);window.addEventListener('expired',reset);return()=>window.removeEventListener('expired',reset)},[])
 if(demo)return <Shell/>
 if(!session?.authenticated)return <Login ready={login}/>
 if(!session.owner)return <div className="member"><Brand/><FamilyCenter standalone/></div>
 return <Shell/>
}
createRoot(document.getElementById('root')!).render(<App/>)
