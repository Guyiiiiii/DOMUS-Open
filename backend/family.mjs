import {dirname,join,relative,isAbsolute,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {configFile,owner,matchesPassword} from './auth.mjs'
import {atomic,optional} from './backup.mjs'
import {problem} from './files.mjs'
import {models} from './models.mjs'

export function revokeCredentials(d,u){
 u.epoch=(u.epoch||0)+1
 u.trusted=[]
 for(const h of d.hooks||[])if(h.owner===u.id)h.revoked=true
 for(const invitation of d.invites||[])if(invitation.by===u.id)invitation.revoked=true
}
export const rights=['files','photos','upload','share','ai']
const roles={owner:rights,admin:rights,member:rights,guest:['files','photos']}
export function can(u,p){return (u.role==='custom'?u.rights:roles[u.role])?.includes(p)}
export function requireRight(u,p){if(!can(u,p))problem(403,'未授权此功能')}
export const publicUser=({id,name,role,rights,avatar,display,quota,budget,used,disabled,networkAdmin,mediaEnabled})=>({id,name,role,rights,avatar,display,quota,budget,used,disabled,networkAdmin,mediaEnabled})
const rootUser={id:'owner',name:'owner',role:'owner',quota:10*1024**3,budget:0,used:0}
const inside=(root,p)=>{const r=relative(root,p);return r===''||(!r.startsWith('..')&&!isAbsolute(r))}
// Keep unattributed legacy rows on disk, out of all live views (including search and jobs).
function restrictLegacy(data){
 const held={spaces:[],items:[],uploads:[]}
 const known=new Set(data.users.map(x=>x.id).filter(x=>typeof x==='string'&&x))
 const allowed=new Set()
 data.spaces=data.spaces.filter(s=>{
  if(s?.id&&known.has(s.owner)&&Array.isArray(s.grants)){allowed.add(s.id);return true}
  held.spaces.push(s);return false
 })
 const dirs=new Map(data.items.filter(x=>x?.folder&&x.id&&known.has(x.owner)&&allowed.has(x.space)).map(x=>[x.id,x]))
 function visible(x){
  if(!x?.id||!known.has(x.owner)||!allowed.has(x.space))return false
  let depth=0
  while(x.parent){
   const parent=dirs.get(x.parent)
   if(!parent||parent.space!==x.space||++depth>48)return false
   x=parent
  }
  return true
 }
 for(const type of ['items','uploads'])data[type]=data[type].filter(x=>{
  if(visible(x))return true
  held[type].push(x);return false
 })
 const count=held.spaces.length+held.items.length+held.uploads.length
 function persist(next){
  if(!count)return next
  const copy={...next}
  for(const type of Object.keys(held))copy[type]=next[type].concat(held[type])
  return copy
 }
 return {count,persist}
}
export function family(account,modelFactory=()=>models({...process.env,DOMUS_OPEN_AI_PROVIDER:'local',DOMUS_OPEN_AI_MODEL:process.env.DOMUS_OPEN_LOCAL_MODEL||(process.env.DOMUS_OPEN_AI_PROVIDER&&process.env.DOMUS_OPEN_AI_PROVIDER!=='local'?'':process.env.DOMUS_OPEN_AI_MODEL)})){
 const dir=account?.albumDir||dirname(configFile),file=join(dir,'family.json')
 const storage=process.env.DOMUS_OPEN_SPACES_DIR||join(dir,'spaces')
 if(!isAbsolute(storage)||account?.root&&(inside(account.root,storage)||inside(storage,account.root)||inside(account.root,dir)))problem(503,'独立空间不能与共享目录重叠')
 let current,restricted,queue=Promise.resolve()
 const engines=new Map()
 async function db(){
  if(!current){
   const bytes=await optional(file)
   if(!current){
    const data=bytes?JSON.parse(bytes):{users:[{...rootUser}],audit:[],spaces:[],items:[],uploads:[],history:[]}
    restricted=restrictLegacy(data)
    current=data
   }
  }
  return current
 }
 function write(fn){
  const job=queue.then(async()=>{
   const data=structuredClone(await db())
   const value=await fn(data)
   await atomic(file,JSON.stringify(restricted.persist(data)))
   current=data
   return value
  })
  queue=job.catch(()=>{})
  return job
 }
 function user(d,id){
  const u=d.users.find(x=>x.id===id&&!x.disabled)
  if(!u)problem(401,'账号不可用')
  return u
 }
 function log(d,id,action,subject=''){
  d.audit.unshift({time:Date.now(),id,action,subject})
  d.audit.length=Math.min(d.audit.length,500)
 }
 async function credentials(name){
  if(name==null||name===''||name==='owner'){
   if(!account)return null
   const u=user(await db(),'owner')
   return {id:'owner',name:'owner',salt:u.salt??account.salt,hash:u.hash??account.hash,epoch:u.epoch}
  }
  return (await db()).users.find(x=>x.name===name&&!x.disabled)
 }
 async function info(id){
  const d=await db(),u=user(d,id),admin=['owner','admin'].includes(u.role)
  return {me:publicUser(u),permissions:rights.filter(p=>can(u,p)),users:admin?d.users.map(publicUser):[],audit:admin?d.audit:[],
   members:d.users.filter(x=>!x.disabled).map(({id,name})=>({id,name})),history:d.history.filter(x=>x.user===id)}
 }
 async function change(id,b){
  return write(async d=>{
   const u=user(d,id)
   if(b?.action==='password'){
    if(!await matchesPassword(id==='owner'&&!u.hash?account:u,b.current))problem(403,'当前密码无效')
    if(typeof b.password!=='string'||b.password.length<12||b.password.length>128)problem(400,'新密码长度须为 12 至 128 个字符')
    const {salt,hash}=await owner(b.password)
    Object.assign(u,{salt,hash});revokeCredentials(d,u);delete u.recovery
    log(d,id,'password')
    return {id,reauth:true}
   }
   if(b?.action==='profile'){
    if(typeof b.display!=='string'||b.display.length>32||typeof b.avatar!=='string'||b.avatar.length>8)problem(400,'个人信息无效')
    Object.assign(u,{display:b.display.trim(),avatar:b.avatar})
    log(d,id,'profile')
    return {ok:true}
   }
   if(!['owner','admin'].includes(u.role))problem(403,'仅管理员可管理账号')
   const {name,role,quota,budget,rights:perms=[]}=b||{}
   if(!['create','manage'].includes(b?.action)||!['admin','member','guest','custom'].includes(role)||
    !Number.isSafeInteger(quota)||quota<0||!Number.isSafeInteger(budget)||budget<0||
    !Array.isArray(perms)||perms.some(p=>!rights.includes(p)))problem(400,'账号参数无效')
   let target
   if(b.action==='create'){
    if(typeof name!=='string'||!/^[a-z0-9_-]{2,32}$/.test(name)||d.users.some(x=>x.name===name))problem(409,'账号无效或已存在')
    if(typeof b.password!=='string'||b.password.length<12||b.password.length>128)problem(400,'密码须为 12 至 128 个字符')
    target={id:randomUUID(),name,used:0,...await owner(b.password)}
    d.users.push(target)
   }else target=d.users.find(x=>x.id===b.id)
   if(!target||target.id===id||target.id==='owner'||u.role!=='owner'&&(target.role==='admin'||role==='admin'))problem(403,'不能管理此账号')
   if(u.role!=='owner'&&(b.networkAdmin===true||b.mediaEnabled===true||target.mediaEnabled))problem(403,'服务权限仅可由所有者调整')
   if(b.action==='manage')revokeCredentials(d,target)
   target.networkAdmin=role==='admin'&&u.role==='owner'&&b.networkAdmin===true
   target.mediaEnabled=u.role==='owner'&&b.mediaEnabled===true
   Object.assign(target,{role,quota,budget,rights:[...new Set(perms)],disabled:b.disabled===true})
   log(d,id,b.action,target.id)
   return publicUser(target)
  })
 }
 async function ask(id,b){
  const u=user(await db(),id)
  requireRight(u,'ai')
  const q=typeof b?.q==='string'?b.q.trim():''
  if(!q||q.length>400||!u.budget||u.used>=u.budget)problem(429,'未分配或已用完个人预算')
  if(!engines.has(id))engines.set(id,modelFactory(id))
  const engine=engines.get(id)
  if(!engine.stats().provider)problem(503,'尚未配置本地模型')
  const ctx=(await db()).history.filter(x=>x.user===id&&x.type==='chat').slice(0,2).reverse().map(x=>x.text).join('\n').slice(-700)
  const reserve=Buffer.byteLength(ctx+'\n'+q)+640
  await write(d=>{
   const a=user(d,id);requireRight(a,'ai')
   if(a.used+reserve>a.budget)problem(429,'个人预算不足')
   a.used+=reserve
  })
  let result
  try{result=await engine.ask(q,ctx)}catch(e){
   if(e.status===429||e.status===403)await write(d=>{user(d,id).used-=reserve})
   throw e
  }
  return write(d=>{
   const a=user(d,id)
   a.used+= (result.cached?0:result.tokens)-reserve
   remember(d,id,'chat',q+'\n'+result.answer)
   return {answer:result.answer}
  })
 }
 async function forget(id){
  engines.get(id)?.clear?.()
  engines.delete(id)
  return write(d=>{
   user(d,id)
   d.history=d.history.filter(x=>x.user!==id||x.type!=='chat')
   log(d,id,'chat.clear')
   return {ok:true}
  })
 }
 function remember(d,id,type,text){
  d.history.unshift({user:id,type,text:text.slice(0,2000),time:Date.now()})
  let count=0
  d.history=d.history.filter(x=>x.user!==id||x.type!==type||++count<=100)
 }
 return {dir,db,write,user,unclaimed:()=>restricted?.count??0,credentials,info,change,ask,forget,log,remember,storage:resolve(storage),audit:(id,action)=>write(d=>log(d,id,action))}
}
