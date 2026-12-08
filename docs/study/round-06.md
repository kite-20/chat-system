# 第06轮：消息保存、序号与业务幂等

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-06.md)。本文保留作提纲。**

前置：第05轮。建议3-5小时，可靠投递重点。

## 目标

讲清一次发送的事务边界，在重复、冲突、并发与撤权情况下预测数据结果。

## 本轮材料

- 源码：[ChatSocketController](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketController.java)、[ChatService](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)、[ChatMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java)、[ChatDtos](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatDtos.java)。
- 测试：[ChatIntegrationTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java)、[ChatReplyRoutingTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/ChatReplyRoutingTest.java)。
- 案例：[问题复盘](D:/CodexWork/chat-system/docs/case-studies.md)“同用户跨会话发送死锁”。

## 先理解

幂等不是“在浏览器禁止连点”。请求可能已经成功，但回执因断线没有到；用户应沿用原业务编号重试。服务端按 `(sender_id, client_message_id)` 找旧记录，内容与会话一致返回原消息；编号复用但内容改变则冲突。

发送先锁有效登录，再锁聊天会话行、检查成员。新消息取last_seq+1，更新序号、插入消息、插入Outbox，这些使用同一个MySQL事务。Outbox插入失败时，已插入的消息和序号也回滚。

READ_COMMITTED、会话锁、普通幂等查询与唯一索引组合保证本实现的并发语义，不是换一个隔离级别就通用地解决死锁。相同会话由会话锁串行，不同会话的相同业务键由唯一索引裁决。

`sendAuthenticated`由另一个Spring组件调用，所以外层事务代理生效。它内部调用send不是又独立开启一个代理事务，内部调用本身不经过外部代理。控制器取得Service返回时，事务提交已完成，随后只向发起连接回SAVED。

## 操作步骤

1. 逐行读sendAuthenticated与send，给每个判断写一句作用；将所有SQL和限流调用标出来。
2. 画事务框：框内包含登录/会话锁、权限检查、幂等判断、新消息额度检查、序号/消息/Outbox；框外标SAVED和后续MQ。
3. 写五种预测：首次发送、原ID原文重试、原ID改文、同会话并发重试、跨会话竞争同ID。每种填消息数、事件数、序号与错误。
4. 执行 `-Tests "ChatIntegrationTest,ChatReplyRoutingTest"`。
5. 重点读 `repeatedClientIdReturnsSameRowAndConflictingContentFails`、`concurrentRetriesStillWriteOneMessage` 和跨会话并发用例；把断言与自己的预测对照。
6. 精读reply中的sessionId，以及回执路由测试；解释为何正文可以同步多设备，但保存回执只给发起连接。
7. 阅读真实死锁复盘，找旧JOIN加锁范围与当前非锁定幂等查询的差异；不用回退工作版本重现旧bug。
8. 用100-200字独立说明“可靠保存和实时投递为什么分开”。

## 验收标准

- [ ] 能从请求编号、消息ID和seq解释重复发送。
- [ ] 五种场景的数据结果预测正确，能指出SQL/唯一约束依据。
- [ ] 事务图正确，SAVED位于事务提交之后。
- [ ] 能解释内部方法调用的事务代理边界。
- [ ] 两个测试类本轮通过，明确回执与正文的接收范围区别。
- [ ] 能讲清一个真实并发问题及修复约束，不编造优化百分比。

## 自测题

1. 回执没有到，用户重试应保留哪些字段？
2. 同clientMessageId换内容为什么不应覆盖原消息？
3. 仅做findByClientId查询、删除唯一索引是否足够？
4. send内部注解是否意味着同类调用就自动开启第二个事务？
5. 消息提交成功后MQ不可用，是否应该把SAVED解释为设备已收到？

## 卡住时

先把SQL按实际执行顺序抄成步骤，再画BEGIN/COMMIT。理解不了并发时，给两个线程分别写出“获得锁、等待、读到什么、提交/回滚”。事务代理参考O2。

通过后进入[第07轮](D:/CodexWork/chat-system/docs/study/round-07.md)。
