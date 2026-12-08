package com.example.chat.transport;

import com.example.chat.chat.ChatSocketAuthorization;
import io.netty.bootstrap.ServerBootstrap;
import io.netty.channel.*;
import io.netty.channel.group.*;
import io.netty.channel.nio.NioEventLoopGroup;
import io.netty.channel.socket.SocketChannel;
import io.netty.channel.socket.nio.NioServerSocketChannel;
import io.netty.handler.codec.http.*;
import io.netty.handler.codec.http.websocketx.*;
import io.netty.handler.timeout.IdleStateEvent;
import io.netty.handler.timeout.IdleStateHandler;
import io.netty.handler.timeout.WriteTimeoutHandler;
import io.netty.util.concurrent.GlobalEventExecutor;
import java.net.InetSocketAddress;
import java.net.URI;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;
import org.springframework.http.HttpHeaders;
import org.springframework.web.socket.*;

public final class NettyWebSocketServer implements SmartLifecycle {
    private final WebSocketHandler stomp;
    private final ChatSocketAuthorization authorization;
    private final NettyGatewayProperties properties;
    private final ChannelGroup clients = new DefaultChannelGroup(GlobalEventExecutor.INSTANCE);
    private final ConcurrentHashMap<String, Thread> workers = new ConcurrentHashMap<>();
    private final java.util.concurrent.Semaphore admission;
    private final java.util.concurrent.atomic.AtomicLong rejected = new java.util.concurrent.atomic.AtomicLong();
    private EventLoopGroup acceptors;
    private EventLoopGroup io;
    private Channel listener;
    private volatile boolean running;

    public NettyWebSocketServer(WebSocketHandler stomp, ChatSocketAuthorization authorization,
            NettyGatewayProperties properties) {
        this.stomp = stomp;
        this.authorization = authorization;
        this.properties = properties;
        this.admission = new java.util.concurrent.Semaphore(properties.maxConnections());
    }

    @Override public int getPhase() { return 100; } // Start after the broker, stop accepting before it stops.
    @Override public boolean isRunning() { return running; }
    public int port() { return listener == null ? -1 : ((InetSocketAddress) listener.localAddress()).getPort(); }
    public int connections() { return clients.size(); }
    public long rejectedConnections() { return rejected.get(); }

    @Override
    public synchronized void start() {
        if (running || !properties.enabled()) return;
        acceptors = new NioEventLoopGroup(1, new io.netty.util.concurrent.DefaultThreadFactory("chat-netty-accept"));
        io = new NioEventLoopGroup(2, new io.netty.util.concurrent.DefaultThreadFactory("chat-netty-io"));
        try {
            listener = new ServerBootstrap().group(acceptors, io).channel(NioServerSocketChannel.class)
                    .childOption(ChannelOption.TCP_NODELAY, true)
                    .childOption(ChannelOption.SO_SNDBUF, properties.socketSendBufferBytes())
                    .childOption(ChannelOption.WRITE_BUFFER_WATER_MARK,
                            new WriteBufferWaterMark(properties.queueBytes() / 2, properties.queueBytes()))
                    .childHandler(new ChannelInitializer<SocketChannel>() {
                        @Override protected void initChannel(SocketChannel channel) {
                            if (!admission.tryAcquire()) {
                                rejected.incrementAndGet();
                                channel.close();
                                return;
                            }
                            channel.closeFuture().addListener(future -> admission.release());
                            clients.add(channel);
                            channel.pipeline()
                                    .addLast("writeDeadline", new WriteTimeoutHandler(properties.writeTimeoutMs(), TimeUnit.MILLISECONDS))
                                    .addLast("handshakeIdle", new IdleStateHandler(0, 0, properties.handshakeTimeoutMs(), TimeUnit.MILLISECONDS))
                                    .addLast(new HttpServerCodec())
                                    .addLast(new HttpObjectAggregator(8192))
                                    .addLast(new UpgradeGuard())
                                    .addLast("writeGuard", new WebSocketWriteGuard(properties.queueBytes()))
                                    .addLast(new WebSocketServerProtocolHandler(WebSocketServerProtocolConfig.newBuilder()
                                            .websocketPath("/ws").subprotocols("v12.stomp,v11.stomp,v10.stomp")
                                            .maxFramePayloadLength(properties.maxMessageBytes())
                                            .handshakeTimeoutMillis(properties.handshakeTimeoutMs())
                                            .handleCloseFrames(false).build()))
                                    .addLast(new WebSocketFrameAggregator(properties.maxMessageBytes()))
                                    .addLast(new StompBridge());
                        }
                    }).bind(properties.host(), properties.port()).syncUninterruptibly().channel();
            running = true;
            LoggerFactory.getLogger(NettyWebSocketServer.class).info("Netty STOMP WebSocket listening on {}:{}/ws",
                    properties.host(), port());
        } catch (RuntimeException error) {
            stop();
            throw new IllegalStateException("Cannot start Netty WebSocket listener", error);
        }
    }

    @Override
    public synchronized void stop() {
        running = false;
        if (listener != null) listener.close().awaitUninterruptibly();
        clients.close().awaitUninterruptibly();
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        for (Thread worker : workers.values()) {
            long remaining = deadline - System.nanoTime();
            if (remaining <= 0) break;
            try { worker.join(Math.max(1, TimeUnit.NANOSECONDS.toMillis(remaining))); }
            catch (InterruptedException error) { Thread.currentThread().interrupt(); break; }
        }
        if (io != null) io.shutdownGracefully(0, 3, TimeUnit.SECONDS).awaitUninterruptibly();
        if (acceptors != null) acceptors.shutdownGracefully(0, 3, TimeUnit.SECONDS).awaitUninterruptibly();
        listener = null;
        io = null;
        acceptors = null;
    }

