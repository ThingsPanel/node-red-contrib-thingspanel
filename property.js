'use strict'

module.exports = function (RED) {
  function Property(config) {
    RED.nodes.createNode(this, config)
    const server = RED.nodes.getNode(config.server)
    const mode = config.mode ?? 'read'
    const key = String(config.key || '').trim()
    let closed = false
    this.on('close', () => { closed = true })
    this.on('input', async (msg, send, done) => {
      const writing = mode === 'write'
      const device = config.device || (!writing && msg.deviceId)
      let submitted = false
      const finish = (index, status, text, payload) => {
        if (closed) return
        const outputs = [null,null,null]
        outputs[index] = {...msg,deviceId:device,payload:payload ?? {status,device_id:device,key,detail:text}}
        this.status({fill:['green','yellow','red'][index],shape:'dot',text})
        send(outputs)
      }
      try {
        if (closed) return
        if (writing && config.authorized !== true) return finish(2,'blocked','未授权属性写入')
        if (!['read','write'].includes(mode) || server?.type !== 'thingspanel-server' ||
            typeof device !== 'string' || !/^[\w-]{1,36}$/.test(device) ||
            ['get','key'].includes(device) || key.length>255 || (writing && !key)) {
          return finish(2,'invalid_config','请检查平台、设备和属性标识符')
        }
        if (writing && !['boolean','string'].includes(typeof msg.payload) && !Number.isFinite(msg.payload)) {
          return finish(2,'invalid_value','仅支持字符串、布尔值和有限数字')
        }
        // Scope legacy attribute endpoints to the current tenant's visible devices.
        const devices = await server.read('device/tenant/list')
        if (!Array.isArray(devices) || !devices.some(row=>row.id===device)) {
          return finish(2,'blocked','设备未激活或不可访问')
        }
        if (closed) return
        if (!writing) {
          const rows = (await server.read('attribute/datas/'+device)) ?? []
          if (!Array.isArray(rows) || rows.some(row=>row.device_id!==device)) {
            return finish(2,'invalid_data','属性数据不匹配')
          }
          const result = key ? rows.filter(row=>row.key===key) : rows
          return finish(0,'read',result.length ? '已读取属性' : '暂无属性',result)
        }
        const body = {device_id:device,value:JSON.stringify({[key]:msg.payload})}
        submitted = true
        await server.read('attribute/datas/pub',{method:'POST',body})
        finish(1,'accepted','平台已受理，设备执行结果未确认')
      } catch (error) {
        if (error.code==='CONTROL_BLOCKED') return finish(2,'blocked','实例未授权此设备写入')
        if (submitted) return finish(2,'unknown','受理情况未知，请核实后再操作')
        finish(2,'read_failed','无法读取设备或属性')
      } finally {
        done()
      }
    })
  }
  RED.nodes.registerType('thingspanel-property',Property)
}
