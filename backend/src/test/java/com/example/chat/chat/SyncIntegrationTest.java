package com.example.chat.chat;

import static org.assertj.core.api.Assertions.*;
import com.example.chat.auth.*;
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
class SyncIntegrationTest {
    @Autowired ChatService chats;
    @Autowired GroupService groups;
    @Autowired UserMapper users;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired AuthService auth;
    @Autowired TestRestTemplate http;
    @Autowired PlatformTransactionManager transactions;
    long a,b,c,g; String username;
    String key() { return UUID.randomUUID().toString(); }
    @BeforeEach void seed() {
        String prefix="sync_"+key().substring(0,8); String hash=passwords.encode("SyncTest!2026"); username=prefix+"a";
        users.insert(username,hash,"补齐甲"); a=users.findByUsername(username).id();
        users.insert(prefix+"b",hash,"补齐乙"); b=users.findByUsername(prefix+"b").id();
        users.insert(prefix+"c",hash,"非成员"); c=users.findByUsername(prefix+"c").id();
        jdbc.update("INSERT INTO friendships(user_id,friend_id) VALUES(?,?),(?,?)",a,b,b,a);
        g=Long.parseLong(groups.create(a,new GroupDtos.Create("补齐集成群",List.of(Long.toString(b)),key())).id());
    }
    void send(int n) { for(int i=0;i<n;i++) chats.send(a,g,new ChatDtos.SendMessageRequest(Long.toString(g),key(),"补齐"+i)); }
    ChatDtos.SyncPage sync(long user,long after,Long upper,long version,int limit) { return chats.sync(user,g,after,upper,version,limit); }
    void code(Runnable r,String code) { assertThatThrownBy(r::run).isInstanceOfSatisfying(ChatException.class,e->assertThat(e.code()).isEqualTo(code)); }
    @AfterEach void cleanup() {
        jdbc.update("DELETE FROM messages WHERE conversation_id=?",g); jdbc.update("DELETE FROM conversation_members WHERE conversation_id=?",g); jdbc.update("DELETE FROM conversations WHERE id=?",g);
        for(long id:new long[]{a,b,c}) {
            jdbc.update("DELETE FROM friendships WHERE user_id=? OR friend_id=?",id,id);
            jdbc.update("DELETE FROM websocket_tickets WHERE user_id=?",id); jdbc.update("DELETE FROM login_sessions WHERE user_id=?",id); jdbc.update("DELETE FROM users WHERE id=?",id);
        }
    }
    @Test void fixedUpperBoundPagesMatchDatabaseEvenWithConcurrentNewMessages() {
        send(125); var first=sync(b,0,null,1,50); assertThat(first.throughSeq()).isEqualTo("125");
        send(5); var result=new ArrayList<>(first.messages()); var page=first;
        while(page.hasMore()) { page=sync(b,Long.parseLong(page.nextAfterSeq()),Long.parseLong(page.throughSeq()),1,50); result.addAll(page.messages()); }
        assertThat(result).hasSize(125); assertThat(result.stream().map(ChatDtos.MessageView::id).toList()).doesNotHaveDuplicates();
        assertThat(result.stream().map(m->Long.parseLong(m.seq())).toList()).containsExactlyElementsOf(java.util.stream.LongStream.rangeClosed(1,125).boxed().toList());
        assertThat(page.nextAfterSeq()).isEqualTo("125"); assertThat(sync(b,125,null,1,50).messages()).hasSize(5);
    }
    @Test void latestPageSnapshotIsBaselineAndOlderHistoryIsIndependent() {
        send(120); var latest=chats.history(b,g,null,50);
        assertThat(latest.snapshotSeq()).isEqualTo("120"); assertThat(latest.membershipVersion()).isEqualTo("1");
        assertThat(latest.messages().getFirst().seq()).isEqualTo("71"); assertThat(latest.hasMore()).isTrue();
        send(3); assertThat(sync(b,120,null,1,50).messages()).extracting(ChatDtos.MessageView::seq).containsExactly("121","122","123");
        assertThat(chats.history(b,g,Long.parseLong(latest.nextBeforeSeq()),50).messages().getLast().seq()).isEqualTo("70");
    }
    @Test void rejoiningRejectsOldVersionAndCannotReadOldMessagesWithForgedCursor() {
        send(3); groups.remove(a,g,b); code(()->sync(b,0,null,1,50),"CONVERSATION_NOT_FOUND");
        send(2); groups.invite(a,g,b); send(2);
        code(()->sync(b,0,null,1,50),"MEMBERSHIP_CHANGED");
        var page=sync(b,0,null,2,50); assertThat(page.joinedSeq()).isEqualTo("6");
        assertThat(page.messages()).extracting(ChatDtos.MessageView::seq).containsExactly("6","7");
        assertThat(page.nextAfterSeq()).isEqualTo("7");
        groups.leave(b,g); code(()->sync(b,7,null,2,50),"CONVERSATION_NOT_FOUND");
        groups.dissolve(a,g); code(()->sync(a,0,null,1,50),"CONVERSATION_NOT_FOUND");
    }
    @Test void rejectsNonMembersAndInvalidCursors() {
        send(2); code(()->sync(c,0,null,1,50),"CONVERSATION_NOT_FOUND");
        code(()->sync(b,-1,null,1,50),"INVALID_SYNC_CURSOR"); code(()->sync(b,3,null,1,50),"INVALID_SYNC_CURSOR");
        code(()->sync(b,1,0L,1,50),"INVALID_SYNC_CURSOR"); code(()->sync(b,0,3L,1,50),"INVALID_SYNC_CURSOR");
        code(()->sync(b,0,null,1,101),"INVALID_SYNC_CURSOR"); code(()->sync(b,0,null,1,0),"INVALID_SYNC_CURSOR");
        assertThat(sync(b,2,null,1,50).messages()).isEmpty();
    }
    @Test void originalMessageCanBeRecoveredBySyncAndRetryHasSameId() {
        var request=new ChatDtos.SendMessageRequest(Long.toString(g),key(),"确认丢失");
        var saved=chats.send(b,g,request).message();
        assertThat(sync(b,0,null,1,50).messages()).containsExactly(saved);
        assertThat(chats.send(b,g,request).message().id()).isEqualTo(saved.id());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM messages WHERE conversation_id=?",Integer.class,g)).isEqualTo(1);
    }
    @Test void syncWaitingBehindRemovalChecksNewPermissions() throws Exception {
        send(1); var locked=new CountDownLatch(1); var release=new CountDownLatch(1);
        var remove=CompletableFuture.runAsync(()->new TransactionTemplate(transactions).executeWithoutResult(s->{
            jdbc.queryForObject("SELECT last_seq FROM conversations WHERE id=? FOR UPDATE",Long.class,g); locked.countDown();
            try { if(!release.await(5,TimeUnit.SECONDS)) throw new IllegalStateException("timeout"); } catch(InterruptedException e) { throw new RuntimeException(e); }
            groups.remove(a,g,b);
        }));
        assertThat(locked.await(5,TimeUnit.SECONDS)).isTrue();
        var read=CompletableFuture.runAsync(()->code(()->sync(b,0,null,1,50),"CONVERSATION_NOT_FOUND"));
        try { release.countDown(); CompletableFuture.allOf(remove,read).get(10,TimeUnit.SECONDS); } finally { release.countDown(); }
    }
    @Test void httpRequiresLoginAndRejectsLoggedOutSession() {
        String path="/api/conversations/"+g+"/sync?afterSeq=0&membershipVersion=1";
        assertThat(http.getForEntity(path,String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        String token=auth.login(username,"SyncTest!2026",null).token(); var headers=new HttpHeaders(); headers.set(HttpHeaders.COOKIE,"CHAT_SESSION="+token);
        assertThat(http.exchange(path,HttpMethod.GET,new HttpEntity<>(headers),String.class).getStatusCode()).isEqualTo(HttpStatus.OK);
        auth.logout(token); assertThat(http.exchange(path,HttpMethod.GET,new HttpEntity<>(headers),String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }
}
