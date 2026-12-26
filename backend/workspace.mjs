import {problem} from './files.mjs'
import {accessible} from './library.mjs'

const skins=['F','A','B','C','D','E']
const modules=['home','files','media','photos','network']
const pages=['home','files','media','photos','network','family','settings']
const widgets=['resume','news','recent','wan','transfers','energy']
const invalid=()=>problem(400,'外观选项无效，请恢复推荐设置后重试')
const choice=(v,options)=>options.includes(v)?v:invalid()
const unique=(v,options)=>Array.isArray(v)&&v.length<=options.length&&new Set(v).size===v.length&&v.every(x=>options.includes(x))?v:invalid()
export const recommended=()=>({
 revision:0, themes:Object.fromEntries(modules.map(k=>[k,'F'])),
 favorites:[],mode:'recommended',density:'comfortable',collapsed:true,cover:0,face:'DOMUS',
 pet:0,size:64,hidden:true,dock:'right',height:85,compact:false,
 shortcuts:pages.slice(0,4),widgets:widgets.slice(0,5)
})
export function preferences(b){
 if(!b||!Number.isSafeInteger(b.revision)||b.revision<0||!b.themes||!Number.isInteger(b.height)||b.height<0||b.height>100)invalid()
 const shortcuts=unique(b.shortcuts,pages)
 if(shortcuts.length!==4)invalid()
 const bool=v=>choice(v,[true,false])
 return {
  revision:b.revision+1,themes:Object.fromEntries(modules.map(k=>[k,choice(b.themes[k],skins)])),
  favorites:unique(b.favorites,skins),mode:choice(b.mode,['recommended','system','light','dark']),
  density:choice(b.density,['comfortable','compact']),collapsed:bool(b.collapsed),
  cover:choice(b.cover===undefined?0:b.cover,[-1,0,1,2,3,4,5]),
  face:choice(b.face===undefined?'DOMUS':b.face,['DOMUS','CASA','AT HOME','HOMEBASE']),
  pet:choice(b.pet,[0,1,2,3]),size:choice(b.size,[48,64,80]),hidden:bool(b.hidden),dock:choice(b.dock,['left','right']),
  height:b.height,compact:bool(b.compact),widgets:unique(b.widgets,widgets),shortcuts
 }
}
export function workspace(f,dashboard){
 async function save(id,b){
  const next=preferences(b)
  return f.write(d=>{
   const user=f.user(d,id)
   if((user.preferences?.revision||0)!==b.revision)problem(409,'其他设备已更新外观，请重新加载后再修改')
   user.preferences=next
   return next
  })
 }
 async function read(id){
  const user=f.user(await f.db(),id)
  return user.preferences||recommended()
 }
 async function visit(id,b){
  return f.write(d=>{
   const u=f.user(d,id),s=d.spaces.find(s=>s.id===b?.space)
   if(!s||!accessible(s,u)||!d.items.some(x=>x.id===b.id&&x.space===s.id&&!x.deleted&&!x.folder))problem(403,'文件已移除或无权访问')
   u.recent=[{id:b.id,space:s.id,at:Date.now()},...(u.recent||[]).filter(x=>x.id!==b.id)].slice(0,32)
   return {ok:true}
  })
 }
 async function overview(id,query=''){
  if(typeof query!=='string'||query.length>120)problem(400,'请缩短搜索词')
  const d=await f.db(),user=f.user(d,id)
  const view=new Map(d.spaces.filter(s=>accessible(s,user)).map(s=>[s.id,s]))
  const words=query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const match=(...strings)=>words.every(w=>strings.join(' ').toLowerCase().includes(w))
  const describe=x=>({space:x.space,id:x.id,title:x.name,kind:view.get(x.space).kind,location:view.get(x.space).name,folder:x.folder,date:x.date})
  const files=d.items.filter(x=>!x.deleted&&view.has(x.space))
  const recent=(user.recent||[]).flatMap(r=>{
   const x=files.find(x=>x.id===r.id&&x.space===r.space)
   return x?[{...describe(x),at:r.at}]:[]
  }).slice(0,8)
  const results=words.length?files.filter(x=>match(x.name,x.place,x.taken,x.ocr,...x.tags||[])).slice(0,48).map(describe):[]
  const latest=files.filter(x=>!x.folder&&x.owner===id).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,12).map(describe)
  const transfers=d.uploads.filter(x=>x.owner===id&&view.has(x.space)&&match(x.name,'上传')).map(x=>({...describe(x),offset:x.offset,size:x.size,failed:x.failed,processing:x.processing}))
  const collections=[...view.values()].filter(s=>match(s.name)).map(s=>({space:s.id,kind:s.kind,title:s.name,location:'共享与空间'}))
  const r=id==='owner'?dashboard.read():null
  const devices=(r?.devices||[]).map(x=>r.labels?.[x.mac]?.alias||x.name||'待识别').filter(x=>match(x,'设备')).map(title=>({kind:'devices',title,location:'设备与监控'}))
  const receipts=(d.imports||[]).filter(x=>x.uid===id&&id==='owner').slice(0,8).map(x=>({
   id:'media-'+x.id,time:x.checked||x.time,message:x.name+' · '+(x.ready?'已入库':x.rejected?'未接受，可重选版本':x.uncertain?'提交结果待核对':'已提交 · 查看下载进度'),owner:id,
   page:x.ready?8:7,params:x.ready?{id:x.ready}:{receipt:x.id}}))
  const messages=[...receipts,...d.messages||[]].filter(x=>x.owner===id&&id==='owner'&&match(x.message)).sort((a,b)=>b.time-a.time).slice(0,30)
  return {recent,latest,results,transfers,collections,devices,messages,network:r&&{
   time:r.net?.t,wan:r.net?.wan,down:r.net?.down,up:r.net?.upload,free:r.free,
   history:r.history.slice(-60).map(x=>({t:x.t,d:x.down,u:x.upload})),
   alerts:r.active.map(x=>({time:x.t,label:x.label})),services:r.services?.map(x=>({name:x.name,ok:x.ok}))
  }}
 }
 return {save,read,visit,overview}
}
