package com.example.chat.transport;

import static org.assertj.core.api.Assertions.*;

import com.example.chat.auth.*;
import com.example.chat.chat.*;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "app.netty.enabled=true", "app.netty.port=0", "app.netty.handshake-timeout-ms=2000"
})
class NettyTransportIntegrationTest {
    @Autowired NettyWebSocketServer server;
    @Autowired UserMapper users;
    @Autowired AuthService auth;
    @Autowired WebSocketTicketService tickets;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired TestRestTemplate rest;
    @Autowired com.example.chat.chat.BoundedChatExecutor outboundExecutor;
    @Autowired @org.springframework.beans.factory.annotation.Qualifier("clientInboundChannel")
    org.springframework.messaging.support.AbstractSubscribableChannel inboundChannel;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean ChatService chats;
    @Autowired @org.springframework.beans.factory.annotation.Qualifier("clientOutboundChannel")
    org.springframework.messaging.support.ExecutorSubscribableChannel outboundChannel;
    @Autowired @org.springframework.beans.factory.annotation.Qualifier("simpleBrokerMessageHandler")
    org.springframework.messaging.simp.broker.SimpleBrokerMessageHandler broker;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    final List<Peer> peers = new ArrayList<>();
    long alice, bob, conversation;
    String token;

    @BeforeEach
    void seed() {
        String prefix = "netty_" + UUID.randomUUID().toString().substring(0, 8);
        String hash = passwords.encode("NettyTest!2026");
        users.insert(prefix + "a", hash, "Netty A");
        users.insert(prefix + "b", hash, "Netty B");
        alice = users.findByUsername(prefix + "a").id();
        bob = users.findByUsername(prefix + "b").id();
        jdbc.update("INSERT INTO conversations(direct_pair_key) VALUES(?)", alice + ":" + bob);
        conversation = jdbc.queryForObject("SELECT id FROM conversations WHERE direct_pair_key=?", Long.class, alice + ":" + bob);
        jdbc.update("INSERT INTO conversation_members(conversation_id,user_id) VALUES(?,?),(?,?)", conversation, alice, conversation, bob);
        token = auth.login(prefix + "a", "NettyTest!2026", null).token();
    }

    @AfterEach
    void cleanup() {
        peers.forEach(peer -> { if (peer.socket != null) peer.socket.abort(); });
        http.close();
        jdbc.update("DELETE FROM messages WHERE conversation_id=?", conversation);
        jdbc.update("DELETE FROM conversation_members WHERE conversation_id=?", conversation);
        jdbc.update("DELETE FROM conversations WHERE id=?", conversation);
        for (long id : new long[]{alice, bob}) {
            jdbc.update("DELETE FROM websocket_tickets WHERE user_id=?", id);
            jdbc.update("DELETE FROM login_sessions WHERE user_id=?", id);
            jdbc.update("DELETE FROM users WHERE id=?", id);
        }
    }

    String ticket() { return tickets.issue(alice, AuthService.hashToken(token)).ticket(); }

    @Test
    void actualBrokerUsesBoundedExecutorWithoutAnUnboundedOrderedSessionQueue() {
        assertThat(outboundChannel.getExecutor()).isSameAs(outboundExecutor);
        assertThat(outboundExecutor.getCorePoolSize()).isEqualTo(4);
        assertThat(outboundExecutor.getMaxPoolSize()).isEqualTo(4);
        assertThat(outboundExecutor.getThreadPoolExecutor().getQueue().remainingCapacity()).isEqualTo(200);
        assertThat(broker.isPreservePublishOrder()).isFalse();
        assertThat(((org.springframework.messaging.support.ExecutorSubscribableChannel)inboundChannel).getExecutor())
                .isInstanceOf(ConnectionInboundExecutor.class);
    }

