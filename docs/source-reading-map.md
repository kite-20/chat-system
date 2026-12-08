# 聊天项目源码目录与阅读顺序

核对日期：2026-12-07。正式工程：`D:\CodexWork\chat-system`。

这份地图回答三个问题：整个工程有哪些目录、每个目录里的文件做什么、你应该按什么顺序打开它们。按本次磁盘上的文件核对，正式后端有 68 个 Java 文件，前端 `src` 有 17 个文件，后端有 27 个 Java 测试文件。

文件旁的序号表示建议阅读顺序，不表示运行时调用顺序。运行时顺序单独写在“串起来读”中。遇到依赖别的模块的方法，可以先看它的入参、返回值和用途，等读到相应模块再深入。

## 1. 整个工程的目录

```text
chat-system/
  README.md                  当前功能、启动方式、验证范围与源码入口
  AGENTS.md                  项目协作约定
  backend/
    pom.xml                  后端依赖、Java 版本、构建设置
    src/
      main/
        java/com/example/chat/
          ChatApplication.java
          auth/              登录、会话、设备与 HTTP 请求边界
          friend/            好友申请、好友关系、打开单聊
          group/             建群、成员管理与群权限
          chat/              会话、消息保存、连接鉴权、补齐、设备 ACK、容量
          outbox/            持久投递任务、抢占、重试及消费后的投递组织
          mq/                RocketMQ 发布、消费与审计
          routes/            Redis 客户端、连接登记、跨网关通知
          transport/         Netty WebSocket 网络连接与资源限制
          health/            健康检查、运维权限、指标与阶段计时
        resources/
          application.properties
          application-local.properties
          db/migration/      V1 到 V8 数据库建表与结构演进
          routes/            Redis Lua 脚本
      test/
        java/com/example/chat/  与正式包对应的 Java 测试
        resources/              测试配置
  frontend/
    index.html               浏览器 HTML 入口
    package.json             前端依赖与脚本入口
    vite.config.ts           前端开发代理与构建设置
    src/
      main.ts                Vue 启动
      App.vue                登录页、恢复登录、切换聊天主界面
      views/                 聊天及好友、群、设备面板
      api/                   HTTP、WebSocket、补齐、本地缓存、设备确认
      style.css              页面样式
    tests/                   Node 集成脚本及浏览器测试
  deploy/                    Docker Compose、Dockerfile、Nginx、MQ 配置
  scripts/                   启停、构建、诊断、验证与压测辅助脚本
  loadtest/                  另外保留的 Java/Gatling 压测工程
  docs/
    study/guided/            当前逐轮源码讲义
    study/                   阅读索引、命令、笔记、进度及轮次提纲
    interview-practice/      项目与 Java 自测题
    evidence/                已有测试与压测证据
    learning/                历史教材
  .tools/                    本机配置、缓存、运行记录、构建产物等
```

`com/example/chat` 是 Java 包名对应的目录。它下面又有一个 `chat/`，这个才是聊天功能包。因此路径中出现 `.../chat/chat/ChatService.java` 是正常的。

网关 A、网关 B 运行的是同一套后端代码，只是配置、端口和进程身份不同。不要把这些 Java 包理解成独立部署的微服务。

`target/`、`dist/`、`node_modules/` 是构建产物或下载的依赖，不是第一轮学习对象。`.tools/` 也不作为业务源码阅读入口；其中的本机凭据不需要抄进学习笔记。

## 2. 先按这个总顺序读

| 轮次 | 阅读范围 | 这一轮必须搞懂什么 |
| --- | --- | --- |
| 1 | `README.md`、`backend/pom.xml`、`ChatApplication.java`、`application.properties` | 系统由哪些进程和依赖组成，后端从哪里启动 |
| 2 | `health/HealthController.java`，配合前端 `api/health.ts` | 一个最简单的 HTTP 请求如何进入 Java 并返回 |
| 3 | `auth/`，配合 `App.vue`、`api/auth.ts`、V1/V5 | 登录、Cookie、会话、设备、退出如何串起来 |
| 4 | `friend/` → `group/`，配合 V2/V3/V4 | 会话和成员关系怎样产生，谁能操作什么 |
| 5 | `chat/` 的数据结构、控制器、服务、Mapper | 发消息怎样校验、去重、分配序号并保存 |
| 6 | `outbox/` → `mq/`，中间按调用来回跳 | 保存之后如何异步发布、消费和重试 |
| 7 | `routes/` → `transport/`，回读连接鉴权 | 另一个网关如何得知消息，网络连接怎样收发 |
| 8 | 回到 `chat/` 的历史、补齐、设备 ACK | 掉线、乱序、重复、本地落盘后的确认怎样处理 |
| 9 | 前后端容量控制与 `health/` 其余文件 | 高负载怎样限制，慢在哪里怎样观察 |
| 10 | 对应测试 → 部署配置 → 启停脚本 | 怎样验证行为、怎样让整套项目运行 |

第一遍先读通一条正常流程，第二遍补权限、失败、重试和并发分支。配置先知道作用，等业务中实际用到该参数时再核对数值。

## 3. 读文件名前，先认识这些角色

