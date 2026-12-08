package com.example.chat.transport;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.example.chat.chat.ChatSocketAuthorization;
import java.net.*;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.WebSocketHandler;

class NettyAdmissionTest {
    @Test void handshakeConnectionsConsumePermitsAndClosingOneAllowsANewConnection() throws Exception {
        var properties = new NettyGatewayProperties(true,"127.0.0.1",0,65536,256,262144,10000,
                10000,65536,2,List.of("http://127.0.0.1:5173"));
        var server = new NettyWebSocketServer(mock(WebSocketHandler.class),mock(ChatSocketAuthorization.class),properties);
        server.start();
        try (var first = socket(server); var second = socket(server)) {
            NettySlowReaderTest.await(() -> server.connections() == 2, 3000);
            try (var refused = socket(server)) {
                refused.setSoTimeout(3000);
                assertThat(refused.getInputStream().read()).isEqualTo(-1);
                assertThat(server.rejectedConnections()).isEqualTo(1);
                assertThat(server.connections()).isEqualTo(2);
            }
            first.close();
            NettySlowReaderTest.await(() -> server.connections() == 1, 3000);
            try (var replacement = socket(server)) {
                NettySlowReaderTest.await(() -> server.connections() == 2, 3000);
                assertThat(replacement.isConnected()).isTrue();
                assertThat(server.rejectedConnections()).isEqualTo(1);
            }
        } finally { server.stop(); }
        server.start();
        try (var restarted = socket(server)) {
            NettySlowReaderTest.await(() -> server.connections() == 1, 3000);
        } finally { server.stop(); }
    }

    private java.net.Socket socket(NettyWebSocketServer server) throws Exception {
        var socket = new Socket();
        socket.connect(new InetSocketAddress("127.0.0.1",server.port()),3000);
        return socket;
    }
}