    @Test
    void blockedSendDoesNotHoldAnotherConnectionReadyAndItsOwnFramesStayOrdered() throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var owner = new java.util.concurrent.atomic.AtomicReference<Thread>();
        String id = UUID.randomUUID().toString();
        org.mockito.Mockito.doAnswer(call -> {
            if (((ChatDtos.SendMessageRequest) call.getArgument(2)).clientMessageId().equals(id)) {
                owner.set(Thread.currentThread());
                entered.countDown();
                if (!release.await(15, TimeUnit.SECONDS)) throw new IllegalStateException("Test gate expired");
            }
            return call.callRealMethod();
        }).when(chats).sendAuthenticated(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.any());
        var blocked = connect();
        var healthy = connect();
        login(blocked, ticket());
        login(healthy, ticket());
        try {
            blocked.send("SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n"
                    + "{\"conversationId\":\"" + conversation + "\",\"clientMessageId\":\"" + id + "\",\"content\":\"held\"}\0");
            assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
            assertThat(owner.get().isVirtual()).isTrue();
            blocked.send("SEND\ndestination:/app/chat/ready\n\n{}\0");
            healthy.send("SEND\ndestination:/app/chat/ready\n\n{}\0");
            healthy.await("READY");
            assertThat(blocked.frames.stream().noneMatch(frame -> frame.contains("READY"))).isTrue();
            release.countDown();
            blocked.await("READY");
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM messages WHERE client_message_id=?", Integer.class, id))
                    .isEqualTo(1);
        } finally { release.countDown(); }
    }

    Peer connect() throws Exception {
        var peer = new Peer();
        peers.add(peer);
        peer.socket = http.newWebSocketBuilder().header("Origin", "http://127.0.0.1:5173")
                .subprotocols("v12.stomp").buildAsync(URI.create("ws://127.0.0.1:" + server.port() + "/ws"), peer)
                .get(5, TimeUnit.SECONDS);
        return peer;
    }

    void login(Peer peer, String ticket) throws Exception {
        peer.send("CONNECT\naccept-version:1.2\nhost:localhost\nx-chat-ticket:" + ticket + "\n\n\0");
        peer.await("CONNECTED");
        peer.send("SUBSCRIBE\nid:receipt\ndestination:/user/queue/receipts\n\n\0");
        peer.send("SUBSCRIBE\nid:ready\ndestination:/user/queue/ready\n\n\0");
        peer.send("SEND\ndestination:/app/chat/ready\n\n{}\0");
        peer.await("READY");
    }

    @Test
    void realNettyNegotiatesStompAndFragmentedUtf8SendIsSavedExactlyOnce() throws Exception {
        var peer = connect();
        assertThat(peer.socket.getSubprotocol()).isEqualTo("v12.stomp");
        login(peer, ticket());
        String id = UUID.randomUUID().toString();
        String body = "{\"conversationId\":\"" + conversation + "\",\"clientMessageId\":\"" + id + "\",\"content\":\"中文分帧消息\"}";
        String frame = "SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n" + body + "\0";
        int split = frame.indexOf("中文") + 1;
        peer.socket.sendText(frame.substring(0, split), false).get(3, TimeUnit.SECONDS);
        peer.socket.sendText(frame.substring(split), true).get(3, TimeUnit.SECONDS);
        peer.await(id);
        peer.send(frame);
        peer.await(id);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM messages WHERE client_message_id=?", Integer.class, id)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM outbox_events e JOIN messages m ON m.id=e.message_id WHERE m.conversation_id=?", Integer.class, conversation)).isEqualTo(1);
        assertThat(rest.getForEntity("/ws", String.class).getStatusCode().value()).isEqualTo(404);
    }

    @Test
    void missingAndReplayedTicketsAndForeignDestinationsAreRejected() throws Exception {
        var missing = connect();
        missing.send("CONNECT\naccept-version:1.2\nhost:localhost\n\n\0");
        missing.await("ERROR");
        String grant = ticket();
        var good = connect();
        login(good, grant);
        var replay = connect();
        replay.send("CONNECT\naccept-version:1.2\nhost:localhost\nx-chat-ticket:" + grant + "\n\n\0");
        replay.await("ERROR");
        good.send("SUBSCRIBE\nid:forbidden\ndestination:/user/someone-else/queue/messages\n\n\0");
        good.await("ERROR");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM messages WHERE conversation_id=?", Integer.class, conversation)).isZero();
    }

    @Test
    void upgradeChecksOriginAndExactPathOnTheNettyPort() throws Exception {
        assertThat(upgradeStatus("http://foreign.test", "/ws")).isEqualTo(403);
        assertThat(upgradeStatus("http://127.0.0.1:5173", "/ws/other")).isEqualTo(404);
        assertThat(upgradeStatus("http://127.0.0.1:5173", "/ws?ticket=secret")).isEqualTo(404);
    }

    int upgradeStatus(String origin, String path) throws Exception {
        try {
            var socket = http.newWebSocketBuilder().header("Origin", origin)
                    .buildAsync(URI.create("ws://127.0.0.1:" + server.port() + path), new Peer())
                    .get(5, TimeUnit.SECONDS);
            socket.abort();
            return 101;
        } catch (ExecutionException error) {
            assertThat(error.getCause()).isInstanceOf(WebSocketHandshakeException.class);
            return ((WebSocketHandshakeException) error.getCause()).getResponse().statusCode();
        }
    }

    @Test
    void unauthenticatedSocketTimesOutAndBinaryAndOversizedFramesCloseOnlyTheirConnection() throws Exception {
        var idle = connect();
        assertThat(idle.closed.get(5, TimeUnit.SECONDS)).isEqualTo(1008);
        var binary = connect();
        login(binary, ticket());
        binary.socket.sendBinary(ByteBuffer.wrap(new byte[]{1, 2, 3}), true).get(3, TimeUnit.SECONDS);
        assertThat(binary.closed.get(5, TimeUnit.SECONDS)).isEqualTo(1003);
        var oversized = connect();
        login(oversized, ticket());
        oversized.send("x".repeat(65537));
        assertThat(oversized.closed.get(5, TimeUnit.SECONDS)).isIn(1002, 1009);
        var healthy = connect();
        login(healthy, ticket());
        healthy.send("SEND\ndestination:/app/chat/ready\n\n{}\0");
        healthy.await("READY");
    }

    @Test
    void revokingLoginClosesNettyTransportAndOtherDeviceStaysUsable() throws Exception {
        String name = jdbc.queryForObject("SELECT username FROM users WHERE id=?", String.class, alice);
        String secondToken = auth.login(name, "NettyTest!2026", null).token();
        var first = connect();
        login(first, ticket());
        var second = connect();
        login(second, tickets.issue(alice, AuthService.hashToken(secondToken)).ticket());
        auth.logout(token);
        assertThat(first.closed.get(5, TimeUnit.SECONDS)).isEqualTo(1008);
        second.send("SEND\ndestination:/app/chat/ready\n\n{}\0");
        second.await("READY");
    }

    static final class Peer implements WebSocket.Listener {
        WebSocket socket;
        final BlockingQueue<String> frames = new LinkedBlockingQueue<>();
        final CompletableFuture<Integer> closed = new CompletableFuture<>();
        final StringBuilder text = new StringBuilder();
        @Override public void onOpen(WebSocket socket) { socket.request(1); }
        @Override public CompletionStage<?> onText(WebSocket socket, CharSequence data, boolean last) {
            text.append(data);
            if (last) { frames.add(text.toString()); text.setLength(0); }
            socket.request(1);
            return CompletableFuture.completedFuture(null);
        }
        @Override public CompletionStage<?> onClose(WebSocket socket, int status, String reason) {
            closed.complete(status);
            return CompletableFuture.completedFuture(null);
        }
        @Override public void onError(WebSocket socket, Throwable error) { closed.completeExceptionally(error); }
        void send(String frame) throws Exception { socket.sendText(frame, true).get(5, TimeUnit.SECONDS); }
        void await(String needle) throws Exception {
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            var observed = new ArrayList<String>();
            while (System.nanoTime() < deadline) {
                String frame = frames.poll(100, TimeUnit.MILLISECONDS);
                if (frame == null) continue;
                if (frame.contains(needle)) return;
                observed.add(frame);
            }
            fail("Missing frame " + needle + "; observed " + observed);
        }
    }
}
