package com.example.chat.outbox;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import com.example.chat.auth.*;
import com.example.chat.chat.*;
import com.example.chat.group.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.messaging.simp.stomp.*;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(properties={"app.demo.enabled=false","app.outbox.enabled=false",
    "app.outbox.lease-ms=350","app.outbox.retry-base-ms=40","app.outbox.retry-max-ms=80","app.outbox.max-attempts=3"})
class OutboxIntegrationTest {
    @Autowired ChatService chats;
    @Autowired GroupService groups;
    @Autowired AuthService auth;
    @Autowired UserMapper users;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired PlatformTransactionManager transactions;
    @Autowired OutboxQueue queue;
    @Autowired OutboxMapper events;
    @Autowired OutboxWorker worker;
    @Autowired ChatMapper messages;
    @Autowired WebSocketTicketService tickets;
    @Autowired ChatSocketAuthorization sockets;
    @org.springframework.test.context.bean.override.mockito.MockitoBean com.example.chat.mq.RocketMqTransport transport;
    long a,b,g;String name,tokenA,tokenB;final List<String> connections=new ArrayList<>();
    String key(){return UUID.randomUUID().toString();}
    @BeforeEach void seed(){
        try { when(transport.publish(any())).thenReturn("test-protocol-confirmation"); } catch(Exception e) { throw new RuntimeException(e); }
        name="out_"+key().substring(0,8);String hash=passwords.encode("Outbox!2026");
        users.insert(name+"a",hash,"甲");a=users.findByUsername(name+"a").id();
        users.insert(name+"b",hash,"乙");b=users.findByUsername(name+"b").id();
        jdbc.update("INSERT INTO friendships(user_id,friend_id) VALUES(?,?),(?,?)",a,b,b,a);
        g=Long.parseLong(groups.create(b,new GroupDtos.Create("Outbox集成群",List.of(Long.toString(a)),key())).id());
        tokenA=auth.login(name+"a","Outbox!2026",null).token();tokenB=auth.login(name+"b","Outbox!2026",null).token();
    }
    ChatDtos.MessageView send(String id,String text){return chats.send(b,g,new ChatDtos.SendMessageRequest(Long.toString(g),id,text)).message();}
    int count(String table){return jdbc.queryForObject("SELECT COUNT(*) FROM "+table+(table.equals("messages")?" WHERE conversation_id=?":" WHERE message_id IN (SELECT id FROM messages WHERE conversation_id=?)"),Integer.class,g);}
    @AfterEach void clean(){
        connections.forEach(sockets::closed);
        jdbc.update("DELETE FROM messages WHERE conversation_id=?",g);jdbc.update("DELETE FROM conversation_members WHERE conversation_id=?",g);jdbc.update("DELETE FROM conversations WHERE id=?",g);
        for(long id:new long[]{a,b}){jdbc.update("DELETE FROM friendships WHERE user_id=? OR friend_id=?",id,id);jdbc.update("DELETE FROM websocket_tickets WHERE user_id=?",id);jdbc.update("DELETE FROM login_sessions WHERE user_id=?",id);jdbc.update("DELETE FROM users WHERE id=?",id);}
    }
    @Test void messageAndEventCommitTogetherAndActuallyRollbackTogether(){
        String request=key();
        assertThatThrownBy(()->new TransactionTemplate(transactions).executeWithoutResult(s->{
            send(request,"必须回滚");assertThat(count("messages")).isEqualTo(1);assertThat(count("outbox_events")).isEqualTo(1);
            throw new IllegalStateException("force actual rollback after both inserts");
        })).isInstanceOf(IllegalStateException.class);
        assertThat(count("messages")).isZero();assertThat(count("outbox_events")).isZero();
        assertThat(jdbc.queryForObject("SELECT last_seq FROM conversations WHERE id=?",Long.class,g)).isZero();
        send(request,"必须回滚");assertThat(count("messages")).isEqualTo(1);assertThat(count("outbox_events")).isEqualTo(1);
    }
    @Test void eventInsertFailureRollsBackAlreadyInsertedMessageAndSequence(){
        // 真正使MySQL事件插入失败，不伪造保存成功。
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM outbox_events",Integer.class)).isZero();
        jdbc.execute("ALTER TABLE outbox_events ADD CONSTRAINT ck_outbox_test_reject CHECK (message_id=0)");
        try { assertThatThrownBy(()->send(key(),"事件表写入失败")).isInstanceOf(org.springframework.dao.DataAccessException.class); }
        finally { jdbc.execute("ALTER TABLE outbox_events DROP CHECK ck_outbox_test_reject"); }
        assertThat(count("messages")).isZero();assertThat(count("outbox_events")).isZero();
        assertThat(jdbc.queryForObject("SELECT last_seq FROM conversations WHERE id=?",Long.class,g)).isZero();
    }
    @Test void concurrentOriginalRequestHasExactlyOneMessageAndEventAndConflictIsRejected() throws Exception {
        String id=key();var tasks=new ArrayList<CompletableFuture<String>>();
        for(int i=0;i<6;i++) tasks.add(CompletableFuture.supplyAsync(()->send(id,"同一条").id()));
        CompletableFuture.allOf(tasks.toArray(CompletableFuture[]::new)).get(15,TimeUnit.SECONDS);
        assertThat(tasks.stream().map(CompletableFuture::join).distinct().count()).isEqualTo(1);
        assertThat(count("messages")).isEqualTo(1);assertThat(count("outbox_events")).isEqualTo(1);
        assertThatThrownBy(()->send(id,"更换内容")).isInstanceOfSatisfying(ChatException.class,e->assertThat(e.code()).isEqualTo("CLIENT_MESSAGE_ID_CONFLICT"));
        assertThat(count("outbox_events")).isEqualTo(1);
    }
    @Test void concurrentClaimsHaveOneOwnerAndExpiredLeaseFencesBothOldSuccessAndFailure() throws Exception {
        send(key(),"并发领取");var tasks=new ArrayList<CompletableFuture<OutboxMapper.Event>>();
        for(int i=0;i<8;i++)tasks.add(CompletableFuture.supplyAsync(queue::claim));
        CompletableFuture.allOf(tasks.toArray(CompletableFuture[]::new)).get(10,TimeUnit.SECONDS);
        var claimed=tasks.stream().map(CompletableFuture::join).filter(Objects::nonNull).toList();assertThat(claimed).hasSize(1);
        var old=claimed.getFirst();assertThat(queue.claim()).isNull();Thread.sleep(400);
        assertThat(queue.complete(old,"old")).isFalse();assertThat(queue.fail(old,new RuntimeException())).isFalse();
        var fresh=queue.claim();assertThat(fresh.id()).isEqualTo(old.id());assertThat(fresh.leaseToken()).isNotEqualTo(old.leaseToken());
        assertThat(queue.complete(old,"old")).isFalse();assertThat(queue.fail(old,new RuntimeException())).isFalse();assertThat(queue.owns(old)).isFalse();
        assertThat(queue.complete(fresh,"confirmed")).isTrue();assertThat(events.find(old.id()).status()).isEqualTo("PUBLISHED");
    }
    @Test void retryUsesRealDatabaseScheduleCapsDelayAndRetainsTerminalFailure() throws Exception {
        send(key(),"重试");var first=queue.claim();assertThat(queue.fail(first,new OutboxFaults.InjectedFailure())).isTrue();
        var pending=events.find(first.id());assertThat(pending.status()).isEqualTo("PENDING");assertThat(pending.lastError()).isEqualTo("LOCAL_INJECTED_FAILURE");
        assertThat(java.time.Duration.between(pending.updatedAt(),pending.availableAt()).toMillis()).isBetween(39L,41L);Thread.sleep(60);
        var second=queue.claim();assertThat(second.attempts()).isEqualTo(2);queue.fail(second,new OutboxFaults.InjectedFailure());Thread.sleep(100);
        var third=queue.claim();assertThat(third.attempts()).isEqualTo(3);queue.fail(third,new OutboxFaults.InjectedFailure());
        var terminal=events.find(first.id());assertThat(terminal.status()).isEqualTo("FAILED");assertThat(terminal.lastError()).isNotBlank();assertThat(queue.claim()).isNull();
        assertThat(java.time.Duration.between(terminal.updatedAt(),terminal.availableAt()).toMillis()).isBetween(79L,81L);
    }
    @Test void lastAttemptInterruptedBecomesFailedAfterActualExpiry() throws Exception {
        send(key(),"中断");var first=queue.claim();Thread.sleep(400);var second=queue.claim();Thread.sleep(400);var third=queue.claim();Thread.sleep(400);
        assertThat(first.id()).isEqualTo(second.id()).isEqualTo(third.id());assertThat(queue.claim()).isNull();
        assertThat(events.find(first.id()).status()).isEqualTo("FAILED");assertThat(events.find(first.id()).lastError()).contains("LEASE_EXPIRED");assertThat(queue.complete(third,"late")).isFalse();
    }
    @Test void confirmedPublicationDoesNotPretendConsumptionOrDeviceAck(){
        send(key(),"离线");var e=queue.claim();worker.dispatch(e);
        var done=events.find(e.id());assertThat(done.status()).isEqualTo("PUBLISHED");assertThat(done.dispatchedUsers()).isNull();
        assertThat(done.lastMqMessageId()).isEqualTo("test-protocol-confirmation");
        assertThat(jdbc.queryForObject("SELECT status FROM mq_publication_attempts WHERE event_id=?",String.class,e.id())).isEqualTo("SEND_OK");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM mq_consumption_attempts WHERE event_id=?",Integer.class,e.id())).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM device_sync_generations WHERE conversation_id=?",Integer.class,g)).isZero();
    }
    void connect(long user,String token){
        String id=key();connections.add(id);var h=StompHeaderAccessor.create(StompCommand.CONNECT);h.setSessionId(id);h.setLeaveMutable(true);
        var transport=mock(org.springframework.web.socket.WebSocketSession.class);when(transport.getId()).thenReturn(id);when(transport.isOpen()).thenReturn(true);sockets.opened(transport);
        h.setNativeHeader("x-chat-ticket",tickets.issue(user,AuthService.hashToken(token)).ticket());sockets.preSend(MessageBuilder.createMessage(new byte[0],h.getMessageHeaders()),null);
    }
    @Test void delayedPublisherRechecksDeviceMemberRejoinAndDissolution(){
        connect(a,tokenA);connect(b,tokenB);var network=mock(SimpMessagingTemplate.class);
        var registry=mock(org.springframework.messaging.simp.user.SimpUserRegistry.class);
        for(int i=0;i<2;i++) {
            var user=mock(org.springframework.messaging.simp.user.SimpUser.class);
            var session=mock(org.springframework.messaging.simp.user.SimpSession.class);
            var subscription=mock(org.springframework.messaging.simp.user.SimpSubscription.class);
            when(subscription.getDestination()).thenReturn("/user/queue/messages");
            when(session.getId()).thenReturn(connections.get(i));
            when(session.getSubscriptions()).thenReturn(Set.of(subscription));
            when(user.getSessions()).thenReturn(Set.of(session));
            when(registry.getUser(name+(i==0?"a":"b"))).thenReturn(user);
        }
        var publisher=new OutboxPublisher(new LocalMessageDelivery(sockets,network,mock(DeliveryLatencyRecorder.class),
                new com.example.chat.health.PipelineTimings(),registry),
                mock(com.example.chat.routes.CrossGatewayRelay.class));
        var saved=send(key(),"延迟旧事件");var message=messages.findMessage(Long.parseLong(saved.id()));
        assertThat(publisher.publish(message)).isEqualTo(2);
        verify(network).convertAndSendToUser(eq(connections.get(0)),eq("/queue/messages"),any(),anyMap());
        verify(network).convertAndSendToUser(eq(connections.get(1)),eq("/queue/messages"),any(),anyMap());
        clearInvocations(network);
        groups.remove(b,g,a);assertThat(publisher.publish(message)).isEqualTo(1);
        verify(network,never()).convertAndSendToUser(eq(connections.get(0)),anyString(),any(),anyMap());clearInvocations(network);
        groups.invite(b,g,a);assertThat(publisher.publish(message)).isEqualTo(1);
        var fresh=messages.findMessage(Long.parseLong(send(key(),"本次加入后").id()));assertThat(publisher.publish(fresh)).isEqualTo(2);
        auth.revokeDevice(tokenA,auth.currentUser(tokenA).deviceId());assertThat(publisher.publish(fresh)).isEqualTo(1);
        groups.dissolve(b,g);assertThat(publisher.publish(fresh)).isZero();
    }
    @Test void staleWorkerDoesNotDispatchAfterLeaseReclaimed() throws Exception {
        send(key(),"迟到执行");var old=queue.claim();Thread.sleep(400);var fresh=queue.claim();worker.dispatch(old);
        assertThat(events.find(old.id()).status()).isEqualTo("PROCESSING");assertThat(events.find(old.id()).leaseToken()).isEqualTo(fresh.leaseToken());
        worker.dispatch(fresh);assertThat(events.find(old.id()).status()).isEqualTo("PUBLISHED");
    }
    @Test void unknownPublicationConfirmationRetainsPendingAndAuditWithoutMarkingPublished() throws Exception {
        when(transport.publish(any())).thenThrow(new java.io.IOException("test confirmation lost"));
        send(key(),"未知确认");var e=queue.claim();worker.dispatch(e);
        assertThat(events.find(e.id()).status()).isEqualTo("PENDING");assertThat(events.find(e.id()).publishedAt()).isNull();
        assertThat(jdbc.queryForObject("SELECT status FROM mq_publication_attempts WHERE event_id=?",String.class,e.id())).isEqualTo("UNKNOWN");
    }
    @Test void legacyCompletedIsNotRepublishedAndFailedRequiresExplicitReplay() {
        send(key(),"旧完成");jdbc.update("UPDATE outbox_events SET status='COMPLETED',delivery_mode='LEGACY_SOCKET' WHERE message_id IN(SELECT id FROM messages WHERE conversation_id=?)",g);
        assertThat(queue.claim()).isNull();
    }
}
