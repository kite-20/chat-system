package com.example.chat.transport;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.example.chat.chat.ChatSocketAuthorization;
import io.netty.channel.*;
import io.netty.channel.embedded.EmbeddedChannel;
import io.netty.handler.codec.http.websocketx.*;
import io.netty.util.ReferenceCountUtil;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.*;

class NettySlowReaderTest {
    @Test
    void automaticControlRepliesShareThePendingFrameLimitAndReleaseBuffers() {
        var held = new ArrayList<Object>();
        var promises = new ArrayList<ChannelPromise>();
        var channel = new EmbeddedChannel(new ChannelOutboundHandlerAdapter() {
            @Override public void write(ChannelHandlerContext ctx, Object message, ChannelPromise promise) {
                held.add(message);
                promises.add(promise);
            }
        }, new WebSocketWriteGuard(65536), new WebSocketServerProtocolHandler("/ws"));
        try {
            // The real pipeline removes this HTTP-only handler once the upgrade succeeds.
            String handshake = channel.pipeline().toMap().entrySet().stream()
                    .filter(entry -> entry.getValue().getClass().getSimpleName().equals("WebSocketServerProtocolHandshakeHandler"))
                    .map(Map.Entry::getKey).findFirst().orElseThrow();
            channel.pipeline().remove(handshake);
            for (int i = 0; i < 257; i++) channel.writeInbound(new PingWebSocketFrame());
            channel.runPendingTasks();
            assertThat(channel.isOpen()).isFalse();
            assertThat(held).hasSize(256).allMatch(PongWebSocketFrame.class::isInstance);
        } finally {
            promises.forEach(promise -> promise.tryFailure(new java.io.IOException("test cleanup")));
            held.forEach(ReferenceCountUtil::release);
            channel.finishAndReleaseAll();
        }
    }

    @Test
    void realTcpNonReaderIsIsolatedWhileHealthyPeerContinuesReceiving() throws Exception {
        exerciseSlowReader(65536, 2000, 4096, 1000);
    }

    @Test
    void realTcpWriteDeadlineReleasesBelowLimitPendingWrites() throws Exception {
        exerciseSlowReader(16 * 1024 * 1024, 500, 32768, 48);
    }

    private void exerciseSlowReader(int queueBytes, int timeoutMs, int payloadBytes, int attempts) throws Exception {
        var accepted = new LinkedBlockingQueue<WebSocketSession>();
        var handler = new TextWebSocketHandlerForTest(accepted);
        var auth = mock(ChatSocketAuthorization.class);
        when(auth.authenticated(anyString())).thenReturn(true);
        var properties = new NettyGatewayProperties(true, "127.0.0.1", 0, 65536, 256, queueBytes,
                2000, timeoutMs, 4096, 512, List.of("http://127.0.0.1:5173"));
        var server = new NettyWebSocketServer(handler, auth, properties);
        server.start();
        try (var slow = new Socket(); var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build()) {
            slow.setReceiveBufferSize(1024);
            slow.connect(new InetSocketAddress("127.0.0.1", server.port()), 3000);
            slow.setSoTimeout(3000);
            String request = "GET /ws HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                    + "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n";
            slow.getOutputStream().write(request.getBytes(StandardCharsets.US_ASCII));
            var upgrade = new StringBuilder();
            while (!upgrade.toString().endsWith("\r\n\r\n")) {
                int next = slow.getInputStream().read();
                if (next < 0) fail("Upgrade ended unexpectedly");
                upgrade.append((char) next);
            }
            assertThat(upgrade.toString()).startsWith("HTTP/1.1 101");
            var stalled = accepted.poll(3, TimeUnit.SECONDS);
            assertThat(stalled).isNotNull();
            // No further read from this TCP socket, including close/control frames.
            var listener = new NettyTransportIntegrationTest.Peer();
            var healthy = http.newWebSocketBuilder().buildAsync(URI.create("ws://127.0.0.1:" + server.port() + "/ws"), listener)
                    .get(3, TimeUnit.SECONDS);
            var live = accepted.poll(3, TimeUnit.SECONDS);
            assertThat(live).isNotNull();
            int submitted = 0;
            long started = System.nanoTime();
            try {
                for (int i = 0; i < attempts && stalled.isOpen(); i++) {
                    try { stalled.sendMessage(new TextMessage("x".repeat(payloadBytes))); submitted++; }
                    catch (java.io.IOException closed) { break; }
                    if (i % 8 == 0) {
                        live.sendMessage(new TextMessage("healthy-" + i));
                        listener.await("healthy-" + i);
                    }
                    Thread.sleep(3);
                }
                await(() -> !stalled.isOpen(), 5000);
                await(() -> server.connections() == 1, 5000);
                assertThat(submitted).isGreaterThan(1);
                if (queueBytes > 65536) {
                    // Fewer than 256 frames and far below 16MiB: queue overflow cannot explain this close.
                    assertThat(submitted).isLessThan(256);
                    assertThat((long) submitted * (payloadBytes + 14)).isLessThan(queueBytes);
                    assertThat(System.nanoTime() - started).isGreaterThan(TimeUnit.MILLISECONDS.toNanos(timeoutMs - 100));
                }
                live.sendMessage(new TextMessage("healthy-after-isolation"));
                listener.await("healthy-after-isolation");
                assertThat(live.isOpen()).isTrue();
                verify(auth, timeout(3000)).closed(stalled.getId());
                System.out.printf(Locale.ROOT, "SLOW_READER queueBytes=%d submitted=%d elapsedMs=%.1f healthy=true%n",
                        queueBytes, submitted, (System.nanoTime() - started) / 1_000_000.0);
            } finally { healthy.abort(); }
        } finally { server.stop(); }
    }

    static void await(java.util.function.BooleanSupplier condition, long millis) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(millis);
        while (!condition.getAsBoolean() && System.nanoTime() < deadline) Thread.sleep(20);
        assertThat(condition.getAsBoolean()).isTrue();
    }

    private static final class TextWebSocketHandlerForTest extends org.springframework.web.socket.handler.TextWebSocketHandler {
        private final BlockingQueue<WebSocketSession> accepted;
        TextWebSocketHandlerForTest(BlockingQueue<WebSocketSession> accepted) { this.accepted = accepted; }
        @Override public void afterConnectionEstablished(WebSocketSession session) { accepted.add(session); }
    }
}
