package com.example.chat.chat;

import static com.example.chat.chat.ChatDtos.view;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ChatService {
    private final ChatMapper chats;
    private final com.example.chat.auth.SessionMapper sessions;
    private final com.example.chat.outbox.OutboxMapper outbox;
    private final DeliveryLatencyRecorder latency;
    private final UserSendLimiter limiter;

    public ChatService(ChatMapper chats, com.example.chat.auth.SessionMapper sessions,com.example.chat.outbox.OutboxMapper outbox,
            DeliveryLatencyRecorder latency, UserSendLimiter limiter) {
        this.chats = chats; this.sessions=sessions; this.outbox=outbox; this.latency=latency; this.limiter=limiter;
    }

    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public StoredMessage sendAuthenticated(ChatSocketAuthorization.SocketUser sender,long conversationId,ChatDtos.SendMessageRequest request) {
        // 与设备撤销串行化：撤销提交后，排队的旧连接发送不能再写消息。
        Long userId=sessions.lockActiveUser(sender.sessionHash());
        if(userId==null || userId!=sender.userId() || sessions.findUser(sender.sessionHash())==null)
            throw new ChatException(HttpStatus.UNAUTHORIZED,"SESSION_EXPIRED","登录已失效，请重新登录");
        return send(userId,conversationId,request);
    }

    public List<ChatDtos.ConversationView> conversations(long userId) {
        return chats.findConversations(userId).stream().map(row -> new ChatDtos.ConversationView(
                Long.toString(row.id()), Long.toString(row.partnerId()), row.partnerUsername(),
                row.partnerNickname(), Long.toString(row.lastSeq()), row.type(), row.title(),
                row.ownerId()==null?null:row.ownerId().toString(), Long.toString(row.membershipVersion()), Long.toString(row.joinedSeq()))).toList();
    }

    @Transactional
    public ChatDtos.MessagePage history(long userId, long conversationId, Long beforeSeq, int requestedLimit) {
        // 与成员变更/发送锁同一行，确保可见范围和本次查询处于同一个权限时点。
        Long snapshot = chats.lockLastSeq(conversationId);
        if (snapshot == null) throw notFound();
        requireMember(userId, conversationId);
        var member = chats.membership(conversationId, userId);
        int limit = Math.max(1, Math.min(requestedLimit, 100));
        long cursor = beforeSeq == null ? Long.MAX_VALUE : beforeSeq;
        List<ChatMapper.MessageRow> rows = chats.findMessages(conversationId, cursor, limit + 1, userId);
        boolean hasMore = rows.size() > limit;
        List<ChatDtos.MessageView> messages = rows.stream().limit(limit).map(ChatDtos::view)
                .sorted(java.util.Comparator.comparingLong(message -> Long.parseLong(message.seq()))).toList();
        String next = messages.isEmpty() ? null : messages.getFirst().seq();
        return new ChatDtos.MessagePage(messages, hasMore, hasMore ? next : null,
                snapshot.toString(), Long.toString(member.membershipVersion()), Long.toString(member.joinedSeq()));
    }

    @Transactional
    public ChatDtos.SyncPage sync(long userId, long conversationId, long afterSeq, Long throughSeq,
            long membershipVersion, int limit) {
        // 与发送和成员操作使用相同的行锁。每一页都重新鉴权，不信任旧游标。
        Long last = chats.lockLastSeq(conversationId);
        if (last == null) throw notFound();
        requireMember(userId, conversationId);
        var member = chats.membership(conversationId, userId);
        if (member.membershipVersion() != membershipVersion)
            throw new ChatException(HttpStatus.CONFLICT, "MEMBERSHIP_CHANGED", "成员身份已变化，请重新打开会话");
        if (limit < 1 || limit > 100 || afterSeq < 0 || afterSeq > last ||
                (throughSeq != null && (throughSeq < afterSeq || throughSeq > last)))
            throw new ChatException(HttpStatus.BAD_REQUEST, "INVALID_SYNC_CURSOR", "补齐游标或每页数量无效，请重新加载会话");
        long upper = throughSeq == null ? last : throughSeq;
        long start = Math.max(afterSeq, Math.max(0, member.joinedSeq() - 1));
        // 固定本轮上界，避免新消息不断到来使补齐永远无法结束。
        List<ChatMapper.MessageRow> rows = chats.findAfter(conversationId, userId, start, upper, limit + 1);
        boolean more = rows.size() > limit;
        var messages = rows.stream().limit(limit).map(ChatDtos::view).toList();
        long next = more ? Long.parseLong(messages.getLast().seq()) : upper;
        return new ChatDtos.SyncPage(messages, more, Long.toString(next), Long.toString(upper),
                Long.toString(member.membershipVersion()), Long.toString(member.joinedSeq()));
    }

    @Transactional(isolation=org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public StoredMessage send(long senderId, long conversationId, ChatDtos.SendMessageRequest request) {
        if (request.clientMessageId() == null || !request.clientMessageId().matches("[0-9a-fA-F-]{36}") ||
                request.content() == null || request.content().isBlank() || request.content().length() > 2000) {
            throw new ChatException(HttpStatus.BAD_REQUEST, "INVALID_MESSAGE", "消息不能为空且最多 2000 个字符");
        }
        String payloadHash = payloadHash(conversationId, request.content());
        Long lastSeq = chats.lockLastSeq(conversationId);
        if (lastSeq == null) throw notFound();
        requireMember(senderId, conversationId);
        ChatMapper.MessageRow previous = chats.findByClientId(senderId, request.clientMessageId());
        if (previous != null) {
            if (previous.conversationId() != conversationId || !previous.payloadHash().equals(payloadHash)) {
                throw new ChatException(HttpStatus.CONFLICT, "CLIENT_MESSAGE_ID_CONFLICT", "消息重试内容与原请求不一致");
            }
            if (!chats.canRead(senderId, conversationId, previous.seq())) throw notFound();
            return new StoredMessage(view(previous), chats.findMemberIds(conversationId));
        }

        // A saved idempotent retry returns above without charging another token.
        limiter.acquire(senderId);
        long seq = lastSeq + 1;
        chats.updateLastSeq(conversationId, seq);
        try {
            chats.insertMessage(conversationId, seq, senderId, request.clientMessageId(), payloadHash, request.content());
        } catch (org.springframework.dao.DuplicateKeyException conflict) {
            // The conversation row serializes same-conversation retries. A cross-conversation
            // collision is fenced by the unique (sender_id, client_message_id) constraint.
            throw new ChatException(HttpStatus.CONFLICT, "CLIENT_MESSAGE_ID_CONFLICT", "消息编号已被另一条请求使用");
        }
        ChatMapper.MessageRow saved = chats.findMessage(chats.lastInsertedId());
        // 与消息使用同一个事务/连接。失败一起回滚，原编号重试走上面的既有消息分支。
        outbox.insert(saved.id());
        latency.saved(senderId, request.clientMessageId(), conversationId, seq, saved.id());
        return new StoredMessage(view(saved), chats.findMemberIds(conversationId));
    }

    private void requireMember(long userId, long conversationId) {
        if (!chats.isMember(conversationId, userId)) throw notFound();
    }

    private ChatException notFound() {
        return new ChatException(HttpStatus.NOT_FOUND, "CONVERSATION_NOT_FOUND", "会话不存在或你无权访问");
    }

    private String payloadHash(long conversationId, String content) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest((conversationId + "\n" + content).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }

    public record StoredMessage(ChatDtos.MessageView message, List<Long> memberIds) {}
}
