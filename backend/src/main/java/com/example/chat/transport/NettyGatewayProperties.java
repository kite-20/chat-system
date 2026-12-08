package com.example.chat.transport;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties("app.netty")
public record NettyGatewayProperties(
        @DefaultValue("true") boolean enabled,
        @DefaultValue("127.0.0.1") String host,
        @DefaultValue("8081") int port,
        @DefaultValue("65536") int maxMessageBytes,
        @DefaultValue("256") int inboundQueueFrames,
        @DefaultValue("262144") int queueBytes,
        @DefaultValue("10000") int handshakeTimeoutMs,
        @DefaultValue("10000") int writeTimeoutMs,
        @DefaultValue("65536") int socketSendBufferBytes,
        @DefaultValue("512") int maxConnections,
        @DefaultValue({"http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:4173"}) List<String> allowedOrigins) {
    public NettyGatewayProperties {
        if (host == null || port < 0 || port > 65535 || maxMessageBytes < 1024 || maxMessageBytes > 1024 * 1024
                || inboundQueueFrames < 1 || inboundQueueFrames > 4096 || queueBytes < maxMessageBytes
                || queueBytes > 16 * 1024 * 1024 || handshakeTimeoutMs < 100 || handshakeTimeoutMs > 60000
                || writeTimeoutMs < 100 || writeTimeoutMs > 60000
                || socketSendBufferBytes < 1024 || socketSendBufferBytes > 1024 * 1024
                || maxConnections < 1 || maxConnections > 10000
                || allowedOrigins == null || allowedOrigins.isEmpty() || allowedOrigins.contains("*")) {
            throw new IllegalArgumentException("Invalid Netty transport limits");
        }
        allowedOrigins = List.copyOf(allowedOrigins);
    }
}
