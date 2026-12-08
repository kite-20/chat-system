package com.example.chat.health;

import java.time.Instant;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {
    // 将 HTTP 的 GET /api/health 映射到这个 Java 方法。
    @GetMapping("/api/health")
    public HealthResponse health() {
        return new HealthResponse("UP", "chat-backend", "后端连接成功", Instant.now());
    }

    public record HealthResponse(String status, String service, String message, Instant timestamp) {}
}
