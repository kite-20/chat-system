package com.example.chat.auth;

import static org.assertj.core.api.Assertions.*;
import com.example.chat.chat.*;
import com.example.chat.group.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties="app.demo.enabled=false")
class DeviceIntegrationTest {
    @Autowired AuthService auth;
    @Autowired UserMapper users;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired TestRestTemplate http;
    @Autowired WebSocketTicketService tickets;
    @Autowired SessionMapper sessions;
    @Autowired ChatService chats;
    @Autowired GroupService groups;
    @Autowired PlatformTransactionManager transactions;
    String a,b; long aid,bid,g;
    String key() { return UUID.randomUUID().toString(); }
    @BeforeEach void seed() {
        String prefix="dev_"+key().substring(0,8); a=prefix+"a"; b=prefix+"b";
        String hash=passwords.encode("DeviceTest!2026"); users.insert(a,hash,"设备甲"); users.insert(b,hash,"设备乙");
        aid=users.findByUsername(a).id(); bid=users.findByUsername(b).id();
        jdbc.update("INSERT INTO friendships(user_id,friend_id) VALUES(?,?),(?,?)",aid,bid,bid,aid);
        g=Long.parseLong(groups.create(aid,new GroupDtos.Create("设备测试",List.of(Long.toString(bid)),key())).id());
    }
    AuthService.LoginResult login(String name,String device) { return auth.login(name,"DeviceTest!2026",null,device,"测试浏览器"); }
    @AfterEach void cleanup() {
        jdbc.update("DELETE FROM messages WHERE conversation_id=?",g); jdbc.update("DELETE FROM conversation_members WHERE conversation_id=?",g); jdbc.update("DELETE FROM conversations WHERE id=?",g);
        for(long id:new long[]{aid,bid}) {
            jdbc.update("DELETE FROM friendships WHERE user_id=? OR friend_id=?",id,id);
            jdbc.update("DELETE FROM websocket_tickets WHERE user_id=?",id); jdbc.update("DELETE FROM login_sessions WHERE user_id=?",id); jdbc.update("DELETE FROM users WHERE id=?",id);
        }
    }
    ResponseEntity<String> call(String token,String path,HttpMethod method,String scope) {
        var headers=new HttpHeaders(); headers.set("X-Requested-With","fetch"); headers.set(HttpHeaders.COOKIE,"CHAT_SESSION="+token);
        if(scope!=null) headers.set("X-Chat-Login",scope);
        return http.exchange(path,method,new HttpEntity<>(headers),String.class);
    }
    @Test void isolatedLoginsAndDeviceListingAreOwned() {
        var a1=login(a,key()); var a2=login(a,key()); var other=login(b,key());
        assertThat(a1.user().deviceId()).isNotEqualTo(a2.user().deviceId());
        assertThat(auth.currentUser(a1.token()).id()).isEqualTo(Long.toString(aid));
        var list=auth.listDevices(a1.token()); assertThat(list).hasSize(2);
        assertThat(list.stream().filter(AuthService.DeviceView::current)).hasSize(1);
        assertThat(list).allMatch(d->d.state().equals("ACTIVE"));
        assertThat(auth.listDevices(other.token())).hasSize(1);
        assertThat(call(other.token(),"/api/devices?userId="+aid,HttpMethod.GET,null).getBody()).doesNotContain(a1.user().deviceId(),a2.user().deviceId());
        assertThat(call(other.token(),"/api/devices/"+a2.user().deviceId()+"/revoke",HttpMethod.POST,null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(call(a1.token(),"/api/devices",HttpMethod.GET,null).getBody()).doesNotContain(a1.token(),AuthService.hashToken(a1.token()),"clientDeviceKey");
    }

    @Test void combinedOutboundCheckRejectsRevokedExpiredAndForeignSessions() {
        var first=login(b,key()); var second=login(b,key());
        String hash=AuthService.hashToken(first.token());
        long message=Long.parseLong(chats.send(aid,g,new ChatDtos.SendMessageRequest(
                Long.toString(g),key(),"outbound authorization")).message().id());
        assertThat(sessions.canDeliver(hash,bid,g,1)).isTrue();
        assertThat(sessions.canDeliverMessage(hash,bid,message)).isTrue();
        assertThat(sessions.canDeliver(hash,aid,g,1)).isFalse();
        assertThat(sessions.canDeliverMessage(hash,aid,message)).isFalse();
        jdbc.update("UPDATE login_sessions SET expires_at=TIMESTAMPADD(SECOND,-1,CURRENT_TIMESTAMP) WHERE token_hash=?",hash);
        assertThat(sessions.canDeliver(hash,bid,g,1)).isFalse();
        assertThat(sessions.canDeliverMessage(hash,bid,message)).isFalse();
        jdbc.update("UPDATE login_sessions SET expires_at=TIMESTAMPADD(HOUR,1,CURRENT_TIMESTAMP) WHERE token_hash=?",hash);
        auth.revokeDevice(second.token(),first.user().deviceId());
        assertThat(sessions.canDeliver(hash,bid,g,1)).isFalse();
        assertThat(sessions.canDeliverMessage(hash,bid,message)).isFalse();
        assertThat(sessions.canDeliver(AuthService.hashToken(second.token()),bid,g,1)).isTrue();
    }

    @Test void combinedOutboundCheckUsesCurrentMembershipAndJoinBoundary() {
        String hash=AuthService.hashToken(login(b,key()).token());
        long first=Long.parseLong(chats.send(aid,g,new ChatDtos.SendMessageRequest(
                Long.toString(g),key(),"before membership change")).message().id());
        long second=Long.parseLong(chats.send(aid,g,new ChatDtos.SendMessageRequest(
                Long.toString(g),key(),"after membership change")).message().id());
        jdbc.update("UPDATE conversation_members SET status='LEFT' WHERE conversation_id=? AND user_id=?",g,bid);
        assertThat(sessions.canDeliver(hash,bid,g,2)).isFalse();
        assertThat(sessions.canDeliverMessage(hash,bid,second)).isFalse();
        jdbc.update("UPDATE conversation_members SET status='ACTIVE',joined_seq=2 WHERE conversation_id=? AND user_id=?",g,bid);
        assertThat(sessions.canDeliver(hash,bid,g,1)).isFalse();
        assertThat(sessions.canDeliverMessage(hash,bid,first)).isFalse();
        assertThat(sessions.canDeliver(hash,bid,g,2)).isTrue();
        assertThat(sessions.canDeliverMessage(hash,bid,second)).isTrue();
        jdbc.update("UPDATE conversations SET status='DISSOLVED' WHERE id=?",g);
        assertThat(sessions.canDeliver(hash,bid,g,2)).isFalse();
        assertThat(sessions.canDeliverMessage(hash,bid,second)).isFalse();
    }
    @Test void concurrentFirstLoginsDoNotDeadlockAcrossEmptySessionIndexRanges() throws Exception {
        var pool=Executors.newFixedThreadPool(6);
        try {
            var tasks=new ArrayList<Future<AuthService.LoginResult>>();
            for(int i=0;i<12;i++){final String name=i%2==0?a:b; tasks.add(pool.submit(()->login(name,key())));}
            for(var task:tasks) {var result=task.get(20,TimeUnit.SECONDS);assertThat(auth.currentUser(result.token()).deviceId()).isEqualTo(result.user().deviceId());}
        } finally {pool.shutdownNow();}
    }
    @Test void revocationInvalidatesCookieTicketsSendAndSyncButLeavesOtherDevice() {
        var a1=login(a,key()); var a2=login(a,key());
        var ticket=tickets.issue(aid,AuthService.hashToken(a2.token()));
        auth.revokeDevice(a1.token(),a2.user().deviceId());
        auth.revokeDevice(a1.token(),a2.user().deviceId());
        assertThatThrownBy(()->auth.currentUser(a2.token())).isInstanceOf(AuthException.class);
        for(String path:List.of("/api/devices","/api/conversations/"+g+"/messages","/api/conversations/"+g+"/sync?afterSeq=0&membershipVersion=1"))
            assertThat(call(a2.token(),path,HttpMethod.GET,null).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        // 票据即使尚未过期且未使用，绑定的会话也已失效。
        var grant=tickets.consume(ticket.ticket());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM login_sessions WHERE token_hash=? AND revoked_at IS NULL",Integer.class,grant.sessionHash())).isZero();
        var old=new ChatSocketAuthorization.SocketUser(a,aid,AuthService.hashToken(a2.token()));
        assertThatThrownBy(()->chats.sendAuthenticated(old,g,new ChatDtos.SendMessageRequest(Long.toString(g),key(),"不可保存"))).isInstanceOf(ChatException.class);
        assertThat(auth.currentUser(a1.token()).deviceId()).isEqualTo(a1.user().deviceId());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM messages WHERE conversation_id=?",Integer.class,g)).isZero();
    }
    @Test void reloginReusesOnlyOwnedDeviceAndRotatesBrowserState() {
        String device=key(); var first=login(a,device); var same=login(a,device); var foreign=login(b,device);
        assertThat(same.user().deviceId()).isEqualTo(first.user().deviceId());
        assertThat(same.user().loginId()).isNotEqualTo(first.user().loginId());
        assertThat(foreign.user().deviceId()).isNotEqualTo(same.user().deviceId());
        assertThatThrownBy(()->auth.currentUser(first.token())).isInstanceOf(AuthException.class);
        assertThat(auth.listDevices(same.token())).hasSize(1);
        auth.revokeDevice(same.token(),same.user().deviceId());
        var revived=login(a,device); assertThat(revived.user().deviceId()).isEqualTo(same.user().deviceId());
        assertThat(auth.listDevices(revived.token()).getFirst().state()).isEqualTo("ACTIVE");
        assertThat(auth.currentUser(foreign.token()).id()).isEqualTo(Long.toString(bid));
    }
    @Test void stalePageCannotUseNewCookieAndDeviceNumberCannotReplaceCredential() {
        var first=login(a,key()); var second=login(b,key());
        assertThat(call(second.token(),"/api/conversations",HttpMethod.GET,first.user().loginId()).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(call(first.user().deviceId(),"/api/devices",HttpMethod.GET,null).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(call(first.user().loginId(),"/api/devices",HttpMethod.GET,null).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }
    @Test void recentActivityWritesAreThrottledAndExpiryIsVisible() {
        var first=login(a,key()); var second=login(a,key());
        jdbc.update("UPDATE devices SET last_seen_at=CURRENT_TIMESTAMP(6)-INTERVAL 120 SECOND WHERE id=?",first.user().deviceId());
        auth.currentUser(first.token());
        var before=jdbc.queryForObject("SELECT last_seen_at FROM devices WHERE id=?",java.sql.Timestamp.class,first.user().deviceId());
        for(int i=0;i<20;i++) auth.currentUser(first.token());
        assertThat(jdbc.queryForObject("SELECT last_seen_at FROM devices WHERE id=?",java.sql.Timestamp.class,first.user().deviceId())).isEqualTo(before);
        jdbc.update("UPDATE login_sessions SET expires_at=CURRENT_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE token_hash=?",AuthService.hashToken(second.token()));
        assertThat(auth.listDevices(first.token()).stream().filter(d->d.id().equals(second.user().deviceId())).findFirst().orElseThrow().state()).isEqualTo("EXPIRED");
    }
    @Test void rolledBackRevocationKeepsCredentialsValid() {
        var first=login(a,key()); var second=login(a,key());
        assertThatThrownBy(()->new TransactionTemplate(transactions).execute(status->{auth.revokeDevice(first.token(),second.user().deviceId());throw new IllegalStateException("验收回滚");})).isInstanceOf(IllegalStateException.class);
        assertThat(auth.currentUser(second.token()).deviceId()).isEqualTo(second.user().deviceId());
    }
    @Test void sendQueuedBehindRevocationCannotSave() throws Exception {
        var first=login(a,key()); var second=login(a,key());
        var revoked=new CountDownLatch(1); var release=new CountDownLatch(1); var pool=Executors.newFixedThreadPool(2);
        try {
            var tx=pool.submit(()->new TransactionTemplate(transactions).execute(status->{
                auth.revokeDevice(first.token(),second.user().deviceId()); revoked.countDown();
                try { if(!release.await(5,TimeUnit.SECONDS)) throw new IllegalStateException("timeout"); } catch(InterruptedException e){throw new RuntimeException(e);} return null;
            }));
            assertThat(revoked.await(5,TimeUnit.SECONDS)).isTrue();
            var sent=pool.submit(()->chats.sendAuthenticated(new ChatSocketAuthorization.SocketUser(a,aid,AuthService.hashToken(second.token())),g,new ChatDtos.SendMessageRequest(Long.toString(g),key(),"排队撤销")));
            release.countDown();tx.get(5,TimeUnit.SECONDS);
            assertThatThrownBy(()->sent.get(5,TimeUnit.SECONDS)).hasCauseInstanceOf(ChatException.class);
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM messages WHERE conversation_id=?",Integer.class,g)).isZero();
        } finally {release.countDown();pool.shutdownNow();}
    }
}
