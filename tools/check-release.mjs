import {readdirSync,readFileSync,lstatSync,existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {posix} from 'node:path'

const root=fileURLToPath(new URL('..',import.meta.url))
const allow={
 '':'.gitattributes .gitignore LICENSE README.md SECURITY.md index.html package.json pnpm-lock.yaml server.mjs tsconfig.json tsconfig.tests.json vite.config.mjs',
 backend:[
  'access-watch.mjs albums.mjs api.mjs assistant.mjs auth.mjs automation.mjs backup.mjs centers.mjs classify.py',
  'connections.mjs control.mjs downloads.mjs energy.mjs family.mjs files.mjs guide.mjs health.mjs library.mjs',
  'media-client.mjs media.mjs member-media.mjs meter.mjs models.mjs monitor.mjs moviepilot.mjs network.mjs node-delay.mjs',
  'operations.mjs passkeys.mjs photo-index.mjs photo.py photos.mjs playback.mjs probe.mjs readings.mjs relay.mjs',
  'release.mjs rules.mjs security.mjs selector.mjs speed.mjs subtitles.mjs traffic.mjs workspace.mjs'
 ].join(' '),
 docs:'configuration.md',
 'docs/media':'film.jpg network.jpg preview.jpg trailer.webp',
 integrations:'collector.mjs',
 src:[
  'Art.tsx Connections.tsx Home.tsx Network.tsx NodeDelay.tsx Welcome.tsx assistant.css assistant.tsx centers.css centers.tsx',
  'client.ts design.css family.css family.tsx files.css files.tsx gallery.css gallery.tsx library.tsx main.tsx media.css media.tsx',
  'monitor.css monitor.tsx node-delay.css operations.css operations.tsx sample.ts scenes.ts welcome.css'
 ].join(' '),
 'src/scenes':'arch.jpg bloom.jpg cabin.jpg dunes.jpg forest.jpg maple.jpg peak.jpg rain.jpg sail.jpg tide.jpg',
 tests:'application.test.mjs collector.test.mjs delivery.test.mjs isolate.mjs node-delay.test.mjs picker.test.mjs transport.test.mjs',
 tools:'check-release.mjs demo.mjs frontend.mjs init.mjs'
}
export const files=Object.entries(allow).flatMap(([folder,names])=>names.split(' ').map(n=>posix.join(folder,n))).sort()
const allowed=new Set(files)
const skip=new Set(['.git','node_modules','dist','dist-demo','.build','coverage'])
const image=name=>/\.(?:jpg|webp)$/.test(name)
const publicHosts=new Set([
 '127.0.0.1','localhost','domus.test','www.gstatic.com','image.tmdb.org',
 'api.openai.com','api.anthropic.com','generativelanguage.googleapis.com',
 'invalid.example.org','controller.example.org','other.example.org','example.invalid'
])
function fail(reason,name,line){
 throw Error([reason,allowed.has(name)?name:'',line?'line '+line:''].filter(Boolean).join(' · '))
}
function inventory(folder=''){
 for(const entry of readdirSync(folder||'.',{withFileTypes:true})){
  const name=posix.join(folder,entry.name)
  if(entry.isSymbolicLink())fail('Unexpected link',name)
  if(!folder&&entry.isDirectory()&&skip.has(name))continue
  if(entry.isDirectory()&&Object.hasOwn(allow,name))inventory(name)
  else if(!entry.isFile()||!allowed.has(name))fail('Unreviewed file or directory')
 }
}
const rules=[
 ['network address',/(?<![\w.])(?!127\.0\.0\.1\b)(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)(?![\w.])/],
 ['hardware identifier',/(?:\b[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/i],
 ['email address',/[a-z0-9_.+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i],
 ['phone number',/(?<![\da-z.])1[3-9]\d{9}(?![\da-z])/i],
 ['device path',/(?:[a-z]:[\\/]|\\\\[^\\]+\\)(?:users|documents|program files|home|volume\d+)[\\/]|\/(?:Users|home|volume\d+|mnt|root)\/[\w-]+/i],
 ['private material',/-----BEGIN [A-Z ]*PRIVATE KEY|ssh-(?:rsa|ed25519) [A-Za-z0-9+/]{28,}/],
 ['access token',/\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?|xox[bap]-)[A-Za-z0-9_-]{18,}|\bAKIA[A-Z0-9]{16}\b/],
 ['credential literal',/\b(?:password|secret|access[_-]?token|api[_-]?key)['"]?\s*[:=]\s*['"][^'"\r\n]{6,}['"]/i],
 ['credentials in URL',/\bhttps?:\/\/[^\s/"']+@/i],
 ['inline payload',/data:[^;\s]{1,32};base64,[a-z0-9+/]{32,}/i]
]
function checkText(name,data){
 const text=new TextDecoder('utf-8',{fatal:true}).decode(data)
 if(text.includes('\0'))fail('Binary data in text file',name)
 for(const [i,line] of text.split('\n').entries()){
  for(const [id,re] of rules)if(re.test(line))fail(id,name,i+1)
  for(const [,host] of line.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+)/ig))
   if(!publicHosts.has(host.toLowerCase()))fail('Unreviewed URL',name,i+1)
 }
 if(!name.endsWith('.md'))return
 for(const [,link] of text.matchAll(/(?:\]\(|(?:src|srcset|href)=")([^\s")]+)/g)){
  if(/^http:\/\/127\.0\.0\.1:410[01]\/$/.test(link))continue
  if(name==='README.md'&&/^\.\.\/\.\.\/releases\/(?:tag\/v1\.0\.0|download\/v1\.0\.0\/(?:DOMUS\.mp4|DOMUS-Open-demo\.html))$/.test(link))continue
  if(!allowed.has(posix.join(posix.dirname(name),link.split('#')[0])))fail('Unresolved link',name)
 }
}
function checkImage(name,b){
 const bad=()=>fail('Invalid image or unexpected metadata',name)
 if(name.endsWith('.jpg')){
  if(b.readUInt16BE()!==0xffd8||b.readUInt16BE(b.length-2)!==0xffd9)bad()
  let p=2
  while(p<b.length-1){
   if(b[p]!==255)bad()
   const marker=b[p+1]
   if(marker===0xda)return
   if(marker===0xfe||marker>=0xe1&&marker<=0xef)bad()
   const size=b.readUInt16BE(p+2)
   if(size<2)bad()
   p+=2+size
  }
  bad()
 }else{
  if(b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WEBP'||b.readUInt32LE(4)!==b.length-8)bad()
  let p=12,frames=0
  while(p<b.length){
   const tag=b.toString('ascii',p,p+4),n=b.readUInt32LE(p+4)
   if(!['VP8X','ANIM','ANMF'].includes(tag))bad()
   if(tag==='ANMF')frames++
   p+=8+n+(n&1)
  }
  if(p!==b.length||frames<2)bad()
 }
}
function objects(mode){
 if(!existsSync('.git'))fail('Run the Git audit in the independent checkout')
 const args=mode==='--head'?['ls-tree','-rz','HEAD']:['ls-files','--stage','-z']
 const rows=execFileSync('git',args,{encoding:'utf8',windowsHide:true}).split('\0').filter(Boolean)
 const ids=new Map()
 for(const row of rows){
  const m=/^100644 (?:blob )?([0-9a-f]{40,64})(?: 0)?\t([^\t\n]+)$/.exec(row)
  if(!m||!allowed.has(m[2])||ids.has(m[2]))fail('Unexpected Git entry')
  ids.set(m[2],m[1])
 }
 if(ids.size!==files.length)fail('Git file count mismatch')
 return ids
}
export function check(mode){
 process.chdir(root)
 if(allowed.size!==files.length)fail('Duplicate release entry')
 inventory()
 const ids=['--head','--staged'].includes(mode)?objects(mode):null
 const pkg=JSON.parse(readFileSync('package.json','utf8'))
 if(pkg.author!=='guyi'||pkg.license!=='MIT'||!readFileSync('LICENSE','utf8').includes('Copyright (c) 2026 guyi'))fail('Project attribution')
 for(const file of files){
  const info=lstatSync(file)
  if(!info.isFile()||info.nlink!==1||info.size>5*1024*1024)fail('Unexpected file type or size',file)
  const data=readFileSync(file)
  if(image(file))checkImage(file,data)
  else checkText(file,data)
  if(ids){
   const clean=image(file)?data:Buffer.from(data.toString('utf8').replaceAll('\r\n','\n'))
   const id=ids.get(file),algorithm=id.length===64?'sha256':'sha1'
   const hash=createHash(algorithm).update('blob '+clean.length+'\0').update(clean).digest('hex')
   if(id!==hash)fail('Git object differs from checked file',file)
  }
 }
}
if(import.meta.main){
 const mode=process.argv[2]
 if(mode&& !['--list','--head','--staged'].includes(mode))throw Error('Unknown mode')
 check(mode)
 if(mode==='--list')console.log(files.join('\n'))
 else console.log('DOMUS Open · '+files.length+' files · '+files.filter(image).length+' images · '+(mode?.slice(2)||'source')+' checked')
}
