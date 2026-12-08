package com.example.chat.routes;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.util.function.BooleanSupplier;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Redis is a rebuildable hint. MySQL and the actual local socket remain authoritative. */
@Component
public class ConnectionRegistry {
    private static final Logger log=LoggerFactory.getLogger(ConnectionRegistry.class);
    private final ConcurrentMap<String,Entry> entries=new ConcurrentHashMap<>();
    private final ScheduledExecutorService worker=Executors.newSingleThreadScheduledExecutor(r->{var t=new Thread(r,"connection-registry");t.setDaemon(true);return t;});
    private final AtomicBoolean queued=new AtomicBoolean();
    private final AtomicLong blockedUntil=new AtomicLong(),errors=new AtomicLong(),indexed=new AtomicLong(),supplemented=new AtomicLong(),stale=new AtomicLong(),rebuilds=new AtomicLong();
    private final ObjectMapper json;
    private final RedisRouteStore store;
    private final boolean enabled;
    private final String node,process=UUID.randomUUID().toString(),prefix,index;
    private final long ttl,interval;
    private final Path statusFile;
    private volatile String state="STARTING",lastError="";
    private volatile long lastFailureMs,lastOperationMs;
    private volatile boolean closed;

    public ConnectionRegistry(ObjectMapper json,
            @Value("${app.routes.enabled:true}") boolean enabled,
            @Value("${app.routes.host:127.0.0.1}") String host,
            @Value("${app.routes.port:6380}") int port,
            @Value("${app.routes.timeout-ms:150}") int timeout,
            @Value("${app.routes.node:local-1}") String node,
            @Value("${app.routes.ttl-ms:45000}") long ttl,
            @Value("${app.routes.renew-ms:10000}") long interval,
            @Value("${app.routes.status-file:.tools/run/route-status.json}") String statusFile,
            SharedRedisClient redis) {
        if(!node.matches("[a-zA-Z0-9_-]{1,40}")||timeout<20||timeout>500||ttl<3000||interval<500||interval*3>ttl)
            throw new IllegalArgumentException("Invalid route limits");
        this.json=json;this.enabled=enabled;this.node=node;this.ttl=ttl;this.interval=interval;
        this.store=new RedisRouteStore(redis);this.statusFile=Path.of(statusFile);
        this.prefix="chujian:chat:route:v1:"+node+":"+process+":";this.index=prefix+"connections";
    }
    @PostConstruct public void start() { if(enabled) worker.scheduleWithFixedDelay(this::reconcile,0,interval,TimeUnit.MILLISECONDS); }
    public String nodeId() { return node; }
    public String processInstance() { return process; }
    public long localConnections() { return entries.values().stream().filter(e -> e.active).count(); }

