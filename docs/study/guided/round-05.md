# 第05轮：一条长连接如何从握手走到READY

前置：第03—04轮。建议3—5小时，重点。先画建连，再读线程；不要把HTTP101、STOMP CONNECTED和业务READY合成一个状态。

## 本轮目标

跟完浏览器申请票据→WebSocket握手→STOMP认证→订阅→READY；看懂Netty I/O线程与每连接工作线程的分工；解释票据重放、非法目的地址和清理逻辑。

## 先补这几个概念

WebSocket提供持久双向传输；STOMP是在其上约定CONNECT、SUBSCRIBE、SEND、MESSAGE等帧的应用协议。Netty负责网络接入，Spring STOMP组件负责协议与消息映射，本项目把它们通过适配器连接起来。

目的地址不是文件路径。`/app/chat/send`经应用前缀与`@MessageMapping`进入Controller；`/user/queue/messages`是用户订阅；`/queue`由进程内simple broker处理。这个simple broker与外部RocketMQ不是一个东西：前者组织本地STOMP消息，后者承接异步事件。

I/O线程应快速处理网络事件；阻塞SQL若直接放在少数I/O线程，会影响其他连接。工作线程处理业务；虚拟线程减少每条阻塞线程的资源成本，但数据库连接、队列、CPU和内存仍有限。

`synchronized`保护一段共享状态操作；`volatile`提供相应可见性但不让“检查再扣减”自动成为整体原子操作。阻塞队列负责安全入队/取队，额外字节计数仍要协调。

## 源码带读

### 停靠点1：浏览器每次连接都申请新票据

<!-- source-begin {"file":"frontend/src/api/chat.ts","start":"    beforeConnect: async () => {","lines":31} -->
[打开 chat.ts 第 110 行](D:/CodexWork/chat-system/frontend/src/api/chat.ts:110)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```typescript
    beforeConnect: async () => {
      onState('connecting')
      try {
        const ticket = await request<{ ticket: string }>('ws-tickets', { method: 'POST' })
        client.connectHeaders = { 'x-chat-ticket': ticket.ticket }
      } catch (error) {
        // 申请失败不抛出未处理 Promise；空票据会被服务器拒绝并触发有限间隔重连。
        client.connectHeaders = {}
        onState('error', error instanceof Error ? error.message : '实时连接凭证申请失败')
      }
    },
    onConnect: () => {
      client.subscribe('/user/queue/ready', () => onState('connected'))
      client.subscribe('/user/queue/messages', (frame: IMessage) => {
        try { onMessage(JSON.parse(frame.body) as ChatMessage) }
        catch { onState('error', '收到无法识别的消息') }
      })
      client.subscribe('/user/queue/errors', (frame: IMessage) => {
        try { onSendError(JSON.parse(frame.body) as ChatError) }
        catch { onState('error', '收到无法识别的发送结果') }
      })
      client.subscribe('/user/queue/receipts', (frame: IMessage) => {
        try { onReceipt(JSON.parse(frame.body) as SendReceipt) }
        catch { onState('error', '收到无法识别的保存确认') }
      })
      client.publish({ destination: '/app/chat/ready', body: '{}' })
    },
    onWebSocketClose: () => onState('disconnected'),
    onStompError: frame => onState('error', frame.body || '实时连接出错'),
    onWebSocketError: () => onState('error', '实时连接失败，正在重试'),
  })
```
<!-- source-end -->

beforeConnect先POST ws-tickets，再把返回票据放`x-chat-ticket`。票据不是放进URL，避免主动把凭证带入URL记录。获取失败设空连接头，服务端会拒绝；客户端以有限间隔重连，不是无等待死循环。

onConnect说明STOMP已连接；随后订阅ready/messages/errors/receipts四个队列，再SEND ready。真正把页面状态变connected的是收到ready队列的回应。这解决“刚连接就发消息、订阅尚未生效”的时序问题。

### 停靠点2：票据为什么只能用一次

