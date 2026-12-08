package com.example.chat.load;

import static io.gatling.javaapi.core.CoreDsl.*;
import static io.gatling.javaapi.http.HttpDsl.*;

import io.gatling.javaapi.core.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.UUID;

/** One sender, one external browser receiver, and distinct authenticated idle devices. */
public class ChatStackSimulation extends Simulation {
    private static String required(String name) {
        var value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalArgumentException("Missing " + name);
        return value;
    }
    private static int number(String name, int min, int max) {
        int value = Integer.parseInt(required(name));
        if (value < min || value > max) throw new IllegalArgumentException("Invalid " + name);
        return value;
    }
    private final int connections = number("CHAT_LOAD_CONNECTIONS", 2, 500);
    private final int duration = number("CHAT_LOAD_SECONDS", 10, 1800);
    private final int rate = number("CHAT_LOAD_RATE", 1, 100);
    private final int ramp = number("CHAT_LOAD_RAMP_SECONDS", 5, 900);
    private final String base = "http://127.0.0.1:5180";
    private final String password = required("CHAT_LOAD_PASSWORD");
    private final String sender = required("CHAT_LOAD_USER");
    private final String idleUser = required("CHAT_LOAD_IDLE_USER");
    private final String conversation = required("CHAT_LOAD_CONVERSATION");
    private final Path evidence = Path.of(required("CHAT_EVIDENCE_DIR"));

    private void stamp(String name) {
        try {
            Files.writeString(evidence.resolve(name + ".json"),
                    "{\"at\":\"" + java.time.Instant.now() + "\",\"messages\":" + duration * rate + "}");
        } catch (java.io.IOException error) { throw new IllegalStateException("Cannot write load evidence", error); }
    }

    private boolean finishedGraceElapsed() {
        var finished = evidence.resolve("workload-finished.json");
        try {
            return Files.exists(finished) && System.currentTimeMillis() - Files.getLastModifiedTime(finished).toMillis() >= 30000;
        } catch (java.io.IOException error) { throw new IllegalStateException("Cannot inspect load completion", error); }
    }

    private ChainBuilder connect(String username) {
        return exec(http("login").post("/api/auth/login")
                .header("Origin", base).header("X-Requested-With", "fetch")
                .body(StringBody(session -> "{\"username\":\"" + username + "\",\"password\":\"" + password
                        + "\",\"clientDeviceKey\":\"" + UUID.randomUUID() + "\",\"deviceName\":\"Gatling round6\"}"))
                .asJson().check(status().is(200), jsonPath("$.loginId").saveAs("login")))
                .exitHereIfFailed()
                .exec(http("ticket").post("/api/ws-tickets")
                        .header("Origin", base).header("X-Requested-With", "fetch").header("X-Chat-Login", "#{login}")
                        .check(status().is(200), jsonPath("$.ticket").saveAs("ticket")))
                .exitHereIfFailed()
                .exec(ws("websocket").connect("/ws").header("Origin", base))
                .exec(ws("STOMP CONNECT").sendText(session -> "CONNECT\naccept-version:1.2\nhost:localhost\n"
                        + "heart-beat:0,0\nx-chat-ticket:" + session.getString("ticket") + "\n\n\0")
                        .await(15).on(ws.checkTextMessage("CONNECTED").check(regex("^CONNECTED").exists())))
                .exitHereIfFailed()
                .exec(ws("subscribe ready").sendText("SUBSCRIBE\nid:ready\ndestination:/user/queue/ready\n\n\0"))
                .exec(probe());
    }

    private io.gatling.javaapi.http.WsSendTextActionBuilder probe() {
        return ws("live connection").sendText("SEND\ndestination:/app/chat/ready\n\n{}\0")
                .await(15).on(ws.checkTextMessage("READY").check(regex("\"READY\"").exists()));
    }

    {
        var sending = scenario("paced sender").exec(connect(sender))
                // Keep the sender alive while devices ramp up, including beyond Nginx's read timeout.
                .during(Duration.ofSeconds(ramp + 20)).on(
                        pause(5), exec(probe()).exitHereIfFailed())
                .exec(session -> { stamp("workload-start"); return session; })
                .repeat(duration * rate, "index").on(
                        pace(Duration.ofNanos(1_000_000_000L / rate)),
                        exec(ws("SEND message").sendText(session -> "SEND\ndestination:/app/chat/send\ncontent-type:application/json\n\n"
                                + "{\"conversationId\":\"" + conversation + "\",\"clientMessageId\":\"" + UUID.randomUUID()
                                + "\",\"content\":\"round6 " + session.getInt("index") + "\"}\0")),
                        exec(session -> {
                            if (session.isFailed()) stamp("workload-failed");
                            return session;
                        }), exitHereIfFailed())
                .exec(session -> { stamp("workload-finished"); return session; })
                .exec(probe()).exitHereIfFailed().pause(30).exec(ws("close sender").close());
        // READY echoes keep Nginx alive and detect losses throughout the run, not only at CONNECT.
        var idle = scenario("authenticated idle devices").exec(connect(idleUser))
                .during(Duration.ofSeconds(ramp + duration + 40)).on(
                        exitHereIf(session -> finishedGraceElapsed()), pause(5), exec(probe()).exitHereIfFailed())
                .exec(ws("close idle").close());
        setUp(sending.injectOpen(atOnceUsers(1)),
                idle.injectOpen(rampUsers(connections - 2).during(ramp)))
                .protocols(http.baseUrl(base).wsBaseUrl("ws://127.0.0.1:5180"))
                .assertions(global().failedRequests().count().is(0L))
                .maxDuration(Duration.ofSeconds(ramp * 2L + duration + 120));
    }
}
