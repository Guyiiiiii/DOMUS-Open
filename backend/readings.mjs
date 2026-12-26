import {randomUUID} from 'node:crypto'
import {problem} from './files.mjs'
const hour=3600000,offset=8*hour,dayMs=24*hour
const day=t=>new Date(t+offset).toISOString().slice(0,10)
const invalid=msg=>problem(400,msg)
const number=(s,i)=>{
 if(!/^(0|[1-9]\d{0,9})(?:\.\d{1,5})?$/.test(s))invalid('第 '+i+' 行需要非负的累计表底（kWh）')
 return Number(s)
}
const localTime=(s,i,now)=>{
 const src=s.replace(' ','T')
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(src))invalid('第 '+i+' 行时间请用 年-月-日 时:分')
 const ms=Date.parse(src+'+08:00')
 if(!Number.isSafeInteger(ms)||ms>now+5000||ms<0||new Date(ms+offset).toISOString().slice(0,src.length)!==src)invalid('第 '+i+' 行时间无效或晚于当前时间')
 return ms
}
export function parseReadings(raw,current,now){
 if(typeof raw!=='string'||raw.length>48000)invalid('请使用 48 KiB 以内的 CSV')
 const lines=raw.replace(/^\uFEFF/,'').trim().split(/\r?\n/),keys=new Map(current.map(x=>[x.time,x.kwh]))
 if(!/^(时间,累计电量\(kWh\)|time,kwh)$/i.test(lines[0]))invalid('需要两列，时间、累计电量(kWh)。请使用模板')
 if(lines.length>501||lines.length<2)invalid('每次导入 1 至 500 个表底')
 let duplicate=0
 const rows=[]
 for(let index=1;index<lines.length;index++){
  const parts=lines[index].split(',').map(x=>x.trim())
  if(parts.length!==2)invalid('第 '+(index+1)+' 行列数不正确')
  const time=localTime(parts[0],index+1,now),kwh=number(parts[1],index+1)
  if(keys.has(time)){
   if(keys.get(time)!==kwh)problem(409,'第 '+(index+1)+' 行与已有时间的表底冲突，未覆盖数据')
   duplicate++;continue
  }
  rows.push({time,kwh});keys.set(time,kwh)
 }
 if(keys.size>10000)problem(413,'达到手动表底记录上限，请先备份并归档')
 return {rows:rows.sort((a,b)=>a.time-b.time),duplicate}
}
export function rates(body){
 const valid=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=100000
 if(body.price!==null&&!valid(body.price)||!valid(body.threshold))invalid('请检查电价和功率阈值')
 const peak=body.peak
 if(peak!=null&&(!valid(peak.price)||body.price===null||![peak.start,peak.end].every(v=>Number.isInteger(v)&&v>=0&&v<24)||peak.start===peak.end))invalid('峰谷时段应为不同的整点，并填写两档电价')
 return {threshold:body.threshold,price:body.price,peak:peak==null?null:{start:peak.start,end:peak.end,price:peak.price}}
}
export function inPeak(t,rate){
 if(!rate)return false
 const h=new Date(t+offset).getUTCHours()
 return rate.start<rate.end?h>=rate.start&&h<rate.end:h>=rate.start||h<rate.end
}
export function manualSummary(en,now){
 const list=en.readings||[],issues=[],buckets=new Map()
 let pairs=0,observed=0,unallocated=0
 for(let i=1;i<list.length;i++){
  const a=list[i-1],b=list[i],span=b.time-a.time,amount=b.kwh-a.kwh
  if(amount<0){issues.push({time:b.time,label:'累计表底变小，可能回零。已从此处重新计量。'});continue}
  if(span<=0)continue
  pairs++;observed+=amount
  if(span>36*hour){unallocated+=amount;issues.push({time:b.time,label:'两次抄表间隔超过 36 小时，仅计入已测总量。'});continue}
  let at=a.time
  while(at<b.time){
   const end=Math.min(b.time,(Math.floor(at/hour)+1)*hour)
   const date=day(at),kwh=amount*((end-at)/span)
   const row=buckets.get(date)||{day:date,kwh:0,hours:0,cost:en.price==null?null:0}
   row.kwh+=kwh;row.hours+=(end-at)/hour
   if(row.cost!==null)row.cost+=kwh*(inPeak(at,en.peak)?en.peak.price:en.price)
   buckets.set(date,row);at=end
  }
 }
 const today=day(now),start=Date.parse(today+'T00:00:00+08:00')
 const thisMonth=today.slice(0,7),monthStart=Date.parse(thisMonth+'-01T00:00:00+08:00')
 const days=[...buckets.values()]
 function sums(from,until){
  const rows=days.filter(x=>x.day>=day(from)&&x.day<day(until))
  const sum=k=>rows.length?rows.reduce((a,x)=>a+x[k],0):null
  return {kwh:sum('kwh'),hours:sum('hours'),cost:en.price==null?null:sum('cost')}
 }
 const end=start+dayMs
 return {readings:list.slice(-20).reverse().map(({time,kwh})=>({time,kwh})),count:list.length,revision:en.revision||0,
  peak:en.peak,undo:en.batches?.at(-1),observed:pairs?observed:null,unallocated,issues:issues.slice(-15).reverse(),days:days.slice(-31),
  day:sums(start,end),previousDay:sums(start-dayMs,start),week:sums(end-7*dayMs,end),previousWeek:sums(end-14*dayMs,end-7*dayMs),
  month:sums(monthStart,end),previousMonth:sums(Date.parse(day(monthStart-1).slice(0,7)+'-01T00:00:00+08:00'),monthStart)}
}
export async function readingsAction(f,b,now){
 const snapshot=(await f.db()).power||{}
 if(b.action==='preview'){
  const {rows,duplicate}=parseReadings(b.csv,snapshot.readings||[],now)
  const merged=[...snapshot.readings||[],...rows].sort((a,b)=>a.time-b.time)
  return {rows:rows.slice(0,8),count:rows.length,duplicate,revision:snapshot.revision||0,issues:manualSummary({...snapshot,readings:merged},now).issues}
 }
 return f.write(d=>{
  const en=d.power??={devices:[],alerts:[]}
  if((en.revision||0)!==b.revision)problem(409,'表底或费率已更新，请刷新后重新核对')
  en.batches??=[];en.readings??=[]
  let message
  if(b.action==='import'){
   const {rows,duplicate}=parseReadings(b.csv,en.readings,now)
   if(!rows.length)return {message:'全部记录均已存在'}
   const id=randomUUID()
   en.readings.push(...rows.map(x=>({...x,batch:id})))
   en.readings.sort((a,b)=>a.time-b.time)
   en.batches=[...en.batches.slice(-49),{id,time:now,count:rows.length}]
   message='已添加 '+rows.length+' 条，跳过重复 '+duplicate+' 条'
  }else if(b.action==='undo'&&b.batch&&b.batch===en.batches.at(-1)?.id){
   en.readings=en.readings.filter(x=>x.batch!==b.batch)
   en.batches.pop()
   message='已撤销上批导入，源文件保留'
  }else problem(409,'当前批次不可撤销，请刷新')
  en.revision=(en.revision||0)+1
  f.log(d,'owner','power.'+b.action)
  return {message}
 })
}
