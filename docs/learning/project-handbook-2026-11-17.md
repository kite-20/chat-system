# 多端即时通信系统开发实战手册

从需求分析到消息可靠性 多端同步与部署验证

版本日期：2026 年 11 月 17 日。适合有 Java 基础、希望读懂并继续开发本项目的学习者。

这套系统叫“初见”，是一个支持登录、好友申请、单聊、群聊、历史记录和多个浏览器设备同步的文字聊天项目。当前实现已经把消息保存、后台投递、本地缓存、设备确认和断线补齐串起来，也保留了真实测试记录。它采用单 Java 进程部署，尚未实现跨节点消息转发；目标性能“500 连接、100 条消息每秒、持续 30 分钟、P99 180ms”仍未通过。

阅读时始终围绕一个问题：**Alice 在电脑 A1 上发了一句话，Bob 为什么能收到，Alice 的电脑 A2 为什么也能看到，任何一端断线后又怎样找回？** 理解这条链路，才能把各个技术组件连成一个系统。

正文里的会话号、消息号和序号示例均用于说明机制，不要求与你数据库的实际编号一致。代码片段注明“简化”时，只展示关键逻辑；完整行为以链接中的源码为准。本文按便于学习的顺序还原实现过程，实际迭代记录见第 20 章。

## 1 项目背景与真正要解决的问题

### 1.1 为什么做聊天系统

聊天看起来只是“发送文本，再显示文本”，实际涉及多个独立系统：浏览器内存、浏览器本地数据库、网络连接、Java 服务、MySQL 和消息队列。它们不会同时成功，也不会同时失败。

例如，MySQL 已经提交了“你好”，但发给发送者的确认在网络中丢失。此时页面看到超时，不能据此认定保存失败。如果用户重新发送时换了一个请求编号，数据库就可能出现两条“你好”。再如，Bob 页面上已经显示消息，但浏览器本地事务随后失败；如果此刻提前告诉服务器“设备已经处理”，重开浏览器时就可能缺失消息。

这个项目的价值在于，把这些“结果不一致”的情况显式处理，而不只完成正常网络下的聊天。

### 1.2 项目面向什么场景

当前场景是小规模文字聊天和工程学习。普通用户能够登录、搜索用户、申请好友、打开单聊、创建群聊、查询历史；群主能够邀请和移除成员、解散群；同一用户能够在多个独立浏览器身份中登录，并分别维护同步进度。

“多端”在当前实现里主要指多个浏览器设备身份，不是已经开发了 Android、iOS 和桌面原生客户端。群人数上限为 50，消息正文最多 2000 个 Java/JavaScript UTF-16 单元。项目没有实现语音视频、附件、消息撤回、用户已读、公网注册运营流程或超大群。

### 1.3 先理解五个业务承诺

1. **保存可核实。** 页面显示“已保存”时，含消息和待投递事件的 MySQL 事务已经提交。
2. **重试保持同一身份。** 同一次发送失败或结果未知时，继续使用原 `clientMessageId`，避免重复入库。
3. **读取和发送有权限边界。** 非成员、已退出群成员和已撤销设备不能继续借旧请求访问消息。
4. **实时连接允许失败。** WebSocket 提升及时性；断线后的完整性依靠数据库历史和同步协议恢复。
5. **设备进度分别记录。** A1 收到不等于 A2 收到；一个设备 ACK 不等于用户已读。

这些承诺都有实现条件和边界。后文会解释它们如何落到表、事务、连接和测试里。

## 2 技术栈与每种技术的职责

不要先背“用了哪些中间件”，先问每个组件解决了哪个具体问题。

| 技术 | 项目中的实际用途 | 需要掌握的知识 |
| --- | --- | --- |
| Java 21 | 后端业务、并发、每连接虚拟线程 | 集合、异常、线程、锁、接口、record |
| Spring Boot 3.5.16 | 应用启动、HTTP 接口、依赖注入、事务与定时任务 | Controller、Service、Bean、事务代理 |
| MyBatis 3.0.5 | 用注解 SQL 读写 MySQL | 参数绑定、结果映射、事务连接 |
| MySQL 8.4 | 用户、会话、消息、设备、ACK 和 Outbox 的事实存储 | 唯一索引、联合索引、行锁、事务 |
| Flyway 11.20.3 | 通过 V1 到 V8 逐步升级数据库 | 迁移脚本、历史校验、数据兼容 |
| Netty | 接收 WebSocket 连接，处理传输和连接资源限制 | Channel、Pipeline、事件循环、有界队列 |
| Spring WebSocket 和 STOMP | 解析实时应用协议，分发 SEND 与用户私有订阅 | CONNECT、SUBSCRIBE、SEND、目的地 |
| RocketMQ 5.3.2 | 把 Outbox 事件传递给实时推送消费者 | 生产、消费、重试、重复、消费进度 |
| Redis 7.4.7 与 Jedis | 可重建的在线连接登记和候选索引 | TTL、Lua、所有权、降级 |
| Vue 3.5.44 与 TypeScript | 聊天、好友、群组、设备页面与状态协调 | 响应式状态、组件、异步请求 |
| IndexedDB | 浏览器持久保存消息快照、草稿和未确认发送 | 本地事务、complete、abort、缓存隔离 |
| Docker Compose 与 Nginx | 编排完整演示环境，统一网页和接口入口 | 容器、网络、数据卷、反向代理 |
| JUnit 与 Spring Boot Test | 验证后端行为及真实数据库交互 | 事务回滚、并发、鉴权、失败测试 |
| Playwright 与 Gatling 3.16.0 | 浏览器验收、真实接收、连接与负载生成 | 场景、样本、断言、P99、证据 |

版本来自当前项目声明或部署配置，不代表对外推荐的“最新版本”。Netty、Jedis 等依赖由 Spring Boot 的依赖管理协调，不能只根据一个直接依赖推测完整运行版本。

**几个容易混淆的关系。** Spring Boot 是应用组织方式，Netty 是实时连接入口，它们一起运行在一个 Java 进程中。WebSocket 是传输通道，STOMP 是通道里的应用消息格式。RocketMQ 的消息队列和 Spring 的用户私有订阅队列不是同一个组件。MySQL 存业务事实，Redis 只给出可能在线的连接候选。

源码入口：[后端依赖声明](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/pom.xml)、[前端依赖声明](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/package.json)、[负载测试依赖声明](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/loadtest/pom.xml)。

## 3 总体架构与一条消息的完整旅程

### 3.1 系统由哪些部分组成

```text
浏览器 A1                 浏览器 A2                  浏览器 B
Vue + IndexedDB          Vue + IndexedDB           Vue + IndexedDB
     \                       |                         /
                 Nginx 统一入口 5180
                    /                 \
             /api HTTP                /ws WebSocket
                 |                          |
         Spring Boot 8080               Netty 8081
                 |                          |
                 +---- 同一个 Java 进程 -----+
                              |
                    STOMP 与业务 Service
                      /                 \
             MySQL 业务与进度         Redis 连接候选
                      |
                  Outbox 扫描
                      |
                  RocketMQ
                      |
                同进程 MQ 消费者
                      |
             权限复查与用户私有队列
                      |
              Netty 向各端推送
```

这是便于理解的组件图。消息保存不需要先成功写 Redis；消费者选择候选连接时才会使用 Redis。设备 ACK 通过 HTTP 回到 Java，再写 MySQL。

### 3.2 用一次发送串起所有组件

假设 Alice 的 A1 和 A2 都已登录，Bob 的 B 也在线，三端都已订阅自己的私有消息队列。

1. A1 生成随机 `clientMessageId`，记录正文和会话编号，将页面发送状态设为“发送中”。
2. A1 通过 STOMP 向 `/app/chat/send` 发送 JSON。
3. Netty 接受完整文本帧，先放入该连接有上限的入站队列。
4. 该连接的虚拟线程顺序取帧，交给 Spring STOMP 层。
5. 拦截器检查登录与目的地；Controller 调用 `ChatService.sendAuthenticated`。
6. Service 锁定有效登录和会话行，检查成员身份，判断是否为重复请求。
7. 新消息分配下一个会话序号，在同一个 MySQL 事务内写 `messages` 和 `outbox_events`。
8. 事务成功后，Controller 给发送者发 `SAVED` 回执。正常消息广播由 Outbox 负责。
9. 后台工作线程领取 Outbox 事件，向 RocketMQ 发布。同步发送返回 `SEND_OK` 后，尝试把事件标为 `PUBLISHED`。
10. MQ 消费者收到事件，查回 MySQL 的真实消息，筛选有效接收用户，再向用户私有消息队列提交。
11. 出站拦截器继续复查每个设备登录和消息可见范围，Netty 尝试发送。
12. A1、A2、B 按数据库消息 ID 去重，按会话 `seq` 排序；缺口由同步接口补齐。
13. 各端把消息和连续游标在同一个 IndexedDB 事务中提交。
14. 本地事务成功后，各端领取服务端批次，核对磁盘中的消息，再提交自己的设备 ACK。

任何一个箭头都可能失败，所以系统保留了重试、去重和补齐，而不是依赖“正常情况下一次走完”。

