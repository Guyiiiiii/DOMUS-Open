import path from 'node:path'
import {lstat,open,opendir,realpath,unlink} from 'node:fs/promises'
import {pipeline} from 'node:stream/promises'
import {constants} from 'node:fs'

export function problem(status,message){throw Object.assign(new Error(message),{status})}
const temp=(s)=>s.startsWith('.domus-open-transfer-')
function segments(p){
 if(p==='')return []
 const parts=p.split('/')
 if(parts.length>48||p.length>2048||parts.some(s=>!s||s.length>255||/[. ]$|[<>:"\\|?*\x00-\x1f\x7f]/.test(s)||
   /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(s)||temp(s)))problem(400,'文件路径或名称不可用')
 return parts
}
export const previewTypes=new Map(Object.entries({
 '.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.gif':'image/gif','.heic':'image/heic','.heif':'image/heif',
 '.txt':'text/plain;charset=utf-8','.md':'text/plain;charset=utf-8','.csv':'text/plain;charset=utf-8','.log':'text/plain;charset=utf-8'
}))
export function previewType(name){return previewTypes.get(path.extname(name).toLowerCase())}
export const maxUpload=1024**3
export class NasFiles {
 id='nas'
 capabilities=['list','search','upload','download','preview']
 writing=new Set()
 constructor(root){this.root=root}
 async resolve(relative,kind='directory'){
  if(!this.root||!path.isAbsolute(this.root))problem(503,'未设置授权目录')
  const parts=segments(relative)
  const base=path.resolve(this.root)
  let current=base
  for(let i=-1;i<parts.length;i++){
   if(i>=0)current=path.join(current,parts[i])
   const info=await lstat(current)
   if(info.isSymbolicLink()||this.writing.has(current.toLowerCase()))problem(403,'该项目不可访问')
   if(i===parts.length-1&&kind==='file'){
    if(!info.isFile()||info.nlink>1)problem(403,'仅允许普通文件')
   }else if(!info.isDirectory())problem(404,'目录不存在')
   const actual=await realpath(current)
   if(path.relative(current,actual)!=='')problem(403,'禁止访问链接或重定向目录')
  }
  return current
 }
 async list(relative,query,photos=false){
  const dir=await this.resolve(relative)
  const rows=[],term=query.trim().toLowerCase()
  let skipped=0
  for await(const entry of await opendir(dir)){
   const name=entry.name
   if(!name.toLowerCase().includes(term))continue
   if(photos&&!entry.isDirectory()&&!previewType(name)?.startsWith('image/'))continue
   const location=path.join(dir,name)
   if(entry.isSymbolicLink()||temp(name)||this.writing.has(location.toLowerCase()))continue
   try{
    segments(name)
    const stat=await lstat(location)
    if(stat.isSymbolicLink()||!(stat.isDirectory()||(stat.isFile()&&stat.nlink<=1)))continue
    rows.push({name,folder:stat.isDirectory(),size:stat.size,modified:stat.mtimeMs,preview:!stat.isDirectory()&&previewType(name)?.split('/')[0]})
   }catch{skipped++}
   if(!photos&&rows.length>1000)break
  }
  rows.sort((a,b)=>Number(b.folder)-Number(a.folder)||a.name.localeCompare(b.name,'zh-CN',{numeric:true}))
  return {items:photos?rows:rows.slice(0,1000),limited:!photos&&rows.length>1000,skipped}
 }
 async upload(relative,req){
  const length=Number(req.headers['content-length'])
  if(!Number.isSafeInteger(length)||length<0)problem(411,'需要文件大小')
  if(length>maxUpload)problem(413,'单文件上限为 1 GiB')
  const parts=segments(relative),name=parts.pop()
  if(!name)problem(400,'文件名不能为空')
  const dir=await this.resolve(parts.join('/'))
  const dest=path.join(dir,name)
  const key=dest.toLowerCase()
  if(this.writing.has(key))problem(409,'正在上传同名文件')
  this.writing.add(key)
  let file,complete=false
  try{
   file=await open(dest,'wx',0o600)
   let received=0
   for await(const chunk of req){
    received+=chunk.length
    if(received>length)problem(400,'上传大小异常')
    await file.writeFile(chunk)
   }
   if(!req.complete||received!==length)problem(400,'上传中断')
   await file.sync()
   complete=true
   return {size:received}
  }finally{
   try{
    if(file){
     const identity=await file.stat().catch(()=>null)
     await file.close()
     if(!complete&&identity?.ino){
      const now=await lstat(dest).catch(()=>null)
      if(now?.ino===identity.ino&&now.dev===identity.dev)await unlink(dest)
     }
    }
   }finally{this.writing.delete(key)}
  }
 }
 async send(relative,res,preview){
  const target=await this.resolve(relative,'file')
  const mime=previewType(relative)
  if(preview&&!mime)problem(415,'此格式仅支持下载')
  const file=await open(target,constants.O_RDONLY|(constants.O_NOFOLLOW||0))
  try{
   const stat=await file.stat()
   if(!stat.isFile()||stat.nlink>1)problem(403,'文件不可访问')
   if(preview&&stat.size>16*1024**2)problem(413,'文件超过 16 MiB，请下载查看')
   res.writeHead(200,{'Content-Type':preview?mime:'application/octet-stream',
    'Content-Disposition':(preview?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(path.basename(target)).replace(/'/g,'%27'),
    'Content-Length':stat.size,'Content-Security-Policy':"default-src 'none'; sandbox; frame-ancestors 'none'"})
   await pipeline(file.createReadStream({autoClose:false}),res)
  }finally{await file.close()}
 }
}
