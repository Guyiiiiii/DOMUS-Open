import {readFile,readdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'

export const digest=data=>createHash('sha256').update(data).digest('hex')
export async function pack(dir,version){
 if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Expected x.y.z')
 const files={'/':await readFile(join(dir,'index.html'),'utf8')}
 for(const path of ['worker.js','manifest.webmanifest','domus-192.png','domus-512.png']){
  const asset=await readFile(join(dir,path)).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(asset)files['/'+path]=asset.toString(path.endsWith('.png')?'base64':'utf8')
 }
 for(const name of await readdir(join(dir,'assets'))){
  if(/^[\w.-]+\.(css|js)$/.test(name))files['/assets/'+name]=await readFile(join(dir,'assets',name),'utf8')
  if(/^[\w.-]+\.(jpg|woff2)$/.test(name))files['/assets/'+name]=await readFile(join(dir,'assets',name),'base64')
 }
 return JSON.stringify({version,files})
}
export async function candidate(dir,pin){
 if(!pin)return null
 const bytes=await readFile(join(dir,'release.json'))
 if(digest(bytes)!==pin)throw Error('release')
 const {version,files}=JSON.parse(bytes)
 if(!/^\d+\.\d+\.\d+$/.test(version)||!files['/']||!Object.keys(files).some(x=>x.endsWith('.js')&&files['/'].includes(x)))throw Error('bundle')
 for(const [,asset] of files['/'].matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g))if(!files[asset])throw Error('asset')
 for(const key of Object.keys(files))if(/\.(jpg|woff2|png)$/.test(key))files[key]=Buffer.from(files[key],'base64')
 return {version,files}
}
if(import.meta.main){
 const data=await pack('dist',process.argv[2])
 await writeFile(process.argv[3],data,{flag:'wx',mode:0o600})
 console.log(digest(data))
}
