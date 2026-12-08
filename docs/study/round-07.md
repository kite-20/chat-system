# 第07轮：事务Outbox、租约与重试

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-07.md)。本文保留作提纲。**

前置：第06轮。建议3-5小时，可靠投递重点。

## 目标

理解为什么保存消息时同时保存任务，能分析发布前后崩溃、多工作者竞争和重试耗尽。

## 本轮材料

- 源码：[OutboxMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxMapper.java)、[OutboxQueue](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxQueue.java)、[OutboxWorker](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxWorker.java)、[OutboxConfig](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxConfig.java)、[OutboxFaults](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxFaults.java)。
- 测试：[OutboxIntegrationTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxIntegrationTest.java)、[OutboxDispatchCapacityTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/outbox/OutboxDispatchCapacityTest.java)。
- 当前链路：[双网关说明](D:/CodexWork/chat-system/docs/multi-gateway.md)。
- 历史参考：[旧Outbox说明](D:/CodexWork/chat-system/docs/outbox-flow.md)，只借用动机与租约概念，不照旧直接推送出口操作。

## 先理解

先写消息再发MQ的两次操作之间可以退出；只靠内存任务会丢掉“应该发布”的意图。Outbox把这份意图与消息同事务保存，让进程重启后还能找到任务。它没有把MySQL和MQ变成同一个分布式事务。

状态主要为PENDING→PROCESSING→PUBLISHED；失败可退回PENDING，达到次数上限转FAILED。PROCESSING的租约过期后允许重新领取，领取时换新令牌。旧工作者完成/失败回写必须匹配当前令牌且未过期，因此不能改写新任务状态。

领取是短事务，使用SKIP LOCKED跳过别人锁住的记录，提交后才发网络请求。发送MQ完成再用短事务合并审计与状态更新。线程忙时不提前领取，避免租约在线程池队列里白白消耗。

默认空闲仅一个探测，有任务再有限展开。开发默认4个发布工作者，当前双网关Compose覆盖为每节点12；不把旧文档中的8或构造器默认当实际运行配置。

## 操作步骤

1. 自己画状态图，标出available_at、attempts、lease_until、lease_token、replay_count的作用。
2. 在lockExpired/lockPending找索引、排序和SKIP LOCKED；在complete/fail找令牌及租约条件。
3. 按 `poll→probe→claim→dispatch→MQ→completeAudited` 读代码，划分领取事务、网络调用、完成事务。
4. 预测四个崩溃点：保存事务提交前、提交后未领取、领取后未发MQ、MQ成功但未记录PUBLISHED；写出数据与恢复方式。
5. 执行 `-Tests "OutboxIntegrationTest,OutboxDispatchCapacityTest"`。
6. 精读 `eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence`、`concurrentClaimsHaveOneOwnerAndExpiredLeaseFencesBothOldSuccessAndFailure`、`unknownPublicationConfirmationRetainsPendingAndAuditWithoutMarkingPublished`。
7. 自己算退避：base=1000ms，max=30000ms，attempts为1、2、3、6时分别等多久；与fail公式核对。
8. 读失败重放脚本，只说明它重用原消息和事件、仅接受FAILED；真实故障和重放操作留给第13轮。

## 验收标准

- [ ] 状态机与字段职责正确，知道COMPLETED是兼容旧历史。
- [ ] 能分析四个崩溃窗口，承认成功后未知确认可能造成重复。
- [ ] 能在SQL定位领取互斥、租约令牌及过期检查。
- [ ] 网络调用位于数据库领取事务外，能够解释原因。
- [ ] 测试通过，并能解释单探测与忙时不领取两类容量测试。
- [ ] 知道FAILED需要处理与重放，不把重试次数有限说成无限自动恢复。

## 自测题

1. 为什么消息和Outbox必须同一个事务？
2. 租约令牌能否撤回已经发到MQ的外部副作用？
3. 发MQ成功、更新PUBLISHED前崩溃，为什么可能重复？
4. 为什么不把1000个已领取任务放到本地队列慢慢处理？
5. PUBLISHED是否代表消费或接收设备已经持久保存？

## 卡住时

把两个worker画成两列，在令牌变化前后分别尝试complete。不要把租约当永久锁，也不要把SKIP LOCKED当完整业务一致性方案。MySQL队列读取和锁见O4。

通过后进入[第08轮](D:/CodexWork/chat-system/docs/study/round-08.md)。
