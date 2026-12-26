// These fixtures are generated here. Demo mode never falls back to a live API.
const makeGroup=(name:string,prefix:string[])=>{
 const nodes=prefix.flatMap(zone=>Array.from({length:4},(_,i)=>({
  name:zone+' 0'+(i+1),allowed:false,testable:true,delay:null,time:null
 })))
 return {name,current:nodes[0].name,type:'Selector',revision:'sample',nodes,delayReady:true}
}
const groups=[makeGroup('日常线路',['青岚','海风','晴川','远山']),makeGroup('备用线路',['晨光','晚霞'])]
const photoNames=['湖边小屋','潮汐','林间公路','初夏的风','流沙','白帆','光与影','雨后','雪脊微光','枫叶']
const gallery=photoNames.map((name,i)=>({name,path:String(i+1),modified:Date.UTC(2000,5,8-Math.floor(i/6)),size:1234,tags:i%4===1?['favorites'] as string[]:[] as string[]}))
const albums=[{id:'favorites',name:'我的收藏'}]
const docs:Record<string,string[]>={
 '':['作品集','旅行手记','阅读清单','声音素材','周末计划.txt','使用指南.txt'],
 '作品集':['绘画练习.txt','色彩笔记.txt'],
 '旅行手记':['山间路线.txt','海边散步.txt','轻装清单.txt'],
 '阅读清单':['本月想读.txt'],
 '声音素材':['录音计划.txt']
}
const history=Array.from({length:49},(_,i)=>({
 d:Math.round(1e6*(2.4+1.4*Math.sin(.37*i)+.9*Math.cos(.91*i)+.1*(i%5)+4.9*Math.exp(-(((i-27)/3)**2))+3.6*Math.exp(-(((i-43)/2)**2)))),
 u:Math.round(1e6*(.62+.14*Math.cos(.45*i)+.2*Math.sin(1.36*i)+.19*(i%3)))
}))
const response=Response.json.bind(Response)
export async function sample(path:string,init:RequestInit):Promise<Response>{
 if(import.meta.env.MODE!=='demo')throw Error('演示已关闭')
 const [route,search]=path.split('?')
 const q=new URLSearchParams(search),folder=q.get('path')||'',term=(q.get('q')||'').toLowerCase()
 const method=init.method||'GET'
 if(method==='GET'&&route==='overview')return response({
  network:{history,down:5400000,up:850000,wan:true,free:68,alerts:[],services:['文件服务','媒体库','设备监控'].map(name=>({name,ok:true}))},
  devices:['工作站','阅读器','智能音箱','平板','网关','投影仪'].map(title=>({title})),collections:albums,latest:[]
 })
 if(method==='GET'&&route==='nas/files')return response({skipped:0,limited:false,items:(docs[folder]||[]).filter(name=>name.toLowerCase().includes(term)).map((name,i)=>({
  name,folder:!!docs[name],modified:Date.UTC(2000,5,8-i),size:docs[name]?0:850+i*160,preview:docs[name]?undefined:'text'
 }))})
 if(method==='GET'&&route==='nas/preview')return new Response('这是一个演示文档。\n\n可以从列表进入不同文件夹、搜索文件名或预览文字。\n所有内容都在浏览器里生成。')
 if(route==='albums'){
  if(method==='POST'){
   const b=JSON.parse(String(init.body))
   if(b.action==='tag'){
    const pic=gallery.find(p=>p.path===b.path)
    if(pic)pic.tags=b.include?[...new Set([...pic.tags,b.id])]:pic.tags.filter(t=>t!==b.id)
    return response({ok:true})
   }
   if(b.action==='create'&&b.name){
    const id='sample-'+albums.length
    albums.push({id,name:b.name})
    return response({id})
   }
  }
  return response({photos:gallery.filter(p=>!q.get('album')||p.tags.includes(q.get('album')!)),folders:[],skipped:0,albums:albums.map(a=>({...a,count:gallery.filter(p=>p.tags.includes(a.id)).length}))})
 }
 if(method==='GET'&&route==='router')return response({policy:{version:'演示模式',available:true,groups}})
 if(method==='POST'&&route==='router'){
  const b=JSON.parse(String(init.body)),group=groups.find(g=>g.name===b.group)
  if(!group||b.action!=='delay'||b.revision!==group.revision||!Array.isArray(b.nodes)||b.nodes.length>4)throw Error('只支持模拟延迟')
  init.signal?.throwIfAborted()
  await new Promise<void>((ok,fail)=>{
   const timer=setTimeout(ok,720)
   init.signal?.addEventListener('abort',()=>{clearTimeout(timer);fail(new DOMException('已停止','AbortError'))},{once:true})
  })
  return response({...b,results:b.nodes.map((name:string)=>{
   const i=group.nodes.findIndex(n=>n.name===name)
   if(i<0)throw Error('未知演示节点')
   const status=i===10?'timeout':i===13?'failed':'ok'
   const delay=status==='ok'?[24,37,18,42,76,68,43,66,47,58,80,61,110,30,95,102][i]:null
   return {name,delay,status,time:Date.now()}
  })})
 }
 throw Error('演示模式不访问设备，也不写入本地文件。')
}
