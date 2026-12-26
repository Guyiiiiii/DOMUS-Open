import {readFile,writeFile,rename,mkdir,stat,open} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {examinePhoto} from './photos.mjs'
import {configFile} from './auth.mjs'
import {previewType,problem} from './files.mjs'

// Virtual collections live outside both the share and the web root.
export class Albums {
 id='albums'
 capabilities=['browse','create','classify','favorite']
 #writes=Promise.resolve()
 #examining=false
 constructor(nas,dir=dirname(configFile)){
  this.nas=nas
  const key=createHash('sha256').update(nas.root||'').digest('hex').slice(0,20)
  this.file=join(dir,'albums-'+key+'.json')
 }
 async read(){
  try{return JSON.parse(await readFile(this.file,'utf8'))}
  catch(e){if(e.code!=='ENOENT')throw e;return [{id:'favorites',name:'收藏',paths:[]}]}
 }
 async list(folder,selected){
  const groups=await this.read()
  const albums=groups.map(({id,name,paths})=>({id,name,count:paths.length}))
  const tags=new Map()
  for(const g of groups)for(const p of g.paths){
   if(!tags.has(p))tags.set(p,[])
   tags.get(p).push(g.id)
  }
  const photos=[],folders=[]
  let skipped=0
  if(selected){
   const group=groups.find(g=>g.id===selected)
   if(!group)problem(404,'相册不存在')
   for(const p of group.paths){
    try{
     const file=await this.nas.resolve(p,'file')
     const info=await stat(file)
     photos.push({name:p.split('/').at(-1),path:p,size:info.size,modified:info.mtimeMs,tags:tags.get(p)})
    }catch{skipped++}
   }
  }else{
   const listing=await this.nas.list(folder,'',true)
   skipped=listing.skipped
   for(const item of listing.items){
    const path=folder?folder+'/'+item.name:item.name
    if(item.folder)folders.push({name:item.name,path})
    else if(item.preview==='image')photos.push({...item,path,tags:tags.get(path)??[]})
   }
  }
  photos.sort((a,b)=>b.modified-a.modified)
  return {albums,folders,photos,skipped}
 }
 async #examine({path,size,modified}){
  if(this.#examining)problem(429,'请等待当前照片识别完成')
  if(typeof path!=='string'||!previewType(path)?.startsWith('image/')||!Number.isSafeInteger(size)||size<1||!Number.isFinite(modified))problem(400,'请选择有效的照片')
  if(size>16*1024**2)problem(413,'请在家庭空间导入较大的照片')
  this.#examining=true
  const validate=info=>{
   if(!info.isFile()||info.nlink!==1)problem(403,'照片不可访问')
   if(info.size!==size||info.mtimeMs!==modified)problem(409,'原图已变化，请刷新照片')
  }
  try{
   let saved
   const result=await examinePhoto(async()=>{
    const file=await open(await this.nas.resolve(path,'file'),constants.O_RDONLY|(constants.O_NOFOLLOW||0))
    try{
     saved=await file.stat();validate(saved)
     const bytes=Buffer.alloc(size)
     let count=0
     while(count<size){
      const {bytesRead}=await file.read(bytes,count,size-count,count)
      if(!bytesRead)problem(409,'照片读取中断')
      count+=bytesRead
     }
     validate(await file.stat())
     return bytes
    }finally{await file.close()}
   })
   const now=await stat(await this.nas.resolve(path,'file'))
   validate(now)
   if(saved.dev!==now.dev||saved.ino!==now.ino)problem(409,'照片已被替换')
   return result
  }catch(e){
   if(e.status||e.code==='ENOENT')throw e
   if(e.stderr==='Unsupported image'||e.stderr==='Dimensions changed')problem(415,'格式或像素尺寸不支持识别')
   problem(503,e.killed?'本地识别超时，请稍后再试':'暂时无法识别这张照片')
  }finally{this.#examining=false}
 }
 edit(change){
  if(change?.action==='recognize')return this.#examine(change)
  const pending=this.#writes.then(()=>this.#save(change))
  this.#writes=pending.catch(()=>{})
  return pending
 }
 async #save(change){
  if(!this.nas.root)problem(503,'请先绑定 NAS 目录')
  const groups=await this.read()
  const {action,name,id,path,include}=change||{}
  let updated
  if(action==='create'){
   if(typeof name!=='string'||!name.trim()||name.trim().length>32||/[\x00-\x1f]/.test(name))problem(400,'相册名称须为 1 至 32 个字符')
   if(groups.some(g=>g.name.toLowerCase()===name.trim().toLowerCase())||name.trim()==='照片库')problem(409,'相册名称已存在')
   updated={id:randomUUID(),name:name.trim(),paths:[]}
   groups.push(updated)
  }else if(action==='tag'){
   updated=groups.find(g=>g.id===id)
   if(!updated||typeof include!=='boolean'||typeof path!=='string'||!previewType(path)?.startsWith('image/'))problem(400,'请选择有效的相册与图片')
   if(include)await this.nas.resolve(path,'file')
   updated.paths=updated.paths.filter(p=>p!==path)
   if(include)updated.paths.push(path)
  }else problem(400,'不支持的操作')
  await mkdir(dirname(this.file),{recursive:true,mode:0o700})
  const tmp=this.file+'.'+randomUUID()+'.tmp'
  await writeFile(tmp,JSON.stringify(groups),{flag:'wx',mode:0o600})
  await rename(tmp,this.file)
  return {id:updated.id}
 }
}
