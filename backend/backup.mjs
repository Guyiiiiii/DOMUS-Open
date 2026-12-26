import {readFile,writeFile,readdir,lstat,mkdir,rename,mkdtemp,rm} from 'node:fs/promises'
import {join,isAbsolute,resolve,dirname} from 'node:path'
import {randomBytes,randomUUID,createCipheriv,createDecipheriv,createHmac} from 'node:crypto'

const source=/^(router-\d{13}-[a-f0-9-]{36}\.enc|models\.enc|services\.enc|family\.json|owner\.json|share\.json|monitor\.json|albums-[a-f0-9]{20}\.json|media\.dpapi|config\.enc|operations\.json|maintenance\.json|app\.json|domus-open\.sqlite)$/
const version=/^\d{13}-[a-f0-9-]{36}$/
export async function optional(file,fallback){
 try{return await readFile(file)}catch(e){if(e.code==='ENOENT')return fallback;throw e}
}
export async function atomic(file,data){
 const temp=file+'.'+randomUUID()+'.tmp'
 await writeFile(temp,data,{flag:'wx',mode:0o600})
 await rename(temp,file)
}
async function isolated(dirRoot,fn){
 const dir=await mkdtemp(join(dirRoot,'.domus-open-check-'))
 try{return await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}
}
async function snapshot(file){
 const {DatabaseSync,backup}=await import('node:sqlite')
 return isolated(dirname(file),async dir=>{
  const db=new DatabaseSync(file,{readOnly:true}),dest=join(dir,'snapshot.sqlite')
  try{await backup(db,dest);return await readFile(dest)}finally{db.close()}
 })
}
export function vault(dir,target){
 if(target&&!isAbsolute(target))throw Error('Expected absolute backup target')
 const root=target||join(dir,'backups'),keyfile=join(dir,'backup.key')
 async function versions(){
  try{return (await readdir(root)).filter(x=>x.endsWith('.mh')&&version.test(x.slice(0,-3))).map(x=>x.slice(0,-3)).sort().reverse()}
  catch(e){if(!target&&e.code==='ENOENT')return [];throw e}
 }
 async function key(create=false){
  let k=await optional(keyfile)
  if(!k&&create&&!(await versions()).length){
   k=randomBytes(32)
   await writeFile(keyfile,k,{flag:'wx',mode:0o600})
  }
  if(k?.length!==32)throw Error('key')
  return k
 }
 function seal(k,id,data){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',k,iv)
  cipher.setAAD(Buffer.from(id))
  return Buffer.concat([iv,cipher.update(data),cipher.final(),cipher.getAuthTag()])
 }
 function open(k,id,data){
  const cipher=createDecipheriv('aes-256-gcm',k,data.subarray(0,12))
  cipher.setAAD(Buffer.from(id))
  cipher.setAuthTag(data.subarray(-16))
  return Buffer.concat([cipher.update(data.subarray(12,-16)),cipher.final()])
 }
 const digest=(k,data)=>createHmac('sha256',k).update(data).digest('hex')
 async function checker(id){
  if(typeof id!=='string'||!version.test(id))throw Error('version')
  const k=await key(),entries=JSON.parse(open(k,id,await readFile(join(root,id+'.mh'))))
  if(!entries.length)throw Error('empty')
  async function check(dest){
   for(const [name,hash] of entries){
    if(typeof name!=='string'||!source.test(name)||!/^[a-f0-9]{64}$/.test(hash))throw Error('manifest')
    const data=open(k,hash,await readFile(join(root,hash+'.blob')))
    if(digest(k,data)!==hash)throw Error('digest')
    if(!dest)continue
    const file=join(dest,name)
    await writeFile(file,data,{flag:'wx',mode:0o600})
    if(digest(k,await readFile(file))!==hash)throw Error('restore')
    if(name.endsWith('.json'))JSON.parse(data)
    if(name.endsWith('.sqlite')){
     const {DatabaseSync}=await import('node:sqlite')
     const db=new DatabaseSync(file,{readOnly:true})
     try{if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('sqlite')}finally{db.close()}
    }
   }
   return entries.length
  }
  return check
 }
 async function verify(id,restore=false){
  const check=await checker(id)
  return restore?isolated(dir,check):check()
 }
 async function restoreCopy(id){
  const check=await checker(id)
  const dest=await mkdtemp(join(dir,'.domus-open-recover-'))
  try{return {dest,count:await check(dest)}}
  catch(error){
   await rm(dest,{recursive:true,force:true})
   throw error
  }
 }
 async function save(){
  if(!target)await mkdir(root,{recursive:true,mode:0o700})
  if(!(await lstat(root)).isDirectory())throw Error('target')
  if(resolve(dir)===resolve(root))throw Error('target')
  const k=await key(true),entries=[],id=Date.now()+'-'+randomUUID()
  let added=0
  for(const name of (await readdir(dir)).filter(n=>source.test(n))){
   const file=join(dir,name),stat=await lstat(file)
   if(!stat.isFile()||stat.nlink!==1||stat.size>128*1024*1024)throw Error('source')
   const data=name.endsWith('.sqlite')?await snapshot(file):await readFile(file)
   const hash=digest(k,data),path=join(root,hash+'.blob'),old=await optional(path)
   if(old){
    if(digest(k,open(k,hash,old))!==hash)throw Error('damage')
   }else{await atomic(path,seal(k,hash,data));added++}
   entries.push([name,hash])
  }
  if(!entries.length)throw Error('empty')
  await atomic(join(root,id+'.mh'),seal(k,id,Buffer.from(JSON.stringify(entries))))
  await verify(id)
  return {id,added,count:entries.length}
 }
 return {save,verify,versions,restoreCopy}
}