| 名称 | 在本项目里怎样理解 |
| --- | --- |
| `Controller` | 接收请求，取得身份或参数，调用业务方法，返回结果 |
| `Service` | 处理业务规则，组织多个数据库操作，确定事务边界 |
| `Mapper` | 大部分是 MyBatis 接口，注解中直接写 SQL；本项目没有另一个主要的 XML Mapper 目录 |
| `Dtos` / `View` / `Row` | 请求或响应结构、返回前端的数据、数据库查询结果；具体以定义为准 |
| `Config` / `Properties` | 组装组件，或者承接配置参数及其校验 |
| `Filter` / `Authorization` | 请求或消息经过时执行校验；HTTP 与 WebSocket 使用不同入口 |
| `Worker` / `Scheduler` | 后台执行任务，常常不在用户请求线程里运行 |
| `Initializer` | 启动时准备演示数据，不是用户注册或正常发消息的入口 |

常见阅读路径是“Controller → Service → Mapper → 表结构 → 返回结构”。但程序运行前可能先经过 Filter；阅读顺序与运行顺序要分开理解。

## 4. 后端入口与 resources

### 4.1 启动入口

先打开 [ChatApplication.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/ChatApplication.java)。

这里只需要看懂：`main()` 调用 Spring Boot 启动，`@SpringBootApplication` 是应用配置入口，`@EnableScheduling` 允许项目中的定时任务运行。第一遍无需追进 Spring 源码。

### 4.2 resources 内部顺序

目录：`backend/src/main/resources/`。

| 顺序 | 文件或目录 | 阅读任务 |
| --- | --- | --- |
| 1 | `application.properties` | 找数据库、Outbox、MQ、Redis、连接数、线程池和运维参数；容器环境变量会覆盖其中部分值 |
| 2 | `application-local.properties` | 看本地 profile 增加了什么；它并不是所有启动方式都会自动启用 |
| 3 | `db/migration/` | 按下面的 V1 → V8 顺序看结构演进，再随功能回读 |
| 4 | `routes/` | 学到 Redis 登记、跨节点和限流时再看 Lua |

数据库迁移目录：`backend/src/main/resources/db/migration/`。

| 顺序 | 文件 | 重点 |
| --- | --- | --- |
| 1 | `V1__users_and_login_sessions.sql` | 用户与登录会话，账号、密码哈希、会话有效期 |
| 2 | `V2__direct_conversation_messages.sql` | 会话、会话成员、消息、一次性 WebSocket 票据；会话序号与消息唯一约束 |
| 3 | `V3__friends_and_requests.sql` | 好友申请与好友关系 |
| 4 | `V4__groups_and_membership.sql` | 在会话与成员表上增加群相关状态、成员版本与可见范围 |
| 5 | `V5__devices_and_session_revocation.sql` | 设备表及会话的设备、撤销、浏览器身份关联 |
| 6 | `V6__device_conversation_ack.sql` | 设备同步代次和服务器发放的同步批次 |
| 7 | `V7__transactional_outbox.sql` | Outbox 事件、状态、领取与重试相关字段 |
| 8 | `V8__rocketmq_publication_and_consumption.sql` | Outbox 的 MQ 发布信息、发布尝试与消费尝试审计 |

不要只读某个表第一次出现的 SQL：后面的迁移可能修改它。比如会话表要结合 V2、V4，登录会话表要结合 V1、V5。

Lua 目录：`backend/src/main/resources/routes/`。

| 顺序 | 文件 | 阅读任务 |
| --- | --- | --- |
| 1 | `register.lua` | 记录和索引怎样登记，如何处理记录所有者与有效期 |
| 2 | `renew.lua` | 怎样在匹配原记录的前提下续租 |
| 3 | `remove.lua` | 怎样避免旧所有者删除不属于自己的记录 |
| 4 | `select.lua` | 怎样按有效期选取索引候选 |
| 5 | `token-bucket.lua` | 用户令牌桶怎样在 Redis 内一次完成检查、补充、扣减 |

## 5. auth：从你截图展开的包开始

目录：`backend/src/main/java/com/example/chat/auth/`。

**目标：能回答“登录成功以后，服务器凭什么认识我；设备被撤销以后，旧请求为什么不能继续用”。**

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 1 | `AuthController.java` | 找 `/api/auth/login`、`/me`、`/logout`；看 `LoginRequest`、Cookie 写入和清除 |
| 2 | `UserView.java` | 返回前端哪些字段；区分用户 ID、设备 ID、登录身份 ID |
| 3 | `UserAccount.java` | 数据库查询对象；密码哈希为何存在这里而不在返回前端的对象中 |
| 4 | `AuthService.java` | 按 `login()` → `currentUser()` → `logout()` → `revokeDevice()` 阅读 |
| 5 | `PasswordConfig.java` | `PasswordEncoder` 从哪里来；当前使用 BCrypt，强度参数为 12 |
| 6 | `UserMapper.java` | 登录按用户名查谁；演示账号怎样写入 |
| 7 | `SessionMapper.java` | 会话怎样保存、查询、锁定、撤销和删除；区分 token 原文与哈希 |
| 8 | `DeviceMapper.java` | 设备键如何关联已有设备，设备状态和最后活动时间如何维护 |
| 9 | `AuthRequestFilter.java` | POST 来源和自定义请求头检查；页面登录身份变化时如何拒绝旧请求 |
| 10 | `HttpOriginProperties.java` | 上一步允许的网页来源从哪里配置 |
| 11 | `DeviceController.java` | 列设备和撤销设备的接口；回到 `AuthService` 看权限 |
| 12 | `SessionsRevoked.java` | 会话撤销事件带什么数据；查使用处，跳到 `ChatSocketAuthorization.revoked()` |
| 13 | `AuthException.java` | 身份错误怎样带状态码、业务错误码和提示 |
| 14 | `ApiExceptionHandler.java` | HTTP 异常怎样转换成统一响应；虽然放在 auth，处理范围不只登录 |
| 15 | `DemoAccountInitializer.java` | 启动演示账号从哪里来；需要结合配置开关理解 |

