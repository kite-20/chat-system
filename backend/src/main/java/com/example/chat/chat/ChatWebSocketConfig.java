package com.example.chat.chat;

import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.DependsOn;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import com.example.chat.transport.NettyGatewayProperties;
import com.example.chat.transport.NettyWebSocketServer;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.messaging.StompSubProtocolHandler;
import org.springframework.web.socket.messaging.SubProtocolWebSocketHandler;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.messaging.simp.config.ChannelRegistration;
import org.springframework.messaging.simp.config.MessageBrokerRegistry;
import org.springframework.web.socket.config.annotation.EnableWebSocketMessageBroker;
import org.springframework.web.socket.config.annotation.StompEndpointRegistry;
import org.springframework.web.socket.config.annotation.WebSocketMessageBrokerConfigurer;

@Configuration
@EnableWebSocketMessageBroker
@EnableConfigurationProperties({NettyGatewayProperties.class, MessageCapacityProperties.class})
public class ChatWebSocketConfig implements WebSocketMessageBrokerConfigurer {
    private final ChatSocketAuthorization authorization;
    private final MessageCapacityProperties capacity;
    private final com.example.chat.health.PipelineTimings timings;

    public ChatWebSocketConfig(ChatSocketAuthorization authorization, MessageCapacityProperties capacity,
            com.example.chat.health.PipelineTimings timings) {
        this.authorization = authorization;
        this.capacity = capacity;
        this.timings = timings;
    }

    @Override
    public void configureMessageBroker(MessageBrokerRegistry registry) {
        registry.setApplicationDestinationPrefixes("/app");
        registry.setUserDestinationPrefix("/user");
        registry.enableSimpleBroker("/queue").setHeartbeatValue(new long[]{10000,10000})
                .setTaskScheduler(chatHeartbeatScheduler());
        // The browser restores sequence order and deduplicates IDs. Avoid the framework's unbounded per-session queue.
        registry.setPreservePublishOrder(false);
    }

    @Bean
    public ThreadPoolTaskScheduler chatHeartbeatScheduler() {
        var scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(1);
        scheduler.setThreadNamePrefix("chat-heartbeat-");
        scheduler.setRemoveOnCancelPolicy(true);
        return scheduler;
    }

    @Override
    public void registerStompEndpoints(StompEndpointRegistry registry) {
        // Netty owns /ws. No second servlet endpoint should bypass its transport limits.
    }

    @Bean
    @DependsOn("stompWebSocketHandlerMapping")
    public NettyWebSocketServer nettyWebSocketServer(
            @Qualifier("subProtocolWebSocketHandler") WebSocketHandler handler,
            ApplicationEventPublisher events, NettyGatewayProperties properties) {
        var stomp = new StompSubProtocolHandler();
        stomp.setApplicationEventPublisher(events);
        stomp.setMessageSizeLimit(properties.maxMessageBytes());
        ((SubProtocolWebSocketHandler) handler).addProtocolHandler(stomp);
        return new NettyWebSocketServer(handler, authorization, properties);
    }

    @Override
    public void configureClientInboundChannel(ChannelRegistration registration) {
        // Finish each frame on its connection worker before taking the next frame.
        // SUBSCRIBE -> READY stays ordered without a second, shared backlog.
        registration.executor(new ConnectionInboundExecutor());
        registration.interceptors(authorization);
        registration.interceptors(new org.springframework.messaging.support.ExecutorChannelInterceptor() {
            @Override public org.springframework.messaging.Message<?> beforeHandle(org.springframework.messaging.Message<?> message,
                    org.springframework.messaging.MessageChannel channel, org.springframework.messaging.MessageHandler handler) {
                // 入站同样可能排队，实际处理前重新检查登录态。
                var headers=org.springframework.messaging.simp.stomp.StompHeaderAccessor.wrap(message);
                if(headers.getCommand()==org.springframework.messaging.simp.stomp.StompCommand.CONNECT ||
                   headers.getCommand()==org.springframework.messaging.simp.stomp.StompCommand.DISCONNECT) return message;
                return authorization.preSend(message,channel);
            }
        });
    }

    @Override
    public void configureWebSocketTransport(org.springframework.web.socket.config.annotation.WebSocketTransportRegistration registration) {
        registration.setSendBufferSizeLimit(256 * 1024).setSendTimeLimit(10000);
    }

    @Override
    public void configureClientOutboundChannel(ChannelRegistration registration) {
        // Spring registers and manages this instance as clientOutboundChannelExecutor.
        registration.taskExecutor(new BoundedChatExecutor(capacity));
        registration.interceptors(new org.springframework.messaging.support.ExecutorChannelInterceptor() {
            @Override public org.springframework.messaging.Message<?> preSend(org.springframework.messaging.Message<?> message,
                    org.springframework.messaging.MessageChannel channel) {
                long started = System.nanoTime();
                try { return authorization.outbound(message, channel); }
                finally { timings.record(com.example.chat.health.PipelineTimings.Stage.OUTBOUND_BEFORE_QUEUE, started); }
            }
            @Override public org.springframework.messaging.Message<?> beforeHandle(org.springframework.messaging.Message<?> message,
                    org.springframework.messaging.MessageChannel channel, org.springframework.messaging.MessageHandler handler) {
                // 出站任务可能排队；在实际处理线程再次校验，不能只用入队时的权限。
                long started = System.nanoTime();
                try { return authorization.outbound(message, channel); }
                finally { timings.record(com.example.chat.health.PipelineTimings.Stage.OUTBOUND_DELIVER, started); }
            }
        });
    }

}
