import {problem} from './files.mjs'

export const analysisVersion=2
export const needsIndex=x=>!x.vision||(x.analysisVersion||0)<analysisVersion||!!x.ocrError
const unique=values=>[...new Set(values)]
const formats=/^(?:JPEG|PNG|GIF|WEBP|BMP|HEIC|HEIF|横图|竖图|方图|亮调|暗调|黑白|暖色|冷色)$/
const previous=x=>x.autoTags||[...(x.subjects||[]),...(x.tags||[]).filter(t=>formats.test(t))]
function applyTags(x,tags){
 const selected=new Set(tags)
 x.tags=tags
 x.subjects=(x.subjects||[]).filter(t=>selected.has(t))
 x.objects=(x.objects||[]).filter(o=>selected.has(o.label))
}
export function editLabels(x,tags){
 if(!Array.isArray(tags)||tags.length>32||tags.some(t=>typeof t!=='string'||!t.trim()||t.trim().length>50||/[\x00-\x1f]/.test(t)))problem(400,'最多 32 个标签，每个不超过 50 个字')
 const names=unique(tags.map(t=>t.trim()))
 const automatic=previous(x)
 x.manualTags=names.filter(t=>!automatic.includes(t))
 x.excludedTags=unique([...(x.excludedTags||[]),...automatic]).filter(t=>!names.includes(t)).slice(-128)
 applyTags(x,names)
}
// Rebuild from the current record, not the pre-inference snapshot. Missing
// provenance on a legacy item means we preserve any possible manual edits.
export function mergeAnalysis(x,meta){
 const automatic=unique(meta.tags).slice(0,32)
 const manual=x.manualTags||(x.tags||[]).filter(t=>!previous(x).includes(t))
 const blocked=new Set(x.excludedTags||[])
 if(!x.autoTags&&x.vision&&x.tags)for(const t of previous(x))if(!x.tags.includes(t))blocked.add(t)
 const selected=unique([...manual,...automatic.filter(t=>!blocked.has(t))]).slice(0,32)
 const next={...meta,autoTags:automatic,manualTags:manual,excludedTags:[...blocked].slice(-128)}
 for(const key of ['taken','place'])if(x[key]!==undefined)delete next[key]
 if(x.ocrEdited||!x.analysisVersion&&x.ocr?.trim()||meta.ocrError&&x.ocr){
  delete next.ocr;delete next.ocrPartial;delete next.ocrBoxes
  if(!x.analysisVersion&&x.ocr?.trim())next.ocrEdited=true
 }
 if(!next.ocrBoxes)delete x.ocrBoxes
 for(const key of ['indexError','indexIssue','ocrError','visionError'])delete x[key]
 Object.assign(x,next)
 applyTags(x,selected)
}

// Fingerprints, muted suggestions and internal references never leave the server.
// OCR and coordinates are not exposed through another account's search results.
export function photoFields(x,uid){
 const {visualKey,pendingPhoto,manualTags,excludedTags,autoTags,priorThumb,...row}=x
 if(x.owner!==uid){
  for(const key of ['ocr','ocrBoxes','ocrPartial','ocrError','ocrEdited'])delete row[key]
  if(/^[-+]?\d+\.\d+,\s*[-+]?\d+\.\d+$/.test(row.place||''))delete row.place
 }
 return row
}
export function distance(a,b){
 if(!a||!b||a.id===b.id||a.space!==b.space||a.deleted||b.deleted||a.folder||b.folder)return Infinity
 if(a.hash&&a.hash===b.hash)return 0
 const x=a.visualKey,y=b.visualKey
 if(!/^[a-f0-9]{22}$/.test(x)||!/^[a-f0-9]{22}$/.test(y))return Infinity
 const ratio=a.width*b.height/(b.width*a.height)
 if(!(ratio>.8&&ratio<1.25))return Infinity
 let bits=0,colour=0
 for(let i=0;i<16;i++)bits+=[0,1,1,2,1,2,2,3,1,2,2,3,2,3,3,4][parseInt(x[i],16)^parseInt(y[i],16)]
 for(let i=16;i<22;i+=2)colour+=Math.abs(parseInt(x.slice(i,i+2),16)-parseInt(y.slice(i,i+2),16))
 return bits<=9&&colour<100?1+bits+colour/100:Infinity
}

