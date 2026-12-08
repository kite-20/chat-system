package com.example.chat.auth;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class HttpOriginTest {
    @Test void configuredOriginReplacesDevelopmentOriginsAndStillRequiresFetchHeader() throws Exception {
        var filter = new AuthRequestFilter(mock(SessionMapper.class),
                new HttpOriginProperties(List.of("http://127.0.0.1:5180")));
        for (String origin : List.of("http://127.0.0.1:5180", "http://127.0.0.1:5173",
                "https://other.example", "http://127.0.0.1:5180.attacker.example")) {
            var request = new MockHttpServletRequest("POST", "/api/auth/login");
            request.addHeader("Origin", origin);
            request.addHeader("X-Requested-With", "fetch");
            var response = new MockHttpServletResponse();
            var reached = new AtomicBoolean();
            filter.doFilter(request, response, (req, res) -> reached.set(true));
            assertThat(reached.get()).isEqualTo(origin.equals("http://127.0.0.1:5180"));
            assertThat(response.getStatus()).isEqualTo(reached.get() ? 200 : 403);
        }
        var request = new MockHttpServletRequest("POST", "/api/auth/login");
        request.addHeader("Origin", "http://127.0.0.1:5180");
        var response = new MockHttpServletResponse();
        filter.doFilter(request, response, (req, res) -> fail("A form must not bypass the fetch header"));
        assertThat(response.getStatus()).isEqualTo(403);
    }

    @Test void invalidOriginConfigurationFailsClosed() {
        for (var origins : List.of(List.<String>of(), List.of("*"), List.of("https://example.com/path"),
                List.of("https://user@example.com"), List.of("https://example.com?q=1"))) {
            assertThatThrownBy(() -> new HttpOriginProperties(origins)).isInstanceOf(IllegalArgumentException.class);
        }
    }
}
