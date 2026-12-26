import https from 'node:https'
import {gzip} from 'node:zlib'
import {promisify} from 'node:util'
import {readFileSync} from 'node:fs'
import http from 'node:http'
import {readFile} from 'node:fs/promises'
import {loadOwner} from './backend/auth.mjs'
import {createApi} from './backend/api.mjs'
const publicFiles={'/mark.svg':'image/svg+xml'}
const status=[],samples=[],services=[]
const compress=promisify(gzip)
function encodeStatic(){
 const entries=new Map()
 return async (p,data,req,res)=>{
  if(!p.startsWith('/assets/')||!/[.](?:js|css)$/.test(p)||data.length<1024||data.length>2097152)return data
  res.setHeader('Vary','Accept-Encoding')
  const accepted=String(req.headers['accept-encoding']||'').split(',').some(entry=>{
   const m=/^\s*gzip\s*(?:;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(entry)
   return m&&Number(m[1]??1)>0
  })
  if(!accepted)return data
  const bytes=Buffer.isBuffer(data)?data:Buffer.from(data)
  let hit=entries.get(p)
  if(!hit||!hit.bytes.equals(bytes)){
   if(entries.size>=6)entries.delete(entries.keys().next().value)
   hit={bytes,compressed:compress(bytes,{level:5})}
   entries.set(p,hit)
  }
  try{
   const result=await hit.compressed
   res.setHeader('Content-Encoding','gzip')
   return result
  }catch{
   entries.delete(p)
   return data
  }
 }
}
export function makeServer(account,host='127.0.0.1:4100',restricted=false,tls){
 const encode=encodeStatic()
 const api=createApi({account,status:()=>account?.preview?{status:[],samples:[],services:[]}:{status,samples,services},origin:(tls?'https://':'http://')+host,localCert:tls?.cert})
const server=(tls?https.createServer.bind(https,tls):http.createServer)(async(req,res)=>{
 if(restricted&&!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))return res.writeHead(403).end()
 if(req.headers.host!==host||['cross-site','same-site'].includes(req.headers['sec-fetch-site']))return res.writeHead(403).end()
 const p=req.url.split('?')[0]
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('Cross-Origin-Resource-Policy','same-origin')
 if(p.startsWith('/api/'))return api(req,res)
 if(req.method!=='GET')return res.writeHead(405).end()
 if(p!=='/'&&!Object.hasOwn(publicFiles,p)&&!/^\/assets\/[\w.-]+\.(js|css|jpg|woff2)$/.test(p))return res.writeHead(404).end()
 try{const data=api.ops.asset(p)??await readFile('dist'+(p==='/'?'/index.html':p))
 if(p.startsWith('/assets/'))res.setHeader('Cache-Control','public, max-age=31536000, immutable')
 const body=await encode(p,data,req,res)
 res.writeHead(200,{'Content-Type':publicFiles[p]?publicFiles[p]:p==='/'?'text/html;charset=utf-8':p.endsWith('.js')?'text/javascript':p.endsWith('.jpg')?'image/jpeg':p.endsWith('.woff2')?'font/woff2':'text/css'}).end(body)
 }catch{res.writeHead(404).end()}
})
 server.monitor=api.dashboard
 server.ops=api.ops
 server.centers=api.center
 return server
}

export function certificates(){
 const {DOMUS_OPEN_TLS_CERT:cert,DOMUS_OPEN_TLS_KEY:key}=process.env
 if(!cert&&!key)return
 if(!cert||!key)throw Error('TLS configuration incomplete')
 return {cert:readFileSync(cert),key:readFileSync(key),minVersion:'TLSv1.2'}
}

export function run(account,port=4100,tls=certificates()){
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid port')
 const host='127.0.0.1:'+port
 const server=makeServer(account,host,true,tls)
 server.listen(port,'127.0.0.1',()=>{
  server.once('close',server.centers.start())
  server.once('close',server.ops.start(async()=>{}))
  console.log('DOMUS Open · '+(tls?'https':'http')+'://'+host)
 })
 return server
}

if(import.meta.main){
 const account=await loadOwner()
 if(!account){
  console.error('请先运行 pnpm run init 创建本地所有者。')
  process.exitCode=1
 }else run(account,Number(process.env.DOMUS_OPEN_PORT||4100))
}
