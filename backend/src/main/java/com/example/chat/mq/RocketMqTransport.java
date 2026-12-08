package com.example.chat.mq;

import com.example.chat.chat.ChatMapper;
import com.example.chat.outbox.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import java.util.List;
import org.apache.rocketmq.client.consumer.DefaultMQPushConsumer;
import org.apache.rocketmq.client.consumer.listener.*;
import org.apache.rocketmq.client.producer.*;
import org.apache.rocketmq.common.consumer.ConsumeFromWhere;
import org.apache.rocketmq.common.message.*;
import org.apache.rocketmq.remoting.protocol.heartbeat.MessageModel;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Shared CLUSTERING group; OutboxPublisher relays each consumed event to other live gateways. */
@Component
public class RocketMqTransport {
    private static final Logger log=LoggerFactory.getLogger(RocketMqTransport.class);
    private final boolean enabled;
    private final String nameserver,topic,group;
    private final int maxReconsume,delayLevel,consumeThreads;
    private final long consumeStartAt;
    private final ChatMapper chats;
    private final OutboxMapper events;
    private final OutboxPublisher publisher;
    private final OutboxFaults faults;
    private final MqAudit audit;
    private final ObjectMapper json;
    private final com.example.chat.chat.DeliveryLatencyRecorder latency;
    private final com.example.chat.health.PipelineTimings timings;
    private volatile DefaultMQProducer producer;
    private volatile DefaultMQPushConsumer consumer;
    private volatile boolean closed;

    public RocketMqTransport(@Value("${app.mq.enabled:true}") boolean enabled,
        @Value("${app.mq.nameserver:127.0.0.1:9876}") String nameserver,
        @Value("${app.mq.topic:ChujianMessagesV1}") String topic,
        @Value("${app.mq.consumer-group:ChujianLocalPushV1}") String group,
        @Value("${app.mq.max-reconsume:2}") int maxReconsume,
        @Value("${app.mq.retry-delay-level:1}") int delayLevel,
        @Value("${app.mq.consume-threads:4}") int consumeThreads,
        @Value("${app.mq.consumer-start-delay-ms:0}") long startDelay,
        ChatMapper chats,OutboxMapper events,OutboxPublisher publisher,OutboxFaults faults,MqAudit audit,ObjectMapper json,
        com.example.chat.chat.DeliveryLatencyRecorder latency, com.example.chat.health.PipelineTimings timings) {
        if(maxReconsume<1||maxReconsume>16||delayLevel<1||delayLevel>18||startDelay<0||startDelay>30000
                ||consumeThreads<1||consumeThreads>32)throw new IllegalArgumentException("Invalid MQ retry limits");
        this.consumeThreads=consumeThreads;
        this.consumeStartAt=System.nanoTime()+startDelay*1_000_000L;
        this.enabled=enabled;this.nameserver=nameserver;this.topic=topic;this.group=group;
        this.maxReconsume=maxReconsume;this.delayLevel=delayLevel;this.chats=chats;this.events=events;
        this.publisher=publisher;this.faults=faults;this.audit=audit;this.json=json;
        this.latency=latency;
        this.timings=timings;
    }
    // MQ故障不阻止HTTP/数据库启动；独立线程重试客户端初始化。
    @Scheduled(fixedDelay=3000,scheduler="mqScheduler")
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
        try {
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
                audit.consumptionResult(attempt,"PAUSED",null,"LOCAL_PAUSE_BEFORE_PUSH");
                awaitFaultCleared(message,fault);
            }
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
        while(!closed&&mode.equals(faults.mode(message)))Thread.sleep(100);
        if(closed)throw new InterruptedException("Shutdown during local fault");
    }
    @PreDestroy public synchronized void shutdown() {
        closed=true;if(consumer!=null)consumer.shutdown();if(producer!=null)producer.shutdown();
    }
    public record Envelope(int version,String eventId,String messageId) {}
}
