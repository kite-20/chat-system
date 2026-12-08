package com.example.chat.group;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.example.chat.auth.*;
import com.example.chat.chat.*;
import com.example.chat.friend.FriendMapper;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.messaging.simp.stomp.*;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties="app.demo.enabled=false")
class GroupIntegrationTest {
    @Autowired GroupService groups;
    @MockitoSpyBean GroupMapper mapper;
    @Autowired ChatService chats;
    @Autowired ChatMapper chatMapper;
    @Autowired FriendMapper friends;
    @Autowired UserMapper users;
    @Autowired PasswordEncoder passwords;
    @Autowired JdbcTemplate jdbc;
    @Autowired AuthService auth;
    @Autowired TestRestTemplate http;
    @Autowired ChatSocketAuthorization sockets;
    @Autowired WebSocketTicketService tickets;
    @Autowired PlatformTransactionManager transactions;
    @Autowired DeviceSyncService deviceSync;
    @Autowired com.fasterxml.jackson.databind.ObjectMapper json;
    final List<Long> ids=new ArrayList<>();
    long a,b,c,d;
    String prefix,hash,nameA;
    @BeforeEach void seed() {
        prefix="g4b_"+UUID.randomUUID().toString().replace("-", "").substring(0,10)+"_";
        hash=passwords.encode("GroupTest!2026");
        a=user("a"); b=user("b"); c=user("c"); d=user("d"); nameA=prefix+"a";
        friend(b); friend(c);
    }
    long user(String suffix) { String name=prefix+suffix; users.insert(name,hash,"群测"+suffix); long id=users.findByUsername(name).id(); ids.add(id); return id; }
    void friend(long other) { friends.insertFriendship(a,other); friends.insertFriendship(other,a); }
    @Test void repeatedGroupCreateDoesNotWaitOnConversationLockUsedByAck() throws Exception {
        var request=new GroupDtos.Create("建群与ACK锁顺序",List.of(Long.toString(b)),UUID.randomUUID().toString());
        long group=Long.parseLong(groups.create(a,request).id());String token=auth.login(nameA,"GroupTest!2026",null).token();
        var locked=new CountDownLatch(1);var release=new CountDownLatch(1);
        var ack=CompletableFuture.runAsync(()->new TransactionTemplate(transactions).executeWithoutResult(s->{
            jdbc.queryForObject("SELECT last_seq FROM conversations WHERE id=? FOR UPDATE",Long.class,group);locked.countDown();
            try{if(!release.await(5,TimeUnit.SECONDS))throw new IllegalStateException("timeout");}catch(InterruptedException e){throw new RuntimeException(e);}
            deviceSync.initialize(token,group,new DeviceSyncService.Init(UUID.randomUUID().toString(),null,1));
        }));assertThat(locked.await(5,TimeUnit.SECONDS)).isTrue();
        var repeat=CompletableFuture.supplyAsync(()->groups.create(a,request));
        try{assertThat(repeat.get(2,TimeUnit.SECONDS).id()).isEqualTo(Long.toString(group));}
        finally{release.countDown();CompletableFuture.allOf(ack,repeat).get(10,TimeUnit.SECONDS);}
        assertThat(deviceSync.state(token,group,1).ackSeq()).isEqualTo("0");
    }
    String key() { return UUID.randomUUID().toString(); }
    GroupDtos.Create body(String key,long... members) { return new GroupDtos.Create("Java 学习群",Arrays.stream(members).mapToObj(Long::toString).toList(),key); }
    long group() { return Long.parseLong(groups.create(a,body(key(),b,c)).id()); }
    ChatDtos.SendMessageRequest request(long group,String text) { return new ChatDtos.SendMessageRequest(Long.toString(group),key(),text); }
    void code(Runnable action,String expected) { assertThatThrownBy(action::run).isInstanceOfSatisfying(ChatException.class,e->assertThat(e.code()).isEqualTo(expected)); }
    long count(long group) { return jdbc.queryForObject("SELECT COUNT(*) FROM messages WHERE conversation_id=?",Long.class,group); }
    @AfterEach void cleanup() {
        reset(mapper);
        if(ids.isEmpty()) return;
        String all=String.join(",",ids.stream().map(Object::toString).toList());
        var convs=jdbc.queryForList("SELECT id FROM conversations WHERE owner_id IN ("+all+")",Long.class);
        for(long g:convs) {
            jdbc.update("DELETE FROM messages WHERE conversation_id=?",g);
            jdbc.update("DELETE FROM conversation_members WHERE conversation_id=?",g);
            jdbc.update("DELETE FROM conversations WHERE id=?",g);
        }
        jdbc.update("DELETE FROM friendships WHERE user_id IN ("+all+") OR friend_id IN ("+all+")");
        jdbc.update("DELETE FROM websocket_tickets WHERE user_id IN ("+all+")");
        jdbc.update("DELETE FROM login_sessions WHERE user_id IN ("+all+")");
        jdbc.update("DELETE FROM users WHERE id IN ("+all+")");
        ids.clear();
    }
    @Test void createsOwnerAndMembersWithIdempotentCanonicalPayload() {
        String id=key(); var first=groups.create(a,body(id,b,c));
        assertThat(groups.create(a,body(id,c,b,b)).id()).isEqualTo(first.id());
        long g=Long.parseLong(first.id());
        assertThat(first.type()).isEqualTo("GROUP");
        assertThat(groups.detail(a,g).members()).hasSize(3);
        assertThat(groups.detail(b,g).ownerId()).isEqualTo(Long.toString(a));
        code(()->groups.create(a,new GroupDtos.Create("别的群名",List.of(Long.toString(b),Long.toString(c)),id)),"CREATE_REQUEST_CONFLICT");
        code(()->groups.create(a,body(id,b)),"CREATE_REQUEST_CONFLICT");
        assertThat(chats.conversations(d)).isEmpty();
        code(()->groups.detail(d,g),"CONVERSATION_NOT_FOUND");
    }
    @Test void validatesNameInitialMembersFriendshipAndRequestId() {
        code(()->groups.create(a,body(key())),"GROUP_SIZE_LIMIT");
        code(()->groups.create(a,body(key(),a)),"INVALID_GROUP_MEMBER");
        code(()->groups.create(a,body(key(),d)),"FRIENDSHIP_REQUIRED");
        code(()->groups.create(a,body("invalid",b)),"INVALID_REQUEST_ID");
        code(()->groups.create(a,new GroupDtos.Create(" ",List.of(Long.toString(b)),key())),"INVALID_GROUP_NAME");
        code(()->groups.create(a,new GroupDtos.Create("中".repeat(61),List.of(Long.toString(b)),key())),"INVALID_GROUP_NAME");
        code(()->groups.create(a,new GroupDtos.Create("群\n名",List.of(Long.toString(b)),key())),"INVALID_GROUP_NAME");
        code(()->groups.create(a,new GroupDtos.Create("群",List.of("x"),key())),"INVALID_USER");
        code(()->groups.create(a,new GroupDtos.Create("群",Collections.nCopies(50,Long.toString(b)),key())),"GROUP_SIZE_LIMIT");
    }
    @Test void createFailureRollsBackConversationAndAllMemberships() {
        String id=key();
        doThrow(new org.springframework.dao.DataIntegrityViolationException("injected join failure")).when(mapper).join(anyLong(),eq(c),eq("MEMBER"),eq(1L));
        try { assertThatThrownBy(()->groups.create(a,body(id,b,c))).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class); }
        finally { reset(mapper); }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM conversations WHERE owner_id=?",Integer.class,a)).isZero();
        assertThat(groups.create(a,body(id,b,c)).type()).isEqualTo("GROUP");
    }
    @Test void concurrentCreateRetriesHaveOneGroup() throws Exception {
        var body=body(key(),b,c);
        var tasks=java.util.stream.IntStream.range(0,6).mapToObj(i->CompletableFuture.supplyAsync(()->groups.create(a,body))).toList();
        CompletableFuture.allOf(tasks.toArray(CompletableFuture[]::new)).get(20,TimeUnit.SECONDS);
        assertThat(tasks.stream().map(t->t.join().id()).distinct()).hasSize(1);
        assertThat(groups.detail(a,Long.parseLong(tasks.getFirst().join().id())).members()).hasSize(3);
    }
    @Test void onlyOwnerCanInviteRemoveOrDissolveAndOwnerCannotLeave() {
        long g=group();
        code(()->groups.invite(b,g,d),"GROUP_OWNER_REQUIRED");
        code(()->groups.remove(b,g,c),"GROUP_OWNER_REQUIRED");
        code(()->groups.dissolve(b,g),"CONVERSATION_NOT_FOUND");
        code(()->groups.leave(a,g),"OWNER_CANNOT_LEAVE");
        code(()->groups.remove(a,g,a),"OWNER_CANNOT_LEAVE");
        code(()->groups.invite(a,g,d),"FRIENDSHIP_REQUIRED");
        code(()->groups.invite(a,g,a),"INVALID_GROUP_MEMBER");
        code(()->groups.leave(d,g),"CONVERSATION_NOT_FOUND");
    }
    @Test void newJoinHasSequenceBoundaryAndRepeatedInviteDoesNotResetIt() {
        long g=group();
        chats.send(a,g,request(g,"入群之前")); friend(d);
        groups.invite(a,g,d);
        chats.send(a,g,request(g,"入群之后"));
        groups.invite(a,g,d);
        assertThat(groups.detail(d,g).members()).hasSize(4);
        assertThat(chats.history(d,g,null,50).messages()).extracting(ChatDtos.MessageView::content).containsExactly("入群之后");
        assertThat(chats.conversations(d).getFirst().membershipVersion()).isEqualTo("1");
    }
    @Test void removedAndRejoinedMemberCannotReadOrReplayOldMessages() {
        long g=group(); var old=request(g,"我原先发的消息");
        var saved=chats.send(b,g,old).message();
        groups.remove(a,g,b); groups.remove(a,g,b);
        code(()->chats.history(b,g,null,50),"CONVERSATION_NOT_FOUND");
        code(()->chats.send(b,g,old),"CONVERSATION_NOT_FOUND");
        assertThat(chats.conversations(b)).isEmpty();
        chats.send(a,g,request(g,"移除期间")); groups.invite(a,g,b);
        assertThat(chats.history(b,g,null,50).messages()).isEmpty();
        code(()->chats.send(b,g,old),"CONVERSATION_NOT_FOUND");
        assertThat(chatMapper.canRead(b,g,Long.parseLong(saved.seq()))).isFalse();
        assertThat(chatMapper.canReadMessage(b,Long.parseLong(saved.id()))).isFalse();
        assertThat(chats.conversations(b).getFirst().membershipVersion()).isEqualTo("2");
        chats.send(c,g,request(g,"重新加入之后"));
        assertThat(chats.history(b,g,Long.MAX_VALUE,50).messages()).extracting(ChatDtos.MessageView::content).containsExactly("重新加入之后");
        assertThat(chats.history(b,g,3L,50).messages()).isEmpty();
        assertThat(count(g)).isEqualTo(3);
    }
    @Test void exitRejoinAndDissolvePreserveRowsButRevokeAccess() {
        long g=group(); chats.send(a,g,request(g,"保留数据库消息"));
        groups.leave(c,g); groups.leave(c,g);
        code(()->groups.detail(c,g),"CONVERSATION_NOT_FOUND");
        code(()->chats.send(c,g,request(g,"退出后发送")),"CONVERSATION_NOT_FOUND");
        groups.invite(a,g,c); assertThat(chats.history(c,g,null,50).messages()).isEmpty();
        groups.dissolve(a,g); groups.dissolve(a,g);
        for(long user:new long[]{a,b,c,d}) {
            code(()->chats.history(user,g,null,50),"CONVERSATION_NOT_FOUND");
            code(()->chats.send(user,g,request(g,"解散后发送")),"CONVERSATION_NOT_FOUND");
            assertThat(chats.conversations(user)).isEmpty();
        }
        assertThat(count(g)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM conversation_members WHERE conversation_id=?",Integer.class,g)).isEqualTo(3);
    }
    @Test void concurrentInvitesRespectFiftyPersonLimitAndDuplicateAtLimitWorks() throws Exception {
        long g=Long.parseLong(groups.create(a,body(key(),b)).id());
        for(int i=0;i<47;i++) { long u=user("cap"+i); friend(u); groups.invite(a,g,u); }
        friend(d);
        var one=CompletableFuture.supplyAsync(()->inviteResult(g,c));
        var two=CompletableFuture.supplyAsync(()->inviteResult(g,d));
        CompletableFuture.allOf(one,two).get(20,TimeUnit.SECONDS);
        assertThat(List.of(one.join(),two.join())).containsExactlyInAnyOrder("OK","GROUP_FULL");
        assertThat(groups.detail(a,g).members()).hasSize(50);
        assertThat(groups.invite(a,g,b).members()).hasSize(50);
    }
    String inviteResult(long g,long user) { try { groups.invite(a,g,user); return "OK"; } catch(ChatException e) { return e.code(); } }
    @Test void groupRetryAndHistoryPaginationReuseMessageReliability() {
        long g=group(); var original=request(g,"仅保存一条");
        var first=chats.send(a,g,original).message();
        assertThat(chats.send(a,g,original).message().id()).isEqualTo(first.id());
        code(()->chats.send(a,g,new ChatDtos.SendMessageRequest(Long.toString(g),original.clientMessageId(),"改了内容")),"CLIENT_MESSAGE_ID_CONFLICT");
        for(int i=1;i<=125;i++) chats.send(c,g,request(g,"历史"+i));
        var all=new ArrayList<ChatDtos.MessageView>();
        var page=chats.history(b,g,null,50); all.addAll(page.messages());
        while(page.hasMore()) { page=chats.history(b,g,Long.parseLong(page.nextBeforeSeq()),50); all.addAll(page.messages()); }
        assertThat(all).hasSize(126); assertThat(all.stream().map(ChatDtos.MessageView::id).distinct()).hasSize(126);
        assertThat(all.stream().mapToLong(m->Long.parseLong(m.seq())).sorted().toArray()).containsExactly(java.util.stream.LongStream.rangeClosed(1,126).toArray());
    }
    @Test void sendWaitingBehindRemovalChecksMembershipAfterAcquiringLock() throws Exception {
        long g=group(); var started=new CountDownLatch(1);
        var result=new java.util.concurrent.atomic.AtomicReference<CompletableFuture<String>>();
        new TransactionTemplate(transactions).execute(status->{
            groups.remove(a,g,b);
            result.set(CompletableFuture.supplyAsync(()->{ started.countDown(); try { chats.send(b,g,request(g,"排队中发送")); return "SAVED"; } catch(ChatException e) { return e.code(); } }));
            try { assertThat(started.await(2,TimeUnit.SECONDS)).isTrue(); } catch(InterruptedException e) { throw new RuntimeException(e); }
            return null;
        });
        assertThat(result.get().get(10,TimeUnit.SECONDS)).isEqualTo("CONVERSATION_NOT_FOUND"); assertThat(count(g)).isZero();
    }
    @Test void outboundRechecksCurrentMembershipForDelayedPayloadAndReceipt() throws Exception {
        long g=group(); var saved=chats.send(b,g,request(g,"延迟队列原消息")).message();
        String name=prefix+"b", token=auth.login(name,"GroupTest!2026",null).token();
        var grant=tickets.issue(b,AuthService.hashToken(token));
        var connect=StompHeaderAccessor.create(StompCommand.CONNECT); connect.setSessionId("group-test-"+g); connect.setNativeHeader("x-chat-ticket",grant.ticket()); connect.setLeaveMutable(true);
        sockets.preSend(MessageBuilder.createMessage(new byte[0],connect.getMessageHeaders()),null);
        var message=outbound(g,"/queue/messages-userTest",saved);
        var receipt=outbound(g,"/queue/receipts-userTest",new ChatDtos.SendReceipt(saved.clientMessageId(),saved.id(),saved.seq(),"SAVED"));
        assertThat(sockets.outbound(message,null)).isNotNull(); assertThat(sockets.outbound(receipt,null)).isNotNull();
        groups.remove(a,g,b);
        assertThat(sockets.outbound(message,null)).isNull(); assertThat(sockets.outbound(receipt,null)).isNull();
        groups.invite(a,g,b);
        assertThat(sockets.outbound(message,null)).isNull(); assertThat(sockets.outbound(receipt,null)).isNull();
        var fresh=chats.send(a,g,request(g,"当前加入后消息")).message();
        assertThat(sockets.outbound(outbound(g,"/queue/messages-userTest",fresh),null)).isNotNull();
        groups.dissolve(a,g); assertThat(sockets.outbound(outbound(g,"/queue/messages-userTest",fresh),null)).isNull();
        var disconnect=StompHeaderAccessor.create(StompCommand.DISCONNECT); disconnect.setSessionId("group-test-"+g); sockets.preSend(MessageBuilder.createMessage(new byte[0],disconnect.getMessageHeaders()),null);
    }
    org.springframework.messaging.Message<byte[]> outbound(long g,String destination,Object body) throws Exception {
        var header=org.springframework.messaging.simp.SimpMessageHeaderAccessor.create(org.springframework.messaging.simp.SimpMessageType.MESSAGE);
        header.setSessionId("group-test-"+g); header.setDestination(destination);
        return MessageBuilder.createMessage(json.writeValueAsBytes(body),header.getMessageHeaders());
    }
    @Test void httpAuthenticationAndOwnershipAreEnforced() {
        long g=group();
        assertThat(http.getForEntity("/api/groups/"+g,String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        var headers=new HttpHeaders(); headers.set("X-Requested-With","fetch");
        assertThat(http.postForEntity("/api/groups",new HttpEntity<>(body(key(),b),headers),String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        headers.set(HttpHeaders.COOKIE,"CHAT_SESSION="+auth.login(prefix+"d","GroupTest!2026",null).token());
        assertThat(http.exchange("/api/groups/"+g,HttpMethod.GET,new HttpEntity<>(headers),String.class).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        headers.set(HttpHeaders.COOKIE,"CHAT_SESSION="+auth.login(prefix+"b","GroupTest!2026",null).token());
        assertThat(http.postForEntity("/api/groups/"+g+"/members",new HttpEntity<>(new GroupDtos.Invite(Long.toString(d)),headers),String.class).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        headers.set("Origin","http://foreign.test");
        assertThat(http.postForEntity("/api/groups/"+g+"/leave",new HttpEntity<>(headers),String.class).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }
}
