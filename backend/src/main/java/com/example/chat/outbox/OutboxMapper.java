package com.example.chat.outbox;

import java.time.Instant;
import org.apache.ibatis.annotations.*;

@Mapper
public interface OutboxMapper {
    @Insert("INSERT INTO outbox_events(message_id) VALUES(#{messageId})")
    void insert(long messageId);

    @Select("""
        SELECT * FROM outbox_events FORCE INDEX (idx_outbox_available)
        WHERE status='PENDING' AND available_at<=CURRENT_TIMESTAMP(6) AND delivery_mode='ROCKETMQ'
        ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
        """)
    Event lockPending();

    @Select("""
        SELECT * FROM outbox_events FORCE INDEX (idx_outbox_lease)
        WHERE status='PROCESSING' AND lease_until<=CURRENT_TIMESTAMP(6) AND delivery_mode='ROCKETMQ'
        ORDER BY lease_until,id LIMIT 1 FOR UPDATE SKIP LOCKED
        """)
    Event lockExpired();

    default Event lockNext() {
        var expired = lockExpired();
        return expired == null ? lockPending() : expired;
    }

    @Update("""
        UPDATE outbox_events SET status='PROCESSING', attempts=attempts+1,
          lease_token=#{token}, lease_until=TIMESTAMPADD(MICROSECOND,#{micros},CURRENT_TIMESTAMP(6))
        WHERE id=#{id}
        """)
    void claim(@Param("id") long id,@Param("token") String token,@Param("micros") long micros);

    @Update("""
        UPDATE outbox_events SET status='FAILED', lease_token=NULL, lease_until=NULL,
          last_error='LEASE_EXPIRED: 最后一次尝试中断，租约到期且已达尝试上限'
        WHERE id=#{id}
        """)
    void exhausted(long id);

    @Select("SELECT * FROM outbox_events WHERE id=#{id}")
    Event find(long id);

    @Update("""
        UPDATE outbox_events SET status='PUBLISHED', published_at=CURRENT_TIMESTAMP(6),
          last_mq_message_id=#{mqId}, lease_until=NULL, lease_token=NULL
        WHERE id=#{id} AND status='PROCESSING' AND lease_token=#{token}
          AND lease_until>CURRENT_TIMESTAMP(6)
        """)
    int complete(@Param("id") long id,@Param("token") String token,@Param("mqId") String mqId);

    @Update("""
        UPDATE outbox_events SET status=#{status}, last_error=#{error},
          available_at=TIMESTAMPADD(MICROSECOND,#{delayMicros},CURRENT_TIMESTAMP(6)),
          lease_until=NULL, lease_token=NULL
        WHERE id=#{id} AND status='PROCESSING' AND lease_token=#{token}
          AND lease_until>CURRENT_TIMESTAMP(6)
        """)
    int fail(@Param("id") long id,@Param("token") String token,@Param("status") String status,
             @Param("error") String error,@Param("delayMicros") long delayMicros);

    @Select("""
        SELECT COUNT(*)>0 FROM outbox_events WHERE id=#{id} AND status='PROCESSING'
          AND lease_token=#{token} AND lease_until>CURRENT_TIMESTAMP(6)
        """)
    boolean owns(@Param("id") long id,@Param("token") String token);

    public record Event(long id,long messageId,String status,int attempts,int replayCount,
        Instant availableAt,Instant leaseUntil,String leaseToken,String lastError,
        Integer dispatchedUsers,Instant completedAt,Instant createdAt,Instant updatedAt,
        String deliveryMode,Instant publishedAt,String lastMqMessageId) {}
}
