import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomBytes,randomUUID} from 'node:crypto'
import {policyControl} from '../backend/network.mjs'
import {candidate,createDelayProbe,normalizeResults,revision,validBatch} from '../backend/node-delay.mjs'
import {selectorClient,selectorWorker} from '../backend/selector.mjs'
import {owner} from '../backend/auth.mjs'
import {makeServer} from '../server.mjs'

const root={id:'owner',role:'owner'},admin={id:'manager',role:'admin',networkAdmin:true}
const group='手动选择',a='示例甲 #A?测试&',b='示例乙',c='示例丙',d='测试 04'
const notice='到期时间：2099-12-31'
function snapshot(){
 const members=[notice,a,b,c,d,'DIRECT','自动组','孤立记录','REJECT','../other',a]
 const proxies={
  [group]:{type:'Selector',now:a,all:members},
  [a]:{leaf:true,type:'VMess',history:[{time:'2000-01-01T00:00:00Z',delay:42}]},
  [b]:{leaf:true,type:'Trojan'},[c]:{leaf:true,type:'Shadowsocks'},[d]:{leaf:true,type:'VLESS'},
  [notice]:{leaf:true,type:'VMess'},DIRECT:{type:'Direct'},REJECT:{type:'Reject'},
  自动组:{type:'URLTest',all:[a,b],now:a}
 }
 return {version:'v1.0.0',proxies,nodeDelay:true}
}
function data(user=root){
 return {db:async()=>({}),user:()=>user,write:()=>assert.fail('测速不应写入策略或数据库')}
}
const env=()=>({DOMUS_OPEN_MIHOMO_SECRET:randomUUID(),DOMUS_OPEN_MIHOMO_URL:'https://controller.example.org',
 DOMUS_OPEN_MIHOMO_GROUPS:JSON.stringify({[group]:[a,b,c,d,notice,'自动组','DIRECT']})})
