import {sample} from './sample'

export const demo=import.meta.env.MODE==='demo'
let subject=''
export function bindSession(id?:string){subject=id||''}

export async function api(path:string,init:RequestInit={}):Promise<Response>{
 if(demo)return sample(path,init)
 if(!/^[a-z][\w/-]*(?:\?[^#]*)?$/.test(path))throw Error('接口路径不符合要求')
 const headers=new Headers(init.headers)
 headers.set('X-Domus-Open','1')
 if(subject)headers.set('X-Domus-Open-User',subject)
 const response=await fetch('/api/'+path,{...init,headers,credentials:'same-origin',redirect:'error',cache:'no-store'})
 if(response.status===401&&path!=='login'){
  bindSession()
  window.dispatchEvent(new Event('expired'))
 }
 if(!response.ok)throw Error((await response.json().catch(()=>null))?.error||'请求失败，请重试')
 return response
}
export async function postJSON<T=any>(path:string,body:unknown):Promise<T>{
 return (await api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json()
}
