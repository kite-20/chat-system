# 第四轮：整体容量保护与分段延迟

日期：2026-11-16，北京时间。

## 本轮实现

本轮在第三轮的单连接保护之外，增加整个 Netty 入口的连接上限，以及 Spring 出站任务队列的容量上限。增加分段测量，区分消息提交、等待发送、MQ 消费、准备推送、浏览器落盘和设备确认。

| 参数 | 默认值 | 满载行为 |
| --- | --- | --- |
| `app.netty.max-connections` | 512 | 新 TCP 连接立即关闭；未握手和未鉴权连接也占名额，关闭后归还 |
| `app.messaging.outbound-threads` | 4 | 固定工作线程数量，不因积压不断扩容 |
| `app.messaging.outbound-queue-tasks` | 200 | 队列满时由提交任务的工作线程执行，给生产端施加等待，不静默丢弃 |

`app.outbox.poll-ms` 默认从 200ms 调整为 25ms。此值是每次扫描结束到下一次开始的等待，发送、数据库操作和调度本身仍有耗时，不保证 25ms 内必定投递。空闲时最多约 40 次扫描/秒，数据库额外开销与正式负载下的效果还需测量。

上述是单 Java 进程的容量控制。512 是允许配置的连接数，不代表已验证能承载 500 个活跃聊天连接。任务容量以任务数计算，不等于消息数；单连接字节限制、写超时和入站限制继续生效。MQ 客户端等其他组件还有各自的内部缓冲，本轮不能作为整个进程所有内存均有严格上界的证明。

关闭 Spring `preservePublishOrder`。其逐会话保序队列会绕过共享执行器的有界任务队列；因此网络到达顺序允许变化，由客户端现有消息 ID 去重、序号排序和缺口补齐来恢复连续记录。该取舍需要客户端支持，不能向任意外部 STOMP 客户端承诺按序到达。

`ChatSocketAuthorization.authorizedOnlineUsers` 在已找到同一用户的有效连接后，不再为该用户的其他设备重复查询接收者身份。若先看到失效连接，会继续检查其他连接。每台设备的出站任务在入队和真正执行前仍然检查登录、成员及消息可见范围，撤销设备或退群不会因接收者去重而放行。

## 关键代码流程

Java 源码根目录：`backend/src/main/java/com/example/chat/`。

1. `transport/NettyWebSocketServer.java` 在接入新 TCP 连接时申请名额；失败关闭该连接，成功后在关闭回调归还名额。鉴权期限任务也随连接关闭取消。
2. `chat/ChatWebSocketConfig.java` 将 `BoundedChatExecutor` 提供给 Spring 的 `clientOutboundChannelExecutor`，由框架统一注册和管理生命周期。
3. MQ 消费通过 `outbox/OutboxPublisher.java` 找到接收用户并提交推送。队列满时 `chat/BoundedChatExecutor.java` 让提交者执行任务；任务仍经过实际发送前的权限检查。
4. 慢客户端触发已有 Netty 字节上限或写超时后只关闭自己的连接。消息已经在 MySQL 保存，设备重连继续从本地连续游标补齐。

这是“持久化消息 + 有界推送 + 断线补齐”的流程。MQ 返回消费成功仅表示此次消费处理结束，不代表用户已读；最终设备送达仍由磁盘提交后的 ACK 表示。

## 测量口径

默认关闭 `app.delivery-metrics.enabled`；验收脚本临时开启。采集器继续采用单调时钟、最多 10000 条待测样本和 2 分钟保留期限，首次非发送者设备 ACK 事务提交后输出一次。起点为已解码 SEND 首次进入服务端拦截器，不含解码前和 Netty 入站队列等待。

`chat/DeliveryLatencyRecorder.java` 的新增检查点：

- `commitMs`：消息事务提交后的回调。
- `dispatchMs`：Outbox 准备调用 MQ 发送。
- `consumeMs`：MQ 消费回调入口；解析和数据库查找后关联到消息。
- `pushMs`：找到接收用户、准备提交 Spring 推送。

检查点均为从同一个服务端起点累计的偏移。`pushMs` 并不表示数据已经写入 Socket。重试只保留首次检查点，缺失用 `null`，不能记成零。消息提交回调与其他线程之间可能有短暂竞态，分段差值不能机械当成严格串行的独占时间。

