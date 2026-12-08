package com.example.chat.outbox;

import com.example.chat.chat.ChatMapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 本机文件控制的定向故障；没有网络管理入口，默认关闭，不改变鉴权。 */
@Component
public class OutboxFaults {
    private final boolean enabled;
    private final Path file;
    private final ObjectMapper json;
    public OutboxFaults(@Value("${app.outbox.faults-enabled:false}") boolean enabled,
        @Value("${app.outbox.fault-file:.tools/outbox-fault.json}") String file,ObjectMapper json,
        @Value("${server.address:127.0.0.1}") String address) {
        if(enabled&&!"127.0.0.1".equals(address)) throw new IllegalStateException("Outbox fault injection requires loopback binding");
        this.enabled=enabled;this.file=Path.of(file);this.json=json;
    }
    public String mode(ChatMapper.MessageRow message) {
        if(!enabled||!Files.isRegularFile(file)) return "";
        try {
            var rules=json.readTree(Files.readString(file)).path("rules");
            for(var rule:rules) if(rule.path("conversationId").asText().equals(Long.toString(message.conversationId()))
                && rule.path("clientMessageId").asText().equals(message.clientMessageId())) return rule.path("mode").asText();
        } catch(Exception ignored) { /* 文件更新中/无效时不注入，正常投递仍需权限校验。 */ }
        return "";
    }
    public static class InjectedFailure extends RuntimeException { public InjectedFailure() { super("LOCAL_INJECTED_FAILURE"); } }
}
