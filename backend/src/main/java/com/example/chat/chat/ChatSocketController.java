package com.example.chat.chat;

import java.security.Principal;
import org.springframework.messaging.handler.annotation.MessageExceptionHandler;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.handler.annotation.Payload;
import org.springframework.messaging.handler.annotation.Header;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.simp.SimpMessageType;
import org.springframework.messaging.simp.annotation.SendToUser;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Controller;

@Controller
@MessageMapping("/chat")
public class ChatSocketController {
    private final ChatService chats;
    private final UserDirectory users;
    private final SimpMessagingTemplate messaging;

    public ChatSocketController(ChatService chats, UserDirectory users, SimpMessagingTemplate messaging) {
        this.chats = chats;
        this.users = users;
        this.messaging = messaging;
    }

    @MessageMapping("/ready")
    @SendToUser(value = "/queue/ready", broadcast = false)
    public java.util.Map<String, String> ready() { return java.util.Map.of("status", "READY"); }

    @MessageMapping("/send")
    public void send(@Payload ChatDtos.SendMessageRequest request, Principal sender,
            @Header("simpSessionId") String sessionId) {
        try {
            process(request, sender, sessionId);
        } catch (ChatException exception) {
            reply(sender, sessionId, "/queue/errors",
                    new ChatDtos.ChatError(exception.code(), exception.getMessage(), request.clientMessageId(), exception.retryAfterMs()));
        } catch (org.springframework.dao.DataAccessException | org.springframework.transaction.TransactionException exception) {
            reply(sender, sessionId, "/queue/errors",
                    new ChatDtos.ChatError("DATABASE_UNAVAILABLE", "数据库暂时不可用，消息未确认保存，请稍后重试", request.clientMessageId()));
        }
    }

    private void process(ChatDtos.SendMessageRequest request, Principal sender, String sessionId) {
        Long senderId = users.idForUsername(sender.getName());
        if (senderId == null) throw new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,
                "NOT_AUTHENTICATED", "请重新登录后发送消息");
        long conversationId;
        try { conversationId = Long.parseLong(request.conversationId()); }
        catch (RuntimeException exception) { throw new ChatException(org.springframework.http.HttpStatus.BAD_REQUEST,
                "INVALID_CONVERSATION", "会话编号无效"); }
        if(!(sender instanceof ChatSocketAuthorization.SocketUser socketUser))
            throw new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,"NOT_AUTHENTICATED","请重新登录");
        ChatService.StoredMessage saved = chats.sendAuthenticated(socketUser, conversationId, request);
        // 消息广播由持久Outbox负责；这里只返回事务已保存回执。
        reply(sender, sessionId, "/queue/receipts",
                new ChatDtos.SendReceipt(request.clientMessageId(), saved.message().id(), saved.message().seq(), "SAVED"));
    }

    private void reply(Principal sender, String sessionId, String destination, Object payload) {
        var headers = SimpMessageHeaderAccessor.create(SimpMessageType.MESSAGE);
        headers.setSessionId(sessionId);
        headers.setLeaveMutable(true);
        messaging.convertAndSendToUser(sender.getName(), destination, payload, headers.getMessageHeaders());
    }

    @MessageExceptionHandler(ChatException.class)
    @SendToUser(value = "/queue/errors", broadcast = false)
    public ChatDtos.ChatError error(ChatException exception) {
        return new ChatDtos.ChatError(exception.code(), exception.getMessage(), null);
    }
}
