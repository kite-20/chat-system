package com.example.chat.chat;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

import java.util.ArrayList;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.messaging.Message;
import org.springframework.messaging.simp.*;
import org.springframework.messaging.simp.user.*;
import org.springframework.messaging.support.ExecutorSubscribableChannel;

class ChatReplyRoutingTest {
    private final ChatService chats = mock(ChatService.class);
    private final UserDirectory users = mock(UserDirectory.class);
    private final ExecutorSubscribableChannel channel = new ExecutorSubscribableChannel();
    private final ArrayList<Message<?>> sent = new ArrayList<>();
    private final ChatSocketController controller = new ChatSocketController(chats, users, new SimpMessagingTemplate(channel));
    private final ChatSocketAuthorization.SocketUser alice = new ChatSocketAuthorization.SocketUser("alice", 1, "login");
    private final ChatDtos.SendMessageRequest request = new ChatDtos.SendMessageRequest("10", "c".repeat(36), "hello");

    ChatReplyRoutingTest() {
        channel.subscribe(sent::add);
        when(users.idForUsername("alice")).thenReturn(1L);
    }

    @Test
    void savedReceiptResolvesOnlyToRequestingSession() {
        var stored = mock(ChatService.StoredMessage.class);
        var message = mock(ChatDtos.MessageView.class);
        when(stored.message()).thenReturn(message);
        when(message.id()).thenReturn("42");
        when(message.seq()).thenReturn("7");
        when(chats.sendAuthenticated(alice, 10, request)).thenReturn(stored);
        controller.send(request, alice, "origin-session");
        assertSingleSessionDestination("/queue/receipts-userorigin-session");
    }

    @Test
    void businessErrorDoesNotBroadcastToOtherDevices() {
        when(chats.sendAuthenticated(alice, 10, request))
                .thenThrow(new ChatException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED", "Limited"));
        controller.send(request, alice, "origin-session");
        assertSingleSessionDestination("/queue/errors-userorigin-session");
    }

    @Test
    void databaseErrorUsesTheSameSessionRouting() {
        when(chats.sendAuthenticated(alice, 10, request))
                .thenThrow(new org.springframework.dao.DataAccessResourceFailureException("Unavailable"));
        controller.send(request, alice, "origin-session");
        assertSingleSessionDestination("/queue/errors-userorigin-session");
    }

    private void assertSingleSessionDestination(String expected) {
        assertThat(sent).hasSize(1);
        var registry = mock(SimpUserRegistry.class);
        var user = mock(SimpUser.class);
        var origin = mock(SimpSession.class);
        var other = mock(SimpSession.class);
        when(origin.getId()).thenReturn("origin-session");
        when(other.getId()).thenReturn("other-session");
        when(user.getSessions()).thenReturn(java.util.Set.of(origin, other));
        when(user.getSession("origin-session")).thenReturn(origin);
        when(registry.getUser("alice")).thenReturn(user);
        var resolved = new DefaultUserDestinationResolver(registry).resolveDestination(sent.getFirst());
        assertThat(resolved).isNotNull();
        assertThat(resolved.getTargetDestinations()).containsExactly(expected);
    }
}
