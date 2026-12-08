package com.example.chat.routes;

import static org.assertj.core.api.Assertions.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ConnectionRegistryFallbackTest {
    @TempDir Path directory;

    @Test
    void missingRedisCandidateStillReturnsTheLocalConnectionWithoutWaitingForRebuild() throws Exception {
        String node = "fallback_" + UUID.randomUUID().toString().substring(0, 8);
        Path status = directory.resolve("routes.json");
        var json = new ObjectMapper();
        var store = new RedisRouteStore("127.0.0.1", 6380, 150);
        var redisPool = new SharedRedisClient("127.0.0.1",6380,150);
        var registry = new ConnectionRegistry(json, true, "127.0.0.1", 6380, 150, node,
                45000, 10000, status.toString(), redisPool);
        String key = null, index = null;
        try {
            // connected() requests the first reconciliation; omit start() so no periodic repair can race the assertion.
            registry.connected("local-one", 1, "device-one", "login-one", () -> true);
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            while (!Files.exists(status) && System.nanoTime() < deadline) Thread.sleep(20);
            assertThat(status).exists();
            var state = json.readTree(Files.readString(status));
            assertThat(state.path("state").asText()).isEqualTo("HEALTHY");
            index = state.path("indexKey").asText();
            var indexed = store.candidates(index);
            assertThat(indexed).hasSize(1);
            key = indexed.getFirst();
            assertThat(key).startsWith("chujian:chat:route:v1:" + node + ":");
            String owner;
            try (var redis = store.connect()) { owner = redis.get(key); }
            assertThat(store.change(RedisRouteStore.REMOVE, key, index, owner, 45000)).isEqualTo(1);
            assertThat(store.candidates(index)).isEmpty();
            assertThat(registry.candidates(Set.of("local-one"))).containsExactly("local-one");
            assertThat(store.candidates(index)).isEmpty();
        } finally {
            registry.shutdown();
            redisPool.close();
            try (var redis = store.connect()) {
                if (key != null) redis.del(key);
                if (index != null) redis.del(index);
            }
        }
    }
}
