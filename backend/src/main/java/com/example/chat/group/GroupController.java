package com.example.chat.group;

import com.example.chat.auth.*;
import com.example.chat.chat.ChatDtos;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/groups")
public class GroupController {
    private final AuthService auth;
    private final GroupService groups;
    public GroupController(AuthService auth,GroupService groups) { this.auth=auth; this.groups=groups; }
    @PostMapping
    public ChatDtos.ConversationView create(@CookieValue(name=AuthController.COOKIE_NAME,required=false) String token,
            @RequestBody GroupDtos.Create body) { return groups.create(me(token),body); }
    @GetMapping("/{id}")
    public GroupDtos.Detail detail(@CookieValue(name=AuthController.COOKIE_NAME,required=false) String token,
            @PathVariable long id) { return groups.detail(me(token),id); }
    @PostMapping("/{id}/members")
    public GroupDtos.Detail invite(@CookieValue(name=AuthController.COOKIE_NAME,required=false) String token,
            @PathVariable long id,@RequestBody GroupDtos.Invite body) {
        long me=me(token); return groups.invite(me,id,GroupService.id(body.userId()));
    }
    @DeleteMapping("/{id}/members/{userId}")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void remove(@CookieValue(name=AuthController.COOKIE_NAME,required=false) String token,
            @PathVariable long id,@PathVariable long userId) { groups.remove(me(token),id,userId); }
    @PostMapping("/{id}/leave")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void leave(@CookieValue(name=AuthController.COOKIE_NAME,required=false) String token,@PathVariable long id) { groups.leave(me(token),id); }
    @PostMapping("/{id}/dissolve")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void dissolve(@CookieValue(name=AuthController.COOKIE_NAME,required=false) String token,@PathVariable long id) { groups.dissolve(me(token),id); }
    private long me(String token) { return Long.parseLong(auth.currentUser(token).id()); }
}
