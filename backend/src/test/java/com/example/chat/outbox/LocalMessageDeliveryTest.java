package com.example.chat.outbox;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.example.chat.chat.*;
import com.example.chat.health.PipelineTimings;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.messaging.Message;
import org.springframework.messaging.simp.*;
import org.springframework.messaging.simp.user.*;
import org.springframework.messaging.support.ExecutorSubscribableChannel;

class LocalMessageDeliveryTest {
    private final ChatSocketAuthorization sockets=mock(ChatSocketAuthorization.class);
    private final SimpUserRegistry registry=mock(SimpUserRegistry.class);
    private final ExecutorSubscribableChannel channel=new ExecutorSubscribableChannel();
    private final List<Message<?>> sent=new ArrayList<>();
    private final LocalMessageDelivery delivery=new LocalMessageDelivery(sockets,new SimpMessagingTemplate(channel),
            mock(DeliveryLatencyRecorder.class),new PipelineTimings(),registry);
    private final ChatMapper.MessageRow message=new ChatMapper.MessageRow(42,10,7,1,"alice","Alice",
            UUID.randomUUID().toString(),"hash","hello",Instant.now());

    LocalMessageDeliveryTest() {
        channel.subscribe(sent::add);
        when(sockets.authorizedOnlineUsers(10,7)).thenReturn(Set.of("alice"));
    }

    private SimpSession session(String id,String destination) {
        var session=mock(SimpSession.class);
        var subscription=mock(SimpSubscription.class);
        when(session.getId()).thenReturn(id);
        when(subscription.getDestination()).thenReturn(destination);
        when(session.getSubscriptions()).thenReturn(Set.of(subscription));
        return session;
    }

    @Test void messagesStillReachEverySubscribedDeviceWithoutResolvingIdleDevices() {
        var user=mock(SimpUser.class);
        when(registry.getUser("alice")).thenReturn(user);
        var sessions=Set.of(session("first","/user/queue/messages"),
                session("second","/user/queue/messages"),session("idle","/user/queue/ready"));
        when(user.getSessions()).thenReturn(sessions);
        assertThat(delivery.publish(message)).isEqualTo(1);
        assertThat(sent).hasSize(2);
        var resolver=new DefaultUserDestinationResolver(registry);
        var targets=new HashSet<String>();
        for(var frame:sent) targets.addAll(Objects.requireNonNull(resolver.resolveDestination(frame)).getTargetDestinations());
        assertThat(targets).containsExactlyInAnyOrder("/queue/messages-userfirst","/queue/messages-usersecond");
        assertThat(delivery.stats()).containsEntry("targetedSessions",2L).containsEntry("skippedUnsubscribedSessions",1L);
    }

    @Test void aClosingSessionCannotFallBackToBroadcastingToItsSiblings() {
        var user=mock(SimpUser.class);
        when(registry.getUser("alice")).thenReturn(user);
        var closed=session("closed","/user/queue/messages");
        when(user.getSessions()).thenReturn(Set.of(closed));
        when(user.getSession("closed")).thenReturn(null);
        delivery.publish(message);
        assertThat(sent).hasSize(1);
        var resolved=new DefaultUserDestinationResolver(registry).resolveDestination(sent.getFirst());
        assertThat(resolved).isNotNull();
        assertThat(resolved.getTargetDestinations()).containsExactly("/queue/messages-userclosed");
        // Actual outbound authorization still rejects a closed/revoked connection.
    }
}
