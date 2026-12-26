import {trafficMeter} from './traffic.mjs'
import {execFile} from 'node:child_process'
import {get} from 'node:https'
import {promisify} from 'node:util'
import {readFile,writeFile,rename,statfs} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {configFile} from './auth.mjs'
import {identify} from './network.mjs'
import {problem} from './files.mjs'

// Optional, deploy-time browser destinations. Never use these as API or credential targets.
export function browserPortals(config){
 if(!config||Array.isArray(config)||typeof config!=='object')throw Error('Invalid browser portals')
 const result={}
 for(const [id,href] of Object.entries(config)){
  if(!['nas','mp','emby'].includes(id)||typeof href!=='string'||href.length>270)throw Error('Unknown browser portal')
  const url=new URL(href)
  if(url.protocol!=='https:'||href!==url.origin+'/'||!url.hostname.startsWith(id+'.')||
   !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname))throw Error('Expected an HTTPS service root')
  result[id]=url.href
 }
 return result
}

const run=async(cmd,args)=>(await promisify(execFile)(cmd,args,{timeout:15000,windowsHide:true,maxBuffer:524288})).stdout
const peer=process.env.DOMUS_OPEN_REMOTE_PEER
const tunnel=peer&&/^10(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(peer)&&peer.split('.').slice(0,3).join('.')===process.env.DOMUS_OPEN_TUNNEL_PREFIX?peer:null
const script=`echo @wan
w="$(ubus call network.interface.wan status)"
echo "$w"
d="$(echo "$w" | jsonfilter -e '@.l3_device')"
echo @stats
[ -n "$d" ] && cat /sys/class/net/"$d"/statistics/rx_bytes /sys/class/net/"$d"/statistics/tx_bytes
echo @cpu
head -1 /proc/stat
cat /proc/uptime
grep -E '^Mem(Total|Available):' /proc/meminfo
echo @interfaces
cat /proc/net/dev | awk -F '[: ]+' 'NR>2 {gsub(/^ +/,"");print $1,$2,$10}'
echo @wan6
ubus call network.interface.wan6 status 2>/dev/null || ubus call network.interface.wan_6 status 2>/dev/null
echo @clash
if [ -x /etc/init.d/openclash ]; then if pidof clash >/dev/null || pidof clash_meta >/dev/null || pidof mihomo >/dev/null; then echo running; else echo stopped; fi; else echo absent; fi
echo @syslog
logread 2>/dev/null | tail -60 | awk '/err|warn|fail/ {if(/dnsmasq/) print "DNS";else if(/netifd/)print "WAN";else if(/wireguard/)print "WG";else print "system"}'
echo @leases
cat /tmp/dhcp.leases | awk '{print $2,$3,$4}'
echo @neighbors
ip -4 neigh show
echo @wifi
for i in $(iw dev | awk '/Interface/{print $2}'); do stations="$(iw dev "$i" station dump)" || continue; echo "radio $i"; echo "$stations" | awk '/^Station/{m=$2}/rx bytes:/{r=$3}/tx bytes:/{print m,r,$3}'; done
echo @wgstatus
for i in $(wg show interfaces); do
 if ip link show dev "$i" | grep -Eq '<([^>]*,)?UP(,|>)'; then echo "$i up"; else echo "$i down"; fi
done
echo @wg
wg show all dump | awk 'NF==9 {print $1,$5,$6,$7,$8}'
echo @v4
:
echo @v6
:
echo @remote
${tunnel?"ping -c 3 -W 1 "+tunnel:""}
echo @end`
const rows=s=>s?.trim().split(/\r?\n/).map(x=>x.trim().split(/\s+/))||[]
const macOK=m=>/^([a-f0-9]{2}:){5}[a-f0-9]{2}$/.test(m)&&!(parseInt(m,16)&1)&&m.split(':').some(pair=>pair!=='00')
export function parse(raw,prev,t=Date.now()){
 const [, ...parts]=raw.replaceAll('\r','').split(/^@(\w+)\n/m),a={}
 for(let i=0;i<parts.length;i+=2)a[parts[i]]=parts[i+1]
 const devices={}
 function add(id,fields){
  const mac=id?.toLowerCase().replaceAll('-',':')
  if(macOK(mac))devices[mac]={mac,...devices[mac],...fields}
 }
 for(const [m,ip,name] of rows(a.leases))add(m,{ip,name:name==='*'?'':name,dhcp:true})
 for(const [ip,,,tag,m,...state] of rows(a.neighbors))if(tag==='lladdr')add(m,{ip,state:state.includes('REACHABLE')?'在线':'待确认'})
 for(const [ip,m,state] of rows(a.local))add(m,{ip,state:state==='Reachable'?'在线':state==='Unreachable'?'不可达':'待确认'})
 for(const [m,u,d] of rows(a.wifi))add(m,{link:'Wi-Fi',state:'在线',rx:+d,tx:+u})
 const peers=rows(a.wg).filter(r=>r.length===5&&/^\d+$/.test(r[2])).map(([iface,ip,h,r,s])=>({iface,ip,hand:+h*1000,rx:+r,tx:+s}))
 const metric=s=>({loss:Number(s?.match(/([\d.]+)% packet loss/)?.[1]),ms:Number(s?.match(/=\s*[\d.]+\/([\d.]+)\//)?.[1])})
 const net={t,v4:metric(a.v4),v6:metric(a.v6)}
 if(a.cpu){
  const [cpu,up,total,free]=rows(a.cpu),n=cpu.slice(1,9).map(Number)
  net.sum=n.reduce((x,y)=>x+y,0)
  net.idle=n[3]+(n[4]||0)
  net.up=+up[0]
  if(free)net.mem=100*(1-free[1]/total[1])
  const wan=JSON.parse(a.wan||'{}')
  let v6={}
  try{v6=JSON.parse(a.wan6||'{}')}catch{}
  net.address=wan['ipv4-address']?.[0]?.address
  net.address6=v6['ipv6-address']?.[0]?.address
  net.dns=[...(wan['dns-server']||[]),...(v6['dns-server']||[])].filter(x=>typeof x==='string'&&/^[a-f0-9.:]+$/i.test(x))
  net.wan=wan.up
  net.dev=wan.l3_device
  if(a.stats?.trim())[net.rx,net.tx]=a.stats.trim().split(/\s+/).map(Number)
  const dt=(t-prev?.t)/1000
  if(dt>0&&dt<120&&net.up>prev.up){
   if(net.sum>prev.sum)net.cpu=100*(1-(net.idle-prev.idle)/(net.sum-prev.sum))
   if(net.dev===prev.dev&&net.rx>=prev.rx&&net.tx>=prev.tx){
    net.down=(net.rx-prev.rx)/dt
    net.upload=(net.tx-prev.tx)/dt
   }
  }
 }
 const router={wireguard:rows(a.wgstatus).filter(([name,state])=>/^[\w.-]{1,30}$/.test(name)&&['up','down'].includes(state)).map(([name,state])=>({name,up:state==='up'})),clash:['running','stopped','absent'].includes(a.clash?.trim())?a.clash.trim():null,
  interfaces:rows(a.interfaces).filter(([name,r,t])=>/^[\w.-]+$/.test(name)&&Number.isFinite(+r)&&Number.isFinite(+t)).map(([name,r,t])=>({name,rx:+r,tx:+t})),
  warnings:rows(a.syslog).map(x=>x[0]).filter(x=>['DNS','WAN','WG','system'].includes(x))}
 return {router,wifiRead:/^radio /m.test(a.wifi),net,remotePing:metric(a.remote),tunnel,devices:Object.values(devices),peers}
}
export const cache=join(dirname(configFile),'router-sample.json')
// For review and installation as a fixed, server-side command only.
export function snapshotScript(){
 if(tunnel)throw Error('Use a clean environment without DOMUS_OPEN_REMOTE_PEER')
 return '#!/bin/sh\n'+script+'\n'
}
export function command(loop=false){
 const source=loop?'while :; do\n'+script+'\necho @done\nsleep 24\ndone':script
 return 'echo '+Buffer.from(source).toString('base64')+' | base64 -d | sh'
}
async function collect(prev){
 if(process.platform==='win32'){
  try{
   const data=JSON.parse(await readFile(cache,'utf8'))
   if(Date.now()-data.net.t<55000&&data.net.t<=Date.now())return data
  }catch{}
 }
 const target=process.env.DOMUS_OPEN_ROUTER_SSH
 if(target&&/^[\w][\w.@-]*$/.test(target)){
  try{return parse(await run('ssh',['-oBatchMode=yes','-oStrictHostKeyChecking=yes','-oConnectTimeout=4','-oClearAllForwardings=yes',target,command()]),prev)}catch{}
 }
 if(process.platform==='win32'&&/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(process.env.DOMUS_OPEN_LAN_PREFIX||'')){
  const list=await run('pwsh.exe',['-NoProfile','-NonInteractive','-Command',`$ErrorActionPreference='Stop'; Get-NetNeighbor -AddressFamily IPv4 | Where-Object IPAddress -like ($env:DOMUS_OPEN_LAN_PREFIX + '.*') | ForEach-Object {"$($_.IPAddress) $($_.LinkLayerAddress) $($_.State)"}`])
  return parse('@local\n'+list)
 }
 return parse('')
}
export function incidents(){
 const counts=new Map(),active=new Map(),events=[]
 function check(key,bad,label){
  if(bad==null)return
  const n=bad?(counts.get(key)||0)+1:0
  counts.set(key,n)
  if((n===2&&!active.has(key))||(!bad&&active.has(key))){
   const event={t:Date.now(),label:bad?label:active.get(key).label,bad}
   if(bad)active.set(key,event)
   else active.delete(key)
   events.unshift(event)
   events.splice(200)
  }
 }
 return {check,events,active}
}
export function monitor(account,status,mp,origin,reader=collect,localCert){
 const file=join(account?.albumDir||dirname(configFile),'monitor.json')
 const alerts=incidents(),history=[],known=new Map()
 let snapshot={},labels={},busy=false,saving=false
 const traffic=trafficMeter(account?.readTraffic||account?.readRouter,()=>snapshot)
 const ready=readFile(file,'utf8').then(x=>{labels=JSON.parse(x)}).catch(e=>{if(e.code!=='ENOENT')labels=null})
 async function sample(){
  if(busy)return
  busy=true
  try{
   await ready
   const timed=async(name,fn)=>{
    const start=Date.now()
    try{return {name,detail:await fn(),ms:Date.now()-start,ok:true}}
    catch{return {name,ok:false,detail:'请求失败',ms:Date.now()-start}}
   }
   const [data,self,client,disk]=await Promise.all([
    reader(history.at(-1)).catch(()=>({...parse(''),sampleError:true})),
    timed('DOMUS',async()=>{
       if(localCert){
        await new Promise((resolve,reject)=>{
         get(origin+'/api/session',{ca:localCert,allowPartialTrustChain:true,agent:false,signal:AbortSignal.timeout(3000)},res=>{
          let body=''
          res.on('error',reject)
          res.on('data',chunk=>{body+=chunk})
          res.on('end',()=>{
           try{if(res.statusCode!==200||!JSON.parse(body).configured)throw Error();resolve()}
           catch(e){reject(e)}
          })
         }).on('error',reject)
        })
        return 'HTTPS 会话接口'
       }
     const r=await fetch(origin+'/api/session',{redirect:'error',signal:AbortSignal.timeout(3000)})
     if(!r.ok||!(await r.json()).configured)throw Error()
     return '会话接口'
    }),
    timed('下载器 · MoviePilot',async()=>{
     await mp.c.authorize()
     if(!mp.c.configured('mp'))return '未配置'
     const r=await mp.downloads(0)
     if(r.failed||!r.clients.length)throw Error()
     return '队列接口'
    }),
    account?.root?statfs(account.root).catch(()=>null):null
   ])
   const services=status().status.map(({code,ms},i)=>({name:['NAS','路由器','MoviePilot','Emby'][i],ok:code>0&&code<400,detail:code?'HTTP '+code:'无响应',ms}))
   services.push(self)
   if(client.detail!=='未配置')services.push(client)
   const site=data.peers.find(p=>tunnel&&p.ip.split(',').includes(tunnel+'/32'))
   if(site)alerts.check('wg',data.remotePing.loss===100?true:data.remotePing.loss===0?false:null,'异地隧道探测失败')
   for(const s of services)alerts.check(s.name,!s.ok,s.name+' 异常')
   const {net,devices}=data
   const free=disk?.blocks?100*disk.bavail/disk.blocks:null
   alerts.check('storage',free==null?null:free<10,'共享卷剩余不足 10%')
   const fresh=!data.sampleError&&net.t>(history.at(-1)?.t||0)
   if(fresh)alerts.check('wan',net.wan===false||net.v4.loss===100&&net.v6.loss===100?true:net.wan===true?false:null,'WAN 或双栈探测中断')
   const current=new Set(devices.map(d=>d.mac))
   for(const [mac,old] of known){
    if(current.has(mac))continue
    if(Date.now()-old.last>86400000&&!alerts.active.has(mac)){known.delete(mac);continue}
    if(old.wireless&&data.wifiRead||alerts.active.has(mac))devices.push({mac,ip:old.ip,name:old.name,last:old.last})
   }
   for(const d of devices){
    const old=known.get(d.mac)
    d.last??=net.t
    d.lastOnline=d.state==='在线'?net.t:old?.lastOnline
    d.wireless=d.link==='Wi-Fi'||(old?.wireless&&d.state!=='在线')
    if(d.wireless&&data.wifiRead&&d.link!=='Wi-Fi')d.state='无线未关联'
    if(d.state==='在线'||old?.seen){
     d.seen=true
     if(fresh&&(d.state==='在线'||d.state==='不可达'||d.state==='无线未关联'))
      alerts.check(d.mac,d.state!=='在线',(labels?.[d.mac]?.alias||d.name||d.mac)+' 离线或不可达')
    }
    known.set(d.mac,d)
   }
   net.nas=services[0]?.ms
   if(fresh)history.push(net)
   history.splice(0,Math.max(0,history.length-2880))
   if(data.sampleError)net.t=history.at(-1)?.t
   snapshot={...data,services,free}
  }finally{busy=false}
 }
 return {sample,traffic,count:()=>alerts.active.size,read:()=>({...snapshot,devices:snapshot.devices?.map(x=>({...x,...identify(x,labels?.[x.mac])})),history,events:alerts.events,active:[...alerts.active.values()],labels}),async edit(b){
  await ready
  if(!labels||saving)problem(503,'设备配置暂不可写')
  if(!known.has(b?.mac)||![b.alias,b.group].every(v=>typeof v==='string'&&v.length<=32))problem(400,'无效设备或名称')
  if(b.kind!==undefined&&!['自动识别','手机','电脑','平板','电视','播放器','NAS','路由器','其他'].includes(b.kind))problem(400,'设备类型无效')
  if(b.join!==undefined&&b.join!==''&&(!known.has(b.join)||b.join===b.mac||labels[b.join]?.join||Object.values(labels).some(x=>x.join===b.mac)))problem(409,'合并目标无效，先拆分原分组')
  saving=true
  try{
   const value={...labels[b.mac],alias:b.alias.trim(),group:b.group.trim()}
   if(b.kind!==undefined)value.kind=b.kind
   if(b.join!==undefined){if(b.join)value.join=b.join;else delete value.join}
   const next={...labels,[b.mac]:value}
   await writeFile(file+'.tmp',JSON.stringify(next),{mode:0o600})
   await rename(file+'.tmp',file)
   labels=next
   return next
  }finally{saving=false}
 }}
}