### 3.3 五种完成状态不能混为一谈

| 状态 | 能说明什么 | 不能说明什么 |
| --- | --- | --- |
| `SAVED` | 消息事务已提交 | 对方已收到 |
| `PUBLISHED` | MQ 返回 SEND_OK 且状态更新成功 | 消费完成 |
| 消费者 `RETURN_SUCCESS` 审计 | 本次消费者即将返回成功 | Broker 已推进 offset 或浏览器已收到 |
| WebSocket 已提交写入 | 已尝试向连接发送 | 对端应用已处理并持久保存 |
| 设备 ACK | 当前设备代次的批次声明经服务端接受 | 用户已读、其他设备也已处理 |

## 4 从需求到代码的开发顺序

### 4.1 第一步先做最小可运行链路

开始时先做健康接口、页面启动和数据库连接。健康接口让你区分“应用起不来”和“聊天业务出错”；前后端分开启动，能够观察接口、浏览器和日志。

随后实现登录和两个演示账号，再实现固定用户之间的单聊、消息持久化和历史查询。此时先把“发一条消息、另一个窗口看到、刷新后还在”做通。若最小链路不稳定，加入 MQ 或 Redis 只会让问题更难定位。

### 4.2 第二步补业务规则

先加发送状态、原编号重试和历史分页，再加好友申请与单聊创建，接着做群聊和成员权限。群聊完成后，一套会话与消息模型就同时承载单聊、群聊，避免为群消息重新做一套保存和查询协议。

然后解决断线补齐、多设备身份、设备撤销、浏览器缓存和设备 ACK。到这一步，系统已经涉及端到端的状态协调。

### 4.3 第三步补工程组件和证据

把直接推送改为事务 Outbox，再通过 RocketMQ 解耦保存与推送；增加 Redis 可重建连接登记；增加 Netty 实时入口和慢连接限制；最后做完整 Docker 部署、浏览器可靠性测试及容量测量。

这个顺序体现一个原则：**先知道自己在修哪种失败，再加入对应机制。** Outbox 解决“消息保存后投递任务丢失”；客户端幂等解决“保存结果未知后重复提交”；设备 ACK 解决“不同设备的持久处理进度”；它们互相配合，但不能互相替代。

## 5 数据库设计与关键编号

### 5.1 先分清六个常见编号

| 字段 | 谁产生 | 作用 |
| --- | --- | --- |
| `conversationId` | 服务端数据库 | 标识一个单聊或群聊 |
| `clientMessageId` | 发送端浏览器 | 标识一次逻辑发送，重试保持不变 |
| `messages.id` | MySQL 自增 | 标识已保存消息，供去重和关联 |
| `messages.seq` | 会话事务内递增 | 表示同一会话的顺序与同步位置 |
| `deviceId` | 服务端 | 标识用户的一个浏览器设备身份 |
| `generation` | 当前协议下由客户端提出并由服务端建立绑定 | 区分某个登录和成员范围内的缓存实例 |

`messages.id` 是全局消息表的标识；`seq` 只在一个会话内有意义。会话甲的 seq=20 和会话乙的 seq=20 不冲突。时间戳用于显示和分析，消息排序以 `seq` 为准。

后端把很多 long 类型编号序列化为字符串；前端比较序号使用 `BigInt`，避免把 Java long 直接当 JavaScript Number 处理而损失精度。

### 5.2 业务表怎样关联

```text
users
 ├── login_sessions ── devices
 ├── friendships
 ├── friend_requests
 └── conversation_members ── conversations
                                  ├── messages ── outbox_events
                                  │                 ├── mq_publication_attempts
                                  │                 └── mq_consumption_attempts
                                  └── device_sync_generations
                                           └── device_sync_batches
```

图中表达关联，不是所有外键和字段的完整清单。

| 表 | 主要字段或约束 | 业务含义 |
| --- | --- | --- |
| `users` | username 唯一、password_hash | 账号与昵称 |
| `login_sessions` | token_hash、device_id、browser_state_id、expires_at、revoked_at | 有效登录与登录范围 |
| `devices` | user_id 与 client_device_key 唯一 | 设备身份、活动与撤销 |
| `conversations` | type、last_seq、direct_pair_key、group_name、status | 统一承载单聊和群聊 |
| `conversation_members` | 会话与用户联合主键、joined_seq、membership_version、status | 成员权限和本次加入的可见起点 |
| `messages` | 会话与序号唯一、发送者与客户端编号唯一 | 消息事实与幂等边界 |
| `friend_requests` | 申请客户端编号唯一、待处理用户对唯一 | 申请状态与重复控制 |
| `friendships` | user_id 与 friend_id 联合主键 | 双向关系各保存一行 |
| `outbox_events` | message_id 唯一、status、lease_token、lease_until | 消息对应的后台投递任务 |
| `device_sync_generations` | 用户、设备、登录、会话、成员版本、ack_seq | 当前缓存代次的确认进度 |
| `device_sync_batches` | generation 与范围唯一 | 服务端实际发放的可确认批次 |
| 两张 MQ 审计表 | event_id、状态、时间、MQ 消息 ID | 发布与消费尝试证据 |

另有 `websocket_tickets` 保存一次性连接票据的哈希和过期时间。

### 5.3 消息表为什么需要两个唯一约束

```sql
UNIQUE (conversation_id, seq)
UNIQUE (sender_id, client_message_id)
INDEX idx_messages_history (conversation_id, seq DESC)
```

第一个约束保证同一会话不能出现两条相同序号的消息。第二个约束保证同一发送者的同一逻辑发送不能保存两次。历史索引支持“在某会话中，查询比指定序号更早的消息”。

代码在事务里先查重复请求，用于返回既有消息并检测内容冲突；数据库唯一约束则是并发情况下的最终防线。不能因为写了 `if (previous == null)` 就省掉唯一约束。

`payload_hash` 保存由会话编号和正文算出的 SHA-256。如果相同客户端编号改了正文或会话，服务端返回冲突，不会把它当成合法重试。

### 5.4 Flyway 怎样记录项目成长

V1 建用户与登录；V2 建会话、成员、消息与票据；V3 加好友；V4 扩展群与成员版本；V5 加设备及撤销；V6 加设备 ACK；V7 加事务 Outbox；V8 加 RocketMQ 发布状态及审计。

这组迁移说明项目是逐步扩展的。后续升级应新增迁移并处理数据兼容，不能直接修改已经执行过的旧迁移来假装所有环境都重新建库。旧数据中的 `COMPLETED` 记录有早期直接推送语义，不能拿来证明 MQ 已发布。

源码入口：[数据库迁移目录](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/resources/db/migration)。

## 6 登录 设备与连接鉴权

### 6.1 登录使用什么方案

当前采用数据库登录会话和 HttpOnly Cookie，没有使用 JWT，也没有把密码或登录 token 放进 Redis。

用户提交账号、密码、浏览器生成的设备键与设备名。`AuthService.login` 查账号，用 BCrypt 校验密码；校验通过后生成 32 字节安全随机 token，把 token 的 SHA-256 哈希存入 MySQL，将明文 token 通过 `CHAT_SESSION` Cookie 发给浏览器。

密码哈希和 token 哈希用途不同。BCrypt 用于校验用户输入密码；SHA-256 用于保存高随机会话 token 的摘要。数据库不需要保留明文 token 才能识别后续请求。

Cookie 设置 `HttpOnly`、`SameSite=Strict`、`Path=/api`，登录有效期为 12 小时。本地演示采用 HTTP，当前 Cookie 没有设置 `Secure`。公网部署需要另外处理 HTTPS、Cookie 安全属性及完整上线配置，不能把本地演示直接称为生产级登录体系。

### 6.2 登录用户 用户设备与连接是三层概念

Alice 是一个用户；A1、A2 是她的不同设备；A1 中多个页面可能各自建立 WebSocket，但共享同一个浏览器登录。

同一设备新登录会撤销该设备旧会话，另一个设备的登录继续有效。登录返回的公开 `loginId` 对应 `browser_state_id`，用来隔离本次页面和缓存状态。它不是登录凭证。

前端请求带 `X-Chat-Login`，服务端对照当前 Cookie 对应的登录范围。这样，旧页面在 Cookie 轮换后不会无意中借新 Cookie 操作另一个登录身份。前端也会忽略已经过时的异步响应。

### 6.3 WebSocket 为什么需要一次性票据

浏览器实时连接与 `/api` Cookie 的路径和传递方式不同，项目没有把长期登录 token 塞进 WebSocket URL。

前端先通过已登录 HTTP 请求调用 `/api/ws-tickets`，获得有效期 60 秒的一次性票据。连接 `/ws` 后，在 STOMP CONNECT 的 `x-chat-ticket` 头中提交票据。服务端事务内锁定并删除票据，再根据票据关联的登录检查身份，创建 `SocketUser`。

票据使用一次后不能重复使用。WebSocket TCP 握手成功也不等于用户已经通过应用层鉴权；Netty 另有鉴权超时限制。

### 6.4 为什么发送和出站时还检查登录

