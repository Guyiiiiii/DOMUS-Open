import {createRequire} from 'node:module'
import {dirname,join} from 'node:path'
import {readFileSync,existsSync} from 'node:fs'

const require=createRequire(import.meta.url)
export function notices(){
 // Carry the exact copyright notices with the client, including an offline export.
 const result=['DOMUS Open\n\n'+readFileSync(new URL('../LICENSE',import.meta.url),'utf8')]
 for(const name of ['react','react-dom','scheduler','lucide-react']){
  const lookup=name==='scheduler'?createRequire(require.resolve('react-dom')):require
  let dir=dirname(lookup.resolve(name))
  while(!existsSync(join(dir,'package.json'))||JSON.parse(readFileSync(join(dir,'package.json'),'utf8')).name!==name){
   if(dirname(dir)===dir)throw Error('Missing license package: '+name)
   dir=dirname(dir)
  }
  const text=readFileSync(join(dir,'LICENSE'),'utf8').trim()
  if(!text.includes('Copyright'))throw Error('Missing copyright: '+name)
  result.push(name+'\n\n'+text)
 }
 const safe=result.join('\n\n').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 return '<template id="third-party-notices"><pre>'+safe+'</pre></template>'
}

export function onwarn(warning,report){
 // Only the browser bundle consumes these client components.
 if(warning.code==='MODULE_LEVEL_DIRECTIVE'&&warning.message.includes('use client')&&/[\\/]lucide-react[\\/]/.test(warning.id||warning.message))return
 report(warning)
}
