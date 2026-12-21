'use strict'

const WebSocket = require('ws')
const fs = require('node:fs')
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)

module.exports = function (RED) {
  function Server(config) {
    RED.nodes.createNode(this, config)
    const managed = config.url === 'managed'
    const connection = () => {
      let key = this.credentials?.key
      if (managed) {
        try { key = fs.readFileSync(process.env.TP_API_KEY_FILE, 'utf8').trim() }
        catch { throw Error('无法读取托管密钥') }
      }
      if (!key) throw Error('缺少 API Key')
      let url
      try { url = new URL(managed ? process.env.TP_PLATFORM_URL : config.url) } catch { throw Error('平台地址无效') }
      const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      if (!(url.protocol === 'https:' || managed && url.origin === 'http://host.docker.internal:19967' || local && url.protocol === 'http:') ||
          url.username || url.password || url.search || url.hash || url.pathname !== '/') {
        throw Error('请填写 HTTPS 根地址，本机可使用 HTTP')
      }
      return {url, key}
    }
    this.subscribe = id => {
      const {url, key} = connection()
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      url.pathname = '/api/v1/telemetry/datas/current/ws'
      const socket = new WebSocket(url, { handshakeTimeout:10000, maxPayload:4194304 })
      socket.once('open', () => socket.send(JSON.stringify({device_id:id, 'x-api-key':key})))
      return socket
    }
    this.read = async (path, options = {}) => {
      const method = options.method || 'GET'
      const headers = {}
      let payload
      const notification = path === 'applications/node-red/notifications' && method === 'POST'
      if (method !== 'GET') {
        if (method !== 'POST' || (!notification && !['command/datas/pub','attribute/datas/pub'].includes(path))) throw Error('不支持的写入请求')
        const allowed = path === 'attribute/datas/pub' ? process.env.TP_PROPERTY_DEVICES : process.env.TP_CONTROL_DEVICES
        if (!notification && managed && (!options.body?.device_id || !(allowed || '').split(',').includes(options.body.device_id))) {
          throw Object.assign(Error('实例未授权此设备控制'), {code:'CONTROL_BLOCKED'})
        }
        headers['content-type'] = 'application/json'
        payload = JSON.stringify(options.body)
      }
      const {url, key} = connection()
      const signal = AbortSignal.timeout(10000)
      let response
      try {
        response = await fetch(url.origin + '/api/v1/' + path, {
          method, body:payload, headers: { ...headers, 'x-api-key': key }, redirect: 'error', signal
        })
      } catch (err) {
        if (notification && (signal.aborted || err?.name === 'TimeoutError')) throw Object.assign(Error('通知请求超时'), {code:'TIMEOUT'})
        throw Error('平台连接失败或超时')
      }
      if (!response.ok) {
        const error = Error('平台 HTTP ' + response.status)
        if (notification) error.statusCode = response.status
        throw error
      }
      const body = await response.json().catch(() => null)
      if (notification && !body && signal.aborted) throw Object.assign(Error('通知请求超时'), {code:'TIMEOUT'})
      if (body?.code === 200 && method === 'POST' && path === 'attribute/datas/pub') return body.data ?? null
      if (body?.code !== 200 || !Object.hasOwn(body, 'data')) {
        const error = Error('平台返回异常' + (Number.isInteger(body?.code) ? ' ' + body.code : ''))
        if (notification && Number.isInteger(body?.code)) error.statusCode = body.code
        throw error
      }
      return body.data
    }
  }
  RED.nodes.registerType('thingspanel-server', Server, { credentials: { key: { type: 'password' } } })

  for (const [route,path] of [
    ['devices','device/tenant/list'],
    ['notification-policies','applications/node-red/notification-policies']
  ]) {
    RED.httpAdmin.get('/thingspanel/'+route+'/:id', RED.auth.needsPermission('flows.write'), async (req, res) => {
      const server = RED.nodes.getNode(req.params.id)
      if (server?.type !== 'thingspanel-server') return res.sendStatus(404)
      try {
        const rows = await server.read(path)
        res.json((rows ?? []).map(({id,name})=>({id,name})))
      } catch { res.sendStatus(502) }
    })
  }

  function Current(config) {
    RED.nodes.createNode(this, config)
    const server = RED.nodes.getNode(config.server)
    this.on('input', async (msg, send, done) => {
      try {
        if (server?.type !== 'thingspanel-server') throw Error('请配置平台连接')
        const id = config.device || msg.deviceId
        if (!validId(id)) throw Error('设备 ID 无效')
        msg.payload = await server.read('telemetry/datas/current/' + id)
        msg.deviceId = id
        this.status({ fill:'green', shape:'dot', text:'已读取' })
        send(msg)
        done()
      } catch (error) {
        this.status({ fill:'red', shape:'ring', text:error.message })
        done(error)
      }
    })
  }
  RED.nodes.registerType('thingspanel-current', Current)

  function Live(config) {
    RED.nodes.createNode(this, config)
    const server = RED.nodes.getNode(config.server)
    const id = config.device
    const status = (fill,text) => this.status({fill,shape:'dot',text})
    if (!validId(id) || server?.type !== 'thingspanel-server') {
      status('red','请配置平台和设备')
      return
    }
    let stopped = false, retry, heartbeat, socket, delay = 2000
    const reconnect = () => {
      if (stopped) return
      status('yellow','等待重连')
      retry = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 60000)
    }
    const connect = () => {
      try { socket = server.subscribe(id) }
      catch (error) { this.error(error.message); reconnect(); return }
      let last = Date.now()
      socket.on('open', () => {
        status('yellow','等待上报')
        heartbeat = setInterval(() => {
          if (Date.now() - last > 20000) socket.terminate()
          else if (socket.readyState === WebSocket.OPEN) socket.send('ping')
        },5000)
      })
      socket.on('message', data => {
        if (stopped) return
        last = Date.now()
        const text = data.toString()
        if (text === 'pong') { delay = 2000; return }
        let payload
        try { payload = JSON.parse(text) }
        catch {
          this.error('订阅失败，请检查设备和 API Key 权限')
          socket.terminate()
          return
        }
        delay = 2000
        status('green','收到遥测')
        this.send({deviceId:id,payload})
      })
      socket.on('error', () => { if (!stopped) this.error('实时连接失败') })
      socket.once('close', () => { clearInterval(heartbeat); reconnect() })
    }
    this.on('close', () => {
      stopped = true
      clearTimeout(retry)
      clearInterval(heartbeat)
      socket?.terminate()
    })
    connect()
  }
  RED.nodes.registerType('thingspanel-live', Live)
}
