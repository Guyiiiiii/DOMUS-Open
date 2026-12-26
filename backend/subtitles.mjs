import {randomUUID} from 'node:crypto'
import {problem} from './files.mjs'
import {id,items,text} from './media-client.mjs'
import {bounded} from './playback.mjs'

export async function trackSettings(f,user,body){
 if(body===undefined)return f.user(await f.db(),user).playback||{audio:'',subtitle:'',offset:0}
 const valid=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{0,18}$/.test(x)
 if(!body||!valid(body.audio)||!valid(body.subtitle)||!Number.isFinite(body.offset)||Math.abs(body.offset)>60)problem(400,'语言或时间偏移无效')
 return f.write(d=>{
  const me=f.user(d,user)
  me.playback={audio:body.audio,subtitle:body.subtitle,offset:Math.round(body.offset*10)/10}
  return me.playback
 })
}

export function rankSubtitle(item,source,remote,language){
 const label=text(remote.Name||remote.ReleaseName).slice(0,200)
 const se=/s(\d{1,3})\s*e(\d{1,4})/i.exec(label)
 const season=remote.ParentIndexNumber??(se?Number(se[1]):null)
 const episode=remote.IndexNumber??(se?Number(se[2]):null)
 const year=remote.ProductionYear??Number(label.match(/\b(?:19|20)\d{2}\b/)?.[0])
 if(item.Type==='Episode'&&(season!=null&&season!==item.ParentIndexNumber||episode!=null&&episode!==item.IndexNumber))return
 if(item.Type==='Movie'&&item.ProductionYear&&year&&item.ProductionYear!==year)return
 const duration=source.RunTimeTicks||item.RunTimeTicks
 const diff=duration&&remote.RunTimeTicks?Math.abs(remote.RunTimeTicks-duration)/1e7:null
 if(diff!=null&&diff>180)return
 const rate=items(source.MediaStreams).find(t=>t.Type==='Video')?.RealFrameRate
 const checks=[]
 let score=0
 const match=(weight,reason)=>{score+=weight;checks.push(reason)}
 if(remote.IsHashMatch)match(6,'版本匹配')
 if(label&&text(item.Name)&&label.toLowerCase().includes(item.Name.toLowerCase()))match(2,'片名')
 if(item.Type==='Episode'&&season!=null&&episode!=null)match(3,'季集')
 if(year&&item.ProductionYear===year)match(1,'年份')
 if(diff!=null&&diff<=5)match(2,'时长')
 if(rate&&remote.FrameRate&&Math.abs(rate-remote.FrameRate)<0.03)match(1,'帧率')
 if(language==='dual'&&/双语|雙語|中英|eng.*chi|chi.*eng/i.test(label)||language==='cht'&&/繁|cht|zh-hant/i.test(label)||language==='chi'&&/简|簡|chs|zh-hans/i.test(label))match(2,'语言')
 return {name:label||'未提供版本名',provider:text(remote.ProviderName),format:text(remote.Format).toUpperCase(),score,checks,confidence:score>=7?'较高':'需核对'}
}
export function subtitles(e,enabled=process.env.DOMUS_OPEN_EMBY_SUBTITLE_SEARCH==='1'){
 const options=new Map()
 const resolve=(key,option)=>{
  const x=options.get(option)
  if(!x||x.key!==id(key)||x.expiry<Date.now())problem(409,'匹配已过期，请重新搜索')
  return x
 }
 async function search(key,src,language){
  if(!enabled)problem(409,'在线字幕未开启。先在 Emby 授权字幕提供方，再开启站内搜索。也可以选择本地文件。')
  if(!['chi','cht','dual','eng'].includes(language))problem(400,'不支持此语种')
  const item=await e.item(key)
  const source=items(item.MediaSources).find(x=>x.Id===id(src))
  if(!source)problem(403,'版本不可用')
  const result=await e.get('Items/'+id(key)+'/RemoteSearch/Subtitles/'+(language==='eng'?'eng':'chi'),{MediaSourceId:src},60000)
  if(!Array.isArray(result)&&!Array.isArray(result?.Items))problem(502,'字幕服务没有返回可识别的列表')
  const candidates=[]
  for(const x of items(result).slice(0,150)){
   if(!/^[a-zA-Z0-9_:|+.=-]{1,512}$/.test(x.Id||'')||!x.Id||/^\.{1,2}$/.test(x.Id)||! /^(srt|subrip|ssa|ass|webvtt|vtt)$/i.test(x.Format))continue
   const row=rankSubtitle(item,source,x,language)
   if(!row)continue
   const option=randomUUID()
   if(options.size>=400)options.delete(options.keys().next().value)
   options.set(option,{key,src,remote:encodeURIComponent(x.Id),expiry:Date.now()+300000})
   candidates.push({...row,option})
  }
  return candidates.sort((a,b)=>b.score-a.score).slice(0,15)
 }
 async function preview(key,option){
  const x=resolve(key,option)
  const r=await e.c.request('emby','Providers/Subtitles/Subtitles/'+x.remote)
  const bytes=await bounded(r,2*1024**2)
  const sample=bytes.toString('utf8').replace(/<[^<>]*>/g,'').trim().slice(0,380)
  if(!sample||!/(-->|\d+:\d+:\d+|Dialogue:)/.test(sample))problem(415,'提供方没有返回可预览的文字字幕')
  return {sample}
 }
 async function commit(b){
  if(b.confirm!==true)problem(400,'请核实本集、版本和下载授权')
  const x=resolve(b.id,b.option)
  if(b.src!==x.src)problem(409,'版本已变化')
  await e.source(x.key,x.src)
  options.delete(b.option)
  await e.c.json('emby','Items/'+x.key+'/RemoteSearch/Subtitles/'+x.remote,{MediaSourceId:x.src},0,{method:'POST'})
  e.c.clear()
  return {message:'已提交到 Emby。请刷新轨道列表核对入库情况。'}
 }
 return {search,preview,commit}
}
