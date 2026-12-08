package com.example.chat.outbox;

import com.example.chat.chat.*;
import com.example.chat.routes.CrossGatewayRelay;
import org.springframework.stereotype.Component;

@Component
public class OutboxPublisher {
    private final LocalMessageDelivery local;
    private final CrossGatewayRelay relay;
    public OutboxPublisher(LocalMessageDelivery local, CrossGatewayRelay relay) {
        this.local = local;
        this.relay = relay;
    }
    public int publish(ChatMapper.MessageRow message) {
        int users = local.publish(message);
        relay.forward(message);
        return users;
    }
}
