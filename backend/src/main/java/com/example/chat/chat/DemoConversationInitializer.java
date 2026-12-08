package com.example.chat.chat;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;

@Component
@Order(2)
@ConditionalOnProperty(name = "app.demo.enabled", havingValue = "true")
public class DemoConversationInitializer implements ApplicationRunner {
    private final ChatMapper chats;
    private final UserDirectory users;
    private final com.example.chat.friend.FriendMapper friends;

    public DemoConversationInitializer(ChatMapper chats, UserDirectory users, com.example.chat.friend.FriendMapper friends) {
        this.chats = chats;
        this.users = users;
        this.friends = friends;
    }

    @Override
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void run(ApplicationArguments args) {
        Long alice = users.idForUsername("alice");
        Long bob = users.idForUsername("bob");
        if (alice == null || bob == null) return;
        long first = Math.min(alice, bob);
        long second = Math.max(alice, bob);
        friends.lockUser(first);
        friends.lockUser(second);
        friends.insertFriendship(alice, bob);
        friends.insertFriendship(bob, alice);
        String pairKey = first + ":" + second;
        Long conversationId = chats.findDirectId(pairKey);
        if (conversationId == null) {
            chats.insertDirect(pairKey);
            conversationId = chats.lastInsertedConversationId();
        }
        chats.insertMember(conversationId, first);
        chats.insertMember(conversationId, second);
    }
}
