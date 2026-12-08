package com.example.chat.chat;

import java.util.*;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Optional, bounded measurement of the first recipient-device ACK for each live SEND. */
@Component
public class DeliveryLatencyRecorder {
    public record Sample(long messageId, long conversationId, long seq, String receiverDevice, double milliseconds,
            Double commitMs, Double dispatchMs, Double consumeMs, Double pushMs) {}
    public record Stats(long received, long sampled, long expired, long evicted, int pending) {}
    private record Request(long sender, String clientId) {}
    private static final long RETENTION_NANOS = java.util.concurrent.TimeUnit.MINUTES.toNanos(2);
    private static final int CAPACITY = 10000;
    private static final org.slf4j.Logger LOG = LoggerFactory.getLogger(DeliveryLatencyRecorder.class);
    private static final class Timing {
        final Request request;
        final long received;
        long conversation, seq, message;
        long committed, dispatched, consumed, pushed;
        Timing(Request request, long received) { this.request = request; this.received = received; }
    }
    private final boolean enabled;
    private final LongSupplier clock;
    private final Consumer<Sample> output;
    private final LinkedHashMap<Request, Timing> pending = new LinkedHashMap<>();
    private final Map<Long, NavigableMap<Long, Timing>> sequences = new HashMap<>();
    private final Map<Long, Timing> messageIds = new HashMap<>();
    private long received, sampled, expired, evicted;

    @org.springframework.beans.factory.annotation.Autowired
    public DeliveryLatencyRecorder(@Value("${app.delivery-metrics.enabled:false}") boolean enabled) {
        this(enabled, System::nanoTime, sample -> LOG.info(
                "DELIVERY_ACK messageId={} conversationId={} seq={} receiverDevice={} receiveToAckMs={} commitMs={} dispatchMs={} consumeMs={} pushMs={}",
                sample.messageId(), sample.conversationId(), sample.seq(), sample.receiverDevice(), sample.milliseconds(),
                sample.commitMs(), sample.dispatchMs(), sample.consumeMs(), sample.pushMs()));
    }

    DeliveryLatencyRecorder(boolean enabled, LongSupplier clock, Consumer<Sample> output) {
        this.enabled = enabled;
        this.clock = clock;
        this.output = output;
    }

    public boolean enabled() { return enabled; }

    public synchronized void received(long sender, String clientId, long receivedNanos) {
        if (!enabled || clientId == null || !clientId.matches("[0-9a-fA-F-]{36}")) return;
        prune();
        var key = new Request(sender, clientId);
        if (pending.containsKey(key)) return; // A queued recheck or retry must not reset the starting time.
        if (pending.size() == CAPACITY) {
            remove(pending.values().iterator().next());
            evicted++;
            LOG.warn("DELIVERY_METRICS_DROPPED reason=capacity total={}", evicted);
        }
        pending.put(key, new Timing(key, receivedNanos));
        received++;
    }

    public synchronized void saved(long sender, String clientId, long conversation, long seq, long message) {
        if (!enabled) return;
        var timing = pending.get(new Request(sender, clientId));
        if (timing == null || timing.message != 0 || !TransactionSynchronizationManager.isSynchronizationActive()) return;
        timing.conversation = conversation;
        timing.seq = seq;
        timing.message = message;
        sequences.computeIfAbsent(conversation, ignored -> new TreeMap<>()).put(seq, timing);
        messageIds.put(message, timing);
        // Register before commit so a fast recipient cannot outrun an afterCommit registration.
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { committed(timing); }
            @Override public void afterCompletion(int status) {
                if (status != STATUS_COMMITTED) discard(timing);
            }
        });
    }

    private synchronized void committed(Timing timing) { timing.committed = clock.getAsLong(); }

    public synchronized void dispatched(long messageId) {
        var timing = messageIds.get(messageId);
        if (timing != null && timing.dispatched == 0) timing.dispatched = clock.getAsLong();
    }

    public synchronized void consumed(long messageId, long startedNanos) {
        var timing = messageIds.get(messageId);
        if (timing != null && timing.consumed == 0) timing.consumed = startedNanos;
    }

    public synchronized void pushed(long messageId) {
        var timing = messageIds.get(messageId);
        if (timing != null && timing.pushed == 0) timing.pushed = clock.getAsLong();
    }

    private Double elapsed(Timing timing, long stamp) {
        return stamp == 0 ? null : (stamp - timing.received) / 1_000_000.0;
    }

    public void ackAfterCommit(long user, String device, long conversation, long from, long through) {
        if (!enabled || through <= from || !TransactionSynchronizationManager.isSynchronizationActive()) return;
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { acknowledged(user, device, conversation, from, through); }
        });
    }

    private synchronized void acknowledged(long user, String device, long conversation, long from, long through) {
        prune();
        var messages = sequences.get(conversation);
        if (messages == null) return;
        long now = clock.getAsLong();
        for (var timing : new ArrayList<>(messages.subMap(from, false, through, true).values())) {
            if (timing.request.sender == user) continue;
            remove(timing);
            sampled++;
            output.accept(new Sample(timing.message, conversation, timing.seq, device,
                    Math.max(0, now - timing.received) / 1_000_000.0,
                    elapsed(timing, timing.committed), elapsed(timing, timing.dispatched),
                    elapsed(timing, timing.consumed), elapsed(timing, timing.pushed)));
        }
    }

    private synchronized void discard(Timing timing) {
        if (pending.get(timing.request) == timing) remove(timing);
    }

    private void prune() {
        long cutoff = clock.getAsLong() - RETENTION_NANOS;
        // Per-connection workers may call received out of order, so inspect the whole bounded map.
        for (var timing : new ArrayList<>(pending.values())) {
            if (timing.received < cutoff) { remove(timing); expired++; }
        }
    }

    private void remove(Timing timing) {
        pending.remove(timing.request);
        if (timing.message == 0) return;
        messageIds.remove(timing.message, timing);
        var messages = sequences.get(timing.conversation);
        if (messages != null) {
            messages.remove(timing.seq, timing);
            if (messages.isEmpty()) sequences.remove(timing.conversation);
        }
    }

    public synchronized Stats stats() {
        if (enabled) prune();
        return new Stats(received, sampled, expired, evicted, pending.size());
    }
}
