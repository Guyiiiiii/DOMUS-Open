import {readFile,lstat,realpath} from 'node:fs/promises'
import {relative,isAbsolute,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {validId} from './media-client.mjs'
import {mediaRoutes} from './media.mjs'
import {problem} from './files.mjs'

// Each entry points to a dedicated, non-administrator Emby identity. Never fall back to owner.
export function memberMedia(account,members,readJSON,json,options){
 const handlers=new Map()
 const missing=()=>problem(403,'当前账号没有可用的独立片库授权。请让所有者检查绑定。')
 async function profile(uid){
  const me=members.user(await members.db(),uid)
  if(!me.mediaEnabled)missing()
  let table=account?.memberMedia
  const path=process.env.DOMUS_OPEN_EMBY_PROFILES_FILE
  if(!table&&path){
   try{
    if(!isAbsolute(path)||resolve(await realpath(path))!==resolve(path))missing()
    for(const root of [account?.root,members.storage,members.dir])if(root){
     const name=relative(resolve(root),path)
     if(!name||!name.startsWith('..')&&!isAbsolute(name))missing()
    }
    const stat=await lstat(path)
    if(!stat.isFile()||stat.nlink!==1||stat.size>65536||process.platform!=='win32'&&(stat.mode&0o077))missing()
    table=JSON.parse(await readFile(path,'utf8'))
   }catch{missing()}
  }
  table={...table,...await options.connections?.profiles()}
  const p=table[uid]
  if(p&&options.ownerClient?.sameEmbyIdentity(p.user,p.token))missing()
  if(!p||!validId(p.user)||typeof p.token!=='string'||!p.token||p.token.length>4096||
   p.user===account?.media?.emby?.user||p.token===account?.media?.emby?.token||
   Object.entries(table).some(([id,x])=>id!==uid&&(x?.user===p.user||x?.token===p.token)))missing()
  const base=options.ownerClient?.base('emby')
  if(p.base&&base&&p.base!==base&&options.ownerClient.configured('emby'))missing()
  return {base:p.base||base,user:p.user,token:p.token,epoch:me.epoch||0}
 }
 const handler=async(req,res,url,uid)=>{
  const route=req.method+' '+url.pathname.slice('/api/media/'.length)
  if(!['GET status','GET emby/views','GET emby/list','GET emby/detail','GET emby/image','GET emby/subtitle','GET emby/play','GET emby/preferences',
   'POST emby/plan','POST emby/close','POST emby/preferences','POST emby/report'].includes(route))missing()
  const session=await resolveSession(uid)
  if(route==='GET emby/image')await session.emby.item(url.searchParams.get('id'))
  return session.call(req,res,url,uid)
 }
 async function resolveSession(uid){
  const p=await profile(uid)
  const tag=createHash('sha256').update(JSON.stringify(p)).digest('hex')
  let session=handlers.get(uid)
  if(session?.tag!==tag){
   if(handlers.size>=128)handlers.delete(handlers.keys().next().value)
   const entries=new Map()
   const call=mediaRoutes({register(v){entries.set(v.id,v);return this}},readJSON,json,{emby:p},{...options,member:true})
   session={tag,call,emby:entries.get('emby')}
   handlers.set(uid,session)
  }
  const policy=await session.emby.get('Users/Me',{},0)
  if(policy?.Id!==p.user||policy.Policy?.IsAdministrator!==false||policy.Policy?.IsDisabled!==false||policy.Policy?.EnableAllFolders!==false||
   !Array.isArray(policy.Policy.EnabledFolders)||!policy.Policy.EnabledFolders.length)missing()
  return session
 }
 return Object.assign(handler,{emby:async uid=>(await resolveSession(uid)).emby})
}
