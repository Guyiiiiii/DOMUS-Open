import {emitKeypressEvents} from 'node:readline'
import {mkdir,lstat} from 'node:fs/promises'
import {join} from 'node:path'
import {configFile,dataDir,owner,saveOwner} from '../backend/auth.mjs'

// Only accept secrets from an interactive terminal. Do not echo or log keystrokes.
async function password(message){
 const input=process.stdin
 if(!input.isTTY||!process.stdout.isTTY)throw Error('请从本机交互终端启动初始化。')
 process.stdout.write(message)
 emitKeypressEvents(input)
 const raw=input.isRaw
 input.setRawMode(true)
 input.resume()
 try{
  return await new Promise((resolve,reject)=>{
   const value=[]
   function keypress(s,key){
    const done=()=>input.off('keypress',keypress)
    if(key.ctrl&&key.name==='c'||key.name==='escape'){done();reject(Error('已取消'));return}
    if(['return','enter'].includes(key.name)){done();resolve(value.join(''));return}
    if(key.name==='backspace'){value.pop();return}
    if(s&&!key.ctrl&&!key.meta&&!/[\x00-\x1f\x7f]/.test(s)){
     if(value.length>=128){done();reject(Error('密码过长'));return}
     value.push(s)
    }
   }
   input.on('keypress',keypress)
  })
 }finally{
  input.setRawMode(raw);input.pause();process.stdout.write('\n')
 }
}
export async function initialize(secret){
 const root=join(dataDir,'files')
 const account=await owner(secret,root)
 await mkdir(root,{mode:0o700,recursive:true})
 if(!(await lstat(root)).isDirectory())throw Error('文件目录不可用')
 await saveOwner(account)
 return root
}
if(import.meta.main){
 try{
  const prior=await lstat(configFile).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(prior)throw Error('已经初始化，未改动现有配置。')
  const a=await password('创建 owner 密码（12 至 128 个字符，不回显）  ')
  const b=await password('再次输入密码  ')
  if(a!==b)throw Error('两次输入不一致。')
  await initialize(a)
  console.log('初始化完成。运行 pnpm start 后使用 owner 登录。')
 }catch(e){
  console.error(e.code?'无法初始化，请检查独立数据目录及其权限。':e.message)
  process.exitCode=1
 }
}
