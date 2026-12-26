import {writeFile,rename,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {encode as sealSample} from '../backend/relay.mjs'

export function rateFrame(raw,previous,now=Date.now()){
 const input=raw.replaceAll('\r','').trim()
 const match=/^@rate\n([a-zA-Z0-9_.-]{1,32}) (true|false) (\d+(?:\.\d+)?) (\d{1,16}) (\d{1,16})\n@end$/.exec(input)
 if(!match)throw Error('Invalid rate frame')
 const [,dev,state,u,r,s]=match,up=Number(u),rx=Number(r),tx=Number(s),wan=state==='true'
 if(!Number.isFinite(up)||up<=0||!Number.isSafeInteger(rx)||!Number.isSafeInteger(tx))throw Error('Invalid counters')
 const net={t:now,wan,up,dev,rx,tx},dt=up-previous?.up
 if(wan&&previous?.wan&&dt>=0.25&&dt<=12&&previous.dev===dev&&rx>=previous.rx&&tx>=previous.tx){
  net.down=(rx-previous.rx)/dt
  net.upload=(tx-previous.tx)/dt
 }
 return net
}
// Consume only rate packets. Keep the full snapshot's device and alert
// timestamps independent. The first frame seeds the counter baseline.
export function ratePublisher({dir,key,encode=sealSample,mode=0o600}){
 let previous
 const output=join(dir,'rate.enc')
 return async raw=>{
  const net=rateFrame(raw,previous)
  previous=net
  if(net.wan&&net.down==null)return false
  const packet=encode({net:{t:net.t,wan:net.wan,down:net.down,upload:net.upload}},key)
  if(packet.length>2048)throw Error('Invalid rate packet')
  const tmp=output+'.'+randomUUID()
  await writeFile(tmp,packet,{mode,flag:'wx'})
  try{await rename(tmp,output)}catch(e){await unlink(tmp).catch(()=>{});throw e}
  return true
 }
}

// The existing collector supplies its pinned SSH arguments and identity after
// dropping privileges. A caller cannot supply an address, command or URL.
export function query(args,capability,data,execute=execFile){
 return new Promise((resolve,reject)=>{
  const failed=()=>reject(Error('Router request failed'))
  const cmd=execute('/usr/bin/ssh',[...args,'domus-open-policy'],{timeout:data.op==='speed'?13000:8000,maxBuffer:data.op==='speed'?512:950000},(err,out)=>{
   if(err)return failed()
   try{
    const packet=JSON.parse(out)
    if(data.op==='speed'){
     if(packet?.phase!==data.step||!Number.isSafeInteger(packet.bytes)||!Number.isFinite(packet.ms))throw Error()
     return resolve({phase:data.step,bytes:packet.bytes,ms:packet.ms})
    }
    if(data.op==='select'&&packet?.submitted!==true)throw Error()
    if(data.op==='list'&&(!packet?.proxies||!packet.version))throw Error()
    resolve(packet)
   }catch{failed()}
  })
  cmd.stdin.on('error',failed)
  cmd.stdin.end(capability+'\n'+JSON.stringify(data)+'\n')
 })
}
export async function consumeFrames(lines,publish){
 let text=''
 for await(const line of lines){
  if(line==='@done'){await publish(text);text='';continue}
  text+=line+'\n'
  if(text.length>256)throw Error('Invalid frame length')
 }
 if(text)throw Error('Incomplete rate frame')
}
