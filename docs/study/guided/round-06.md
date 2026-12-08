# 第06轮：一条消息如何做到重试不重写

前置：第02、03、05轮。建议3—5小时，重点。本轮是整个可靠链路的起点。

## 本轮目标

跟完SEND→Controller→事务→SQL→Outbox→SAVED；能画出真实事务边界；解释同编号重试、载荷冲突、并发发送、回滚和限流顺序。

## 先补这几个概念

业务幂等指同一逻辑请求重复执行，业务数据不再增加。网络超时只表示客户端不知道结果，不能证明服务器没有保存，所以重试必须沿用原clientMessageId和原内容。

事务将本数据库中的多次写组合提交/回滚，但不会自动跨MySQL、Redis、MQ一起原子化。行锁使竞争同一行的事务等待；READ_COMMITTED本身不会替你把所有业务操作排成正确顺序。

Spring默认事务依赖代理：别的Bean调用代理上的方法，拦截器开始事务，目标执行后提交，再返回调用者。同对象内部调用不再次穿过外部代理。`@Transactional`不是一看到注解就每个调用独立开事务。

## 源码带读

### 停靠点1：入口没有直接广播正文

<!-- source-begin {"file":"java/chat/ChatSocketController.java","start":"    private void process(","lines":20} -->
[打开 ChatSocketController.java 第 45 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatSocketController.java:45)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    private void process(ChatDtos.SendMessageRequest request, Principal sender, String sessionId) {
        Long senderId = users.idForUsername(sender.getName());
        if (senderId == null) throw new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,
                "NOT_AUTHENTICATED", "请重新登录后发送消息");
        long conversationId;
        try { conversationId = Long.parseLong(request.conversationId()); }
        catch (RuntimeException exception) { throw new ChatException(org.springframework.http.HttpStatus.BAD_REQUEST,
                "INVALID_CONVERSATION", "会话编号无效"); }
        if(!(sender instanceof ChatSocketAuthorization.SocketUser socketUser))
            throw new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,"NOT_AUTHENTICATED","请重新登录");
        ChatService.StoredMessage saved = chats.sendAuthenticated(socketUser, conversationId, request);
        // 消息广播由持久Outbox负责；这里只返回事务已保存回执。
        reply(sender, sessionId, "/queue/receipts",
                new ChatDtos.SendReceipt(request.clientMessageId(), saved.message().id(), saved.message().seq(), "SAVED"));
    }

    private void reply(Principal sender, String sessionId, String destination, Object payload) {
        var headers = SimpMessageHeaderAccessor.create(SimpMessageType.MESSAGE);
        headers.setSessionId(sessionId);
        headers.setLeaveMutable(true);
```
<!-- source-end -->

sender是连接已绑定的Principal；会话id由字符串解析；必须是SocketUser。`chats.sendAuthenticated`完成保存后返回，随后session定向发送SAVED回执。正文由持久Outbox驱动，不能在SQL提交前先广播再希望数据库最终成功。

reply使用发起sessionId。Alice同账号另一设备应收正文，但不应把自己没有发起的请求回执当成当前发送结果。

### 停靠点2：第一把锁是有效登录

<!-- source-begin {"file":"java/chat/ChatService.java","start":"    public StoredMessage sendAuthenticated(","lines":8} -->
[打开 ChatService.java 第 28 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java:28)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public StoredMessage sendAuthenticated(ChatSocketAuthorization.SocketUser sender,long conversationId,ChatDtos.SendMessageRequest request) {
        // 与设备撤销串行化：撤销提交后，排队的旧连接发送不能再写消息。
        Long userId=sessions.lockActiveUser(sender.sessionHash());
        if(userId==null || userId!=sender.userId() || sessions.findUser(sender.sessionHash())==null)
            throw new ChatException(HttpStatus.UNAUTHORIZED,"SESSION_EXPIRED","登录已失效，请重新登录");
        return send(userId,conversationId,request);
    }

```
<!-- source-end -->

向上一行看RC事务注解。外部Controller经Spring代理调用它，先锁会话凭据，再确认仍有效。撤销若先提交，排队发送取得锁后就不能保存。

sendAuthenticated内部调用send，内部调用不单独经过代理；但已有外层事务仍覆盖后续SQL。测试或其他Bean直接调用send时，其自身事务注解才作为外部入口生效。

### 停靠点3：完整保存顺序

<!-- source-begin {"file":"java/chat/ChatService.java","start":"    public StoredMessage send(long senderId, long conversationId, ChatDtos.SendMessageRequest request)","lines":39} -->
[打开 ChatService.java 第 86 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatService.java:86)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public StoredMessage send(long senderId, long conversationId, ChatDtos.SendMessageRequest request) {
        if (request.clientMessageId() == null || !request.clientMessageId().matches("[0-9a-fA-F-]{36}") ||
                request.content() == null || request.content().isBlank() || request.content().length() > 2000) {
            throw new ChatException(HttpStatus.BAD_REQUEST, "INVALID_MESSAGE", "消息不能为空且最多 2000 个字符");
        }
        String payloadHash = payloadHash(conversationId, request.content());
        Long lastSeq = chats.lockLastSeq(conversationId);
        if (lastSeq == null) throw notFound();
        requireMember(senderId, conversationId);
        ChatMapper.MessageRow previous = chats.findByClientId(senderId, request.clientMessageId());
        if (previous != null) {
            if (previous.conversationId() != conversationId || !previous.payloadHash().equals(payloadHash)) {
                throw new ChatException(HttpStatus.CONFLICT, "CLIENT_MESSAGE_ID_CONFLICT", "消息重试内容与原请求不一致");
            }
            if (!chats.canRead(senderId, conversationId, previous.seq())) throw notFound();
            return new StoredMessage(view(previous), chats.findMemberIds(conversationId));
        }

        // A saved idempotent retry returns above without charging another token.
        limiter.acquire(senderId);
        long seq = lastSeq + 1;
        chats.updateLastSeq(conversationId, seq);
        try {
            chats.insertMessage(conversationId, seq, senderId, request.clientMessageId(), payloadHash, request.content());
        } catch (org.springframework.dao.DuplicateKeyException conflict) {
            // The conversation row serializes same-conversation retries. A cross-conversation
            // collision is fenced by the unique (sender_id, client_message_id) constraint.
            throw new ChatException(HttpStatus.CONFLICT, "CLIENT_MESSAGE_ID_CONFLICT", "消息编号已被另一条请求使用");
        }
        ChatMapper.MessageRow saved = chats.findMessage(chats.lastInsertedId());
        // 与消息使用同一个事务/连接。失败一起回滚，原编号重试走上面的既有消息分支。
        outbox.insert(saved.id());
        latency.saved(senderId, request.clientMessageId(), conversationId, seq, saved.id());
        return new StoredMessage(view(saved), chats.findMemberIds(conversationId));
    }

    private void requireMember(long userId, long conversationId) {
        if (!chats.isMember(conversationId, userId)) throw notFound();
    }
```
<!-- source-end -->

逐句标号，不要略过“return之前发生什么”：

1. 校验编号、非空内容和2000长度上限；计算会话与正文的payloadHash。
2. lockLastSeq锁会话行，确认存在，再检查当前成员。
3. 按发送者+clientMessageId查旧消息。存在且会话/摘要相同，再查当前可读范围，返回原记录；不同载荷报冲突。
4. 只有新请求才扣共享限流额度；已保存的幂等重试不再扣一次。
5. seq=lastSeq+1，更新会话位置，插消息。
6. 读取本连接刚插入的id与消息行，插Outbox，再返回。

注意当前消息编号格式检查是长度36且由十六进制/连字符构成，比严格分段UUID正则宽；不要面试时夸为完整UUID格式验证。实际客户端生成UUID。

latency.saved是诊断计时记录，不是数据库提交证明；真正成功取决于事务提交。若提交阶段失败，控制器不能因为走过这个方法就承诺SAVED。

### 停靠点4：Java同步为什么不够

<!-- source-begin {"file":"java/chat/ChatMapper.java","start":"    @Select(\"SELECT last_seq FROM conversations WHERE id=#{conversationId} FOR UPDATE\")","lines":8} -->
[打开 ChatMapper.java 第 77 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/ChatMapper.java:77)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    @Select("SELECT last_seq FROM conversations WHERE id=#{conversationId} FOR UPDATE")
    Long lockLastSeq(@Param("conversationId") long conversationId);

    @Select("SELECT last_seq FROM conversations WHERE id=#{conversationId}")
    Long lastSeq(@Param("conversationId") long conversationId);

    @Update("UPDATE conversations SET last_seq=#{seq} WHERE id=#{conversationId}")
    int updateLastSeq(@Param("conversationId") long conversationId, @Param("seq") long seq);
```
<!-- source-end -->

会话行锁放数据库，因此A/B两个进程也竞争同一会话位置。若只在一个Java对象上synchronized，另一个进程根本不受这把锁约束。唯一索引继续兜底：同会话seq唯一，发送者+客户端编号唯一。

findByClientId是普通查询，避免不必要JOIN锁扩大；同会话由会话锁串行，不同会话同时竞争同编号由唯一约束裁决，失败事务回滚seq更新。它不是一个脱离约束的“先查后写”方案。

### 停靠点5：测试如何证明没有重复

<!-- source-begin {"file":"test/chat/ChatIntegrationTest.java","start":"    void repeatedClientIdReturnsSameRowAndConflictingContentFails()","lines":13} -->
[打开 ChatIntegrationTest.java 第 92 行](D:/CodexWork/chat-system/backend/src/test/java/com/example/chat/chat/ChatIntegrationTest.java:92)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    void repeatedClientIdReturnsSameRowAndConflictingContentFails() {
        var request = message("只保存一次");
        var first = chats.send(alice, conversation, request);
        var retry = chats.send(alice, conversation, request);
        assertThat(retry.message().id()).isEqualTo(first.message().id());
        assertThatThrownBy(() -> chats.send(alice, conversation, new ChatDtos.SendMessageRequest(
                request.conversationId(), request.clientMessageId(), "篡改内容")))
                .isInstanceOfSatisfying(ChatException.class, error ->
                        assertThat(error.code()).isEqualTo("CLIENT_MESSAGE_ID_CONFLICT"));
        assertThat(chats.history(alice, conversation, null, 50).messages()).hasSize(1);
        assertThat(jdbc.queryForObject("SELECT last_seq FROM conversations WHERE id=?", Long.class, conversation)).isEqualTo(1);
    }

```
<!-- source-end -->

第一个断言比id；第二段改原请求正文并检查错误码；最后同时检查历史只有一条、last_seq仍为1。仅验证两次返回字符串相同不够，因为数据库可能已重复写。并发测试另看`concurrentRetriesStillWriteOneMessage`及跨会话竞争用例。

## 手算一遍

假设会话G last_seq=10，消息表无编号X。用两个线程列时间线：

```text
T1 锁G → 查X无 → 扣令牌 → 更新11 → 插消息M与事件E → 提交
T2 等G → 取得锁 → 查X有 → 内容相同 → 返回M → 不扣新令牌
```

最终消息1条、事件1条、last_seq=11。若T2带“改了的正文”，冲突且不产生12。

若T1在插Outbox时失败：同事务的消息插入与seq更新一起回滚，G仍10；原X重试可保存为11。Redis令牌不属于SQL事务，已扣额度不自动退还。若T1已经提交但回执断了，原X重试应返回原M，而不是新消息。

跨两个会话同时用X：可以分别取得不同会话锁，但唯一(sender,X)只允许一个写入；另一个事务回滚，不能给它保留一个假的last_seq增长。

## 动手练习

1. 在纸上画BEGIN框，装入有效登录锁、会话锁、成员检查、幂等、新额度、seq、message、outbox；将MQ和SAVED画在框外。注明Redis调用在代码事务执行期间，但不参加SQL回滚。
2. 完成五场景表：新发送、原文重试、改文冲突、同会话并发、跨会话同编号；各写消息数/事件数/seq/结果。
3. 定向入口运行`ChatIntegrationTest,ChatReplyRoutingTest`，先Preview；逐个把断言与上表对应。
4. 读[问题复盘](D:/CodexWork/chat-system/docs/case-studies.md)中跨会话死锁案例，回源码找当前普通幂等查询和RC事务；不回退代码重现历史故障。
5. 用200字解释“为什么保存成功并不等于设备已收到”，写出接下来第07—10轮负责的部分。

测试方法包括真实MySQL集成、并发请求与回执路由测试。它们不证明所有未来锁组合无死锁；出现新业务锁顺序时仍要重新推演。

<!-- tests-begin {"tests":"ChatIntegrationTest,ChatReplyRoutingTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "ChatIntegrationTest,ChatReplyRoutingTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "ChatIntegrationTest,ChatReplyRoutingTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

把答案放到BEGIN/COMMIT图中。

1. 保存结果未知时，重试应保留哪些字段？
2. 为什么幂等键是发送者+客户端编号，而非只按会话？
3. SAVED在什么时点发起，能否证明设备已收到？
4. sendAuthenticated内部调用send，事务为何仍覆盖SQL？
5. 原请求重试是否扣新额度？扣额度后SQL失败会退令牌吗？

## 参考答案

1. 重试保留原会话、原编号、原内容；更改内容应是新逻辑请求。
2. 幂等键不能只放conversationId，否则同一用户跨会话重用编号的约定变了。
3. 数据库事务提交在代理返回前；SAVED的含义是服务端持久保存，不是MQ确认、远端帧或已读。
4. 内部调用不自动新开代理事务，但不代表已有外层事务失效。
5. 有效幂等重试走早返回，不再扣额度；额度已经扣但SQL失败，不能声称跨库自动回滚。

## 验收标准

- [ ] 不看讲义，按真实顺序说出保存的关键步骤。
- [ ] 事务框和五场景预测正确，能指出SQL约束依据。
- [ ] 正确解释外部代理入口、同对象调用与提交时点。
- [ ] 有并发/幂等及回执测试证据，知道它们各自覆盖什么。
- [ ] 不把SAVED、计时埋点或数据库隔离级别扩大成全链路投递保证。

## 面试表达

“先锁有效登录与会话、重查成员，再按发送者和客户端编号幂等；新消息的seq更新、消息与Outbox同事务提交。原编号同载荷返回原消息，冲突拒绝。提交后向发起连接返回SAVED，实时投递单独异步完成。”

下一轮：[第07轮：Outbox与租约](D:/CodexWork/chat-system/docs/study/guided/round-07.md)。
