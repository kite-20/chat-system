package com.example.chat.auth;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/auth")
public class AuthController {
    public static final String COOKIE_NAME = "CHAT_SESSION";
    private final AuthService auth;
    public AuthController(AuthService auth) { this.auth = auth; }

    @PostMapping("/login")
    public ResponseEntity<UserView> login(@Valid @RequestBody LoginRequest request,
            @CookieValue(name = COOKIE_NAME, required = false) String oldToken) {
        var result = auth.login(request.username(), request.password(), oldToken, request.clientDeviceKey(), request.deviceName());
        return ResponseEntity.ok().header(HttpHeaders.SET_COOKIE, cookie(result.token(), AuthService.SESSION_TTL.toSeconds()))
                .body(result.user());
    }

    @GetMapping("/me")
    public UserView me(@CookieValue(name = COOKIE_NAME, required = false) String token) {
        return auth.currentUser(token);
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(@CookieValue(name = COOKIE_NAME, required = false) String token) {
        auth.logout(token);
        return ResponseEntity.noContent().header(HttpHeaders.SET_COOKIE, cookie("", 0)).build();
    }

    private String cookie(String value, long seconds) {
        return ResponseCookie.from(COOKIE_NAME, value).httpOnly(true).sameSite("Strict")
                .path("/api").maxAge(seconds).build().toString();
    }

    public record LoginRequest(
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_]{1,32}") String username,
        @NotBlank @Size(max = 72) String password,
        @Pattern(regexp = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}") String clientDeviceKey,
        @Size(max = 80) String deviceName
    ) {}
}