串起来读：

```text
App.vue.submitLogin()
  → frontend/src/api/auth.ts 的 login()
  → AuthRequestFilter.doFilterInternal()
  → AuthController.login()
  → AuthService.login()
  → UserMapper + PasswordEncoder + DeviceMapper + SessionMapper
  → Set-Cookie + UserView
  → App.vue 更新 user，显示 ChatView
```

当前是登录与演示账号初始化，没有独立用户注册页面或注册接口；不要把 `DemoAccountInitializer` 当注册模块。

完成标准：不看文件也能讲出“密码验证、会话生成、Cookie、后续认证、退出、撤销事件”这六步，再在代码中逐一指出位置。

## 6. friend：好友与打开单聊

目录：`backend/src/main/java/com/example/chat/friend/`。

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 1 | `FriendController.java` | 列好友、搜索用户、申请、接受/拒绝、打开会话的接口 |
| 2 | `FriendDtos.java` | 搜索结果的关系状态、申请状态、申请入参 |
| 3 | `FriendService.java` | 按 `search()` → `apply()` → `respond()` → `openDirect()`；回读 `lockPair()` |
| 4 | `FriendMapper.java` | 申请记录、双向好友关系、加锁与查询 SQL |

串起来读：`FriendsPanel.vue → api/friends.ts → FriendController → FriendService → FriendMapper`。读 `openDirect()` 时再跳 `ChatMapper`，看单聊会话与成员怎样建立。

完成标准：说明申请和好友关系是两种记录；接受申请为何涉及多个数据库操作；好友关系与聊天会话是什么关系。

## 7. group：群与成员

目录：`backend/src/main/java/com/example/chat/group/`。

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 1 | `GroupController.java` | 建群、详情、邀请、移除、退出、解散的接口 |
| 2 | `GroupDtos.java` | 创建入参、成员角色和群详情 |
| 3 | `GroupService.java` | 按 `create()` → `detail()` → `invite()` → `remove()` → `leave()` → `dissolve()` |
| 4 | `GroupMapper.java` | 群会话加锁、成员加入/离开、群状态更新；配合 V4 |

串起来读：`GroupsPanel.vue → api/groups.ts → GroupController → GroupService → GroupMapper / FriendMapper / ChatMapper`。

完成标准：解释普通成员和群主的操作范围；解释 `joinedSeq`、`membershipVersion` 如何影响之后的消息读取和缓存。

## 8. chat：文件最多，拆成四次读

目录：`backend/src/main/java/com/example/chat/chat/`。

这个包同时放了业务、连接鉴权、同步和容量控制。不要第一天就把 22 个文件逐行读完。

### 8.1 第一次：会话、保存消息、历史

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 1 | `ChatDtos.java` | `SendMessageRequest`、`MessageView`、`SendReceipt`、分页响应和错误结构 |
| 2 | `ChatController.java` | HTTP 会话列表、历史、补齐入口；这里没有主要的实时发送入口 |
| 3 | `ChatSocketController.java` | STOMP `/app/chat/send` 的接收入口，`process()` 如何调用保存，如何定向回复 |
| 4 | `ChatService.java` | 先 `sendAuthenticated()`、`send()`，再 `conversations()`、`history()`、`sync()` |
| 5 | `ChatMapper.java` | 业务方法里用到哪个 SQL 就看哪个；重点是行锁、幂等查询、序号、成员可见范围 |
| 6 | `UserDirectory.java` | 用户名与用户 ID 的查询桥接；它也是 MyBatis 接口 |
| 7 | `ChatException.java` | 消息和业务异常怎样带业务码，限流错误怎样带重试时间 |
| 8 | `DemoConversationInitializer.java` | 演示好友与会话如何建立；不把演示初始化混进正常发送流程 |

发送主线：

```text
ChatView.vue.sendMessage() / transmit()
  → api/chat.ts 返回对象的 publish()
  → Netty / STOMP / ChatSocketAuthorization
  → ChatSocketController.send() / process()
  → ChatService.sendAuthenticated() / send()
  → ChatMapper 写 messages，OutboxMapper 写 outbox_events
  → 事务提交后返回
  → ChatSocketController 回复 SAVED
```

第一次读到 `UserSendLimiter.acquire()`，先记为“申请共享发送额度”；读到 `OutboxMapper.insert()`，先记为“同事务登记后台投递任务”，随后去读对应模块。

