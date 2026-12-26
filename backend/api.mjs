import {accessWatch} from './access-watch.mjs'
import {health} from './health.mjs'
import {guide} from './guide.mjs'
import {connections} from './connections.mjs'
import {centers} from './centers.mjs'
import {security} from './security.mjs'
import {workspace} from './workspace.mjs'
import {modelCenter} from './meter.mjs'
import {library} from './library.mjs'
import {family} from './family.mjs'
import {operations} from './operations.mjs'
import {assistant} from './assistant.mjs'
import {monitor} from './monitor.mjs'
import {calibration} from './playback.mjs'
import {memberMedia} from './member-media.mjs'
import {mediaRoutes} from './media.mjs'
import {sessions} from './auth.mjs'
import {NasFiles,problem} from './files.mjs'
import {Albums} from './albums.mjs'

export class Providers{
 #entries=new Map()
 register(p){
  if(!p.id||this.#entries.has(p.id)||!Array.isArray(p.capabilities))throw Error('Invalid provider')
  this.#entries.set(p.id,p)
  return this
 }
 get(id){return this.#entries.get(id)}
 describe(){return Array.from(this.#entries.values(),({id,capabilities})=>({id,capabilities}))}
}
const json=(res,status,body)=>res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(body))
async function readJSON(req){
 if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type']||''))problem(415,'请使用登录表单')
 let raw=''
 req.setEncoding('utf8')
 for await (const chunk of req){raw+=chunk;if(raw.length>(['/api/passkeys/verify','/api/spaces','/api/energy'].includes(req.url)?65536:8192))problem(413,'请求过长')}
 try{return JSON.parse(raw)}catch{problem(400,'请求格式无效')}
}
export function createApi({account,status,origin,localCert}){
 const auth=sessions(account),members=family(account,id=>billing.handle(id,true))
 const guard=security({f:members,auth,origin,account})
 const changes=accessWatch(members,guard)
 const billing=modelCenter(members,process.env,account?.modelTransport)
 const spaces=library(members)
 // Allow the release health check and rollback window to finish before writes.
 if(account?.repairPhotos?.length)setTimeout(()=>{
  spaces.indexPhotos('owner',{pins:account.repairPhotos,atomic:true}).then(job=>job.complete)
   .catch(()=>console.warn('Private album index did not start'))
 },90000).unref()
 const providers=new Providers().register(new NasFiles(account?.root)).register({id:'system',capabilities:['status'],status})
 const mediaOptions={tools:{},downloadMount:account?.downloadMount,members,guard,spaces,active:new Set(),transport:account?.transport}
 const media=mediaRoutes(providers,readJSON,json,account?.media,mediaOptions)
 const ownerClient=providers.get('emby').c
 const links=connections({f:members,billing,client:ownerClient,preview:!!account?.preview,send:account?.transport})
 ownerClient.bind(links.linked)
 const memberPlayer=memberMedia(account,members,readJSON,json,{...mediaOptions,ownerClient,connections:links})
 providers.register(new Albums(providers.get('nas'),account?.albumDir))
 const dashboard=monitor(account,status,providers.get('moviepilot'),origin,account?.readRouter,localCert)
 const desk=workspace(members,dashboard)
 const helper=assistant(providers,dashboard,billing.handle())
 const ops=operations({account,dashboard,helper,providers})
 const checkup=health({ops,dashboard,f:members,localCert})
 const guideService=guide({f:members,sp:spaces,providers,dashboard,helper,tools:mediaOptions.tools,memberPlayer,billing,guard})
 const center=centers({f:members,spaces,providers,helper,dashboard,ops,billing,guard,links,policyBridge:account?.policyBridge})
 return Object.assign(async(req,res)=>{
  try{
   const method=req.method
   if(method==='POST'&&req.url==='/api/webhook'){
    if(!req.socket.encrypted||req.headers.origin&&req.headers.origin!==origin)problem(403,'Webhook 仅接受 HTTPS')
    return json(res,200,await center.agent.webhook(req.headers.authorization,await readJSON(req)))
   }
   if(method!=='GET'&&(req.headers.origin!==origin||req.headers['x-domus-open']!=='1'))problem(403,'请从本站操作')
   const url=new URL(req.url,origin)
   if(url.origin!==origin)problem(403,'请求来源无效')
   const route=method+' '+url.pathname
   const uid=await guard.session(req)
   if(route==='GET /api/session')return json(res,200,{configured:!!account,...account?.preview?{preview:true}:{},authenticated:!!uid,...uid&&req.headers['x-domus-open']==='1'?{subject:uid}:{},owner:uid==='owner',secure:!!req.socket.encrypted,passkeys:guard.passkeys,renewable:guard.canRenew(req)})
   if(route==='POST /api/renew')return json(res,200,await guard.renew(req,res))
   if(route==='POST /api/register')return json(res,200,await guard.register(req,await readJSON(req)))
   if(route==='POST /api/recover')return json(res,200,await guard.recover(req,await readJSON(req)))
   if(route==='POST /api/passkeys/options')return json(res,200,await guard.keyOptions(req,uid,await readJSON(req)))
   if(route==='POST /api/passkeys/verify')return json(res,200,await guard.keyVerify(req,res,uid,await readJSON(req)))
   if(route==='POST /api/login'){
    if(!account)problem(503,'请先在本机初始化')
    const b=await readJSON(req)
    const identity=await members.credentials(b?.name)
    const code=await auth.verify(req,b?.password,identity||null)
    if(code!==200){
     if(code!==429)await members.audit(identity?.id||'unknown','login_failed')
     problem(code,code===429?'请稍后再试':'账号或密码不正确')
    }
    return json(res,200,await guard.signIn(req,res,identity,b))
   }
   if(route==='POST /api/logout')return json(res,200,await guard.logout(req,res))
   if(!uid||req.headers['x-domus-open-user']&&req.headers['x-domus-open-user']!==uid)problem(401,'请重新登录')
   if(route==='GET /api/access')return await changes.listen(req,res,uid)
   if(route==='GET /api/guide')return json(res,200,await guideService.read(uid))
   if(route==='POST /api/guide')return json(res,200,await guideService.run(uid,await readJSON(req),req))
   if(route==='GET /api/security')return json(res,200,await guard.read(req,uid))
   if(route==='POST /api/security'){
    const result=await guard.change(req,res,uid,await readJSON(req))
    json(res,200,result);changes.refresh();return
   }
   if(route==='GET /api/preferences')return json(res,200,await desk.read(uid))
   if(route==='POST /api/preferences')return json(res,200,await desk.save(uid,await readJSON(req)))
   if(route==='GET /api/overview'){
    const result=await desk.overview(uid,url.searchParams.get('q')||'')
    if(uid==='owner'){
     try{
      await ownerClient.authorize()
      result.sources={emby:ownerClient.configured('emby'),mp:ownerClient.configured('mp')}
     }catch{result.sources={emby:false,mp:false,unavailable:true}}
    }
    return json(res,200,result)
   }
   if(route==='POST /api/recent')return json(res,200,await desk.visit(uid,await readJSON(req)))
   if(route==='GET /api/family')return json(res,200,{...await members.info(uid),access:await changes.scope(uid)})
   if(route==='POST /api/family'){
    const body=await readJSON(req)
    if(['manage','create'].includes(body?.action))await guard.confirm(uid,req,body)
    if(body?.action==='password'&&!auth.allow('password-change:'+uid,6))problem(429,'操作频繁，请稍后重试')
    const result=await members.change(uid,body)
    if(result.id){auth.revoke(result.id);changes.refresh()}
    return json(res,200,result)
   }
   if(/^\/api\/(automation|rules|tokens|connections|models|energy|router(?:\/speed)?|pt)$/.test(url.pathname))return json(res,200,await center.handle(route,uid,req,readJSON))
   if(url.pathname==='/api/family/chat'||url.pathname==='/api/assistant'&&uid==='owner')await billing.load()
   if(route==='POST /api/family/chat')return json(res,200,await members.ask(uid,await readJSON(req)))
   if(route==='GET /api/spaces')return json(res,200,await spaces.list(uid,url.searchParams))
   if(route==='POST /api/spaces'){
    const body=await readJSON(req)
    if(body?.action==='familyPhotos')problem(403,'请通过助手核对共享范围')
    const result=await spaces.edit(uid,body)
    if(body?.action==='grant')changes.refresh()
    return json(res,200,result)
   }
   if(route==='PUT /api/spaces/upload')return json(res,200,await spaces.upload(uid,url.searchParams,req))
   if(route==='GET /api/spaces/content')return await spaces.send(uid,url.searchParams,req,res)
   if(route==='GET /api/media/calibration')return await calibration(req,res)
   if(uid!=='owner'&&url.pathname.startsWith('/api/media/'))return await memberPlayer(req,res,url,uid)
   if(uid!=='owner')problem(403,'原有服务仅限所有者')
   if(url.pathname.startsWith('/api/media/'))return await media(req,res,url,uid)
   if(route==='GET /api/health')return json(res,200,await checkup.read(uid))
   if(route==='GET /api/operations')return json(res,200,await ops.read())
   if(route==='POST /api/operations')return json(res,200,await ops.act(await readJSON(req)))
   if(route==='GET /api/assistant')return json(res,200,helper.stats())
   if(route==='POST /api/assistant')return json(res,200,await helper.run(await readJSON(req)))
   if(route==='GET /api/traffic')return json(res,200,await dashboard.traffic())
   if(route==='GET /api/monitor')return json(res,200,{...dashboard.read(),portals:req.socket.encrypted&&!account?.preview?account?.portals:undefined})
   if(route==='POST /api/monitor')return json(res,200,await dashboard.edit(await readJSON(req)))
   if(route==='GET /api/status')return json(res,200,{...providers.get('system').status(),alerts:dashboard.count()+ops.count()+await center.alerts()})
   if(route==='GET /api/providers')return json(res,200,providers.describe())
   const nas=providers.get('nas'),p=url.searchParams.get('path')??''
   if(route==='GET /api/albums')return json(res,200,await providers.get('albums').list(p,url.searchParams.get('album')))
   if(route==='POST /api/albums')return json(res,200,await providers.get('albums').edit(await readJSON(req)))
   if(route==='GET /api/nas/files')return json(res,200,await nas.list(p,url.searchParams.get('q')??''))
   if(route==='PUT /api/nas/files')return json(res,201,await nas.upload(p,req))
   if(route==='GET /api/nas/download'||route==='GET /api/nas/preview')return await nas.send(p,res,route.endsWith('preview'))
   problem(404,'接口不存在')
  }catch(e){
   if(res.headersSent||res.destroyed)return res.destroy()
   const mapped=req.url.startsWith('/api/media/')&&!e.status?[502,'影音服务暂时不可用']:{ENOENT:[404,'文件或共享目录不可用'],EEXIST:[409,'同名文件已存在，请重命名后上传'],ENOSPC:[507,'存储空间不足'],EPERM:[403,'共享权限不足'],EACCES:[403,'共享权限不足']}[e.code]
   const [code,error]=mapped??(e.status?[e.status,e.message]:[503,'无法连接存储，请检查 NAS 和共享权限'])
   json(res,code,{error})
  }
 },{dashboard,ops,center})
}
