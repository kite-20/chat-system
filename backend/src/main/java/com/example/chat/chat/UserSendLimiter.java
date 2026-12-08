package com.example.chat.chat;

import com.example.chat.routes.SharedRedisClient;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.LongAdder;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

@Component
public class UserSendLimiter {
    private static final String SCRIPT = loadScript();
    private final SharedRedisClient redis;
    private final boolean enabled;
    private final int capacity, rate;
    private final LongAdder allowed = new LongAdder(), limited = new LongAdder(), unavailable = new LongAdder();

    public UserSendLimiter(SharedRedisClient redis,
            @Value("${app.rate-limit.enabled:true}") boolean enabled,
            @Value("${app.rate-limit.capacity:200}") int capacity,
            @Value("${app.rate-limit.refill-per-second:120}") int rate) {
        if (capacity < 1 || capacity > 10000 || rate < 1 || rate > 10000)
            throw new IllegalArgumentException("Invalid token bucket capacity/rate");
        this.redis = redis;
        this.enabled = enabled;
        this.capacity = capacity;
        this.rate = rate;
    }

    public void acquire(long userId) {
        if (!enabled) return;
        List<?> result;
        try (var client = redis.command()) {
            result = (List<?>) client.eval(SCRIPT, List.of(key(userId)),
                    List.of(Integer.toString(capacity), Integer.toString(rate)));
        } catch (RuntimeException error) {
            unavailable.increment();
            // Fail closed: separate local buckets would multiply the quota during Redis failures.
            throw new ChatException(HttpStatus.SERVICE_UNAVAILABLE, "RATE_LIMIT_UNAVAILABLE",
                    "发送额度服务暂时不可用，请稍后用原编号重试", 1000L);
        }
        if (((Number) result.getFirst()).longValue() == 0) {
            limited.increment();
            long wait = Math.max(1, ((Number) result.get(1)).longValue());
            throw new ChatException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED",
                    "发送过于频繁，请稍后用原编号重试", wait);
        }
        allowed.increment();
    }

    public static String key(long userId) { return "chujian:chat:send:v1:{" + userId + "}"; }
    public Map<String, Object> stats() {
        return Map.of("enabled", enabled, "capacity", capacity, "refillPerSecond", rate,
                "allowed", allowed.sum(), "limited", limited.sum(), "unavailable", unavailable.sum());
    }
    private static String loadScript() {
        try (var input = UserSendLimiter.class.getResourceAsStream("/routes/token-bucket.lua")) {
            if (input == null) throw new IllegalStateException("Missing token bucket script");
            return new String(input.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException error) { throw new IllegalStateException(error); }
    }
}
