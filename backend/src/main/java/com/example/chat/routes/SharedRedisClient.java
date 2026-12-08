package com.example.chat.routes;

import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import redis.clients.jedis.Jedis;
import redis.clients.jedis.JedisPool;
import redis.clients.jedis.JedisPoolConfig;

/** Bounded command pool; Pub/Sub has a separate blocking connection. */
@Component
public class SharedRedisClient implements AutoCloseable {
    private final JedisPool pool;
    private final String host;
    private final int port, timeout;

    public SharedRedisClient(@Value("${app.routes.host:127.0.0.1}") String host,
            @Value("${app.routes.port:6380}") int port,
            @Value("${app.routes.timeout-ms:150}") int timeout) {
        this.host = host;
        this.port = port;
        this.timeout = timeout;
        var config = new JedisPoolConfig();
        config.setMaxTotal(16);
        config.setMaxIdle(8);
        config.setBlockWhenExhausted(false);
        this.pool = new JedisPool(config, host, port, timeout);
    }

    public Jedis command() { return pool.getResource(); }
    public Jedis subscription() { return new Jedis(host, port, timeout, 0); }
    @PreDestroy public void close() { pool.close(); }
}
