# 第7B阶段：从消息事务到RocketMQ，再到设备ACK

第7C阶段继续使用本文件的事务/发布/消费语义；在线候选选择已增加Redis索引、本地补集与自动降级，见[Redis连接流程](redis-route-flow.md)。仍只有一个Java进程，没有跨节点转发。

本文描述当前7B实现。`outbox-flow.md`保留7A的直接在线投递历史；7B把Outbox的正常出口改为MQ，只有消费者调用在线推送，不保留直接广播备用链路。

## 七种确认分别确认了什么

| 名称 | 本项目中的含义 | 不能据此断言 |
| --- | --- | --- |
| MySQL消息事务提交 | `messages`、会话seq和唯一`outbox_events`一起提交，发送者可取得SAVED | MQ已接受、其他设备收到 |
| Outbox发布任务完成 | 当前租约任务拿到SDK的SEND_OK，带令牌更新为PUBLISHED | 消费已完成、设备已收到 |
| RocketMQ接受消息 | Remoting同步send返回`SendStatus.SEND_OK`；使用waitStoreMsgOK及Broker SYNC_FLUSH | 应用已消费、所有故障下数据绝不丢失 |
| 消费者处理并确认 | 读取MySQL、检查当前权限、提交进程内在线队列，然后返回CONSUME_SUCCESS；SDK推进并向Broker保存offset | 在线字节到达、设备持久保存 |
| 浏览器本地缓存提交 | IndexedDB消息与连续位置所在事务触发complete | 其他设备处理成功、绝对物理落盘 |
| 设备ACK | 当前登录、设备、会话、成员版本和缓存代次下的合法批次确认被Java写入MySQL | 用户已经阅读、客户端必然诚实 |
| 用户已读 | 用户阅读后另行定义的产品行为 | 本阶段没有实现，不能用任何前述状态代替 |

`mq_consumption_attempts.RETURN_SUCCESS`仅记录回调即将返回；Java可能在写记录后、真正返回或offset持久化前退出。要结合Broker consumerProgress或实际重投判断，不能把这张审计表当作Broker确认表。

## 一条消息的代码流程

```mermaid
sequenceDiagram
    participant P as 发送页面
    participant J as Java事务
    participant D as MySQL
    participant W as Outbox任务
    participant M as RocketMQ
    participant C as 消费者
    participant B as 授权在线浏览器
    P->>J: clientMessageId + conversationId + content
    J->>D: 同事务：seq、message、outbox
    J-->>P: 事务提交后SAVED
    W->>D: 短事务领取，生成租约令牌
    W->>M: eventId + messageId（稳定key）
    M-->>W: SEND_OK
    W->>D: 带租约条件更新PUBLISHED
    M->>C: 可能重复、可能乱序的事件
    C->>D: 查真实消息与当前权限
    C->>B: 进程内队列及出站再次校验
    C-->>M: CONSUME_SUCCESS，后续持久offset
    B->>B: 按ID合并，IndexedDB事务提交
    B->>J: 合法批次设备ACK
    J->>D: 保存该设备确认位置
```

1. `frontend/src/views/ChatView.vue`和`api/chat.ts`保留原文、原请求编号，通过STOMP发送。超时仍保留未知状态；原编号重试解决“Java到底保存了吗”。
2. `backend/.../chat/ChatSocketController.java`取得已鉴权SocketUser，交给`ChatService.sendAuthenticated()`。`ChatService`校验有效登录、会话和成员，锁会话计数行，检查原请求正文哈希。相同请求返回原消息，不插入第二条Outbox；更换正文拒绝。
3. `ChatService`在同一个Spring/MySQL事务里保存消息及`OutboxMapper.insert()`。事件插入失败时消息和seq也回滚；控制器只返回SAVED，不直接广播。
4. `outbox/OutboxQueue.java`用READ_COMMITTED和SKIP LOCKED领取，提交短事务后才做网络调用。`OutboxWorker.java`建立发布审计，调用`mq/RocketMqTransport.publish()`，只接受SEND_OK。随后`OutboxMapper.complete()`要求PROCESSING、同一令牌、租约未过期，更新PUBLISHED及MQ编号。
5. MQ的JSON只含协议版本、eventId和messageId；key为`outbox:事件编号`。正文、sender、会话、设备权限一律重新从MySQL取得。MQ编号可因重新发布而改变，不能代替稳定eventId去重。
6. `RocketMqTransport.consume()`核对事件和消息映射，读取真实消息，再调用`OutboxPublisher.publish()`及`ChatSocketAuthorization.authorizedOnlineUsers()`。它们检查当前登录、设备、群状态、成员和seq相对于本次joined_seq的位置。
7. `ChatWebSocketConfig.java`的出站拦截器在入队及实际处理前再次校验。延迟事件不能沿用发布时的授权结论；重新加入也不能取得旧加入范围的消息。
8. 推送调用结束才记RETURN_SUCCESS并返回CONSUME_SUCCESS。没有“先记消费完成，下次见过就跳过”的逻辑；重复事件仍可再推送，浏览器按messageId去重。
9. `frontend/src/api/conversationSync.ts`合并实时和补齐消息、保持连续位置；`localCache.ts`同事务写消息及位置；成功后`deviceAck.ts`提交ACK，后端`DeviceSyncService.java`继续校验。第6C的缓存代次和成员版本不变。

