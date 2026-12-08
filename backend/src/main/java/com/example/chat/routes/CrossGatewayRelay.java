package com.example.chat.routes;

import com.example.chat.chat.ChatMapper;
import com.example.chat.outbox.LocalMessageDelivery;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import redis.clients.jedis.Jedis;
import redis.clients.jedis.JedisPubSub;

/**
 * One clustered MQ consumer fans out ID-only hints to live gateway processes.
 * Pub/Sub is best effort; persisted sequence sync is the recovery mechanism.
 */
@Component
public class CrossGatewayRelay {
    private static final Logger log = LoggerFactory.getLogger(CrossGatewayRelay.class);
    public static final String PREFIX = "chujian:chat:gateway:v1:";
    public static final String INDEX = PREFIX + "processes";
    private final SharedRedisClient redis;
    private final ObjectMapper json;
    private final ChatMapper chats;
    private final LocalMessageDelivery local;
    private final boolean enabled;
    private final String process, node, key, channel, descriptor;
    private final long ttl;
    private record Pending(Notice notice, long enqueuedNanos) {}
    private final ArrayBlockingQueue<Pending> queue;
    private final int deliveryThreads;
    private final List<Thread> deliveries = new ArrayList<>();
    private final AtomicInteger activeDeliveries = new AtomicInteger();
    private final com.example.chat.health.PipelineTimings timings;
    private final ScheduledExecutorService heartbeat = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().daemon().name("gateway-heartbeat").factory());
    private final LongAdder sent = new LongAdder(), received = new LongAdder(), dropped = new LongAdder(),
            invalid = new LongAdder(), failures = new LongAdder(), noSubscriber = new LongAdder();
    private volatile boolean closed, subscribed;
    private volatile long lastHeartbeat;
    private volatile Jedis subscription;
    private Thread listener;

    public CrossGatewayRelay(SharedRedisClient redis, ObjectMapper json, ChatMapper chats,
            LocalMessageDelivery local, ConnectionRegistry registry,
            @Value("${app.gateway.enabled:true}") boolean enabled,
            @Value("${app.gateway.ttl-ms:6000}") long ttl,
            @Value("${app.gateway.queue-tasks:512}") int capacity,
            @Value("${app.gateway.delivery-threads:4}") int deliveryThreads,
            com.example.chat.health.PipelineTimings timings) {
        if (ttl < 3000 || ttl > 60000 || capacity < 1 || capacity > 10000
                || deliveryThreads < 1 || deliveryThreads > 8)
            throw new IllegalArgumentException("Invalid gateway relay limits");
        this.redis = redis; this.json = json; this.chats = chats; this.local = local;
        this.enabled = enabled; this.ttl = ttl; this.queue = new ArrayBlockingQueue<>(capacity);
        this.timings = timings;
        this.deliveryThreads = deliveryThreads;
        this.process = registry.processInstance(); this.node = registry.nodeId();
        this.key = PREFIX + "process:" + process;
        this.channel = channel(node, process);
        try { this.descriptor = json.writeValueAsString(new Gateway(node, process)); }
        catch (Exception error) { throw new IllegalStateException(error); }
    }

    @PostConstruct public void start() {
        if (!enabled) return;
        // Clients restore sequence order; independent hints need not wait for one slow SQL/push.
        for (int i=0;i<deliveryThreads;i++)
            deliveries.add(Thread.ofVirtual().name("gateway-delivery-"+i).start(this::deliver));
        listener = Thread.ofVirtual().name("gateway-subscribe").start(this::listen);
        heartbeat.scheduleWithFixedDelay(this::renew, 0, ttl / 3, TimeUnit.MILLISECONDS);
    }

    private void listen() {
        while (!closed) {
            try (var client = redis.subscription()) {
                subscription = client;
                client.subscribe(new JedisPubSub() {
                    @Override public void onSubscribe(String name, int count) {
                        subscribed = true;
                        heartbeat.execute(CrossGatewayRelay.this::renew);
                    }
                    @Override public void onMessage(String name, String body) { accept(body); }
                }, channel);
            } catch (RuntimeException error) {
                if (!closed) { failures.increment(); log.warn("Gateway subscription disconnected: {}", error.getClass().getSimpleName()); }
            } finally { subscribed = false; subscription = null; }
            if (!closed) try { Thread.sleep(500); }
            catch (InterruptedException error) { Thread.currentThread().interrupt(); return; }
        }
    }

    private void renew() {
        if (closed || !subscribed) return;
        try (var client = redis.command()) {
            client.eval(RedisRouteStore.REGISTER, List.of(key, INDEX), List.of(descriptor, Long.toString(ttl)));
            // The directory is shared and bounded by live/recent processes, not all historical restarts.
            client.eval("""
                local t = redis.call('TIME')
                return redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', t[1]*1000+math.floor(t[2]/1000))
                """, List.of(INDEX), List.of());
            lastHeartbeat = System.currentTimeMillis();
        } catch (RuntimeException error) { failures.increment(); }
    }

    public void forward(ChatMapper.MessageRow message) {
        if (!enabled) return;
        try (var client = redis.command()) {
            var keys = (List<?>) client.eval(RedisRouteStore.SELECT, List.of(INDEX), List.of());
            for (Object candidate : keys) {
                String candidateKey = candidate.toString();
                if (!candidateKey.startsWith(PREFIX + "process:")) continue;
                String value = client.get(candidateKey);
                if (value == null) continue;
                var target = json.readValue(value, Gateway.class);
                if (!valid(target) || !candidateKey.equals(PREFIX + "process:" + target.processInstance())
                        || target.processInstance().equals(process)) continue;
                var notice = new Notice(1, target.processInstance(), message.id(), message.conversationId(), message.seq());
                long subscribers = client.publish(channel(target.nodeId(), target.processInstance()), json.writeValueAsString(notice));
                sent.increment();
                if (subscribers == 0) noSubscriber.increment();
                log.debug("chat_stage=RELAY_SENT messageId={} conversationId={} seq={} sourceNode={} targetNode={} subscribers={}",
                        message.id(), message.conversationId(), message.seq(), node, target.nodeId(), subscribers);
            }
        } catch (Exception error) {
            failures.increment();
            // Request MQ redelivery. A prior local/remote push may repeat; clients deduplicate by ID/sequence.
            throw new IllegalStateException("Gateway notification unavailable", error);
        }
    }

    void accept(String body) {
        try {
            if (body.length() > 2048) { invalid.increment(); return; }
            var notice = json.readValue(body, Notice.class);
            if (notice.version() != 1 || !process.equals(notice.targetProcess())
                    || notice.messageId() <= 0 || notice.conversationId() <= 0 || notice.seq() <= 0) {
                invalid.increment(); return;
            }
            if (!queue.offer(new Pending(notice, System.nanoTime()))) dropped.increment();
        } catch (Exception error) { invalid.increment(); }
    }

    private void deliver() {
        while (!closed) {
            try {
                var pending = queue.take();
                timings.record(com.example.chat.health.PipelineTimings.Stage.RELAY_QUEUE, pending.enqueuedNanos());
                var notice = pending.notice();
                long started = System.nanoTime();
                activeDeliveries.incrementAndGet();
                try {
                    var message = chats.findMessage(notice.messageId());
                    if (message == null || message.conversationId() != notice.conversationId() || message.seq() != notice.seq()) {
                        invalid.increment(); continue;
                    }
                    local.publish(message);
                    received.increment();
                    log.debug("chat_stage=RELAY_HANDLED messageId={} conversationId={} seq={} node={}",
                            message.id(), message.conversationId(), message.seq(), node);
                } finally {
                    activeDeliveries.decrementAndGet();
                    timings.record(com.example.chat.health.PipelineTimings.Stage.RELAY_DELIVER, started);
                }
            } catch (InterruptedException error) { Thread.currentThread().interrupt(); return; }
            catch (RuntimeException error) { failures.increment(); }
        }
    }

    private static boolean valid(Gateway target) {
        return target.nodeId() != null && target.nodeId().matches("[a-zA-Z0-9_-]{1,40}")
                && target.processInstance() != null && target.processInstance().matches("[0-9a-f-]{36}");
    }
    public static String channel(String node, String process) { return PREFIX + "node:" + node + ":" + process; }
    public Map<String, Object> stats() {
        return Map.ofEntries(Map.entry("enabled", enabled), Map.entry("nodeId", node),
                Map.entry("processInstance", process), Map.entry("subscribed", subscribed),
                Map.entry("directoryFresh", lastHeartbeat > 0 && System.currentTimeMillis() - lastHeartbeat < ttl),
                Map.entry("queueDepth", queue.size()), Map.entry("queueCapacity", queue.size() + queue.remainingCapacity()),
                Map.entry("deliveryThreads", deliveryThreads), Map.entry("activeDeliveries", activeDeliveries.get()),
                Map.entry("sent", sent.sum()), Map.entry("received", received.sum()), Map.entry("dropped", dropped.sum()),
                Map.entry("invalid", invalid.sum()), Map.entry("failures", failures.sum()), Map.entry("noSubscriber", noSubscriber.sum()));
    }

    @PreDestroy public void close() {
        closed = true;
        heartbeat.shutdownNow();
        if (subscription != null) try { subscription.close(); } catch (RuntimeException ignored) { }
        if (listener != null) listener.interrupt();
        deliveries.forEach(Thread::interrupt);
        queue.clear();
        // Exact process-owned key only; an old process cannot delete its replacement.
        if (enabled) try (var client = redis.command()) {
            client.eval(RedisRouteStore.REMOVE, List.of(key, INDEX), List.of(descriptor, Long.toString(ttl)));
        } catch (RuntimeException ignored) { }
    }
    public record Gateway(String nodeId, String processInstance) {}
    public record Notice(int version, String targetProcess, long messageId, long conversationId, long seq) {}
}
