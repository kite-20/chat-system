package com.example.chat.chat;

import static org.assertj.core.api.Assertions.*;

import java.util.*;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.*;

class DeliveryLatencyRecorderTest {
    final AtomicLong clock = new AtomicLong(1_000_000_000);
    final List<DeliveryLatencyRecorder.Sample> samples = new ArrayList<>();
    final DeliveryLatencyRecorder recorder = new DeliveryLatencyRecorder(true, clock::get, samples::add);

    void transaction(Runnable work, boolean commit) {
        TransactionSynchronizationManager.initSynchronization();
        try {
            work.run();
            var callbacks = TransactionSynchronizationManager.getSynchronizations();
            if (commit) callbacks.forEach(TransactionSynchronization::afterCommit);
            callbacks.forEach(callback -> callback.afterCompletion(commit ? 0 : 1));
        } finally { TransactionSynchronizationManager.clearSynchronization(); }
    }
    String start(long seq) {
        String id = UUID.randomUUID().toString();
        recorder.received(1, id, clock.get());
        transaction(() -> recorder.saved(1, id, 7, seq, 100 + seq), true);
        return id;
    }

    @Test void firstRecipientAckIncludesQueueTimeAndDoesNotCountSenderOrRetries() {
        String id = start(1);
        clock.addAndGet(80_000_000);
        recorder.received(1, id, clock.get());
        transaction(() -> recorder.ackAfterCommit(1, "sender", 7, 0, 1), true);
        assertThat(samples).isEmpty();
        clock.addAndGet(20_000_000);
        transaction(() -> {
            recorder.ackAfterCommit(2, "receiver", 7, 0, 1);
            assertThat(samples).isEmpty();
        }, true);
        assertThat(samples).singleElement().satisfies(sample -> {
            assertThat(sample.milliseconds()).isEqualTo(100);
            assertThat(sample.receiverDevice()).isEqualTo("receiver");
        });
        transaction(() -> recorder.ackAfterCommit(3, "other-device", 7, 0, 1), true);
        assertThat(samples).hasSize(1);
        assertThat(recorder.stats().pending()).isZero();
    }

    @Test void rolledBackAckAndUnissuedRangesNeverProduceSamples() {
        start(1); start(2); start(3);
        transaction(() -> recorder.ackAfterCommit(2, "receiver", 7, 0, 3), false);
        assertThat(samples).isEmpty();
        transaction(() -> recorder.ackAfterCommit(2, "receiver", 7, 1, 2), true);
        assertThat(samples).extracting(DeliveryLatencyRecorder.Sample::seq).containsExactly(2L);
        transaction(() -> recorder.ackAfterCommit(2, "receiver", 8, 0, 3), true);
        assertThat(samples).hasSize(1);
    }

    @Test void rolledBackMessageIsRemovedAndDisabledRecorderIsEmpty() {
        String id = UUID.randomUUID().toString();
        recorder.received(1, id, clock.get());
        transaction(() -> recorder.saved(1, id, 7, 1, 101), false);
        transaction(() -> recorder.ackAfterCommit(2, "receiver", 7, 0, 1), true);
        assertThat(samples).isEmpty();
        assertThat(recorder.stats().pending()).isZero();
        var disabled = new DeliveryLatencyRecorder(false, clock::get, samples::add);
        disabled.received(1, id, clock.get());
        assertThat(disabled.stats().received()).isZero();
    }

    @Test void retentionAndCapacityAreBoundedAndExposeMissingSamples() {
        start(1);
        clock.addAndGet(java.util.concurrent.TimeUnit.MINUTES.toNanos(3));
        assertThat(recorder.stats().expired()).isEqualTo(1);
        for (int i = 0; i < 10001; i++) recorder.received(1, UUID.randomUUID().toString(), clock.get());
        assertThat(recorder.stats().pending()).isEqualTo(10000);
        assertThat(recorder.stats().evicted()).isEqualTo(1);
    }

    @Test void phasesUseOneServerClockAndKeepFirstAttemptStamps() {
        start(1);
        clock.addAndGet(10_000_000);
        recorder.dispatched(101);
        clock.addAndGet(20_000_000);
        recorder.consumed(101, clock.get());
        clock.addAndGet(30_000_000);
        recorder.pushed(101);
        clock.addAndGet(40_000_000);
        recorder.dispatched(101);
        recorder.consumed(101, clock.get());
        recorder.pushed(101);
        transaction(() -> recorder.ackAfterCommit(2,"receiver",7,0,1),true);
        assertThat(samples).singleElement().satisfies(sample -> {
            assertThat(sample.commitMs()).isZero();
            assertThat(sample.dispatchMs()).isEqualTo(10);
            assertThat(sample.consumeMs()).isEqualTo(30);
            assertThat(sample.pushMs()).isEqualTo(60);
            assertThat(sample.milliseconds()).isEqualTo(100);
        });
        recorder.dispatched(101);
        recorder.pushed(101);
        assertThat(recorder.stats().pending()).isZero();
    }
}