## 两个必然需要接受重复的窗口

**发布窗口：** Broker已接受，但Java尚未写PUBLISHED就退出。MySQL仍是PROCESSING，租约到期后重新发布，同一eventId可对应多个MQ编号。不能仅凭发送超时断定Broker没接受；审计记UNKNOWN，任务仍重试。

**消费窗口：** 已把消息提交在线队列，但回调尚未确认就退出；或者回调返回后offset尚未持久化。Broker/SDK会再次交付。即使审计曾写RETURN_SUCCESS，也不能拿它跳过重投。数据库消息始终由发送请求唯一约束保护，页面始终按消息编号合并。

这不是端到端恰好一次。消费者并发执行及重试可能打乱到达顺序，现有逐会话seq、缺口补齐和客户端排序负责恢复连续数据。

## 数据、状态与迁移

V8新增`delivery_mode`、`published_at`、`last_mq_message_id`，以及两张外键关联事件的审计表：

- `mq_publication_attempts`：每次租约的STARTED、SEND_OK或UNKNOWN；人工死信重放的MANUAL_STARTED、MANUAL_SEND_OK也单独留痕。STARTED遗留表示进程中断，不能断言未发出。
- `mq_consumption_attempts`：MQ编号、消费组、reconsume_times、处理时间、错误类别和在线用户名数。PROCESSING、PAUSED、PUSHED_UNACKED遗留可帮助定位中断。它不是持久去重锁，也不承担确认offset。

```text
ROCKETMQ事件：PENDING → PROCESSING → PUBLISHED
                           ├→ PENDING（有界退避）
                           ├→ FAILED（发布领取次数用尽）
                           └→ 租约到期重新领取

MQ消费：CONSUME_SUCCESS → SDK/Broker消费位置推进
        RECONSUME_LATER → Broker重试 → 超限进入%DLQ%消费组
```

PUBLISHED不因消费失败改成FAILED：两套生命周期不能混用。默认发布最多5次，1/2/4/8秒退避，间隔算法上限30秒，租约15秒；长期停机达到发布上限需本机按事件重放。默认消费最大重消费次数2，即初次加2次，失败使用延迟等级1（约1秒），实际间隔还包含调度/处理时间。死信需要修复原因后重放，不自动无限循环。

升级必须先停止7A Java。V8兼容规则：

| 升级前7A状态 | 升级后 | 影响 |
| --- | --- | --- |
| COMPLETED | COMPLETED / LEGACY_SOCKET | 保留旧“在线队列提交完成”语义、原时间，不称MQ已发布，不批量重放 |
| PENDING | PENDING / ROCKETMQ | 原available_at、次数和错误保留，随后发布MQ |
| PROCESSING | PENDING / ROCKETMQ | 只释放旧进程租约，原次数、错误、可执行时间保留；旧广播可能发生过，允许重复 |
| FAILED | FAILED / ROCKETMQ | 保留失败、次数、原因，用户明确按事件重放后才继续 |

