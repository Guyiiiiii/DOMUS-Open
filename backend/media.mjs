import {MediaClient,id,number,items,text} from './media-client.mjs'
import {downloads} from './downloads.mjs'
import {playback} from './playback.mjs'
import {subtitles,trackSettings} from './subtitles.mjs'
import {MoviePilot} from './moviepilot.mjs'
import {problem} from './files.mjs'

const fields='Overview,Genres,People,MediaSources,SeriesPrimaryImage,ProviderIds'
const videoTypes=['Movie','Episode','Video']
const seconds=t=>Math.max(0,Math.floor(Number(t)/1e7)||0)
function card(x){
 const poster=x.ImageTags?.Primary?x.Id:x.SeriesId
 return {source:'emby',id:id(x.Id),title:text(x.SeriesName?x.SeriesName+' · '+(x.IndexNumber??'')+' '+x.Name:x.Name),
  type:text(x.Type),year:text(x.ProductionYear),rating:Number(x.CommunityRating)||0,overview:text(x.Overview),
  poster:poster?'/api/media/emby/image?id='+id(poster):'',backdrop:x.BackdropImageTags?.length?'/api/media/emby/image?wide=1&id='+x.Id:'',
  position:seconds(x.UserData?.PlaybackPositionTicks),duration:seconds(x.RunTimeTicks)}
}
export class Emby{
 id='emby'
 capabilities=['libraries','latest','resume','history','search','play','subtitles','audio','progress']
 constructor(c){this.c=c}
 get user(){return 'Users/'+this.c.user()+'/'}
 get(path,params,ttl){return this.c.json('emby',path,params,ttl)}
 async views(){return items((await this.get(this.user+'Views')).Items).map(card)}
 async list(mode,q,parent,page){
  const base=this.user+'Items',params={Limit:24,Fields:'Overview,SeriesPrimaryImage',IncludeItemTypes:'Movie,Episode,Video',StartIndex:(page-1)*24}
  let path=base
  switch(mode){
   case 'latest':path+='/Latest';params.GroupItems=false;break
   case 'resume':path+='/Resume';params.MediaTypes='Video';break
   case 'history':Object.assign(params,{Recursive:true,Filters:'IsPlayed',SortBy:'DatePlayed',SortOrder:'Descending'});break
   case 'library':params.ParentId=id(parent);break
   case 'search':if(!q)problem(400,'请输入片名');params.SearchTerm=q;break
   case 'episodes':path='Shows/'+id(parent)+'/Episodes';params.UserId=this.c.user();break
   default:problem(400,'未知媒体列表')
  }
  if(['library','search'].includes(mode))Object.assign(params,{Recursive:true,IncludeItemTypes:'Movie,Series,Video'+(q?',Episode':'')})
  const data=await this.get(path,params,15000)
  return items(data.Items??data).map(card)
 }
 async item(key){return this.get(this.user+'Items/'+id(key),{Fields:fields},15000)}
 async detail(key){
  const x=await this.item(key)
  const sources=videoTypes.includes(x.Type)?items(x.MediaSources):[]
  let match
  if(['Movie','Episode','Series'].includes(x.Type)){
   // Episode provider IDs identify the episode, not the series.
   const episode=x.Type==='Episode'
   const parent=episode?(x.SeriesId?await this.item(x.SeriesId).catch(()=>null):null):x
   const tmdb=text(parent?.ProviderIds?.Tmdb)
   match={title:text(parent?.Name||x.SeriesName),year:text(parent?.ProductionYear),type:x.Type==='Movie'?'电影':'电视剧',
    id:/^\d{1,12}$/.test(tmdb)?'tmdb:'+tmdb:undefined,
    season:episode&&Number.isInteger(x.ParentIndexNumber)?x.ParentIndexNumber:undefined}
  }
  return {...card(x),match,cast:items(x.People).slice(0,20).map(p=>text(p.Name)),genres:items(x.Genres).map(text),
   sources:sources.map(s=>{
    const video=items(s.MediaStreams).find(t=>t.Type==='Video')
    return {id:id(s.Id),container:text(s.Container),video:text(video?.Codec||s.VideoCodec),duration:seconds(s.RunTimeTicks||x.RunTimeTicks),bitrate:Number(s.Bitrate)||0,range:text(video?.VideoRange||video?.ExtendedVideoType),label:text(s.Container)+' · '+(s.Width||'')+' '+text(video?.Codec||s.VideoCodec),
    tracks:items(s.MediaStreams).filter(t=>t.Type==='Audio'||t.Type==='Subtitle').map(t=>({
     burn:t.Type==='Subtitle'&&!t.IsTextSubtitleStream&&!/^(srt|subrip|ass|ssa|webvtt|vtt)$/i.test(t.Codec),lang:text(t.Language),external:!!t.IsExternal,codec:text(t.Codec),channels:t.Channels,index:t.Index,type:t.Type,label:text(t.DisplayTitle||t.Language||t.Codec),default:!!t.IsDefault
    }))}})}
 }
 async source(key,src){
  const d=await this.detail(key),s=d.sources.find(x=>x.id===id(src))
  if(!s)problem(403,'媒体源不可用')
  return s
 }
 async stream(req,res,key,p,subtitle){
  const s=await this.source(key,p.get('src')),track=p.get('track')
  if(track!==null&&!s.tracks.some(t=>t.type===(subtitle?'Subtitle':'Audio')&&!t.burn&&t.index===number(track)))problem(400,'无效轨道')
  if(subtitle)return this.c.pipe(req,res,'emby','Videos/'+key+'/'+s.id+'/Subtitles/'+number(track)+'/Stream.vtt',{},'subtitle')
  const limit=p.get('mbps')
  if(limit!==null&&!['4','8','12'].includes(limit))problem(400,'无效远程档位')
  const burn=p.get('burn'),direct=track===null&&burn===null&&limit===null
  const params={MediaSourceId:s.id,Static:direct,UserId:this.c.user()}
  if(burn!==null){
   if(!s.tracks.some(t=>t.burn&&t.index===number(burn)))problem(400,'图形字幕不可用')
   Object.assign(params,{SubtitleStreamIndex:number(burn),SubtitleMethod:'Encode',VideoCodec:'h264',AudioCodec:'aac',MaxAudioChannels:2})
  }
  if(track!==null)Object.assign(params,{AudioStreamIndex:number(track),VideoCodec:'h264',AudioCodec:'aac',MaxAudioChannels:2,AudioChannels:2,AudioBitRate:192000,EnableAutoStreamCopy:true})
  if(limit!==null)Object.assign(params,{
   VideoCodec:'h264',AudioCodec:'aac',MaxAudioChannels:2,AudioChannels:2,AudioBitRate:192000,
   VideoBitRate:Number(limit)*1000000-192000,MaxWidth:limit==='4'?1280:1920,MaxHeight:limit==='4'?720:1080,
   EnableAutoStreamCopy:false,AllowVideoStreamCopy:false
  })
  return this.c.pipe(req,res,'emby','Videos/'+key+'/stream'+(direct?'':'.mp4'),params,'video')
 }
 async report(b,session){
  const action=['Playing','Playing/Progress','Playing/Stopped'].find(a=>a===b?.event)
  if(!action)problem(400,'无效播放事件')
  const s=await this.source(b.id,b.src)
  await this.c.json('emby','Sessions/'+action,{},0,{method:'POST',body:{PlaySessionId:session,ItemId:b.id,MediaSourceId:s.id,PositionTicks:number(b.position)*1e7,IsPaused:b.paused===true,PlayMethod:b.original?'DirectStream':'Transcode'}})
  if(action==='Playing/Stopped')this.c.clear()
  return {ok:true}
 }
}
export function mediaRoutes(providers,readJSON,json,tokens,config={}){
 const {members,guard,transport=fetch}=config
 const c=new MediaClient(transport,tokens),m=new MoviePilot(c),e=new Emby(c)
 const limit=Number(process.env.DOMUS_OPEN_MEDIA_TRANSCODE_LIMIT??1)
 const player=playback(e,[0,1,2].includes(limit)?limit:0,config.active)
 const subs=subtitles(e)
 const queue=downloads({members,spaces:config.spaces,m,e,downloadMount:config.downloadMount,volumeOnly:guard?.volumeOnly})
 if(!config.member&&config.tools)Object.assign(config.tools,{queue,subs})
 providers.register(m).register(e)
 return async(req,res,url,uid='owner')=>{
  await c.authorize()
  const p=url.searchParams,key=p.get('id'),q=(p.get('q')||'').trim(),page=number(p.get('page')||1)
  if(q.length>100||!page||page>500)problem(400,'关键词过长或页码无效')
  let result
  switch(req.method+' '+url.pathname.slice('/api/media/'.length)){
   case 'GET status':{
    const check=fn=>fn().then(()=>true,()=>false)
    const [mp,emby]=await Promise.all([config.member?false:check(()=>m.clients()),check(()=>e.views())])
    result={mp,emby};break
   }
   case 'GET mp/sites':result=m.sites();break
   case 'GET mp/resources':result=m.resources(key,p.get('type'),p.get('season'),p.get('site'));break
   case 'GET mp/search':result=m.search(q,page);break
   case 'GET mp/detail':result=m.detail(key,p.get('type'));break
   case 'GET mp/episodes':result=m.episodes(key,p.get('season'));break
   case 'GET mp/image':return m.image(req,res,key)
   case 'GET mp/downloads':result=queue.queue(uid);break
   case 'GET mp/targets':result=queue.destinations(uid,req);break
   case 'GET mp/transfers':result=m.transfers();break
   case 'GET mp/subscriptions':result=m.subscriptions();break
   case 'POST mp/change':{
    const b=await readJSON(req)
    if(b?.action==='remove')problem(409,'当前版本未核实保留数据的移除方式。请改用隐藏。')
    if(b?.action==='hide')result=queue.hide(uid,b)
    else if(b?.action==='review')result=queue.review(uid,b)
    else if(b?.action==='download')result=queue.enqueue(uid,b,req)
    else if(b?.action==='refresh'){
     await guard.confirm(uid,req,b)
     if(b.confirm!==true)problem(400,'请先确认刷新媒体库')
     await c.json('emby','Library/Refresh',{},0,{method:'POST'})
     c.clear();result={ok:true,message:'已请求 Emby 刷新，完成后再核对入库。'}
    }else result=m.change(b)
    break
   }
   case 'POST emby/plan':result=player.start(await readJSON(req));break
   case 'POST emby/close':result=player.close(id((await readJSON(req)).session));break
   case 'GET emby/play':return player.serve(req,res,p)
   case 'GET emby/preferences':result=trackSettings(members,uid);break
   case 'POST emby/preferences':result=trackSettings(members,uid,await readJSON(req));break
   case 'GET emby/subtitles':result=subs.search(key,p.get('src'),p.get('language'));break
   case 'GET emby/match':result=subs.preview(key,p.get('option'));break
   case 'POST emby/add-subtitle':{
    const b=await readJSON(req)
    await guard.confirm(uid,req,b)
    result=await subs.commit(b)
    if(members)await members.write(data=>{
     const marker='sub-'+id(b.id)
     data.messages=[{id:marker,kind:'subtitle',owner:uid,message:'字幕已提交，请在播放器核对',time:Date.now(),page:8,params:{id:b.id}},
      ...(data.messages||[]).filter(x=>x.id!==marker)].slice(0,100)
    }).catch(()=>{})
    break
   }
   case 'GET emby/views':result=e.views();break
   case 'GET emby/list':result=e.list(p.get('mode'),q,key,page);break
   case 'GET emby/detail':result=e.detail(key);break
   case 'GET emby/image':return c.pipe(req,res,'emby','Items/'+id(key)+'/Images/'+(p.has('wide')?'Backdrop':'Primary'),{MaxWidth:p.has('wide')?1200:360},'image')
   case 'GET emby/video':{
    if(!p.has('track')&&!p.has('mbps')&&!p.has('burn'))return e.stream(req,res,key,p,false)
    const lease=await player.start({id:key,src:p.get('src'),audio:p.get('track')||'',burn:p.get('burn')||'',quality:p.get('mbps')||'auto'})
    try{return await player.serve(req,res,new URLSearchParams({session:lease.token}))}
    finally{await player.close(lease.token,true)}
   }
   case 'GET emby/subtitle':return e.stream(req,res,key,p,true)
   case 'POST emby/report':{
    const b=await readJSON(req)
    let media
    if(b.session&&b.event!=='Playing/Stopped'){
     media=player.touch(id(b.session))
     if(b.id!==media.key||b.src!==media.src)problem(403,'播放会话不匹配')
    }
    result=e.report(b,media?.session)
    break
   }
   default:problem(404,'未知影音接口')
  }
  return json(res,200,await result)
 }
}
