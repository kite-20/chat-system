# 源码与测试覆盖索引

详细讲解按[新版16轮源码带读](D:/CodexWork/chat-system/docs/study/guided/START-HERE.md)学习；本表继续用于查其余源码对应轮次，不要求从文件列表逐个盲读。

该索引按文件分配主学习轮次，表示“安排了阅读入口”，不表示学习者已掌握或每个分支都经过测试。文件可能在多轮出现，先按主轮次读，再用自己的笔记串联。

每次只追一个入口的输入、调用、状态变化、权限和失败分支；配置和脚本按用途阅读，不要求机械逐行背诵。生成产物target/dist、依赖node_modules、凭据和原始巨量证据不纳入阅读清单。

当前分配238个文件：正式后端Java 68个、后端测试Java 27个、前端src 17个。另含迁移、Lua、测试、构建部署与辅助脚本。全部路径与SHA256见source-snapshot.json。

## 先记住六条完整链路

1. 登录：前端auth → AuthController/Service → UserMapper/SessionMapper/DeviceMapper → Cookie。
2. 连接：chat.ts票据 → WebSocketTicket → Netty → STOMP → ChatSocketAuthorization → READY。
3. 发送：ChatSocketController → ChatService → ChatMapper/额度 → messages + Outbox同事务 → 定向SAVED。
4. 实时：OutboxWorker/Queue → RocketMqTransport → OutboxPublisher → LocalMessageDelivery + CrossGatewayRelay → 实际出站检查。
5. 恢复：ChatView → ConversationSync → ChatController/Service/Mapper → 固定上界补齐 → 连续cursor。
6. 设备进度：LocalCache提交 → DeviceAck → DeviceSyncController/Service/Mapper → 有效身份与批次验证。

## 文件分配

### 第00轮：4个入口文件