`frontend/tests/round3-delivery.mjs` 仅在验收页面注入计时：真实 WebSocket 收包、本地 IndexedDB 事务完成、ACK 请求发出和 HTTP 成功响应。产品前端没有加入这些测试变量。浏览器和服务端分别计算差值，不相减两台时钟。

设备确认的批次接口可能先于 MQ 推送取得消息；这种消息会在 WebSocket 到达前落盘，或在推送检查点出现前已经 ACK。报告保留所有端到端样本，分别标出 `incompleteServerPaths` 和 `cacheBeforeWebSocket`；浏览器的收包到落盘差值允许为负。每个阶段单独列出有效样本数。

## 分段基线

成功基线：`evidence/round4-capacity-2026-11-16/baseline-corrected-20261116-162959/`。旧容量实现加入计时，Outbox 扫描 200ms；20 个峰值鉴权连接（18 个空闲连接、1 个发送连接、1 个接收浏览器），5 条/秒、60 条消息。无剔除预热样本。

| 阶段 | 样本数 | P50 | P95 |
| --- | --- | --- | --- |
| 接收至消息提交 | 60 | 59.59ms | 96.65ms |
| 消息提交至准备发送 MQ | 60 | 143.98ms | 279.76ms |
| 准备发送 MQ 至消费入口 | 60 | 10.23ms | 16.89ms |
| 消费入口至准备推送 | 58 | 97.34ms | 139.25ms |
| 准备推送至设备 ACK | 58 | 227.25ms | 848.15ms |
| 浏览器收包至本地提交 | 60 | 10.40ms | 24.90ms |
| 本地提交至 ACK 请求 | 60 | 135.50ms | 557.70ms |
| ACK HTTP 往返 | 60 | 64.70ms | 133.00ms |

基线端到端 P50 607.76ms、P95 1027.52ms、P99 1209.18ms。两个消息通过不同路径提前完成确认。各阶段百分位属于不同样本排列，不能相加推算整体百分位。

## 对照结果

三次成功短测均为上述 20 连接 / 60 消息 / 5 条每秒配置，使用真实 Edge 接收端和 Gatling。18 个空闲连接没有订阅聊天推送，只有一个活跃接收浏览器。没有移除预热样本，按排序后 `ceil(N*p)` 计算百分位。

| 配置 | P50 | P95 | P99 / 最大值 | 消费到准备推送 P50 |
| --- | --- | --- | --- | --- |
| 原容量，扫描 200ms | 607.76ms | 1027.52ms | 1209.18ms | 97.34ms |
| 新容量与接收用户去重，扫描 200ms | 501.08ms | 877.56ms | 1180.66ms | 37.01ms |
| 新容量与接收用户去重，扫描 25ms | 346.52ms | 720.34ms | 943.86ms | 34.01ms |

同为 200ms 的新旧对照减少了重复设备查询，但变化同时包含出站调度调整，不能把整体耗时变化全部归因于其中一个修改。扫描 25ms 的消息提交至发送 MQ 阶段 P50 为 56.86ms、P95 为 107.88ms；这个阶段还包括 Outbox 查询、租约及审计等操作。接收至消息提交 P99 达 309.74ms，浏览器落盘至发起 ACK 的 P99 达 559.40ms，仍有其他明显耗时，尚未达到 180ms 目标。

各次数据库、WebSocket 唯一消息编号、本地已提交记录和 ACK 样本均为 60，峰值鉴权连接 20，页面异常 0，Gatling 检查失败 0。全部临时用户与消息均按归属清理。新容量 200ms 的缺失推送检查点消息 1 条、落盘早于 WebSocket 的消息 2 条；25ms 分别为 0 条和 2 条。

证据目录位于 `evidence/round4-capacity-2026-11-16/`：

- `baseline-corrected-20261116-162959/`
- `capacity-200-20261116-164234/`
- `capacity-25-20261116-164421/`

各目录保留原始 ACK、分段样本、服务日志、Gatling 报告、JAR 哈希、桌面与 390px 手机截图；已检查 200ms 新容量截图。60 个样本的 P99 恰好等于最大值，不能视为稳定性能结论。25ms 使用配置覆盖测试；随后将相同值写为默认值，最终构建与浏览器回归验证默认配置。

## 验收过程中的修正

保留失败记录，未通过删除失败样本来优化结果：

