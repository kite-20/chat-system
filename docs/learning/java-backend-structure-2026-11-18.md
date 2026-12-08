# Java 后端完整结构

按 2026 年 11 月 18 日当前工程文件整理。本次只说明结构，没有修改业务代码或运行测试。

后端目录：

```text
C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system\backend
```

在 IDEA 中打开这个 `backend` 文件夹即可。下面的 `com/example/chat` 在 IDEA 中可能显示成一行 `com.example.chat`，只是目录显示方式不同。

## 1. 顶层：先分清源码、资源、测试和产物

```text
backend/
├── pom.xml                         Maven 项目配置：依赖、Java 21、打包插件
├── src/
│   ├── main/                       应用正式运行使用的内容
│   │   ├── java/com/example/chat/   Java 源码，完整展开见下一节
│   │   └── resources/              配置、数据库迁移 SQL、Redis Lua
│   └── test/                       自动化测试
│       ├── java/com/example/chat/   测试代码
│       └── resources/              测试配置
└── target/                         编译、打包、测试生成的产物
```

业务代码在 `src/main/java`，不是 `target`。本项目 Mapper 的 SQL 主要写在 Java 注解中，因此不需要另找一套 `mapper/*.xml` 才能看到 SQL。

## 2. Java 正式源码：全部文件及用途

以下路径从 `backend/src/main/java/com/example/chat/` 开始。

```text
com/example/chat/
│
├── ChatApplication.java            Spring Boot 启动入口
│
├── auth/                           登录、用户、设备及 HTTP 身份检查
│   ├── AuthController.java         登录、查询当前身份、退出登录的 HTTP 接口
│   ├── AuthService.java            密码校验、创建登录、查询身份、设备撤销
│   ├── UserMapper.java             用户记录的 SQL
│   ├── UserAccount.java            后端内部使用的用户数据，包含密码哈希
│   ├── UserView.java               返回给前端的公开用户资料
│   ├── SessionMapper.java          登录会话查询、创建、撤销和过期清理 SQL
│   ├── DeviceController.java       查看设备、撤销设备的 HTTP 接口
│   ├── DeviceMapper.java           设备登记、查询、归属检查及撤销 SQL
│   ├── SessionsRevoked.java        登录会话被撤销时发布的应用内事件
│   ├── PasswordConfig.java         BCrypt 密码编码器配置
│   ├── AuthRequestFilter.java      API 缓存头、页面登录实例及 POST 来源检查
│   ├── HttpOriginProperties.java   HTTP 请求允许来源的配置
│   ├── AuthException.java          登录、设备相关业务错误
│   ├── ApiExceptionHandler.java    HTTP 业务、参数、数据库异常的统一响应
│   └── DemoAccountInitializer.java 本地演示账号初始化
│
├── friend/                         好友与单聊建立
│   ├── FriendController.java       搜索、申请、处理申请、好友列表、单聊入口
│   ├── FriendService.java          好友规则、申请幂等、双向关系、复用单聊
│   ├── FriendMapper.java           用户查找、好友申请及好友关系 SQL
│   └── FriendDtos.java             好友模块请求与响应数据结构
│
├── group/                          群聊及成员管理
│   ├── GroupController.java        建群、详情、邀请、移除、退出、解散接口
│   ├── GroupService.java           群主权限、好友限制、人数及入群边界规则
│   ├── GroupMapper.java            群资料、成员状态及成员版本 SQL
│   └── GroupDtos.java              建群、邀请、群详情和成员资料数据结构
│
├── chat/                           消息、实时协议、补齐及设备确认
│   ├── ChatController.java         会话列表、历史记录、增量补齐 HTTP 接口
│   ├── ChatService.java            消息保存、幂等、序号、权限、历史和补齐
│   ├── ChatMapper.java             会话、成员、消息的 SQL
│   ├── ChatDtos.java               会话、消息、分页、发送回执等数据结构
│   ├── ChatException.java          消息、会话等业务错误
│   │
│   ├── ChatSocketController.java   处理 STOMP 发送、就绪请求及发送结果
│   ├── ChatSocketAuthorization.java 实时连接认证、地址权限、出站权限复查
│   ├── ChatWebSocketConfig.java    Spring STOMP、通道、心跳及 Netty 适配配置
│   │
│   ├── WebSocketTicketController.java 申请一次性实时连接票据的接口
│   ├── WebSocketTicketService.java    生成、消费及清理票据
│   ├── WebSocketTicketMapper.java     票据保存、锁定及删除 SQL
│   │
│   ├── DeviceSyncController.java   设备同步状态、初始化、批次与 ACK 接口
│   ├── DeviceSyncService.java      缓存代次、批次发放、ACK 权限与范围规则
│   ├── DeviceSyncMapper.java       设备同步代次、批次及确认进度 SQL
│   │
│   ├── UserDirectory.java          用户名与用户编号的查询转换
│   ├── DemoConversationInitializer.java 本地演示单聊初始化
│   ├── DeliveryLatencyRecorder.java 可选的接收至接收设备 ACK 延迟记录
│   ├── ConnectionInboundExecutor.java  在连接工作线程上执行入站处理并计数
│   ├── BoundedChatExecutor.java    限制出站任务线程和队列容量
│   ├── MessageCapacityProperties.java  消息通道容量配置
│   └── ChannelDiagnostics.java     消息通道运行诊断
│
├── outbox/                         数据库中的可靠投递任务
│   ├── OutboxMapper.java           保存、领取及更新投递事件的 SQL
│   ├── OutboxQueue.java            短事务领取、租约、成功与失败回写
│   ├── OutboxWorker.java           定时扫描、并行发布 MQ、处理投递异常
│   ├── OutboxPublisher.java        MQ 消费后向当前授权在线用户提交消息
│   ├── OutboxConfig.java           Outbox、MQ 等后台调度器配置
│   └── OutboxFaults.java           显式启用的本地故障注入，用于验证异常
│
├── mq/                             RocketMQ 通知发布与消费
│   ├── RocketMqTransport.java      MQ 客户端连接、发送、消费及重投
│   └── MqAudit.java                MQ 发布尝试与消费尝试的数据库审计
│
├── routes/                         本地连接登记及 Redis 路由索引
│   ├── ConnectionRegistry.java     连接登记、续期、重建及本地候选补全
│   └── RedisRouteStore.java        通过 Jedis 执行 Redis Lua 脚本
│
├── transport/                      Netty 网络接入与连接保护
│   ├── NettyWebSocketServer.java   监听 WebSocket、握手、连接准入及生命周期
│   ├── NettyStompConnection.java   每连接有界入站队列及顺序处理
│   ├── NettyWebSocketSession.java  将 Netty 连接适配为 Spring WebSocket 会话
│   ├── WebSocketWriteGuard.java    限制待写帧和字节，隔离积压连接
│   └── NettyGatewayProperties.java Netty 端口、来源、超时、容量等配置
│
└── health/                         健康检查
    └── HealthController.java       GET /api/health
```

