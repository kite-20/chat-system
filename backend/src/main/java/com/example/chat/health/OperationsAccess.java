package com.example.chat.health;

import com.example.chat.auth.AuthException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/** A separate server-side credential; never send it to the browser application. */
@Component
public class OperationsAccess {
    public static final String HEADER = "X-Chat-Ops-Token";
    private final byte[] token;

    public OperationsAccess(@Value("${app.operations.token:}") String configuredToken) {
        if (!configuredToken.isEmpty() && configuredToken.length() < 32) {
            throw new IllegalArgumentException("Operations token must contain at least 32 characters");
        }
        token = configuredToken.getBytes(StandardCharsets.UTF_8);
    }

    public void require(String suppliedToken) {
        if (token.length == 0) {
            throw new AuthException(HttpStatus.NOT_FOUND, "OPERATIONS_DISABLED", "Operations access is disabled");
        }
        byte[] supplied = suppliedToken == null ? new byte[0] : suppliedToken.getBytes(StandardCharsets.UTF_8);
        if (!MessageDigest.isEqual(token, supplied)) {
            throw new AuthException(HttpStatus.FORBIDDEN, "OPERATIONS_FORBIDDEN", "Operations credential required");
        }
    }
}
