type Runtime={
 React: typeof import('react')
 api:(path:string,init:RequestInit)=>Promise<Response>
 formatTime:(stamp:number)=>string
}
export type NodeSample={name:string,delay:number|null,time:number|null,status?:'ok'|'failed'|'timeout',testable:boolean}
export type NodeGroup={name:string,revision:string,delayReady:boolean,nodes:NodeSample[]}
type Result=Pick<NodeSample,'name'|'time'|'delay'|'status'>
type Progress={scope:string,total:number,done:number,timeout:number,failed:number,active:Set<string>,error?:string,stopped?:boolean}

// DOMUS remounts the picker when the selected group or its revision changes.
export function useDomusNodeDelay({React,api,formatTime}:Runtime,group:NodeGroup,visible:NodeSample[],query:string,busy:boolean){
 const [measured,setMeasured]=React.useState(()=>new Map<string,Result>())
 const [progress,setProgress]=React.useState<Progress>()
 const current=React.useRef<AbortController|null>(null)
 React.useEffect(()=>()=>{const old=current.current;current.current=null;old?.abort()},[group.name,group.revision])
 const running=!!progress?.active.size
 const eligible=visible.filter(node=>node.testable)
 const ready=group.delayReady===true
 const canTest=group.nodes.some(node=>node.testable)
 const scope=query.trim().toLowerCase()
 const filtered=!!scope
 const title=filtered?'筛选测速':'全部测速'
 const noService=group.delayReady===undefined?'请先更新节点测速服务':'当前采集器未接入节点测速'
 const label=(row:Result)=>row.status==='timeout'?'超时':row.status==='failed'?'失败':row.delay==null?'未测速':row.delay+' ms'
 async function run(nodes:NodeSample[]){
  if(current.current||busy||!ready||!nodes.length)return
  const controller=new AbortController()
  current.current=controller
  const state:Progress={scope,total:nodes.length,done:0,timeout:0,failed:0,active:new Set()}
  try{
   for(let offset=0;offset<nodes.length;offset+=4){
    if(controller.signal.aborted)break
    const names=nodes.slice(offset,offset+4).map(node=>node.name)
    state.active=new Set(names)
    setProgress({...state})
    const deadline=AbortSignal.timeout(30000)
    const response=await api('router',{
     method:'POST',headers:{'Content-Type':'application/json'},
     signal:AbortSignal.any([controller.signal,deadline]),
     body:JSON.stringify({action:'delay',group:group.name,revision:group.revision,nodes:names})
    })
    const result=await response.json()
    if(controller.signal.aborted)break
    const rows:Result[]=result?.results
    if(result?.group!==group.name||result?.revision!==group.revision||!Array.isArray(rows)||rows.length!==names.length||
     !rows.every((row,i)=>row?.name===names[i]&&Number.isFinite(row.time)&&
      (row.status==='ok'?typeof row.delay==='number'&&Number.isInteger(row.delay)&&row.delay>0&&row.delay<65535:
       (row.status==='timeout'||row.status==='failed')&&row.delay===null)))throw Error('测速结果不完整，请刷新后重试')
    setMeasured(previous=>{
     const next=new Map(previous)
     for(const row of rows)next.set(row.name,row)
     return next
    })
    for(const row of rows){
     state.done++
     if(row.status==='timeout')state.timeout++
     if(row.status==='failed')state.failed++
    }
   }
  }catch(error){
   if(!controller.signal.aborted)state.error=error instanceof Error&&error.name!=='TimeoutError'?error.message:'测速请求超时，请稍后重试'
  }finally{
   if(current.current===controller){
    current.current=null
    setProgress({...state,active:new Set(),stopped:controller.signal.aborted})
   }
  }
 }
 const gauge=<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.4 18a10 10 0 1 1 17.2 0M12 13l5-5"/><circle cx="12" cy="13" r="1.4"/></svg>
 const control=running?
  <button type="button" className="nodeTestAll" onClick={()=>current.current?.abort()}><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor"/></svg>停止测速</button>:
  <button type="button" className="nodeTestAll" disabled={busy||!ready||!eligible.length}
   aria-label={title+'，'+eligible.length+' 个节点'} title={ready?'测试'+eligible.length+' 个节点到固定目标的延迟，保持当前选择':noService}
   onClick={()=>void run(eligible)}>{gauge}{title}</button>
 const detail=progress&&(running||progress.scope===scope)&&[
  running?'测速中':progress.stopped?'已停止':progress.error?'测速中断':'测速完成',
  progress.done+' / '+progress.total,
  progress.timeout?'超时 '+progress.timeout:'',
  progress.failed?'失败 '+progress.failed:'',
  progress.error||''
 ].filter(Boolean).join(' · ')
 const info=!ready?noService:!canTest?'本组没有获准测速的节点':detail
 const status=<div className="nodeTestStatus" role="status" aria-live="polite" aria-atomic="true" data-error={!!progress?.error}>
  {info&&<span>{info}</span>}
  {running&&progress&&<progress aria-label="节点测速进度" value={progress.done} max={progress.total}/>}
 </div>
 function cell(node:NodeSample){
  const last=measured.get(node.name)
  const result=last&&last.time&&last.time>Date.now()-600000&&last.time>=(node.time||0)?last:node
  const active=progress?.active.has(node.name)
  const text=active?'测速中':!node.testable&&node.delay==null?'—':label(result)
  const state=active?'pending':result.delay!=null?'ok':result.status
  return <>
   <small className="nodeLatency" data-state={state} title={result.time?'最近测速 '+formatTime(result.time):undefined}>{text}</small>
   {node.testable?<button type="button" className="nodeTestOne" disabled={busy||running||!ready}
    title={ready?'测量此节点的延迟，不切换节点':noService}
    aria-label={'测速 '+node.name} onClick={()=>void run([node])}>测速</button>:
    <span className="nodeTestSkip" aria-hidden="true"/>}
  </>
 }
 return {control,status,cell,running}
}