    private final class UpgradeGuard extends SimpleChannelInboundHandler<FullHttpRequest> {
        @Override
        protected void channelRead0(ChannelHandlerContext context, FullHttpRequest request) {
            HttpResponseStatus rejected = null;
            if (!request.decoderResult().isSuccess() || request.method() != HttpMethod.GET) rejected = HttpResponseStatus.BAD_REQUEST;
            else if (!"/ws".equals(request.uri())) rejected = HttpResponseStatus.NOT_FOUND;
            else {
                String origin = request.headers().get(HttpHeaderNames.ORIGIN);
                // Native clients may omit Origin, but still need a valid one-use CONNECT ticket.
                if (origin != null && !properties.allowedOrigins().contains(origin)) rejected = HttpResponseStatus.FORBIDDEN;
            }
            if (rejected == null) {
                context.fireChannelRead(request.retain());
            } else {
                var response = new DefaultFullHttpResponse(HttpVersion.HTTP_1_1, rejected);
                response.headers().setInt(HttpHeaderNames.CONTENT_LENGTH, 0);
                context.writeAndFlush(response).addListener(ChannelFutureListener.CLOSE);
            }
        }
    }

    private final class StompBridge extends SimpleChannelInboundHandler<WebSocketFrame> {
        private NettyWebSocketSession session;
        private NettyStompConnection connection;

        @Override
        public void userEventTriggered(ChannelHandlerContext context, Object event) throws Exception {
            if (event instanceof WebSocketServerProtocolHandler.HandshakeComplete handshake) {
                context.pipeline().remove("handshakeIdle");
                HttpHeaders headers = new HttpHeaders();
                handshake.requestHeaders().forEach(entry -> {
                    // Cookies and credentials are not needed by the STOMP adapter.
                    if (!entry.getKey().equalsIgnoreCase("Cookie") && !entry.getKey().equalsIgnoreCase("Authorization"))
                        headers.add(entry.getKey(), entry.getValue());
                });
                var address = (InetSocketAddress) context.channel().localAddress();
                var uri = new URI("ws", null, address.getHostString(), address.getPort(), "/ws", null, null);
                session = new NettyWebSocketSession(context.channel(), uri,
                        headers, handshake.selectedSubprotocol(), properties.maxMessageBytes(), properties.queueBytes());
                connection = new NettyStompConnection(session, stomp, authorization, properties);
                var worker = Thread.ofVirtual().name("chat-stomp-" + session.getId()).unstarted(() -> {
                    try { connection.run(); }
                    finally { workers.remove(session.getId()); }
                });
                workers.put(session.getId(), worker);
                worker.start();
                var authenticationDeadline = context.executor().schedule(() -> {
                    if (session.isOpen() && !authorization.authenticated(session.getId())) {
                        LoggerFactory.getLogger(NettyWebSocketServer.class).warn("CHAT_AUTH_TIMEOUT session={}", session.getId());
                        session.close(CloseStatus.POLICY_VIOLATION.withReason("authentication_timeout"));
                    }
                }, properties.handshakeTimeoutMs(), TimeUnit.MILLISECONDS);
                context.channel().closeFuture().addListener(future -> authenticationDeadline.cancel(false));
            } else if (event instanceof IdleStateEvent) {
                LoggerFactory.getLogger(NettyWebSocketServer.class).info(
                        "CHAT_HANDSHAKE_TIMEOUT channel={}", context.channel().id().asShortText());
                context.close();
            } else {
                super.userEventTriggered(context, event);
            }
        }

        @Override
        protected void channelRead0(ChannelHandlerContext context, WebSocketFrame frame) {
            if (session == null) { context.close(); return; }
            if (frame instanceof TextWebSocketFrame text) {
                connection.receive(new TextMessage(text.text()));
            } else if (frame instanceof CloseWebSocketFrame close) {
                session.peerClosed(close.statusCode() < 0 ? CloseStatus.NORMAL : new CloseStatus(close.statusCode(), close.reasonText()));
                connection.stop();
                context.writeAndFlush(frame.retain()).addListener(ChannelFutureListener.CLOSE);
            } else {
                session.close(CloseStatus.NOT_ACCEPTABLE);
            }
        }

        @Override public void channelInactive(ChannelHandlerContext context) {
            if (session != null) LoggerFactory.getLogger(NettyWebSocketServer.class).info(
                    "CHAT_INACTIVE session={} code={}", session.getId(), session.closeStatus().getCode());
            if (connection != null) connection.stop();
        }

        @Override public void exceptionCaught(ChannelHandlerContext context, Throwable error) {
            LoggerFactory.getLogger(NettyWebSocketServer.class).warn(
                    "CHAT_TRANSPORT_ERROR session={} type={}",
                    session == null ? "handshake" : session.getId(), error.getClass().getSimpleName());
            if (session != null) session.close(error instanceof io.netty.handler.codec.TooLongFrameException
                    ? CloseStatus.TOO_BIG_TO_PROCESS : CloseStatus.PROTOCOL_ERROR);
            else context.close();
        }
    }
}
