# 第09轮：消息由A消费，B上的设备怎样收到

前置：第03、05、08轮。建议3—5小时，重点。区分进程目录、本地连接、真实订阅与SQL权限四件事。

## 本轮目标

从MQ消费画到两个网关上的设备；解释Redis目录的可重建性质、进程隔离、提示丢失与补齐；看懂按实际订阅session投递的代码。

## 先补这几个概念

一个JVM中的Map和Spring用户订阅注册表只知道本进程连接。A不能拿自己的SimpUserRegistry直接向B的socket写数据。

Redis Pub/Sub是即时提示，断线时错过的通知不会自动持久回放。目录记录“哪些进程看起来还活着”，不是消息和权限的权威。TTL心跳减少陈旧目录，但不能保证没有网络分区或短暂竞态。

nodeId是逻辑名字，例如gateway-b；processInstance是本次进程启动的UUID。重启后nodeId可相同，process不同，防止旧进程通知被新进程误当成自己的任务。

本地用户已授权不等于该用户每个session都有效；最后出站时必须再按具体连接检查登录、成员和加入起点。

## 源码带读

### 停靠点1：其他网关从哪个目录找

<!-- source-begin {"file":"java/routes/CrossGatewayRelay.java","start":"    public void forward(ChatMapper.MessageRow message)","lines":29} -->
[打开 CrossGatewayRelay.java 第 110 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/CrossGatewayRelay.java:110)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public void forward(ChatMapper.MessageRow message) {
        if (!enabled) return;
        try (var client = redis.command()) {
            var keys = (List<?>) client.eval(RedisRouteStore.SELECT, List.of(INDEX), List.of());
            for (Object candidate : keys) {
                String candidateKey = candidate.toString();
                if (!candidateKey.startsWith(PREFIX + "process:")) continue;
                String value = client.get(candidateKey);
                if (value == null) continue;
                var target = json.readValue(value, Gateway.class);
                if (!valid(target) || !candidateKey.equals(PREFIX + "process:" + target.processInstance())
                        || target.processInstance().equals(process)) continue;
                var notice = new Notice(1, target.processInstance(), message.id(), message.conversationId(), message.seq());
                long subscribers = client.publish(channel(target.nodeId(), target.processInstance()), json.writeValueAsString(notice));
                sent.increment();
                if (subscribers == 0) noSubscriber.increment();
                log.debug("chat_stage=RELAY_SENT messageId={} conversationId={} seq={} sourceNode={} targetNode={} subscribers={}",
                        message.id(), message.conversationId(), message.seq(), node, target.nodeId(), subscribers);
            }
        } catch (Exception error) {
            failures.increment();
            // Request MQ redelivery. A prior local/remote push may repeat; clients deduplicate by ID/sequence.
            throw new IllegalStateException("Gateway notification unavailable", error);
        }
    }

    void accept(String body) {
        try {
            if (body.length() > 2048) { invalid.increment(); return; }
```
<!-- source-end -->

从活跃进程目录取候选key，核对前缀、descriptor、进程id，跳过自己。给每个其他存活进程发布Notice，仅含版本、目标进程和消息定位字段。当前实现是**向其他活跃网关扇出提示，再由当地筛用户**，不是按Redis用户路由精准选择唯一目标节点。

默认目录TTL6秒，按ttl/3心跳；详细续租在renew。publish返回订阅者数0会记noSubscriber，不等于正文已永久丢失；SQL还在。异常则抛回消费请求重投，但对已经推过的目标可能重复。

### 停靠点2：通知一来就直接信任吗

<!-- source-begin {"file":"java/routes/CrossGatewayRelay.java","start":"    void accept(String body)","lines":12} -->
[打开 CrossGatewayRelay.java 第 136 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/CrossGatewayRelay.java:136)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    void accept(String body) {
        try {
            if (body.length() > 2048) { invalid.increment(); return; }
            var notice = json.readValue(body, Notice.class);
            if (notice.version() != 1 || !process.equals(notice.targetProcess())
                    || notice.messageId() <= 0 || notice.conversationId() <= 0 || notice.seq() <= 0) {
                invalid.increment(); return;
            }
            if (!queue.offer(new Pending(notice, System.nanoTime()))) dropped.increment();
        } catch (Exception error) { invalid.increment(); }
    }

```
<!-- source-end -->

校验大小、版本、目标process以及正编号，再offer进有界队列。默认512任务，满则计dropped，不把远端队列满同步返回给原发布者。通知可以丢，所以可靠恢复不能依赖它永不丢。

<!-- source-begin {"file":"java/routes/CrossGatewayRelay.java","start":"                var pending = queue.take();","lines":19} -->
[打开 CrossGatewayRelay.java 第 151 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/CrossGatewayRelay.java:151)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
                var pending = queue.take();
                timings.record(com.example.chat.health.PipelineTimings.Stage.RELAY_QUEUE, pending.enqueuedNanos());
                var notice = pending.notice();
                long started = System.nanoTime();
                activeDeliveries.incrementAndGet();
                try {
                    var message = chats.findMessage(notice.messageId());
                    if (message == null || message.conversationId() != notice.conversationId() || message.seq() != notice.seq()) {
                        invalid.increment(); continue;
                    }
                    local.publish(message);
                    received.increment();
                    log.debug("chat_stage=RELAY_HANDLED messageId={} conversationId={} seq={} node={}",
                            message.id(), message.conversationId(), message.seq(), node);
                } finally {
                    activeDeliveries.decrementAndGet();
                    timings.record(com.example.chat.health.PipelineTimings.Stage.RELAY_DELIVER, started);
                }
            } catch (InterruptedException error) { Thread.currentThread().interrupt(); return; }
```
<!-- source-end -->

固定数量worker取队列，按messageId读SQL并核对会话与seq，再local.publish。默认4个虚拟worker不是无限并发。收到伪造Notice不能凭它绕开数据库映射和当前权限。

### 停靠点3：本地先缩小到哪些用户

<!-- source-begin {"file":"java/chat/ChatSocketAuthorization.java","start":"    public java.util.Set<String> authorizedOnlineUsers(","lines":19} -->
[打开 ChatSocketAuthorization.java 第 35 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java:35)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public java.util.Set<String> authorizedOnlineUsers(long conversationId,long seq) {
        var result=new java.util.HashSet<String>();
        for(long member:chats.findMemberIds(conversationId)) {
            var candidates=connectionsByUser.get(member);
            if(candidates==null) continue;
            for(String id:candidates) {
                var user=connections.get(id);
                var transport=transports.get(id);
                if(user==null||user.userId()!=member||transport==null||!transport.isOpen()) continue;
                // SQL remains authoritative; the local index only narrows the connection search.
                if(sessions.canDeliver(user.sessionHash(),user.userId(),conversationId,seq)) {
                    result.add(user.username());
                    break;
                }
            }
        }
        return result;
    }
    private void removeConnection(String id) {
```
<!-- source-end -->

从会话当前成员开始，用connectionsByUser找本进程候选，确认transport仍开且session当前可投递，才加入用户名结果。Map是检索加速，SQL的canDeliver仍核对登录/设备/群状态/加入起点，不能把本地索引直接当授权缓存。

### 停靠点4：用户有500连接，是否都应收到正文

<!-- source-begin {"file":"java/outbox/LocalMessageDelivery.java","start":"            for (String username : users)","lines":20} -->
[打开 LocalMessageDelivery.java 第 40 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/LocalMessageDelivery.java:40)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
            for (String username : users) {
                var user = registry.getUser(username);
                if (user == null) continue;
                for (var session : user.getSessions()) {
                    if (session.getSubscriptions().stream().noneMatch(subscription ->
                            "/user/queue/messages".equals(subscription.getDestination()))) {
                        skippedSessions.increment();
                        continue;
                    }
                    var headers = SimpMessageHeaderAccessor.create(SimpMessageType.MESSAGE);
                    headers.setSessionId(session.getId());
                    headers.setLeaveMutable(true);
                    // Explicit session routing avoids falling back to every user session if one closes.
                    messaging.convertAndSendToUser(session.getId(), "/queue/messages", payload, headers.getMessageHeaders());
                    targetedSessions.increment();
                }
            }
        } finally { timings.record(com.example.chat.health.PipelineTimings.Stage.LOCAL_ENQUEUE, started); }
        log.debug("chat_stage=LOCAL_ENQUEUED messageId={} conversationId={} seq={} authorizedUsers={}",
                message.id(), message.conversationId(), message.seq(), users.size());