    public void connected(String id,long userId,String device,String login,BooleanSupplier valid) {
        if(!enabled||closed)return;
        var descriptor=new Descriptor(Long.toString(userId),device,login,id,node,process,Instant.now().toString());
        try { entries.put(id,new Entry(prefix+"conn:"+id,json.writeValueAsString(descriptor),descriptor,valid)); requestReconcile(); }
        catch(Exception e){log.warn("Cannot create connection descriptor: {}",e.getClass().getSimpleName());}
    }
    public void disconnected(String id) {
        var entry=entries.get(id);
        if(entry!=null){ entry.active=false; requestReconcile(); }
    }
    private void requestReconcile() {
        if(!closed&&queued.compareAndSet(false,true)) worker.execute(()->{try{reconcile();}finally{queued.set(false);}});
    }
    /** Indexed candidates first, then ALL locally known missing candidates, exactly once. */
    public List<String> candidates(Set<String> localIds) {
        var result=new LinkedHashSet<String>();
        if(enabled&&available()) {
            long started=System.nanoTime();
            try {
                for(String key:store.candidates(index)) {
                    if(!key.startsWith(prefix+"conn:")){stale.incrementAndGet();continue;}
                    String id=key.substring((prefix+"conn:").length());
                    if(localIds.contains(id)){result.add(id);indexed.incrementAndGet();}else stale.incrementAndGet();
                }
                success(started);
            }catch(Exception e){failure(e,started);}
        }
        for(String id:localIds) if(result.add(id)&&enabled)supplemented.incrementAndGet();
        return List.copyOf(result);
    }
    private boolean available(){return System.nanoTime()>=blockedUntil.get();}
    private void success(long started){lastOperationMs=TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-started);}
    private void failure(Exception error,long started) {
        lastOperationMs=TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-started);lastFailureMs=lastOperationMs;
        lastError=error.getClass().getSimpleName();errors.incrementAndGet();state="DEGRADED";
        blockedUntil.set(System.nanoTime()+TimeUnit.SECONDS.toNanos(2));
        log.warn("Route index unavailable; local fallback. {} ({} ms)",lastError,lastFailureMs);
    }
    private synchronized void reconcile() {
        if(closed||!enabled)return;
        boolean complete=true;
        for(var item:entries.entrySet()) {
            var e=item.getValue();
            // Deactivation is one-way. A validity check must never turn a closed entry back on.
            synchronized(e) {
                if(e.active)try{if(!e.valid.getAsBoolean())e.active=false;}catch(Exception x){complete=false;continue;}
                if(!available()){complete=false;continue;}
                long started=System.nanoTime();
                try {
                    if(!e.active) { store.change(RedisRouteStore.REMOVE,e.key,index,e.value,ttl);entries.remove(item.getKey(),e); }
                    else {
                        long renewed=store.change(RedisRouteStore.RENEW,e.key,index,e.value,ttl);
                        if(renewed==0) {
                            // Only reconciliation of an actually live authenticated transport can recreate.
                            if(!e.active||!e.valid.getAsBoolean())continue;
                            if(store.change(RedisRouteStore.REGISTER,e.key,index,e.value,ttl)==1)rebuilds.incrementAndGet();
                            else {complete=false;state="DEGRADED";lastError="OWNER_CONFLICT";}
                        }
                    }
                    success(started);
                }catch(Exception x){failure(x,started);complete=false;}
            }
        }
        // Probe even with no clients so diagnostics describe Redis recovery, not just HTTP health.
        if(entries.isEmpty()&&available()) {
            long started=System.nanoTime();
            try{store.candidates(index);success(started);}catch(Exception e){failure(e,started);complete=false;}
        }
        if(complete&&available()){state="HEALTHY";lastError="";}
        writeStatus();
    }
    private void writeStatus() {
        try {
            var snapshot=new LinkedHashMap<String,Object>();
            snapshot.put("checkedAt",Instant.now().toString());snapshot.put("nodeId",node);snapshot.put("processInstance",process);
            snapshot.put("state",state);snapshot.put("indexKey",index);snapshot.put("ttlMs",ttl);snapshot.put("renewMs",interval);
            snapshot.put("lastError",lastError);snapshot.put("lastOperationMs",lastOperationMs);snapshot.put("lastFailureMs",lastFailureMs);
            snapshot.put("errors",errors.get());snapshot.put("indexedCandidates",indexed.get());snapshot.put("localSupplements",supplemented.get());
            snapshot.put("staleCandidates",stale.get());snapshot.put("rebuiltRecords",rebuilds.get());
            snapshot.put("localConnections",entries.values().stream().filter(e->e.active).map(e->e.descriptor).toList());
            Files.createDirectories(statusFile.toAbsolutePath().getParent());
            var temp=statusFile.resolveSibling(statusFile.getFileName()+".tmp");
            Files.writeString(temp,json.writerWithDefaultPrettyPrinter().writeValueAsString(snapshot));
            Files.move(temp,statusFile,StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);
        }catch(Exception e){log.debug("Route diagnostics file unavailable: {}",e.getClass().getSimpleName());}
    }
    @PreDestroy public void shutdown() {
        closed=true;worker.shutdownNow();
        // No blocking N-times network cleanup at shutdown. Remaining entries expire by TTL.
    }
    public record Descriptor(String userId,String deviceId,String loginId,String connectionId,String nodeId,String processInstance,String connectedAt) {}
    private static class Entry {
        final String key,value;final Descriptor descriptor;final BooleanSupplier valid;volatile boolean active=true;
        Entry(String key,String value,Descriptor descriptor,BooleanSupplier valid){this.key=key;this.value=value;this.descriptor=descriptor;this.valid=valid;}
    }
}
