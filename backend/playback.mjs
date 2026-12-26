import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {problem} from './files.mjs'
import {id,items,number} from './media-client.mjs'

export async function calibration(req,res){
 const data=await readFile(new URL('./player-check.mp4',import.meta.url))
 const range=req.headers.range
 let start=0,end=data.length-1
 if(range){
  const m=/^bytes=(\d*)-(\d*)$/.exec(range)
  if(!m||!m[1]&&!m[2])problem(416,'只支持单段读取')
  start=m[1]?Number(m[1]):Math.max(0,data.length-Number(m[2]))
  if(m[1]&&m[2])end=Math.min(end,Number(m[2]))
  if(start>end||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)){res.setHeader('Content-Range','bytes */'+data.length);problem(416,'范围无效')}
 }
 res.writeHead(range?206:200,{'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':end-start+1,...range?{'Content-Range':'bytes '+start+'-'+end+'/'+data.length}:{}})
 res.end(data.subarray(start,end+1))
}

export function decide(source,b,info){
 if(!['auto','original','4','8','12'].includes(b.quality))problem(400,'请选择有效画质')
 const audio=source.tracks.filter(t=>t.type==='Audio')
 const current=audio.find(t=>t.default)||audio[0]
 const chosen=b.audio===''?current:audio.find(t=>t.index===number(b.audio))
 if(b.audio!==''&&!chosen)problem(400,'此版本没有所选音轨')
 const burn=b.burn!==''?source.tracks.find(t=>t.burn&&t.index===number(b.burn)):null
 if(b.burn!==''&&!burn)problem(400,'此版本没有所选图形字幕')
 const original=b.quality==='original',limit=Number(b.quality)||0
 const video=/^(avc|avc1|h264)$/i.test(source.video)||b.hevc===true&&/^(hevc|h265)$/i.test(source.video)
 const sound=!chosen||/^(aac|mp3)$/i.test(chosen.codec)&&(!chosen.channels||chosen.channels<=2)
 const container=/^(mp4|mov|m4v)$/i.test(source.container)
 const reasons=[]
 if(!container&&!original)reasons.push('封装需要转换')
 if(!video&&!original)reasons.push('设备未确认支持此视频编码')
 if(!sound&&!original)reasons.push('音轨编码或声道可能不兼容')
 if(chosen!==current)reasons.push('请求切换音轨')
 if(burn)reasons.push('图形字幕需要合成到画面')
 if(limit)reasons.push('已限制网络码率')
 if(b.compatible===true)reasons.push('已请求兼容播放')
 const convertVideo=!!(limit||burn||!video&&!original||b.compatible===true)
 const convertSound=b.compatible===true||!!limit||!sound&&!original
 const direct=!convertVideo&&!convertSound&&chosen===current&&(original||container)&&info?.SupportsDirectStream!==false
 const hls=!original&&b.hls===true&&(!direct||b.apple===true)&&info?.SupportsTranscoding!==false
 if(info?.SupportsTranscoding===false&&!direct)problem(409,'此媒体源未开放转换，请选原画或其他版本')
 const mode=hls?'hls':direct?'direct':'mp4'
 const strategy=direct&&!hls?'原画直放':convertVideo?'请求 H.264 兼容画面':convertSound?'保留画面，音轨转 AAC':chosen!==current?'保留画面，切换音轨':'仅转换封装'
 return {mode,strategy,reasons,limit,convertVideo,convertSound,audio:chosen?.index,burn:burn?.index,encoder:!direct||hls}
}

