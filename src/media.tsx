import {useEffect,useState,useRef} from 'react'
import {ChevronLeft,Film,Play,Search,RefreshCw} from 'lucide-react'
import {api} from './files'
import './media.css'

type Track={burn:boolean,codec:string,channels:number,default:boolean,type:string,index:number,label:string}
type Source={id:string,label:string,tracks:Track[],bitrate:number,range:string}
const description=(s:Source)=>[s.label,s.range,s.bitrate>0?(s.bitrate/1e6).toFixed(1)+' Mbps':'码率未知'].filter(Boolean).join(' · ')
type Item={id:string,source:'mp'|'emby',type:string,title:string,poster:string,backdrop:string,overview:string,year:string,rating:number,position:number,duration:number}
type Detail=Item&{cast:string[],crew?:string[],genres:string[],sources?:Source[],seasons?:number[],tmdb?:string,episodes?:number}
type Task={title:string,state:string,client:string,hash:string,progress:number,speed:string,eta:string}
type Sub={title:string,id:number,season:number,state:string,lack:number,total:number}
type Transfer={title:string,date:string,ok:boolean,episode:string}
const tabs=['我的影院','发现','订阅','下载','整理记录']
const types:Record<string,string>={Series:'电视剧',Movie:'电影',Episode:'剧集',Video:'视频'}
const post=(path:string,b:object)=>api('media/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b),keepalive:true})
function useData<T,>(path:string,interval=0){
 const [state,set]=useState<{path:string,data?:T,error?:string}>({path:''})
 const [rev,reload]=useState(0)
 useEffect(()=>{
  if(!path)return
  let active=true,pending=false
  async function load(){
   if(pending)return
   pending=true
   try{const data=await (await api('media/'+path)).json();if(active)set({path,data})}
   catch(err){if(active)set({path,error:(err as Error).message})}
   finally{pending=false}
  }
  load()
  const timer=interval?setInterval(()=>{if(!document.hidden)load()},interval):undefined
  return ()=>{active=false;clearInterval(timer)}
 },[path,interval,rev])
 const {data,error}=state.path===path?state:{data:undefined,error:undefined}
 return {data,notice:path&&!data?(error?<button className="mcNote" onClick={()=>reload(rev+1)}>{error} · 重试</button>:<p className="mcNote">正在载入…</p>):null}
}
type Open=(x:Item)=>void
function Shelf({label,path,open,more=false,feature=false}:{label:string,path:string,open:Open,more?:boolean,feature?:boolean}){
 const [page,setPage]=useState(1)
 const {data,notice}=useData<Item[]>(path+'&page='+page)
 const top=feature&&data?.[0]
 return <div className="mcShelf">
 {top&&<button className="mcHero" onClick={()=>open(top)} style={{backgroundImage:'linear-gradient(90deg,#151530f5,#191936b5 45%,#22213b11),url("'+(top.backdrop||top.poster)+'")'}}>
 <span>DOMUS_OPEN　 /　{top.source==='mp'?'热门推荐':'家庭影院'}</span><strong>{top.title}</strong>
 <span>{top.year}　{types[top.type]||top.type}　{top.rating>0?'★ '+top.rating.toFixed(1):''}</span>
 <span className="mcPlot">{top.overview}</span><b><Play size={16}/> 查看详情</b></button>}
 <div className="mcLine"><h2>{label}</h2>{more&&<>{page>1&&<button onClick={()=>setPage(page-1)}>上一页</button>}{(data?.length||0)>=20&&<button onClick={()=>setPage(page+1)}>下一页</button>}</>}</div>
 {notice}{data&&!data.length&&<p className="mcNote">暂无内容</p>}
 <div className="mcGrid">{data?.map((x,i)=><button className="mcTile" key={x.id+i} onClick={()=>open(x)}>
 <span className="mcArt"><Film/>{x.poster&&<img loading="lazy" alt="" src={x.poster} onError={e=>e.currentTarget.hidden=true}/>}
 {x.rating>0&&<b>★ {x.rating.toFixed(1)}</b>}{x.position>0&&<progress value={x.position} max={x.duration}/>}</span>
 <strong>{x.title}</strong><span>{x.year}　{types[x.type]||x.type}</span></button>)}</div></div>
}

function preferred(s:Source){
 const a=s.tracks.filter(t=>t.type==='Audio'),t=a.find(t=>t.default)||a[0]
 return t&&(!/^(aac|mp3|opus)$/i.test(t.codec)||t.channels>2)?String(t.index):''
}
function Player({d}:{d:Detail}){
 const sources=d.sources!
 const [src,select]=useState(sources[0]),[audio,sound]=useState(preferred(sources[0])),[sub,subtitle]=useState(''),[error,warn]=useState('')
 const pos=useRef(d.position||0),video=useRef<HTMLVideoElement>(null)
 const burn=sub!==''&&src.tracks.some(t=>t.burn&&String(t.index)===sub)?sub:''
 const [quality,changeQuality]=useState('')
 const args='?id='+d.id+'&src='+src.id+(burn?'&burn='+burn:'')
 const remote=quality?'&mbps='+quality:''
 useEffect(()=>{
  const v=video.current!
  let started=false,last=0
  warn('')
  function report(event:string){
   post('emby/report',{id:d.id,src:src.id,event,position:Math.floor(pos.current),paused:v.paused,original:!audio&&!burn&&!quality}).catch(()=>warn('观看进度未同步'))
  }
  function play(){if(!started){started=true;last=Date.now();report('Playing')}}
  function tick(){if(started){pos.current=v.currentTime;if(Date.now()-last>20000){last=Date.now();report('Playing/Progress')}}}
  function stop(){if(started){started=false;report('Playing/Stopped')}}
  v.onplaying=play;v.ontimeupdate=tick;v.onended=stop
  v.onpause=()=>{if(started&&!v.ended)report('Playing/Progress')}
  window.addEventListener('pagehide',stop)
  return ()=>{stop();window.removeEventListener('pagehide',stop);v.onplaying=v.ontimeupdate=v.onended=v.onpause=null}
 },[src,audio,d.id,burn,quality])
 const options=(type:string)=>src.tracks.filter(t=>t.type===type).map(t=><option key={t.index} value={t.index}>{t.label}{t.burn?' · 图形转码':''}</option>)
 return <div className="mcPlayer"><video key={args+remote+audio} controls playsInline autoPlay ref={video}
 onLoadedMetadata={e=>{if(pos.current)e.currentTarget.currentTime=pos.current}}
 onError={()=>{
  const fallback=src.tracks.find(t=>t.type==='Audio')
  if(!audio&&!quality&&fallback)sound(String(fallback.index))
  else warn('浏览器无法播放此格式，请切换音轨或使用 Emby 客户端')
 }}
 src={'/api/media/emby/video'+args+remote+(audio?'&track='+audio:'')}>
 {sub&&!burn&&<track key={sub} kind="subtitles" label="字幕" ref={el=>{if(el)el.track.mode="showing"}} default src={'/api/media/emby/subtitle'+args+'&track='+sub} onError={()=>warn('字幕加载失败')}/>}</video>
 <div className="mcLine">{sources.length>1&&<select aria-label="版本" value={src.id} onChange={e=>{const next=sources.find(s=>s.id===e.target.value)!;select(next);sound(preferred(next));subtitle('')}}>{sources.map(s=><option key={s.id} value={s.id}>{description(s)}</option>)}</select>}
 <select aria-label="远程画质" value={quality} onChange={e=>changeQuality(e.target.value)}>
 <option value="">原有策略 · 不限速</option><option value="4">远程 720p · 4 Mbps</option>
 <option value="8">远程 1080p · 8 Mbps</option><option value="12">远程 1080p · 12 Mbps</option></select>
 {audio?<span>兼容播放 · AAC 双声道</span>:src.tracks.some(t=>t.type==='Audio')&&<button onClick={()=>sound(String(src.tracks.find(t=>t.type==='Audio')!.index))}>没有声音？切换兼容播放</button>}<select aria-label="音轨" value={audio} onChange={e=>sound(e.target.value)}><option value="">{quality||burn?'默认音轨':'原画 · 默认音轨'}</option><optgroup label="兼容播放">{options('Audio')}</optgroup></select>
 <select aria-label="字幕" value={sub} onChange={e=>{warn('');subtitle(e.target.value)}} disabled={!src.tracks.some(t=>t.type==='Subtitle')}><option value="">{src.tracks.some(t=>t.type==='Subtitle')?'关闭字幕':'此版本没有字幕'}</option>{options('Subtitle')}</select></div>
 <p className="mcNote">源片 · {description(src)}{quality?'。远程档请求转码，实际码率由 Emby 决定。若卡顿请选低码率版本。':''}{(quality||burn||audio)&&/HDR|Dolby/i.test(src.range)?' HDR 转码可能偏色，优先选 SDR 版本。':''}</p>
 {error&&<p role="alert">{error}</p>}<p className="mcNote">如遇格式限制，可在 Emby 原生客户端搜索「{d.title}」。</p></div>
}
type Change=(b:object)=>void
type Resource={choice:string,title:string,size:number,seeds:number,hr:boolean}
function Manual({d,season,change}:{d:Detail,season?:number,change:Change}){
 const sites=useData<{id:number,name:string}[]>('mp/sites')
 const [site,pick]=useState('')
 const results=useData<Resource[]>(site?'mp/resources?id='+d.id+'&type='+encodeURIComponent(d.type)+'&site='+site+(season===undefined?'':'&season='+season):'')
 return <div className="mcInfo"><div><h2>手动下载</h2>
 <p>选择 PT 站搜索资源，再选版本下载。自动订阅由 MoviePilot 按规则匹配，无需同时操作。</p>
 {sites.notice}<div className="mcLine">{sites.data?.map(s=><button key={s.id} aria-pressed={site===String(s.id)} onClick={()=>pick(String(s.id))}>{s.name}</button>)}</div>
 {sites.data?.length===0&&<p>没有启用的站点</p>}
 {results.notice}{results.data?.length===0&&<p>该站暂无匹配资源，可换站搜索。</p>}
 {results.data?.map(r=><div className="mcRow" key={r.choice}><div>{r.title}<br/>{(r.size/1073741824).toFixed(2)} GB · {r.seeds} 做种 {r.hr?' · 有保种要求':''}</div>
 <button className="mcPrimary" onClick={()=>confirm('确认有权下载该版本，并提交给 MoviePilot？\\n'+r.title)&&change({action:'download',choice:r.choice,authorized:true})}>下载此版本</button></div>)}</div></div>
}
function Info({item,open,change}:{item:Item,open:Open,change:Change}){
 const {data:d,notice}=useData<Detail>(item.source+'/detail?id='+item.id+'&type='+encodeURIComponent(item.type))
 const [chosen,choose]=useState<number>(),[playing,play]=useState(false)
 const season=chosen??d?.seasons?.[0]
 const episodes=useData<{title:string,number:number,overview:string}[]>(d?.tmdb&&season!==undefined?'mp/episodes?id='+d.tmdb+'&season='+season:'')
 if(!d)return notice
 return <>{playing&&<Player d={d}/>}
 <div className="mcInfo">{d.poster&&<img src={d.poster} alt=""/>}<div><h2>{d.title}</h2>
 <p>{types[d.type]||d.type}　{d.year}　{d.rating>0?'★ '+d.rating.toFixed(1):''}　{d.genres.join(' / ')} {d.episodes?' · '+d.episodes+' 集':''}</p>
 <p>{d.overview}</p>{!!d.crew?.length&&<p>导演　{d.crew.join(' / ')}</p>}{!!d.cast.length&&<p>演职人员　{d.cast.join(' / ')}</p>}
 <div className="mcLine">{!!d.sources?.length&&!playing&&<button className="mcPrimary" onClick={()=>play(true)}><Play/>{d.position?'继续观看':'播放'}</button>}
 {season!==undefined&&<select aria-label="季度" value={season} onChange={e=>choose(+e.target.value)}>{d.seasons?.map(n=><option key={n} value={n}>第 {n} 季</option>)}</select>}
 {d.source==='mp'&&<button className="mcPrimary" disabled={d.type==='电视剧'&&season===undefined} onClick={()=>confirm('仅限合法授权内容。确认有权获取并订阅《'+d.title+'》'+(season!==undefined?'第 '+season+' 季':'')+'？可能触发自动下载。')&&change({action:'subscribe',authorized:true,id:d.id,type:d.type,season})}>自动订阅</button>}</div></div></div>
 {d.source==='mp'&&(d.type==='电影'||season!==undefined)&&<Manual key={season} d={d} season={season} change={change}/>}
 {episodes.notice}{episodes.data?.map(x=><details key={x.number}><summary>{x.number}　{x.title}</summary>{x.overview}</details>)}
 {d.type==='Series'&&<Shelf label="选集" path={'emby/list?mode=episodes&id='+d.id} more open={open}/>}</>
}
function Queue({tab,change}:{tab:number,change:Change}){
 const a=useData<Sub[]>(tab===2?'mp/subscriptions':'',30000)
 const b=useData<{tasks:Task[],clients:{name:string,type:string}[],failed:number}>(tab===3?'mp/downloads':'',10000)
 const c=useData<Transfer[]>(tab===4?'mp/transfers':'',30000)
 return <><h2>{tabs[tab]}</h2>{a.notice||b.notice||c.notice}
 {a.data?.map(x=><div className="mcRow" key={x.id}><div><strong>{x.title} {x.season?'第 '+x.season+' 季':''}</strong><p>状态 {x.state}　{ x.total?'共 '+x.total+' 集 · 缺 '+x.lack+' 集':''}</p></div>
 <button onClick={()=>change({action:x.state==='P'?'resume':'suspend',id:x.id})}>{x.state==='P'?'恢复':'暂停'}</button>
 <button onClick={()=>confirm('确认取消订阅《'+x.title+'》？')&&change({action:'unsubscribe',id:x.id,confirm:true})}>取消订阅</button></div>)}
 {b.data&&<p>{b.data.clients.map(x=>x.name+' · '+x.type).join(' / ')||'未发现下载器'} {b.data.failed?'部分下载器不可用':''}</p>}
 {b.data?.tasks.map(x=>{
 const run=(action:string)=>change({action,client:x.client,hash:x.hash,confirm:action==='remove'?'remove-with-possible-files':undefined})
 return <div className="mcRow" key={x.client+x.hash}><div><strong>{x.title}</strong><progress value={x.progress} max={100}/>{x.state} · {x.progress.toFixed(1)}%　{x.speed}　剩余 {x.eta||'未知'}　{x.client}</div>
 <button onClick={()=>run('stop')}>暂停</button><button onClick={()=>run('start')}>恢复</button><button onClick={()=>confirm('删除 '+x.client+' 的任务「'+x.title+'」？关联文件也可能被永久删除，无法撤销。')&&run('remove')}>删除</button></div>})}
 {c.data?.map((x,i)=><div className="mcRow" key={i}><div>{x.title}　{x.episode}</div>{x.date}　{x.ok?'已整理':'整理失败'}</div>)}
 {(a.data||b.data?.tasks||c.data)?.length===0&&<p className="mcNote">暂无{tabs[tab]}</p>}</>
}

export function MediaCenter({start}:{start:number}){
 const [tab,set]=useState(start===7?3:[5,6].includes(start)?1:0),[query,input]=useState(''),[q,search]=useState(''),[stack,show]=useState<Item[]>([]),[lib,library]=useState<Item>()
 const [message,say]=useState(''),[rev,reload]=useState(0),[busy,wait]=useState(false)
 const status=useData<{mp:boolean,emby:boolean}>('status',60000),views=useData<Item[]>(tab===0&&!q?'emby/views':'')
 function go(i:number){show([]);set(i);input('');search('');library(undefined);say('')}
 function open(x:Item){show([...stack,x]);say('')}
 async function change(b:object){
  if(busy)return
  wait(true);say('正在提交…')
  try{await post('mp/change',b);reload(rev+1);say('操作已提交，请查看任务状态')}
  catch(e){say((e as Error).message)}finally{wait(false)}
 }
 const key=encodeURIComponent(q),item=stack[stack.length-1]
 return <div className="mc"><div className="mcLine mcBar">
 <form onSubmit={e=>{e.preventDefault();const value=query.trim();go(0);input(value);search(value)}}><Search/><input type="search" placeholder="搜索电影、电视剧和媒体库" maxLength={100} value={query} onChange={e=>input(e.target.value)}/><button>搜索</button></form>
 {status.data&&<span>Emby {status.data.emby?'在线':'不可用'}　MoviePilot {status.data.mp?'在线':'不可用'}</span>}{status.notice}
 <button aria-label="刷新影音" onClick={()=>reload(rev+1)}><RefreshCw/></button></div>
 <div className="mcTabs">{tabs.map((t,i)=><button key={i} aria-pressed={!q&&i===tab} onClick={()=>go(i)}>{t}</button>)}</div>
 {message&&<p role="status">{message}</p>}
 <div inert={busy} key={rev}>
 {item?<><button onClick={()=>{show(stack.slice(0,-1));say('')}}><ChevronLeft/>返回</button><Info key={item.id} item={item} open={open} change={change}/></>:
 q?<div key={q}><Shelf label="我的媒体库" path={'emby/list?mode=search&q='+key} open={open} more/><Shelf label="MoviePilot 搜索" path={'mp/search?q='+key} open={open} more/></div>:
 tab===0?<>{views.notice}<div className="mcLine">{views.data?.map(x=><button key={x.id} aria-pressed={lib?.id===x.id} onClick={()=>library(lib?.id===x.id?undefined:x)}><Film/>{x.title}</button>)}</div>
 {lib?<Shelf key={lib.id} label={lib.title} path={'emby/list?mode=library&id='+lib.id} open={open} more/>:<>
 <Shelf label="继续观看" path="emby/list?mode=resume" open={open}/>
 <Shelf label="最近添加" path="emby/list?mode=latest" feature open={open}/>
 <Shelf label="观看历史" path="emby/list?mode=history" more open={open}/></>}</>:
 tab===1?<Shelf label="热门电影与剧集" path="mp/search?q=" open={open} more feature/>:<Queue key={tab} tab={tab} change={change}/>}
 </div></div>
}