### 8.2 第二次：浏览器怎样建立有效连接

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 9 | `WebSocketTicketController.java` | 登录用户怎样申请临时连接票据 |
| 10 | `WebSocketTicketService.java` | `issue()`、`consume()`；有效期、随机票据、一次性消费 |
| 11 | `WebSocketTicketMapper.java` | 票据关联登录会话，消费时怎样锁定、校验和删除 |
| 12 | `ChatSocketAuthorization.java` | `preSend()` 中 CONNECT/SUBSCRIBE/SEND；之后看 `outbound()`、`revoked()`、本地连接索引 |
| 13 | `ChatWebSocketConfig.java` | `/app`、`/user`、`/queue`；鉴权器、Netty、入站执行器、出站线程池如何组装 |

连接主线：`api/chat.ts.connectChat()` 中 `beforeConnect` 申请票据 → WebSocket 握手 → STOMP CONNECT 带票据 → `preSend()` 消费票据并建立身份 → 订阅 → READY。

这一轮回看 `auth/SessionsRevoked.java`。HTTP 登录态与长连接不是两套互不相关的身份。

### 8.3 第三次：补齐与设备 ACK

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 14 | `DeviceSyncController.java` | 状态、初始化、取批次、提交 ACK 四类接口 |
| 15 | `DeviceSyncService.java` | `context()` → `initialize()` → `next()` → `ack()`；身份、代次、成员版本、批次范围验证 |
| 16 | `DeviceSyncMapper.java` | 同步代次和批次怎样保存，ACK 如何推进 |

配合前端 `conversationSync.ts → localCache.ts → deviceAck.ts`。历史分页、缺口补齐、本地持久化和设备 ACK 是相关但不同的工作。

完成标准：解释为什么不能“WebSocket 收到就直接宣称设备持久保存”，以及为什么 ACK 不能随便上报一个很大的序号。

### 8.4 第四次：容量与诊断

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 17 | `UserSendLimiter.java` | Redis Lua 用户级额度；回到 `ChatService.send()` 看幂等重试为什么不重复扣额 |
| 18 | `MessageCapacityProperties.java` | 出站线程数和排队任务上限，配置值如何校验 |
| 19 | `ConnectionInboundExecutor.java` | Spring 入站任务直接在当前连接工作线程执行，避免再加共享积压队列 |
| 20 | `BoundedChatExecutor.java` | 出站线程池、有界任务队列、满时由调用者执行的处理 |
| 21 | `DeliveryLatencyRecorder.java` | 服务端收到到接收设备 ACK 的关联样本；特别留意本进程与首个接收用户设备 ACK 的范围 |
| 22 | `ChannelDiagnostics.java` | 可选低频队列日志，观察哪些执行器和后台任务 |

## 9. outbox：保存之后，后台任务怎样继续

目录：`backend/src/main/java/com/example/chat/outbox/`。

Outbox 就是放在 MySQL 中的“待发布事件表”。它与消息一同提交，后台再发布到 MQ。这个包也放了 MQ 消费之后组织本地/跨节点投递的代码，不能只凭类名猜调用位置。

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 1 | `OutboxMapper.java` | `Event` 的字段；`insert()`、领取 SQL、租约、成功/失败状态更新；配合 V7/V8 |
| 2 | `OutboxQueue.java` | `claim()`、`owns()`、`completeAudited()`、`fail()`；短事务、所有者校验和退避 |
| 3 | `OutboxWorker.java` | `poll()` → `probe()` / `drain()` → `dispatch()`；工作线程何时领取、何时调 MQ |
| 4 | `OutboxConfig.java` | MQ 连接、Outbox 轮询、维护任务使用哪些调度器 |
| 5 | `OutboxPublisher.java` | **MQ 消费之后**组织本地投递和跨网关转发；它不是 Worker 发布 MQ 的封装 |
| 6 | `LocalMessageDelivery.java` | 查本机有权限的在线用户，只向有效订阅连接投递 |
| 7 | `OutboxFaults.java` | 本机、默认关闭的定向故障注入，供验证崩溃窗口等场景 |

前半段：`ChatService → OutboxMapper.insert → OutboxWorker → OutboxQueue → RocketMqTransport.publish`。

后半段：`RocketMqTransport.consume → OutboxPublisher.publish → LocalMessageDelivery.publish + CrossGatewayRelay.forward`。

完成标准：说明消息保存与 MQ 发布之间崩溃会怎样；MQ 已发出而数据库未标成功会怎样；为什么重复通知需要接收端去重。

## 10. mq：真正对接 RocketMQ

目录：`backend/src/main/java/com/example/chat/mq/`。

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 1 | `RocketMqTransport.java` | `connect()` → `publish()` → `consume()`；先读正常分支，再读失败、重投及关闭；看 `Envelope` 只有哪些字段 |
| 2 | `MqAudit.java` | 发布和消费的每次尝试怎样写审计表，状态能证明到哪一步 |

这里最重要的来回跳转是：从 `OutboxWorker.dispatch()` 跳入 `publish()`；再从 `consume()` 跳到 `OutboxPublisher.publish()`。

MQ 消费组分摊事件，不根据接收用户在哪台网关自动挑选消费者。用户连接位置和跨网关投递要继续读 `routes/`。

## 11. routes：Redis 与跨网关

目录：`backend/src/main/java/com/example/chat/routes/`。

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 1 | `SharedRedisClient.java` | 普通命令连接池和长期订阅连接分别怎样取得 |
| 2 | `RedisRouteStore.java` | Java 怎样加载、调用登记/续租/移除/选取 Lua |
| 3 | `ConnectionRegistry.java` | `connected()`、`disconnected()`、`reconcile()`；本地连接登记、续租、恢复与进程身份 |
| 4 | `CrossGatewayRelay.java` | `start()` → `listen()` / `renew()` → `forward()` → `accept()` → `deliver()` |

