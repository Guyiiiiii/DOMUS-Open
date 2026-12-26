import {useEffect,useState} from 'react'
import {api,postJSON} from './client'
import {Plug,RefreshCw} from 'lucide-react'
type Link={id:string;title:string;feature:string;address?:string;reason:string;enabled:boolean;configured:boolean;model?:string;limit?:number;stored?:boolean}
type Checked={message:string;options:string[];ticket:string;replacing?:boolean}
function Card({item,refresh,rev}:{item:Link;refresh:()=>Promise<void>;rev:number}){
 const [msg,note]=useState(''),[busy,wait]=useState(false),[test,set]=useState<Checked>()
 async function submit(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault()
  const form=e.currentTarget,values=new FormData(form)
  const action=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')||'test'
  const destination=item.title+' · '+item.address
  if(!confirm(action==='test'?'向 '+destination+' 发起一次连接检测？':action==='remove'?'解除 '+item.title+' 的连接？':'确认保存已核验的 '+item.title+' 连接？'))return
  wait(true);note('')
  const get=(k:string)=>String(values.get(k)||'')
  try{
   const body=action==='test'?{fields:{id:item.id,address:item.address,key:get('key'),user:get('user'),model:get('model')},consent:true}:
    action==='save'?{ticket:test?.ticket,model:get('choice'),advanced:'',limit:Number(get('limit')),rate:null,day:0,month:0,confirm:true}:
    {id:item.id,revision:rev,confirm:true}
   const r=await postJSON('connections',{action,...body,current:get('current')||undefined})
   if(action==='test')set(r)
   else{set(undefined);await refresh()}
   note(r.message||'连接已更新')
  }catch(err){note((err as Error).message)}
  finally{form.querySelectorAll<HTMLInputElement>('input[type=password]').forEach(f=>f.value='');wait(false)}
 }
 return <section className="integration"><div className="split"><h3>{item.title}</h3><small>{item.configured?'已连接':'未连接'}</small></div>
  <p>{item.feature}</p>
  {item.reason&&<small>{item.reason}</small>}
  {item.enabled&&<details><summary>管理连接</summary>
   <form onSubmit={submit}>
    <p className="address">{item.address}</p>
    {!test?<>{item.id!=='local'&&<label>专用 API 密钥<input type="password" name="key" autoComplete="off" placeholder={item.stored?'可留空使用已保存的授权':''}/></label>}
     {item.id==='emby'&&<label>用户 ID<input name="user"/></label>}
     {!['ha','mp','emby'].includes(item.id)&&<label>模型名称<input name="model" defaultValue={item.model}/></label>}</>:
     test.options.length>0?<><label>已核验的模型<select name="choice">{test.options.map(m=><option key={m}>{m}</option>)}</select></label><label>使用上限<input name="limit" type="number" min="1" max="1000000000" defaultValue={item.limit||1000}/></label></>:null}
    <label>当前登录密码<input type="password" name="current" autoComplete="current-password" placeholder="需要复核时填写"/></label>
    <div className="actions"><button disabled={busy} className="solid" value={test?'save':'test'}>{test?'保存连接':'检测连接'}</button>
     {test&&<button type="button" disabled={busy} onClick={()=>{set(undefined);note('')}}>重新填写</button>}
     {item.stored&&<button value="remove" disabled={busy}>解除连接</button>}</div>
   </form>
  </details>}
  {msg&&<p role="status">{msg}</p>}
 </section>
}
export function Connections(){
 const [table,set]=useState<{items:Link[];revision:number}>(),[warning,fail]=useState('')
 async function refresh(){
  try{set(await (await api('connections')).json());fail('')}catch(e){fail((e as Error).message)}
 }
 useEffect(()=>{void refresh()},[])
 return <div className="connect"><div className="split"><h2><Plug/>服务连接</h2><button onClick={refresh}><RefreshCw/>刷新</button></div>
  <p>先在服务器上指定服务地址。点击检测会联系对应服务，通过验证后可单独保存。</p>
  {warning&&<p role="alert">{warning}</p>}
  <div className="integrationGrid">{table?.items.map(item=><Card item={item} rev={table.revision} key={item.id} refresh={refresh}/>)}</div>
 </div>
}