function query(nodes=[a],snap=snapshot()){
 return {action:'delay',group,revision:revision(snap.proxies[group]),nodes}
}
function mockBridge(options={}){
 return {read:async()=>snapshot(),delay:async q=>q.nodes.map(()=>({status:'ok',delay:68})),
  select:()=>assert.fail('不能切换节点'),speed:()=>assert.fail('不能触发宽带测速'),...options}
}
async function isolated(t){
 const dir=await mkdtemp(join(tmpdir(),'domus-nodes-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 return dir
}

test('只测授权叶节点，逐个编码中文与特殊字符，忽略说明及嵌套组',async()=>{
 const config=env(),seen=[]
 async function send(url,init){
  assert.equal(init.method,'GET')
  assert.equal(init.redirect,'error')
  assert.equal(init.headers.Authorization,'Bearer '+config.DOMUS_OPEN_MIHOMO_SECRET)
  assert.equal(url.origin,config.DOMUS_OPEN_MIHOMO_URL)
  if(url.pathname==='/version')return Response.json({version:'v1.0.0'})
  if(url.pathname==='/proxies')return Response.json({proxies:snapshot().proxies})
  assert.equal(url.pathname,'/proxies/'+encodeURIComponent(a)+'/delay')
  assert.deepEqual(Object.fromEntries(url.searchParams),{url:'https://www.gstatic.com/generate_204',timeout:'4500',expected:'204'})
  seen.push(url.pathname)
  return Response.json({delay:83,internal:config.DOMUS_OPEN_MIHOMO_SECRET})
 }
 const service=policyControl(data(),config,send)
 const initial=await service.read(root)
 const g=initial.groups[0]
 assert.equal(g.current,a)
 assert.deepEqual(g.nodes.filter(n=>n.testable).map(n=>n.name),[a,b,c,d])
 assert.equal(g.nodes.find(n=>n.name===a).delay,42)
 const result=await service.measure(root,query())
 assert.equal(result.results[0].delay,83)
 assert.equal(result.results[0].status,'ok')
 assert.equal(JSON.stringify(result).includes(config.DOMUS_OPEN_MIHOMO_SECRET),false)
 assert.equal(seen.length,1)
 const refreshed=(await service.read(root)).groups[0]
 assert.equal(refreshed.current,a)
 assert.equal(refreshed.nodes.find(n=>n.name===a).delay,83)
})

test('混合响应逐项返回，控制器超时和缺字段不会显示虚假毫秒',async()=>{
 const send=async url=>{
  const node=decodeURIComponent(url.pathname.split('/')[2])
  if(node===a)return Response.json({delay:1})
  if(node===b)throw new DOMException('private error','TimeoutError')
  if(node===c)return Response.json({})
  return new Response(null,{status:504})
 }
 const probe=createDelayProbe(env(),send)
 assert.deepEqual(await probe(query([a,b,c,d])),[
  {status:'ok',delay:1},{status:'timeout',delay:null},{status:'failed',delay:null},{status:'timeout',delay:null}
 ])
 for(const value of [0,65535,-1,9.4,'23',null,undefined]){
  const rows=await createDelayProbe(env(),async()=>Response.json({delay:value}))(query())
  assert.equal(rows[0].delay,null)
 }
 assert.throws(()=>normalizeResults([{status:'ok',delay:0}],1))
 assert.throws(()=>normalizeResults([],1))
})

test('拒绝自定义目标、越权批次、重复节点、保留名、说明及过期策略',async()=>{
 let hits=0
 const service=policyControl(data(),{},fetch,mockBridge({delay:async()=>{hits++}}))
 for(const node of ['..','x/y','a\\b','group?token=token','\0','\ud800',notice,'DIRECT','PASS','REJECT-DROP','剩余流量:10 GB']){
  assert.equal(candidate(node),false)
  await assert.rejects(service.measure(root,query([node])),{status:400})
 }
 for(const req of [{...query(),url:'https://example.invalid/'},{...query(),timeout:500},{...query(),action:'policy'},
  query([]),query([a,a]),query([a,b,c,d,'过多']),{...query(),revision:'bad'},{...query(),group:'../query'}]){
  await assert.rejects(service.measure(root,req),{status:400})
 }
 for(const name of ['自动组','孤立记录','其他组的节点'])await assert.rejects(service.measure(root,query([name])),{status:403})
 await assert.rejects(service.measure(root,{...query(),revision:'0'.repeat(24)}),{status:409})
 await assert.rejects(service.measure({id:'child',role:'member'},query()),{status:403})
 await assert.rejects(service.measure({...admin,networkAdmin:false},query()),{status:403})
 assert.equal(hits,0)
 assert.equal(validBatch(query([a,b,c,d])),true)
})

test('授权管理员只能测白名单，执行前后复核网络权限',async()=>{
 let count=0,allowed=true
 const store={...data(admin),user:()=>({...admin,networkAdmin:allowed})}
 const service=policyControl(store,{DOMUS_OPEN_MIHOMO_GROUPS:JSON.stringify({[group]:[a]})},fetch,
  mockBridge({delay:async()=>{count++;allowed=false;return [{status:'ok',delay:4}]}}))
 await assert.rejects(service.measure(admin,query([a,b])),{status:403})
 await assert.rejects(service.measure(admin,query()),{status:403})
 assert.equal(count,1)
 assert.equal((await service.read(admin)).groups[0].nodes.find(n=>n.name===a).delay,42)
 const revoked=policyControl(store,{DOMUS_OPEN_MIHOMO_GROUPS:JSON.stringify({[group]:[a]})},fetch,mockBridge())
 await assert.rejects(revoked.measure(admin,query()),{status:403})
})

test('旧中继或无控制器时明确不可用，不退回宽带测速',async()=>{
 const service=policyControl(data(),{},fetch,mockBridge({read:async()=>({...snapshot(),nodeDelay:undefined})}))
 assert.equal((await service.read(root)).groups[0].delayReady,false)
 await assert.rejects(service.measure(root,query()),{status:503})
 await assert.rejects(policyControl(data(),{}).measure(root,query()),{status:503})
 const withUser=new URL('https://controller.example.org')
 withUser.username='fixture'
 for(const value of ['http://controller.example.org',withUser.href,'https://controller.example.org/u','https://controller.example.org/?url=bad','file:///']){
  assert.equal(createDelayProbe({...env(),DOMUS_OPEN_MIHOMO_URL:value}),undefined)
 }
})

test('旧中继兼容已配置的直连控制器，跨控制器策略不一致时禁止发测',async()=>{
 let matches=false,hits=0
 const bridge=mockBridge({read:async()=>({...snapshot(),nodeDelay:false})})
 const service=policyControl(data(),env(),async url=>{
  if(url.pathname==='/proxies'){
   const state=snapshot()
   if(!matches)state.proxies[group].now=b
   return Response.json(state)
  }
  hits++
  return Response.json({delay:25})
 },bridge)
 await assert.rejects(service.measure(root,query()),{status:409})
 assert.equal(hits,0)
 matches=true
 assert.equal((await service.measure(root,query())).results[0].delay,25)
 assert.equal(hits,1)
})

test('重复操作互斥，取消不写缓存，控制器拒绝授权不泄露内部错误',async()=>{
 let release
 const started=Promise.withResolvers()
 const service=policyControl(data(),{},fetch,mockBridge({delay:async()=>{
  started.resolve()
  return new Promise(resolve=>{release=()=>resolve([{status:'ok',delay:2}])})
 }}))
 const controller=new AbortController()
 const pending=service.measure(root,query(),controller.signal)
 await started.promise
 await assert.rejects(service.measure(root,query()),{status:409})
 controller.abort()
 release()
 await assert.rejects(pending,{status:502})
 assert.equal((await service.read(root)).groups[0].nodes.find(n=>n.name===a).delay,42)
 const faulty=policyControl(data(),{},fetch,mockBridge({delay:async()=>{throw Object.assign(Error('private detail'),{status:502})}}))
 await assert.rejects(faulty.measure(root,query()),e=>e.status===502&&!e.message.includes('private detail'))
 await assert.rejects(createDelayProbe(env(),async()=>new Response(null,{status:403}))(query()),/denied/)
})

test('隔离目录内经加密中继往返，旧选择与宽带通道保持独立，过期请求拒绝',async t=>{
 const dir=await isolated(t),key=randomBytes(32),calls=[]
 const worker=selectorWorker(dir,key,async req=>{
  calls.push(req.op)
  if(req.op==='list')return snapshot()
  if(req.op==='speed')return {phase:req.step}
  throw Error('Unexpected write')
 },{interval:12,delay:async req=>req.nodes.map((_,i)=>({status:'ok',delay:i+20,ignored:'private'}))})
 t.after(worker)
 const client=selectorClient(dir,key,{timeout:1300,interval:12})
 const service=policyControl(data(),{},fetch,client)
 const read=await service.read(root)
 assert.equal(read.groups[0].delayReady,true)
 const rows=await service.measure(root,query([a,b,c,d]))
 assert.deepEqual(rows.results.map(x=>x.delay),[20,21,22,23])
 assert.ok(!JSON.stringify(rows).includes('private'))
 assert.ok(!calls.includes('select'))
 assert.equal((await client.speed('ping')).phase,'ping')
 const {action,...q}=query()
 await assert.rejects(client.delay({...q,revision:'1'.repeat(24)}),/unavailable/)
 await assert.rejects(client.delay({...q,url:'https://example.invalid'}),/Invalid latency query/)
 assert.ok((await readdir(dir)).includes('oc-delay-request.enc'))
})

test('固定命令仅在路由明确声明后启用，逐个复核目标，错误不污染其他结果',async t=>{
 const dir=await isolated(t),key=randomBytes(32),calls=[]
 let capability,changed=false
 const stop=selectorWorker(dir,key,async request=>{
  if(request.op==='list'){
   const packet=snapshot()
   packet.nodeDelay=capability
   if(changed)packet.proxies[group].now=b
   return packet
  }
  calls.push(request)
  if(request.node===b)return {op:'delay',node:b,status:'timeout'}
  if(request.node===c)return {op:'delay',node:d,status:'ok',delay:20}
  if(request.node===d)throw Error('internal')
  return {op:'delay',node:a,status:'ok',delay:27,debug:'omit'}
 },{interval:10})
 t.after(stop)
 const client=selectorClient(dir,key,{timeout:1800,interval:12})
 const service=policyControl(data(),{},fetch,client)
 const {action,...one}=query([a])
 for(const value of [undefined,true,'old']){
  capability=value
  assert.equal((await client.read()).nodeDelay,false)
  await assert.rejects(client.delay(one),/unavailable/)
 }
 assert.equal(calls.length,0)
 capability='single-v1'
 assert.equal((await service.read(root)).groups[0].delayReady,true)
 const result=await service.measure(root,query([a,b,c,d]))
 assert.deepEqual(calls,[a,b,c,d].map(node=>({op:'delay',group,node,expected:a})))
 assert.deepEqual(result.results.map(x=>[x.name,x.status,x.delay]),[
  [a,'ok',27],[b,'timeout',null],[c,'failed',null],[d,'failed',null]
 ])
 assert.doesNotMatch(JSON.stringify(result),/omit|internal/)
 changed=true
 await assert.rejects(client.delay(one),/unavailable/)
 changed=false
 capability=undefined
 await assert.rejects(client.delay(one),/unavailable/)
 assert.equal(calls.length,4)
})

test('旧采集器未配置测速时保留列表和手动选择能力',async t=>{
 const dir=await isolated(t),key=randomBytes(32)
 const stop=selectorWorker(dir,key,async req=>req.op==='list'?snapshot():{ok:req.op==='select'},{interval:10,delay:null})
 t.after(stop)
 const client=selectorClient(dir,key,{timeout:1500,interval:15})
 assert.equal((await client.read()).nodeDelay,false)
 assert.equal((await client.select({group,node:b,expected:a})).ok,true)
})

test('真实本地 HTTP 路由通过会话、同源和权限校验，GET 刷新保留测速',async t=>{
 const dir=await isolated(t),password=randomUUID(),account=await owner(password)
 const service=makeServer({...account,albumDir:dir,preview:true,policyBridge:mockBridge()},'domus.test')
 const {Readable}=await import('node:stream')
 const call=async (path,body,cookie='',other={})=>{
  const method=body?'POST':'GET'
  const req=Readable.from(body?[JSON.stringify(body)]:[])
  Object.assign(req,{method,url:path,socket:{remoteAddress:'127.0.0.1'},headers:{
   host:'domus.test',origin:'http://domus.test','x-domus-open':'1','content-type':'application/json',cookie},...other})
  const cookies=[]
  const res={setHeader(k,v){if(k.toLowerCase()==='set-cookie')cookies.push(v)},appendHeader(k,v){this.setHeader(k,v)},
   writeHead(code){this.code=code;return this},end(s){this.body=s?JSON.parse(s):null}}
  await service.listeners('request')[0](req,res)
  return {code:res.code,body:res.body,cookie:cookies.flat().map(x=>x.split(';')[0]).join('; ')}
 }
 const path='/api/router'
 assert.equal((await call(path,query())).code,401)
 const login=await call('/api/login',{name:'owner',password})
 assert.equal(login.code,200)
 const cookie=login.cookie
 assert.ok(cookie)
 const result=await call(path,query(),cookie)
 assert.equal(result.code,200)
 assert.equal(result.body.results[0].delay,68)
 const report=await call(path,null,cookie)
 assert.equal(report.code,200)
 assert.equal(report.body.policy.groups[0].nodes.find(n=>n.name===a).delay,68)
 assert.equal((await call(path,query(),cookie,{socket:{remoteAddress:'not-local.test'}})).code,403)
 assert.equal((await call(path,query(),cookie,{headers:{host:'domus.test',origin:'https://other.example.org',cookie}})).code,403)
 assert.equal((await call(path,{action:'delay',nodes:[a]},cookie)).code,400)
})
