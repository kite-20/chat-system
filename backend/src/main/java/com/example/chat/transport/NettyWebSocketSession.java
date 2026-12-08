package com.example.chat.transport;

import io.netty.buffer.Unpooled;
import io.netty.channel.Channel;
import io.netty.channel.ChannelFutureListener;
import io.netty.handler.codec.http.websocketx.*;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.ByteBuffer;
import java.security.Principal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.http.HttpHeaders;
import org.springframework.web.socket.*;

/** Adapts Netty's asynchronous writes to Spring's existing STOMP session contract. */
final class NettyWebSocketSession implements WebSocketSession {
    private final String id = UUID.randomUUID().toString();
    private final Channel channel;
    private final URI uri;
    private final HttpHeaders headers;
    private final String protocol;
    private final int queueBytes;
    private final Map<String, Object> attributes = new ConcurrentHashMap<>();
    private final AtomicBoolean open = new AtomicBoolean(true);
    private final AtomicInteger pendingBytes = new AtomicInteger();
    private final AtomicInteger pendingFrames = new AtomicInteger();
    private volatile int textLimit;
    private volatile int binaryLimit;
    private volatile CloseStatus closeStatus = CloseStatus.NO_CLOSE_FRAME;

    NettyWebSocketSession(Channel channel, URI uri, HttpHeaders headers, String protocol,
            int messageBytes, int queueBytes) {
        this.channel = channel;
        this.uri = uri;
        this.headers = HttpHeaders.readOnlyHttpHeaders(headers);
        this.protocol = protocol;
        this.textLimit = messageBytes;
        this.binaryLimit = messageBytes;
        this.queueBytes = queueBytes;
    }

    @Override public String getId() { return id; }
    @Override public URI getUri() { return uri; }
    @Override public HttpHeaders getHandshakeHeaders() { return headers; }
    @Override public Map<String, Object> getAttributes() { return attributes; }
    @Override public Principal getPrincipal() { return null; } // Principal comes from the one-use STOMP ticket.
    @Override public InetSocketAddress getLocalAddress() { return (InetSocketAddress) channel.localAddress(); }
    @Override public InetSocketAddress getRemoteAddress() { return (InetSocketAddress) channel.remoteAddress(); }
    @Override public String getAcceptedProtocol() { return protocol; }
    @Override public List<WebSocketExtension> getExtensions() { return List.of(); }
    @Override public void setTextMessageSizeLimit(int limit) { textLimit = limit; }
    @Override public int getTextMessageSizeLimit() { return textLimit; }
    @Override public void setBinaryMessageSizeLimit(int limit) { binaryLimit = limit; }
    @Override public int getBinaryMessageSizeLimit() { return binaryLimit; }
    @Override public boolean isOpen() { return open.get() && channel.isActive(); }

    @Override
    public void sendMessage(WebSocketMessage<?> message) throws IOException {
        if (!isOpen()) throw new IOException("WebSocket is closed");
        int bytes = message.getPayloadLength();
        int frames = pendingFrames.incrementAndGet();
        int queued = pendingBytes.addAndGet(bytes);
        if (frames > 256 || queued > queueBytes || !channel.isWritable()) {
            releasePending(bytes);
            org.slf4j.LoggerFactory.getLogger(NettyWebSocketSession.class).warn(
                    "CHAT_OUTBOUND_LIMIT session={} frames={} bytes={} writable={}", id, frames, queued, channel.isWritable());
            close(CloseStatus.SESSION_NOT_RELIABLE.withReason("outbound_queue_limit"));
            throw new IOException("WebSocket outbound queue limit exceeded");
        }
        WebSocketFrame frame;
        try {
            if (message instanceof TextMessage text) {
                frame = new TextWebSocketFrame(text.isLast(), 0, text.getPayload());
            } else if (message instanceof PingMessage ping) {
                frame = new PingWebSocketFrame(Unpooled.wrappedBuffer(copy(ping.getPayload())));
            } else if (message instanceof PongMessage pong) {
                frame = new PongWebSocketFrame(Unpooled.wrappedBuffer(copy(pong.getPayload())));
            } else {
                throw new IOException("Only text STOMP messages are supported");
            }
        } catch (Exception error) {
            releasePending(bytes);
            throw error;
        }
        channel.writeAndFlush(frame).addListener(future -> {
            releasePending(bytes);
            if (!future.isSuccess()) close(CloseStatus.SERVER_ERROR.withReason("write_failed"));
        });
    }

    private static byte[] copy(ByteBuffer buffer) {
        var duplicate = buffer.duplicate();
        byte[] bytes = new byte[duplicate.remaining()];
        duplicate.get(bytes);
        return bytes;
    }

    private void releasePending(int bytes) {
        pendingBytes.addAndGet(-bytes);
        pendingFrames.decrementAndGet();
    }

    CloseStatus closeStatus() { return closeStatus; }

    void peerClosed(CloseStatus status) {
        org.slf4j.LoggerFactory.getLogger(NettyWebSocketSession.class).info(
                "CHAT_CLOSE session={} source=peer code={}", id, status.getCode());
        closeStatus = status;
        open.set(false);
        forceCloseAfterTimeout();
    }

    @Override public void close() { close(CloseStatus.NORMAL); }

    @Override
    public void close(CloseStatus status) {
        if (open.compareAndSet(true, false)) {
            // Reasons can come from STOMP errors. Log only code and counters, never arbitrary reason text.
            org.slf4j.LoggerFactory.getLogger(NettyWebSocketSession.class).info(
                    "CHAT_CLOSE session={} source=server code={} pendingFrames={} pendingBytes={}",
                    id, status.getCode(), pendingFrames.get(), pendingBytes.get());
            closeStatus = status;
            channel.writeAndFlush(new CloseWebSocketFrame(status.getCode(), status.getReason()))
                    .addListener(ChannelFutureListener.CLOSE);
            forceCloseAfterTimeout();
        }
    }

    private void forceCloseAfterTimeout() {
        // Both local and peer-initiated close replies can stall behind pending writes.
        channel.eventLoop().schedule(() -> { if (channel.isOpen()) channel.close(); },
                1, java.util.concurrent.TimeUnit.SECONDS);
    }
}
