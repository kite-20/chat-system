# 第三轮：慢客户端隔离与 ACK 延迟采集

日期：2026-11-16，北京时间。

本轮完成了两项可以独立验收的能力：

1. 一个不继续读取 TCP 数据的 WebSocket 客户端不会无限占用服务端写入资源；小于队列上限但持续不完成的写入也会在写入期限后关闭该连接，其他连接继续可用。
2. 增加可关闭的端到端延迟采集。起点是服务端收到有效 SEND，终点是接收设备的设备 ACK 事务提交。采集器只保留最近 2 分钟、最多 10000 条待测样本，重试、回滚、发送者自己的 ACK 和超出范围的 ACK 不会重复计数。

## 关键流程

`transport/NettyWebSocketServer.java` 在每个连接上加入 `WriteTimeoutHandler`、发送缓冲区大小和 `WebSocketWriteGuard`。协议自动产生的 Pong/Close 也经过 Guard，因此控制帧不能绕过计数。Guard 发现待写帧超限或通道不可写时只关闭当前连接；写入期限到达时 Netty 关闭该连接，网络线程不会长期等待。默认写入期限 10000ms、Socket 发送缓冲区请求值 65536 字节；操作系统可调整实际缓冲区大小。可用 `app.netty.write-timeout-ms` 和 `app.netty.socket-send-buffer-bytes` 修改，原每连接 256 帧/256KiB 限制继续生效。

消息链路在 `chat/ChatSocketAuthorization.java` 记录已解码 SEND 首次进入拦截器的时间；`chat/ChatService.java` 在消息与 Outbox 同一事务内绑定消息编号，回滚时撤销绑定；`chat/DeviceSyncService.java` 在 ACK 事务提交后通知 `chat/DeliveryLatencyRecorder.java`。采集器按会话序号找到尚未采集的消息，第一次非发送者设备 ACK 后输出 `DELIVERY_ACK ... receiveToAckMs=...` 日志。单调时钟不依赖客户端时钟，但起点不包含解码前和 Netty 收件队列中的等待；它并非网卡最先收到字节的时刻。样本只在本次进程内关联，重启不会恢复。

当前默认关闭采集（`app.delivery-metrics.enabled=false`），避免普通开发运行产生大量日志。压测或验收时可通过 Spring 配置打开；开启后日志中的 `receiveToAckMs` 才是本轮定义的设备确认延迟。这个数字不等于用户已读，也不等于 TCP 写成功。

## 已验证

后端整套 96 项测试、0 失败/错误/跳过，并成功打包，日志 `.tools/run/round3-package.log`；XML 报告保存在 `evidence/round3-delivery-2026-11-16/java-reports/`。此前 `.tools/run/round3-java-verify.log` 的 96 项测试也通过，但打包遇到运行中 JAR 的 Windows 文件锁；停止项目进程后重新打包成功。不能把这些重跑累计成更多测试。

新增目标验证 18 项全部通过：

- 真实 TCP 慢读客户端：一个连接不读取服务端数据时，最终整套测试中队列超限约 85ms 隔离；500ms 写入期限场景约 543ms 释放，另一连接仍能发送并收到消息。它们是专用传输测试，使用 4KiB Socket 缓冲区及较低限制，不是生产默认参数下的负载数字。
- 低于 16 MiB 队列上限时，持续不完成的写入仍受写入期限保护。
- Ping/Pong 控制帧经过同一出站上限。
- ACK 事务回滚、重复确认、发送者 ACK、样本保留期限和 10000 条容量上限。
- 原有 Netty、消息、权限和多端同步后端回归通过。本轮没有重新执行第二轮所有浏览器故障组。

测试日志中有一次采集样本：`receiveToAckMs=148.450301`。这只是单条集成测试样本，不能作为 P99。

独立 Gatling 工程在 `loadtest/`，使用 Maven 缓存的 Gatling 3.16.0 与插件 4.21.12。`scripts/run-round3-load.ps1` 提供可重复的短时 smoke run：默认 18 个空闲连接、1 个发送连接、60 条消息、5 条/秒。它只验证连接、发送和服务端请求失败数；设备 ACK 需要另外让真实客户端完成本地提交，脚本结果不冒充 ACK 延迟。

完整链路脚本 `scripts/verify-round3-delivery.ps1` 已成功执行：使用两个临时账号和新建的空会话，真实 Edge 浏览器接收，18 个 Gatling 空闲连接加 1 个发送连接及 1 个浏览器接收连接，峰值共 20 个已鉴权连接。以 5 条/秒配置发送 60 条，逐条核对真实 WebSocket 帧、MySQL、浏览器 IndexedDB 和 ACK 样本，四者的 60 条消息编号一致；服务端 ACK 为 60，页面异常 0，Gatling 检查失败 0。这里的 18 个空闲连接没有订阅聊天消息，只有一个活跃接收浏览器，不能代表 20 个活跃消息接收者。

