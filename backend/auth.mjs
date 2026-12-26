import {randomBytes,randomUUID,scrypt,argon2,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const derive=promisify(scrypt)
const argon=promisify(argon2)
function passwordHash(password,salt){
 if(salt.startsWith('argon2id-v1:'))return argon('argon2id',{message:password,nonce:Buffer.from(salt.slice(12),'hex'),memory:65536,passes:3,parallelism:1,tagLength:64})
 return derive(password,salt,64,{N:131072,maxmem:256*1024*1024})
}
export const dataDir=path.resolve(process.env.DOMUS_OPEN_DATA||path.join(os.homedir(),'.domus-open'))
const dir=path.join(dataDir,'config')
export const configFile=path.join(dir,'owner.json')
const shareFile=path.join(dir,'share.json')
export async function bindShare(root){
 await writeFile(shareFile,JSON.stringify({root}),{flag:'wx',mode:0o600})
}
export async function owner(password,root){
 if(typeof password!=='string'||password.length<12||password.length>128) throw Error('密码长度应为 12 至 128 个字符')
 const salt='argon2id-v1:'+randomBytes(16).toString('hex')
 const hash=(await passwordHash(password,salt)).toString('hex')
 return {salt,hash,root,role:'owner'}
}
export async function matchesPassword(identity,password){
 if(!identity||typeof password!=='string'||password.length>128)return false
 if(typeof identity.salt!=='string'||!/^([a-f0-9]{128})$/.test(identity.hash))return false
 const hash=await passwordHash(password,identity.salt)
 return timingSafeEqual(hash,Buffer.from(identity.hash,'hex'))
}
export async function saveOwner(data){
 await mkdir(dir,{recursive:true,mode:0o700})
 await writeFile(configFile,JSON.stringify(data),{flag:'wx',mode:0o600})
}
async function readJSON(file){
 try{return JSON.parse(await readFile(file,'utf8'))}
 catch(e){if(e.code!=='ENOENT')throw e;return null}
}
export async function loadOwner(){
 const user=await readJSON(configFile)
 return user&&{role:'owner',...user,root:(await readJSON(shareFile))?.root??user.root}
}

export function sessions(account,now=Date.now){
 const cookieName=account?.preview?'domus_open_preview':'domus_open_session'
 const pattern=new RegExp('(?:^|;\\s*)'+cookieName+'=([a-f0-9]{64})(?:;|$)')
 const active=new Map(),attempts=new Map()
 const ttl=30*60
 let pending=0
 function get(req){
  const id=req.headers.cookie?.match(pattern)?.[1]
  if(active.get(id)?.until>now())return id
  active.delete(id)
 }
 function cookie(res,id,age,secure){
  res.setHeader('Set-Cookie',cookieName+'='+id+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+age+(secure?'; Secure':''))
 }
 function issue(req,res,user,trust,epoch=0,verified=true){
  active.delete(get(req))
  for(const [id,item] of active)if(item.until<=now()||trust&&item.trust===trust)active.delete(id)
  if(active.size>=256)active.delete(active.keys().next().value)
  const id=randomBytes(32).toString('hex'),created=now()
  active.set(id,{until:created+ttl*1000,user,trust,epoch,created,verified:verified?created:0,ref:randomUUID()})
  cookie(res,id,ttl,req.socket?.encrypted)
 }
 function revoke(user,trust){
  for(const [id,item] of active)if(item.user===user&&(!trust||item.trust===trust))active.delete(id)
 }
 function allow(key,limit=8){
  const n=now()
  for(const [id,x] of attempts)if(x.until<=n)attempts.delete(id)
  if(attempts.size>=2048&&!attempts.has(key))return false
  const x=attempts.get(key)||{count:0,until:n+60000}
  attempts.set(key,x)
  return ++x.count<=limit
 }
 async function verify(req,password,identity){
  const ip=req.socket?.remoteAddress||'local'
  const key='password:'+ip+':'+(identity?.id||'unknown')
  if(pending>=3||!allow('rate:'+ip,40)||!allow(key))return 429
  pending++
  try{
   const ok=await matchesPassword(identity||account,password)
   if(!ok||!identity)return 401
   attempts.delete(key)
   return 200
  }finally{pending--}
 }
 return {
  get,issue,revoke,verify,allow,
  current:req=>active.get(get(req)),
  identity(req){return active.get(get(req))?.user},
  list(user,req){return [...active.entries()].filter(([,x])=>x.user===user&&x.until>now()).map(([id,x])=>({id:x.ref,current:get(req)===id,created:x.created,until:x.until,device:x.trust}))},
  end(user,ref){for(const [id,x] of active)if(x.user===user&&x.ref===ref){active.delete(id);return true}return false},
  logout(req,res){active.delete(get(req));cookie(res,'',0,req.socket?.encrypted)},
  async login(req,res,password,identity=account){
   const code=await verify(req,password,identity)
   if(code===200)issue(req,res,identity.id||'owner',undefined,identity.epoch||0)
   return code
  }
 }
}
