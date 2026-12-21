'use strict'

const errors = new Map([
  [400, 'invalid_input'], [403, 'forbidden'], [409, 'conflict'],
  [422, 'rejected'], [503, 'unavailable'], [502, 'unknown']
])
const labels = {
  accepted: '平台已受理，送达待确认',
  invalid_input: '请检查平台、策略、标题、正文和事件 ID',
  forbidden: '无通知权限，请检查实例和策略授权',
  conflict: '事件 ID 冲突，请核对原通知记录',
  rejected: '通知被拒绝，请检查策略配置',
  unavailable: '通知服务暂不可用，请检查服务状态',
  timeout: '请求超时，请先核查通知记录',
  unknown: '未确认受理，请核实通知记录'
}

function valid(value, limit) {
  return typeof value === 'string' && value.trim().length > 0 && Array.from(value).length <= limit
}

module.exports = function (RED) {
  function Notification(config) {
    RED.nodes.createNode(this, config)
    const server = RED.nodes.getNode(config.server)
    const {groupId, subject} = config
    let closed = false
    this.on('close', () => { closed = true })
    this.on('input', async (msg, send, done) => {
      const text = msg.payload
      const eventId = msg._msgid
      const finish = (status, notificationId) => {
        if (closed) return
        const accepted = status === 'accepted'
        this.status({fill:accepted?'green':'red', shape:'dot', text:labels[status]})
        const payload = {status, eventId}
        if (accepted && valid(notificationId, 128)) payload.notificationId = notificationId
        const output = {...msg, payload}
        send(accepted ? [output,null] : [null,output])
      }
      try {
        if (server?.type !== 'thingspanel-server' || !valid(groupId,128) || !valid(subject,120) ||
            !valid(text,2000) || !valid(eventId,128)) {
          return finish('invalid_input')
        }
        let result
        try {
          result = await server.read('applications/node-red/notifications', {
            method:'POST', body:{groupId,subject,text,eventId}
          })
        } catch (error) {
          return finish(error?.code === 'TIMEOUT' ? 'timeout' : errors.get(error?.statusCode) || 'unknown')
        }
        if (result?.status === 'accepted' && result.eventId === eventId) {
          return finish('accepted', result.notificationId)
        }
        finish('unknown')
      } finally {
        done()
      }
    })
  }
  RED.nodes.registerType('thingspanel-notification',Notification)
}
