import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {setTimeout as pause} from 'node:timers/promises'
import {once} from 'node:events'
import {policyControl} from '../backend/network.mjs'

test('回环 HTTP 控制器逐个接收延迟 GET，禁止跟随重定向，最多并发四个',async t=>{
 const group='手动组',names=['首选节点','中文 + 01 ?#','不可用','不允许跳转']
 const proxies=Object.fromEntries(names.map(name=>[name,{type:'Shadowsocks'}]))
 proxies[group]={type:'Selector',now:names[0],all:names}
 const secret=randomUUID(),calls=[]
 let pending=0,peak=0
 const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost')
  calls.push({method:req.method,path:url.pathname,auth:req.headers.authorization==='Bearer '+secret})
  const respond=body=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(body))
  if(url.pathname==='/version')return respond({version:'v1.0.0'})
  if(url.pathname==='/proxies')return respond({proxies})
  const name=decodeURIComponent(url.pathname.split('/')[2]||'')
  pending++
  peak=Math.max(peak,pending)
  await pause(25)
  pending--
  if(name===names[3])return res.writeHead(302,{Location:'/not-allowed'}).end()
  if(name===names[2])return res.writeHead(504).end()
  return respond({delay:name===names[1]?17:45})
 })
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>{server.closeAllConnections();server.close()})
 const owner={id:'owner'}
 const service=policyControl({db:async()=>({}),user:()=>owner},{
  DOMUS_OPEN_MIHOMO_URL:'http://127.0.0.1:'+server.address().port,
  DOMUS_OPEN_MIHOMO_SECRET:secret,DOMUS_OPEN_MIHOMO_GROUPS:JSON.stringify({[group]:names})
 })
 const initial=await service.read(owner)
 const request={action:'delay',group,revision:initial.groups[0].revision,nodes:names}
 const result=await service.measure(owner,request)
 assert.equal(peak,4)
 assert.deepEqual(result.results.map(r=>[r.status,r.delay]),[['ok',45],['ok',17],['timeout',null],['failed',null]])
 assert.ok(calls.every(entry=>entry.method==='GET'&&entry.auth))
 assert.deepEqual(calls.filter(e=>e.path.endsWith('/delay')).map(x=>x.path).sort(),names.map(n=>'/proxies/'+encodeURIComponent(n)+'/delay').sort())
 assert.ok(!calls.some(entry=>entry.path.includes('/group/')||entry.path==='/not-allowed'))
 assert.equal((await service.read(owner)).groups[0].current,names[0])
 assert.ok(!JSON.stringify(result).includes(secret))
})