跨网关主线：

```text
某网关消费 MQ
  → OutboxPublisher.publish()
  → 本机 LocalMessageDelivery.publish()
  → CrossGatewayRelay.forward() 给其他在线网关进程发通知
  → 对方 accept()，进入有界队列
  → 对方 deliver() 查 MySQL
  → 对方 LocalMessageDelivery.publish()
  → 本机连接再次接受权限检查并收消息
```

注意当前实现的两件事：

1. `CrossGatewayRelay.forward()` 遍历其他在线网关进程发送通知，不是先查每个收件人的精确网关再只发给那一台。
2. 实际本地收件连接查询使用 `ChatSocketAuthorization` 的本地用户连接索引。`ConnectionRegistry.candidates()` 存在，不等于当前投递主线必然调用它；用 IDE“查找用法”核实。

完成标准：解释节点名与进程实例为什么分开；解释 Redis 通知漏掉时由谁补齐，以及为什么还必须重新查权限。

## 12. transport：浏览器和网关真正的网络连接

目录：`backend/src/main/java/com/example/chat/transport/`。

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 1 | `NettyGatewayProperties.java` | 主机、端口、连接上限、消息大小、队列大小、超时、来源白名单 |
| 2 | `NettyWebSocketServer.java` | `start()` 中网络处理链；然后内部 `UpgradeGuard`、`StompBridge`；最后 `stop()` |
| 3 | `NettyStompConnection.java` | `receive()` 怎样进有界队列，`run()` 怎样由每连接工作线程顺序处理 |
| 4 | `NettyWebSocketSession.java` | 把 Netty Channel 适配成 Spring WebSocketSession；发送、待写计数和关闭 |
| 5 | `WebSocketWriteGuard.java` | 网络写入时怎样限制待处理帧与字节，慢连接怎样处理 |

串起来读：`NettyWebSocketServer` 接收与握手 → `StompBridge` 收消息 → `NettyStompConnection` 队列与工作线程 → Spring STOMP 处理器 → `ChatSocketAuthorization` → `ChatSocketController`。

Spring 向外发消息时，最终又通过 `NettyWebSocketSession` 写回 Channel。数据库操作放在连接工作线程上，不要误说在 Netty I/O 线程里执行。

第一次只看清“接收、排队、交给业务、写回、关闭”五件事，不要求先读 Netty 依赖库内部源码。

## 13. health：健康、权限、指标

目录：`backend/src/main/java/com/example/chat/health/`。

| 顺序 | 文件 | 读什么 |
| --- | --- | --- |
| 1 | `HealthController.java` | `/api/health` 返回什么；它不是数据库、Redis、MQ 全链路探测 |
| 2 | `OperationsAccess.java` | 运维接口额外令牌怎样校验，未配置时怎样处理 |
| 3 | `MetricsController.java` | `/api/metrics` 怎样要求登录与运维令牌；每项计数从哪个组件读取 |
| 4 | `PipelineTimings.java` | 阶段枚举、2048 个最近样本、百分位数、进程生命周期最大值 |

配合 `chat/ChannelDiagnostics.java`、`chat/DeliveryLatencyRecorder.java` 与 `scripts/diagnose.mjs`。

完成标准：区分 HTTP 能响应、依赖可用、消息保存、MQ 发布、接收帧、设备 ACK；区分单进程计数与共享数据库计数。

## 14. 前端：把“页面点击”接到后端

### 14.1 frontend 根目录与 src 入口

| 顺序 | 文件 | 阅读任务 |
| --- | --- | --- |
| 1 | `package.json` | 找 Vue、STOMP、Vite 及运行/测试脚本，不必逐项背版本 |
| 2 | `index.html` | 看挂载元素和脚本入口 |
| 3 | `src/main.ts` | 看 Vue 怎样挂载 `App.vue` |
| 4 | `src/App.vue` | `restoreSession()`、`submitLogin()`；登录后怎样显示聊天页；`/health` 怎样分支 |
| 5 | `vite.config.ts` | 本地开发时 `/api` 代理 HTTP，`/ws` 代理 WebSocket |
| 6 | `tsconfig.json` | 有类型报错或构建问题时再查编译设置 |
| 7 | `src/style.css` | 功能读通后，再看布局、状态样式和响应式规则 |

`package-lock.json` 锁定安装依赖，`.npmrc` 是 npm 配置，第一遍无需逐行读。不要寻找当前仓库并不存在的 `router/`、`store/`、`LoginView.vue`：目前登录在 `App.vue`，界面状态主要在 Vue 组件与这些辅助类中。

### 14.2 views：五个页面/面板文件

目录：`frontend/src/views/`。

| 顺序 | 文件 | 阅读任务 |
| --- | --- | --- |
| 1 | `ChatView.vue` | 聊天主界面，先看它怎样组合下面三个面板；内部函数按下一段分批阅读 |
| 2 | `FriendsPanel.vue` | 搜索、申请、接受/拒绝、选择好友；配合后端 friend |
| 3 | `GroupsPanel.vue` | 创建群、成员管理；配合后端 group |
| 4 | `DevicesPanel.vue` | 列设备、撤销设备；配合后端 auth |
| 5 | `HealthView.vue` | 独立连接检查页面，适合最开始练 HTTP，也可最后回看 |

