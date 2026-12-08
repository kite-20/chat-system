# 双网关实现与学习说明

## 一条消息的完整流程

1. 浏览器用 Cookie 申请一次性票据。票据与用户、登录会话绑定，保存在共享 MySQL。A 签发的票据可以在 B 使用，但只能消费一次。
2. Netty 收到 WebSocket 帧，放入此连接的有界队列，由此连接独立工作线程顺序处理。STOMP 的入站拦截器核实当前登录态和允许的目的地址。
3. `ChatSocketController.send` 调用 `ChatService.sendAuthenticated`。事务锁定登录会话，随后锁定会话行，检查当前成员资格。
4. `ChatService.send` 查找相同用户和 `clientMessageId`。已保存且内容一致时直接返回原消息；内容改变时报冲突。新消息才向共享令牌桶申请一个 token。
5. 令牌桶在 Redis 的一段 Lua 中完成读、补充、扣除和过期设置，以 Redis `TIME` 为统一时钟。A/B 都使用同一用户键，不会各发一份额度。Redis 故障直接拒绝新写入；历史、补齐和已保存消息的幂等查询仍依赖 MySQL。
6. 通过限流后，更新 `last_seq`，插入消息并插入 Outbox；这些写入使用同一个 Spring 事务。只有事务成功返回，控制器才发送 `SAVED` 回执。
7. 两个网关的 Outbox 工作者均可领取事件。短事务使用 `FOR UPDATE SKIP LOCKED` 和新租约令牌；网络发布在事务外。`PUBLISHED` 更新必须匹配当前未过期的令牌。
8. RocketMQ 中两个网关使用同一个 CLUSTERING 组，某条事件通常只交给其中一个消费者。消费者先检查事件与数据库消息映射，随后推送本机并遍历存活网关目录。
9. 向每个远程进程的频道发布只含版本、目标进程、消息编号、会话编号和序号的通知。接收者先进入有界转发队列，再从 MySQL 读取真实消息并核实编号和序号。
10. `LocalMessageDelivery` 选择本机在线会话成员。出站拦截器在实际发送前再次核实设备登录态、当前成员资格和加入起点。
11. 前端按消息编号去重、按序号排序。缺口、重连和会话列表中的更大序号都会触发分页补齐。浏览器持久缓存提交成功后才确认设备进度。

```mermaid
flowchart LR
    Browser["发送设备"] -->|"一次性票据 / STOMP"| Gateway["Netty 网关 A 或 B"]
    Gateway --> Limit["共享 Redis Lua 额度"]
    Limit --> SQL["同一事务：消息、会话序号、Outbox"]
    SQL --> Worker["租约工作者"]
    Worker --> MQ["RocketMQ"]
    MQ --> Consumer["其中一个网关消费"]
    Consumer --> Local["本机重新鉴权推送"]
    Consumer --> Channel["Redis 目标进程频道"]
    Channel --> Remote["另一个网关：查 SQL、鉴权、推送"]
    Local --> Receiver["接收设备"]
    Remote --> Receiver
    Receiver -->|"缺口、重连或定时检查"| Sync["按序号分页补齐"]
    Sync --> SQL
```

图中的额度检查发生在发送事务内部，但 Redis 不参与 MySQL 提交；数据库回滚时不会返还已扣 token。实时通知丢失后，补齐直接读取 SQL 历史，不依赖重新消费 MQ。

Java 基础对应关系：Lua 类似把一段“读余额、算余额、扣余额”的方法整体交给 Redis 执行；Spring 事务类似把多条 JDBC 操作放在同一连接的 `commit/rollback` 之间；Pub/Sub 只负责唤醒另一个进程，消息内容和访问权限最终由数据库决定。

## 节点与进程标识

`gateway-a`、`gateway-b` 是部署节点名称，进程每次启动还会产生独立 UUID。节点频道形如：

```text
chujian:chat:gateway:v1:node:gateway-b:<process-uuid>
```

目录中每个进程的记录有 6 秒 TTL，每 2 秒续期，只有订阅成功后才登记。崩溃后旧目录项到期；重启后频道也变化。即使旧通知误投到新频道，载荷中的目标进程不同也会被丢弃。优雅退出只清除本进程持有的精确键。

当前双网关采用节点级通知扇出：每条事件通知所有存活的其他网关，各网关仅推送本机真实有权限的连接。连接登记仍保留用户、设备和进程信息；这里没有另建按用户分片的路由服务。双节点场景只需一次远程发布，代价明确；增加大量节点时应重新评估目录查询和扇出规模。

## 通知不是持久消息

Redis Pub/Sub 没有持久确认，订阅断开、进程崩溃、队列满都可能使通知丢失。`PUBLISH` 返回订阅者数量也不代表对方已处理，更不代表用户已读。

系统保留 MySQL 历史和会话序号，浏览器每 5 秒获取会话进度。即使会话最后一条通知丢失、后面没有新消息，仍能通过最新 `lastSeq` 发现差距。补齐每页重新鉴权并固定本轮上界，不追着不断新增的消息无限翻页。限流不限制历史与补齐接口。