const normalize=text=>String(text??'').normalize('NFKC').toLowerCase().trim()
const aliases={
 '人物':['有人','person','people'],'猫':['猫咪','小猫','猫猫','喵星人','cat'],'狗':['小狗','狗狗','汪星人','dog'],
 '自行车':['单车','脚踏车','bike','bicycle'],'汽车':['小轿车','小汽车','轿车','car'],'食物':['美食','餐点','food'],
 '风景':['自然风光','景色','风光','山水','landscape'],'雪山':['山峰','山脉'],'海边':['海滩','沙滩','海岸','海景'],
 '黑白':['黑白照'],'森林':['树林','林子','树林里','林间','山林','forest'],'小镇':['村镇','城镇'],'日落':['落日','夕阳','晚霞'],'花卉':['花朵','鲜花'],'山峦':['群山','山脉'],'大海':['海洋','海景'],'雾林':['云雾','薄雾'],'街景':['街道','街头'],'建筑':['房屋','房子'],'合影':['合照'],'手机':['智能手机'],'花':['花朵','鲜花'],'火车':['列车'],'宠物':['萌宠'],'飞机':['航班'],
 '横图':['横向','横版'],'竖图':['竖向','竖版'],'亮调':['明亮'],'暗调':['暗色']
}
function dayAt(date,offset=0){
 const d=new Date(date)
 d.setDate(d.getDate()+offset)
 return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}
const seasons={春天:[3,4,5],夏天:[6,7,8],秋天:[9,10,11],冬天:[12,1,2]}
export function photoQuery(input,uid,now=new Date()){
 const clean=normalize(input).replace(/^(?:请)?(?:帮我|给我)?(?:我想看|找出|找一找|找找|找一下|搜一下|查找|搜索|找|查看|查询|看看|列出|显示|打开|搜)?(?:我的|所有|全部)?/,'')
  .replace(/^(?:相册|照片|图片)(?:中|里|上)?(?:的)?/,'').replace(/(?:的)?(?:照片|图片|相片|相册|相片里)(?:有哪些)?[?？。!]*$/,'')
  .replace(/[“”「」《》"]/g,'').trim()
 const date=[]
 const marker=clean.match(/(?:上面|上|图中)?(?:写着|写有|印着|文字包含|图中文字|文字[:：])/)
 const literal=marker?clean.slice(marker.index+marker[0].length).trim().split(/\s+/).filter(Boolean):[]
 const conditions=marker?clean.slice(0,marker.index):clean
 const words=conditions.replace(/(今天|昨天|前天|今年|去年|前年|本月|上个月|上月|春天|夏天|秋天|冬天)|((?:19|20)\d\d)年|(?:^|(?<=年)|(?<=月)|(?<=\s))(1[0-2]|0?[1-9])月|(?:^|(?<=月)|(?<=\s))(3[01]|[12]\d|0?[1-9])日/g,(_,name,year,month,day)=>{
  const y=now.getFullYear()
  if(year)date.push(d=>d.startsWith(year+'-'))
  else if(month)date.push(d=>Number(d.slice(5,7))===Number(month))
  else if(day)date.push(d=>Number(d.slice(8,10))===Number(day))
  else if(seasons[name])date.push(d=>seasons[name].includes(Number(d.slice(5,7))))
  else if(name.endsWith('年')){
   const prefix=String(y-['今年','去年','前年'].indexOf(name))+'-'
   date.push(d=>d.startsWith(prefix))
  }else{
   const target=name.endsWith('月')?dayAt(new Date(y,now.getMonth()-(name==='本月'?0:1),1)).slice(0,7):dayAt(now,-['今天','昨天','前天'].indexOf(name))
   date.push(d=>d.startsWith(target))
  }
  return ' '
 })
 const hasText=!!marker||/有文字|带文字|带字|有字/.test(words)
 const favorite=/收藏/.test(words)
 const tokens=words.replace(/(?:带?有文字|带文字|带字|有字|已?收藏|拍摄于|我?拍摄的|我?拍的|我?上传的|最近|最新)/g,' ')
  .replace(/(?:^|\s)(?:在|我上传|我最近|我的)\s*/g,' ').split(/[\s,、]+|的|和|以及/).map(t=>t.replace(/^(?:含有|包含|有|在)(?=\S)/,'')).filter(Boolean)
 return x=>{
  if(favorite&&!x.favorites?.includes(uid))return false
  if(date.length){
   const day=x.taken?.slice(0,10)||dayAt(x.date)
   if(!date.every(test=>test(day)))return false
  }
  const row=photoFields(x,uid)
  if(hasText&&!row.ocr?.trim())return false
  if(literal.length){
   const ocr=normalize(row.ocr).replace(/\s+/g,'')
   if(!literal.every(t=>ocr.includes(t)))return false
  }
  const tags=row.tags||[]
  const fields=[row.name,row.place,row.taken||row.date,row.ocr,...tags,...tags.flatMap(t=>aliases[t]||[])]
  const values=fields.filter(Boolean).map(t=>normalize(t).replace(/\s+/g,''))
  return tokens.every(word=>values.some(v=>v.includes(word)))
 }
}
