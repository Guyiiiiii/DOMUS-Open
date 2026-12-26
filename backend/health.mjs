import {X509Certificate} from 'node:crypto'
import {problem} from './files.mjs'

const day=86400000
const stamp=t=>new Date(t).toISOString()
const cleanVersion=s=>typeof s==='string'&&/^(?:内置 [0-9a-f]{10}|\d+\.\d+\.\d+)$/.test(s)?s:'未知'
const when=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
export function certificateExpiry(pem){
 if(!pem)return null
 try{return new X509Certificate(pem).validToDate.getTime()}catch{return NaN}
}
export function health({ops,dashboard,f,localCert,now=Date.now}){
 const expiry=certificateExpiry(localCert)
 async function read(uid){
  if(uid!=='owner')problem(403,'仅所有者可查看家庭体检')
  const at=now(),d=await f.db()
  f.user(d,uid)
  const snap=dashboard.read(),fresh=!!snap.net?.t&&at-snap.net.t>=-5000&&at-snap.net.t<90000
  const o=await ops.read()
  const checks=[]
  const add=(type,title,state,evidence,impact,action,page)=>checks.push({type,title,state,evidence,impact,action,page})
  const free=fresh&&Number.isFinite(snap.free)?snap.free:null
  add('volume','NAS 共享卷',free==null?'unknown':free<10?'alert':'ok',
   free==null?'尚无 90 秒内的卷采样':'剩余 '+free.toFixed(1)+'% · '+when(snap.net.t),
   free==null?'无法确认还能上传多少文件。':free<10?'新上传或下载可能无法完成。':'已采集的剩余空间高于提醒线。','检查挂载和共享目录',1)
  const restricted=f.unclaimed?.()??0
  if(restricted)add('ownership','待认领的旧资料','alert',
   '有 '+restricted+' 条记录无法核对归属，已隔离。',
   '资料仍在原处，搜索、预览和传输均不会使用。请先备份，再由所有者离线核实账号与目录映射。','先检查备份',20)
  const backup=o.tasks.find(x=>x.id==='backup')
  const last=backup?.last
  const exists=Array.isArray(o.versions)&&o.versions.length>0
  add('backup','最近成功的备份',backup?.failed||o.versions===null||last&&(!exists||at-last>2*day)?'alert':!last?'unknown':'ok',
   last?'上次成功 '+when(last)+' · '+(exists?'可查看备份':'请核对备份卷'):exists?'已有备份版本，未记录最近成功时间':'未发现成功记录',
   o.versions===null?'备份位置不可读。':backup?.failed?'最近一次备份失败，请检查空间和权限。':'这里的加密备份只保护配置和数据库，家庭原件要另行备份。','检查备份与恢复演练',20)
  const days=expiry===null?null:Math.floor((expiry-at)/day)
  add('tls','HTTPS 证书',days===null?'unknown':!Number.isFinite(days)||days<15?'alert':'ok',
   days===null?'当前服务没有直接提供 TLS':Number.isFinite(days)?'有效期至 '+when(expiry)+' · '+(days<0?'已过期':'还剩约 '+days+' 天'):'证书无法解析',
   days===null?'本机预览不启用可信设备。反向代理证书须在浏览器另行核实。':'只核对服务证书日期。浏览器还需要信任证书链、域名与来源。','查看登录条件',25)
  const tasks=o.tasks.filter(x=>x.failed).length,uploads=d.uploads.filter(x=>x.failed&&x.owner===uid).length
  const rules=Object.values(d.rules||{}).filter(r=>r.failed&&r.enabled).length
  const queued=(d.imports||[]).filter(x=>x.uid===uid&&x.pending&&x.uncertain).length
  const failures=tasks+uploads+rules+queued
  add('jobs','失败与待核实任务',failures?'alert':'ok',
   '运维 '+tasks+' · 传输 '+uploads+' · 家庭规则 '+rules+' · 下载待核实 '+queued,
   failures?'请检查失败原因，提交结果不明时先核对队列。':'已记录的任务没有待处理错误。',rules?'复核规则':tasks?'查看运维日志':'查看通知与任务',rules?12:tasks?20:26)
  const services=(snap.services||[]).filter(x=>typeof x.ok==='boolean'),bad=services.filter(x=>!x.ok).length
  const measured=fresh&&services.length>0
  add('services','家庭核心服务',!measured?'unknown':bad?'alert':'ok',
   measured?'最近 '+services.length+' 个探测中 '+bad+' 个未通过':'暂无足够新的服务结果',
   !measured?'需要有效的连接和采样才能判断。':bad?'暂时无法访问部分功能，请核对相应连接。':'探测入口均有响应，具体功能仍需对应授权。','查看逐项状态',11)
  const version=cleanVersion(o.version)
  const diagnostic={version,at:stamp(at),checks:checks.map(({type,state})=>({type,state})),issues:checks.filter(x=>x.state!=='ok').map(x=>x.type+'_'+x.state)}
  const log=o.logs.find(x=>x.task==='backup')
  const events=[]
  if(log)events.push({id:'backup-'+log.t,page:20,time:log.t,message:log.error?'最近备份失败，检查日志':'配置备份已完成'})
  if(rules)events.push({id:'failed-rules',page:12,time:Math.max(...Object.values(d.rules).map(r=>r.checked||0)),message:rules+' 项家庭规则需复核'})
  return {checks,diagnostic,events}
 }
 return {read}
}