连接建立后，用户可能退出登录，也可能从 A1 撤销 A2。若只在 CONNECT 检查一次，旧连接可能继续操作。

项目在实时入站拦截器、实际业务处理以及出站处理前继续检查登录。设备撤销事务提交后会触发事件，尝试关闭相关连接；即使关闭动作失败，后续数据库鉴权仍会拒绝访问。发送事务还锁有效登录行，让撤销与排队发送有明确的先后关系。

源码入口：[AuthService](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java)、[AuthController](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java)、[AuthRequestFilter](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java)、[WebSocketTicketService](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/WebSocketTicketService.java)。

## 7 Netty 与 STOMP 怎样配合

### 7.1 为什么保留两个端口

8080 处理登录、好友、群、历史、同步和 ACK 等 HTTP 请求；8081 由 Netty 接收 `/ws` 实时连接。在 Docker 中，浏览器只访问 5180，Nginx 根据路径转发，因此页面不用直接管理两个后端地址。

这不是两个后端微服务。二者属于同一个 Java 应用，复用同一套业务 Service、数据库和鉴权逻辑。

### 7.2 实时协议如何分工

WebSocket 提供长连接双向传输，STOMP 约定消息命令、头和目的地。Spring 把目的地映射到处理方法。

| STOMP 目的地 | 作用 |
| --- | --- |
| `/app/chat/send` | 客户端提交一条发送 |
| `/app/chat/ready` | 订阅建立后的就绪往返 |
| `/user/queue/messages` | 当前用户的消息 |
| `/user/queue/receipts` | 当前用户的保存确认 |
| `/user/queue/errors` | 当前用户的业务错误 |
| `/user/queue/ready` | 当前连接就绪响应 |

客户端不能随意向别人的队列或任意会话主题订阅。服务端使用用户私有目的地，并在实际出站时检查消息权限。

前端先订阅四个私有队列，再发 READY。收到 READY 后才显示实时已连接，避免仅 CONNECTED 就误以为所有订阅已准备好。

### 7.3 Netty Pipeline 做了什么

`NettyWebSocketServer` 建立接收线程组和 I/O 线程组，并为连接装配 Pipeline：HTTP 解码、HTTP 聚合、升级请求校验、写入保护、WebSocket 协议处理、帧聚合、STOMP 桥接。

`UpgradeGuard` 检查请求方法、路径和浏览器 Origin。握手后创建 `NettyWebSocketSession`，把 Netty 的异步 Channel 适配为 Spring 需要的 WebSocketSession，再把帧交给原有 STOMP 层。

**不要在 Netty I/O 线程里执行阻塞 SQL。** 这些线程负责很多连接的收发；某条 SQL 卡住时，不能连带拖住其他连接。

### 7.4 每连接虚拟线程与有界队列

每个连接有一个 `NettyStompConnection`、一个有界入站队列和一个 Java 虚拟线程。I/O 线程只负责接收和入队，虚拟线程按序处理该连接帧。

第七轮使用 `ConnectionInboundExecutor`，让 Spring 入站处理继续在该连接工作线程内完成，避免再次放到一个共享单线程队列。这样，A 连接的慢处理不必阻塞 B 连接的 READY；同一连接内仍保持 SUBSCRIBE、READY、SEND 的先后关系。

虚拟线程可以使阻塞等待不必为每条连接长期占一个独立平台线程，但它不会增加数据库吞吐，也不会取消连接池、行锁或 CPU 限制。当前容量失败就说明“用了虚拟线程”不等于“吞吐目标已达到”。

源码入口：[NettyWebSocketServer](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java)、[NettyStompConnection](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/NettyStompConnection.java)、[ChatWebSocketConfig](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatWebSocketConfig.java)。

## 8 一条消息怎样正确保存

### 8.1 Controller 负责入口 Service 负责规则

`ChatSocketController` 接收 SEND，解析会话编号，从服务器 Principal 获取真实发送者，调用 Service，最后返回保存回执。

请求正文不提供可信的发送者身份。即使攻击者在 JSON 中填写别人的 userId，业务也不能据此替换当前用户。

`ChatService.sendAuthenticated` 先锁定有效登录，再调用消息保存逻辑。`send` 检查客户端编号、正文长度、会话是否存在、是否为有效成员，然后执行幂等判断和写入。

### 8.2 事务内部的关键顺序

下面是**简化逻辑**，用于对照完整源码：

```java
@Transactional
public StoredMessage sendAuthenticated(SocketUser sender, Request request) {
    lockAndCheckActiveLogin(sender);
    long lastSeq = lockConversation(request.conversationId());
    requireCurrentMember(sender, request.conversationId());
    Message old = findBySenderAndClientId(sender, request.clientMessageId());
    if (old != null) {
        requireSameConversationAndPayload(old, request);
        requireStillReadable(old, sender);
        return old;
    }
    long nextSeq = lastSeq + 1;
    updateConversationSequence(nextSeq);
    Message saved = insertMessage(nextSeq, request);
    insertOutbox(saved.id());
    return saved;
}
```

会话序号来自 `SELECT last_seq FROM conversations WHERE id=? FOR UPDATE`。事务持有会话行锁，分配序号、更新 `last_seq`、插入消息与 Outbox，最后一起提交。任一步失败，前面写入也回滚。

例如 Alice 和 Bob 同时发消息，先获得锁的一方分配 101，后获得锁的一方读取已提交值后分配 102。系统不要求根据两台电脑的本地时间判断谁先发。

### 8.3 为什么锁也是性能代价

会话行锁让发送、成员变化、历史权限快照和 ACK 检查有明确顺序，但同一会话的相关事务会竞争同一行。

当前 ACK 也要锁登录和会话。高频发送时，消息保存和确认可能互相等待。重复鉴权会增加查询次数。这些是需要测量的潜在成本，不能只因代码里有锁就断定它是已证实的唯一性能根因。

### 8.4 Spring 事务有一个重要细节

事务由 Spring 代理建立。当前 Controller 从 Bean 外部调用已标注事务的 `sendAuthenticated`，因此进入方法后已经在事务中；它内部调用 `send` 时继续使用这个已有事务。

不要误解为“在同一对象里调用另一个带注解方法，就一定会再经过事务代理”。继续开发时，要先看实际外部入口是否有事务，不要机械地给私有方法加注解。

源码入口：[ChatSocketController](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketController.java)、[ChatService](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)、[ChatMapper](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)。

## 9 发送状态与重试幂等

### 9.1 为什么需要结果未知

页面有“发送中”“已保存”“结果未知”“发送失败”等状态。没有在规定时间内收到确认，不能直接解释为数据库没有保存。

```text
新建逻辑发送
    |
    v
发送中 ---- 收到保存回执或既有消息回显 ----> 已保存
    |
    +---- 超时或在途断线 ----> 结果未知
    |
    +---- 明确错误 ----------> 发送失败

结果未知或可重试失败 -- 使用原 clientMessageId --> 再次发送
```

前端发送确认超时目前为 8 秒。确认回来时通过原编号匹配消息，不能清空用户已经开始写的下一条草稿。

### 9.2 保存了但确认丢了会发生什么

假设消息 M 已入库，SAVED 回执丢失。用户点击“原编号重试”，服务端找到 `(sender_id, client_message_id)` 对应旧行，校验会话和 payload_hash 一致后返回原消息，不再插入，也不再新建 Outbox。

如果用户主动重新输入同样文字并点击发送，前端会产生新的客户端编号，业务把它视为另一条消息。这是正确行为，因为相同正文并不能证明相同意图。

### 9.3 三个层次的去重

服务端保存去重由发送者与客户端编号唯一约束控制；Outbox 一条消息一个事件由 `message_id` 唯一控制；客户端收到 MQ 重投或补齐结果时按数据库消息 ID 合并。

这支持“重复请求只保存一次”和“重复送到页面后只显示一条”，不等于整个网络系统实现了端到端恰好一次。MQ、WebSocket 与 HTTP 仍可能重复传输。

源码入口：[ChatView 发送与回执逻辑](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)、[前端实时客户端](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/chat.ts)。

## 10 好友与群聊怎样实现

### 10.1 好友申请是一台状态机

好友申请从 `PENDING` 进入 `ACCEPTED` 或 `REJECTED`。只有收件人能处理；已拒绝不能再改成接受；重复提交相同决定可以返回原结果。

同一申请人的 `client_request_id` 唯一，避免超时重试产生多条同一申请。数据库还通过生成列 `pending_pair_key`，限制同一对用户同时只有一条待处理申请，申请结束后则允许新申请。

接受时在同一个事务内写两条关系：Alice→Bob 和 Bob→Alice，再更新申请状态。写操作先按用户 ID 的固定顺序锁两条用户行，减少双方同时操作时交叉加锁的风险。

### 10.2 单聊为什么只建立一个

两人的用户 ID 排序后组成 `minId:maxId`，存入唯一的 `direct_pair_key`。Alice 点“发消息”和 Bob 点“发消息”得到同一键，因此打开同一单聊。

单聊创建先验证双向好友关系，再查已有会话；没有才插入会话和两个成员。当前没有删除好友功能，不要把好友申请、接受和查询概括为已经做完所有社交管理能力。

