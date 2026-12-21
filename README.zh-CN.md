# ThingsPanel 实时遥测

Node.js 20+，Node-RED 4。进入 Node-RED 用户目录，执行 `npm install /绝对路径/node-red-contrib-thingspanel` 并重启 Node-RED。

1. 导入 examples/current.json，双击「实时遥测」，编辑平台连接。填写 ThingsPanel 社区版 API 根地址（如 https://iot.example.com，不带 /api/v1）和有设备及遥测读取权限的 API Key。仅本机回环地址允许 HTTP。
2. 首次可直接输入设备 ID 或先留空部署，再打开节点点击「从已部署连接加载设备」。清空设备输入框并点击选择已激活设备，再部署。加载使用上次部署的地址和密钥。
3. 点击「查询一次」，在调试栏查看各测点最新值。每次仅查询一次，未设置自动轮询。固定设备优先，留空时从 msg.deviceId 读取。输出保留其他消息字段，msg.payload 为响应的 data 原值，msg.deviceId 为查询目标。可连接 Catch 处理错误。

社区版 v1 使用 x-api-key 标头，仅 GET /api/v1/device/tenant/list 和 GET /api/v1/telemetry/datas/current/{id}，业务成功码 200。密钥使用 Node-RED password 凭据。请配置 credentialSecret、编辑器登录和 HTTPS，仅授权可信用户编辑流程，修改平台地址时同步更换密钥。设备列表通过 Node-RED 管理端读取，仅返回 id 和 name。

开发验证运行 npm ci 和 npm test。测试仅连接本机模拟服务。

## 设备上报与托管部署

「设备上报」使用 WebSocket /api/v1/telemetry/datas/current/ws，首帧携带 device_id 和 x-api-key。平台核验密钥及设备权限。每 5 秒发送 ping，过滤 pong，断开后自动重连。输出 msg.deviceId 和 msg.payload（平台原始 JSON）。首次连接及重连可能推送当前快照，不能将每一帧都视为新事件。断线期间不补发。

托管环境导入 examples/managed.json 前，将两处 __DEVICE_ID__ 替换成目标设备 ID。平台地址填 managed，由 Node-RED 进程环境提供 TP_PLATFORM_URL 和 TP_API_KEY_FILE（只读密钥文件路径）。托管模式额外允许 http://host.docker.internal:19967，限可信开发网络。所有可编辑流程的用户均应受信任并获准访问该密钥覆盖的设备。密钥更新后重新部署实时节点，查询在下一次请求读取新密钥。

## 历史、告警与控制

导入 examples/operations.json，替换所有 __DEVICE_ID__，选择已部署的平台连接。示例控制默认关闭。使用独立测试设备，核准命令和参数后才勾选授权。受管模式还需在部署环境设置 TP_CONTROL_DEVICES，值为允许控制的设备 ID，多个用英文逗号分隔。编辑者须具备所挂载密钥的全部权限。

- 历史遥测按设备、字段及最近分钟数查询。msg.startTime 和 msg.endTime 可指定毫秒范围。msg.payload 返回第一页，msg.total 为总数。
- 告警与恢复每 2–3600 秒读取最近 50 条历史，默认 10 秒。首次读取不发旧事件。msg.event 取 alarm 或 recovery。重启及窗口溢出可能遗漏，请用平台记录核对。
- 设备控制将 msg.payload 作为命令参数。三个出口依次为设备成功回执、明确失败或未发送、结果未确认。超时和网络异常不重试。示例仅在温度从不高于 35°C 升到超过 35°C 且有上报时间时触发，初次快照不下发。

## 设备属性

examples/property.json 可导入属性读写示例。选择授权设备和实际属性名。读取返回已存属性列表。写入需固定设备、属性和授权开关，托管部署再通过 TP_PROPERTY_DEVICES 限制设备。节点只接收单个字符串、布尔值或有限数字。写入后第二个出口表示平台受理，设备回报后再读取确认。默认关闭写入，示例中的 demo_mode 仅适用于联调模拟器。

### 通知中心（0.1.4）

导入 examples/notification.json，选择平台，填写后台已授权的测试策略 ID（最多 128 字）和固定标题（最多 120 字）。先确认通知组只连接本地测试通道，再部署并点击「手动提交」。示例不自动触发。

节点将 msg.payload 纯文本（最多 2000 字）和 msg._msgid 事件标识（最多 128 字）连同固定配置提交至 POST /api/v1/applications/node-red/notifications。仅上方输出的 accepted 表示平台已受理，实际送达情况需查询通知中心。回执中 eventId 须与请求一致。平台返回 notificationId 时，节点会在 msg.payload.notificationId 中保留该 ID。

下方输出包含 eventId 和下表中的 msg.payload.status。节点不自动重试。

| 状态 | 建议处理 |
| --- | --- |
| invalid_input（本地检查或 400） | 核对平台、策略 ID、标题、正文及事件 ID。 |
| forbidden（403） | 检查实例密钥和策略授权。 |
| conflict（409） | 核查同一事件 ID 的已有记录。 |
| rejected（422） | 检查已发布的策略配置。 |
| unavailable（503） | 检查通知服务是否可用。 |
| timeout 或 unknown（502、连接异常、无有效回执） | 平台可能已受理，重新提交前先核查通知记录。 |

在新版社区平台上，节点的「通知组 ID」填写已发布的直接通知策略 ID。参见[高温提醒教程](https://thingspanel.io/zh-Hans/docs/user-guide/tenant-operation-manual/automation/node-red)。
