'use strict'

module.exports = function (RED) {
  function History(config) {
    RED.nodes.createNode(this, config)
    const server = RED.nodes.getNode(config.server)
    this.on('input', async (msg, send, done) => {
      try {
        if (server?.type !== 'thingspanel-server') throw Error('请配置平台连接')
        const device = config.device || msg.deviceId
        if (typeof device !== 'string' || !/^[a-zA-Z0-9_-]{1,36}$/.test(device)) throw Error('设备 ID 无效')
        const key = config.key || msg.key
        if (typeof key !== 'string' || !key.trim() || [...key].length > 255) throw Error('请指定一个遥测字段')
        const limit = Number(config.limit ?? 100)
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw Error('条数应为 1 至 1000 的整数')
        const end = msg.endTime ?? Date.now()
        const start = msg.startTime ?? end - Number(config.minutes ?? 60) * 60000
        if (![start, end].every(Number.isSafeInteger) || start <= 0 || start >= end) {
          throw Error('请检查时间范围，起止时间应为毫秒时间戳')
        }
        const params = new URLSearchParams({
          device_id:device, key, start_time:start, end_time:end, page:1, page_size:limit
        })
        const data = await server.read('telemetry/datas/history/page?' + params)
        if (!Number.isSafeInteger(data?.total) || data.total < 0 ||
            !(Array.isArray(data.list) || (data.total === 0 && data.list === null))) throw Error('历史数据格式异常')
        msg.payload = (data.list ?? []).slice(0, limit)
        msg.deviceId = device
        msg.key = key
        msg.total = data.total
        this.status({fill:'green', shape:'dot', text:'已读取 ' + msg.payload.length + ' 条'})
        send(msg)
        done()
      } catch (error) {
        this.status({fill:'red', shape:'ring', text:error.message})
        done(error)
      }
    })
  }
  RED.nodes.registerType('thingspanel-history', History)
}
