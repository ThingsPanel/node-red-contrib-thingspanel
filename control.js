'use strict'

const { setTimeout: wait } = require('node:timers/promises')
const pending = new Set(['accepted','published','dispatching','broker_acknowledged'])
const success = new Set(['device_succeeded','device_reported_success'])
const failure = new Set(['publish_failed','device_failed','device_reported_failure','expired','fenced'])

module.exports = function (RED) {
  function Control(config) {
    RED.nodes.createNode(this, config)
    const server = RED.nodes.getNode(config.server)
    const device = config.device
    const identify = String(config.identify || '').trim()
    const lifecycle = new AbortController()
    const { signal } = lifecycle
    this.on('close', () => lifecycle.abort())
    this.on('input', async (msg, send, done) => {
      let messageId
      const finish = (index, status, detail) => {
        if (signal.aborted) return
        const result = { status, identify, device_id: device }
        if (messageId) result.message_id = messageId
        if (detail) result.detail = detail
        const outputs = [null, null, null]
        outputs[index] = {...msg, deviceId:device, payload:result}
        this.status({fill:['green','red','yellow'][index], shape:'dot',
          text:detail || ['设备已确认','下发失败','结果未确认'][index]})
        send(outputs)
      }
      try {
        if (config.authorized !== true) return finish(1,'blocked','未授权下发')
        if (server?.type !== 'thingspanel-server' || typeof device !== 'string' ||
            !/^[\w-]{1,36}$/.test(device) || !identify || identify.length > 255) {
          return finish(1,'invalid_config','请检查平台、设备和命令')
        }
        const body = {device_id:device, identify}
        if (msg.payload !== undefined) {
          try {
            body.value = JSON.stringify(msg.payload, (_, value) => {
              if (typeof value === 'number' && !Number.isFinite(value)) throw Error()
              return value
            })
            if (!body.value || body.value.length > 9999) throw Error()
          } catch { return finish(1,'invalid_params','参数须为有效 JSON，最多 9999 字符') }
        }
        if (signal.aborted) return
        let ack
        try { ack = await server.read('command/datas/pub',{method:'POST',body}) }
        catch (error) {
          if (error.code === 'CONTROL_BLOCKED') return finish(1,'blocked',error.message)
          throw error
        }
        if (ack?.status !== 'accepted' || typeof ack.message_id !== 'string' ||
            !/^[\w-]{1,128}$/.test(ack.message_id)) return finish(2,'invalid_ack','受理回执异常')
        messageId = ack.message_id
        if (signal.aborted) return
        this.status({fill:'yellow',shape:'ring',text:'等待设备确认'})
        const until = Date.now() + 31000
        while (!signal.aborted) {
          const receipt = await server.read('command/datas/status/' + messageId)
          if (receipt?.message_id !== messageId || typeof receipt.status !== 'string') {
            return finish(2,'invalid_receipt','状态回执异常')
          }
          const status = receipt.status
          if (success.has(status)) return finish(0,status)
          if (failure.has(status)) return finish(1,status)
          // ingress_v1 also records missing device acknowledgements as failed.
          if (!pending.has(status)) return finish(2,status)
          if (Date.now() >= until) return finish(2,'timeout')
          await wait(1000,undefined,{signal})
        }
      } catch {
        finish(2,'unknown',messageId ? '状态查询失败，请核实回执' : '受理情况未知，请勿重复下发')
      } finally {
        done()
      }
    })
  }
  RED.nodes.registerType('thingspanel-control', Control)
}