const badPlaylist=()=>problem(502,'分段清单含不支持的地址或格式，请改用原画或其他版本')
function scoped(url,base,key,root){
 if(!url||url.length>5500||/[\u0000-\u001f\\#{}]/.test(url))badPlaylist()
 let file
 try{file=new URL(url,base)}catch{badPlaylist()}
 if(file.origin!==root.origin||file.username||file.password||!file.pathname.startsWith(root.pathname))badPlaylist()
 const path=file.pathname.slice(root.pathname.length)
 const prefix='Videos/'+key+'/'
 if(!path.toLowerCase().startsWith(prefix.toLowerCase())||! /^(?:(?:main|master|live|subtitles|live_subtitles)\.m3u8|hls1?\/[\w-]{1,128}\/[\w-]{1,128}\.(?:ts|m4s|mp4|aac|vtt))$/i.test(path.slice(prefix.length)))badPlaylist()
 const params={}
 for(const [name,value] of file.searchParams){
  if(/^(?:api_key|token|access_token|x-emby-token|userId|deviceId|playSessionId|mediaSourceId)$/i.test(name))continue
  if(!/^[a-z][a-z0-9]{0,60}$/i.test(name)||!/^[\w.,:+-]{0,250}$/.test(value)||/url|path|secret|key|password|token|cookie|auth/i.test(name))badPlaylist()
  params[name]=value
 }
 return {path,params}
}
export function rewritePlaylist(text,{base,root,key,issue}){
 if(text.length>1048576||!text.trimStart().startsWith('#EXTM3U'))badPlaylist()
 const rewrite=url=>issue(scoped(url,base,key,root))
 const data=text.split(/\r?\n/).map(raw=>{
  const line=raw.trim()
  if(!line)return ''
  if(!line.startsWith('#'))return rewrite(line)
  if(!/^#EXT/.test(line))return ''
  if(/^#EXT-X-(?:KEY|SESSION-KEY|DEFINE|CONTENT-STEERING|SESSION-DATA):/i.test(line))badPlaylist()
  const safe=line.replace(/URI="([^"]*)"/g,(_,url)=>'URI="'+rewrite(url)+'"')
  if(/(?:https?:|\/\/|api_key|token|password|authorization|file:|data:|blob:)/i.test(safe)||/URI=(?!")/i.test(safe))badPlaylist()
  return safe
 }).join('\n')
 return data
}
export async function bounded(r,max=1048576){
 if(!r.body)problem(502,'未收到媒体数据')
 let total=0
 const chunks=[]
 for await(const bytes of r.body){
  total+=bytes.byteLength
  if(total>max)problem(413,'返回内容过大')
  chunks.push(bytes)
 }
 return Buffer.concat(chunks)
}
function query(client,lease){
 const {decision:d,src,session}=lease
 const params={UserId:client.user(),MediaSourceId:src,PlaySessionId:session,DeviceId:'domus-open-local'}
 if(d.mode==='direct')return {...params,Static:true}
 Object.assign(params,{Static:false,VideoCodec:d.convertVideo?'h264':lease.video,AudioCodec:d.convertSound?'aac':lease.audio||'aac',
  AudioStreamIndex:d.audio,EnableAutoStreamCopy:true,AllowVideoStreamCopy:!d.convertVideo,AllowAudioStreamCopy:!d.convertSound})
 if(d.convertSound)Object.assign(params,{AudioBitRate:192000,MaxAudioChannels:2,AudioChannels:2})
 if(d.limit)Object.assign(params,{MaxWidth:d.limit===4?1280:1920,MaxHeight:d.limit===4?720:1080,VideoBitRate:d.limit*1e6-192000})
 if(d.burn!=null)Object.assign(params,{SubtitleStreamIndex:d.burn,SubtitleMethod:'Encode'})
 if(d.mode==='hls')Object.assign(params,{SegmentContainer:'ts',MinSegments:2,SegmentLength:6})
 return params
}
export function playback(e,limit=1,active=new Set()){
 const sessions=new Map(),client=e.c
 async function close(key,quiet=false){
  const x=sessions.get(key)
  if(!x)return {released:true}
  clearTimeout(x.timer)
  sessions.delete(key)
  if(x.decision.encoder&&x.started){
   try{await client.json('emby','Videos/ActiveEncodings',{DeviceId:'domus-open-local',PlaySessionId:x.session},0,{method:'DELETE',signal:AbortSignal.timeout(4500)})}
   catch{if(!quiet)return {released:false,message:'本机已停止，媒体服务器尚未确认释放'}}
   finally{active.delete(x.session)}
  }else active.delete(x.session)
  return {released:true}
 }
 function touch(key){
  const x=sessions.get(key)
  if(!x)problem(409,'播放会话已过期，请从当前位置重试')
  clearTimeout(x.timer);x.timer=setTimeout(()=>void close(key,true),180000);x.timer.unref?.()
  return x
 }
 async function start(b){
  const key=id(b.id),src=id(b.src)
  const s=await e.source(key,src)
  let info,sessionId,probe='已核对 PlaybackInfo'
  try{
   const result=await client.json('emby','Items/'+key+'/PlaybackInfo',{UserId:client.user(),MediaSourceId:src},0)
   if(/^[a-z0-9_-]{8,100}$/i.test(result?.PlaySessionId||''))sessionId=result.PlaySessionId
   info=items(result?.MediaSources).find(x=>String(x.Id)===src)
   if(!info||result?.ErrorCode)problem(409,'媒体源已变化，请返回后重新选版本')
  }catch(err){
   if(![404,502].includes(err.status))throw err
   probe='PlaybackInfo 未响应，依据已授权版本信息判断'
  }
  const decision=decide(s,b,info)
  if(b.replace)await close(id(b.replace),true)
  if(sessions.size>=16||decision.encoder&&active.size>=limit)problem(429,limit?'转换通道正在使用，请稍后重试或选原画':'尚未开启媒体转换，请核实设备、许可和负载')
  const session=sessionId||randomUUID().replaceAll('-',''),token=randomUUID()
  if(active.has(session))problem(409,'媒体服务器返回重复会话，请重试')
  if(decision.encoder)active.add(session)
  const audio=s.tracks.find(t=>t.type==='Audio'&&t.index===decision.audio)?.codec
  const entry={key,src,decision,session,video:/^(avc|avc1|h264|hevc|h265)$/i.test(s.video)?s.video:'h264',audio:/^(aac|mp3)$/i.test(audio)?audio:'aac',entries:new Map(),index:new Map()}
  sessions.set(token,entry);touch(token)
  return {token,strategy:decision.strategy,reasons:decision.reasons,mode:decision.mode,probe,url:'/api/media/emby/play?session='+token}
 }
 async function serve(req,res,p){
  const token=id(p.get('session')),x=touch(token),base='Videos/'+x.key+'/',params=query(client,x)
  const mode=x.decision.mode
  x.started=true
  if(mode!=='hls')return client.pipe(req,res,'emby',base+'stream'+(mode==='direct'?'':'.mp4'),params,'video')
  const entry=p.has('part')?x.entries.get(p.get('part')):{path:base+'master.m3u8',params:{}}
  if(!entry)badPlaylist()
  const args={...entry.params,...params}
  if(!entry.path.endsWith('.m3u8'))return client.pipe(req,res,'emby',entry.path,args,entry.path.endsWith('.vtt')?'subtitle':'segment')
  const r=await client.request('emby',entry.path,args)
  const root=new URL(client.base('emby'))
  const issue=next=>{
   const k=JSON.stringify(next)
   const prior=x.index.get(k)
   const ref=prior||randomUUID()
   if(!prior){
    if(x.entries.size>=12000)badPlaylist()
    x.index.set(k,ref);x.entries.set(ref,next)
   }
   return '/api/media/emby/play?session='+token+'&part='+ref
  }
  const body=rewritePlaylist((await bounded(r)).toString('utf8'),{key:x.key,root,base:new URL(entry.path,root),issue})
  res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl','Content-Length':Buffer.byteLength(body)})
  res.end(body)
 }
 return {start,serve,close,touch}
}
