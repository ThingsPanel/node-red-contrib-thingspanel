# ThingsPanel nodes for Node-RED

[简体中文](README.zh-CN.md) · [Companion Docker runtime](https://github.com/ThingsPanel/thingspanel-node-red)

Connect Node-RED 4 to ThingsPanel Community API v1. This source release requires Node.js 20 or later. Node labels and editor help are in Chinese.

## First reading

Clone this repository and install its production dependencies. From your Node-RED user directory, install the local package and restart Node-RED.

```sh
git clone https://github.com/ThingsPanel/node-red-contrib-thingspanel.git
cd node-red-contrib-thingspanel
npm ci --omit=dev
npm install --prefix "$HOME/.node-red" "$PWD"
```

1. Import [current.json](examples/current.json) and open 实时遥测. Configure a ThingsPanel server with an HTTPS origin such as `https://iot.example.com` and an API key with device and telemetry read access. Omit the API path.
2. Enter a device ID, or deploy the connection and reopen the node to load active devices. Select one and deploy.
3. Click 查询一次 and check the Debug sidebar for the latest values in `msg.payload`. If no device is configured, supply `msg.deviceId`.

## Flows and permissions

| Node | Behavior |
| --- | --- |
| 设备上报 | Streams telemetry over WebSocket. Reconnects can emit snapshots. Missing events are not replayed. |
| 历史遥测 | Reads one page for a metric and time range. |
| 告警与恢复 | Polls recent alarm history. Outages and bursts can cause gaps. |
| 设备控制 | Submits a command and checks the device result. Check uncertain outcomes before retrying. |
| 设备属性 | Reads attributes or submits an explicitly authorized write. Verify changes through subsequent reports. |
| 通知中心 | Sends plain text from msg.payload to an authorized direct notification policy. Check delivery in Notification Center. |

Review [examples](examples/) before deploying. Replace placeholders and select a server. Managed examples require the companion runtime. Start with an isolated test device and a capture-only notification group. The notification node requires a backend with the Node-RED notifications endpoint, an authorized instance key and a published direct notification policy. Use unique message IDs for distinct events.

Secure the editor with authentication, HTTPS and a persistent credentialSecret. Restrict editing to trusted operators and rotate the key when changing destinations. Flows can access runtime secrets.

## Development

Run `npm ci` then `npm test` in this directory. Tests use local fixtures.

Choose a published direct policy under **通知策略**. The managed connection and a single available policy are preselected. Existing groupId settings are retained. Check recipients before deploying. See the [temperature alert tutorial](https://thingspanel.io/docs/user-guide/tenant-operation-manual/automation/node-red).

## Notification receipts

The node posts plain text from `msg.payload` (1–2,000 characters) and the event ID from `msg._msgid` (up to 128 characters) to `POST /api/v1/applications/node-red/notifications`. The upper output requires an `accepted` receipt with a matching event ID. The output payload includes `status`, `eventId` and the platform’s `notificationId` when available. Check delivery separately in Notification Center.

In 0.1.4 the lower output reports the following values in `msg.payload.status` alongside `eventId`. The node never retries automatically.

| Status | Next step |
| --- | --- |
| `invalid_input` (local validation or 400) | Check the connection, policy ID, subject, text and event ID. |
| `forbidden` (403) | Verify instance and policy permissions. |
| `conflict` (409) | Check the existing event before reusing an ID. |
| `rejected` (422) | Check the published policy configuration. |
| `unavailable` (503) | Check notification service availability. |
| `timeout` or `unknown` (502, transport error or unverified receipt) | Look up the event before submitting again. The first request may have succeeded. |