`ChatView.vue` 较长，建议按这些功能块阅读，不要求从第一行硬读到最后：

| 次序 | 函数或区域 | 你要找的关联 |
| --- | --- | --- |
| 1 | `onMounted`、`reconnect()`、`refreshConversations()`、`loadConversation()` | 页面进入、连接、加载会话和数据 |
| 2 | `openFriend()`、`openConversation()`、`selectConversation()` | 点击好友、选择会话后发生什么 |
| 3 | `sendMessage()`、`transmit()` | 输入如何变成待发消息，使用什么 ID，怎样提交 |
| 4 | `receiptReceived()`、`sendError()`、`mergeMessages()` | 保存回执、失败、收到消息如何更新界面 |
| 5 | `loadOlder()`、`syncAll()`、`cacheChanged()` | 历史翻页和实时补齐怎样配合 |
| 6 | `saveCache()`、`persist()`、`DeviceAck` 使用处 | 草稿/待发、本地持久化、ACK 的先后关系 |
| 7 | `reconcileMemberships()`、`signOut()`、卸载与离线回调 | 成员变化、退出、断网、组件销毁如何清理 |

### 14.3 api：九个文件

目录：`frontend/src/api/`。这里除了接口封装，也有同步、缓存和 ACK 的业务协调类。

| 顺序 | 文件 | 阅读任务 |
| --- | --- | --- |
| 1 | `auth.ts` | `login()`、`getCurrentUser()`、`logout()`；设备键、Cookie 请求、响应验证 |
| 2 | `sessionScope.ts` | 当前登录身份、旧请求结果和缓存隔离；查 `setLoginScope()`、`invalidateLogin()` |
| 3 | `chat.ts` | 先类型与 `request()`，再会话/历史接口，最后 `connectChat()`、订阅和 `publish()` |
| 4 | `friends.ts` | 各好友操作对应哪个 HTTP 接口 |
| 5 | `groups.ts` | 各群操作对应哪个 HTTP 接口 |
| 6 | `conversationSync.ts` | `ConversationSync` 怎样合并实时消息、识别缺口、固定上界分页补齐 |
| 7 | `localCache.ts` | `LocalCache`、IndexedDB 表、事务完成、连续游标、身份与成员版本校验 |
| 8 | `deviceAck.ts` | `DeviceAck` 如何拿批次、持久保存后再确认，怎样处理重试和代次 |
| 9 | `health.ts` | 最简单的健康检查请求，可以在第一轮提前阅读 |

前端发送完整闭环：`ChatView.sendMessage → transmit → chat.ts.publish → 后端 → receipts/messages/errors 订阅 → ChatView 对应回调 → 更新状态与界面`。

恢复与确认闭环：`收到实时消息/发现缺口 → ConversationSync → LocalCache 事务完成 → DeviceAck 与服务端批次校验 → DeviceSyncService.ack`。要按实际调用继续深入：设备确认不是直接拿任意实时帧序号上报。

## 15. 测试目录：与正在读的业务配对

### 15.1 后端测试

目录：`backend/src/test/java/com/example/chat/`。包名和正式代码大致对应，测试配置在 `backend/src/test/resources/application.properties`。

建议按下面顺序读。读测试先找“准备了什么 → 执行哪个动作 → 断言什么”，再确认依赖是真实服务还是模拟对象。表格中的主题是阅读入口，不是对每个测试所有分支的穷尽说明。

| 顺序 | 包 | 文件与建议顺序 |
| --- | --- | --- |
| 1 | `health` | `HealthControllerTest.java` → `OperationsAccessTest.java` → `MetricsAccessIntegrationTest.java` |
| 2 | `auth` | `AuthIntegrationTest.java` → `HttpOriginTest.java` → `DeviceIntegrationTest.java` |
| 3 | `friend` | `FriendIntegrationTest.java` |
| 4 | `group` | `GroupIntegrationTest.java` |
| 5 | `chat` | `DemoConversationInitializerTest.java` → `ChatIntegrationTest.java` → `ChatReplyRoutingTest.java` → `ChatSocketRecipientTest.java` → `SyncIntegrationTest.java` → `DeviceAckIntegrationTest.java` → `UserSendLimiterTest.java` → `MessageCapacityTest.java` → `DeliveryLatencyRecorderTest.java` |
| 6 | `outbox` | `OutboxIntegrationTest.java` → `OutboxDispatchCapacityTest.java` → `LocalMessageDeliveryTest.java` |
| 7 | `routes` | `RedisRouteStoreTest.java` → `ConnectionRegistryFallbackTest.java` → `CrossGatewayRelayTest.java` |
| 8 | `transport` | `NettyTransportIntegrationTest.java` → `NettyAdmissionTest.java` → `NettyTransportLimitsTest.java` → `NettySlowReaderTest.java` |

不要把测试方法名当作证据结论，也不要把 mock 场景当成真实多节点故障验证。需要运行时再使用项目现有测试入口；本次只是阅读地图，没有启动或执行这些测试。

### 15.2 frontend/tests

建议先读当前双网关测试，再按需追历史阶段脚本。

