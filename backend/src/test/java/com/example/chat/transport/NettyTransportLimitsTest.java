package com.example.chat.transport;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.example.chat.chat.ChatSocketAuthorization;
import io.netty.channel.*;
import io.netty.channel.embedded.EmbeddedChannel;
import io.netty.handler.codec.http.websocketx.*;
import io.netty.util.ReferenceCountUtil;
import java.net.URI;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.web.socket.*;

class NettyTransportLimitsTest {
    NettyWebSocketSession session(EmbeddedChannel channel, int queueBytes) {
        return new NettyWebSocketSession(channel, URI.create("ws://localhost/ws"), new HttpHeaders(),
                "v12.stomp", 65536, queueBytes);
    }

    @Test
    void stalledOutboundWritesAreBoundedAndDoNotCloseAnotherSession() throws Exception {
        var held = new ArrayList<Object>();
        var promises = new ArrayList<ChannelPromise>();
        var slow = new EmbeddedChannel(new ChannelOutboundHandlerAdapter() {
            @Override public void write(ChannelHandlerContext context, Object message, ChannelPromise promise) {
                if (message instanceof TextWebSocketFrame) { held.add(message); promises.add(promise); }
                else context.write(message, promise);
            }
        });
        var healthy = new EmbeddedChannel();
        try {
            var session = session(slow, 4096);
            session.sendMessage(new TextMessage("x".repeat(2048)));
            session.sendMessage(new TextMessage("x".repeat(2048)));
            assertThatThrownBy(() -> session.sendMessage(new TextMessage("x"))).isInstanceOf(java.io.IOException.class);
            assertThat(session.isOpen()).isFalse();
            assertThat(held).hasSize(2);
            var peer = session(healthy, 4096);
            peer.sendMessage(new TextMessage("still online"));
            assertThat(peer.isOpen()).isTrue();
            var sent = (TextWebSocketFrame) healthy.readOutbound();
            assertThat(sent.text()).isEqualTo("still online");
            sent.release();
        } finally {
            promises.forEach(promise -> promise.tryFailure(new java.io.IOException("test cleanup")));
            held.forEach(ReferenceCountUtil::release);
            slow.finishAndReleaseAll();
            healthy.finishAndReleaseAll();
        }
    }

    @Test
    void peerCloseAlsoExpiresWhenTheCloseReplyCannotBeWritten() {
        var channel = new EmbeddedChannel();
        try {
            var session = session(channel, 4096);
            session.peerClosed(CloseStatus.NORMAL);
            assertThat(session.isOpen()).isFalse();
            assertThat(channel.isOpen()).isTrue();
            channel.advanceTimeBy(2, TimeUnit.SECONDS);
            channel.runScheduledPendingTasks();
            assertThat(channel.isOpen()).isFalse();
        } finally {
            channel.finishAndReleaseAll();
        }
    }

    @Test
    void inboundOverflowDiscardsQueuedWorkAndCleansUpAfterCurrentHandlerReturns() throws Exception {
        var channel = new EmbeddedChannel();
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var handler = mock(WebSocketHandler.class);
        var authorization = mock(ChatSocketAuthorization.class);
        var session = session(channel, 65536);
        var properties = new NettyGatewayProperties(true, "127.0.0.1", 0, 65536, 1, 65536, 2000, 1000, 4096, 512,
                List.of("http://127.0.0.1:5173"));
        doAnswer(call -> {
            entered.countDown();
            assertThat(Thread.currentThread().isVirtual()).isTrue();
            assertThat(release.await(5, TimeUnit.SECONDS)).isTrue();
            return null;
        }).when(handler).handleMessage(eq(session), any());
        var connection = new NettyStompConnection(session, handler, authorization, properties);
        var worker = Thread.ofVirtual().start(connection);
        try {
            connection.receive(new TextMessage("first"));
            assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
            connection.receive(new TextMessage("queued"));
            connection.receive(new TextMessage("overflow"));
            assertThat(session.isOpen()).isFalse();
            release.countDown();
            worker.join(5000);
            assertThat(worker.isAlive()).isFalse();
            verify(handler, times(1)).handleMessage(eq(session), any());
            verify(authorization, times(1)).frameStarted(anyLong());
            verify(authorization, times(1)).frameFinished();
            verify(handler, times(1)).afterConnectionClosed(eq(session), any());
            verify(authorization, times(1)).closed(session.getId());
        } finally {
            release.countDown();
            connection.stop();
            worker.join(5000);
            channel.finishAndReleaseAll();
        }
    }
}
