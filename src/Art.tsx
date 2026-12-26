import {useId} from 'react'

export function Mark(){
 return <svg className="mark" viewBox="0 0 40 40" aria-hidden="true">
  <path fill="currentColor" d="M4 14 16 4q4-3 8 0l12 10q2 2 2 6v12q0 5-5 5H7q-5 0-5-5V20q0-4 2-6Z"/>
  <path fill="none" stroke="var(--paper)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" d="M10 29V16l10 8 10-8v13"/>
 </svg>
}

const palettes=[
 ['#f0ad7c','#ffdfa3','#fff2b4','#c17c5b','#975741','#572e34','#e99961'],
 ['#8bcfd0','#f9e4bb','#fff2c1','#7aaba5','#347778','#163e43','#5cacb3'],
 ['#8eaeca','#f0e8d8','#ffdd83','#718694','#365469','#142d3d','#57778d'],
 ['#709bab','#e7e9d6','#f9d392','#9ebdb0','#659986','#254a44','#4d928f'],
 ['#d7afbd','#f8e2ce','#fdefab','#ac8096','#794469','#402745','#b67596'],
 ['#293f67','#ffb079','#ffedbf','#816279','#333e68','#1e2946','#4d6090'],
 ['#c8d889','#ffe295','#fff3c6','#b19e48','#777434','#374426','#ba9e45'],
 ['#a9d8c7','#fdf0c8','#fff6c8','#8fb59d','#41776c','#173c34','#6faca2']
]
// Layered landscapes use only vector shapes. There are no image requests or embedded photographs.
export function Landscape({index=1,wide=false,label='' }:{index?:number,wide?:boolean,label?:string}){
 const id='v'+useId().replace(/[^a-z0-9]/gi,'')
 const [sky,haze,sun,far,mid,near,water]=palettes[index%palettes.length]
 const n=index+1
 const sx=wide?386:108+(n*73)%286, sy=wide?98:64+(n*13)%48
 const noise=(i:number)=>.5+.5*Math.sin(i*71.1+n*14.9)*Math.cos(i*1.61+n*11.1)
 const hill=(y:number,amp:number,w:number,s:number)=>{
  const outline=Array.from({length:61},(_,i)=>[i*8,y-amp*(.41*Math.sin(i/w+s)+.24*Math.cos(i/(w*.4)+n)+.35*noise(i+s))])
  return 'M0 300L'+outline.map(p=>p.join(' ')).join('L')+'V300Z'
 }
 const sea=n%3!==0||wide
 return <svg className="scenery" viewBox="0 0 480 300" role={label?'img':undefined} aria-label={label||undefined} aria-hidden={!label||undefined} preserveAspectRatio="xMidYMid slice">
  <defs>
   <linearGradient id={id+'s'} x2="0" y2="1"><stop stopColor={sky}/><stop offset=".6" stopColor={haze}/></linearGradient>
   <linearGradient id={id+'w'} x2=".08" y2="1"><stop stopColor={haze}/><stop offset=".42" stopColor={water}/><stop offset="1" stopColor={mid}/></linearGradient>
   <linearGradient id={id+'g'} x2="1" y2=".5"><stop stopColor={mid}/><stop offset="1" stopColor={near}/></linearGradient>
  </defs>
  <rect width="480" height="300" fill={'url(#'+id+'s)'}/>
  <circle cx={sx} cy={sy} r="54" fill={sun} opacity=".13"/><circle cx={sx} cy={sy} r="36" fill={sun}/>
  {Array.from({length:6},(_,i)=><path key={i} transform={'translate('+((63*n+i*91)%458-35)+' '+(23+(i*13*n)%73)+')'} d="M0 0q26-2 37-8T66-6Q75-3 123 0Z" fill={haze} opacity=".5"/>)}
  <path d={hill(131,70,5,n*18)} fill={far} opacity=".63"/>
  <path d={hill(155,56,7,4+n)} fill={far}/>
  <path d={hill(167,34,10,21-n)} fill={mid}/>
  {sea?<><rect y="169" width="480" height="131" fill={'url(#'+id+'w)'}/>
   {Array.from({length:66},(_,i)=><rect key={i} x={i<24?sx-46+noise(i)*63:noise(i)*500} y={170+(i*7)%111} width={5+25*noise(i+3)} height={1+i%2} rx="1" fill={i%5===0?near:sun} opacity={i<24?.4:.22}/>)}
   <g transform={'translate('+(wide?315:125+n*47%235)+' 207)'}><path d="M-22 0h41l-8 6h-26Z" fill={near}/><path fill={sun} d="M-1-43v39h-19ZM2-36v32h15Z"/></g>
  </>:<><path d="M0 147Q180 161 480 246V300H0Z" fill={mid}/><path d="M415 183Q175 187 293 214T186 300H78Q343 234 251 219T415 183Z" fill={haze}/></>}
  <path fill={mid} opacity=".94" d="M0 155Q53 158 97 193L197 218 0 226ZM480 185Q440 193 416 215L345 238 480 236Z"/>
  <path fill={'url(#'+id+'g)'} d={'M0 '+(207-n%6*6)+'Q65 227 146 260T480 229V300H0Z'}/>
  {[0,1].map(side=><g key={side} transform={side?'translate(480) scale(-1 1)':''}>
   {Array.from({length:20},(_,i)=>{
    const h=22+noise(i+side*5)*75*(1-i/23)
    return <path key={i} transform={'translate('+i*6+' '+(226+2.2*i)+') scale('+h/95+')'} d="M-3 6v-20l-23 1 13-28-7 2 13-25-6 2L0-97l13 35-5-2 13 25-7-2L26-13 3-14V6Z" fill={near} opacity={.7+(i%3)*.14}/>
   })}
  </g>)}
  <path fill={near} d="M0 218Q135 279 251 276T480 210V300H0Z"/>
  {[0,1,2].map(i=><path key={i} d="M0 0Q5-1 9 4 14-2 20-1" fill="none" stroke={near} strokeWidth="1.7" transform={'translate('+(sx+(sx>260?-96:65)+i*18)+' '+(sy+Math.abs(i-1)*8-20)+') scale('+(1-i*.16)+')'}/>)}
 </svg>
}
