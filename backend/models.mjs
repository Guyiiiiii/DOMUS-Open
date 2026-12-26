import {targetAddress} from './probe.mjs'
import {problem} from './files.mjs'

const endpoints={
 openai:'https://api.openai.com/v1/chat/completions',
 gemini:'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
 claude:'https://api.anthropic.com/v1/messages',
 local:'http://127.0.0.1:11434/v1/chat/completions'
}
export function models(env=process.env,send=fetch){
 const provider=env.DOMUS_OPEN_AI_PROVIDER||'local',key=env.DOMUS_OPEN_AI_KEY
 const custom=env.DOMUS_OPEN_COMPATIBLE_URL
 const urls={...endpoints}
 if(typeof custom==='string'&&/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?\/[a-z0-9._/-]*chat\/completions$/i.test(custom))urls.compatible=targetAddress('compatible',env)+'chat/completions'
 const limit=Number(env.DOMUS_OPEN_AI_TOKENS),cache=new Map()
 let used=0,reserved=0
 const enabled=Object.hasOwn(urls,provider)&&!!env.DOMUS_OPEN_AI_MODEL&&Number.isSafeInteger(limit)&&limit>0&&(provider==='local'||!!key)
 const stats=()=>({provider:enabled?provider:'',used,reserved,limit:enabled?limit:0})
 async function ask(q,context,consent){
  if(!enabled||provider!=='local'&&consent!==provider)problem(403,'模型未启用或未授权')
  if(provider!=='local'&&/(?:https?:\/\/|(?:^|\s)[A-Za-z]:[\\/]|\\\\|(?:\d{1,3}\.){3}\d{1,3}|\.local\b|(?:^|\s)(?:sk-|eyJ)[a-zA-Z0-9_-]{8,}|cookie|bearer\s|密码|密钥|\/(?:home|volume\d*|Users|mnt|private|data)\/)/i.test(q))problem(400,'外部提问请移除地址、目录、密码等私人信息')
  const model=(/深入|复杂|详细分析|对比/.test(q)||q.length>180)&&env.DOMUS_OPEN_AI_ADVANCED||env.DOMUS_OPEN_AI_MODEL
  const prompt=provider==='local'?context.slice(-1400)+'\n'+q:q
  const id=JSON.stringify([model,prompt]),hit=cache.get(id)
  if(hit?.until>Date.now())return {...hit.value,cached:true}
  const cap=Buffer.byteLength(prompt)+128+512
  if(used+reserved+cap>limit)problem(429,'本次请求可能超出预算')
  reserved+=cap
  let charge=cap
  try{
   const headers={'Content-Type':'application/json'}
   if(provider==='claude')Object.assign(headers,{'x-api-key':key,'anthropic-version':'2023-06-01'})
   else if(provider!=='local')headers.Authorization='Bearer '+key
   const r=await send(urls[provider],{method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(20000),
    body:JSON.stringify({model,messages:[{role:'user',content:prompt}],max_tokens:512})})
   if(!r.ok)throw Error()
   const data=await r.json(),u=data.usage
   const tokens=u?.total_tokens??(u?.input_tokens+u?.output_tokens)
   const answer=provider==='claude'?data.content[0].text:data.choices[0].message.content
   if(typeof answer!=='string'||!answer.trim()||answer.length>20000||key&&answer.includes(key))throw Error()
   if(Number.isSafeInteger(tokens)&&tokens>0)charge=tokens
   const value={answer,model,tokens:charge,estimated:charge!==tokens,actualUSD:Number.isFinite(u?.cost_usd)&&u.cost_usd>=0?u.cost_usd:null}
   if(cache.size>=32)cache.delete(cache.keys().next().value)
   cache.set(id,{until:Date.now()+60000,value})
   return value
  }catch{problem(502,'模型未返回有效结果，已按预留额度计入预算')}
  finally{reserved-=cap;used+=charge}
 }
 return {stats,ask,clear:()=>cache.clear()}
}
