package com.example.chat.chat;

import java.security.Principal;
import com.example.chat.auth.SessionMapper;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.stereotype.Component;

@Component
public class ChatSocketAuthorization implements ChannelInterceptor {
    private final WebSocketTicketService tickets;
    private final UserDirectory users;
    private final SessionMapper sessions;
    private final ChatMapper chats;
    private final com.fasterxml.jackson.databind.ObjectMapper json;
    private final com.example.chat.routes.ConnectionRegistry registry;
    private final DeliveryLatencyRecorder latency;
    private final ThreadLocal<Long> frameReceived = new ThreadLocal<>();
    private final Map<String, SocketUser> connections = new ConcurrentHashMap<>();
    private final Map<Long, java.util.Set<String>> connectionsByUser = new ConcurrentHashMap<>();
    private final Map<String, org.springframework.web.socket.WebSocketSession> transports=new ConcurrentHashMap<>();

    public void opened(org.springframework.web.socket.WebSocketSession session) { transports.put(session.getId(),session); }
    public void closed(String id) { transports.remove(id); removeConnection(id); registry.disconnected(id); }
    public boolean authenticated(String id) { return connections.containsKey(id); }
    public void frameStarted(long receivedNanos) { frameReceived.set(receivedNanos); }
    public void frameFinished() { frameReceived.remove(); }

    public java.util.Set<String> authorizedOnlineUsers(long conversationId,long seq) {
        var result=new java.util.HashSet<String>();
        for(long member:chats.findMemberIds(conversationId)) {
            var candidates=connectionsByUser.get(member);
            if(candidates==null) continue;
            for(String id:candidates) {
                var user=connections.get(id);
                var transport=transports.get(id);
                if(user==null||user.userId()!=member||transport==null||!transport.isOpen()) continue;
                // SQL remains authoritative; the local index only narrows the connection search.
                if(sessions.canDeliver(user.sessionHash(),user.userId(),conversationId,seq)) {
                    result.add(user.username());
                    break;
                }
            }
        }
        return result;
    }
    private void removeConnection(String id) {
        var user=connections.remove(id);
        if(user!=null) removeUserConnection(user.userId(),id);
    }
    private void removeUserConnection(long user,String id) {
        connectionsByUser.computeIfPresent(user,(ignored,ids)-> {
            ids.remove(id);
            return ids.isEmpty()?null:ids;
        });
    }
    public int authenticatedConnections() { return connections.size(); }

    @org.springframework.transaction.event.TransactionalEventListener
    public void revoked(com.example.chat.auth.SessionsRevoked event) {
        connections.forEach((id,user)-> {
            if(event.hashes().contains(user.sessionHash())) {
                var transport=transports.get(id);
                try { if(transport!=null) transport.close(org.springframework.web.socket.CloseStatus.POLICY_VIOLATION); }
                catch(java.io.IOException ignored) { /* 数据库校验仍会拒绝后续收发。 */ }
            }
        });
    }

    public ChatSocketAuthorization(WebSocketTicketService tickets, UserDirectory users, SessionMapper sessions,
            ChatMapper chats, com.fasterxml.jackson.databind.ObjectMapper json, com.example.chat.routes.ConnectionRegistry registry,
            DeliveryLatencyRecorder latency) {
        this.tickets = tickets;
        this.users = users;
        this.sessions = sessions;
        this.chats = chats;
        this.json = json;
        this.registry = registry;
        this.latency = latency;
    }

