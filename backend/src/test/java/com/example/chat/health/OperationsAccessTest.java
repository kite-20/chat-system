package com.example.chat.health;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.example.chat.auth.AuthException;
import org.junit.jupiter.api.Test;

class OperationsAccessTest {
    @Test
    void missingConfigurationDisablesAccessEvenWithSuppliedCredential() {
        assertThatThrownBy(() -> new OperationsAccess("").require("x".repeat(48)))
                .isInstanceOf(AuthException.class).hasMessage("Operations access is disabled");
    }

    @Test
    void rejectsAccidentallyWeakConfiguration() {
        assertThatThrownBy(() -> new OperationsAccess("short"))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
