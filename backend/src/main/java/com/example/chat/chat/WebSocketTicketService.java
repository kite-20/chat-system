package com.example.chat.chat;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class WebSocketTicketService {
    private static final long TTL_SECONDS = 60;
    private final WebSocketTicketMapper tickets;
    private final SecureRandom random = new SecureRandom();

    public WebSocketTicketService(WebSocketTicketMapper tickets) { this.tickets = tickets; }

    @Transactional
    public IssuedTicket issue(long userId, String sessionHash) {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        Instant expiresAt = Instant.now().plusSeconds(TTL_SECONDS);
        tickets.insert(AuthTokenHash.of(token), userId, sessionHash, expiresAt);
        return new IssuedTicket(token, expiresAt);
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 60000)
    public void cleanExpiredTickets() { tickets.deleteExpired(); }

    @Transactional
    public WebSocketTicketMapper.TicketRow consume(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{43}")) throw unauthorized();
        String hash = AuthTokenHash.of(token);
        var ticket = tickets.lockUser(hash);
        if (ticket == null || tickets.delete(hash) != 1) throw unauthorized();
        return ticket;
    }

    private ChatException unauthorized() {
        return new ChatException(org.springframework.http.HttpStatus.UNAUTHORIZED,
                "INVALID_WS_TICKET", "实时连接凭证无效或已使用，请重新连接");
    }

    public record IssuedTicket(String ticket, Instant expiresAt) {}

    private static final class AuthTokenHash {
        static String of(String value) { return com.example.chat.auth.AuthService.hashToken(value); }
    }
}
