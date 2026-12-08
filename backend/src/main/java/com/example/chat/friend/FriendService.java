package com.example.chat.friend;

import com.example.chat.chat.ChatDtos;
import com.example.chat.chat.ChatException;
import com.example.chat.chat.ChatMapper;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FriendService {
    private final FriendMapper friends;
    private final ChatMapper chats;
    public FriendService(FriendMapper friends, ChatMapper chats) { this.friends = friends; this.chats = chats; }

    public List<FriendDtos.Person> list(long me) {
        return friends.friends(me).stream().map(p -> new FriendDtos.Person(Long.toString(p.id()), p.username(), p.nickname())).toList();
    }

    public List<FriendDtos.SearchResult> search(long me, String prefix) {
        String value = prefix == null ? "" : prefix.trim();
        if (!value.matches("[a-zA-Z0-9_]{1,32}")) throw bad("INVALID_SEARCH", "请输入 1–32 位字母、数字或下划线账号前缀");
        return friends.search(me, value.replace("_", "!_")).stream().map(p -> {
            String relation = "NONE";
            if (friends.isFriend(me, p.id())) relation = "FRIEND";
            else {
                var pending = friends.pendingForDisplay(pair(me, p.id()));
                if (pending != null) relation = pending.fromUserId() == me ? "OUTGOING" : "INCOMING";
            }
            return new FriendDtos.SearchResult(Long.toString(p.id()), p.username(), p.nickname(), relation);
        }).toList();
    }

    public List<FriendDtos.RequestView> requests(long me) { return friends.requests(me).stream().map(this::view).toList(); }

    @Transactional
    public FriendDtos.RequestView apply(long me, long other, String clientId) {
        if (clientId == null || !clientId.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
            throw bad("INVALID_REQUEST_ID", "申请编号无效，请刷新后重试");
        lockPair(me, other);
        var previous = friends.byClientId(me, clientId);
        if (previous != null) {
            if (previous.toUserId() != other) throw conflict("REQUEST_ID_CONFLICT", "同一申请编号不能更换目标用户");
            return view(previous);
        }
        if (friends.isFriend(me, other)) throw conflict("ALREADY_FRIENDS", "你们已经是好友，可以直接发消息");
        var pending = friends.pending(pair(me, other));
        if (pending != null) throw conflict("REQUEST_PENDING", pending.fromUserId() == me
                ? "已有待处理申请，请等待对方处理" : "对方已向你申请，请在收到的申请中处理");
        friends.insertRequest(me, other, clientId);
        return view(friends.lockRequest(friends.lastId()));
    }

    @Transactional
    public FriendDtos.RequestView respond(long me, long requestId, boolean accept) {
        var initial = friends.request(requestId);
        if (initial == null || initial.toUserId() != me) throw missingRequest();
        // 所有写操作先按 ID 顺序锁用户，再锁申请，避免双方同时操作时交叉加锁。
        lockPair(initial.fromUserId(), initial.toUserId());
        var request = friends.lockRequest(requestId);
        if (request == null || request.toUserId() != me) throw missingRequest();
        String decision = accept ? "ACCEPTED" : "REJECTED";
        if (request.status().equals(decision)) return view(request);
        if (!request.status().equals("PENDING")) throw conflict("REQUEST_ALREADY_HANDLED", "申请已处理，不能更改原处理结果");
        if (accept) {
            friends.insertFriendship(request.fromUserId(), request.toUserId());
            friends.insertFriendship(request.toUserId(), request.fromUserId());
        }
        friends.decide(requestId, decision);
        return view(friends.lockRequest(requestId));
    }

    @Transactional
    public ChatDtos.ConversationView openDirect(long me, long other) {
        lockPair(me, other);
        if (!friends.isFriend(me, other) || !friends.isFriend(other, me))
            throw new ChatException(HttpStatus.FORBIDDEN, "FRIENDSHIP_REQUIRED", "请先成为好友，再发起单聊");
        String pairKey = pair(me, other);
        Long id = chats.findDirectId(pairKey);
        if (id == null) {
            chats.insertDirect(pairKey);
            id = chats.lastInsertedConversationId();
            chats.insertMember(id, me);
            chats.insertMember(id, other);
        }
        var partner = friends.person(other);
        // 列表摘要不需要会话写锁。持用户锁再锁会话会与ACK/发送的会话→用户外键锁形成环。
        return new ChatDtos.ConversationView(Long.toString(id), Long.toString(other), partner.username(),
                partner.nickname(), Long.toString(chats.lastSeq(id)));
    }

    private void lockPair(long a, long b) {
        if (a == b) throw bad("SELF_FRIENDSHIP", "不能添加自己或与自己创建单聊");
        if (a <= 0 || b <= 0) throw bad("INVALID_USER", "用户编号无效");
        var first = friends.lockUser(Math.min(a, b));
        var second = friends.lockUser(Math.max(a, b));
        if (first == null || second == null) throw new ChatException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "用户不存在");
    }
    private FriendDtos.RequestView view(FriendMapper.RequestRow row) {
        var from = friends.person(row.fromUserId()); var to = friends.person(row.toUserId());
        return new FriendDtos.RequestView(Long.toString(row.id()), Long.toString(from.id()), from.username(), from.nickname(),
                Long.toString(to.id()), to.username(), to.nickname(), row.status(), row.createdAt(), row.decidedAt());
    }
    private static String pair(long a, long b) { return Math.min(a, b) + ":" + Math.max(a, b); }
    private ChatException missingRequest() { return new ChatException(HttpStatus.NOT_FOUND, "REQUEST_NOT_FOUND", "申请不存在或你无权处理"); }
    private ChatException bad(String code, String text) { return new ChatException(HttpStatus.BAD_REQUEST, code, text); }
    private ChatException conflict(String code, String text) { return new ChatException(HttpStatus.CONFLICT, code, text); }
}
