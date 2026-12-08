package com.example.chat.chat;

import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.support.ExecutorSubscribableChannel;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.stereotype.Component;

/** Optional low-frequency queue measurements; never inspect payloads or credentials. */
@Component
public class ChannelDiagnostics {
    private final ObjectProvider<MessageChannel> inbound, outbound;
    private final ObjectProvider<com.example.chat.outbox.OutboxWorker> outbox;
    private final boolean enabled;

    public ChannelDiagnostics(@Qualifier("clientInboundChannel") ObjectProvider<MessageChannel> inbound,
            @Qualifier("clientOutboundChannel") ObjectProvider<MessageChannel> outbound,
            ObjectProvider<com.example.chat.outbox.OutboxWorker> outbox,
            @Value("${app.delivery-metrics.enabled:false}") boolean enabled) {
        this.inbound = inbound;
        this.outbound = outbound;
        this.outbox = outbox;
        this.enabled = enabled;
    }

    @Scheduled(fixedDelay = 5000, scheduler = "taskScheduler")
    public void sample() {
        if (!enabled) return;
        sample("inbound", inbound.getObject());
        sample("outbound", outbound.getObject());
        var publishers = outbox.getObject();
        LoggerFactory.getLogger(ChannelDiagnostics.class).info(
                "CHAT_QUEUE channel=outbox active={} queued=0 limit={}",
                publishers.activePublishers(), publishers.publisherLimit());
    }

    private void sample(String name, MessageChannel channel) {
        if (!(channel instanceof ExecutorSubscribableChannel tasks)) return;
        if (tasks.getExecutor() instanceof ThreadPoolTaskExecutor executor) {
            var pool = executor.getThreadPoolExecutor();
            LoggerFactory.getLogger(ChannelDiagnostics.class).info(
                    "CHAT_QUEUE channel={} active={} queued={} completed={} callerRuns={}",
                    name, pool.getActiveCount(), pool.getQueue().size(), pool.getCompletedTaskCount(),
                    executor instanceof BoundedChatExecutor bounded ? bounded.callerRuns() : 0);
        } else if (tasks.getExecutor() instanceof ConnectionInboundExecutor executor) {
            LoggerFactory.getLogger(ChannelDiagnostics.class).info(
                    "CHAT_QUEUE channel={} mode=connection active={} queued=0 completed={}",
                    name, executor.active(), executor.completed());
        }
    }
}
