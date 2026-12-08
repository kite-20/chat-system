package com.example.chat.outbox;

import com.example.chat.chat.*;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.simp.SimpMessageType;
import org.springframework.messaging.simp.user.SimpUserRegistry;
import org.springframework.stereotype.Component;

/** Both MQ and remote notifications pass through the same local authorization path. */
@Component
public class LocalMessageDelivery {
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(LocalMessageDelivery.class);
    private final ChatSocketAuthorization sockets;
    private final SimpMessagingTemplate messaging;
    private final DeliveryLatencyRecorder latency;
    private final com.example.chat.health.PipelineTimings timings;
    private final SimpUserRegistry registry;
    private final java.util.concurrent.atomic.LongAdder targetedSessions = new java.util.concurrent.atomic.LongAdder();
    private final java.util.concurrent.atomic.LongAdder skippedSessions = new java.util.concurrent.atomic.LongAdder();

    public LocalMessageDelivery(ChatSocketAuthorization sockets, SimpMessagingTemplate messaging,
            DeliveryLatencyRecorder latency, com.example.chat.health.PipelineTimings timings, SimpUserRegistry registry) {
        this.sockets = sockets;
        this.messaging = messaging;
        this.latency = latency;
        this.timings = timings;
        this.registry = registry;
    }

    public int publish(ChatMapper.MessageRow message) {
        long started = System.nanoTime();
        java.util.Set<String> users;
        try { users = sockets.authorizedOnlineUsers(message.conversationId(), message.seq()); }
        finally { timings.record(com.example.chat.health.PipelineTimings.Stage.LOCAL_RECIPIENTS, started); }
        latency.pushed(message.id());
        started = System.nanoTime();
        try {
            var payload = ChatDtos.view(message);
            for (String username : users) {
                var user = registry.getUser(username);
                if (user == null) continue;
                for (var session : user.getSessions()) {
                    if (session.getSubscriptions().stream().noneMatch(subscription ->
                            "/user/queue/messages".equals(subscription.getDestination()))) {
                        skippedSessions.increment();
                        continue;
                    }
                    var headers = SimpMessageHeaderAccessor.create(SimpMessageType.MESSAGE);
                    headers.setSessionId(session.getId());
                    headers.setLeaveMutable(true);
                    // Explicit session routing avoids falling back to every user session if one closes.
                    messaging.convertAndSendToUser(session.getId(), "/queue/messages", payload, headers.getMessageHeaders());
                    targetedSessions.increment();
                }
            }
        } finally { timings.record(com.example.chat.health.PipelineTimings.Stage.LOCAL_ENQUEUE, started); }
        log.debug("chat_stage=LOCAL_ENQUEUED messageId={} conversationId={} seq={} authorizedUsers={}",
                message.id(), message.conversationId(), message.seq(), users.size());
        return users.size();
    }

    public java.util.Map<String, Long> stats() {
        return java.util.Map.of("targetedSessions", targetedSessions.sum(), "skippedUnsubscribedSessions", skippedSessions.sum());
    }
}