| 顺序 | 文件 | 阅读任务 |
| --- | --- | --- |
| 1 | `cluster-client.mjs` | 测试客户端的登录、WebSocket、请求、同步和等待工具 |
| 2 | `cluster.mjs` | 正常跨节点业务与可靠性验证主线 |
| 3 | `cluster-ui.mjs` | 真实浏览器页面交互检查 |
| 4 | `cluster-operations.mjs` | 运维指标接口权限检查 |
| 5 | `cluster-faults.mjs` | 实际依赖故障与恢复步骤；只读时不要顺手运行 |
| 6 | `cluster-load.mjs` | 连接、发送速率、接收样本、实时与补齐分开统计 |
| 7 | `runtime.mjs`、`cache-reset.mjs` | 历史阶段运行辅助与缓存测试工具，遇到导入时再跳入 |
| 8 | `load-evidence.mjs` → `load-evidence.test.mjs` | 相关压测证据处理逻辑与它自身的测试 |
| 9 | `stage0.mjs`、`stage1.mjs`、`stage2.mjs`、`stage3.mjs` | 早期阶段验证，核对脚本假定的环境 |
| 10 | `stage4a.mjs`、`stage4b.mjs`、`stage5.mjs` | 后续历史阶段验证 |
| 11 | `stage6a.mjs`、`stage6a-migration.mjs`、`stage6b.mjs`、`stage6c.mjs` | 本地缓存/同步相关历史阶段材料，按需要追读 |
| 12 | `stage7a.mjs`、`stage7b.mjs`、`stage7c.mjs` | Outbox/MQ/路由相关阶段验证，结合实际断言 |
| 13 | `round3-delivery.mjs`、`round5-stack.mjs`、`round6-load.mjs` | 之前轮次的投递与容量测试，不能直接替代当前集群结论 |

`frontend/tests` 中的 Node 客户端测试并不都等于浏览器 UI 测试。是否启动浏览器要看脚本本身，例如 `cluster-ui.mjs`。

## 16. deploy：看清楚当前是哪套环境

| 顺序 | 路径 | 阅读任务 |
| --- | --- | --- |
| 1 | `deploy/cluster-compose.yaml` | 当前双网关环境：MySQL、Redis、MQ、网关 A/B、前端的端口、依赖、数据卷、环境变量 |
| 2 | `deploy/cluster/nginx.conf` | `/api` 与 `/ws` 分别转给谁，怎样把页面接到两个网关 |
| 3 | `deploy/stack/backend.Dockerfile` | 当前常规集群构建复用的后端 Dockerfile；根据 Compose 的实际引用读取 |
| 4 | `deploy/cluster/frontend.Dockerfile` | 当前常规集群前端镜像怎样放入静态页面与 Nginx 配置 |
| 5 | `deploy/cluster/broker.conf` | 当前集群的 RocketMQ Broker 配置 |
| 6 | `deploy/source-build.yaml` | 容器内源码构建如何覆盖默认 Dockerfile |
| 7 | `deploy/cluster/backend-source.Dockerfile` → `deploy/cluster/frontend-source.Dockerfile` | 容器里如何编译后端与前端 |
| 8 | `deploy/compose.yaml`、`deploy/redis-compose.yaml`、`deploy/rocketmq-compose.yaml` | 保留的开发/单依赖环境 |
| 9 | `deploy/stack-compose.yaml`、`deploy/stack-benchmark.yaml` | 保留的旧整栈与容量配置 |
| 10 | `deploy/stack/frontend.Dockerfile`、`deploy/stack/nginx.conf`、`deploy/stack/broker.conf`、`deploy/rocketmq-broker.conf`、`deploy/init-test-db.sql` | 旧栈或单依赖环境引用到时再读 |

不要按目录名推断“cluster 下的全是当前配置，stack 下的全是废文件”：当前集群确实复用了 `deploy/stack/backend.Dockerfile`。以 Compose 和启动脚本的实际引用为准。

## 17. scripts：先读入口，其他按用途查

脚本第一遍不必全部读完。先选你使用的启动方式，沿它导入或执行的文件阅读。