这些包都属于一个 Java 后端程序，并不是九个分别启动的微服务。HTTP 接口与 Netty 实时连接在这个程序中协作；MySQL、Redis、RocketMQ 是它连接的外部服务。

## 3. resources：配置和数据库结构

以下路径从 `backend/src/main/resources/` 开始。

```text
resources/
├── application.properties         默认配置：HTTP、数据库、MyBatis、MQ 等
├── application-local.properties   local 环境的演示账号开关
│
├── db/
│   └── migration/                 Flyway 按版本顺序执行
│       ├── V1__users_and_login_sessions.sql
│       │                           用户和登录会话
│       ├── V2__direct_conversation_messages.sql
│       │                           单聊会话、成员、消息、实时票据
│       ├── V3__friends_and_requests.sql
│       │                           好友申请和双向好友关系
│       ├── V4__groups_and_membership.sql
│       │                           群聊、成员状态、入群序号及成员版本
│       ├── V5__devices_and_session_revocation.sql
│       │                           设备、登录撤销及登录实例
│       ├── V6__device_conversation_ack.sql
│       │                           设备同步代次、批次与确认进度
│       ├── V7__transactional_outbox.sql
│       │                           待投递事件表
│       └── V8__rocketmq_publication_and_consumption.sql
│                                   MQ 投递状态与发布/消费审计
│
└── routes/                        Redis 原子操作
    ├── register.lua               登记连接并设置过期时间
    ├── renew.lua                  核对所有者后续期
    ├── remove.lua                 核对所有者后移除
    └── select.lua                 筛选未过期候选连接
```

配置中的数据库密码通过环境变量提供。只激活 local 配置并不自动准备好数据库、MQ 或 Redis。

数据库最终结构由全部迁移共同组成：例如 V2 创建会话表，V4 再加入群名称和群主字段。只看 V2 不能代表最终结构。

## 4. test：完整测试目录

以下路径从 `backend/src/test/` 开始。

