const test = require('node:test')
const assert = require('node:assert/strict')
const {EventEmitter} = require('node:events')

async function run(msg, result, config={}) {
  const calls=[]
  let Handler,output,done=0
  const events=new EventEmitter()
  require('./notification')({nodes:{
    registerType(name,handler){assert.equal(name,'thingspanel-notification');Handler=handler},
    createNode(node){node.on=events.on.bind(events);node.status=()=>{}},
    getNode(){return {type:'thingspanel-server',read:async(path,options)=>{
      calls.push([path,options])
      if(result instanceof Error) throw result
      return result
    }}}
  }})
  new Handler({groupId:'local',subject:'温度',...config})
  await events.listeners('input')[0](msg,data=>{output=data},()=>done++)
  assert.equal(done,1)
  assert.equal(output.filter(Boolean).length,1)
  return {calls,output}
}

const msg={payload:'36°C',_msgid:'123',groupId:'other',subject:'other'}
test('notification fixes group and subject; accepts only correlated receipt', async()=>{
  const result={status:'accepted',eventId:'123'}
  const {calls,output}=await run(msg,result)
  assert.deepEqual(calls,[['applications/node-red/notifications',{method:'POST',body:{
    groupId:'local',subject:'温度',text:'36°C',eventId:'123'
  }}]])
  assert.deepEqual(output[0].payload,result)
})
test('notification does not retry ambiguous submissions',async()=>{
  for(const result of [new Error('private'),null,{status:'accepted',eventId:'other'},{status:'sent',eventId:'123'}]){
    const {calls,output}=await run(msg,result)
    assert.equal(calls.length,1)
    assert.deepEqual(output[1].payload,{status:'unknown',eventId:'123'})
  }
})
test('notification rejects invalid text, event ID and configuration before submission',async()=>{
  for(const [input,config] of [[{}],[{payload:{}}],[{...msg,payload:' '}],[{...msg,payload:'文'.repeat(2001)}],
    [{...msg,_msgid:'x'.repeat(129)}],[msg,{groupId:'a'.repeat(129)}],[msg,{subject:'题'.repeat(121)}]]){
    const {calls,output}=await run(input,null,config)
    assert.equal(calls.length,0)
    assert.equal(output[1].payload.status,'invalid_input')
  }
})
