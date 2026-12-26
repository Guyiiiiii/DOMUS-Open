import {readFile} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {manualSummary,inPeak,rates,readingsAction} from './readings.mjs'
import {problem} from './files.mjs'

const offset=8*3600000
const day=t=>new Date(t+offset).toISOString().slice(0,10)
export function energyCenter(f,env=process.env,now=Date.now,links){
 const file=env.DOMUS_OPEN_POWER_FILE
 async function sample(){
  let incoming
  if(file){
   if(!isAbsolute(file))problem(400,'需要本机电表文件绝对路径')
   const body=await readFile(file)
   if(body.length>65536)problem(413,'电表数据过长')
   incoming=JSON.parse(body)
  }else if(links?.canSample)incoming=await links.sample()
  if(!incoming)return
  const {time,devices}=incoming
  if(!Number.isSafeInteger(time)||time>now()+5000||now()-time>120000||!Array.isArray(devices)||!devices.length||devices.length>64)problem(400,'电表数据缺失或已过期')
  const ids=new Set()
  for(const x of devices){
   if(!x||typeof x.id!=='string'||!/^[a-z0-9_-]{1,40}$/i.test(x.id)||ids.has(x.id)||typeof x.name!=='string'||!x.name.trim()||x.name.length>50||!Number.isFinite(x.watts)||x.watts<0||x.watts>100000)problem(400,'电表字段无效')
   ids.add(x.id)
  }
  const previous=(await f.db()).power?.devices||[]
  if(devices.every(x=>previous.some(a=>a.id===x.id&&a.time>=time)))return
  await f.write(d=>{
   const en=d.power??={devices:[],alerts:[]}
   for(const x of devices){
    let row=en.devices.find(a=>a.id===x.id)
    if(!row){row={id:x.id,days:{},wh:0,trend:[]};en.devices.push(row)}
    if(row.time>=time)continue
    row.scope=['home','ups','device'].includes(x.scope)?x.scope:row.scope||'device'
    if(row.time&&time-row.time>120000)row.gaps=(row.gaps||0)+1
    if(row.time&&time-row.time<=120000){
     let cursor=row.time
     while(cursor<time){
      const end=Math.min(time,(Math.floor(cursor/3600000)+1)*3600000)
      const wh=(end-cursor)*row.watts/3600000
      row.days[day(cursor)]=(row.days[day(cursor)]||0)+wh
      row.hours??={}
      row.hours[day(cursor)]=(row.hours[day(cursor)]||0)+(end-cursor)/3600000
      const stamp=day(cursor).slice(0,7)
      row.bins??={}
      const hours=row.bins[stamp]??=Array(24).fill(0)
      hours[new Date(cursor+offset).getUTCHours()]+=wh
      row.wh+=wh;cursor=end
     }
    }
    const alarm=en.threshold>0&&x.watts>=en.threshold
    if(alarm!==!!row.alarm)en.alerts.unshift({name:x.name,time,alarm,watts:x.watts})
    Object.assign(row,{time,watts:x.watts,name:x.name,alarm})
    row.trend=[...row.trend.slice(-59),x.watts]
   }
   en.alerts=en.alerts.slice(0,100)
  })
 }
 async function read(){
  const en=(await f.db()).power||{devices:[],alerts:[]}
  const at=now(),today=day(at),since=n=>day(at-n*86400000)
  const [yesterday,startWeek,previousWeek]=[1,6,13].map(since)
  const devices=en.devices.map(x=>{
   const all=Object.entries(x.days).filter(([k])=>k<=today)
   const sum=(prefix,end)=>{
    const days=all.filter(([k])=>end?k>=prefix&&k<=end:k.startsWith(prefix))
    return days.length?days.reduce((a,[,v])=>a+v,0)/1000:null
   }
   const stamp=today.slice(0,7),month=sum(stamp),bins=x.bins?.[stamp]
   let cost=null
   if(month!=null&&en.price!=null){
    if(!en.peak)cost=month*en.price
    else if(bins&&Math.abs(bins.reduce((a,b)=>a+b,0)/1000-month)<1e-7){
     cost=bins.reduce((total,w,h)=>total+w*(inPeak(h*3600000-offset,en.peak)?en.peak.price:en.price)/1000,0)
    }
   }
   return {name:x.name,id:x.id,time:x.time,trend:x.trend,scope:x.scope||'device',gaps:x.gaps||0,hours:x.hours?.[today]??null,
    watts:at-x.time<=120000&&at-x.time>=-5000?x.watts:null,day:sum(today),previousDay:sum(yesterday),
    week:sum(startWeek,today),previousWeek:sum(previousWeek,since(7)),month,previousMonth:sum(day(Date.parse(stamp+'-01T00:00:00+08:00')-1).slice(0,7)),
    year:sum(today.slice(0,4)),total:Object.keys(x.days).length?x.wh/1000:null,cost,alarm:x.alarm&&at-x.time<=120000&&at-x.time>=-5000}
  }).sort((a,b)=>(b.month??-1)-(a.month??-1))
  return {devices,manual:manualSummary(en,now()),price:en.price,threshold:en.threshold,alerts:en.alerts,configured:!!file||!!links?.power()}
 }
 async function act(b){
  if(['import','preview','undo'].includes(b?.action))return readingsAction(f,b,now())
  if(b?.action==='sample'){if(!file&&!links?.power())problem(409,'未连接电表');await sample();return read()}
  if(b?.action!=='settings')problem(400,'未知电表操作')
  const values=rates(b)
  await f.write(d=>{
   const x=d.power??={devices:[],alerts:[]}
   if(b.revision!==undefined&&b.revision!==(x.revision||0))problem(409,'费率已修改，请刷新核对')
   Object.assign(x,values);x.revision=(x.revision||0)+1
   f.log(d,'owner','power.settings')
  })
  return read()
 }
 return {sample,read,act,configured:!!file||!!links?.canSample}
}
