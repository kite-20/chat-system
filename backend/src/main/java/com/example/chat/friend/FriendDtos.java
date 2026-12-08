package com.example.chat.friend;

import java.time.Instant;

public final class FriendDtos {
    private FriendDtos() {}
    public record Person(String id, String username, String nickname) {}
    public record SearchResult(String id, String username, String nickname, String relationship) {}
    public record RequestView(String id, String senderId, String senderUsername, String senderNickname,
            String receiverId, String receiverUsername, String receiverNickname,
            String status, Instant createdAt, Instant decidedAt) {}
    public record ApplyRequest(String targetUserId, String clientRequestId) {}
}