<!-- source-begin {"file":"java/chat/WebSocketTicketService.java","start":"    public WebSocketTicketMapper.TicketRow consume(String token)","lines":7} -->
[打开 WebSocketTicketService.java 第 31 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/WebSocketTicketService.java:31)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public WebSocketTicketMapper.TicketRow consume(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{43}")) throw unauthorized();
        String hash = AuthTokenHash.of(token);
        var ticket = tickets.lockUser(hash);
        if (ticket == null || tickets.delete(hash) != 1) throw unauthorized();
        return ticket;
    }
```
<!-- source-end -->

格式只是第一层；摘要查票据并删除必须在同一事务。跟进Mapper：

<!-- source-begin {"file":"java/chat/WebSocketTicketMapper.java","start":"    @Select(\"SELECT user_id, session_hash FROM websocket_tickets","lines":8} -->
[打开 WebSocketTicketMapper.java 第 15 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/WebSocketTicketMapper.java:15)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    @Select("SELECT user_id, session_hash FROM websocket_tickets WHERE token_hash=#{hash} AND expires_at>CURRENT_TIMESTAMP(6) FOR UPDATE")
    TicketRow lockUser(@Param("hash") String hash);

    @Delete("DELETE FROM websocket_tickets WHERE token_hash=#{hash}")
    int delete(@Param("hash") String hash);

    @Delete("DELETE FROM websocket_tickets WHERE expires_at<=CURRENT_TIMESTAMP(6)")
    int deleteExpired();
```
<!-- source-end -->

SQL要求未过期并FOR UPDATE，两个并发消费同一票据会竞争同一行，只有一个能成功取得并删除。服务创建票据TTL60秒；ticket还带session_hash，随后仍重查原登录有效性。已被撤销的登录不能靠剩余票据恢复。

### 停靠点3：CONNECT把身份绑定到连接

