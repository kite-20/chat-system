package com.example.chat.chat;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.example.chat.auth.AuthService;
import com.example.chat.auth.UserMapper;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "app.demo.enabled=false")
class ChatIntegrationTest {
    @Autowired ChatService chats;
    @Autowired ChatMapper mapper;
    @Autowired UserMapper users;
    @Autowired AuthService auth;
    @Autowired PasswordEncoder passwords;
    @Autowired JdbcTemplate jdbc;
    @Autowired TestRestTemplate client;
    @Autowired WebSocketTicketService tickets;
    long alice, bob, outsider, conversation;
    String nameA, nameB, nameC;

    @BeforeEach
    void seed() {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        nameA = "chat_a_" + suffix; nameB = "chat_b_" + suffix; nameC = "chat_c_" + suffix;
        String hash = passwords.encode("TestChat!2026");
        users.insert(nameA, hash, "测试甲"); users.insert(nameB, hash, "测试乙"); users.insert(nameC, hash, "非成员");
        alice = users.findByUsername(nameA).id(); bob = users.findByUsername(nameB).id(); outsider = users.findByUsername(nameC).id();
        jdbc.update("INSERT INTO conversations(direct_pair_key) VALUES(?)", alice + ":" + bob);
        conversation = jdbc.queryForObject("SELECT id FROM conversations WHERE direct_pair_key=?", Long.class, alice + ":" + bob);
        mapper.insertMember(conversation, alice); mapper.insertMember(conversation, bob);
    }

    @AfterEach
    void cleanup() {
        jdbc.update("DELETE FROM messages WHERE conversation_id=?", conversation);
        jdbc.update("DELETE FROM conversation_members WHERE conversation_id=?", conversation);
        jdbc.update("DELETE FROM conversations WHERE id=?", conversation);
        for (long user : new long[]{alice, bob, outsider}) {
            jdbc.update("DELETE FROM websocket_tickets WHERE user_id=?", user);
            jdbc.update("DELETE FROM login_sessions WHERE user_id=?", user);
            jdbc.update("DELETE FROM users WHERE id=?", user);
        }
    }

    ChatDtos.SendMessageRequest message(String content) {
        return new ChatDtos.SendMessageRequest(Long.toString(conversation), UUID.randomUUID().toString(), content);
    }

    @Test
    void savesActualSenderAndLoadsHistoryInSequence() {
        var first = chats.send(alice, conversation, message("你好，乙"));
        var second = chats.send(bob, conversation, message("你好，甲"));
        assertThat(first.message().senderId()).isEqualTo(Long.toString(alice));
        assertThat(first.message().seq()).isEqualTo("1");
        assertThat(second.message().seq()).isEqualTo("2");
        var history = chats.history(bob, conversation, null, 50);
        assertThat(history.messages()).extracting(ChatDtos.MessageView::content).containsExactly("你好，乙", "你好，甲");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM messages WHERE conversation_id=?", Integer.class, conversation)).isEqualTo(2);
    }

