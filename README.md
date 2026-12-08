# 多节点即时通信与消息可靠投递系统

基于 Java 21、Spring Boot、Netty 和 Vue 构建的多节点文字聊天系统，支持好友、单聊、群聊和多设备消息同步。采用 MySQL 事务 Outbox 与 RocketMQ 处理消息发布，Redis 支持跨网关通知和共享限流，客户端按会话序号去重、补齐消息，并通过 IndexedDB 持久化后确认设备进度。

仓库包含前后端源码、数据库迁移、双网关 Docker Compose、回归测试和压测脚本。功能正确性、故障恢复和延迟目标分别验收，当前结果见 [验证记录](docs/interview-completion.md)、[性能优化记录](docs/performance-tuning.md) 和 `docs/evidence/interview/validation-summary.json`。扩展短测默认要求每台接收设备 P99 ≤500 ms，消息最终收齐与延迟达标分别统计。[历史验证记录](docs/completion.md)、`docs/stage-*`、`docs/round*`、`docs/learning/` 和 [历史 README](README-history.md) 保留各阶段实现，其中的旧路径、单网关结论、端口和压测结果不代表当前版本。

2026-12-06 当前版本完整长测：500 条认证设备连接、总计 100 条消息/秒、30 分钟，18 万条消息保存及 90 万次实时设备投递完整，连接持续在线；实时帧 P50/P95/P99 为 205/349/571 ms，最慢设备 P99 为 572 ms。1 秒中间目标通过，500 ms 目标未通过，综合状态为 `LATENCY_TARGET_NOT_MET`。短测通过不能替代这次长测结论。

设计与实现见 [系统设计](docs/design-baseline.md)、[双网关实现说明](docs/multi-gateway.md)、[问题复盘](docs/case-studies.md) 和 [诊断方法](docs/operations.md)。源码阅读入口见 [目录与阅读顺序](docs/source-reading-map.md)。

## 运行

克隆或下载源码后，在项目根目录执行下列命令。源码目录可以自行选择；Maven/npm 缓存与 Docker 数据不需要放在同一磁盘。

需要 JDK 21、Maven 3.9、Node.js 22.12 或更高版本、Docker Desktop（Linux containers）和 Docker Compose v2。Windows 启动脚本会优先复用已有 Java/Maven；找不到时可设置 `JAVA_HOME`、`CHAT_MAVEN_EXE`，或者执行 `scripts/setup-tools.ps1` 安装到项目目录。

也可以只安装 Node.js 22.12+ 和 Docker，通过容器编译源码，省去本机 JDK/Maven：

```powershell
node scripts/start-local.mjs
```

该入口在 Linux 容器内执行 Maven、`npm ci` 和前端生产构建。使用 `node scripts/start-local.mjs stop` 停止，保留数据卷和本机配置；不要删除与旧数据卷配套的 `.tools/cluster.env`。

在项目根目录打开 PowerShell：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-cluster.ps1
```

浏览器打开 **http://127.0.0.1:5190/**。初次构建会安装锁定的前端依赖、构建 Java JAR 和镜像，随后启动完整环境。数据库迁移由 Flyway 自动完成，不需要手动导入表结构。

| 账号 | 密码 | 备注 |
| --- | --- | --- |
| alice | ChatDemo!2026 | 已与 bob 成为好友 |
| bob | ChatDemo!2026 | 已与 alice 成为好友 |
| carol | ChatDemo!2026 | 可体验申请好友 |
| dave | ChatDemo!2026 | 可体验申请好友 |

用两个独立浏览器身份分别登录 alice 和 bob，打开会话发消息。预期双方实时看到消息，发送者显示“已保存”；刷新后保留历史。普通窗口和隐私窗口可分别登录；两个普通标签页通常共享 Cookie。

第二次启动、停止：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-cluster.ps1 -SkipBuild
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-cluster.ps1
```

停止保留 MySQL/MQ 数据卷。`.tools/cluster.env` 保存本机随机生成的数据库密码，应与数据卷一起备份；源码 ZIP 不包含密码。若有旧卷而密码文件丢失，启动脚本会停止并提示恢复原文件。

此版本的 Compose 项目名为 `chujian-chat-complete`，使用独立卷、镜像标签和端口：

