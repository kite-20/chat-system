package com.example.chat.friend;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.example.chat.auth.AuthService;
import com.example.chat.auth.UserMapper;
import com.example.chat.chat.ChatException;
import com.example.chat.chat.ChatService;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT, properties="app.demo.enabled=false")
class FriendIntegrationTest {
    @Autowired FriendService service;
    @MockitoSpyBean FriendMapper mapper;
    @Autowired UserMapper users;
    @Autowired PasswordEncoder passwords;
    @Autowired AuthService auth;
    @Autowired ChatService chats;
    @Autowired JdbcTemplate jdbc;
    @Autowired TestRestTemplate http;
    @Autowired org.springframework.transaction.PlatformTransactionManager transactions;
    @Autowired com.example.chat.chat.DeviceSyncService deviceSync;
    long a,b,c;
    String nameA,nameB,nameC;
    @BeforeEach void seed() {
        String suffix=UUID.randomUUID().toString().replace("-", "").substring(0,10);
        nameA="friend_a_"+suffix; nameB="friend_b_"+suffix; nameC="friend_c_"+suffix;
        String hash=passwords.encode("FriendTest!2026");
        users.insert(nameA,hash,"好友甲"); users.insert(nameB,hash,"好友乙"); users.insert(nameC,hash,"好友丙");
        a=users.findByUsername(nameA).id(); b=users.findByUsername(nameB).id(); c=users.findByUsername(nameC).id();
    }
    @AfterEach void cleanup() {
        reset(mapper);
        String ids=a+","+b+","+c;
        jdbc.update("DELETE FROM messages WHERE sender_id IN ("+ids+")");
        var conversations=jdbc.queryForList("SELECT conversation_id FROM conversation_members WHERE user_id IN ("+ids+")",Long.class);
        for (long id:conversations) {
            jdbc.update("DELETE FROM conversation_members WHERE conversation_id=?",id);
            jdbc.update("DELETE FROM conversations WHERE id=?",id);
        }
        jdbc.update("DELETE FROM friendships WHERE user_id IN ("+ids+") OR friend_id IN ("+ids+")");
        jdbc.update("DELETE FROM friend_requests WHERE from_user_id IN ("+ids+") OR to_user_id IN ("+ids+")");
        jdbc.update("DELETE FROM websocket_tickets WHERE user_id IN ("+ids+")");
        jdbc.update("DELETE FROM login_sessions WHERE user_id IN ("+ids+")");
        jdbc.update("DELETE FROM users WHERE id IN ("+ids+")");
    }
    String key() { return UUID.randomUUID().toString(); }
    long apply() { return Long.parseLong(service.apply(a,b,key()).id()); }
    void befriend() { service.respond(b,apply(),true); }
    void code(Runnable action,String expected) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(ChatException.class,error -> assertThat(error.code()).isEqualTo(expected));
    }
    long count(String table) { return jdbc.queryForObject("SELECT COUNT(*) FROM "+table,Long.class); }
    long ownRequests() { return jdbc.queryForObject("SELECT COUNT(*) FROM friend_requests WHERE from_user_id=?",Long.class,a); }
    @Test void searchIsBoundAndSelfIsExcluded() {
        assertThat(service.search(a,nameA)).isEmpty();
        assertThat(service.search(a,nameB)).extracting(FriendDtos.SearchResult::id).containsExactly(Long.toString(b));
        assertThat(service.search(a,"no_such_account_91234")).isEmpty();
        code(()->service.search(a,"%' OR 1=1"),"INVALID_SEARCH");
        code(()->service.search(a,""),"INVALID_SEARCH");
        code(()->service.apply(a,a,key()),"SELF_FRIENDSHIP");
        code(()->service.apply(a,Long.MAX_VALUE,key()),"USER_NOT_FOUND");
        code(()->service.apply(a,b,"bad"),"INVALID_REQUEST_ID");
        // underscore 在账号里是普通字符，不作为 LIKE 的单字符通配符。
        String wildcard=nameB.replace('_','x'); users.insert(wildcard,users.findByUsername(nameB).passwordHash(),"通配干扰");
        try { assertThat(service.search(a,"friend_b_")).extracting(FriendDtos.SearchResult::username).contains(nameB).doesNotContain(wildcard); }
        finally { jdbc.update("DELETE FROM users WHERE username=?",wildcard); }
    }
    @Test void originalRequestIdRetriesAndDifferentTargetConflicts() {
        String id=key(); var first=service.apply(a,b,id);
        assertThat(service.apply(a,b,id).id()).isEqualTo(first.id());
        code(()->service.apply(a,c,id),"REQUEST_ID_CONFLICT");
        code(()->service.apply(a,b,key()),"REQUEST_PENDING");
        code(()->service.apply(b,a,key()),"REQUEST_PENDING");
        assertThat(ownRequests()).isEqualTo(1);
    }
    @Test void acceptCreatesBothDirectionsOnceAndDecisionCannotChange() {
        long id=apply(); service.respond(b,id,true); service.respond(b,id,true);
        assertThat(service.list(a)).extracting(FriendDtos.Person::id).containsExactly(Long.toString(b));
        assertThat(service.list(b)).extracting(FriendDtos.Person::id).containsExactly(Long.toString(a));
        assertThat(service.list(c)).isEmpty();
        code(()->service.respond(b,id,false),"REQUEST_ALREADY_HANDLED");
        code(()->service.apply(a,b,key()),"ALREADY_FRIENDS");
        assertThat(service.search(a,nameB).getFirst().relationship()).isEqualTo("FRIEND");
    }
    @Test void rejectionAllowsNewRequestButOldRetriesKeepOldResult() {
        String oldKey=key(); long old=Long.parseLong(service.apply(a,b,oldKey).id());
        service.respond(b,old,false); service.respond(b,old,false);
        assertThat(service.apply(a,b,oldKey).status()).isEqualTo("REJECTED");
        assertThat(ownRequests()).isEqualTo(1);
        long next=apply(); assertThat(next).isNotEqualTo(old);
        code(()->service.respond(b,old,true),"REQUEST_ALREADY_HANDLED");
        assertThat(service.list(a)).isEmpty();
        service.respond(b,next,true); assertThat(service.list(a)).hasSize(1);
    }
    @Test void onlyRecipientMayDecideAndNonFriendsCannotCreateConversation() {
        long id=apply();
        code(()->service.respond(a,id,true),"REQUEST_NOT_FOUND");
        code(()->service.respond(c,id,false),"REQUEST_NOT_FOUND");
        assertThat(service.requests(c)).isEmpty();
        assertThat(service.requests(a)).hasSize(1);
        assertThat(service.requests(b)).hasSize(1);
        code(()->service.openDirect(a,b),"FRIENDSHIP_REQUIRED");
        code(()->service.openDirect(a,c),"FRIENDSHIP_REQUIRED");
    }
    @Test void secondFriendshipInsertFailureRollsBackBothRelationsAndDecision() {
        long id=apply();
        doThrow(new org.springframework.dao.DataIntegrityViolationException("injected second insert failure"))
                .when(mapper).insertFriendship(b,a);
        try { assertThatThrownBy(()->service.respond(b,id,true)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class); }
        finally { reset(mapper); }
        assertThat(service.list(a)).isEmpty(); assertThat(service.list(b)).isEmpty();
        assertThat(service.requests(a).getFirst().status()).isEqualTo("PENDING");
        service.respond(b,id,true); assertThat(service.list(a)).hasSize(1);
    }
    @Test void concurrentSameApplicationWritesOneRow() throws Exception {
        String id=key();
        var tasks=java.util.stream.IntStream.range(0,8).mapToObj(i -> CompletableFuture.supplyAsync(()->service.apply(a,b,id))).toList();
        CompletableFuture.allOf(tasks.toArray(CompletableFuture[]::new)).get(20,TimeUnit.SECONDS);
        assertThat(tasks.stream().map(t->t.join().id()).distinct()).hasSize(1);
        assertThat(ownRequests()).isEqualTo(1);
    }
    @Test void simultaneousCrossApplicationsKeepOnePendingAndRequireExplicitAccept() throws Exception {
        var one=CompletableFuture.supplyAsync(()->attemptApply(a,b));
        var two=CompletableFuture.supplyAsync(()->attemptApply(b,a));
        CompletableFuture.allOf(one,two).get(20,TimeUnit.SECONDS);
        assertThat(java.util.List.of(one.join(),two.join())).containsExactlyInAnyOrder("PENDING","REQUEST_PENDING");
        assertThat(service.requests(a)).hasSize(1); assertThat(service.list(a)).isEmpty();
    }
    String attemptApply(long from,long to) {
        try { return service.apply(from,to,key()).status(); } catch(ChatException e) { return e.code(); }
    }
    @Test void concurrentRepeatedAcceptAndConversationOpenAreUnique() throws Exception {
        long id=apply();
        var accepts=java.util.stream.IntStream.range(0,6).mapToObj(i -> CompletableFuture.supplyAsync(()->service.respond(b,id,true))).toList();
        CompletableFuture.allOf(accepts.toArray(CompletableFuture[]::new)).get(20,TimeUnit.SECONDS);
        assertThat(service.list(a)).hasSize(1); assertThat(service.list(b)).hasSize(1);
        var opens=java.util.stream.IntStream.range(0,8).mapToObj(i -> CompletableFuture.supplyAsync(()->
                i%2==0?service.openDirect(a,b):service.openDirect(b,a))).toList();
        CompletableFuture.allOf(opens.toArray(CompletableFuture[]::new)).get(20,TimeUnit.SECONDS);
        assertThat(opens.stream().map(t->t.join().id()).distinct()).hasSize(1);
        long conv=Long.parseLong(opens.getFirst().join().id());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM conversation_members WHERE conversation_id=?",Integer.class,conv)).isEqualTo(2);
        assertThat(chats.conversations(c)).isEmpty();
        code(()->chats.history(c,conv,null,50),"CONVERSATION_NOT_FOUND");
    }
    @Test void competingAcceptAndRejectHaveOneFinalDecision() throws Exception {
        long id=apply();
        var yes=CompletableFuture.supplyAsync(()->attemptDecision(id,true));
        var no=CompletableFuture.supplyAsync(()->attemptDecision(id,false));
        CompletableFuture.allOf(yes,no).get(20,TimeUnit.SECONDS);
        String finalState=service.requests(a).getFirst().status();
        assertThat(java.util.List.of(yes.join(),no.join())).contains(finalState,"REQUEST_ALREADY_HANDLED");
        assertThat(service.list(a)).hasSize(finalState.equals("ACCEPTED")?1:0);
        assertThat(service.list(b)).hasSize(finalState.equals("ACCEPTED")?1:0);
    }
    @Test void existingDirectSummaryDoesNotWaitOnConversationWriteLockUsedByDeviceAck() throws Exception {
        befriend();long conversation=Long.parseLong(service.openDirect(a,b).id());
        String token=auth.login(nameA,"FriendTest!2026",null).token();
        var locked=new java.util.concurrent.CountDownLatch(1);var release=new java.util.concurrent.CountDownLatch(1);
        var ack=CompletableFuture.runAsync(()->new org.springframework.transaction.support.TransactionTemplate(transactions).executeWithoutResult(s->{
            jdbc.queryForObject("SELECT last_seq FROM conversations WHERE id=? FOR UPDATE",Long.class,conversation);locked.countDown();
            try{if(!release.await(5,TimeUnit.SECONDS))throw new IllegalStateException("timeout");}catch(InterruptedException e){throw new RuntimeException(e);}
            deviceSync.initialize(token,conversation,new com.example.chat.chat.DeviceSyncService.Init(key(),null,1));
        }));
        assertThat(locked.await(5,TimeUnit.SECONDS)).isTrue();
        var open=CompletableFuture.supplyAsync(()->service.openDirect(a,b));
        try { assertThat(open.get(2,TimeUnit.SECONDS).id()).isEqualTo(Long.toString(conversation)); }
        finally { release.countDown();CompletableFuture.allOf(ack,open).get(10,TimeUnit.SECONDS); }
        assertThat(deviceSync.state(token,conversation,1).ackSeq()).isEqualTo("0");
    }
    String attemptDecision(long id,boolean accept) {
        try { return service.respond(b,id,accept).status(); } catch(ChatException e) { return e.code(); }
    }
    @Test void httpAuthenticationOwnershipAndCsrfAreEnforced() {
        for(String path:new String[]{"/api/friends","/api/friend-requests","/api/users/search?q=alice"})
            assertThat(http.getForEntity(path,String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        var headers=new HttpHeaders(); headers.set("X-Requested-With","fetch");
        assertThat(http.postForEntity("/api/friend-requests",new HttpEntity<>(Map.of("targetUserId",Long.toString(b),"clientRequestId",key()),headers),String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        long id=apply();
        headers.set(HttpHeaders.COOKIE,"CHAT_SESSION="+auth.login(nameC,"FriendTest!2026",null).token());
        assertThat(http.postForEntity("/api/friend-requests/"+id+"/accept",new HttpEntity<>(headers),String.class).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(http.postForEntity("/api/friends/"+b+"/conversation",new HttpEntity<>(headers),String.class).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        headers.set("Origin","http://foreign.test");
        assertThat(http.postForEntity("/api/friend-requests/"+id+"/accept",new HttpEntity<>(headers),String.class).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        var search=http.exchange("/api/users/search?q="+nameB,HttpMethod.GET,new HttpEntity<>(headers),String.class);
        assertThat(search.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(search.getBody()).doesNotContain("password", "$2", "token");
    }
}
