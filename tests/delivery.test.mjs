import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {renderDemo} from '../tools/demo.mjs'
import {controllerOrigin} from '../backend/node-delay.mjs'
import {targetAddress,powerSensors} from '../backend/probe.mjs'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')

test('离线演示只有内联资源，十张风景全部来自内置素材',async()=>{
 const html=await renderDemo()
 assert.match(html,/default-src 'none'; connect-src 'none'; img-src data:/)
 assert.match(html,/name="author" content="guyi"/)
 assert.match(html,/Copyright \(c\) 2026 guyi/)
 assert.match(html,/id="third-party-notices"/)
 assert.doesNotMatch(html,/<(?:script|img|link|iframe|source)\b[^>]*\s(?:src|href)\s*=|sourceMappingURL\s*=|\/assets\/[\w-]+\.(?:css|js|jpg)/i)
 const inlined=new Set([...html.matchAll(/data:image\/jpeg;base64,([a-z0-9+/=]+)/ig)].map(m=>sha(Buffer.from(m[1],'base64'))))
 const folder=join('src','scenes')
 const photos=await readdir(folder)
 assert.equal(photos.length,10)
 assert.equal(inlined.size,photos.length)
 for(const file of photos)assert.ok(inlined.has(sha(await readFile(join(folder,file)))),file)
})

test('缺省不预填外部家庭服务，文档中的传感器与地址格式可用',()=>{
 for(const name of ['mp','emby','ha'])assert.equal(targetAddress(name,{}),'')
 assert.deepEqual(powerSensors({}),[])
 const sensors=[{entity:'sensor.example_power',name:'示例功率',scope:'device'}]
 assert.deepEqual(powerSensors({DOMUS_OPEN_HA_SENSORS:JSON.stringify(sensors)}),sensors)
 assert.deepEqual(powerSensors({DOMUS_OPEN_HA_SENSORS:JSON.stringify([...sensors,...sensors])}),[])
 assert.equal(controllerOrigin('https://controller.example.org').origin,'https://controller.example.org')
})
