# 第11轮：系统忙起来，怎样拒绝和限制积压

前置：第05—10轮。建议3—5小时，重点。每一个“有界”都要说出限制什么、满了怎么办。

## 本轮目标

手算共享令牌桶，读懂Redis Lua；列出连接、入站、出站、发布和relay容量；解释CallerRuns及慢连接关闭的代价与恢复。

## 先补这几个概念

限流限制进入的业务速率，背压让上游承担下游变慢的代价，准入限制同时占用资源的连接数，超时限制单次等待。这几种机制不能互相代替。

容量单位要写清：条消息/秒、线程数、排队任务数、每连接帧数、每连接字节数、毫秒。500条连接不等于500条/秒；队列200也不等于可承受200用户。

Java线程池通常先核心线程，再队列，再扩到max，最后拒绝。本项目固定core=max并用有界队列，默认不会靠max无限长大。CallerRuns让提交线程亲自执行，减慢上游；它不是免费的额外线程。

## 源码带读

### 停靠点1：两个网关如何共享同一用户额度

<!-- source-begin {"file":"java/chat/UserSendLimiter.java","start":"    public void acquire(long userId)","lines":25} -->
[打开 UserSendLimiter.java 第 33 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/UserSendLimiter.java:33)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public void acquire(long userId) {
        if (!enabled) return;
        List<?> result;
        try (var client = redis.command()) {
            result = (List<?>) client.eval(SCRIPT, List.of(key(userId)),
                    List.of(Integer.toString(capacity), Integer.toString(rate)));
        } catch (RuntimeException error) {
            unavailable.increment();
            // Fail closed: separate local buckets would multiply the quota during Redis failures.
            throw new ChatException(HttpStatus.SERVICE_UNAVAILABLE, "RATE_LIMIT_UNAVAILABLE",
                    "发送额度服务暂时不可用，请稍后用原编号重试", 1000L);
        }
        if (((Number) result.getFirst()).longValue() == 0) {
            limited.increment();
            long wait = Math.max(1, ((Number) result.get(1)).longValue());
            throw new ChatException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED",
                    "发送过于频繁，请稍后用原编号重试", wait);
        }
        allowed.increment();
    }

    public static String key(long userId) { return "chujian:chat:send:v1:{" + userId + "}"; }
    public Map<String, Object> stats() {
        return Map.of("enabled", enabled, "capacity", capacity, "refillPerSecond", rate,
                "allowed", allowed.sum(), "limited", limited.sum(), "unavailable", unavailable.sum());
```
<!-- source-end -->

key按已认证userId生成，A/B用同一个Redis桶，不按连接或进程分桶。eval传capacity/rate，返回allowed与wait。Redis异常时拒绝新消息，避免临时退回本地桶使额度随节点数翻倍。

quota在ChatService幂等返回之后才调用：已保存重试不再扣额。新消息扣额后SQL失败不自动退款，因为Redis不参加SQL事务。

### 停靠点2：Lua每行算什么

<!-- source-begin {"file":"resources/routes/token-bucket.lua","start":"local clock = redis.call('TIME')","lines":19} -->
[打开 token-bucket.lua 第 2 行](D:/CodexWork/chat-system/backend/src/main/resources/routes/token-bucket.lua:2)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```lua
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local state = redis.call('HMGET', KEYS[1], 'tokens', 'at')
local tokens = tonumber(state[1]) or capacity
local at = tonumber(state[2]) or now
tokens = math.min(capacity, tokens + math.max(0, now - at) * rate / 1000)
local allowed = 0
local wait = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  wait = math.ceil((1 - tokens) * 1000 / rate)
end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'at', tostring(now))
redis.call('PEXPIRE', KEYS[1], math.ceil(capacity * 1000 / rate) + 1000)
return {allowed, wait}
```
<!-- source-end -->

TIME取Redis服务器时间，两网关不用各自时钟。读tokens/at，不存在时初始满桶；按经过毫秒补充rate/1000，最多capacity。足够1扣1，否则计算最早等多久；写新状态并设置TTL，避免闲置用户key永远堆积。

Lua让这段读改写不被其他Redis命令穿插。这里“原子”不表示脚本中任何错误都会撤销之前的写，更不表示与MySQL一起回滚。脚本短小，避免长时间阻塞Redis处理其他命令。

### 停靠点3：连接还没登录也占资源

<!-- source-begin {"file":"java/transport/NettyGatewayProperties.java","start":"public record NettyGatewayProperties(","lines":14} -->
[打开 NettyGatewayProperties.java 第 8 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyGatewayProperties.java:8)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
public record NettyGatewayProperties(
        @DefaultValue("true") boolean enabled,
        @DefaultValue("127.0.0.1") String host,
        @DefaultValue("8081") int port,
        @DefaultValue("65536") int maxMessageBytes,
        @DefaultValue("256") int inboundQueueFrames,
        @DefaultValue("262144") int queueBytes,
        @DefaultValue("10000") int handshakeTimeoutMs,
        @DefaultValue("10000") int writeTimeoutMs,
        @DefaultValue("65536") int socketSendBufferBytes,
        @DefaultValue("512") int maxConnections,
        @DefaultValue({"http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:4173"}) List<String> allowedOrigins) {
    public NettyGatewayProperties {
        if (host == null || port < 0 || port > 65535 || maxMessageBytes < 1024 || maxMessageBytes > 1024 * 1024
```
<!-- source-end -->