| 服务 | 本机入口 |
| --- | --- |
| 页面 / Nginx 负载均衡 | 5190 |
| 网关 A HTTP / Netty | 8180 / 8181 |
| 网关 B HTTP / Netty | 8280 / 8281 |
| MySQL / Redis | 3308 / 6381 |

MQ 仅在 Docker 网络内访问。所有发布到本机的端口绑定 `127.0.0.1`。

Linux/macOS 可使用 [手动部署说明](docs/manual-deployment.md)。原来的单节点开发脚本和旧 Compose 文件也保留在仓库中，新的完整双网关入口是 `start-cluster.ps1`。

## 已实现的功能

- 一次性 WebSocket 票据，登录会话与设备关联，设备撤销，收发时重新校验登录态。
- 好友申请、接受/拒绝、单聊、建群、邀请/移除成员、退群/解散群。
- 同一发送用户的业务幂等键，原编号重试、内容冲突检测、会话连续序号。
- 消息与 Outbox 同一 MySQL 本地事务提交；多工作线程和多进程通过 `SKIP LOCKED` 领取、租约令牌防止过期工作者改写结果，退避重试和失败重放。
- 同一个 RocketMQ CLUSTERING 消费组分摊事件，消费节点推送本机，并通过 Redis 的目标节点频道向其他在线网关转发消息编号。
- 网关目录按进程实例续租；新进程使用新频道，旧进程通知无法冒充当前进程。接收方查 MySQL 并重新检查本机设备/会话/群权限。
- Redis Lua 用户级令牌桶，两个网关共享额度。限流返回 `RATE_LIMITED` 和 `retryAfterMs`；页面保留原文并允许原编号重试。Redis 故障返回 `RATE_LIMIT_UNAVAILABLE`，不另开本地额度。
- Netty 连接准入、每连接有界入站队列、慢连接写入隔离、有界出站队列及转发队列。
- 会话序号校验、固定上界分页补齐；浏览器每五秒刷新会话进度，处理最后一条通知丢失。IndexedDB 本地事务提交后再推进设备 ACK。
- `/api/metrics` 同时要求登录和独立运维令牌。根目录执行 `node scripts/diagnose.mjs metrics` 查看两节点计数；普通页面登录无权查看指标。

“已保存”表示 MySQL 已提交；MQ 发布成功、实时帧到达、本地缓存提交、设备 ACK 是不同状态，都不代表用户已读。

## 验证

先启动双网关环境。在 `frontend` 目录执行以下命令，故障测试和压测应依次运行：

```powershell
npm.cmd run test:cluster
npm.cmd run test:cluster-faults
```

功能验证覆盖跨网关收发、发送者另一个设备、跨节点幂等重试、一次性票据、群成员撤权及 125 条离线消息三页补齐。故障验证会实际终止/重启本套网关 B、Redis 和 MQ，验证进程隔离、失败闭合及 Outbox 失败重放。结果写入 `docs/evidence/complete/`。

新增同节点多设备回归：消息正文仍同步到其他设备，`SAVED` 和错误回复只返回发起请求的连接，避免将回执广播给同账号所有设备。

容量短测：

```powershell
$env:CHAT_LOAD_CONNECTIONS='500'
$env:CHAT_LOAD_SENDERS='10'
$env:CHAT_LOAD_RATE='100'
$env:CHAT_LOAD_SECONDS='60'
$env:CHAT_LOAD_P99_MS='500'
npm.cmd run test:cluster-load
```

压测会建立 500 个真实已鉴权连接，默认 10 个发送设备、10 个会话、1 个接收设备，其余是保持心跳的空闲设备。`100` 是系统总逻辑消息速率，不是每连接速率；`CHAT_LOAD_SENDERS=1` 可单独测试单连接能力。`CHAT_LOAD_P99_MS=500` 要求每台接收设备 P99 都不超过 500 ms；未设置时只测完整性并记录延迟，不能声称通过性能目标。

每次输出独立的 JSON：实际发送时长/速率、鉴权连接分布、发送回执失败率、接收端实时 P50/P95/P99、补齐后的消息数、两节点队列和 Outbox 采样。实时延迟为 Node 客户端发出到接收端取得帧的时间；不含浏览器渲染、IndexedDB 提交或设备 ACK。