教程：[round-00.md](D:/CodexWork/chat-system/docs/study/round-00.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/auth/DemoAccountInitializer.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/DemoAccountInitializer.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/chat/DemoConversationInitializer.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/DemoConversationInitializer.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/test/java/com/example/chat/chat/DemoConversationInitializerTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/DemoConversationInitializerTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [README.md](D:/CodexWork/chat-system/README.md) | 当前运行与功能入口 |

### 第01轮：6个入口文件

教程：[round-01.md](D:/CodexWork/chat-system/docs/study/round-01.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/pom.xml](D:/CodexWork/chat-system/backend/pom.xml) | 依赖锁定、构建或运行配置 |
| [backend/src/main/java/com/example/chat/ChatApplication.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/ChatApplication.java) | 启动与组件扫描 |
| [backend/src/main/java/com/example/chat/health/HealthController.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/HealthController.java) | 健康、受保护运维指标与阶段计时 |
| [backend/src/test/java/com/example/chat/health/HealthControllerTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/health/HealthControllerTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [frontend/src/api/health.ts](D:/CodexWork/chat-system/frontend/src/api/health.ts) | 10轮整合页面生命周期与数据流 |
| [frontend/src/views/HealthView.vue](D:/CodexWork/chat-system/frontend/src/views/HealthView.vue) | 10轮整合页面生命周期与数据流 |

### 第02轮：9个入口文件

教程：[round-02.md](D:/CodexWork/chat-system/docs/study/round-02.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/chat/ChatMapper.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/resources/db/migration/V1__users_and_login_sessions.sql](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V1__users_and_login_sessions.sql) | 累积读V1-V8；按身份/业务/ACK/Outbox/MQ轮次二读 |
| [backend/src/main/resources/db/migration/V2__direct_conversation_messages.sql](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V2__direct_conversation_messages.sql) | 累积读V1-V8；按身份/业务/ACK/Outbox/MQ轮次二读 |
| [backend/src/main/resources/db/migration/V3__friends_and_requests.sql](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V3__friends_and_requests.sql) | 累积读V1-V8；按身份/业务/ACK/Outbox/MQ轮次二读 |
| [backend/src/main/resources/db/migration/V4__groups_and_membership.sql](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V4__groups_and_membership.sql) | 累积读V1-V8；按身份/业务/ACK/Outbox/MQ轮次二读 |
| [backend/src/main/resources/db/migration/V5__devices_and_session_revocation.sql](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V5__devices_and_session_revocation.sql) | 累积读V1-V8；按身份/业务/ACK/Outbox/MQ轮次二读 |
| [backend/src/main/resources/db/migration/V6__device_conversation_ack.sql](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V6__device_conversation_ack.sql) | 累积读V1-V8；按身份/业务/ACK/Outbox/MQ轮次二读 |
| [backend/src/main/resources/db/migration/V7__transactional_outbox.sql](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V7__transactional_outbox.sql) | 累积读V1-V8；按身份/业务/ACK/Outbox/MQ轮次二读 |
| [backend/src/main/resources/db/migration/V8__rocketmq_publication_and_consumption.sql](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V8__rocketmq_publication_and_consumption.sql) | 累积读V1-V8；按身份/业务/ACK/Outbox/MQ轮次二读 |

### 第03轮：20个入口文件

教程：[round-03.md](D:/CodexWork/chat-system/docs/study/round-03.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/ApiExceptionHandler.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/AuthController.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthController.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/AuthException.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthException.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthRequestFilter.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/AuthService.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/AuthService.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/DeviceController.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/DeviceController.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/DeviceMapper.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/DeviceMapper.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/HttpOriginProperties.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/HttpOriginProperties.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/PasswordConfig.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/PasswordConfig.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/SessionMapper.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/SessionMapper.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/SessionsRevoked.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/SessionsRevoked.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/UserAccount.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/UserAccount.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/UserMapper.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/UserMapper.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/main/java/com/example/chat/auth/UserView.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/auth/UserView.java) | 身份、设备、凭据与HTTP边界；01轮先看模型和调用 |
| [backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/auth/AuthIntegrationTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/auth/DeviceIntegrationTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/auth/HttpOriginTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/auth/HttpOriginTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [frontend/src/api/auth.ts](D:/CodexWork/chat-system/frontend/src/api/auth.ts) | 10轮整合页面生命周期与数据流 |
| [frontend/src/api/sessionScope.ts](D:/CodexWork/chat-system/frontend/src/api/sessionScope.ts) | 10轮整合页面生命周期与数据流 |
| [frontend/src/views/DevicesPanel.vue](D:/CodexWork/chat-system/frontend/src/views/DevicesPanel.vue) | 10轮整合页面生命周期与数据流 |

### 第04轮：14个入口文件

教程：[round-04.md](D:/CodexWork/chat-system/docs/study/round-04.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/friend/FriendController.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/friend/FriendController.java) | 业务入口、数据结构、规则与SQL；15轮独立练习 |
| [backend/src/main/java/com/example/chat/friend/FriendDtos.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/friend/FriendDtos.java) | 业务入口、数据结构、规则与SQL；15轮独立练习 |
| [backend/src/main/java/com/example/chat/friend/FriendMapper.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/friend/FriendMapper.java) | 业务入口、数据结构、规则与SQL；15轮独立练习 |
| [backend/src/main/java/com/example/chat/friend/FriendService.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/friend/FriendService.java) | 业务入口、数据结构、规则与SQL；15轮独立练习 |
| [backend/src/main/java/com/example/chat/group/GroupController.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/group/GroupController.java) | 业务入口、数据结构、规则与SQL；15轮独立练习 |
| [backend/src/main/java/com/example/chat/group/GroupDtos.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/group/GroupDtos.java) | 业务入口、数据结构、规则与SQL；15轮独立练习 |
| [backend/src/main/java/com/example/chat/group/GroupMapper.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/group/GroupMapper.java) | 业务入口、数据结构、规则与SQL；15轮独立练习 |
| [backend/src/main/java/com/example/chat/group/GroupService.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/group/GroupService.java) | 业务入口、数据结构、规则与SQL；15轮独立练习 |
| [backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/friend/FriendIntegrationTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/group/GroupIntegrationTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [frontend/src/api/friends.ts](D:/CodexWork/chat-system/frontend/src/api/friends.ts) | 10轮整合页面生命周期与数据流 |
| [frontend/src/api/groups.ts](D:/CodexWork/chat-system/frontend/src/api/groups.ts) | 10轮整合页面生命周期与数据流 |
| [frontend/src/views/FriendsPanel.vue](D:/CodexWork/chat-system/frontend/src/views/FriendsPanel.vue) | 10轮整合页面生命周期与数据流 |
| [frontend/src/views/GroupsPanel.vue](D:/CodexWork/chat-system/frontend/src/views/GroupsPanel.vue) | 10轮整合页面生命周期与数据流 |

### 第05轮：11个入口文件

教程：[round-05.md](D:/CodexWork/chat-system/docs/study/round-05.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/ChatSocketController.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketController.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/ChatWebSocketConfig.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatWebSocketConfig.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/WebSocketTicketController.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/WebSocketTicketController.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/WebSocketTicketMapper.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/WebSocketTicketMapper.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/WebSocketTicketService.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/WebSocketTicketService.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/transport/NettyStompConnection.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyStompConnection.java) | 05轮理解连接，11轮追容量、写入及资源释放 |
| [backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java) | 05轮理解连接，11轮追容量、写入及资源释放 |
| [backend/src/main/java/com/example/chat/transport/NettyWebSocketSession.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketSession.java) | 05轮理解连接，11轮追容量、写入及资源释放 |
| [backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [frontend/src/api/chat.ts](D:/CodexWork/chat-system/frontend/src/api/chat.ts) | 10轮整合页面生命周期与数据流 |

### 第06轮：6个入口文件

教程：[round-06.md](D:/CodexWork/chat-system/docs/study/round-06.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/chat/ChatController.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatController.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/ChatDtos.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatDtos.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/ChatException.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatException.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/ChatService.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/chat/ChatReplyRoutingTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/ChatReplyRoutingTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |

### 第07轮：9个入口文件

教程：[round-07.md](D:/CodexWork/chat-system/docs/study/round-07.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/outbox/OutboxConfig.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxConfig.java) | 保存后的发布与投递；06-11轮串联 |
| [backend/src/main/java/com/example/chat/outbox/OutboxFaults.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxFaults.java) | 保存后的发布与投递；06-11轮串联 |
| [backend/src/main/java/com/example/chat/outbox/OutboxMapper.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxMapper.java) | 保存后的发布与投递；06-11轮串联 |
| [backend/src/main/java/com/example/chat/outbox/OutboxQueue.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxQueue.java) | 保存后的发布与投递；06-11轮串联 |
| [backend/src/main/java/com/example/chat/outbox/OutboxWorker.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxWorker.java) | 保存后的发布与投递；06-11轮串联 |
| [backend/src/test/java/com/example/chat/outbox/OutboxDispatchCapacityTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxDispatchCapacityTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [scripts/cluster-outbox.mjs](D:/CodexWork/chat-system/scripts/cluster-outbox.mjs) | 当前FAILED重放入口；真实操作留13轮 |
| [scripts/outbox.mjs](D:/CodexWork/chat-system/scripts/outbox.mjs) | 旧环境Outbox工具，当前优先cluster版本 |

### 第08轮：3个入口文件

教程：[round-08.md](D:/CodexWork/chat-system/docs/study/round-08.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/mq/MqAudit.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/mq/MqAudit.java) | 发布、消费与审计确认边界 |
| [backend/src/main/java/com/example/chat/mq/RocketMqTransport.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java) | 发布、消费与审计确认边界 |
| [backend/src/main/java/com/example/chat/outbox/OutboxPublisher.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxPublisher.java) | 保存后的发布与投递；06-11轮串联 |

### 第09轮：15个入口文件

教程：[round-09.md](D:/CodexWork/chat-system/docs/study/round-09.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/chat/UserDirectory.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/UserDirectory.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/outbox/LocalMessageDelivery.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/LocalMessageDelivery.java) | 保存后的发布与投递；06-11轮串联 |
| [backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java) | 进程目录、连接索引、通知及资源池 |
| [backend/src/main/java/com/example/chat/routes/CrossGatewayRelay.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/CrossGatewayRelay.java) | 进程目录、连接索引、通知及资源池 |
| [backend/src/main/java/com/example/chat/routes/RedisRouteStore.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/RedisRouteStore.java) | 进程目录、连接索引、通知及资源池 |
| [backend/src/main/java/com/example/chat/routes/SharedRedisClient.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/SharedRedisClient.java) | 进程目录、连接索引、通知及资源池 |
| [backend/src/main/resources/routes/register.lua](D:/CodexWork/chat-system/backend/src/main/resources/routes/register.lua) | 原子执行范围、键、参数与所有者检查 |
| [backend/src/main/resources/routes/remove.lua](D:/CodexWork/chat-system/backend/src/main/resources/routes/remove.lua) | 原子执行范围、键、参数与所有者检查 |
| [backend/src/main/resources/routes/renew.lua](D:/CodexWork/chat-system/backend/src/main/resources/routes/renew.lua) | 原子执行范围、键、参数与所有者检查 |
| [backend/src/main/resources/routes/select.lua](D:/CodexWork/chat-system/backend/src/main/resources/routes/select.lua) | 原子执行范围、键、参数与所有者检查 |
| [backend/src/test/java/com/example/chat/chat/ChatSocketRecipientTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/ChatSocketRecipientTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/outbox/LocalMessageDeliveryTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/outbox/LocalMessageDeliveryTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/routes/ConnectionRegistryFallbackTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/routes/ConnectionRegistryFallbackTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/routes/CrossGatewayRelayTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/routes/CrossGatewayRelayTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/routes/RedisRouteStoreTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/routes/RedisRouteStoreTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |

### 第10轮：12个入口文件

教程：[round-10.md](D:/CodexWork/chat-system/docs/study/round-10.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/chat/DeviceSyncController.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncController.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/DeviceSyncMapper.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncMapper.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/DeviceSyncService.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncService.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [frontend/src/api/conversationSync.ts](D:/CodexWork/chat-system/frontend/src/api/conversationSync.ts) | 10轮整合页面生命周期与数据流 |
| [frontend/src/api/deviceAck.ts](D:/CodexWork/chat-system/frontend/src/api/deviceAck.ts) | 10轮整合页面生命周期与数据流 |
| [frontend/src/api/localCache.ts](D:/CodexWork/chat-system/frontend/src/api/localCache.ts) | 10轮整合页面生命周期与数据流 |
| [frontend/src/App.vue](D:/CodexWork/chat-system/frontend/src/App.vue) | 10轮整合页面生命周期与数据流 |
| [frontend/src/main.ts](D:/CodexWork/chat-system/frontend/src/main.ts) | 10轮整合页面生命周期与数据流 |
| [frontend/src/style.css](D:/CodexWork/chat-system/frontend/src/style.css) | 10轮整合页面生命周期与数据流 |
| [frontend/src/views/ChatView.vue](D:/CodexWork/chat-system/frontend/src/views/ChatView.vue) | 10轮整合页面生命周期与数据流 |

### 第11轮：12个入口文件

教程：[round-11.md](D:/CodexWork/chat-system/docs/study/round-11.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/chat/BoundedChatExecutor.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/BoundedChatExecutor.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/ConnectionInboundExecutor.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ConnectionInboundExecutor.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/MessageCapacityProperties.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/MessageCapacityProperties.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/chat/UserSendLimiter.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/UserSendLimiter.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/transport/NettyGatewayProperties.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyGatewayProperties.java) | 05轮理解连接，11轮追容量、写入及资源释放 |
| [backend/src/main/java/com/example/chat/transport/WebSocketWriteGuard.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/WebSocketWriteGuard.java) | 05轮理解连接，11轮追容量、写入及资源释放 |
| [backend/src/main/resources/routes/token-bucket.lua](D:/CodexWork/chat-system/backend/src/main/resources/routes/token-bucket.lua) | 原子执行范围、键、参数与所有者检查 |
| [backend/src/test/java/com/example/chat/chat/MessageCapacityTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/MessageCapacityTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/chat/UserSendLimiterTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/UserSendLimiterTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/transport/NettyAdmissionTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/transport/NettyAdmissionTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/transport/NettySlowReaderTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/transport/NettySlowReaderTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/transport/NettyTransportLimitsTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/transport/NettyTransportLimitsTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |

### 第12轮：61个入口文件

教程：[round-12.md](D:/CodexWork/chat-system/docs/study/round-12.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [.dockerignore](D:/CodexWork/chat-system/.dockerignore) | 依赖锁定、构建或运行配置 |
| [backend/src/main/java/com/example/chat/chat/ChannelDiagnostics.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChannelDiagnostics.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/health/MetricsController.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/MetricsController.java) | 健康、受保护运维指标与阶段计时 |
| [backend/src/main/java/com/example/chat/health/OperationsAccess.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/OperationsAccess.java) | 健康、受保护运维指标与阶段计时 |
| [backend/src/main/resources/application-local.properties](D:/CodexWork/chat-system/backend/src/main/resources/application-local.properties) | 应用/测试配置；测试数据源在13轮复查 |
| [backend/src/main/resources/application.properties](D:/CodexWork/chat-system/backend/src/main/resources/application.properties) | 应用/测试配置；测试数据源在13轮复查 |
| [backend/src/test/java/com/example/chat/health/MetricsAccessIntegrationTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/health/MetricsAccessIntegrationTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/java/com/example/chat/health/OperationsAccessTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/health/OperationsAccessTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [backend/src/test/resources/application.properties](D:/CodexWork/chat-system/backend/src/test/resources/application.properties) | 应用/测试配置；测试数据源在13轮复查 |
| [deploy/cluster-compose.yaml](D:/CodexWork/chat-system/deploy/cluster-compose.yaml) | 当前完整环境：逐项核对Dockerfile、Nginx、Broker和Compose |
| [deploy/cluster/backend-source.Dockerfile](D:/CodexWork/chat-system/deploy/cluster/backend-source.Dockerfile) | 当前完整环境：逐项核对Dockerfile、Nginx、Broker和Compose |
| [deploy/cluster/broker.conf](D:/CodexWork/chat-system/deploy/cluster/broker.conf) | 当前完整环境：逐项核对Dockerfile、Nginx、Broker和Compose |
| [deploy/cluster/frontend-source.Dockerfile](D:/CodexWork/chat-system/deploy/cluster/frontend-source.Dockerfile) | 当前完整环境：逐项核对Dockerfile、Nginx、Broker和Compose |
| [deploy/cluster/frontend.Dockerfile](D:/CodexWork/chat-system/deploy/cluster/frontend.Dockerfile) | 当前完整环境：逐项核对Dockerfile、Nginx、Broker和Compose |
| [deploy/cluster/nginx.conf](D:/CodexWork/chat-system/deploy/cluster/nginx.conf) | 当前完整环境：逐项核对Dockerfile、Nginx、Broker和Compose |
| [deploy/compose.yaml](D:/CodexWork/chat-system/deploy/compose.yaml) | 开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口 |
| [deploy/init-test-db.sql](D:/CodexWork/chat-system/deploy/init-test-db.sql) | 开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口 |
| [deploy/redis-compose.yaml](D:/CodexWork/chat-system/deploy/redis-compose.yaml) | 开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口 |
| [deploy/rocketmq-broker.conf](D:/CodexWork/chat-system/deploy/rocketmq-broker.conf) | 开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口 |
| [deploy/rocketmq-compose.yaml](D:/CodexWork/chat-system/deploy/rocketmq-compose.yaml) | 开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口 |
| [deploy/source-build.yaml](D:/CodexWork/chat-system/deploy/source-build.yaml) | 当前完整环境：逐项核对Dockerfile、Nginx、Broker和Compose |
| [deploy/stack-benchmark.yaml](D:/CodexWork/chat-system/deploy/stack-benchmark.yaml) | 开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口 |
| [deploy/stack-compose.yaml](D:/CodexWork/chat-system/deploy/stack-compose.yaml) | 开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口 |
| [deploy/stack/backend.Dockerfile](D:/CodexWork/chat-system/deploy/stack/backend.Dockerfile) | 开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口 |
| [deploy/stack/broker.conf](D:/CodexWork/chat-system/deploy/stack/broker.conf) | 开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口 |
| [deploy/stack/frontend.Dockerfile](D:/CodexWork/chat-system/deploy/stack/frontend.Dockerfile) | 开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口 |
| [deploy/stack/nginx.conf](D:/CodexWork/chat-system/deploy/stack/nginx.conf) | 开发测试依赖或旧单节点部署：只核对实际入口引用，勿混用端口 |
| [frontend/index.html](D:/CodexWork/chat-system/frontend/index.html) | 依赖锁定、构建或运行配置 |
| [frontend/package-lock.json](D:/CodexWork/chat-system/frontend/package-lock.json) | 依赖锁定、构建或运行配置 |
| [frontend/package.json](D:/CodexWork/chat-system/frontend/package.json) | 依赖锁定、构建或运行配置 |
| [frontend/tsconfig.json](D:/CodexWork/chat-system/frontend/tsconfig.json) | 依赖锁定、构建或运行配置 |
| [frontend/vite.config.ts](D:/CodexWork/chat-system/frontend/vite.config.ts) | 依赖锁定、构建或运行配置 |
| [scripts/cluster-env.ps1](D:/CodexWork/chat-system/scripts/cluster-env.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/database-env.ps1](D:/CodexWork/chat-system/scripts/database-env.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/diagnose.mjs](D:/CodexWork/chat-system/scripts/diagnose.mjs) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/init-local.mjs](D:/CodexWork/chat-system/scripts/init-local.mjs) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/inspect-database.mjs](D:/CodexWork/chat-system/scripts/inspect-database.mjs) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/inspect-database.ps1](D:/CodexWork/chat-system/scripts/inspect-database.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/inspect-routes.mjs](D:/CodexWork/chat-system/scripts/inspect-routes.mjs) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/inspect-stack.ps1](D:/CodexWork/chat-system/scripts/inspect-stack.ps1) | 历史环境工具，按实际入口关系辨识，不照旧启动 |
| [scripts/java-env.ps1](D:/CodexWork/chat-system/scripts/java-env.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/lib/local-config.mjs](D:/CodexWork/chat-system/scripts/lib/local-config.mjs) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/mq.mjs](D:/CodexWork/chat-system/scripts/mq.mjs) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/send-demo-messages.mjs](D:/CodexWork/chat-system/scripts/send-demo-messages.mjs) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/setup-tools.ps1](D:/CodexWork/chat-system/scripts/setup-tools.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/stack-env.ps1](D:/CodexWork/chat-system/scripts/stack-env.ps1) | 历史环境工具，按实际入口关系辨识，不照旧启动 |
| [scripts/start-backend.ps1](D:/CodexWork/chat-system/scripts/start-backend.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/start-cluster.ps1](D:/CodexWork/chat-system/scripts/start-cluster.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/start-database.ps1](D:/CodexWork/chat-system/scripts/start-database.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/start-frontend.ps1](D:/CodexWork/chat-system/scripts/start-frontend.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/start-local.mjs](D:/CodexWork/chat-system/scripts/start-local.mjs) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/start-redis.ps1](D:/CodexWork/chat-system/scripts/start-redis.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/start-rocketmq.ps1](D:/CodexWork/chat-system/scripts/start-rocketmq.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/start-stack.ps1](D:/CodexWork/chat-system/scripts/start-stack.ps1) | 历史环境工具，按实际入口关系辨识，不照旧启动 |
| [scripts/start.ps1](D:/CodexWork/chat-system/scripts/start.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/stop-cluster.ps1](D:/CodexWork/chat-system/scripts/stop-cluster.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/stop-database.ps1](D:/CodexWork/chat-system/scripts/stop-database.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/stop-redis.ps1](D:/CodexWork/chat-system/scripts/stop-redis.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/stop-rocketmq.ps1](D:/CodexWork/chat-system/scripts/stop-rocketmq.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |
| [scripts/stop-stack.ps1](D:/CodexWork/chat-system/scripts/stop-stack.ps1) | 历史环境工具，按实际入口关系辨识，不照旧启动 |
| [scripts/stop.ps1](D:/CodexWork/chat-system/scripts/stop.ps1) | 环境、启动、查询与诊断；不要求逐行背诵 |

### 第13轮：40个入口文件

教程：[round-13.md](D:/CodexWork/chat-system/docs/study/round-13.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [frontend/tests/cache-reset.mjs](D:/CodexWork/chat-system/frontend/tests/cache-reset.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/cluster-client.mjs](D:/CodexWork/chat-system/frontend/tests/cluster-client.mjs) | 当前集群测试/公共客户端：确认调用链、真实依赖和报告 |
| [frontend/tests/cluster-faults.mjs](D:/CodexWork/chat-system/frontend/tests/cluster-faults.mjs) | 当前集群测试/公共客户端：确认调用链、真实依赖和报告 |
| [frontend/tests/cluster-operations.mjs](D:/CodexWork/chat-system/frontend/tests/cluster-operations.mjs) | 当前集群测试/公共客户端：确认调用链、真实依赖和报告 |
| [frontend/tests/cluster-ui.mjs](D:/CodexWork/chat-system/frontend/tests/cluster-ui.mjs) | 当前集群测试/公共客户端：确认调用链、真实依赖和报告 |
| [frontend/tests/cluster.mjs](D:/CodexWork/chat-system/frontend/tests/cluster.mjs) | 当前集群测试/公共客户端：确认调用链、真实依赖和报告 |
| [frontend/tests/round3-delivery.mjs](D:/CodexWork/chat-system/frontend/tests/round3-delivery.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/round5-stack.mjs](D:/CodexWork/chat-system/frontend/tests/round5-stack.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/runtime.mjs](D:/CodexWork/chat-system/frontend/tests/runtime.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage0.mjs](D:/CodexWork/chat-system/frontend/tests/stage0.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage1.mjs](D:/CodexWork/chat-system/frontend/tests/stage1.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage2.mjs](D:/CodexWork/chat-system/frontend/tests/stage2.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage3.mjs](D:/CodexWork/chat-system/frontend/tests/stage3.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage4a.mjs](D:/CodexWork/chat-system/frontend/tests/stage4a.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage4b.mjs](D:/CodexWork/chat-system/frontend/tests/stage4b.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage5.mjs](D:/CodexWork/chat-system/frontend/tests/stage5.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage6a-migration.mjs](D:/CodexWork/chat-system/frontend/tests/stage6a-migration.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage6a.mjs](D:/CodexWork/chat-system/frontend/tests/stage6a.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage6b.mjs](D:/CodexWork/chat-system/frontend/tests/stage6b.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage6c.mjs](D:/CodexWork/chat-system/frontend/tests/stage6c.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage7a.mjs](D:/CodexWork/chat-system/frontend/tests/stage7a.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage7b.mjs](D:/CodexWork/chat-system/frontend/tests/stage7b.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/stage7c.mjs](D:/CodexWork/chat-system/frontend/tests/stage7c.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [scripts/check.ps1](D:/CodexWork/chat-system/scripts/check.ps1) | 回归、诊断验证或交付；先读副作用再选择执行 |
| [scripts/package-source.ps1](D:/CodexWork/chat-system/scripts/package-source.ps1) | 回归、诊断验证或交付；先读副作用再选择执行 |
| [scripts/record-local-verification.ps1](D:/CodexWork/chat-system/scripts/record-local-verification.ps1) | 回归、诊断验证或交付；先读副作用再选择执行 |
| [scripts/summarize-interview.mjs](D:/CodexWork/chat-system/scripts/summarize-interview.mjs) | 回归、诊断验证或交付；先读副作用再选择执行 |
| [scripts/summarize-round7.mjs](D:/CodexWork/chat-system/scripts/summarize-round7.mjs) | 阶段/交付辅助；不代替当前完整回归 |
| [scripts/verify-clean-local.mjs](D:/CodexWork/chat-system/scripts/verify-clean-local.mjs) | 回归、诊断验证或交付；先读副作用再选择执行 |
| [scripts/verify-complete.ps1](D:/CodexWork/chat-system/scripts/verify-complete.ps1) | 回归、诊断验证或交付；先读副作用再选择执行 |
| [scripts/verify-diagnostics.mjs](D:/CodexWork/chat-system/scripts/verify-diagnostics.mjs) | 回归、诊断验证或交付；先读副作用再选择执行 |
| [scripts/verify-lifecycle.ps1](D:/CodexWork/chat-system/scripts/verify-lifecycle.ps1) | 回归、诊断验证或交付；先读副作用再选择执行 |
| [scripts/verify-restoration.ps1](D:/CodexWork/chat-system/scripts/verify-restoration.ps1) | 阶段/交付辅助；不代替当前完整回归 |
| [scripts/verify-round2-data.mjs](D:/CodexWork/chat-system/scripts/verify-round2-data.mjs) | 阶段/交付辅助；不代替当前完整回归 |
| [scripts/verify-round3-delivery.ps1](D:/CodexWork/chat-system/scripts/verify-round3-delivery.ps1) | 阶段/交付辅助；不代替当前完整回归 |
| [scripts/verify-round4-delivery.ps1](D:/CodexWork/chat-system/scripts/verify-round4-delivery.ps1) | 阶段/交付辅助；不代替当前完整回归 |
| [scripts/verify-round6.ps1](D:/CodexWork/chat-system/scripts/verify-round6.ps1) | 阶段/交付辅助；不代替当前完整回归 |
| [scripts/verify-round7.ps1](D:/CodexWork/chat-system/scripts/verify-round7.ps1) | 阶段/交付辅助；不代替当前完整回归 |
| [scripts/verify-source-archive.ps1](D:/CodexWork/chat-system/scripts/verify-source-archive.ps1) | 回归、诊断验证或交付；先读副作用再选择执行 |
| [scripts/verify-stack.ps1](D:/CodexWork/chat-system/scripts/verify-stack.ps1) | 阶段/交付辅助；不代替当前完整回归 |

### 第14轮：16个入口文件

教程：[round-14.md](D:/CodexWork/chat-system/docs/study/round-14.md)。

| 文件 | 阅读提示 |
| --- | --- |
| [backend/src/main/java/com/example/chat/chat/DeliveryLatencyRecorder.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/DeliveryLatencyRecorder.java) | 按该轮先读；发送、权限、补齐和容量在后续交叉复习 |
| [backend/src/main/java/com/example/chat/health/PipelineTimings.java](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/health/PipelineTimings.java) | 健康、受保护运维指标与阶段计时 |
| [backend/src/test/java/com/example/chat/chat/DeliveryLatencyRecorderTest.java](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/DeliveryLatencyRecorderTest.java) | 13轮再归类真实依赖、模拟范围、断言和覆盖缺口 |
| [frontend/tests/cluster-load.mjs](D:/CodexWork/chat-system/frontend/tests/cluster-load.mjs) | 当前集群测试/公共客户端：确认调用链、真实依赖和报告 |
| [frontend/tests/load-evidence.mjs](D:/CodexWork/chat-system/frontend/tests/load-evidence.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/load-evidence.test.mjs](D:/CodexWork/chat-system/frontend/tests/load-evidence.test.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [frontend/tests/round6-load.mjs](D:/CodexWork/chat-system/frontend/tests/round6-load.mjs) | 历史阶段或证据辅助：按需阅读，不能当当前双网关完整验收入口 |
| [loadtest/pom.xml](D:/CodexWork/chat-system/loadtest/pom.xml) | 历史Gatling场景；当前性能结果优先cluster-load，不混用指标 |
| [loadtest/src/test/java/com/example/chat/load/ChatDeliverySimulation.java](D:/CodexWork/chat-system/loadtest/src/test/java/com/example/chat/load/ChatDeliverySimulation.java) | 历史Gatling场景；当前性能结果优先cluster-load，不混用指标 |
| [loadtest/src/test/java/com/example/chat/load/ChatStackSimulation.java](D:/CodexWork/chat-system/loadtest/src/test/java/com/example/chat/load/ChatStackSimulation.java) | 历史Gatling场景；当前性能结果优先cluster-load，不混用指标 |
| [scripts/analyze-load-stages.mjs](D:/CodexWork/chat-system/scripts/analyze-load-stages.mjs) | 负载、采样与阶段证据分析；运行强度见教程 |
| [scripts/capture-load-progress.mjs](D:/CodexWork/chat-system/scripts/capture-load-progress.mjs) | 负载、采样与阶段证据分析；运行强度见教程 |
| [scripts/profile-load.mjs](D:/CodexWork/chat-system/scripts/profile-load.mjs) | 负载、采样与阶段证据分析；运行强度见教程 |
| [scripts/run-load-matrix.ps1](D:/CodexWork/chat-system/scripts/run-load-matrix.ps1) | 负载、采样与阶段证据分析；运行强度见教程 |
| [scripts/run-round3-load.ps1](D:/CodexWork/chat-system/scripts/run-round3-load.ps1) | 历史负载辅助；当前优先cluster-load与run-load-matrix |
| [scripts/run-stack-load.ps1](D:/CodexWork/chat-system/scripts/run-stack-load.ps1) | 历史负载辅助；当前优先cluster-load与run-load-matrix |

### 第15轮：0个入口文件

教程：[round-15.md](D:/CodexWork/chat-system/docs/study/round-15.md)。

| 文件 | 阅读提示 |
| --- | --- |

## 源码后来修改怎么办

source-snapshot.json保留本包生成时的源码SHA256。运行`node docs/study/tools/verify-learning-pack.mjs`只核对并报告变动，不自动覆盖基线。独立修改后出现差异是预期现象，先更新受影响教程再用`--refresh`明确刷新清单。当前目录没有Git仓库时也可以通过这份清单核对版本。
