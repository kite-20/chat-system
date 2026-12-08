package com.example.chat.auth;

import java.time.Instant;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface SessionMapper {
    @Insert("INSERT INTO login_sessions(token_hash,user_id,expires_at,device_id,browser_state_id) VALUES(#{hash},#{userId},#{expires},#{deviceId},UUID())")
    void insert(@Param("hash") String hash, @Param("userId") Long userId, @Param("expires") Instant expires, @Param("deviceId") String deviceId);

    @Select("""
        SELECT u.id, u.username, u.password_hash, u.nickname FROM users u
        JOIN login_sessions s ON s.user_id = u.id
        JOIN devices d ON d.id=s.device_id AND d.user_id=s.user_id
        WHERE s.token_hash = #{hash} AND s.expires_at > CURRENT_TIMESTAMP(6)
          AND s.revoked_at IS NULL AND d.revoked_at IS NULL
        """)
    UserAccount findUser(@Param("hash") String hash);

    @Select("""
        SELECT COUNT(*)>0 FROM login_sessions s
        JOIN devices d ON d.id=s.device_id AND d.user_id=s.user_id
        JOIN conversation_members m ON m.user_id=s.user_id AND m.conversation_id=#{conversationId}
        JOIN conversations c ON c.id=m.conversation_id
        WHERE s.token_hash=#{hash} AND s.user_id=#{userId} AND s.revoked_at IS NULL
          AND s.expires_at>CURRENT_TIMESTAMP(6) AND d.revoked_at IS NULL
          AND c.status='ACTIVE' AND m.status='ACTIVE' AND #{seq}>=m.joined_seq
        """)
    boolean canDeliver(@Param("hash") String hash, @Param("userId") long userId,
            @Param("conversationId") long conversationId, @Param("seq") long seq);

    @Select("""
        SELECT COUNT(*)>0 FROM login_sessions s
        JOIN devices d ON d.id=s.device_id AND d.user_id=s.user_id
        JOIN messages msg ON msg.id=#{messageId}
        JOIN conversations c ON c.id=msg.conversation_id
        JOIN conversation_members m ON m.user_id=s.user_id AND m.conversation_id=c.id
        WHERE s.token_hash=#{hash} AND s.user_id=#{userId} AND s.revoked_at IS NULL
          AND s.expires_at>CURRENT_TIMESTAMP(6) AND d.revoked_at IS NULL
          AND c.status='ACTIVE' AND m.status='ACTIVE' AND msg.seq>=m.joined_seq
        """)
    boolean canDeliverMessage(@Param("hash") String hash, @Param("userId") long userId,
            @Param("messageId") long messageId);

    @Select("SELECT device_id FROM login_sessions WHERE token_hash=#{hash}")
    String deviceId(String hash);

    @Select("SELECT browser_state_id FROM login_sessions WHERE token_hash=#{hash}")
    String browserStateId(String hash);

    @Select("SELECT token_hash FROM login_sessions WHERE device_id=#{id} AND revoked_at IS NULL FOR UPDATE")
    java.util.List<String> activeHashes(String id);

    @org.apache.ibatis.annotations.Update("UPDATE login_sessions SET revoked_at=CURRENT_TIMESTAMP(6) WHERE device_id=#{id} AND revoked_at IS NULL")
    void revokeDevice(String id);

    @Select("SELECT user_id FROM login_sessions WHERE token_hash=#{hash} AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP(6) FOR UPDATE")
    Long lockActiveUser(String hash);

    @Delete("DELETE FROM login_sessions WHERE token_hash = #{hash}")
    void delete(@Param("hash") String hash);

    @Delete("DELETE FROM login_sessions WHERE expires_at <= CURRENT_TIMESTAMP(6)")
    void deleteExpired();
}