默认每节点512连接，包括未认证TCP；入站256帧、262144字节、单消息65536字节；握手/认证与写超时10000ms。准入Semaphore在channel创建时tryAcquire，关闭时release，不能只数已登录用户再准入。

帧数与字节是同时约束：许多小帧会先撞帧数，一条大帧可能先撞字节。超限关闭的是该连接，恢复后通过SQL补齐，不无限保留慢连接队列。

### 停靠点4：出站队列满了谁干活

<!-- source-begin {"file":"java/chat/BoundedChatExecutor.java","start":"    public BoundedChatExecutor(","lines":14} -->
[打开 BoundedChatExecutor.java 第 11 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/chat/BoundedChatExecutor.java:11)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public BoundedChatExecutor(MessageCapacityProperties capacity) {
        setCorePoolSize(capacity.outboundThreads());
        setMaxPoolSize(capacity.outboundThreads());
        setQueueCapacity(capacity.outboundQueueTasks());
        setThreadNamePrefix("chat-outbound-");
        setRejectedExecutionHandler((task, executor) -> {
            if (executor.isShutdown()) throw new RejectedExecutionException("Chat outbound executor is shutting down");
            callerRuns.incrementAndGet();
            // Publishers run on MQ/STOMP/heartbeat workers, never on Netty's I/O threads.
            task.run();
        });
    }

    public long callerRuns() { return callerRuns.get(); }
```
<!-- source-end -->

core/max都取outboundThreads，默认4；队列默认200。满时提交者执行task.run，callerRuns累计加一；关闭后抛拒绝，不静默丢任务。它可能占用MQ消费、STOMP或心跳工作线程，延长消费处理甚至重试风险；不能只说“永不丢所以没有副作用”。

它不在Netty I/O线程执行阻塞业务，依赖第05轮的线程分工。队列不满也不保证P99低，SQL和下游仍可能等。

### 停靠点5：业务正文之外的控制帧也有限制

<!-- source-begin {"file":"java/transport/WebSocketWriteGuard.java","start":"        int size = frame.content().readableBytes() + 14;","lines":20} -->
[打开 WebSocketWriteGuard.java 第 22 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/WebSocketWriteGuard.java:22)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
        int size = frame.content().readableBytes() + 14;
        if (frames >= 256 || size > maxBytes - bytes || !context.channel().isWritable()) {
            org.slf4j.LoggerFactory.getLogger(WebSocketWriteGuard.class).warn(
                    "CHAT_WRITE_LIMIT channel={} frames={} bytes={} incomingBytes={} writable={}",
                    context.channel().id().asShortText(), frames, bytes, size, context.channel().isWritable());
            ReferenceCountUtil.release(message);
            promise.tryFailure(new IOException("WebSocket pending writes exceeded limit"));
            context.close();
            return;
        }
        frames++;
        bytes += size;
        ChannelPromise tracked = promise.unvoid();
        tracked.addListener(future -> {
            frames--;
            bytes -= size;
        });
        context.write(message, tracked);
    }
}
```
<!-- source-end -->

WebSocketWriteGuard在编码前统计帧和估计字节，包括协议自动生成的Pong/Close。超限释放引用计数、令promise失败并关闭；成功写完成监听扣回计数。不能只保护应用sendMessage而漏掉控制帧。

同时看[NettyWebSocketSession.sendMessage](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/transport/NettyWebSocketSession.java)：应用发送也有pendingFrames/pendingBytes与isWritable检查；WriteTimeoutHandler覆盖未到队列上限却一直写不完的慢连接。

## 手算一遍

