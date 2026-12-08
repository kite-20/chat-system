package com.example.chat.auth;

import java.time.Instant;
import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
public interface DeviceMapper {
    @Insert("""
        INSERT INTO devices(id,user_id,client_device_key,name) VALUES(#{id},#{userId},#{key},#{name})
        ON DUPLICATE KEY UPDATE name=VALUES(name),revoked_at=NULL,last_seen_at=CURRENT_TIMESTAMP(6)
        """)
    void upsert(@Param("id") String id, @Param("userId") long userId, @Param("key") String key, @Param("name") String name);

    @Select("SELECT id FROM devices WHERE user_id=#{userId} AND client_device_key=#{key}")
    String findId(@Param("userId") long userId, @Param("key") String key);

    @Select("SELECT id FROM devices WHERE id=#{id} AND user_id=#{userId} FOR UPDATE")
    String lockOwned(@Param("id") String id, @Param("userId") long userId);

    @Select("""
        SELECT d.id,d.name,d.last_seen_at,d.revoked_at,
          CASE WHEN d.revoked_at IS NOT NULL THEN 'REVOKED'
            WHEN EXISTS(SELECT 1 FROM login_sessions s WHERE s.device_id=d.id
              AND s.revoked_at IS NULL AND s.expires_at>CURRENT_TIMESTAMP(6)) THEN 'ACTIVE'
            ELSE 'EXPIRED' END AS state
        FROM devices d WHERE d.user_id=#{userId} ORDER BY d.last_seen_at DESC,d.id
        """)
    List<DeviceRow> list(long userId);

    @Update("UPDATE devices SET revoked_at=COALESCE(revoked_at,CURRENT_TIMESTAMP(6)) WHERE id=#{id} AND user_id=#{userId}")
    void revoke(@Param("id") String id, @Param("userId") long userId);

    @Update("""
        UPDATE devices SET last_seen_at=CURRENT_TIMESTAMP(6)
        WHERE id=(SELECT device_id FROM login_sessions WHERE token_hash=#{hash} AND revoked_at IS NULL
          AND expires_at>CURRENT_TIMESTAMP(6)) AND revoked_at IS NULL
          AND last_seen_at < CURRENT_TIMESTAMP(6)-INTERVAL 60 SECOND
        """)
    void touch(String hash);

    record DeviceRow(String id, String name, Instant lastSeenAt, Instant revokedAt, String state) {}
}
