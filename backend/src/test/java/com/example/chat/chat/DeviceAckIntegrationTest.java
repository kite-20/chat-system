package com.example.chat.chat;

import static org.assertj.core.api.Assertions.*;
import com.example.chat.auth.*;
import com.example.chat.group.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={"app.demo.enabled=false","app.delivery-metrics.enabled=true"})
class DeviceAckIntegrationTest {
    @Autowired DeviceSyncService sync;
    @Autowired ChatService chats;
    @Autowired GroupService groups;
    @Autowired AuthService auth;
    @Autowired UserMapper users;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired PlatformTransactionManager transactions;
    @Autowired DeliveryLatencyRecorder latency;
    @Autowired org.springframework.boot.test.web.client.TestRestTemplate http;
    long a,b,c,g; String a1,a2,bt,ct,username;
    String key() { return UUID.randomUUID().toString(); }
    @BeforeEach void seed() {
        String prefix="ack_"+key().substring(0,8), hash=passwords.encode("AckTest!2026"); username=prefix+"a";
        users.insert(username,hash,"确认甲");a=users.findByUsername(username).id();
        users.insert(prefix+"b",hash,"确认乙");b=users.findByUsername(prefix+"b").id();
        users.insert(prefix+"c",hash,"非成员");c=users.findByUsername(prefix+"c").id();
        jdbc.update("INSERT INTO friendships(user_id,friend_id) VALUES(?,?),(?,?)",a,b,b,a);
        g=Long.parseLong(groups.create(b,new GroupDtos.Create("ACK集成群",List.of(Long.toString(a)),key())).id());
        a1=auth.login(username,"AckTest!2026",null).token();a2=auth.login(username,"AckTest!2026",null).token();
        bt=auth.login(prefix+"b","AckTest!2026",null).token();ct=auth.login(prefix+"c","AckTest!2026",null).token();
    }
    void send(int n) { for(int i=0;i<n;i++) chats.send(b,g,new ChatDtos.SendMessageRequest(Long.toString(g),key(),"ACK消息"+i)); }
    DeviceSyncService.Delivery init(String token) { return sync.initialize(token,g,new DeviceSyncService.Init(key(),null,1)); }
    DeviceSyncService.Progress ack(String token,DeviceSyncService.Delivery batch) { return sync.ack(token,g,new DeviceSyncService.Ack(batch.progress().generation(),batch.batchId(),1,Long.parseLong(batch.toSeq()))); }
    void code(Runnable r,String code) { assertThatThrownBy(r::run).isInstanceOfSatisfying(ChatException.class,e->assertThat(e.code()).isEqualTo(code)); }
    @AfterEach void cleanup() {
        jdbc.update("DELETE FROM messages WHERE conversation_id=?",g);jdbc.update("DELETE FROM conversation_members WHERE conversation_id=?",g);jdbc.update("DELETE FROM conversations WHERE id=?",g);
        for(long id:new long[]{a,b,c}) { jdbc.update("DELETE FROM friendships WHERE user_id=? OR friend_id=?",id,id);jdbc.update("DELETE FROM websocket_tickets WHERE user_id=?",id);jdbc.update("DELETE FROM login_sessions WHERE user_id=?",id);jdbc.update("DELETE FROM users WHERE id=?",id); }
    }
    @Test void baselineIsIssuedLatestPageAndAckIsIndependentPerDevice() {
        send(125);var first=init(a1);assertThat(first.fromSeq()).isEqualTo("75");assertThat(first.messages()).hasSize(50);
        assertThat(first.progress().ackSeq()).isEqualTo("75");assertThat(ack(a1,first).ackSeq()).isEqualTo("125");
        assertThat(sync.state(a2,g,1)).isNull();var second=init(a2);assertThat(second.progress().ackSeq()).isEqualTo("75");
        assertThat(second.progress().generation()).isNotEqualTo(first.progress().generation());
        assertThat(sync.state(a1,g,1).ackSeq()).isEqualTo("125");
    }
    @Test void latencyRequiresARealCommittedRecipientAckAndIgnoresReplay() {
        long before=latency.stats().sampled();
        String client=key();
        latency.received(b,client,System.nanoTime());
        chats.send(b,g,new ChatDtos.SendMessageRequest(Long.toString(g),client,"latency transaction"));
        var batch=init(a1);
        new TransactionTemplate(transactions).executeWithoutResult(status->{
            ack(a1,batch);
            assertThat(latency.stats().sampled()).isEqualTo(before);
            status.setRollbackOnly();
        });
        assertThat(sync.state(a1,g,1).ackSeq()).isEqualTo("0");
        assertThat(latency.stats().sampled()).isEqualTo(before);
        ack(a1,batch);
        assertThat(latency.stats().sampled()).isEqualTo(before+1);
        ack(a1,batch);
        assertThat(latency.stats().sampled()).isEqualTo(before+1);
    }
    @Test void uninitializedHttpStateIsExplicitNoContentAndAuthenticated() {
        String path="/api/conversations/"+g+"/device-sync?membershipVersion=1";
        assertThat(http.getForEntity(path,String.class).getStatusCode().value()).isEqualTo(401);
        var headers=new org.springframework.http.HttpHeaders();headers.set("Cookie","CHAT_SESSION="+a1);
        var response=http.exchange(path,org.springframework.http.HttpMethod.GET,new org.springframework.http.HttpEntity<>(headers),String.class);
        assertThat(response.getStatusCode().value()).isEqualTo(204);assertThat(response.getBody()).isNull();
        init(a1);
        assertThat(http.exchange(path,org.springframework.http.HttpMethod.GET,new org.springframework.http.HttpEntity<>(headers),String.class).getBody()).contains("ackSeq");
    }
    @Test void repeatedDelayedAndConcurrentAcksNeverRegressOrSkipUnissuedRanges() throws Exception {
        send(2);var first=init(a1);ack(a1,first);send(125);
        var next=sync.next(a1,g,1,first.progress().generation());assertThat(next.fromSeq()).isEqualTo("2");assertThat(next.toSeq()).isEqualTo("52");
        code(()->sync.ack(a1,g,new DeviceSyncService.Ack(next.progress().generation(),next.batchId(),1,127)),"INVALID_ACK_RANGE");
        code(()->sync.ack(a1,g,new DeviceSyncService.Ack(next.progress().generation(),key(),1,3)),"INVALID_ACK_RANGE");
        var futures=new ArrayList<CompletableFuture<?>>();for(int i=0;i<6;i++) futures.add(CompletableFuture.runAsync(()->ack(a1,next)));
        CompletableFuture.allOf(futures.toArray(CompletableFuture[]::new)).get(15,TimeUnit.SECONDS);
        assertThat(sync.state(a1,g,1).ackSeq()).isEqualTo("52");assertThat(ack(a1,first).ackSeq()).isEqualTo("52");
        assertThat(sync.next(a1,g,1,next.progress().generation()).fromSeq()).isEqualTo("52");
        assertThat(sync.next(a1,g,1,next.progress().generation()).batchId()).isEqualTo(sync.next(a1,g,1,next.progress().generation()).batchId());
    }
    @Test void stolenGenerationBatchAndConversationAreNotCredentials() {
        send(1);var first=init(a1);init(a2);init(bt);
        code(()->ack(a2,first),"CACHE_GENERATION_CHANGED");code(()->ack(bt,first),"CACHE_GENERATION_CHANGED");code(()->ack(ct,first),"CONVERSATION_NOT_FOUND");
        code(()->sync.ack(a1,g+999999,new DeviceSyncService.Ack(first.progress().generation(),first.batchId(),1,1)),"CONVERSATION_NOT_FOUND");
        code(()->sync.state(null,g,1),"NOT_LOGGED_IN");auth.logout(a2);code(()->sync.state(a2,g,1),"SESSION_EXPIRED");
    }
    @Test void newGenerationRetiresOldAndCompareAndSwapRejectsLateInitialization() {
        send(70);var first=init(a1);ack(a1,first);String next=key();
        var fresh=sync.initialize(a1,g,new DeviceSyncService.Init(next,first.progress().generation(),1));
        assertThat(fresh.progress().ackSeq()).isEqualTo("20");
        code(()->ack(a1,first),"CACHE_GENERATION_CHANGED");
        code(()->sync.initialize(a1,g,new DeviceSyncService.Init(first.progress().generation(),next,1)),"CACHE_GENERATION_CHANGED");
        code(()->sync.initialize(a1,g,new DeviceSyncService.Init(key(),first.progress().generation(),1)),"CACHE_GENERATION_CHANGED");
        assertThat(sync.initialize(a1,g,new DeviceSyncService.Init(next,null,1)).batchId()).isEqualTo(fresh.batchId());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM device_sync_generations WHERE conversation_id=?",Integer.class,g)).isEqualTo(2);
    }
    @Test void removalRejoinDissolutionAndDeviceRevocationDenyOldProtocolState() {
        send(2);var old=init(a1);groups.remove(b,g,a);code(()->ack(a1,old),"CONVERSATION_NOT_FOUND");
        send(3);groups.invite(b,g,a);send(2);code(()->ack(a1,old),"MEMBERSHIP_CHANGED");
        var joined=sync.initialize(a1,g,new DeviceSyncService.Init(key(),null,2));assertThat(joined.messages()).extracting(ChatDtos.MessageView::seq).containsExactly("6","7");
        code(()->sync.next(a1,g,2,old.progress().generation()),"CACHE_GENERATION_CHANGED");
        var other=sync.initialize(a2,g,new DeviceSyncService.Init(key(),null,2));auth.revokeDevice(a1,auth.currentUser(a2).deviceId());code(()->ack(a2,other),"SESSION_EXPIRED");
        groups.dissolve(b,g);code(()->sync.ack(a1,g,new DeviceSyncService.Ack(joined.progress().generation(),joined.batchId(),2,7)),"CONVERSATION_NOT_FOUND");
    }
    @Test void ackWaitingBehindRemovalRechecksPermissionsAndDoesNotAdvance() throws Exception {
        send(1);var batch=init(a1);var locked=new CountDownLatch(1);var release=new CountDownLatch(1);
        var remove=CompletableFuture.runAsync(()->new TransactionTemplate(transactions).executeWithoutResult(s->{
            jdbc.queryForObject("SELECT last_seq FROM conversations WHERE id=? FOR UPDATE",Long.class,g);locked.countDown();
            try { if(!release.await(5,TimeUnit.SECONDS)) throw new IllegalStateException("timeout"); } catch(InterruptedException e) { throw new RuntimeException(e); }
            groups.remove(b,g,a);
        }));assertThat(locked.await(5,TimeUnit.SECONDS)).isTrue();
        var confirm=CompletableFuture.runAsync(()->code(()->ack(a1,batch),"CONVERSATION_NOT_FOUND"));
        try { release.countDown();CompletableFuture.allOf(remove,confirm).get(10,TimeUnit.SECONDS); } finally { release.countDown(); }
        assertThat(jdbc.queryForObject("SELECT ack_seq FROM device_sync_generations WHERE generation=?",Long.class,batch.progress().generation())).isZero();
    }
}