先用教学参数capacity=5、rate=2条/秒，t0满桶，瞬间发5次后tokens=0，第6次被拒，wait=500ms；100ms后只有0.2令牌，需要再等400ms；500ms后恢复1令牌。拒绝请求仍更新at和tokens，不会凭重复请求额外生出令牌。

当前默认capacity=200、rate=120/秒：空桶补1令牌约8.34ms，wait取ceil可返回9ms；长期每用户速率约120/秒、允许短时突发200。这个值是配置，不是行业所有聊天系统的通用限额。

列当前边界：

| 层 | 当前默认/部署 | 满了或失败 |
| --- | --- | --- |
| TCP准入 | 每节点512 | 关闭新channel |
| 每连接入站 | 256帧且256KiB | 关闭该连接 |
| 出站任务 | 4线程+200队列 | CallerRuns；关闭时拒绝 |
| Outbox发布 | 默认4，Compose12/节点，零排队 | 忙时不再预领 |
| relay | 512队列，4工作线程 | 丢提示并计数，后续补齐 |
| 每用户发送 | 桶200，补120/秒 | RATE_LIMITED；Redis故障拒新写 |

入站最多字节数乘连接数只是该层积压上界的粗估，不是总进程内存。对象、堆外缓冲、内核socket、线程栈和数据库池还需另外算。

## 动手练习

1. 亲手算“连续5次+100ms+400ms”令牌变化，每次写tokens/at/wait。
2. 定向运行`UserSendLimiterTest,MessageCapacityTest,NettyAdmissionTest,NettyTransportLimitsTest,NettySlowReaderTest`，先Preview。按需要分两次串行执行，避免多个测试入口并行。
3. 阅读UserSendLimiterTest：两个独立Redis客户端、并发请求、合计额度断言，证明共享桶没有分成两份。它使用真实Redis，不是只mock eval。
4. 阅读NettySlowReaderTest的EmbeddedChannel控制帧用例与真实TCP不读取用例，分别写覆盖范围。真实TCP用模拟业务handler验证传输隔离，不等于完整聊天全链。
5. 看metrics的outbound.queued/callerRuns、admissionRejected、rateLimit和gateway.dropped。记本次前后差值；不通过猛点浏览器制造不可控高负载。

预期：超限时有明确拒绝或单连接关闭，其他连接可继续。性能变差但无超限时，不要仅把队列调大；先看等待与执行阶段。

<!-- tests-begin {"tests":"UserSendLimiterTest,MessageCapacityTest,NettyAdmissionTest,NettyTransportLimitsTest,NettySlowReaderTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "UserSendLimiterTest,MessageCapacityTest,NettyAdmissionTest,NettyTransportLimitsTest,NettySlowReaderTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "UserSendLimiterTest,MessageCapacityTest,NettyAdmissionTest,NettyTransportLimitsTest,NettySlowReaderTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

每题注明资源与单位。

1. 用户跨A/B发送，桶按什么key共享？节点翻倍额度是否翻倍？
2. Lua原子是否包含MySQL回滚？SQL失败时令牌如何变化？
3. CallerRuns由谁执行，可能拖慢哪些上游工作？
4. 出站任务入队、网络写完、远端收到和设备ACK是否同一信号？
5. 队列调大为什么可能让P99更差？

## 参考答案

1. 限流按认证userId共享，增加节点不能把同用户额度乘倍。
2. Lua原子范围是Redis执行，不包SQL；扣额后SQL失败不会自动回滚令牌。
3. CallerRuns将压力返给提交线程，可能延长消费与心跳，不是无限扩容。
4. 出站任务入队成功不等于内核已写完，更不等于远端帧或ACK。
5. 更大队列可能增加尾延迟与内存，正确尺寸依赖负载和可接受等待。

## 验收标准

- [ ] 令牌手算正确，能说明时间来源与原子边界。
- [ ] 容量表写清单位、默认值、部署覆盖与满时行为。
- [ ] 能解释CallerRuns代价和控制帧保护。
- [ ] 有限流/传输测试证据，明确真实依赖与模拟部分。
- [ ] 不把有界、虚拟线程和更多队列说成性能无限。

## 面试表达

“共享Redis令牌桶限制每用户新写，幂等重试不重复扣额；各层限制连接、帧/字节、执行线程与积压。满载通过拒绝、CallerRuns或关闭慢连接控制资源，提示丢失依靠补齐恢复，并监控背压代价。”

下一轮：[第12轮：部署与排查](D:/CodexWork/chat-system/docs/study/guided/round-12.md)。