<!-- source-begin {"file":"java/chat/ChatSocketAuthorization.java","start":"        if (command == StompCommand.CONNECT)","lines":25} -->
[打开 ChatSocketAuthorization.java 第 95 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java:95)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
        if (command == StompCommand.CONNECT) {
            String ticket = headers.getFirstNativeHeader("x-chat-ticket");
            var granted = tickets.consume(ticket);
            long userId = granted.userId();
            String username = users.usernameForId(userId);
            if (username == null) throw new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,
                    "INVALID_WS_TICKET", "实时连接凭证无效，请重新登录");
            var principal = new SocketUser(username, userId, granted.sessionHash());
            requireActive(principal);
            headers.setUser(principal);
            var previous=connections.put(headers.getSessionId(), principal);
            if(previous!=null) removeUserConnection(previous.userId(),headers.getSessionId());
            connectionsByUser.compute(userId,(ignored,ids)-> {
                if(ids==null) ids=new java.util.concurrent.ConcurrentSkipListSet<>();
                ids.add(headers.getSessionId());
                return ids;
            });
            String id=headers.getSessionId();
            registry.connected(id,userId,sessions.deviceId(principal.sessionHash()),sessions.browserStateId(principal.sessionHash()),()-> {
                var transport=transports.get(id);
                return connections.get(id)==principal && transport!=null && transport.isOpen() && sessions.findUser(principal.sessionHash())!=null;
            });
            return message;
        }
        if (command == StompCommand.DISCONNECT) {
```
<!-- source-end -->

consume得到用户id和原会话摘要；查用户名，创建SocketUser principal；requireActive重查SQL；headers.setUser绑定身份；本地Map按session索引，同时维护user→session集合，再注册连接目录。

身份来自服务端票据，不读取发送正文里的senderId。继续向下找`boolean allowed = switch`：SEND只允许send/ready，SUBSCRIBE只允许四个自己的用户队列。客户端猜一个群号直接订阅公共群目的地址不会绕过权限。

### 停靠点4：I/O把帧交给谁

<!-- source-begin {"file":"java/transport/NettyWebSocketServer.java","start":"                connection = new NettyStompConnection(session, stomp, authorization, properties);","lines":19} -->
[打开 NettyWebSocketServer.java 第 155 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketServer.java:155)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
                connection = new NettyStompConnection(session, stomp, authorization, properties);
                var worker = Thread.ofVirtual().name("chat-stomp-" + session.getId()).unstarted(() -> {
                    try { connection.run(); }
                    finally { workers.remove(session.getId()); }
                });
                workers.put(session.getId(), worker);
                worker.start();
                var authenticationDeadline = context.executor().schedule(() -> {
                    if (session.isOpen() && !authorization.authenticated(session.getId())) {
                        LoggerFactory.getLogger(NettyWebSocketServer.class).warn("CHAT_AUTH_TIMEOUT session={}", session.getId());
                        session.close(CloseStatus.POLICY_VIOLATION.withReason("authentication_timeout"));
                    }
                }, properties.handshakeTimeoutMs(), TimeUnit.MILLISECONDS);
                context.channel().closeFuture().addListener(future -> authenticationDeadline.cancel(false));
            } else if (event instanceof IdleStateEvent) {
                LoggerFactory.getLogger(NettyWebSocketServer.class).info(
                        "CHAT_HANDSHAKE_TIMEOUT channel={}", context.channel().id().asShortText());
                context.close();
            } else {
```
<!-- source-end -->

WebSocket握手完成后创建session与connection，再启动这一连接的虚拟工作线程。认证期限任务独立检查是否完成CONNECT，避免握手后长期占着未认证连接。向下看channelRead0：文本帧交`connection.receive`，不是在这里直接查数据库。

<!-- source-begin {"file":"java/transport/NettyStompConnection.java","start":"    void receive(TextMessage message)","lines":20} -->
[打开 NettyStompConnection.java 第 29 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyStompConnection.java:29)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    void receive(TextMessage message) {
        long receivedNanos = System.nanoTime();
        synchronized (inbox) {
            if (stopped || !session.isOpen()) return;
            int bytes = message.getPayloadLength();
            if (queuedBytes + bytes > maxBytes || !inbox.offer(new InboundFrame(message, receivedNanos))) {
                LoggerFactory.getLogger(NettyStompConnection.class).warn(
                        "CHAT_INBOX_LIMIT session={} frames={} bytes={} incomingBytes={}",
                        session.getId(), inbox.size(), queuedBytes, bytes);
                session.close(CloseStatus.POLICY_VIOLATION.withReason("inbound_queue_limit"));
                stop();
                return;
            }
            queuedBytes += bytes;
        }
    }

    void stop() {
        synchronized (inbox) {
            stopped = true;
```
<!-- source-end -->

先记帧到达时间，进入synchronized(inbox)，共同检查stopped、累计字节和帧数上限。offer不阻塞；超限关闭该连接并清理。队列本身线程安全不等于queuedBytes的多步判断自动安全，所以这里有外层锁。

### 停靠点5：同一连接为何顺序处理

<!-- source-begin {"file":"java/transport/NettyStompConnection.java","start":"            while (!stopped && session.isOpen())","lines":12} -->
[打开 NettyStompConnection.java 第 60 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyStompConnection.java:60)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
            while (!stopped && session.isOpen()) {
                InboundFrame frame = inbox.take();
                synchronized (inbox) {
                    if (stopped || frame == STOP) break;
                    queuedBytes -= frame.message().getPayloadLength();
                }
                authorization.frameStarted(frame.receivedNanos());
                try { handler.handleMessage(session, frame.message()); }
                finally { authorization.frameFinished(); }
            }
        } catch (Exception error) {
            try { handler.handleTransportError(session, error); }
```
<!-- source-end -->

同一工作线程每次take一个帧，扣字节计数，设置到达时间，调用handler，最后移除ThreadLocal，再取下一帧。`take()`是阻塞队列API，不是手写wait/notify。ThreadLocal只携带当前处理的计时上下文；finally清除，防异常路径残留。

再读[ChatWebSocketConfig](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatWebSocketConfig.java)的configureClientInboundChannel：ConnectionInboundExecutor让同连接工作线程完成当前帧，不再扔入共享异步积压。由此保持SUBSCRIBE→READY的处理顺序。跨连接有各自工作线程，跨节点正文仍可能乱序，前端按seq整理。

## 手算一遍

画两条连接C1/C2和三个执行位置：

```text
Netty I/O → C1 inbox → C1虚拟线程 → CONNECT → SUBSCRIBE → READY → SEND
         → C2 inbox → C2虚拟线程 → CONNECT → SUBSCRIBE → READY
```

假设C1的SEND在SQL等锁2秒：C1下一帧会等待，不代表C2不能处理READY。若C1不断塞帧到队列超限，则关闭C1，不能无限增加积压，也不应该关闭C2。

再推演同一ticket同时给C1/C2：票据SQL锁使一个成功；另一个不存在/删除失败，认证拒绝。不要用“Java Map先查后删”解释跨节点票据原子性。

## 动手练习

1. 开发者工具Network选择WS，记下101、CONNECT、CONNECTED、SUBSCRIBE与READY次序。票据值不要写入笔记或截图公开。
2. 在源码中标出：HTTP票据入口、WebSocket升级、CONNECT拦截、消息映射、传输清理各在哪里。
3. 阅读`NettyTransportIntegrationTest#blockedSendDoesNotHoldAnotherConnectionReadyAndItsOwnFramesStayOrdered`；先解释它如何控制阻塞点，再看超时与断言。
4. 定向入口选择`NettyTransportIntegrationTest`，先Preview再执行。这里使用真实Netty端口和协议帧，覆盖缺票据、重放、非法目的地址、来源/路径、撤销等，不只是mock一个handler。
5. 写一张异常表：握手失败、票据无效、认证超时、非法订阅、入队超限。每项写“发生在哪层、是否已有登录身份、关闭或错误结果、正常连接是否受影响”。

预期：能收READY后再发送；同连接顺序明确，另一连接不被业务阻塞完全拖住。若只有101没有READY，先查CONNECT票据、STOMP错误和订阅，不能直接宣布网络通所以后端正确。

<!-- tests-begin {"tests":"NettyTransportIntegrationTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "NettyTransportIntegrationTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "NettyTransportIntegrationTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

按协议层与线程层回答。

1. 101、CONNECTED、READY分别说明什么？
2. 一次性票据靠哪段SQL与事务避免双节点同时消费？
3. 同连接顺序与跨连接并行是否矛盾？正文为何仍按seq合并？
4. 使用虚拟线程是否就能无限增加连接和数据库并发？
5. 重连为何要申请新票据，不能复用已消费的旧值？

## 参考答案

1. 101只说明传输升级；CONNECTED说明STOMP连接；READY说明本项目订阅建立后的业务握手。
2. 一次性票据的核心是SQL锁与事务删除，格式校验不够。
3. 同连接序列化与跨连接并行可以同时成立；seq最终顺序不能只依赖网络到达顺序。
4. 虚拟线程不是数据库并发无限；I/O与工作分离也不等于完全没有资源竞争。
5. 每次重连重新申请票据；不能无限重用上一次已消费票据。

## 验收标准

- [ ] 建连图包含HTTP、WebSocket、STOMP、订阅、READY五层动作。
- [ ] 能定位实际处理线程、队列、字节上限和finally清理。
- [ ] 正确推演双连接阻塞及票据并发消费。
- [ ] 有真实Netty测试记录，知道它仍未覆盖公网代理和所有浏览器兼容。
- [ ] 能解释simple broker与RocketMQ职责区别。

## 面试表达

“Netty承接WebSocket并限制连接和队列，SQL业务在每连接工作线程上顺序处理；STOMP CONNECT通过一次性票据绑定服务端身份，订阅后以READY确认可发送。跨连接并行，客户端再按会话序号恢复顺序。”

下一轮：[第06轮：消息保存事务](D:/CodexWork/chat-system/docs/study/guided/round-06.md)。
