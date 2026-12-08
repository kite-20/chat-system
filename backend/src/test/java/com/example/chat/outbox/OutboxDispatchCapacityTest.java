package com.example.chat.outbox;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.example.chat.chat.*;
import com.example.chat.mq.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;

class OutboxDispatchCapacityTest {
    @Test void anIdlePollUsesOneProbeInsteadOfEveryPublisher() throws Exception {
        var queue = mock(OutboxQueue.class);
        var worker = new OutboxWorker(queue, mock(ChatMapper.class), mock(RocketMqTransport.class),
                mock(MqAudit.class), mock(OutboxFaults.class), true, mock(DeliveryLatencyRecorder.class), 8,
                new com.example.chat.health.PipelineTimings());
        try {
            worker.poll();
            verify(queue, timeout(3000)).claim();
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            while (worker.activePublishers()!=0 && System.nanoTime()<deadline) Thread.sleep(5);
            verify(queue, times(1)).claim();
            assertThat(worker.pollingStats()).containsEntry("emptyProbes",1L).containsEntry("claimed",0L);
        } finally { worker.stop(); }
    }

    @Test void concurrentPollsShareOneInFlightProbe() throws Exception {
        var queue = mock(OutboxQueue.class);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(queue.claim()).thenAnswer(call -> {
            entered.countDown();
            if(!release.await(3,TimeUnit.SECONDS)) throw new IllegalStateException("Test gate expired");
            return null;
        });
        var worker = new OutboxWorker(queue, mock(ChatMapper.class), mock(RocketMqTransport.class),
                mock(MqAudit.class), mock(OutboxFaults.class), true, mock(DeliveryLatencyRecorder.class), 8,
                new com.example.chat.health.PipelineTimings());
        try {
            worker.poll();
            assertThat(entered.await(3,TimeUnit.SECONDS)).isTrue();
            for(int i=0;i<30;i++) worker.poll();
            verify(queue,times(1)).claim();
            release.countDown();
        } finally { release.countDown();worker.stop(); }
    }

    @Test void busyPublishersDoNotClaimOrQueueAdditionalEvents() throws Exception {
        var queue = mock(OutboxQueue.class);
        var chats = mock(ChatMapper.class);
        var transport = mock(RocketMqTransport.class);
        var audit = mock(MqAudit.class);
        var first = mock(OutboxMapper.Event.class);
        var second = mock(OutboxMapper.Event.class);
        when(first.messageId()).thenReturn(1L);
        when(second.messageId()).thenReturn(2L);
        when(queue.claim()).thenReturn(first, second, null);
        when(queue.owns(any())).thenReturn(true);
        when(chats.findMessage(anyLong())).thenReturn(mock(ChatMapper.MessageRow.class));
        var entered = new CountDownLatch(2);
        var release = new CountDownLatch(1);
        when(transport.publish(any())).thenAnswer(call -> {
            entered.countDown();
            if (!release.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("Test gate expired");
            return "confirmed";
        });
        var worker = new OutboxWorker(queue, chats, transport, audit, mock(OutboxFaults.class),
                true, mock(DeliveryLatencyRecorder.class), 2,new com.example.chat.health.PipelineTimings());
        try {
            worker.poll();
            assertThat(entered.await(3, TimeUnit.SECONDS)).isTrue();
            for (int i=0;i<10;i++) worker.poll();
            verify(queue, times(2)).claim();
            assertThat(worker.activePublishers()).isEqualTo(2);
            assertThat(worker.publisherLimit()).isEqualTo(2);
            release.countDown();
            verify(queue, timeout(3000)).completeAudited(first, "confirmed", 0L);
            verify(queue, timeout(3000)).completeAudited(second, "confirmed", 0L);
        } finally { release.countDown(); worker.stop(); }
    }
}
