import {problem} from './files.mjs'

export const modelHosts={
 openai:'https://api.openai.com/v1/',claude:'https://api.anthropic.com/v1/',
 gemini:'https://generativelanguage.googleapis.com/v1beta/openai/',local:'http://127.0.0.1:11434/v1/'
}
export const modelName=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(x)&&!x.includes('..')&&!/(?:^sk-|^api[_-]?key|^eyJ)/i.test(x)
export function targetAddress(id,env){
 const compatible=env.DOMUS_OPEN_COMPATIBLE_URL?.replace(/chat\/completions$/,'')
 const target=({emby:env.DOMUS_OPEN_EMBY_URL,mp:env.DOMUS_OPEN_MOVIEPILOT_URL,ha:env.DOMUS_OPEN_HA_URL,
  compatible, ...modelHosts})[id]
 if(typeof target!=='string'||!target||target.length>512||/[\s\\?#@]/.test(target))return ''
 try{
  const url=new URL(target)
  if(url.username||url.password||url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','[::1]'].includes(url.hostname)))return ''
  if(id==='compatible'&&url.protocol!=='https:')return ''
  if(!url.pathname.endsWith('/'))url.pathname+='/'
  return url.href
 }catch{return ''}
}
export async function probeJSON(send,url,headers){
 try{
  const r=await send(url,{headers,signal:AbortSignal.timeout(7500),redirect:'manual'})
  if(r.status!==200){
   await r.body?.cancel()
   if(r.status>=300&&r.status<400)problem(400,'服务要求跳转，已阻止。请直接配置最终地址')
   const explain={401:'密钥无效或已过期，请更换',403:'权限不足，请检查该身份的可用功能',404:'接口、模型或传感器不存在，请核对名称与地址',429:'达到配额或请求过于频繁，请检查额度后稍候再试'}
   problem([401,403,404,429].includes(r.status)?r.status===401?403:r.status:502,explain[r.status]||'服务异常，响应码 '+r.status)
  }
  const chunks=[]
  let length=0
  for await(const chunk of r.body){
   length+=chunk.length
   if(length>1024*1024)problem(502,'返回内容超过检测上限')
   chunks.push(chunk)
  }
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if(!data||typeof data!=='object'||data.error||data.success===false)problem(502,'服务未返回可用数据，请检查接口类型和权限')
  return data
 }catch(e){
  if(e.status)throw e
  const code=e.cause?.code||e.code
  if(/CERT|TLS|SSL|SELF_SIGNED/.test(code))problem(502,'证书验证失败，请修复证书链或核对主机名')
  if(/TIMEOUT|TIMEDOUT/.test(code)||e.name==='TimeoutError')problem(504,'检测超时，请确认服务在线后重试')
  if(e instanceof SyntaxError)problem(502,'未收到有效 JSON，请核对服务地址和 API 路径')
  problem(502,'网络不可达，请检查服务是否启动、地址和本机连通性')
 }
}
export async function inspectModel(send,id,base,key,manual=''){
 if(!base||id!=='local'&&!key)problem(400,'需要已授权的服务地址和接口密钥')
 if(manual&&(!modelName(manual)||key&&manual.includes(key)))problem(400,'请填写有效的模型 ID')
 const headers=id==='local'?{}:id==='claude'?{'x-api-key':key,'anthropic-version':'2023-06-01'}:{Authorization:'Bearer '+key}
 const data=await probeJSON(send,base+'models'+(manual?'/'+encodeURIComponent(manual):''),headers)
 if(manual){
  if(data.id!==manual)problem(404,'未能确认这个模型，请检查模型 ID 和权限')
  return [manual]
 }
 if(!Array.isArray(data.data))problem(502,'未读到模型列表，可填写一个模型 ID 单独验证')
 const ids=[...new Set(data.data.map(x=>x?.id).filter(x=>modelName(x)&&(!key||!x.includes(key))))]
 if(!ids.length)problem(404,'无可用模型，请检查权限或填写模型 ID 单独验证')
 return ids.slice(0,500)
}
export function powerSensors(env){
 let rows
 try{rows=JSON.parse(env.DOMUS_OPEN_HA_SENSORS||'[]')}catch{return []}
 if(!Array.isArray(rows)||rows.length>8||!rows.every(x=>x&&/^sensor\.[a-z0-9_]{1,36}$/.test(x.entity)&&
  typeof x.name==='string'&&x.name.trim()&&x.name.length<=50&&['home','ups','device'].includes(x.scope)))return []
 if(new Set(rows.map(x=>x.entity)).size!==rows.length||rows.filter(x=>x.scope==='home').length>1)return []
 return rows
}
export async function powerSamples(send,link,sensors,now=Date.now){
 if(!sensors.length)problem(400,'请在服务端列出已授权的功率传感器')
 const devices=[]
 for(const x of sensors){
  const item=await probeJSON(send,link.base+'api/states/'+x.entity,{Authorization:'Bearer '+link.token})
  const unit=item.attributes?.unit_of_measurement
  const at=Date.parse(item.last_reported||item.last_updated)
  if(item.entity_id!==x.entity||!['W','kW'].includes(unit)||typeof item.state!=='string'||!/^\d+(?:\.\d+)?$/.test(item.state)||
   !Number.isFinite(at)||at>now()+5000||now()-at>120000)problem(409,'功率读数缺失、单位不符或超过两分钟没有更新')
  const watts=Number(item.state)*(unit==='kW'?1000:1)
  if(watts>1e5)problem(409,'功率超出可接收范围')
  devices.push({id:'ha_'+x.entity.slice(7),scope:x.scope,name:x.name,watts,time:at})
 }
 return {time:Math.min(...devices.map(x=>x.time)),devices}
}
