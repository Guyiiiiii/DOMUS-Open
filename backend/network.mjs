import {setTimeout as wait} from 'node:timers/promises'
import {title,choiceName,revision,latency,isLeaf,validBatch,controllerOrigin,createDelayProbe,normalizeResults,matchesSnapshot} from './node-delay.mjs'
import {problem} from './files.mjs'

export function wireguard(snapshot,now=Date.now()){
 const {net,peers=[],router,remotePing,tunnel}=snapshot
 const stale=!!snapshot.sampleError||!net?.t||now-net.t>90000||net.t>now+5000
 const interfaces=router?.wireguard||[]
 const state=stale?'采集失效':interfaces.some(x=>x.up)?'接口运行中':interfaces.length?'接口已停用':peers.length?'已识别接口，运行状态待核对':'未采集到接口'
 const rows=peers.map((p,i)=>{
  const target=!!tunnel&&p.ip.split(',').includes(tunnel+'/32')
  const down=interfaces.find(x=>x.name===p.iface)?.up===false
  const evidence=stale?'样本已过期':down?'接口关闭':target&&remotePing?.loss===100?'当前探测未响应':target&&remotePing?.loss===0?'当前探测可达':p.hand?'仅有握手记录':'尚无握手记录'
  const status=stale?'采集失效':down?'接口异常':!p.hand?'从未握手':p.hand>now+60000?'请核对时钟':now-p.hand<=180000?'近期活跃':'空闲'
  return {name:target?'远程':p.iface+' · 对端 '+(i+1),status,evidence,hand:p.hand||null,rx:Number.isFinite(p.rx)?p.rx:null,tx:Number.isFinite(p.tx)?p.tx:null}
 })
 return {state,stale,at:net?.t||null,rows}
}

export function identify(d,label={}){
 const mac=d.mac||'',random=!!(parseInt(mac.split(':')[0],16)&2)
 const hints=[d.name,d.mdns,d.ssdp,random?null:d.vendor].filter(v=>typeof v==='string')
 const source=hints.join(' ')
 const categories=[['手机',/iphone|android|pixel[- ]?\d|galaxy[- ]?s|redmi|oneplus|huawei[- ]?p\d/i],['平板',/ipad|galaxy[- ]?tab/i],['播放器',/apple[- ]?tv|chromecast|shield|roku|kodi/i],['电视',/smart[- ]?tv|bravia|电视|mi[- ]?tv|webos/i],['NAS',/synology|diskstation|qnap|\bnas\b/i],['路由器',/openwrt|kwrt|router|immortalwrt/i],['电脑',/macbook|imac|desktop[-_]|laptop|thinkpad|windows[- ]?pc/i]]
 const hits=categories.filter(([,test])=>test.test(source))
 const reason=[d.dhcp&&'DHCP',d.mdns&&'mDNS',d.ssdp&&'SSDP',!random&&d.vendor&&'厂商',d.link==='Wi-Fi'&&'无线关联',random&&'本地管理地址，可能为随机地址'].filter(Boolean)
 const manual=!!label.kind&&label.kind!=='自动识别'
 return {kind:manual?label.kind:hits.length===1?hits[0][0]:'待识别',confidence:manual?'手动指定':hits.length===1?random?'低':reason.length>1?'较高':'中':'不足',basis:manual?'用户修正':reason.join(' / ')||'邻居表',random}
}