```
<!-- source-end -->

从真实SimpUserRegistry取session，过滤未订阅`/user/queue/messages`的连接，再显式按sessionId路由。这避免把仅做发送或空闲连接也加入无意义广播；session关闭时也避免回落到全用户所有连接。

targetedSessions记尝试投递的目标，不是浏览器实际收帧数。外层return users.size()也是授权候选用户数，不是设备数。

### 停靠点5：排队之后权限变化怎么办

<!-- source-begin {"file":"java/chat/ChatSocketAuthorization.java","start":"    public Message<?> outbound(","lines":23} -->
[打开 ChatSocketAuthorization.java 第 151 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketAuthorization.java:151)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public Message<?> outbound(Message<?> message, MessageChannel channel) {
        var headers = org.springframework.messaging.simp.SimpMessageHeaderAccessor.wrap(message);
        if (headers.getMessageType() != org.springframework.messaging.simp.SimpMessageType.MESSAGE) return message;
        SocketUser user = connections.get(headers.getSessionId());
        if (user == null) return null;
        try {
            String destination=headers.getDestination();
            // 每人仍只订阅自己的队列；实际投递时再检查群状态、当前成员和本次加入起点。
            if(destination!=null && (destination.startsWith("/queue/messages") || destination.startsWith("/queue/receipts"))) {
                var payload=message.getPayload();
                var body=payload instanceof byte[] bytes ? json.readTree(bytes) : json.valueToTree(payload);
                if(destination.startsWith("/queue/messages")) {
                    if(!sessions.canDeliver(user.sessionHash(),user.userId(),
                            Long.parseLong(body.path("conversationId").asText()),Long.parseLong(body.path("seq").asText()))) return null;
                } else if(!sessions.canDeliverMessage(user.sessionHash(),user.userId(),Long.parseLong(body.path("messageId").asText()))) return null;
            } else requireActive(user);
            return message;
        }
        catch (Exception exception) { return null; }
    }

    private void requireActive(SocketUser user) {
        var account = sessions.findUser(user.sessionHash());
```
<!-- source-end -->

