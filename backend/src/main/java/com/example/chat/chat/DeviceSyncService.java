package com.example.chat.chat;

import com.example.chat.auth.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
@Transactional(isolation=Isolation.READ_COMMITTED)
public class DeviceSyncService {
    private final SessionMapper sessions;
    private final ChatMapper chats;
    private final DeviceSyncMapper sync;
    private final DeliveryLatencyRecorder latency;
    public DeviceSyncService(SessionMapper sessions,ChatMapper chats,DeviceSyncMapper sync,DeliveryLatencyRecorder latency) { this.sessions=sessions;this.chats=chats;this.sync=sync;this.latency=latency; }
    public record Init(String generation,String expectedGeneration,long membershipVersion) {}
    public record Ack(String generation,String batchId,long membershipVersion,long throughSeq) {}
    public record Progress(String generation,String baselineSeq,String ackSeq) {}
    public record Delivery(Progress progress,String batchId,String fromSeq,String toSeq,List<ChatDtos.MessageView> messages) {}
    private record Context(long user,String device,String login,long last,ChatMapper.MembershipRow member) {}

    // 先锁登录会话，再锁会话；与设备撤销、群成员操作串行，不能检查后再无保护地更新。
    private Context context(String token,long id,long version) {
        if(token==null) throw error(HttpStatus.UNAUTHORIZED,"NOT_LOGGED_IN","请先登录");
        String hash=AuthService.hashToken(token);
        Long user=sessions.lockActiveUser(hash);
        if(user==null || sessions.findUser(hash)==null) throw error(HttpStatus.UNAUTHORIZED,"SESSION_EXPIRED","登录已失效");
        Long last=chats.lockLastSeq(id);
        if(last==null || !chats.isMember(id,user)) throw error(HttpStatus.NOT_FOUND,"CONVERSATION_NOT_FOUND","会话不存在或你无权访问");
        var member=chats.membership(id,user);
        if(member.membershipVersion()!=version) throw error(HttpStatus.CONFLICT,"MEMBERSHIP_CHANGED","成员身份已变化");
        return new Context(user,sessions.deviceId(hash),sessions.browserStateId(hash),last,member);
    }
    private DeviceSyncMapper.Generation active(Context c,long id,long version) { return sync.active(c.user,c.device,c.login,id,version); }
    private DeviceSyncMapper.Generation require(Context c,long id,long version,String generation) {
        var row=active(c,id,version);
        if(row==null || !row.generation().equals(generation)) throw error(HttpStatus.CONFLICT,"CACHE_GENERATION_CHANGED","缓存代次已失效，请刷新重新核验");
        return row;
    }
    private Progress progress(DeviceSyncMapper.Generation row) { return row==null?null:new Progress(row.generation(),Long.toString(row.baselineSeq()),Long.toString(row.ackSeq())); }
    public Progress state(String token,long id,long version) { var c=context(token,id,version); return progress(active(c,id,version)); }
    public Delivery initialize(String token,long id,Init request) {
        var c=context(token,id,request.membershipVersion());
        if(request.generation()==null || !request.generation().matches("[0-9a-fA-F-]{36}")) throw error(HttpStatus.BAD_REQUEST,"INVALID_GENERATION","缓存代次编号无效");
        var current=active(c,id,request.membershipVersion());
        if(current!=null && current.generation().equals(request.generation())) {
            var initial=sync.initial(current.generation(),current.baselineSeq());
            return delivery(c,current,current.baselineSeq(),initial.toSeq());
        }
        if(sync.generation(request.generation())!=null || !Objects.equals(current==null?null:current.generation(),request.expectedGeneration()))
            throw error(HttpStatus.CONFLICT,"CACHE_GENERATION_CHANGED","缓存代次已变化，旧初始化不能覆盖新代次");
        if(current!=null) sync.retire(current.generation());
        // 初始基线由服务端最新50条决定；客户端不能任意声明已处理到较大序号。
        var rows=chats.findMessages(id,Long.MAX_VALUE,50,c.user);
        long baseline=rows.isEmpty()?c.last:rows.getLast().seq()-1;
        var row=new DeviceSyncMapper.Generation(request.generation(),c.user,c.device,c.login,id,request.membershipVersion(),baseline,baseline,true);
        sync.insert(row);
        return delivery(c,row,baseline,c.last);
    }
    private Delivery delivery(Context c,DeviceSyncMapper.Generation row,long from,long to) {
        var messages=chats.findAfter(row.conversationId(),c.user,from,to,50).stream().map(ChatDtos::view).toList();
        long end=messages.isEmpty()?from:Long.parseLong(messages.getLast().seq());
        sync.batch(UUID.randomUUID().toString(),row.generation(),from,end);
        var batch=sync.range(row.generation(),from,end);
        return new Delivery(progress(row),batch.id(),Long.toString(from),Long.toString(end),messages);
    }
    public Delivery next(String token,long id,long version,String generation) {
        var c=context(token,id,version); var row=require(c,id,version,generation);
        return delivery(c,row,row.ackSeq(),c.last);
    }
    public Progress ack(String token,long id,Ack request) {
        var c=context(token,id,request.membershipVersion());
        var row=require(c,id,request.membershipVersion(),request.generation());
        var batch=sync.batchById(request.batchId());
        if(batch==null || !batch.generation().equals(row.generation()) || request.throughSeq()!=batch.toSeq() || batch.fromSeq()>row.ackSeq())
            throw error(HttpStatus.BAD_REQUEST,"INVALID_ACK_RANGE","只能确认本代次已发放且可连续衔接的完整批次");
        sync.advance(row.generation(),batch.toSeq());
        latency.ackAfterCommit(c.user,c.device,id,row.ackSeq(),batch.toSeq());
        return progress(sync.generation(row.generation()));
    }
    private ChatException error(HttpStatus status,String code,String message) { return new ChatException(status,code,message); }
}
