package com.example.chat.transport;

import com.example.chat.chat.ChatSocketAuthorization;
import java.util.concurrent.ArrayBlockingQueue;
import org.slf4j.LoggerFactory;
import org.springframework.web.socket.*;

/** One ordered, bounded inbox per connection; blocking SQL never runs on a Netty I/O thread. */
final class NettyStompConnection implements Runnable {
    private record InboundFrame(TextMessage message, long receivedNanos) {}
    private static final InboundFrame STOP = new InboundFrame(new TextMessage(""), 0);
    private final NettyWebSocketSession session;
    private final WebSocketHandler handler;
    private final ChatSocketAuthorization authorization;
    private final ArrayBlockingQueue<InboundFrame> inbox;
    private final int maxBytes;
    private int queuedBytes;
    private volatile boolean stopped;

    NettyStompConnection(NettyWebSocketSession session, WebSocketHandler handler,
            ChatSocketAuthorization authorization, NettyGatewayProperties properties) {
        this.session = session;
        this.handler = handler;
        this.authorization = authorization;
        this.inbox = new ArrayBlockingQueue<>(properties.inboundQueueFrames());
        this.maxBytes = properties.queueBytes();
    }

    void receive(TextMessage message) {
        long receivedNanos = System.nanoTime();
        synchronized (inbox) {
            if (stopped || !session.isOpen()) return;
            int bytes = message.getPayloadLength();
            if (queuedBytes + bytes > maxBytes || !inbox.offer(new InboundFrame(message, receivedNanos))) {
                LoggerFactory.getLogger(NettyStompConnection.class).warn(
                        "CHAT_INBOX_LIMIT session={} frames={} bytes={} incomingBytes={}",
                        session.getId(), inbox.size(), queuedBytes, bytes);
                session.close(CloseStatus.POLICY_VIOLATION.withReason("inbound_queue_limit"));
                stop();
                return;
            }
            queuedBytes += bytes;
        }
    }

    void stop() {
        synchronized (inbox) {
            stopped = true;
            inbox.clear();
            queuedBytes = 0;
            inbox.offer(STOP);
        }
    }

    @Override
    public void run() {
        try {
            authorization.opened(session);
            handler.afterConnectionEstablished(session);
            while (!stopped && session.isOpen()) {
                InboundFrame frame = inbox.take();
                synchronized (inbox) {
                    if (stopped || frame == STOP) break;
                    queuedBytes -= frame.message().getPayloadLength();
                }
                authorization.frameStarted(frame.receivedNanos());
                try { handler.handleMessage(session, frame.message()); }
                finally { authorization.frameFinished(); }
            }
        } catch (Exception error) {
            try { handler.handleTransportError(session, error); }
            catch (Exception ignored) { /* The connection is closed and removed below. */ }
            Throwable root = error;
            while (root.getCause() != null && root.getCause() != root) root = root.getCause();
            LoggerFactory.getLogger(NettyStompConnection.class).warn(
                    "CHAT_HANDLER_ERROR session={} type={} rootType={}",
                    session.getId(), error.getClass().getSimpleName(), root.getClass().getSimpleName());
            session.close(CloseStatus.SERVER_ERROR.withReason("stomp_handler_error"));
        } finally {
            stop();
            try {
                session.close(CloseStatus.GOING_AWAY);
                handler.afterConnectionClosed(session, session.closeStatus());
            } catch (Exception error) {
                LoggerFactory.getLogger(NettyStompConnection.class).debug("STOMP cleanup: {}", error.getClass().getSimpleName());
            } finally {
                authorization.closed(session.getId());
            }
        }
    }
}
