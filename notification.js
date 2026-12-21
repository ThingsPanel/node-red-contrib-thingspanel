'use strict'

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
      const finish = (status, label) => {
        if (closed) return
        const accepted = status === 'accepted'
        this.status({fill:accepted?'green':'red', shape:'dot', text:label})
        const output = {...msg, payload:{status, eventId}}
        send(accepted ? [output,null] : [null,output])
      }
      let result
      try {
        if (server?.type !== 'thingspanel-server' || !valid(groupId,128) || !valid(subject,120) ||
            !valid(text,2000) || !valid(eventId,128)) {
          return finish('invalid_input','请检查平台、通知组、标题和正文')
        }
        result = await server.read('applications/node-red/notifications', {
          method:'POST', body:{groupId,subject,text,eventId}
        }).catch(() => null)
        if (result?.status === 'accepted' && result.eventId === eventId) {
          finish('accepted','平台已受理，送达待确认')
        } else {
          finish('unknown','未确认受理，请核实通知记录')
        }
      } finally {
        done()
      }
    })
  }
  RED.nodes.registerType('thingspanel-notification',Notification)
}
