package com.example.chat.load;

import static io.gatling.javaapi.core.CoreDsl.*;
import static io.gatling.javaapi.http.HttpDsl.*;

import io.gatling.javaapi.core.*;
import java.time.Duration;
import java.util.UUID;

/** One paced sender, authenticated idle devices, and an external real-browser ACK receiver. */
public class ChatDeliverySimulation extends Simulation {
    private static String required(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalArgumentException("Missing " + name);
        return value;
    }
    private final int idle = Integer.parseInt(System.getenv().getOrDefault("CHAT_LOAD_IDLE", "18"));
    private final int messages = Integer.parseInt(System.getenv().getOrDefault("CHAT_LOAD_MESSAGES", "60"));
    private final int rate = Integer.parseInt(System.getenv().getOrDefault("CHAT_LOAD_RATE", "5"));
    private final String username = required("CHAT_LOAD_USER");
    private final String password = required("CHAT_LOAD_PASSWORD");
    private final String conversation = required("CHAT_LOAD_CONVERSATION");
    private final String run = required("CHAT_LOAD_RUN");
    private final int seconds = (messages + rate - 1) / rate;

    private final ChainBuilder connect = exec(http("login").post("/api/auth/login")
            .header("X-Requested-With", "fetch").header("Content-Type", "application/json")
            .body(StringBody(session -> "{\"username\":\"" + username + "\",\"password\":\"" + password
                    + "\",\"clientDeviceKey\":\"" + UUID.randomUUID() + "\",\"deviceName\":\"Gatling round3\"}"))
            .check(status().is(200), jsonPath("$.loginId").saveAs("login")))
            .exitHereIfFailed()
            .exec(http("ticket").post("/api/ws-tickets").header("X-Requested-With", "fetch")
                    .header("X-Chat-Login", "#{login}")
                    .check(status().is(200), jsonPath("$.ticket").saveAs("ticket")))
            .exitHereIfFailed()
            .exec(ws("websocket").connect("/ws").header("Origin", "http://127.0.0.1:5173"))
            .exec(ws("STOMP CONNECT").sendText(session -> "CONNECT\naccept-version:1.2\nhost:localhost\n"
                    + "heart-beat:0,0\nx-chat-ticket:" + session.getString("ticket") + "\n\n\0")
                    .await(10).on(ws.checkTextMessage("CONNECTED").check(regex("CONNECTED").exists())))
            .exitHereIfFailed();

    {
        if (idle < 0 || idle > 500 || messages < 1 || messages > 200000 || rate < 1 || rate > 1000)
            throw new IllegalArgumentException("Invalid load limits");
        var sender = scenario("sender").exec(connect).pause(8)
                .repeat(messages, "index").on(
                        pace(Duration.ofNanos(1_000_000_000L / rate)),
                        exec(ws("SEND message").sendText(session -> "SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n"
                                + "{\"conversationId\":\"" + conversation + "\",\"clientMessageId\":\"" + UUID.randomUUID()
                                + "\",\"content\":\"" + run + " " + session.getInt("index") + "\"}\0")))
                .pause(5).exec(ws("close sender").close());
        // Check a ready reply at the end as well as CONNECT, so early disconnects cannot look successful.
        var standby = scenario("idle devices").exec(connect)
                .exec(ws("subscribe ready").sendText("SUBSCRIBE\nid:ready\ndestination:/user/queue/ready\n\n\0"))
                .pause(seconds + 16)
                .exec(ws("still connected").sendText("SEND\ndestination:/app/chat/ready\n\n{}\0")
                        .await(10).on(ws.checkTextMessage("READY").check(regex("READY").exists())))
                .exec(ws("close idle").close());
        setUp(sender.injectOpen(atOnceUsers(1)), standby.injectOpen(rampUsers(idle).during(4)))
                .protocols(http.baseUrl("http://127.0.0.1:8080").wsBaseUrl("ws://127.0.0.1:8081"))
                .assertions(global().failedRequests().count().is(0L))
                .maxDuration(Duration.ofSeconds(seconds + 75));
    }
}
