package com.example.chat.routes;

import com.example.chat.chat.ChatMapper;
import com.example.chat.outbox.LocalMessageDelivery;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.CountDownLatch;
import org.junit.jupiter.api.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** Actual Redis Pub/Sub and directory leases, independent gateway clients. */
class CrossGatewayRelayTest {
    final SharedRedisClient redis=new SharedRedisClient("127.0.0.1",6380,150);
    final ObjectMapper json=new ObjectMapper();
    final ChatMapper chats=mock(ChatMapper.class);
    final LocalMessageDelivery local=mock(LocalMessageDelivery.class);
    final String process=UUID.randomUUID().toString();
    final String node="relay_test";
    CrossGatewayRelay relay;
    final ChatMapper.MessageRow message=new ChatMapper.MessageRow(7777777,8888888,1,1,
            "alice","Alice",UUID.randomUUID().toString(),"hash","test",Instant.now());

    @BeforeEach void start() throws Exception {
        var registry=mock(ConnectionRegistry.class);
        when(registry.processInstance()).thenReturn(process);
        when(registry.nodeId()).thenReturn(node);
        relay=new CrossGatewayRelay(redis,json,chats,local,registry,true,3000,2,2,new com.example.chat.health.PipelineTimings());
        when(chats.findMessage(message.id())).thenReturn(message);
        relay.start();
        long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
        while(!(Boolean)relay.stats().get("directoryFresh")&&System.nanoTime()<until) Thread.sleep(20);
        assertThat(relay.stats().get("directoryFresh")).isEqualTo(true);
    }
    @AfterEach void stop() { relay.close(); redis.close(); }

    void notify(String target,long conversation) throws Exception {
        try(var r=redis.command()) {
            r.publish(CrossGatewayRelay.channel(node,process),
                    json.writeValueAsString(new CrossGatewayRelay.Notice(1,target,message.id(),conversation,1)));
        }
    }

    @Test void remoteGatewayReceivesIdentifiersReloadsSqlAndUsesLocalAuthorization() throws Exception {
        var registry=mock(ConnectionRegistry.class);
        when(registry.processInstance()).thenReturn(UUID.randomUUID().toString());
        when(registry.nodeId()).thenReturn("sender_test");
        var sender=new CrossGatewayRelay(redis,json,chats,mock(LocalMessageDelivery.class),registry,true,3000,2,2,
                new com.example.chat.health.PipelineTimings());
        try { sender.forward(message); verify(local,timeout(3000)).publish(message); }
        finally { sender.close(); }
    }

    @Test void staleProcessAndMismatchedSqlSequenceCannotPush() throws Exception {
        notify(UUID.randomUUID().toString(),message.conversationId());
        notify(process,message.conversationId()+1);
        verify(local,after(300).never()).publish(any());
        assertThat(((Number)relay.stats().get("invalid")).longValue()).isEqualTo(2);
    }

    @Test void ownProcessDoesNotLoopAndDuplicateHintsRemainSafe() throws Exception {
        relay.forward(message);
        verify(local,after(150).never()).publish(any());
        notify(process,message.conversationId());
        notify(process,message.conversationId());
        verify(local,timeout(3000).times(2)).publish(message);
        assertThat(relay.stats().get("queueCapacity")).isEqualTo(2);
    }

    @Test void slowDeliveriesUseOnlyFixedWorkersAndTheBoundedQueue() throws Exception {
        var entered=new CountDownLatch(2);
        var release=new CountDownLatch(1);
        when(local.publish(message)).thenAnswer(call -> {
            entered.countDown();
            if(!release.await(3,TimeUnit.SECONDS)) throw new IllegalStateException("Test gate expired");
            return 1;
        });
        String body=json.writeValueAsString(new CrossGatewayRelay.Notice(1,process,message.id(),message.conversationId(),1));
        try {
            relay.accept(body);
            relay.accept(body);
            assertThat(entered.await(3,TimeUnit.SECONDS)).isTrue();
            relay.accept(body);
            relay.accept(body);
            relay.accept(body);
            assertThat(relay.stats()).containsEntry("deliveryThreads",2).containsEntry("activeDeliveries",2)
                    .containsEntry("queueDepth",2).containsEntry("dropped",1L);
            verify(local,times(2)).publish(message);
            release.countDown();
            verify(local,timeout(3000).times(4)).publish(message);
        } finally { release.countDown(); }
    }
}
