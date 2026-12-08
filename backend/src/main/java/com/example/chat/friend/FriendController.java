package com.example.chat.friend;

import com.example.chat.auth.AuthController;
import com.example.chat.auth.AuthService;
import com.example.chat.chat.ChatDtos;
import com.example.chat.chat.ChatException;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class FriendController {
    private final AuthService auth;
    private final FriendService friends;
    public FriendController(AuthService auth, FriendService friends) { this.auth = auth; this.friends = friends; }

    @GetMapping("/users/search")
    public List<FriendDtos.SearchResult> search(@CookieValue(name=AuthController.COOKIE_NAME, required=false) String token,
            @RequestParam(defaultValue="") String q) { return friends.search(me(token), q); }

    @GetMapping("/friends")
    public List<FriendDtos.Person> list(@CookieValue(name=AuthController.COOKIE_NAME, required=false) String token) { return friends.list(me(token)); }

    @GetMapping("/friend-requests")
    public List<FriendDtos.RequestView> requests(@CookieValue(name=AuthController.COOKIE_NAME, required=false) String token) { return friends.requests(me(token)); }

    @PostMapping("/friend-requests")
    public FriendDtos.RequestView apply(@CookieValue(name=AuthController.COOKIE_NAME, required=false) String token,
            @RequestBody FriendDtos.ApplyRequest body) {
        long me = me(token);
        return friends.apply(me, id(body.targetUserId()), body.clientRequestId());
    }

    @PostMapping("/friend-requests/{requestId}/accept")
    public FriendDtos.RequestView accept(@CookieValue(name=AuthController.COOKIE_NAME, required=false) String token,
            @PathVariable long requestId) { return friends.respond(me(token), requestId, true); }

    @PostMapping("/friend-requests/{requestId}/reject")
    public FriendDtos.RequestView reject(@CookieValue(name=AuthController.COOKIE_NAME, required=false) String token,
            @PathVariable long requestId) { return friends.respond(me(token), requestId, false); }

    @PostMapping("/friends/{friendId}/conversation")
    public ChatDtos.ConversationView open(@CookieValue(name=AuthController.COOKIE_NAME, required=false) String token,
            @PathVariable long friendId) { return friends.openDirect(me(token), friendId); }

    private long me(String token) { return Long.parseLong(auth.currentUser(token).id()); }
    private long id(String value) {
        try { return Long.parseLong(value); }
        catch (RuntimeException error) { throw new ChatException(HttpStatus.BAD_REQUEST, "INVALID_USER", "用户编号无效"); }
    }
}
