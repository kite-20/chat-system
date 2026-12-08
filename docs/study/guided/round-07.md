# 第07轮：Outbox任务怎样被领取、重试和回收

前置：第06轮。建议3—5小时，重点。理解它需要同时看SQL状态和Worker代码。

## 本轮目标

画当前Outbox状态机；说明短事务与网络调用的位置；推演租约过期、旧Worker迟到、确认丢失与终态失败；理解空闲单探测和零积压发布池。

## 先补这几个概念

Outbox把“以后要发布的任务”与消息一起写入同一SQL事务，从而避免“消息保存后进程没来得及发通知就崩溃”的空窗。它仍可能重复发布，需要下游去重和补齐。

租约是有期限的任务持有权，进程消失后其他Worker可重新领取。token标识本次领取，防止旧Worker覆盖新状态；这里是随机UUID，并非单调递增的fencing编号，也不能撤回已经发往MQ的副作用。

`SKIP LOCKED`让任务竞争者跳过被别的事务锁住的行，适合队列领取；它不是通用一致快照查询。短事务领取后先提交，再做网络；不能拿着数据库行锁等待MQ。

## 源码带读

### 停靠点1：候选任务怎样挑

<!-- source-begin {"file":"java/outbox/OutboxMapper.java","start":"        SELECT * FROM outbox_events FORCE INDEX (idx_outbox_available)","lines":21} -->
[打开 OutboxMapper.java 第 12 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxMapper.java:12)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
        SELECT * FROM outbox_events FORCE INDEX (idx_outbox_available)
        WHERE status='PENDING' AND available_at<=CURRENT_TIMESTAMP(6) AND delivery_mode='ROCKETMQ'
        ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
        """)
    Event lockPending();

    @Select("""
        SELECT * FROM outbox_events FORCE INDEX (idx_outbox_lease)
        WHERE status='PROCESSING' AND lease_until<=CURRENT_TIMESTAMP(6) AND delivery_mode='ROCKETMQ'
        ORDER BY lease_until,id LIMIT 1 FOR UPDATE SKIP LOCKED
        """)
    Event lockExpired();

    default Event lockNext() {
        var expired = lockExpired();
        return expired == null ? lockPending() : expired;
    }

    @Update("""
        UPDATE outbox_events SET status='PROCESSING', attempts=attempts+1,
          lease_token=#{token}, lease_until=TIMESTAMPADD(MICROSECOND,#{micros},CURRENT_TIMESTAMP(6))
```
<!-- source-end -->

PENDING看available_at是否到期；PROCESSING看lease_until是否过期；都只处理ROCKETMQ模式。lockNext优先尝试过期任务，否则新任务。FOR UPDATE锁选中行，SKIP LOCKED允许别的Worker找其他行。显式索引与排序对应两种候选扫描。

### 停靠点2：领取事务做多少事

<!-- source-begin {"file":"java/outbox/OutboxQueue.java","start":"    public OutboxMapper.Event claim()","lines":9} -->
[打开 OutboxQueue.java 第 26 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxQueue.java:26)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public OutboxMapper.Event claim() {
        var event=events.lockNext();
        if(event==null) return null;
        if(event.attempts()>=maxAttempts) { events.exhausted(event.id());return null; }
        events.claim(event.id(),UUID.randomUUID().toString(),leaseMs*1000);
        return events.find(event.id());
    }
    public boolean owns(OutboxMapper.Event e) { return events.owns(e.id(),e.leaseToken()); }
    public boolean complete(OutboxMapper.Event e,String mqId) { return events.complete(e.id(),e.leaseToken(),mqId)==1; }
```
<!-- source-end -->

claim外有RC事务注解。取得任务后若已达maxAttempts，标FAILED；否则更新PROCESSING、attempts+1、新UUID租约以及期限，再查回完整事件。事务提交后才交给Worker。构造器默认5次、租约15秒；测试里可缩短，不能把测试350ms讲成生产默认值。

