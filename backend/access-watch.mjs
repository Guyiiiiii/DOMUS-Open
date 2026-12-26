import {createHash} from 'node:crypto'
import {accessible} from './library.mjs'
import {problem} from './files.mjs'

// This stream contains only a scope marker. No filenames, identities, tokens or grants.
function marker(d,id){
 const u=d.users.find(x=>!x.disabled&&x.id===id)
 if(!u)return ''
 const rows=d.spaces.filter(s=>s.owner!==id&&accessible(s,u)).map(s=>[s.id,s.version||0])
 return createHash('sha256').update(JSON.stringify([id,u.epoch||0,u.role,u.rights,u.mediaEnabled,u.networkAdmin,rows])).digest('hex')
}
export function accessWatch(f,guard){
 const streams=new Set()
 const scope=async id=>marker(await f.db(),id)
 function refresh(){
  for(const notify of streams)void notify()
 }
 async function listen(req,res,id){
  if(streams.size>=80||req.headers.accept!=='text/event-stream')problem(400,'实时连接暂时不可用')
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'private, no-store, no-transform','X-Accel-Buffering':'no'})
  let last='',closed=false
  async function update(){
   try{
    const current=await guard.session(req)===id?await scope(id):''
    if(closed)return
    if(!current){res.end('event: expired\ndata: 1\n\n');return}
    if(last!==current){last=current;res.write('data: '+current+'\n\n')}
    else res.write(': keepalive\n\n')
   }catch{res.end()}
  }
  const timer=setInterval(update,40000)
  res.once('close',()=>{closed=true;clearInterval(timer);streams.delete(update)})
  streams.add(update)
  await update()
 }
 return {listen,refresh,scope}
}