export function policyControl(f,env=process.env,transport=fetch,bridge){
 const origin=env.DOMUS_OPEN_MIHOMO_URL,secret=env.DOMUS_OPEN_MIHOMO_SECRET
 let enabled,base,allow,setting,busy=false
 const probe=createDelayProbe(env,transport)
 const latest=new Map()
 const cacheKey=(group,rev,node)=>JSON.stringify([group,rev,node])
 let nextProbe=0
 if(bridge){
  enabled=true
  if(probe)base=controllerOrigin(origin)
  // The owner explicitly confirms one group and target per change. Other
  // admins still require an existing independent server-side group grant.
  try{allow=JSON.parse(env.DOMUS_OPEN_MIHOMO_GROUPS||'{}')}catch{allow={}}
  if(!allow||typeof allow!=='object'||Array.isArray(allow))allow={}
 }
 else if(!origin||!secret)setting='缺少服务端控制器地址或访问密钥'
 else{
  try{
   base=controllerOrigin(origin)
   allow=JSON.parse(env.DOMUS_OPEN_MIHOMO_GROUPS||'{}')
   if(!allow||typeof allow!=='object'||Array.isArray(allow)||!Object.entries(allow).every(([k,v])=>title(k)&&Array.isArray(v)&&v.every(title)))throw Error()
   enabled=true
  }catch{setting='控制器需要固定 HTTPS 地址或回环地址，并提供有效的手动组列表'}
 }
 async function request(path,choice){
  if(!enabled)problem(503,setting)
  try{
   const r=await transport(new URL(path,base),{method:choice?'PUT':'GET',redirect:'error',signal:AbortSignal.timeout(4500),
    headers:{Authorization:'Bearer '+secret,...choice?{'Content-Type':'application/json'}:{}},body:choice?JSON.stringify({name:choice}):undefined})
   if(!r.ok){await r.body?.cancel();problem(502,[401,403].includes(r.status)?'控制器拒绝授权':'控制器响应异常')}
   if(choice){await r.body?.cancel();return}
   return await r.json()
  }catch(e){if(e.status===502)throw e;problem(502,e.name==='TimeoutError'?'控制器响应超时':'控制器不可达，请检查地址、证书和访问范围')}
 }
 async function state(user){
  const packet=bridge?await bridge.read():null
  const version=bridge?packet?.version:(await request('version'))?.version
  if(typeof version!=='string'||!version||version.length>100)problem(502,'无法识别控制器版本')
  const {proxies}=(bridge?packet:await request('proxies'))||{}
  if(!proxies||typeof proxies!=='object'||Array.isArray(proxies))problem(502,'控制器未返回可用组')
  const safe=x=>title(x)&&(!secret||!x.includes(secret))
  const relay=packet?.nodeDelay===true&&typeof bridge?.delay==='function'
  const ready=relay||!!probe
  const saved=(await f.db()).policy
  const groups=[]
  for(const [name,g] of Object.entries(proxies)){
   if(!safe(name)||!['Selector','URLTest','Fallback','LoadBalance'].includes(g?.type)||!Array.isArray(g.all))continue
   if(bridge&&(!choiceName(name)||g.type!=='Selector'||!safe(g.now)||g.all.length>512))continue
   const permitted=Object.hasOwn(allow,name)&&Array.isArray(allow[name])?allow[name]:[]
   const manual=g.type==='Selector'&&(bridge&&user?.id==='owner'||permitted.length>0)
   const members=[...new Set(g.all.filter(safe))].filter(x=>!bridge||choiceName(x)&&Object.hasOwn(proxies,x)&&proxies[x]?.leaf===true&&!proxies[x].all).slice(0,512)
   if(bridge&&!members.length)continue
   const rev=revision(g)
   const nodes=members.map(node=>{
    const h=proxies[node]?.history?.at?.(-1)
    const allowed=manual&&choiceName(node)&&(bridge&&user?.id==='owner'||permitted.includes(node))
    const testable=!!(allowed&&Object.hasOwn(proxies,node)&&isLeaf(node,proxies[node]))
    const sample=testable&&latest.get(cacheKey(name,rev,node))
    const time=Date.parse(h?.time)||null
    const recent=sample&&sample.time>Date.now()-600000&&sample.time>=(time||0)
    return {name:node,allowed,testable,...recent?sample:{delay:latency(h?.delay),time}}
   })
   const previous=saved?.find(r=>r.group===name)
   const undo=previous?.current===g.now&&previous.revision===rev&&nodes.some(x=>x.allowed&&x.name===previous.previous)?previous.previous:null
   groups.push({name,type:g.type,current:safe(g.now)?g.now:null,manual:nodes.some(x=>x.allowed),nodes,revision:rev,undo,delayReady:ready})
  }
  return {version:safe(version)?version:'已验证',updated:Date.now(),groups,relay}
 }
 async function read(user){
  if(!enabled)return {available:false,message:setting}
  try{const {relay,...result}=await state(user);return {available:true,...result}}
  catch(e){return {available:false,message:e.status===502?e.message:'暂时无法读取控制器'}}
 }
 async function measure(user,body,signal){
  const manager=u=>u?.id==='owner'||u?.role==='admin'&&u.networkAdmin===true
  if(!manager(user))problem(403,'无网络管理权限')
  if(!enabled)problem(503,setting)
  if(body?.action!=='delay'||Object.keys(body).length!==4||!validBatch(body))problem(400,'请选择有效的策略组和节点')
  if(busy)problem(409,'正在处理其他节点操作，请稍后重试')
  busy=true
  const {group:name,revision:rev,nodes}=body
  const query={group:name,revision:rev,nodes}
  try{
   if(nextProbe>Date.now())await wait(nextProbe-Date.now(),undefined,{signal})
   signal?.throwIfAborted()
   const snap=await state(user)
   const group=snap.groups.find(g=>g.name===name)
   if(!group||nodes.some(node=>!group.nodes.some(n=>n.name===node&&n.testable)))problem(403,'没有这些节点的测速权限')
   if(group.revision!==rev)problem(409,'策略组已变化，请刷新后重试')
   if(!group.delayReady)problem(503,'当前控制器或采集器尚未接入节点测速')
   // When the list is relayed but the probe runs here, require an exact
   // group match on the second controller connection before sending names.
   if(bridge&&!snap.relay&&!matchesSnapshot((await request('proxies'))?.proxies,query))
    problem(409,'测速控制器与当前策略组不一致，请刷新后重试')
   if(!manager(f.user(await f.db(),user.id)))problem(403,'网络权限已撤销')
   signal?.throwIfAborted()
   nextProbe=Date.now()+500
   let rows
   try{rows=normalizeResults(snap.relay?await bridge.delay(query):await probe(query,signal),nodes.length)}
   catch{problem(502,'节点测速暂时不可用，请检查控制器和采集器后重试')}
   signal?.throwIfAborted()
   if(!manager(f.user(await f.db(),user.id)))problem(403,'网络权限已撤销')
   const time=Date.now()
   const results=rows.map((row,i)=>{
    const key=cacheKey(name,rev,nodes[i])
    const item={...row,time}
    latest.delete(key)
    latest.set(key,item)
    if(latest.size>512)latest.delete(latest.keys().next().value)
    return {name:nodes[i],...item}
   })
   return {group:name,revision:rev,results}
  }catch(error){
   if([400,401,403,409,502,503].includes(error?.status))throw error
   problem(502,'节点测速暂时不可用，请检查控制器和采集器后重试')
  }finally{busy=false}
 }
 async function apply(user,b){
  if(user.id!=='owner'&&!(user.role==='admin'&&user.networkAdmin===true))problem(403,'没有网络管理授权')
  if(!enabled)problem(503,setting)
  if(!['policy','recover'].includes(b.action)||b.confirm!==true||!choiceName(b.group)||!choiceName(b.node))problem(400,'请明确确认策略组和目标')
  if(busy)problem(409,'正在核对上次操作，请稍后重试')
  busy=true
  try{
   const group=(await state(user)).groups.find(g=>g.name===b.group)
   if(!group||!group.manual||!group.current||!group.nodes.some(x=>x.name===b.node&&x.allowed))problem(403,'策略组或节点未获手动授权')
   if(group.revision!==b.revision||group.current===b.node||bridge&&b.expected!==group.current)problem(409,'策略已变化，请刷新后确认')
   if(b.action==='recover'&&group.undo!==b.node)problem(409,'原状态已变化，不能覆盖其他人的修改')
   await f.write(d=>{
    const u=f.user(d,user.id)
    if(u.id!=='owner'&&!(u.role==='admin'&&u.networkAdmin===true))problem(403,'网络权限已撤销')
    d.policyIntent={group:group.name,previous:group.current,target:b.node,time:Date.now()}
    f.log(d,user.id,'router.policy.pending')
   })
   let failure=false
   try{
    if(bridge)await bridge.select({group:group.name,node:b.node,expected:group.current})
    else await request('proxies/'+encodeURIComponent(group.name),b.node)
   }catch{failure=true}
   const after=await state(user).catch(()=>null)
   const check=after?.groups.find(g=>g.name===group.name)
   const verified=check?.current===b.node
   await f.write(d=>{
    if(verified){
     d.policy=[{group:group.name,previous:group.current,current:b.node,revision:check.revision},...(d.policy||[]).filter(x=>x.group!==group.name)].slice(0,64)
     delete d.policyIntent
    }
    f.log(d,user.id,verified?'router.policy.verified':'router.policy.uncertain')
   })
   if(!verified)problem(409,check?.current===group.current?'控制器未完成切换，原选择仍在使用':'未能确认最终选择。请刷新核对，未自动覆盖当前状态')
   return {message:failure?'提交未收到确认，已回读核实目标生效':'已回读核实当前选择'}
  }finally{busy=false}
 }
 return {read,apply,measure}
}