### 停靠点3：旧Worker为什么改不了新任务

<!-- source-begin {"file":"java/outbox/OutboxMapper.java","start":"        UPDATE outbox_events SET status='PUBLISHED'","lines":21} -->
[打开 OutboxMapper.java 第 48 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxMapper.java:48)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
        UPDATE outbox_events SET status='PUBLISHED', published_at=CURRENT_TIMESTAMP(6),
          last_mq_message_id=#{mqId}, lease_until=NULL, lease_token=NULL
        WHERE id=#{id} AND status='PROCESSING' AND lease_token=#{token}
          AND lease_until>CURRENT_TIMESTAMP(6)
        """)
    int complete(@Param("id") long id,@Param("token") String token,@Param("mqId") String mqId);

    @Update("""
        UPDATE outbox_events SET status=#{status}, last_error=#{error},
          available_at=TIMESTAMPADD(MICROSECOND,#{delayMicros},CURRENT_TIMESTAMP(6)),
          lease_until=NULL, lease_token=NULL
        WHERE id=#{id} AND status='PROCESSING' AND lease_token=#{token}
          AND lease_until>CURRENT_TIMESTAMP(6)
        """)
    int fail(@Param("id") long id,@Param("token") String token,@Param("status") String status,
             @Param("error") String error,@Param("delayMicros") long delayMicros);

    @Select("""
        SELECT COUNT(*)>0 FROM outbox_events WHERE id=#{id} AND status='PROCESSING'
          AND lease_token=#{token} AND lease_until>CURRENT_TIMESTAMP(6)
        """)
```
<!-- source-end -->

complete和fail的WHERE同时要求事件id、PROCESSING、匹配lease_token且未过期。受影响行数1才是本次更新成功；0意味着已过期、被别人领取或状态已改变。

Worker发布前owns检查只能减少已知过期任务；检查后到网络发送之间仍有时间窗口，不能证明旧Worker绝不发送。条件更新保护SQL状态，并不自动让MQ和MySQL变成一个事务。

### 停靠点4：失败时算多久再试

<!-- source-begin {"file":"java/outbox/OutboxQueue.java","start":"    public boolean fail(OutboxMapper.Event e,Exception cause)","lines":9} -->
[打开 OutboxQueue.java 第 42 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxQueue.java:42)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public boolean fail(OutboxMapper.Event e,Exception cause) {
        // 不把消息正文、凭证或驱动异常原文写进运维状态。
        String reason=cause instanceof OutboxFaults.InjectedFailure ? "LOCAL_INJECTED_FAILURE" :
            cause.getClass().getSimpleName()+": 投递调用失败；请按事件编号检查服务日志";
        long delay=Math.min(maxMs,baseMs*(1L<<Math.min(19,e.attempts()-1)));
        return events.fail(e.id(),e.leaseToken(),e.attempts()>=maxAttempts?"FAILED":"PENDING",reason,delay*1000)==1;
    }
}

```
<!-- source-end -->

delay=min(max,base×2^(attempts−1))，默认base1秒、max30秒，无随机抖动。未耗尽回PENDING，耗尽FAILED。记录脱敏错误分类，而非正文/凭据或驱动异常全文。

completeAudited将SEND_OK审计与条件完成更新放同一短事务；若条件更新返回false，仍可能保留“MQ确认过但Outbox未成功收尾”的审计，这有助排查。

### 停靠点5：为什么不是每25ms派一大堆线程查空库

<!-- source-begin {"file":"java/outbox/OutboxWorker.java","start":"        this.publishers=new ThreadPoolExecutor","lines":30} -->
[打开 OutboxWorker.java 第 37 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxWorker.java:37)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
        this.publishers=new ThreadPoolExecutor(parallelism,parallelism,0,TimeUnit.MILLISECONDS,
            new SynchronousQueue<>(),task->new Thread(task,"chat-outbox-publish-"+names.incrementAndGet()),
            new ThreadPoolExecutor.AbortPolicy());
    }
    @Scheduled(fixedDelayString="${app.outbox.poll-ms:25}",scheduler="outboxScheduler")
    public void poll() {
        if(!enabled || !probing.compareAndSet(false,true)) return;
        try { publishers.execute(this::probe); }
        catch(RejectedExecutionException busy) { probing.set(false); }
    }
    private void probe() {
        OutboxMapper.Event first;
        try { first=next(); }
        catch(Exception error) { log.warn("Outbox probe failed ({})",error.getClass().getSimpleName());return; }
        finally { probing.set(false); }
        if(first==null) { emptyProbes.increment();return; }
        // One idle probe is enough. Expand only after SQL confirms actual work exists.
        for(int i=1;i<publishers.getMaximumPoolSize();i++) {
            try { publishers.execute(this::drain); }
            catch(RejectedExecutionException busy) { break; }
        }
        try { dispatch(first); drain(); }
        catch(Exception error) { log.warn("Outbox polling failed ({})",error.getClass().getSimpleName()); }
    }
    private OutboxMapper.Event next() {
        long started=System.nanoTime();
        try {
            var event=queue.claim();
            if(event!=null) claimed.increment();
            return event;
```
<!-- source-end -->

线程池core=max、SynchronousQueue没有存储任务的内部积压，忙时提交被拒。poll先CAS取得探测资格；没有资格直接返回。probe的第一次next结束就在finally释放资格；**不是整个drain期间一直占着**。确认有真实任务后才尝试扩展drain。

向下读drain：有可用Worker才领取，每次最多20个，避免“先租一批，再排本地队列等网络”使租约在等待中白白过期。默认4个发布线程，当前Compose每节点12，上限16；默认与部署覆盖要分开说。

### 停靠点6：网络位于哪个事务外

<!-- source-begin {"file":"java/outbox/OutboxWorker.java","start":"    public void dispatch(OutboxMapper.Event event)","lines":26} -->
[打开 OutboxWorker.java 第 82 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxWorker.java:82)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public void dispatch(OutboxMapper.Event event) {
        long attempt=0;
        try {
            if(!queue.owns(event)) return;
            var message=chats.findMessage(event.messageId());
            if(message==null) throw new IllegalStateException("Outbox message missing");
            String fault=faults.mode(message);
            if("pause-before-publish".equals(fault)) { log.info("Outbox {} LOCAL_PAUSE_BEFORE_PUBLISH",event.id());return; }
            if("fail".equals(fault)) throw new OutboxFaults.InjectedFailure();
            attempt=audit.publication(event.id(),event.leaseToken());
            latency.dispatched(event.messageId());
            String mqId=transport.publish(event);
            log.debug("chat_stage=MQ_SEND_OK eventId={} messageId={} attempt={} mqMessageId={}",
                    event.id(),event.messageId(),event.attempts(),mqId);
            if("pause-after-publish".equals(fault)) {
                audit.publicationResult(attempt,"SEND_OK",mqId,null);
                log.info("Outbox {} LOCAL_PAUSE_AFTER_SEND_OK",event.id());return;
            }
            if(!queue.completeAudited(event,mqId,attempt)) log.info("Outbox {} stale publication update rejected",event.id());
        } catch(Exception cause) {
            if(attempt!=0)try {audit.publicationResult(attempt,"UNKNOWN",null,cause.getClass().getSimpleName());}catch(Exception ignored){}
            boolean updated=queue.fail(event,cause);
            log.warn("Outbox {} attempt {} failed ({}, fencedUpdate={})",event.id(),event.attempts(),cause.getClass().getSimpleName(),updated);
        }
    }
}
```
<!-- source-end -->

dispatch先owns、查消息、记发布尝试，再调用transport.publish；返回SEND_OK后completeAudited。它自身没有包住整段网络的事务注解。异常记录UNKNOWN并尝试fail；UNKNOWN表示确认不确定，不是证明Broker没有收到。

## 手算一遍

事件E第一次被W1领取，token=A，attempt=1，15秒过期。W1卡顿16秒；W2重领，token=B，attempt=2。

| 后续动作 | 结果 |
| --- | --- |
| W1 complete(A) | 0行，不能覆盖B |
| W1 fail(A) | 0行，不能将新任务退回PENDING |
| W2完成且B仍有效 | 1行，PUBLISHED |
| W1已在超时前发出但结果晚到 | 可能MQ已接收，重复窗口仍存在 |

默认失败退避第1—4次为1/2/4/8秒；第5次失败进入FAILED，虽也计算available_at，不会因此自动第6次领取。崩溃后没有机会执行fail，依赖lease_until和后续claim回收。

再画三段：领取短事务→网络发布→确认/失败短更新。指出每个可能崩溃的位置，预测消息行与事件行是否保留。

## 动手练习

1. 画`PENDING→PROCESSING→PUBLISHED`主线，补失败回PENDING、耗尽到FAILED、过期重领。COMPLETED单独标旧版本，别放进当前正常发布主线。
2. 完成四个崩溃窗口：领取前、领取后发送前、Broker收后回执前、SEND_OK后SQL收尾前。各写恢复依据与重复可能性。
3. 定向选择`OutboxIntegrationTest,OutboxDispatchCapacityTest`，先Preview后执行。优先读真实回滚、过期旧成功/失败被拒、忙时不额外领取、并发只一个探测这四类断言。
4. 将测试中350ms租约、40/80ms退避、3次上限和默认配置做对照，说明为何缩短实验时间不能修改真实语义。
5. 只读查看自己消息的Outbox状态。真实FAILED人工重放留第13轮，先读[cluster-outbox工具](D:/CodexWork/chat-system/scripts/cluster-outbox.mjs)，不要随手重放历史业务事件。

方法：OutboxIntegrationTest用真实SQL验证事务/租约，MQ transport为mock；容量测试用Mockito与CountDownLatch验证并发协议。它们不能代替真实Broker断电实验。

<!-- tests-begin {"tests":"OutboxIntegrationTest,OutboxDispatchCapacityTest"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "OutboxIntegrationTest,OutboxDispatchCapacityTest" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "OutboxIntegrationTest,OutboxDispatchCapacityTest"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

每题说一个崩溃/竞争反例。

1. 仅把发送放afterCommit，为何仍需要Outbox？
2. 为什么领取事务不能把网络发布一起包进去？
3. lease_token保护什么？为什么不能消除MQ重复副作用？
4. SynchronousQueue零容量与没有正在执行的任务有何区别？
5. 达到FAILED后是否自动无限重试？恢复需要什么？

## 参考答案

1. 只把广播放afterCommit，进程仍可能在提交后、广播前崩溃；Outbox把待办本身持久化。
2. 网络不能占着领取事务行锁，否则MQ慢会直接阻塞数据库队列竞争。
3. token保护条件更新；不能撤销MQ已发生副作用，所以依然按可重复投递设计。
4. SynchronousQueue零缓冲不等于没有执行中任务；上限是固定发布线程数。
5. FAILED需要显式处理/重放，本实现没有永远无限自动重试。

## 验收标准

- [ ] 状态图、退避与过期时序正确。
- [ ] 能逐项解释complete/fail的WHERE条件与0行意义。
- [ ] 能指出CAS释放点、发布池容量以及网络事务边界。
- [ ] 有真实SQL与mock并发测试记录，清楚两者范围。
- [ ] 不声称Outbox实现全链路exactly-once或MQ故障自动无限恢复。

## 面试表达

“消息和Outbox同事务，发布任务以短事务加SKIP LOCKED领取，再在事务外发MQ。租约token与期限限制旧Worker收尾，失败按有上限退避重试；仍可能重复发布，后续用消息标识去重与SQL补齐恢复。”

下一轮：[第08轮：RocketMQ确认](D:/CodexWork/chat-system/docs/study/guided/round-08.md)。
