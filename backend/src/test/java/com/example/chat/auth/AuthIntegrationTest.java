package com.example.chat.auth;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "app.demo.enabled=false")
class AuthIntegrationTest {
    @Autowired TestRestTemplate client;
    @Autowired UserMapper users;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    String username;
    final String password = "Stage1Test!2026";

    @BeforeEach
    void seed() {
        username = "test_" + UUID.randomUUID().toString().replace("-", "").substring(0, 20);
        users.insert(username, passwords.encode(password), "接口测试用户");
    }

    @AfterEach
    void removeOwnFixture() {
        var account = users.findByUsername(username);
        if (account != null) {
            jdbc.update("DELETE FROM login_sessions WHERE user_id=?", account.id());
            jdbc.update("DELETE FROM users WHERE id=?", account.id());
        }
    }

    HttpHeaders headers() {
        var headers = new HttpHeaders();
        headers.set("X-Requested-With", "fetch");
        return headers;
    }

    String login() {
        var response = client.postForEntity("/api/auth/login",
                new HttpEntity<>(Map.of("username", username, "password", password), headers()), String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).doesNotContain("password", "token", "$2");
        String cookie = response.getHeaders().getFirst(HttpHeaders.SET_COOKIE);
        assertThat(cookie).contains("HttpOnly", "SameSite=Strict", "Path=/api", "Max-Age=43200");
        return cookie.split(";", 2)[0];
    }

    @Test
    void loginMeLogoutRevokesServerSession() {
        String cookie = login();
        var headers = headers();
        headers.set(HttpHeaders.COOKIE, cookie);
        var me = client.exchange("/api/auth/me", HttpMethod.GET, new HttpEntity<>(headers), UserView.class);
        assertThat(me.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(me.getBody().username()).isEqualTo(username);
        String token = cookie.substring(cookie.indexOf('=') + 1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM login_sessions WHERE token_hash=?", Integer.class, AuthService.hashToken(token))).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM login_sessions WHERE token_hash=?", Integer.class, token)).isZero();
        var logout = client.exchange("/api/auth/logout", HttpMethod.POST, new HttpEntity<>(headers), Void.class);
        assertThat(logout.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(logout.getHeaders().getFirst(HttpHeaders.SET_COOKIE)).contains("Max-Age=0");
        assertThat(client.exchange("/api/auth/me", HttpMethod.GET, new HttpEntity<>(headers), String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void wrongPasswordAndUnknownAccountHaveSameError() {
        for (String name : new String[] {username, "not_existing"}) {
            var response = client.postForEntity("/api/auth/login", new HttpEntity<>(Map.of("username", name, "password", "wrong"), headers()), ApiExceptionHandler.ApiError.class);
            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
            assertThat(response.getBody().message()).isEqualTo("账号或密码错误");
        }
        var account = users.findByUsername(username);
        assertThat(account.passwordHash()).startsWith("$2a$12$").isNotEqualTo(password);
        assertThat(passwords.matches(password, account.passwordHash())).isTrue();
    }

    @Test
    void missingAndExpiredSessionsAreRejected() {
        assertThat(client.getForEntity("/api/auth/me", String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        String cookie = login();
        jdbc.update("UPDATE login_sessions SET expires_at=? WHERE token_hash=?", java.sql.Timestamp.from(Instant.now().minusSeconds(60)), AuthService.hashToken(cookie.substring(cookie.indexOf('=') + 1)));
        var headers = headers();
        headers.set(HttpHeaders.COOKIE, cookie);
        assertThat(client.exchange("/api/auth/me", HttpMethod.GET, new HttpEntity<>(headers), String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void secondLoginRotatesCurrentSession() {
        String firstCookie = login();
        var headers = headers();
        headers.set(HttpHeaders.COOKIE, firstCookie);
        var second = client.postForEntity("/api/auth/login", new HttpEntity<>(Map.of("username", username, "password", password), headers), UserView.class);
        assertThat(second.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(second.getHeaders().getFirst(HttpHeaders.SET_COOKIE)).doesNotStartWith(firstCookie + ";");
        assertThat(client.exchange("/api/auth/me", HttpMethod.GET, new HttpEntity<>(headers), String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void validatesInputAndRejectsCrossSiteMutations() {
        var body = Map.of("username", username, "password", password);
        assertThat(client.postForEntity("/api/auth/login", body, String.class).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        var badOrigin = headers();
        badOrigin.setOrigin("https://other.example");
        assertThat(client.postForEntity("/api/auth/login", new HttpEntity<>(body, badOrigin), String.class).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        for (var invalid : java.util.List.of(Map.of("username", "alice' OR 1=1", "password", password), Map.of("username", username, "password", ""), Map.of("username", username, "password", "中".repeat(30)))) {
            assertThat(client.postForEntity("/api/auth/login", new HttpEntity<>(invalid, headers()), String.class).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }
    }
}
