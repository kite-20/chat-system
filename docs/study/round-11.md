# 第11轮：共享限流、容量限制与慢连接隔离

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-11.md)。本文保留作提纲。**

前置：第10轮。建议3-5小时，通信职责重点。

## 目标

解释系统超出处理能力时如何限制资源，分清用户额度、连接准入、队列边界和持久任务重试。

## 本轮材料

- 限流：[UserSendLimiter](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/UserSendLimiter.java)、[token-bucket.lua](D:/CodexWork/chat-system/backend/src/main/resources/routes/token-bucket.lua)、[ChatService](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)。
- 队列：[BoundedChatExecutor](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/BoundedChatExecutor.java)、[ConnectionInboundExecutor](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ConnectionInboundExecutor.java)、[MessageCapacityProperties](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/MessageCapacityProperties.java)。
- 网络：[NettyGatewayProperties](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyGatewayProperties.java)、[NettyWebSocketServer](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java)、[NettyStompConnection](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyStompConnection.java)、[WebSocketWriteGuard](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/WebSocketWriteGuard.java)。
- 回看CrossGatewayRelay、OutboxWorker和OutboxConfig。测试入口见下文。官方O7、O8。

## 先理解

限流控制进入系统的业务速率，有界队列控制已经接纳但未处理的资源，超时释放长期占用者。只设置一个“每秒最多多少条”不能同时解决大量握手连接、慢读连接和后台积压。

本项目按认证userId共享Redis令牌桶，不按浏览器或网关各给额度。Lua将读状态、按Redis TIME补充、扣减和设置TTL放在一次原子执行里。容量200、补充120/秒是当前默认，不是保证所有硬件都能承载该额度。原编号已成功的相同重试先命中幂等结果，不再次扣额度；新请求额度耗尽返回RATE_LIMITED和等待时间。

Redis不可用时拒绝新消息写入并允许原编号后续重试。若改成各网关本地桶，会放大用户总额度。额度扣减是Redis副作用，后面的SQL事务失败不会自动返还token；这是当前保守取舍，不是跨MySQL与Redis的分布式原子事务。

以下为当前配置的阅读起点，需回源码确认计数对象，不能把所有“512”理解成同一种任务：

| 层 | 当前起点 | 饱和时要检查的行为 |
| --- | --- | --- |
| 单网关连接准入 | 512，未完成应用鉴权的握手连接也占用 | 拒绝新增、关闭后释放许可 |
| 单连接入站 | 256帧、262144字节边界 | 关闭违规连接、清理排队工作 |
| 网络出站 | 有界待写帧/字节、10秒写超时 | 释放缓冲与计数，隔离慢读者 |
| Spring出站执行器 | 4工作线程、200排队任务 | 有界拒绝/调用者执行策略及阻塞取舍 |
| 跨节点转发 | 4处理线程、512队列任务 | 计数丢弃实时提示，由SQL补齐 |
| Outbox发布 | 普通默认4，双网关Compose为12；执行器零排队 | 无工作者不提前领取租约，事件留SQL |

虚拟线程降低部分阻塞线程成本，不自动限制任务数量，也不消除SQL连接池或网络瓶颈。

## 操作步骤

1. 手算一个教学桶：容量5、补充2/秒，同一用户在0秒请求7次，1秒再请求3次，列出允许/拒绝数量。对比A/B节点各一个本地桶的总额度。
2. 追ChatService里幂等检查、limiter.acquire、消息插入的先后顺序；分别说明原成功重试、限流拒绝、SQL失败时留下什么。
3. 逐行读Lua公式，解释min(capacity,...)、Redis统一时间、TTL和wait向上取整。写出“脚本原子”没有包含哪些外部操作。
4. 先运行 `-Tests "UserSendLimiterTest,MessageCapacityTest,OutboxDispatchCapacityTest"`。精读`twoGatewaysShareExactlyOneBurstAndOtherUsersAreIndependent`，它是两个限流实例共享真实Redis，不等于启动了两个Java网关。
5. 再运行 `-Tests "NettyAdmissionTest,NettyTransportLimitsTest,NettySlowReaderTest"`。其中真实TCP慢读实验可能比单元测试慢，不要同时运行负载。
6. 精读`realTcpNonReaderIsIsolatedWhileHealthyPeerContinuesReceiving`与`realTcpWriteDeadlineReleasesBelowLimitPendingWrites`，写出慢读者如何构造、健康对照是什么、资源如何确认释放。它们不是浏览器UI测试。
7. 自己补全上表：源码字段/位置、计数单位、是否共享、达到上限行为、如何恢复。为每一行找到一个断言或注明仅源码观察。
8. 解释为什么增大队列能减少短时拒绝，也可能放大排队延迟和内存，不能直接推出P99更好。

## 验收标准

- [ ] 教学令牌桶计算正确，能解释共享额度和独立用户隔离。
- [ ] 能定位限流与幂等顺序、Redis失败拒绝策略及SQL失败不返额取舍。
- [ ] 容量表包含准入、入站、出站、转发、发布，单位与饱和行为准确。
- [ ] 两批定向测试留下本轮证据，能区分真实Redis、模拟阻塞与真实TCP。
- [ ] 能解释慢连接关闭和资源释放，知道健康连接对照的意义。
- [ ] 不把队列有界、虚拟线程或限流配置值当作已证明的系统容量。

## 自测题

1. 为什么同用户连接A/B后额度仍应共享，而不是各有200个突发额度？
2. Redis扣了token后SQL回滚，token是否随SQL一起回滚？
3. 已保存消息按原编号重试，是否应该重新计一次新消息额度？
4. 出站队列越大，P99是否必然越低？
5. 待写字节尚未达到上限，但对端一直不读，为什么仍需要写超时？

## 卡住时

先把“用户、连接、网关进程、共享服务”写成四列，把限制放入相应列。读并发测试时分清准备、屏障/等待、断言、finally清理，不靠猜线程运行顺序解释结果。

通过后进入[第12轮](D:/CodexWork/chat-system/docs/study/round-12.md)。
