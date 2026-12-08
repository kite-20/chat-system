package com.example.chat.chat;

import java.time.Instant;
import java.util.List;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public final class ChatDtos {
    private ChatDtos() {}

    public record ConversationView(String id, String partnerId, String partnerUsername,
            String partnerNickname, String lastSeq, String type, String title, String ownerId,
            String membershipVersion, String joinedSeq) {
        public ConversationView(String id, String partnerId, String partnerUsername, String partnerNickname, String lastSeq) {
            this(id, partnerId, partnerUsername, partnerNickname, lastSeq, "DIRECT", partnerNickname, null, "1", "0");
        }
    }
    public record MessageView(String id, String conversationId, String seq, String senderId,
            String senderUsername, String senderNickname, String clientMessageId, String content, Instant createdAt) {}
    public record MessagePage(List<MessageView> messages, boolean hasMore, String nextBeforeSeq,
            String snapshotSeq, String membershipVersion, String joinedSeq) {}
    public record SyncPage(List<MessageView> messages, boolean hasMore, String nextAfterSeq,
            String throughSeq, String membershipVersion, String joinedSeq) {}
    public record SendMessageRequest(String conversationId, @Pattern(regexp = "[0-9a-fA-F-]{36}") String clientMessageId,
            @NotBlank @Size(max = 2000) String content) {}
    public record SendReceipt(String clientMessageId, String messageId, String seq, String status) {}
    public record ChatError(String code, String message, String clientMessageId, Long retryAfterMs) {
        public ChatError(String code, String message, String clientMessageId) {
            this(code, message, clientMessageId, null);
        }
    }

    public static MessageView view(ChatMapper.MessageRow row) {
        return new MessageView(Long.toString(row.id()), Long.toString(row.conversationId()),
                Long.toString(row.seq()), Long.toString(row.senderId()), row.senderUsername(),
                row.senderNickname(), row.clientMessageId(), row.content(), row.createdAt());
    }
}
