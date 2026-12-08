# 第09轮：跨网关路由与多设备定向投递

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-09.md)。本文保留作提纲。**

前置：第08轮。建议3-5小时，通信职责重点。

## 目标

理解连接属于进程，MQ消费节点怎样通知其他网关，以及为什么路由命中后仍要查库、检查权限与订阅。

## 本轮材料

- 源码：[CrossGatewayRelay](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/CrossGatewayRelay.java)、[ConnectionRegistry](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java)、[RedisRouteStore](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/RedisRouteStore.java)、[SharedRedisClient](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/SharedRedisClient.java)。
- 源码：[LocalMessageDelivery](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/LocalMessageDelivery.java)、[ChatSocketAuthorization](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java)。
- 测试：[CrossGatewayRelayTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/routes/CrossGatewayRelayTest.java)、[RedisRouteStoreTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/routes/RedisRouteStoreTest.java)、[LocalMessageDeliveryTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/outbox/LocalMessageDeliveryTest.java)、[ChatSocketRecipientTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/ChatSocketRecipientTest.java)、[ConnectionRegistryFallbackTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/routes/ConnectionRegistryFallbackTest.java)。
- 必读：[当前双网关说明](D:/CodexWork/chat-system/docs/multi-gateway.md)的目录、通知与丢失边界。

## 先理解

区分三种索引：进程目录用于发现存活网关；连接登记保存设备和连接描述；本地用户到连接索引缩小本机候选。当前跨网关是“通知所有其他存活网关，再各自筛本机连接”，并未实现全局按用户精确分片路由。

每次进程启动有新UUID，频道含节点和进程身份。订阅成功后续租目录，过期项被清理，旧进程不能删除新进程持有的记录。通知只带消息/会话/序号和目标进程，不带正文和权限凭证。

远端校验通知后进入有界队列，固定工作者从MySQL读真实消息并核对编号，再选择本机当前授权用户及实际订阅正文的连接，最终出站仍查SQL权限。Redis缓存或本地索引命中都不是授权证明。

Pub/Sub没有持久投递；断线、队列满、某些处理异常会丢实时提示。MySQL消息和按序号补齐承接恢复。队列满被计数并丢提示，不能误称MQ已为每台设备确认。

## 操作步骤

1. 画A消费、A本地推送、Redis通知B、B查库、B推送的顺序图，标出共享数据和进程内数据。
2. 在CrossGatewayRelay读start/listen/renew/forward/accept/deliver/close，记录每一步的输入、输出与失败策略。
3. 比较ConnectionRegistry与本地connectionsByUser，分别标明用途；不要因类名类似而画成一个全局路由表。
4. 从LocalMessageDelivery追到真实出站权限检查；解释为什么只订阅回执的空闲设备不展开成正文目标。
5. 运行 `-Tests "CrossGatewayRelayTest,RedisRouteStoreTest,LocalMessageDeliveryTest,ChatSocketRecipientTest,ConnectionRegistryFallbackTest"`。
6. 精读旧进程/错序号拒绝、固定并发、有订阅设备/空闲设备、已关闭连接四类断言。标明哪些测试用了模拟业务对象，哪些实际执行Redis或Spring解析器。
7. 结合第08轮真实功能报告，定位A→B、B→A、发送者其他设备和同节点回执隔离检查。
8. 写两个反例：网关重启后旧通知到达；群成员被移除但旧通知刚处理。说明各在哪层被挡住。

## 验收标准

- [ ] 双节点图准确，能分清进程目录、连接登记和本地索引。
- [ ] 说明当前是节点扇出，知道扩大节点数后的成本。
- [ ] 解释processInstance、TTL和所有者检查的作用。
- [ ] 能定位目标订阅筛选和实际出站复查。
- [ ] 定向测试通过，并能描述实际依赖与模拟范围。
- [ ] 明确Pub/Sub丢失由SQL补齐恢复，不声称通知可靠持久化。

## 自测题

1. 连接在B节点，A消费了MQ后怎样让B知道？
2. 为什么通知中不直接信任正文、收件人和权限结论？
3. 为什么频道需要进程UUID，而不只用gateway-b？
4. Pub/Sub队列满丢提示后，系统靠什么发现和补齐最后一条消息？
5. 本地用户连接索引能否缓存“永远有权接收”的结论？

## 卡住时

先圈出只在内存中的Map/Queue，再圈Redis和SQL调用。O6解释Pub/Sub，O7解释Lua原子执行；当前业务语义以源码和测试为准。下一轮专门解释补齐为何能处理通知丢失。

通过后进入[第10轮](D:/CodexWork/chat-system/docs/study/round-10.md)。