### 10.3 群聊复用同一套消息模型

群聊仍是 `conversations` 中的一行，只是 `type=GROUP`，额外保存群名、群主、状态和创建请求信息。`conversation_members` 保存角色、状态、加入起点和成员版本。

创建群时至少选一名好友，最多 49 名，群主自动加入，总人数上限 50。创建请求也带随机编号和 payload_hash，响应丢失时原编号重试不会多建一个群；相同群名则允许存在多个独立群。

群主可邀请自己的好友、移除成员和解散群。普通成员可退出。当前不支持转让群主，群主不能直接退出或移除自己。

### 10.4 joined_seq 与 membership_version 的作用

假设群最后序号是 100，Carol 这时被邀请，她的 `joined_seq` 设为 101。查询、补齐、重试结果返回和实时出站都需要遵守 `seq >= joined_seq`，所以 Carol 看不到加入前的消息。

Carol 退出后再加入，旧成员行重新激活时 `membership_version` 增加，`joined_seq` 重新设置。旧版本的本地草稿、缓存和 ACK 不能冒充本次身份。

这里要区分“禁止服务端继续提供历史”和“删除已经合法下载的副本”。退出或撤权无法保证远程抹去用户以前保存的所有内容。

### 10.5 为什么加入和发送要锁同一会话行

如果加入读 last_seq 和发送递增 seq 完全独立，边界可能模糊：一条消息究竟属于加入前还是加入后？共同的会话行锁给出明确提交顺序，确定新成员从哪个序号开始有权读取。

成员被移除后，不能只把页面按钮隐藏。HTTP 查询、实时入站和实际出站都必须检查当前成员状态。

源码入口：[FriendService](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java)、[GroupService](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java)、[GroupMapper](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java)。

## 11 历史分页与断线补齐

### 11.1 查旧历史与补新消息方向不同

“加载更早消息”向更小的序号查询，使用 `beforeSeq`；断线补齐向更大的序号查询，使用 `afterSeq`。不要用一个最大序号变量同时代表两种分页方向。

历史查询关键条件如下，**片段省略了实际权限关联与返回字段**：

```sql
WHERE conversation_id = :conversationId
  AND seq < :beforeSeq
ORDER BY seq DESC
LIMIT :pageSizePlusOne
```

联合索引先限定会话，再定位序号范围；`limit+1` 判断是否有下一页。后端取到倒序结果后，返回给页面时按序号升序排列，便于聊天阅读。前端通常每页 50 条；后端历史查询限制最多 100 条。

与深 OFFSET 分页相比，这种方式用上一页边界继续定位，不需要把页码转换为越来越大的跳过数量。索引是否被实际优化器采用，应结合执行计划核实，不能只因为写了索引就宣称任意查询都快。

### 11.2 为什么不能把最大已见序号作为同步位置

假设本地连续到 100，断线期间产生 101 到 104，重连时实时先收到 105。页面可以显示 105，但连续游标必须仍为 100。

```text
本地存在       98  99  100              105
本地缺失                  101 102 103 104
连续游标                100
最大已见序号                              105
```

补齐接口从 100 后面取回消息，合并后若 101 到 105 都存在，游标才能推进到 105。若直接跳到 105，再请求 `afterSeq=105`，缺失的四条就永远被跳过。

### 11.3 固定 throughSeq 怎样避免追不完

补齐第一批时，服务端捕获本轮上界，例如 225。客户端后续页都请求到 225 为止：101～150、151～200、201～225。期间出现的 226 以后消息留到下一轮。

没有固定上界时，持续聊天会让终点不断增长，补齐任务可能无法判定完成。每一页仍要复查权限与 `membershipVersion`，不能把旧游标当成永久授权。

### 11.4 首次打开为什么只取最新一页

首次没有缓存时，项目先取最新 50 条并建立基线。假设会话有 500 条，首屏是 451～500，基线是 450，当前连续范围是从基线之后到 500。

这不表示设备实际下载过 1～450。旧历史是有意没有首次下载的部分，用户可以继续向前分页。断线补齐的完整性应围绕已建立的本地范围来理解，不能说“每个设备启动时都自动拥有全部历史”。

源码入口：[ConversationSync](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/conversationSync.ts)、[ChatService 的 history 与 sync](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)。

## 12 浏览器本地事务与刷新恢复

### 12.1 为什么不能只放 Vue 内存

内存状态在刷新或关闭页面后消失。sessionStorage 能辅助同标签页刷新，但不足以承担跨浏览器关闭后的完整消息快照。项目使用 IndexedDB 保存消息、连续游标、历史分页状态、草稿和未确认发送。

本地数据库名为 `chujian-cache-v1`，包含 `scopes`、`grants`、`conversations`、`ui` 四个 object store。可以把 object store 类比为浏览器中的表，但不要把它与 MySQL 当作同一个事务系统。

### 12.2 缓存为什么需要这么多隔离字段

缓存绑定用户、设备、本次登录、会话、成员版本和缓存代次。账号相同但设备不同，进度不同；设备相同但换了登录，不能沿用旧页面状态；群相同但重新加入，权限范围也不同。

页面先向服务端确认有效登录和可访问会话，再恢复缓存。当前不是“断网时先展示所有旧聊天”的离线产品模式，因为旧缓存本身不能证明当前权限仍有效。

### 12.3 保存消息与保存游标必须在一起

`LocalCache.saveSnapshot` 先检查登录范围与成员授权，再与旧快照合并，按消息 ID 去重，重新计算连续游标，将消息和游标写入同一条快照记录。

成功的判定是 IndexedDB **整个事务的 `complete`**，而不是某次 `put` 请求的 `success`。后面的写入失败可能使整个事务中止；若在单条请求成功时提前推进确认，就会出现“游标已前进，消息却没留下”。

本地写使用 `durability: 'strict'` 提示浏览器优先持久性，但它仍不等于物理磁盘永不损坏、系统永不清理数据。

### 12.4 为什么第六轮要改快照保存调度

收到一条实时消息就保存一次完整快照，会在高频消息下产生大量重复序列化和本地事务排队。

当前 `ChatView.saveCache` 对每个会话只保留一个在途快照保存。同一轮变化先合并；保存期间再收到消息，当前提交完成后再保存最新状态。快照版本未变化则跳过。

这不是跳过消息，而是让后一个完整快照覆盖保存期间积累的状态。关键是本地持久游标只在保存成功后更新，不能用合并调度作为提前 ACK 的理由。

### 12.5 撤销和迟到写入怎样处理

本地事务包含 `scopes/grants`，清理和保存通过同一组 store 串行。退出、成员失效时留下范围关闭或授权失效的标记，后来的旧页面保存会被拒绝，避免刚清理的数据又被迟到请求写回来。

BroadcastChannel 只通知其他页面重新核验状态，不作为授权来源。一个页面收到“权限变化”消息，仍需要服务器确认。

源码入口：[LocalCache](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/localCache.ts)、[ChatView 保存调度](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/views/ChatView.vue)。

## 13 设备 ACK 协议

### 13.1 三个位置必须分开

| 位置 | 所在位置 | 含义 |
| --- | --- | --- |
| `cursor` | 浏览器内存 | 从本地基线起连续收齐的位置 |
| `durableCursor` | 本地提交成功后的页面状态 | 对应已提交快照的位置 |
| `ack_seq` | MySQL 设备代次记录 | 服务端已接受的本设备连续批次确认 |

一般处理顺序是先内存收齐，再本地提交，再服务端 ACK。服务端 ACK 请求已提交但响应丢失时，页面显示状态可能落后于真实数据库状态，因此不能只看页面数字判断实际进度。

### 13.2 为什么不是客户端直接报一个数字

客户端直接说“我已经到 100000”，服务端无法知道这是否属于当前身份、当前缓存代次或实际发放过的范围。项目通过 generation 和 batchId 约束声明。

generation 绑定用户、设备、登录、会话和成员版本；batchId 对应服务端实际发放的 from_seq 到 to_seq。初始化基线由服务端查询最新一页决定，客户端不能随意选择一个很大的 baseline。

### 13.3 完整确认过程

1. `DeviceAck.confirm` 从 `LocalCache.committed` 读取已提交快照，不拿内存 cursor 代替。
2. 查询当前服务端代次；需要初始化时提交 generation 和 expectedGeneration。
3. expectedGeneration 相当于比较条件，保证迟到初始化不能覆盖更晚建立的代次。
4. 客户端领取最多 50 条的批次，得到 batchId、范围和消息。
5. 再次读已提交快照，确认本地连续游标达到批次结束，且每条 seq 对应的数据库消息 ID 一致。
6. 提交 generation、batchId、membershipVersion 与 throughSeq。
7. 服务端锁有效登录和会话，校验身份、当前成员、当前代次、批次归属和可衔接范围。
8. 用 `GREATEST(ack_seq, submittedSeq)` 推进，提交后返回。

这套协议不把浏览器当成不可伪造的证明设备。服务端能验证凭证、绑定和批次范围，不能证明客户端代码未被篡改、用户实际阅读或存储以后不会被清除。

### 13.4 两种不一致怎样恢复