| 顺序 | 用途 | 文件与阅读顺序 |
| --- | --- | --- |
| 1 | 当前容器内构建启停 | `start-local.mjs` → `lib/local-config.mjs` → `init-local.mjs`；再对应 `deploy/source-build.yaml` |
| 2 | Windows 当前集群启停 | `start-cluster.ps1` → `cluster-env.ps1` → 按调用看 `java-env.ps1`、`init-local.mjs` → `stop-cluster.ps1` |
| 3 | 只读诊断 | `diagnose.mjs` → `cluster-outbox.mjs`；后者包含重放等操作，先分清只读命令 |
| 4 | Java 回归 | `check.ps1` → `record-local-verification.ps1`；环境辅助按调用追读 |
| 5 | 当前完整验证 | `verify-complete.ps1` → 对应前端测试入口；故障、容量会实际操作环境 |
| 6 | 负载矩阵与分析 | `run-load-matrix.ps1` → `profile-load.mjs` → `capture-load-progress.mjs` → `analyze-load-stages.mjs` |
| 7 | 汇总与诊断自检 | `summarize-interview.mjs`、`verify-diagnostics.mjs` |
| 8 | 源码分发与恢复验证 | `package-source.ps1`、`verify-source-archive.ps1`、`verify-clean-local.mjs`、`verify-restoration.ps1`、`verify-lifecycle.ps1` |
| 9 | 开发启停与工具环境 | `start.ps1`、`stop.ps1`、`start-backend.ps1`、`start-frontend.ps1`、`setup-tools.ps1`、`java-env.ps1` |
| 10 | 单依赖启停 | `start-database.ps1`、`stop-database.ps1`、`database-env.ps1`；`start-redis.ps1`、`stop-redis.ps1`；`start-rocketmq.ps1`、`stop-rocketmq.ps1` |
| 11 | 旧整栈启停 | `start-stack.ps1`、`stop-stack.ps1`、`stack-env.ps1`、`inspect-stack.ps1`、`verify-stack.ps1`、`run-stack-load.ps1` |
| 12 | 旧轮次验证 | `verify-round2-data.mjs`、`verify-round3-delivery.ps1`、`verify-round4-delivery.ps1`、`verify-round6.ps1`、`verify-round7.ps1`、`run-round3-load.ps1`、`summarize-round7.mjs` |
| 13 | 数据与 MQ/路由辅助 | `inspect-database.mjs`、`inspect-database.ps1`、`inspect-routes.mjs`、`mq.mjs`、`outbox.mjs`、`send-demo-messages.mjs`；先核对各自对应环境及是否写入 |

读源码不需要把全部脚本都跑一遍。尤其不要为了“看看效果”并行启动故障测试、长时间压测和业务演示。

## 18. loadtest：单独保留的 Java 压测工程

| 顺序 | 文件 | 阅读任务 |
| --- | --- | --- |
| 1 | `loadtest/pom.xml` | Gatling 依赖、默认模拟类和结果目录 |
| 2 | `loadtest/src/test/java/com/example/chat/load/ChatDeliverySimulation.java` | 读这个模拟类的场景、计时边界和断言 |
| 3 | `loadtest/src/test/java/com/example/chat/load/ChatStackSimulation.java` | 对照另一种整栈负载场景 |

当前双网关长测的主要阅读入口是 `frontend/tests/cluster-load.mjs`。不要把不同压测工程、环境和统计边界下的 P99 混成同一组结果。

## 19. docs：只挑与这轮代码对应的文档

| 顺序 | 文档或目录 | 怎么使用 |
| --- | --- | --- |
| 1 | `README.md` | 看当前工程与结果口径 |
| 2 | `docs/study/guided/START-HERE.md` | 当前 16 轮详细带读的入口 |
| 3 | `docs/study/source-index.md` | 查某个文件原来安排在哪轮 |
| 4 | `docs/study/commands.md`、`document-catalog.md`、`notes-template.md`、`progress.md`、`work/README.md` | 查命令、目录、做笔记与记进度；后五者均在 `docs/study/` 下 |
| 5 | `docs/login-flow.md`、`message-flow.md`、`friend-flow.md`、`group-flow.md` 等 | 按功能回看辅助说明；与当前代码不一致时以代码和当前材料核对 |
| 6 | `docs/interview-completion.md`、`performance-tuning.md`、`operations.md`、`manual-deployment.md` | 当前完成范围、性能、诊断、部署 |
| 7 | `docs/evidence/` | 需要核对某次测试结论时只读对应报告，不必遍历全部 JSON |
| 8 | `docs/interview-practice/` | 学完对应模块再用题目闭卷验证 |
| 9 | `docs/learning/`、`docs/stage-*`、`docs/round*`、`README-history.md` | 历史材料，帮助理解演进，不能默认代表当前版本 |

## 20. 你现在打开 IDE，第一轮就这样做

这轮只追登录，不要求同时掌握所有包：

1. 看 `ChatApplication.java`，确认它是后端启动入口。
2. 打开 `AuthController.java`，只看 `LoginRequest` 和 `login()` 的入参、调用、返回。
3. 跳到 `AuthService.login()`，先标记“查账号、验密码、找设备、撤销旧会话、写新会话、返回”。
4. 遇到 `passwords.matches()`，看 `PasswordConfig.java`；再回到业务方法，不追进第三方库。
5. 遇到 `users`、`devices`、`sessions` 调用，分别跳 `UserMapper.java`、`DeviceMapper.java`、`SessionMapper.java` 看对应 SQL。
6. 对照 V1/V5，确定每一项究竟写入哪张表、哪个字段。
7. 回 `AuthController` 看 Cookie 怎样返回；再看前端 `api/auth.ts` 与 `App.vue.submitLogin()`。
8. 最后补 `AuthRequestFilter`，把 HTTP 请求进入 Controller 之前的检查画回流程。

每个方法都用同一张小卡片记录：

```text
入口：谁调用这个方法？
输入：数据是谁提供的，哪些不能相信？
检查：身份、权限、参数、状态分别检查什么？
操作：改了哪些表、队列、缓存或连接？是否处在事务中？
结果：返回给谁，调用方怎样继续？
失败：报错、回滚、重试分别怎么走？
```

这一轮验收：能从网页点击登录，一直讲到数据库、Cookie 和页面切换；能指出密码哈希与会话 token 哈希的区别；能解释一次后续请求和一次退出登录的路径。答不出来时，只回到对应节点补读，不需要从整个工程重新开始。
