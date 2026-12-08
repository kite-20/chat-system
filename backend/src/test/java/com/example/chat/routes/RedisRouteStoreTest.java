package com.example.chat.routes;

import static org.assertj.core.api.Assertions.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;

/** Uses the actual isolated project Redis; deletes only this test's exact keys. */
class RedisRouteStoreTest {
    final RedisRouteStore store=new RedisRouteStore("127.0.0.1",6380,150);
    final String prefix="chujian:chat:route:v1:test:"+UUID.randomUUID()+":";
    final String index=prefix+"connections",one=prefix+"conn:one",two=prefix+"conn:two";
    @AfterEach void cleanup(){try(var r=store.connect()){r.del(one,two,index);}}
    long change(String script,String key,String owner,long ttl){return store.change(script,key,index,owner,ttl);}
    @Test void twoConnectionsDoNotOverwriteAndDeletingOneKeepsTheOther() {
        change(RedisRouteStore.REGISTER,one,"a1-tab1",10000);change(RedisRouteStore.REGISTER,two,"a1-tab2",10000);
        assertThat(store.candidates(index)).containsExactlyInAnyOrder(one,two);
        change(RedisRouteStore.REMOVE,one,"a1-tab1",10000);
        assertThat(store.candidates(index)).containsExactly(two);
    }
    @Test void foreignOwnerCannotOverwriteDeleteOrExtendEvenIfAKeyIsReused() {
        change(RedisRouteStore.REGISTER,one,"new-process",10000);
        assertThat(change(RedisRouteStore.REGISTER,one,"old-process",90000)).isZero();
        assertThat(change(RedisRouteStore.RENEW,one,"old-process",90000)).isZero();
        assertThat(change(RedisRouteStore.REMOVE,one,"old-process",90000)).isZero();
        try(var r=store.connect()){assertThat(r.get(one)).isEqualTo("new-process");assertThat(r.pttl(one)).isBetween(1L,10000L);}
        assertThat(store.candidates(index)).containsExactly(one);
    }
    @Test void lateRenewCannotResurrectDeletedOrExpiredConnection() throws Exception {
        change(RedisRouteStore.REGISTER,one,"old",40);Thread.sleep(100);
        assertThat(change(RedisRouteStore.RENEW,one,"old",10000)).isZero();
        assertThat(store.candidates(index)).isEmpty();
        change(RedisRouteStore.REGISTER,one,"live",10000);change(RedisRouteStore.REMOVE,one,"live",10000);
        assertThat(change(RedisRouteStore.RENEW,one,"live",10000)).isZero();
    }
    @Test void missingRegistrationCanBeRebuiltButMissingIndexNeverReturnsExpiredValues() throws Exception {
        change(RedisRouteStore.REGISTER,one,"live",60);
        try(var r=store.connect()){r.del(one);assertThat(r.zcard(index)).isEqualTo(1);}
        assertThat(store.candidates(index)).isEmpty();
        change(RedisRouteStore.REGISTER,one,"live",60);
        assertThat(store.candidates(index)).containsExactly(one);
        Thread.sleep(120);assertThat(store.candidates(index)).isEmpty();
    }
    @Test void concurrentOldOperationsCannotRemoveNewOwner() throws Exception {
        change(RedisRouteStore.REGISTER,one,"fresh",10000);
        var tasks=new ArrayList<CompletableFuture<Long>>();
        for(int i=0;i<12;i++){final int n=i;tasks.add(CompletableFuture.supplyAsync(()->change(n%2==0?RedisRouteStore.REMOVE:RedisRouteStore.RENEW,one,"stale",90000)));}
        CompletableFuture.allOf(tasks.toArray(CompletableFuture[]::new)).get(5,TimeUnit.SECONDS);
        assertThat(tasks.stream().map(CompletableFuture::join)).containsOnly(0L);
        try(var r=store.connect()){assertThat(r.get(one)).isEqualTo("fresh");}
    }
}
