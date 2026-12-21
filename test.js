const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const helper = require('node-red-node-test-helper')
helper.init(require.resolve('node-red'))

test('实时遥测与设备选择', { timeout: 10000 }, async t => {
  const calls = []
  const api = http.createServer((req,res)=>{
    calls.push([req.method, req.url, req.headers['x-api-key']])
    if(req.url.endsWith('/bad')) return res.writeHead(401).end('secret')
    if(req.url.endsWith('/notification-policies')) return res.end(JSON.stringify({code:200,data:[{id:'g',name:'运维',private:true}]}))
    const data = req.url.endsWith('/list') ? [{id:'d1',name:'测试',extra:true}] : [{value:0}]
    res.end(JSON.stringify({code:200,data}))
  })
  await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve))
  t.after(()=>api.close())
  await new Promise(resolve=>helper.startServer(resolve))
  t.after(async ()=>{
    await helper.unload()
    await new Promise(resolve=>helper.stopServer(resolve))
  })
  const flow = [
    {id:'s',type:'thingspanel-server',url:'http://127.0.0.1:'+api.address().port},
    {id:'n',type:'thingspanel-current',server:'s',wires:[['out']]},
    {id:'out',type:'helper'}
  ]
  await helper.load(require('./thingspanel'),flow,{s:{key:'secret'}})
  const n=helper.getNode('n')
  const result=new Promise(resolve=>helper.getNode('out').once('input',resolve))
  n.receive({deviceId:'d1'})
  const msg=await result
  assert.deepEqual(msg.payload,[{value:0}])
  assert.ok(!JSON.stringify(msg).includes('secret'))
  await helper.request().get('/thingspanel/devices/s').expect(200,[{id:'d1',name:'测试'}])
  await helper.request().get('/thingspanel/notification-policies/s').expect(200,[{id:'g',name:'运维'}])
  await helper.request().get('/thingspanel/notification-policies/n').expect(404)
  assert.deepEqual(calls,[
    ['GET','/api/v1/telemetry/datas/current/d1','secret'],
    ['GET','/api/v1/device/tenant/list','secret'],
    ['GET','/api/v1/applications/node-red/notification-policies','secret']
  ])
  await assert.rejects(helper.getNode('s').read('telemetry/datas/current/bad'),{message:'平台 HTTP 401'})
})

test('托管平台连接和实时上报', {timeout:10000}, async t=>{
  const {WebSocketServer}=require('ws')
  const api=http.createServer((req,res)=>{
    assert.equal(req.headers['x-api-key'],'managed-fixture')
    res.end(JSON.stringify({code:200,data:[]}))
  })
  const ws=new WebSocketServer({server:api,path:'/api/v1/telemetry/datas/current/ws'})
  let peer
  ws.on('connection',client=>{
    peer=client
    client.once('message',frame=>{
      assert.deepEqual(JSON.parse(frame),{device_id:'d1','x-api-key':'managed-fixture'})
      client.once('message',data=>{
        assert.equal(data.toString(),'ping')
        client.send('pong')
        client.send(JSON.stringify({temp:22}))
      })
    })
  })
  await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve))
  t.after(()=>{peer?.terminate();ws.close();api.close()})
  process.env.TP_PLATFORM_URL='http://127.0.0.1:'+api.address().port
  const fs = require('node:fs')
  const keyFile = require('node:path').join(require('node:os').tmpdir(), 'tp-test-' + require('node:crypto').randomUUID())
  fs.writeFileSync(keyFile, 'managed-fixture\n', {flag:'wx',mode:0o600})
  t.after(()=>fs.unlinkSync(keyFile))
  process.env.TP_API_KEY_FILE=keyFile
  await new Promise(resolve=>helper.startServer(resolve))
  t.after(async ()=>{
    await helper.unload()
    await new Promise(resolve=>helper.stopServer(resolve))
  })
  await helper.load(require('./thingspanel'),[
    {id:'s',type:'thingspanel-server',url:'managed'},
    {id:'n',type:'thingspanel-live',server:'s',device:'d1',wires:[['out']]},
    {id:'out',type:'helper'}
  ])
  const result=new Promise(resolve=>helper.getNode('out').once('input',resolve))
  assert.deepEqual(await helper.getNode('s').read('device/tenant/list'),[])
  const server=helper.getNode('s')
  const command={method:'POST',body:{device_id:'d1',identify:'test'}}
  process.env.TP_CONTROL_DEVICES='d2'
  await assert.rejects(server.read('command/datas/pub',command),{code:'CONTROL_BLOCKED'})
  await assert.rejects(server.read('another/path',command),/不支持/)
  process.env.TP_CONTROL_DEVICES='d1'
  await server.read('command/datas/pub',command)
  process.env.TP_PROPERTY_DEVICES='d2'
  await assert.rejects(server.read('attribute/datas/pub',command),{code:'CONTROL_BLOCKED'})
  process.env.TP_PROPERTY_DEVICES='d1'
  await server.read('attribute/datas/pub',command)
  const msg=await result
  assert.deepEqual(msg.payload,{temp:22})
  assert.equal(msg.deviceId,'d1')
})
