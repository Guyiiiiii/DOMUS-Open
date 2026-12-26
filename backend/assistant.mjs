import {models} from './models.mjs'
import {problem} from './files.mjs'

const kinds=['文件','照片','影音','下载','设备']
const intent=/照片|图片|相册|电影|影片|剧集|影音|推荐|下载任务|下载|设备|终端|文件|文档/i
function parse(q,category){
 const word=q.match(intent)?.[0]
 const kind=word&&(/照片|图片|相册/.test(word)?'照片':/设备|终端/.test(word)?'设备':/下载/.test(word)?'下载':/文件|文档/.test(word)?'文件':'影音')
 const term=q.replace(/^(请)?(帮我|给我)?(搜索|查找|找找|找一下|找|看看|查看|列出|推荐|查询|有哪些|显示)/,'')
  .replace(/家庭相册|下载任务|设备状态|有哪些|有什么|怎么样|几部|一部|所有|全部|最近|最新|[？?]/g,'').replace(intent,'').replace(/的$|^的/g,'').trim()
 return {kind:category||kind,term:term.toLowerCase()}
}
export function assistant(providers,dashboard,llm=models()){
 let scan,expires=0
 async function files(){
  const rows=[],dirs=['']
  let partial=false
  for(let i=0;i<dirs.length&&i<128&&rows.length<12000;i++){
   const dir=dirs[i]
   try{
    const {items,limited,skipped}=await providers.get('nas').list(dir,'')
    partial ||= !!(limited||skipped)
    for(const x of items){
     const path=dir?dir+'/'+x.name:x.name
     if(x.folder)dirs.push(path)
     rows.push({kind:x.preview==='image'?'照片':'文件',title:path,folder:x.folder})
     if(rows.length>=12000)break
    }
   }catch{partial=true}
  }
  return {rows,partial:partial||dirs.length>128||rows.length>=12000}
 }
 function index(){
  if(!scan||Date.now()>expires){
   expires=Infinity
   scan=files().finally(()=>expires=Date.now()+30000)
  }
  return scan
 }
 async function run(b){
  const q=typeof b?.q==='string'?b.q.trim():''
  if(!q||q.length>400||b.category&&!kinds.includes(b.category)||!['search','chat','model'].includes(b.mode))problem(400,'请输入有效查询')
  const history=Array.isArray(b.history)?b.history.filter(x=>typeof x==='string').slice(-4).map(x=>x.slice(0,300)):[]
  if(b.mode!=='search'&&/删除|移除|关机|重启|修改|控制|关闭|清空|暂停|启动|断开/.test(q))return {answer:'助手仅开放只读查询，未执行任何操作。'}
  if(b.mode==='model')return {...await llm.ask(q,history.join('\n'),b.consent),stats:llm.stats()}
  const snap=dashboard.read()
  if(b.mode==='chat'&&/网络|网速|断网|故障|连不上/.test(q)){
   const services=snap.services||[],bad=services.filter(x=>!x.ok)
   return {answer:!services.length?'尚无入口探测数据。':services.map(x=>x.name+' '+x.detail).join(' · ')+'。'+
    (!bad.length?'入口均可访问。若仍卡顿，请在网络监控查看带宽和延迟。':bad.length===services.length?'全部异常，优先检查本机连接和网关。':'请检查 '+bad.map(x=>x.name).join('、')+' 的服务进程和端口。'),kind:'网络'}
  }
  const previous=b.mode==='chat'&&kinds.includes(b.previous)?b.previous:''
  const {kind,term}=parse(q,b.category||(!intent.test(q)&&previous))
  const wants=k=>!kind||kind===k
  const warnings=[],groups=[]
  async function read(label,fn){
   try{groups.push(await fn())}catch{warnings.push(label+'暂不可用')}
  }
  const jobs=[]
  if(wants('文件')||wants('照片'))jobs.push(read('NAS',async()=>{
   const {rows,partial}=await index()
   if(partial)warnings.push('NAS 仅覆盖部分目录或条目')
   return rows.filter(x=>wants(x.kind))
  }))
  if(wants('设备'))jobs.push(read('设备',async()=>{
   if(!snap.devices?.length)warnings.push('暂无设备快照')
   return (snap.devices||[]).map(x=>({kind:'设备',title:[snap.labels?.[x.mac]?.alias,x.name,x.ip,x.state||'状态未知'].filter(Boolean).join(' ')}))
  }))
  if(wants('下载'))jobs.push(read('下载',async()=>{
   const r=await providers.get('moviepilot').downloads()
   if(r.failed)warnings.push('部分下载器不可用')
   return r.tasks.map(x=>({kind:'下载',title:x.title+' · '+x.progress+'% '+x.state}))
  }))
  if(wants('影音'))jobs.push(read('影音',async()=>{
   const movies=await providers.get('emby').list(term?'search':'latest',term,'',1)
   if(/推荐/.test(q))movies.sort((a,b)=>b.rating-a.rating)
   return movies.map(x=>({kind:'影音',title:x.title+' '+x.year+(x.rating?' ★ '+x.rating:'')}))
  }))
  await Promise.all(jobs)
  const results=groups.flatMap(rows=>rows.filter(x=>x.kind==='影音'||term.split(/\s+/).every(t=>x.title.toLowerCase().includes(t))).slice(0,kind?24:8))
  return {results,warnings,kind,answer:results.length?(/推荐/.test(q)&&kind==='影音'?'按媒体库评分推荐，首选 '+results[0].title:'显示 '+results.length+' 条匹配结果'):'可用来源中没有匹配项，请换个关键词。'}
 }
 return {run,stats:llm.stats,clear(){if(expires!==Infinity)expires=0;llm.clear?.()},async refresh(){
  if(expires!==Infinity)expires=0
  const result=await index()
  if(result.partial&&!result.rows.length)throw Error('index')
 }}
}
