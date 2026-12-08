package com.example.chat.chat;

import com.example.chat.auth.AuthController;
import com.example.chat.auth.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class WebSocketTicketController {
    private final AuthService auth;
    private final WebSocketTicketService tickets;

    public WebSocketTicketController(AuthService auth, WebSocketTicketService tickets) {
        this.auth = auth;
        this.tickets = tickets;
    }

    @PostMapping("/api/ws-tickets")
    public TicketView issue(HttpServletRequest request) {
        String token = null;
        if (request.getCookies() != null) for (var cookie : request.getCookies()) {
            if (AuthController.COOKIE_NAME.equals(cookie.getName())) token = cookie.getValue();
        }
        var user = auth.currentUser(token);
        var ticket = tickets.issue(Long.parseLong(user.id()), AuthService.hashToken(token));
        return new TicketView(ticket.ticket(), ticket.expiresAt());
    }

    public record TicketView(String ticket, Instant expiresAt) {}
}
