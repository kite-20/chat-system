package com.example.chat.chat;

import static org.assertj.core.api.Assertions.*;

import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.Test;

class MessageCapacityTest {
    @Test void saturatedExecutorBoundsItsQueueAndRunsPublisherTaskWithoutLosingIt() throws Exception {
        var executor = new BoundedChatExecutor(new MessageCapacityProperties(1, 1));
        executor.initialize();
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var queued = new CountDownLatch(1);
        var inline = new AtomicReference<Thread>();
        try {
            executor.execute(() -> {
                entered.countDown();
                try { release.await(5, TimeUnit.SECONDS); }
                catch (InterruptedException error) { Thread.currentThread().interrupt(); }
            });
            assertThat(entered.await(3, TimeUnit.SECONDS)).isTrue();
            executor.execute(queued::countDown);
            assertThat(executor.getThreadPoolExecutor().getQueue()).hasSize(1);
            executor.execute(() -> inline.set(Thread.currentThread()));
            assertThat(inline.get()).isSameAs(Thread.currentThread());
            assertThat(executor.callerRuns()).isEqualTo(1);
            assertThat(executor.getThreadPoolExecutor().getQueue()).hasSize(1);
            assertThat(executor.getPoolSize()).isEqualTo(1);
            release.countDown();
            assertThat(queued.await(3, TimeUnit.SECONDS)).isTrue();
        } finally { release.countDown(); executor.shutdown(); }
        assertThatThrownBy(() -> executor.execute(() -> fail("Must not be accepted after shutdown")))
                .isInstanceOf(org.springframework.core.task.TaskRejectedException.class);
    }

    @Test void invalidCapacityIsRejected() {
        assertThatThrownBy(() -> new MessageCapacityProperties(0, 1)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new MessageCapacityProperties(1, 0)).isInstanceOf(IllegalArgumentException.class);
    }
}
