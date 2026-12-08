# 第05轮：实时连接、STOMP与Netty

**先读[本轮详细源码带读](D:/CodexWork/chat-system/docs/study/guided/round-05.md)。本文保留作提纲。**

前置：第04轮。建议3-5小时，通信职责重点。

## 目标

从浏览器建立实时连接一直跟到Java控制器，分清HTTP、WebSocket、STOMP、Netty和Spring的分工，理解I/O线程与业务处理隔离。

## 本轮材料

- 前端：[chat.ts](D:/CodexWork/chat-system/frontend/src/api/chat.ts)的request、connectChat、publish。
- 票据：[WebSocketTicketController](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/WebSocketTicketController.java)、[WebSocketTicketService](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/WebSocketTicketService.java)、[WebSocketTicketMapper](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/WebSocketTicketMapper.java)。
- 传输：[NettyWebSocketServer](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java)、[NettyStompConnection](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyStompConnection.java)、[NettyWebSocketSession](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketSession.java)。
- 协议：[ChatWebSocketConfig](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatWebSocketConfig.java)、[ChatSocketAuthorization](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java)、[ChatSocketController](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketController.java)。
- 测试：[NettyTransportIntegrationTest](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/transport/NettyTransportIntegrationTest.java)。

## 先理解

HTTP负责登录、申请票据和历史查询等请求响应；WebSocket提供持久双向通道；STOMP在通道内定义CONNECT、SUBSCRIBE、SEND等帧与地址。Netty处理网络接入和帧，Spring处理STOMP及消息方法映射。

浏览器先通过登录Cookie申请一次性票据，然后在STOMP CONNECT带 `x-chat-ticket`。这是票据协议，不是把userId直接传给服务端就获得身份。票据在共享MySQL中消费一次，因此A签发、B消费仍成立，重复使用无效。

订阅属于本人的队列后，客户端发送 `/app/chat/ready`；收到READY才表明当前实时业务通道就绪。READY不代表对方在线。发送地址 `/app/chat/send` 经过配置中的前缀处理和 `@MessageMapping`，最后到ChatSocketController。

Netty I/O线程不做阻塞数据库工作。收到的帧进入每连接有界inbox，由该连接工作线程顺序处理；阻塞某个连接的业务，不应阻塞另一个连接。虚拟线程能降低部分等待成本，但不会使数据库和队列无限扩容。

## 操作步骤

1. 在chat.ts从beforeConnect读到onConnect，把票据申请、四种订阅、READY写成时间顺序。
2. 浏览器Network选择WS连接，查看CONNECT、SUBSCRIBE、SEND、MESSAGE帧，记录地址和字段名；不要保留票据正文。
3. 从NettyWebSocketServer追到NettyStompConnection.receive/run，再进入Spring处理，最后找到ChatSocketController.send。
4. 画两条线程线：网络收帧线、连接业务处理线；标出排队点和SQL点。
5. 找ChatSocketAuthorization.preSend允许的目的地址；说明为什么不能订阅别人的用户队列或任意topic。
6. 执行定向测试 `-Tests "NettyTransportIntegrationTest"`。
7. 精读 `missingAndReplayedTicketsAndForeignDestinationsAreRejected`、`blockedSendDoesNotHoldAnotherConnectionReadyAndItsOwnFramesStayOrdered`。一个解释身份边界，一个解释处理隔离。
8. 在笔记中标出“连接成功”“STOMP已认证”“业务READY”三个阶段，不以HTTP101代替业务就绪。

## 验收标准

- [ ] 可以脱稿画出Cookie→票据→WebSocket→STOMP→订阅→READY。
- [ ] 能从发送地址找到Java映射方法，知道为何有/app前缀。
- [ ] 能说明票据的一次性与跨网关消费依据。
- [ ] 能指出每连接入站队列、工作线程和清理逻辑。
- [ ] 实际测试通过，能解释非法票据与地址为什么失败。
- [ ] 不把WebSocket当消息持久化机制，不把READY当用户已读。

## 自测题

1. WebSocket和STOMP分别解决什么问题？
2. A网关生成的票据为什么可以在B校验，为什么不能用两次？
3. 收到101升级成功后是否就能认为应用身份验证成功？
4. 如果在共享I/O线程直接执行很慢的SQL，会影响什么？
5. client连接成功后为什么还要订阅，再等READY？

## 卡住时

先只学CONNECT/SUBSCRIBE/SEND/MESSAGE四种帧和一个发送地址，不先背Netty所有Handler。前端长文件只读本轮列出的函数；官方协议解释见O3/O8。

通过后进入[第06轮](D:/CodexWork/chat-system/docs/study/round-06.md)。
