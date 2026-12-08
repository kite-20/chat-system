package com.example.chat.chat;

import java.time.Instant;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface WebSocketTicketMapper {
    @Insert("INSERT INTO websocket_tickets(token_hash,user_id,session_hash,expires_at) VALUES(#{hash},#{userId},#{sessionHash},#{expiresAt})")
    int insert(@Param("hash") String hash, @Param("userId") long userId, @Param("sessionHash") String sessionHash, @Param("expiresAt") Instant expiresAt);

    @Select("SELECT user_id, session_hash FROM websocket_tickets WHERE token_hash=#{hash} AND expires_at>CURRENT_TIMESTAMP(6) FOR UPDATE")
    TicketRow lockUser(@Param("hash") String hash);

    @Delete("DELETE FROM websocket_tickets WHERE token_hash=#{hash}")
    int delete(@Param("hash") String hash);

    @Delete("DELETE FROM websocket_tickets WHERE expires_at<=CURRENT_TIMESTAMP(6)")
    int deleteExpired();

    record TicketRow(long userId, String sessionHash) {}
}
