package com.example.chat.chat;

import com.example.chat.routes.SharedRedisClient;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.IntStream;
import org.junit.jupiter.api.*;
import static org.assertj.core.api.Assertions.*;

/** Real Redis, two independent gateway clients, one authenticated user quota. */
class UserSendLimiterTest {
    final SharedRedisClient one = new SharedRedisClient("127.0.0.1", 6380, 150);
    final SharedRedisClient two = new SharedRedisClient("127.0.0.1", 6380, 150);
    final long user = Math.abs(UUID.randomUUID().getMostSignificantBits());

    @AfterEach void cleanup() {
        try (var r=one.command()) { r.del(UserSendLimiter.key(user), UserSendLimiter.key(user+1)); }
        finally { one.close(); two.close(); }
    }

    @Test void twoGatewaysShareExactlyOneBurstAndOtherUsersAreIndependent() {
        var a=new UserSendLimiter(one,true,5,1);
        var b=new UserSendLimiter(two,true,5,1);
        for (int i=0;i<5;i++) (i%2==0?a:b).acquire(user);
        assertThatThrownBy(()->b.acquire(user)).isInstanceOfSatisfying(ChatException.class,e-> {
            assertThat(e.code()).isEqualTo("RATE_LIMITED");
            assertThat(e.retryAfterMs()).isBetween(1L,1000L);
        });
        b.acquire(user+1);
        try(var r=one.command()) { assertThat(r.pttl(UserSendLimiter.key(user))).isBetween(1L,6000L); }
    }

    @Test void concurrentCommandsCannotOverspend() throws Exception {
        var a=new UserSendLimiter(one,true,10,1);
        var b=new UserSendLimiter(two,true,10,1);
        try(var workers=Executors.newFixedThreadPool(8)) {
            var tasks=IntStream.range(0,32).mapToObj(i->workers.submit(()-> {
                try { (i%2==0?a:b).acquire(user); return 1; }
                catch(ChatException e) { assertThat(e.code()).isEqualTo("RATE_LIMITED"); return 0; }
            })).toList();
            int accepted=0;
            for(var task:tasks) accepted+=task.get(5,TimeUnit.SECONDS);
            assertThat(accepted).isEqualTo(10);
        }
    }

    @Test void tokensRefillAndRedisOutageFailsClosed() throws Exception {
        var limiter=new UserSendLimiter(one,true,1,10);
        limiter.acquire(user);
        Thread.sleep(150);
        limiter.acquire(user);
        try(var offline=new SharedRedisClient("127.0.0.1",1,50)) {
            var unavailable=new UserSendLimiter(offline,true,1,1);
            assertThatThrownBy(()->unavailable.acquire(user)).isInstanceOfSatisfying(ChatException.class,
                    e->assertThat(e.code()).isEqualTo("RATE_LIMIT_UNAVAILABLE"));
        }
    }
}