- 初次基线错误要求所有 ACK 都在 MQ 推送之后发生。修正为保留不同路径及每阶段有效计数；失败目录 `baseline-20261116-162555/` 保留。那次被中断的脚本遗留的两个临时用户、会话及消息，按精确 ID 单独清理，未修改原始数据。
- 初次容量目标测试因执行器同时注册为自定义 Bean 和框架 Bean，类型注入出现歧义。改为只由框架注册管理；日志 `round4-capacity-targeted.log` 保留。
- 首次整套测试有两项新权限测试错误冻结了 CONNECT 头，不能模拟真实拦截器写入用户身份。测试头保持可修改后复验，103 项全部通过；`round4-java-verify.log` 保留失败，`round4-java-verify-final.log` 保留成功。重复运行不累计成更多测试。

## 最终回归与数据

最终 25ms 默认配置构建成功，18 个测试类、103 项测试，失败 / 错误 / 跳过均为 0。日志 `round4-final-defaults-verify.log`、XML `java-final-reports/`、汇总 `java-result.json`。前端 TypeScript 检查与 Vite 生产构建通过。

真实 Edge 浏览器三组回归均以退出码 0 完成，矩阵保存在 `evidence/round4-capacity-2026-11-16/20261116-165026/matrix.json`：

- 第 5 阶段：单聊/群聊断线分页补齐、消息缺口、丢保存确认后原编号重试、Java 实际重启、心跳静默失联、会话切换、退群/重入/解散/退出登录时丢弃旧响应、390px 页面无横向溢出。
- 第 6C 阶段：单聊与群聊各 125 条离线补齐，36 次 ACK 逐条核对本地事务提交；真实磁盘写入中止不得 ACK；丢 ACK 请求/响应后相同批次重试；多标签竞争、代次轮换、撤权与旧响应隔离。
- 第 7B 阶段：阻断 HTTP 补齐以单独验证 MQ 推送；Broker 停止恢复、发布确认窗口杀进程、推送前后杀进程、重复投递、真实死信重放，以及延迟消费期间移除/撤销/解散仍拒绝越权。

三组页面异常均为 0。它们是本轮一次完整回归矩阵，不能作为重复投递和断线补齐各 20 轮的证据。浏览器运行期间临时申请的系统保持唤醒请求已释放，记录 `regression-wake-released.json`。

原有 4 个账号、286 条消息逐行摘要和 V1～V8 迁移校验一致；未新增演示消息，临时账号与归属消息全部清理。最终 Outbox 共 286 条且全部 `PUBLISHED`，默认 MQ 消费差值和处理中数量为 0。数据核验 `data-result.json` 保留本轮检查结果；最终运行状态以 `validation-summary.json` 为准。

普通开发服务已恢复，启动命令正常退出。最终 8080、8081 由同一个受管理 Java 进程 41480 监听，5173 由受管理前端进程 15160 监听；健康接口 `UP`，前端 HTTP 200，Redis `HEALTHY`。`source-sha256.json` 与最终 JAR 哈希用于定位本轮源码和构建物。

## 复验与体验

普通开发入口为 `http://127.0.0.1:5173/`。两个浏览器窗口分别登录 `alice`、`bob`，密码 `ChatDemo!2026`，发送一条消息后检查对端显示。断开接收窗口网络，发送几条，再恢复网络并重新连接，预期记录补齐且顺序正确，设备确认继续推进。个人操作与代码理解仍需用户亲手体验。

重启：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start.ps1 -SkipBuild
```

分段验收：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-round4-delivery.ps1 -PollMs 25 -Label local-check
```

脚本仅停止本项目受管理应用，临时启动真实浏览器和 Gatling，自动核对消息编号与磁盘提交，清理精确归属的临时账号及消息，最后释放端口及临时保持唤醒请求。结束后需执行 `scripts/start.ps1 -SkipBuild` 恢复普通服务。

本轮复用既有 JDK/Maven/Node/Edge/Playwright/Gatling；未更新或重装 Docker、WSL、Git。涉及框架行为时核对了 Spring Framework 6.2.19 官方源码中的 `ChannelRegistration`、`AbstractMessageBrokerConfiguration`、`ExecutorSubscribableChannel`、`OrderedMessageChannelDecorator`、`AbstractBrokerMessageHandler`。

## 仍需后续验证

- 固定 4 核 8GB Docker 环境中的 500 连接、100 条/秒、30 分钟测试。
- P99 不高于 180ms 的真实测量证据。
- 重复投递和断线补齐各 20 轮完整矩阵。
- 应用与数据库、Redis、RocketMQ 一体化 Docker 部署。
- 多网关进程间的消息分发和路由；当前仍为单 Java 进程。
