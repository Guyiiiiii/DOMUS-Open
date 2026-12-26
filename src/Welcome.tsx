import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,FolderOpen,ImagePlus,Play,Activity} from 'lucide-react'
import {demo} from './client'
import {covers} from './scenes'

function wordDate(){
 const d=demo?new Date(2000,5,18):new Date()
 return [d.getMonth()+1+'月'+d.getDate()+'日','星期'+'日一二三四五六'[d.getDay()]]
}
function Nameplate(){
 return <h1 className="coverBrand" aria-label="DOMUS">
  <svg role="img" aria-label="DOMUS" viewBox="0 0 498 104" fill="none" stroke="currentColor">
   <path d="M6 7H33C91 7 91 97 33 97H6Z"/>
   <ellipse cx="141" cy="52" rx="43" ry="46"/>
   <path d="M216 101V7H218L257 63L297 7H299V101M334 3V65C334 109 401 109 401 65V3M489 21C478 1 436 1 435 27C434 57 494 42 493 75C492 102 446 107 432 79"/>
  </svg>
 </h1>
}
export function Welcome(){
 const [[date,day],clock]=useState(wordDate)
 const [[index,prior],choose]=useState([0,-1])
 const touch=useRef<[number,number]|null>(null)
 const shift=(step:number)=>choose(([i])=>[(i+step+covers.length)%covers.length,i])
 useEffect(()=>{
  const onKey=(e:KeyboardEvent)=>{
   if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||e.defaultPrevented)return
   if(e.key==='ArrowLeft'||e.key==='ArrowRight')shift(e.key==='ArrowLeft'?-1:1)
  }
  window.addEventListener('keydown',onKey)
  const id=demo?undefined:setInterval(()=>clock(wordDate()),60000)
  return ()=>{window.removeEventListener('keydown',onKey);clearInterval(id)}
 },[])
 const cover=covers[index]
 return <div className="welcomeCover" onTouchStart={e=>{
  const t=e.touches[0]
  touch.current=e.touches.length===1?[t.clientX,t.clientY]:null
 }} onTouchCancel={()=>{touch.current=null}} onTouchEnd={e=>{
  const point=touch.current,t=e.changedTouches[0]
  touch.current=null
  if(!point||!t)return
  const dx=t.clientX-point[0],dy=t.clientY-point[1]
  if(Math.abs(dx)>58&&Math.abs(dx)>Math.abs(dy)*1.65)shift(dx>0?-1:1)
 }}>
  <div className="panorama" aria-hidden="true">
   {prior>=0&&<img className="coverPrior" alt="" src={covers[prior].src}/>}
   <img className="coverFrame" key={index} alt="" src={cover.src}/>
  </div>
  <div className="coverCenter">
   <div className="dateLine">{date}<i/>{day}<b/>{demo?'演示空间':'本地空间'}</div>
   <Nameplate/>
   <nav className="coverLinks" aria-label="快捷入口">
    <a href="#/files"><FolderOpen/>浏览文件</a>
    <a href="#/photos"><ImagePlus/>{demo?'浏览相册':'上传照片'}</a>
    {demo?<a href="#/network"><Activity/>节点测速</a>:<a href="#/media"><Play/>看电影</a>}
   </nav>
  </div>
  <div className="coverFoot">
   <div aria-live="polite" aria-atomic="true"><span>{cover.title}</span><i/>{String(index+1).padStart(2,'0')} / {String(covers.length).padStart(2,'0')}</div>
   <div className="coverArrows">
    <button aria-label="上一张封面" onClick={()=>shift(-1)}><ArrowLeft/></button>
    <button aria-label="下一张封面" onClick={()=>shift(1)}><ArrowRight/></button>
   </div>
  </div>
 </div>
}
