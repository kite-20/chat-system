# 第08轮：RocketMQ发布、消费与确认边界

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-08.md)。本文保留作提纲。**

前置：第07轮。建议2-4小时，可靠投递重点。

## 目标

说清MQ在本项目里的真实职责，分析消费组、重复、确认不确定性与审计，亲自追踪一条消息。

## 本轮材料

- 源码：[RocketMqTransport](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java)、[MqAudit](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/mq/MqAudit.java)、[OutboxPublisher](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxPublisher.java)。
- 配置：[Broker](D:/CodexWork/chat-system/deploy/cluster/broker.conf)、[双网关Compose](D:/CodexWork/chat-system/deploy/cluster-compose.yaml)。
- 操作：[诊断说明](D:/CodexWork/chat-system/docs/operations.md)。
- 历史概念：[MQ流程](D:/CodexWork/chat-system/docs/rocketmq-flow.md)，其中“只有一个Java进程”已不是当前拓扑。

## 先理解

发布载荷主要是版本、eventId和messageId。消费者校验事件映射并从MySQL读真实消息，再执行本地和远端投递。MQ消息不携带可替代SQL的权限结论。消费可以在发布工作者写PUBLISHED之前已经开始，不能假定这个状态更新是消费的先决条件。

本项目使用Remoting客户端和同一个CLUSTERING组。两个消费者分摊任务，不会因为有两个网关就自动把每条消息广播到两个进程。连接位于不同进程，因此消费节点还要调用跨网关通知。

六种确认要分开：MySQL已保存、Broker SEND_OK、应用消费返回成功、WebSocket帧到设备、浏览器持久缓存提交、设备ACK。用户已读另属产品语义，当前没有实现。

RETURN_SUCCESS审计记录的是应用准备返回成功，不是最终Broker offset已落盘或设备已保存的证明。发布/消费的未知窗口会造成重投，业务和客户端都要接受重复。单Broker同步刷盘不是副本容灾。

## 操作步骤

1. 在connect找到producer、consumer、topic、group、CLUSTERING和消费线程配置；写出各自职责。
2. 在publish找到Envelope、event key、waitStoreMsgOK和SEND_OK检查；在Broker配置找刷盘模式。
3. 顺着consume追到OutboxPublisher，分别标出映射检查、审计、本地推送、远端通知、异常返回RECONSUME_LATER。
4. 页面发送带时间标记的消息，从回执取messageId，运行 `node scripts/diagnose.mjs trace 消息ID`，记录消息、事件、发布和消费审计的关联。
5. 运行定向方法 `-Tests "OutboxIntegrationTest#confirmedPublicationDoesNotPretendConsumptionOrDeviceAck"`；说明它验证状态边界，不是真实Broker完整验收。
6. 执行双网关功能检查 `npm.cmd run test:cluster`（在frontend，见命令手册），读取本轮cluster-functional.json。它使用真实环境，能补足单元测试没有覆盖的环节。
7. 填六种确认表：谁产生、保存在何处、证明了什么、不能证明什么。

## 验收标准

- [ ] 能解释MQ与Redis通知不是同一个职责。
- [ ] 知道CLUSTERING不会将同一事件自动广播给所有网关。
- [ ] 六种确认边界正确，关键问题不能答错。
- [ ] 完成自己发送消息的trace，能串起eventId与messageId。
- [ ] 定向测试与真实功能检查都有本轮结果，并区分证明范围。
- [ ] 能分析“推送后消费确认未知”造成重复的窗口，不宣称Exactly Once。

## 自测题

1. 两个网关同一CLUSTERING组，为什么还需要跨节点通知？
2. SEND_OK是否足以证明用户看到消息？
3. RETURN_SUCCESS审计是否等于Broker已持久确认消费offset？
4. 如果consumer已推送后退出，下一次消费能否再次推送？
5. 单Broker SYNC_FLUSH是否等于主机和磁盘损坏后仍能自动恢复？

## 卡住时

先跟一条真实messageId查四段记录，不先研究所有MQ源码。查O5时区分官方5.x概念与本项目Remoting客户端配置，不把新API参数直接照搬进代码。

通过后进入[第09轮](D:/CodexWork/chat-system/docs/study/round-09.md)。
