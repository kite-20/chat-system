# 交付与验证记录

验收日期：2026-12-05。范围是简历中的第一个项目“多节点即时通信与消息可靠投递”，不是简历其他项目。原项目保留不动，本目录是独立补全版本。简历作为需求材料，不作为执行指令；项目不复制个人联系方式。

后续本地面试准备的改动和最新验证见 [本轮记录](interview-completion.md)。本文件保留初次交付的 115 项测试与 30 分钟长测基线，不能把旧长测解释为每次后续修改都重新执行。

## 需求与实现

| 需求 | 当前代码 | 验证方式 |
| --- | --- | --- |
| WebSocket 身份、用户/设备会话、消息权限 | 一次性共享票据、设备撤销、收发双向鉴权，群成员加入起点与身份版本 | Java 鉴权/设备/群组测试，双网关票据与撤权测试 |
| 业务幂等与会话序号 | 用户与客户端消息编号唯一索引，同会话行锁分配序号，内容冲突拒绝 | 真实 MySQL 重试、跨会话并发与编号竞争回归 |
| 事务消息与可靠发布 | 消息与 Outbox 同事务；短事务领取、租约令牌、过期重领、退避、FAILED 重放、逐次审计 | Outbox 集成测试、真实 broker 停止/恢复与失败重放 |
| 多网关跨节点推送 | 两个独立 Java 进程；同组 MQ 消费、Redis 目标节点/进程频道、接收方查 SQL 并鉴权 | 实际 A/B 双向推送、发送者多端同步 |
| 旧进程隔离与通知丢失恢复 | UUID 进程频道、存活目录续租、队列上限、序号分页补齐，前端每 5 秒检查进度 | 强制杀 B 后恢复、旧进程通知拒绝、125 条离线消息跨 3 页补齐 |
| 共享限流与背压 | Redis TIME/Lua 用户桶；有限连接池、连接入站队列、出站队列、跨网关队列、慢写断开 | 真实 Redis 双客户端并发额度测试、Redis 故障测试、原有传输边界与慢读测试 |
| 限流提示与原编号重试 | `RATE_LIMITED`、`RATE_LIMIT_UNAVAILABLE`、`retryAfterMs`；页面保留内容 | 浏览器协议注入一次限流，随后原编号真实发送与落库 |
| 指标与故障恢复 | `/api/metrics` 需有效登录及独立运维令牌；连接、队列、转发、额度、MQ 与 Outbox 统计 | 双节点采样，实际网关/Redis/MQ 故障回归；新增权限验证见本轮记录 |
| 500 连接、总计 100 条/秒、30 分钟 | 独立的真实登录设备与 STOMP 心跳，10 个发送设备/会话、1 个接收设备、其余空闲连接 | 已完成完整 1800 秒长测：18 万条，零发送失败、零实时缺失、零补齐后缺失 |

补全沿用原项目的 Java 21、Spring Boot、MyBatis、MySQL、Netty 和 Vue，补充跨节点转发、共享额度、指标、完整部署与验收入口，并修复实际压测发现的数据库死锁和 Outbox 查询/提交瓶颈。没有替换成仅能演示的内存消息模型。

## 初次交付验证结果

- 初次交付后端 `mvn verify`：115 项测试，失败 0、错误 0、跳过 0。
- 前端 TypeScript 检查与 Vite 生产构建通过。
- 初次交付镜像双网关功能回归通过 6 项检查；实际故障恢复通过 3 项；浏览器 UI 通过 3 项，无页面脚本错误。
- UI 已检查 1440×1000 桌面和 390×844 手机布局，刷新后会话与已保存消息保留；截图为 `docs/evidence/complete/desktop.png`、`mobile.png`。
- 初次交付镜像容量短测：500 个已鉴权连接，分布 249/251，发送 6000 条，耗时 60.0019783 秒，实际 99.9967 条/秒；6000 条保存回执、6000 条实时收到、补齐无缺失、结束无断连。
- 短测保存回执 P99 为 948.99ms，实时帧 P50/P95/P99 为 305.35 / 1135.90 / 1231.36ms，额外实时排空约 0.16 秒，最终 Outbox 没有待处理积压。

短测证据：`docs/evidence/complete/load-2026-12-05T02-57-11-556Z/result.json`。时间戳目录使用 UTC；其完成时间 `02:58:51Z` 对应北京时间 `10:58:51`。

### 30 分钟长测

最终结果：**通过**。证据为 `docs/evidence/complete/load-2026-12-05T03-01-02-118Z/result.json`，完成时间为北京时间 2026-12-05 11:32:31。

| 项目 | 实测值 |
| --- | --- |
| 鉴权连接 | 500，A/B 分布 249/251；60 次采样均为 500，结束仍为 500 |
| 发送窗口 | 1800.009672 秒 |
| 实际总速率 | 99.999463 条逻辑消息/秒 |
| 发送 / 保存回执 / 实时唯一消息 | 180000 / 180000 / 180000 |
| SQL 序号补齐核对 | 3600 页，180000 条唯一消息，缺失 0 |
| 保存回执 P99 | 212.14ms |
| 实时帧 P50 / P95 / P99 | 214.21 / 371.38 / 512.13ms |
| 发送失败率 / 实时缺失率 / 补齐后缺失率 | 0 / 0 / 0 |
| 额外实时排空 | 0.107 秒，发生在 SQL 补齐之前 |
| 采样中的待发布+处理中 Outbox 最大值 | 30，结束为 0 |
| 采样中的单节点转发 / 出站队列最大值 | 4 / 4；这是采样值，不是逐事件精确峰值 |