转发 Redis 调用失败时，MQ 消费返回重试；本机或其他节点可能已推送，所以重复是正常情况。重试耗尽后，设备仍可补齐；需要运维排查 MQ 的重试/DLQ。不要将消费审计里的 `RETURN_SUCCESS` 解读为设备收到。

## 过载控制

| 层级 | 默认边界 | 达到边界后的行为 |
| --- | --- | --- |
| 传输准入 | 每网关 512 TCP 连接 | 拒绝新增连接 |
| 每连接入站 | 256 帧且最多 256 KiB | 关闭该连接，客户端按原消息编号重试 |
| 用户发送额度 | 容量 200、每秒补充 120 | `RATE_LIMITED`，给出建议等待毫秒数 |
| Redis 命令连接 | 16 条，无无限等待队列 | 明确拒绝新发送或 MQ 请求重投 |
| 共享出站执行器 | 4 工作者、200 个排队任务 | 发布工作者承担任务，施加背压 |
| 跨网关通知队列 | 512 条 | 丢弃提示并计数，序号补齐恢复 |
| 单连接出站/写时限 | 256 KiB、10 秒 | 关闭慢连接，其他连接继续工作 |
| Outbox 工作者 | 双网关部署每节点 8 个，无本地排队；开发默认 4 个 | 暂不领取更多事件 |
| MQ 消费工作者 / SQL 连接池 | 双网关每节点 8 / 32；SQL 两节点合计最多 64 | 等待受连接池超时限制，不无限增加并发 |

令牌在 MySQL 提交前消耗。之后若数据库回滚，不返还 token，避免补偿竞争导致超发；用户稍后用同一编号重试即可。已保存的原编号重试在扣 token 之前返回，不重复消耗额度。

## Outbox 查询调整

原领取语句把待发布和过期租约合在 OR 中，再按主键排序。实际 `EXPLAIN` 显示使用主键扫描，随着 `PUBLISHED` 增多会重复检查历史。

当前优先用 `idx_outbox_lease(status,lease_until,id)` 领取过期任务，再用 `idx_outbox_available(status,available_at,id)` 领取已到期待发布任务，按相应时间和编号排序。两条语句各有 `SKIP LOCKED`，保留短事务、退避时间和过期工作者隔离。没有修改历史迁移文件，也没有通过增大消息队列掩盖吞吐问题。

MQ 返回 SEND_OK 后，发布结果审计和受租约令牌保护的 Outbox 完成状态现在使用一次短事务提交，减少每条发布的一次独立提交。网络调用仍在事务外；仍保留独立的尝试开始记录，进程中断和未知结果可以追溯。故障注入的“确认后暂停”分支单独记录 SEND_OK，故意不改 Outbox，用于模拟返回后、完成状态落库前中断。

发送路径还修复了实际死锁：原 `findByClientId` 的 `JOIN users ... FOR UPDATE` 连用户行也加了排他锁，未命中时还可能产生间隙锁。同一用户跨多个会话发送，出现用户行和消息唯一索引之间的锁环。现在采用 READ COMMITTED 的发送事务，幂等查询是非锁定读；同会话由会话行锁串行化，不同会话的相同业务键由唯一索引裁决。发生跨会话键冲突时回滚本次序号更新并返回 `CLIENT_MESSAGE_ID_CONFLICT`。新增真实 MySQL 并发测试检查多个会话独立发送及竞争同一业务键。

## 监控边界

`/api/metrics` 同时需要有效登录和独立的 `X-Chat-Ops-Token`；未配置 token 时关闭访问。返回聚合数据，不返回票据、Cookie、密码、消息正文或完整用户连接清单。连接/队列/转发/限流数据属于被请求的当前网关；Outbox 状态来自共享数据库。通过 Nginx 访问时两次可能落到不同节点，应观察 `gateway.nodeId`。本机可运行 `node scripts/diagnose.mjs metrics`，详情见 `docs/operations.md`。

原 `DeliveryLatencyRecorder` 使用进程内单调时钟，只能完成同进程收包到异用户设备 ACK 的测量；双网关分散处理时可能没有完整样本。字段名为 `localProcessAckSamples`，不据此宣称全局投递 P99。新压测客户端使用同一 Node 进程测量两个网关之间的端到端时间，并分别记录实时结果和补齐结果。

## 官方资料

- Redis Pub/Sub delivery semantics: https://redis.io/docs/latest/develop/pubsub/
- Redis Lua scripting: https://redis.io/docs/latest/develop/programmability/eval-intro/
- Redis TIME: https://redis.io/docs/latest/commands/time/
- RocketMQ consumer load balancing: https://rocketmq.apache.org/docs/featureBehavior/08consumerloadbalance/
- MySQL locking reads / SKIP LOCKED: https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html

本文中的架构边界以本项目实现和测试为准。