    @Override
    public Message<?> preSend(Message<?> message, MessageChannel channel) {
        Long arrival = frameReceived.get();
        long receivedNanos = arrival == null ? System.nanoTime() : arrival;
        StompHeaderAccessor headers = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
        if (headers == null || headers.getCommand() == null) return message;
        StompCommand command = headers.getCommand();
        if (command == StompCommand.CONNECT) {
            String ticket = headers.getFirstNativeHeader("x-chat-ticket");
            var granted = tickets.consume(ticket);
            long userId = granted.userId();
            String username = users.usernameForId(userId);
            if (username == null) throw new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,
                    "INVALID_WS_TICKET", "实时连接凭证无效，请重新登录");
            var principal = new SocketUser(username, userId, granted.sessionHash());
            requireActive(principal);
            headers.setUser(principal);
            var previous=connections.put(headers.getSessionId(), principal);
            if(previous!=null) removeUserConnection(previous.userId(),headers.getSessionId());
            connectionsByUser.compute(userId,(ignored,ids)-> {
                if(ids==null) ids=new java.util.concurrent.ConcurrentSkipListSet<>();
                ids.add(headers.getSessionId());
                return ids;
            });
            String id=headers.getSessionId();
            registry.connected(id,userId,sessions.deviceId(principal.sessionHash()),sessions.browserStateId(principal.sessionHash()),()-> {
                var transport=transports.get(id);
                return connections.get(id)==principal && transport!=null && transport.isOpen() && sessions.findUser(principal.sessionHash())!=null;
            });
            return message;
        }
        if (command == StompCommand.DISCONNECT) {
            removeConnection(headers.getSessionId());
            registry.disconnected(headers.getSessionId());
            return message;
        }
        if (command == StompCommand.UNSUBSCRIBE) return message;
        Principal user = headers.getUser();
        if (user == null) throw new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,
                "NOT_AUTHENTICATED", "请先登录后连接实时聊天");
        if (!(user instanceof SocketUser socketUser)) throw new IllegalStateException("Unexpected WebSocket principal");
        requireActive(socketUser);

        String destination = headers.getDestination();
        if (latency.enabled() && command == StompCommand.SEND && "/app/chat/send".equals(destination)) {
            try {
                var body = message.getPayload() instanceof byte[] bytes ? json.readTree(bytes) : json.valueToTree(message.getPayload());
                latency.received(socketUser.userId(), body.path("clientMessageId").asText(), receivedNanos);
            } catch (java.io.IOException ignored) { /* Invalid JSON is handled by the existing message converter. */ }
        }
        boolean allowed = switch (command) {
            case SEND -> "/app/chat/send".equals(destination) || "/app/chat/ready".equals(destination);
            case SUBSCRIBE -> "/user/queue/messages".equals(destination)
                    || "/user/queue/receipts".equals(destination)
                    || "/user/queue/ready".equals(destination)
                    || "/user/queue/errors".equals(destination);
            default -> false;
        };
        if (!allowed) throw new ChatException(org.springframework.http.HttpStatus.FORBIDDEN,
                "DESTINATION_FORBIDDEN", "不允许访问该实时消息地址");
        return message;
    }

    public Message<?> outbound(Message<?> message, MessageChannel channel) {
        var headers = org.springframework.messaging.simp.SimpMessageHeaderAccessor.wrap(message);
        if (headers.getMessageType() != org.springframework.messaging.simp.SimpMessageType.MESSAGE) return message;
        SocketUser user = connections.get(headers.getSessionId());
        if (user == null) return null;
        try {
            String destination=headers.getDestination();
            // 每人仍只订阅自己的队列；实际投递时再检查群状态、当前成员和本次加入起点。
            if(destination!=null && (destination.startsWith("/queue/messages") || destination.startsWith("/queue/receipts"))) {
                var payload=message.getPayload();
                var body=payload instanceof byte[] bytes ? json.readTree(bytes) : json.valueToTree(payload);
                if(destination.startsWith("/queue/messages")) {
                    if(!sessions.canDeliver(user.sessionHash(),user.userId(),
                            Long.parseLong(body.path("conversationId").asText()),Long.parseLong(body.path("seq").asText()))) return null;
                } else if(!sessions.canDeliverMessage(user.sessionHash(),user.userId(),Long.parseLong(body.path("messageId").asText()))) return null;
            } else requireActive(user);
            return message;
        }
        catch (Exception exception) { return null; }
    }

    private void requireActive(SocketUser user) {
        var account = sessions.findUser(user.sessionHash());
        if (account == null || account.id() != user.userId()) throw new ChatException(
                org.springframework.http.HttpStatus.UNAUTHORIZED, "SESSION_EXPIRED", "登录已失效，请重新登录");
    }

    public record SocketUser(String username, long userId, String sessionHash) implements Principal {
        @Override public String getName() { return username; }
    }
}
