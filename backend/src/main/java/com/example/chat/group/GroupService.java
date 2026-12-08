package com.example.chat.group;

import com.example.chat.chat.*;
import com.example.chat.friend.FriendMapper;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class GroupService {
    private final GroupMapper groups;
    private final ChatMapper chats;
    private final FriendMapper friends;
    public GroupService(GroupMapper groups, ChatMapper chats, FriendMapper friends) {
        this.groups=groups; this.chats=chats; this.friends=friends;
    }

    @Transactional
    public ChatDtos.ConversationView create(long me, GroupDtos.Create body) {
        String name=body.name()==null?"":body.name().trim();
        if(name.isBlank() || name.length()>60 || name.chars().anyMatch(Character::isISOControl))
            throw bad("INVALID_GROUP_NAME","群名称需要 1–60 个字符，不能包含控制字符");
        if(body.clientRequestId()==null || !body.clientRequestId().matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
            throw bad("INVALID_REQUEST_ID","建群请求编号无效");
        if(body.memberIds()==null || body.memberIds().isEmpty() || body.memberIds().size()>49)
            throw bad("GROUP_SIZE_LIMIT","创建时请选择 1–49 名好友，每群最多 50 人");
        var members=new TreeSet<Long>();
        for(String id:body.memberIds()) {
            long user=id(id);
            if(user==me) throw bad("INVALID_GROUP_MEMBER","不需要选择自己，群主会自动加入");
            members.add(user);
        }
        String hash=hash(name+"\n"+members);
        // 同一创建者的请求先串行化；不以群名判断是否重复。
        if(friends.lockUser(me)==null) throw missing();
        var previous=groups.byRequest(me,body.clientRequestId());
        if(previous!=null) {
            if(!previous.createPayloadHash().equals(hash)) throw conflict("CREATE_REQUEST_CONFLICT","同一建群编号不能更换群名称或成员");
            if(!previous.status().equals("ACTIVE")) throw missing();
            return conversation(me,previous.id());
        }
        for(long user:members) requireFriend(me,user);
        groups.insert(name,me,body.clientRequestId(),hash);
        long group=chats.lastInsertedConversationId();
        groups.join(group,me,"OWNER",1);
        for(long user:members) groups.join(group,user,"MEMBER",1);
        return conversation(me,group);
    }

    @Transactional
    public GroupDtos.Detail detail(long me,long group) { return detailOf(requireMember(me,group)); }

    @Transactional
    public GroupDtos.Detail invite(long me,long group,long user) {
        var row=requireOwner(me,group);
        if(user==me) throw bad("INVALID_GROUP_MEMBER","群主已经在群内");
        requireFriend(me,user);
        if(!"ACTIVE".equals(groups.memberStatus(group,user))) {
            if(groups.size(group)>=50) throw conflict("GROUP_FULL","群人数已达 50 人上限");
            // 与发送锁同一个会话行；下一条 seq 才是新成员可见的第一条。
            groups.join(group,user,"MEMBER",row.lastSeq()+1);
        }
        return detailOf(row);
    }

    @Transactional
    public void remove(long me,long group,long user) {
        var row=requireOwner(me,group);
        if(user==row.ownerId()) throw bad("OWNER_CANNOT_LEAVE","不能移除群主，请使用解散群");
        if(groups.memberStatus(group,user)!=null) groups.leave(group,user,"REMOVED");
    }

    @Transactional
    public void leave(long me,long group) {
        var row=groups.lock(group);
        if(row==null || !row.status().equals("ACTIVE")) throw missing();
        if(row.ownerId()==me) throw bad("OWNER_CANNOT_LEAVE","群主不能直接退出，请使用解散群");
        String status=groups.memberStatus(group,me);
        if(status==null) throw missing();
        if(status.equals("ACTIVE")) groups.leave(group,me,"LEFT");
    }

    @Transactional
    public void dissolve(long me,long group) {
        var row=groups.lock(group);
        if(row==null || row.ownerId()!=me) throw missing();
        if(row.status().equals("ACTIVE")) groups.dissolve(group);
    }

    private GroupMapper.GroupRow requireMember(long me,long group) {
        var row=groups.lock(group);
        if(row==null || !row.status().equals("ACTIVE") || !"ACTIVE".equals(groups.memberStatus(group,me))) throw missing();
        return row;
    }
    private GroupMapper.GroupRow requireOwner(long me,long group) {
        var row=requireMember(me,group);
        if(row.ownerId()!=me) throw new ChatException(HttpStatus.FORBIDDEN,"GROUP_OWNER_REQUIRED","只有群主可以执行此操作");
        return row;
    }
    private void requireFriend(long me,long user) {
        if(!friends.isFriend(me,user) || !friends.isFriend(user,me))
            throw new ChatException(HttpStatus.FORBIDDEN,"FRIENDSHIP_REQUIRED","只能邀请自己的好友加入群聊");
    }
    private ChatDtos.ConversationView conversation(long me,long group) {
        var row=chats.findConversations(me).stream().filter(c->c.id()==group).findFirst().orElseThrow(this::missing);
        return new ChatDtos.ConversationView(Long.toString(group),"0","群聊",row.title(),Long.toString(row.lastSeq()),
                "GROUP",row.title(),Long.toString(row.ownerId()),Long.toString(row.membershipVersion()),Long.toString(row.joinedSeq()));
    }
    private GroupDtos.Detail detailOf(GroupMapper.GroupRow row) {
        return new GroupDtos.Detail(Long.toString(row.id()),row.groupName(),Long.toString(row.ownerId()),
            groups.members(row.id()).stream().map(m->new GroupDtos.Member(Long.toString(m.id()),m.username(),m.nickname(),m.role(),Long.toString(m.joinedSeq()))).toList());
    }
    public static long id(String value) {
        try { long id=Long.parseLong(value); if(id>0) return id; }
        catch(RuntimeException ignored) {}
        throw new ChatException(HttpStatus.BAD_REQUEST,"INVALID_USER","用户编号无效");
    }
    private String hash(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch(java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
    private ChatException missing() { return new ChatException(HttpStatus.NOT_FOUND,"CONVERSATION_NOT_FOUND","群不存在或你无权访问"); }
    private ChatException bad(String code,String text) { return new ChatException(HttpStatus.BAD_REQUEST,code,text); }
    private ChatException conflict(String code,String text) { return new ChatException(HttpStatus.CONFLICT,code,text); }
}
