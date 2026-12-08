package com.example.chat.auth;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.core.annotation.Order;

@Component
@Order(1)
@ConditionalOnProperty(name = "app.demo.enabled", havingValue = "true")
public class DemoAccountInitializer implements ApplicationRunner {
    private final UserMapper users;
    private final PasswordEncoder passwords;

    public DemoAccountInitializer(UserMapper users, PasswordEncoder passwords) {
        this.users = users;
        this.passwords = passwords;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        createIfMissing("alice", "小艾");
        createIfMissing("bob", "小博");
        createIfMissing("carol", "小可");
        createIfMissing("dave", "小戴");
    }

    private void createIfMissing(String username, String nickname) {
        if (users.findByUsername(username) == null) {
            users.insertDemoIfMissing(username, passwords.encode("ChatDemo!2026"), nickname);
        }
    }
}
