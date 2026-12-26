import test from 'node:test'
import assert from 'node:assert/strict'
import {query} from '../integrations/collector.mjs'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'
import {selectorClient,selectorWorker} from '../backend/selector.mjs'
import {policyControl} from '../backend/network.mjs'

test('采集器固定命令沿用原输入格式，模拟单节点往返不触发切换',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'domus-collector-fixture-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const key=randomBytes(32),proof=randomBytes(32).toString('hex'),observed=[]
 const node='示例 01 ?#&',group='手动组',current='上级组'
 const input={version:'test',nodeDelay:'single-v1',proxies:{
  [group]:{type:'Selector',now:current,all:[node]},[node]:{leaf:true}
 }}
 const execFile=(file,args,options,callback)=>({stdin:{on(){},end(body){
  const [capability,request,tail]=body.split('\n')
  const item=JSON.parse(request)
  observed.push({file,command:args.at(-1),hasProof:capability===proof,tail,timeout:options.timeout,item})
  const response=item.op==='list'?input:item.op==='delay'?{op:'delay',node,status:'ok',delay:36}:null
  callback(response?null:Error('unexpected operation'),JSON.stringify(response))
 }}})
 const stop=selectorWorker(dir,key,data=>query([],proof,data,execFile),{interval:15})
 t.after(stop)
 const client=selectorClient(dir,key,{timeout:2200,interval:15})
 const user={id:'owner',role:'owner'}
 const db={db:async()=>({}),user:()=>user,write:()=>assert.fail('不应写入数据库')}
 const policy=policyControl(db,{},()=>assert.fail('不应发起直连'),client)
 const snap=await policy.read(user)
 assert.equal(snap.groups[0].current,current)
 assert.equal(snap.groups[0].delayReady,true)
 const body={action:'delay',group,revision:snap.groups[0].revision,nodes:[node]}
 const reply=await policy.measure(user,body)
 assert.equal(reply.results[0].delay,36)
 const after=await policy.read(user)
 assert.equal(after.groups[0].nodes[0].delay,36)
 assert.equal(after.groups[0].current,current)
 assert.ok(observed.every(x=>x.file==='/usr/bin/ssh'&&x.command==='domus-open-policy'&&x.tail===''&&x.hasProof&&x.timeout===8000))
 assert.deepEqual(observed.filter(x=>x.item.op!=='list').map(x=>x.item),[{op:'delay',group,node,expected:current}])
 assert.ok(!JSON.stringify([reply,after]).includes(proof))
})
