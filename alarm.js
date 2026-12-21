'use strict'

module.exports = function (RED) {
  function Alarm(config) {
    RED.nodes.createNode(this, config)
    const server = RED.nodes.getNode(config.server)
    const seconds = Number(config.interval ?? 10)
    if (!server?.read || !Number.isInteger(seconds) || seconds < 2 || seconds > 3600) {
      this.status({fill:'red', shape:'ring', text:'检查连接和轮询间隔'})
      return
    }
    const params = new URLSearchParams({page:1, page_size:50})
    if (config.device?.trim()) params.set('device_id', config.device.trim())
    const path = 'alarm/info/history?' + params
    let timer, closed = false, cursor
    const seen = new Set()
    this.on('close', () => {
      closed = true
      clearTimeout(timer)
    })
    const poll = async () => {
      try {
        const {list, total} = await server.read(path)
        if (closed) return
        if (!Array.isArray(list) || list.some(row => !row?.id || !row.alarm_status ||
            !Number.isFinite(Date.parse(row.create_at)))) throw Error('告警历史格式异常')
        const gap = cursor !== undefined && total > list.length && !list.some(row => seen.has(row.id))
        if (gap) this.warn('告警历史跨度超过轮询窗口，可能遗漏事件')
        const previous = cursor
        cursor ??= -Infinity
        // The API returns newest first. Compare the whole batch to the previous cursor.
        for (const row of list.slice().reverse()) {
          const time = Date.parse(row.create_at)
          if (seen.has(row.id)) continue
          seen.add(row.id)
          if (seen.size > 500) seen.delete(seen.values().next().value)
          cursor = Math.max(cursor, time)
          if (previous === undefined || time < previous) continue
          const event = row.alarm_status === 'N' ? 'recovery' : 'alarm'
          this.send({topic:'thingspanel/' + event, event, payload:row})
        }
        this.status(gap ? {fill:'yellow', shape:'ring', text:'可能遗漏事件'}
          : {fill:'green', shape:'dot', text:'监听中'})
      } catch (err) {
        if (!closed) this.status({fill:'red', shape:'ring', text:err.message})
      } finally {
        if (!closed) timer = setTimeout(poll, seconds * 1000)
      }
    }
    poll()
  }
  RED.nodes.registerType('thingspanel-alarm', Alarm)
}
