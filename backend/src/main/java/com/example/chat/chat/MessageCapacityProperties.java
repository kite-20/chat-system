package com.example.chat.chat;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties("app.messaging")
public record MessageCapacityProperties(
        @DefaultValue("4") int outboundThreads,
        @DefaultValue("200") int outboundQueueTasks) {
    public MessageCapacityProperties {
        if (outboundThreads < 1 || outboundThreads > 32 || outboundQueueTasks < 1 || outboundQueueTasks > 4096)
            throw new IllegalArgumentException("Invalid message executor capacity");
    }
}
