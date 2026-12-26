import {clashSnapshot} from './traffic.mjs'
import {policyControl,wireguard} from './network.mjs'
import {rules} from './rules.mjs'
import {router} from './control.mjs'
import {speedMeter} from './speed.mjs'
import {automation} from './automation.mjs'
import {energyCenter} from './energy.mjs'
import {problem} from './files.mjs'

export function centers({f,spaces,providers,helper,dashboard,ops,billing,guard,links,policyBridge}){
 const energy=energyCenter(f,process.env,Date.now,links)
 const household=rules({f,dashboard,providers,energy})
 const policy=policyControl(f,process.env,fetch,policyBridge)
 const gateway=router(f.dir,dashboard,f)
 const manager=u=>u.id==='owner'||u.role==='admin'&&u.networkAdmin===true
 const speed=speedMeter(policyBridge,async id=>manager(f.user(await f.db(),id)))
 const agent=automation({f,spaces,helper,providers,ops,billing,energy})
 async function pt(check){
  if(check){
   const mp=providers.get('moviepilot')
   let online=null
   try{await mp.c.authorize();online=(await mp.siteStatus(process.env.DOMUS_OPEN_LICENSED_SITE)).online}catch{online=false}
   await f.write(d=>{
    d.pt={at:Date.now(),online}
    f.log(d,'owner',online?'pt.available':'pt.unverified')
   })
  }
  const d=await f.db()
  return {last:d.pt,remind:!d.pt?.online||Date.now()-d.pt.at>7*86400000,logs:d.audit.filter(x=>x.action.startsWith('pt.')).slice(0,15)}
 }
 async function handle(route,id,req,read){
  const secure=!!req.socket.encrypted
  const local=secure||['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
  if(route.endsWith(' /api/connections')){
   if(id!=='owner'||!local)problem(403,'请以所有者身份在 HTTPS 或服务本机管理连接')
   if(route==='GET /api/connections')return links.read(id)
   if(route==='POST /api/connections'){
    const b=await read(req)
    await guard.confirm(id,req,b||{})
    return links.act(id,b)
   }
  }
  if(route==='GET /api/rules')return household.read(id)
  if(route==='POST /api/rules'){
   const b=await read(req)
   if(b?.kind==='download'&&b?.action==='toggle'&&b.enabled===true)await guard.confirm(id,req,b)
   return household.change(id,b)
  }
  if(route==='GET /api/automation')return {...await agent.read(id),secure,admin:id==='owner'}
  if(route==='POST /api/automation')return agent.action(id,await read(req))
  if(route==='POST /api/tokens'){
   if(!local)problem(403,'请从 HTTPS 或服务本机管理令牌')
   return agent.manage(id,await read(req))
  }
  if(route==='GET /api/models')return billing.summary(id)
  if(route.endsWith(' /api/router')||route.endsWith(' /api/router/speed')){
   const user=f.user(await f.db(),id)
   if(!manager(user))problem(403,'无网络管理权限')
   if(route==='GET /api/router/speed')return speed.read(id)
   if(route==='POST /api/router/speed'){
    if(!local)problem(403,'请通过 HTTPS 或服务本机测速')
    return speed.act(id,await read(req))
   }
   if(route==='GET /api/router')return {...(id==='owner'?await gateway.read():{versions:[],changes:[],limited:true}),tunnelStatus:wireguard(dashboard.read()),clash:clashSnapshot(dashboard.read()),policy:{...await policy.read(user),verify:!guard.recentlyVerified(req)}}
   if(route==='POST /api/router'){
    const b=await read(req)
    if(b?.action==='delay'){
     if(!local)problem(403,'请通过 HTTPS 或服务本机进行节点测速')
     const controller=new AbortController()
     const abort=()=>controller.abort()
     req.socket.once?.('close',abort)
     try{return await policy.measure(user,b,controller.signal)}
     finally{req.socket.off?.('close',abort)}
    }
    if(['policy','recover'].includes(b?.action)){
     await guard.confirm(id,req,b)
     return policy.apply(user,b)
    }
    if(id!=='owner')problem(403,'仅所有者可读取配置归档')
    return gateway.act(b)
   }
  }
  if(id!=='owner')problem(403,'仅所有者可管理此服务')
  if(route==='POST /api/models'){
   if(!local)problem(403,'请在 HTTPS 或服务本机设置模型')
   const b=await read(req)
   await guard.confirm(id,req,b||{})
   if(b?.action!=='test')problem(409,'请在连接与模型中先验证，再保存')
   return billing.act(b)
  }
  if(route==='GET /api/energy')return energy.read()
  if(route==='POST /api/energy')return energy.act(await read(req))
  if(route==='GET /api/pt')return pt(false)
  if(route==='POST /api/pt'){
   if((await read(req))?.confirm!==true)problem(403,'请先确认手动检查')
   return pt(true)
  }
  problem(404,'接口不存在')
 }
 function start(){
  let busy=false,failed=false
  async function tick(){
   if(busy)return
   busy=true
   try{
    if(energy.configured)await energy.sample()
    if(failed)await f.audit('owner','energy.recovered')
    failed=false
   }catch{
    if(!failed)await f.audit('owner','energy.unavailable').catch(()=>{})
    failed=true
   }finally{busy=false}
  }
  const run=async()=>{await tick().catch(()=>{});await household.tick().catch(()=>f.audit('owner','rule.unavailable').catch(()=>{}))}
  void run()
  const timer=setInterval(()=>void run(),30000)
  return ()=>clearInterval(timer)
 }
 async function alerts(){
  const d=await f.db()
  return (d.power?.devices.filter(x=>x.alarm&&Date.now()-x.time<=120000).length||0)+(d.pt&&(!d.pt.online||Date.now()-d.pt.at>7*86400000)?1:0)
 }
 return {agent,handle,start,alerts,household}
}
