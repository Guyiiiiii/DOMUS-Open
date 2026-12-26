import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import {readFile,writeFile,rename} from 'node:fs/promises'
import {join} from 'node:path'

export function encode(sample,key){
 const iv=randomBytes(12)
 const cipher=createCipheriv('aes-256-gcm',key,iv)
 const data=Buffer.concat([cipher.update(JSON.stringify(sample)),cipher.final()])
 return Buffer.concat([iv,cipher.getAuthTag(),data])
}
export function decode(data,key,now=Date.now()){
 if(data.length<29||data.length>1048576)throw Error('Invalid sample')
 const cipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12))
 cipher.setAuthTag(data.subarray(12,28))
 const snapshot=JSON.parse(Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]))
 const t=snapshot.net?.t
 if(!Number.isSafeInteger(t)||t>now+5000||now-t>=55000)throw Error('Stale sample')
 return snapshot
}
export async function relay(cache,target,key){
 let last=0,failed=false
 for(;;){
  try{
   const sample=JSON.parse(await readFile(cache,'utf8'))
   if(sample.net.t!==last&&Math.abs(Date.now()-sample.net.t)<55000){
    const dest=join(target,'router.enc')
    await writeFile(dest+'.tmp',encode(sample,key),{mode:0o600})
    await rename(dest+'.tmp',dest)
    last=sample.net.t
    if(failed)console.log('Relay recovered')
    failed=false
   }
  }catch{if(!failed)console.error('Relay unavailable');failed=true}
  await new Promise(resolve=>setTimeout(resolve,5000))
 }
}