| 指标 | 首次完整链路 | 最终增加逐条 WebSocket 断言后的复验 |
| --- | --- | --- |
| 样本数 | 60 | 60 |
| P50 | 463.45ms | 405.27ms |
| P95 | 703.82ms | 747.04ms |
| P99 | 1044.29ms | 819.78ms |
| 最大值 | 1044.29ms | 819.78ms |

百分位按排序后 `ceil(N*p)` 取值，没有删除预热样本或不利样本。结果有波动且高于 180ms；不能据此声称已经达到简历指标。Outbox 默认 200ms 扫描及客户端设备确认流程都在统计范围内，具体瓶颈仍需拆分测量，不能单凭本轮数字认定。最终结果在 `evidence/round3-delivery-2026-11-16/browser-load-20261116-154928/round3-delivery-result.json`，逐条延迟在同目录 `ack-samples.json`，Gatling 原始报告及桌面/390px截图也已保留并检查。

本轮复用了现有 JDK/Maven/Node/Edge/Playwright，新增独立 Gatling Maven 依赖，Docker、WSL、Git 版本保持不变。实现前核对了 Netty 4.1.135.Final 官方 `WriteTimeoutHandler`、`WebSocketProtocolHandler`、`WebSocketServerHandshaker` 源码：确认写超时会关闭通道、自动 Pong 的出站位置和握手后编码器插入顺序。Gatling 版本来自 Maven Central 元数据，实际 DSL 经独立编译及真实运行验证。

本轮机器可读总表：`evidence/round3-delivery-2026-11-16/validation-summary.json`。

## 数据与运行状态

所有原有 4 个账号、274 条消息的逐行摘要及 V1～V8 迁移校验一致。单独 smoke 给 Alice/Bob 原会话追加 12 条消息并保留，当前共 286 条；两个完整链路验收使用的临时账号和归属消息均已清理。两个单独 smoke 创建的 10 个设备按精确 ID 清理，未修改既有设备或登录态。MQ 消费差值 0、Redis `HEALTHY`。普通开发服务已恢复，8080 与 8081 属于同一个受管理 Java，5173 为前端。

第一次传输目标测试中的两项测试设置不正确（嵌入通道尚有 HTTP 握手处理器、写超时提前发生时强行要求全部测试帧已经提交），修正测试设置后通过，原日志保留。单独 Gatling 首次 WebSocket 因默认 Origin 被安全白名单拒绝；客户端显式设置允许的前端 Origin 后通过，服务器白名单未放宽。失败目录 `load-20261116-153526` 保留。

最后复验脚本已写出成功结果并恢复普通服务，但外层 PowerShell 因 Windows 进程句柄继承保持等待。检查命令行和进程关系后，仅结束已完成工作的外层进程 42076；Java 27240、前端 37708 与健康检查正常。该命令会话的最终退出码为 -1，不能用它代表验收失败或把它记为正常命令退出；验收结果来自已写出的 JSON、Gatling 断言、逐条消息核对和恢复后的健康检查。记录在 `completed-wrapper-cleanup.json`。

## 尚未完成

- 500 连接、100 条消息/秒、30 分钟和 P99 180ms 尚未在固定 4 核 8GB 环境实测。
- 尚未完成应用与 MySQL、Redis、RocketMQ 的一体化 Docker 部署。
- 尚未做重复投递和断线补齐各 20 轮的完整矩阵。
- Spring 出站执行器仍是框架默认队列，整体连接准入上限仍未建立；本轮只保护了 Netty 通道和单连接写入。

## 启动与复验

先按第二轮方式停止并重新启动项目，让新 JAR 生效：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

目标测试可单独运行：

```powershell
. .\scripts\java-env.ps1
& $mavenExe "-Dmaven.repo.local=$mavenRepo" -f backend/pom.xml -B -ntp "-Dtest=NettySlowReaderTest,NettyTransportLimitsTest,DeliveryLatencyRecorderTest,DeviceAckIntegrationTest" test
```

短时连接/发送压测需要在当前 PowerShell 设置 `CHAT_LOAD_PASSWORD`，然后传入演示账号和会话编号：

```powershell
$env:CHAT_LOAD_PASSWORD = 'ChatDemo!2026'
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-round3-load.ps1 -User alice -Conversation <会话ID>
```

命令不会把密码写入脚本文件；报告会明确标记为 smoke run。

完整链路复验（自动建立、清理本轮临时账号，临时申请保持唤醒，结束后解除并恢复普通服务）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-round3-delivery.ps1
```

普通体验仍打开 `http://127.0.0.1:5173/`，双窗口分别登录 Alice/Bob 后发送一句，预期实时显示并在本地提交后推进设备确认。本轮自动化已完成，个人操作和代码理解仍需用户亲手验证。
