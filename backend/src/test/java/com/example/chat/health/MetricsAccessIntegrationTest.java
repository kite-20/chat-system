package com.example.chat.health;

import static org.assertj.core.api.Assertions.assertThat;

import com.example.chat.auth.UserMapper;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "app.operations.token=metrics-test-credential-at-least-32-characters")
class MetricsAccessIntegrationTest {
    private static final String OPS = "metrics-test-credential-at-least-32-characters";
    @Autowired TestRestTemplate client;
    @Autowired UserMapper users;
    @Autowired PasswordEncoder passwords;
    @Autowired JdbcTemplate db;
    String username;
    String cookie;

    @BeforeEach
    void login() {
        username = "ops_" + UUID.randomUUID().toString().replace("-", "").substring(0, 20);
        users.insert(username, passwords.encode("MetricsTest!2026"), "Metrics test");
        var headers = new HttpHeaders();
        headers.set("X-Requested-With", "fetch");
        var response = client.postForEntity("/api/auth/login",
                new HttpEntity<>(Map.of("username", username, "password", "MetricsTest!2026"), headers), String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        cookie = response.getHeaders().getFirst(HttpHeaders.SET_COOKIE).split(";", 2)[0];
    }

    @AfterEach
    void removeFixture() {
        long id = users.findByUsername(username).id();
        db.update("DELETE FROM login_sessions WHERE user_id=?", id);
        db.update("DELETE FROM devices WHERE user_id=?", id);
        db.update("DELETE FROM users WHERE id=?", id);
    }

    ResponseEntity<String> metrics(String session, String operations) {
        var headers = new HttpHeaders();
        if (session != null) headers.set(HttpHeaders.COOKIE, session);
        if (operations != null) headers.set(OperationsAccess.HEADER, operations);
        return client.exchange("/api/metrics", HttpMethod.GET, new HttpEntity<>(headers), String.class);
    }

    @Test
    void ordinaryLoginAndWrongCredentialCannotReadMetrics() {
        for (String supplied : new String[] {"", OPS + "-wrong"}) {
            var response = metrics(cookie, supplied);
            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
            assertThat(response.getBody()).doesNotContain("authenticatedConnections", OPS);
        }
    }

    @Test
    void operationsCredentialDoesNotReplaceAnActiveLogin() {
        assertThat(metrics(null, OPS).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        db.update("DELETE FROM login_sessions WHERE user_id=?", users.findByUsername(username).id());
        assertThat(metrics(cookie, OPS).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void activeOperatorCanReadCountersWithoutCredentialDisclosure() {
        var response = metrics(cookie, OPS);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).contains("authenticatedConnections", "publishers")
                .doesNotContain(OPS, "password", "token_hash");
    }
}