**本地领先、服务端落后。** 继续使用已提交快照核对服务端批次，再确认。ACK 响应丢失时保留同一批次重试；服务端只向前推进，重复确认不倒退。

**服务端领先、本地落后。** 不把服务端 ack_seq 直接覆盖为本地 cursor。完整但较旧的快照从本地位置继续补齐；本地缺失或损坏时建立新缓存代次，按初始化规则重新取最新一页，旧代次随后失效。

浏览器清理缓存与 Java 接受 ACK 是两个独立事务，无法跨网络原子提交。generation 的意义在于让旧确认不控制新缓存的进度，而不是宣称消除了跨系统全部竞态。

源码入口：[DeviceAck](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/frontend/src/api/deviceAck.ts)、[DeviceSyncService](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncService.java)、[DeviceSyncMapper](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncMapper.java)。

## 14 事务 Outbox 怎样防止投递任务丢失

### 14.1 直接保存后发 MQ 有什么窗口

如果先提交消息，再调用 MQ，Java 可能在两步之间退出。消息存在，投递任务却没有可靠记录。反过来先发 MQ 再保存，可能 MQ 消费时消息不存在，甚至消息事务最终回滚。

当前做法是在同一个 MySQL 事务里写消息和 Outbox。事务回滚时二者都不存在；提交后二者都存在，后台能继续发现任务。这里使用的是数据库事务 Outbox，不是 RocketMQ 事务消息或跨数据库与 MQ 的两阶段提交。

### 14.2 事件状态怎样变化

```text
PENDING -- 工作线程领取 --> PROCESSING -- MQ SEND_OK 且更新成功 --> PUBLISHED
   ^                           |
   |                           +-- 失败但仍可重试
   +---------------------------+

超过尝试上限 --> FAILED -- 经检查后人工重放 --> 再进入处理
```

PROCESSING 租约过期后也可能重新领取；达到尝试上限则进入 FAILED。当前默认最多尝试 5 次，退避基数 1 秒、上限 30 秒，租约 15 秒。失败不是无限自动重试，因此持续故障仍需要监控、检查和人工处置。

### 14.3 SKIP LOCKED 与租约各解决什么

`SELECT ... FOR UPDATE SKIP LOCKED` 在短事务里领取一个当前可处理事件。多个工作线程竞争时，跳过其他线程已经锁定的行。

领取时写入随机 `lease_token` 和 `lease_until`。MQ 网络调用发生在领取事务结束后，避免网络等待长期占用数据库行锁。

假设线程 A 卡住，租约到期后 B 重新领取。A 后来恢复并尝试写完成状态，更新条件必须同时匹配 PROCESSING、A 的令牌与未过期时间。旧令牌不匹配就无法覆盖 B 的新结果，这就是防止过期持有者写回。

### 14.4 为什么第七轮改为四个发布工作线程

原先发布等待容易积压。当前默认最多四个线程，每个任务最多连续处理 20 个事件，使用 `SynchronousQueue`，不积累等待中的本地发布任务。

重要的是**工作线程真正开始执行后才领取数据库任务**，防止大量已领取事件排在本地队列里，没发送就耗完租约。线程忙时轮询停止继续提交，而不是无限堆积。

并行发布允许到达顺序变化，客户端仍必须排序、去重和补齐。四个线程也会增加空队列轮询开销，不应单纯认为线程越多越好。

### 14.5 SEND_OK 后为什么还会重复

MQ 已经存储，Java 在更新 PUBLISHED 前退出，数据库仍显示未完成。租约到期后再次发布，同一个业务事件可能对应多个 MQ 副本。

这就是 Outbox 的取舍：允许重复，避免依赖一次网络调用实现“绝不重复也绝不丢”。后续按原 messageId 处理，重复传播不能再次插入业务消息。

源码入口：[OutboxQueue](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxQueue.java)、[OutboxWorker](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxWorker.java)、[OutboxMapper](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxMapper.java)。

## 15 RocketMQ 怎样接入可靠消息链路

### 15.1 MQ 中传递什么

当前 MQ Envelope 包含版本、Outbox 事件 ID、数据库消息 ID。消费者收到后查回 MySQL，验证事件存在、消息关联一致和 delivery_mode 正确，再获取真实正文。

因此不能用任意 MQ JSON 拼一个正文就绕过数据库消息与权限。MySQL 仍是业务事实来源。

### 15.2 生产端成功怎样判断

使用 `DefaultMQProducer` 同步发送，等待返回状态。仅 `SEND_OK` 才作为本次成功发送的依据，随后记录发布结果并更新 Outbox。

项目将 SDK 的同步发送失败重试次数设置为 0，让失败进入受控 Outbox 尝试与审计流程。但网络超时依然可能表示“服务端已接收、客户端没拿到结果”，因此不能用这个配置宣称不再出现重复。

### 15.3 消费端为什么查库后再推送

使用 `DefaultMQPushConsumer`，CLUSTERING 消费模型，并发消费线程固定为 4，单次批大小为 1。消费到事件后查真实消息、检查关联，调用 `OutboxPublisher`。

`OutboxPublisher` 找出有权接收的在线用户，按用户名去重，向 Spring 用户私有队列提交。具体设备在出站阶段继续复查。

重复消费不会再向 `messages` 写一条新消息；它可能重复提交实时帧，浏览器通过相同 messageId 合并。消费审计是尝试记录，不是一张“有了这行就绝不再次推送”的全局去重表。

### 15.4 消费成功与设备 ACK 是两条进度

消费者返回成功意味着本次 Java 消费逻辑结束，不会等所有设备 ACK 再向 MQ 返回。离线设备由同步接口补齐，不能让一台关机设备长期拖住整个消费者。

Broker 的消费 offset 与重投情况才能补充证明 MQ 确认；客户端 ACK 则证明协议内某个设备的持久处理声明。二者用途不同。

### 15.5 当前为什么不能直接扩成多网关

现在只有一个 Java 进程，MQ 消费与本地连接在同一进程。若直接启动多个后端并放进同一个 CLUSTERING 组，一条 MQ 消息通常由其中一个消费者处理，而接收用户可能连接在另一个节点。

Redis 记录了节点字段，也不会自动把数据转发过去。跨节点需要另行设计定向转发、节点通道或其他分发方案，并处理节点故障、重复和权限；当前未实现。

源码入口：[RocketMqTransport](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java)、[OutboxPublisher](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxPublisher.java)。

## 16 Redis 连接登记与多端路由

### 16.1 为什么不能只保存 userId 到一条连接

如果使用 `userId -> connection`，A2 登录后会覆盖 A1。当前以连接为单位登记，并记录 userId、deviceId、loginId、connectionId、nodeId 和 processInstance。

同一个用户允许多个设备，同一设备允许多个连接。进程实例编号随机生成，区分重启前后的记录，避免新进程错误清理旧进程以外的状态。

### 16.2 Redis 存了哪些数据

连接记录为带 TTL 的 STRING，公开字段序列化为 JSON；本进程另有 ZSET 索引，以到期时间为 score。默认 TTL 45 秒，约每 10 秒核验和续期。

```text
chujian:chat:route:v1:<node>:<process>:conn:<connection>
chujian:chat:route:v1:<node>:<process>:connections
```

Redis 不存密码、Cookie、WebSocket 票据或 sessionHash。连接 JSON 和 loginId 不能作为登录凭证。

### 16.3 为什么用 Lua

注册、续期和删除需要比较记录所有权并同步维护连接键与索引。Lua 把比较和修改放在 Redis 的一次脚本执行中，避免“先 GET，随后另一个操作改了记录，再 DEL”这样的间隙。

续期脚本只给值完全匹配的现有记录续期，不会直接创建不存在的连接；缺失时，Java 先确认本地传输与登录仍有效，再注册重建。删除也比较原记录，防止误删其他持有者的数据。

### 16.4 Redis 挂了为什么仍能聊天

`ConnectionRegistry.candidates` 先取 Redis 候选，再补入所有本地已知连接，使用集合合并。读取失败时短时退避并降级本地；恢复后后台协调器重新登记仍有效连接。

无论 Redis 返回什么，最终仍查本地 Principal、真实 transport 与 MySQL 登录及成员权限。因此 Redis 索引缺失不会直接漏掉本地连接，脏记录也不会直接授予访问权限。

这套设计强调可恢复和可验证。它没有证明减少了权限 SQL 或提高了容量，更没有完成跨节点路由。

**要特别纠正一个简历表述：同步游标主要在浏览器 IndexedDB 和 MySQL 中，Redis 当前负责连接登记。** 不能说“每个设备的可靠同步游标全放在 Redis”。

源码入口：[ConnectionRegistry](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java)、[RedisRouteStore](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/routes/RedisRouteStore.java)、[Lua 脚本目录](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/resources/routes)。

## 17 慢客户端隔离与资源边界

### 17.1 慢连接为什么会拖垮服务

客户端不读数据时，待发送帧会堆积；发送端产生速度超过处理速度时，待处理帧也会堆积。如果每层都用无界队列，堆积最终会变成内存耗尽，而不是明确的过载错误。

