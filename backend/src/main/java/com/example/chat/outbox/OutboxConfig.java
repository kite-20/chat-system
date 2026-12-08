package com.example.chat.outbox;

import org.springframework.context.annotation.*;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

@Configuration
public class OutboxConfig {
    @Bean public ThreadPoolTaskScheduler mqScheduler() {
        var scheduler=new ThreadPoolTaskScheduler();scheduler.setPoolSize(1);
        scheduler.setThreadNamePrefix("chat-mq-start-");scheduler.setWaitForTasksToCompleteOnShutdown(false);return scheduler;
    }
    @Bean public ThreadPoolTaskScheduler taskScheduler() {
        var scheduler=new ThreadPoolTaskScheduler();scheduler.setPoolSize(1);
        scheduler.setThreadNamePrefix("chat-maintenance-");scheduler.setRemoveOnCancelPolicy(true);return scheduler;
    }
    @Bean public ThreadPoolTaskScheduler outboxScheduler() {
        var scheduler=new ThreadPoolTaskScheduler();scheduler.setPoolSize(1);
        scheduler.setThreadNamePrefix("chat-outbox-");scheduler.setRemoveOnCancelPolicy(true);
        scheduler.setWaitForTasksToCompleteOnShutdown(false);return scheduler;
    }
}
