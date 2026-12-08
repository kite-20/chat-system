# 本地诊断与故障排查

## 指标访问

新版本 `/api/metrics` 同时要求有效登录 Cookie 和 `X-Chat-Ops-Token`。普通登录不够；不配置 `app.operations.token` 时关闭访问。启动脚本在 `.tools/cluster.env` 生成 48 字符随机 token，只供本地运维脚本使用，不写进 Vue 的构建配置。

根目录执行：

```powershell
node scripts/diagnose.mjs metrics
```

命令使用演示账号创建临时登录，分别查询两个节点，结束后退出该登录。它不展示凭据，也不替代公网系统的管理员账号、TLS 或独立管理网络。可用 `CHAT_DEMO_PASSWORD` 覆盖演示密码。

| 观察项 | 解释与排查方向 |
| --- | --- |
| `authenticatedConnections` | 当前节点认证设备数。两个节点相加；不要把一次峰值当成持续在线。 |
| `publishers.active / limit` | 正在运行和允许的 Outbox 发布工作者，不是 MQ 服务器吞吐量。 |
| `polling.claimed / emptyProbes` | 当前进程累计领取及空探测次数；比较时间差可观察空轮询成本。 |
| `databasePool.active / idle / total / waiting` | Hikari 连接池采样，`waiting` 持续升高时查连接占用与慢 SQL；单次为 0 不能证明整轮无等待。 |
| `outbox`、`oldestPendingSeconds` | 按状态的全局数量及最老未完成事件年龄。量和年龄一起持续升高时检查 MQ、SQL 和发布错误。 |
| `outbound.queued / callerRuns` | 发送执行器积压及背压触发累计次数。累计值需要按时间取差，不能直接作为当前错误数。 |
| `gateway.queueDepth / dropped / failures` | 转发队列和通知丢弃/失败。丢弃通知不等于丢失 SQL 消息，但意味着实时性受损，需要结合补齐观察。 |
| `gateway.directoryFresh / subscribed` | 本节点目录续租与订阅状态。Redis 恢复后需两者正常。 |
| `gateway.deliveryThreads / activeDeliveries` | 固定转发处理并发及当前占用。默认 4，最大可配置 8；等待队列仍独立有界。 |
| `localDelivery.targetedSessions / skippedUnsubscribedSessions` | 正文定向投递尝试及跳过的未订阅会话，均为本进程累计数。实际是否到帧/持久化需由设备检查，不由目标数证明。 |
| `rateLimit.limited / unavailable` | 正常额度拒绝与 Redis 不可用分开统计。 |

脚本只输出观察值，不在没有约定 SLA 的情况下自动编造告警阈值。建议演示时同时展示发送回执、实时接收与 Outbox，避免只看一个平均延迟。

`pipelineTimings` 提供领取（含事务代理返回）、MQ 发布/消费、本地接收者筛选/入队、跨节点队列等待/处理，以及出站入队前和处理前校验耗时。每个节点、每个阶段只保留最近 2048 个样本；`p99RecentMs` 是近期阶段 P99，`maxMs` 是该进程生命周期最大值。不同阶段样本和起止点不同，不能把它们的 P99 相加成端到端 P99，也不能用近期窗口代替整轮压测。

`node scripts/profile-load.mjs LABEL 60` 会运行固定的 500/50/5/3、100 条/秒诊断负载，采集 MySQL statement digest 差值、审计时间戳和容器资源到 `docs/evidence/performance/`。诊断脚本默认不设延迟通过门槛；最终验收使用 `run-load-matrix.ps1`。SQL 的插入到审计时间包含事务工作，并非精确的提交到设备时间；digest 差值还包含登录、建群和补齐。与故障、浏览器、构建和其他负载顺序执行，避免测量互相干扰。

## 跟踪单条消息

```powershell
node scripts/diagnose.mjs trace 123
```

将 `123` 替换为消息数据库 ID。此只读命令通过本项目 Docker MySQL 查询消息序号、Outbox、最近 20 次发布和消费审计，不读取消息正文或登录凭据。非法 ID 会在运行 SQL 前拒绝。

步骤：

1. 没有消息行：先检查发送错误、登录/成员权限、限流和数据库事务。
2. 有消息及 `PENDING/PROCESSING`：检查尝试次数、下次可用时间、租约和最老等待年龄。
3. `FAILED`：先恢复依赖，再使用 `node scripts/cluster-outbox.mjs replay EVENT_ID`，只重放原事件。
4. `PUBLISHED`：只证明发布被确认且状态落库，继续看消费审计和跨网关通知。
5. 消费处理成功但设备没有实时消息：检查登录、订阅、成员变更、慢连接和转发丢弃，再确认序号同步能否恢复。

## 调试日志

在 PowerShell 根目录执行：

```powershell
$env:CHAT_TRACE_LOG_LEVEL='DEBUG'
node scripts/start-local.mjs
```

需要复用本机产物时也可执行 `scripts/start-cluster.ps1 -SkipBuild`，前提是镜像已包含当前代码。变更环境会重新创建网关并短暂断开现有连接。

日志包含：

- `chat_stage=MQ_SEND_OK`：事件 ID、消息 ID、尝试次数、MQ ID。
- `chat_stage=RELAY_SENT`：消息、会话、序号、源/目标节点与订阅者数。
- `chat_stage=RELAY_HANDLED`：远端通知校验通过并执行本地推送。
- `chat_stage=LOCAL_ENQUEUED`：进入本地发送路径的授权用户数，不能解释成设备收到或已读。

消息正文、Cookie、token 和密码不进入这些日志。默认 INFO 避免每条消息打印调试信息；操作完成后移除 `CHAT_TRACE_LOG_LEVEL` 并再次启动恢复。

`node scripts/verify-diagnostics.mjs` 自动重启本项目两个网关切换 DEBUG、发送一条跨节点消息、检查四种日志标记和 trace 的正文/凭据排除，再恢复调用前的日志配置。它会断开现有连接，必须与功能、故障、UI 和负载测试顺序执行；结果写入 `docs/evidence/interview/diagnostics.json`。