    @Test
    void membersOnlyAndUnauthenticatedHttpRejected() {
        assertThatThrownBy(() -> chats.history(outsider, conversation, null, 50)).isInstanceOf(ChatException.class);
        assertThatThrownBy(() -> chats.send(outsider, conversation, message("越权"))).isInstanceOf(ChatException.class);
        assertThat(chats.conversations(outsider)).isEmpty();
        assertThat(client.getForEntity("/api/conversations", String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(client.getForEntity("/api/conversations/" + conversation + "/messages", String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        String token = auth.login(nameC, "TestChat!2026", null).token();
        var headers = new HttpHeaders(); headers.set(HttpHeaders.COOKIE, "CHAT_SESSION=" + token);
        assertThat(client.exchange("/api/conversations/" + conversation + "/messages", org.springframework.http.HttpMethod.GET,
                new HttpEntity<>(headers), String.class).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM messages WHERE conversation_id=?", Integer.class, conversation)).isZero();
    }

    @Test
    void repeatedClientIdReturnsSameRowAndConflictingContentFails() {
        var request = message("只保存一次");
        var first = chats.send(alice, conversation, request);
        var retry = chats.send(alice, conversation, request);
        assertThat(retry.message().id()).isEqualTo(first.message().id());
        assertThatThrownBy(() -> chats.send(alice, conversation, new ChatDtos.SendMessageRequest(
                request.conversationId(), request.clientMessageId(), "篡改内容")))
                .isInstanceOfSatisfying(ChatException.class, error ->
                        assertThat(error.code()).isEqualTo("CLIENT_MESSAGE_ID_CONFLICT"));
        assertThat(chats.history(alice, conversation, null, 50).messages()).hasSize(1);
        assertThat(jdbc.queryForObject("SELECT last_seq FROM conversations WHERE id=?", Long.class, conversation)).isEqualTo(1);
    }

    @Test
    void invalidMessagesDoNotAdvanceSequence() {
        assertThatThrownBy(() -> chats.send(alice, conversation, message(" "))).isInstanceOf(ChatException.class);
        assertThatThrownBy(() -> chats.send(alice, conversation, message("中".repeat(2001)))).isInstanceOf(ChatException.class);
        assertThat(chats.send(alice, conversation, message("有效")).message().seq()).isEqualTo("1");
    }

    @Test
    void historyPagesHaveNoOverlap() {
        for (int index = 1; index <= 4; index++) chats.send(alice, conversation, message("第" + index + "条"));
        var latest = chats.history(bob, conversation, null, 2);
        assertThat(latest.hasMore()).isTrue();
        assertThat(latest.messages()).extracting(ChatDtos.MessageView::seq).containsExactly("3", "4");
        var older = chats.history(bob, conversation, Long.parseLong(latest.nextBeforeSeq()), 2);
        assertThat(older.hasMore()).isFalse();
        assertThat(older.messages()).extracting(ChatDtos.MessageView::seq).containsExactly("1", "2");
    }

    @Test
    void threeHistoryPagesAreCompleteEvenWhenNewMessagesArrive() {
        for (int index = 1; index <= 125; index++) chats.send(alice, conversation, message("分页第" + index + "条"));
        var latest = chats.history(bob, conversation, null, 50);
        assertThat(latest.messages()).hasSize(50);
        var all = new java.util.ArrayList<>(latest.messages());
        // 向上分页的游标不受新消息插入影响。
        chats.send(bob, conversation, message("翻页期间的新消息"));
        var page = latest;
        int pages = 1;
        while (page.hasMore()) {
            page = chats.history(bob, conversation, Long.parseLong(page.nextBeforeSeq()), 50);
            all.addAll(page.messages());
            pages++;
        }
        assertThat(pages).isEqualTo(3);
        assertThat(all).hasSize(125);
        assertThat(all.stream().map(ChatDtos.MessageView::id).distinct()).hasSize(125);
        assertThat(all.stream().mapToLong(item -> Long.parseLong(item.seq())).sorted().toArray())
                .containsExactly(java.util.stream.LongStream.rangeClosed(1, 125).toArray());
        assertThat(chats.history(bob, conversation, null, 50).messages().getLast().seq()).isEqualTo("126");
    }

    @Test
    void ticketsAreSingleUseAndExpire() {
        String token = auth.login(nameA, "TestChat!2026", null).token();
        var ticket = tickets.issue(alice, AuthService.hashToken(token));
        assertThat(tickets.consume(ticket.ticket()).userId()).isEqualTo(alice);
        assertThatThrownBy(() -> tickets.consume(ticket.ticket())).isInstanceOf(ChatException.class);
        var expired = tickets.issue(alice, AuthService.hashToken(token));
        jdbc.update("UPDATE websocket_tickets SET expires_at=? WHERE token_hash=?", java.sql.Timestamp.from(Instant.now().minusSeconds(1)), AuthService.hashToken(expired.ticket()));
        assertThatThrownBy(() -> tickets.consume(expired.ticket())).isInstanceOf(ChatException.class);
    }

    @Test
    void concurrentRetriesStillWriteOneMessage() throws Exception {
        var request = message("并发重试");
        var tasks = java.util.stream.IntStream.range(0, 6)
                .mapToObj(index -> CompletableFuture.supplyAsync(() -> chats.send(alice, conversation, request))).toList();
        CompletableFuture.allOf(tasks.toArray(CompletableFuture[]::new)).get(20, TimeUnit.SECONDS);
        assertThat(tasks.stream().map(task -> task.join().message().id()).distinct().toList()).hasSize(1);
        assertThat(chats.history(bob, conversation, null, 50).messages()).hasSize(1);
        assertThat(jdbc.queryForObject("SELECT last_seq FROM conversations WHERE id=?", Long.class, conversation)).isEqualTo(1);
    }

    @Test
    void concurrentTicketRequestsDoNotConflict() throws Exception {
        String token = auth.login(nameA, "TestChat!2026", null).token();
        String hash = AuthService.hashToken(token);
        var tasks = java.util.stream.IntStream.range(0, 8)
                .mapToObj(index -> CompletableFuture.supplyAsync(() -> tickets.issue(alice, hash))).toList();
        CompletableFuture.allOf(tasks.toArray(CompletableFuture[]::new)).get(20, TimeUnit.SECONDS);
        assertThat(tasks.stream().map(task -> task.join().ticket()).distinct().toList()).hasSize(8);
        for (var task : tasks) assertThat(tickets.consume(task.join().ticket()).userId()).isEqualTo(alice);
    }

    @Test
    void oneUserCanSendAcrossConversationsWithoutJoinedUserRowOrGapDeadlocks() throws Exception {
        String pair="parallel:"+UUID.randomUUID();
        mapper.insertDirect(pair);
        long other=mapper.findDirectId(pair);
        mapper.insertMember(other,alice);mapper.insertMember(other,bob);
        try {
            var tasks=java.util.stream.IntStream.range(0,20).mapToObj(i->CompletableFuture.supplyAsync(()-> {
                long target=i%2==0?conversation:other;
                return chats.send(alice,target,new ChatDtos.SendMessageRequest(
                        Long.toString(target),UUID.randomUUID().toString(),"parallel "+i));
            })).toList();
            CompletableFuture.allOf(tasks.toArray(CompletableFuture[]::new)).get(20,TimeUnit.SECONDS);
            assertThat(mapper.lastSeq(conversation)).isEqualTo(10L);
            assertThat(mapper.lastSeq(other)).isEqualTo(10L);
            String shared=UUID.randomUUID().toString();
            var a=CompletableFuture.supplyAsync(()->attempt(conversation,shared));
            var b=CompletableFuture.supplyAsync(()->attempt(other,shared));
            assertThat(java.util.List.of(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder("SAVED","CLIENT_MESSAGE_ID_CONFLICT");
            assertThat(mapper.lastSeq(conversation)+mapper.lastSeq(other)).isEqualTo(21L);
        } finally {
            jdbc.update("DELETE FROM messages WHERE conversation_id=?",other);
            jdbc.update("DELETE FROM conversation_members WHERE conversation_id=?",other);
            jdbc.update("DELETE FROM conversations WHERE id=?",other);
        }
    }

    private String attempt(long target,String id) {
        try {
            chats.send(alice,target,new ChatDtos.SendMessageRequest(Long.toString(target),id,"same key"));
            return "SAVED";
        } catch(ChatException error) { return error.code(); }
    }
}
