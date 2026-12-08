package com.example.chat.health;

import com.example.chat.auth.*;
import com.example.chat.chat.*;
import com.example.chat.mq.RocketMqTransport;
import com.example.chat.routes.CrossGatewayRelay;
import com.example.chat.transport.NettyWebSocketServer;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.*;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.support.ExecutorSubscribableChannel;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.web.bind.annotation.*;

/** Aggregate counters require both a login session and an operations credential. */
@RestController
public class MetricsController {
    private final AuthService auth;
    private final JdbcTemplate db;
    private final CrossGatewayRelay relay;
    private final UserSendLimiter limiter;
    private final ChatSocketAuthorization sockets;
    private final ObjectProvider<NettyWebSocketServer> netty;
    private final ObjectProvider<MessageChannel> outbound;
    private final DeliveryLatencyRecorder latency;
    private final RocketMqTransport mq;
    private final OperationsAccess operations;
    private final com.example.chat.outbox.OutboxWorker worker;
    private final PipelineTimings timings;
    private final javax.sql.DataSource datasource;
    private final com.example.chat.outbox.LocalMessageDelivery localDelivery;

    public MetricsController(AuthService auth, JdbcTemplate db, CrossGatewayRelay relay,
            UserSendLimiter limiter, ChatSocketAuthorization sockets, ObjectProvider<NettyWebSocketServer> netty,
            @Qualifier("clientOutboundChannel") ObjectProvider<MessageChannel> outbound,
            DeliveryLatencyRecorder latency, RocketMqTransport mq, OperationsAccess operations,
            com.example.chat.outbox.OutboxWorker worker, PipelineTimings timings, javax.sql.DataSource datasource,
            com.example.chat.outbox.LocalMessageDelivery localDelivery) {
        this.auth=auth; this.db=db; this.relay=relay; this.limiter=limiter;
        this.sockets=sockets; this.netty=netty; this.outbound=outbound; this.latency=latency; this.mq=mq;
        this.operations=operations; this.worker=worker;
        this.timings=timings; this.datasource=datasource;
        this.localDelivery=localDelivery;
    }

    @GetMapping("/api/metrics")
    public Map<String, Object> snapshot(HttpServletRequest request) {
        String token = null;
        if (request.getCookies() != null)
            for (var cookie : request.getCookies())
                if (AuthController.COOKIE_NAME.equals(cookie.getName())) token = cookie.getValue();
        auth.currentUser(token);
        operations.require(request.getHeader(OperationsAccess.HEADER));
        var result = new LinkedHashMap<String, Object>();
        result.put("checkedAt", Instant.now().toString());
        result.put("gateway", relay.stats());
        result.put("rateLimit", limiter.stats());
        result.put("authenticatedConnections", sockets.authenticatedConnections());
        var server = netty.getIfAvailable();
        result.put("transportConnections", server == null ? 0 : server.connections());
        result.put("admissionRejected", server == null ? 0 : server.rejectedConnections());
        result.put("mqReady", mq.ready());
        result.put("publishers", Map.of("active", worker.activePublishers(), "limit", worker.publisherLimit()));
        result.put("polling", worker.pollingStats());
        result.put("pipelineTimings", timings.snapshot());
        result.put("localDelivery", localDelivery.stats());
        if (datasource instanceof com.zaxxer.hikari.HikariDataSource pool && pool.getHikariPoolMXBean()!=null) {
            var state=pool.getHikariPoolMXBean();
            result.put("databasePool",Map.of("active",state.getActiveConnections(),"idle",state.getIdleConnections(),
                    "total",state.getTotalConnections(),"waiting",state.getThreadsAwaitingConnection()));
        }
        var channel = outbound.getObject();
        if (channel instanceof ExecutorSubscribableChannel tasks
                && tasks.getExecutor() instanceof ThreadPoolTaskExecutor executor) {
            var pool = executor.getThreadPoolExecutor();
            result.put("outbound", Map.of("active", pool.getActiveCount(), "queued", pool.getQueue().size(),
                    "completed", pool.getCompletedTaskCount(), "callerRuns",
                    executor instanceof BoundedChatExecutor bounded ? bounded.callerRuns() : 0L));
        }
        result.put("outbox", db.queryForList("SELECT status,COUNT(*) AS total FROM outbox_events GROUP BY status"));
        result.put("oldestPendingSeconds", db.queryForObject("""
                SELECT COALESCE(TIMESTAMPDIFF(SECOND,MIN(created_at),CURRENT_TIMESTAMP),0)
                FROM outbox_events WHERE status IN ('PENDING','PROCESSING')
                """, Long.class));
        result.put("localProcessAckSamples", latency.stats());
        return result;
    }
}
