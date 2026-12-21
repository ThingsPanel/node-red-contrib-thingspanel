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

test('notification includes only the correlated notification ID, never raw service details',async()=>{
  const {output}=await run(msg,{status:'accepted',eventId:'123',notificationId:'n-1',message:'private'})
  assert.deepEqual(output[0].payload,{status:'accepted',eventId:'123',notificationId:'n-1'})
  const mismatch=await run(msg,{status:'accepted',eventId:'other',notificationId:'n-2'})
  assert.deepEqual(mismatch.output[1].payload,{status:'unknown',eventId:'123'})
})

test('server and notification node preserve safe error categories without retrying',async t=>{
  const types={}
  const events=new EventEmitter()
  let server, label, outcome
  const RED={
    nodes:{
      registerType(name,fn){types[name]=fn},
      createNode(node){
        node.on=events.on.bind(events)
        node.status=state=>{label=state.text}
        node.credentials={key:'private'}
      },
      getNode(){return server}
    },
    httpAdmin:{get(){}},auth:{needsPermission(){}}
  }
  require('./thingspanel')(RED)
  require('./notification')(RED)
  server=new types['thingspanel-server']({url:'http://localhost'})
  server.type='thingspanel-server'
  new types['thingspanel-notification']({server:'s',groupId:'local',subject:'温度'})
  const request=t.mock.method(globalThis,'fetch',async()=>outcome())
  const check=async (expected,respond)=>{
    outcome=respond
    const before=request.mock.callCount()
    const sent=[]
    let done=0
    await events.listeners('input')[0](msg,row=>sent.push(row),()=>done++)
    assert.equal(request.mock.callCount(),before+1)
    assert.equal(done,1)
    assert.equal(sent.length,1)
    assert.equal(sent[0][0],null)
    assert.deepEqual(sent[0][1].payload,{status:expected,eventId:'123'})
    assert.doesNotMatch(JSON.stringify([sent,label]),/private/)
    assert.match(label,/[一-龥]/)
  }
  for (const [code,status] of [[400,'invalid_input'],[403,'forbidden'],[409,'conflict'],
    [422,'rejected'],[503,'unavailable'],[502,'unknown'],[500,'unknown']]) {
    await check(status,()=>new Response('private',{status:code}))
    await check(status,()=>Response.json({code,message:'private',data:{status:'accepted',eventId:'123'}}))
  }
  await check('timeout',()=>{throw new DOMException('private','TimeoutError')})
  await check('unknown',()=>{throw Error('private')})
})