每条出站message按session找SocketUser；正文用会话+seq复核，回执按messageId复核，其他消息检查登录。权限不符返回null阻止处理。ChatWebSocketConfig在入出站入队前/实际处理前配置这些检查，避免只用排队时的旧权限。

另读[ConnectionRegistry](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/routes/ConnectionRegistry.java)：它维护连接描述与可重建Redis索引，包含缺失候选的本地补充。但当前主投递链不要画成“relay用该连接索引精准选用户节点”；请以forward和LocalMessageDelivery实际调用为准。

## 手算一遍

Alice有A1（A上，订阅正文）、A2（A上，仅发消息）、B1（B上，订阅正文）、B2（B上，已撤销）。

MQ事件被A消费：

1. A本地找到Alice候选，A1有订阅，A2跳过。
2. A向B进程发Notice，B读取SQL；B1有订阅且有效，B2即使残留注册也会被出站校验拒绝。
3. 如果B队列满丢Notice，B1本次可能没有实时帧；后续按seq补齐。不能把补齐到达计成实时帧。
4. B重启为process P2，收到目标P1的旧Notice时拒绝，不因node仍叫B就接受。

再推演A本地推完后Redis断开：消费重试可能让A1再收到M；前端按消息id合并，不能因此又插一条业务消息。

## 动手练习

1. 画MQ消费者→local与relay两分支，再展开B的accept→queue→SQL→local→出站检查。
2. 画两套目录键：gateway进程目录与connection描述索引，写出各自TTL/所有者/用途；不必把Redis所有key值抄出。
3. 定向入口选择`LocalMessageDeliveryTest,ChatSocketRecipientTest,CrossGatewayRelayTest,ConnectionRegistryFallbackTest`，先Preview后执行。逐个检查哪些依赖mock、哪些用实际SQL/Redis，不把所有测试统称网络端到端。
4. 对未订阅、已撤销、被移除、重入群旧消息、旧process各写预期拒绝点；找对应断言。
5. 完整环境运行过test:cluster后，在报告中查跨节点与多端结果；用metrics观察targetedSessions、skippedUnsubscribedSessions、dropped/noSubscriber的含义。

如果计数很大，先区分累计值与本次增量。不要用targetedSessions代替本次接收设备准确数量。

<!-- tests-begin {"tests":"LocalMessageDeliveryTest,ChatSocketRecipientTest,CrossGatewayRelayTest,ConnectionRegistryFallbackTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "LocalMessageDeliveryTest,ChatSocketRecipientTest,CrossGatewayRelayTest,ConnectionRegistryFallbackTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "LocalMessageDeliveryTest,ChatSocketRecipientTest,CrossGatewayRelayTest,ConnectionRegistryFallbackTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

用A/B与四个设备的例子回答。

1. 为什么不能只用A的本地SimpUserRegistry向B连接发消息？
2. Redis目录与提示丢失后，事实与恢复依据在哪里？
3. 为什么筛出用户名后还要查实际session订阅与出站权限？
4. B队列满丢提示时，A一定得到异常并通过MQ重试吗？
5. 当前向其他活跃网关扇出的设计，节点变多时有什么成本？

## 参考答案

1. A的本地broker不能直接知道B的session，所以需要跨进程提示。
2. Redis目录/提示失效不应授予权限，也不应抹掉SQL历史；后续恢复靠序号查询。
3. 只筛用户名会把无订阅或失效session混进目标，实际投递要按具体session筛选并复核。
4. dropped是远端本地提示队列丢弃，原发布方不一定得到异常；不能声称MQ重试覆盖所有这种丢失。
5. 该扇出设计适合同机小规模网关演示；更多节点时通知量随网关数增加，不能据此声称已验证大规模路由。

## 验收标准

- [ ] 图中明确MQ单次消费、其他进程扇出、本地session筛选与SQL权限。
- [ ] 能解释进程id、用户id、设备id、sessionId各在哪一层。
- [ ] 五种拒绝/丢提示反例预测正确。
- [ ] 有测试/报告记录，指标单位无混用。
- [ ] 不夸大Pub/Sub持久性、targetedSessions或当前路由精度。

## 面试表达

“同消费组分摊事件，消费节点本地投递并向其他存活进程发送轻量通知；目标节点回SQL核对，再按真实订阅session发送，并在出站时复查权限。Redis提示允许丢失，客户端用序号补齐。”

下一轮：[第10轮：前端恢复与ACK](D:/CodexWork/chat-system/docs/study/guided/round-10.md)。
