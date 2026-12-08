package com.example.chat.chat;

import com.example.chat.auth.AuthController;
import com.example.chat.auth.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/conversations")
public class ChatController {
    private final AuthService auth;
    private final ChatService chats;

    public ChatController(AuthService auth, ChatService chats) { this.auth = auth; this.chats = chats; }

    @GetMapping
    public List<ChatDtos.ConversationView> conversations(HttpServletRequest request) {
        long userId = currentUserId(request);
        return chats.conversations(userId);
    }

    @GetMapping("/{conversationId}/messages")
    public ChatDtos.MessagePage history(HttpServletRequest request, @PathVariable long conversationId,
            @RequestParam(required = false) Long beforeSeq, @RequestParam(defaultValue = "50") int limit) {
        return chats.history(currentUserId(request), conversationId, beforeSeq, limit);
    }

    private long currentUserId(HttpServletRequest request) {
        String token = cookie(request);
        var user = auth.currentUser(token);
        return Long.parseLong(user.id());
    }

    @GetMapping("/{conversationId}/sync")
    public ChatDtos.SyncPage sync(HttpServletRequest request, @PathVariable long conversationId,
            @RequestParam long afterSeq, @RequestParam(required = false) Long throughSeq,
            @RequestParam long membershipVersion, @RequestParam(defaultValue = "50") int limit) {
        return chats.sync(currentUserId(request), conversationId, afterSeq, throughSeq, membershipVersion, limit);
    }

    private String cookie(HttpServletRequest request) {
        if (request.getCookies() == null) return null;
        for (var cookie : request.getCookies()) if (AuthController.COOKIE_NAME.equals(cookie.getName())) return cookie.getValue();
        return null;
    }
}
