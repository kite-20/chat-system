package com.example.chat.chat;

import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

/** A full queue applies pressure to the publisher instead of silently dropping its task. */
public final class BoundedChatExecutor extends ThreadPoolTaskExecutor {
    private final AtomicLong callerRuns = new AtomicLong();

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
}
