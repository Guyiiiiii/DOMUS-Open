import {createHash,randomUUID} from 'node:crypto'
import {problem} from './files.mjs'
import {id,items,number,text} from './media-client.mjs'

const types=['电影','电视剧']
const flagged=x=>x===true||x===1||x==='1'||x==='true'
const restricted=x=>flagged(x?.adult)||flagged(x?.is_adult)||/(?:^|[^a-z])(?:adult|xxx|nsfw|r18|18\+|porn)(?:$|[^a-z])|成人|情色|色情|限制级|十八禁|无码|無碼/i.test([x?.category,x?.title,x?.name,x?.original_title].join(' '))
const integer=n=>/^\d+$/.test(text(n))&&Number.isSafeInteger(+n)?+n:null
const keyFor=m=>m.tmdb_id?'tmdb:'+m.tmdb_id:m.douban_id?'douban:'+m.douban_id:m.bangumi_id?'bangumi:'+m.bangumi_id:m.anilist_id?'anilist:'+m.anilist_id:''
const mediaKey=v=>{if(!/^(tmdb|douban|bangumi|anilist):\d{1,12}$/.test(v))problem(400,'无效的媒体编号');return v}
const mediaType=v=>types.includes(v)?v:problem(400,'请选择电影或电视剧')
// MoviePilot's str_filesize uses 1024-based K/M/G and omits "/s".
// A missing/malformed value is unknown; only an explicit zero indicates idle.
function downloadRate(value){
 const input=typeof value==='number'||typeof value==='string'?String(value).trim():''
 const parts=/^(\d+(?:\.\d+)?)\s*([KMGT]?(?:i?B)?)(?:\s*\/\s*s)?$/.exec(input)
 if(!parts||parts[2]==='iB')return null
 const amount=Number(parts[1]),power=['K','M','G','T'].indexOf(parts[2][0])+1
 const rate=Math.round(amount*1024**power)
 return Number.isSafeInteger(rate)?rate:null
}
function speedLabel(bps){
 if(bps==null)return ''
 let value=bps,i=0
 while(value>=1024&&i<4){value/=1024;i++}
 return Number(value.toFixed(2))+' '+['B','KB','MB','GB','TB'][i]+'/s'
}
function downloadTask(x,fallback){
 const raw=typeof x.progress==='number'||typeof x.progress==='string'?String(x.progress).trim():''
 const progress=/^\d+(?:\.\d+)?$/.test(raw)&&Number(raw)<=100?Number(raw):null
 const speedBps=downloadRate(x.dlspeed)
 return {
  hash:text(x.hash),client:text(x.downloader||fallback),title:text(x.title||x.name),state:text(x.state),
  progress,speedBps,speed:speedLabel(speedBps),size:integer(x.size),
  eta:speedBps>0&&progress!==100?text(x.left_time).slice(0,60):''
 }
}
export class MoviePilot{
 id='moviepilot'
 capabilities=['sites','resources','download','search','details','episodes','subscriptions','transfers','clients','downloads','start','stop','remove']
 #art=new Map()
 constructor(client){this.c=client}
 get(path,params,ttl){return this.c.json('mp',path,params,ttl)}
 poster(path){
  if(!path)return ''
  if(/^\/[\w.-]+\.(jpg|png|webp)$/i.test(path))path='https://image.tmdb.org/t/p/w500'+path
  let u
  try{u=new URL(path)}catch{return ''}
  if(!['https:','http:'].includes(u.protocol)||u.port||u.username||u.password||!/(^|\.)((tmdb|themoviedb)\.org|doubanio\.com|bangumi\.tv|bgm\.tv|anilist\.co)$/.test(u.hostname))return ''
  const key=createHash('sha256').update(path).digest('hex')
  if(this.#art.size>=1200)this.#art.delete(this.#art.keys().next().value)
  this.#art.set(key,path)
  return '/api/media/mp/image?id='+key
 }
 image(req,res,key){
  const url=this.#art.get(key)
  if(!url)problem(404,'图片缓存已过期')
  return this.c.pipe(req,res,'poster',url.replace(/^http:/,'https:'),{},'image')
 }
 card(m){
  return {source:'mp',id:keyFor(m),type:text(m.type),title:text(m.title||m.name),year:text(m.year),
   rating:Number(m.vote_average)||0,overview:text(m.overview),poster:this.poster(m.poster_path),backdrop:this.poster(m.backdrop_path)}
 }
 async search(q,page){
  const data=q?await this.get('media/search',{title:q,type:'media',page,count:24},90000):await this.get('recommend/tmdb_trending',{page},300000)
  return items(data).filter(m=>!restricted(m)&&types.includes(m.type)&&keyFor(m)).map(m=>this.card(m))
 }
 async detail(key,type){
  const m=await this.get('media/'+mediaKey(key),{type_name:mediaType(type)},300000)
  if(!m?.title||restricted(m))problem(404,'暂无可用媒体详情')
  const seasons=new Set([...Object.keys(m.seasons||{}),...items(m.season_info).map(x=>x.season_number)].map(Number).filter(n=>Number.isInteger(n)&&n>=0))
  if(!seasons.size&&m.number_of_seasons)for(let i=1;i<=Math.min(300,m.number_of_seasons);i++)seasons.add(i)
  const cast=items(m.actors).map(a=>text(a.name||a)).filter(Boolean)
  const crew=items(m.directors).map(a=>text(a.name||a)).filter(Boolean)
  if(!cast.length&&m.tmdb_id){
   const credits=await this.get('tmdb/credits/'+number(m.tmdb_id)+'/'+type,{},300000).catch(()=>[])
   cast.push(...items(credits).map(c=>text(c.name)).filter(Boolean))
  }
  return {...this.card(m),id:key,type,cast:cast.slice(0,20),crew:crew.slice(0,8),seasons:[...seasons].sort((a,b)=>a-b),
   tmdb:text(m.tmdb_id),runtime:Number(m.runtime)||0,episodes:m.number_of_episodes,genres:items(m.genres).map(g=>text(g.name||g))}
 }
 async episodes(key,season){
  return items(await this.get('tmdb/'+number(key)+'/'+number(season),{},300000)).map(x=>({title:text(x.name),number:x.episode_number,overview:text(x.overview)}))
 }
 async subscriptions(ttl=15000){
  return items(await this.get('subscribe/',{},ttl)).map(x=>({id:x.id,title:text(x.name),year:text(x.year),type:text(x.type),season:x.season,
   poster:this.poster(x.poster),state:text(x.state),total:x.total_episode,lack:x.lack_episode}))
 }
 async transfers(){
  const response=await this.get('history/transfer',{page:1,count:30},15000)
  return items(response.data?.list).map(x=>({title:text(x.title),date:text(x.date),episode:text(x.seasons)+text(x.episodes),ok:x.status===true||x.status===1}))
 }
 async clients(){
  return items(await this.get('download/clients',{},60000)).map(x=>({name:text(x.name),type:text(x.type)}))
 }
 async directories(){
  try{
   const rows=await this.get('download/paths',{},30000)
   if(!Array.isArray(rows))problem(502,'下载路径格式有误，请核对 MoviePilot 版本')
   return rows
  }catch(e){
   if(e.status!==404)throw e
   return null
  }
 }
 async downloads(ttl=1250){
  const clients=await this.clients()
  const results=await Promise.allSettled((clients.length?clients:[{name:''}]).map(async({name})=>{
   const value=await this.get('download/',{name},ttl)
   if(!Array.isArray(value)&&!Array.isArray(value?.Items))problem(502,'下载器返回的队列格式异常，请刷新重试')
   return items(value)
  }))
  if(results.every(r=>r.status==='rejected'))throw results[0].reason
  const tasks=results.flatMap((r,i)=>r.status==='fulfilled'?r.value.filter(x=>x&&typeof x==='object').map(x=>downloadTask(x,clients[i]?.name)):[])
  return {clients,tasks,failed:results.filter(r=>r.status==='rejected').length}
 }
 #choices=new Map()
 choice(key){
  const x=this.#choices.get(key)
  if(!x||x.until<Date.now())problem(409,'资源已过期，请重新搜索')
  return {title:x.title,year:x.year,size:x.size,release:x.release,hr:x.hr,type:x.type}
 }
 async sites(){
  const sites=items(await this.get('site/',{},30000)).filter(x=>flagged(x.is_active)&&integer(x.id)>0&&!restricted(x))
  return sites.map(x=>({id:Number(x.id),name:text(x.name)||'站点 '+x.id,automation:x.allow_automation===true}))
 }
 async siteStatus(id){
  if(!/^[1-9]\d*$/.test(id||''))problem(409,'未配置获授权的站点')
  const site=(await this.sites()).find(x=>String(x.id)===id)
  if(!site)problem(404,'未找到启用的站点')
  const result=await this.get('site/test/'+site.id,{},60000)
  return {name:site.name,online:result.success===true}
 }
 async resources(key,type,season,site){
  const selected=(await this.sites()).find(x=>x.id===number(site))
  if(!selected)problem(400,'请选择启用的站点')
  const d=await this.detail(key,type)
  const result=await this.get('search/media/'+key,{mtype:type,title:d.title,year:d.year,season:type==='电视剧'?number(season):undefined,sites:String(selected.id)},60000)
  const rows=items(result?.data??result)
  if(!Array.isArray(result?.data??result)&&!Array.isArray(result?.data?.Items))problem(502,'站点搜索没有返回可用列表')
  if(rows.length&&!rows.some(r=>r.torrent_info))problem(502,'无法识别站点资源格式')
  const now=Date.now()
  for(const [k,v] of this.#choices)if(v.until<now)this.#choices.delete(k)
  return rows.filter(r=>{
   const t=r?.torrent_info,m=r?.media_info
   if(!t||!m||integer(t.site)!==selected.id||restricted(t)||restricted(m))return false
   const [source,id]=key.split(':')
   return (!m[source+'_id']||String(m[source+'_id'])===id)&&(!types.includes(m.type)||m.type===type)
  }).slice(0,100).map(r=>{
   const t=r.torrent_info,choice=randomUUID()
   const hr=flagged(t.hit_and_run),size=integer(t.size)||0
   if(this.#choices.size>=400)this.#choices.delete(this.#choices.keys().next().value)
   this.#choices.set(choice,{until:now+600000,title:d.title,type,year:d.year,release:text(t.title),hr,size,body:{media_in:r.media_info,torrent_in:t}})
   return {choice,title:text(t.title),size,seeds:integer(t.seeders),hr}
  })
 }
 async change(b,verifiedPath){
  const {action}=b||{}
  let path,method,params={},body
  if(action==='download'){
   if(b.authorized!==true)problem(400,'请确认下载授权')
   const chosen=this.#choices.get(b.choice)
   if(!chosen||chosen.until<Date.now())problem(409,'资源已过期，请重新搜索')
   this.#choices.delete(b.choice)
   body=verifiedPath?{...chosen.body,save_path:verifiedPath}:chosen.body;method='POST';path='download/'
  }else if(action==='subscribe'){
   if(b.authorized!==true)problem(400,'请确认内容授权')
   const detail=await this.detail(b.id,b.type)
   const [source,value]=b.id.split(':')
   const field={tmdb:'tmdbid',douban:'doubanid',bangumi:'bangumiid',anilist:'anilistid'}[source]
   body={name:detail.title,type:detail.type,year:detail.year||undefined,[field]:source==='douban'?value:Number(value)}
   if(detail.type==='电视剧')body.season=number(b.season)
   path='subscribe/';method='POST'
  }else if(['suspend','resume','unsubscribe'].includes(action)){
   const sub=number(b.id)
   if(!(await this.subscriptions(0)).some(x=>x.id===sub))problem(404,'订阅已变化，请刷新')
   if(action==='unsubscribe'){
    if(b.confirm!==true)problem(400,'请确认取消订阅')
    path='subscribe/'+sub;method='DELETE'
   }else{path='subscribe/status/'+sub;method='PUT';params.state=action==='suspend'?'P':'R'}
  }else if(['start','stop','remove'].includes(action)){
   if(action==='remove'&&b.confirm!=='remove-with-possible-files')problem(400,'请确认可能删除文件')
   const hash=id(b.hash)
   const match=(await this.downloads(0)).tasks.filter(x=>x.client===b.client&&x.hash===hash)
   if(match.length!==1||!b.client)problem(409,'任务或下载器已变化')
   params.name=b.client
   path='download/'+(action==='remove'?'':action+'/')+hash
   method=action==='remove'?'DELETE':'GET'
  }else problem(400,'未知操作')
  const result=await this.c.json('mp',path,params,0,{method,body})
  if(result?.success!==true)problem(502,'操作结果未确认，请刷新')
  this.c.clear()
  return {ok:true,...(action==='download'?{downloadId:text(result.data?.download_id)}:{})}
 }
}
