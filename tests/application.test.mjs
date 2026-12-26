import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {request} from 'node:http'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {sandbox} from './isolate.mjs'
import {initialize} from '../tools/init.mjs'
import {loadOwner,dataDir} from '../backend/auth.mjs'
import {makeServer} from '../server.mjs'

test('空目录初始化、本站登录、模块读取、文件往返与注销',async t=>{
 assert.equal(sandbox,dataDir)
 assert.equal(await loadOwner(),null)
 const password=randomUUID(),host='127.0.0.1'
 const files=await initialize(password)
 assert.equal(files,join(sandbox,'files'))
 await assert.rejects(initialize(randomUUID()),{code:'EEXIST'})
 const account=await loadOwner()
 assert.ok(account.hash&&!JSON.stringify(account).includes(password))
 const server=makeServer(account,host,true)
 server.listen(0,host)
 await once(server,'listening')
 t.after(()=>new Promise(resolve=>server.close(resolve)))
 let cookie=''
 function call(path,{method='GET',body,headers={}}={}){
  const binary=Buffer.isBuffer(body)
  const data=body===undefined?undefined:binary?body:Buffer.from(JSON.stringify(body))
  return new Promise((resolve,reject)=>{
   const req=request({host,port:server.address().port,method,path:'/api/'+path,agent:false,
    headers:{Host:host,Origin:'http://'+host,'X-Domus-Open':'1',Cookie:cookie,
     ...data&&{'Content-Type':binary?'application/octet-stream':'application/json','Content-Length':data.length},...headers}
   },res=>{
    const chunks=[]
    res.on('data',chunk=>chunks.push(chunk)).on('error',reject).on('end',()=>{
     const payload=Buffer.concat(chunks).toString('utf8')
     const id=res.headers['set-cookie']?.find(x=>x.startsWith('domus_open_session='))
     if(id)cookie=id.split(';')[0]
     resolve({status:res.statusCode,body:res.headers['content-type']?.includes('json')?JSON.parse(payload):payload})
    })
   })
   req.on('error',reject)
   req.setTimeout(7000,()=>req.destroy(Error('local request timeout')))
   req.end(data)
  })
 }
 assert.equal((await call('session')).body.authenticated,false)
 assert.equal((await call('overview')).status,401)
 const form={method:'POST',body:{name:'owner',password}}
 assert.equal((await call('login',{...form,headers:{Origin:'https://invalid.example.org'}})).status,403)
 assert.equal((await call('login',form)).status,200)
 const session=await call('session')
 assert.ok(session.body.owner&&session.body.authenticated&&session.body.subject==='owner')
 for(const path of ['overview','family','monitor','router','connections','operations','energy','models','assistant','automation','albums','nas/files','preferences','security','spaces']){
  const result=await call(path)
  assert.equal(result.status,200,path+' HTTP '+result.status)
  assert.ok(result.body&&typeof result.body==='object',path)
 }
 const file='note.txt',body=Buffer.from('清单 · 示例')
 const put={method:'PUT',body}
 assert.equal((await call('nas/files?path='+file,put)).status,201)
 assert.equal((await readFile(join(files,file),'utf8')),body.toString())
 assert.equal((await call('nas/files?path='+file,put)).status,409)
 assert.equal((await call('nas/files?q=note')).body.items[0].name,file)
 assert.equal((await call('nas/preview?path='+file)).body,body.toString())
 const old=cookie
 assert.equal((await call('logout',{method:'POST',body:{}})).status,200)
 cookie=old
 assert.equal((await call('nas/files')).status,401)
})
