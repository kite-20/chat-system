# 第08轮：MQ发布成功，到底成功到了哪一步

前置：第07轮。建议2—4小时，重点。读懂确认边界比背“削峰解耦”更重要。

## 本轮目标

追踪MQ事件体、生产确认、消费重试与审计；区分六种结果；解释同一事件可能多次投递，以及为什么消费不用等待Outbox先标PUBLISHED。

## 先补这几个概念

生产者把事件交Broker；Broker存储并向消费组分配；消费者处理后返回结果。共享CLUSTERING消费组用于分摊工作，不是每个网关自动各消费一份相同事件。这里使用RocketMQ5.3.2的Remoting客户端，别把其他SDK的API抄成项目实现。

消息重复可以来自确认丢失、处理后未确认或重试。业务幂等与客户端合并减少重复产生的效果；不能只因为一次正常演示没重复，就宣称全链路exactly-once。

审计记录是代码写入数据库的观察，不等于观察到了所有外部事实。例如RETURN_SUCCESS是记录即将返回成功，不是读取Broker的最终offset证明。

## 源码带读

### 停靠点1：两个节点怎样连接MQ

<!-- source-begin {"file":"java/mq/RocketMqTransport.java","start":"    public synchronized void connect()","lines":21} -->
[打开 RocketMqTransport.java 第 61 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java:61)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public synchronized void connect() {
        if(!enabled||closed)return;
        if(producer==null) {
            var p=new DefaultMQProducer(group+"Producer");p.setNamesrvAddr(nameserver);
            p.setInstanceName("chujian-publisher-"+java.util.UUID.randomUUID());p.setSendMsgTimeout(2500);
            p.setRetryTimesWhenSendFailed(0);p.setRetryAnotherBrokerWhenNotStoreOK(false);
            try { p.start();producer=p; }catch(Exception e){p.shutdown();log.warn("MQ producer initialization: {}",e.getClass().getSimpleName());}
        }
        if(consumer==null&&System.nanoTime()>=consumeStartAt) {
            var c=new DefaultMQPushConsumer(group);c.setNamesrvAddr(nameserver);c.setInstanceName("chujian-consumer-"+java.util.UUID.randomUUID());
            c.setMessageModel(MessageModel.CLUSTERING);c.setConsumeFromWhere(ConsumeFromWhere.CONSUME_FROM_FIRST_OFFSET);
            c.setConsumeThreadMin(consumeThreads);c.setConsumeThreadMax(consumeThreads);c.setConsumeMessageBatchMaxSize(1);
            c.setMaxReconsumeTimes(maxReconsume);c.setPersistConsumerOffsetInterval(1000);
            c.registerMessageListener((MessageListenerConcurrently)this::consume);
            try {c.subscribe(topic,"*");c.start();consumer=c;log.info("MQ consumer ready: {} / {}",group,topic);}
            catch(Exception e){c.shutdown();log.warn("MQ consumer initialization: {}",e.getClass().getSimpleName());}
        }
    }
    public String publish(OutboxMapper.Event event) throws Exception {
        var p=producer;if(p==null)throw new IllegalStateException("MQ producer not ready");
        byte[] body=json.writeValueAsBytes(new Envelope(1,Long.toString(event.id()),Long.toString(event.messageId())));
```
<!-- source-end -->

定时connect在独立调度器重试初始化；MQ不可用不阻止HTTP/数据库应用完全启动。producer与consumer是volatile字段，初始化方法synchronized避免同实例重复创建；这两种Java机制都不能替代Broker层确认。

生产者关闭SDK发送失败重试，把发布重试主要交Outbox管理；同步发送超时2500ms。消费者采用CLUSTERING、固定消费线程、单条批次并注册并发监听器。CONSUME_FROM_FIRST_OFFSET影响无已有消费进度等场景，并不意味着每次重启都从头重放。

### 停靠点2：事件体为什么不放正文

<!-- source-begin {"file":"java/mq/RocketMqTransport.java","start":"    public String publish(OutboxMapper.Event event)","lines":17} -->
[打开 RocketMqTransport.java 第 79 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java:79)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public String publish(OutboxMapper.Event event) throws Exception {
        var p=producer;if(p==null)throw new IllegalStateException("MQ producer not ready");
        byte[] body=json.writeValueAsBytes(new Envelope(1,Long.toString(event.id()),Long.toString(event.messageId())));
        var message=new Message(topic,"MESSAGE_SAVED","outbox:"+event.id(),body);
        message.setWaitStoreMsgOK(true);
        long started=System.nanoTime();
        SendResult result;
        try { result=p.send(message); }
        finally { timings.record(com.example.chat.health.PipelineTimings.Stage.MQ_PUBLISH,started); }
        if(result==null||result.getSendStatus()!=SendStatus.SEND_OK)
            throw new IllegalStateException("MQ confirmation is not SEND_OK");
        return result.getMsgId();
    }
    public boolean ready() { return producer != null && consumer != null; }
    private ConsumeConcurrentlyStatus consume(List<MessageExt> batch,ConsumeConcurrentlyContext context) {
        long receivedNanos=System.nanoTime();
        var received=batch.getFirst();long attempt=0;
```
<!-- source-end -->

Envelope只有version、eventId、messageId；topic/tag/key帮助路由和定位，但业务映射仍回SQL核对。正文从权威消息表读取，避免把MQ副本当独立事实。

p.send是同步网络调用，返回值必须SEND_OK，否则抛异常交Outbox处理。`setWaitStoreMsgOK(true)`配合当前Broker的同步刷盘配置表达对存储确认的要求；不能由此推出多副本容灾或设备送达。

<!-- source-begin {"file":"deploy/cluster/broker.conf","start":"flushDiskType = SYNC_FLUSH","lines":2} -->
[打开 broker.conf 第 13 行](D:/CodexWork/chat-system/deploy/cluster/broker.conf:13)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```nginx
flushDiskType = SYNC_FLUSH
brokerRole = ASYNC_MASTER
```
<!-- source-end -->

Compose中只有一个Broker，ASYNC_MASTER名称不代表实际部署了从节点。说明可靠性时必须带上单Broker和当前配置边界。

### 停靠点3：消费先验证哪几个事实

<!-- source-begin {"file":"java/mq/RocketMqTransport.java","start":"            var body=json.readValue(received.getBody(),Envelope.class);","lines":13} -->
[打开 RocketMqTransport.java 第 97 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java:97)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
            var body=json.readValue(received.getBody(),Envelope.class);
            if(body.version()!=1)throw new IllegalArgumentException("Unsupported event version");
            var event=events.find(Long.parseLong(body.eventId()));
            // 测试清理后可能有旧MQ副本；真实数据以MySQL为准，未知/不匹配事件绝不推送。
            if(event==null)return ConsumeConcurrentlyStatus.CONSUME_SUCCESS;
            if(event.messageId()!=Long.parseLong(body.messageId())||!"ROCKETMQ".equals(event.deliveryMode()))
                throw new IllegalArgumentException("MQ event mapping mismatch");
            var message=chats.findMessage(event.messageId());if(message==null)throw new IllegalStateException("Message missing");
            latency.consumed(message.id(),receivedNanos);
            attempt=audit.consumption(event.id(),received.getMsgId(),group,received.getReconsumeTimes());
            String fault=faults.mode(message);
            if("consume-fail".equals(fault))throw new OutboxFaults.InjectedFailure();
            if("pause-before-consume".equals(fault)) {
```
<!-- source-end -->

先验version，再按eventId查SQL，核对messageId和ROCKETMQ模式，再查消息。未知事件直接成功跳过，不拿不可信通知去推送。事件不匹配则异常请求重投，审计保留问题。

代码没有要求event.status已经PUBLISHED。这是有意的：Broker可能接收后很快投给消费者，而生产Worker还没来得及把Outbox更新PUBLISHED。SQL中的消息和事件已在发送事务提交，是消费的事实依据。

### 停靠点4：本地推送和跨节点通知是一个消费动作

<!-- source-begin {"file":"java/outbox/OutboxPublisher.java","start":"    public int publish(ChatMapper.MessageRow message)","lines":6} -->
[打开 OutboxPublisher.java 第 15 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/outbox/OutboxPublisher.java:15)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
    public int publish(ChatMapper.MessageRow message) {
        int users = local.publish(message);
        relay.forward(message);
        return users;
    }
}
```
<!-- source-end -->

先local，再relay。假如本地已经排入出站队列，relay抛异常，消费者会请求重投；下一次本地可能重复。返回的users是本地授权候选用户数，不能写成所有设备送达数。

<!-- source-begin {"file":"java/mq/RocketMqTransport.java","start":"            int users=publisher.publish(message);","lines":19} -->
[打开 RocketMqTransport.java 第 113 行](D:/CodexWork/chat-system/backend/src/main/java/com/example/chat/mq/RocketMqTransport.java:113)。以下为当前源码原文节选；看不全的方法请在源文件继续读，摘录不作为独立可编译代码。

```java
            int users=publisher.publish(message);
            if("pause-after-consume-push".equals(fault)) {
                audit.consumptionResult(attempt,"PUSHED_UNACKED",users,"LOCAL_PAUSE_AFTER_PUSH");
                awaitFaultCleared(message,fault);
            }
            // 仅记录“即将返回消费成功”；Broker的offset/重投才是消费确认的证据。
            audit.consumptionResult(attempt,"RETURN_SUCCESS",users,null);
            return ConsumeConcurrentlyStatus.CONSUME_SUCCESS;
        }catch(Exception cause) {
            if(attempt!=0)try {audit.consumptionResult(attempt,"RETRY_REQUESTED",null,cause instanceof OutboxFaults.InjectedFailure?"LOCAL_INJECTED_FAILURE":cause.getClass().getSimpleName());}catch(Exception ignored){}
            log.warn("MQ consume failed: id={}, reconsume={}, type={}",received.getMsgId(),received.getReconsumeTimes(),cause.getClass().getSimpleName());
            context.setDelayLevelWhenNextConsume(delayLevel);
            return ConsumeConcurrentlyStatus.RECONSUME_LATER;
        }finally {
            timings.record(com.example.chat.health.PipelineTimings.Stage.MQ_CONSUME,receivedNanos);
        }
    }
    private void awaitFaultCleared(ChatMapper.MessageRow message,String mode) throws InterruptedException {
        // 仅显式本机定向注入使用；等待允许真实终止进程，默认路径从不等待。
```
<!-- source-end -->

正常写RETURN_SUCCESS并返回CONSUME_SUCCESS；异常写RETRY_REQUESTED、设置延迟级别、返回RECONSUME_LATER。测试注入pause路径用于制造真实崩溃窗口，默认正常路径不等待这些人工故障。

## 手算一遍

E对应消息M，生产Worker顺序是send→SEND_OK→更新Outbox。假设Broker在send之后立刻投递：

```text
生产W： send(E) ───── 收到SEND_OK ─── complete(PUBLISHED)
消费C：      读取E和M → 本地+跨节点 → 返回成功
```

消费读到PROCESSING并不表示消息没提交。如果硬要求PUBLISHED，就把正常竞态误当成错误。

再把六个确认填清楚：

| 信号 | 证明范围 | 不证明 |
| --- | --- | --- |
| SAVED | SQL保存事务已成功返回 | MQ发布与设备到达 |
| SEND_OK | 当前发布获得Broker对应成功确认 | 消费已完成 |
| PUBLISHED | Outbox成功记录MQ发布确认 | 每个用户在线/收到 |
| RETURN_SUCCESS | 消费代码即将返回成功的审计 | Broker最终offset与远端到达 |
| WebSocket正文帧 | 这个接收端得到帧 | IndexedDB提交/人已读 |
| 设备ACK | 按本协议确认已发放批次的设备进度 | 用户阅读、对恶意客户端磁盘的远程证明 |

若本地送出、relay失败：SQL仍一条M，MQ消费可能多次，浏览器按id合并；不能通过“见过eventId就不再处理任何目标”轻易跳过所有后续投递，否则失败目标可能永远不补。

## 动手练习

1. 从OutboxWorker.dispatch走到publish，再从consume走到OutboxPublisher，写两个方向的调用图。
2. 用上表解释“PUBLISHED但Bob没看到消息”的三种原因：离线、跨节点通知失败/丢失、前端状态/缓存处理失败。
3. 定向读/跑`OutboxIntegrationTest#confirmedPublicationDoesNotPretendConsumptionOrDeviceAck`与`unknownPublicationConfirmationRetainsPendingAndAuditWithoutMarkingPublished`，先Preview。这两项MQ为mock，只证明应用对返回/异常的处理。
4. 完整环境已经启动后，按[命令手册第5节](D:/CodexWork/chat-system/docs/study/commands.md)运行`npm.cmd run test:cluster`。它使用真实双网关与依赖，和mock测试形成不同证据。
5. 用自己messageId执行`node scripts/diagnose.mjs trace 你的编号`，观察消息→Outbox→发布/消费尝试。遇到没有审计，先确认事件是否仍PENDING或消息属于旧阶段。

不在本轮随意重置消费offset或删除Topic。真实故障与人工重放放第13轮。

<!-- tests-begin {"tests":"OutboxIntegrationTest#confirmedPublicationDoesNotPretendConsumptionOrDeviceAck,OutboxIntegrationTest#unknownPublicationConfirmationRetainsPendingAndAuditWithoutMarkingPublished"} -->
### 本轮定向测试命令

先预览，再实际执行；两个命令按顺序分别运行。Preview不会启动服务或执行测试，实际命令会使用隔离测试库并留下报告。范围与断言按上文解释。

```powershell
Set-Location 'D:\CodexWork\chat-system'
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "OutboxIntegrationTest#confirmedPublicationDoesNotPretendConsumptionOrDeviceAck,OutboxIntegrationTest#unknownPublicationConfirmationRetainsPendingAndAuditWithoutMarkingPublished" -Preview
```

预览路径与选择正确后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\study\tools\run-focused-tests.ps1 -Tests "OutboxIntegrationTest#confirmedPublicationDoesNotPretendConsumptionOrDeviceAck,OutboxIntegrationTest#unknownPublicationConfirmationRetainsPendingAndAuditWithoutMarkingPublished"
```

本次结果查看命令最后打印的Evidence目录，读取其中run.json与Surefire报告。没有实际运行成功时，在进度中写“待实操”。
<!-- tests-end -->

## 闭卷检查

必须准确区分确认边界。

1. CLUSTERING是否让每个网关都收到同一事件副本？
2. 发布审计UNKNOWN是否说明Broker一定未收到？
3. 消费读到Outbox仍PROCESSING，为什么可以处理？
4. SEND_OK是否证明副本容灾或所有设备送达？
5. 请逐一解释SAVED、SEND_OK、PUBLISHED、RETURN_SUCCESS、帧、设备ACK。

## 参考答案

1. 同消费组分摊事件，所以本项目另有跨网关relay；不能把集群消费说成每节点广播。
2. UNKNOWN不等于未发布，只代表调用无法确定结果，重试可能产生重复。
3. SQL提交在MQ之前，消费无需等Outbox收尾；核对数据库映射比信任事件体重要。
4. SEND_OK在单Broker配置下不能证明存在副本或自动故障切换。
5. 六种确认不能互换，消费日志尤其不能冒充设备持久化ACK。

## 验收标准

- [ ] 生产与消费调用链都能从源码走通。
- [ ] 六种确认表能闭卷填写，关键边界无错误。
- [ ] 能解释消费早于PUBLISHED和relay失败后的重复。
- [ ] 区分mock返回测试与真实集群测试，有自己的证据。
- [ ] MQ部署能力表述包含单Broker边界。

## 面试表达

“Outbox同步发布轻量事件，收到SEND_OK才记录PUBLISHED。消费者回SQL校验映射，再做本地推送和跨网关通知；确认丢失或部分推送失败仍可能重投，客户端按消息标识去重并通过SQL补齐。设备ACK是后续独立协议。”

下一轮：[第09轮：跨网关路由](D:/CodexWork/chat-system/docs/study/guided/round-09.md)。