项目同时限制连接总数、消息大小、入站帧数和字节、共享出站任务以及单连接写入积压。限制的是不同资源，不能用其中一层代替其他层。

| 位置 | 当前默认边界 | 达到边界后的主要行为 |
| --- | --- | --- |
| TCP 连接准入 | 512，包含尚未鉴权连接 | 拒绝新增连接 |
| WebSocket 消息大小 | 65536 字节 | 协议或大小错误关闭 |
| 每连接入站队列 | 256 帧，262144 字节 | 关闭异常积压连接 |
| 共享出站执行器 | 4 线程，200 个排队任务 | 满时由提交者执行，形成压力 |
| 每连接待写 | 帧数与字节限制、Channel 可写检查 | 关闭不可可靠写入的连接 |
| 握手 鉴权 写入 | 默认各有 10 秒相关限制 | 超时关闭 |

实际判断还受协议开销、Netty 写缓冲水位等影响，不能把表中数字解释为每连接严格固定内存占用。

### 17.2 关闭连接会不会永久丢消息

实时帧可能没送到，但已经入库的消息仍在 MySQL；正常客户端恢复连接后从自己的本地连续位置补齐。

尚未入库的发送不会因为后来能补齐就自动成功。发送者必须保留原请求、确认结果，并在需要时使用原编号重试。因此保护策略与可靠恢复要一起设计。

### 17.3 为什么不能只把队列调大

如果持续进入 100 条每秒，处理只能完成更少，队列只是延迟溢出并增加等待。稳定容量要求消费能力与负载相匹配；增大缓冲只能吸收合理突发。

日志要记录关闭来源、队列帧数、字节、错误类型和时间，才能区分慢读、入站处理不足、鉴权超时或代理超时。项目避免在这些日志里记录消息正文、Cookie 和任意客户端关闭原因。

源码入口：[NettyGatewayProperties](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/NettyGatewayProperties.java)、[NettyWebSocketSession](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketSession.java)、[WebSocketWriteGuard](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/transport/WebSocketWriteGuard.java)、[BoundedChatExecutor](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/backend/src/main/java/com/example/chat/chat/BoundedChatExecutor.java)。

## 18 Docker 部署与亲手验收

### 18.1 完整环境如何组成

Compose 包含 Nginx 前端、Java 后端、MySQL、Redis、RocketMQ NameServer 和 Broker 六个常驻服务，另有一个为 Broker 存储目录准备权限的初始化容器。

MySQL 和 Broker 使用独立数据卷；Redis 作为可重建索引不要求持久保存。启动按健康依赖等待，不能只因容器进程存在就判断业务已就绪。

Nginx 对 `/api` 转发到 8080，对 `/ws` 转发到 8081，并设置 WebSocket 升级头和超时。后端容器替换后 IP 可能变化，配置使用 Docker DNS 解析恢复连接。

### 18.2 启动步骤

先打开现有 Docker Desktop。在 PowerShell 中执行：

```powershell
Set-Location 'C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-stack.ps1 -SkipBuild
```

`-SkipBuild` 复用已有构建。修改代码后需要去掉该参数进行构建，正常启动脚本不等于运行全部测试。

浏览器访问 `http://127.0.0.1:5180/`。本地演示账号为 alice、bob、carol、dave，密码均为 `ChatDemo!2026`。这些是项目 README 中公开的本地演示凭据，不应作为公网账号配置。

只读检查：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\inspect-stack.ps1
```

停止完整演示环境并保留数据：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\stop-stack.ps1
```

原开发环境在 5173，完整 Docker 环境在 5180，使用不同数据库。学习时先选一个环境，避免把一个页面的记录与另一个数据库混在一起。不要删除数据卷来“解决”启动或测试问题。

### 18.3 三端手动验收

1. 准备三个隔离浏览器身份：A1 登录 alice，A2 也登录 alice，B 登录 bob。使用独立持久浏览器配置文件；两个普通标签页通常共享 Cookie，不能自动算两台设备。
2. 打开同一个单聊，等“实时在线”和补齐完成。A1 发送一条，检查 A1、A2、B 中数据库消息编号相同且各显示一次。
3. 观察“已保存”“本地事务已保存至 N”“服务器已确认至 N”，解释三者分别在哪个系统提交。
4. 只将 A2 的浏览器网络设为 Offline，B 连续发送多条，检查 A1 仍收到。
5. 恢复 A2 网络，检查自动补齐且无重复；消息较少时可用 Network 中的 `/sync` 请求观察游标。
6. A1 在设备管理中撤销 A2，检查 A2 不能继续使用旧连接，A1 与 B 继续可用。
7. 在好友和群聊页面验证申请、接受、建群、入群可见起点、移除后拒绝访问。
8. 刷新或重开原持久浏览器配置，检查登录仍有效时，缓存经权限核验后恢复。

本操作会真实保存你发送的演示消息。不要把关闭全部隐私窗口后仍能恢复缓存当成保证，因为浏览器可能清理隐私会话存储。

源码入口：[Compose 配置](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/deploy/stack-compose.yaml)、[Nginx 配置](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/deploy/stack/nginx.conf)、[启动脚本](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/scripts/start-stack.ps1)。

## 19 测试证据与性能结果

### 19.1 为什么只看页面正常还不够

页面上只有一条消息，可能只是内存去重，数据库已经重复；页面连续显示，可能本地事务没有提交；MQ 审计成功，可能 Broker 尚未确认；服务重启后能打开首页，也不代表设备进度和历史保持一致。

所以验收需要交叉对照 SQL 行、实际 WebSocket 消息、IndexedDB 已提交记录、设备 ACK、MQ 进度、页面异常和数据清理。

### 19.2 当前已经通过哪些验证

以第七轮最终构建和 2026 年 11 月 17 日凌晨的留存记录为准：

| 验证 | 结果 | 能支持的结论 |
| --- | --- | --- |
| 全新目录编译后的相关 Java 测试 | 58 项通过，0 失败和错误 | 被选中的后端与传输回归通过 |
| 真实 MQ 重复投递 | 完整一次测试中 20 轮通过 | 重复场景中的消息与客户端合并符合断言 |
| 断线补齐 | 完整一次测试中 20 轮通过 | 单聊、群聊分别补齐 2500 条并核对 |
| IndexedDB 事务中止 | 真实中止 3 次后回归通过 | 失败时磁盘游标与 ACK 不提前 |
| 后端容器替换与全栈重启 | 通过 | 该演示配置下数据、登录和进度恢复符合断言 |
| 20 连接短测 | 60 条消息的入库、WS、本地提交与 ACK 一致 | 小规模短测链路完整 |

这些是具体范围内的证据，不是任意规模、任意故障组合或长期生产运行的保证。

### 19.3 当前未通过的简历性能指标

500 个已鉴权连接能够建立，但开始目标 100 条每秒发送后，发送连接仍触发入站 256 帧上限并关闭，短时 Capacity 失败。目标 30 分钟 Full 因容量前置条件未通过，没有启动。

最终构建新口径短测为 20 连接、60 条消息，约 4.924 条每秒，发送约 12.186 秒。P50 为 174.774ms，P95 为 213.924ms，P99 为 **393.641ms**。这不能替换成目标规模下的 P99，也没有达到 180ms。

当前容器配额合计 4 CPU、4608MiB，宿主机共享；这不是一台经独立验证的专用 4 核 8GB 机器。容器配置和性能测量是两类证据。

### 19.4 P99 到底在量什么

最终口径从服务端接受完整 WebSocket 文本帧进入连接队列时开始，到首个非发送者设备 ACK 的 MySQL 事务提交时结束，使用服务端单调时钟。

它包括连接入站排队、STOMP 解码、鉴权、消息事务、Outbox/MQ、推送、浏览器本地提交和 ACK 请求处理。它不包括发送前客户端排队、此前网络传输与 WebSocket 分帧聚合；跨多个文本帧的 STOMP 消息采用完成该消息的文本帧时间，因此更早片段等待未计入。

P99 表达样本中的高分位耗时，不是平均值，也不是最慢值。样本完整、负载完成和计时口径一致是解释它的前提。

### 19.5 负载的实际形状

目标 500 连接场景是一个发送端、一个真实浏览器接收端，以及 498 个第三群成员的空闲设备连接。空闲连接会做 READY 往返保活与存活检查，但不代表 500 人同时活跃发送。

Gatling 负责连接、定速发送与连接检查；浏览器负责真实接收、IndexedDB 提交与 ACK；脚本将多种记录汇总。不能仅靠 Gatling 发出了多少 SEND，就称端到端接收成功。