```text
test/
├── java/com/example/chat/
│   ├── auth/
│   │   ├── AuthIntegrationTest.java          登录、退出、输入、会话等
│   │   ├── DeviceIntegrationTest.java        设备隔离、撤销和旧身份等
│   │   └── HttpOriginTest.java               请求来源规则
│   ├── friend/
│   │   └── FriendIntegrationTest.java        好友申请、决定、单聊及并发等
│   ├── group/
│   │   └── GroupIntegrationTest.java         群主权限、入群边界、撤权及并发等
│   ├── chat/
│   │   ├── ChatIntegrationTest.java          消息保存、重试、历史、票据等
│   │   ├── SyncIntegrationTest.java          补齐、固定上界和成员版本等
│   │   ├── DeviceAckIntegrationTest.java     ACK 批次、代次、权限及进度等
│   │   ├── ChatSocketRecipientTest.java      多设备接收与出站权限等
│   │   ├── MessageCapacityTest.java          通道执行器容量
│   │   └── DeliveryLatencyRecorderTest.java  延迟口径、事务及采样边界
│   ├── outbox/
│   │   ├── OutboxIntegrationTest.java        消息/事件原子性、租约及重试等
│   │   └── OutboxDispatchCapacityTest.java   发布器忙时不额外领取任务
│   ├── routes/
│   │   ├── RedisRouteStoreTest.java         连接隔离、所有者和过期等
│   │   └── ConnectionRegistryFallbackTest.java 本地连接候选补全
│   ├── transport/
│   │   ├── NettyAdmissionTest.java          接入连接数限制
│   │   ├── NettyTransportIntegrationTest.java 实际协议、鉴权及接入等
│   │   ├── NettyTransportLimitsTest.java    入站/出站容量及清理等
│   │   └── NettySlowReaderTest.java         慢读和不读连接的隔离
│   └── health/
│       └── HealthControllerTest.java        健康检查 HTTP 响应
└── resources/
    └── application.properties              测试数据库和组件开关
```

这里列的是现有测试文件与检查意图，不等于本轮重新运行且全部通过。集成测试配置使用独立 MySQL 测试库，并默认关闭 Outbox、MQ、Redis 路由和 Netty；个别测试可以用自己的配置开启或构造所需组件。

Gatling 压测项目在完整工程的 `loadtest/`，不在 `backend/` 内；浏览器验证在 `frontend/tests/`。它们也是项目验证的一部分，但不属于此处 Java 后端模块的目录。

## 5. Controller、Service、Mapper 怎样配合

用“群主移除成员”对应真实类名：

```text
浏览器发 DELETE /api/groups/{群号}/members/{成员号}
    ↓
GroupController.remove
    ├── AuthService.currentUser：从 Cookie 查当前登录者
    └── GroupService.remove：进入事务，检查群主与目标
            ├── requireOwner：群有效、本人在群内、本人是群主
            ├── 拒绝移除群主本人
            └── GroupMapper.leave
                    ↓
              MySQL：成员 status 改成 REMOVED
```

需要查规则时看 `Service`；需要查具体 SQL 时看 `Mapper`；需要查 API 路径和请求参数时看 `Controller`；需要查传输字段时看 `Dtos`。

群聊规则集中在 `group`，但群消息仍使用 `chat` 中的消息服务和表。不是单聊一套消息系统、群聊另一套消息系统。

## 6. 实时消息为什么还会经过其他包

发送和异步投递分成两个阶段：

```text
实时发送入口
    transport：Netty 收帧、连接队列
        ↓
    chat：STOMP 鉴权与 ChatSocketController
        ↓
    ChatService
        └── 同一 MySQL 事务：保存消息 + 保存 Outbox 事件
        ↓
    给发送方返回 SAVED 保存回执

后台投递阶段
    outbox：领取事件、租约、失败重试
        ↓
    mq：发布 RocketMQ 通知，再由消费者处理
        ↓
    OutboxPublisher：选择当前授权在线接收者
        └── routes：Redis 候选 + 本地真实连接补全
        ↓
    chat：每个目标设备出站前再校验权限
        ↓
    transport：通过 Netty 写回客户端
```

客户端断线漏掉消息后，通过 `ChatController → ChatService.sync → ChatMapper` 查询补齐。设备确认通过 `DeviceSyncController → DeviceSyncService → DeviceSyncMapper` 保存。SAVED、MQ 发布成功、设备 ACK 是不同事实，均不能直接代表“用户已读”。

当前 Redis 登记的是可重建连接索引，仍为单 Java 后端节点，没有跨节点转发实现。

## 7. 第一次阅读推荐顺序

1. `ChatApplication`：确认启动入口。
2. `HealthController`：看一个 URL 如何对应 Java 方法。
3. `GroupController → GroupService → GroupMapper`：读懂群主移除成员。
4. `FriendController → FriendService → FriendMapper`：读好友申请与接受。
5. `ChatSocketController → ChatService → ChatMapper`：读一次消息保存。
6. `OutboxWorker → RocketMqTransport → OutboxPublisher`：读异步投递。
7. `DeviceSyncService`、`transport`、`routes`：再学习设备确认、网络和路由。

不需要第一次就读完所有底层组件。先能沿一个小需求找到入口、规则和 SQL，再逐步扩展。
