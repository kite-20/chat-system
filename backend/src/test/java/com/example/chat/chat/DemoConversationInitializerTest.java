package com.example.chat.chat;

import static org.assertj.core.api.Assertions.assertThat;

import com.example.chat.auth.UserMapper;
import com.example.chat.friend.FriendMapper;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest(properties = "app.demo.enabled=false")
@Import(DemoConversationInitializerTest.Configuration.class)
class DemoConversationInitializerTest {
    @Autowired DemoConversationInitializer initializer;
    @Autowired UserMapper users;
    @Autowired JdbcTemplate jdbc;
    @Autowired Gate gate;
    long alice, bob;

    @BeforeEach
    void seed() {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        gate.alice = "init_" + suffix + "_a";
        gate.bob = "init_" + suffix + "_b";
        users.insert(gate.alice, "unused-test-hash", "A");
        users.insert(gate.bob, "unused-test-hash", "B");
        alice = users.findByUsername(gate.alice).id();
        bob = users.findByUsername(gate.bob).id();
    }

    @AfterEach
    void cleanup() {
        gate.barrier = null;
        String pair = Math.min(alice, bob) + ":" + Math.max(alice, bob);
        jdbc.update("""
                DELETE m FROM conversation_members m JOIN conversations c ON c.id=m.conversation_id
                WHERE c.direct_pair_key=?
                """, pair);
        jdbc.update("DELETE FROM conversations WHERE direct_pair_key=?", pair);
        jdbc.update("DELETE FROM friendships WHERE user_id IN (?,?)", alice, bob);
        jdbc.update("DELETE FROM users WHERE id IN (?,?)", alice, bob);
    }

    @Test
    void concurrentFreshInitializersSeeTheCommittedConversationAfterWaitingForUserLocks() throws Exception {
        // Both transactions read user IDs before either can lock the user pair.
        gate.barrier = new CyclicBarrier(2);
        try (var workers = Executors.newFixedThreadPool(2)) {
            var first = workers.submit(() -> initializer.run(new DefaultApplicationArguments()));
            var second = workers.submit(() -> initializer.run(new DefaultApplicationArguments()));
            first.get(15, TimeUnit.SECONDS);
            second.get(15, TimeUnit.SECONDS);
        } finally {
            gate.barrier = null;
        }
        initializer.run(new DefaultApplicationArguments());
        String pair = Math.min(alice, bob) + ":" + Math.max(alice, bob);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM conversations WHERE direct_pair_key=?",
                Integer.class, pair)).isEqualTo(1);
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM conversation_members m JOIN conversations c ON c.id=m.conversation_id
                WHERE c.direct_pair_key=?
                """, Integer.class, pair)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM friendships WHERE user_id IN (?,?)",
                Integer.class, alice, bob)).isEqualTo(2);
    }

    static class Gate {
        volatile String alice, bob;
        volatile CyclicBarrier barrier;
    }

    @TestConfiguration
    static class Configuration {
        @Bean Gate initializationGate() { return new Gate(); }

        @Bean
        DemoConversationInitializer concurrentInitializer(ChatMapper chats, UserDirectory directory,
                FriendMapper friends, Gate gate) {
            UserDirectory synchronizedDirectory = new UserDirectory() {
                @Override public Long idForUsername(String username) {
                    String mapped = username.equals("alice") ? gate.alice : gate.bob;
                    Long id = mapped == null ? null : directory.idForUsername(mapped);
                    if (username.equals("bob") && gate.barrier != null) {
                        try { gate.barrier.await(10, TimeUnit.SECONDS); }
                        catch (Exception exception) { throw new IllegalStateException(exception); }
                    }
                    return id;
                }

                @Override public String usernameForId(long id) { return directory.usernameForId(id); }
            };
            return new DemoConversationInitializer(chats, synchronizedDirectory, friends);
        }
    }
}
