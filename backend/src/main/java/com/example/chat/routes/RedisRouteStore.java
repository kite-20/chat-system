package com.example.chat.routes;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import redis.clients.jedis.Jedis;

/** Production uses the bounded shared command pool; standalone probes can use short-lived sockets. */
public class RedisRouteStore {
    public static final String REGISTER=script("register"), RENEW=script("renew"), REMOVE=script("remove"), SELECT=script("select");
    private final String host;
    private final int port, timeout;
    private final SharedRedisClient shared;
    public RedisRouteStore(String host,int port,int timeout) {
        this.host=host;this.port=port;this.timeout=timeout;this.shared=null;
    }
    public RedisRouteStore(SharedRedisClient shared) {
        this.shared=shared;this.host=null;this.port=0;this.timeout=0;
    }
    public Jedis connect() { return shared==null ? new Jedis(host,port,timeout,timeout) : shared.command(); }
    public long change(String script,String key,String index,String value,long ttl) {
        try(var redis=connect()) { return ((Number)redis.eval(script,List.of(key,index),List.of(value,Long.toString(ttl)))).longValue(); }
    }
    public List<String> candidates(String index) {
        try(var redis=connect()) {
            var result=(List<?>)redis.eval(SELECT,List.of(index),List.of());
            return result.stream().map(Object::toString).toList();
        }
    }
    private static String script(String name) {
        try(var in=RedisRouteStore.class.getResourceAsStream("/routes/"+name+".lua")) {
            if(in==null)throw new IllegalStateException("Missing route script");
            return new String(in.readAllBytes(),StandardCharsets.UTF_8);
        }catch(IOException e){throw new IllegalStateException(e);}
    }
}
