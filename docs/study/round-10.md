# 第10轮：前端、断线补齐、本地缓存与设备ACK

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-10.md)。本文保留作提纲。**

前置：第09轮。建议4-6小时，可拆成三次：前端和补齐、缓存和ACK、验证。

## 目标

从点击发送追到接收页面，解释实时帧丢失后的恢复，以及内存收到、本地提交和设备确认的区别。后端学习者也应理解这些接口的调用条件。

## 本轮材料

- 前端：[App.vue](D:/CodexWork/chat-system/frontend/src/App.vue)、[ChatView.vue](D:/CodexWork/chat-system/frontend/src/views/ChatView.vue)、[chat.ts](D:/CodexWork/chat-system/frontend/src/api/chat.ts)。
- 核心：[conversationSync.ts](D:/CodexWork/chat-system/frontend/src/api/conversationSync.ts)、[localCache.ts](D:/CodexWork/chat-system/frontend/src/api/localCache.ts)、[deviceAck.ts](D:/CodexWork/chat-system/frontend/src/api/deviceAck.ts)、[sessionScope.ts](D:/CodexWork/chat-system/frontend/src/api/sessionScope.ts)。
- 后端：[ChatService](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java)、[DeviceSyncService](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncService.java)、[DeviceSyncMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncMapper.java)、[DeviceSyncController](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/DeviceSyncController.java)。
- 测试：[SyncIntegrationTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/SyncIntegrationTest.java)、[DeviceAckIntegrationTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/DeviceAckIntegrationTest.java)、[cluster-ui.mjs](D:/CodexWork/chat-system/frontend/tests/cluster-ui.mjs)。
- 旧概念材料按需读：sync-flow、cache-flow、device-ack-flow；具体流程以本轮源码为准。官方资料O9、O11。

## 先理解

Vue的ref可先理解为“变化后需要刷新界面的状态”，computed为基于状态的派生值。先追事件和函数，不必先学完整前端框架。App管理登录页面切换，ChatView编排聊天；api目录把HTTP、实时连接、补齐和缓存拆开。

实时推送是低延迟提示，不是唯一消息来源。HTTP首屏读取最新一页，返回同一快照的snapshotSeq；有意未下载的更早历史不视为缺失。之后从连续cursor向前补齐，第一响应固定throughSeq，后续分页追同一个上界，避免不断有新消息而永远追不到终点。页面还每5秒刷新会话lastSeq；即使最后一条实时通知丢失，没有后一帧提示缺口，也能发现需要同步。

编号用字符串承载，排序和运算用BigInt，避免JavaScript Number无法精确表示大整数。合并按消息id去重，cursor只越过连续序号：cursor=100，先来105仍为100，补齐101到104后才推进到105。不能直接取最大seq。

LocalCache把消息与连续位置一起写入IndexedDB，等事务complete后才返回已提交位置；单个put成功还不够。项目请求strict durability，但不能由此推断所有浏览器、设备断电场景都绝对不丢。内存cursor、durableCursor、服务器ackSeq各有职责，不能互相强行覆盖。

ACK由服务端发放batchId和范围，客户端核对已提交快照里每个seq对应的消息id后提交。服务端同时验证登录、设备、成员版本、缓存generation和已发批次。generation表示这份缓存的代次，防止清缓存或晚到初始化覆盖新状态；它不是凭证。登录范围还按userId、deviceId、loginId隔离。ACK表示设备按协议确认了本地处理进度，不表示人读过，也不是防恶意客户端伪报存储的远程证明。

## 操作步骤

1. 画四条箭头：点击发送→STOMP；收到正文→merge；发现缺口→HTTP sync；缓存提交→DeviceAck。把HTTP登录和成员权限画成共同前提。
2. 从ChatView的cacheChanged追到saveSnapshot，再追到deviceAck.confirm；在代码旁写“此时能否ACK”。找到4秒ACK重试和5秒会话刷新计时器、卸载时清理。
3. 手算cursor=100时依次收到105、102、101、104、103的变化；每一步列出已有集合、cursor以及缺口。另算重复105不增加消息。
4. 在ConversationSync.sync画出首次基线、固定upper循环、权限变化、取消请求四个分支。解释restored缓存为何必须先经服务端会话核验。
5. 在LocalCache找transaction的oncomplete/onabort，解释saveSnapshot返回null时界面警告与ACK等待；读guard、retire、clearPersistentCache，理解墓碑阻挡迟到写入。
6. 在DeviceAck.confirm与DeviceSyncService.ack逐字段对照。特别阅读`stolenGenerationBatchAndConversationAreNotCredentials`与`newGenerationRetiresOldAndCompareAndSwapRejectsLateInitialization`。
7. 运行定向入口 `-Tests "SyncIntegrationTest,DeviceAckIntegrationTest"`。解释固定上界并发、成员重加、延迟ACK不回退各一项测试。
8. 按第00轮重新做一次离线3条→重开→刷新，记录消息id或唯一内容，确认不重不漏；观察开发者工具Network里的补齐和device-sync调用。不要只凭文本相同判定重复。
9. 按命令手册执行`test:cluster-ui`。写清它验证的浏览器重载、窄屏和重试场景；它没有穷尽IndexedDB配额耗尽、事务中止、所有跨标签竞态。不要把协议注入的限流提示测试称为真实超额度实验。

## 验收标准

- [ ] 页面、HTTP、STOMP、补齐、缓存、ACK的数据流图能和代码对应。
- [ ] 正确演算乱序/重复与连续cursor；解释首屏之前的历史为何不阻塞同步。
- [ ] 能说明固定上界和定时lastSeq复查分别解决什么问题。
- [ ] 能定位“事务提交后才推进durableCursor和尝试ACK”，解释失败时不虚报。
- [ ] 能解释loginId、membershipVersion、generation、batchId四者不同用途。
- [ ] 后端两类定向测试和浏览器实操留有本轮证据；清楚未覆盖的缓存故障。
- [ ] 明确设备ACK不是用户已读，也不是P99实时帧的计时终点。

## 自测题

1. cursor=100时先收到105，为什么不能直接把cursor改成105？
2. 如果最后一条实时通知丢失，且之后无人发送，靠什么触发补齐？
3. IndexedDB的put成功与transaction complete有什么不同？
4. 只有generation和batchId，没有有效登录，能否推进设备ACK？
5. 服务器ackSeq比本地cursor更大，能否直接把本地cursor改到服务器位置？

## 卡住时

先只追当前会话，不同时理解全部组件。把异步调用写成“等待前/等待后/对象是否仍有效”三列；看到valid、disposed、generation比较时，问它在阻止哪个迟到响应。缓存可在开发者工具Application中只读观察，暂不清站点数据。

通过后进入[第11轮](D:/CodexWork/chat-system/docs/study/round-11.md)。
