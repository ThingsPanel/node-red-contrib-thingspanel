'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {EventEmitter} = require('node:events')
function fixture(settings={},statuses=[]) {
  const calls=[]
  let Control
  require('./control')({nodes:{
    registerType(name,C){assert.equal(name,'thingspanel-control');Control=C},
    createNode(node){node.on=new EventEmitter().on.bind(node);node.status=()=>{}},
    getNode(){return {type:'thingspanel-server',read:async(path,opts)=>{
      calls.push([path,opts])
      if(statuses[0]==='network') throw Error('private')
      if(opts) return {status:'accepted',message_id:'m1'}
      const status=statuses.shift()
      return typeof status==='object'? status : {message_id:'m1',status}
    }}}
  }})
  const node=new Control({server:'s',device:'test-device',identify:'test',authorized:true,...settings})
  return {calls,run:async(payload)=>{
    let outputs,done=0
    await node._events.input({payload,deviceId:'ignored'},out=>{outputs=out},()=>done++)
    assert.equal(done,1)
    assert.equal(outputs.filter(Boolean).length,1)
    return outputs
  }}
}
test('授权必须为布尔真，非法参数不会发出请求',async()=>{
  for(const authorized of [false,'true',undefined]){
    const f=fixture({authorized})
    assert.equal((await f.run())[1].payload.status,'blocked')
    assert.equal(f.calls.length,0)
  }
  const f=fixture()
  assert.equal((await f.run(NaN))[1].payload.status,'invalid_params')
  assert.equal(f.calls.length,0)
})
test('平台发布不算成功，只查询回执且固定设备',async()=>{
  const f=fixture({},['published','device_succeeded'])
  assert.equal((await f.run({v:0}))[0].payload.message_id,'m1')
  assert.deepEqual(f.calls,[
    ['command/datas/pub',{method:'POST',body:{device_id:'test-device',identify:'test',value:'{"v":0}'}}],
    ['command/datas/status/m1',undefined],['command/datas/status/m1',undefined]
  ])
})
test('拒绝、超时、错误关联、网络中断均不会重发',async()=>{
  for(const [status,index] of [['device_reported_failure',1],['device_failed',1],['device_reported_success',0],
    ['timeout',2],['failed',2],['network',2],[{message_id:'other',status:'device_succeeded'},2]]){
    const f=fixture({},[status])
    const output=await f.run()
    assert.ok(output[index])
    assert.equal(f.calls.filter(([,opts])=>opts).length,1)
    assert.ok(!JSON.stringify(output).includes('private'))
  }
})
