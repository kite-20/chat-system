# 第02轮：核心数据、编号与SQL约束

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-02.md)。本文保留作提纲。**

前置：第01轮。建议2-4小时。

## 目标

知道每类事实保存在哪里，分清业务编号与数据库编号，理解唯一索引、行锁、事务各自保护的事情。

## 本轮材料

- 数据库：[V1用户与会话](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V1__users_and_login_sessions.sql)、[V2消息](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V2__direct_conversation_messages.sql)、[V3好友](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V3__friends_and_requests.sql)、[V4群成员](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V4__groups_and_membership.sql)。
- 数据库：[V5设备](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V5__devices_and_session_revocation.sql)、[V6设备同步](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V6__device_conversation_ack.sql)、[V7 Outbox](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V7__transactional_outbox.sql)、[V8 MQ审计](D:/CodexWork/chat-system/backend/src/main/resources/db/migration/V8__rocketmq_publication_and_consumption.sql)。
- 源码：[ChatMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)。
- 操作：[命令手册](D:/CodexWork/chat-system/docs/study/commands.md)第7节。

## 先理解

MySQL是消息与权限的事实存储。Redis主要承担可重建索引、进程通知和共享额度；MQ承担事件分发与重投。不能凭使用某组件就推断历史数据归它保存。

四种编号要分清：

| 编号 | 解决什么问题 | 重试时如何变化 |
| --- | --- | --- |
| clientMessageId | 发送用户为一次逻辑发送选择的业务键 | 原编号重试保持不变 |
| messages.id | 数据库消息主键 | 同一次已保存发送返回原ID |
| messages.seq | 一个聊天会话内部的连续顺序 | 不因相同请求重试再增长 |
| outbox_events.id | 后台发布任务编号 | 同一保存消息对应原事件 |

同一个seq可出现在不同会话中；clientMessageId的唯一范围是发送用户。唯一索引裁决并发冲突；会话行锁协调序号；事务保证相关写入一起提交或回滚，三者互相补充。

Flyway按版本执行迁移。V7的COMPLETED是旧直接推送语义，V8新增PUBLISHED及ROCKETMQ模式；只读V7不能判断当前全部状态。

## 操作步骤

1. 按V1-V8顺序只列“新增表、增加列、唯一约束、外键/索引”，第一遍不逐字研究DDL。
2. 画出 `users→conversation_members→conversations→messages→outbox_events`，补上登录、设备、同步代次与MQ审计。
3. 在ChatMapper找 `findByClientId`、`lockLastSeq`、`insertMessage`，把每个方法与SQL对应起来。
4. 在演示页发送一条消息，按命令手册只读查询最近5条；用回执中的messageId找到对应Outbox。
5. 查看messages的两个唯一约束，以及Outbox的两个领取索引；记录字段顺序和用途。
6. 完成反例演算：两个线程同会话同时读到last_seq=10，如果没有协调会发生什么？唯一约束又会怎样阻止重复落库？
7. 写一张“登录会话、聊天会话、WebSocket连接”区别表；它们不是一个session概念。

## 验收标准

- [ ] 能画核心表关系，并解释用户、设备、消息、Outbox和审计各存什么。
- [ ] 四种编号不混淆，能用真实ID串起消息与事件。
- [ ] 能指出两个消息唯一索引和两个Outbox领取索引。
- [ ] 能解释为什么“先查没有再插入”不足以单独处理并发。
- [ ] 知道数据库迁移文件是累积的，不修改旧迁移来模拟当前结构。
- [ ] 实际只读查询和自己的数据图都有记录。

## 自测题

1. 不同会话都出现seq=20是否冲突？
2. 为什么messages要同时有主键和业务唯一键？
3. Redis清空是否一定意味着MySQL历史消息消失？
4. Outbox与消息分两次提交，会出现什么错误窗口？
5. V7中没有PUBLISHED，为什么当前运行结果能出现PUBLISHED？

## 卡住时

不熟悉SQL先只读CREATE TABLE、UNIQUE、SELECT、JOIN和FOR UPDATE。查看当前SHOW CREATE TABLE，再与迁移对照；不要导入旧阶段SQL覆盖当前库。锁的精确行为后面结合第06/07轮的真实MySQL测试学习。

通过后进入[第03轮](D:/CodexWork/chat-system/docs/study/round-03.md)。
