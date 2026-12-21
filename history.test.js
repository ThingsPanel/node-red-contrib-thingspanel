'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')

function query(config, msg, read) {
  let input
  require('./history')({nodes:{
    registerType(name, Node) {
      assert.equal(name,'thingspanel-history')
      new Node({server:'s',...config})
    },
    createNode(node) {
      node.status = () => {}
      node.on = (_, listener) => { input = listener }
    },
    getNode: () => ({type:'thingspanel-server',read})
  }})
  return new Promise((resolve,reject) => input(msg,resolve,error=>{if (error) reject(error)}))
}

test('历史查询保留零值、布尔值、总数，并限制条数', async () => {
  const msg = await query({device:'d1',key:'a&b',limit:'2'}, {startTime:100,endTime:200}, async path => {
    assert.equal(path,'telemetry/datas/history/page?device_id=d1&key=a%26b&start_time=100&end_time=200&page=1&page_size=2')
    return {list:[{value:0},{value:false},{value:3}],total:3}
  })
  assert.deepEqual(msg.payload,[{value:0},{value:false}])
  assert.equal(msg.total,3)
})

test('消息指定设备与字段，按最近分钟查询空结果', async () => {
  const msg = await query({minutes:'2'}, {deviceId:'d2',key:'t',endTime:180000}, async path => {
    assert.match(path,/device_id=d2&key=t&start_time=60000&end_time=180000/)
    return {list:null,total:0}
  })
  assert.deepEqual(msg.payload,[])
})

test('无效参数不会访问平台，平台错误传到 Catch', async () => {
  const config = {device:'d',key:'t'}
  for (const bad of [{limit:0},{limit:1001},{device:'../'},{key:''},{minutes:-2}]) {
    await assert.rejects(query({...config,...bad},{},()=>assert.fail()),/条数|设备|字段|时间范围/)
  }
  await assert.rejects(query(config,{startTime:200,endTime:100}),/时间范围/)
  await assert.rejects(query(config,{},()=>{throw Error('平台 HTTP 403')}),/403/)
})