原领取次数若已经达到本轮上限，领取检查会转FAILED，需要逐事件人工重放，不会静默清零次数。旧消息不回填事件，旧登录、设备、IndexedDB和ACK无需清空。本次真实首次迁移的四状态证据见`evidence/stage7b-first-migration-result.json`。V1～V7不修改；不能在已经迁移的库手工改V8内容。

## 当前部署及持久性边界

- 固定官方`apache/rocketmq:5.3.2`并锁定镜像摘要，Java用`rocketmq-client:5.3.2`的Remoting协议。不是gRPC SDK，不需要Proxy，不安装Spring RocketMQ starter，也不更换Boot/JDK。
- Nameserver负责找Broker；Broker保存队列、重试、死信和消费位置。一个CLUSTERING组`ChujianLocalPushV1`、当前仅一个Java进程，四条消费线程。若增加第二个Java进程，同组会分摊队列，而在线连接仍在各进程，不能据此声称已支持多节点推送。
- SYNC_FLUSH加waitStoreMsgOK要求等待Broker刷盘成功，非SEND_OK不完成Outbox。本机单主、ASYNC_MASTER，没有副本容灾；Docker卷持久化也不是备份。进程及容器停启测试不等于物理掉电、磁盘损坏或主机故障验证。
- 没有授权在线连接可返回消费成功（在线用户数0）。准确含义是“当前在线投递尝试结束”；离线/漏帧设备依靠MySQL逐会话补齐，再提交本地事务和设备ACK。MQ有保留期，不能当作永久聊天历史。
- MySQL与Broker之间没有分布式事务。稳定事件号、Outbox重试和客户端去重处理不确定窗口；MQ不携带登录凭证或授权结果。

## 机制各自解决的问题

| 机制 | 解决的问题 | 查看或恢复 |
| --- | --- | --- |
| 原编号发送重试 | 页面不知道Java是否保存 | 原clientMessageId重发；同正文返回原消息 |
| Outbox发布重试 | MySQL已提交但Broker不可用、发送确认未知 | outbox.mjs show/replay；FAILED仍保留记录 |
| MQ消费重试 | Broker有事件但消费者抛异常或中断 | RECONSUME_LATER及Broker重投；查看消费尝试 |
| 死信重放 | 消费达到重试上限 | mq.mjs inspect/replay-consumption，先核实真实DLQ存在 |
| 接收补齐 | 离线、实时帧丢失、重复乱序或0在线消费完成 | 从本地连续位置分批查MySQL，不能从最大收到seq跳过缺口 |
| 本地事务与设备ACK | 当前设备持久缓存及确认位置一致 | 只在IndexedDB提交后ACK，保持账号/设备/登录/代次隔离 |

`scripts/mq.mjs`使用官方mqadmin，死信重放保留同eventId/messageId，取得官方结果表的SEND_OK及MQ编号后留审计，不删除原死信、不修改消费组offset、不重新写messages。多次人工重放仍可能重复推送，应逐事件操作。

## 技术参考与验证

技术参考包括 Remoting 消费确认、`RECONSUME_LATER`、重试、死信与延迟等级。滚动分支资料不能代替固定 5.3.2 源码和实际运行验收。

官方来源（本轮核对，不仅检查依赖可下载）：

- Docker组件与固定5.3.2示例：`https://rocketmq.apache.org/docs/quickStart/02quickstartWithDocker/`
- Remoting SDK示例：`https://rocketmq.apache.org/docs/4.x/producer/02message1/`
- 固定版本生产者源码：`https://github.com/apache/rocketmq/blob/rocketmq-all-5.3.2/client/src/main/java/org/apache/rocketmq/client/impl/producer/DefaultMQProducerImpl.java`
- 固定版本消费重试源码：`https://github.com/apache/rocketmq/blob/rocketmq-all-5.3.2/client/src/main/java/org/apache/rocketmq/client/impl/consumer/ConsumeMessageConcurrentlyService.java`
- 固定版本刷盘配置：`https://github.com/apache/rocketmq/blob/rocketmq-all-5.3.2/store/src/main/java/org/apache/rocketmq/store/config/MessageStoreConfig.java`

沿用现有 Docker/MySQL/Java/Edge 环境，新增固定版本的隔离 MQ 服务和客户端依赖。完整故障注入与验收见 `stage-7b.md`。