### 19.6 重跑测试的方式和影响

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-round7.ps1 -Mode Smoke
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-round7.ps1 -Mode Cache
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-round7.ps1 -Mode Matrix
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-round7.ps1 -Mode Capacity
```

这些不是本手册生成时新跑的测试，而是现有验收入口。脚本会生成新证据，部分模式替换后端或重启本套容器，测试期间不适合继续手工操作同一演示环境。Capacity 完整通过后才考虑 Full，不能把 Full 命令当作已经通过的结果。

证据入口：[第七轮记录](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round7-capacity-2026-11-16.md)、[最终汇总](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/evidence/round7-capacity-2026-11-16/validation-summary.json)、[最终 Java 测试日志](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/evidence/round7-capacity-2026-11-16/final-tests.log)、[Gatling 场景](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/loadtest/src/test/java/com/example/chat/load/ChatStackSimulation.java)。

## 20 实际迭代与排障复盘

### 20.1 原阶段与新电脑轮次是两套编号

原开发记录从 stage-0 到 stage-7c，描述功能逐步加入；新电脑迁移后的 round2 到 round7，描述恢复、传输、可靠性、部署和容量复验。不要把 stage-7c 和“第七轮”当成同一个阶段。

本节按现有设计、迁移和验证记录梳理迭代顺序。不同阶段的实现、端口和测试条件应分别核对，避免用旧记录代替当前结论。

| 记录 | 主要内容 |
| --- | --- |
| stage-0 至 stage-3 | 启动、登录、单聊、历史、发送确认与重试 |
| stage-4a 与 stage-4b | 好友、群聊、成员权限 |
| stage-5 | 断线补齐与游标 |
| stage-6a 至 stage-6c | 设备、持久缓存、设备 ACK |
| stage-7a 至 stage-7c | Outbox、RocketMQ、Redis 登记 |
| 恢复轮与 round2 | 新电脑恢复、Netty 入口 |
| round3 与 round4 | 慢连接保护、容量边界、分段测量 |
| round5 | 完整 Docker 环境 |
| round6 | 本地快照调度、保活、可靠性与负载验证 |
| round7 | 关闭原因观测、入站调度、Outbox 并发、计时修正与回归 |

### 20.2 第七轮第一次失败说明了什么

首次容量复现中，发送连接积压到 256 帧，关闭码 1008；此前共享入站队列也达到 200 个任务。数据库最终保存 372 条，这些消息后来在浏览器本地提交并 ACK，其中实际 WebSocket 唯一消息为 227，其余经补齐进入缓存。

它说明“最终补齐了已保存消息”和“目标负载完整完成”是两回事。计划 6000 条没有完成，不能把已 ACK 的 372 条延迟当作完整容量结果。

Outbox 同时出现等待积压。根据观测，调整为连接工作线程内完成入站处理，并把 Outbox 改为受控并发发布。

### 20.3 为什么优化后仍要承认失败

第二次容量复验中，共享入站拒绝记录为 0，Outbox 等待采样最多 2 条，但发送连接仍到 256 帧上限，只有 109 条完成入库与 ACK。局部积压改善并没有让目标场景通过。

同时发现旧计时点位于取出连接队列之后，会漏算入站等待。最终改为入队时采集时间，后续短测采用新口径。因此不能拿两次旧样本 P99 与新短测做直接百分比改善宣传。

### 20.4 测试工具也会有自己的故障

一次 Matrix 测试先完成 MQ 重复投递 20 轮，断线补齐第 19 轮辅助发送等待超时。辅助原生连接没有定时保活，日志出现异常断开；这些证据提示代理空闲超时等可能性，但没有证明唯一根因。

随后给测试辅助连接加 READY 往返和关闭记录，限制失败截图等待时间，再从头完整运行 20 轮，而不是把前一次的 18 轮与后来的几轮拼成通过。

排障时要区分产品代码、测试辅助连接、浏览器调度和基础环境。修复辅助工具不等于已经修复全部产品容量问题。

### 20.5 下一步优化应该怎么做

先测单连接的每帧处理时间、重复鉴权 SQL、连接池等待、会话行锁等待、ACK 争用、空 Outbox 轮询与 CPU 配额影响。容量运行期间采集 SQL 摘要增量或合适的线程分析，再根据证据缩短热点路径。

不要直接删鉴权、放大队列或改小负载来获得漂亮数字。涉及权限和顺序的改动，需要保留撤销、群成员边界、并发序号和设备 ACK 的回归。

## 21 对照源码的学习与重建路线

### 21.1 第一遍按业务读

先运行三端演示，再读 `frontend/src/api/chat.ts`、`ChatSocketController`、`ChatService` 与 `ChatMapper`。目标是用自己的话讲出“发送 JSON 如何变成数据库消息”和“保存回执从哪里来”。

随后读好友、群聊，再读 `ConversationSync`、`LocalCache`、`DeviceAck`。最后再读 Outbox、MQ、Redis 与 Netty。这样每次引入一个陌生组件，都能对应到已有业务问题。

### 21.2 第二遍沿失败读

按以下场景逐个找到防线，先预测状态，再观察代码：

| 场景 | 你应找到的关键位置 |
| --- | --- |
| 消息保存成功但回执丢失 | 原 clientMessageId、数据库唯一约束、旧消息返回 |
| 非成员猜到会话号 | Service 成员检查、SQL 可见范围 |
| 成员被移除时消息已经排队 | 出站 beforeHandle 再鉴权 |
| 收到 105 但没有 101 至 104 | 连续 cursor 与 `/sync` |
| IndexedDB 中止 | 事务 complete/abort、durableCursor 不提前 |
| 浏览器缓存被清掉 | generation 重建、不能直接采用服务端 ACK |
| Outbox 发布成功后进程退出 | 租约回收、重复发布、客户端去重 |
| Redis 重启清空 | 本地补集、有效连接重新登记 |
| 客户端不读取 | 出站限制、关闭与重连补齐 |

### 21.3 真正动手完成的十二个练习

以下是学习任务，不是声称你已经完成的开发经历。建议在独立副本或明确隔离的练习环境操作，保留原数据和证据。

1. 不看正文画出一次发送的时序图，标出两个数据库系统和所有提交点。
2. 查询一个会话最新十条消息，对照 messageId、seq 和 clientMessageId，解释各自用途。
3. 重复提交同一逻辑发送，核对 SQL 只有一行；再改正文使用原编号，观察冲突。
4. 让一个非成员请求历史，解释为何错误响应不应泄露会话详细信息。
5. 给会话准备超过两页消息，观察 beforeSeq 变化和旧历史阅读位置。
6. 让一台设备断线，预测 afterSeq 与 throughSeq 的变化，再恢复验证。
7. 手动构造“先收到较大 seq”的学习输入，确认连续游标不会跨缺口；不要修改真实生产数据。
8. 用现有 Cache 验证入口观察本地事务中止，证明 ACK 未提前，再重试。
9. 撤销一台设备，找到数据库撤销、事务事件、连接关闭和后续请求拒绝的四处代码。
10. 跟踪一条 Outbox 从 PENDING 到 PUBLISHED，对照发布审计和消费审计，说明状态不同。
11. 阅读 Redis 四个 Lua 脚本，分别解释“先比较再修改”避免哪种竞态。
12. 只在练习分支或副本增加一个小能力，例如“会话内按消息号定位”，先写清权限和分页边界，再实现并验收。

做完后，每个练习留下“预期、操作、实际结果、对应代码、未覆盖情况”。这比只记住术语更接近亲自开发的理解。

### 21.4 从零重建时每一步怎样验收

| 步骤 | 最小实现 | 验收方式 |
| --- | --- | --- |
| 1 | Boot 健康接口与 Vue 页面 | 页面能请求接口，错误可定位 |
| 2 | MySQL 和 Flyway | 重启不重建数据，迁移可核对 |
| 3 | 登录与退出 | 正确密码成功，旧凭证退出后失败 |
| 4 | 最小单聊与历史 | 双端实时、刷新与重启保留 |
| 5 | 原编号幂等 | 同编号只入库一次，改内容冲突 |
| 6 | 好友与群成员模型 | 非成员拒绝，重入历史边界正确 |
| 7 | 游标补齐 | 断线多页，无缺失无重复 |
| 8 | 设备与撤销 | A1 撤销 A2，A1 不受影响 |
| 9 | IndexedDB 与 ACK | 中止不提前确认，刷新可恢复 |
| 10 | Outbox 与 MQ | 故障恢复，重复不重复保存 |
| 11 | Redis 与 Netty 边界 | 索引失效可恢复，慢连接受限 |
| 12 | Docker 与压力验证 | 环境、负载、计时与失败证据齐全 |

不要在自己的练习里一次替换多个组件。每完成一个可观察行为就留一份验收记录，后续出了问题才能比较。

## 22 面试讲解与简历表述

### 22.1 项目介绍参考

下面是一段基于本手册对应版本的讲解提纲。职责、实现范围和测试结论应分别对应源码与验证记录；当前版本以根目录 README 为准。

“这个项目是一套多浏览器设备的文字聊天系统。后端用 Spring Boot 和 MyBatis，MySQL 保存会话、消息、成员和设备进度。实时连接由 Netty 接收，再交给 Spring STOMP 处理。发送时在同一 MySQL 事务中保存消息和 Outbox，后台把事件发布到 RocketMQ，消费者查询真实消息后向有权限的用户连接推送。”

“我重点理解和验证的是异常情况下的状态一致性。发送结果未知时沿用客户端编号重试，数据库唯一约束防止重复保存；接收端按消息 ID 合并，用会话序号维护连续位置，断线后分页补齐。消息快照在 IndexedDB 事务成功后才进入设备 ACK 协议，各设备进度分开。Redis 负责可重建连接登记，目前是单后端节点。”

“完整 Docker 部署和重复投递、断线补齐各 20 轮的验证已有记录。性能目标尚未通过，不能写 500 连接下持续 100 条每秒 30 分钟或 P99 180ms；目前还需要围绕单连接处理和数据库争用继续测量。”

### 22.2 高频追问与回答要点

**为什么同时需要 clientMessageId 和 messageId？** 前者在数据库写入之前就存在，用于重试同一发送；后者是保存后的业务消息身份，用于后续关联和接收合并。

**为什么不能拿时间戳排序？** 客户端时钟不同，服务端时间也不表达完整事务先后；会话事务内 seq 给出明确顺序。

**同一会话高并发会不会有问题？** 会话行锁串行分配序号，正确性容易说明，但热点会话吞吐受限，需要测量锁等待及事务耗时，当前不声称支持超大群。

**历史为什么用游标？** 会话与 seq 索引可定位范围，页面边界稳定，也避免深 OFFSET 的跳过成本；仍要遵守成员可见范围。

**事务 Outbox 是不是分布式事务？** 当前只是消息与事件在同一 MySQL 本地事务提交，MQ 在事务外重试，没有使 MySQL 与 MQ 原子提交。

**Outbox 怎样避免两个线程乱改状态？** 短事务锁行领取，SKIP LOCKED 减少争用，租约令牌和到期条件拒绝旧持有者写回。

**为什么 MQ 还会重复？** 确认丢失、发布状态未写回、消费确认失败都可能重投；系统允许重复传播，靠业务身份与客户端合并处理。

**你实现了消息恰好一次吗？** 实现了受唯一约束保护的重复发送只保存一次，以及客户端重复消息合并；没有端到端恰好一次承诺。

**ACK 是不是已读？** 不是。它是一个设备代次的持久处理声明；用户已读要另做产品协议。

**为什么 ACK 之前还要重新读取 IndexedDB？** 页面内存收到与事务提交不是同一事实，确认必须依据已提交快照并逐条核对批次。

**服务端已经 ACK 到 500，新浏览器直接从 500 后补齐可以吗？** 不能。进度绑定原缓存代次，新缓存没有那一段消息，应该按初始化规则建立新代次。

**Redis 丢数据会不会丢聊天？** Redis 存连接提示，消息与 ACK 在 MySQL，本地真实连接可作为补集，后台重建索引。

**Redis 是不是已经实现分布式在线路由？** 当前没有跨节点转发。保存 nodeId 只是后续设计所需信息，不是完成转发的证明。

**为什么 Netty I/O 线程不查数据库？** 阻塞查询会拖住共享事件循环；项目在连接自己的虚拟线程处理业务，并保留队列上限。

**为什么不把队列设为无限？** 过载会转变为内存与延迟问题，有限缓冲才能把异常连接隔离并使失败可观察。

**P99 180ms 怎么测出来的？** 当前没有测到这个结论。最终小规模短测 P99 为 393.641ms，目标容量与时长未通过。

**最后一个性能瓶颈是什么？** 已确认发送连接入站队列达到上限；具体事务、鉴权、ACK 与资源配额的贡献还需要容量期间采样，不能把猜测说成已定位 SQL 根因。

**现在能不能直接公网发布？** 当前是本地 Docker 演示，还需要 HTTPS、配置与凭证治理、监控备份、保留策略、安全与容量等正式上线工作。

### 22.3 目前可以采用的简历文字

项目名称可写“多端即时通信系统”。日期按你的真实参与时间填写。

“基于 Java、Spring Boot、MyBatis 和 MySQL 实现好友申请、单聊群聊、会话与消息模块；通过会话序号、联合索引和游标分页查询历史，校验成员身份及入群可见范围。”

“采用事务 Outbox，在同一 MySQL 事务内保存消息与投递事件，后台经 RocketMQ 发布并处理失败重试；通过唯一约束防止重复保存，接收端按消息 ID 合并并按会话序号补齐。”

“按设备区分登录与同步进度，使用 Redis 维护可重建连接登记，结合 IndexedDB 提交与设备 ACK 跟踪连续处理范围；通过 Netty 有界队列和写入限制隔离异常积压连接。”

“完成 Docker Compose 部署，并在本地演示环境完成真实 MQ 重复投递与断线补齐各 20 轮验证。”

当前应删去“专用 4 核 8GB、500 连接下 100 条每秒持续 30 分钟、P99 180ms”等未通过指标。也不应添加已读、跨节点转发、生产级高可用或无限自动重试。

## 23 源码导航与术语速查

### 23.1 最重要的源码入口

下列路径相对于项目根目录。根目录为：

```text
C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system
```

| 想理解的问题 | 文件或目录 |
| --- | --- |
| 启动和依赖 | `backend/pom.xml`、`ChatApplication.java` |
| 登录与设备 | `backend/src/main/java/com/example/chat/auth/` |
| 消息保存与历史 SQL | `chat/ChatService.java`、`chat/ChatMapper.java` |
| 实时权限 | `chat/ChatSocketAuthorization.java` |
| STOMP 与执行器 | `chat/ChatWebSocketConfig.java`、`ConnectionInboundExecutor.java` |
| 传输与慢连接 | `backend/src/main/java/com/example/chat/transport/` |
| 好友与群 | `friend/FriendService.java`、`group/GroupService.java` |
| Outbox | `backend/src/main/java/com/example/chat/outbox/` |
| MQ 生产与消费 | `mq/RocketMqTransport.java` |
| Redis 连接登记 | `routes/ConnectionRegistry.java`、`resources/routes/*.lua` |
| 本地合并与补齐 | `frontend/src/api/conversationSync.ts` |
| 本地事务 | `frontend/src/api/localCache.ts` |
| ACK 协调 | `frontend/src/api/deviceAck.ts`、`chat/DeviceSyncService.java` |
| 页面与发送状态 | `frontend/src/views/ChatView.vue` |
| 延迟采集 | `chat/DeliveryLatencyRecorder.java` |
| 部署与验收入口 | `deploy/stack-compose.yaml`、`scripts/verify-round7.ps1` |

表中 `chat/`、`auth/`、`outbox/` 等 Java 包目录均位于 `backend/src/main/java/com/example/chat/`。数据库资源位于 `backend/src/main/resources/`。

### 23.2 进一步阅读现有专题文档

本手册把当前链路串起来；以下文档保留更细的阶段操作与历史语义。旧文档中写“未新增 MQ、Redis”等，需要结合它所属阶段理解。

- [原始需求与设计基线](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/design-baseline.md)
- [消息保存流程](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/message-flow.md)
- [重试与确认丢失](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/reliability-flow.md)
- [群与成员边界](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/group-flow.md)
- [断线补齐](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/sync-flow.md)
- [本地事务与刷新恢复](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/cache-flow.md)
- [设备 ACK 与缓存代次](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/device-ack-flow.md)
- [RocketMQ 投递流程](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/rocketmq-flow.md)
- [Redis 连接登记](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/redis-route-flow.md)
- [第六轮负载与回归](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round6-load-2026-11-16.md)
- [第七轮容量与计时修正](C:/Users/HW/Documents/Codex/2026-11-16/zhe/outputs/chat-system/docs/round7-capacity-2026-11-16.md)

### 23.3 术语速查

| 术语 | 在本项目中的直白解释 |
| --- | --- |
| 幂等 | 同一个逻辑请求重试，不能额外产生另一条业务结果 |
| 联合索引 | 按多个字段组织索引，这里重点是会话编号与序号 |
| 游标分页 | 带上一页边界继续查，不依赖深页码跳过 |
| 行锁 | 事务持有某条记录的锁，相关修改需按顺序执行 |
| Outbox | 和业务数据一起提交、供后台处理的事件表 |
| 租约 | 临时领取任务的有效期，过期后可以由新工作者接管 |
| 令牌条件更新 | 只有仍持当前领取令牌的任务才能写回状态 |
| 消费 offset | Broker 侧某消费组的处理位置 |
| 背压 | 让生产侧感受到处理侧来不及的压力 |
| 连续游标 | 基线之后没有缺口的最大位置 |
| generation | 某份缓存与设备进度的代次身份 |
| batchId | 服务器曾发放的一个可确认消息范围的编号 |
| 降级 | 某组件失败时使用受限但可继续工作的替代路径 |
| P99 | 按既定统计方式得到的 99 百分位耗时 |
| 验收证据 | 能对应负载、环境、代码版本和结果的留存记录 |

### 23.4 学完后的自检

合上文档后，试着完整回答：Alice 点发送后有哪些持久化位置？哪一步失败会重试？重试沿用哪个编号？消息顺序由谁分配？Bob 的 ACK 为什么不能代表 Alice 的 A2？Redis 清空后消息在哪里？群成员重新加入为什么要换成员版本？目标负载失败时哪些数据能说明问题，哪些只是猜测？

能把答案落到具体表、具体方法和一次实际操作，再亲手完成第 21 章的练习，你就不只是“听说过项目用了这些技术”，而是能够解释、调试并继续修改这套系统。
