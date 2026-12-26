import {notices,onwarn} from './frontend.mjs'
import {build} from 'vite'
import {mkdir,writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {resolve} from 'node:path'

export async function renderDemo(){
 const result=await build({mode:'demo',configFile:false,envDir:false,publicDir:false,logLevel:'warn',
  build:{write:false,cssCodeSplit:false,modulePreload:false,assetsInlineLimit:524288,
   rolldownOptions:{onwarn,input:resolve('src/main.tsx'),output:{codeSplitting:false}}}})
 const chunks=result.output||result[0].output
 const scripts=chunks.filter(c=>c.type==='chunk')
 const css=chunks.filter(c=>c.fileName.endsWith('.css'))
 if(scripts.length!==1||css.length!==1||chunks.some(c=>c.type==='asset'&&!c.fileName.endsWith('.css')))throw Error('Expected one script and one stylesheet')
 const js=scripts[0].code.replace(/<\/script/gi,'<\\/script')
 return '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="author" content="guyi"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; connect-src \'none\'; img-src data:; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'"><title>DOMUS Open · 离线演示</title><style>'+css[0].source+'</style></head><body><div id="root"></div>'+notices()+'<script type="module">'+js+'</script></body></html>'
}

if(import.meta.main){
 const html=await renderDemo()
 await mkdir('dist-demo',{recursive:true})
 await writeFile('dist-demo/index.html',html)
 console.log('已生成 dist-demo/index.html。双击可离线运行。')
 if(!process.argv.includes('--build-only')){
  const port=Number(process.env.DOMUS_OPEN_DEMO_PORT||4101)
  const host='127.0.0.1:'+port
  createServer((req,res)=>{
   if(req.headers.host!==host||req.url!=='/'||req.method!=='GET')return res.writeHead(404).end()
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'DENY'}).end(html)
  }).listen(port,'127.0.0.1',()=>console.log('DOMUS Open · http://'+host))
 }
}
