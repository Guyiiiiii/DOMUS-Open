import {gunzipSync} from 'node:zlib'
import {randomBytes,createCipheriv,createDecipheriv,randomUUID} from 'node:crypto'
import {readFile,writeFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {optional,atomic} from './backup.mjs'
import {problem} from './files.mjs'

export function secrets(dir){
 const file=join(dir,'control.key')
 async function key(){
  let k=await optional(file)
  if(!k){
   try{await writeFile(file,randomBytes(32),{flag:'wx',mode:0o600})}catch(e){if(e.code!=='EEXIST')throw e}
   k=await readFile(file)
  }
  if(k.length!==32)problem(503,'控制密钥无效')
  return k
 }
 return {
  async save(name,bytes){
   const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',await key(),iv)
   cipher.setAAD(Buffer.from(name))
   await atomic(join(dir,name),Buffer.concat([iv,cipher.update(bytes),cipher.final(),cipher.getAuthTag()]))
  },
  async load(name){
   const data=await optional(join(dir,name))
   if(!data)return
   const dec=createDecipheriv('aes-256-gcm',await key(),data.subarray(0,12))
   dec.setAAD(Buffer.from(name));dec.setAuthTag(data.subarray(-16))
   return Buffer.concat([dec.update(data.subarray(12,-16)),dec.final()])
  }
 }
}
const exec=promisify(execFile)
function inspectArchive(data){
 if(!data||data[0]!==31||data[1]!==139)problem(400,'归档格式无效')
 const bytes=gunzipSync(data,{maxOutputLength:64*1024**2})
 const restored=new Map()
 let pos=0
 for(;pos+512<=bytes.length&&bytes[pos];){
  const header=bytes.subarray(pos,pos+512)
  const name=header.toString('utf8',0,100).split('\0')[0]
  const octal=(start,end)=>{
   const value=header.toString('latin1',start,end).replace(/[\0 ]+$/,'').trim()
   if(!/^[0-7]+$/.test(value))problem(400,'归档数值无效')
   return parseInt(value,8)
  }
  const size=octal(124,136)
  if(header.reduce((sum,x,i)=>sum+(i>=148&&i<156?32:x),0)!==octal(148,156))problem(400,'归档头校验失败')
  if(!/^etc\/config(?:\/[\w.-]+)*\/?$/.test(name)||name.split('/').some(x=>x==='..'||x==='.')||![0,48,53].includes(header[156])||header[345]||!Number.isSafeInteger(size)||size<0||pos+512+size>bytes.length)problem(400,'归档含链接或不受支持的条目')
  const path=name.replace(/\/$/,'')
  const directory=header[156]===53
  if(restored.has(path)||restored.size>=4096||(directory?size!==0:path==='etc/config'||name.endsWith('/')))problem(400,'归档路径冲突或条目过多')
  restored.set(path,directory?null:Buffer.from(bytes.subarray(pos+512,pos+512+size)))
  pos+=512+Math.ceil(size/512)*512
 }
 if(bytes.length%512||bytes.length-pos<1024||bytes.subarray(pos).some(Boolean))problem(400,'归档结束标记无效')
 let count=0
 for(const [path,data] of restored){
  for(let i=path.indexOf('/');i!==-1;i=path.indexOf('/',i+1)){
   if(restored.get(path.slice(0,i)))problem(400,'归档文件与目录冲突')
  }
  if(data)count++
 }
 if(!count||!restored.get('etc/config/network')?.length)problem(400,'缺少非空网络配置')
 return count
}
const valid=/^router-[0-9]{13}-[a-f0-9-]{36}\.enc$/
export function router(dir,dashboard,f,env=process.env){
 const secret=secrets(dir)
 const target=env.DOMUS_OPEN_ROUTER_SSH
 const ssh=!!target&&/^[\w][\w.@-]*$/.test(target)
 const versions=async()=>(await readdir(dir)).filter(n=>valid.test(n)).sort().reverse()
 async function read(){
  const snap=dashboard.read()
  return {ssh,versions:await versions(),net:snap.net,router:snap.router,peers:snap.peers,devices:snap.devices,labels:snap.labels,events:snap.events?.slice(0,20),
   changes:(await f.db()).audit.filter(x=>x.action.startsWith('router.')).slice(0,15)}
 }
 async function act(b){
  if(b?.action==='backup'){
   if(!ssh)problem(503,'需要已授权的只读 SSH 采集账号')
   const {stdout}=await exec('ssh',['-oBatchMode=yes','-oStrictHostKeyChecking=yes','-oClearAllForwardings=yes','-oConnectTimeout=5',target,
    'tar -C / -czf - etc/config'],{encoding:'buffer',timeout:25000,maxBuffer:16*1024**2,windowsHide:true})
   inspectArchive(stdout)
   const name='router-'+Date.now()+'-'+randomUUID()+'.enc'
   await secret.save(name,stdout)
   if(!(await secret.load(name)).equals(stdout))problem(503,'备份校验失败')
   await f.audit('owner','router.backup')
   return {message:'已加密保存并校验 UCI 配置'}
  }
  if(b?.action==='verify'&&typeof b.name==='string'&&valid.test(b.name)){
   const data=await secret.load(b.name)
   const count=inspectArchive(data)
   await f.audit('owner','router.verify')
   return {message:'内存恢复演练通过，共 '+count+' 个配置文件。未验证固件兼容性，未写入路由器。'}
  }
  problem(403,'仅开放只读诊断和本机加密备份')
 }
 return {read,act}
}