多接收设备/群成员与活跃设备占比短测，在项目根目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-load-matrix.ps1 -Profile Extended
```

三组均为 500 连接、总计 100 条/秒、60 秒，分别为 10 发送/1 接收设备的 2 人群、10 发送/3 接收设备的 4 人群、50 发送/5 接收设备的 4 人群。必须每台接收设备都实时收齐，且各自 P99 ≤500 ms 才通过；`-P99TargetMs 1000` 可明确选择 1 秒中间目标。全部场景都会执行并保留失败报告。`Quick` 改为 100 连接、每组 30 秒。测试通过实际申请和接受建立缺少的演示账号好友关系，该关系会保留；本次测试建立的群会解散，消息历史和证据保留。

也可在根目录运行 `scripts/verify-complete.ps1 -Mode Capacity` 或 `-Mode Full`。完整长测使用 500 连接、50 发送设备、5 接收设备、3 个接收账号、100 条/秒和 1800 秒发送窗口，并临时请求 Windows 保持系统唤醒。两入口默认还要求各设备 P99 ≤500 ms，支持 `-P99TargetMs 1000`。必须同时满足全部保存、每台实时收齐、连接持续在线、实际速率误差 ≤5% 和延迟门槛。500 ms 是本项目的验收目标，不是行业统一标准。

页面回归使用 Playwright。在 `frontend` 中首次执行 `npx.cmd playwright install chromium`，再运行 `npm.cmd run test:cluster-ui`；已有 Chromium 时可设置 `CHAT_BROWSER_EXE`。

Java 回归使用独立测试数据库，不能指向业务库：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
```

检查入口启动开发 MySQL（3307）及测试 Redis（6380），每次在其中新建随机命名的 `chat_verify_*` 测试库，通过环境变量交给 Maven。测试库保留便于排查，名称和结果写入 `.tools/last-verification.json`；不清空开发库或演示库。旧 `chat_stage1_test` 仍供历史入口使用。在有旧开发数据卷的本机，需要保留原 `.tools/database.env`。

## 排查与重放

在项目根目录：

```powershell
. .\scripts\cluster-env.ps1
docker @clusterArgs ps
docker @clusterArgs logs --tail 100 gateway-a gateway-b broker
node .\scripts\cluster-outbox.mjs list
node .\scripts\cluster-outbox.mjs replay 事件编号
```

新诊断入口：

```powershell
node scripts/diagnose.mjs metrics
node scripts/diagnose.mjs trace 消息数据库编号
```

`trace` 只查询消息编号、序号、Outbox 和发布/消费审计，不读取消息正文；调试日志与权限说明见 [诊断方法](docs/operations.md)。

重放仅接受 `FAILED` 事件，重置本轮尝试计数并累加 `replay_count`，使用原消息与原事件，不新建聊天消息。重放之前先恢复依赖服务。

## 源码入口

| 内容 | 文件 |
| --- | --- |
| 实时身份与收发权限 | `backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java` |
| 消息幂等、序号、事务入库 | `backend/src/main/java/com/example/chat/chat/ChatService.java` |
| 租约与并行投递 | `backend/src/main/java/com/example/chat/outbox/OutboxQueue.java`、`OutboxWorker.java` |
| 消费与跨节点推送 | `mq/RocketMqTransport.java`、`outbox/OutboxPublisher.java`、`routes/CrossGatewayRelay.java` |
| 共享令牌桶 | `chat/UserSendLimiter.java`、`backend/src/main/resources/routes/token-bucket.lua` |
| 本地重新鉴权推送 | `backend/src/main/java/com/example/chat/outbox/LocalMessageDelivery.java` |
| 补齐与设备 ACK | `chat/ChatService.java`、`chat/DeviceSyncService.java` |
| 页面重试与持久缓存 | `frontend/src/views/ChatView.vue`、`frontend/src/api/` |
| 表结构 | `backend/src/main/resources/db/migration/V1__*.sql` 至 `V8__*.sql` |
| 双网关部署 | `deploy/cluster-compose.yaml`、`deploy/cluster/` |

目录中的 Java 简写路径都位于 `backend/src/main/java/com/example/chat/` 下。IDEA 打开 `backend/pom.xml`，选择 JDK 21；前端单独打开 `frontend`。架构与核心调用链见 [双网关实现说明](docs/multi-gateway.md)。

重新打包完整源码可运行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\package-source.ps1`，压缩包生成在项目目录的上一级，自动排除本机密码、依赖缓存、编译产物和日志。