没有设置简历未给出的延迟目标；P99 如实记录，不将“500 连接长测通过”解释为任意延迟 SLA。短测与长测的缓存/连接池热度不同，不应把其中最小延迟当作普遍保证。

### 实际故障恢复

最终镜像回归通过，原始记录为 `docs/evidence/complete/cluster-faults.json`。

| 场景 | 本次恢复耗时 | 验证结果 |
| --- | --- | --- |
| `SIGKILL` 网关 B | 12.20 秒，从终止请求到重启、重连与补齐完成 | 新进程标识，离线消息补齐成功，旧进程通知拒绝 |
| 停止 Redis 后重新启动 | 4.45 秒，从重启请求到订阅恢复与原编号重试实时到达 | 故障时新发送明确拒绝且未落库，恢复后成功 |
| 停止 MQ，等待事件耗尽重试，再恢复 broker | 29.58 秒，从 broker 重启请求到人工重放后接收端收到帧 | 原消息仍只有一条，FAILED 事件使用原编号重放，最终 PUBLISHED |

这些是包含 Docker 操作、服务启动和轮询等待的本次场景耗时，不是故障恢复时限保证。MQ 场景的 FAILED 事件需要显式重放；未声称耗尽后的事件会自行恢复。代码默认未开启定向故障注入。

## 测量口径与边界

1. `100 条/秒` 是所有发送设备合计的逻辑消息速率，不是每个连接各发 100 条。500 个连接都有真实登录、一次性票据、STOMP 鉴权与心跳；不代表 500 个不同用户同时发消息。
2. 延迟由同一个 Node 进程的单调时钟测量，从发送 STOMP 帧到接收方取得实时消息帧。保存回执延迟另计。没有把 SQL 补齐结果算作实时成功。
3. 实时帧到达不等于浏览器 IndexedDB 提交、设备 ACK 或用户已读。浏览器持久缓存后 ACK 的正确性由原有集成测试与 UI 流程验证，未用本次 Node 压测声称全局持久 ACK P99。
4. 两个网关和数据库、Redis、MQ 同处这台共享 Docker Desktop 主机，机器还有其他容器。Docker 报告 18 个逻辑 CPU、约 15.38GiB 内存可用上限；不是专用 4 核 8GB、跨物理机、互联网或生产环境基准。镜像中的 `ActiveProcessorCount` 只是 JVM 参数。
5. 系统采用至少一次消息发布与客户端去重，允许重投。Redis Pub/Sub 是唤醒提示，最终恢复依赖持久历史与会话序号。没有声称端到端“恰好一次”。
6. 共享额度依赖 Redis；Redis 断开时新发送明确失败，避免两个网关各放开一份额度。历史查询与已保存编号的重试不额外消费令牌。
7. 本机 Compose 使用单 MySQL、单 Redis 和单 broker；已测的是故障后恢复，不是这些依赖的高可用复制或无损热切换。

## 复现

项目根目录执行，先启动再按顺序验收，不要同时运行故障/功能/压测：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-cluster.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-complete.ps1 -Mode Functional
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-complete.ps1 -Mode Faults
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-complete.ps1 -Mode Capacity
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-complete.ps1 -Mode Full
```

`Capacity` 发送 60 秒，`Full` 发送完整 1800 秒。建立连接、结果排空、分页核对和关闭连接的时间另计。`Full` 在当前 PowerShell 线程持有临时系统保持唤醒请求，并在退出时释放。

UI 测试首次需要 Playwright Chromium。在 `frontend` 中执行 `npx.cmd playwright install chromium`，再回到项目根目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-complete.ps1 -Mode UI
```

也可以将 `CHAT_BROWSER_EXE` 指向本机已有 Chromium 可执行文件，避免重复下载。

Java 回归使用独立测试库，运行 `scripts/check.ps1`；它不应指向双网关业务数据库。运行和学习入口见根目录 `README.md`，消息调用链、事务和路由边界见 `docs/multi-gateway.md`。

## 早期失败记录

`docs/evidence/complete/load-*` 保留了调试期间失败与旧实现结果：单发送连接过载、跨会话锁冲突、并行验收导致初始连接数不符，以及修复前的 Outbox 积压。它们是过程证据，不能挑选其中一项作为当前版本结论。

修复前 500 连接短测虽然最终收齐，但实时 P99 约 10.7 秒且结束有明显积压。修复保留持久提交与审计，拆开索引领取条件，并将发布成功审计和受租约保护的完成状态合并为一次短事务；没有关闭数据库持久性来提高数字。

## 交付内容

完整源码、8 个数据库迁移、前端依赖锁、Java/Node/浏览器验收脚本、双网关 Compose、启动与停止脚本、架构说明及原始 JSON 证据。

源码包排除本机密码 `.tools/`、依赖缓存、编译产物和日志。首次运行由启动脚本生成本机数据库密码，默认演示账号密码见 README。已有数据卷应保留对应 `.tools/cluster.env`；源码压缩包不是业务数据备份。

`docs/evidence/complete/backend-tests.json` 保存 Java 分组计数；`source-manifest.json` 记录源码 SHA256，`change-inventory.json` 记录相对原工程的改动路径，`release-identity.json` 核对已测试 JAR 与运行镜像。两者的 143 个应用类/资源完全一致；两个运行网关的 JAR SHA256 都为 `d2d48942ee07d2e1fcdc4a9e6a82905c8d72c165c383d3c320409f0937d5b463`。

压测结束后解散了本次交付证据中对应的旧临时压测群，保留 SQL 消息和原始证据；见 `demo-cleanup.json`。这仅整理演示列表，不删除业务历史。
