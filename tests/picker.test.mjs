import test from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {useDomusNodeDelay} from '../.build/NodeDelay.js'
const group={name:'示例',revision:'fixture',delayReady:true,nodes:[
 {name:'说明',testable:false},{name:'节点 1',testable:true,time:1,delay:22},
 {name:'节点 2',testable:true,delay:null,status:'timeout'},{name:'节点 3',testable:true,delay:null,status:'failed'}
]}
function Panel({data=group,query='',busy=false}){
 const visible=data.nodes.filter(n=>n.name.includes(query))
 const view=useDomusNodeDelay({React,api:()=>assert.fail('不得自动发起测速'),formatTime:String},data,visible,query,busy)
 return React.createElement('div',null,view.control,view.status,...visible.map(view.cell))
}
const render=props=>renderToStaticMarkup(React.createElement(Panel,props))
test('初次渲染只显示历史结果，说明行不触发测速',()=>{
 const dom=render({})
 assert.match(dom,/全部测速，3 个节点/)
 assert.doesNotMatch(dom,/测速 说明/)
 assert.match(dom,/22 ms/)
 assert.match(dom,/超时/)
 assert.match(dom,/失败/)
 assert.match(dom,/aria-live="polite"/)
 assert.equal((dom.match(/class="nodeTestOne"/g)||[]).length,3)
})
test('筛选、无匹配、只读、旧采集器与切换期间的状态',()=>{
 assert.match(render({query:'节点 1'}),/筛选测速，1 个节点/)
 assert.match(render({query:'不存在'}),/disabled="".*筛选测速，0 个节点/)
 assert.match(render({data:{...group,delayReady:false}}),/当前采集器未接入节点测速/)
 assert.match(render({data:{...group,delayReady:undefined}}),/请先更新节点测速服务/)
 assert.match(render({data:{...group,nodes:[group.nodes[0]]}}),/本组没有获准测速的节点/)
 assert.equal((render({busy:true}).match(/disabled=""/g)||[]).length,4)
})
