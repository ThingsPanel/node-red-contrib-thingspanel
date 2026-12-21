'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {EventEmitter} = require('node:events')

function fixture(t, read) {
  let Alarm, next
  const output = [], warnings = []
  t.mock.method(global, 'setTimeout', fn => { next = fn })
  require('./alarm')({nodes:{
    registerType(type, ctor) { assert.equal(type, 'thingspanel-alarm'); Alarm = ctor },
    getNode: () => ({read}),
    createNode(node) {
      const events = new EventEmitter()
      Object.assign(node, {on:events.on.bind(events), close:()=>events.emit('close'),
        status(){}, send:m=>output.push(m), warn:m=>warnings.push(m)})
    }
  }})
  const node = new Alarm({interval:5, device:'a&b'})
  return {node, output, warnings, tick:()=>next()}
}
const row = (id, status='H', time=id) => ({id:String(id), alarm_status:status,
  create_at:new Date(time * 1000).toISOString()})

test('baseline, transient failure, chronological events, ties and duplicate IDs', async t => {
  let data = [row(1)]
  let path
  const f = fixture(t, async p => {
    path = p
    if (!data) throw Error('offline')
    return {list:data, total:data.length}
  })
  await Promise.resolve()
  assert.equal(path, 'alarm/info/history?page=1&page_size=50&device_id=a%26b')
  assert.deepEqual(f.output, [])
  data = null
  await f.tick()
  data = [row(3,'N',2),row(2),row(2),row(1)]
  await f.tick()
  await f.tick()
  assert.deepEqual(f.output.map(m=>[m.event,m.topic,m.payload.id]), [
    ['alarm','thingspanel/alarm','2'],['recovery','thingspanel/recovery','3']])
})

test('empty baseline, missed window warning and close during read', async t => {
  let data = {list:[],total:0}
  const f = fixture(t, async ()=>data)
  await Promise.resolve()
  data = {list:[row(2)],total:51}
  await f.tick()
  assert.equal(f.warnings.length,1)
  assert.equal(f.output.length,1)
  data = {list:[row(3)],total:1}
  const pending = f.tick()
  f.node.close()
  await pending
  assert.equal(f.output.length,1)
})
