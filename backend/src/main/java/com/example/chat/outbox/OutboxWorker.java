package com.example.chat.outbox;

import com.example.chat.chat.ChatMapper;
import jakarta.annotation.PreDestroy;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.LongAdder;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class OutboxWorker {
    private static final Logger log=LoggerFactory.getLogger(OutboxWorker.class);
    private final OutboxQueue queue;
    private final ChatMapper chats;
    private final com.example.chat.mq.RocketMqTransport transport;
    private final com.example.chat.mq.MqAudit audit;
    private final OutboxFaults faults;
    private final boolean enabled;
    private final ThreadPoolExecutor publishers;
    private final com.example.chat.chat.DeliveryLatencyRecorder latency;
    private final com.example.chat.health.PipelineTimings timings;
    private final AtomicBoolean probing = new AtomicBoolean();
    private final LongAdder claimed = new LongAdder(), emptyProbes = new LongAdder();
    public OutboxWorker(OutboxQueue queue,ChatMapper chats,com.example.chat.mq.RocketMqTransport transport,
        com.example.chat.mq.MqAudit audit,OutboxFaults faults,
        @Value("${app.outbox.enabled:true}") boolean enabled, com.example.chat.chat.DeliveryLatencyRecorder latency,
        @Value("${app.outbox.publisher-threads:4}") int parallelism, com.example.chat.health.PipelineTimings timings) {
        if(parallelism<1||parallelism>16) throw new IllegalArgumentException("Invalid outbox publisher limit");
        this.queue=queue;this.chats=chats;this.transport=transport;this.audit=audit;this.faults=faults;this.enabled=enabled;
        this.latency=latency;
        this.timings=timings;
        var names=new AtomicInteger();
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
        } finally { timings.record(com.example.chat.health.PipelineTimings.Stage.OUTBOX_CLAIM,started); }
    }
    private void drain() {
        // Claim only on an available worker: no lease ages while waiting in a local executor queue.
        try { for(int i=0;i<20&&!Thread.currentThread().isInterrupted();i++) {
            var e=next();if(e==null) break;dispatch(e);
        } }
        catch(Exception e) { log.warn("Outbox polling failed ({})",e.getClass().getSimpleName()); }
    }
    public int activePublishers() { return publishers.getActiveCount(); }
    public int publisherLimit() { return publishers.getMaximumPoolSize(); }
    public java.util.Map<String,Long> pollingStats() {
        return java.util.Map.of("claimed",claimed.sum(),"emptyProbes",emptyProbes.sum());
    }
    @PreDestroy public void stop() { publishers.shutdownNow(); }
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
