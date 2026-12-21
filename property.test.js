const test = require('node:test')
const assert = require('node:assert/strict')
const {EventEmitter} = require('node:events')
const write = {mode:'write',device:'dev1',key:'switch',authorized:true}

async function run(config,msg,result,visible=true) {
  const calls=[]
  let Handler,output,done=0
  const events=new EventEmitter()
  require('./property')({nodes:{
    registerType(name,handler){assert.equal(name,'thingspanel-property');Handler=handler},
    createNode(node){node.on=events.on.bind(events);node.status=()=>{}},
    getNode(){return {type:'thingspanel-server',read:async(path,options)=>{
      calls.push([path,options])
      if (path==='device/tenant/list') return visible ? [{id:'dev1'}] : []
      if(result instanceof Error) throw result
      return result
    }}}
  }})
  new Handler(config)
  await events.listeners('input')[0](msg,data=>{output=data},()=>done++)
  assert.equal(done,1)
  assert.equal(output.filter(Boolean).length,1)
  return {output,calls}
}
test('只读默认行为，消息无法覆盖操作和属性，空列表与 false 保留',async()=>{
  const row={device_id:'dev1',key:'switch',value:false}
  const msg={deviceId:'dev1',mode:'write',payload:true}
  const r=await run({key:'switch'},msg,[row,{...row,key:'other'}])
  assert.deepEqual(r.output[0].payload,[row])
  assert.deepEqual(r.calls[1],['attribute/datas/dev1',undefined])
  assert.deepEqual((await run({},msg,null)).output[0].payload,[])
})
test('写入须显式授权且固定设备和属性，仅限已激活设备',async()=>{
  for (const override of [{authorized:'true'},{device:''},{key:''},{mode:'typo'}]) {
    const r=await run({...write,...override},{deviceId:'dev1',payload:1})
    assert.ok(r.output[2])
    assert.equal(r.calls.length,0)
  }
  assert.equal((await run(write,{payload:0},null,false)).calls.length,1)
  assert.equal((await run(write,{payload:{other:true}})).calls.length,0)
})
test('写入只表示受理，网络中断不重发',async()=>{
  const msg={deviceId:'other',payload:false}
  const r=await run(write,msg)
  assert.deepEqual(r.calls[1],['attribute/datas/pub',{method:'POST',body:{device_id:'dev1',value:'{"switch":false}'}}])
  assert.equal(r.output[1].payload.status,'accepted')
  const failure=await run(write,msg,Error('secret'))
  assert.equal(failure.calls.length,2)
  assert.equal(failure.output[2].payload.status,'unknown')
  assert.ok(!JSON.stringify(failure.output).includes('secret'))
})
