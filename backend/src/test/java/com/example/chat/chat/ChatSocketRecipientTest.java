package com.example.chat.chat;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.example.chat.auth.SessionMapper;
import com.example.chat.auth.UserAccount;
import com.example.chat.routes.ConnectionRegistry;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.web.socket.WebSocketSession;

class ChatSocketRecipientTest {
    private final WebSocketTicketService tickets = mock(WebSocketTicketService.class);
    private final UserDirectory users = mock(UserDirectory.class);
    private final SessionMapper sessions = mock(SessionMapper.class);
    private final ChatMapper chats = mock(ChatMapper.class);
    private final ConnectionRegistry registry = mock(ConnectionRegistry.class);
    private final DeliveryLatencyRecorder latency = mock(DeliveryLatencyRecorder.class);
    private final ChatSocketAuthorization authorization = new ChatSocketAuthorization(
            tickets, users, sessions, chats, new ObjectMapper(), registry, latency);
    private final UserAccount alice = new UserAccount(1L, "alice", "", "Alice");

    @Test void oneRecipientLookupForMultipleDevicesStillRejectsRevokedDeviceAtDelivery() throws Exception {
        connect("first", "login-1");
        connect("second", "login-2");
        clearInvocations(sessions, chats);
        when(chats.findMemberIds(10)).thenReturn(List.of(1L));
        when(sessions.canDeliver("login-1",1,10,20)).thenReturn(true);
        when(sessions.canDeliver("login-2",1,10,20)).thenReturn(true);
        assertThat(authorization.authorizedOnlineUsers(10, 20)).containsExactly("alice");
        verify(sessions).canDeliver("login-1",1,10,20);
        verify(sessions, never()).canDeliver("login-2",1,10,20);
        verify(registry,never()).candidates(anySet());

        when(sessions.canDeliver("login-2",1,10,20)).thenReturn(false);
        assertThat(authorization.outbound(outbound("second"), null)).isNull();
        assertThat(authorization.outbound(outbound("first"), null)).isNotNull();
        when(sessions.canDeliver("login-1",1,10,20)).thenReturn(false);
        assertThat(authorization.outbound(outbound("first"), null)).isNull();
    }

    @Test void anInvalidFirstDeviceDoesNotHideAnotherValidDevice() throws Exception {
        connect("first", "login-1");
        connect("second", "login-2");
        when(chats.findMemberIds(10)).thenReturn(List.of(1L));
        when(sessions.canDeliver("login-1",1,10,20)).thenReturn(false);
        when(sessions.canDeliver("login-2",1,10,20)).thenReturn(true);
        assertThat(authorization.authorizedOnlineUsers(10, 20)).containsExactly("alice");
        verify(sessions).canDeliver("login-2",1,10,20);
    }

    @Test void closingLastDeviceAndConnectingAgainRebuildsTheLocalIndex() throws Exception {
        connect("old", "old-login");
        when(chats.findMemberIds(10)).thenReturn(List.of(1L));
        when(sessions.canDeliver("old-login",1,10,20)).thenReturn(true);
        assertThat(authorization.authorizedOnlineUsers(10,20)).containsExactly("alice");
        authorization.closed("old");
        assertThat(authorization.authorizedOnlineUsers(10,20)).isEmpty();
        connect("new", "new-login");
        when(sessions.canDeliver("new-login",1,10,20)).thenReturn(true);
        assertThat(authorization.authorizedOnlineUsers(10,20)).containsExactly("alice");
    }

    @Test void receiveTimingIncludesInboxWaitAndIsClearedAfterEachFrame() throws Exception {
        connect("timing", "login-timing");
        when(latency.enabled()).thenReturn(true);
        String first = java.util.UUID.randomUUID().toString();
        long arrival = System.nanoTime() - java.util.concurrent.TimeUnit.SECONDS.toNanos(2);
        authorization.frameStarted(arrival);
        try { authorization.preSend(send(first), null); }
        finally { authorization.frameFinished(); }
        verify(latency).received(1, first, arrival);
        long after = System.nanoTime();
        String second = java.util.UUID.randomUUID().toString();
        authorization.preSend(send(second), null);
        var recorded = org.mockito.ArgumentCaptor.forClass(Long.class);
        verify(latency).received(eq(1L), eq(second), recorded.capture());
        assertThat(recorded.getValue()).isGreaterThanOrEqualTo(after);
    }

    private org.springframework.messaging.Message<?> send(String clientId) {
        var headers = StompHeaderAccessor.create(StompCommand.SEND);
        headers.setSessionId("timing");
        headers.setUser(new ChatSocketAuthorization.SocketUser("alice", 1, "login-timing"));
        headers.setDestination("/app/chat/send");
        return MessageBuilder.createMessage(("{\"clientMessageId\":\"" + clientId + "\"}")
                .getBytes(java.nio.charset.StandardCharsets.UTF_8), headers.getMessageHeaders());
    }

    private void connect(String id, String hash) throws Exception {
        var transport = mock(WebSocketSession.class);
        when(transport.getId()).thenReturn(id);
        when(transport.isOpen()).thenReturn(true);
        authorization.opened(transport);
        when(tickets.consume(id)).thenReturn(new WebSocketTicketMapper.TicketRow(1, hash));
        when(users.usernameForId(1)).thenReturn("alice");
        when(sessions.findUser(hash)).thenReturn(alice);
        var headers = StompHeaderAccessor.create(StompCommand.CONNECT);
        headers.setSessionId(id);
        headers.setNativeHeader("x-chat-ticket", id);
        headers.setLeaveMutable(true);
        authorization.preSend(MessageBuilder.createMessage(new byte[0], headers.getMessageHeaders()), null);
    }

    private org.springframework.messaging.Message<?> outbound(String id) {
        var headers = StompHeaderAccessor.create(StompCommand.MESSAGE);
        headers.setSessionId(id);
        headers.setDestination("/queue/messages");
        return MessageBuilder.createMessage("{\"conversationId\":\"10\",\"seq\":\"20\"}".getBytes(
                java.nio.charset.StandardCharsets.UTF_8), headers.getMessageHeaders());
    }
}
