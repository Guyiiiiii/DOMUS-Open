const loadKeys=()=>import('./passkeys.mjs')
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {isIP} from 'node:net'
import {owner} from './auth.mjs'
import {problem} from './files.mjs'
import {revokeCredentials} from './family.mjs'

const day=86400000
const token=()=>randomBytes(32).toString('base64url')
const digest=t=>createHash('sha256').update(t).digest('hex')
const trustCookie='__Host-domus_open_trust'
const stored=req=>req.socket?.encrypted&&req.headers.cookie?.match(/(?:^|;\s*)__Host-domus_open_trust=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1]
function putTrust(res,val='',age=0){
 res.appendHeader('Set-Cookie',trustCookie+'='+val+'; HttpOnly; SameSite=Strict; Secure; Path=/; Max-Age='+Math.floor(age/1000))
}
const unavailable=()=>problem(403,'凭据无效、已撤销或已过期，请重新验证')
const secure=req=>!!req.socket?.encrypted
const local=req=>secure(req)||['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)
const password=b=>{if(typeof b?.password!=='string'||b.password.length<12||b.password.length>128)problem(400,'密码长度须为 12 至 128 个字符')}
const publicDevice=({id,until,label,created,last})=>({id,until,label,created,last})
const safeLabel=(name,defaultValue)=>typeof name==='string'&&name.trim()?name.trim().replace(/[\x00-\x1f]/g,'').slice(0,38):defaultValue
export function security({f,auth,origin,account,now=Date.now}){
 const host=new URL(origin),rpID=host.hostname
 const passkeys=host.protocol==='https:'&&!isIP(rpID)&&!rpID.includes(':')
 const challenges=new Map(),recent=new Map()
 function throttle(req,key,max=12){
  if(!auth.allow(key+':'+req.socket?.remoteAddress,max))problem(429,'操作频繁，请一分钟后再试')
  if(!local(req))problem(403,'请使用受信任的 HTTPS 地址')
 }
 function recentlyVerified(req){
  const current=auth.current(req)
  return !!current?.verified&&now()-current.verified<5*60000
 }
 async function confirm(id,req,b){
  const current=auth.current(req)
  if(!current||current.user!==id||!local(req))unavailable()
  if(recentlyVerified(req)&&!b.current)return
  const u=f.user(await f.db(),id)
  const result=await auth.verify(req,b.current,await f.credentials(u.name))
  if(result!==200)problem(result===429?429:403,result===429?'请稍后再试':'请再次输入当前密码以确认身份')
  current.verified=now()
 }
 async function signIn(req,res,identity,b){
  if(!local(req))problem(403,'请使用受信任的 HTTPS 地址')
  const remember=b.trust===true,days=b.days??30
  if(remember&&!secure(req))problem(403,'信任设备需要 HTTPS')
  if(remember&&(!Number.isInteger(days)||days<1||days>30))problem(400,'信任期限应为 1 至 30 天')
  const next=remember?token():null,old=stored(req),time=now()
  const result=await f.write(d=>{
   const u=f.user(d,identity.id)
   if((u.epoch||0)!==(identity.epoch||0)||(identity.hash&&identity.hash!==(u.hash??(u.id==='owner'?account.hash:null))))unavailable()
   if(old)for(const other of d.users)if(other.trusted)other.trusted=other.trusted.filter(t=>t.digest!==digest(old))
   const device=next?{id:randomUUID(),created:time,last:time,until:time+days*day,label:safeLabel(b.label,'我的浏览器'),digest:digest(next)}:null
   if(device)u.trusted=[device,...(u.trusted||[]).filter(t=>t.until>time)].slice(0,16)
   f.log(d,u.id,device?'login.trusted':'login')
   return {device:device?.id,epoch:u.epoch||0}
  })
  auth.issue(req,res,identity.id,result.device,result.epoch)
  if(secure(req)&&(remember||old))putTrust(res,next||'',remember?days*day:0)
  return {authenticated:true,owner:identity.id==='owner'}
 }
 async function renew(req,res){
  throttle(req,'renew',36)
  const old=stored(req)
  if(!old)unavailable()
  const prev=digest(old),next=token(),time=now()
  for(const [key,expires] of recent)if(expires<=time)recent.delete(key)
  const result=await f.write(d=>{
   const u=d.users.find(u=>!u.disabled&&u.trusted?.some(t=>t.digest===prev&&t.until>time))
   if(!u){
    if(recent.has(prev))problem(409,'并发续期已处理，请重新读取会话')
    unavailable()
   }
   const device=u.trusted.find(x=>x.digest===prev)
   device.digest=digest(next);device.last=time
   recent.set(prev,time+5000)
   f.log(d,u.id,'login.renew')
   return {uid:u.id,device:device.id,epoch:u.epoch||0,until:device.until}
  })
  auth.issue(req,res,result.uid,result.device,result.epoch,false)
  putTrust(res,next,result.until-time)
  return {authenticated:true,owner:result.uid==='owner'}
 }
 async function logout(req,res){
  const current=auth.current(req),prior=stored(req)
  if(current||prior)await f.write(d=>{
   for(const u of d.users)if(u.trusted)u.trusted=u.trusted.filter(t=>t.id!==current?.trust&&(!prior||t.digest!==digest(prior)))
   if(current)f.log(d,current.user,'logout')
  })
  auth.logout(req,res)
  if(secure(req))putTrust(res)
  return {authenticated:false}
 }
 async function session(req){
  const x=auth.current(req)
  if(x){
   const u=(await f.db()).users.find(u=>u.id===x.user&&!u.disabled)
   if(!u||(u.epoch||0)!==x.epoch||x.trust&&!u.trusted?.some(t=>t.id===x.trust&&t.until>now())){
    auth.revoke(x.user,x.trust);return
   }
   return x.user
  }
 }
 // Only the NAS release selects the allowance. Revalidate the owner, even
 // when a request has no persistent browser trust record.
 function volumeOnly(req,u){
  if(!req||!secure(req)||u.id!=='owner'||u.disabled||!account?.downloadDevice)return false
  const s=auth.current(req)
  if(s?.user!==u.id||s.epoch!==(u.epoch||0))return false
  if(s.trust&&!u.trusted?.some(t=>t.id===s.trust&&t.until>now()))return false
  if(account.downloadDevice==='owner-devices-v1')return true
  return !!s.trust&&digest('domus-open-download-v1:'+s.trust)===account.downloadDevice
 }
 async function register(req,b){
  throttle(req,'register',8);password(b)
  if(!account||typeof b?.code!=='string'||typeof b?.name!=='string'||!/^[a-z0-9_-]{2,32}$/.test(b.name)||b.name==='owner')problem(400,'请输入有效邀请码和 2–32 位小写账号')
  return f.write(async d=>{
   const item=d.invites?.find(x=>!x.revoked&&!x.used&&x.until>now()&&x.digest===digest(b.code.trim()))
   if(!item||!d.users.some(u=>u.id===item.by&&!u.disabled&&['owner','admin'].includes(u.role)))unavailable()
   if(d.users.some(u=>u.name===b.name))problem(409,'此账号已使用')
   const {salt,hash}=await owner(b.password)
   if(item.until<=now())unavailable()
   const u={id:randomUUID(),name:b.name,role:item.role,rights:[],used:0,quota:item.role==='guest'?0:1024**3,budget:0,salt,hash}
   d.users.push(u);item.used=now()
   f.log(d,u.id,'signup',item.by)
   return {registered:true}
  })
 }
 async function recover(req,b){
  throttle(req,'recover',5);password(b)
  if(!account||typeof b?.code!=='string'||typeof b.name!=='string')unavailable()
  const id=await f.write(async d=>{
   const u=d.users.find(x=>x.name===(b.name||'owner')&&!x.disabled)
   if(!u||!u.recovery||u.recovery.digest!==digest(b.code.trim())||u.recovery.until<=now())unavailable()
   const {salt,hash}=await owner(b.password)
   Object.assign(u,{salt,hash,passkeys:[]});delete u.recovery
   revokeCredentials(d,u);f.log(d,u.id,'account.recovered')
   return u.id
  })
  auth.revoke(id)
  return {recovered:true}
 }
 async function read(req,id){
  const d=await f.db(),u=f.user(d,id),s=auth.current(req)
  const manager=['owner','admin'].includes(u.role)
  return {secure:secure(req),passkeys,manager,verified:!!s.verified&&now()-s.verified<300000,
   sessions:auth.list(id,req),devices:(u.trusted||[]).filter(x=>x.until>now()).map(x=>({...publicDevice(x),current:s.trust===x.id})),
   keys:(u.passkeys||[]).map(({ref,label,created,used})=>({ref,label,created,used})),
   recovery:u.recovery?.until>now()?u.recovery.until:null,
   invites:manager?(d.invites||[]).filter(x=>u.role==='owner'||x.by===id).map(({id,role,used,until,revoked})=>({id,role,used,until,revoked})):[],
   records:d.audit.filter(x=>x.id===id&&/^(login|logout|security|account|passkey|password)/.test(x.action)).slice(0,30).map(({time,action})=>({time,action}))}
 }
 async function change(req,res,id,b){
  throttle(req,'security',30)
  if(!b||typeof b.action!=='string')problem(400,'请指定操作')
  if(b.action==='logoutAll'){
   await f.write(d=>{const u=f.user(d,id);u.trusted=[];u.epoch=(u.epoch||0)+1;f.log(d,id,'logout.all')})
   auth.revoke(id);auth.logout(req,res);if(secure(req))putTrust(res)
   return {reauth:true}
  }
  if(b.action==='end'){
   if(!auth.end(id,b.id))unavailable()
   await f.audit(id,'logout.remote')
   return {ok:true}
  }
  await confirm(id,req,b)
  const result=await f.write(d=>{
   const u=f.user(d,id)
   if((u.epoch||0)!==auth.current(req)?.epoch)unavailable()
   const manager=['owner','admin'].includes(u.role)
   let code
   if(b.action==='invite'&&manager){
    if(!['guest','member'].includes(b.role)||![1,24,72,168].includes(b.hours))problem(400,'请确认邀请角色与有效期')
    code=token()
    d.invites=(d.invites||[]).filter(x=>x.until>now()-7*day)
    if(d.invites.filter(x=>!x.used&&!x.revoked&&x.until>now()).length>=32)problem(409,'有效邀请已达上限，请先撤销旧邀请')
    d.invites.unshift({id:randomUUID(),digest:digest(code),by:id,role:b.role,until:now()+b.hours*3600000})
   }else if(b.action==='revokeInvite'&&manager){
    const invitation=d.invites?.find(t=>t.id===b.id&&(t.by===id||u.role==='owner'))
    if(!invitation||invitation.used)unavailable()
    invitation.revoked=true
   }else if(b.action==='recovery'){
    code=token();u.recovery={digest:digest(code),until:now()+180*day}
   }else if(b.action==='forget'){
    if(!u.trusted?.some(t=>t.id===b.id))unavailable()
    u.trusted=u.trusted.filter(t=>t.id!==b.id)
   }else if(b.action==='removeKey'){
    if(!u.passkeys?.some(t=>t.ref===b.id))unavailable()
    u.passkeys=u.passkeys.filter(t=>t.ref!==b.id)
   }else unavailable()
   f.log(d,id,'security.'+b.action)
   return {ok:true,code}
  })
  if(b.action==='forget'){
   const self=auth.current(req)?.trust===b.id
   auth.revoke(id,b.id)
   if(self){auth.logout(req,res);putTrust(res);result.reauth=true}
  }
  return result
 }
 async function keyOptions(req,id,b){
  throttle(req,'passkeys',25)
  if(!passkeys||!secure(req))problem(403,'通行密钥需要可信 HTTPS 和固定域名，请用家庭域名重新打开')
  if(!account||!['create','login'].includes(b?.action))unavailable()
  for(const [name,c] of challenges)if(c.until<=now())challenges.delete(name)
  if(challenges.size>=128)problem(429,'请稍后再试')
  const web=await loadKeys()
  const user=b.action==='create'&&id?f.user(await f.db(),id):undefined
  if(b.action==='create'){
   if(!user)unavailable()
   await confirm(id,req,b)
   if(user.passkeys?.length>=8)problem(409,'请先移除不再使用的通行密钥')
  }
  const options=user?await web.generateRegistrationOptions({
   rpName:'DOMUS',rpID,userName:user.name,userID:Buffer.from(user.id),userDisplayName:user.display||user.name,
   timeout:90000,attestationType:'none',excludeCredentials:(user.passkeys||[]).map(({id})=>({id})),
   authenticatorSelection:{residentKey:'required',userVerification:'required'},preferredAuthenticatorType:'localDevice'
  }):await web.generateAuthenticationOptions({rpID,userVerification:'required',timeout:90000})
  const handle=token()
  challenges.set(handle,{action:b.action,sid:user?auth.get(req):null,uid:user?.id,challenge:options.challenge,until:now()+90000})
  return {handle,options}
 }
 async function keyVerify(req,res,id,b){
  throttle(req,'verifyKey',20)
  const c=challenges.get(b?.handle)
  challenges.delete(b?.handle)
  if(!passkeys||!secure(req)||!c||c.until<=now()||!b?.response||b.response.type!=='public-key')unavailable()
  const web=await loadKeys()
  const params={response:b.response,expectedChallenge:c.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true}
  if(c.action==='create'){
   if(c.uid!==id||c.sid!==auth.get(req))unavailable()
   const reg=await web.verifyRegistrationResponse(params).catch(unavailable)
   if(!reg.verified||!reg.registrationInfo.userVerified)unavailable()
   const key=reg.registrationInfo.credential
   return f.write(d=>{
    if(c.sid!==auth.get(req)||c.until<=now()||(f.user(d,id).epoch||0)!==auth.current(req)?.epoch)unavailable()
    const user=f.user(d,id)
    if(user.passkeys?.length>=8||d.users.some(u=>u.passkeys?.some(x=>x.id===key.id)))unavailable()
    user.passkeys??=[]
    user.passkeys.push({id:key.id,ref:randomUUID(),label:safeLabel(b.label,'我的通行密钥'),publicKey:Buffer.from(key.publicKey).toString('base64url'),counter:key.counter,created:now()})
    f.log(d,id,'passkey.created')
    return {ok:true}
   })
  }
  const user=(await f.db()).users.find(u=>!u.disabled&&u.passkeys?.some(x=>x.id===b.response.id))
  if(!user||b.response.response?.userHandle!==Buffer.from(user.id).toString('base64url'))unavailable()
  const record=user.passkeys.find(x=>x.id===b.response.id)
  const result=await web.verifyAuthenticationResponse({...params,credential:{id:record.id,publicKey:Buffer.from(record.publicKey,'base64url'),counter:record.counter}}).catch(unavailable)
  if(!result.verified||!result.authenticationInfo.userVerified)unavailable()
  await f.write(d=>{
   const stored=f.user(d,user.id).passkeys?.find(x=>x.id===record.id)
   if(!stored||c.until<=now()||stored.counter!==record.counter)unavailable()
   stored.counter=result.authenticationInfo.newCounter
   stored.used=now();f.log(d,user.id,'login.passkey')
  })
  return signIn(req,res,{id:user.id,epoch:user.epoch},b)
 }
 return {keyOptions,keyVerify,volumeOnly,recentlyVerified,confirm,session,renew,signIn,logout,register,recover,read,change,passkeys,canRenew:req=>!!stored(req)}
}
