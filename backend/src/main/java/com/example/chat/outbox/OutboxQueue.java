package com.example.chat.outbox;

import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
public class OutboxQueue {
    private final OutboxMapper events;
    private final com.example.chat.mq.MqAudit audit;
    private final int maxAttempts;
    private final long leaseMs,baseMs,maxMs;
    public OutboxQueue(OutboxMapper events, com.example.chat.mq.MqAudit audit,
        @Value("${app.outbox.max-attempts:5}") int maxAttempts,
        @Value("${app.outbox.lease-ms:15000}") long leaseMs,
        @Value("${app.outbox.retry-base-ms:1000}") long baseMs,
        @Value("${app.outbox.retry-max-ms:30000}") long maxMs) {
        if(maxAttempts<1||maxAttempts>20||leaseMs<100||leaseMs>300000||baseMs<1||maxMs<baseMs||maxMs>3600000)
            throw new IllegalArgumentException("Invalid outbox limits");
        this.events=events;this.audit=audit;this.maxAttempts=maxAttempts;this.leaseMs=leaseMs;this.baseMs=baseMs;this.maxMs=maxMs;
    }

    // 此短事务只领取任务；网络调用不占用数据库行锁。
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public OutboxMapper.Event claim() {
        var event=events.lockNext();
        if(event==null) return null;
        if(event.attempts()>=maxAttempts) { events.exhausted(event.id());return null; }
        events.claim(event.id(),UUID.randomUUID().toString(),leaseMs*1000);
        return events.find(event.id());
    }
    public boolean owns(OutboxMapper.Event e) { return events.owns(e.id(),e.leaseToken()); }
    public boolean complete(OutboxMapper.Event e,String mqId) { return events.complete(e.id(),e.leaseToken(),mqId)==1; }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    public boolean completeAudited(OutboxMapper.Event event,String mqId,long attempt) {
        // SEND_OK has already returned. Persist its audit and the fenced outbox update in one commit.
        // No network operation or delivery waits inside this short transaction.
        audit.publicationResult(attempt,"SEND_OK",mqId,null);
        return complete(event,mqId);
    }
    public boolean fail(OutboxMapper.Event e,Exception cause) {
        // 不把消息正文、凭证或驱动异常原文写进运维状态。
        String reason=cause instanceof OutboxFaults.InjectedFailure ? "LOCAL_INJECTED_FAILURE" :
            cause.getClass().getSimpleName()+": 投递调用失败；请按事件编号检查服务日志";
        long delay=Math.min(maxMs,baseMs*(1L<<Math.min(19,e.attempts()-1)));
        return events.fail(e.id(),e.leaseToken(),e.attempts()>=maxAttempts?"FAILED":"PENDING",reason,delay*1000)==1;
    }
}
